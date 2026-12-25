---
name: midilane
description: Build web UIs that play and show MIDI with the MidiLane library (npm "midilane") - multi-track DAW view, piano roll, Synthesia-style falling notes, waveforms next to MIDI, mixer, custom player controls. Use when the user wants a MIDI player, piano roll or MIDI visualizer on a web page or in a React / Vue / Svelte app, a demo or results page for generated music (model outputs, A/B against ground truth, stems), live streaming of generated notes or audio, or MIDI to WAV / MP3 export in the browser, and when changing code that already imports "midilane".
license: MIT
---

# MidiLane

A browser library that plays MIDI with a SoundFont synth and draws it. One call gives a full player.

1. **Set up.** Bundler or framework: `npm install midilane`. Plain HTML or an empty folder: copy
   [assets/starter.html](assets/starter.html), which loads it from a CDN; don't add a bundler for this.
2. **Pick a layout** and look up every option you use in the docs. A wrong or ignored option gives no warning.
3. **Check it in a browser** (last section).

```ts
import { createMidiLane } from "midilane";
const ml = createMidiLane("#app", { midi: "/song.mid", layout: "tracks+pianoroll" }); // ml.player: play, seek, mixer, events
// no file at hand: { bpm: 120, notes: [{ name: "Lead", program: 0, notes: [{ pitch: 60, start: 0, duration: 0.5 }] }] } (seconds)
```

| The user wants | `layout` | Its options |
|---|---|---|
| DAW look: a row per track, mixer, audio waveforms | `"tracks"` (default) | `tracks: {…}` |
| All notes on one piano roll; small cells in a results page | `"pianoroll"` | `pianoRoll: {…}` |
| Tracks, and the piano roll of the selected one below | `"tracks+pianoroll"` | both |
| Synthesia style | `"falling"` | `falling: {…}` |

## Docs

In `node_modules/midilane/docs/`, or `https://cdn.jsdelivr.net/npm/midilane@<version>/docs/…`. **Print one or two pages per command**:
more gets cut off.

| For | Page |
|---|---|
| How do I…: recipes, own controls, React, fill the window | `CUSTOMIZATION.md` (long: `grep -n '^##'` first) |
| Options, and which layout ignores them | `api/widget.md` |
| Methods, shortcuts, touch | `api/widget-use.md` |
| One view | `api/tracks-view.md`, `api/piano-roll.md`, `api/falling-notes.md`, shared: `api/view-options.md` |
| Buttons, download | `api/transport.md` |
| Play, load, events; audio files | `api/player.md`, `api/audio.md` |
| Notes or audio from a model, live | `api/live.md` |
| A/B comparison | `api/several-players.md` |
| Your own beats, soundfont, colors | `api/timing.md`, `api/engine.md`, `THEMING.md` |
| Something doesn't work | `TROUBLESHOOTING.md` |

## Easy to get wrong

- **MIDI plays only on HTTPS or `localhost`.** Never give the user an `http://192.168.…` address to try on a phone.
- **No sound before a click or key press**, and `file://` can't load files: serve the folder.
- **The first play downloads about 8 MB.** Call `AudioEngine.configureShared({ preload: true })` once, before the first widget,
  and put `"status"` in the `transport` items (the `tracks` layouts lack it).
- **Own buttons in a `tracks` layout** need `transport: { items, position: "top" }`; the corner is too narrow.
- **Customize with options and slots.** Don't edit the package, draw over its canvases or put elements inside `ml-` ones.

## Check it

Type check, then open it through a server: no console errors, the tracks show, and after a click on play the time moves. Look at
it at desktop and phone width. A slow soundfont download is not a bug; for automated checks answer that request with a file
downloaded once from `DEFAULT_SOUNDFONT_URL`. Tell the user what you could not check.
