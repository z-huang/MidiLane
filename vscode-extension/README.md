# MidiLane for VS Code

Open `.mid` / `.midi` / `.kar` / `.rmi` files in VS Code and play them: one row per track, a piano roll for the
track you pick, and realtime SoundFont playback that works offline.

![A MIDI file open in VS Code with a dark theme: five tracks with mute, solo, volume and pan, and the Keys track's piano roll below](https://raw.githubusercontent.com/z-huang/MidiLane/master/docs/images/vscode-extension-dark.png)

It follows your VS Code theme, light or dark:

![The same file with a light theme](https://raw.githubusercontent.com/z-huang/MidiLane/master/docs/images/vscode-extension-light.png)

## Features

- **Track rows** with mute, solo, volume (with a level meter) and pan
- **Piano roll**: click a track to open its notes below; drag the top edge to resize it, click the track again or press
  E / Esc to close it
- **Plays offline** with the bundled GeneralUser GS soundfont, or your own SF2 / SF3 / DLS (`midilane.soundFont`)
- **Your own top bar**: right-click it → **Customize Top Bar…** and drag items into, along and out of it (also in the
  editor's `…` menu and the command palette). The song title, A–B loop, back to start and track sidebar can be added
- **Follows your VS Code theme** and reloads when the file changes on disk

MIDI files open in MidiLane automatically. To see the raw bytes instead, use **Reopen Editor With…** from the
editor's `…` menu.

## Keyboard

| key | |
|---|---|
| Space | play / pause |
| F | follow the playhead |
| Z | zoom in at the playhead / whole song |
| L | A–B loop at the playhead: set the start, set the end, clear |
| E or Esc | close the piano roll |

Hover a button to see its shortcut.

## Settings

| setting | default | |
|---|---|---|
| `midilane.theme` | `auto` | `auto` follows the VS Code theme; `dark` or `light` |
| `midilane.clipMode` | `none` | clip boxes in the track rows: `segments` (split at 2+ bars of silence), `single` (first to last note), `full` (whole song) or `none` (no boxes) |
| `midilane.topBar` | play, stop, time, position, tempo, space, metronome, follow, zoom | what the top bar shows, from left to right; **Customize Top Bar…** sets it by dragging |
| `midilane.soundFont` | bundled | SF2 / SF3 / DLS file: absolute path, workspace-relative path or https URL |

## About

Built on [MidiLane](https://github.com/z-huang/MidiLane), a TypeScript library for MIDI playback with arrangement and
piano-roll views; synthesis by [SpessaSynth](https://github.com/spessasus/spessasynth_lib). Source, issues and build
instructions: [github.com/z-huang/MidiLane](https://github.com/z-huang/MidiLane/tree/master/vscode-extension).
Third-party licenses are in `THIRD-PARTY-NOTICES.txt` inside the extension.
