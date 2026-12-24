#!/usr/bin/env bash
# Publishes a version of openHealth (docs/RELEASING.md): from main, with CI green.
#
#   scripts/release.sh 0.4.0-beta.1    a beta: a GitHub pre-release, only for whoever turned on "I want betas"
#   scripts/release.sh 0.4.0           a stable release, for everyone
#
# It sets the version (frontend/package.json, api/package.json), turns CHANGELOG.md's "## Unreleased" into this
# version's section, commits "Release <version>", tags v<version> and pushes both: the tag makes CI publish the server's
# images (.github/workflows/images.yml). Then it builds the signed APK from that commit (the key never leaves this
# server) and publishes the GitHub release with it and its checksum, and checks the release carries what the in-app
# updater needs. Production is updated apart, with scripts/deploy.sh <version>.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
die() { echo "release: $*" >&2; exit 1; }

v="${1:-}"; v="${v#v}"
[[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+(-beta\.([1-9]|[1-8][0-9]|9[0-8]))?$ ]] || die "usage: scripts/release.sh 1.2.3 | 1.2.3-beta.4 (betas 1 to 98)"
beta=false; [[ $v == *-beta.* ]] && beta=true

[ "$(git branch --show-current)" = main ] || die "releases are made from main (merge the branch first)"
[ -z "$(git status --porcelain)" ] || die "commit or drop what is not committed first"
git fetch -q origin main --tags
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || die "main is not the same as origin/main: push or pull first"
git rev-parse -q --verify "refs/tags/v$v" >/dev/null && die "v$v exists already"
# Higher than every version released so far (Android only takes a higher one)
last=$(git tag -l 'v*' | sed 's/^v//; s/-beta\./~beta./' | sort -V | tail -1 | sed 's/~beta\./-beta./')
if [ -n "$last" ] && [ "$(printf '%s\n%s\n' "$last" "$v" | sed 's/-beta\./~beta./' | sort -V | tail -1 | sed 's/~beta\./-beta./')" != "$v" ]; then
  die "v$v is not after v$last"
fi
sha=$(git rev-parse HEAD)
ci=$(gh run list --commit "$sha" --workflow test.yml --json status,conclusion -q '.[0] | .status + " " + .conclusion')
[ "$ci" = "completed success" ] || die "CI on this commit is \"${ci:-not run}\", not green"

# What goes in it: CHANGELOG.md's Unreleased section
notes=$(awk '/^## Unreleased/{f=1; next} /^## /{f=0} f' CHANGELOG.md | sed -e '/./,$!d' -e :a -e '/^\n*$/{$d;N;ba' -e '}')
[ -n "$notes" ] || die "nothing under \"## Unreleased\" in CHANGELOG.md"
# A stable release says what its betas brought too
if ! $beta; then
  base="${v%%-*}"
  betas=$(awk -v b="## $base-beta." 'index($0, b) == 1 {f=1; print; next} /^## /{f=0} f' CHANGELOG.md)
  [ -n "$betas" ] && notes="$notes"$'\n\n'"Since the betas:"$'\n\n'"$betas"
fi

today=$(date +%F)
for f in frontend/package.json api/package.json; do
  sed -i "0,/^  \"version\": \".*\",$/s//  \"version\": \"$v\",/" "$f"
  grep -q "^  \"version\": \"$v\",$" "$f" || die "could not set the version in $f"
done
sed -i "0,/^## Unreleased$/s//## Unreleased\n\n## $v — $today/" CHANGELOG.md
git add frontend/package.json api/package.json CHANGELOG.md
git commit -q -m "Release $v"
git tag -a "v$v" -m "openHealth $v"
for i in 1 2 3 4; do git push -q origin main "v$v" && break || { [ $i = 4 ] && die "could not push"; sleep $((i * 2)); }; done
echo "tagged v$v: CI is publishing the images (gh run watch)"

# The APK of that very commit
scripts/android.sh apk >/dev/null
out=frontend/android/app/build/release-out
flags=(--title "openHealth $v" --notes "$notes" --verify-tag)
if $beta; then flags+=(--prerelease); else flags+=(--latest); fi
gh release create "v$v" "$out/openHealth.apk" "$out/openHealth.apk.sha256" "${flags[@]}" >/dev/null

# What the updater needs: the APK and its checksum, and they match
names=$(gh release view "v$v" --json assets -q '.assets[].name' | sort | tr '\n' ' ')
[ "$names" = "openHealth.apk openHealth.apk.sha256 " ] || die "the release carries \"$names\", not the APK and its checksum"
want=$(cut -d' ' -f1 "$out/openHealth.apk.sha256")
got=$(curl -fsSL "https://github.com/antoni-heredia/openHealth/releases/download/v$v/openHealth.apk.sha256" | cut -d' ' -f1)
[ "$want" = "$got" ] || die "the published checksum is not the APK's"
echo "published v$v ($($beta && echo beta || echo stable)): https://github.com/antoni-heredia/openHealth/releases/tag/v$v"
echo "next, once the Images workflow is done: scripts/deploy.sh $v"
