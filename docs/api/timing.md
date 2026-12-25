# Timing: beats, bars, metronome

Bars and beats come from the MIDI file's tempo and time signatures, or from beat times you give (a [beat grid](#beatgrid)).

## Beat source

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

## Metronome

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
| `source` | `beatSource` | Which beats to click on. Leave it out to click on the beats that the grid shows. See below. |
| `gainDb` | `-6` | Click volume. Not part of the track mixer. |
| `accent` | `true` | Higher, louder click on downbeats. |
| `subdivision` | `1` | Clicks per beat (2 = eighths); extra clicks are quieter. |
| `frequency`, `accentFrequency` | `1000`, `1600` | Click pitches (Hz). |

`source` values, when the clicks should differ from the grid:

- `"midi"`: tempo map and time signatures; bar starts are accented.
- `"beats"`: the beat grid; downbeats are accented. A grid of downbeats only clicks once per bar unless `beatsPerBar` is set.
- `"auto"`: the beat grid if set, else MIDI.
- `setMetronome({ source: undefined })` follows the [beat source](#beat-source) again.

A source without data is silent: `"beats"` without a beat grid, `"midi"` for notes without `bpm` or for audio only.

Clicks follow `playbackRate`, seek and loop, and pick up `setBeatGrid` / `setBeatSource` / `setMetronome` changes during playback.
They are not exported unless `ExportOptions.metronome` is set.

## TempoMap

`player.tempoMap` converts between ticks, seconds and bars.

`tickToTime(tick)`, `timeToTick(sec)`, `bpmAt(sec)`, `positionAt(sec) → {bar, beat, tickInBeat, beatsPerBar}`, `barToTime(bar)`, `gridLines(t0, t1, subdivision, barStep, includeBeats)`, `secondsPerBarAt(sec)`, `timeSignatureAtTick(tick)`.
