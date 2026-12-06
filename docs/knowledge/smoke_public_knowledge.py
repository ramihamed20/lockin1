#!/usr/bin/env python3
"""Read-only, targeted smoke test for a deployed Lock-in public knowledge build.

Run from a repository checkout against a laptop/staging URL. No account session,
no writes, no provider calls, and no CI workflow. For authenticated staging use
LOCKIN_PREVIEW_USER / LOCKIN_PREVIEW_PASSWORD from the local environment only.
"""
import argparse
import base64
import json
import os
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[2]
CONTENT = ROOT / "backend/apps/public_site"
ORIGIN = "https://lockin.ly"
FOUNDER_LINKEDIN = "https://www.linkedin.com/in/rami-hamad-0672b93a0"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.meta = {}
        self.canonicals = []
        self.h1 = 0
        self.lang = ""
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "html":
            self.lang = a.get("lang", "")
        elif tag == "h1":
            self.h1 += 1
        elif tag == "a":
            self.links.append(a.get("href", ""))
        elif tag == "meta" and "name" in a:
            self.meta[a["name"]] = a.get("content", "")
        elif tag == "link" and a.get("rel") == "canonical":
            self.canonicals.append(a.get("href", ""))


def path_for(key, language):
    prefix = "/en" if language == "en" else ""
    if key.startswith("tool-"):
        return prefix + "/study-tools/" + key[5:] + "/"
    if key.startswith("learn-"):
        return prefix + "/learn/" + key[6:] + "/"
    return prefix + "/" + key + "/"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", help="Explicit URL for the running preview")
    parser.add_argument("--production", action="store_true",
                        help="Expect production index headers and sitemap (read-only)")
    parser.add_argument("--timeout", type=float, default=15)
    args = parser.parse_args()
    base = args.base_url.rstrip("/")
    parsed = urlsplit(base)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.path or parsed.query or parsed.fragment or parsed.username:
        parser.error("Provide only an HTTP(S) origin, without credentials or a path.")
    user = os.environ.get("LOCKIN_PREVIEW_USER")
    password = os.environ.get("LOCKIN_PREVIEW_PASSWORD")
    if bool(user) != bool(password):
        parser.error("Provide both preview credentials or neither.")
    if user and parsed.scheme != "https" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        parser.error("Preview authentication requires HTTPS or loopback.")
    headers = {"User-Agent": "Lock-in-knowledge-smoke/1", "Accept": "*/*"}
    if user and password:
        headers["Authorization"] = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()
    opener = build_opener(NoRedirect())
    failures = []
    checks = 0
    def check(condition, name):
        nonlocal checks
        checks += 1
        if not condition:
            failures.append(name)

    def get(path):
        try:
            response = opener.open(Request(base + path, headers=headers), timeout=args.timeout)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read().decode("utf-8", errors="replace")

    registry = json.loads((CONTENT / "feature_registry.json").read_text(encoding="utf-8"))
    held = {f["page_key"] for f in registry["features"] if not f["public_indexable"]}
    expected = set()
    # The app root must be the app shell, not the public Card.
    status, h, body = get("/")
    check(status == 200 and 'id="root"' in body, "root app shell")
    for lang in ("ar", "en"):
        pages = json.loads((CONTENT / f"pages.{lang}.json").read_text(encoding="utf-8"))
        home = path_for("home", lang)
        status, h, body = get(home)
        check(status == 200 and ORIGIN + home in Page(body).canonicals, home + " canonical")
        expected.add(ORIGIN + home)
        if not args.production:
            check("noindex" in h.get("X-Robots-Tag", "").lower(), home + " preview noindex")
        old = "/en/card/" if lang == "en" else "/card/"
        status, h, _ = get(old + "?src=smoke")
        check(status in (301, 308) and h.get("Location") in (home + "?src=smoke", base + home + "?src=smoke"), old + " permanent redirect")
        for key in pages:
            if key == "home":
                continue
            path = path_for(key, lang)
            status, h, body = get(path)
            if key in held:
                check(status == 404 and "noindex" in h.get("X-Robots-Tag", "").lower(), path + " held")
                continue
            check(status == 200, path + " status")
            if key == "founder":
                check(FOUNDER_LINKEDIN in Page(body).links, path + " LinkedIn link")
                check(FOUNDER_LINKEDIN in body and '"sameAs"' in body, path + " profile structured data")
            page = Page(body)
            check(page.lang == lang and page.h1 == 1, path + " locale and H1")
            check(page.canonicals == [ORIGIN + path], path + " canonical")
            check("Set-Cookie" not in h, path + " no session cookie")
            robots = h.get("X-Robots-Tag", "").lower()
            check(("index" in robots and "noindex" not in robots) if args.production else "noindex" in robots, path + " robots")
            expected.add(ORIGIN + path)
            if key.startswith(("tool-", "learn-")):
                md = path.rstrip("/") + ".md"
                status, h, body = get(md)
                check(status == 200 and h.get("Content-Type", "").startswith("text/markdown"), md + " type/status")
                check("noindex" in h.get("X-Robots-Tag", "").lower(), md + " noindex")
                check("Source: " + ORIGIN + path in body, md + " source")
    for path in ("/llms.txt", "/llms-full.txt"):
        status, h, body = get(path)
        check(status == 200 and h.get("Content-Type", "").startswith("text/plain"), path + " type/status")
        check(FOUNDER_LINKEDIN in body, path + " founder profile link")
        check("Set-Cookie" not in h, path + " no session cookie")
        check("noindex" in h.get("X-Robots-Tag", "").lower(), path + " noindex")
        for url in expected:
            if "/study-tools/" in url and not url.endswith("/study-tools/") or "/learn/" in url and not url.endswith("/learn/"):
                check(url in body, path + " missing " + url)
        for lang in ("ar", "en"):
            for key in held:
                check(ORIGIN + path_for(key, lang) not in body, path + " held " + key)
    status, _, body = get("/sitemap.xml")
    if args.production:
        check(status == 200, "production sitemap status")
        if status == 200:
            urls = [e.text for e in ElementTree.fromstring(body).findall("{*}url/{*}loc")]
            check(len(urls) == len(set(urls)), "unique sitemap URLs")
            check(expected <= set(urls), "sitemap contains published pages")
    else:
        check(status == 404, "preview sitemap blocked")
    report = {"origin": base, "mode": "production" if args.production else "preview",
              "checks": checks, "passed": checks - len(failures), "failed": failures}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
