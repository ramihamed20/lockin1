#!/usr/bin/env bash
# Resource-safe, staging-only deployment and rollback script.
# - Never stops, modifies, or inspects lockin-production containers.
# - Checks memory and disk capacity BEFORE pulling images or touching the database.
# - Avoids unnecessary pg_restore when deployment fails before database modifications.
# - Preserves verified pg_dump backups, SHA-256 digests, and full rollback safety.
# - Preserves persistent <=1024 MiB staging runtime limits via compose.staging.yaml.
set -Eeuo pipefail
umask 077

ROOT_REPO="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$ROOT_REPO"
test "$(id -u)" != 0 || { echo "Run as the normal lockin operator user (not root)." >&2; exit 2; }

PROJECT=lockin-staging
BACKUP_ROOT="${STAGING_BACKUP_ROOT:-$HOME/staging-deploy-backups}"
MIN_MEM_MIB="${STAGING_MIN_AVAILABLE_MIB:-640}"
MIN_DISK_KIB="${STAGING_MIN_FREE_DISK_KIB:-2097152}"

mkdir -p "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT"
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
  echo "Health check failed: $1" >&2
  return 1
}
dc() {
  local args=(-f compose.production.yaml -f compose.staging.yaml)
  if sudo test -s .runtime/staging/written_ai_api_token; then
    args+=(-f compose.written-ai.yaml -f compose.staging-written-ai.yaml)
  fi
  if sudo test -f .runtime/staging/dev-enabled; then
    args+=(-f compose.staging-dev.yaml)
  fi
  sudo env -i PATH="$PATH" HOME=/root DOCKER_CONFIG=/root/.docker \
    docker --context default compose -p "$PROJECT" --env-file .env.staging "${args[@]}" "$@"
}
validate() { dc config --format json | python3 scripts/staging/validate.py; }
stop_staging_apps() {
  local id svc
  for id in $(ids); do
    svc=$(d inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")
    case "$svc" in db|quick-tunnel|tunnel) ;; *) d stop "$id" >/dev/null ;; esac
  done
}
check_resources() {
  local stage="$1"
  local avail_mib free_kib
  avail_mib=$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
  free_kib=$(df -Pk . | awk 'END {print $4}')
  echo "[$stage] MemAvailable=${avail_mib} MiB (min ${MIN_MEM_MIB} MiB), FreeDisk=$((free_kib / 1024)) MiB"
  if (( free_kib < MIN_DISK_KIB )); then
    echo "Refusing deployment ($stage): insufficient free disk space." >&2
    return 1
  fi
  if (( avail_mib < MIN_MEM_MIB )); then
    echo "Refusing deployment ($stage): insufficient available memory." >&2
    return 1
  fi
}

# umask 077 keeps backups, .env.staging, and secrets private (0600/0700), but
# git checkout under umask 077 also writes bind-mounted Nginx configs as 0600,
# which the unprivileged Edge container cannot read. Restore read permissions
# ONLY on this explicit allowlist of non-sensitive Edge Nginx assets.
EDGE_NGINX_PUBLIC_DIRS=(
  "deploy"
  "deploy/staging"
  "deploy/container-host"
)
EDGE_NGINX_PUBLIC_FILES=(
  "deploy/staging/nginx.conf"
  "deploy/staging/nginx.dev.conf"
  "deploy/staging/real-ip.conf"
  "deploy/staging/badge.css"
  "deploy/container-host/nginx.conf.template"
)
ensure_edge_nginx_permissions() {
  local target_root="${1:-$ROOT_REPO}"
  local rel path
  for rel in "${EDGE_NGINX_PUBLIC_DIRS[@]}"; do
    path="$target_root/$rel"
    if [[ -d "$path" && ! -L "$path" ]]; then
      chmod 0755 "$path"
    fi
  done
  for rel in "${EDGE_NGINX_PUBLIC_FILES[@]}"; do
    path="$target_root/$rel"
    if [[ -f "$path" && ! -L "$path" ]]; then
      chmod 0644 "$path"
    fi
  done
}

mode=${1:-}
case "$mode" in
fix-nginx-permissions)
  ensure_edge_nginx_permissions "$ROOT_REPO"
  exit 0
  ;;
deploy)
  test "$#" = 3 || { echo "Usage: $0 deploy <branch> <40-char-sha>" >&2; exit 2; }
  BRANCH="$2"
  TARGET="$3"
  [[ "$TARGET" =~ ^[0-9a-f]{40}$ ]] || { echo "Target SHA must be 40 lowercase hex chars." >&2; exit 2; }
  TAG="staging-$TARGET"

  # Preflight resource and isolation checks BEFORE touching git, containers, or DB.
  check_resources "pre-pull"
  sudo sh scripts/staging/control.sh status
  check_db
  git check-ignore -q .env.staging
  git fetch origin "$BRANCH"
  test "$(git rev-parse FETCH_HEAD)" = "$TARGET"

  for svc in backend edge; do
    d pull "ghcr.io/ramihamed20/lockin-$svc:$TAG"
  done
  expected=$(sudo sed -n 's/^LOCKIN_OFFLINE_LEASE_PUBLIC_KEY=//p' .env.staging)
  built=$(d image inspect -f '{{index .Config.Labels "io.lockin.staging.offline-public-key"}}' "ghcr.io/ramihamed20/lockin-edge:$TAG")
  test -n "$expected" && test "$expected" = "$built"
  unset expected built
  check_resources "post-pull"

  BACKUP=$(mktemp -d "$BACKUP_ROOT/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
  echo "Backup directory: $BACKUP"
  git rev-parse HEAD > "$BACKUP/old-sha"
  git branch --show-current > "$BACKUP/old-branch"
  git status --porcelain > "$BACKUP/old-status"
  sudo cp -a .env.staging "$BACKUP/env.staging"
  if sudo test -f .runtime/staging/dev-enabled; then touch "$BACKUP/dev-enabled"; fi
  ids > "$BACKUP/running-ids"

  # Track whether database mutations (release/migrations) have started.
  db_modified=0
  git_changed=0

  on_error() {
    code=$?
    trap - ERR
    echo "Staging deployment failed (exit=$code, git_changed=$git_changed, db_modified=$db_modified)." >&2
    if (( db_modified == 0 )); then
      echo "Database was NOT modified; restoring previous code/env and restarting previous containers without pg_restore." >&2
      if (( git_changed == 1 )); then
        git switch --detach "$(cat "$BACKUP/old-sha")" >/dev/null 2>&1 || true
        ensure_edge_nginx_permissions "$ROOT_REPO" || true
        sudo cp -a "$BACKUP/env.staging" .env.staging || true
      fi
      while read -r id; do
        if [[ "$(d inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$id" 2>/dev/null || true)" = "$PROJECT" ]]; then
          d start "$id" >/dev/null || true
        fi
      done < "$BACKUP/running-ids"
    else
      echo "Database migration may have mutated lockin_staging; rollback with verified backup:" >&2
      printf 'bash %q rollback %q\n' "$0" "$BACKUP" >&2
    fi
    exit "$code"
  }
  trap on_error ERR

  # Pause staging apps (never production, never tunnel) and take verified DB backup.
  stop_staging_apps
  db=$(service_id db)
  check_db
  d exec "$db" sh -ec 'pg_dump -U "$POSTGRES_USER" -d lockin_staging -Fc' > "$BACKUP/db.dump"
  test -s "$BACKUP/db.dump"
  d exec -i "$db" pg_restore --list < "$BACKUP/db.dump" > "$BACKUP/db.list"
  grep -Eq 'dbname:[[:space:]]+lockin_staging[[:space:]]*$' "$BACKUP/db.list"
  sha256sum "$BACKUP/db.dump" > "$BACKUP/db.sha256"

  # Re-verify available memory right before code switch and migrations.
  check_resources "pre-migrate"

  if [[ -n "$(git status --porcelain)" ]]; then
    git stash push --include-untracked -m "Staging local changes before $TARGET"
    git rev-parse refs/stash > "$BACKUP/stash-sha"
  fi
  git switch --detach "$TARGET"
  ensure_edge_nginx_permissions "$ROOT_REPO"
  git_changed=1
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

  dc up -d --no-build --pull never db mailpit
  wait_healthy db
  db_modified=1
  dc run --rm -T --interactive=false --no-deps --pull never release
  dc run --rm -T --interactive=false --no-deps --pull never preflight
  dc up -d --no-deps --no-build --pull never backend edge
  wait_healthy backend
  d exec "$(service_id edge)" nginx -t
  sudo sh scripts/staging/control.sh status
  echo "Staging deployment healthy. Backup preserved at: $BACKUP"
  printf 'Rollback: bash %q rollback %q\n' "$0" "$BACKUP"
  ;;

rollback)
  test "$#" = 2 || { echo "Usage: $0 rollback <backup-dir>" >&2; exit 2; }
  BACKUP=$(realpath "$2")
  case "$BACKUP" in "$BACKUP_ROOT"/*) ;; *) echo "Backup path must be inside $BACKUP_ROOT" >&2; exit 2 ;; esac
  test -f "$BACKUP/old-sha" && test -f "$BACKUP/env.staging" && test -f "$BACKUP/db.sha256"
  sha256sum -c "$BACKUP/db.sha256"
  grep -Eq 'dbname:[[:space:]]+lockin_staging[[:space:]]*$' "$BACKUP/db.list"

  stop_staging_apps
  git switch --detach "$(cat "$BACKUP/old-sha")"
  old_branch=$(cat "$BACKUP/old-branch")
  if [[ -n "$old_branch" ]] && [[ "$(git rev-parse "$old_branch" 2>/dev/null || true)" = "$(cat "$BACKUP/old-sha")" ]]; then
    git switch "$old_branch"
  fi
  sudo cp -a "$BACKUP/env.staging" .env.staging
  if [[ -f "$BACKUP/dev-enabled" ]]; then sudo touch .runtime/staging/dev-enabled; else sudo rm -f .runtime/staging/dev-enabled; fi
  if [[ -f "$BACKUP/stash-sha" ]]; then git stash apply "$(cat "$BACKUP/stash-sha")"; fi
  ensure_edge_nginx_permissions "$ROOT_REPO"
  validate
  dc up -d --no-build --pull never db mailpit
  wait_healthy db
  check_db
  db=$(service_id db)
  d exec -i "$db" sh -ec 'test "$POSTGRES_DB" = lockin_staging; pg_restore --exit-on-error --clean --if-exists --create -U "$POSTGRES_USER" -d postgres' < "$BACKUP/db.dump"
  dc run --rm -T --interactive=false --no-deps --pull never release
  dc run --rm -T --interactive=false --no-deps --pull never preflight
  if [[ -f "$BACKUP/dev-enabled" ]]; then dc start frontend-dev; fi
  dc up -d --no-deps --no-build --pull never backend edge
  wait_healthy backend
  d exec "$(service_id edge)" nginx -t
  sudo sh scripts/staging/control.sh status
  echo "Previous staging code, environment, and database restored."
  ;;
*)
  echo "Usage: $0 deploy <branch> <40-char-sha> | rollback <backup-dir>" >&2
  exit 2
  ;;
esac
