# Browser bugs we work around

Workarounds in MidiLane for browser bugs that aren't fixed yet. Check each one now and then. Once the fix has
shipped in stable and most users have it, delete the workaround (keep the test that describes the symptom, if it still
makes sense) and move the entry to "Removed".

The SpessaSynth patches have their own table in [vendor/README.md](../vendor/README.md).

## Open

### Chromium 575891839: an AudioWorklet context renders at 0.5x after a page freeze / back-forward cache restore

| | |
|---|---|
| Bug | https://issues.chromium.org/issues/575891839 ("AudioWorklet clock slows to ~0.5× after BFCache restoration, causing distorted playback") |
| Status | 2026-12-11: Assigned, P2, not fixed. Reproduces in Chrome 155 to 158 Canary, Edge 156, and Dia (Chromium 158) |
| Symptom | MIDI playback crackles and runs at half speed, lower-pitched, and stays that way, even across pause / play, until the page is reloaded. `ctx.state` is still "running"; `suspend()` / `resume()` doesn't help. Triggers: a page freeze and resume (background tab freezing, Edge / Dia sleeping tabs, so it shows up "sometimes" after switching tabs) and a back-forward cache restore. Only contexts that contain an AudioWorkletNode (our synth) are affected |
| Cause (per the bug) | Chromium's `WebAudioBypassOutputBuffering` path (`AudioDestination::Render()` / `RequestRenderWait()`) across Pause → Resume; `--disable-features=WebAudioBypassOutputBuffering` avoids it |
| Workaround | `EngineOptions.repairClock` (default true) in `src/core/engine.ts`: `startClockWatchdog` / `reattachOutput`. `setSinkId({ type: "none" })`, then the previous sink, recreates the sink, which restores 1.0x. Chromium may leave the context suspended after that, so a running context is resumed, without the player seeing it as a pause. Runs on `document` "resume" and `pageshow` with `persisted`, plus a wall-clock check every second (< 0.8x for 2 s, at most 3 tries) as a safety net |
| Tests | `test/player/engine-clock.test.ts` |
| Docs | docs/api/engine.md (`repairClock`), docs/REQUIREMENTS.md |

**How to check whether it's fixed**

1. In the newest stable Chrome (and Dia / Edge), open the bug's reproduction page:
   https://andorthehood.github.io/audio-context-bfcache-repro/ (source: https://github.com/andorthehood/audio-context-bfcache-repro).
2. Start audio test (AudioWorklet, 48 kHz) and wait for NORMAL. Then Navigate away, use the browser's Back button,
   and wait 3 s.
3. Still broken: "BUG REPRODUCED … clock ratio is 0.50×". Fixed: "NORMAL … 1.00×". Also read the bug's status and
   comments for the Chrome version that has the fix.

**What to remove when fixed**: wait until that version is stable and in wide use. Then delete `repairClock`,
`startClockWatchdog`, `reattachOutput`, the `CLOCK_*` constants, `SinkContext`, and the `clockRepairing` check in
the statechange listener in `src/core/engine.ts`; delete `test/player/engine-clock.test.ts`; and delete the
`repairClock` text in docs/api/engine.md and the line in docs/REQUIREMENTS.md. Or keep the option and change its default
to false, if older browsers still matter.

## Related, not worked around

- Chromium 367304685 (https://issues.chromium.org/issues/367304685), "WebAudioAPI's AudioContext tries to render
  lost frames all at once". After a stall on the audio thread (e.g. SF3 samples being decompressed when a song
  loads), Chromium renders the missed audio all at once: a burst of sped-up, distorted sound. It's the opposite of
  575891839 (faster, and short), and it's what the SpessaSynth maintainer points to in spessasynth_lib#8. 2026-12-11:
  Assigned, not fixed.

## Removed

(none yet)
