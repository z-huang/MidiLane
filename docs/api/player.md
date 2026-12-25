# Player

Headless: loads content, owns the clock and the mixer state, and drives the engine. Use it with no UI or with custom views.

```ts
const player = new Player({ engine?, loop?, playbackRate?, metronome?, beatSource?, mediaSession? });
await player.load({ midi: "a.mid", audio: ["a.wav"] });
await player.play();          // must be called from a user gesture the first time
player.on("timeupdate", ({ time }) => …);
```

In a widget it is `ml.player`.

**On this page:** [playing](#playing) · [content](#content) · [mixer](#mixer) · [events](#events) ·
[what `load()` takes](#playersource) · [level meters](#levels)

## Playing

| member | description |
|---|---|
| `play(): Promise<void>` | Start (initialises the engine on first call). |
| `pause()`, `stop()`, `toggle()`, `seek(seconds)` | Transport. |
| `currentTime: number` | Position in seconds (smoothed, latency-compensated). |
| `duration: number` | Max of MIDI end and audio ends. |
| `playing: boolean` | True while playing, starting, or buffering. |
| `playbackRate` | Speed. Audio tracks are resampled, so their pitch shifts. |
| `loop: boolean` | Start over at the end of the song. |
| `setLoopRange({ start, end } \| null)`, `loopRange` | Repeat a part of the song. See [A–B loop](#ab-loop). |
| `markLoop(time?)`, `loopMark` | A–B loop with one button: set the start, set the end, clear. |
| `beginScrub()`, `endScrub()`, `scrubbing` | Hold the sound while the user drags the playhead, so repeated `seek`s don't click. `endScrub()` resumes if it was playing; `playing` stays true meanwhile. The views use it for their own dragging. |
| `buffering: boolean` | True while playback waits for audio at the playhead to load ([progressive loading](audio.md#progressive-loading)). |
| `following: boolean` | True while paused but mirroring a linked player that plays ([`syncTime`](several-players.md)). |
| `setMediaSession(info: boolean \| MediaSessionInfo)` | What the system's [media controls](widget-use.md#media-controls) show. `false` = off. The player that started last owns them. |
| `previewNote(pitch, trackId?, velocity?)` | Audition a note with a track's instrument. |
| `destroy()` |  |

### A–B loop

```ts
player.setLoopRange({ start: 12, end: 16 });                                  // seconds
player.setLoopRange({ start: player.barStart(t), end: player.barEnd(t) });    // the bar at t
player.setLoopRange(null);                                                    // play on
```

- Playback that reaches the end goes on from the start. Playing from before the loop leads into it; playing or seeking
  past its end goes to its start. `stop()` still rewinds to 0.
- It works whether or not `loop` is on.
- The ends may come in either order. A range shorter than 0.05 s counts as `null`.
- `load()` replaces it: pass `loopRange` with the source to start with one. Exports ignore it, and
  [`syncTime`](several-players.md) doesn't share it.
- `markLoop()` is what the [`"abLoop"` button](transport.md#items) and the L key call. Between the first and the second call `loopMark`
  is the start. In the views, users can also [drag the loop on the ruler](widget-use.md#ab-loop).

## Content

| member | description |
|---|---|
| `load(source: PlayerSource): Promise<void>` | Load/replace content. Stops playback; the position (and the views' playheads) go back to 0. |
| `clear(): void` | Empty every track but keep the lanes and their settings. See [Switching songs](live.md#switching-songs). |
| `song: MidiSong \| null` | Parsed MIDI. |
| `tracks: Track[]` | MIDI lanes first, then audio tracks. |
| `title: string` |  |
| `audioLoaded(): Promise<void>` | Resolves once every progressively loaded audio track is complete (or failed). Export waits for it. |
| `audioLoadProgress → { loaded, total }` | Bytes of progressively loaded audio downloaded so far (`total` null while unknown). |
| `export(format, options?) → Promise<Blob>` | `"wav" \| "mp3" \| "opus" \| "midi"`; see [Export](export.md). |

To add, fill, replace, move or remove tracks without loading again: [Changing tracks while playing](live.md).

## Tempo, bars and metronome

| member | description |
|---|---|
| `tempoMap: TempoMap` | Ticks ↔ seconds ↔ bars. |
| `beatGrid: BeatGrid \| null` | User-supplied grid (from `source.beatGrid` / `setBeatGrid`). |
| `setBeatGrid(input \| null)` | Set or clear it (emits `grid`). |
| `beatSource`, `setBeatSource(source)` | Shared beat source, see [Beat source](timing.md#beat-source) (emits `grid` and `metronome`). |
| `resolveBeatSource(source?) → "midi" \| "beats"` | `"auto"` resolved (beat grid if set, else MIDI). |
| `hasMidiTempo` | True for a song with tempo (not notes without `bpm`, not audio only). |
| `positionAt(t, source?) → { bar, beat }` | From the beat source. `bar` is 0 when there is no bar data (before the first downbeat, `"beats"` without a grid). |
| `hasBars`, `hasBarsFor(source?)`, `barStart(t)`, `barEnd(t)`, `secondsPerBarAt(t)` | Bar helpers from the beat source (used for clip snapping). |
| `bpmAt(t, source = beatSource) → number \| null` | Tempo from `"midi"` (tempo map), `"beats"` (beat grid spacing) or `"auto"` (beat grid if set, else MIDI). `null` when the source has no data. |
| `metronome`, `setMetronome(patch)` | Metronome settings / change them (partial; emits `metronome`). See [Metronome](timing.md#metronome). |
| `metronomeClicks(t0, t1, source?, subdivision?) → { time, level }[]` | Click times in [t0, t1) for the current settings. `level`: 0 downbeat, 1 beat, 2 subdivision. |

See [Timing](timing.md).

## Mixer

Look tracks up by id (`"midi-0"`, `"audio-0"`).

| member | description |
|---|---|
| `getMixer(id)`, `setMixer(id, patch)` | Mixer state `{ muted, solo, gainDb, trimDb, pan }`. |
| `setMuted / setSolo / setGainDb / setTrimDb / setPan(id, v)` | Shortcuts. `setTrimDb` sets the hidden gain before the fader ([Per-track trim](audio.md#per-track-trim)). |
| `soloOnly(id \| null)` | Exclusive solo (or clear). |
| `isAudible(id)` | After mute/solo resolution. |
| `setTrackColor(id, color \| undefined)` | Emits `trackchange`; views redraw. |
| `getLevel(id?) → number[] \| null` | Level for a meter of your own, of one track or of the master output. See [Levels](#levels). |
| `hasLevel(id?)` | Whether `getLevel` can measure it (audio tracks, the master, and MIDI lanes unless `workletUrl` is custom). |

### Levels

`getLevel(id?)` is the sample peak per channel over the last ~20 ms, linear (1 = 0 dBFS). It is cheap enough for every frame.

| | measured |
|---|---|
| no id | the master output |
| audio track | after its fader and pan |
| MIDI lane | the loudest of its synth channels per side, after gain and pan, without the shared reverb and chorus. Lanes that share a channel read the same. |

It returns `[0, 0]` before anything played or while another player owns the engine, and `null` for unknown ids. With a
custom `workletUrl` MIDI lanes also give `null`, since only the bundled worklet measures channels.

## Events

`player.on(name, fn)` returns a function that unsubscribes.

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
| `looprange` | `{ range, mark }` (A–B loop set, cleared, or its start marked) |
| `metronome` | `{ metronome }` (settings changed) |
| `tracks` | A track was changed at runtime. `{ tracks, added }`, `{ tracks, removed }`, `{ tracks, moved }`, or `{ tracks, replaced, previous }` (the new track object and the old one, same id) |
| `notes` | `{ trackId, notes }` (appended at runtime) |
| `audio` | `{ trackId, start, end, refresh? }` (audio arrived on a streaming or [progressively loaded](audio.md#progressive-loading) track; timeline seconds). `refresh: true`: nothing new, the audio was only laid out again |
| `buffering` | `{ buffering }` (playback waits for / resumes after missing audio at the playhead) |
| `audioloaded` | `{ trackId }` (a progressively loaded track is complete; `track.loading` is now false) |
| `status` | `{ status: "idle" \| "loading" \| "ready" \| "error", message? }` |
| `soundfont` | `{ loaded, total, done }` (soundfont download progress in bytes, relayed from the engine; `total` is `null` without a Content-Length) |
| `error` | `{ error }` |

## PlayerSource

What `player.load()` and `ml.load()` take. `createMidiLane()` takes the same fields next to its own options.

```ts
interface PlayerSource {
  midi?: BinarySource;
  audio?: (AudioSource | BinarySource)[];
  title?: string;
  parse?: ParseMidiOptions;
  trackOverrides?: Record<string | number, { name?, color?, meta?, muted?, solo?, gainDb?, trimDb?, pan? }>;
  beatGrid?: { beats?: number[]; downbeats?: number[]; beatsPerBar?: number; firstBar?: number };
  beatSource?: "auto" | "midi" | "beats";
  loopRange?: { start: number; end: number } | null;  // repeat this part (seconds)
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

- `midi` is a `BinarySource`: URL, `ArrayBuffer`, typed array, `Blob` or `File`.
- `audio` items are described in [Audio tracks](audio.md#audiosource).
- Songs built from `notes` are **live**: notes can be added while they play. See [Live notes](live.md#live-notes).

## ParseMidiOptions

| option | default | description |
|---|---|---|
| `splitBy` | `"auto"` | `"track"` (one lane per SMF track), `"channel"`, `"track+channel"`, or `"auto"` (track if ≥2 tracks have notes, else channel). |
| `skipEmptyTracks` | `true` | Drop lanes without notes (conductor tracks). |
| `name` | file name | Fallback song name. |
| `trackName` | SMF name, else instrument | `(info) => string` |
