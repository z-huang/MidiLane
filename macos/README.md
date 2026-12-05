# MidiCanvas for macOS

A native macOS MIDI viewer / player with the same UI as the MidiCanvas web library: arrangement (tracks), tracks +
piano roll, piano roll and falling notes. Written in Swift with AppKit and CoreGraphics, with no WebView. Also adds a
Finder Quick Look preview for `.mid` / `.midi` / `.kar` / `.rmi`.

## Build

```sh
brew install xcodegen ffmpeg   # ffmpeg: only to convert the bundled sound bank once
cd macos
xcodegen generate
open MidiCanvas.xcodeproj      # or:
xcodebuild -project MidiCanvas.xcodeproj -scheme MidiCanvas -configuration Release -derivedDataPath build/dd build
```

The first build converts `demo/public/soundfonts/GeneralUserGS.sf3` to SF2 (`scripts/sf3tosf2.py`, cached in
`build-resources/`) because Apple's MIDISynth can't read SF3. Without ffmpeg the app still builds and uses the macOS
built-in GS sounds.

Package only (no Xcode project needed):

```sh
cd macos/MidiCanvasKit
swift build
swift test                                           # parser / tempo map / lanes
.build/debug/mcrender ../../demo/public/media/band.mid out.png tracks+pianoroll 1200 700 6 dark
```

`mcrender <file> <out.png> [tracks|tracks+pianoroll|pianoroll|falling] [width] [height] [time] [dark|light] [zoom]`
renders a layout offscreen, for checking the look without launching the app.

Interaction check (Debug builds only): `-uitest <dir>` replays a scripted session inside the app (mute / solo, fader
and pan drags, header resize / collapse, ⌘-scroll zoom, play, layout switches, tooltip, narrow window, light / dark)
with synthesized events, so no Accessibility permission is needed, and saves two PNGs per step: `<step>.png`
(`cacheDisplay`) and `<step>-layer.png` (the Core Animation layer tree, i.e. the tiles and chips). Both can redraw
views that the screen still shows stale, so the live-resize steps also save `NN-mid-drag-screen.png`, a real
`screencapture` of the window (needs Screen Recording permission for the terminal):

```sh
build/dd/Build/Products/Debug/MidiCanvas.app/Contents/MacOS/MidiCanvas ../demo/public/media/band.mid -uitest /tmp/ui -theme dark
```

Profiling: `-autoplay YES` starts playing on open and `-zoom <factor>` opens zoomed in (so the view follows the
playhead). The opt-in soak test plays a file for a few seconds in the test runner:
`MC_SOAK_BANK=<sf2> MC_SOAK_MID=<mid> swift test --package-path MidiCanvasKit --filter PlayerSoakTests`.

## Drawing

The time-axis content (ruler, lanes, piano-roll notes, falling notes) is drawn with CoreGraphics into tiles one
view-length long (`TileStrip`), each drawn once into its own layer backing store (`BitmapView`). Playback, scrolling
and falling notes only move the tiles, which Core Animation composites on the GPU. Sounding-note highlights are small
views drawn once and moved (`ChipLayer`). Zoom or resize redraws the tiles, and so do content changes (mute, colors,
theme). The display link runs only while playing.

## Layout

| Path | What |
|---|---|
| `MidiCanvasKit/Sources/MidiCanvasCore` | `SMF` (lenient parser), `TempoMap`, `MidiSong` (lanes like `parseMidi`), `Player` (AVAudioEngine + AVAudioSequencer, one MIDISynth per 16 channels; mixer on CC7 / CC10; metronome; host-clock smoothed time) |
| `MidiCanvasKit/Sources/MidiCanvasUI` | `Theme` (web tokens), `Viewport`, grid / ruler, `ArrangementView`, `PianoRollView`, `FallingNotesView`, `TransportBar`, `MidiCanvasView` (layouts + shortcuts) |
| `App/` | NSDocument viewer app: window with the transport in the titlebar row, menus, Settings, Now Playing |
| `QuickLook/` | Quick Look preview extension (piano roll + transport, macOS sounds) |
| `Thumbnail/` | Quick Look thumbnail extension: Finder icons as a small piano roll (`MidiThumbnail`; `mcrender <file> <out.png> thumbnail 256 256`) |
| `scripts/` | SF3 → SF2 converter, build phase that bundles the sound bank |

## Mac specifics

- Trackpad: two-finger scroll pans, pinch zooms (falling notes: fall speed), two-finger double-tap toggles fit /
  readable zoom; ⌘ + scroll zooms; ⌥ + scroll on the piano roll changes the row height.
- Shortcuts: space, ↩ / Home, ← / → (⇧: 10 s), + / − / 0 / 1, M / S (⌥S: exclusive solo), ⌘1–4 layouts, ⌃⌘S sidebar,
  ⌥⌘M metronome.
- Follows the system appearance (or Settings → Appearance); track colors use the system color panel.
- Control Center / media keys drive the focused (or playing) window; only one window plays at a time.
- The file reloads when it changes on disk (keeping position and mixer).
- Settings → Sound bank: GeneralUser GS (bundled, ~200 MB of memory), macOS built-in (light), or any SF2 / DLS.

## Not ported (yet)

Audio tracks / waveforms, progressive loading, streaming notes, export, beat grids, multi-player sync: the web
library's audio-file features. The app is a MIDI viewer.

If Quick Look keeps showing another app's preview for MIDI files, check `pluginkit -m -p com.apple.quicklook.preview`:
the system uses one enabled extension per type.
