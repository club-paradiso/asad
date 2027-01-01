#!/bin/bash
# With a Mac, a connected trusted iPhone and an existing Xcode Personal Team.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -s) == Darwin ]] || { echo "Mac + full Xcode required" >&2; exit 1; }
for tool in xcrun xcodebuild xcodegen node npm cargo rustup; do command -v "$tool" >/dev/null || { echo "Missing $tool"; exit 1; }; done
xcodebuild -version
if [[ -z ${DEVICE_ID:-} || -z ${TEAM_ID:-} ]]; then
  xcrun devicectl list devices
  echo 'Set DEVICE_ID to your connected iPhone UDID and TEAM_ID to your existing free Personal Team ID. No password or API token.'
  exit 2
fi
[[ $TEAM_ID =~ ^[A-Z0-9]{10}$ && $DEVICE_ID =~ ^[0-9A-Fa-f-]{24,40}$ ]] || exit 2
# Use a separate test bundle. No production profile, entitlement or distribution steps.
bundle="club.paradiso.asad.lab.$TEAM_ID"
(cd ../..; npm ci --ignore-scripts --no-audit --no-fund)
bash scripts/build.sh
xcodebuild -project ASAD.xcodeproj -scheme ASAD -configuration Release \
  -destination "platform=iOS,id=$DEVICE_ID" -derivedDataPath .build/Derived \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  CODE_SIGN_STYLE=Automatic DEVELOPMENT_TEAM="$TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$bundle" build
app=.build/Derived/Build/Products/Release-iphoneos/ASAD.app
codesign --verify --strict "$app"
xcrun devicectl device install app --device "$DEVICE_ID" "$app"
xcrun devicectl device process launch --device "$DEVICE_ID" "$bundle"
