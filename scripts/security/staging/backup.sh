#!/bin/sh
set -eu
umask 077
case "${1:-}" in full|diff) ;; *) exit 2 ;; esac
test "$(id -un)" = postgres
test -f /etc/lockin-staging-backup.enabled
export PGBACKREST_REPO1_CIPHER_PASS="$(cat /run/secrets/staging_backup_cipher)"
test -n "$PGBACKREST_REPO1_CIPHER_PASS"
pgbackrest --stanza=lockin-staging check
pgbackrest --stanza=lockin-staging --type="$1" backup
pgbackrest --stanza=lockin-staging info >/dev/null
