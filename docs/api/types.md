# Data types and utilities

## Types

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

`TempoMap`: see [Timing](timing.md#tempomap).

## Utilities

| | |
|---|---|
| **Loading** | `parseMidi(bytes, opts)`, `loadBinary(src, { onProgress?, cache? })`, `decodeAudio(bytes)`, `songFromNotes()`, `writeMidi()` |
| **Waveforms, streaming** | `Peaks` (`new Peaks(buffer)`, or `new Peaks({ sampleRate })` + `append(channels)`), `AudioStream` |
| **Names** | `noteName(pitch, middleCOctave)`, `isBlackKey`, `GM_PROGRAM_NAMES`, `GM_DRUM_NAMES`, `formatTime` |
| **Theme** | `resolveTheme`, `applyThemeVars`, `mix`, `alpha`, `toTrackColor`, `injectStyles`, `STYLESHEET` |
| **Drawing** | `computeGrid`, `drawGrid`, `drawRuler`, `HiDPICanvas`, `roundRect` |
| **Events** | `Emitter` |

`LevelMeter` is the meter widget for your own headers: `new LevelMeter({ player, trackId?, orientation?, stereo?, scale? })`.
Append its `.el`; it updates itself while playing and stops once `.el` leaves the document.
