#!/usr/bin/env bash
# Checks the APK of the mobile app and signs it for a release. Used by the job "Sign Android app"
# of .github/workflows/release.yml, which gets the APK from another job, so no code of a
# dependency ever runs next to the key.
#
#   scripts/sign-apk.sh <built.apk> <signed.apk>
#
# Needs ANDROID_HOME, and from the GitHub environment android-signing:
#   ANDROID_KEYSTORE_BASE64    the keystore (PKCS12, one key), as base64
#   ANDROID_KEYSTORE_PASSWORD  its password
#   ANDROID_CERT_SHA256        the SHA-256 fingerprint of its certificate, which is public. Android
#                              refuses an update signed with any other key.
set -euo pipefail

IN="$1"
OUT="$2"
fail() {
  echo "::error::$1" >&2
  exit 1
}

for name in ANDROID_HOME ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_CERT_SHA256; do
  [ -n "${!name:-}" ] || fail "$name is not set."
done
TOOLS="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -n 1)"

# ── Is it the app, and a build for release? ──────────────────
VERSION="$(node -p 'require("./package.json").version')"
BADGING="$("$TOOLS/aapt2" dump badging "$IN")"
MANIFEST="$("$TOOLS/aapt2" dump xmltree --file AndroidManifest.xml "$IN")"
head -n 1 <<< "$BADGING"
grep -q "^package: name='app.skysend' .*versionName='$VERSION'" <<< "$BADGING" ||
  fail "The APK is not app.skysend $VERSION."
if grep -q "^application-debuggable" <<< "$BADGING"; then fail "The APK is debuggable."; fi
if grep -Eq "usesCleartextTraffic.*=(true|0xffffffff)" <<< "$MANIFEST"; then
  fail "The APK talks to servers without TLS, it was built with SKYSEND_DEV_HTTP."
fi

# ── Sign ─────────────────────────────────────────────────────
umask 077
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
base64 --decode <<< "$ANDROID_KEYSTORE_BASE64" > "$DIR/release.p12"
# Replaces the signature with the debug key that the Gradle build of Expo leaves.
"$TOOLS/apksigner" sign --ks "$DIR/release.p12" --ks-type PKCS12 \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD --v4-signing-enabled false --out "$OUT" "$IN"
chmod 644 "$OUT"

# ── Is it signed with the right key? ─────────────────────────
normal() { tr -d ': \n' | tr '[:upper:]' '[:lower:]'; }
SIGNED="$("$TOOLS/apksigner" verify --print-certs "$OUT" | sed -n 's/.*certificate SHA-256 digest: //p' | sort -u)"
if [ "$(normal <<< "$SIGNED")" != "$(normal <<< "$ANDROID_CERT_SHA256")" ]; then
  rm -f "$OUT"
  fail "The APK is signed with another key ($SIGNED) than ANDROID_CERT_SHA256 names."
fi
"$TOOLS/zipalign" -c -P 16 4 "$OUT" || fail "The APK is not aligned."
echo "Signed $OUT for app.skysend $VERSION, certificate $SIGNED."
