# MidiLane: requirements & status

Tracks what the library is supposed to do, why, and where each item stands.
Status: ✅ done · 🚧 in progress · ⬜ planned / idea.

## Goal

A TypeScript JS library that **renders MIDI to audio in realtime in the browser** and shows it in
**ready-made, highly configurable views** (piano roll, waveform, multi-track…), so that presenting
experiment results (model-generated MIDI) takes no UI work. Others should be able to tell an agent
"make it look like X" and get it quickly, so **every visual/behavioural aspect is an option**, and
**docs are complete**.

- Renderer: **SpessaSynth** (`spessasynth_lib` + `spessasynth_core`).
- Visual style: the reference screenshot: dark DAW look, rounded clips with colored title bars,
  track headers with color strip / name / instrument / M S / dB fader / pan, bar ruler,
  piano roll with keyboard below.

## Layouts

| # | Layout | Status | How |
|---|---|---|---|
| 1 | Multi-track MIDI, one row per track (top half of the screenshot) | ✅ | `layout: "tracks"` |
| 2 | Multi-track MIDI + n audio tracks; each audio track is a row with a waveform | ✅ | `layout: "tracks"`, `audio: [...]` |
| 3 | Multi-track MIDI on one piano roll, tracks distinguished by color | ✅ | `layout: "pianoroll"` |
| + | Tracks on top + piano roll of the selected track below (whole screenshot) | ✅ | `layout: "tracks+pianoroll"` |
| + | Synthesia-style falling notes onto a horizontal keyboard | ✅ | `layout: "falling"` (`FallingNotesView`) |

## Features

### Playback
- ✅ Realtime MIDI → audio with SpessaSynth (SF2/SF3/DLS), default GM soundfont, custom soundfont
- ✅ Soundfont download progress: engine `soundfont` event / `soundFontProgress`, shown as a percentage in the transport `"status"` item
- ✅ Soundfont kept in Cache Storage across visits (`soundFontCache`, default on); default soundfont URL pinned to a release
- ✅ Audio tracks played in sync with the synth (offset, gain, pan)
- ✅ Play / pause / stop / seek / loop / playback rate
- ✅ **A–B loop** (`loopRange`, `setLoopRange`, `markLoop`): repeat a part of the song; shift + drag on the ruler (`loopDrag`), L key, `"abLoop"` transport item; also in the macOS app
- ✅ One shared engine for many widgets on a page; starting one pauses the others
- ✅ **Time sync across widgets** (`syncTime`, `TimeSync`): seek one → all seek; while one plays the others' playheads and views follow (`player.following`); play another → hands over at the same position (`handOverOnSeek`: seeking / scrubbing one hands over too); shared zoom / scroll across widgets (`viewport` option); linked legend hover across piano rolls (`linkHighlight`, `onHighlightChange`; missing instrument fades the other view)
- ✅ Mute / solo (exclusive solo with alt) / gain (dB) / pan per track
- ✅ **Level meters**: per track in the headers (audio post-fader; MIDI lanes from their synth channels, measured in the patched worklet) (`meter: "strip"` vertical stereo, default, or `"fader"` under the fader), master meter (`"meter"` transport item), post-fader, peak hold + clip mark; `player.getLevel(id?)`, `LevelMeter` for custom headers; theme `meterLow` / `meterMid` / `meterHigh`
- ✅ Per-track trim (`trimDb`): hidden pre-fader gain for loudness normalisation; the fader still shows 0 dB
- ✅ Click piano keys to audition
- ✅ **Metronome**: clicks from the MIDI tempo map or the given beat / downbeat times (follows `beatSource`, `setMetronome`), accented downbeats, subdivisions, volume; `"metronome"` transport toggle; optional in audio export (`ExportOptions.metronome`)
- ✅ **Streaming / live generation**: build songs from plain notes (`notes`), add lanes and notes at runtime (`addTrack`, `appendNotes`; lanes are created on an instrument's first note) remove, replace and reorder tracks (`removeTrack`, `replaceTrack`, `moveTrack`, `at` / `before` / `after` on `addTrack` / `addAudioTrack`; no reload, playback continues); notes are heard as they arrive and animate in every layout, new tracks grow in smoothly (`trackAnimation`) clip boxes extend smoothly (`clipAnimation`) and arriving audio grows into the waveform (`waveformAnimation`); `bpm` / `minDuration` optional (no bpm → seconds ruler; length unknown → view shows 0 → content end; length known via `minDuration` → view fixed at it)
- ✅ **Progressive audio loading** (`progressiveAudio`, default on): URL audio loads in byte-range chunks interleaved across tracks, playhead-first (seek reprioritises, far requests are cancelled; audible tracks before muted ones, which don't stall playback); playback buffers while audio at the playhead is missing (`buffering`, `"buffering"` event, transport "Buffering…"); WAV / MP3 / FLAC / Ogg Vorbis / Ogg Opus / M4A (AAC) play while loading, sample-identical to a full decode; other formats download in chunks and play when complete; waveforms fill in as chunks arrive
- ✅ **Streaming audio**: audio tracks without `src` are filled at runtime with `appendAudio(track, pcm)` (Float32 / Int16 / per-channel / AudioBuffer; track created on first chunk, `addAudioTrack`); chunks are heard as soon as playback reaches them, the waveform (`Peaks.append`) and clip grow, seek / mixer / export work on what has arrived
- ✅ Stalled audio clock repair (`repairClock`, default on): Chromium renders an AudioWorklet context at 0.5x after a page freeze / back-forward cache restore (crbug 575891839: crackling, slow playback); the engine re-attaches the output device on `resume` / `pageshow`, and when the clock runs slow
- ⬜ Offline render to WAV download
- ⬜ A/B compare two MIDIs (e.g. reference vs generated) in one widget (two linked widgets work: `syncTime` + shared `viewport`, demo “Comparing model outputs”)

### Display
- ✅ Arrangement: clips (none (default) / segments / single / full), mini piano roll inside clips, drum dots
- ✅ Waveforms (mirror / bars / line), normalised on one scale for all audio tracks (or per track, `waveform.normalize: "track"`), optionally symmetric (`waveform.symmetric`)
- ✅ Piano roll: auto key range (padding adapts to height: `keyPadding: "auto"`), realistic piano keyboard (`keyStyle`), C labels / GM drum names, compact rows for used pitches only (`usedPitchesOnly`, default for drum-only rolls), drum tracks as a fitted list of kit pieces instead of a keyboard (`keyStyle: "drums"`), drum hits as dots on the onset (`drumStyle`: dots (default) / diamonds / bars), active-note highlight, tooltips, legend (optional hover-to-emphasize track: `legendHoverHighlight`), pedal strip (sustain / sostenuto / soft from CC64/66/67: `showPedals`)
- ✅ Note coloring by track / velocity / pitch / custom function
- ✅ Ruler in bars (tempo & time-signature aware) or seconds
- ✅ **Time grid on/off** (`showGrid`, `showRuler`)
- ✅ **Time grid from given beat / downbeat times** (`beats`, `downbeats`; e.g. from a beat tracker or model output)
- ✅ **One beat source** (`beatSource: "auto" | "midi" | "beats"`, `setBeatSource`) shared by ruler / grid, bar.beat, tooltips, clip snapping, tempo display and metronome; per-feature overrides (`timeUnit`, `tempoSource`, `metronome.source`)
- ✅ **Transport tempo display** (`"tempo"` item) from the MIDI tempo map or the given beat grid (`transport: { tempoSource: "auto" | "midi" | "beats" }`); transport in the header corner or its own row (`transport.position`)
- ✅ **Custom track colors**: `trackColors` (array / map by id or name), `trackOverrides`, `trackColor` function, palette, in-UI color picker (popover at the click position), `setTrackColor()` at runtime
- ✅ Zoom (⌘/ctrl + wheel), scroll, fit, playhead follow (anchor / page / center / off)
- ✅ **Phones / touch**: drag to pan (momentum), pinch to zoom, tap to seek / show a note tooltip, ruler drag scrubs (`touchGestures`; playback is held during a scrub and resumes on release, `Player.beginScrub/endScrub`); falling notes: two-finger scrub + pinch fall speed (`oneFingerScrub`); key audition on tap; arrangement header capped to a fraction of the width (`maxHeaderFraction`) with a two-line narrow header; transport leaves a too-narrow corner, and buttons that still don't fit go into a "⋯" overflow menu; bigger hit targets and no sticky hover on coarse pointers
- ✅ **Track sidebar** in `tracks`, `pianoroll` and `tracks+pianoroll` (`sidebar`, `setSidebar` / `toggleSidebar`, `"sidebar"` transport item): arrangement header column, or a track list left of the piano roll (`PianoRollView.sidebar`); header parts rearranged with `headerLayout`
- ✅ Dark / light theme, all tokens overridable, CSS variables
- ✅ Keyboard shortcuts (space, Home / Enter, ←/→, +/−/0, 1 = readable zoom, M/S on the selected track); on the widget, or page-wide with `keyboardShortcuts: "document"`
- ✅ Switching songs in place: `clear()` empties every track at once and keeps the lanes, mixer, tempo, beat grid and length; `load()` then fills in the next song

### Customisation & docs
- ✅ **Pan knob**: ±135° knob (value arc from 12 o'clock in the track color, pointer), drag horizontally or vertically, value bubble while dragging; snaps to center within 6 px with an accent snap guide (`PAN_SNAP_PX`; alt drags freely, shift = fine)
- ✅ **Fader detent**: the volume fader rests at 0 dB for 8 px of travel either way, then moves on without a jump; accent ring while held (`FADER_DETENT_PX`; alt drags through)
- ✅ **Keyboard access**: every control shows an accent focus ring (`:focus-visible`); faders and pan are ARIA sliders (←/→/↑/↓ step, shift = fine, PageUp/Down coarse, Home/End the ends); M/S report `aria-pressed`; legend chips and color strips are buttons (Enter; alt+Enter solos a chip)
- ✅ ~90 options with defaults; custom header renderer; custom lane drawer
- ✅ **Export / download**: `"download"` transport item (direct single format or a format menu) and `exportSong` / `player.export` → WAV, MP3, Opus (offline render, mixer applied) or the MIDI file
- ✅ Headless `Player`; composable `ArrangementView` / `PianoRollView` / `TransportBar` with a shared `Viewport`
- ✅ docs: README, API.md (index) with a page per topic in api/, CUSTOMIZATION.md (recipes), THEMING.md, AGENTS.md, this file
- ✅ **Agent skill** (`skills/midilane`, `npx skills add z-huang/MidiLane`): lets a coding agent build the UI a user describes; points to the docs of the installed version, with a starter page
- ✅ **Native macOS app** (`macos/`, Swift + AppKit, no WebView): track rows with a piano roll that opens on select, like the VS Code extension, plus piano-roll and falling-notes layouts, drawn natively, played with a Swift port of SpessaSynth and the same GeneralUser GS bank, so it sounds like the web version; opens .mid / .midi / .kar / .rmi, reloads on file change, menus and shortcuts, trackpad pinch / scroll, Now Playing + media keys, Finder Quick Look preview. See macos/README.md
- ✅ **Gradio component** (`gradio-component/`, Python package `gradio_midilane`, Gradio 6.10+): plays MIDI files, bytes, `pretty_midi` / `mido` objects, plain notes and audio arrays returned from Python; follows Gradio's dark mode; MIDI upload as an input. Released to PyPI by `.github/workflows/gradio.yml`
- ✅ Gradio component: a generator that yields a growing song (`notes`, MIDI files, audio arrays / WAV) appends to it while it plays; of growing audio only the new part is downloaded
- ✅ Demo page showing every layout + results grid + time-locked generated / ground-truth pair + compare runs (tracks added / removed / reordered while playing); separate options playground page (demo/playground.html) (live controls for ~50 options, generated code, drag-and-drop files)

## Change log

| Date | Change |
|---|---|
| 2026-11-16 | Initial version: engine, player, layouts 1–3 + tracks/detail, theming, docs, demo |
| 2026-11-16 | Grid toggle at widget level; custom beat/downbeat grids; custom track colors (`trackColors`, color picker, `setTrackColor`) |
| 2026-11-17 | `syncTime` / `TimeSync`: link the position of several players / widgets (`Player.following`); `viewport` widget option (shared zoom / scroll); `linkHighlight` / `PianoRollView.onHighlightChange`; demo section 9 "A/B compare" |
| 2026-11-17 | "Progressive loading" demo: the 6 stems of a song over a simulated slow link, tracks shown from the headers (`preload: "metadata"`), request log, whole-file comparison; `waveform.unloaded` hatching; audio-only playback without the soundfont (`AudioEngine.initAudio`) |
| 2026-11-17 | Progressive audio loading: interleaved, playhead-first range requests across audio tracks, buffering, per-format chunk decoding |
| 2026-11-17 | Media Session (`mediaSession`, `setMediaSession`): song title + page icon on the iOS Dynamic Island / lock screen instead of the domain; OS play / pause / seek |
| 2026-11-17 | Track sidebar in every timeline layout: `sidebar` option, `setSidebar()` / `toggleSidebar()`, `"sidebar"` transport item (not in the defaults), `PianoRollView.sidebar*` (resizable: `resizableSidebar`, `setSidebarWidth`; drag to under half the min width to close: `collapsibleSidebar` / `collapsibleHeader`; drag a hidden sidebar back out from the left edge: `sidebarEdgeHandle`), `ArrangementView.showHeaders`; `resizableHeader` now defaults to true; shared `buildTrackHeader` |
| 2026-11-17 | Mobile / touch: `touchGestures`, `maxHeaderFraction`, narrow header layout, scrollable transport, coarse-pointer CSS |
| 2026-11-17 | Shared beat source (`beatSource`, `setBeatSource`): grid, bar.beat, tempo and metronome follow one source |
| 2026-11-17 | Metronome (`MetronomeOptions`, `setMetronome`, `"metronome"` transport item, export option) |
| 2026-11-17 | `"falling"` layout: Synthesia-style falling notes (`FallingNotesView`) |
| 2026-11-17 | Streaming audio (`appendAudio`, `addAudioTrack`, `audio` event) + audio stem in the "Live generation" demo |
| 2026-11-17 | Streaming notes API (`notes` source, `addTrack`, `appendNotes`, live scheduler, note / track animations) + "Live generation" demo |
| 2026-11-18 | Standalone build (`dist/standalone/`, `npm run build:standalone`): dependencies bundled, no bare imports, usable from a plain `<script type="module">` (static pages) |
| 2026-11-20 | `detailBar` (hide the Selected / All tracks bar in "tracks+pianoroll"); `headerLayout` for arrangement headers and piano-roll sidebar rows |
| 2026-11-20 | `"zoomComfort"` transport item (in the defaults) + `1` shortcut: zoom to `comfortPxPerSecond` around the playhead, for long songs |
| 2026-11-20 | `faderRange` (`{ min, max, curve }`) for the arrangement header / piano-roll sidebar volume fader; mixer silence threshold lowered from −60 to −120 dB |
| 2026-11-20 | Animated zoom for the zoom / fit / readable-zoom buttons and + / − / 0 / 1 (`zoomAnimationMs`) |
| 2026-11-20 | Progressive audio: audible tracks load first, muted / un-soloed tracks after them and don't stall playback; mute / solo changes reprioritise |
| 2026-11-25 | Per-track trim: `trimDb` (`AudioSource`, `trackOverrides`, `MixerState`, `setTrimDb`), a hidden pre-fader gain for loudness normalisation |
| 2026-11-25 | `clear()` (Player / MidiLane): empty every track, keep the lanes; `keyboardShortcuts: "document"` (page-wide shortcuts); fix: `load()` left the views' playheads where the old song was (no `timeupdate` for the rewind to 0) |
| 2026-11-26 | Enter shortcut: rewind to 0, like Home (not on a focused button / link) |
| 2026-11-26 | Fix: progressive Ogg dropped a page cut off at the end of a chunk's bytes (pages bigger than the size known so far, e.g. ffmpeg's ~1 s pages at higher bitrates): about 1 s of silence after the first chunk. The chunk now fetches more and retries; the probe takes the page size from a data page cut off at the end of its window |
| 2026-12-01 | Native macOS app (`macos/`): Swift port of the parser, tempo map and views (MidiLaneKit), AVAudioSequencer + MIDISynth playback with the mixer on CC7 / CC10, NSDocument viewer app, Quick Look extension, `mlrender` PNG renderer |
| 2026-12-01 | macOS app: tiled drawing (tiles drawn once and moved on the GPU, chips for sounding notes), playback CPU about halved; fix a render-thread crash with the bundled bank (sf3tosf2.py now gives every loop 8 frames of margin, continuing the loop; the build reconverts when the converter changes); fix a crash when play was pressed while the audio engine was starting |
| 2026-12-03 | `tracks.clipMode` defaults to `"none"` (notes and waveforms directly on the lane) instead of `"segments"`; pass `clipMode: "segments"` for the old clip boxes |
| 2026-12-03 | Mouse / pen drag on the piano-roll note grid and the arrangement lanes scrubs the playhead, like the ruler (it seeked once on press and ignored the drag); a plain click only seeks; touch unchanged (drag pans) |
| 2026-12-06 | `player.removeTrack(id)`: remove a MIDI lane or audio track at runtime without reloading or interrupting playback (ids stay stable and aren't reused; palette colours no longer shift when tracks are added / removed; `tracks` event carries `added` or `removed`) |
| 2026-12-06 | Track positions: `addTrack` / `addAudioTrack` (and lanes created by `appendNotes` / `appendAudio`) take `at` / `before` / `after` (`TrackPosition`); `moveTrack(id, to)` reorders within a kind without touching playback (`tracks` event with `moved`; arrangement rows slide); `trackColors` arrays map by the position at load, like the palette |
| 2026-12-06 | `addAudioTrack({ src })`: an audio file added at runtime shows at once and loads in the background (progressive for http(s) URLs by default, `progressiveAudio` per track), joining playback without making it wait; several track changes in one step animate as one in the arrangement; "Compare runs" demo section |
| 2026-12-10 | MIDI lane meters: the bundled worklet measures every synth channel (patch `spessasynth_lib/0002`, off until asked), `AudioEngine.channelLevel` / `canMeterChannels` |
| 2026-12-10 | Level meters: `meter` option (`"strip"` / `"fader"` / `false`) for arrangement headers and piano-roll sidebar rows (audio tracks), `"meter"` transport item (master), `Player.getLevel` / `hasLevel`, `AudioEngine.masterLevel`, `LevelMeter`, theme `meterLow/Mid/High` |
| 2026-12-11 | `repairClock`: works around Chromium bug 575891839 (AudioWorklet context at 0.5x after a page freeze / back-forward cache restore: crackles, slow playback) by re-attaching the output device on page resume and when the clock runs slow |
| 2026-12-11 | Volume fader: a detent at 0 dB (held for `FADER_DETENT_PX` = 8 px of travel each way, then on without a jump; alt drags through, accent ring while held). `meter: "fader"` restyled GarageBand-like: the stereo meter fills the fader, a neutral knob marks the gain, the dB value shows on hover / drag / focus. `meter` now defaults to `false` (no track meters unless asked) |
| 2026-12-13 | `player.replaceTrack(id, input)`: new content for a MIDI lane or audio track at runtime (another take / other notes) keeping its id, place, mixer state and colour, without interrupting playback; `tracks` event with `replaced` / `previous`; views redraw in place |
| 2026-12-14 | `faderStyle` (`"knob"` / `"bar"` / `"track"`): the volume fader is a neutral knob by default, like `meter: "fader"` without the meter, so the track color stays on the color strip; `"bar"` a neutral filled bar, `"track"` the former track-colored bar. `faderTooltip` (default false): the dB value in a bubble over the knob that follows it on hover / drag / focus (both knob styles), never covering the knob |
| 2026-12-16 | `faderFill` (default false): with the knob fader, a quiet fill runs to the knob so the level reads at a glance; `stripColor` (`"base"` / `"light"`, default `"base"`): the header's color strip, pan arc and track-colored fader can use the note shade so they match the lane. Demo: hero with install command, links and playground CTA; code blocks get a visible "Show code" button and a copy button
| 2026-12-17 | `faderStyle` removed: the volume fader is always the knob (`"bar"` and `"track"` are gone); a `faderStyle` passed by untyped callers is ignored. `faderFill` still adds a neutral fill up to the knob
| 2026-12-17 | "tracks+pianoroll": `detailOpen: "onSelect"` (GarageBand style: the bottom roll stays hidden until a track is selected; close button in the detail bar, E key, `setDetailOpen()`, `onDetailToggle`); `resizableDetail` (drag the roll's top edge to resize, double-click resets; `min/maxDetailHeight`, `onDetailResize`); `PianoRollView.height` / `setHeight()`. Clicking the selected track again toggles the roll; with `detailBar: false` the close button floats over the roll's ruler. `tracks.onTrackClick` |
| 2026-12-18 | `detailAnimationMs` (default 220): the bottom roll of "tracks+pianoroll" eases open / closed. Level meters: when the page loses focus with nothing playing they settle at once, so the frame the browser shows on coming back is already at rest; if frames were paused anyway (page in the background), the bars catch up with a quick fall instead of resuming at the normal speed |
| 2026-12-18 | Views: a relayout that resizes a canvas (which erases it) redraws at once instead of on the next frame, so lanes no longer flash blank when their width changes (e.g. the arrangement's scrollbar coming or going while the bottom roll animates); `arrangement.update({ maxHeight })` alone no longer rebuilds the rows |
| 2026-12-18 | `buttonTooltips` (default false): styled button tooltips with the shortcut as a key cap (`bindButtonTips` for custom pages) |
| 2026-12-18 | Keyboard: F toggles following the playhead (`Viewport.toggleFollow()`, shared with the "follow" button, whose tooltip shows the key); Esc closes the bottom roll with `detailOpen: "onSelect"` |
| 2026-12-18 | Scrolling the timeline by hand during playback turns following the playhead off (it pulled the view straight back); `Viewport.stopFollowing()`, `"follow"` event, the follow button updates. Turned back on mid-scroll (F during trackpad momentum, or a touch fling), the rest of that scroll is ignored instead of turning it off again (`Viewport.scrollByHand`) |
| 2026-12-18 | Keyboard shortcuts work with an input method on (Chinese, Japanese, …) or a non-Latin layout: `shortcutKey(ev)` falls back to the physical key when `ev.key` is "Process" or not ASCII. Fix: cancelling the bottom roll's animation no longer logs an uncaught AbortError |
| 2026-12-18 | Theme token `knob` for the volume fader knob (was `keyWhite`): `#9a9a9a` in the dark preset, so it no longer outshines the track names; white in light |
| 2026-12-21 | `soundFontCache` (default on): the soundfont is kept in Cache Storage across visits (`loadBinary` `cache` option); `DEFAULT_SOUNDFONT_URL` pinned to SpessaSynth 4.4.11 instead of `@master` |
| 2026-12-22 | `setTheme` redraws the canvases before it returns (was: next frame), so a View Transition snapshot has the new colors. Demo: the theme switch cross-fades (0.2 s) |
| 2026-12-22 | Demo regrouped into 5 sections (one switchable layouts player; beat grid + metronome merged; results grid, A/B and runs under "Comparing model outputs"). `syncTime(..., { handOverOnSeek })`: seeking or scrubbing a member hands playback over to it (on in the A/B demo) |
| 2026-12-22 | Z shortcut (whole song ⇄ readable zoom around the playhead; `Viewport.toggleZoom`, `isFitted`), moved from the VS Code extension into the widget; `.ml-playing` root class; mouse clicks on buttons keep the focus on the widget (Enter still rewinds); clearer `zoomComfort` icon |
| 2026-12-22 | `"zoomToggle"` transport item (whole song ⇄ readable zoom, magnifier plus / minus icon shows what a press does) replaces `"fit"` + `"zoomComfort"` in the default transport items; `fit` icon `|↔|`, `zoomComfort` icon "1:1" |
| 2026-12-22 | Clearer `follow` icon: the playhead held between two inward arrows, as in DAWs; transport toggles that are on (follow, loop, metronome, sidebar) get an accent-tinted background |
| 2026-12-22 | Preset `selected` color (selected track, active segmented button) is a neutral gray, as in the VS Code extension; lit legend chips are tinted with `accent` |
| 2026-12-22 | `fill` (default false; "tracks" / "tracks+pianoroll"): the widget fills its container's height, the track rows scroll in the room the transport and bottom roll leave, and `resizableDetail` stops before it hides them. Moved from the VS Code extension into the widget |
| 2026-12-22 | Removed the bar above the bottom roll of "tracks+pianoroll" (song / track crumb, Selected / All tracks switch) and its `detailBar` option; `detailMode` / `setDetailMode()` stay. With `detailOpen: "onSelect"` the close button sits at the right end of the roll's ruler |
| 2026-12-22 | A clicked piano key lights up in the color of the track it sounds as (was: always the theme's `keyActive` blue, which stays as the color when no track is shown) |
| 2026-12-22 | macOS app: interface of the VS Code extension. Flat editor colors and the light palette; notes without clip boxes; the selected track's piano roll opens below (animated, resizable, close button, E / Esc) instead of the "Tracks + Roll" layout and its bar; the layout and sidebar switches moved from the transport to the View menu; knob fader with a 0 dB detent, pan knob; Z / F shortcuts, new transport icons, button tooltips with key caps; dragging on lanes scrubs; scrolling by hand stops following; drum tracks as a list of names with dots; clicked keys light up in the track's color. Defaults changed: velocity as opacity on (piano roll / falling notes only), pedals off. No level meters (MIDISynth has none) |
| 2026-12-22 | macOS app renamed to MidiLane, like the library: bundle ids `com.midilane.MidiLane[.QuickLook/.Thumbnail]`, package `MidiLaneKit` (`MidiLaneCore`, `MidiLaneUI`, `MidiLaneView`), `mlrender`, `ML_SOAK_*`. Settings saved under the old bundle id are not carried over |
| 2026-12-22 | macOS app sounds like the web version: Apple's MIDISynth (6–20 dB louder, other envelopes, filters and reverb) replaced by `MidiLaneSynth`, a plain Swift port of SpessaSynth's GM / GS path; mixer as channel gain / pan instead of CC7 / CC10, the web metronome click. The SF3 → SF2 converter no longer shifts samples against their loop points. The macOS built-in sounds and DLS banks are no longer available; Quick Look plays GeneralUser GS too |
| 2026-12-22 | macOS app: level meters in the volume faders, like the extension's `meter: "fader"`; the transport row is as high as the system titlebar, so the window buttons sit in its middle |
| 2026-12-22 | macOS app: closing the piano roll uncovers the tracks right away (the area stayed blank until the panel had slid out); the display link asks for the screen's full rate and follows the window to another screen, with a test that playback reaches 120 Hz |
| 2026-12-22 | macOS app: the zoom animation (Z) runs at 120 Hz: tiles are stretched and redrawn a few per frame instead of all on every frame, and rasterized off the main thread in 8-bit color |
| 2026-12-22 | macOS app: a window restored at launch shows the whole song (it could open zoomed in to the first second, with following and Z not working) |
| 2026-12-22 | macOS app: zooming the falling notes (buttons, shortcuts) is animated; wheel and pinch stay direct |
| 2026-12-22 | macOS app fixes: crash on corrupt GS SysEx; the audio engine stops when nothing sounds (it kept the Mac awake); reload only when the file's content changed, keeping zoom and track colors; Now Playing follows seek / stop / close; one Open panel on reopen; Settings follow the menus; falling notes show drums-only songs; VoiceOver support for the drawn controls; version and icon size; app test target (`macos/Tests`) |
| 2026-12-22 | macOS app: `macos/scripts/make-dmg.sh` and a GitHub workflow (`macos-app.yml`, tag `macos-v*`) build a universal `.dmg`; README section with a screenshot |
| 2026-12-22 | macOS app: two-finger scrolling moves both axes at once; a slanted horizontal swipe counted as vertical, and in the track list the scroll view then took over the whole gesture |
| 2026-12-25 | Agent skill `skills/midilane` (SKILL.md + starter page), installed with `npx skills add z-huang/MidiLane` and included in the npm package |
| 2026-12-25 | API docs split into one page per topic (`docs/api/`), options grouped by purpose, long table cells moved into sections; API.md is the index. Recipes: contents list, fill a box, faders on phones, open the roll on click. `test/docs/` checks links, length and that every option is documented |
| 2026-12-25 | The `"download"` item leaves Opus out where the browser can't encode it (it was listed and failed with an error); `canExportOpus()` |
| 2026-12-25 | `docs/TROUBLESHOOTING.md` (problems by symptom); widget page split into options (`widget.md`) and use (`widget-use.md`); recipes for own controls and where to put your code. The agent skill now only picks a layout, points to the docs and names the main pitfalls |
| 2026-12-25 | A–B loop: repeat a part of the song, set on the ruler (shift + drag, draggable edges), with L or the `"abLoop"` button, or from code (`loopRange`, `setLoopRange`). In the macOS app: ruler, L, Playback menu, and a button to add to the top bar |
| 2026-12-25 | macOS app: put the top bar together by dragging items in a window (right-click the bar, or View → Customize Top Bar…); the menus show the single keys (L, F, 1, M, S, E, arrows) |
| 2026-12-25 | macOS app: the width of the track sidebar is remembered |
| 2026-12-25 | Nothing is written above the track sidebar any more (the piano roll said "Tracks"), on the web, in VS Code and in the macOS app; `pianoRoll.sidebarCorner` puts your own content there (macOS: `MidiLaneView.sidebarCorner`) |
| 2026-12-25 | VS Code extension: choose what the top bar shows by dragging items in a dialog (right-click the bar, the editor's `…` menu or the command palette), saved in the setting `midilane.topBar`; `MidiLane.setTransportItems()` changes the transport at runtime |
| 2026-12-27 | Waveforms of all audio tracks share one scale, so a quiet track no longer looks as loud as the others; `waveform.normalize: "track"` scales each to its own peak as before |
| 2026-12-28 | `pinnedTracks` (track rows): chosen tracks stay at the top while the others scroll under them. Web only; not in the macOS app yet |
| 2026-12-28 | Gradio component `gradio_midilane` (`gradio-component/`), built with `npm run build:gradio`; generators append to the song that plays |
