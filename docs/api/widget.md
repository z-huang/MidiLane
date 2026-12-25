# The widget: `createMidiLane`

```ts
const ml = createMidiLane(container: HTMLElement | string, options?: MidiLaneOptions): MidiLane
```

The batteries-included widget: creates a `Player`, a `Viewport`, a `TransportBar` and the views for the layout.

**On this page:** [options](#options) · [transport option](#the-transport-option) ·
[which options work in which layout](#options-by-layout)

**Next page:** [Using the widget](widget-use.md): methods, sidebar, keyboard shortcuts, touch.

## Options

All optional. An option that the layout doesn't use is ignored without a warning; the notes say so where it matters.

### Content

What to play. The same fields as [`PlayerSource`](player.md#playersource), which also has `notes`, `bpm` and more.

| option | type | default | description |
|---|---|---|---|
| `midi` | `BinarySource` | – | MIDI file: URL, `ArrayBuffer`, typed array, `Blob`/`File`. |
| `audio` | `(AudioSource \| BinarySource)[]` | `[]` | Audio tracks (rows with waveforms). |
| `title` | `string` | file name | Title shown in the transport / arrangement corner. |
| `parse` | `ParseMidiOptions` | – | How MIDI becomes lanes (`splitBy`, `skipEmptyTracks`, `trackName`). |
| `trackOverrides` | `Record<id \| index, {name,color,meta,muted,solo,gainDb,trimDb,pan}>` | – | Per-track overrides, keyed by id (`"midi-2"`, `"audio-0"`) or MIDI lane index. `trimDb` is a hidden pre-fader gain, see [Per-track trim](audio.md#per-track-trim). |
| `beatGrid` | `BeatGridInput` | – | Explicit `{ beats?, downbeats?, beatsPerBar?, firstBar? }` in seconds. The ruler and grid follow it. See [BeatGrid](timing.md#beatgrid). |
| `beatSource` | `"auto" \| "midi" \| "beats"` | `"auto"` | Where bars, beats and tempo come from. `auto` = the beat grid if given, else the MIDI. See [Beat source](timing.md#beat-source). |

### Layout and size

| option | type | default | description |
|---|---|---|---|
| `layout` | `"tracks" \| "pianoroll" \| "tracks+pianoroll" \| "falling"` | `"tracks"` | Layout preset. `"falling"` = notes fall onto a horizontal keyboard (Synthesia style). |
| `fill` | `boolean` | `false` | **Only `tracks` and `tracks+pianoroll`.** Fill the container instead of growing with the content. The container needs a height, e.g. `height: 100vh`. The track rows scroll in the room that is left. |
| `transport` | `boolean \| (TransportItem \| HTMLElement)[] \| TransportConfig` | `true` | `false` hides it; an array picks items; an object configures it (below). |
| `sidebar` | `boolean` | `true` (`false` in `pianoroll`) | **Not in `falling`.** The track list on the left. See [Sidebar](widget-use.md#sidebar). |
| `sidebarEdgeHandle` | `boolean` | `true` | While the sidebar is hidden, a thin handle at the left edge drags it back out. See [Sidebar](widget-use.md#sidebar). |
| `className` | `string` | – | Extra class on the root. |

Options of one view go in an object of their own:

| option | type | default | description |
|---|---|---|---|
| `tracks` | `Partial<ArrangementViewOptions>` | – | **Only `tracks` and `tracks+pianoroll`.** See [Track rows](tracks-view.md). |
| `pianoRoll` | `Partial<PianoRollViewOptions>` | – | **Only `pianoroll` and `tracks+pianoroll`.** See [Piano roll](piano-roll.md). |
| `falling` | `Partial<FallingNotesViewOptions>` | – | **Only `falling`.** See [Falling notes](falling-notes.md). |

### Look

| option | type | default | description |
|---|---|---|---|
| `theme` | `"dark" \| "light" \| Partial<Theme> & {extends?}` | `"dark"` | See [THEMING.md](../THEMING.md). |
| `trackColors` | `(string \| TrackColor)[] \| Record<idOrName, string \| TrackColor>` | – | Static track colors (array by track position at load, or map by id / name). See [Track colors](view-options.md#track-colors). |
| `trackColor` | `(track, index, theme) => string \| TrackColor \| undefined` | palette | Per-track color function (highest precedence). |
| `colorPicker` | `boolean \| "popover" \| "native"` | `true` | Click a header color strip / legend dot to pick a color. `true`/`"popover"`: in-page picker opened at the click position; `"native"`: browser `<input type="color">`. |
| `buttonTooltips` | `boolean` | `false` | Styled tooltips on the widget's buttons, shown sooner than the browser's. See [Button tooltips](widget-use.md#button-tooltips). |
| `noteAnimation`, `trackAnimation` |  |  | Forwarded to the views, see [Shared view options](view-options.md). |

### Ruler and grid

| option | type | default | description |
|---|---|---|---|
| `timeUnit` | `"auto" \| "bars" \| "beats" \| "seconds"` | `"auto"` | Unit of the ruler and grid. `auto` follows [`beatSource`](timing.md#beat-source): `beats` for a beat grid, `bars` for MIDI, `seconds` without either. |
| `showGrid` | `boolean` | `true` | Draw the time grid in lanes and piano roll (`falling`: horizontal bar / beat lines). |
| `gridDetail` | `"bar" \| "beat" \| "sub"` | `"sub"` | Finest grid level drawn (density still adapts to zoom). |
| `gridSubdivision` | `number` | `4` | Max grid lines per beat. |
| `showRuler` | `boolean` | `true` | Show the time ruler row above lanes / piano roll. `falling` has no ruler; `false` only hides the bar numbers on its grid lines. |

### Zoom and following the playhead

**`falling` ignores all of these**: its zoom is the fall speed, and it always follows.

| option | type | default | description |
|---|---|---|---|
| `follow` | `"anchor" \| "page" \| "center" \| "off"` | `"anchor"` | How the view follows the playhead. See [Follow modes](widget-use.md#follow-modes). |
| `followAnchor` | `number` | `0.25` | Playhead x for `follow: "anchor"`, as a fraction of the view width. |
| `followCatchUp` | `number` | `1` | Glide time constant (s) when the playhead is right of the anchor; larger = slower. |
| `zoomAnimationMs` | `number` | `250` | Duration of the animated zoom of the buttons and shortcuts. Wheel and pinch are immediate. `0` = jump. |
| `comfortPxPerSecond` | `number` | `80` | The readable scale that the `"zoomToggle"` / `"zoomComfort"` buttons and the Z / 1 keys zoom to. |
| `viewport` | `Viewport` | own | Share zoom and scroll with another widget: pass its `ml.viewport`. See [Several players](several-players.md#share-zoom-and-scroll). |

### Mouse, touch and keyboard

| option | type | default | description |
|---|---|---|---|
| `wheelZoom` | `"modifier" \| "always" \| "off"` | `"modifier"` | Wheel behaviour. In `falling` the zoom is the fall speed and the plain wheel scrubs time. |
| `touchGestures` | `boolean` | `true` | Drag to pan, pinch to zoom, tap to seek. `false` = touches behave like a mouse. See [Touch gestures](widget-use.md#touch-gestures). |
| `loopDrag` | `boolean` | `true` | Shift + drag on the ruler sets the A–B loop. |
| `keyboardShortcuts` | `boolean \| "document"` | `true` | Space, arrows, + / − and more. `true`: while the widget has focus. `"document"`: anywhere on the page. See [Keyboard shortcuts](widget-use.md#keyboard-shortcuts). |

### Playback

| option | type | default | description |
|---|---|---|---|
| `loop` | `boolean` | `false` | Loop the whole song. |
| `loopRange` | `{ start, end }` | – | Repeat this part (seconds). See [A–B loop](widget-use.md#ab-loop). |
| `metronome` | `MetronomeOptions` | off | Metronome of the created player (ignored with `player`); see [Metronome](timing.md#metronome). Toggle with the `"metronome"` transport item. |
| `mediaSession` | `boolean \| { title?, artist?, album?, artwork? }` | `true` | The system's media controls (lock screen, media keys). Ignored with `player`. See [Media controls](widget-use.md#media-controls). |
| `player` | `Player` | new | Bring your own player (not destroyed with the widget). |
| `engine` | `AudioEngine` | shared | Engine for the created player. |

### The bottom piano roll

**Only `tracks+pianoroll`.**

| option | type | default | description |
|---|---|---|---|
| `detailMode` | `"selected" \| "all"` | `"selected"` | What the bottom roll shows: the selected track or all of them. |
| `detailOpen` | `"always" \| "onSelect"` | `"always"` | `"always"`: on screen from the start, with the first MIDI track selected. `"onSelect"`: hidden until a track is clicked. See [Opening and closing it](widget-use.md#opening-and-closing-the-bottom-roll). |
| `detailAnimationMs` | `number` | `220` | Duration of its open / close animation. `0` = at once. |
| `resizableDetail` | `boolean` | `false` | Drag its top edge to change its height (`pianoRoll.height`); double-click resets. |
| `minDetailHeight` / `maxDetailHeight` | `number` | `80` / `800` | Drag limits. With `fill` the roll also stops where it would leave less than about two track rows, and has no other upper limit by default. |

### Callbacks

| option | type | default | description |
|---|---|---|---|
| `onLoad` | `(ml) => void` | – | After content loads. |
| `onError` | `(error) => void` | `console.error` | Load / playback errors. |
| `onSidebarToggle` | `(visible) => void` | – | The sidebar was shown / hidden (also when its edge was dragged closed / open). |
| `onDetailToggle` | `(open) => void` | – | **Only `tracks+pianoroll`.** The bottom roll is shown / hidden. Called when the change starts, before the animation. |
| `onDetailResize` | `(height) => void` | – | While the bottom roll is resized by dragging. |

For playback events (`play`, `timeupdate`, …) use [`ml.player.on(…)`](player.md#events).

## The `transport` option

`false` hides the bar, an array picks its [items](transport.md#items), an object sets more:

| field | type | default | description |
|---|---|---|---|
| `items` | `(TransportItem \| HTMLElement)[]` | by layout, below | Which [items](transport.md#items), in which order. |
| `position` | `"corner" \| "top"` | `"corner"` | `corner`: the cell above the track headers. `top`: a row of its own above the views, with more room. |
| `tempoSource` | `"auto" \| "midi" \| "beats"` | `beatSource` | Where the `"tempo"` item reads the BPM. By default it follows the player's `beatSource`. Change later with `ml.transport.tempoSource = …` (`undefined` = follow `beatSource` again). |
| `title` | `string` | player title | Text of the `"title"` item. |
| `download` | `TransportDownloadOptions` | all formats, menu | The `"download"` item; see [TransportBar](transport.md). |
| `bufferingSpinner` | `boolean` | `true` | While playback waits for audio that hasn't loaded yet (progressive loading), a ring spins around the play button (after 250 ms of waiting, so short stalls don't flicker). |

Default items:

| layout | items |
|---|---|
| `tracks`, `tracks+pianoroll` | `["play","stop","time","spacer","zoomToggle"]` |
| `pianoroll` | `DEFAULT_TRANSPORT_ITEMS`: `["play","stop","time","position","title","status","follow","zoomToggle"]` |
| `falling` | `["play","stop","time","position","title","status"]` |

- `"status"` shows loading progress and errors. The `tracks` layouts don't have it by default.
- `"corner"` exists only in the `tracks` layouts. It becomes `"top"` when that cell is hidden (`showRuler: false`,
  `headerWidth: 0`).
- `falling` has no horizontal zoom and no sidebar, so it drops `"follow"`, `"zoomIn"`, `"zoomOut"`, `"fit"`,
  `"zoomComfort"`, `"zoomToggle"` and `"sidebar"`.

```ts
createMidiLane(el, {
  midi, beatGrid,
  transport: { items: ["play", "stop", "time", "position", "tempo", "spacer", "fit"], position: "top" },
});
```

The corner cell shows the transport when it sits there; otherwise `tracks.corner` (default: the song title; `null` = empty).
The same cell above the track sidebar of the `pianoroll` layout is `pianoRoll.sidebarCorner` (default: empty).

## Options by layout

Options that don't apply to the current layout are ignored silently (no error, no warning).
✅ = works, ⚠️ = works differently or partly (see notes), – = ignored.

| option | `tracks` | `pianoroll` | `tracks+pianoroll` | `falling` |
|---|:-:|:-:|:-:|:-:|
| content (`midi`, `notes`, `audio`, `progressiveAudio`, `title`, `parse`, `trackOverrides`, `beatGrid`, `beatSource`) | ✅ | ⚠️ ¹ | ✅ | ⚠️ ¹ |
| `theme`, `trackColor(s)`, `colorPicker`, `loop`, `loopRange`, `metronome`, `mediaSession`, `player`, `engine`, callbacks | ✅ | ✅ | ✅ | ✅ |
| `transport` (`items`, `tempoSource`, `title`, `download`, `bufferingSpinner`) | ✅ | ✅ | ✅ | ⚠️ ² |
| `transport.position: "corner"` | ✅ | – (top) | ✅ | – (top) |
| `timeUnit`, `showGrid`, `gridDetail`, `gridSubdivision` | ✅ | ✅ | ✅ | ✅ ³ |
| `showRuler` | ✅ | ✅ | ✅ | ⚠️ ³ |
| `viewport`, `follow`, `followAnchor`, `followCatchUp`, `comfortPxPerSecond`, `zoomAnimationMs` | ✅ | ✅ | ✅ | – |
| streaming (`appendNotes`, `addTrack`, `appendAudio`, `addAudioTrack`, `removeTrack`, `replaceTrack`, `moveTrack`; view options `noteAnimation`, `trackAnimation`; `tracks.clipAnimation`, `tracks.waveformAnimation`) | ✅ | ✅ | ✅ | ✅ |
| `wheelZoom` | ✅ | ✅ | ✅ | ⚠️ ⁴ |
| `touchGestures` | ✅ | ✅ | ✅ | ⚠️ ⁷ |
| `loopDrag` | ✅ | ✅ | ✅ | – |
| `keyboardShortcuts` | ✅ | ✅ | ✅ | ⚠️ ⁴ |
| `tracks: {…}` | ✅ | – | ✅ ⁵ | – |
| `pianoRoll: {…}` | – | ✅ | ⚠️ ⁶ | – |
| `falling: {…}` | – | – | – | ✅ |
| `detailMode`, `setDetailMode()` | – | – | ✅ | – |
| `detailOpen`, `setDetailOpen()`, `detailAnimationMs`, `resizableDetail` (+ min / max, callbacks) | – | – | ✅ | – |
| `fill` | ✅ | – | ✅ | – |
| `sidebar`, `setSidebar()`, `"sidebar"` item | ✅ (header column) | ✅ (track list, default off) | ✅ (header column) | – |

1. **Audio tracks** (`audio`) play in every layout, but only `tracks` / `tracks+pianoroll` draw them (as waveform rows).
   The piano-roll and falling views show MIDI tracks only. Mute an audio track through `ml.player.setMuted(id, …)`.
2. `"follow"`, `"zoomIn"`, `"zoomOut"`, `"fit"`, `"zoomComfort"`, `"zoomToggle"` act on the horizontal viewport, which `falling` doesn't use, so the
   widget leaves them out even when you list them. Use `falling.lookahead` / `ml.falling.zoom(f)` for the fall speed.
3. `falling` draws the grid as horizontal lines that fall with the notes. It has no ruler row: `showRuler: false`
   only hides the bar numbers on those lines, and the shared `rulerHeight` doesn't apply.
4. In `falling`: the plain wheel scrubs time; ⌘/ctrl + wheel (`"modifier"`) or the plain wheel (`"always"`) changes the
   fall speed; `"off"` disables both. Shortcuts: + / − change the fall speed, `0` (fit), `1` (readable zoom), `Z` and M / S do nothing.
5. In `tracks` / `tracks+pianoroll`, `tracks.corner` is shown only while the transport is not in the corner
   (`transport.position: "top"`, `transport: false`, …).
6. In `tracks+pianoroll` the widget drives the bottom roll from the track selection, so it **overwrites**
   `pianoRoll.tracks`, `pianoRoll.focusTrackId` and `pianoRoll.keyLabels` (`"all"` for a selected drum track, else `"c"`).
   Use `detailMode` / `arrangement.select(id)` instead.
   `pianoRoll.height` defaults to 320 here (380 in `pianoroll`).
7. In `falling`: one finger scrolls the page; two fingers drag vertically to scrub (the notes follow the fingers) and
   pinch to change the fall speed. `falling.oneFingerScrub: true` makes one finger scrub too (for full-screen layouts).

View-level options that `falling` ignores: `clickToSeek`, `showPlayhead` and `rulerHeight` (the keyboard edge is the hit
line, and seeking is done with the wheel or the transport).

`ml.updateViews(patch)` forwards the patch to every view the layout has, under the same rules.
