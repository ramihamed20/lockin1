# Single-image build for a managed container host: the SPA, the Django API and
# nginx in one container, on one origin. The VPS deployment uses the separate
# backend/ and frontend/ images through compose.production.yaml; both are built
# from this same source with the same release contract.

# Debian provides the native runtime support expected by Vite's build tooling.
FROM node:24.16.0-bookworm-slim AS frontend-build

WORKDIR /frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
# Install the package-manager version declared by the frontend explicitly. This
# avoids Corepack signature/key drift in hosted Docker builders.
RUN npm install --global pnpm@11.19.0 --loglevel=error
RUN pnpm --version && pnpm install --frozen-lockfile --reporter=append-only
COPY frontend ./
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ARG VITE_OFFLINE_LEASE_PUBLIC_KEY
ENV VITE_OFFLINE_LEASE_PUBLIC_KEY=$VITE_OFFLINE_LEASE_PUBLIC_KEY
# Validate against the full read-only checkout; evidence never enters runtime layers.
RUN --mount=type=bind,target=/lockin-source \
    LOCKIN_PUBLIC_EVIDENCE_ROOT=/lockin-source pnpm build && node check-public-build.mjs

FROM python:3.13.14-slim AS backend-dependency-metadata

WORKDIR /metadata
COPY backend/pyproject.toml ./
RUN python -c "import pathlib, tomllib; dependencies = tomllib.loads(pathlib.Path('pyproject.toml').read_text())['project']['dependencies']; pathlib.Path('requirements.txt').write_text(''.join(f'{item}\n' for item in dependencies))"

FROM python:3.13.14-slim AS backend-dependency-wheels

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build
COPY --from=backend-dependency-metadata /metadata/requirements.txt ./
RUN python -m pip wheel --wheel-dir=/wheels --requirement requirements.txt

FROM python:3.13.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    MALLOC_ARENA_MAX=2 \
    MALLOC_TRIM_THRESHOLD_=131072 \
    PORT=10000

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        nginx gettext-base \
        libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 fonts-noto-core \
    && rm -rf /var/lib/apt/lists/* /etc/nginx/sites-enabled/default

# Debian ships an nginx.conf written for a root master: it declares `user
# www-data` and `pid /run/nginx.pid`. Neither survives contact with this image,
# where the master runs as uid 10001.
#
# The pid path is the one that breaks the build outright. /run is not writable
# by that user, and the entry point used to redirect it with `nginx -g "pid
# /tmp/nginx.pid;"` -- but nginx rejects a duplicate `pid` directive, so the
# override has to replace the declaration rather than sit beside it.
#
# The user directive is only a warning (a non-root master ignores it), but
# removing it states the intent and keeps the start-up log clean.
RUN sed -ri 's|^\s*user\s+[^;]+;|# user directive removed: this master runs unprivileged|' \
        /etc/nginx/nginx.conf \
    && sed -ri 's|^\s*pid\s+[^;]+;|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf \
    && grep -qx 'pid /tmp/nginx.pid;' /etc/nginx/nginx.conf \
    && ! grep -qE '^\s*user\s+[^;]+;' /etc/nginx/nginx.conf

RUN addgroup --system --gid 10001 lockin \
    && adduser --system --uid 10001 --ingroup lockin --home /home/lockin lockin

WORKDIR /app
RUN --mount=type=bind,from=backend-dependency-wheels,source=/wheels,target=/tmp/wheels \
    --mount=type=bind,from=backend-dependency-metadata,source=/metadata/requirements.txt,target=/tmp/requirements.txt \
    python -m pip install --no-index --find-links=/tmp/wheels --requirement /tmp/requirements.txt \
    && mkdir -p /app/media /app/staticfiles /srv/lockin/app
COPY backend/pyproject.toml backend/README.md ./
COPY backend/apps ./apps
COPY backend/config ./config
COPY backend/platform_core ./platform_core
COPY backend/manage.py ./
RUN python -m pip install --no-deps .

COPY --from=frontend-build /frontend/dist /srv/lockin/app
COPY deploy/container-host/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/container-host/start.sh /usr/local/bin/lockin-start
RUN chmod 0555 /usr/local/bin/lockin-start

# nginx and Gunicorn both run unprivileged. The listener is above 1024, and the
# writable paths below are the only state either process needs.
#
# Deliberately no /var/cache/nginx: that path belongs to the Alpine and official
# nginx images. This stage installs Debian's nginx, which compiles its temporary
# paths under /var/lib/nginx and never creates a cache directory, so chown'ing
# it failed the build outright. Nothing in this deployment sets proxy_cache_path
# or overrides a *_temp_path either, so /var/lib/nginx below is the whole of it.
RUN chown -R lockin:lockin \
        /app/media \
        /app/staticfiles \
        /etc/nginx/conf.d \
        /var/lib/nginx \
        /var/log/nginx

USER 10001:10001
EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/lockin-start"]
