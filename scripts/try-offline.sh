#!/usr/bin/env bash
# Tries the app without its server, and the server back: in a browser, and as the phone app with a made-up scale and band
# (scripts/fake-phone.mjs). Against the test copy (scripts/test-copy.sh up, just started and empty), which goes down and up
# meanwhile. docs/ARCHITECTURE.md#without-the-server
#
#   scripts/try-offline.sh [folder]   its screenshots go there (~/.cache/openhealth-test/offline)
#   OH_OLD_VERSION=0.4.0-beta.17      also the real update: a phone that published version left on its own
#   OH_PARTS=web,phone,update         only some of it
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/openhealth-test"
out="$(realpath -m "${1:-$cache/offline}")"
version=1.66.0 web=ohprueba-web-1
mkdir -p "$out" "$cache/playwright" "$cache/app" "$cache/old-app"
rm -f "$out/server.want" "$out/server.is"

# The app's own files, as the phone has them in it: this checkout's, and the published version's
files() { local c; c="$(docker create "$1")"; rm -rf "${2:?}"; mkdir -p "$2"; docker cp -q "$c:/srv/app/." "$2"; docker rm "$c" >/dev/null; }
files openhealth-web:test "$cache/app"
old=(); if [ -n "${OH_OLD_VERSION:-}" ]; then files "ghcr.io/antoni-heredia/openhealth-web:$OH_OLD_VERSION" "$cache/old-app"; old=(-e OH_OLD_APP=/old-app); fi

# Where the test copy passes /api to: the api, or a port where nobody listens, for a 502 page of nginx's own
passes_to() { docker exec "$web" sh -c "sed -i 's#proxy_pass http://[^;]*;#proxy_pass http://$1;#' /etc/nginx/conf.d/default.conf && nginx -s reload"; }
# The script says how it wants the server, and this puts it so
serve() {
  local want is=
  while sleep 0.1; do
    want="$(cat "$out/server.want" 2>/dev/null || true)"
    if [ -z "$want" ] || [ "$want" = "$is" ]; then continue; fi
    case "$want" in
      up) docker start "$web" && passes_to api:3000 ;;
      proxy) docker start "$web" && passes_to 127.0.0.1:9 ;;
      down) docker stop -t 1 "$web" ;;
    esac >/dev/null 2>&1 || true
    is="$want"; echo "$is" > "$out/server.is"
  done
}
serve & serving=$!
trap 'kill $serving 2>/dev/null || true; { docker start "$web" && passes_to api:3000; } >/dev/null 2>&1 || true' EXIT

invite="${OH_INVITE:-$("$root/scripts/test-copy.sh" invite 2>/dev/null || true)}"
docker run --rm --network host --user "$(id -u):$(id -g)" -e HOME=/tmp -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
  -e OH_URL="${OH_URL:-http://localhost:8112}" -e OH_THEME="${OH_THEME:-dark}" -e OH_INVITE="$invite" -e OH_PARTS="${OH_PARTS:-web,phone,update}" "${old[@]}" \
  -v "$root/core:/w/core:ro" -v "$root/scripts:/w/scripts:ro" -v "$cache/playwright:/w/node_modules" -v "$cache/app:/app:ro" -v "$cache/old-app:/old-app:ro" -v "$out:/out" -w /w \
  "mcr.microsoft.com/playwright:v$version-noble" sh -c \
  "[ -d node_modules/playwright ] || (cd /tmp && npm i --no-save --no-audit --no-fund --prefix /tmp/pw playwright@$version >/dev/null && cp -r /tmp/pw/node_modules/. /w/node_modules/); node scripts/try-offline.mjs"
echo "screenshots in $out"
