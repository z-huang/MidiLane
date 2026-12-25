# Falling notes (`FallingNotesView`)

Synthesia style: a horizontal keyboard at the bottom, notes fall from the top and light up the keys they hit.

- In the widget these are the `falling: { … }` options, for the layout `falling`; the view is `ml.falling`.
- On its own: `new FallingNotesView(container, options)`; `player` is then **required**.

Time runs downwards, so there is no horizontal zoom: the fall speed is `lookahead`.

**Mouse:** the wheel scrubs through the song, ⌘/ctrl + wheel changes the fall speed (so do `+` / `-`), clicking a key plays it.
Touch: see [Touch gestures](widget-use.md#touch-gestures).

## Options

| option | type | default | description |
|---|---|---|---|
| `tracks` | `string[] \| (track) => boolean` | all MIDI | Which tracks to show. |
| `hideDrums` | `boolean` | `false` | Leave out drum tracks. |
| `height` | `number` | `440` | Height of notes and keyboard together, in px. The legend and transport come on top. To fill a box: [recipe](../CUSTOMIZATION.md#fill-a-box-with-a-piano-roll-or-falling-notes). |
| `keyboardHeight` | `number \| "auto"` | `"auto"` | Auto = from the white-key width (56–130 px). |
| `lookahead` | `number` (s) | `3` | Seconds of music visible above the keyboard. |
| `keyRange` | `"auto" \| "full" \| [lo, hi]` | `"auto"` | Auto = the notes' range widened to whole octaves C–C (at least 3 octaves); `"full"` = 88 keys (A0–C8). |
| `keyLabels` | `"c" \| "none"` | `"c"` |  |
| `middleCOctave` | `number` | `4` |  |
| `colorBy` | `"track" \| "velocity" \| "pitch" \| (note, track) => string` | `"track"` | What the note color shows. A function returns a CSS color for each note. |
| `velocityOpacity` | `boolean` | `false` | Quieter notes are more transparent. |
| `noteRadius` | `number` | `4` | Corner radius of notes (px). |
| `noteOutline` | `boolean` | `true` | Draw an outline around notes. |
| `highlightActive` | `boolean` | `true` | Light up keys of sounding notes. |
| `hitGlow` | `boolean` | `true` | Glow where notes land. |
| `showLegend` | `boolean \| "auto"` | `"auto"` | Auto = when ≥2 tracks. Click = mute, alt-click = solo. |
| `dimInaudible` | `boolean` | `true` | Fade tracks that are muted or not soloed. |
| `previewOnKeyClick` | `boolean` | `true` | Click a key to hear it with the first shown track's instrument; it lights up in that track's color (touch: on tap, so swipes still scroll). |
| `oneFingerScrub` | `boolean` | `false` | Touch: one finger dragging on the note area scrubs (the page can't be scrolled over it). Default: one finger scrolls the page, two fingers scrub. Pinch always changes the fall speed. |

Plus the [options all views share](view-options.md), with these differences:

- `showGrid` / `gridDetail` draw horizontal bar and beat lines that fall with the notes; `showRuler: false` hides their bar
  numbers.
- **Ignored:** `viewport` zoom and scroll, `follow`, `followAnchor`, `clickToSeek`, `showPlayhead`, `rulerHeight`. The edge of
  the keyboard is the playhead.

## Methods

`zoom(factor)` (fall speed; >1 = fewer seconds visible), `setTracks(sel)`, `update(partialOptions)`, `setTheme`, `invalidate`, `destroy`.
