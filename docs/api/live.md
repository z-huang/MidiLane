# Changing tracks while playing

Add, fill, replace, move and remove tracks without loading the song again. Playback goes on and the views animate the change.

| `player.` | does | emits |
|---|---|---|
| `addTrack(input?)` | add a MIDI lane | `tracks` |
| `appendNotes(track, notes)` | add notes | `notes` |
| `addAudioTrack(input?)` | add an audio track, from a file or empty | `tracks` |
| `appendAudio(track, chunk)` | add audio to an empty track | `audio` |
| `replaceTrack(track, input)` | new content, same track | `tracks` |
| `moveTrack(track, to)` | reorder | `tracks` |
| `removeTrack(track)` | remove | `tracks` |
| `clear()` | empty all tracks, keep the lanes | `load`, `timeupdate` |
| `lane(track)` | find or create a lane without adding notes | |
| `noteAge(note)` | ms since a note was appended (`Infinity` for loaded notes), for your own animations | |

`track` is a track id; `replaceTrack`, `moveTrack` and `removeTrack` also take the `Track` object, `appendNotes` and
`appendAudio` a name. Ids are never reused or renumbered, so after `removeTrack` they have gaps
(`midi-0`, `midi-2`): look tracks up by id, not by index.

## Streaming from a model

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

## Adding notes

`addTrack(input?: NoteTrackInput & TrackPosition) → MidiTrackData` · `appendNotes(track, notes: NoteInput[]) → Note[]` ·
`lane(track) → MidiTrackData`

- `track` is an id, a lane name, or a `NoteTrackInput` (matched by name; default: the GM instrument name or "Drums").
- **A missing lane is created on first use**, so instruments needn't be declared up front.
- Notes are heard right away if playback is there.
- `addTrack` creates an empty song if there is none. The lane goes after the other MIDI lanes, or where its
  [position](#track-positions) says.

### Live notes

Songs built from `notes`, or grown with `appendNotes`, are **live**: they are played by scheduling notes on the synth
directly (≈100 ms ahead) rather than through the MIDI sequencer, so notes added during playback are heard. In that mode
controller / pitch-bend data from a loaded file is not played. `songFromNotes()` and `writeMidi()` are exported for
headless use.

## Adding audio as it is generated

`addAudioTrack(input?) → AudioTrackData` without `src` makes an empty track (`sampleRate` default 44100, `channels`).
`appendAudio(track, chunk: AudioChunk)` fills it:

- `track` is an id, a name, or an [`AudioSource`](audio.md#audiosource) without `src` (matched by name, default "Audio").
  **A missing track is created on first use.**
- `chunk` is a `Float32Array` (-1…1) or `Int16Array` (16-bit PCM) for mono, an array of them per channel
  (`[left, right]`), or an `AudioBuffer` at the track's sample rate.
- Chunks are laid end to end from the track's `offset` and heard as soon as playback reaches them. A chunk that arrives
  after playback passed its start plays from the current position.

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

`input` takes the fields of an [`AudioSource`](audio.md#audiosource) plus `progressiveAudio` and a
[position](#track-positions).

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

`replaceTrack(track: string | Track, input) → Track | null`

- Replacing with an empty track and filling it afterwards makes the song shorter for a moment, and the views jump. Set
  `player.minDuration = player.duration` before it, and back after it.
- `name`, `color`, `meta`, and `program` / `isDrum` (MIDI) or `offset` (audio) default to the old track's. Mixer fields in
  `input` are ignored.
- The old content falls silent at once (audio fades out); the new one is heard from the current position. `src` loads in
  the background; an audio track without `src` becomes an empty streaming track.
- Views redraw it in place, and a selection by id stays. `null` for an unknown id.

## Removing a track

`removeTrack(track: string | Track) → Track | null`

- The other tracks play on; the removed one falls silent at once (audio fades out over a few ms, a download stops).
- The rest keep their ids, mixer state and palette colors. A selected row is deselected.
- A lane of a loaded MIDI file is also taken out of the file (export, next play); the other lanes keep their controllers
  and pedals.
- If the lane shares a synth channel with another one while the file plays, the MIDI is reloaded at the current position:
  a short gap, in the MIDI only.
- Returns the removed track, or `null` for an unknown id.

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

`moveTrack(track: string | Track, to: number | TrackPosition) → Track | null`: `to` is an index among the tracks of its
kind or a `TrackPosition`, counted without the moved track. No event if it is already there; `null` for an unknown id.

## Switching songs

`load()` keeps the old song on screen until the new one is in. To empty the tracks at once:

```ts
player.clear();                       // lanes stay, notes and audio go
await player.load({ midi: nextSong }); // whenever its data is in
```

- **Kept:** track ids, names, colors, mixer state, tempo, beat grid and length, so the layout doesn't jump. The piano roll
  keeps the last song's rows.
- **Emptied:** MIDI lanes lose their notes, audio tracks become empty streaming tracks.
- Playback stops and goes back to 0, and a `load()` still in progress is cancelled. `cleared` is true until the next
  `load()`.
