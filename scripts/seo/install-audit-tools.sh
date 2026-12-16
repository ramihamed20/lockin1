#!/usr/bin/env bash
set -euo pipefail
[[ "$(uname -s)" == Linux && "$(uname -m)" == x86_64 ]] || { echo "Linux x86_64 required"; exit 2; }
dest="${1:?destination directory required}"
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
install_release() {
  local name="$1" url="$2" digest="$3" binary
  mkdir "$tmp/$name"
  curl --fail --silent --show-error --location --proto '=https' --max-time 120 "$url" -o "$tmp/$name.tar.gz"
  printf '%s  %s\n' "$digest" "$tmp/$name.tar.gz" | sha256sum --check -
  tar -xzf "$tmp/$name.tar.gz" -C "$tmp/$name"
  binary="$(find "$tmp/$name" -type f -name "$name" -print -quit)"
  [[ -n "$binary" ]]
  install -m 0755 "$binary" "$dest/$name"
}
install_release vale 'https://github.com/vale-cli/vale/releases/download/v3.32.0/vale_3.32.0_Linux_64-bit.tar.gz' '2ef171fe912ba94b3d0c41460920140484704c78d5fcb21207b7279938124252'
install_release lychee 'https://github.com/lycheeverse/lychee/releases/download/lychee-v0.24.2/lychee-x86_64-unknown-linux-gnu.tar.gz' '1f4e0ef7f6554a6ed33dd7ac144fb2e1bbed98598e7af973042fc5cd43951c9a'
"$dest/vale" --version
"$dest/lychee" --version
