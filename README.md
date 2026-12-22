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
- 🧩 **VS Code extension.** Open `.mid` files right in VS Code and play them, with the same tracks and piano roll. See [below](#vs-code-extension).
- 🖥️ **macOS app.** A native MIDI player for the Mac, with Quick Look previews in Finder. See [below](#macos-app).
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
  import { createMidiLane } from "https://cdn.jsdelivr.net/npm/midilane@0.3.0/dist/standalone/midilane.standalone.js";
  createMidiLane("#app", { midi: "song.mid" });
</script>
```

**Try it locally:** run `npm run dev` and open http://localhost:5173 for every layout, or `/playground.html` to drop in
your own files and change options live.

## VS Code extension

MidiLane also comes as a VS Code extension for opening MIDI files, with the interface adapted to the editor.

Install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=zionhuang.midilane) or
[Open VSX](https://open-vsx.org/extension/zionhuang/midilane), or build it from this repo:

```bash
cd vscode-extension
npm install
npm run package -- -o midilane.vsix
code --install-extension midilane.vsix
```

Settings and details: [vscode-extension/README.md](vscode-extension/README.md).

## macOS app

MidiLane is also a native Mac app (Swift and AppKit, no WebView) for opening and playing MIDI files. It has the same
tracks, piano roll and falling notes, and a Swift port of the same synth, so it sounds like the web version. In Finder,
press space on a MIDI file to preview and play it. It plays MIDI only, not audio tracks.

![The macOS app playing a MIDI file: tracks with mute, solo, volume and pan, and a piano roll of the whole song below](docs/images/macos-app.png)

It needs macOS 14 or later. Download the `.dmg` from [Releases](https://github.com/z-huang/MidiLane/releases) (look
for "macOS app") and drag MidiLane to Applications. The app isn't notarized by Apple, so macOS blocks it the first
time: open it once, then go to System Settings → Privacy & Security and click **Open Anyway**.

Or build it from this repo with Xcode:

```bash
brew install xcodegen ffmpeg
cd macos
xcodegen generate
open MidiLane.xcodeproj
```

Shortcuts and details: [macos/README.md](macos/README.md).

## Docs

- [API](docs/API.md): every option and its default
- [Customization](docs/CUSTOMIZATION.md): recipes such as "color notes by velocity" or "a results page"
- [Theming](docs/THEMING.md): colors, palettes, CSS variables

## Credits

Inspired by [midi-realplayer](https://github.com/vaclisinc/midi-realplayer), a MIDI player web component for music
research demo pages.

Built on [SpessaSynth](https://github.com/spessasus/spessasynth_lib) (synth) and
[GeneralUser GS](https://schristiancollins.com/generaluser.php) (default soundfont).

## License

[MIT](LICENSE). Third-party code and the default soundfont keep their own licenses: see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
