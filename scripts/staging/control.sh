#!/bin/sh
# Controls only the isolated staging Compose project, never production.
set -eu
root="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
[ -f .env.staging ] || { echo "Run sudo python3 scripts/staging/prepare.py first." >&2; exit 2; }
compose() {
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
        min_mem_mib="${STAGING_MIN_AVAILABLE_MIB:-640}"
        min_disk_kib="${STAGING_MIN_FREE_DISK_KIB:-2097152}"
        available=$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
        free_disk_kib=$(df -Pk . | awk 'END {print $4}')
        if [ "$free_disk_kib" -lt "$min_disk_kib" ]; then
            echo "Staging needs at least $((min_disk_kib / 1024)) MiB free disk (found $((free_disk_kib / 1024)) MiB); refusing before pulling images." >&2
            exit 2
        fi
        if [ "$available" -lt "$min_mem_mib" ]; then
            echo "Staging needs at least ${min_mem_mib} MiB MemAvailable (found ${available} MiB); refusing before mutating containers or database." >&2
            exit 2
        fi
        compose config --quiet
        compose pull db mailpit backend release preflight edge
        edge_image=$(compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["edge"]["image"])')
        expected_key=$(sed -n 's/^LOCKIN_OFFLINE_LEASE_PUBLIC_KEY=//p' .env.staging)
        built_key=$(docker --context default image inspect --format '{{index .Config.Labels "io.lockin.staging.offline-public-key"}}' "$edge_image")
        [ "$built_key" = "$expected_key" ] || { echo "The staging build uses a different Offline public key. Rebuild it with this host staging key." >&2; exit 2; }
        compose up -d db mailpit
        compose run --rm -T --interactive=false --no-deps release
        compose run --rm -T --interactive=false --no-deps preflight
        compose up -d --no-deps backend edge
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
    admin) compose exec backend python manage.py createsuperuser ;;
    written-ai-test) compose exec backend python manage.py check_written_ai --live ;;
    status) compose --profile staging-tunnel --profile staging-quick --profile staging-written ps -a ;;
    stop) compose --profile staging-tunnel --profile staging-quick --profile staging-written stop ;;
    logs) compose logs --tail 80 backend edge ;;
    *) echo "Usage: $0 {start|connect|preview|dev|dev-off|admin|written-ai-test|status|stop|logs}" >&2; exit 2 ;;
esac
