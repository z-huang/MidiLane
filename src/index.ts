/**
 * midilane — realtime MIDI playback (SpessaSynth) with arrangement, piano-roll and
 * waveform views. See README.md and docs/ for the full guide.
 */

// High-level widget
export { MidiLane, createMidiLane, type MidiLaneOptions, type TransportConfig, type LayoutName } from "./ui/midilane";

// Views
export { ArrangementView, type ArrangementViewOptions, type ClipMode, type Clip, type LaneDrawContext, type HeaderRenderContext } from "./ui/arrangement";
export { PianoRollView, type PianoRollViewOptions } from "./ui/pianoroll";
export { FallingNotesView, type FallingNotesViewOptions } from "./ui/fallingnotes";
export { linkHighlight, type HighlightTarget, type HighlightLink, type LinkHighlightOptions } from "./ui/link";
export { TransportBar, DEFAULT_TRANSPORT_ITEMS, type TransportOptions, type TransportItem, type TransportDownloadOptions } from "./ui/transport";
export { DEFAULT_FADER_RANGE, DEFAULT_HEADER_LAYOUT, FADER_DETENT_PX, headerDensity, PAN_SNAP_PX, type FaderRange, type HeaderDensity, type TrackHeaderItem } from "./ui/trackheader";
export { bindButtonTips } from "./ui/buttontips";
export { shortcutKey } from "./ui/keys";
export { LevelMeter, LINEAR_METER_SCALE, type LevelMeterOptions, type MeterScale } from "./ui/meter";
export { BaseView, trackColorOf, type BaseViewOptions, type TrackColorMap } from "./ui/view";
export { Viewport, type ViewportOptions, type FollowMode } from "./ui/viewport";
export { computeGrid, drawGrid, drawRuler, type TimeUnit, type GridDetail, type GridSpec } from "./ui/grid";

// Theming
export {
  darkTheme, lightTheme, themes, DEFAULT_PALETTE, LIGHT_PALETTE, FONT_SCALE, fontPx, resolveTheme, applyThemeVars, mix, alpha, toTrackColor,
  type Theme, type ThemeInput, type TrackColor,
} from "./ui/theme";
export { injectStyles, STYLESHEET } from "./ui/styles";
export { HiDPICanvas, roundRect, formatTime } from "./ui/canvas";

// Headless core
export { Player, type PlayerOptions, type PlayerSource, type LoopRange, type PlayerEvents, type AudioSource, type AudioTrackData, type Track, type MixerState, type TempoSource, type BeatSource, type TrackPosition } from "./core/player";
export { TimeSync, syncTime, type SyncTarget, type TimeSyncOptions } from "./core/sync";
export { exportSong, canExportOpus, renderMix, encodeWav, downloadBlob, exportFileName, EXPORT_FORMATS, EXPORT_FORMAT_LABELS, type ExportFormat, type ExportOptions } from "./core/export";
export { AudioEngine, DEFAULT_SOUNDFONT_CACHE, DEFAULT_SOUNDFONT_URL, type EngineOptions, type EngineStatus, type SoundFontProgress } from "./core/engine";
export { parseMidi, firstVisibleNote, type MidiSong, type MidiTrackData, type Note, type Pedal, type PedalType, type ParseMidiOptions, type SplitMode } from "./core/midi";
export { songFromNotes, writeMidi, type NoteInput, type NoteTrackInput, type NoteSongInput } from "./core/notes";
export { BeatGrid, type BeatGridInput, type BeatGridLine } from "./core/beatgrid";
export { type MediaSessionInfo } from "./core/mediasession";
export { metronomeClicks, type MetronomeOptions, type MetronomeSource, type MetronomeClick, type MetronomeState } from "./core/metronome";
export { TempoMap, type TempoEvent, type TimeSignatureEvent, type GridLine } from "./core/tempo";
export { Peaks, loadBinary, decodeAudio, type BinarySource, type LoadBinaryOptions, type LoadProgress } from "./core/audio";
export { AudioStream, type AudioChunk } from "./core/audiostream";
export { type ProgressiveAudioOptions } from "./core/audioloader";
export { GM_PROGRAM_NAMES, GM_DRUM_NAMES, noteName, isBlackKey } from "./core/gm";
export { Emitter, type Unsubscribe } from "./core/emitter";
