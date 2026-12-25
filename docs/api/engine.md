# AudioEngine

One AudioContext + SpessaSynth `WorkletSynthesizer` + soundfont + `Sequencer`. It is shared by every `Player` unless you pass your own.

```ts
AudioEngine.configureShared({ preload: true, soundFont: "/sf/MyBank.sf2" });
```

| option | default | description |
|---|---|---|
| `soundFont` | GeneralUser GS from jsDelivr | URL or bytes of an `.sf2` / `.sf3` file. |
| `preload` | `false` | Download the soundfont right away instead of on the first play. |
| `soundFontCache` | `true` | Keep a soundfont from a URL across visits. See [The soundfont cache](#the-soundfont-cache). |
| `masterGain` | `1` | Output volume (linear). |
| `workletUrl` | bundled | URL of the synth's worklet script. See [Hosting the files yourself](#hosting-the-files-yourself). |
| `audioContext` | new | Use your own `AudioContext`. |
| `synthConfig` | – | Passed to SpessaSynth's `WorkletSynthesizer`. |
| `ignoreSilentSwitch` | `true` | iOS: play even when the silent switch is on, like a video player. Safari mutes Web Audio otherwise. |
| `repairClock` | `true` | Work around a Chromium bug that halves the playback speed. See [`repairClock`](#repairclock). |

`configureShared` goes **before the first widget or player, and once**: a second call replaces the options of the first,
and after the engine started it is ignored with a warning.

| member | description |
|---|---|
| `AudioEngine.shared()` | The global engine. |
| `AudioEngine.configureShared(opts)` | Replace the global engine's options (before first use). |
| `init(): Promise<void>` | Initialise everything: AudioContext, synthesizer, soundfont (done automatically by `play()` when there is MIDI). |
| `initAudio(): Promise<void>` | Only the AudioContext and `output`, no synthesizer or soundfont. Call it from a user gesture if you start playback yourself. |
| `audioReady` | True once the AudioContext exists. |
| `status` | `"idle" \| "loading" \| "ready" \| "error"`; plus a `status` event. |
| `context`, `synth`, `sequencer`, `output` | Raw SpessaSynth / Web Audio objects after init (`output` is a GainNode before the destination, good for analysers). After `initAudio()` only `context` and `output` are set. |
| `prefetchSoundFont()` | Start downloading early. |
| `channelLevel(ch) → number[]` | `[left, right]` sample peak of a synth channel over the last ~20 ms (dry, after channel gain / pan). Measured in the bundled worklet (patch 0002), turned on by the first call; `[0, 0]` before the synth exists or with a custom `workletUrl` (`canMeterChannels`). |
| `masterLevel() → number[]` | Sample peak per output channel (linear) over the last ~20 ms, after `masterGain`; `[0, 0]` before the AudioContext exists. `Player.getLevel()` uses it. |
| `soundFontProgress` | `{ loaded, total, done } \| null`: latest soundfont download progress in bytes (`total` is `null` without a Content-Length), also during `preload`. There is a `soundfont` event too, and the transport's `"status"` item shows it. |
| `destroy()` |  |

A player with **audio tracks only** uses `initAudio()`, so it doesn't wait for the soundfont or download it. If MIDI is
added while it plays, `init()` runs in the background and the notes join in.

`DEFAULT_SOUNDFONT_URL` and `DEFAULT_SOUNDFONT_CACHE` are exported. `loadBinary(src, { cache: "name" })` caches other downloads the same way.

## HTTPS

MIDI playback needs an `AudioWorklet`, which browsers offer only on HTTPS pages and on `localhost`. On a plain `http:` page,
such as `http://192.168.…` opened on a phone, the notes show but playback fails with an error. Audio-only players work.

## Hosting the files yourself

By default the soundfont (about 8 MB) comes from jsDelivr, and the worklet is bundled and started from a `blob:` URL. For
offline use, or a Content Security Policy that blocks these:

```ts
AudioEngine.configureShared({
  soundFont: "/assets/GeneralUserGS.sf3",                  // any .sf2 / .sf3; the default is at DEFAULT_SOUNDFONT_URL
  workletUrl: "/assets/spessasynth_processor.min.js",
});
```

Copy the worklet from `node_modules/midilane/vendor/spessasynth_lib/dist/`, not from `spessasynth_lib`: MidiLane's copy has
fixes that the npm one lacks. With a custom `workletUrl` MIDI lanes have no [level meters](player.md#levels).

## The soundfont cache

A soundfont loaded from a URL is kept in Cache Storage (`caches`), so later visits load it without the network. This holds
whatever `Cache-Control` the server sends, and even after the browser's HTTP cache dropped the file, which it does readily
with several MB.

| `soundFontCache` | |
|---|---|
| `true` (default) | use the cache `DEFAULT_SOUNDFONT_CACHE` (`"midilane-soundfont"`) |
| a string | use a cache of that name |
| `false` | download every time (HTTP cache only) |

- Entries are keyed by URL and never checked again: a soundfont whose content changes needs a new URL, such as a version in
  the file name. The default URL is pinned to a SpessaSynth release, so its content never changes.
- Cache Storage exists only on HTTPS pages and `localhost`. Elsewhere, or where storage is blocked, the option does nothing.
- To clear it: `caches.delete("midilane-soundfont")`.

## `repairClock`

On by default. It works around [Chromium bug 575891839](https://issues.chromium.org/issues/575891839): after the page was
frozen and resumed (background tabs, sleeping tabs in Edge / Dia) or restored from the back-forward cache, playback crackles
and runs at half speed until the page is reloaded.

- **The fix:** detach the output device and attach it again (`setSinkId({ type: "none" })`, then the previous sink), which
  restores normal speed. Chromium may leave the context suspended after that, so a running context is resumed; the player
  doesn't see it as a pause. `suspend()` / `resume()` alone doesn't help.
- **When:** on the page's `resume` event and on `pageshow` from the back-forward cache. As a safety net the engine also
  compares `currentTime` with the wall clock every second and repairs after 2 s below 80% speed, at most 3 times until the
  clock is healthy again, with a warning each time.
- Browsers without `AudioContext.setSinkId` (Safari, Firefox) don't have the bug and are left alone.

The bug's status, and how to check whether it's fixed: [BROWSER-BUGS.md](../BROWSER-BUGS.md).
