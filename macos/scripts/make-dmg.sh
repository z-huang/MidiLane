#!/bin/sh
# Builds the Release app (universal, ad-hoc signed) and packs it into macos/build/MidiLane-<version>.dmg.
# Needs Xcode, xcodegen and ffmpeg (brew install xcodegen ffmpeg). Also run by .github/workflows/macos-app.yml.
set -eu
cd "$(dirname "$0")/.."

version=$(sed -n 's/^ *MARKETING_VERSION: *"\(.*\)"$/\1/p' project.yml)
[ -n "$version" ] || { echo "error: no MARKETING_VERSION in project.yml" >&2; exit 1; }

xcodegen generate
xcodebuild -project MidiLane.xcodeproj -scheme MidiLane -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath build/dmg-dd -quiet build

app=build/dmg-dd/Build/Products/Release/MidiLane.app
codesign --verify --deep --strict "$app"
[ -s "$app/Contents/PlugIns/MidiLaneQuickLook.appex/Contents/Resources/GeneralUserGS.sf2" ] ||
  { echo "error: the sound bank is missing from the app" >&2; exit 1; }

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/MidiLane.app"
ln -s /Applications "$stage/Applications"

dmg="build/MidiLane-$version.dmg"
hdiutil create -volname MidiLane -srcfolder "$stage" -format UDZO -ov "$dmg"
hdiutil verify -quiet "$dmg"
echo "macos/$dmg"
