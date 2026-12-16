#!/usr/bin/env bash
# Test the actual binaries, editorial rules and reference extraction; no live-site crawl.
set -euo pipefail
out="${1:?temporary output directory required}"
mkdir -p "$out/fixtures"
node scripts/seo/audit-copy.mjs "$out/export"
bash scripts/seo/install-audit-tools.sh "$out/bin"
printf '%s\n' 'هذه نقلة نوعية في التعليم.' > "$out/fixtures/example.ar.md"
printf '%s\n' 'A revolutionary learning experience.' > "$out/fixtures/example.en.md"
"$out/bin/vale" --config="$PWD/scripts/seo/.vale.ini" --output=JSON --no-exit "$out/fixtures" > "$out/vale-fixtures.json"
node --input-type=module - "$out/vale-fixtures.json" <<'JS'
import fs from "node:fs";
import assert from "node:assert/strict";
const alerts = Object.values(JSON.parse(fs.readFileSync(process.argv[2], "utf8"))).flat();
for (const rule of ["LockinArabic.Promotional", "LockinEnglish.Promotional"]) {
  assert(alerts.some(alert => alert.Check === rule), "Missing expected warning: " + rule);
}
JS
"$out/bin/vale" --config="$PWD/scripts/seo/.vale.ini" --output=JSON --no-exit "$out/export/copy" > "$out/vale-public.json"
node --input-type=module - "$out/vale-public.json" <<'JS'
import fs from "node:fs";
JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
JS
"$out/bin/lychee" --dump --exclude-all-private --no-progress "$out/export/references.txt" > "$out/links-extracted.txt"
node --input-type=module - "$out/export/references.txt" "$out/links-extracted.txt" <<'JS'
import fs from "node:fs";
import assert from "node:assert/strict";
const expected = fs.readFileSync(process.argv[2], "utf8").trim().split(/\r?\n/).filter(Boolean);
const output = fs.readFileSync(process.argv[3], "utf8");
assert(expected.length > 0, "No published academic references");
for (const url of expected) assert(output.includes(url), "Link extractor missed " + url);
JS
# Offline local files: verify both a passing and a deliberately broken link.
printf '%s\n' '[Local target](target.md)' > "$out/fixtures/links.md"
printf '%s\n' '# Local target' > "$out/fixtures/target.md"
"$out/bin/lychee" --offline --no-progress "$out/fixtures/links.md"
printf '%s\n' '[Missing local target](absent.md)' > "$out/fixtures/broken.md"
set +e
"$out/bin/lychee" --offline --no-progress "$out/fixtures/broken.md"
status=$?
set -e
# Lychee exit code 2 means unsuccessful link check (not a CLI/configuration error).
[[ "$status" -eq 2 ]] || { echo "Expected failed link check (2), got $status"; exit 1; }
echo "Vale bilingual rules and Lychee extraction/offline checks passed."
