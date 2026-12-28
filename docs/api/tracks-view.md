# Track rows (`ArrangementView`)

One row per track: a header with the mixer, and a lane with notes or a waveform.

- In the widget these are the `tracks: { … }` options, for the layouts `tracks` and `tracks+pianoroll`; the view is
  `ml.arrangement`.
- On its own: `new ArrangementView(container, options)`; `player` is then **required**.

Plus the [options all views share](view-options.md).

## Rows

| option | type | default | description |
|---|---|---|---|
| `laneHeight` | `number \| (track) => number` | `72` | Row height. The header adapts to it: see [Header sizes](#header-sizes). |
| `maxHeight` | `number` | – | Scroll the track area beyond this height. |
| `trackFilter` | `(track) => boolean` | – | Hide tracks. |
| `trackSort` | `(a, b) => number` | – | Reorder. |
| `pinnedTracks` | `string[] \| (track) => boolean` | – | Keep these tracks at the top while the others scroll. See [Pinned tracks](#pinned-tracks). |
| `emptyText` | `string` | "Nothing loaded" | Shown when nothing is loaded. |
| `emptyHeaderText` | `string` | "No tracks" | Placeholder in the header column when there are no tracks (`""` = none). |
| `emptyHeight` | `number` | `96` | Height of the track area when nothing is loaded (header column and divider stay). |

### Pinned tracks

Like frozen rows in a spreadsheet: `pinnedTracks: ["midi-0", "audio-0"]`, or a function that returns `true` for the tracks
to pin. Change them at runtime with `ml.arrangement.update({ pinnedTracks: [...] })`; `[]` unpins all.

- Pinned tracks come first, in their usual order (`trackSort` applies among them); a line separates them from the rest.
- They stay in place only when the track area itself scrolls: with `maxHeight`, or in a widget with `fill`. When the whole
  page scrolls, they are just the first rows.
- At least one other track always has room to scroll. Pinned tracks that don't fit above it scroll with the rest.

## Header column

| option | type | default | description |
|---|---|---|---|
| `headerWidth` | `number` | `260` | `0` hides headers. |
| `showHeaders` | `boolean` | `true` | `false` hides the header column but keeps `headerWidth` (and a dragged width) for when it is shown again. `MidiLane` drives this from `sidebar`. |
| `resizableHeader` | `boolean` | `true` | Drag the header column's right edge to resize; double-click resets. |
| `minHeaderWidth` / `maxHeaderWidth` | `number` | `120` / `480` | Drag limits. |
| `collapsibleHeader` | `boolean` | `true` | Dragging the edge below half of `minHeaderWidth` hides the headers; dragging back out in the same drag shows them again. Shown again later, they have the width from before the drag. |
| `headerEdgeHandle` | `boolean` | `true` | While `showHeaders` is `false`, a drag handle at the left edge drags the headers back out (double-click opens them). Needs `resizableHeader`. |
| `maxHeaderFraction` | `number` | `0.4` | The header never takes more than this fraction of the view's width (min 80 px), so there is room for the timeline on phones. `1` = no cap. |
| `narrowHeaderWidth` | `number` | `210` | Narrower headers hide the mixer (volume + pan); the name gets the first line, instrument and M/S share the second. `0` = never. |
| `onHeaderResize` | `(width) => void` |  | Called while dragging (e.g. to persist the width). |
| `onHeaderToggle` | `(visible) => void` | – | A drag of the edge (or a double-click on the edge handle) hid / showed the headers. |

In the widget, hiding the headers this way closes the [sidebar](widget-use.md#sidebar), and a transport in the corner moves to a
row of its own when `maxHeaderFraction` squeezes the header under 200 px.

## What a header shows

The sidebar of the [piano roll](piano-roll.md#sidebar) has the same options.

| option | type | default | description |
|---|---|---|---|
| `showMixer` | `boolean` | `true` | dB fader + pan. |
| `showMuteSolo` | `boolean` | `true` | M / S buttons. |
| `headerLayout` | `TrackHeaderItem[][]` | `[["name","mute","solo"],["sub","fader","pan"]]` | Which parts, in which rows. See [Header parts](#header-parts). |
| `subtitle` | `(track) => string` | instrument / "Audio" | Header second line. |
| `faderRange` | `{ min?, max?, curve? }` | `{ min: -60, max: 6, curve: 2.2 }` | Range of the volume fader in dB. See [Fader range](#fader-range). |
| `faderTooltip` | `boolean` | `false` | The dB value in a bubble over the knob that follows it on hover / drag / focus (under it when the fader is in the first `headerLayout` row). |
| `faderFill` | `boolean` | `false` | Without `meter: "fader"`: a quiet text-colored fill from the left end of the fader to the knob, so the level reads at a glance without the dB value. |
| `meter` | `"strip" \| "fader" \| false` | `false` | Level meter per track. See [Level meters](#level-meters). |
| `stripColor` | `"base" \| "light"` | `"base"` | Shade of the track color for the header's color strip and pan arc. `"light"` is the shade notes and waveforms are drawn in, so the strip matches the lane. |
| `renderHeader` | `(el, {track,color,mixer,view}) => HTMLElement \| void` | – | Replace header content. Re-run on mixer changes. |
| `corner` | `HTMLElement \| (el) => void \| null` | title | Top-left cell. In `MidiLane` the transport takes it when `transport.position` is `"corner"`. |

### Header sizes

| row height | shows |
|---|---|
| ≥ 64 px (72 on touch screens) | everything |
| 40–63 px | name over instrument, M / S; no fader or pan |
| 28–39 px | one line: name, M / S |
| under 28 px | the name |

Headers narrower than `narrowHeaderWidth` hide the fader and pan too. This is usual on phones; to keep the volume there:
`tracks: { narrowHeaderWidth: 0, headerLayout: [["name"], ["mute", "solo", "fader"]] }`. (`headerDensity` is exported for
your own headers.)

### Header parts

`"name"`, `"sub"` (instrument), `"mute"`, `"solo"`, `"fader"`, `"pan"`, `"spacer"`.

- `name`, `sub` and `spacer` stretch, so what follows them sits at the right. Parts you leave out are hidden.
- Compact rows show only the first line of parts. Ignored with `renderHeader`.

### Fader range

- `min` is the lowest finite value; the far left is silence (-∞). The player treats −120 dB and below as silence.
- Position = ((dB − min) / (max − min))^`curve`: `curve` > 1 gives more room near the top, 1 is linear in dB.
- Dragging rests at 0 dB for `FADER_DETENT_PX` (8 px) of travel each way, if the range includes 0 dB. Hold alt to pass it.
- It only affects the built-in fader; `setGainDb` accepts any value.

### Level meters

- `"strip"`: a vertical stereo meter at the right edge of the header, at every row height.
- `"fader"`: a stereo meter behind the volume fader, GarageBand style, with a knob for the gain. Hidden with the fader (rows
  under 64 px, narrow headers, `showMixer: false`).
- A clip mark lights for 2 s over 0 dBFS; click it to clear it.
- Audio tracks are measured after the fader, MIDI lanes on their synth channels ([Levels](player.md#levels)). With a custom
  `workletUrl` MIDI lanes only get an empty slot, so that the controls stay aligned. Ignored with `renderHeader`.

## Notes and clips

| option | type | default | description |
|---|---|---|---|
| `clipMode` | `"segments" \| "single" \| "full" \| "none"` | `"none"` | How notes are grouped into clip boxes. `"none"`: no boxes at all, notes and waveforms drawn directly on the lane. With any other mode, audio tracks get one box spanning the file. |
| `clipGapBars` | `number` | `2` | Silence that splits clips (segments mode). |
| `snapClipsToBars` | `boolean` | `true` | Clip boxes start and end on bar lines. |
| `clipLabel` | `(track, i, n) => string` | track name | Text in the title bar of a clip. |
| `clipHeaderHeight` | `number` | `22` | `0` = no title bar; shorter than the label font (e.g. `6`) = plain color strip without text. |
| `clipAnimation` | `number` | `280` | ms; clip boxes grow smoothly when notes are added at runtime. 0 = instant. |
| `drumStyle` | `"dots" \| "bars"` | `"dots"` | How drum hits are drawn. |
| `pitchRange` | `"fit" \| [lo, hi]` | `"fit"` | Vertical mapping inside clips. |
| `minPitchSpan` | `number` | `12` | Min span for "fit". |
| `maxNoteHeight` | `number` | `5` | px. |
| `velocityOpacity` | `boolean` | `false` | Quieter notes are more transparent. |

## Waveforms

| option | type | default | description |
|---|---|---|---|
| `waveform` | `{ style?: "mirror"\|"bars"\|"line", symmetric?: boolean, normalize?: boolean\|"track", gain?: number, unloaded?: "hatch"\|"none" }` | `mirror, —, true, 0.9, "hatch"` | See below. |
| `waveformAnimation` | `number` | `450` | ms; new audio grows out of the center line, left to right, instead of popping in. 0 = instant. |

| `waveform` field | |
|---|---|
| `style` | `"mirror"` = filled envelope, `"bars"` = rounded bars, `"line"` = one stroke per pixel column. |
| `symmetric` | Draw each column's absolute peak above and below the center line instead of the real positive / negative peaks. Default `true` for `"bars"`, else `false`. |
| `normalize` | `true` = one scale for all audio tracks: the loudest peak among them fills the row, so quiet tracks look quiet. `"track"` = scale each track to its own peak. `false` = no scaling. |
| `gain` | Extra vertical gain, applied after `normalize`. |
| `unloaded` | How parts that aren't [loaded yet](audio.md#progressive-loading) are drawn. |

## Selecting tracks

| option | type | default | description |
|---|---|---|---|
| `selectable` | `boolean` | `true` (`createMidiLane` `"tracks"` layout: `false` unless `onTrackSelect` is set) | Click headers or clips to select a track. The selection drives `onTrackSelect`, the M / S keys and the bottom roll of `tracks+pianoroll`. |
| `selectedTrackId` | `string \| null` | – | Initial selection. |
| `onTrackSelect` | `(track \| null) => void` | – |  |
| `onTrackClick` | `(track) => void` | – | Every click that selects (header outside its controls, or a clip), also on the already selected track; called before the selection changes. Needs `selectable`. |

## Drawing on lanes

| option | type | default | description |
|---|---|---|---|
| `drawLane` | `(lane: LaneDrawContext) => boolean \| void` | – | Custom canvas drawing; return `true` to skip the default. |

`LaneDrawContext = { ctx, track, color, theme, viewport, width, height, clips, inaudible, selected }`. Use `viewport.timeToX(t)` to map time to pixels.

```ts
// mark bars 5 to 8
drawLane: ({ ctx, viewport, height }) => {
  const x0 = viewport.timeToX(ml.player.tempoMap.barToTime(5)), x1 = viewport.timeToX(ml.player.tempoMap.barToTime(9));
  ctx.fillStyle = "rgba(255, 200, 0, 0.1)";
  ctx.fillRect(x0, 0, x1 - x0, height);
  return false; // draw the notes on top
}
```

## Methods

`select(id | null)`, `setHeaderWidth(px)`, `selectedTrack`, `visibleTracks`, `update(partialOptions)`, `computeClips(track)`, `rowElement(id)`, `setTheme(theme)`, `invalidate()`, `destroy()`.
