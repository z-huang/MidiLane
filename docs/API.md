# API reference

Everything is exported from `midilane` (`src/index.ts`). All options are optional unless marked **required**.
Types are fully declared in TypeScript; your editor shows the same docs on hover.
Without a bundler, import the same API from `dist/standalone/midilane.standalone.js` (all dependencies bundled, see the README).

- [createMidiLane / MidiLane](#createmidilane--midilane)
  - [Options by layout](#options-by-layout) (what is ignored where)
- [Player](#player) (headless playback)
  - [Syncing several players](#syncing-several-players) (`syncTime`)
- [AudioEngine](#audioengine) (synth, soundfont, AudioContext)
- [ArrangementView](#arrangementview) (layouts 1 & 2)
- [PianoRollView](#pianorollview) (layout 3 / detail)
- [FallingNotesView](#fallingnotesview) (Synthesia-style falling notes)
- [Shared view options](#shared-view-options-baseviewoptions)
- [TransportBar](#transportbar)
- [Export](#export) (WAV / MP3 / Opus / MIDI)
- [Viewport](#viewport)
- [BeatGrid](#beatgrid) (custom beat / downbeat grids)
- [Track colors](#track-colors)
- [Data types](#data-types)
- [Utilities](#utilities)

---

## createMidiLane / MidiLane

```ts
const ml = createMidiLane(container: HTMLElement | string, options?: MidiLaneOptions): MidiLane
```

The batteries-included widget: creates a `Player`, a `Viewport`, a `TransportBar` and the views for the layout.

### MidiLaneOptions

Content (same fields as [`PlayerSource`](#playersource)):

| option | type | default | description |
|---|---|---|---|
| `midi` | `BinarySource` | – | MIDI file: URL, `ArrayBuffer`, typed array, `Blob`/`File`. |
| `audio` | `(AudioSource \| BinarySource)[]` | `[]` | Audio tracks (rows with waveforms). |
| `title` | `string` | file name | Title shown in the transport / arrangement corner. |
| `parse` | `ParseMidiOptions` | – | How MIDI becomes lanes (`splitBy`, `skipEmptyTracks`, `trackName`). |
| `trackOverrides` | `Record<id \| index, {name,color,meta,muted,solo,gainDb,trimDb,pan}>` | – | Per-track overrides, keyed by id (`"midi-2"`, `"audio-0"`) or MIDI lane index. `trimDb` is a hidden pre-fader gain, see [Per-track trim](#per-track-trim). |
| `beatGrid` | `BeatGridInput` | – | Explicit `{ beats?, downbeats?, beatsPerBar?, firstBar? }` in seconds. The ruler and grid follow it. See [BeatGrid](#beatgrid). |
| `beatSource` | `"auto" \| "midi" \| "beats"` | `"auto"` | Shared beat source: ruler / grid (`timeUnit: "auto"`), bar.beat display, tooltips, clip snapping, transport tempo and metronome. `auto` = beat grid if given, else MIDI. See [Beat source](#beat-source). |

Layout and behaviour:

| option | type | default | description |
|---|---|---|---|
| `layout` | `"tracks" \| "pianoroll" \| "tracks+pianoroll" \| "falling"` | `"tracks"` | Layout preset. `"falling"` = notes fall onto a horizontal keyboard (Synthesia style). |
| `theme` | `"dark" \| "light" \| Partial<Theme> & {extends?}` | `"dark"` | See [THEMING.md](THEMING.md). |
| `transport` | `boolean \| (TransportItem \| HTMLElement)[] \| TransportConfig` | `true` | `false` hides it; an array picks items; an object configures it (below). |
| `timeUnit` | `"auto" \| "bars" \| "beats" \| "seconds"` | `"auto"` | Ruler/grid unit. `auto` follows `beatSource` (beat grid → `beats`, MIDI → `bars`), `seconds` when that source has no data. `bars` / `beats` override it for the ruler and grid only. |
| `showGrid` | `boolean` | `true` | Draw the time grid in lanes and piano roll (`falling`: horizontal bar / beat lines). |
| `gridDetail` | `"bar" \| "beat" \| "sub"` | `"sub"` | Finest grid level drawn (density still adapts to zoom). |
| `gridSubdivision` | `number` | `4` | Max grid lines per beat. |
| `showRuler` | `boolean` | `true` | Show the time ruler row above lanes / piano roll. `falling` has no ruler; `false` only hides the bar numbers on its grid lines. |
| `viewport` | `Viewport` | own | **Ignored by `falling`.** Share zoom / scroll with other widgets: pass another widget's `ml.viewport` (or a `new Viewport()`). The timeline spans the longest content of all sharing widgets. With it, `follow` / `followAnchor` / `followCatchUp` are ignored (set them on that viewport). Pair with [`syncTime`](#syncing-several-players) to link the playheads too. |
| `follow` | `"anchor" \| "page" \| "center" \| "off"` | `"anchor"` | **Ignored by `falling`** (always follows). Playhead follow mode. `anchor`: the playhead settles at `followAnchor` and the content scrolls under it (left of the anchor it moves on its own; right of it the view glides it back). Scrolling the timeline by hand during playback turns it off (`viewport.stopFollowing()`); the follow button / F key turn it back on. |
| `followAnchor` | `number` | `0.25` | **Ignored by `falling`.** Playhead x for `follow: "anchor"`, as a fraction of the view width. |
| `followCatchUp` | `number` | `1` | **Ignored by `falling`.** Glide time constant (s) when the playhead is right of the anchor; larger = slower. |
| `zoomAnimationMs` | `number` | `250` | **Ignored by `falling` and with `viewport`.** Duration of the animated zoom of the zoom / fit / readable-zoom buttons and the + / − / 0 / 1 shortcuts (wheel and pinch stay immediate). `0` = jump. |
| `comfortPxPerSecond` | `number` | `80` | **Ignored by `falling` and with `viewport`.** Zoom of the `"zoomComfort"` button / `1` shortcut: a readable scale for long songs (see `Viewport.zoomComfort`). |
| `trackColors` | `(string \| TrackColor)[] \| Record<idOrName, string \| TrackColor>` | – | Static track colors (array by track position at load, or map by id / name). See [Track colors](#track-colors). |
| `trackColor` | `(track, index, theme) => string \| TrackColor \| undefined` | palette | Per-track color function (highest precedence). |
| `colorPicker` | `boolean \| "popover" \| "native"` | `true` | Click a header color strip / legend dot to pick a color. `true`/`"popover"`: in-page picker opened at the click position; `"native"`: browser `<input type="color">`. |
| `wheelZoom` | `"modifier" \| "always" \| "off"` | `"modifier"` | Wheel behaviour. In `falling` the zoom is the fall speed and the plain wheel scrubs time. |
| `touchGestures` | `boolean` | `true` | Touch screens: one-finger horizontal drag pans the timeline (with momentum), two-finger pinch zooms, a tap seeks (and selects / shows a note tooltip), dragging the ruler scrubs. Vertical swipes still scroll the page (the piano roll scrolls its pitch rows first when they overflow). Piano keys audition on tap (a swipe over them scrolls the page). `falling`: one finger scrolls the page, two fingers drag to scrub and pinch to change the fall speed (`falling.oneFingerScrub` for one-finger scrubbing). `false` = touches behave like a mouse. |
| `keyboardShortcuts` | `boolean \| "document"` | `true` | Space, Home / Enter (rewind to 0; Enter not on a focused button or link, which it clicks), ←/→ (±2 s), + / − / 0 (zoom; 0 = fit), 1 (readable zoom around the playhead, `comfortPxPerSecond`), Z (whole song ⇄ readable zoom around the playhead, `viewport.toggleZoom`), F (follow the playhead on / off, like the `"follow"` button), M / S (mute / solo the selected track; alt+S = exclusive solo), E (show / hide the bottom roll with `detailOpen: "onSelect"`; Esc hides it), while the widget has focus. The selected track is the arrangement's selected row, or the piano roll's focused track (click it in the sidebar); in the `"tracks"` layout rows are only selectable with `tracks.selectable: true` or `tracks.onTrackSelect`. In `falling`, + / − change the fall speed, 0, Z, F and M / S do nothing. `"document"`: the same keys anywhere on the page (for a page built around one player; with several, each reacts). Not while typing (text fields, selects, contenteditable) or with ctrl / ⌘; on a focused slider or other form control only Space (the control keeps its arrows); Space on a focused button plays / pauses instead of clicking it. Keys are matched by `shortcutKey(ev)`: the typed character when it is ASCII (so AZERTY / Dvorak keep their letters), else the physical key, so the shortcuts also work with an input method on (Chinese, Japanese, …) or a non-Latin layout. |
| `buttonTooltips` | `boolean` | `false` | Styled tooltips on hover over the widget's buttons (transport, track headers, the roll's close button, buttons you put in the transport), shown sooner than the browser's own `title` tooltip. The text is the button's `title`; a trailing "(…)" is shown as a key cap: `"Play / pause (space)"`. Not on touch. `bindButtonTips(root) → unbind` does the same for any element. |
| `loop` | `boolean` | `false` | Loop playback. |
| `mediaSession` | `boolean \| { title?, artist?, album?, artwork? }` | `true` | OS media controls (iOS lock screen / Dynamic Island / Control Center, Android notification, media keys) of the created player (ignored with `player`): shows the song title (else `document.title`) with `document.title` as the second line and the page's `apple-touch-icon` (else a non-SVG favicon) as artwork, instead of the page's domain; their play / pause / seek buttons drive the player. An object overrides the fields; `false` = off. Change later with `ml.player.setMediaSession(…)`. |
| `metronome` | `MetronomeOptions` | off | Metronome of the created player (ignored with `player`); see [Metronome](#metronome). Toggle with the `"metronome"` transport item. |
| `noteAnimation`, `trackAnimation` | | | Forwarded to the views, see [Shared view options](#shared-view-options-baseviewoptions). |
| `sidebar` | `boolean` | `true` (`false` in `pianoroll`) | Track sidebar: the column of track headers (color, name, instrument, M/S, volume, pan) left of the timeline. `tracks` / `tracks+pianoroll`: the arrangement's header column (width from `tracks.headerWidth`). `pianoroll`: a track list left of the keyboard (`pianoRoll.sidebarWidth`, `pianoRoll.sidebarRowHeight`; replaces the auto legend). **Not in `falling`.** Toggle with `ml.setSidebar()` / `ml.toggleSidebar()` or the `"sidebar"` transport item; dragging its edge almost closed also hides it (`tracks.collapsibleHeader` / `pianoRoll.collapsibleSidebar`). |
| `sidebarEdgeHandle` | `boolean` | `true` | While the sidebar is hidden, a thin handle at the widget's left edge drags it back out (double-click opens it). Sets `tracks.headerEdgeHandle` / `pianoRoll.sidebarEdgeHandle`. In `tracks+pianoroll` only the arrangement's: the detail piano roll has no handle there (`pianoRoll.sidebarEdgeHandle: true` adds one). |
| `onSidebarToggle` | `(visible) => void` | – | The sidebar was shown / hidden (also when its edge was dragged closed / open). |
| `tracks` | `Partial<ArrangementViewOptions>` | – | Forwarded to the arrangement view. **Only `tracks` and `tracks+pianoroll`.** |
| `pianoRoll` | `Partial<PianoRollViewOptions>` | – | Forwarded to the piano roll. **Only `pianoroll` and `tracks+pianoroll`** (where a few fields are managed by the widget, see [Options by layout](#options-by-layout)). |
| `falling` | `Partial<FallingNotesViewOptions>` | – | Forwarded to the falling-notes view. **Only `falling`.** |
| `detailMode` | `"selected" \| "all"` | `"selected"` | **Only `tracks+pianoroll`:** what the bottom roll shows. |
| `detailOpen` | `"always" \| "onSelect"` | `"always"` | **Only `tracks+pianoroll`:** when the bottom roll is on screen. `"always"`: from the start, with the first MIDI track selected. `"onSelect"` (GarageBand style): hidden, nothing selected, until a track is selected (click its header or a clip). Clicking the selected track again, the close button (right end of the roll's ruler), Esc, the E key or `setDetailOpen(false)` hide it again (E and another click also open it). |
| `detailAnimationMs` | `number` | `220` | **Only `tracks+pianoroll`:** duration of the bottom roll's open / close animation (its height eases between 0 and full; a toggle mid-way reverses from where it is). `0` = at once. |
| `onDetailToggle` | `(open) => void` | – | **Only `tracks+pianoroll`:** the bottom roll was shown / hidden; called when the change starts, before the `detailAnimationMs` animation. |
| `resizableDetail` | `boolean` | `false` | **Only `tracks+pianoroll`:** drag the top edge of the bottom roll to change its height (`pianoRoll.height`, the note area); double-click resets. |
| `minDetailHeight` / `maxDetailHeight` | `number` | `80` / `800` | Drag limits of `resizableDetail`. With `fill` the roll also stops where it would leave less than about two track rows, and has no other upper limit by default. |
| `onDetailResize` | `(height) => void` | – | While the bottom roll is resized by dragging. |
| `player` | `Player` | new | Bring your own player (not destroyed with the widget). |
| `engine` | `AudioEngine` | shared | Engine for the created player. |
| `fill` | `boolean` | `false` | **Only `tracks` and `tracks+pianoroll`:** fill the container's height (which must be set, e.g. `height: 100vh`) instead of growing with the content. The track rows take the room the transport and the bottom roll leave and scroll past it; the bottom roll sits at the bottom. |
| `className` | `string` | – | Extra class on the root. |
| `onLoad` | `(ml) => void` | – | After content loads. |
| `onError` | `(error) => void` | `console.error` | Load / playback errors. |

`transport` as an object (`TransportConfig`), every field optional:

| field | type | default | description |
|---|---|---|---|
| `items` | `(TransportItem \| HTMLElement)[]` | `["play","stop","time","spacer","zoomToggle"]` (tracks layouts), `DEFAULT_TRANSPORT_ITEMS` ("pianoroll"), `["play","stop","time","position","title","status"]` ("falling") | Items in order; see [TransportBar](#transportbar). In `falling`, `"follow"`, `"zoomIn"`, `"zoomOut"`, `"fit"`, `"zoomComfort"`, `"zoomToggle"` and `"sidebar"` are left out even when listed (no horizontal viewport / track sidebar there). `"sidebar"` is in no default list. |
| `position` | `"corner" \| "top"` | `"corner"` | `"corner"` only exists in `tracks` / `tracks+pianoroll`. `corner`: the cell above the track headers, left of the ruler. `top`: its own full-width row above the views (room for `"position"`, `"tempo"`, …). `corner` falls back to `top` when that cell is hidden (`showRuler: false`, `headerWidth: 0`) and in the "pianoroll" / "falling" layouts. |
| `tempoSource` | `"auto" \| "midi" \| "beats"` | `beatSource` | Where the `"tempo"` item reads the BPM. By default it follows the player's `beatSource`. Change later with `ml.transport.tempoSource = …` (`undefined` = follow `beatSource` again). |
| `title` | `string` | player title | Text of the `"title"` item. |
| `download` | `TransportDownloadOptions` | all formats, menu | The `"download"` item; see [TransportBar](#transportbar). |
| `bufferingSpinner` | `boolean` | `true` | While playback waits for audio that hasn't loaded yet (progressive loading), a ring spins around the play button (after 250 ms of waiting, so short stalls don't flicker). |

```ts
createMidiLane(el, {
  midi, beatGrid,
  transport: { items: ["play", "stop", "time", "position", "tempo", "spacer", "fit"], position: "top" },
});
```

The corner cell shows the transport when it sits there; otherwise `tracks.corner` (default: the song title; `null` = empty).

### Options by layout

Options that don't apply to the current layout are ignored silently (no error, no warning).
✅ = works, ⚠️ = works differently or partly (see notes), – = ignored.

| option | `tracks` | `pianoroll` | `tracks+pianoroll` | `falling` |
|---|:-:|:-:|:-:|:-:|
| content (`midi`, `notes`, `audio`, `progressiveAudio`, `title`, `parse`, `trackOverrides`, `beatGrid`, `beatSource`) | ✅ | ⚠️ ¹ | ✅ | ⚠️ ¹ |
| `theme`, `trackColor(s)`, `colorPicker`, `loop`, `metronome`, `mediaSession`, `player`, `engine`, callbacks | ✅ | ✅ | ✅ | ✅ |
| `transport` (`items`, `tempoSource`, `title`, `download`, `bufferingSpinner`) | ✅ | ✅ | ✅ | ⚠️ ² |
| `transport.position: "corner"` | ✅ | – (top) | ✅ | – (top) |
| `timeUnit`, `showGrid`, `gridDetail`, `gridSubdivision` | ✅ | ✅ | ✅ | ✅ ³ |
| `showRuler` | ✅ | ✅ | ✅ | ⚠️ ³ |
| `viewport`, `follow`, `followAnchor`, `followCatchUp`, `comfortPxPerSecond`, `zoomAnimationMs` | ✅ | ✅ | ✅ | – |
| streaming (`appendNotes`, `addTrack`, `appendAudio`, `addAudioTrack`, `removeTrack`, `replaceTrack`, `moveTrack`; view options `noteAnimation`, `trackAnimation`; `tracks.clipAnimation`, `tracks.waveformAnimation`) | ✅ | ✅ | ✅ | ✅ |
| `wheelZoom` | ✅ | ✅ | ✅ | ⚠️ ⁴ |
| `touchGestures` | ✅ | ✅ | ✅ | ⚠️ ⁷ |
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

### MidiLane members

| member | description |
|---|---|
| `root: HTMLElement` | The `.ml-root` element. Has the class `ml-playing` while the player plays (a CSS hook, no style of its own). |
| `player: Player` | The player. Subscribe to events here. |
| `viewport: Viewport` | Shared zoom/scroll. |
| `arrangement: ArrangementView \| null` | Present for `tracks*` layouts. |
| `pianoRoll: PianoRollView \| null` | Present for `pianoroll` and `tracks+pianoroll`. |
| `falling: FallingNotesView \| null` | Present for `falling`. |
| `transport: TransportBar \| null` | |
| `ready: Promise<void>` | Resolves when the initial content has loaded. |
| `load(source)` | Replace content. |
| `clear()` | Empty every track, keeping the lanes, mixer, tempo, beat grid and length (see `Player.clear()`). |
| `play() / pause() / toggle() / seek(t)` | Shortcuts to the player. |
| `setDetailMode("selected" \| "all")` | `tracks+pianoroll` only. |
| `setDetailOpen(bool)` / `detailOpen` | `tracks+pianoroll` only: show / hide the bottom roll (see `detailOpen` option); `detailOpen` is false in other layouts. |
| `setSidebar(bool)` / `toggleSidebar()` / `sidebarVisible` | Show / hide the track sidebar (see `sidebar`). No-op in `falling`. |
| `setTrackColor(id, color \| undefined)` | Change a track color (`undefined` = back to `trackColors` / palette). |
| `setBeatGrid(input \| null)` | Set / clear explicit beat & downbeat times. |
| `setBeatSource("auto" \| "midi" \| "beats")` | Switch the shared beat source (see [Beat source](#beat-source)). |
| `setShowGrid(bool)` | Toggle the grid in all views. |
| `setShowRuler(bool)` | Toggle the time ruler in all views. |
| `updateViews(patch)` | Update shared view options at runtime, e.g. `{ timeUnit, gridDetail, trackColors, showGrid, showRuler }`. |
| `setTheme(theme)` | Switch theme at runtime. |
| `destroy()` | Remove DOM and listeners. |

---

## Player

Headless: loads content, owns the clock and the mixer state, and drives the engine. Use it with no UI or with custom views.

```ts
const player = new Player({ engine?, loop?, playbackRate?, metronome?, beatSource?, mediaSession? });
await player.load({ midi: "a.mid", audio: ["a.wav"] });
await player.play();          // must be called from a user gesture the first time
player.on("timeupdate", ({ time }) => …);
```

| member | description |
|---|---|
| `load(source: PlayerSource): Promise<void>` | Load/replace content. Stops playback; the position (and the views' playheads) go back to 0. |
| `clear(): void` | Empty every track at once but keep the lanes: MIDI lanes lose their notes, audio tracks become empty streaming tracks. Track ids, names, colours, mixer state (mute / solo / gain / trim / pan), tempo, beat grid and length stay, so the views keep their layout. Stops playback, rewinds to 0, cancels a `load()` still in progress; emits `load` and `timeupdate`. For switching songs without the old one lingering while the next loads: `clear()` at once, then `load()` the next one when its data is in. Sets `cleared` (true until the next `load()`); meanwhile the piano roll keeps the last song's rows instead of a default piano range. |
| `play(): Promise<void>` | Start (initialises the engine on first call). |
| `pause()`, `stop()`, `toggle()`, `seek(seconds)` | Transport. |
| `beginScrub()`, `endScrub()`, `scrubbing` | Hold playback silent while dragging the playhead (repeated `seek`s don't restart the sound → no clicks); resumes at `endScrub()` if it was playing. `playing` stays true meanwhile. Dragging the playhead (ruler, or lanes / note grid with a mouse) and the falling-notes wheel / touch scrub use it. |
| `currentTime: number` | Position in seconds (smoothed, latency-compensated). |
| `duration: number` | Max of MIDI end and audio ends. |
| `playing: boolean` | True while playing, starting, or buffering. |
| `buffering: boolean` | True while playback waits for audio at the playhead to load ([progressive loading](#progressive-audio-loading)). |
| `audioLoaded(): Promise<void>` | Resolves once every progressively loaded audio track is complete (or failed). Export waits for it. |
| `audioLoadProgress → { loaded, total }` | Bytes of progressively loaded audio downloaded so far (`total` null while unknown). |
| `following: boolean` | True while paused but mirroring a linked player that plays ([`syncTime`](#syncing-several-players)): the position advances with that clock, views follow the playhead and glow sounding notes. |
| `playbackRate` | Speed. Audio tracks are resampled, so their pitch shifts. |
| `loop: boolean` | |
| `setMediaSession(info: boolean \| MediaSessionInfo)` | What the OS media controls show while this player plays (`mediaSession` option; default on: song title + `document.title`). `false` = off. Only the player that last started owns the controls. |
| `song: MidiSong \| null` | Parsed MIDI. |
| `tracks: Track[]` | MIDI lanes first, then audio tracks. |
| `tempoMap: TempoMap` | Ticks ↔ seconds ↔ bars. |
| `beatGrid: BeatGrid \| null` | User-supplied grid (from `source.beatGrid` / `setBeatGrid`). |
| `setBeatGrid(input \| null)` | Set or clear it (emits `grid`). |
| `beatSource`, `setBeatSource(source)` | Shared beat source, see [Beat source](#beat-source) (emits `grid` and `metronome`). |
| `resolveBeatSource(source?) → "midi" \| "beats"` | `"auto"` resolved (beat grid if set, else MIDI). |
| `hasMidiTempo` | True for a song with tempo (not notes without `bpm`, not audio only). |
| `positionAt(t, source?) → { bar, beat }` | From the beat source. `bar` is 0 when there is no bar data (before the first downbeat, `"beats"` without a grid). |
| `hasBars`, `hasBarsFor(source?)`, `barStart(t)`, `barEnd(t)`, `secondsPerBarAt(t)` | Bar helpers from the beat source (used for clip snapping). |
| `bpmAt(t, source = beatSource) → number \| null` | Tempo from `"midi"` (tempo map), `"beats"` (beat grid spacing) or `"auto"` (beat grid if set, else MIDI). `null` when the source has no data. |
| `metronome`, `setMetronome(patch)` | Metronome settings / change them (partial; emits `metronome`). See [Metronome](#metronome). |
| `metronomeClicks(t0, t1, source?, subdivision?) → { time, level }[]` | Click times in [t0, t1) for the current settings. `level`: 0 downbeat, 1 beat, 2 subdivision. |
| `setTrackColor(id, color \| undefined)` | Emits `trackchange`; views redraw. |
| `title: string` | |
| `getMixer(id)`, `setMixer(id, patch)` | Mixer state `{ muted, solo, gainDb, trimDb, pan }`. |
| `setMuted / setSolo / setGainDb / setTrimDb / setPan(id, v)` | Shortcuts. `setTrimDb` sets the hidden pre-fader gain ([Per-track trim](#per-track-trim)); the fader doesn't move. |
| `soloOnly(id \| null)` | Exclusive solo (or clear). |
| `isAudible(id)` | After mute/solo resolution. |
| `getLevel(id?) → number[] \| null` | Level for a meter: sample peak per channel (linear, 1 = 0 dBFS) over the last ~20 ms. With an audio track id: after its fader and pan. With a MIDI lane: the loudest of its synth channels per side, after the channel's gain and pan but dry (no shared reverb / chorus, so the meter falls before a reverb tail does); lanes sharing a channel read the same. Without: the master output. `[0, 0]` before anything played or while another player owns the engine; `null` for unknown ids, and for MIDI lanes when the engine uses a custom `workletUrl` (only the bundled worklet measures channels). Cheap per frame. |
| `hasLevel(id?)` | Whether `getLevel` can measure it (audio tracks, the master, and MIDI lanes unless `workletUrl` is custom). |
| `previewNote(pitch, trackId?, velocity?)` | Audition a note with a track's instrument. |
| `export(format, options?) → Promise<Blob>` | `"wav" \| "mp3" \| "opus" \| "midi"`; see [Export](#export). |
| `addTrack(input?: NoteTrackInput & TrackPosition) → MidiTrackData` | Add a MIDI lane at runtime (creates an empty song if none). Goes after the other MIDI lanes, or where `at` / `before` / `after` say (see [Track positions](#track-positions)). Emits `tracks`. |
| `appendNotes(track, notes: NoteInput[]) → Note[]` | Add notes at runtime (e.g. streamed from a model). Heard right away if playback is there; views animate them in. Emits `notes`. `track` is a track id, a lane name, or a `NoteTrackInput` (matched by name, default GM instrument name / "Drums"); **a missing lane is created on first use** (emits `tracks`), so instruments needn't be declared up front. |
| `lane(track) → MidiTrackData` | Resolve / create a lane the same way without adding notes. |
| `addAudioTrack(input?) → AudioTrackData` | Add an audio track at runtime (after all tracks, or where `at` / `before` / `after` say among the audio tracks; see [Track positions](#track-positions)). `input` is an `AudioSource` (`src`, `name`, `offset`, `color`, `gainDb`, `trimDb`, `muted`, …) plus `progressiveAudio`. **With `src`** (URL / bytes / File / AudioBuffer) the track is there at once (`loading: true`, empty waveform, length 0 until the file header is read) and its audio loads in the background; see [Adding audio from a file at runtime](#adding-audio-from-a-file-at-runtime). **Without `src`**: an empty streaming track to fill with `appendAudio` (`sampleRate` default 44100, `channels`). Emits `tracks`. |
| `moveTrack(track: string \| Track, to: number \| TrackPosition) → Track \| null` | Reorder a track among the tracks of its kind, without touching playback (no restart; ids, mixer state and colours stay). `to`: index among them, or a `TrackPosition`, counted without the moved track. Views follow (arrangement rows slide, `trackAnimation`). Emits `tracks` with `moved` (nothing if it's already there). `null` for an unknown id. See [Track positions](#track-positions). |
| `removeTrack(track: string \| Track) → Track \| null` | Remove a MIDI lane or an audio track at runtime, by id or object, **without reloading and without interrupting playback**: the other tracks sound on with no restart, the removed one falls silent at once (audio fades out over a few ms; a progressive download stops). The rest keep their ids, mixer state and palette colours; ids are not renumbered and a removed id is never reused (so ids are no longer contiguous: `midi-0`, `midi-2`). Views drop the track (animated by `trackAnimation`); a selected arrangement row is deselected. A lane of a loaded MIDI file is also taken out of the file (export, next play), keeping the other lanes' controllers and pedals; if it shares a synth channel with another lane while the file plays, the MIDI is reloaded at the current position (a short MIDI-only gap). Emits `tracks` with `removed`. Returns the removed track, or `null` for an unknown id. |
| `replaceTrack(track: string \| Track, input) → Track \| null` | Give a track new content at runtime (another audio take, another set of notes) **keeping its id, place, mixer state and colour**, without interrupting playback: the old content falls silent at once (audio fades out), the new one is heard from the current position. `input` is of the track's kind: a `NoteTrackInput` for a MIDI lane (`notes`, `program`, …), an `AudioSource` (+ `progressiveAudio`) for an audio track (`src` loads in the background as with `addAudioTrack`; no `src` = empty streaming track). `name`, `color`, `meta`, and `program` / `isDrum` (MIDI) or `offset` (audio) default to the old track's; mixer fields in `input` are ignored. The track object is new (same id). Views redraw it in place, selections by id stay. Emits `tracks` with `replaced` / `previous`. `null` for an unknown id. See [Replacing a track's content](#replacing-a-tracks-content). |
| `appendAudio(track, chunk: AudioChunk)` | Append PCM to a streaming audio track (e.g. audio a model generates). Chunks are laid end to end from the track's `offset`; heard as soon as playback reaches them (a chunk arriving after playback passed its start plays from the current position); the waveform and clip grow. Emits `audio`. `track` is a track id, a track name, or an `AudioSource` without `src` (matched by name, default "Audio"); **a missing track is created on first use**. `chunk`: `Float32Array` (-1…1) or `Int16Array` (16-bit PCM) for mono, an array of them per channel (`[left, right]`), or an `AudioBuffer` at the track's sample rate. |
| `noteAge(note) → ms` | Time since a note was appended (`Infinity` for loaded notes); for custom animations. |
| `destroy()` | |

**Events** (`player.on(name, fn)` returns an unsubscribe function):

| event | payload |
|---|---|
| `load` | `{ song, tracks }` |
| `play`, `pause`, `ended` | – |
| `seek` | `{ time, stop? }` (`stop: true` for the rewind of `stop()`) |
| `timeupdate` | `{ time }` (every animation frame while playing, and on seek) |
| `scrub` | `{ active }` (a scrub started / ended, see `beginScrub`) |
| `mixer` | `{ trackId, state }` |
| `trackchange` | `{ trackId }` (color changed) |
| `grid` | `{ beatGrid, beatSource }` (beat grid or beat source changed) |
| `metronome` | `{ metronome }` (settings changed) |
| `notes` | `{ trackId, notes }` (appended at runtime) |
| `audio` | `{ trackId, start, end, refresh? }` (PCM appended to a streaming audio track; timeline seconds) |
| `audio` (progressive) | same payload: a chunk of a progressively loaded track arrived; `refresh: true` when nothing new arrived and the audio was only re-laid out (positions corrected, or consolidated when the track finished) |
| `buffering` | `{ buffering }` (playback waits for / resumes after missing audio at the playhead) |
| `audioloaded` | `{ trackId }` (a progressively loaded track is complete; `track.loading` is now false) |
| `tracks` | `{ tracks, added }` (track added at runtime), `{ tracks, removed }` (`removeTrack`), `{ tracks, moved }` (`moveTrack`) or `{ tracks, replaced, previous }` (`replaceTrack`: the new track object and the old one, same id) |
| `status` | `{ status: "idle" \| "loading" \| "ready" \| "error", message? }` |
| `soundfont` | `{ loaded, total, done }` (soundfont download progress in bytes, relayed from the engine; `total` is `null` without a Content-Length) |
| `error` | `{ error }` |

### Beat source

One setting decides where beats, bars and tempo come from: `"midi"` (tempo map + time signatures), `"beats"` (the
given `beatGrid`) or `"auto"` (default: beat grid if given, else MIDI). Everything musical follows it, so the grid,
bar.beat display, tempo and clicks never disagree:

| follows `beatSource` | per-feature override |
|---|---|
| ruler / grid | `timeUnit: "bars" \| "beats" \| "seconds"` (`"auto"` follows) |
| bar.beat (transport `"position"`, piano-roll tooltips), clip snapping | – |
| transport `"tempo"` | `transport.tempoSource` |
| metronome | `metronome.source` |

```ts
createMidiLane(el, { midi, beatGrid: { beats, downbeats }, beatSource: "beats" });
ml.setBeatSource("midi");   // grid, bar.beat, tempo and clicks switch together
```

A source without data shows seconds / hides bar.beat and tempo / stays silent (e.g. `"beats"` without a beat grid).

### Per-track trim

`trimDb` is a gain applied before the fader and not shown by it, for loudness normalisation: the fader still
starts at 0 dB and the user's moves add to the trim. Heard level = fader (`gainDb`) × trim (`trimDb`), multiplied
as linear gains, so a fader at -∞ stays silent whatever the trim. Double-clicking the fader resets `gainDb` only.
Applies to MIDI lanes (via the synth channel gain; lanes sharing a channel are averaged, like `gainDb`), audio tracks
and the export (`useMixer`). Default 0. A new `load()` resets it with the rest of the mixer.

```ts
player.load({
  midi, audio: [{ src: "context.wav", trimDb: -14 }, { src: "drums.wav", trimDb: 3 }],
  trackOverrides: { "midi-0": { trimDb: -2 } },
});
player.setTrimDb("audio-1", 4.5);    // later, e.g. after measuring loudness; the fader doesn't move
player.getMixer("audio-1");          // { muted, solo, gainDb: 0, trimDb: 4.5, pan }
```

### Metronome

Clicks on every beat while playing, from the MIDI tempo map or from the given beat / downbeat times.

```ts
const player = new Player({ metronome: { enabled: true }, beatSource: "beats" });
player.setMetronome({ enabled: true, gainDb: -3, subdivision: 2 });
createMidiLane(el, { midi, beatGrid, beatSource: "beats", transport: { items: ["play", "stop", "time", "metronome"] } });
```

`MetronomeOptions`, all optional:

| field | default | description |
|---|---|---|
| `enabled` | `false` | Click while playing. |
| `source` | `beatSource` | Leave it out to follow the player's [beat source](#beat-source); set it only to click on different beats than the grid / tempo show (`setMetronome({ source: undefined })` follows again). `"midi"`: tempo map + time signatures (bar starts accented). `"beats"`: the beat grid (`beatGrid` / `setBeatGrid`; downbeats accented; a downbeats-only grid clicks once per bar unless `beatsPerBar` is set). `"auto"`: beat grid if set, else MIDI. Silent when the source has no data (`"beats"` without a beat grid, `"midi"` for notes without `bpm` or audio only). |
| `gainDb` | `-6` | Click volume. Not part of the track mixer. |
| `accent` | `true` | Higher, louder click on downbeats. |
| `subdivision` | `1` | Clicks per beat (2 = eighths); extra clicks are quieter. |
| `frequency`, `accentFrequency` | `1000`, `1600` | Click pitches (Hz). |

Clicks follow `playbackRate`, seek and loop, and pick up `setBeatGrid` / `setBeatSource` / `setMetronome` changes during playback.
They are not exported unless `ExportOptions.metronome` is set.

### PlayerSource

```ts
interface PlayerSource {
  midi?: BinarySource;
  audio?: (AudioSource | BinarySource)[];
  title?: string;
  parse?: ParseMidiOptions;
  trackOverrides?: Record<string | number, { name?, color?, meta?, muted?, solo?, gainDb?, trimDb?, pan? }>;
  beatGrid?: { beats?: number[]; downbeats?: number[]; beatsPerBar?: number; firstBar?: number };
  notes?: NoteTrackInput[];          // build the MIDI part from plain notes (ignored if `midi` is set)
  bpm?: number;                      // for `notes`; optional: without it rulers show seconds (MIDI written at 120)
  timeSignature?: [number, number];  // for `notes`; default [4, 4]
  minDuration?: number;              // total length if known: the view stays fixed at 0 → it; without it the view shows 0 → content end
  progressiveAudio?: boolean | { concurrency?: number /* 3 */; chunkSeconds?: number /* 4 */; preload?: "auto" | "metadata" }; // default true
}
interface NoteTrackInput {
  name?: string;        // default: GM instrument name / "Drums"
  program?: number;     // GM program, default 0
  isDrum?: boolean;     // plays on channel 10 (each drum lane gets its own: synth channel 9, 25, 41…)
  channel?: number;     // default: next free melodic channel (0-15, then 16-31 on MIDI port 2, …; 9, 25, … are drums)
  notes?: NoteInput[];
  color?: string | TrackColor;
  meta?: Record<string, unknown>;
}
interface NoteInput { pitch: number; start: number; end?: number; duration?: number /* default 0.25 */; velocity?: number /* default 100 */ }
```

Songs built from `notes`, or grown with `appendNotes`, are **live**: they are played by scheduling notes on the synth
directly (≈100 ms ahead) rather than through the MIDI sequencer, so notes added during playback are heard. In that mode
controller / pitch-bend data from a loaded file is not played. `songFromNotes()` and `writeMidi()` are exported for
headless use.

#### Streaming recipe

```ts
await player.load({ notes: [] });   // no instruments, tempo or length needed up front
// length known? `{ notes: [], minDuration: 40 }` keeps the view fixed at 0 → 40 s; otherwise it shows 0 → content end
for await (const ev of modelStream) {
  // lane created the first time this instrument appears
  player.appendNotes({ program: ev.program, isDrum: ev.isDrum }, [{ pitch: ev.pitch, start: ev.time, duration: ev.dur, velocity: ev.vel }]);
}
```

Generated **audio** streams the same way (alone or next to streamed notes). An audio track needs no `src`: declare it
in `audio: [{ name: "Vocals", sampleRate: 32000 }]`, with `addAudioTrack()`, or let the first `appendAudio()` create it.

```ts
await player.load({ notes: [] });   // or { audio: [{ name: "Model", sampleRate: 24000 }] }
for await (const pcm of audioModelStream) {          // Float32Array / Int16Array / [left, right] / AudioBuffer
  player.appendAudio({ name: "Model", sampleRate: 24000, offset: 0 }, pcm); // created on the first chunk
}
```

A streaming track's `buffer` is rebuilt from everything appended so far whenever it is read (playback restarts,
export), so seeking, mute / solo and WAV / MP3 export work while and after it streams. Playback ends if it catches up
with the end of the content, as with streamed notes; start playback once some audio is buffered.

#### Progressive audio loading

Audio given as an http(s) URL loads **progressively** by default (`progressiveAudio: true`):

- `load()` resolves once each file's header is read (a few small range requests), so the tracks, their durations and
  the views are there right away; the audio itself arrives afterwards in byte-range chunks (~`chunkSeconds` of audio).
- Chunks of all tracks are **interleaved**: the next request always goes to the track whose loaded audio runs out
  soonest after the playhead, so every track becomes playable at the current time together, instead of one file after
  another. While audio at the playhead is missing, only those chunks are requested (no bandwidth goes to look-ahead).
- After a **seek**, chunks at the new position come first; requests far from it are cancelled.
- **Audible tracks first**: muted (or not soloed) tracks only get requests once the audible ones have nothing left to
  load, and playback doesn't wait for them. Unmuting / soloing a track moves it to the front of the queue (playback
  buffers if its audio at the playhead isn't there yet).
- `preload: "metadata"` (like `<audio preload>`): `load()` only reads the headers, so the tracks show with their
  lengths, and nothing more is downloaded until the first `play()` or `seek()`. Default `"auto"` (start right away).
- When everything after the playhead is loaded, the rest follows in time order, until the files are complete.
- Playback **buffers** like a video player: `play()` / a seek into audio that isn't there yet waits (`buffering` is
  true, `"buffering"` event, "Buffering…" in the transport status) until ~2 s are loaded on every track, then all
  tracks start together. If playback catches up with the loaded audio it waits again.
- Waveforms fill in as chunks arrive (unloaded parts are blank). `track.loading` is true until a track is complete;
  until then `track.buffer` holds what is loaded with silence in the gaps.

Formats that play while loading: **WAV** (PCM 8/16/24/32-bit, float), **MP3** (CBR / VBR), **FLAC**, **Ogg Vorbis**,
**Ogg Opus** and **M4A / MP4 (AAC, non-fragmented, audio only)**. The decoded audio is sample-identical to decoding
the whole file. Any other format, or a server that doesn't answer range requests, still takes part in the scheduling
but only plays once fully downloaded (it gets priority, as nothing can play before it is complete).

Requirements: the server must support `Range` requests (most static hosts and CDNs do). Cross-origin files need CORS,
and `Access-Control-Expose-Headers: Content-Range` (otherwise the size comes from a `HEAD` request). In-memory
sources (bytes, `File`, `Blob`, `AudioBuffer`), `blob:` and `data:` URLs load as before. `progressiveAudio: false`
downloads and decodes every file before `load()` resolves.

Progressive loading is on by default; nothing beyond `load()` is required. The other lines show optional hooks:

```ts
await player.load({ midi: "song.mid", audio: ["drums.mp3", "bass.mp3", "vocals.mp3"] }); // resolves after the headers;
                              // downloading starts now (preload "auto", the default)
player.on("buffering", ({ buffering }) => spinner.hidden = !buffering); // optional: your own spinner
await player.play();          // starts as soon as ~2 s of every stem are in
player.seek(95);              // the 95 s region of every stem is fetched next
await player.audioLoaded();   // optional: everything downloaded (export already waits for this)
```

```ts
interface AudioSource {
  src?: BinarySource | AudioBuffer;  // leave out for a streaming track filled with appendAudio()
  sampleRate?: number;  // streaming only, default 44100
  channels?: number;    // streaming only, 1 | 2; default: the first chunk's
  name?: string;        // default: file name
  subtitle?: string;    // default "Audio"
  color?: string | TrackColor;
  offset?: number;      // timeline start, seconds
  gainDb?: number;      // initial fader value
  trimDb?: number;      // hidden pre-fader gain, default 0 (see Per-track trim)
  muted?: boolean;
  meta?: Record<string, unknown>;
}
```

### ParseMidiOptions

| option | default | description |
|---|---|---|
| `splitBy` | `"auto"` | `"track"` (one lane per SMF track), `"channel"`, `"track+channel"`, or `"auto"` (track if ≥2 tracks have notes, else channel). |
| `skipEmptyTracks` | `true` | Drop lanes without notes (conductor tracks). |
| `name` | file name | Fallback song name. |
| `trackName` | SMF name, else instrument | `(info) => string` |

### Syncing several players

`syncTime(...targets, options?)` links the playback position of several `Player`s or `MidiLane` widgets, e.g. a generated
and a ground-truth MIDI shown one above the other. Returns a `TimeSync`.

```ts
import { createMidiLane, syncTime } from "midilane";

const gen = createMidiLane("#gen", { midi: "027-generated.mid", layout: "pianoroll" });
const gt = createMidiLane("#gt", { midi: "027-groundtruth.mid", layout: "pianoroll" });
const sync = syncTime(gen, gt);
// optional: also share zoom / scroll by creating gt with `viewport: gen.viewport`
```

- **Seek** any member (click, drag, keys, `seek()`) → all members seek.
- **Scrub** any member (dragging the playhead) → the playing member is held silent until the drag ends, then resumes.
  With `handOverOnSeek`, the scrubbed member plays from the drop position instead and the other one follows.
- **`handOverOnSeek`**: seeking a paused member while another one plays (click, drag, keys, `seek()`) hands
  playback over to it. `stop()` on a paused member doesn't.
- **Play** one → the paused members mirror its clock: their playheads, time displays and views move along
  (`player.following` is true; views follow and glow sounding notes).
- **Play another** → playback hands over at the current position. With the shared `AudioEngine` only one player
  sounds at a time, so the previous one pauses and follows. (Players on separate engines can play together; their
  positions are only aligned on seek, not continuously.)
- Positions are clamped to each player's own `duration`; playing one past its end starts it from 0.
- `load()` still rewinds the loaded player to 0; the others keep their position until the next seek / play.
- A newly added member jumps to the group's position.

| option | default | description |
|---|---|---|
| `handOverOnSeek` | `false` | Seeking a member while another one plays (a click or drag on its timeline, its keys, `seek()`) hands playback over to it: the playing one pauses and follows; after a drag, it plays from the drop position. `stop()` on a paused member doesn't hand over. For members shown side by side, where the one you drag on is the one you want to hear. |

| `TimeSync` member | description |
|---|---|
| `add(target)` | Link a `Player` or anything with a `player` (e.g. `MidiLane`). |
| `remove(target)` | Unlink; it keeps its position. |
| `players: Player[]` | Linked players. |
| `leader(): Player \| null` | The member currently playing. |
| `destroy()` | Unlink all. |

`new TimeSync(targets?, options?)` is the same as `syncTime(...targets, options?)`.

#### Linked legend hover

`linkHighlight(...targets, options?)` links track emphasis across piano rolls (`PianoRollView`s or widgets; widgets
without a piano roll are skipped): hovering a legend chip (`legendHoverHighlight`, on by default) or calling
`highlightTrack()` in one emphasizes the matching track in the others. Returns `{ destroy() }`.

| option | default | description |
|---|---|---|
| `match` | `"name"` | Which track is "the same": `"name"`, `"id"` (`midi-<lane>`), or `(a, b) => boolean`. |
| `missing` | `"dim"` | A view without a matching track: `"dim"` fades all its tracks (the instrument is missing there), `"none"` leaves it as is. |

```ts
syncTime(gen, gt);
linkHighlight(gen, gt);
```

---

## AudioEngine

One AudioContext + SpessaSynth `WorkletSynthesizer` + soundfont + `Sequencer`. It is shared by every `Player` unless you pass your own.

```ts
AudioEngine.configureShared({
  soundFont: "/sf/MyBank.sf2",  // URL or bytes. Default: GeneralUser GS from jsDelivr
  soundFontCache: true,          // default: keep a URL soundfont in Cache Storage across visits
  workletUrl: "/spessasynth_processor.min.js", // default: bundled (patched, vendor/README.md), lazy blob URL
  masterGain: 0.8,
  preload: true,                 // start downloading the soundfont immediately
  synthConfig: { /* spessasynth SynthConfig */ },
  audioContext: myCtx,
  repairClock: true,             // default: re-attach the output device when the context renders below real time
});
```

`soundFontCache` (default true): a soundfont loaded from a URL is kept in Cache Storage (`caches`), so later visits load it without the network. This holds whatever `Cache-Control` the server sends and even after the browser's HTTP cache has evicted the file, which it does readily with a file of several MB. `true` uses the cache `DEFAULT_SOUNDFONT_CACHE` (`"midilane-soundfont"`), a string names another cache, and `false` downloads every time (HTTP cache only). Entries are keyed by URL and never revalidated, so a soundfont whose content changes needs a new URL (put a version in the file name). Cache Storage exists only in secure contexts: on an `http:` page, or where storage is blocked, the option does nothing. To clear the cache: `caches.delete("midilane-soundfont")`. The default soundfont URL is pinned to a SpessaSynth release tag, so its content never changes.

`repairClock` (default true): works around [Chromium bug 575891839](https://issues.chromium.org/issues/575891839). After the page is frozen and resumed (background tab freezing, Edge / Dia sleeping tabs) or restored from the back-forward cache, Chromium renders a context that has an AudioWorklet (the synth) at half speed. Playback then crackles and runs at 0.5x, even across pause and play, until the page is reloaded; `suspend()` / `resume()` doesn't help. Detaching and re-attaching the output device (`setSinkId({ type: "none" })`, then the previous sink) recreates the sink and restores normal speed. Chromium may leave the context suspended after that, so a running context is resumed, without the player seeing it as a pause. The engine does this on the page's `resume` event and on `pageshow` from the back-forward cache. As a safety net for other triggers, it also compares `currentTime` with the wall clock every second and repairs after 2 s below 80% speed, at most 3 times until the clock is healthy again, logging a warning each time. Browsers without `AudioContext.setSinkId` (Safari, Firefox, which don't have the bug) are left alone. The bug's status, and how to check whether it's fixed: [BROWSER-BUGS.md](BROWSER-BUGS.md).

| member | description |
|---|---|
| `AudioEngine.shared()` | The global engine. |
| `AudioEngine.configureShared(opts)` | Replace the global engine's options (before first use). |
| `init(): Promise<void>` | Initialise everything: AudioContext, synthesizer, soundfont (done automatically by `play()` when there is MIDI). |
| `initAudio(): Promise<void>` | Only the AudioContext and `output`, no synthesizer or soundfont. A player with **audio tracks only** uses this, so it plays without waiting for (or downloading) the soundfont; if MIDI is added later while it plays, `init()` runs in the background and the notes join in. Call it from a user gesture if you start playback yourself. |
| `audioReady` | True once the AudioContext exists. |
| `status` | `"idle" \| "loading" \| "ready" \| "error"`; plus a `status` event. |
| `context`, `synth`, `sequencer`, `output` | Raw SpessaSynth / Web Audio objects after init (`output` is a GainNode before the destination, good for analysers). After `initAudio()` only `context` and `output` are set. |
| `prefetchSoundFont()` | Start downloading early. |
| `channelLevel(ch) → number[]` | `[left, right]` sample peak of a synth channel over the last ~20 ms (dry, after channel gain / pan). Measured in the bundled worklet (patch 0002), turned on by the first call; `[0, 0]` before the synth exists or with a custom `workletUrl` (`canMeterChannels`). |
| `masterLevel() → number[]` | Sample peak per output channel (linear) over the last ~20 ms, after `masterGain`; `[0, 0]` before the AudioContext exists. `Player.getLevel()` uses it. |
| `soundFontProgress` | `{ loaded, total, done } \| null`: latest soundfont download progress (bytes; `total` is `null` without a Content-Length); plus a `soundfont` event. Also fires during `preload`, before `init()`. The transport `"status"` item shows it as "Loading soundfont… 42%". |
| `destroy()` | |

`DEFAULT_SOUNDFONT_URL` and `DEFAULT_SOUNDFONT_CACHE` are exported. `loadBinary(src, { cache: "name" })` caches other downloads the same way.

---

## ArrangementView

`new ArrangementView(container, options: ArrangementViewOptions)`. One row per track.

| option | type | default | description |
|---|---|---|---|
| `player` | `Player` | **required** | |
| `headerWidth` | `number` | `260` | `0` hides headers. |
| `showHeaders` | `boolean` | `true` | `false` hides the header column but keeps `headerWidth` (and a dragged width) for when it is shown again. `MidiLane` drives this from `sidebar`. |
| `laneHeight` | `number \| (track) => number` | `72` | The header adapts to the row height (`headerDensity`): ≥ 64 px full (72 on touch screens); 40–63 name over instrument with M/S, no fader / pan; 28–39 one line, name + M/S; under 28 the name only. |
| `maxHeight` | `number` | – | Scroll the track area beyond this height. |
| `showMixer` | `boolean` | `true` | dB fader + pan. |
| `showMuteSolo` | `boolean` | `true` | M / S buttons. |
| `headerLayout` | `TrackHeaderItem[][]` | `[["name","mute","solo"],["sub","fader","pan"]]` | Rows of header parts (`"name"`, `"sub"`, `"mute"`, `"solo"`, `"fader"`, `"pan"`, `"spacer"`). `name` / `sub` / `spacer` stretch, so later items sit at the right; parts left out are hidden. Compact rows show only the first row; narrow headers still hide fader + pan. Ignored with `renderHeader`. |
| `faderRange` | `{ min?, max?, curve? }` | `{ min: -60, max: 6, curve: 2.2 }` | Volume fader range in dB. The far left is silence (-∞); `min` is the lowest finite value. Position = ((dB − min) / (max − min))^`curve`, so `curve` > 1 gives more resolution near the top (1 = linear in dB). The player treats −120 dB and below as silence. Only affects the built-in fader; `setGainDb` accepts any value. Dragging rests at 0 dB for `FADER_DETENT_PX` (8 px) of travel each way (alt: no detent) when the range includes 0 dB. |
| `faderTooltip` | `boolean` | `false` | The dB value in a bubble over the knob that follows it on hover / drag / focus (under it when the fader is in the first `headerLayout` row). |
| `faderFill` | `boolean` | `false` | Without `meter: "fader"`: a quiet text-colored fill from the left end of the fader to the knob, so the level reads at a glance without the dB value. |
| `stripColor` | `"base" \| "light"` | `"base"` | Shade of the track color for the header's color strip and pan arc. `"light"` is the shade notes and waveforms are drawn in, so the strip matches the lane. |
| `meter` | `"strip" \| "fader" \| false` | `false` | Level meter per track. Audio tracks: post-fader. MIDI lanes: their synth channels, dry (see `Player.getLevel`); with a custom `workletUrl` they get none, only an empty slot so the controls stay aligned. `"strip"`: a vertical stereo meter at the right edge of the header, at every row height. `"fader"`: a stereo meter filling the volume fader's background at full height, GarageBand style: a knob marks the gain (the dB value with `faderTooltip`), on the fader's scale; hidden with the fader (rows under 64 px, narrow headers, `showMixer: false`). Clip mark lights for 2 s over 0 dBFS (click to clear). Ignored with `renderHeader`. |
| `subtitle` | `(track) => string` | instrument / "Audio" | Header second line. |
| `renderHeader` | `(el, {track,color,mixer,view}) => HTMLElement \| void` | – | Replace header content. Re-run on mixer changes. |
| `corner` | `HTMLElement \| (el) => void \| null` | title | Top-left cell. In `MidiLane` the transport takes it when `transport.position` is `"corner"`. |
| `resizableHeader` | `boolean` | `true` | Drag the header column's right edge to resize; double-click resets. |
| `minHeaderWidth` / `maxHeaderWidth` | `number` | `120` / `480` | Drag limits. |
| `collapsibleHeader` | `boolean` | `true` | Dragging the edge below half of `minHeaderWidth` hides the headers (`showHeaders: false`); dragging back out while still holding the button shows them again. Released while hidden, the width from before the drag comes back when shown again. In `MidiLane` this closes / reopens the sidebar. |
| `headerEdgeHandle` | `boolean` | `true` | While `showHeaders` is `false`, a drag handle at the left edge drags the headers back out (double-click opens them). Needs `resizableHeader`. |
| `onHeaderToggle` | `(visible) => void` | – | A drag of the edge (or a double-click on the edge handle) hid / showed the headers. |
| `maxHeaderFraction` | `number` | `0.4` | The header never takes more than this fraction of the view's width (min 80 px), so the timeline stays usable on phones. `1` = no cap. In `MidiLane`, a corner transport moves to its own row when this squeezes the header under 200 px. |
| `narrowHeaderWidth` | `number` | `210` | Narrower headers hide the mixer (volume + pan); the name gets the first line, instrument and M/S share the second. `0` = never. |
| `onHeaderResize` | `(width) => void` | | Called while dragging (e.g. to persist the width). |
| `clipMode` | `"segments" \| "single" \| "full" \| "none"` | `"none"` | How notes are grouped into clip boxes. `"none"`: no boxes at all, notes and waveforms drawn directly on the lane. With any other mode, audio tracks get one box spanning the file. |
| `clipGapBars` | `number` | `2` | Silence that splits clips (segments mode). |
| `clipAnimation` | `number` | `280` | ms; when notes are added at runtime, clip boxes grow / extend smoothly instead of jumping. While the view is fitted, boxes also never extend past the right edge: they grow together with the timeline as it eases out. 0 = instant. |
| `waveformAnimation` | `number` | `450` | ms; when audio arrives (a piece of a progressively loaded track, or `appendAudio`), the new part of the waveform grows out of the center line, sweeping left to right across the arrived range, instead of popping in. 0 = instant. |
| `snapClipsToBars` | `boolean` | `true` | |
| `clipLabel` | `(track, i, n) => string` | track name | |
| `clipHeaderHeight` | `number` | `22` | `0` = no title bar; shorter than the label font (e.g. `6`) = plain color strip without text. |
| `drumStyle` | `"dots" \| "bars"` | `"dots"` | |
| `pitchRange` | `"fit" \| [lo, hi]` | `"fit"` | Vertical mapping inside clips. |
| `minPitchSpan` | `number` | `12` | Min span for "fit". |
| `maxNoteHeight` | `number` | `5` | px. |
| `velocityOpacity` | `boolean` | `false` | |
| `waveform` | `{ style?: "mirror"\|"bars"\|"line", symmetric?: boolean, normalize?: boolean, gain?: number, unloaded?: "hatch"\|"none" }` | `mirror, —, true, 0.9, "hatch"` | `style`: `"mirror"` = filled envelope, `"bars"` = rounded bars, `"line"` = one stroke per pixel column. `symmetric`: draw each column's absolute peak above and below the center line instead of the actual positive / negative peaks (default `true` for `"bars"`, `false` otherwise). `unloaded`: how not-yet-loaded parts of a [progressively loaded](#progressive-audio-loading) track are drawn. |
| `selectable` | `boolean` | `true` (`createMidiLane` `"tracks"` layout: `false` unless `onTrackSelect` is set) | Click headers/clips to select: a highlight that drives `onTrackSelect`, the M / S keyboard shortcuts and, in `tracks+pianoroll`, the detail roll. In a plain `"tracks"` layout nothing else uses it, so it is off there unless you listen with `onTrackSelect` or pass `selectable: true`. |
| `selectedTrackId` | `string \| null` | – | Initial selection. |
| `onTrackSelect` | `(track \| null) => void` | – | |
| `onTrackClick` | `(track) => void` | – | Every click that selects (header outside its controls, or a clip), also on the already selected track; called before the selection changes. Needs `selectable`. |
| `trackFilter` | `(track) => boolean` | – | Hide tracks. |
| `trackSort` | `(a, b) => number` | – | Reorder. |
| `drawLane` | `(lane: LaneDrawContext) => boolean \| void` | – | Custom canvas drawing; return `true` to skip the default. |
| `emptyText` | `string` | "Nothing loaded" | |
| `emptyHeaderText` | `string` | "No tracks" | Placeholder in the header column when there are no tracks (`""` = none). |
| `emptyHeight` | `number` | `96` | Height of the track area when nothing is loaded (header column and divider stay). |
| …plus [shared view options](#shared-view-options-baseviewoptions) | | | |

Methods: `select(id | null)`, `setHeaderWidth(px)`, `selectedTrack`, `visibleTracks`, `update(partialOptions)`, `computeClips(track)`, `rowElement(id)`, `setTheme(theme)`, `invalidate()`, `destroy()`.

`LaneDrawContext = { ctx, track, color, theme, viewport, width, height, clips, inaudible, selected }`. Use `viewport.timeToX(t)` to map time to pixels.

---

## PianoRollView

`new PianoRollView(container, options: PianoRollViewOptions)`.

| option | type | default | description |
|---|---|---|---|
| `player` | `Player` | **required** | |
| `tracks` | `string[] \| (track) => boolean` | all MIDI | Which tracks to show. |
| `colorBy` | `"track" \| "velocity" \| "pitch" \| (note, track) => string` | `"track"` | |
| `velocityOpacity` | `boolean` | `false` | |
| `height` | `number` | `380` | Note area height (px). |
| `noteHeight` | `number` | auto-fit | Fixed key row height. |
| `minNoteHeight` / `maxNoteHeight` | `number` | `5` / `18` (48 for packed `usedPitchesOnly` rows, notes inside them at most 20 px) | Bounds for auto-fit (if the range does not fit at the min, it scrolls). |
| `keyRange` | `"auto" \| "full" \| [lo, hi]` | `"auto"` | Auto = notes ± `keyPadding` (a fixed padding gives at least 2 octaves). |
| `keyPadding` | `number \| "auto"` | `"auto"` | Keys above/below the notes. `"auto"` pads until rows reach `maxNoteHeight`, so a narrow range fills the height with context keys and a wide one stays tight (min 2). |
| `usedPitchesOnly` | `boolean \| "drums"` | `"drums"` | Only pitches that have notes get a row, packed with no gaps (drum kits use a few scattered pitches). `"drums"` = only while every shown track is a drum track; `false` keeps every pitch of the range. When active, `keyRange` / `keyPadding` / `keyStyle` are ignored and every row is labelled (GM drum names on drum tracks). |
| `showKeyboard` | `boolean` | `true` | |
| `keyboardWidth` | `number` | 64 (`keyStyle` "drums": fitted to the longest drum name, 72–180) | |
| `keyLabels` | `"c" \| "all" \| "none"` | `"c"` | `"all"` on a drum track shows GM drum names. |
| `keyStyle` | `"piano" \| "rows" \| "drums"` | `"drums"` while every shown track is a drum track, else `"piano"` (`"rows"` with `keyLabels: "all"`) | `"piano"` draws real keys: 7 equal-width white keys per octave, black keys on top. `"rows"` draws one strip per pitch row. `"drums"` draws no keys (drums have no pitch): a list of left-aligned GM drum names on the panel color, zebra rows matching the grid; a hit tints its row and lights a bar in the track color. |
| `middleCOctave` | `number` | `4` | 60 = C4. Use 3 for Yamaha/Ableton naming. |
| `previewOnKeyClick` | `boolean` | `true` | Click a key to hear it with the focused (else first shown) track's instrument; it lights up in that track's color (touch: on tap, so swipes still scroll). |
| `highlightActive` | `boolean` | `true` | Glow sounding notes and keys. |
| `tooltip` | `boolean \| (note, track) => string(HTML)` | `true` | |
| `sidebar` | `boolean` | `false` | Track sidebar left of the keyboard: one header per shown track (color, name, instrument, M/S, volume, pan), like the arrangement's header column. Click a header to focus its track (`focusTrackId`; click again to unfocus), hover to emphasize it (`legendHoverHighlight`). |
| `sidebarWidth` | `number` | `220` | Capped at 40% of the view width (min 80). Under 210 px the fader / pan are hidden. |
| `resizableSidebar` | `boolean` | `true` | Drag the sidebar's right edge to resize; double-click resets. `setSidebarWidth(px)` does it from code. |
| `minSidebarWidth` / `maxSidebarWidth` | `number` | `120` / `480` | Drag limits. |
| `onSidebarResize` | `(width) => void` | – | While the sidebar is dragged. |
| `collapsibleSidebar` | `boolean` | `true` | Dragging the edge below half of `minSidebarWidth` hides the sidebar (`sidebar: false`); dragging back out while still holding the button shows it again. Released while hidden, the width from before the drag comes back when shown again. In `MidiLane` this closes / reopens the sidebar. |
| `sidebarEdgeHandle` | `boolean` | `true` | While `sidebar` is `false`, a drag handle at the left edge drags the sidebar back out (double-click opens it). Needs `resizableSidebar`. Default `false` for the detail roll of `tracks+pianoroll` (the arrangement above is the track list). |
| `onSidebarToggle` | `(visible) => void` | – | A drag of the edge (or a double-click on the edge handle) hid / showed the sidebar. |
| `sidebarRowHeight` | `number` | `72` | Same as the arrangement's `laneHeight` default; the header adapts to it the same way. |
| `showMixer` / `showMuteSolo` | `boolean` | `true` | Fader + pan / M + S in sidebar rows. |
| `headerLayout` | `TrackHeaderItem[][]` | `[["name","mute","solo"],["sub","fader","pan"]]` | Rows of header parts (`"name"`, `"sub"`, `"mute"`, `"solo"`, `"fader"`, `"pan"`, `"spacer"`). `name` / `sub` / `spacer` stretch, so later items sit at the right; parts left out are hidden. Compact rows show only the first row; narrow headers still hide fader + pan. |
| `faderRange` | `{ min?, max?, curve? }` | `{ min: -60, max: 6, curve: 2.2 }` | Volume fader range in dB. The far left is silence (-∞); `min` is the lowest finite value. Position = ((dB − min) / (max − min))^`curve`, so `curve` > 1 gives more resolution near the top (1 = linear in dB). The player treats −120 dB and below as silence. Only affects the built-in fader; `setGainDb` accepts any value. Dragging rests at 0 dB for `FADER_DETENT_PX` (8 px) of travel each way (alt: no detent) when the range includes 0 dB. |
| `faderTooltip` | `boolean` | `false` | The dB value in a bubble over the knob that follows it on hover / drag / focus (under it when the fader is in the first `headerLayout` row). |
| `faderFill` | `boolean` | `false` | Without `meter: "fader"`: a quiet text-colored fill from the left end of the fader to the knob, so the level reads at a glance without the dB value. |
| `stripColor` | `"base" \| "light"` | `"base"` | Shade of the track color for the header's color strip and pan arc. `"light"` is the shade notes and waveforms are drawn in, so the strip matches the lane. |
| `meter` | `"strip" \| "fader" \| false` | `false` | Level meter in sidebar rows; as the arrangement's `meter`. |
| `subtitle` | `(track) => string` | GM instrument | Sidebar row subtitle. |
| `onTrackSelect` | `(track \| null) => void` | – | A sidebar click changed `focusTrackId`. |
| `showLegend` | `boolean \| "auto"` | `"auto"` | Auto = when ≥2 tracks and no `sidebar`. Click = mute, alt-click = solo. |
| `legendHoverHighlight` | `boolean` | `true` | Hovering a legend chip (or sidebar row) emphasizes that track: drawn on top, other tracks fade. |
| `legendHoverDim` | `number` | `0.2` | Opacity multiplier for the other tracks while one is emphasized. |
| `legendHoverDuration` | `number` (ms) | `200` | Fade time when the emphasis changes; `0` = instant. |
| `dimInaudible` | `boolean` | `true` | |
| `drumStyle` | `"dots" \| "bars" \| "diamonds"` | `"dots"` | Drum hits ignore the note length. `"dots"`: a dot centered on the onset (≤ 12 px, shrinks as you zoom out); `"diamonds"`: a diamond centered on the onset; `"bars"`: a short fixed-width bar from the onset. |
| `showPedals` | `boolean \| PedalType[]` | `false` | Pedal strip below the notes: pedal-down spans of the shown tracks (sustain CC64 → "Ped.", sostenuto CC66 → "Sost.", soft CC67 → "Soft"), one row per type, colored per track; the row label lights up while the pedal is held. `true` = every type that occurs; an array = only those types, in that order. Types without data get no row. The strip is added below the `height` note area. Hovering a span shows a tooltip (the `tooltip` function is for notes only). |
| `pedalHeight` | `number` | `14` | Height of one pedal row (px). |
| `noteRadius` | `number` | `2` | |
| `noteOutline` | `boolean` | `false` | |
| `focusTrackId` | `string \| null` | – | Drawn on top; others dimmed. |
| `topBar` | `HTMLElement` | – | Element placed above the ruler. |
| `cornerText` | `string` | `""` | |
| …plus [shared view options](#shared-view-options-baseviewoptions) | | | |

Methods: `setTracks(sel)`, `update(partialOptions)`, `height` / `setHeight(px)` (note area height without a rebuild), `centerPitch(pitch)`, `highlightTrack(id | null)` (emphasize one track, same effect as legend hover; an id that isn't shown fades every track), `highlightedTrackId`, `focusTrackId` (the focused track or null), `onHighlightChange((id, track) => …) → unsubscribe` (emphasis changed; see [`linkHighlight`](#linked-legend-hover)), `setTheme`, `invalidate`, `destroy`.

Interaction: wheel scrolls pitch vertically, alt + wheel changes key height, ⌘/ctrl + wheel zooms time.

---

## FallingNotesView

`new FallingNotesView(container, options: FallingNotesViewOptions)`. Synthesia-style: a horizontal keyboard at
the bottom, notes fall from the top and light up the keys they hit. Time runs vertically, so this view does not
use the viewport's zoom; the fall speed is `lookahead`.

| option | type | default | description |
|---|---|---|---|
| `player` | `Player` | **required** | |
| `tracks` | `string[] \| (track) => boolean` | all MIDI | Which tracks to show. |
| `hideDrums` | `boolean` | `false` | Leave out drum tracks. |
| `colorBy` | `"track" \| "velocity" \| "pitch" \| (note, track) => string` | `"track"` | |
| `velocityOpacity` | `boolean` | `false` | |
| `height` | `number` | `440` | Total height (note area + keyboard), px. |
| `keyboardHeight` | `number \| "auto"` | `"auto"` | Auto = from the white-key width (56–130 px). |
| `lookahead` | `number` (s) | `3` | Seconds of music visible above the keyboard. |
| `keyRange` | `"auto" \| "full" \| [lo, hi]` | `"auto"` | Auto = the notes' range widened to whole octaves C–C (at least 3 octaves); `"full"` = 88 keys (A0–C8). |
| `keyLabels` | `"c" \| "none"` | `"c"` | |
| `middleCOctave` | `number` | `4` | |
| `highlightActive` | `boolean` | `true` | Light up keys of sounding notes. |
| `hitGlow` | `boolean` | `true` | Glow where notes land. |
| `previewOnKeyClick` | `boolean` | `true` | Click a key to hear it with the first shown track's instrument; it lights up in that track's color (touch: on tap, so swipes still scroll). |
| `oneFingerScrub` | `boolean` | `false` | Touch: one finger dragging on the note area scrubs (the page can't be scrolled over it). Default: one finger scrolls the page, two fingers scrub. Pinch always changes the fall speed. |
| `showLegend` | `boolean \| "auto"` | `"auto"` | Auto = when ≥2 tracks. Click = mute, alt-click = solo. |
| `dimInaudible` | `boolean` | `true` | |
| `noteRadius` | `number` | `4` | |
| `noteOutline` | `boolean` | `true` | |
| …plus [shared view options](#shared-view-options-baseviewoptions) | | | `showGrid` / `gridDetail` draw horizontal bar/beat lines; `showRuler: false` hides their bar numbers. **Ignored:** `viewport` zoom/scroll, `follow`, `followAnchor`, `clickToSeek`, `showPlayhead`, `rulerHeight`. |

Methods: `zoom(factor)` (fall speed; >1 = fewer seconds visible), `setTracks(sel)`, `update(partialOptions)`, `setTheme`, `invalidate`, `destroy`.

Interaction: wheel scrubs through the song, ⌘/ctrl + wheel changes the fall speed (so do `+` / `-` in the widget), click a key to hear it.

---

## Shared view options (`BaseViewOptions`)

| option | default | description |
|---|---|---|
| `player` | **required** | |
| `viewport` | new | Pass one `Viewport` to several views to sync zoom/scroll. |
| `theme` | `"dark"` | |
| `timeUnit` | `"auto"` | `"bars" \| "beats" \| "seconds" \| "auto"`. |
| `gridSubdivision` | `4` | Max grid lines per beat (density adapts to zoom). |
| `showGrid` | `true` | Draw the time grid. |
| `gridDetail` | `"sub"` | `"bar" \| "beat" \| "sub"`: finest level drawn. |
| `trackColors` | – | Static colors: array by position at load (see [Track colors](#track-colors)) or map by id / name. |
| `colorPicker` | `true` | Clickable color strip (arrangement) / legend dot (piano roll). Opens an in-page popover at the click; `"native"` for the browser picker. |
| `showRuler` | `true` | Show the time ruler (toggle at runtime with `update({ showRuler })`). |
| `rulerHeight` | `34` | Ignored by `FallingNotesView` (no ruler row). |
| `clickToSeek` | `true` | Click the ruler or the lanes / note grid to seek; with a mouse or pen, dragging on either scrubs (touch: dragging the ruler scrubs, dragging lanes pans). Ignored by `FallingNotesView`. |
| `wheelZoom` | `"modifier"` | |
| `touchGestures` | `true` | Drag pans (momentum), pinch zooms, tap seeks, ruler drag scrubs; vertical swipes scroll the page. `FallingNotesView`: two-finger drag scrubs, pinch = fall speed. |
| `follow` | `"anchor"` | Used only when the view creates its own viewport. Ignored by `FallingNotesView`. |
| `followAnchor` | `0.25` | Same condition. Ignored by `FallingNotesView`. |
| `showPlayhead` | `true` | Ignored by `FallingNotesView` (the keyboard edge is the playhead). |
| `trackColor` | palette | |
| `noteAnimation` | `450` | Pop-in duration (ms) for notes added with `appendNotes`. 0 = off. |
| `trackAnimation` | `320` | Animation (ms) when a track is added or removed at runtime: arrangement height eases (a new row fades in); piano roll / falling: a new legend chip fades in and the legend height eases. 0 = instant. |
| `embedded` | `false` | Skip the themed `.ml-root` wrapper (when nesting in your own root). |
| `injectCSS` | `true` | `false` = ship your own CSS (see `STYLESHEET`). |
| `className` | – | |

---

## TransportBar

```ts
const tb = new TransportBar({ player, viewport?, items?, title?, tempoSource?, className? });
someEl.append(tb.el);
```

`items` (in order): `"play" | "stop" | "rewind" | "time" | "position" | "tempo" | "title" | "status" | "spacer" | "loop" | "metronome" | "follow" | "zoomIn" | "zoomOut" | "fit" | "zoomComfort" | "zoomToggle" | "download" | "sidebar" | "meter"` or any `HTMLElement`.

`"sidebar"` shows / hides the track sidebar. It needs `sidebar: { visible: () => boolean; toggle: () => void }` in the transport options (left out otherwise); `MidiLane` sets that up, so there you only list the item: `transport: { items: ["sidebar", "play", "stop", "time", "spacer", "fit"] }`.
`"zoomToggle"` is one button for whole song ⇄ readable zoom around the playhead (`viewport.toggleZoom`, the Z key).
Its icon and tooltip show what a press does: a magnifier with a plus ("Zoom in around the playhead") while the whole
song fits, a magnifier with a minus ("Show the whole song") once zoomed in (also after zooming with the wheel or keys). `"fit"` and
`"zoomComfort"` are the two halves as separate buttons.

`"zoomComfort"` zooms to `viewport.comfortPxPerSecond` (default 80 px/s) around the playhead: the playhead keeps its
x when on screen, otherwise it lands at `followAnchor`. Handy when a long song is fitted and the notes are too small.
When the whole timeline is already wider than that scale, it fits instead. Already at that scale, it does nothing.

Default: `DEFAULT_TRANSPORT_ITEMS = ["play","stop","time","position","title","status","follow","zoomToggle"]`.

**Overflow.** When the bar is too narrow for its items (e.g. the arrangement corner), buttons move into a "⋯" menu,
rightmost first; play and stop always stay. The menu runs them (toggles show a check; a collapsed `"download"` lists
its formats). The bar re-fits on resize; `tb.fit()` forces it, `tb.overflowed` lists the moved buttons. Text items
(`title`, `status`) shrink before any button moves.

`"tempo"` shows the current BPM. `tempoSource` (settable later via `tb.tempoSource = …`) picks
where it comes from. Default: the player's [`beatSource`](#beat-source), so the shown tempo matches the grid, bar.beat
and metronome; set `tempoSource` only to decouple it. Values: `"midi"` = MIDI tempo map, `"beats"` = spacing of the beat grid around the playhead, `"auto"` = beat grid if set, else MIDI.
The item hides itself when the chosen source has no data (e.g. `"beats"` without a beat grid).

`"meter"` is a horizontal stereo meter of the master output (`player.getLevel()`); not in the default items.

`"metronome"` toggles `player.setMetronome({ enabled })` (lit when on, dimmed when the source has no beats).
Its beats follow the player's [`beatSource`](#beat-source).

`"download"` exports the song (see [Export](#export)). Configure it with `download` (`TransportDownloadOptions`):

| field | type | default | description |
|---|---|---|---|
| `formats` | `ExportFormat[]` | `["wav","mp3","opus","midi"]` | One format: clicking exports it directly. Several: clicking opens a menu (formats that don't apply, e.g. MIDI with audio only, are disabled). |
| `fileName` | `string \| (format, player) => string` | player title | Download file name; the format's extension is added (an existing `.wav`/`.mp3`/`.mid`… is replaced), characters invalid in file names become `_`. A function picks it per export. Change later with `tb.downloadFileName = …` (`ml.transport.downloadFileName`). |
| `exportOptions` | `ExportOptions` (minus `onProgress` / `signal`) | – | Sample rate, bitrates, tail, mixer… |
| `onExport` | `(blob, fileName, format) => void` | browser download | Receive the file instead (e.g. to upload it). |

Progress shows in the `"status"` item (if present) and the button tooltip. `tb.download(format)` runs an export programmatically.

```ts
createMidiLane(el, { midi, transport: { items: ["play", "stop", "time", "spacer", "download"], download: { formats: ["mp3"] } } }); // one click → .mp3
createMidiLane(el, { midi, transport: { items: [..., "download"], download: { fileName: "sample-042" } } });        // sample-042.wav / .mp3 / …
createMidiLane(el, { midi, transport: { items: [..., "download"], download: { fileName: (fmt, p) => `${p.title}-${fmt}` } } });
```

---

## Export

`exportSong(player, format, options?) → Promise<Blob>` (also `player.export(format, options?)`).

- `"midi"`: the loaded MIDI file, unchanged.
- `"wav"` (16-bit PCM), `"mp3"` (lamejs, loaded lazily), `"opus"` (Ogg Opus via WebCodecs `AudioEncoder`; throws where unsupported):
  an offline, faster-than-realtime render of the MIDI with the engine's soundfont plus all audio tracks at their offsets.
  Always at playback rate 1, without loop.

`ExportOptions`, all optional:

| field | default | description |
|---|---|---|
| `sampleRate` | `44100` | WAV / MP3 rate. Opus is always 48000. |
| `tail` | `1` | Seconds rendered after the end (release / reverb). |
| `useMixer` | `true` | Apply current mute / solo / gain / pan. |
| `normalize` | `false` | Scale the peak to -0.1 dBFS. The mix is always scaled down if it would clip. |
| `mp3Bitrate` | `192` | kbps. |
| `opusBitrate` | `128000` | bits/s. |
| `metronome` | `false` | Mix in the metronome clicks (player's source / volume / accent / subdivision). `true`: always; `"auto"`: only when the metronome is on. |
| `onProgress` | – | `(fraction 0…1) => void`. |
| `signal` | – | `AbortSignal` to cancel. |

Lower level: `renderMix(player, options) → [left, right]` (Float32Array), `encodeWav(left, right, sampleRate)`,
`downloadBlob(blob, fileName)`, `exportFileName(player, format, base?)`, `EXPORT_FORMATS`, `EXPORT_FORMAT_LABELS`.

---

## Viewport

Time window shared by views.

| member | description |
|---|---|
| `new Viewport({ maxPxPerSecond = 1500, tailPadding = 1, follow = "anchor", followAnchor = 0.25, followCatchUp = 1, comfortPxPerSecond = 80, zoomAnimationMs = 250 })` | `followCatchUp`: glide time constant (s) when the playhead is right of the anchor. `comfortPxPerSecond`: scale of `zoomComfort`. `zoomAnimationMs`: duration of animated zooms. |
| `pxPerSecond`, `scrollTime`, `endTime`, `width`, `duration` | State. |
| `timeToX(t)`, `xToTime(x)` | Mapping in content pixels. |
| `setExtent(view, end, "fit" \| "grow", animateMs?)`, `revealEnd` | Views report how far their content reaches (e.g. bar-snapped clip boxes); the timeline length is the largest. `revealEnd` = right edge of the revealed timeline while fitted (Infinity when zoomed), used to keep growing content on screen while the zoom eases. |
| `setDuration(d, keepZoom = false, animateMs = 0)` | Set the length. Re-fits unless `keepZoom` is `true` and the view is zoomed in, or `"always"`; `animateMs` eases the re-fit. |
| `isFitted: boolean` | True while the whole timeline fits; false once zoomed in. |
| `zoom(factor, anchorTime?, animate?)`, `fit(emit?, animate?)`, `zoomComfort(time?, animate?)`, `toggleZoom(time?, animate?)` (fitted → `zoomComfort`, else `fit`; the Z key), `setView(scrollTime, pxPerSecond?, animate?)`, `showRange(t0, t1)`, `scrollBy(px)` | Control. `animate = true` glides over `zoomAnimationMs` (a step during a running animation starts from its target, so quick presses add up); `animating` is true meanwhile. |
| `follow`, `followAnchor`, `followCatchUp`, `comfortPxPerSecond`, `zoomAnimationMs` | Follow / zoom settings (mutable). `follow`: `"anchor" \| "page" \| "center" \| "off"`. |
| `toggleFollow()` | Following off, or back on in the mode it had (what the `"follow"` button and the F key do). |
| `stopFollowing()` | Following off (`toggleFollow()` restores the mode). Views call it when the timeline is scrolled by hand (wheel / trackpad, touch pan, fling, pinch) during playback, since following would pull the view straight back. Both emit `"follow"` (the transport's follow button listens). |
| `scrollByHand(dx, playing)` | What the views call for those gestures: scrolls, and with `playing` stops following. A scroll still coming in when following was turned back on (trackpad momentum) is ignored until it pauses for 150 ms, and a touch fling stops, so following stays on. |
| `on("change", fn)` | |

---

## BeatGrid

Use explicit beat / downbeat times (seconds) instead of the MIDI tempo map, e.g. the output of a beat
tracker on the reference audio, or beats predicted by your model.

```ts
createMidiLane(el, { midi, audio: ["ref.wav"], beatGrid: { beats, downbeats } });
ml.setBeatGrid({ downbeats, beatsPerBar: 4 });  // later / only downbeats
ml.setBeatGrid(null);                           // back to the tempo map
ml.setBeatSource("midi");                       // keep the grid but use the tempo map
```

| field | description |
|---|---|
| `beats` | Beat times (may include downbeats). |
| `downbeats` | Bar start times. Labeled as bar numbers. |
| `beatsPerBar` | Only `downbeats` given: interpolate this many beats per bar. |
| `firstBar` | Number of the first downbeat's bar (default 1). |

Behaviour:
- **Both** given: downbeats = bar lines with numbers, the other beats = beat lines, `gridSubdivision` lines are interpolated between beats.
- **Only downbeats**: bar lines (+ interpolated beats with `beatsPerBar`).
- **Only beats**: every beat is a line; labels are beat numbers (thinned by zoom). There is no bar.beat display.
- With `beatSource` `"auto"` (default) or `"beats"` it applies to rulers, grids, transport position and tempo, tooltips, clip snapping and the metronome. See [Beat source](#beat-source).
- `timeUnit: "bars"` still shows the tempo-map grid (ruler / grid only); `"seconds"` shows clock time.

`BeatGrid` class: `lines(t0, t1, pxPerSecond, subdivision)`, `positionAt(t)`, `barStart(t)`, `barEnd(t)`, `spacingAt(t, "bar" | "beat")`, `bpmAt(t)`, `downbeats`, `beats`, `allBeats`, `hasBars`, `isEmpty`.

## Adding audio from a file at runtime

`player.addAudioTrack({ src })` adds a track for an audio file without reloading, e.g. when the user ticks another
model run. Add it together with any MIDI lanes in the same step, and the views animate the change once:

```ts
player.addTrack({ name: "Run B", isDrum: true, notes });
player.addAudioTrack({ src: "runs/b/0513.opus", name: "Run B · audio", muted: true });
```

- The row appears at once, with an empty waveform that fills in as the audio arrives (`audio` events, then
  `audioloaded`). `track.loading` is true until then; `duration` is 0 until the file header is read.
- An http(s) URL loads **progressively**, like `PlayerSource.progressiveAudio`: byte-range chunks, the part at the
  playhead first. This is the default whatever the last `load()` said (its chunk options are reused if it gave any).
  `progressiveAudio: { … }` sets the options for this track; `progressiveAudio: false` downloads and decodes the file
  whole. Bytes, `File`s and `blob:` URLs are decoded whole; an `AudioBuffer` is ready at once.
- While playing, the track joins as its audio arrives (from the current position) and never makes playback wait
  (`buffering`). Removing it while it loads stops the download. A failed load emits `error` and leaves an empty track.
- `player.audioLoaded()` also waits for these tracks (export does).

## Replacing a track's content

`player.replaceTrack(id, input)` swaps what a track plays while it stays the same track: same id, same row, same
mute / solo / fader / pan, same colour. Playback goes on.

```ts
player.replaceTrack("audio-1", { src: "takes/vocal-take3.opus" }); // another take; offset / name kept
player.replaceTrack("midi-2", { notes });                           // other notes; instrument kept
player.replaceTrack("midi-2", { notes, program: 81 });              // …with another instrument
player.replaceTrack("audio-0", {});                                 // empty, then player.appendAudio("audio-0", chunk)
```

- `input` must be of the track's kind (notes for a MIDI lane, an `AudioSource` for an audio track); to turn one kind
  into the other, `removeTrack` + `addTrack` / `addAudioTrack`.
- The `Track` object is new: keep the id (or the returned track), not the old object.
- A lane of a loaded MIDI file is replaced in the file too (export, next play).

## Track positions

MIDI lanes always come before audio tracks; within each kind the order is yours. `TrackPosition` places a track
among the tracks of its kind: `{ at: index }` (clamped), `{ before: id }` or `{ after: id }` (an id of the same kind;
an unknown one throws). Changing the order never touches playback, ids, mixer state or colours; `index` is renumbered.

```ts
player.addTrack({ name: "Pad", program: 88, at: 0 });       // first MIDI lane
player.addTrack({ name: "Lead", before: "midi-2" });
player.addAudioTrack({ name: "Vox", after: "audio-0" });
player.appendNotes({ name: "Bells", program: 14, at: 1 }, notes); // a lane created on first use, too
player.moveTrack("midi-3", 0);                                // or { before } / { after } / { at }
```

The MIDI export follows the order for songs built from notes or edited at runtime; a loaded MIDI file that wasn't
otherwise changed is exported as it is.

## Track colors

Resolution order, first match wins:

1. `trackColor(track, index, theme)` function, if it returns a value.
2. `track.color`: set by `trackOverrides`, `AudioSource.color`, `setTrackColor()` or the UI color picker.
3. `trackColors`: map key = track id, then track name; or array index = the track's position when loaded (MIDI lanes first, then audio; tracks added at runtime take the next entries).
4. `theme.palette[slot % length]`, `slot` counted the same way.

Array and palette colours are fixed when a track is loaded or created: adding, moving or removing other tracks doesn't change them.

Every color is a CSS string or `{ base, light }` (`base` = clip header / strip, `light` = notes / waveform).
A string is expanded automatically (lighter variant on dark themes).

```ts
trackColors: ["#e06c75", "#61afef", "#98c379"]                // by index
trackColors: { Drums: "#6f8fd0", "audio-0": "#f2b892" }       // by name / id
trackColors: { Lead: { base: "#7a3b5e", light: "#ffb3d9" } }  // explicit pair
ml.setTrackColor("midi-2", "#ffcc00");
```

---

## Data types

```ts
interface Note { pitch; start; end; startTick; endTick; velocity; channel }   // seconds
interface MidiTrackData {
  kind: "midi"; id: "midi-N"; index; name; smfTrackName; smfTracks: number[];
  channels: number[]; program; isDrum; instrumentName; notes: Note[];
  pitchRange: [lo, hi]; maxNoteLength;
  pedals?: Pedal[];   // pedal-down spans (CC64/66/67 ≥ 64), sorted by start; absent when none / built from notes
}
type PedalType = "sustain" | "sostenuto" | "soft";
interface Pedal { type: PedalType; start; end; startTick; endTick; channel }
interface AudioTrackData { kind: "audio"; id: "audio-N"; index; name; subtitle; buffer: AudioBuffer; peaks: Peaks; offset; duration; streaming?: boolean }
type Track = (MidiTrackData | AudioTrackData) & { color?: string; meta?: Record<string, unknown> };
interface MidiSong { name; duration; tempoMap: TempoMap; tracks: MidiTrackData[]; bytes: ArrayBuffer; basicMIDI }
interface MixerState { muted; solo; gainDb; trimDb; pan }  // trimDb: hidden pre-fader gain
interface TrackColor { base: string; light: string }  // base = clip header/strip, light = notes/waveform
```

### TempoMap

`tickToTime(tick)`, `timeToTick(sec)`, `bpmAt(sec)`, `positionAt(sec) → {bar, beat, tickInBeat, beatsPerBar}`, `barToTime(bar)`, `gridLines(t0, t1, subdivision, barStep, includeBeats)`, `secondsPerBarAt(sec)`, `timeSignatureAtTick(tick)`.

## Utilities

`parseMidi(bytes, opts)`, `loadBinary(src, { onProgress?, cache? })`, `decodeAudio(bytes)`, `Peaks` (`new Peaks(buffer)` or `new Peaks({ sampleRate })` + `append(channels)`), `AudioStream`, `noteName(pitch, middleCOctave)`, `isBlackKey`, `GM_PROGRAM_NAMES`, `GM_DRUM_NAMES`, `resolveTheme`, `applyThemeVars`, `mix`, `alpha`, `toTrackColor`, `computeGrid`, `drawGrid`, `drawRuler`, `HiDPICanvas`, `roundRect`, `formatTime`, `LevelMeter` (`new LevelMeter({ player, trackId?, orientation?, stereo?, scale? })`: the meter widget for your own headers; append `.el`, it updates itself while playing and stops once `.el` leaves the document), `injectStyles`, `STYLESHEET`, `Emitter`.
