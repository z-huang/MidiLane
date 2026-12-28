# Customization recipes

Short, copy-pasteable answers to "how do I make it look/behave like X". Every snippet uses only public options; `el` is the
element to fill, `ml` the widget that `createMidiLane()` returned. All options: [API.md](API.md).

**Start here**

- [Where to put your code](#where-to-put-your-code)

**Content**

- [Compare a generated sample against a reference recording](#compare-a-generated-sample-against-a-reference-recording)
- [Generated vs. ground truth, stacked and time-locked](#generated-vs-ground-truth-stacked-and-time-locked)
- [One lane per MIDI channel (format-0 files, or exact mute per channel)](#one-lane-per-midi-channel-format-0-files-or-exact-mute-per-channel)
- [Rename / recolor / pre-mute tracks](#rename--recolor--pre-mute-tracks)
- [Normalise loudness without moving the faders](#normalise-loudness-without-moving-the-faders)
- [Name lanes from instrument instead of SMF track name](#name-lanes-from-instrument-instead-of-smf-track-name)
- [Load from your own data (e.g. model output as bytes)](#load-from-your-own-data-eg-model-output-as-bytes)

**Layout & size**

- [Shorter lanes / compact list](#shorter-lanes--compact-list)
- [Different height per track type](#different-height-per-track-type)
- [Scroll the track list instead of growing](#scroll-the-track-list-instead-of-growing)
- [Keep some tracks at the top while scrolling](#keep-some-tracks-at-the-top-while-scrolling)
- [Fill the page (or any box with a set height)](#fill-the-page-or-any-box-with-a-set-height)
- [Fill a box with a piano roll or falling notes](#fill-a-box-with-a-piano-roll-or-falling-notes)
- [Keep the volume faders on phones](#keep-the-volume-faders-on-phones)
- [Open the piano roll when a track is clicked](#open-the-piano-roll-when-a-track-is-clicked)
- [No headers at all (pure timeline)](#no-headers-at-all-pure-timeline)
- [Toggleable track sidebar (any timeline layout)](#toggleable-track-sidebar-any-timeline-layout)
- [Hide the transport / pick its buttons](#hide-the-transport--pick-its-buttons)
- [Piano roll height, key size and range](#piano-roll-height-key-size-and-range)
- [Seconds instead of bars](#seconds-instead-of-bars)
- [Hide the time grid / only bar lines](#hide-the-time-grid--only-bar-lines)
- [Grid from given beat / downbeat times (beat tracker, model output)](#grid-from-given-beat--downbeat-times-beat-tracker-model-output)

**Look**

- [Light theme / brand colors](#light-theme--brand-colors)
- [Fixed colors per track](#fixed-colors-per-track)
- [Custom palette](#custom-palette)
- [Color notes by velocity / pitch / anything](#color-notes-by-velocity--pitch--anything)
- [DAW-style clip boxes](#daw-style-clip-boxes)
- [One clip per track spanning the whole song](#one-clip-per-track-spanning-the-whole-song)
- [Waveform style](#waveform-style)
- [Rearrange the header parts](#rearrange-the-header-parts)
- [Custom header (e.g. metrics per track)](#custom-header-eg-metrics-per-track)
- [Draw extra things on lanes (annotations, highlights)](#draw-extra-things-on-lanes-annotations-highlights)
- [Replace the stylesheet](#replace-the-stylesheet)
- [Outline the widget that is playing](#outline-the-widget-that-is-playing)

**Behaviour**

- [Results page with many examples (shared engine)](#results-page-with-many-examples-shared-engine)
- [Use your own soundfont / self-host the worklet](#use-your-own-soundfont--self-host-the-worklet)
- [Plain wheel zooms (no modifier)](#plain-wheel-zooms-no-modifier)
- [Keep the playhead centred](#keep-the-playhead-centred)
- [Pin the playhead at a different x (default follow mode)](#pin-the-playhead-at-a-different-x-default-follow-mode)
- [Loop and slow down](#loop-and-slow-down)
- [Practise a passage (A–B loop)](#practise-a-passage-ab-loop)
- [Your own play button, seek bar and clock](#your-own-play-button-seek-bar-and-clock)
- [React to playback (sync your own UI)](#react-to-playback-sync-your-own-ui)
- [Build your own composition (custom layout)](#build-your-own-composition-custom-layout)
- [Headless (no UI)](#headless-no-ui)
- [React / Vue / Svelte](#react--vue--svelte)

## Where to put your code

From the least work to the most; stop at the first that does the job.

1. **Options:** `theme`, `trackColors`, `transport` (which buttons, in which order), and the options of one view in `tracks`,
   `pianoRoll` or `falling`.
2. **Slots for your own code:** any `HTMLElement` in the `transport` items, `tracks.renderHeader` (your own track header),
   `tracks.drawLane` (draw on a lane), `pianoRoll.colorBy` (color of each note), `pianoRoll.tooltip`.
3. **CSS:** classes start with `ml-`, colors are `--ml-*` variables. Lanes, notes, ruler and keyboard are drawn on a canvas:
   only `theme` and the color options reach them. Don't put your own elements inside `ml-` elements, which are rebuilt.
4. **Your own controls:** `transport: false`, and drive `ml.player` from your UI. See
   [Your own play button, seek bar and clock](#your-own-play-button-seek-bar-and-clock).
5. **Your own layout:** put the player and the views together yourself. See
   [Build your own composition](#build-your-own-composition-custom-layout).
6. **No MidiLane UI at all:** only the `Player`. See [Headless](#headless-no-ui).

## Content

### Compare a generated sample against a reference recording

```ts
createMidiLane(el, {
  midi: "outputs/sample_017.mid",
  audio: [{ src: "refs/sample_017.wav", name: "Reference", color: "#9a4b5f" }],
  title: "Sample 017",
});
```

### Generated vs. ground truth, stacked and time-locked

Two widgets, one per MIDI, sharing one `Viewport` (zoom / scroll); seeking either seeks both, and pressing play on the other one switches playback at the
same position (the other playhead keeps moving along).

```ts
const opts = { layout: "pianoroll", pianoRoll: { height: 180, usedPitchesOnly: "drums" } } as const;
const gen = createMidiLane("#gen", { ...opts, midi: url("generated"), title: "Generated" });
const gt = createMidiLane("#gt", { ...opts, midi: url("groundtruth"), title: "Groundtruth", viewport: gen.viewport }); // shared zoom / scroll
syncTime(gen, gt); // shared playhead
linkHighlight(gen, gt); // hover a legend chip: that instrument stands out in both
```

### One lane per MIDI channel (format-0 files, or exact mute per channel)

```ts
createMidiLane(el, { midi, parse: { splitBy: "channel" } });
```

### Rename / recolor / pre-mute tracks

```ts
createMidiLane(el, {
  midi,
  trackOverrides: {
    0: { name: "Melody", color: "#e0a74a" },   // first MIDI lane
    "midi-3": { muted: true },
    "audio-0": { gainDb: -6, pan: -0.3 },
  },
});
```

### Normalise loudness without moving the faders

```ts
createMidiLane(el, {
  midi,
  audio: [{ src: "context.wav", trimDb: -14 }, { src: "drums.wav", trimDb: 3 }],
});
// the faders still start at 0 dB; trimDb is a hidden pre-fader gain (player.setTrimDb to change it)
```

### Name lanes from instrument instead of SMF track name

```ts
parse: { trackName: (info) => info.instrumentName }
```

### Load from your own data (e.g. model output as bytes)

```ts
const bytes: Uint8Array = await model.generate();
ml.load({ midi: bytes, title: "Live sample" });
```

## Layout & size

### Shorter lanes / compact list

```ts
tracks: { laneHeight: 40, showMixer: false, headerWidth: 160 }
// headers adapt to the height: < 64 px drops fader / pan (name over instrument + M/S), < 40 px one line, < 28 px name only
```

### Different height per track type

```ts
tracks: { laneHeight: (t) => (t.kind === "audio" ? 90 : t.kind === "midi" && t.isDrum ? 44 : 64) }
```

### Scroll the track list instead of growing

```ts
tracks: { maxHeight: 400 }
```

### Keep some tracks at the top while scrolling

```ts
tracks: { maxHeight: 400, pinnedTracks: ["audio-0"] } // or (track) => track.kind === "audio"
```

Details: [Pinned tracks](api/tracks-view.md#pinned-tracks).

### Fill the page (or any box with a set height)

```ts
// <div id="app" style="height: 100vh"></div>
createMidiLane("#app", { midi, layout: "tracks+pianoroll", fill: true, resizableDetail: true });
```

The track rows scroll in the room the transport and the piano roll leave.

### Fill a box with a piano roll or falling notes

`pianoroll` and `falling` have no `fill`; they take a height in pixels, and the transport, ruler and track legend come on top
of it. The legend wraps on phones, so measure instead of guessing:

```ts
const box = document.querySelector<HTMLElement>("#app")!; // has a height of its own, e.g. 100dvh
let height = 300;
const ml = createMidiLane(box, { midi, layout: "falling", falling: { height } });

function fit() {
  const next = Math.max(120, box.clientHeight - (ml.root.offsetHeight - height));
  if (next === height) return;
  height = next;
  ml.falling!.update({ height }); // pianoroll: ml.pianoRoll!.setHeight(height)
}
const observer = new ResizeObserver(fit);
observer.observe(box);
observer.observe(ml.root); // the legend changes with the song
```

### Keep the volume faders on phones

Narrow track headers hide volume and pan. This puts the fader on a line with M / S:

```ts
tracks: { narrowHeaderWidth: 0, headerLayout: [["name"], ["mute", "solo", "fader"]] }
```

### Open the piano roll when a track is clicked

```ts
createMidiLane(el, { midi, layout: "tracks+pianoroll", detailOpen: "onSelect", resizableDetail: true });
```

### No headers at all (pure timeline)

```ts
tracks: { headerWidth: 0 }
```

### Toggleable track sidebar (any timeline layout)

```ts
const ml = createMidiLane(el, {
  midi,
  layout: "pianoroll",          // "tracks" / "tracks+pianoroll": the header column; "pianoroll": a track list
  sidebar: true,                // initial state (default: on, off in "pianoroll")
  transport: { items: ["sidebar", "play", "stop", "time", "position", "title", "status", "follow", "fit"] },
});
ml.toggleSidebar();             // or ml.setSidebar(false)
```

### Hide the transport / pick its buttons

```ts
transport: false
transport: ["play", "time", "tempo", "spacer", "zoomOut", "zoomIn", "fit"]
transport: ["play", "time", myCustomButtonElement]
```

### Piano roll height, key size and range

```ts
pianoRoll: { height: 500, noteHeight: 8, keyRange: [36, 96] }   // fixed
pianoRoll: { height: 200, keyRange: "auto", keyPadding: 1 }    // tight fit
pianoRoll: { height: 300 }                                     // keyPadding "auto": pads to fill the height
pianoRoll: { middleCOctave: 3 }                                // C3 = 60 (Ableton/Yamaha)
pianoRoll: { usedPitchesOnly: "drums" }                        // drum tracks: one row per used drum sound, no gaps
```

### Seconds instead of bars

```ts
timeUnit: "seconds"
```

### Hide the time grid / only bar lines

```ts
showGrid: false                 // no grid lines (ruler stays)
showRuler: false                // no ruler
gridDetail: "bar"               // bar lines only ("beat" = bars + beats)
ml.setShowGrid(false);          // at runtime
ml.setShowRuler(false);         // at runtime
ml.updateViews({ gridDetail: "beat", timeUnit: "seconds" });
```

### Grid from given beat / downbeat times (beat tracker, model output)

```ts
// e.g. Python: beats, downbeats = beat_this(audio) → JSON
const { beats, downbeats } = await (await fetch("sample_017.beats.json")).json();
createMidiLane(el, { midi: "sample_017.mid", audio: ["sample_017.wav"], beatGrid: { beats, downbeats } });

// only downbeats, fill 3 beats per bar:
createMidiLane(el, { midi, beatGrid: { downbeats, beatsPerBar: 3 } });

// switch between the given beats and the MIDI tempo map (grid, bar.beat, tempo, metronome together):
ml.setBeatSource("midi");    // tempo map
ml.setBeatSource("beats");   // given beats
// or only the ruler / grid:
ml.updateViews({ timeUnit: "bars" });
```

## Look

### Light theme / brand colors

```ts
theme: "light"
theme: { extends: "dark", accent: "#ff7a59", background: "#0b0f14", radius: 4 }
```

### Fixed colors per track

```ts
trackColors: ["#e06c75", "#61afef", "#98c379", "#c678dd"]      // by track index
trackColors: { Drums: "#6f8fd0", Bass: "#d19a66", "audio-0": "#e5c07b" }  // by name or id
ml.setTrackColor("midi-1", "#ff6b6b");                          // runtime
colorPicker: false                                              // disable click-to-pick in the UI
```

Same instrument family → same color:

```ts
trackColor: (t) => t.kind === "midi" ? (t.isDrum ? "#6f8fd0" : t.program < 8 ? "#e5c07b" : t.program < 40 ? "#d19a66" : undefined) : undefined
```

### Custom palette

```ts
theme: { palette: [{ base: "#3b82f6", light: "#93c5fd" }, { base: "#ef4444", light: "#fca5a5" }] }
// or per-track logic:
trackColor: (t, i) => (t.kind === "audio" ? "#888" : t.name.includes("GT") ? "#22c55e" : undefined)
```

### Color notes by velocity / pitch / anything

```ts
pianoRoll: { colorBy: "velocity" }
pianoRoll: { colorBy: (note, track) => (note.velocity > 100 ? "#ff5d5d" : "#9ab") }
tracks: { velocityOpacity: true }  // in arrangement clips
```

### DAW-style clip boxes

By default (`clipMode: "none"`) notes and waveforms are drawn directly on the lane. To group them into clip boxes with
title bars, split at silences of `clipGapBars` bars:

```ts
tracks: { clipMode: "segments" }
```

### One clip per track spanning the whole song

```ts
tracks: { clipMode: "full", clipLabel: (t) => `${t.name} · ${t.kind === "midi" ? t.notes.length + " notes" : "audio"}` }
```

### Waveform style

```ts
tracks: { waveform: { style: "bars", gain: 0.8 } }
```

All audio tracks share one scale, so a quiet track looks quiet. To let each one fill its row instead:

```ts
tracks: { waveform: { normalize: "track" } }
```

Filled envelope, symmetric about the center line (absolute peak above and below):

```ts
tracks: { waveform: { style: "mirror", symmetric: true } }
```

### Rearrange the header parts

Fader + M / S at the top right, instrument + pan below (same option on `pianoRoll` for its sidebar):

```ts
tracks: { headerLayout: [["name", "fader", "mute", "solo"], ["sub", "pan"]] }
```

`"spacer"` pushes what follows to the right, e.g. `[["name"], ["mute", "solo", "spacer", "fader", "pan"]]`.

Wider volume fader (−80 … +12 dB, linear in dB), in the headers and the piano-roll sidebar:

```ts
tracks: { faderRange: { min: -80, max: 12, curve: 1 } },
pianoRoll: { faderRange: { min: -80, max: 12, curve: 1 } },
```

### Custom header (e.g. metrics per track)

```ts
tracks: {
  renderHeader: (el, { track, color, mixer }) => {
    el.innerHTML = `<div style="border-left:3px solid ${color.base};padding-left:8px">
      <b>${track.name}</b><br><small>${track.kind === "midi" ? track.notes.length + " notes" : "audio"}</small>
    </div>`;
    el.onclick = () => ml.player.setMuted(track.id, !mixer.muted);
  },
}
```

### Draw extra things on lanes (annotations, highlights)

```ts
tracks: {
  drawLane: ({ ctx, viewport, height, track }) => {
    // highlight bars 5-8 (e.g. "generated continuation starts here")
    const tm = ml.player.tempoMap;
    const x0 = viewport.timeToX(tm.barToTime(5)), x1 = viewport.timeToX(tm.barToTime(9));
    ctx.fillStyle = "rgba(255,200,0,0.08)";
    ctx.fillRect(x0, 0, x1 - x0, height);
    return false; // false → default drawing continues on top
  },
}
```

`drawLane` runs for every lane. Draw a text label only in the first: `if (track.id === ml.player.tracks[0]?.id) …`.

### Replace the stylesheet

```ts
import { STYLESHEET } from "midilane";
// call injectStyles(false) before creating anything (or pass injectCSS: false to the first view),
// then ship your own modified copy of STYLESHEET.
```

All DOM classes are prefixed `ml-` (`.ml-header`, `.ml-h-name`, `.ml-fader`, `.ml-chip`, …). Override them with plain CSS:

```css
.my-page .ml-h-name { font-weight: 500; letter-spacing: .01em; }
.my-page .ml-root { border-radius: 0; border: 0; }
```

### Outline the widget that is playing

The widget's root has the class `ml-playing` while its player plays (also while a drag on the timeline holds the
sound). It has no style of its own: use it to show which of several widgets you hear, e.g. with
[`syncTime`](api/several-players.md) or a results page.

```css
.my-page .ml-root { transition: border-color .15s, outline-color .15s; outline: 1px solid transparent; }
.my-page .ml-root.ml-playing { border-color: var(--ml-accent); outline-color: var(--ml-accent); }
```

## Behaviour

### Results page with many examples (shared engine)

```ts
AudioEngine.configureShared({ soundFont: "/GeneralUserGS.sf3", preload: true });
for (const s of samples) {
  createMidiLane(cellFor(s), {
    midi: s.url, title: s.name, layout: "pianoroll",
    transport: ["play", "time", "title"],
    pianoRoll: { height: 140, showLegend: false, keyboardWidth: 32, keyLabels: "none", rulerHeight: 22 },
  });
}
// Starting one pauses the previous automatically.
```

### Use your own soundfont / self-host the worklet

```ts
AudioEngine.configureShared({
  soundFont: "/assets/MyPiano.sf2",
  workletUrl: "/assets/spessasynth_processor.min.js",
});
```

Copy the worklet from `node_modules/midilane/vendor/spessasynth_lib/dist/spessasynth_processor.min.js`, not
from `node_modules/spessasynth_lib/dist`: MidiLane's copy carries fixes the npm one lacks (notes from `notes`
otherwise play up to ~100 ms late against audio tracks; see vendor/README.md).

### Plain wheel zooms (no modifier)

```ts
wheelZoom: "always"
```

### Keep the playhead centred

```ts
follow: "center"
```

### Pin the playhead at a different x (default follow mode)

```ts
follow: "anchor", followAnchor: 0.4   // playhead settles at 40% of the width
```

### Loop and slow down

```ts
const ml = createMidiLane(el, { midi, loop: true });
ml.player.playbackRate = 0.75;
```

### Practise a passage (A–B loop)

```ts
const ml = createMidiLane(el, {
  midi,
  loopRange: { start: 12, end: 16 },                                         // seconds; optional
  transport: { items: ["play", "stop", "time", "spacer", "abLoop"], position: "top" }, // A, B, clear
});
ml.player.on("looprange", ({ range }) => console.log(range));
```

Users can also set it with shift + drag on the ruler or the L key. See [A–B loop](api/widget-use.md#ab-loop).

### Your own play button, seek bar and clock

```ts
import { createMidiLane, formatTime } from "midilane";

const ml = createMidiLane("#roll", { midi: "/song.mid", layout: "pianoroll", transport: false });
const { player } = ml;

playButton.onclick = () => player.toggle();
seekBar.oninput = () => player.seek(Number(seekBar.value) * player.duration); // 0…1
speed.onchange = () => (player.playbackRate = Number(speed.value));

const showPlaying = () => (playButton.textContent = player.playing ? "Pause" : "Play");
for (const event of ["play", "pause", "ended", "load"] as const) player.on(event, showPlaying);
player.on("timeupdate", ({ time }) => {
  seekBar.value = String(player.duration ? time / player.duration : 0);
  clock.textContent = `${formatTime(time)} / ${formatTime(player.duration)}`;
});
player.on("status", ({ status }) => (playButton.ariaBusy = String(status === "loading"))); // soundfont download
```

Volume and mute: `player.setMuted / setSolo / setGainDb / setPan(track.id, value)`. Listen to `"mixer"` to stay in step with
changes made in the views.

### React to playback (sync your own UI)

```ts
ml.player.on("timeupdate", ({ time }) => (myLabel.textContent = time.toFixed(2)));
ml.player.on("ended", () => nextSample());
// selection callback: pass it at creation (MidiLane wraps it to keep the detail pane in sync)
createMidiLane(el, { midi, tracks: { onTrackSelect: (t) => console.log("selected", t?.name) } });
```

### Build your own composition (custom layout)

```ts
import { Player, Viewport, ArrangementView, PianoRollView, TransportBar, resolveTheme, applyThemeVars } from "midilane";

const player = new Player();
const viewport = new Viewport({ follow: "anchor" });
const theme = resolveTheme("dark");
applyThemeVars(rootEl, theme);           // rootEl gets class "ml-root"
rootEl.classList.add("ml-root");

const transport = new TransportBar({ player, viewport, items: ["play", "time", "fit"] });
rootEl.append(transport.el);
new PianoRollView(rootEl, { player, viewport, theme, embedded: true, height: 240 });
new ArrangementView(rootEl, { player, viewport, theme, embedded: true, laneHeight: 40, showMixer: false });
await player.load({ midi: "song.mid" });
```

### Headless (no UI)

```ts
const player = new Player();
await player.load({ midi: "song.mid" });
button.onclick = () => player.toggle();
console.log(player.song?.tracks.map((t) => [t.name, t.notes.length]));
```

### React / Vue / Svelte

Create the widget in a mount effect and `destroy()` it on unmount:

```tsx
import { createMidiLane } from "midilane";
import { useEffect, useRef } from "react";

export function MidiPlayer({ src }: { src: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ml = createMidiLane(host.current!, { midi: src, layout: "pianoroll" });
    return () => ml.destroy();
  }, [src]);
  return <div ref={host} />;
}
```

- **Changes that shouldn't restart playback:** keep `ml` in a ref (not in state) and call `setTheme`, `updateViews`,
  `setTrackColor` or `load` from a second effect.
- **Dependencies:** no options object. Written inline it is new on every render, and the widget is created again each time.
- **Server rendering:** importing is safe, creating is not. In Next.js use a `"use client"` component.
