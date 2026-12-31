#!/usr/bin/env bash
# Builds the archive of the iOS app without the certificate, for the job "Build" of
# .github/workflows/ios-build.yml. scripts/sign-ios.sh signs it in another job.
#
#   scripts/build-ios.sh <SkySend.xcarchive>
#
# Needs a Mac with Xcode, installed dependencies and built packages. SKYSEND_BUILD_NUMBER sets the
# build number, see apps/mobile/app.config.ts.
set -euo pipefail

mkdir -p "$(dirname "$1")"
ARCHIVE="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "${BASH_SOURCE[0]}")/../apps/mobile"

xcodebuild -version
pnpm exec expo prebuild --platform ios --no-install --clean
(cd ios && pod install)
xcodebuild archive -quiet \
  -workspace ios/SkySend.xcworkspace -scheme SkySend -configuration Release \
  -destination "generic/platform=iOS" -archivePath "$ARCHIVE" \
  CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO

# Xcode writes what the app may do (its entitlements) only into a signature, and the export for the
# store takes them from there. So the archive gets one without a certificate, from the inside out.
APP="$ARCHIVE/Products/Applications/SkySend.app"
SHARE="$APP/PlugIns/expo-sharing-extension.appex"
for folder in "$SHARE/Frameworks" "$APP/Frameworks"; do
  [ -d "$folder" ] || continue
  find "$folder" -maxdepth 1 \( -name '*.framework' -o -name '*.dylib' \) \
    -exec codesign --force --sign - {} +
done
codesign --force --sign - \
  --entitlements ios/expo-sharing-extension/expo-sharing-extension.entitlements "$SHARE"
codesign --force --sign - --entitlements ios/SkySend/SkySend.entitlements "$APP"
codesign --verify --deep --strict "$APP"
echo "Built $ARCHIVE"
