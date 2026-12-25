# Options all views share

For [track rows](tracks-view.md), the [piano roll](piano-roll.md) and [falling notes](falling-notes.md). In the widget set
them [at the top level](widget.md#options) (all views) or in `tracks` / `pianoRoll` / `falling` (one view). In the types they
are `BaseViewOptions`.

| option | default | description |
|---|---|---|
| `theme` | `"dark"` |  |
| `trackColor` | palette |  |
| `trackColors` | – | Static colors: array by position at load (see [Track colors](#track-colors)) or map by id / name. |
| `colorPicker` | `true` | Clickable color strip (arrangement) / legend dot (piano roll). Opens an in-page popover at the click; `"native"` for the browser picker. |
| `timeUnit` | `"auto"` | `"bars" \| "beats" \| "seconds" \| "auto"`. |
| `showGrid` | `true` | Draw the time grid. |
| `gridDetail` | `"sub"` | `"bar" \| "beat" \| "sub"`: finest level drawn. |
| `gridSubdivision` | `4` | Max grid lines per beat (density adapts to zoom). |
| `showRuler` | `true` | Show the time ruler (toggle at runtime with `update({ showRuler })`). |
| `rulerHeight` | `34` | Ignored by `FallingNotesView` (no ruler row). |
| `showPlayhead` | `true` | Ignored by `FallingNotesView` (the keyboard edge is the playhead). |
| `clickToSeek` | `true` | Click the ruler or the lanes / note grid to seek; with a mouse or pen, dragging on either scrubs (touch: dragging the ruler scrubs, dragging lanes pans). Ignored by `FallingNotesView`. |
| `loopDrag` | `true` | Shift + drag on the ruler sets the [A–B loop](widget-use.md#ab-loop). `false`: the loop is only shown. Ignored by `FallingNotesView` (no ruler). |
| `wheelZoom` | `"modifier"` |  |
| `touchGestures` | `true` | See [Touch gestures](widget-use.md#touch-gestures). |
| `noteAnimation` | `450` | Pop-in duration (ms) for notes added with `appendNotes`. 0 = off. |
| `trackAnimation` | `320` | Animation (ms) when a track is added or removed at runtime: arrangement height eases (a new row fades in); piano roll / falling: a new legend chip fades in and the legend height eases. 0 = instant. |

Only for views you create yourself:

| option | default | description |
|---|---|---|
| `player` | **required** |  |
| `viewport` | new | Pass one `Viewport` to several views to sync zoom/scroll. |
| `follow` | `"anchor"` | Used only when the view creates its own viewport. Ignored by `FallingNotesView`. |
| `followAnchor` | `0.25` | Same condition. Ignored by `FallingNotesView`. |
| `embedded` | `false` | Skip the themed `.ml-root` wrapper (when nesting in your own root). |
| `injectCSS` | `true` | `false` = ship your own CSS (see `STYLESHEET`). |
| `className` | – |  |

## Track colors

Resolution order, first match wins:

1. `trackColor(track, index, theme)` function, if it returns a value.
2. `track.color`: set by `trackOverrides`, `AudioSource.color`, `setTrackColor()` or the UI color picker.
3. `trackColors`: map key = track id, then track name; or array index = the track's position when loaded (MIDI lanes first, then audio; tracks added at runtime take the next entries).
4. `theme.palette[slot % length]`, `slot` counted the same way.

Array and palette colours are fixed when a track is loaded or created: adding, moving or removing other tracks doesn't change them.

Every color is a CSS string or `{ base, light }` (`base` = clip header / strip, `light` = notes / waveform).
A string is expanded automatically (lighter variant on dark themes).

```ts
trackColors: ["#e06c75", "#61afef", "#98c379"]                // by index
trackColors: { Drums: "#6f8fd0", "audio-0": "#f2b892" }       // by name / id
trackColors: { Lead: { base: "#7a3b5e", light: "#ffb3d9" } }  // explicit pair
ml.setTrackColor("midi-2", "#ffcc00");
```
