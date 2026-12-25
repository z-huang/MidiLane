# Audio tracks

Audio plays next to the MIDI, or on its own. The `tracks` layouts draw it as a waveform; the others only play it.

```ts
createMidiLane(el, { midi: "song.mid", audio: ["mix.wav", { src: "vocals.mp3", name: "Vocals", offset: 1.5 }] });
```

## AudioSource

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

To add audio later, or as it is generated: [Changing tracks while playing](live.md).

## Progressive loading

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

## Per-track trim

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
