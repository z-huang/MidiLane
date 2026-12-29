# MidiLane

[![npm](https://img.shields.io/npm/v/midilane)](https://www.npmjs.com/package/midilane)
[![VS Code Marketplace](https://vsmarketplacebadges.dev/version-short/zionhuang.midilane.svg?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=zionhuang.midilane)
[![Open VSX](https://img.shields.io/open-vsx/v/zionhuang/midilane?label=Open%20VSX)](https://open-vsx.org/extension/zionhuang/midilane)
[![PyPI](https://img.shields.io/pypi/v/gradio-midilane?label=PyPI)](https://pypi.org/project/gradio-midilane/)
[![License: MIT](https://img.shields.io/github/license/z-huang/MidiLane)](LICENSE)

**Open a MIDI file, see every track, and hear it with real instruments.**

MidiLane is a MIDI player that looks like a DAW. It plays the file with a SoundFont synth and shows the notes as
tracks and a piano roll. You can mute, solo and mix each track while it plays. Use it to listen to a MIDI file, check
what a music model generated, or show results on a demo page.

It runs in four places:

| Where | What you get | Install |
|---|---|---|
| 🌐 **[Web](#web)** | A player on your own page, with one line of code | `npm install midilane`, or [load it from a CDN](#web) |
| 🧩 **[VS Code](#vs-code)** | Click a MIDI file to open and play it | [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=zionhuang.midilane) or [Open VSX](https://open-vsx.org/extension/zionhuang/midilane) |
| 🐍 **[Gradio](#gradio)** | A component for Python demos of music models | `pip install gradio_midilane` |
| 🖥️ **[Mac](#mac)** | A native app, with previews in Finder | [Download the `.dmg`](https://github.com/z-huang/MidiLane/releases?q=macos) (macOS 14+, see [first launch](#mac)) |

**[▶ Try it in your browser](https://z-huang.github.io/MidiLane/)**

![Five MIDI tracks and two audio tracks with waveforms, each with mute, solo, volume and pan](docs/images/tracks.png)

## What it does

Everywhere:

- 🎹 **Plays right away.** Notes are synthesized live ([SpessaSynth](https://github.com/spessasus/spessasynth_lib)) with a General MIDI soundfont, or one of your own.
- 🎚️ **Mixes.** Mute, solo, volume and pan on every track, while it plays.
- 🎼 **Shows the notes.** See all tracks at once, and open a piano roll for the one you pick. The web and Mac versions also have falling notes (Synthesia style).
- 🌗 **Dark and light.** VS Code and the Mac app follow your theme; on the web you choose.

## Web

The web version is a TypeScript library, and it does the most:

- 🌊 **MIDI and audio together.** Add WAV, MP3, FLAC, Ogg or M4A tracks next to the MIDI, with waveforms. They start playing while they are still downloading.
- 📄 **Many players on one page.** Put 50 examples in a results table. They share one audio engine, and starting one pauses the others.
- 🔴 **Live generation.** Stream notes and audio in as your model produces them, and watch the tracks grow.
- 🥁 **Your own beat grid.** Bars follow the MIDI tempo, or the beat and downbeat times you give it.
- 💾 **Export.** Download the mix as WAV, MP3 or Opus, or download the MIDI file.
- 🎨 **Make it yours.** Four layouts, themes, track colors, about 90 options. Works with touch and the keyboard.

**In a project with a bundler** (Vite, webpack, …):

```bash
npm install midilane
```

```ts
import { createMidiLane } from "midilane";

createMidiLane("#app", { midi: "song.mid" });
```

**On a plain HTML page:** the package includes `dist/standalone/`, with every dependency bundled. Import it from a CDN
that serves npm packages (jsDelivr, unpkg); no install, no build step. The call is the same:

```html
<div id="app" style="height: 400px"></div>
<script type="module">
  import { createMidiLane } from "https://cdn.jsdelivr.net/npm/midilane@0.4.3/dist/standalone/midilane.standalone.js";
  createMidiLane("#app", { midi: "song.mid" });
</script>
```

**With a coding agent** (Claude Code, Codex, Cursor, …): install the skill, then say what you want.

```bash
npx skills add z-huang/MidiLane
```

> Make a page where I can drop a MIDI file and see falling notes, with a big play button and a speed slider.

The skill teaches the agent which layout and options to use, how to build your own UI on the player, and what to check.
To install it by hand, copy [skills/midilane](skills/midilane) into your agent's skills folder (Claude Code:
`.claude/skills/`).

**Try it locally:** run `npm run dev` and open http://localhost:5173 for every layout, or `/playground.html` to drop in
your own files and change options live.

## VS Code

Click a `.mid` file and it opens as tracks, with a piano roll for the track you pick. It works offline and reloads when
the file changes on disk.

![A MIDI file open in VS Code: five tracks with mute, solo, volume and pan, and a piano roll below](docs/images/vscode-extension-dark.png)

Install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=zionhuang.midilane) or
[Open VSX](https://open-vsx.org/extension/zionhuang/midilane), or build it from this repo:

```bash
cd vscode-extension
npm install
npm run package -- -o midilane.vsix
code --install-extension midilane.vsix
```

Settings and details: [vscode-extension/README.md](vscode-extension/README.md).

## Gradio

Return a MIDI file, notes or audio from your Python function, and people can play it, mix it and see the notes. It can
also take a MIDI upload as input.

```python
from gradio_midilane import MidiLane

midi = MidiLane(label="Result")
button.click(generate, prompt, midi)  # generate() returns "output.mid"
```

Install, parameters and value formats: [gradio-component/README.md](gradio-component/README.md).

## Mac

A native app (Swift and AppKit, no WebView) for opening and playing MIDI files. It has the same tracks, piano roll and
falling notes, and a Swift port of the same synth, so it sounds like the web version. In Finder, press space on a MIDI
file to preview and play it. It plays MIDI only, not audio tracks.

![The macOS app playing a MIDI file: tracks with mute, solo, volume and pan, and the Keys track's piano roll below](docs/images/macos-app-light.png)

It needs macOS 14 or later. Download the `.dmg` from [Releases](https://github.com/z-huang/MidiLane/releases?q=macos)
and drag MidiLane to Applications. The app isn't notarized by Apple, so macOS blocks it the first time: open it once,
then go to System Settings → Privacy & Security and click **Open Anyway**.

Or build it from this repo with Xcode:

```bash
brew install xcodegen ffmpeg
cd macos
xcodegen generate
open MidiLane.xcodeproj
```

Shortcuts and details: [macos/README.md](macos/README.md).

## Docs

- [API](docs/API.md): every option and method, one page per topic
- [Customization](docs/CUSTOMIZATION.md): recipes such as "color notes by velocity" or "a results page"
- [Troubleshooting](docs/TROUBLESHOOTING.md): no sound, slow first play, options without effect
- [Theming](docs/THEMING.md): colors, palettes, CSS variables

## Credits

Inspired by [midi-realplayer](https://github.com/vaclisinc/midi-realplayer), a MIDI player web component for music
research demo pages.

Built on [SpessaSynth](https://github.com/spessasus/spessasynth_lib) (synth) and
[GeneralUser GS](https://schristiancollins.com/generaluser.php) (default soundfont).

## License

[MIT](LICENSE). Third-party code and the default soundfont keep their own licenses: see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
