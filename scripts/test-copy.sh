#!/usr/bin/env bash
# The disposable test copy of this checkout, on 127.0.0.1:8112 (project ohprueba, its own data and images): where every
# change is tried before it is released, never production (docs/RELEASING.md).
#
#   scripts/test-copy.sh up        build this checkout and start it, empty, with password sign-in for browser tests
#   scripts/test-copy.sh invite    the first account's invite code
#   scripts/test-copy.sh down      stop it and drop its data
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="${XDG_CACHE_HOME:-$HOME/.cache}/openhealth-test"
export OH_TEST_DIR="$dir"
compose() { docker compose -f "$root/deploy/docker-compose.test.yml" "$@"; }
case "${1:-up}" in
  up)
    mkdir -p "$dir/data"
    printf 'ORIGIN=http://localhost:8112\nINVITE_ONLY=1\nPASSWORD_LOGIN=1\n' > "$dir/test.env"
    compose up -d --build
    for i in $(seq 1 30); do curl -fsS 127.0.0.1:8112/api/health >/dev/null 2>&1 && break; sleep 1; done
    echo "test copy on http://localhost:8112 (open it as localhost: that is its ORIGIN)" ;;
  invite) compose exec -T api cat /data/first-invite ;;
  down)
    compose down
    # Its data is written by the container's user: removed from a container too
    docker run --rm -v "$dir:/w" alpine rm -rf /w/data /w/test.env ;;
  *) echo "usage: scripts/test-copy.sh up | invite | down" >&2; exit 1 ;;
esac
