# Theming

A theme is a flat object of tokens (`Theme` in `src/ui/theme.ts`). Pass a preset name, or a partial object that
extends a preset:

```ts
theme: "dark"                                   // default
theme: "light"
theme: { extends: "light", accent: "#d9480f" }
theme: { radius: 2, font: "IBM Plex Sans, sans-serif", fontSize: 12 }
```

Change it at runtime with `ml.setTheme(...)` (or `view.setTheme(...)`).

## Tokens

| token | used for |
|---|---|
| `background` | Outer background. |
| `panel` | Headers column, ruler, transport, legend. |
| `lane` | Timeline background, piano-roll white-key rows. |
| `laneAlt` | Piano-roll black-key rows. |
| `selected` | Selected header, active segmented button. The presets use a neutral step from `panel` (9% toward `text`). Lit legend chips and active transport toggles are tinted with `accent` instead. |
| `hover` | Hover background of buttons, toggles, menu items (an overlay: use alpha). |
| `control` | Resting fill of the play button, faders, pan, legend chips (an overlay: use alpha). |
| `border` | Separators. |
| `text`, `textDim` | Primary / secondary text. |
| `accent` | Active toggles (follow, loop), the A–B loop, key click flash. |
| `gridBar`, `gridBeat`, `gridSub` | Grid line colors (use alpha). |
| `playhead` | Playhead line + marker. |
| `rulerText` | Ruler numbers. |
| `keyWhite`, `keyBlack` | Piano keyboard. |
| `keyActive` | A clicked piano key when no track is shown; otherwise it lights up in the track's color. |
| `knob` | Volume fader knob (dark preset: a mid grey, so it doesn't outshine the track names; light: white). |
| `mute`, `solo` | M / S "on" colors. |
| `danger` | Error text in the transport status. |
| `meterLow`, `meterMid`, `meterHigh` | Level meter colors: below -12 dB, -12 to 0 dB, over 0 dB (and the clip mark). |
| `tooltip`, `tooltipText` | Note tooltip background / text. |
| `font`, `fontSize` | Typography (px). Every text size is one of three steps: small (×0.9), `fontSize`, large (×1.08), see `FONT_SCALE` / `fontPx(theme, "sm" \| "md" \| "lg")`. |
| `radius` | Clip/button corner radius (px). Two steps derive from it: small (×⅔: M/S, faders, swatches) and large (×2: the widget frame, popovers). |
| `clipTint` | How much track color tints the clip body (0–1). |
| `mutedOpacity` | Opacity for inaudible tracks' content. |
| `palette` | `TrackColor[]` cycled across tracks. Dark: `DEFAULT_PALETTE` (darker strip, lighter notes). Light: `LIGHT_PALETTE` (same hue order, one color per track, ≥ 3:1 on the lane). |

## Track colors

Per-track colors don't need a theme change: use `trackColors` (array or map by id / name), `trackColor` (function),
`trackOverrides[...].color`, `setTrackColor()` or the click-to-pick color strip. Precedence is described in
[Track colors](api/view-options.md#track-colors). `palette` is the fallback.

`TrackColor = { base, light }`: `base` paints the clip title bar and header strip, `light` paints notes and waveforms.
A plain string (from `trackColor`, `AudioSource.color` or `trackOverrides`) is expanded automatically: on dark
themes `light` is a 45 % mix toward white.

```ts
trackColor: (track, index, theme) => (track.kind === "midi" && track.isDrum ? "#6f8fd0" : undefined)
```

## CSS variables

Each token (except `palette`) is written to the root element as `--ml-<kebab-name>`, e.g. `--ml-panel`,
`--ml-text-dim`, `--ml-radius`. The DOM parts (headers, transport, legend, tooltips) read these variables,
so you can also restyle them with CSS:

```css
#my-widget .ml-root { --ml-panel: #101418; --ml-radius: 3px; }
```

The scale steps are derived variables: `--ml-radius-sm`, `--ml-radius-lg`, `--ml-font-size-sm`, `--ml-font-size-lg`
(computed from `--ml-radius` / `--ml-font-size`, so overriding the base moves the whole scale).

Piano-key label colors are mixed from `keyWhite` / `keyBlack`, so a custom keyboard keeps readable labels.

Canvas-drawn parts (lanes, notes, ruler, keyboard) read the JS theme, so change those through `theme`.
