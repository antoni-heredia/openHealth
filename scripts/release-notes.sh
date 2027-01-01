#!/usr/bin/env bash
# What a version brought, from CHANGELOG.md: the notes of its GitHub release. A stable one says what its betas brought too.
#
#   scripts/release-notes.sh 0.4.0
set -euo pipefail
cd "$(dirname "$0")/.."
v="${1:?scripts/release-notes.sh <version>}"
section() { awk -v h="$1" 'index($0, h) == 1 {f=1; if (all) print; next} /^## /{f=0} f' all="${2:-}" CHANGELOG.md | sed -e '/./,$!d' -e :a -e '/^\n*$/{$d;N;ba' -e '}'; }
notes="$(section "## $v ")"
[ -n "$notes" ] || { echo "release-notes: nothing for $v in CHANGELOG.md" >&2; exit 1; }
printf '%s\n' "$notes"
case "$v" in *-beta.*) ;; *)
  betas="$(section "## ${v%%-*}-beta." 1)"
  if [ -n "$betas" ]; then printf '\nSince the betas:\n\n%s\n' "$betas"; fi ;;
esac
