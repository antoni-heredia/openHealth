#!/usr/bin/env bash
# Tries the band's screens without a phone or a band: the test copy (scripts/test-copy.sh up, just started and empty) in a
# browser that believes it is a phone, with an H59 made of code at the other end (scripts/try-band.mjs). docs/BANDS.md
#
#   scripts/try-band.sh [folder]      its screenshots go there (~/.cache/openhealth-test/band)
#   OH_THEME=light                    in the light colours
#   OH_OLD_URL=… OH_OLD_INVITE=…      also against a server from before bands (an older image, elsewhere)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/openhealth-test"
out="$(realpath -m "${1:-$cache/band}")"
version=1.66.0
mkdir -p "$out" "$cache/playwright"
invite="${OH_INVITE:-$("$root/scripts/test-copy.sh" invite 2>/dev/null || true)}"
docker run --rm --network host --user "$(id -u):$(id -g)" -e HOME=/tmp -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
  -e OH_URL="${OH_URL:-http://localhost:8112}" -e OH_THEME="${OH_THEME:-dark}" -e OH_INVITE="$invite" -e OH_OLD_URL="${OH_OLD_URL:-}" -e OH_OLD_INVITE="${OH_OLD_INVITE:-}" \
  -v "$root/core:/w/core:ro" -v "$root/scripts:/w/scripts:ro" -v "$cache/playwright:/w/node_modules" -v "$out:/out" -w /w \
  "mcr.microsoft.com/playwright:v$version-noble" sh -c \
  "[ -d node_modules/playwright ] || (cd /tmp && npm i --no-save --no-audit --no-fund --prefix /tmp/pw playwright@$version >/dev/null && cp -r /tmp/pw/node_modules/. /w/node_modules/); node scripts/try-band.mjs"
echo "screenshots in $out"
