# Export

`exportSong(player, format, options?) → Promise<Blob>` (also `player.export(format, options?)`).

- `"midi"`: the loaded MIDI file, unchanged.
- `"wav"` (16-bit PCM), `"mp3"` (lamejs, loaded lazily), `"opus"` (Ogg Opus via WebCodecs `AudioEncoder`; throws where unsupported, check with `canExportOpus()`):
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

`canExportOpus(bitrate = 128000) → Promise<boolean>`: whether this browser can encode Opus. The `"download"` transport item uses it
to leave Opus out where it would fail.

Lower level: `renderMix(player, options) → [left, right]` (Float32Array), `encodeWav(left, right, sampleRate)`,
`downloadBlob(blob, fileName)`, `exportFileName(player, format, base?)`, `EXPORT_FORMATS`, `EXPORT_FORMAT_LABELS`.
