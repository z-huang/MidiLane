# Troubleshooting

Problems by what you see. To notice them in your own page, put `"status"` in the `transport` items: it shows loading progress
and errors, and the `tracks` layouts leave it out by default. In code: `onError`, `player.on("status", …)`.

## No sound

| What you see | Why, and what to do |
|---|---|
| Nothing plays when the page opens | Browsers allow sound only after a click or key press. Have a play button; don't start on load. |
| Works on `localhost`, but not from a phone at `http://192.168.…` | MIDI needs [HTTPS or `localhost`](api/engine.md#https). Deploy to an HTTPS host or use an HTTPS tunnel. |
| The first play waits, the time stands still | The soundfont (about 8 MB) is loading. See [below](#a-slow-first-play). |
| Blocked by the Content Security Policy, or offline | [Host the soundfont and the worklet yourself](api/engine.md#hosting-the-files-yourself). |
| `configureShared()` has no effect | Call it [once, before the first widget or player](api/engine.md). A second call replaces the options of the first. |

### A slow first play

```ts
AudioEngine.configureShared({ preload: true }); // before the first widget: download when the page opens
createMidiLane(el, { midi, transport: { items: ["play", "stop", "time", "status", "spacer", "zoomToggle"], position: "top" } });
```

After the first visit the soundfont comes from the browser's cache. For a progress bar of your own: `player.on("soundfont", …)`.

## Files don't load

| What you see | Why, and what to do |
|---|---|
| The page was opened as `file://` | Browsers don't let such pages fetch files. Serve the folder: `npx vite` or `python3 -m http.server`. |
| Files from another domain fail | That server must allow your page with CORS headers. |
| Audio starts only after the whole file is in | The server must answer `Range` requests for [loading while playing](api/audio.md#progressive-loading). |

## It looks wrong

| What you see | Why, and what to do |
|---|---|
| An option does nothing | A misspelled option, or one that [the layout ignores](api/widget.md#options-by-layout), gives no warning. TypeScript finds the misspelled ones. |
| `ml.updateViews()` does nothing | It takes only the options all views share. Otherwise: `ml.arrangement`, `ml.pianoRoll` or `ml.falling`, then `.update(…)`. |
| Buttons are in a "⋯" menu | The corner above the track headers is narrow. Use `transport: { items, position: "top" }`. |
| No volume faders on phones | [Keep the volume faders on phones](CUSTOMIZATION.md#keep-the-volume-faders-on-phones). |
| `fill: true` does nothing | It needs a container with a height, and a `tracks` layout. Others: [fill a box](CUSTOMIZATION.md#fill-a-box-with-a-piano-roll-or-falling-notes). |
| An audio track isn't drawn | Only the two `tracks` layouts draw audio. The others play it. |
| CSS doesn't change notes or lanes | They are drawn on a canvas. Use the [theme](THEMING.md) and the color options. |
| The theme stays dark on a light system | It doesn't follow the system by itself. Set `theme: "light"` or call `ml.setTheme(…)`. |
| Your element inside the widget disappears | The widget rebuilds its own elements. Use its [slots](CUSTOMIZATION.md#where-to-put-your-code). |

## It behaves oddly

| What you see | Why, and what to do |
|---|---|
| Audio changes pitch at another `playbackRate` | Audio tracks are resampled. MIDI tracks keep their pitch. |
| Every player on the page reacts to a key | `keyboardShortcuts: "document"` is for pages with one player. The default is the focused widget. |
| Playback restarts when a React component renders | The effect creates the widget again. See [React / Vue / Svelte](CUSTOMIZATION.md#react--vue--svelte). |
| The wrong track after `removeTrack()` | Ids have gaps then. Look tracks up by `id`, not by index. |
