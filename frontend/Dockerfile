FROM node:24.16.0-bookworm-slim AS build

WORKDIR /app

COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN npm install --global pnpm@11.19.0 --loglevel=error \
    && pnpm install --frozen-lockfile --reporter=append-only

COPY frontend .

ARG VITE_API_BASE_URL=/api/v1
ARG VITE_APP_VERSION=local
ARG VITE_SUPPORT_EMAIL
ARG VITE_LEGAL_ENTITY
ARG VITE_LEGAL_ADDRESS
ARG VITE_LEGAL_JURISDICTION
ARG VITE_POLICY_VERSION
ARG VITE_OFFLINE_LEASE_PUBLIC_KEY
ARG VITE_STAGING_FINANCIAL_PREVIEW=false
ARG VITE_WALLET_PILOT=false
ARG VITE_WALLET_LIVE=false
ARG VITE_COSMETICS_PREVIEW=false

# Legal identity and a support destination are launch requirements. They are
# intentionally public build values, never secrets.
#
# The postal address is the exception, and deliberately so. PublicInfoPage
# renders it conditionally, so the application has always been able to omit
# it. An individual running this without a registered company has no address
# to publish that is not their home, and requiring one leaves two ways out:
# publish that, or invent something. The second is exactly what the
# placeholder check below exists to prevent, so the requirement was working
# against itself. The address stays optional here, and a placeholder is still
# rejected whenever one is supplied.
RUN test -n "$VITE_SUPPORT_EMAIL" \
    && test -n "$VITE_LEGAL_ENTITY" \
    && test -n "$VITE_LEGAL_JURISDICTION" \
    && test -n "$VITE_POLICY_VERSION" \
    && test -n "$VITE_OFFLINE_LEASE_PUBLIC_KEY" \
    && case "$VITE_SUPPORT_EMAIL" in *@*.*) ;; *) echo "VITE_SUPPORT_EMAIL must be a valid public contact" >&2; exit 1;; esac \
    && case "$VITE_APP_VERSION" in local|replace-*) echo "VITE_APP_VERSION must be an immutable release identifier" >&2; exit 1;; *) ;; esac \
    && for value in "$VITE_LEGAL_ENTITY" "$VITE_LEGAL_ADDRESS" "$VITE_LEGAL_JURISDICTION" "$VITE_POLICY_VERSION"; do \
         case "$value" in Replace*|replace-*) echo "Legal and policy build values must be approved, not placeholders" >&2; exit 1;; esac; \
       done

ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_APP_VERSION=$VITE_APP_VERSION \
    VITE_SUPPORT_EMAIL=$VITE_SUPPORT_EMAIL \
    VITE_LEGAL_ENTITY=$VITE_LEGAL_ENTITY \
    VITE_LEGAL_ADDRESS=$VITE_LEGAL_ADDRESS \
    VITE_LEGAL_JURISDICTION=$VITE_LEGAL_JURISDICTION \
    VITE_POLICY_VERSION=$VITE_POLICY_VERSION \
    VITE_OFFLINE_LEASE_PUBLIC_KEY=$VITE_OFFLINE_LEASE_PUBLIC_KEY \
    VITE_STAGING_FINANCIAL_PREVIEW=$VITE_STAGING_FINANCIAL_PREVIEW \
    VITE_WALLET_PILOT=$VITE_WALLET_PILOT \
    VITE_WALLET_LIVE=$VITE_WALLET_LIVE \
    VITE_COSMETICS_PREVIEW=$VITE_COSMETICS_PREVIEW

# Vite copies public/ into dist/ verbatim. Those files -- about 18 MB of theme
# art, icons and video -- rarely change, while the built bundle changes every
# release. Splitting them lets the image ship them as their own layer, which a
# release that only changes code reuses instead of downloading again. A file is
# moved out only when it is byte-identical to its public/ source, so anything
# the build generated or overrode stays with the bundle.
# Full checkout evidence is a build-only read-only mount, not served content.
RUN --mount=type=bind,target=/lockin-source \
    LOCKIN_PUBLIC_EVIDENCE_ROOT=/lockin-source pnpm build \
    && node check-public-build.mjs \
    && mkdir -p /app/dist-public \
    && cd /app/public \
    && find . -type f -exec sh -c 'for file do \
         if cmp -s "$file" "/app/dist/$file"; then \
           mkdir -p "/app/dist-public/$(dirname "$file")" && mv "/app/dist/$file" "/app/dist-public/$file"; \
         fi; \
       done' sh {} +

FROM nginx:1.30.9-alpine3.24 AS runtime

# Apply available fixes from the supported Alpine release before dropping privileges.
RUN apk upgrade --no-cache \
    && apk add --no-cache \
        'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' \
        'ssl_client>=1.37.0-r35'

# The edge runs unprivileged, which is a correctness requirement and not only a
# hardening preference.
#
# nginx creates its temporary-path directories at start-up. When the master runs
# as root with a `user` directive set, it then chowns each one to that user --
# and that chown needs CAP_CHOWN, which the production container drops with
# `cap_drop: ALL`. On the container's freshly mounted tmpfs the directories never
# already exist, so the chown always runs, fails with EPERM, and nginx exits
# before it ever binds a port. A read-only root filesystem with all capabilities
# dropped therefore cannot run a root nginx master at all.
#
# Running the master unprivileged removes the operation rather than the
# restriction: nginx leaves the configured user unset when it is not root
# (src/core/nginx.c), and ngx_create_paths() skips the chown entirely for an
# unset user (src/core/ngx_file.c). Nothing needs CAP_CHOWN, and nothing needs
# to be granted back.
#
# 10001 is the same identity the backend and single-host images use, so the
# collected-static volume is readable and there is one uid to grant on the host.
# BusyBox adduser/addgroup, so short flags only: the GNU long options the
# Debian-based images use are not recognised here.
RUN addgroup -S -g 10001 lockin \
    && adduser -S -u 10001 -G lockin -H -D lockin

COPY frontend/nginx/nginx.conf /etc/nginx/nginx.conf
COPY frontend/nginx/cloudflare-real-ip.conf /etc/nginx/conf.d/00-cloudflare-real-ip.conf
COPY frontend/nginx/default.conf /etc/nginx/conf.d/default.conf
# Stable public assets first, then the release's bundle. Together they are
# exactly the dist/ tree `pnpm build` produced.
COPY --from=build /app/dist-public /usr/share/nginx/html
COPY --from=build /app/dist /usr/share/nginx/html

# Both listeners are above 1024, so binding needs no capability either.
USER 10001:10001
EXPOSE 8080 8443

CMD ["nginx", "-g", "daemon off;"]
