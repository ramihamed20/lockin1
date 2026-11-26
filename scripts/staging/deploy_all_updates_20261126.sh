#!/usr/bin/env bash
# Staging-only deployment. Run as the normal lockin SSH user, not root.
set -Eeuo pipefail
umask 077
cd /home/lockin/lockin-staging
test "$(pwd -P)" = /home/lockin/lockin-staging
test "$(id -u)" != 0
TARGET=24c39cf9c61503f59f4fc73192903d25f56cfafb
BRANCH=staging/all-updates-20261126
TAG=staging-$TARGET
PROJECT=lockin-staging
ROOT="$HOME/staging-deploy-backups"
mkdir -p "$ROOT"
chmod 700 "$ROOT"
sudo -v
d() { sudo docker --context default "$@"; }
ids() { d ps -q --filter "label=com.docker.compose.project=$PROJECT" "$@"; }
service_id() {
  local id
  id=$(d ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1")
  test -n "$id" && test "$(wc -w <<<"$id")" = 1
  printf '%s\n' "$id"
}
check_db() {
  local id
  id=$(service_id db)
  d exec "$id" sh -ec 'test "$POSTGRES_DB" = lockin_staging && test -n "$POSTGRES_USER"'
}
wait_healthy() {
  local id state n
  id=$(service_id "$1")
  for n in $(seq 1 60); do
    state=$(d inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")
    if [[ "$state" = healthy ]]; then return 0; fi
    if [[ "$state" = exited || "$state" = dead ]]; then break; fi
    sleep 3
  done
  echo "Health check failed: $1" >&2; return 1
}
dc() {
  local args=(-f compose.production.yaml -f compose.staging.yaml)
  if sudo test -f .runtime/staging/dev-enabled; then args+=(-f compose.staging-dev.yaml); fi
  sudo env -i PATH="$PATH" HOME=/root DOCKER_CONFIG=/root/.docker docker --context default compose -p "$PROJECT" --env-file .env.staging "${args[@]}" "$@"
}
validate() { dc config --format json | python3 scripts/staging/validate.py; }
stop_apps() {
  local id svc
  for id in $(ids); do
    svc=$(d inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")
    case "$svc" in db|quick-tunnel|tunnel) ;; *) d stop "$id" >/dev/null ;; esac
  done
}
mode=${1:-}
case "$mode" in
deploy)
  # Run only after the exact SHA has passed the staging build AND full CI.
  sudo sh scripts/staging/control.sh status
  check_db
  git check-ignore -q .env.staging
  git check-ignore -q .runtime/staging/dev-enabled
  git fetch origin "$BRANCH"
  test "$(git rev-parse FETCH_HEAD)" = "$TARGET"
  test "$(df -Pk . | awk 'END {print $4}')" -ge 4194304
  for svc in backend edge; do
    image="ghcr.io/ramihamed20/lockin-$svc:$TAG"
    d pull "$image"
  done
  expected=$(sudo sed -n 's/^LOCKIN_OFFLINE_LEASE_PUBLIC_KEY=//p' .env.staging)
  built=$(d image inspect -f '{{index .Config.Labels "io.lockin.staging.offline-public-key"}}' "ghcr.io/ramihamed20/lockin-edge:$TAG")
  test -n "$expected" && test "$expected" = "$built"
  unset expected built
  test "$(df -Pk . | awk 'END {print $4}')" -ge 2097152
  BACKUP=$(mktemp -d "$ROOT/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
  echo "Backup directory: $BACKUP"
  git rev-parse HEAD > "$BACKUP/old-sha"
  git branch --show-current > "$BACKUP/old-branch"
  git status --porcelain > "$BACKUP/old-status"
  sudo cp -a .env.staging "$BACKUP/env.staging"
  if sudo test -f .runtime/staging/dev-enabled; then touch "$BACKUP/dev-enabled"; fi
  ids > "$BACKUP/running-ids"
  phase=paused
  on_error() {
    code=$?
    trap - ERR
    if [[ "$phase" = paused ]]; then
      while read -r id; do
        if [[ "$(d inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$id" 2>/dev/null)" = "$PROJECT" ]]; then d start "$id" >/dev/null || true; fi
      done < "$BACKUP/running-ids"
    else
      echo "Deployment failed after checkout; rollback from verified backup:" >&2
      printf 'bash %q rollback %q\n' "$0" "$BACKUP" >&2
    fi
    exit "$code"
  }
  trap on_error ERR
  stop_apps
  db=$(service_id db)
  check_db
  d exec "$db" sh -ec 'pg_dump -U "$POSTGRES_USER" -d lockin_staging -Fc' > "$BACKUP/db.dump"
  test -s "$BACKUP/db.dump"
  d exec -i "$db" pg_restore --list < "$BACKUP/db.dump" > "$BACKUP/db.list"
  grep -Eq 'dbname:[[:space:]]+lockin_staging[[:space:]]*$' "$BACKUP/db.list"
  sha256sum "$BACKUP/db.dump" > "$BACKUP/db.sha256"
  d stop "$db" >/dev/null
  available=$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
  echo "Available memory after stopping staging app and DB: $available MiB"
  if (( available < 1800 )); then
    echo "Capacity guard: refusing deployment; restarting previous staging containers." >&2
    false
  fi
  phase=changed
  if [[ -n "$(git status --porcelain)" ]]; then
    git stash push --include-untracked -m "Staging local changes before $TARGET"
    git rev-parse refs/stash > "$BACKUP/stash-sha"
  fi
  git switch --detach "$TARGET"
  sudo python3 - "$TAG" <<'PY'
from pathlib import Path
import sys
p = Path(".env.staging")
s = p.read_text().splitlines(keepends=True)
matches = [i for i, x in enumerate(s) if x.startswith("LOCKIN_IMAGE_TAG=")]
assert len(matches) == 1
s[matches[0]] = "LOCKIN_IMAGE_TAG=" + sys.argv[1] + "\n"
p.write_text("".join(s))
PY
  sudo rm -f .runtime/staging/dev-enabled
  validate
  sudo sh scripts/staging/control.sh start
  wait_healthy db
  wait_healthy backend
  for svc in backend edge; do
    id=$(service_id "$svc")
    test "$(d inspect -f '{{.Config.Image}}' "$id")" = "ghcr.io/ramihamed20/lockin-$svc:$TAG"
    test "$(d inspect -f '{{.State.Running}}' "$id")" = true
  done
  d exec "$(service_id edge)" nginx -t
  sudo sh scripts/staging/control.sh status
  echo "Deployment healthy locally. Verify the authenticated staging URL and UI manually."
  printf 'Rollback: bash %q rollback %q\n' "$0" "$BACKUP"
  ;;
rollback)
  test "$#" = 2
  BACKUP=$(realpath "$2")
  case "$BACKUP" in "$ROOT"/*) ;; *) exit 2 ;; esac
  test -f "$BACKUP/old-sha" && test -f "$BACKUP/env.staging" && test -f "$BACKUP/db.sha256"
  sha256sum -c "$BACKUP/db.sha256"
  grep -Eq 'dbname:[[:space:]]+lockin_staging[[:space:]]*$' "$BACKUP/db.list"
  # Stop only staging application containers; keep the existing tunnel.
  stop_apps
  git switch --detach "$(cat "$BACKUP/old-sha")"
  old_branch=$(cat "$BACKUP/old-branch")
  if [[ -n "$old_branch" ]] && [[ "$(git rev-parse "$old_branch")" = "$(cat "$BACKUP/old-sha")" ]]; then
    git switch "$old_branch"
  fi
  sudo cp -a "$BACKUP/env.staging" .env.staging
  if [[ -f "$BACKUP/dev-enabled" ]]; then sudo touch .runtime/staging/dev-enabled; else sudo rm -f .runtime/staging/dev-enabled; fi
  if [[ -f "$BACKUP/stash-sha" ]]; then git stash apply "$(cat "$BACKUP/stash-sha")"; fi
  validate
  dc up -d --no-build --pull never db mailpit
  wait_healthy db
  check_db
  db=$(service_id db)
  # Restoring the archive recreates ONLY the explicitly verified staging database.
  d exec -i "$db" sh -ec 'test "$POSTGRES_DB" = lockin_staging; pg_restore --exit-on-error --clean --if-exists --create -U "$POSTGRES_USER" -d postgres' < "$BACKUP/db.dump"
  dc run --rm -T --interactive=false --no-deps --pull never release
  dc run --rm -T --interactive=false --no-deps --pull never preflight
  if [[ -f "$BACKUP/dev-enabled" ]]; then dc start frontend-dev; fi
  dc up -d --no-deps --no-build --pull never backend edge
  wait_healthy backend
  d exec "$(service_id edge)" nginx -t
  sudo sh scripts/staging/control.sh status
  echo "Previous staging code, environment and database restored."
  ;;
*) echo "Usage: $0 deploy | rollback BACKUP_DIRECTORY" >&2; exit 2 ;;
esac
