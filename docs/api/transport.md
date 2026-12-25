# Transport bar

The row of buttons. In the widget, choose its items with the [`transport` option](widget.md#the-transport-option); the bar is
`ml.transport`. On its own:

```ts
const tb = new TransportBar({ player, viewport?, items?, title?, tempoSource?, className? });
someEl.append(tb.el);
```

## Items

| item | |
|---|---|
| `"play"`, `"stop"`, `"rewind"` | |
| `"time"` | Time and length. |
| `"position"` | bar.beat |
| `"tempo"` | Current BPM. [Details](#tempo) |
| `"title"` | The song's title. |
| `"status"` | Loading progress, buffering, errors. |
| `"spacer"` | Pushes what follows to the right. |
| `"loop"`, `"metronome"`, `"follow"` | Toggles. |
| `"abLoop"` | [A–B loop](player.md#ab-loop): press at the start, press at the end, press to clear. |
| `"zoomToggle"` | Whole song ⇄ readable zoom around the playhead. [Details](#zoom-buttons) |
| `"zoomIn"`, `"zoomOut"`, `"fit"`, `"zoomComfort"` | Zoom. |
| `"download"` | Export as WAV, MP3, Opus or MIDI. [Details](#download) |
| `"sidebar"` | Shows / hides the track sidebar. |
| `"meter"` | Stereo meter of the master output. |
| any `HTMLElement` | Your own button or label. |

**Overflow.** When the bar is too narrow for its items (e.g. the arrangement corner), buttons move into a "⋯" menu,
rightmost first; play and stop always stay. The menu runs them (toggles show a check; a collapsed `"download"` lists
its formats). The bar re-fits on resize; `tb.fit()` forces it, `tb.overflowed` lists the moved buttons. Text items
(`title`, `status`) shrink before any button moves.

### Tempo

`"tempo"` shows the current BPM. `tempoSource` (settable later via `tb.tempoSource = …`) picks
where it comes from. Default: the player's [`beatSource`](timing.md#beat-source), so the shown tempo matches the grid, bar.beat
and metronome; set `tempoSource` only to decouple it. Values: `"midi"` = MIDI tempo map, `"beats"` = spacing of the beat grid around the playhead, `"auto"` = beat grid if set, else MIDI.
The item hides itself when the chosen source has no data (e.g. `"beats"` without a beat grid).

### Zoom buttons

`"zoomToggle"` is one button for whole song ⇄ readable zoom around the playhead (`viewport.toggleZoom`, the Z key).
Its icon and tooltip show what a press does: a magnifier with a plus ("Zoom in around the playhead") while the whole
song fits, a magnifier with a minus ("Show the whole song") once zoomed in (also after zooming with the wheel or keys). `"fit"` and
`"zoomComfort"` are the two halves as separate buttons.

`"zoomComfort"` zooms to `viewport.comfortPxPerSecond` (default 80 px/s) around the playhead: the playhead keeps its
x when on screen, otherwise it lands at `followAnchor`. Handy when a long song is fitted and the notes are too small.
When the whole timeline is already wider than that scale, it fits instead. Already at that scale, it does nothing.

### Metronome

`"metronome"` toggles `player.setMetronome({ enabled })` (lit when on, dimmed when the source has no beats).
Its beats follow the player's [`beatSource`](timing.md#beat-source).

### Sidebar

`"sidebar"` shows / hides the track sidebar. It needs `sidebar: { visible: () => boolean; toggle: () => void }` in the transport options (left out otherwise); `MidiLane` sets that up, so there you only list the item: `transport: { items: ["sidebar", "play", "stop", "time", "spacer", "fit"] }`.

### Download

`"download"` exports the song (see [Export](export.md)). Configure it with `download` (`TransportDownloadOptions`):

| field | type | default | description |
|---|---|---|---|
| `formats` | `ExportFormat[]` | `["wav","mp3","opus","midi"]` | One format: clicking exports it directly. Several: clicking opens a menu (formats that don't apply, e.g. MIDI with audio only, are disabled). `"opus"` is left out where the browser can't encode it; if no format is left, the button is hidden. |
| `fileName` | `string \| (format, player) => string` | player title | File name without extension; a function picks it per export. Characters that file names can't have become `_`. Change later with `ml.transport.downloadFileName = …`. |
| `exportOptions` | `ExportOptions` (minus `onProgress` / `signal`) | – | Sample rate, bitrates, tail, mixer… |
| `onExport` | `(blob, fileName, format) => void` | browser download | Receive the file instead (e.g. to upload it). |

Progress shows in the `"status"` item (if present) and the button tooltip. `tb.download(format)` runs an export programmatically.

```ts
createMidiLane(el, { midi, transport: { items: ["play", "stop", "time", "spacer", "download"], download: { formats: ["mp3"] } } }); // one click → .mp3
createMidiLane(el, { midi, transport: { items: [..., "download"], download: { fileName: "sample-042" } } });        // sample-042.wav / .mp3 / …
createMidiLane(el, { midi, transport: { items: [..., "download"], download: { fileName: (fmt, p) => `${p.title}-${fmt}` } } });
```
