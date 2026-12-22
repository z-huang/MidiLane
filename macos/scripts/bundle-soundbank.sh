#!/bin/sh
# Xcode build phase: convert GeneralUserGS.sf3 (repo) to SF2 once (cached in build-resources/; redone when the SF3 or
# the converter changes), copy it into the Quick Look extension, where the app reads it too.
# The app's synthesizer reads plain SF2 (macOS has no Vorbis decoder for SF3). Needs python3 + ffmpeg the first time.
set -e
ROOT="$SRCROOT/.."
SF2="$SRCROOT/build-resources/GeneralUserGS.sf2"
SF3="$ROOT/demo/public/soundfonts/GeneralUserGS.sf3"
if [ ! -f "$SF2" ] || [ "$SF3" -nt "$SF2" ] || [ "$SRCROOT/scripts/sf3tosf2.py" -nt "$SF2" ]; then
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
  if command -v ffmpeg >/dev/null && command -v python3 >/dev/null; then
    mkdir -p "$SRCROOT/build-resources"
    python3 "$SRCROOT/scripts/sf3tosf2.py" "$SF3" "$SF2"
  else
    echo "error: converting the sound bank needs ffmpeg and python3 (brew install ffmpeg); without it the app is silent"
    exit 1
  fi
fi
DEST="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
mkdir -p "$DEST"
cp -f "$SF2" "$DEST/GeneralUserGS.sf2"
cp -f "$ROOT/demo/public/soundfonts/"*LICENSE* "$DEST/" 2>/dev/null || true
