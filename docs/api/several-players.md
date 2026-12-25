# Several players on one page

All widgets share one audio engine: starting one pauses the others. For a page of independent examples nothing more is
needed. To compare two of them, link them:

```ts
const gen = createMidiLane("#gen", { midi: "generated.mid", layout: "pianoroll" });
const gt = createMidiLane("#gt", { midi: "groundtruth.mid", layout: "pianoroll", viewport: gen.viewport }); // zoom and scroll
syncTime(gen, gt);      // playhead
linkHighlight(gen, gt); // hovered instrument
```

## Share the playhead: `syncTime`

`syncTime(...targets, options?)` links the playback position of several `Player`s or `MidiLane` widgets, e.g. a generated
and a ground-truth MIDI shown one above the other. Returns a `TimeSync`.

```ts
import { createMidiLane, syncTime } from "midilane";

const gen = createMidiLane("#gen", { midi: "027-generated.mid", layout: "pianoroll" });
const gt = createMidiLane("#gt", { midi: "027-groundtruth.mid", layout: "pianoroll" });
const sync = syncTime(gen, gt);
// optional: also share zoom / scroll by creating gt with `viewport: gen.viewport`
```

| option | default | description |
|---|---|---|
| `handOverOnSeek` | `false` | Seeking a paused member while another one plays makes the paused one play, from the new position. Good for members side by side, where you want to hear the one you drag on. |

What happens when the user

- **seeks** any member (click, drag, keys, `seek()`): all members seek.
- **drags the playhead** of any member: the playing one is silent until the drag ends, then goes on. With `handOverOnSeek`
  the dragged one plays from the drop position instead, and the other follows.
- **plays** one: the paused members mirror its clock. Their playheads, time displays and views move along
  (`player.following` is true) and sounding notes glow.
- **plays another one**: playback hands over at the current position. The previous one pauses and follows.
- **stops** a paused member: nothing is handed over.

Good to know

- Players on separate engines can play together; their positions are only aligned on seek, not continuously.
- Positions are clamped to each player's own `duration`; playing one past its end starts it from 0.
- `load()` still rewinds the loaded player to 0; the others keep their position until the next seek or play.
- A newly added member jumps to the group's position.

| `TimeSync` member | description |
|---|---|
| `add(target)` | Link a `Player` or anything with a `player` (e.g. `MidiLane`). |
| `remove(target)` | Unlink; it keeps its position. |
| `players: Player[]` | Linked players. |
| `leader(): Player \| null` | The member currently playing. |
| `destroy()` | Unlink all. |

`new TimeSync(targets?, options?)` is the same as `syncTime(...targets, options?)`.

## Share zoom and scroll

Pass one widget's `ml.viewport` (or a `new Viewport()`) as `viewport` to the others. The timeline spans the longest content
of all of them. `follow`, `followAnchor` and `followCatchUp` are then ignored: set them on that [viewport](viewport.md).
**`falling` has no viewport to share.**

## Share the highlighted track: `linkHighlight`

`linkHighlight(...targets, options?)` links track emphasis across piano rolls (`PianoRollView`s or widgets; widgets
without a piano roll are skipped): hovering a legend chip (`legendHoverHighlight`, on by default) or calling
`highlightTrack()` in one emphasizes the matching track in the others. Returns `{ destroy() }`.

| option | default | description |
|---|---|---|
| `match` | `"name"` | Which track is "the same": `"name"`, `"id"` (`midi-<lane>`), or `(a, b) => boolean`. |
| `missing` | `"dim"` | A view without a matching track: `"dim"` fades all its tracks (the instrument is missing there), `"none"` leaves it as is. |

```ts
