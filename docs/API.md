# API reference

Everything is exported from `midilane`, and TypeScript shows the same docs on hover. Without a bundler, import the same API
from `dist/standalone/midilane.standalone.js` ([README](../README.md#web)).

Looking for "how do I make it look like X"? Start with the [recipes](CUSTOMIZATION.md).
No sound, nothing on screen, an option without effect? See [Troubleshooting](TROUBLESHOOTING.md).

## The widget

`createMidiLane(element, options)` is all that most pages need.

| Page | |
|---|---|
| [**The widget**](api/widget.md) | Its options, and [which of them work in which layout](api/widget.md#options-by-layout) |
| [**Using the widget**](api/widget-use.md) | Its methods, sidebar, keyboard shortcuts, touch gestures |
| [Track rows](api/tracks-view.md) | `tracks: { … }`: headers, mixer, clips, waveforms, drawing on lanes |
| [Piano roll](api/piano-roll.md) | `pianoRoll: { … }`: size, keyboard, note colors, legend, pedals |
| [Falling notes](api/falling-notes.md) | `falling: { … }`: speed, size, keyboard |
| [Options all views share](api/view-options.md) | Grid, ruler, [track colors](api/view-options.md#track-colors) |
| [Transport bar](api/transport.md) | Its buttons, your own buttons, the download menu |
| [Theming](THEMING.md) | Colors, fonts, CSS variables |

## Playing and content

| Page | |
|---|---|
| [**Player**](api/player.md) | Play, seek, mixer, events, and what `load()` takes. Works without any UI |
| [Audio tracks](api/audio.md) | Audio next to the MIDI, loading while playing, loudness trim |
| [Changing tracks while playing](api/live.md) | Streaming notes and audio from a model; add, replace, move, remove |
| [Several players](api/several-players.md) | Results pages, A/B comparison: shared playhead, zoom and highlight |
| [Timing](api/timing.md) | Bars and beats, your own beat times, metronome |
| [Export](api/export.md) | WAV, MP3, Opus, MIDI |

## Under the hood

| Page | |
|---|---|
| [AudioEngine](api/engine.md) | Soundfont, HTTPS, hosting the files yourself, Content Security Policy |
| [Viewport](api/viewport.md) | Zoom and scroll from code |
| [Types and utilities](api/types.md) | `Note`, `Track`, `parseMidi()`, … |
