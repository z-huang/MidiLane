# Changelog

The `midilane` npm package. The [VS Code extension](https://github.com/z-huang/MidiLane/blob/master/vscode-extension/CHANGELOG.md)
and the [macOS app](https://github.com/z-huang/MidiLane/blob/master/macos/CHANGELOG.md) have their own.

## 0.4.3 (2026-12-28)

### Added

- `player.minDuration` can be set at runtime, e.g. so that the views don't jump while you empty a track and fill it again.

### Fixed

- On the first play the time and the playhead jumped ahead by a few seconds, then went back to the start.
- On a narrow screen the transport bar's last buttons were cut off once the song had loaded; they now go into the "⋯"
  menu.

## 0.4.2 (2026-12-28)

### Added

- `tracks: { pinnedTracks: ["audio-0"] }` keeps tracks at the top while the others scroll, like frozen rows in a
  spreadsheet. Takes track ids or a function; needs a track area that scrolls (`maxHeight` or `fill`).

## 0.4.1 (2026-12-27)

### Changed

- The waveforms of all audio tracks share one scale, so a quiet track looks quiet; each used to be scaled to its own
  peak. `waveform: { normalize: "track" }` brings that back.

## 0.4.0 (2026-12-25)

### Added

- **A–B loop**: repeat a part of the song. Users set it with shift + drag on the ruler, the L key or the new `"abLoop"`
  transport item; code sets it with the `loopRange` option, `player.setLoopRange()` or `player.markLoop()`. The
  `looprange` event reports changes; `loopDrag: false` turns the ruler gesture off.
- `ml.setTransportItems(items?)` changes the transport's buttons at runtime without rebuilding the widget.
- `pianoRoll.sidebarCorner` puts your own content in the cell above the piano roll's track list.

### Changed

- The cell above the piano roll's track list is empty by default; it said "Tracks".

## 0.3.1 (2026-12-25)

### Added

- Agent skill: `npx skills add z-huang/MidiLane` teaches coding agents to use the library. Also in the npm package.
- `canExportOpus()` tells whether the browser can encode Opus.
- Docs: one page per topic in `docs/api/`, a troubleshooting page and more recipes.

### Fixed

- The download menu no longer offers Opus where the browser can't encode it (it failed with an error).

## 0.3.0 (2026-12-22)

### Breaking

- The bar above the bottom roll of `tracks+pianoroll` and its `detailBar` option are gone. `detailMode` and
  `setDetailMode()` stay.

### Added

- `fill`: the widget fills its container's height and the track rows scroll in the room that is left.
- `"zoomToggle"` transport item and the Z key: whole song ⇄ readable zoom around the playhead (`Viewport.toggleZoom()`,
  `isFitted`).
- `soundFontCache` (on by default): the soundfont is kept in Cache Storage across visits.
- `syncTime(…, { handOverOnSeek: true })`: seeking one player hands playback over to it.
- The root element has the class `ml-playing` during playback.

### Changed

- `"zoomToggle"` replaces `"fit"` and `"zoomComfort"` in the default transport items; both are still available.
- Clicked piano keys light up in the color of the track they sound as.
- The selected track is a neutral gray instead of blue; new follow and zoom icons; buttons that are on have a tinted
  background.
- `setTheme()` redraws before it returns.

### Fixed

- After a click on a transport button, Enter pressed that button again instead of rewinding.

## 0.2.0 (2026-12-18)

### Added

- `detailOpen: "onSelect"` for `tracks+pianoroll`: the bottom roll opens when a track is selected (E key,
  `setDetailOpen()`, `onDetailToggle`), animated (`detailAnimationMs`).
- `resizableDetail`: drag the roll's top edge to resize it.
- `buttonTooltips`: styled button tooltips that show the shortcut.
- The F key turns following the playhead on and off; Esc closes the bottom roll.
- Theme token `knob` for the volume fader's knob, dimmer in the dark theme.

### Changed

- Scrolling the timeline by hand during playback turns following off, instead of being pulled back.

### Fixed

- Shortcuts work with an input method on (Chinese, Japanese, …) and with non-Latin keyboard layouts.
- Lanes no longer flash blank when their width changes.

## 0.1.0 (2026-12-17)

- First release: realtime MIDI playback with SpessaSynth, in the layouts `tracks`, `pianoroll`, `tracks+pianoroll` and
  `falling`; audio tracks with waveforms and progressive loading; mixer, metronome, beat grids, themes and export to WAV,
  MP3, Opus and MIDI.
