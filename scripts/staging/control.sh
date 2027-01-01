#!/bin/sh
# Controls only the isolated staging Compose project, never production.
set -eu
root="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
[ -f .env.staging ] || { echo "Run sudo python3 scripts/staging/prepare.py first." >&2; exit 2; }
compose() {
    if [ -s .runtime/staging/gemini_api_key ]; then
        set -- -f compose.staging-google-ai.yaml "$@"
    fi
    if [ -s .runtime/staging/written_ai_api_token ]; then
        set -- -f compose.written-ai.yaml -f compose.staging-written-ai.yaml "$@"
    fi
    if [ -f .runtime/staging/dev-enabled ]; then
        set -- -f compose.staging-dev.yaml "$@"
    fi
    set -- -f compose.production.yaml -f compose.staging.yaml "$@"
    # A production variable exported in the operator's shell must not win over
    # .env.staging. Keep Docker credentials, clear all Compose/application env.
    env -i PATH="$PATH" HOME="$HOME" DOCKER_CONFIG="${DOCKER_CONFIG:-$HOME/.docker}" \
      docker --context default compose -p lockin-staging --env-file .env.staging \
      "$@"
}
# Validate before any operation which can change a container.
compose config --format json | python3 scripts/staging/validate.py
case "${1:-status}" in
    start)
        [ "$(id -u)" -eq 0 ] || { echo "Run this command with sudo." >&2; exit 2; }
        available=$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
        [ "$available" -ge 1800 ] || { echo "Staging needs at least 1800 MiB free; use a separate host or free capacity first." >&2; exit 2; }
        compose config --quiet
        compose pull db mailpit backend release preflight edge intelligence-scheduler
        edge_image=$(compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["edge"]["image"])')
        expected_key=$(sed -n 's/^LOCKIN_OFFLINE_LEASE_PUBLIC_KEY=//p' .env.staging)
        built_key=$(docker --context default image inspect --format '{{index .Config.Labels "io.lockin.staging.offline-public-key"}}' "$edge_image")
        [ "$built_key" = "$expected_key" ] || { echo "The staging build uses a different Offline public key. Rebuild it with this host staging key." >&2; exit 2; }
        compose --profile staging-workers stop operations-scheduler
        compose up -d db mailpit
        compose run --rm -T --interactive=false --no-deps release
        compose run --rm -T --interactive=false --no-deps preflight
        compose up -d --no-deps backend edge intelligence-scheduler
        if grep -Eq '^WRITTEN_EXAMS_ENABLED=(true|1|yes|on)$' .env.staging; then
            compose --profile staging-written pull written-exam-worker
            compose --profile staging-written up -d --no-deps written-exam-worker
        else
            compose --profile staging-written stop written-exam-worker
        fi
        echo "Staging containers started. Check: sudo sh scripts/staging/control.sh status"
        ;;
    connect)
        backend_id=$(compose ps -q backend)
        [ -n "$backend_id" ] || { echo "Start the staging backend first." >&2; exit 2; }
        health=$(docker --context default inspect --format '{{.State.Health.Status}}' "$backend_id")
        [ "$health" = "healthy" ] || { echo "Wait for the staging backend to become healthy before connecting the tunnel." >&2; exit 2; }
        [ -s .runtime/staging/tunnel_token ] || { echo "Save the Cloudflare Tunnel token locally first; see docs/STAGING_AR.md." >&2; exit 2; }
        compose --profile staging-tunnel pull tunnel
        compose --profile staging-tunnel up -d --no-deps tunnel
        ;;
    preview) python3 scripts/staging/preview.py ;;
    dev) python3 scripts/staging/preview.py --dev ;;
    dev-off)
        if [ -f .runtime/staging/dev-enabled ]; then
            compose stop frontend-dev
            rm .runtime/staging/dev-enabled
            compose up -d --no-deps --pull never --force-recreate edge
        fi
        ;;
    backup)
        [ "$(id -u)" -eq 0 ] || { echo "Run this command with sudo." >&2; exit 2; }
        mkdir -p .runtime/staging/backups
        chmod 0700 .runtime/staging/backups
        ts=$(date -u +%Y%m%dT%H%M%SZ)
        current_tag=$(sed -n 's/^LOCKIN_IMAGE_TAG=//p' .env.staging | head -n 1)
        printf '%s\n' "$current_tag" > .runtime/staging/backups/previous_image_tag
        compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner' > ".runtime/staging/backups/staging-${ts}.dump"
        chmod 0600 ".runtime/staging/backups/staging-${ts}.dump"
        echo "Staging DB backup saved: .runtime/staging/backups/staging-${ts}.dump (previous tag: ${current_tag})"
        ;;
    rollback)
        [ "$(id -u)" -eq 0 ] || { echo "Run this command with sudo." >&2; exit 2; }
        prev_tag=$(cat .runtime/staging/backups/previous_image_tag 2>/dev/null || true)
        [ -n "$prev_tag" ] || { echo "No previous_image_tag recorded. Run backup before updating." >&2; exit 2; }
        sed -i "s|^LOCKIN_IMAGE_TAG=.*|LOCKIN_IMAGE_TAG=${prev_tag}|" .env.staging
        echo "Restored LOCKIN_IMAGE_TAG=${prev_tag}. Run: sudo sh scripts/staging/control.sh start"
        ;;
    admin) compose exec backend python manage.py createsuperuser ;;
    written-ai-test) compose exec backend python manage.py check_written_ai --live ;;
    status) compose --profile staging-tunnel --profile staging-quick --profile staging-written ps -a ;;
    stop) compose --profile staging-tunnel --profile staging-quick --profile staging-written stop ;;
    logs) compose logs --tail 80 backend edge ;;
    *) echo "Usage: $0 {start|connect|backup|rollback|preview|dev|dev-off|admin|written-ai-test|status|stop|logs}" >&2; exit 2 ;;
esac
