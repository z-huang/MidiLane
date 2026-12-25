# Piano roll (`PianoRollView`)

A keyboard, a grid and the notes of one or more tracks.

- In the widget these are the `pianoRoll: { … }` options, for the layouts `pianoroll` and `tracks+pianoroll`; the view is
  `ml.pianoRoll`. In `tracks+pianoroll` the selected track decides `tracks`, `focusTrackId` and `keyLabels`.
- On its own: `new PianoRollView(container, options)`; `player` is then **required**.

Plus the [options all views share](view-options.md).

**Mouse:** the wheel scrolls pitch vertically, alt + wheel changes key height, ⌘/ctrl + wheel zooms time.

## Size and pitch range

| option | type | default | description |
|---|---|---|---|
| `height` | `number` | `380` | Height of the note area in px. The ruler, pedal strip, legend and transport come on top. To fill a box: [recipe](../CUSTOMIZATION.md#fill-a-box-with-a-piano-roll-or-falling-notes). |
| `noteHeight` | `number` | auto-fit | Fixed key row height. |
| `minNoteHeight` / `maxNoteHeight` | `number` | `5` / `18` (48 for packed `usedPitchesOnly` rows, notes inside them at most 20 px) | Bounds for auto-fit (if the range does not fit at the min, it scrolls). |
| `keyRange` | `"auto" \| "full" \| [lo, hi]` | `"auto"` | Auto = notes ± `keyPadding` (a fixed padding gives at least 2 octaves). |
| `keyPadding` | `number \| "auto"` | `"auto"` | Keys above/below the notes. `"auto"` pads until rows reach `maxNoteHeight`, so a narrow range fills the height with context keys and a wide one stays tight (min 2). |
| `usedPitchesOnly` | `boolean \| "drums"` | `"drums"` | Only pitches that have notes get a row, with no gaps. `"drums"`: only while every shown track is a drum track. When active, `keyRange`, `keyPadding` and `keyStyle` are ignored and every row is labelled. |

## Keyboard

| option | type | default | description |
|---|---|---|---|
| `showKeyboard` | `boolean` | `true` | Show the keyboard. |
| `keyboardWidth` | `number` | 64 (`keyStyle` "drums": fitted to the longest drum name, 72–180) |  |
| `keyLabels` | `"c" \| "all" \| "none"` | `"c"` | `"all"` on a drum track shows GM drum names. |
| `keyStyle` | `"piano" \| "rows" \| "drums"` | `"drums"` while every shown track is a drum track, else `"piano"` (`"rows"` with `keyLabels: "all"`) | `"piano"`: real keys. `"rows"`: one strip per pitch. `"drums"`: a list of drum names instead of keys; a hit tints its row. |
| `middleCOctave` | `number` | `4` | 60 = C4. Use 3 for Yamaha/Ableton naming. |
| `previewOnKeyClick` | `boolean` | `true` | Click a key to hear it with the focused (else first shown) track's instrument; it lights up in that track's color (touch: on tap, so swipes still scroll). |

## Notes

| option | type | default | description |
|---|---|---|---|
| `tracks` | `string[] \| (track) => boolean` | all MIDI | Which tracks to show. |
| `colorBy` | `"track" \| "velocity" \| "pitch" \| (note, track) => string` | `"track"` | What the note color shows. A function returns a CSS color for each note. |
| `velocityOpacity` | `boolean` | `false` | Quieter notes are more transparent. |
| `noteRadius` | `number` | `2` | Corner radius of notes (px). |
| `noteOutline` | `boolean` | `false` | Draw an outline around notes. |
| `drumStyle` | `"dots" \| "bars" \| "diamonds"` | `"dots"` | How drum hits are drawn (their length is ignored). `"dots"` and `"diamonds"` are centered on the onset (dots ≤ 12 px, smaller as you zoom out); `"bars"`: a short bar of fixed width. |
| `highlightActive` | `boolean` | `true` | Glow sounding notes and keys. |
| `tooltip` | `boolean \| (note, track) => string(HTML)` | `true` | Tooltip over a note; a function returns your own HTML. |
| `dimInaudible` | `boolean` | `true` | Fade tracks that are muted or not soloed. |
| `focusTrackId` | `string \| null` | – | Drawn on top; others dimmed. |
| `showPedals` | `boolean \| PedalType[]` | `false` | Pedal strip below the notes. `true` = every pedal that occurs; an array = only those, in that order. See [Pedals](#pedals). |
| `pedalHeight` | `number` | `14` | Height of one pedal row (px). |

### Pedals

One row per type, colored per track: sustain (CC64, "Ped."), sostenuto (CC66, "Sost.") and soft (CC67, "Soft"). A row's
label lights up while the pedal is held, and hovering a span shows a tooltip (the `tooltip` function is for notes only).
Types without data get no row. The strip is added below the `height` of the note area.

## Legend

| option | type | default | description |
|---|---|---|---|
| `showLegend` | `boolean \| "auto"` | `"auto"` | Auto = when ≥2 tracks and no `sidebar`. Click = mute, alt-click = solo. |
| `legendHoverHighlight` | `boolean` | `true` | Hovering a legend chip (or sidebar row) emphasizes that track: drawn on top, other tracks fade. |
| `legendHoverDim` | `number` | `0.2` | Opacity multiplier for the other tracks while one is emphasized. |
| `legendHoverDuration` | `number` (ms) | `200` | Fade time when the emphasis changes; `0` = instant. |

## Sidebar

A track list left of the keyboard, with one header per shown track. Click a header to focus its track (`focusTrackId`),
again to unfocus; hover to emphasize it. In the widget, prefer its [`sidebar`](widget-use.md#sidebar) option.

| option | type | default | description |
|---|---|---|---|
| `sidebar` | `boolean` | `false` | Show it. |
| `sidebarWidth` | `number` | `220` | Capped at 40% of the view width (min 80). Under 210 px the fader / pan are hidden. |
| `sidebarRowHeight` | `number` | `72` | Same as the arrangement's `laneHeight` default; the header adapts to it the same way. |
| `sidebarCorner` | `HTMLElement \| (el) => void \| null` | empty | Content of the cell above the track list. |
| `resizableSidebar` | `boolean` | `true` | Drag the sidebar's right edge to resize; double-click resets. `setSidebarWidth(px)` does it from code. |
| `minSidebarWidth` / `maxSidebarWidth` | `number` | `120` / `480` | Drag limits. |
| `collapsibleSidebar` | `boolean` | `true` | Dragging the edge below half of `minSidebarWidth` hides the sidebar; dragging back out in the same drag shows it again. |
| `sidebarEdgeHandle` | `boolean` | `true` | While it is hidden, a handle at the left edge drags it back out (double-click opens it). Needs `resizableSidebar`. Default `false` for the bottom roll of `tracks+pianoroll`. |
| `onSidebarResize` | `(width) => void` | – | While the sidebar is dragged. |
| `onSidebarToggle` | `(visible) => void` | – | A drag of the edge (or a double-click on the edge handle) hid / showed the sidebar. |
| `onTrackSelect` | `(track \| null) => void` | – | A sidebar click changed `focusTrackId`. |

What the headers show, as in the [track rows](tracks-view.md#what-a-header-shows):

| option | type | default | description |
|---|---|---|---|
| `showMixer` / `showMuteSolo` | `boolean` | `true` | Fader + pan / M + S in sidebar rows. |
| `headerLayout` | `TrackHeaderItem[][]` | `[["name","mute","solo"],["sub","fader","pan"]]` | See [Header parts](tracks-view.md#header-parts). |
| `faderRange` | `{ min?, max?, curve? }` | `{ min: -60, max: 6, curve: 2.2 }` | See [Fader range](tracks-view.md#fader-range). |
| `faderTooltip` | `boolean` | `false` | The dB value in a bubble over the knob. |
| `faderFill` | `boolean` | `false` | A quiet fill from the left end of the fader to the knob. |
| `meter` | `"strip" \| "fader" \| false` | `false` | See [Level meters](tracks-view.md#level-meters). |
| `stripColor` | `"base" \| "light"` | `"base"` | Shade of the track color for the header's color strip and pan arc. |
| `subtitle` | `(track) => string` | GM instrument | Sidebar row subtitle. |

## Extra parts

| option | type | default | description |
|---|---|---|---|
| `topBar` | `HTMLElement` | – | Element placed above the ruler. |
| `cornerText` | `string` | `""` | Text in the corner above the keyboard. |

## Methods

| | |
|---|---|
| `setTracks(sel)` | Show other tracks. |
| `update(partialOptions)` | Change options, e.g. `{ colorBy: "velocity" }`. |
| `height`, `setHeight(px)` | Height of the note area, without a rebuild. |
| `centerPitch(pitch)` | Scroll to a pitch. |
| `highlightTrack(id \| null)`, `highlightedTrackId` | Emphasize one track, as hovering its legend chip does. An id that isn't shown fades every track. |
| `onHighlightChange((id, track) => …) → unsubscribe` | The emphasis changed; see [`linkHighlight`](several-players.md#share-the-highlighted-track-linkhighlight). |
| `focusTrackId` | The focused track, or null. |
| `setSidebarWidth(px)` | |
| `setTheme`, `invalidate`, `destroy` | |
