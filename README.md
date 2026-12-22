# MidiLane

[![npm](https://img.shields.io/npm/v/midilane)](https://www.npmjs.com/package/midilane)
[![VS Code Marketplace](https://vsmarketplacebadges.dev/version-short/zionhuang.midilane.svg?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=zionhuang.midilane)
[![Open VSX](https://img.shields.io/open-vsx/v/zionhuang/midilane?label=Open%20VSX)](https://open-vsx.org/extension/zionhuang/midilane)
[![License: MIT](https://img.shields.io/github/license/z-huang/MidiLane)](LICENSE)

**Drop a MIDI file on a web page and get a DAW-style player, in one line.**

MidiLane plays MIDI in the browser with a real SoundFont synth and shows it as tracks, a piano roll or falling
notes. Add your audio stems and they play in sync, with waveforms. It was made for showing model-generated music
(demo pages, papers, experiment results) without spending a day on UI.

**[▶ Live demo](https://z-huang.github.io/MidiLane/)**

![Five MIDI tracks and two audio tracks with waveforms, each with mute, solo, volume and pan](docs/images/tracks.png)

```ts
import { createMidiLane } from "midilane";

createMidiLane("#app", { midi: "song.mid" });
```

That's the whole setup. Soundfont, transport, zoom, mixer and theme all come with good defaults.

## What you get

- 🎹 **Hear it right away.** MIDI is synthesized live in the browser ([SpessaSynth](https://github.com/spessasus/spessasynth_lib), SF2/SF3/DLS). A General MIDI soundfont loads by default, or you can bring your own.
- 🎚️ **A real mixer.** Mute, solo, volume and pan on every track, while it plays.
- 🌊 **MIDI and audio together.** Add WAV, MP3, FLAC, Ogg or M4A tracks next to the MIDI. They start playing while they are still downloading.
- 🎼 **Four layouts.** Pick `tracks`, `pianoroll`, `tracks+pianoroll` or `falling` (Synthesia style).
- 📄 **Many players on one page.** Put 50 examples in a results table. They share one audio engine, and starting one pauses the others.
- 🔴 **Live generation.** Stream notes and audio in as your model produces them, and watch the tracks grow.
- 🥁 **Your own beat grid.** Bars follow the MIDI tempo, or the beat and downbeat times you give it.
- 💾 **Export.** Download the mix as WAV, MP3 or Opus, or download the MIDI file.
- 🧩 **VS Code extension.** Open `.mid` files right in VS Code (or Cursor) and play them, with the same tracks and piano roll. See [below](#vs-code-extension).
- 🎨 **Make it yours.** Dark and light themes, track colors, about 90 options. Works with touch and the keyboard.

## Use it

**In a project with a bundler** (Vite, webpack, …): install it, then use the code above as is.

```bash
npm install midilane
```

**On a plain HTML page:** the package includes `dist/standalone/`, with every dependency bundled. Import it from a CDN
that serves npm packages (jsDelivr, unpkg); no install, no build step. The call is the same:

```html
<div id="app" style="height: 400px"></div>
<script type="module">
  import { createMidiLane } from "https://cdn.jsdelivr.net/npm/midilane@0.2.0/dist/standalone/midilane.standalone.js";
  createMidiLane("#app", { midi: "song.mid" });
</script>
```

Pin an exact version as above: the CDN caches it for a year and it never changes under you (`midilane@0.2` follows
patch releases, cached for a week). The few chunks it loads on demand (the synthesizer, the MP3 encoder) come from the
same folder on the CDN.

To host it yourself instead, copy that folder (from `node_modules/midilane/dist/standalone`) next to your page and
import `./midilane/midilane.standalone.js`.

**Try it locally:** run `npm run dev` and open http://localhost:5173 for every layout, or `/playground.html` to drop in
your own files and change options live.

## VS Code extension

[`vscode-extension/`](vscode-extension) opens `.mid` / `.midi` / `.kar` / `.rmi` files in VS Code (and editors built on it,
such as Cursor) as a MidiLane player:

- Track rows with mute, solo, volume (with a level meter) and pan; click a track to open its piano roll below,
  GarageBand style, and drag its top edge to resize it
- Plays offline with the bundled GeneralUser GS soundfont, or your own (`midilane.soundFont`)
- Follows the VS Code theme and reloads when the file changes on disk
- Keyboard: Space play / pause, F follow the playhead, Z zoom in / whole song, E or Esc piano roll; hover a button for its shortcut

Install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=zionhuang.midilane) or
[Open VSX](https://open-vsx.org/extension/zionhuang/midilane) (Cursor and other editors), or search for "MidiLane" in the
Extensions view. To build it from this repo instead (VS Code: `code`, Cursor: `cursor`):

```bash
cd vscode-extension
npm install
npm run package -- -o midilane.vsix
code --install-extension midilane.vsix
```

Settings and details: [vscode-extension/README.md](vscode-extension/README.md).


## Docs

- [API](docs/API.md): every option and its default
- [Customization](docs/CUSTOMIZATION.md): recipes such as "color notes by velocity" or "a results page"
- [Theming](docs/THEMING.md): colors, palettes, CSS variables

License: MIT. Bundled third-party code (SpessaSynth, lamejs, …) keeps its own license: see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). The default soundfont, GeneralUser GS, is loaded from a CDN (the VS Code
extension bundles it) and has its own permissive license, also in that file.

## Credits

Inspired by [midi-realplayer](https://github.com/vaclisinc/midi-realplayer), a MIDI player web component for music
research demo pages.

Built on [SpessaSynth](https://github.com/spessasus/spessasynth_lib) (synth) and
[GeneralUser GS](https://schristiancollins.com/generaluser.php) (default soundfont).
