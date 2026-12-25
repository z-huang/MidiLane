# MidiLane for macOS

A native macOS MIDI viewer / player with the interface of the MidiLane VS Code extension: one row per track, and a
piano roll that opens below when you pick a track. Piano roll and falling notes layouts are in the View menu. Written in Swift with AppKit and CoreGraphics, with no WebView. Also adds a
Finder Quick Look preview for `.mid` / `.midi` / `.kar` / `.rmi`.

![A MIDI file open in the Mac app with a light theme: tracks with mute, solo, volume and pan, and the Keys track's piano roll below](../docs/images/macos-app-light.png)

![A MIDI file open in the Mac app with a dark theme: tracks with mute, solo, volume and pan, and the Keys track's piano roll below](../docs/images/macos-app-dark.png)

## Build

```sh
brew install xcodegen ffmpeg   # ffmpeg: only to convert the bundled sound bank once
cd macos
xcodegen generate
open MidiLane.xcodeproj      # or:
xcodebuild -project MidiLane.xcodeproj -scheme MidiLane -configuration Release -derivedDataPath build/dd build
```

The first build converts `demo/public/soundfonts/GeneralUserGS.sf3` to SF2 (`scripts/sf3tosf2.py`, cached in
`build-resources/`): the synthesizer reads plain SF2, and macOS has no Vorbis decoder for SF3.

Package only (no Xcode project needed):

```sh
cd macos/MidiLaneKit
swift build
swift test                                           # parser / tempo map / lanes
.build/debug/mlrender ../../demo/public/media/band.mid out.png tracks+pianoroll 1200 700 6 dark
```

App tests (documents, Now Playing, Settings, the bundle; run inside the app):

```sh
xcodebuild -project MidiLane.xcodeproj -scheme MidiLane -derivedDataPath build/dd test
```

`mlrender <file> <out.png> [tracks|tracks+pianoroll[:track]|pianoroll|falling] [width] [height] [time] [dark|light] [zoom] [compact]`
renders a layout offscreen, for checking the look without launching the app (`tracks+pianoroll:2` = `tracks` with the
third track selected and its roll open).

Interaction check (Debug builds only): `-uitest <dir>` replays a scripted session inside the app (mute / solo, fader
and pan drags, opening / resizing / closing the roll, header resize, zoom and follow keys, play, layout switches, tooltip, narrow window, light / dark)
with synthesized events, so no Accessibility permission is needed, and saves two PNGs per step: `<step>.png`
(`cacheDisplay`) and `<step>-layer.png` (the Core Animation layer tree, i.e. the tiles and chips). Both can redraw
views that the screen still shows stale, so the live-resize steps also save `NN-mid-drag-screen.png`, a real
`screencapture` of the window (needs Screen Recording permission for the terminal):

```sh
build/dd/Build/Products/Debug/MidiLane.app/Contents/MacOS/MidiLane ../demo/public/media/band.mid -uitest /tmp/ui -theme dark
```

Profiling: `-autoplay YES` starts playing on open and `-zoom <factor>` opens zoomed in (so the view follows the
playhead). The opt-in soak test plays a file for a few seconds in the test runner:
`ML_SOAK_BANK=<sf2> ML_SOAK_MID=<mid> swift test --package-path MidiLaneKit --filter PlayerSoakTests`.

## Release

`scripts/make-dmg.sh` builds the Release app (Apple silicon + Intel) and packs it into `build/MidiLane-<version>.dmg`.
`.github/workflows/macos-app.yml` runs it on GitHub: a manual run uploads the `.dmg` as a workflow artifact, and a
`macos-v<version>` tag (equal to `MARKETING_VERSION` in `project.yml`) also attaches it to a GitHub release,
with the version's section of [CHANGELOG.md](CHANGELOG.md) as its notes.

The app is ad-hoc signed and not notarized, so macOS blocks a downloaded copy the first time (System Settings →
Privacy & Security → Open Anyway).

## Sound

`MidiLaneSynth` is a SoundFont synthesizer in plain Swift, ported from [SpessaSynth](https://github.com/spessasus/spessasynth_core)
(Apache-2.0, the patched copy in `vendor/`), which the web player uses. Same bank, same 128-frame blocks, same
envelopes, filters, modulators and GS effects, so the app sounds like the web version: rendered offline, single notes
differ by less than -75 dB. `WebParityTests` compares two demo songs with levels rendered by the web synthesizer.
When the vendored SpessaSynth or a patch changes the sound, port the change and render the levels again.

`mlrender audio <file.mid> <out.raw> <bank.sf2> [seconds]` writes what the app plays (48 kHz float, left then right).

Not ported: GS insertion effects, XG effects (XG files get the GS reverb and chorus), the GS controller matrix, user drum
sets, per-note tuning dumps (MTS), AWE32 NRPNs. SF3 and DLS banks can't be loaded. Samples are 16 bits, so the few
peaks that decode above full scale in the web player are clipped here.

## Drawing

The time-axis content (ruler, lanes, piano-roll notes, falling notes) is drawn with CoreGraphics into tiles one
view-length long (`TileStrip`), each drawn once into its own layer backing store (`BitmapView`). Playback, scrolling
and falling notes only move the tiles, which Core Animation composites on the GPU. Sounding-note highlights are small
views drawn once and moved (`ChipLayer`). Zoom or resize redraws the tiles, and so do content changes (mute, colors,
theme). The display link runs only while playing, at the screen's full rate; `FrameRateTests` measures that playback reaches
120 Hz (skipped without a 120 Hz display or in Low Power Mode). A zoom animation (Z) stretches the tiles on
the GPU and redraws a few per frame, rasterized off the main thread; the same tests cover it.

## Layout

| Path | What |
|---|---|
| `MidiLaneKit/Sources/MidiLaneCore` | `SMF` (lenient parser), `TempoMap`, `MidiSong` (lanes like `parseMidi`), `Player` (transport, mixer, host-clock smoothed time), `AudioOutput` (AVAudioEngine and the hand-over to the audio thread) |
| `MidiLaneKit/Sources/MidiLaneSynth` | `SoundFont` (SF2 reader), `Synthesizer` / `Channel` / `Voice`, `Effects` (GS reverb, chorus, delay, EQ), `SongRenderer` (event playback, metronome) |
| `MidiLaneKit/Sources/MidiLaneUI` | `Theme` (web tokens), `Viewport`, grid / ruler, `ArrangementView`, `PianoRollView`, `FallingNotesView`, `TransportBar`, `MidiLaneView` (layouts + shortcuts) |
| `App/` | NSDocument viewer app: window with the transport in the titlebar row, menus, Settings, Now Playing |
| `QuickLook/` | Quick Look preview extension (piano roll + transport); holds the sound bank, which the app reads from there |
| `Thumbnail/` | Quick Look thumbnail extension: Finder icons as a small piano roll of the first 10 seconds, without drums if there are other tracks (`MidiThumbnail`; `mlrender <file> <out.png> thumbnail 256 256`) |
| `scripts/` | SF3 → SF2 converter, build phase that bundles the sound bank |

## Mac specifics

- Trackpad: two-finger scroll pans in both directions at once, pinch zooms (falling notes: fall speed), two-finger double-tap toggles fit /
  readable zoom; ⌘ + scroll zooms; ⌥ + scroll on the piano roll changes the row height.
- Look: `Theme.editorDark` / `editorLight`, the extension's theme with VS Code's default colors (one background for every
  surface). `Theme.dark` / `light` are the web presets (used by the Finder thumbnails).
- The volume faders show the track's level (stereo, peak hold, red mark at the right end when it clips), measured like
  on the web: per synth channel, after the fader and pan, without reverb.
- A file with a single track opens in the piano roll instead of the track list (unless falling notes is the chosen layout).
- Click a track (its header, or a clip) to open its piano roll; click it again, E, Esc or the close button hides it; drag
  its top edge to resize (double-click resets). The height is remembered.
- Shortcuts: space, ↩ / Home, ← / → (⇧: 10 s), + / − / 0 / 1, Z (whole song ⇄ readable zoom), F (follow the playhead), L (A–B loop),
  E / Esc (piano roll), M / S (⌥S: exclusive solo), ⌘1–3 layouts, ⌘B sidebar, ⌥⌘M metronome. The letters work with
  Chinese / Japanese input sources too.
- A–B loop: shift + drag on the ruler repeats that part (snaps to grid lines; ⌥ = freely), drag its edges to adjust,
  shift + click clears it. Or press L (or the A–B Loop button, which the top bar can be given) at the start, again at the end, and a third time to clear.
  `SongRenderer` jumps back on the audio thread, so laps keep time and it goes on in a hidden window.
- Top bar: right-click it → Customize Top Bar… (also in the View menu) opens a window to drag items into, along and out of
  it (`TopBarEditor`). Falling notes have a bar of their own, where the zoom item
  is zoom out + in. A narrow window still leaves out what doesn't fit.
- Track sidebar: drag its edge to resize (double-click resets). The width is remembered, one for the track list and the
  piano roll.
- Scrolling sideways by hand during playback turns following off; F or the follow button turns it back on. While
  following, a mostly vertical swipe scrolls only vertically, so its sideways drift doesn't turn it off.
- Follows the system appearance (or Settings → Appearance); track colors use the system color panel.
- Control Center / media keys drive the focused (or playing) window; only one window plays at a time. The artwork is a
  square piano roll of the song's opening (`MidiThumbnail`), like the Finder icon.
- Quick Look: the space-bar preview starts playing right away, like Finder does for audio files. Previews embedded in a
  Finder window (Get Info, column / gallery view, preview pane) stay silent until you press play and use the compact
  interface (`MidiLaneView.compact`: play, time and just the notes); they are told apart by width (under 600 pt).
- The file reloads when its content changes on disk, keeping position, zoom, mixer and track colors.
- The audio engine runs only while something sounds and stops a few seconds later, so an open window doesn't keep the
  Mac awake.
- VoiceOver: the hand-drawn controls (transport, track headers, legend) are described by `AccessibleControl`. The notes
  themselves are not.
- Settings → Sound bank: GeneralUser GS (bundled) or any SF2.

## Not ported (yet)

Audio tracks / waveforms, progressive loading, streaming notes, export, beat grids, multi-player sync: the web
library's audio-file features. The app is a MIDI viewer.

If Quick Look keeps showing another app's preview for MIDI files, check `pluginkit -m -p com.apple.quicklook.preview`:
the system uses one enabled extension per type.
