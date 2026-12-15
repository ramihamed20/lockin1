#!/bin/sh
# Validate the exact published backend digest against a disposable PostgreSQL.
# No staging or production connection, volumes, credentials or network.
set -eu
image=${1:?Pass the backend image digest}
case "$image" in
  ghcr.io/ramihamed20/lockin-backend@sha256:*) ;;
  *) echo 'Expected the Lock-in backend image digest' >&2; exit 1 ;;
esac
suffix="${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-$$"
network="lockin-backend-smoke-$suffix"
db="lockin-backend-db-$suffix"
cleanup() {
  docker rm -f "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
docker network create --internal "$network" >/dev/null
trap cleanup EXIT
trap 'exit 1' INT TERM
docker run -d --name "$db" --network "$network" \
  -e POSTGRES_DB=lockin_test -e POSTGRES_USER=lockin_owner \
  -e POSTGRES_PASSWORD=ci-only-backend-smoke postgres:18.4-alpine >/dev/null
ready=0
for i in $(seq 1 60); do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U lockin_owner -d lockin_test >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" != 1 ]; then
  docker logs --tail 50 "$db" >&2
  exit 1
fi
docker run --rm --network "$network" \
  -e DJANGO_SETTINGS_MODULE=config.settings.test \
  -e DJANGO_SECRET_KEY=ci-only-django-secret-key-not-for-production \
  -e POSTGRES_DB=lockin_test -e POSTGRES_USER=lockin_owner \
  -e POSTGRES_PASSWORD=ci-only-backend-smoke -e POSTGRES_HOST="$db" \
  -e POSTGRES_PORT=5432 --entrypoint sh "$image" -ec '
    python -m pip check
    python manage.py check
    python manage.py migrate --noinput
    python -c "import os, io, django, psycopg, cryptography; from weasyprint import HTML; from pypdf import PdfReader; assert os.getuid() == 10001; assert django.get_version() == \"5.2.20\"; pdf = HTML(string=\"<p>Lock-in اختبار</p>\").write_pdf(); assert pdf.startswith(b\"%PDF-\"); assert len(PdfReader(io.BytesIO(pdf)).pages) == 1"
  '
