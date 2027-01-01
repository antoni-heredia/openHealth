#!/usr/bin/env bash
# Signs an APK built without the key (scripts/android.sh unsigned), and checks whose signature it carries. The apk workflow
# runs it, apart from everything that builds: no npm and no Gradle here. docs/RELEASING.md
#
#   ANDROID_KEYSTORE=<the keystore, base64> ANDROID_KEYSTORE_PASSWORD=… scripts/sign-apk.sh in.apk out.apk [certificate's SHA-256]
set -euo pipefail
in="${1:?}" out="${2:?}" want="${3:-}"
: "${ANDROID_KEYSTORE:?}" "${ANDROID_KEYSTORE_PASSWORD:?}"
tools="${BUILD_TOOLS:-$(ls -d "${ANDROID_HOME:?}"/build-tools/*/ | sort -V | tail -1)}"
umask 077
dir="$(mktemp -d)"; trap 'rm -rf "${dir:?}"' EXIT
printf %s "$ANDROID_KEYSTORE" | base64 -d > "$dir/release.jks"
"$tools/apksigner" sign --ks "$dir/release.jks" --ks-key-alias openhealth --ks-pass env:ANDROID_KEYSTORE_PASSWORD \
  --v2-signing-enabled true --v3-signing-enabled false --v4-signing-enabled false --out "$dir/signed.apk" "$in"
got="$("$tools/apksigner" verify --print-certs "$dir/signed.apk" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')"
# Gradle leaves it aligned, and signing must not undo it: Android refuses a misaligned one
"$tools/zipalign" -c -p 4 "$dir/signed.apk" || { echo "sign-apk: misaligned" >&2; exit 1; }
[ -n "$got" ] || { echo "sign-apk: the signature does not verify" >&2; exit 1; }
# Another key would leave every phone unable to update
if [ -n "$want" ] && [ "$got" != "$want" ]; then echo "sign-apk: signed with $got, and phones only take $want" >&2; exit 1; fi
install -m 644 "$dir/signed.apk" "$out"
echo "signed by $got"
