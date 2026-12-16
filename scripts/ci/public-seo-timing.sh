#!/usr/bin/env bash
# Read-only public SEO timing probe. No credentials or private application URLs.
set -euo pipefail

origin="https://lockin.ly"
rounds="${1:-3}"
if [[ ! "$rounds" =~ ^[1-5]$ ]]; then
    echo "Usage: bash $0 [rounds: 1-5]" >&2
    exit 2
fi

paths=(/home/ /en/home/ /features/ /pricing/ /updates/ /robots.txt /sitemap.xml /llms.txt /llms-full.txt)
headers="$(mktemp)"
trap 'rm -f "$headers"' EXIT

for ((round=1; round<=rounds; round++)); do
    echo "=== Round $round ==="
    for path in "${paths[@]}"; do
        printf '%s ' "$path"
        if curl --silent --show-error --connect-timeout 8 --max-time 25 \
            --compressed --user-agent 'LockinPublicSeoTiming/1.0' \
            --dump-header "$headers" --output /dev/null \
            --write-out 'status=%{http_code} dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total} bytes=%{size_download}\n' \
            "$origin$path"; then
            grep -Ei '^(cf-cache-status|age|cache-control|content-encoding|x-robots-tag|location):' "$headers" | tr -d '\r' || true
        else
            echo "Request failed; inspect connectivity before changing cache settings."
        fi
    done
done
