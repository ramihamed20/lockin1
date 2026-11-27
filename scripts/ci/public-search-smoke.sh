#!/bin/sh
# Check real Nginx responses in both supported production images.
set -eu
origin="${1:?origin is required}"
public_host="${2:?public host is required}"
static_only="${LOCKIN_SEARCH_STATIC_ONLY:-0}"
probe_dir="$(mktemp -d)"
trap 'rm -f "$probe_dir/headers" "$probe_dir/body"; rmdir "$probe_dir"' EXIT INT TERM
insecure=""
if [ "${LOCKIN_SEARCH_INSECURE:-0}" = "1" ]; then insecure="--insecure"; fi

status_of() {
    # The optional TLS flag is for the isolated CI certificate.
    # shellcheck disable=SC2086
    curl $insecure --silent --show-error --max-time 15 \
        --header "Host: $public_host" --header "X-Forwarded-Proto: https" \
        --user-agent "$2" --dump-header "$probe_dir/headers" \
        --output "$probe_dir/body" --write-out '%{http_code}' "$origin$1"
}

fetch_page() {
    status="$(status_of "$1" "$2")"
    if [ "$status" != "200" ]; then
        printf 'Expected public HTTP 200: %s %s, got %s\n' "$2" "$1" "$status" >&2
        exit 1
    fi
}

check_indexable() {
    fetch_page "$1" "$2"
    grep -Eiq '^Content-Type: text/html' "$probe_dir/headers"
    grep -Eiq '^X-Robots-Tag: index, follow' "$probe_dir/headers"
    if grep -Eiq '^X-Robots-Tag:.*noindex' "$probe_dir/headers"; then
        printf 'Public page carries noindex: %s %s\n' "$2" "$1" >&2
        exit 1
    fi
    grep -Eiq '^Content-Security-Policy:' "$probe_dir/headers"
    grep -Eiq '^X-Content-Type-Options: nosniff' "$probe_dir/headers"
    grep -Fq "rel=\"canonical\" href=\"https://lockin.ly$1\"" "$probe_dir/body"
}

for agent in Googlebot Bingbot OAI-SearchBot PerplexityBot Claude-SearchBot; do
    for page in features/notes features/active-study features/review features/questions help help/start-active-study; do
        check_indexable "/$page/" "$agent"
        grep -Fq '<h1 itemprop="name">' "$probe_dir/body"
        grep -Fq 'itemtype="https://schema.org/Organization"' "$probe_dir/body"
    done
    check_indexable /card/ "$agent"
    if [ "$static_only" = "0" ]; then
        for page in / /about/ /medicine/ /dentistry/ /pricing/ /universities/ /en/features/; do
            check_indexable "$page" "$agent"
            grep -Fq '<h1>' "$probe_dir/body"
            grep -Fq '"@type": "Organization"' "$probe_dir/body"
        done
    fi
done

for asset in /public-search.css /public-search-tokens.css /public-site/site.css; do
    fetch_page "$asset" Googlebot
    grep -Eiq '^Content-Type: text/css' "$probe_dir/headers"
done

fetch_page "/robots.txt" OAI-SearchBot
grep -Fq 'User-agent: OAI-SearchBot' "$probe_dir/body"
grep -Fq 'Allow: /$' "$probe_dir/body"
grep -Fq 'Sitemap: https://lockin.ly/sitemap.xml' "$probe_dir/body"

fetch_page /index.html Googlebot
grep -Eiq '^X-Robots-Tag: noindex' "$probe_dir/headers"
grep -Fq 'name="robots" content="noindex' "$probe_dir/body"

for page in /card /features/notes /help; do
    [ "$(status_of "$page" Googlebot)" = "308" ]
    tr -d '\r' < "$probe_dir/headers" | grep -Fixq "Location: $page/"
done

if [ "$static_only" = "0" ]; then
    fetch_page "/sitemap.xml" Googlebot
    grep -Eiq '^Content-Type: application/xml' "$probe_dir/headers"
    for page in / /en/ /card/ /en/card/ /help/ /pricing/ /en/study-tools/reader/; do
        grep -Fq "<loc>https://lockin.ly$page</loc>" "$probe_dir/body"
    done
    if grep -Eq '/api/|/profile|/materials|/index\.html|#' "$probe_dir/body"; then exit 1; fi

    for page in /settings /about/private; do
        [ "$(status_of "$page" Googlebot)" = "404" ]
        grep -Eiq '^X-Robots-Tag: noindex' "$probe_dir/headers"
        grep -Fq 'name="robots" content="noindex' "$probe_dir/body"
    done

    for page in /about /medicine /dentistry /pricing /en/features; do
        [ "$(status_of "$page" Googlebot)" = "308" ]
    done
fi
printf 'Public search HTML, headers and redirects pass.\n'
