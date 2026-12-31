#!/usr/bin/env bash
# Checks the archive of the iOS app and signs it for the App Store. Used by the job "Sign and
# upload" of .github/workflows/ios-build.yml, which gets the archive from another job, so no code of a
# dependency ever runs next to the certificate.
#
#   scripts/sign-ios.sh <SkySend.xcarchive> <build number> <signed.ipa>
#
# Needs a Mac with Xcode, and from the GitHub environment app-store:
#   IOS_CERTIFICATE_BASE64     the certificate "Apple Distribution" with its key (PKCS12), as base64
#   IOS_CERTIFICATE_PASSWORD   its password
#   IOS_PROFILE_APP_BASE64     the App Store profile of app.skysend, as base64
#   IOS_PROFILE_SHARE_BASE64   the one of app.skysend.share, the extension in the share menu
# Certificate and profiles are valid for a year. New ones change nothing for the people who have
# the app, since Apple signs what the store hands out.
set -euo pipefail

ARCHIVE="$1"
BUILD="$2"
OUT="$3"
APP_ID="app.skysend"
SHARE_ID="app.skysend.share"

fail() {
  echo "::error::$1" >&2
  exit 1
}
plist() { /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null || true; }

for name in IOS_CERTIFICATE_BASE64 IOS_CERTIFICATE_PASSWORD IOS_PROFILE_APP_BASE64 IOS_PROFILE_SHARE_BASE64; do
  [ -n "${!name:-}" ] || fail "$name is not set."
done

# ── Is it the app? ───────────────────────────────────────────
# Apple takes only the three numbers of a version.
VERSION="$(node -p 'require("./package.json").version.replace(/-.*/, "")')"
APP="$(find "$ARCHIVE/Products/Applications" -maxdepth 1 -name '*.app')"
SHARE="$(find "$APP/PlugIns" -maxdepth 1 -name '*.appex')"
check_bundle() {
  local info="$1/Info.plist"
  [ "$(plist "$info" CFBundleIdentifier)" = "$2" ] || fail "$1 is not $2."
  [ "$(plist "$info" CFBundleShortVersionString)" = "$VERSION" ] || fail "$2 is not $VERSION."
  [ "$(plist "$info" CFBundleVersion)" = "$BUILD" ] || fail "$2 is not build $BUILD."
}
check_bundle "$APP" "$APP_ID"
check_bundle "$SHARE" "$SHARE_ID"

# ── Certificate and profiles ─────────────────────────────────
umask 077
DIR="$(mktemp -d)"
KEYCHAIN="$DIR/signing.keychain-db"
PROFILES="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
INSTALLED=()
cleanup() {
  security delete-keychain "$KEYCHAIN" 2>/dev/null || true
  rm -rf "$DIR" ${INSTALLED[@]+"${INSTALLED[@]}"}
}
trap cleanup EXIT

KEYCHAIN_PASSWORD="$(openssl rand -hex 24)"
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 3600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
base64 --decode <<< "$IOS_CERTIFICATE_BASE64" > "$DIR/distribution.p12"
security import "$DIR/distribution.p12" -f pkcs12 -k "$KEYCHAIN" -P "$IOS_CERTIFICATE_PASSWORD" \
  -T /usr/bin/codesign -T /usr/bin/security > /dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" > /dev/null
# Without the other keychains of the runner, codesign could not check the chain of the certificate.
security list-keychains -d user -s "$KEYCHAIN" login.keychain-db
security find-identity -v -p codesigning "$KEYCHAIN" | grep -q '"Apple Distribution: ' ||
  fail "IOS_CERTIFICATE_BASE64 holds no valid certificate of the kind Apple Distribution."

mkdir -p "$PROFILES"
# Sets TEAM and PROFILE to the team and the ID of the profile.
install_profile() {
  local bundle="$1" file="$DIR/$1" expires left
  base64 --decode <<< "$2" > "$file.mobileprovision"
  security cms -D -i "$file.mobileprovision" -o "$file.plist"
  PROFILE="$(plist "$file.plist" UUID)"
  TEAM="$(plist "$file.plist" TeamIdentifier:0)"
  [ "$(plist "$file.plist" Entitlements:application-identifier)" = "$TEAM.$bundle" ] ||
    fail "The profile for $bundle is one for another app."
  [ -z "$(plist "$file.plist" ProvisionedDevices)" ] ||
    fail "The profile for $bundle is not of the kind App Store Connect."
  expires="$(plutil -extract ExpirationDate raw "$file.plist")"
  left=$((($(date -j -u -f %Y-%m-%dT%H:%M:%SZ "$expires" +%s) - $(date +%s)) / 86400))
  [ "$left" -ge 0 ] || fail "The profile for $bundle expired on $expires."
  [ "$left" -ge 30 ] || echo "::warning::The profile for $bundle expires on $expires."
  cp "$file.mobileprovision" "$PROFILES/$PROFILE.mobileprovision"
  INSTALLED+=("$PROFILES/$PROFILE.mobileprovision")
}
install_profile "$APP_ID" "$IOS_PROFILE_APP_BASE64"
APP_PROFILE="$PROFILE"
install_profile "$SHARE_ID" "$IOS_PROFILE_SHARE_BASE64"
SHARE_PROFILE="$PROFILE"

# ── Sign ─────────────────────────────────────────────────────
cat > "$DIR/options.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>$APP_ID</key><string>$APP_PROFILE</string>
    <key>$SHARE_ID</key><string>$SHARE_PROFILE</string>
  </dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
EOF
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$DIR/export" \
  -exportOptionsPlist "$DIR/options.plist"
IPA="$(find "$DIR/export" -maxdepth 1 -name '*.ipa')"

# ── Is it signed right? ──────────────────────────────────────
# What the app may do has to survive the signing. Without its App Group sharing breaks, and with
# another ID in front the app cannot read the key of the list of links any more.
unzip -q "$IPA" -d "$DIR/signed"
SIGNED="$DIR/signed/Payload/$(basename "$APP")"
codesign --verify --deep --strict "$SIGNED"
check_signed() {
  local built="$1" signed="$2" bundle="$3"
  codesign -d --entitlements - --xml "$built" > "$DIR/built.plist" 2>/dev/null
  codesign -d --entitlements - --xml "$signed" > "$DIR/signed.plist" 2>/dev/null
  python3 - "$DIR/built.plist" "$DIR/signed.plist" "$TEAM.$bundle" << 'EOF' ||
import plistlib, sys

built, signed = (plistlib.load(open(path, "rb")) for path in sys.argv[1:3])
wanted = {**built, "application-identifier": sys.argv[3]}
wrong = [key for key, value in wanted.items() if signed.get(key) != value]
if signed.get("get-task-allow"):
    wrong.append("get-task-allow")
if not built:
    wrong.append("the archive names no entitlements")
print("Entitlements:", ", ".join(sorted(signed)))
if wrong:
    sys.exit("Wrong: " + ", ".join(wrong))
EOF
    fail "The signed $bundle may not do what it was built for. Does its profile have the same capabilities?"
}
check_signed "$APP" "$SIGNED" "$APP_ID"
check_signed "$SHARE" "$SIGNED/PlugIns/$(basename "$SHARE")" "$SHARE_ID"

mv "$IPA" "$OUT"
echo "Signed $OUT for $APP_ID $VERSION ($BUILD), team $TEAM."
