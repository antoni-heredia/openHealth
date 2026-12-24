#!/usr/bin/env bash
# Puts a published version in production on server-legion: CI's images of that release (docs/RELEASING.md).
#
#   scripts/deploy.sh 0.4.0          that version (a beta too: 0.4.0-beta.1)
#   scripts/deploy.sh                which version runs now
#
# Going back is deploying the version before. A version with a database migration leaves a copy of the database as it
# was in data/snapshots/pre-migration-<n>.db before migrating (api/db.js): going back past it means restoring that copy.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
compose() { docker compose -p openhealth -f deploy/docker-compose.prod.yml --env-file .env "$@"; }
if [ $# -eq 0 ]; then
  echo "running: $(cat deploy/.deployed 2>/dev/null || echo 'not deployed with this script')"
  curl -fsS 127.0.0.1:8110/api/health && echo
  exit 0
fi
v="${1#v}"
[[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+(-beta\.[0-9]+)?$ ]] || { echo "a version is 1.2.3 or 1.2.3-beta.4" >&2; exit 1; }
for img in api web; do
  docker manifest inspect "ghcr.io/antoni-heredia/openhealth-$img:$v" >/dev/null 2>&1 \
    || { echo "ghcr.io/antoni-heredia/openhealth-$img:$v is not published (yet): is the Images workflow done?" >&2; exit 1; }
done
OH_VERSION="$v" compose pull -q
OH_VERSION="$v" compose up -d
echo "$v" > deploy/.deployed
for i in $(seq 1 30); do
  got=$(curl -fsS 127.0.0.1:8110/api/health 2>/dev/null || true)
  case "$got" in *"\"version\":\"$v\""*) echo "openHealth $v is up"; exit 0;; esac
  sleep 2
done
echo "openHealth $v did not answer as $v: docker compose -p openhealth logs api" >&2
exit 1
