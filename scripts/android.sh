#!/usr/bin/env bash
# Builds the Android app in a container (scripts/android/Dockerfile): no Android Studio needed.
#
#   scripts/android.sh build          web bundle + cap sync + debug APK  → frontend/android/app/build/outputs/apk/debug/
#   scripts/android.sh test           the native unit tests
#   scripts/android.sh install [IP:PORT]  build and install on a phone over wireless debugging (adb in the container)
#   scripts/android.sh keystore       make the release key, once (kept in ~/.local/share/openhealth-android: BACK IT UP)
#   scripts/android.sh apk            the signed APK of this checkout, with the release key here
#   scripts/android.sh unsigned       the same without the signature (GitHub builds and signs a release's: docs/RELEASING.md)
#   scripts/android.sh <command…>     anything else, inside the container at /app
#
# Gradle's cache lives in ~/.cache/openhealth-android (safe to delete); adb's key and the release key in
# ~/.local/share/openhealth-android. With the release key there, install puts the signed build on the phone (the one
# the releases are, so the phone can update from them); without it, the debug one.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/openhealth-android"
data="${XDG_DATA_HOME:-$HOME/.local/share}/openhealth-android"
mkdir -p "$cache" "$data"
docker build -q -t openhealth-android "$root/scripts/android" > /dev/null 2>&1 || docker build -t openhealth-android "$root/scripts/android"
run() {
  local tty=(); [ -t 0 ] && tty=(-t)
  docker run --rm -i "${tty[@]}" --init --network host --user "$(id -u):$(id -g)" \
    -e HOME=/data -e ANDROID_USER_HOME=/data/.android -e GRADLE_USER_HOME=/cache -e npm_config_cache=/cache/npm \
    -v "$root:/app" -v "$cache:/cache" -v "$data:/data" -w /app openhealth-android "$@"
}
signing="$data/release-signing.properties"
if [ -f "$signing" ]; then variant=Release; apk=app/build/outputs/apk/release/app-release.apk
else variant=Debug; apk=app/build/outputs/apk/debug/app-debug.apk; fi
bundle='cd frontend && npm ci --no-audit --no-fund >/dev/null && npx vite build >/dev/null && npx cap sync android >/dev/null'
case "${1:-build}" in
  build) run bash -c "$bundle && cd android && ./gradlew --console=plain assemble$variant" ;;
  keystore)
    [ -f "$signing" ] && { echo "There is a release key already: $signing" >&2; exit 1; }
    # A random password, written only to the properties file (never printed)
    run bash -c 'set -e; umask 077; p=$(head -c 32 /dev/urandom | base64 | tr -d "/+=" | head -c 32)
      keytool -genkeypair -keystore /data/release.jks -alias openhealth -keyalg RSA -keysize 4096 -validity 36500 \
        -dname "CN=openHealth" -storepass "$p" -keypass "$p" >/dev/null 2>&1
      printf "storeFile=/data/release.jks\nstorePassword=%s\nkeyAlias=openhealth\nkeyPassword=%s\n" "$p" "$p" > /data/release-signing.properties'
    echo "Release key made: $data/release.jks (and its passwords in $signing). Back both up: without them no phone can update." ;;
  apk)
    # The signed APK of this checkout, as a release carries it: frontend/android/app/build/release-out/openHealth.apk and
    # its .sha256. Releases get theirs from GitHub; this is for a phone, or for a day without GitHub's
    [ -f "$signing" ] || { echo "No release key: scripts/android.sh keystore first" >&2; exit 1; }
    run bash -c "$bundle && cd android && ./gradlew --console=plain assembleRelease"
    out="$root/frontend/android/app/build/release-out"; rm -rf "$out"; mkdir -p "$out"
    cp "$root/frontend/android/app/build/outputs/apk/release/app-release.apk" "$out/openHealth.apk"
    (cd "$out" && sha256sum openHealth.apk > openHealth.apk.sha256)
    echo "$out/openHealth.apk" ;;
  unsigned)
    # The release APK without its signature, for GitHub to build where the key is not (.github/workflows/apk.yml); then scripts/sign-apk.sh
    run bash -c "$bundle && cd android && OH_SIGNING=/none ./gradlew --console=plain assembleRelease"
    out="$root/frontend/android/app/build/release-out"; rm -rf "$out"; mkdir -p "$out"
    cp "$root/frontend/android/app/build/outputs/apk/release/app-release-unsigned.apk" "$out/"
    echo "$out/app-release-unsigned.apk" ;;
  release) echo 'Releases are made by scripts/release.sh <version> now (docs/RELEASING.md)' >&2; exit 1 ;;
  test) run bash -c "$bundle && cd android && ./gradlew --console=plain testDebugUnitTest" ;;
  install)
    # The phone: the one adb finds over wireless debugging (mDNS), or the IP:PORT given. adb may list it twice
    # (by mDNS name and by address), so one serial is picked
    target="${2:-}"
    run bash -c "$bundle && cd android && ./gradlew --console=plain assemble$variant && \
      adb start-server >/dev/null 2>&1; ${target:+adb connect $target >/dev/null;} \
      for i in 1 2 3 4 5 6 7 8 9 10; do adb devices | awk 'NR>1 && \$2==\"device\"' | grep -q . && break; \
        adb mdns services 2>/dev/null | awk '/_adb-tls-connect/ {print \$NF}' | while read -r d; do adb connect \$d >/dev/null 2>&1; done; sleep 1; done; \
      s=\$(adb devices | awk 'NR>1 && \$2==\"device\" {print \$1; exit}'); \
      [ -n \"\$s\" ] || { echo 'No phone found: turn on wireless debugging, or give its IP:PORT' >&2; exit 1; }; \
      adb -s \$s install -r $apk && \
      adb -s \$s shell monkey -p com.toniheredia.openhealth -c android.intent.category.LAUNCHER 1 >/dev/null" ;;
  *) run "$@" ;;
esac
