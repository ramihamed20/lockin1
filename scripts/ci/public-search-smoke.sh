#!/bin/sh
# Check real Nginx responses in both supported production images.
set -eu
origin="${1:?origin is required}"
public_host="${2:?public host is required}"
static_only="${LOCKIN_SEARCH_STATIC_ONLY:-0}"
probe_dir="$(mktemp -d)"
trap 'rm -f "$probe_dir/headers" "$probe_dir/body" "$probe_dir/sitemap_urls"; rmdir "$probe_dir"' EXIT INT TERM
insecure=""
if [ "${LOCKIN_SEARCH_INSECURE:-0}" = "1" ]; then insecure="--insecure"; fi

fail() {
    printf 'PUBLIC_SEARCH_SMOKE_FAIL route=%s agent=%s assertion=%s detail=%s\n' "$1" "$2" "$3" "${4:-}" >&2
    exit 1
}

status_of() {
    # The optional TLS flag is for the isolated CI certificate.
    # shellcheck disable=SC2086
    curl $insecure --silent --show-error --max-time 15 \
        --header "Host: $public_host" --header "X-Forwarded-Proto: https" \
        --user-agent "$2" --dump-header "$probe_dir/headers" \
        --output "$probe_dir/body" --write-out '%{http_code}' "$origin$1"
}

head_status_of() {
    # shellcheck disable=SC2086
    curl $insecure --silent --show-error --max-time 15 --head \
        --header "Host: $public_host" --header "X-Forwarded-Proto: https" \
        --user-agent "$2" --dump-header "$probe_dir/headers" \
        --output /dev/null --write-out '%{http_code}' "$origin$1"
}

assert_header() {
    route="$1"
    agent="$2"
    label="$3"
    pattern="$4"
    grep -Eiq "$pattern" "$probe_dir/headers" || fail "$route" "$agent" "$label" "header pattern not matched: $pattern"
}

assert_body_fixed() {
    route="$1"
    agent="$2"
    label="$3"
    needle="$4"
    grep -Fq "$needle" "$probe_dir/body" || fail "$route" "$agent" "$label" "missing body text: $needle"
}

fetch_page() {
    status="$(status_of "$1" "$2")"
    if [ "$status" != "200" ]; then
        fail "$1" "$2" "http_200" "got $status"
    fi
}

check_indexable() {
    route="$1"
    agent="$2"
    fetch_page "$route" "$agent"
    assert_header "$route" "$agent" "content_type_html" '^Content-Type: text/html'
    assert_header "$route" "$agent" "x_robots_index" '^X-Robots-Tag: index, follow'
    if grep -Eiq '^X-Robots-Tag:.*noindex' "$probe_dir/headers"; then
        fail "$route" "$agent" "no_noindex_header" "X-Robots-Tag contains noindex"
    fi
    assert_header "$route" "$agent" "csp_present" '^Content-Security-Policy:'
    assert_header "$route" "$agent" "nosniff_present" '^X-Content-Type-Options: nosniff'
    assert_body_fixed "$route" "$agent" "index_meta" 'name="robots" content="index, follow'
    assert_body_fixed "$route" "$agent" "canonical_link" "rel=\"canonical\" href=\"https://lockin.ly$route\""
    assert_body_fixed "$route" "$agent" "brand_favicon" 'rel="icon" href="/favicon.ico"'
    assert_body_fixed "$route" "$agent" "brand_site_name" 'property="og:site_name" content="Lock-in"'
}

check_redirect() {
    from="$1"
    expected_location="$2"
    agent="$3"
    status="$(status_of "$from" "$agent")"
    [ "$status" = "308" ] || fail "$from" "$agent" "redirect_308" "got $status"
    tr -d '\r' < "$probe_dir/headers" | grep -Fixq "Location: $expected_location" \
        || fail "$from" "$agent" "redirect_location" "expected Location: $expected_location"
    head_status="$(head_status_of "$from" "$agent")"
    [ "$head_status" = "308" ] || fail "$from" "$agent" "head_redirect_308" "got $head_status"
    tr -d '\r' < "$probe_dir/headers" | grep -Fixq "Location: $expected_location" \
        || fail "$from" "$agent" "head_redirect_location" "expected Location: $expected_location"
}

for agent in Googlebot Bingbot OAI-SearchBot PerplexityBot Claude-SearchBot; do
    for page in features/notes features/active-study features/review features/questions help help/start-active-study; do
        check_indexable "/$page/" "$agent"
        assert_body_fixed "/$page/" "$agent" "h1_present" '<h1 itemprop="name">'
        assert_body_fixed "/$page/" "$agent" "schema_org" 'itemtype="https://schema.org/Organization"'
    done
    for card_route in /home/ /en/home/; do
        check_indexable "$card_route" "$agent"
        assert_body_fixed "$card_route" "$agent" "hreflang_ar" 'hreflang="ar" href="https://lockin.ly/home/"'
        assert_body_fixed "$card_route" "$agent" "hreflang_en" 'hreflang="en" href="https://lockin.ly/en/home/"'
        assert_body_fixed "$card_route" "$agent" "og_image" 'property="og:image"'
        assert_body_fixed "$card_route" "$agent" "json_ld_org" '"@type":"Organization"'
    done
    if [ "$static_only" = "0" ]; then
        for page in /about/ /medicine/ /dentistry/ /pricing/ /universities/ /en/features/; do
            check_indexable "$page" "$agent"
            assert_body_fixed "$page" "$agent" "h1_present" '<h1>'
            assert_body_fixed "$page" "$agent" "json_ld_org" '"@type": "Organization"'
        done
    fi
done

for asset in /public-search.css /public-search-tokens.css /public-site/site.css; do
    fetch_page "$asset" Googlebot
    assert_header "$asset" Googlebot "content_type_css" '^Content-Type: text/css'
done
fetch_page /public-site/entry.js Googlebot
assert_header /public-site/entry.js Googlebot "content_type_js" '^Content-Type: (application|text)/javascript'

fetch_page "/robots.txt" OAI-SearchBot
assert_body_fixed "/robots.txt" OAI-SearchBot "oai_searchbot" 'User-agent: OAI-SearchBot'
assert_body_fixed "/robots.txt" OAI-SearchBot "chatgpt_user" 'User-agent: ChatGPT-User'
assert_body_fixed "/robots.txt" OAI-SearchBot "allow_root" 'Allow: /
assert_body_fixed "/robots.txt" OAI-SearchBot "sitemap_line" 'Sitemap: https://lockin.ly/sitemap.xml'

fetch_page /robots.txt Googlebot-Image
awk '
    /^User-agent: / { agent = $2 }
    /^Allow: \/favicon[.]ico\$/ { allowed[agent] = 1 }
    END { exit !(allowed["*"] && allowed["Googlebot"]) }
' "$probe_dir/body" || fail "/robots.txt" Googlebot-Image "favicon_allowed"

fetch_page /favicon.ico Googlebot-Image
assert_header /favicon.ico Googlebot-Image "ico_type" '^Content-Type: image/(x-icon|vnd\.microsoft\.icon)'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /favicon.ico Googlebot-Image "direct_crawlable_icon"
fi
python3 - "$probe_dir/body" <<'PY' || fail /favicon.ico Googlebot-Image "ico_frames"
import struct
import sys
from pathlib import Path

image = Path(sys.argv[1]).read_bytes()
assert struct.unpack_from("<HHH", image) == (0, 1, 3)
dimensions = set()
for offset in range(6, 6 + 16 * 3, 16):
    width, height, _, _, _, bits, length, start = struct.unpack_from("<BBBBHHII", image, offset)
    assert bits == 32 and start + length <= len(image)
    assert image[start : start + 8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack_from(">II", image, start + 16) == (width, height)
    dimensions.add((width, height))
assert dimensions == {(48, 48), (96, 96), (192, 192)}
PY

fetch_page /icons/lockin-gold-512-v3.png Googlebot-Image
assert_header /icons/lockin-gold-512-v3.png Googlebot-Image "org_logo_type" '^Content-Type: image/png'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /icons/lockin-gold-512-v3.png Googlebot-Image "direct_crawlable_logo"
fi

for page in / /index.html; do
    fetch_page "$page" Googlebot
    assert_header "$page" Googlebot "app_shell_noindex_header" '^X-Robots-Tag: noindex'
    assert_body_fixed "$page" Googlebot "app_shell_noindex_meta" 'name="robots" content="noindex'
done

for page in /features/notes /help; do
    check_redirect "$page" "$page/" Googlebot
    check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
done
for page in /card /card/ /card/index.html /home /home/index.html /en /en/ /en/card /en/card/ /en/card/index.html /card/en /card/en/ /card/en/index.html /en/home /en/home/index.html; do
    case "$page" in
        /card|/card/|/card/index.html|/home|/home/index.html) canonical=/home/ ;;
        *) canonical=/en/home/ ;;
    esac
    check_redirect "$page" "$canonical" Googlebot
    query='src=qr&a=%2F&x=%D9%84&a=two+words'
    check_redirect "$page?$query" "$canonical?$query" Googlebot
done

if [ "$static_only" = "0" ]; then
    fetch_page "/sitemap.xml" Googlebot
    assert_header "/sitemap.xml" Googlebot "sitemap_xml" '^Content-Type: application/xml'
    for page in /home/ /en/home/ /help/ /pricing/ /en/study-tools/reader/; do
        assert_body_fixed "/sitemap.xml" Googlebot "sitemap_contains_$page" "<loc>https://lockin.ly$page</loc>"
    done
    for page in / /en/ /card/ /en/card/ /index.html; do
        if grep -Fq "<loc>https://lockin.ly$page</loc>" "$probe_dir/body"; then
            fail "/sitemap.xml" Googlebot "canonical_only" "unexpected URL $page"
        fi
    done
    if grep -Eq '/api/|/profile|/materials|/index\.html|#|/study-tools/(lock-in|friends|flashcards|ai|rescue)/' "$probe_dir/body"; then
        fail "/sitemap.xml" Googlebot "no_private_or_held_urls" "forbidden URL found in sitemap"
    fi

    # Verify every published URL in sitemap.xml responds 200 and is indexable.
    grep -Eo '<loc>https://lockin\.ly[^<]+</loc>' "$probe_dir/body" \
        | sed 's#<loc>https://lockin\.ly##; s#</loc>##' > "$probe_dir/sitemap_urls"
    while IFS= read -r sitemap_route; do
        [ -n "$sitemap_route" ] || continue
        check_indexable "$sitemap_route" Googlebot
    done < "$probe_dir/sitemap_urls"

    for page in /settings /about/private /study-tools/lock-in/ /en/study-tools/ai/ /study-tools/flashcards/; do
        status="$(status_of "$page" Googlebot)"
        [ "$status" = "404" ] || fail "$page" Googlebot "expected_404" "got $status"
        assert_header "$page" Googlebot "404_noindex_header" '^X-Robots-Tag: noindex'
        assert_body_fixed "$page" Googlebot "404_noindex_meta" 'name="robots" content="noindex'
    done

    for page in /about /medicine /dentistry /pricing /en/features; do
        check_redirect "$page" "$page/" Googlebot
        check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
    done
fi
printf 'Public search HTML, headers, sitemap and redirects pass.\n'

assert_body_fixed "/robots.txt" OAI-SearchBot "allow_app_noindex_crawl" 'Allow: /index.html
assert_body_fixed "/robots.txt" OAI-SearchBot "sitemap_line" 'Sitemap: https://lockin.ly/sitemap.xml'

fetch_page /robots.txt Googlebot-Image
awk '
    /^User-agent: / { agent = $2 }
    /^Allow: \/favicon[.]ico\$/ { allowed[agent] = 1 }
    END { exit !(allowed["*"] && allowed["Googlebot"]) }
' "$probe_dir/body" || fail "/robots.txt" Googlebot-Image "favicon_allowed"

fetch_page /favicon.ico Googlebot-Image
assert_header /favicon.ico Googlebot-Image "ico_type" '^Content-Type: image/(x-icon|vnd\.microsoft\.icon)'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /favicon.ico Googlebot-Image "direct_crawlable_icon"
fi
python3 - "$probe_dir/body" <<'PY' || fail /favicon.ico Googlebot-Image "ico_frames"
import struct
import sys
from pathlib import Path

image = Path(sys.argv[1]).read_bytes()
assert struct.unpack_from("<HHH", image) == (0, 1, 3)
dimensions = set()
for offset in range(6, 6 + 16 * 3, 16):
    width, height, _, _, _, bits, length, start = struct.unpack_from("<BBBBHHII", image, offset)
    assert bits == 32 and start + length <= len(image)
    assert image[start : start + 8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack_from(">II", image, start + 16) == (width, height)
    dimensions.add((width, height))
assert dimensions == {(48, 48), (96, 96), (192, 192)}
PY

fetch_page /icons/lockin-gold-512-v3.png Googlebot-Image
assert_header /icons/lockin-gold-512-v3.png Googlebot-Image "org_logo_type" '^Content-Type: image/png'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /icons/lockin-gold-512-v3.png Googlebot-Image "direct_crawlable_logo"
fi

for page in / /index.html; do
    fetch_page "$page" Googlebot
    assert_header "$page" Googlebot "app_shell_noindex_header" '^X-Robots-Tag: noindex'
    assert_body_fixed "$page" Googlebot "app_shell_noindex_meta" 'name="robots" content="noindex'
done

for page in /features/notes /help; do
    check_redirect "$page" "$page/" Googlebot
    check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
done
for page in /card /card/ /card/index.html /home /home/index.html /en /en/ /en/card /en/card/ /en/card/index.html /card/en /card/en/ /card/en/index.html /en/home /en/home/index.html; do
    case "$page" in
        /card|/card/|/card/index.html|/home|/home/index.html) canonical=/home/ ;;
        *) canonical=/en/home/ ;;
    esac
    check_redirect "$page" "$canonical" Googlebot
    query='src=qr&a=%2F&x=%D9%84&a=two+words'
    check_redirect "$page?$query" "$canonical?$query" Googlebot
done

if [ "$static_only" = "0" ]; then
    fetch_page "/sitemap.xml" Googlebot
    assert_header "/sitemap.xml" Googlebot "sitemap_xml" '^Content-Type: application/xml'
    for page in /home/ /en/home/ /help/ /pricing/ /en/study-tools/reader/; do
        assert_body_fixed "/sitemap.xml" Googlebot "sitemap_contains_$page" "<loc>https://lockin.ly$page</loc>"
    done
    for page in / /en/ /card/ /en/card/ /index.html; do
        if grep -Fq "<loc>https://lockin.ly$page</loc>" "$probe_dir/body"; then
            fail "/sitemap.xml" Googlebot "canonical_only" "unexpected URL $page"
        fi
    done
    if grep -Eq '/api/|/profile|/materials|/index\.html|#|/study-tools/(lock-in|friends|flashcards|ai|rescue)/' "$probe_dir/body"; then
        fail "/sitemap.xml" Googlebot "no_private_or_held_urls" "forbidden URL found in sitemap"
    fi

    # Verify every published URL in sitemap.xml responds 200 and is indexable.
    grep -Eo '<loc>https://lockin\.ly[^<]+</loc>' "$probe_dir/body" \
        | sed 's#<loc>https://lockin\.ly##; s#</loc>##' > "$probe_dir/sitemap_urls"
    while IFS= read -r sitemap_route; do
        [ -n "$sitemap_route" ] || continue
        check_indexable "$sitemap_route" Googlebot
    done < "$probe_dir/sitemap_urls"

    for page in /settings /about/private /study-tools/lock-in/ /en/study-tools/ai/ /study-tools/flashcards/; do
        status="$(status_of "$page" Googlebot)"
        [ "$status" = "404" ] || fail "$page" Googlebot "expected_404" "got $status"
        assert_header "$page" Googlebot "404_noindex_header" '^X-Robots-Tag: noindex'
        assert_body_fixed "$page" Googlebot "404_noindex_meta" 'name="robots" content="noindex'
    done

    for page in /about /medicine /dentistry /pricing /en/features; do
        check_redirect "$page" "$page/" Googlebot
        check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
    done
fi
printf 'Public search HTML, headers, sitemap and redirects pass.\n'

assert_body_fixed "/robots.txt" OAI-SearchBot "allow_home" 'Allow: /home/
assert_body_fixed "/robots.txt" OAI-SearchBot "sitemap_line" 'Sitemap: https://lockin.ly/sitemap.xml'

fetch_page /robots.txt Googlebot-Image
awk '
    /^User-agent: / { agent = $2 }
    /^Allow: \/favicon[.]ico\$/ { allowed[agent] = 1 }
    END { exit !(allowed["*"] && allowed["Googlebot"]) }
' "$probe_dir/body" || fail "/robots.txt" Googlebot-Image "favicon_allowed"

fetch_page /favicon.ico Googlebot-Image
assert_header /favicon.ico Googlebot-Image "ico_type" '^Content-Type: image/(x-icon|vnd\.microsoft\.icon)'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /favicon.ico Googlebot-Image "direct_crawlable_icon"
fi
python3 - "$probe_dir/body" <<'PY' || fail /favicon.ico Googlebot-Image "ico_frames"
import struct
import sys
from pathlib import Path

image = Path(sys.argv[1]).read_bytes()
assert struct.unpack_from("<HHH", image) == (0, 1, 3)
dimensions = set()
for offset in range(6, 6 + 16 * 3, 16):
    width, height, _, _, _, bits, length, start = struct.unpack_from("<BBBBHHII", image, offset)
    assert bits == 32 and start + length <= len(image)
    assert image[start : start + 8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack_from(">II", image, start + 16) == (width, height)
    dimensions.add((width, height))
assert dimensions == {(48, 48), (96, 96), (192, 192)}
PY

fetch_page /icons/lockin-gold-512-v3.png Googlebot-Image
assert_header /icons/lockin-gold-512-v3.png Googlebot-Image "org_logo_type" '^Content-Type: image/png'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /icons/lockin-gold-512-v3.png Googlebot-Image "direct_crawlable_logo"
fi

for page in / /index.html; do
    fetch_page "$page" Googlebot
    assert_header "$page" Googlebot "app_shell_noindex_header" '^X-Robots-Tag: noindex'
    assert_body_fixed "$page" Googlebot "app_shell_noindex_meta" 'name="robots" content="noindex'
done

for page in /features/notes /help; do
    check_redirect "$page" "$page/" Googlebot
    check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
done
for page in /card /card/ /card/index.html /home /home/index.html /en /en/ /en/card /en/card/ /en/card/index.html /card/en /card/en/ /card/en/index.html /en/home /en/home/index.html; do
    case "$page" in
        /card|/card/|/card/index.html|/home|/home/index.html) canonical=/home/ ;;
        *) canonical=/en/home/ ;;
    esac
    check_redirect "$page" "$canonical" Googlebot
    query='src=qr&a=%2F&x=%D9%84&a=two+words'
    check_redirect "$page?$query" "$canonical?$query" Googlebot
done

if [ "$static_only" = "0" ]; then
    fetch_page "/sitemap.xml" Googlebot
    assert_header "/sitemap.xml" Googlebot "sitemap_xml" '^Content-Type: application/xml'
    for page in /home/ /en/home/ /help/ /pricing/ /en/study-tools/reader/; do
        assert_body_fixed "/sitemap.xml" Googlebot "sitemap_contains_$page" "<loc>https://lockin.ly$page</loc>"
    done
    for page in / /en/ /card/ /en/card/ /index.html; do
        if grep -Fq "<loc>https://lockin.ly$page</loc>" "$probe_dir/body"; then
            fail "/sitemap.xml" Googlebot "canonical_only" "unexpected URL $page"
        fi
    done
    if grep -Eq '/api/|/profile|/materials|/index\.html|#|/study-tools/(lock-in|friends|flashcards|ai|rescue)/' "$probe_dir/body"; then
        fail "/sitemap.xml" Googlebot "no_private_or_held_urls" "forbidden URL found in sitemap"
    fi

    # Verify every published URL in sitemap.xml responds 200 and is indexable.
    grep -Eo '<loc>https://lockin\.ly[^<]+</loc>' "$probe_dir/body" \
        | sed 's#<loc>https://lockin\.ly##; s#</loc>##' > "$probe_dir/sitemap_urls"
    while IFS= read -r sitemap_route; do
        [ -n "$sitemap_route" ] || continue
        check_indexable "$sitemap_route" Googlebot
    done < "$probe_dir/sitemap_urls"

    for page in /settings /about/private /study-tools/lock-in/ /en/study-tools/ai/ /study-tools/flashcards/; do
        status="$(status_of "$page" Googlebot)"
        [ "$status" = "404" ] || fail "$page" Googlebot "expected_404" "got $status"
        assert_header "$page" Googlebot "404_noindex_header" '^X-Robots-Tag: noindex'
        assert_body_fixed "$page" Googlebot "404_noindex_meta" 'name="robots" content="noindex'
    done

    for page in /about /medicine /dentistry /pricing /en/features; do
        check_redirect "$page" "$page/" Googlebot
        check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
    done
fi
printf 'Public search HTML, headers, sitemap and redirects pass.\n'

assert_body_fixed "/robots.txt" OAI-SearchBot "sitemap_line" 'Sitemap: https://lockin.ly/sitemap.xml'

fetch_page /robots.txt Googlebot-Image
awk '
    /^User-agent: / { agent = $2 }
    /^Allow: \/favicon[.]ico\$/ { allowed[agent] = 1 }
    END { exit !(allowed["*"] && allowed["Googlebot"]) }
' "$probe_dir/body" || fail "/robots.txt" Googlebot-Image "favicon_allowed"

fetch_page /favicon.ico Googlebot-Image
assert_header /favicon.ico Googlebot-Image "ico_type" '^Content-Type: image/(x-icon|vnd\.microsoft\.icon)'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /favicon.ico Googlebot-Image "direct_crawlable_icon"
fi
python3 - "$probe_dir/body" <<'PY' || fail /favicon.ico Googlebot-Image "ico_frames"
import struct
import sys
from pathlib import Path

image = Path(sys.argv[1]).read_bytes()
assert struct.unpack_from("<HHH", image) == (0, 1, 3)
dimensions = set()
for offset in range(6, 6 + 16 * 3, 16):
    width, height, _, _, _, bits, length, start = struct.unpack_from("<BBBBHHII", image, offset)
    assert bits == 32 and start + length <= len(image)
    assert image[start : start + 8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack_from(">II", image, start + 16) == (width, height)
    dimensions.add((width, height))
assert dimensions == {(48, 48), (96, 96), (192, 192)}
PY

fetch_page /icons/lockin-gold-512-v3.png Googlebot-Image
assert_header /icons/lockin-gold-512-v3.png Googlebot-Image "org_logo_type" '^Content-Type: image/png'
if grep -Eiq '^Location:|^X-Robots-Tag:.*(noindex|noimageindex)' "$probe_dir/headers"; then
    fail /icons/lockin-gold-512-v3.png Googlebot-Image "direct_crawlable_logo"
fi

for page in / /index.html; do
    fetch_page "$page" Googlebot
    assert_header "$page" Googlebot "app_shell_noindex_header" '^X-Robots-Tag: noindex'
    assert_body_fixed "$page" Googlebot "app_shell_noindex_meta" 'name="robots" content="noindex'
done

for page in /features/notes /help; do
    check_redirect "$page" "$page/" Googlebot
    check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
done
for page in /card /card/ /card/index.html /home /home/index.html /en /en/ /en/card /en/card/ /en/card/index.html /card/en /card/en/ /card/en/index.html /en/home /en/home/index.html; do
    case "$page" in
        /card|/card/|/card/index.html|/home|/home/index.html) canonical=/home/ ;;
        *) canonical=/en/home/ ;;
    esac
    check_redirect "$page" "$canonical" Googlebot
    query='src=qr&a=%2F&x=%D9%84&a=two+words'
    check_redirect "$page?$query" "$canonical?$query" Googlebot
done

if [ "$static_only" = "0" ]; then
    fetch_page "/sitemap.xml" Googlebot
    assert_header "/sitemap.xml" Googlebot "sitemap_xml" '^Content-Type: application/xml'
    for page in /home/ /en/home/ /help/ /pricing/ /en/study-tools/reader/; do
        assert_body_fixed "/sitemap.xml" Googlebot "sitemap_contains_$page" "<loc>https://lockin.ly$page</loc>"
    done
    for page in / /en/ /card/ /en/card/ /index.html; do
        if grep -Fq "<loc>https://lockin.ly$page</loc>" "$probe_dir/body"; then
            fail "/sitemap.xml" Googlebot "canonical_only" "unexpected URL $page"
        fi
    done
    if grep -Eq '/api/|/profile|/materials|/index\.html|#|/study-tools/(lock-in|friends|flashcards|ai|rescue)/' "$probe_dir/body"; then
        fail "/sitemap.xml" Googlebot "no_private_or_held_urls" "forbidden URL found in sitemap"
    fi

    # Verify every published URL in sitemap.xml responds 200 and is indexable.
    grep -Eo '<loc>https://lockin\.ly[^<]+</loc>' "$probe_dir/body" \
        | sed 's#<loc>https://lockin\.ly##; s#</loc>##' > "$probe_dir/sitemap_urls"
    while IFS= read -r sitemap_route; do
        [ -n "$sitemap_route" ] || continue
        check_indexable "$sitemap_route" Googlebot
    done < "$probe_dir/sitemap_urls"

    for page in /settings /about/private /study-tools/lock-in/ /en/study-tools/ai/ /study-tools/flashcards/; do
        status="$(status_of "$page" Googlebot)"
        [ "$status" = "404" ] || fail "$page" Googlebot "expected_404" "got $status"
        assert_header "$page" Googlebot "404_noindex_header" '^X-Robots-Tag: noindex'
        assert_body_fixed "$page" Googlebot "404_noindex_meta" 'name="robots" content="noindex'
    done

    for page in /about /medicine /dentistry /pricing /en/features; do
        check_redirect "$page" "$page/" Googlebot
        check_redirect "$page?src=qr&a=1&a=2" "$page/?src=qr&a=1&a=2" Googlebot
    done
fi
printf 'Public search HTML, headers, sitemap and redirects pass.\n'
