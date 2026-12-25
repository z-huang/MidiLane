# Using the widget: methods, keyboard, touch

What you can do with a widget after `const ml = createMidiLane(…)`, and what its users can do. Its options: [The widget](widget.md).

**On this page:** [methods and properties](#methods-and-properties) · [sidebar](#sidebar) ·
[bottom piano roll](#opening-and-closing-the-bottom-roll) · [follow modes](#follow-modes) ·
[keyboard](#keyboard-shortcuts) · [A–B loop](#ab-loop) · [touch](#touch-gestures) · [media controls](#media-controls) ·
[button tooltips](#button-tooltips)

## Methods and properties

| member | description |
|---|---|
| `root: HTMLElement` | The `.ml-root` element. Has the class `ml-playing` while the player plays (a CSS hook, no style of its own). |
| `player: Player` | The player. Subscribe to events here. |
| `viewport: Viewport` | Shared zoom/scroll. |
| `arrangement: ArrangementView \| null` | Present for `tracks*` layouts. |
| `pianoRoll: PianoRollView \| null` | Present for `pianoroll` and `tracks+pianoroll`. |
| `falling: FallingNotesView \| null` | Present for `falling`. |
| `transport: TransportBar \| null` |  |
| `ready: Promise<void>` | Resolves when the initial content has loaded. |
| `load(source)` | Replace content. |
| `clear()` | Empty every track, keeping the lanes, mixer, tempo, beat grid and length (see `Player.clear()`). |
| `play() / pause() / toggle() / seek(t)` | Shortcuts to the player. |
| `setDetailMode("selected" \| "all")` | `tracks+pianoroll` only. |
| `setDetailOpen(bool)` / `detailOpen` | `tracks+pianoroll` only: show / hide the bottom roll (see `detailOpen` option); `detailOpen` is false in other layouts. |
| `setTransportItems(items?)` | Change the transport's buttons at runtime (nothing = the layout's default). `ml.transport` is a new bar afterwards. |
| `setSidebar(bool)` / `toggleSidebar()` / `sidebarVisible` | Show / hide the track sidebar (see `sidebar`). No-op in `falling`. |
| `setTrackColor(id, color \| undefined)` | Change a track color (`undefined` = back to `trackColors` / palette). |
| `setBeatGrid(input \| null)` | Set / clear explicit beat & downbeat times. |
| `setBeatSource("auto" \| "midi" \| "beats")` | Switch the shared beat source (see [Beat source](timing.md#beat-source)). |
| `setShowGrid(bool)` | Toggle the grid in all views. |
| `setShowRuler(bool)` | Toggle the time ruler in all views. |
| `updateViews(patch)` | Change options that all views share, e.g. `{ timeUnit, gridDetail, trackColors, showGrid, showRuler }`. For options of one view: `ml.arrangement.update(…)`, `ml.pianoRoll.update(…)`, `ml.falling.update(…)`. |
| `setTheme(theme)` | Switch theme at runtime. |
| `destroy()` | Remove DOM and listeners. |

## Sidebar

The column of track headers left of the timeline: color, name, instrument, M / S, volume, pan.

| layout | what it is | default |
|---|---|---|
| `tracks`, `tracks+pianoroll` | the header column of the track rows; width: `tracks.headerWidth` | shown |
| `pianoroll` | a track list left of the keyboard, instead of the automatic legend; size: `pianoRoll.sidebarWidth`, `pianoRoll.sidebarRowHeight` | hidden |
| `falling` | none | – |

- Show or hide it with `ml.setSidebar()`, `ml.toggleSidebar()` or the `"sidebar"` transport item.
- Dragging its edge almost closed hides it too (`tracks.collapsibleHeader` / `pianoRoll.collapsibleSidebar`).
- `sidebarEdgeHandle` sets `tracks.headerEdgeHandle` / `pianoRoll.sidebarEdgeHandle`; double-clicking the handle opens
  the sidebar. The bottom roll of `tracks+pianoroll` has no handle unless you set `pianoRoll.sidebarEdgeHandle: true`.

## Opening and closing the bottom roll

With `detailOpen: "onSelect"` (GarageBand style) nothing is selected at first.

- **Open:** click a track's header or a clip, or press E.
- **Close:** click the selected track again, the close button at the right end of the roll's ruler, Esc, E, or
  `setDetailOpen(false)`.

The height eases between 0 and full; a toggle halfway reverses from where it is.

## Follow modes

| `follow` | |
|---|---|
| `"anchor"` | The playhead settles at `followAnchor` and the content scrolls under it. Left of the anchor the playhead moves on its own; right of it the view glides it back. |
| `"page"`, `"center"` | Turn the page at the edge; keep the playhead centered. |
| `"off"` | The view stays where it is. |

Scrolling the timeline by hand during playback turns following off (`viewport.stopFollowing()`). The follow button or the
F key turns it on again.

## Keyboard shortcuts

| key | does | in `falling` |
|---|---|---|
| Space | play / pause | same |
| Home, Enter | back to 0 | same |
| ← / → | 2 seconds back / forward | same |
| + / − | zoom | fall speed |
| 0 | fit the whole song | – |
| 1 | readable zoom around the playhead (`comfortPxPerSecond`) | – |
| Z | whole song ⇄ readable zoom (`viewport.toggleZoom`) | – |
| F | follow the playhead on / off | – |
| M / S | mute / solo the selected track; alt + S = solo only this one | – |
| L | [A–B loop](#ab-loop): set the start, set the end, clear | same |
| E, Esc | show or hide / hide the bottom roll, with `detailOpen: "onSelect"` | – |

- **Selected track:** the selected row, or the piano roll's focused track (click it in the sidebar). In the `"tracks"`
  layout rows can only be selected with `tracks.selectable: true` or `tracks.onTrackSelect`.
- **`"document"`** is for a page built around one player; with several, each one reacts.
- **They stay out of the way** while typing (text fields, selects, contenteditable) and with ctrl / ⌘. On a focused slider
  or other form control only Space works. Enter on a focused button or link clicks it; Space on a button plays / pauses.
- **Other keyboards:** keys are matched by `shortcutKey(ev)`: the typed character when it is ASCII (AZERTY and Dvorak keep
  their letters), else the physical key, so they also work with a Chinese or Japanese input method on.

## A–B loop

Repeat a part of the song, e.g. to practise or compare it. Users set it

- **on the ruler:** shift + drag. It snaps to grid lines nearby; hold alt to place it freely. Drag an edge to adjust it
  (also by touch), shift + click to clear it. `loopDrag: false` turns this off.
- **while listening:** press L at the start, again at the end, and a third time to clear. The `"abLoop"`
  [transport item](transport.md#items) is the same as a button (not in the default items).

From code: the `loopRange` option or [`ml.player.setLoopRange()`](player.md#ab-loop). `falling` has no ruler, so only L, the
button and code set it there; the loop shows as a shaded band.

## Touch gestures

| gesture | timeline views | `falling` |
|---|---|---|
| one finger, sideways | pan, with momentum | scrolls the page; scrubs with `falling.oneFingerScrub` |
| one finger, up / down | scrolls the page (the piano roll first scrolls its own rows when they overflow) | scrolls the page; scrubs with `falling.oneFingerScrub` |
| two fingers | pinch to zoom | drag to scrub, pinch to change the fall speed |
| tap | seek; also selects, or shows a note's tooltip | – |
| drag the ruler | scrub | – |
| tap a piano key | hear it | hear it |

## Media controls

While the player plays, the system's media controls (iOS lock screen, Dynamic Island and Control Center, Android
notification, media keys) show it, and their play / pause / seek buttons drive it.

- **Title:** the song title, else `document.title`. Second line: `document.title`.
- **Artwork:** the page's `apple-touch-icon`, else a favicon that isn't SVG.
- An object overrides these fields; `false` turns it off. Change it later with `ml.player.setMediaSession(…)`.

## Button tooltips

`buttonTooltips: true` covers the transport, track headers, the roll's close button and buttons you put in the transport.
The text is the button's `title`; "(…)" at the end is shown as a key cap: `"Play / pause (space)"`. Not on touch screens.
`bindButtonTips(root) → unbind` does the same for any element.
