import { AudioEngine, type EngineClient, type EngineStatus, type SoundFontProgress } from "./engine";
import { Emitter } from "./emitter";
import { decodeAudio, loadBinary, Peaks, sourceName, type BinarySource } from "./audio";
import { AudioStream, type AudioChunk } from "./audiostream";
import { AudioLoader, ProgressiveAudio, type AudioSegment, type ProgressiveAudioOptions } from "./audioloader";
import { parseMidi, type MidiSong, type MidiTrackData, type Note, type ParseMidiOptions } from "./midi";
import { GM_PROGRAM_NAMES } from "./gm";
import { addNoteTrack, insertNotes, refreshSongBytes, removeLaneEvents, songFromNotes, type NoteInput, type NoteTrackInput } from "./notes";
import { TempoMap } from "./tempo";
import { exportSong, type ExportFormat, type ExportOptions } from "./export";
import { BeatGrid, type BeatGridInput } from "./beatgrid";
import { clickGain, makeClickBuffer, metronomeClicks, METRONOME_DEFAULTS, type MetronomeClick, type MetronomeOptions, type MetronomeState } from "./metronome";
import { LevelTap } from "./meter";
import { MediaSessionBinding, type MediaSessionInfo } from "./mediasession";
import type { TrackColor } from "../ui/theme";

/**
 * Where beats / bars / tempo come from; see {@link Player.beatSource}.
 * - `"midi"`: the MIDI tempo map and time signatures.
 * - `"beats"`: the given beat / downbeat times ({@link Player.beatGrid}).
 * - `"auto"`: `"beats"` if a beat grid is set, else `"midi"`.
 */
export type BeatSource = "auto" | "midi" | "beats";

/** Where a displayed tempo comes from; see {@link Player.bpmAt}. Same values as {@link BeatSource}. */
export type TempoSource = BeatSource;

/**
 * Where a track goes among the tracks of its kind (MIDI lanes, or audio tracks; MIDI lanes always come first).
 * Give one of the three; `before` / `after` take a track id of the same kind. Used by {@link Player.addTrack},
 * {@link Player.addAudioTrack} and {@link Player.moveTrack}.
 */
export interface TrackPosition {
  /** Index among the tracks of its kind (0 = first), clamped to the valid range. */
  at?: number;
  /** Id of the track to go in front of. */
  before?: string;
  /** Id of the track to go behind. */
  after?: string;
}

/** Per-track mixer state. */
export interface MixerState {
  muted: boolean;
  solo: boolean;
  /** Gain in dB (0 = unity). This is what the volume fader shows and sets. */
  gainDb: number;
  /**
   * Hidden pre-fader gain in dB (0 = unity), e.g. loudness normalisation (`-14` for a loud stem, `+3` for quiet
   * drums). Added to `gainDb` but not shown by the fader, which still sits at 0 dB; double-clicking the fader
   * resets `gainDb` only. A fader at -∞ stays silent whatever the trim. Default 0.
   */
  trimDb: number;
  /** -1 (left) … 1 (right). */
  pan: number;
}

const defaultMix = (): MixerState => ({ muted: false, solo: false, gainDb: 0, trimDb: 0, pan: 0 });

/** An audio track (rendered as a waveform). */
export interface AudioTrackData {
  kind: "audio";
  id: string;
  /** Index among audio tracks. */
  index: number;
  name: string;
  /** Subtitle shown under the name. Default "Audio". */
  subtitle: string;
  buffer: AudioBuffer;
  peaks: Peaks;
  /** Start offset on the timeline in seconds. */
  offset: number;
  duration: number;
  /** True for a track filled at runtime with {@link Player.appendAudio} (its `buffer` is rebuilt on access). */
  streaming?: boolean;
  /**
   * True while a progressively loaded track is still downloading (see {@link PlayerSource.progressiveAudio}).
   * Until then `buffer` holds what is loaded with silence in the gaps (rebuilt on access), and `peaks` has gaps.
   */
  loading?: boolean;
}

/** Every displayable track. */
export type Track = (MidiTrackData | AudioTrackData) & {
  /** Color override (CSS color or `{ base, light }`). Set via options or {@link Player.setTrackColor}. */
  color?: string | TrackColor;
  /** Arbitrary user data you passed in. */
  meta?: Record<string, unknown>;
};

/** Describes one audio track to load. */
export interface AudioSource {
  /**
   * URL / bytes / File / an already decoded AudioBuffer. Leave it out for an empty **streaming** track that
   * you fill with {@link Player.appendAudio} (e.g. audio a model generates).
   */
  src?: BinarySource | AudioBuffer;
  /** Streaming tracks only: sample rate of the PCM you will append. Default 44100. */
  sampleRate?: number;
  /** Streaming tracks only: 1 or 2. Default: the channel count of the first chunk. */
  channels?: number;
  name?: string;
  subtitle?: string;
  /** Color override: CSS color or `{ base, light }`. */
  color?: string | TrackColor;
  /** Timeline offset in seconds. Default 0. */
  offset?: number;
  /** Initial gain in dB (the fader value). */
  gainDb?: number;
  /** Hidden pre-fader gain in dB ({@link MixerState.trimDb}). Default 0. */
  trimDb?: number;
  muted?: boolean;
  meta?: Record<string, unknown>;
}

/** A stretch of the timeline to repeat (A–B loop), in seconds. See {@link Player.setLoopRange}. */
export interface LoopRange {
  start: number;
  end: number;
}

/** What to load into a {@link Player}. */
export interface PlayerSource {
  /** A MIDI file: URL / bytes / File. */
  midi?: BinarySource;
  /**
   * Build the MIDI part from plain notes instead of a file (ignored when `midi` is given). Lanes may start
   * empty and be filled later with {@link Player.appendNotes}, e.g. while a model streams its output.
   */
  notes?: NoteTrackInput[];
  /** Tempo for `notes` (ruler, bar grid, MIDI export). Optional: without it rulers show seconds. */
  bpm?: number;
  /** Time signature for `notes`, `[numerator, denominator]`. Default `[4, 4]`. */
  timeSignature?: [number, number];
  /**
   * Total length in seconds when it is known up front (e.g. the length a model will generate): the view stays
   * fixed at 0 → this length while notes stream in. Without it the view shows 0 → the end of the content so far,
   * growing as notes arrive. (Content past it extends the timeline.) Default 0.
   */
  minDuration?: number;
  /** Audio tracks shown under the MIDI tracks. */
  audio?: (AudioSource | BinarySource)[];
  /**
   * Load audio URLs progressively: `load()` resolves once each file's header is read, and the audio arrives in
   * byte-range chunks, interleaved across tracks so the audio at the playhead is playable on every track as soon
   * as possible (after a seek, the new position comes first). Playback waits (`buffering`) while audio at the
   * playhead is missing. WAV, MP3, FLAC, Ogg Vorbis / Opus and M4A (AAC) play while loading; other formats (or
   * servers without range requests) still download in chunks but play once complete. In-memory sources (bytes,
   * File, AudioBuffer) are not affected. `false` = download and decode every file before `load()` resolves.
   * Default true.
   */
  progressiveAudio?: boolean | ProgressiveAudioOptions;
  /** Song title override. */
  title?: string;
  /** MIDI → lanes options. */
  parse?: ParseMidiOptions;
  /**
   * Explicit beat / downbeat times (seconds). When given, the ruler, grid, bar.beat display and
   * clip snapping follow these instead of the MIDI tempo map. Change later with {@link Player.setBeatGrid}.
   */
  beatGrid?: BeatGridInput;
  /**
   * Beat source for everything musical: ruler / grid (`timeUnit: "auto"`), bar.beat display, tooltips, clip
   * snapping, the transport tempo and the metronome. Keeps the current {@link Player.beatSource} when left out
   * (default "auto"). Change later with {@link Player.setBeatSource}.
   */
  beatSource?: BeatSource;
  /** Repeat this stretch (A–B loop, seconds). Change later with {@link Player.setLoopRange}. Default: none. */
  loopRange?: LoopRange | null;
  /** Per-track overrides keyed by track id (`"midi-0"`, `"audio-1"`) or by MIDI lane index. */
  trackOverrides?: Record<string | number, Partial<Pick<Track, "name" | "color" | "meta">> & Partial<MixerState>>;
}

/** Options for {@link Player}. */
export interface PlayerOptions {
  /** Engine to use. Default: {@link AudioEngine.shared}. */
  engine?: AudioEngine;
  /** Loop back to start at the end. Default false. */
  loop?: boolean;
  /** Playback speed. Default 1. (Audio tracks are resampled, i.e. pitch shifts.) */
  playbackRate?: number;
  /** Metronome settings (off by default). Change later with {@link Player.setMetronome}. */
  metronome?: MetronomeOptions;
  /** Initial {@link Player.beatSource}. Default "auto". */
  beatSource?: BeatSource;
  /**
   * Media Session: while this player plays, the OS media controls (iOS lock screen / Dynamic Island / Control
   * Center, Android notification, media keys) show the song title instead of the page's domain, and their
   * play / pause / seek buttons drive the player. `true` = title from {@link Player.title} (else `document.title`),
   * `document.title` as the second line; an object overrides title / artist / album / artwork. `false` = off.
   * Change later with {@link Player.setMediaSession}. Default true.
   */
  mediaSession?: boolean | MediaSessionInfo;
}

export interface PlayerEvents {
  /** New content loaded. */
  load: { song: MidiSong | null; tracks: Track[] };
  play: void;
  pause: void;
  /** User seek or programmatic `seek()`. `stop` is true for the rewind of {@link Player.stop}. */
  seek: { time: number; stop?: true };
  /** A scrub started (`active: true`) or ended ({@link Player.beginScrub} / {@link Player.endScrub}). */
  scrub: { active: boolean };
  /** Fired every animation frame while playing. */
  timeupdate: { time: number };
  ended: void;
  /**
   * The A–B loop changed ({@link Player.setLoopRange}, {@link Player.markLoop}, or a load that replaced it).
   * `mark` is the start set by `markLoop()` while the end is still open.
   */
  looprange: { range: LoopRange | null; mark: number | null };
  /** A track's mixer state changed. */
  mixer: { trackId: string; state: MixerState };
  /** Track appearance (e.g. color) changed. */
  trackchange: { trackId: string };
  /** Beat grid set / cleared, or the beat source changed. */
  grid: { beatGrid: BeatGrid | null; beatSource: BeatSource };
  /** Notes were added to a lane at runtime ({@link Player.appendNotes}). */
  notes: { trackId: string; notes: Note[] };
  /**
   * Audio was appended to a streaming track ({@link Player.appendAudio}) or a piece of a progressively loaded
   * track arrived; `start`/`end` are timeline seconds. `refresh` is true when nothing new arrived and the
   * track's audio was only re-laid out (positions corrected, or consolidated once fully loaded).
   */
  audio: { trackId: string; start: number; end: number; refresh?: boolean };
  /**
   * Playback is waiting for audio at the playhead that hasn't loaded yet (`true`), or continues (`false`).
   * See {@link PlayerSource.progressiveAudio}.
   */
  buffering: { buffering: boolean };
  /** A progressively loaded audio track finished loading (`track.loading` is now false). */
  audioloaded: { trackId: string };
  /**
   * A track was added ({@link Player.addTrack} / {@link Player.addAudioTrack}, or a lane created on first use) or
   * removed ({@link Player.removeTrack}) or moved ({@link Player.moveTrack}) or given new content
   * ({@link Player.replaceTrack}: `replaced` is the new track object, `previous` the one it took the place of, same
   * id) at runtime. Exactly one of `added` / `removed` / `moved` / `replaced` is set.
   */
  tracks: { tracks: Track[]; added?: Track; removed?: Track; moved?: Track; replaced?: Track; previous?: Track };
  /** Metronome settings changed ({@link Player.setMetronome}), or its source via {@link Player.setBeatSource}. */
  metronome: { metronome: MetronomeState };
  /** Engine status relayed (soundfont loading etc.). */
  status: { status: EngineStatus; message?: string };
  /** Engine soundfont download progress relayed (see {@link AudioEngine.soundFontProgress}). */
  soundfont: SoundFontProgress;
  error: { error: unknown };
}

/** Progressive audio: stall when loaded audio at the playhead runs out within this many seconds… */
const BUFFER_LOW = 0.15;
/** …and continue once this many seconds (or the rest of the track) are loaded. */
const BUFFER_RESUME = 2;

/** Shortest A–B loop (seconds); anything shorter is a slip, and would restart the sound many times a second. */
const MIN_LOOP = 0.05;
/** An A–B loop jumps back this much (seconds) early, so that a note right at its end doesn't get to sound. */
const LOOP_EARLY = 0.004;

/** `range` with its ends in order, or null when it is none (or too short to repeat). */
function normalizeLoop(range: LoopRange | null | undefined): LoopRange | null {
  if (!range) return null;
  const start = Math.max(0, Math.min(range.start, range.end));
  const end = Math.max(range.start, range.end);
  return end - start >= MIN_LOOP ? { start, end } : null; // NaN compares false: null
}

/** How far ahead (seconds) the live note scheduler queues events in the synth. */
const LIVE_LOOKAHEAD = 0.1;

/** At or below this, a gain in dB is silence (-∞). Low enough for any fader range. */
const SILENT_DB = -120;
const dbToGain = (db: number) => (db <= SILENT_DB ? 0 : Math.pow(10, db / 20));
/** Fader × trim as a linear gain. Multiplied (not dB-added) so a fader at -∞ stays silent under a positive trim. */
const mixGain = (m: MixerState) => dbToGain(m.gainDb) * dbToGain(m.trimDb ?? 0);

/**
 * Headless player: loads MIDI (+ optional audio), keeps a clock, and drives the shared
 * {@link AudioEngine}. Views subscribe to it. You can use it without any UI.
 */
export class Player extends Emitter<PlayerEvents> implements EngineClient {
  readonly engine: AudioEngine;
  song: MidiSong | null = null;
  tracks: Track[] = [];
  tempoMap: TempoMap = new TempoMap();
  /** User-supplied beat grid (null = none). */
  beatGrid: BeatGrid | null = null;
  /**
   * Where beats / bars / tempo come from, for the ruler and grid (`timeUnit: "auto"`), bar.beat displays, tooltips,
   * clip snapping, the transport tempo and the metronome. Each of those can still be overridden (`timeUnit`,
   * `tempoSource`, `metronome.source`). Default "auto". Change with {@link setBeatSource}.
   */
  beatSource: BeatSource;
  title = "";
  /**
   * True from {@link clear} until the next {@link load}: the tracks are emptied placeholders for the song to come.
   * Views use it to keep their layout (e.g. the piano roll's rows) instead of falling back to an empty-song default.
   */
  get cleared(): boolean {
    return this._cleared;
  }
  private _cleared = false;
  /** Total length (max of MIDI and audio ends and `minDuration`). */
  duration = 0;
  /** Start over at the end of the song. Independent of {@link loopRange}, which repeats a part of it. */
  loop: boolean;
  private _loopRange: LoopRange | null = null;
  private _loopMark: number | null = null;
  private loopTimer = 0;

  private mixer = new Map<string, MixerState>();
  /**
   * Synth channels of removed MIDI lanes that no remaining lane uses: kept muted (a file song's sequencer may still
   * play their events until it is reloaded), and not handed to new lanes while the song plays through the sequencer.
   */
  private retired = new Set<number>();
  /** Number in the next runtime audio track's id (`audio-<n>`), so a removed track's id isn't reused. */
  private nextAudioId = 0;
  /** Set while {@link replaceTrack} swaps a track: the id the new track takes; `tracks` events are held back. */
  private replacing: string | null = null;
  /** Palette slot per track (see {@link paletteIndex}): fixed when the track is created. */
  private slots = new WeakMap<Track, number>();
  private nextSlot = 0;
  private _playing = false;
  /** Paused because the OS suspended the audio context (resume when it runs again). */
  private interrupted = false;
  private _pending = false;
  /** Nesting depth of {@link beginScrub} / {@link endScrub}. */
  private scrubDepth = 0;
  /** Playback was paused for a scrub (or play was pressed during one): resume when it ends. */
  private scrubResume = false;
  /** Mirroring a linked player's running clock ({@link syncTime}). */
  private _following = false;
  private position = 0; // paused position or start position of the current run
  private runStartCtx = 0;
  private raf = 0;
  private _rate: number;
  /** `synth.midiChannels.length` when applyMixer last ran (to catch channels created since). */
  private mixedChannels = 0;
  private audioNodes = new Map<string, { gain: GainNode; pan: StereoPannerNode; srcs: AudioBufferSourceNode[]; tap?: LevelTap }>();
  private streams = new WeakMap<Track, AudioStream>();
  private progressive = new WeakMap<Track, ProgressiveAudio>();
  private loader: AudioLoader | null = null;
  /** Progressive options of the last load(), for audio tracks added from a source at runtime. */
  private progOpts: boolean | ProgressiveAudioOptions = true;
  /** Tracks added from a source at runtime ({@link addAudioTrack}): they join playback as they load, never stall it. */
  private joining = new WeakSet<Track>();
  /** Audio tracks added from a source at runtime that are still being fetched / decoded whole. */
  private pendingAudio = new Set<Promise<unknown>>();
  /** Segments of progressive tracks scheduled in the current run. */
  private scheduledSegs = new WeakSet<AudioSegment>();
  private _buffering = false;
  private loadToken = 0;
  private offStatus: () => void;
  /**
   * The song is at least this long, in seconds ({@link PlayerSource.minDuration}). Set it to keep {@link duration} from
   * shrinking while you replace content; it takes effect with the next change of the content. Default 0.
   */
  minDuration = 0;
  private born = new WeakMap<Note, number>();
  // live scheduler (songs built from / grown with notes)
  private liveTimer = 0;
  private liveStarted = new WeakSet<Note>();
  private liveOffs: { ch: number; pitch: number; at: number }[] = [];
  private liveQueued: { ch: number; pitch: number; at: number }[] = [];
  // metronome
  private metro: MetronomeOptions;
  private metroTimer = 0;
  private metroNext = 0;
  private metroGain: GainNode | null = null;
  private metroSrcs: AudioBufferSourceNode[] = [];
  private metroBufs: { key: string; ctx: BaseAudioContext; normal: AudioBuffer; accent: AudioBuffer } | null = null;
  // media session (OS media controls)
  private mediaInfo: MediaSessionInfo | false;
  private media: MediaSessionBinding;

  constructor(options: PlayerOptions = {}) {
    super();
    this.engine = options.engine ?? AudioEngine.shared();
    this.loop = options.loop ?? false;
    this._rate = options.playbackRate ?? 1;
    this.metro = { ...METRONOME_DEFAULTS, ...stripUndefined(options.metronome) };
    this.beatSource = options.beatSource ?? "auto";
    const offStatus = this.engine.on("status", (s) => this.emit("status", s));
    const offSoundFont = this.engine.on("soundfont", (p) => this.emit("soundfont", p));
    this.offStatus = () => {
      offStatus();
      offSoundFont();
    };
    const ms = options.mediaSession ?? true;
    this.mediaInfo = ms === false ? false : ms === true ? {} : ms;
    this.media = new MediaSessionBinding(this, () => this.mediaInfo || {});
    this.on("play", () => this.mediaInfo && this.media.claim());
    this.on("pause", () => this.media.update());
    this.on("seek", () => this.media.update());
    this.on("load", () => {
      this.media.updateMetadata();
      this.media.update();
    });
  }

  /**
   * Change what the OS media controls show (see {@link PlayerOptions.mediaSession}); `false` turns them off for
   * this player. Applies right away when this player owns them.
   */
  setMediaSession(info: boolean | MediaSessionInfo): void {
    this.mediaInfo = info === false ? false : info === true ? {} : info;
    if (!this.mediaInfo) this.media.release();
    else if (this.playing) this.media.claim();
    else this.media.updateMetadata();
  }

  /** True while playing (or about to: while the engine loads, or while {@link buffering}). */
  get playing(): boolean {
    return this._playing || this._pending || this._buffering || this.scrubResume;
  }

  /** True while playback waits for audio at the playhead to load (see {@link PlayerSource.progressiveAudio}). */
  get buffering(): boolean {
    return this._buffering;
  }

  /** Resolves once every progressively loaded audio track has finished loading (or failed). */
  audioLoaded(): Promise<void> {
    const pending = [...this.pendingAudio];
    const loaded = this.loader?.whenDone() ?? Promise.resolve();
    return pending.length ? Promise.allSettled(pending).then(() => this.audioLoaded()) : loaded;
  }

  /** Bytes of progressively loaded audio downloaded so far, over all tracks (`total` null while unknown). */
  get audioLoadProgress(): { loaded: number; total: number | null } {
    let loaded = 0, total: number | null = 0;
    for (const t of this.tracks) {
      const pa = this.progressive.get(t);
      if (!pa) continue;
      const p = pa.progress;
      loaded += p.loaded;
      total = p.total === null || total === null ? null : total + p.total;
    }
    return { loaded, total };
  }

  /**
   * True while this player is paused but mirrors a linked player that is playing (see {@link syncTime}): its
   * position advances with that player's clock, and views follow the playhead and glow sounding notes as if it played.
   */
  get following(): boolean {
    return this._following && !this.playing;
  }

  /**
   * @internal Used by {@link syncTime}: move a paused player to another player's position without a seek
   * (no `seek` event, nothing restarts). `running` = that player is playing. No-op while this player plays.
   */
  mirrorTime(time: number, running: boolean): void {
    if (this.playing) return;
    this._following = running;
    this.position = Math.max(0, Math.min(time, this.duration));
    this.emit("timeupdate", { time: this.position });
  }

  /** Current playback position in seconds. */
  get currentTime(): number {
    if (!this._playing) return this.position;
    const t = this.position + (this.engine.now() - this.runStartCtx) * this._rate;
    return Math.max(this.position, Math.min(t, this.duration));
  }

  get playbackRate(): number {
    return this._rate;
  }
  set playbackRate(r: number) {
    const t = this.currentTime;
    this._rate = r;
    if (this._playing) void this.restartAt(t);
    this.media.update();
  }

  /** Load content. Replaces whatever was loaded. */
  async load(source: PlayerSource): Promise<void> {
    const token = ++this.loadToken;
    this.pause();
    this.position = 0;
    this._following = false;
    try {
      let song: MidiSong | null = null;
      if (source.midi) {
        const bytes = await loadBinary(source.midi);
        song = parseMidi(bytes, { name: source.title ?? sourceName(source.midi), ...source.parse });
      } else if (source.notes) {
        song = songFromNotes({ tracks: source.notes, bpm: source.bpm, timeSignature: source.timeSignature, name: source.title });
      }
      const audioList = (source.audio ?? []).map((a) => normalizeAudioSource(a));
      const prog = source.progressiveAudio ?? true;
      const progOpts = typeof prog === "object" ? prog : {};
      const audioTracks = await Promise.all(
        audioList.map(async (a, i): Promise<Track> => {
          if (a.src === undefined) return this.makeStreamTrack(a, i);
          const url = prog !== false ? httpUrl(a.src) : null;
          if (url) return this.makeProgressiveTrack(a, i, await ProgressiveAudio.open(url, progOpts), url);
          const buffer = a.src instanceof AudioBuffer ? a.src : await decodeAudio(await loadBinary(a.src));
          return {
            kind: "audio",
            id: `audio-${i}`,
            index: i,
            name: a.name ?? (sourceName(a.src) || `Audio ${i + 1}`),
            subtitle: a.subtitle ?? "Audio",
            buffer,
            peaks: new Peaks(buffer),
            offset: a.offset ?? 0,
            duration: buffer.duration,
            color: a.color,
            meta: a.meta,
          };
        }),
      );
      if (token !== this.loadToken) return;
      this.progOpts = prog;
      this.apply(source, song, audioTracks, audioList, progOpts);
    } catch (error) {
      this.emit("error", { error });
      throw error;
    }
  }

  /**
   * Empty every track at once, keeping the lanes: MIDI lanes lose their notes, audio tracks become empty streaming
   * tracks (fill them with {@link appendNotes} / {@link appendAudio}, or {@link load} the next song). Track ids,
   * names, colours, mixer state (mute / solo / gain / trim / pan), tempo, beat grid and length stay, so the views keep
   * their layout: e.g. switch songs by `clear()` at once, then `load()` the next one when its data is in. Stops
   * playback, rewinds to 0 and cancels a `load()` still in progress. Emits `load` (and `timeupdate`).
   */
  clear(): void {
    ++this.loadToken;
    const midi = this.tracks.filter((t): t is MidiTrackData & Track => t.kind === "midi");
    const audio = this.tracks.filter((t): t is AudioTrackData & Track => t.kind === "audio");
    let song: MidiSong | null = null;
    if (this.song) {
      // same lanes on the same channels (so mute / solo keep acting on them), no notes; the old tempo map
      song = songFromNotes({ name: this.song.name, tracks: midi.map((t) => ({ isDrum: t.isDrum, program: t.program, channel: t.channels[0] })) });
      song.tempoMap = this.tempoMap;
      song.hasTempo = this.song.hasTempo;
      song.stale = true;
      refreshSongBytes(song);
    }
    const audioList: AudioSource[] = audio.map((t) => ({ subtitle: t.subtitle, offset: t.offset }));
    const audioTracks = audioList.map((a, i) => this.makeStreamTrack(a, i, audio[i].id));
    // same ids (they aren't contiguous once a track was removed), same palette slots
    if (song) {
      song.tracks.forEach((t, i) => (t.id = midi[i].id));
      song.nextLaneId = this.song!.nextLaneId;
    }
    const slots = new Map(this.tracks.map((t) => [t.id, this.paletteIndex(t)]));
    const nextAudioId = this.nextAudioId, nextSlot = this.nextSlot;
    const g = this.beatGrid;
    this.apply({
      title: this.title,
      beatGrid: g ? { beats: g.allBeats, downbeats: g.downbeats, firstBar: g.firstBar } : undefined,
      minDuration: Math.max(this.minDuration, this.duration),
      trackOverrides: Object.fromEntries(this.tracks.map((t) => [t.id, { name: t.name, color: t.color, meta: t.meta, ...this.mixer.get(t.id) }])),
    }, song, audioTracks, audioList, {}, true, (t) => slots.get(t.id));
    this.nextAudioId = nextAudioId;
    this.nextSlot = nextSlot;
  }

  /** Replace the content with a parsed song + audio tracks (the synchronous part of {@link load} / {@link clear}). */
  private apply(
    source: PlayerSource,
    song: MidiSong | null,
    audioTracks: Track[],
    audioList: AudioSource[],
    progOpts: ProgressiveAudioOptions,
    cleared = false,
    slotOf?: (t: Track) => number | undefined,
  ): void {
    this._cleared = cleared; // before any event: views read it while handling "load"
    // play() may have been pressed while this was loading: stop the old song before replacing it
    // (else the clock kept running over the new song with nothing restarted: silence while "playing")
    this.pause();
    this.position = 0;
    this._following = false;

    this.loader?.dispose();
    this.loader = null;
    this._buffering = false;
    this.disposeAudioNodes();
    this.song = song;
    this.title = source.title ?? song?.name ?? "";
    this.tempoMap = song?.tempoMap ?? new TempoMap();
    this.beatGrid = source.beatGrid ? new BeatGrid(source.beatGrid) : null;
    if (this.beatGrid?.isEmpty) this.beatGrid = null;
    if (source.beatSource) this.beatSource = source.beatSource;
    this.tracks = [...(song?.tracks ?? []), ...audioTracks];
    this.retired.clear();
    this.nextAudioId = audioTracks.length;
    this.slots = new WeakMap();
    this.tracks.forEach((t, i) => this.slots.set(t, slotOf?.(t) ?? i));
    this.nextSlot = this.tracks.length;
    this.minDuration = source.minDuration ?? 0;
    const hadLoop = this._loopRange !== null || this._loopMark !== null;
    this._loopRange = normalizeLoop(source.loopRange);
    this._loopMark = null;
    this.mixer.clear();
    for (const t of this.tracks) this.mixer.set(t.id, defaultMix());
    audioList.forEach((a, i) => {
      const m = this.mixer.get(audioTracks[i].id)!;
      if (a.gainDb !== undefined) m.gainDb = a.gainDb;
      if (a.trimDb !== undefined) m.trimDb = a.trimDb;
      if (a.muted) m.muted = true;
    });
    for (const [key, ov] of Object.entries(source.trackOverrides ?? {})) {
      const t = this.tracks.find((tr) => tr.id === key) ?? (/^\d+$/.test(key) ? this.tracks.filter((tr) => tr.kind === "midi")[+key] : undefined);
      if (!t) continue;
      if (ov.name !== undefined) t.name = ov.name;
      if (ov.color !== undefined) t.color = ov.color;
      if (ov.meta !== undefined) t.meta = ov.meta;
      const m = this.mixer.get(t.id)!;
      for (const k of ["muted", "solo", "gainDb", "trimDb", "pan"] as const) if (ov[k] !== undefined) (m as any)[k] = ov[k];
    }
    this.updateDuration();
    this.startLoader(progOpts);
    this.emit("load", { song, tracks: this.tracks });
    if (hadLoop || this._loopRange) this.emitLoopRange();
    // the position went back to 0 without a seek: move the playheads and time displays there too
    this.emit("timeupdate", { time: 0 });
  }

  /** Start / resume playback. Initialises the engine on first call (needs a user gesture). */
  async play(): Promise<void> {
    this.interrupted = false;
    if (this.scrubDepth) {
      // resume once the scrub ends
      if (!this.scrubResume && this.tracks.length) {
        this.scrubResume = true;
        this.emit("play", undefined);
      }
      return;
    }
    if (this._playing || this._pending) return;
    if (!this.tracks.length) return;
    this._following = false;
    this._pending = true;
    this.engine.unlock(); // synchronously, while the gesture is still active
    this.loader?.start(); // preload "metadata": the audio starts downloading now
    this.emit("play", undefined);
    try {
      // audio only: no synthesizer needed, so don't wait for (or spend bandwidth on) the soundfont
      if (this.needsSynth()) await this.engine.init();
      else await this.engine.initAudio();
      if (!this._pending) return; // paused while loading
      this.engine.acquire(this);
      const ctx = this.engine.context!;
      if (ctx.state !== "running") await ctx.resume();
      if (this.song && !this.song.live) await this.engine.loadMidi(this.song.bytes);
      if (!this._pending) return;
      this.position = this.inLoop(this.position);
      if (this.position >= this.duration - 0.01) this.position = 0;
      this._pending = false;
      this.startOrBuffer(this.position);
    } catch (error) {
      this._pending = false;
      this._playing = false;
      this.emit("pause", undefined);
      this.emit("error", { error });
    }
  }

  /** Pause, keeping the position. */
  pause(): void {
    this.interrupted = false;
    if (this.scrubResume) {
      this.scrubResume = false;
      if (!this._playing && !this._pending && !this._buffering) {
        this.emit("pause", undefined);
        return;
      }
    }
    this.halt();
  }

  /** Stop the sound and keep the position; emits "pause" (with `playing` still true while a scrub holds it). */
  private halt(): void {
    if (!this._playing && !this._pending && !this._buffering) return;
    const t = this.currentTime;
    this._pending = false;
    this.setBuffering(false);
    this.stopSources();
    this._playing = false;
    this.position = t;
    cancelAnimationFrame(this.raf);
    this.emit("pause", undefined);
    this.emit("timeupdate", { time: t });
  }

  /** Toggle play/pause. */
  toggle(): Promise<void> | void {
    return this.playing ? this.pause() : this.play();
  }

  /** Pause and rewind to 0. */
  stop(): void {
    this.pause();
    this.seekTo(0, true);
  }

  /**
   * Start a scrub (e.g. dragging the playhead): playback is held silent so the repeated {@link seek}s don't
   * restart the synthesizer and audio over and over (clicks and pops), and resumes at {@link endScrub}.
   * `playing` stays true meanwhile. Calls nest.
   */
  beginScrub(): void {
    if (this.scrubDepth++) return;
    const resume = this._playing || this._pending || this._buffering;
    this.interrupted = false;
    this.scrubResume = resume; // first, so listeners of the "pause" below still see `playing`
    if (resume) this.halt();
    this.emit("scrub", { active: true });
  }

  /** End a scrub started with {@link beginScrub}; playback resumes at the new position if it was playing. */
  endScrub(): void {
    if (!this.scrubDepth || --this.scrubDepth) return;
    if (this.scrubResume) {
      this.scrubResume = false;
      void this.play();
    }
    this.emit("scrub", { active: false });
  }

  /** True between {@link beginScrub} and {@link endScrub}. */
  get scrubbing(): boolean {
    return this.scrubDepth > 0;
  }

  /** Jump to a time in seconds. */
  seek(time: number): void {
    this.seekTo(time, false);
  }

  // ---------------------------------------------------------------- A–B loop

  /** The stretch being repeated (A–B loop), or null. Set it with {@link setLoopRange}. */
  get loopRange(): LoopRange | null {
    return this._loopRange && { ...this._loopRange };
  }

  /** Start set by {@link markLoop} while the end is still open, else null. */
  get loopMark(): number | null {
    return this._loopMark;
  }

  /**
   * Repeat a stretch of the song (A–B loop), or stop doing so with `null`. Playback that reaches its end goes on from
   * its start; playing from before the start leads into it, and playing or seeking past the end goes to its start.
   * Works whether or not {@link loop} is on. The ends may come in either order; a range under 0.05 s counts as `null`.
   * {@link load} replaces it. Emits `looprange`.
   */
  setLoopRange(range: LoopRange | null): void {
    this._loopRange = normalizeLoop(range);
    this._loopMark = null;
    if (this._playing || this._buffering) {
      const now = this.currentTime;
      const t = this.inLoop(now);
      if (t !== now) {
        this.startOrBuffer(t);
        this.emit("timeupdate", { time: t });
      } else this.armLoop();
    }
    this.emitLoopRange();
  }

  /**
   * One-button A–B loop (the `"abLoop"` transport item, the L key): the first call marks the start at `time`, the
   * second sets the end and starts repeating, the third clears the loop. Default `time`: the playhead.
   */
  markLoop(time = this.currentTime): void {
    if (this._loopRange) this.setLoopRange(null);
    else if (this._loopMark !== null) this.setLoopRange({ start: this._loopMark, end: time });
    else if (this.tracks.length) {
      this._loopMark = Math.max(0, Math.min(time, this.duration));
      this.emitLoopRange();
    }
  }

  private emitLoopRange() {
    this.emit("looprange", { range: this.loopRange, mark: this._loopMark });
  }

  /** The A–B loop within the content there is, or null when none of it is. */
  private activeLoop(): LoopRange | null {
    const r = this._loopRange;
    return r && normalizeLoop({ start: Math.min(r.start, this.duration), end: Math.min(r.end, this.duration) });
  }

  /** Where playback at `t` goes on: the loop's start when `t` is at or past its end. */
  private inLoop(t: number): number {
    const r = this.activeLoop();
    return r && t >= r.end - 0.01 ? r.start : t;
  }

  /** Where the note and click schedulers stop: they work ahead, and what follows the loop must not sound. */
  private loopLimit(): number {
    const r = this.activeLoop();
    return r ? r.end - 0.001 : Infinity;
  }

  /**
   * Jump back when the sound reaches the loop's end. A timer on the scheduling clock, not the frame loop: that runs up
   * to a frame plus the output latency late (the next beat would be heard), and not at all in a hidden tab.
   */
  private armLoop() {
    window.clearTimeout(this.loopTimer);
    const r = this.activeLoop();
    if (!this._playing || !r) return;
    const left = (r.end - this.schedTime()) / this._rate - LOOP_EARLY;
    this.loopTimer = window.setTimeout(() => {
      const now = this.activeLoop();
      if (!this._playing || !now) return;
      // early timer, or the content grew
      if ((now.end - this.schedTime()) / this._rate > LOOP_EARLY + 0.001) return this.armLoop();
      this.startOrBuffer(now.start);
      this.emit("timeupdate", { time: now.start });
    }, Math.max(0, left * 1000));
  }

  private seekTo(time: number, stop: boolean): void {
    let t = Math.max(0, Math.min(time, this.duration));
    if (this._playing || this._buffering) this.startOrBuffer((t = this.inLoop(t)));
    else this.position = t;
    this.loader?.start();
    this.loader?.refocus();
    this.emit("seek", stop ? { time: t, stop: true } : { time: t });
    this.emit("timeupdate", { time: t });
  }

  /**
   * @internal Engine callback: the OS suspended the audio context (Dynamic Island / lock-screen pause, phone call,
   * Siri…) or resumed it. Keep the clock in step with what is audible: pause, and play again when it resumes.
   */
  contextStateChanged(state: string): void {
    if (state === "running") {
      if (this.interrupted) void this.play();
    } else if (this._playing || this._pending || this._buffering) {
      // also while waiting for audio / the synth: it would otherwise start once that arrives, on a context the OS paused
      this.pause();
      this.interrupted = true;
    }
  }

  /** @internal Engine callback: another player took over. */
  releaseEngine(): void {
    if (this._playing || this._pending || this._buffering) this.pause();
  }

  /** MIDI needs the synthesizer (and its soundfont); audio tracks alone don't. */
  private needsSynth(): boolean {
    return this.song !== null;
  }

  /** MIDI appeared while playing without the synthesizer: start it, and the notes join in once it is ready. */
  private ensureSynth() {
    if (this.engine.synth) return;
    void this.engine.init().then(
      () => {
        if (this._playing && this.engine.isOwner(this)) void this.restartAt(this.currentTime);
      },
      (error) => this.emit("error", { error }),
    );
  }

  private async restartAt(t: number) {
    const engine = this.engine;
    const seq = engine.sequencer; // null while playing audio only
    const ctx = engine.context!;
    this.stopSources();
    this.applyMixer();
    this.position = t;
    if (seq) {
      if (this.song?.live) {
        seq.pause();
      } else if (this.song && t < this.song.duration) {
        seq.playbackRate = this._rate;
        // Seek while paused, then play: the seek clears the notes held at pause (play-then-seek would retrigger
        // them, audibly). Exact only with patches/spessasynth_core/0001 (upstream resumes at the next event's time).
        seq.currentTime = t;
        seq.play();
      } else {
        seq.pause();
      }
    }
    this.runStartCtx = ctx.currentTime;
    this.startSources(t);
    this._playing = true;
    if (this.song?.live) this.startLive();
    this.startMetronome(t);
    this.armLoop();
    this.media.update();
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this._playing) return;
      const now = this.currentTime;
      if (now >= this.duration - 0.001) {
        const range = this.activeLoop();
        if (this.loop || range) {
          const t = range?.start ?? 0;
          this.startOrBuffer(t);
          this.emit("timeupdate", { time: t });
          return;
        }
        this.pause();
        this.position = this.duration;
        this.emit("ended", undefined);
        return;
      }
      if (!this.audioReadyAt(now, BUFFER_LOW * this._rate)) {
        this.enterBuffering(now);
        return;
      }
      this.emit("timeupdate", { time: now });
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- progressive audio

  /** Start playing at `t`, or wait there if audio at `t` isn't loaded yet. */
  private startOrBuffer(t: number) {
    if (this.audioReadyAt(t, BUFFER_RESUME * this._rate)) {
      this.setBuffering(false);
      void this.restartAt(t);
    } else this.enterBuffering(t);
  }

  private enterBuffering(t: number) {
    this.stopSources();
    this._playing = false;
    cancelAnimationFrame(this.raf);
    this.position = t;
    this.setBuffering(true);
    this.loader?.refocus();
    this.emit("timeupdate", { time: t });
  }

  private setBuffering(on: boolean) {
    if (this._buffering === on) return;
    this._buffering = on;
    this.media.update();
    this.emit("buffering", { buffering: on });
  }

  /** While buffering: continue once enough audio is there. */
  private checkResume() {
    if (!this._buffering || !this.engine.isOwner(this)) return;
    if (this.audioReadyAt(this.position, BUFFER_RESUME * this._rate)) {
      this.setBuffering(false);
      void this.restartAt(this.position);
    }
  }

  /** Whether every audible progressively loaded track can play [t, t + ahead] (timeline seconds). Muted tracks don't stall playback. */
  private audioReadyAt(t: number, ahead: number): boolean {
    for (const tr of this.tracks) {
      const pa = this.progressive.get(tr);
      if (!pa || pa.complete || tr.kind !== "audio" || !this.isAudible(tr.id) || this.joining.has(tr)) continue;
      if (pa.format && t + ahead < tr.offset) continue;
      if (!pa.readyAt(t - tr.offset, ahead)) return false;
    }
    return true;
  }

  private makeProgressiveTrack(a: AudioSource, index: number, pa: ProgressiveAudio, url: string): AudioTrackData & Track {
    pa.offset = a.offset ?? 0;
    const track = {
      kind: "audio",
      id: `audio-${index}`,
      index,
      name: a.name ?? (sourceName(url) || `Audio ${index + 1}`),
      subtitle: a.subtitle ?? "Audio",
      get buffer() {
        return pa.buffer();
      },
      peaks: pa.peaks,
      offset: pa.offset,
      duration: pa.duration,
      loading: true,
      color: a.color,
      meta: a.meta,
    } as AudioTrackData & Track;
    this.progressive.set(track, pa);
    return track;
  }

  private startLoader(options: ProgressiveAudioOptions) {
    const tracks = this.tracks.filter((t): t is AudioTrackData & Track => this.progressive.has(t));
    if (!tracks.length) return;
    const loader = (this.loader = new AudioLoader(() => this.currentTime, options));
    for (const t of tracks) this.attachProgressive(loader, t, this.progressive.get(t)!);
    loader.pump();
  }

  /** Hand a progressive track to the loader: its pieces are scheduled / shown as they arrive. */
  private attachProgressive(loader: AudioLoader, t: AudioTrackData & Track, pa: ProgressiveAudio) {
    {
      pa.listener = {
        segment: (seg) => {
          if (this.loader !== loader) return;
          if (this._playing && this.engine.isOwner(this) && this.engine.context) this.scheduleSegment(t, seg);
          this.emit("audio", { trackId: t.id, start: t.offset + seg.start / pa.sampleRate, end: t.offset + (seg.start + seg.buffer.length) / pa.sampleRate });
          this.checkResume();
        },
        moved: () => {
          if (this.loader !== loader) return;
          if (this._playing && this.engine.isOwner(this)) void this.restartAt(this.currentTime);
          this.emit("audio", { trackId: t.id, start: t.offset, end: t.offset + t.duration, refresh: true });
        },
        complete: () => {
          if (this.loader !== loader) return;
          const wasWhole = !pa.format;
          t.loading = false;
          t.peaks = pa.peaks;
          if (t.duration !== pa.duration) {
            t.duration = pa.duration;
            this.updateDuration();
          }
          // a file decoded only now (format not progressive) starts sounding mid-run
          if (wasWhole && this._playing && this.engine.isOwner(this) && this.engine.context) this.scheduleSegment(t, pa.segments[0]);
          this.emit("audio", { trackId: t.id, start: t.offset, end: t.offset + t.duration, refresh: !wasWhole });
          this.emit("audioloaded", { trackId: t.id });
          this.checkResume();
        },
        error: (error) => {
          if (this.loader !== loader) return;
          this.emit("error", { error });
          this.checkResume();
        },
      };
      loader.add(pa, () => this.isAudible(t.id)); // muted tracks load after the audible ones
    }
  }

  /** Play a loaded piece of a progressive track at its place on the timeline (the rest of it, if already begun). */
  private scheduleSegment(t: AudioTrackData, seg: AudioSegment) {
    if (this.scheduledSegs.has(seg)) return;
    this.ensureAudioNodes();
    const nodes = this.audioNodes.get(t.id);
    if (!nodes) return;
    const ctx = this.engine.context!;
    const rate = this._rate;
    const segStart = t.offset + seg.start / seg.buffer.sampleRate;
    const when = this.runStartCtx + (segStart - this.position) / rate;
    const late = Math.max(0, (ctx.currentTime - when) * rate);
    if (late >= seg.buffer.duration) return;
    this.scheduledSegs.add(seg);
    const src = ctx.createBufferSource();
    src.buffer = seg.buffer;
    src.playbackRate.value = rate;
    src.connect(nodes.gain);
    src.start(Math.max(when, ctx.currentTime), late);
    this.trackSource(nodes, src);
  }

  private ensureAudioNodes() {
    const ctx = this.engine.context!;
    for (const t of this.tracks) {
      if (t.kind !== "audio" || this.audioNodes.has(t.id)) continue;
      // start at the mixer's values: applyMixer() only reaches nodes that already exist, and the first play
      // creates them after it has run (a muted track would otherwise sound at full gain until the next mixer change)
      const gain = ctx.createGain();
      gain.gain.value = this.audioGain(t.id);
      const pan = ctx.createStereoPanner();
      pan.pan.value = this.mixer.get(t.id)?.pan ?? 0;
      gain.connect(pan).connect(this.engine.output!);
      this.audioNodes.set(t.id, { gain, pan, srcs: [] });
    }
  }

  private startSources(t: number) {
    this.ensureAudioNodes();
    const ctx = this.engine.context!;
    for (const tr of this.tracks) {
      if (tr.kind !== "audio") continue;
      const pa = this.progressive.get(tr);
      if (pa && !pa.complete) {
        // still loading: the pieces that are there (the rest is scheduled as it arrives)
        for (const seg of pa.segments) this.scheduleSegment(tr, seg);
        continue;
      }
      if (tr.duration <= 0) continue; // nothing there yet (empty stream, a source still loading)
      const nodes = this.audioNodes.get(tr.id)!;
      const local = t - tr.offset;
      if (local >= tr.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = tr.buffer;
      src.playbackRate.value = this._rate;
      src.connect(nodes.gain);
      const when = ctx.currentTime + Math.max(0, -local) / this._rate;
      src.start(when, Math.max(0, local));
      this.trackSource(nodes, src);
    }
  }

  private stopSources() {
    window.clearTimeout(this.loopTimer);
    this.scheduledSegs = new WeakSet();
    for (const n of this.audioNodes.values()) {
      for (const src of n.srcs) {
        try {
          src.stop();
        } catch {}
        src.disconnect();
      }
      n.srcs = [];
    }
    this.stopLive();
    this.stopMetronome();
    if (this.engine.isOwner(this)) this.engine.sequencer?.pause();
  }

  // ---------------------------------------------------------------- live (note) playback

  /** Song time on the audio clock that schedules events (ahead of `currentTime` by the output latency). */
  private schedTime(): number {
    return this.position + (this.engine.context!.currentTime - this.runStartCtx) * this._rate;
  }

  private startLive() {
    window.clearInterval(this.liveTimer);
    if (!this.engine.synth) return this.ensureSynth();
    this.liveStarted = new WeakSet();
    this.liveOffs = [];
    this.liveQueued = [];
    for (const t of this.tracks) if (t.kind === "midi") this.setupLiveChannels(t, true);
    this.liveTick();
    this.liveTimer = window.setInterval(() => this.liveTick(), 25);
  }

  private setupLiveChannels(t: MidiTrackData, reset: boolean) {
    const synth = this.engine.synth!;
    // the worklet creates missing channels before handling the messages below (same port, in order)
    this.engine.ensureChannels(Math.max(0, ...t.channels) + 1);
    for (const ch of t.channels) {
      if (reset) synth.controllerChange(ch, 121 as never, 0); // reset controllers left over from a previous file
      if (!t.isDrum) synth.programChange(ch, t.program);
    }
  }

  /** Schedule notes starting within the next ~150 ms (and the note-offs that fall in that window). */
  private liveTick() {
    if (!this._playing || !this.song?.live || !this.engine.isOwner(this) || !this.engine.synth) return;
    const synth = this.engine.synth;
    const ctx = this.engine.context!;
    const rate = this._rate;
    const now = this.schedTime();
    const horizon = Math.min(now + LIVE_LOOKAHEAD * rate, this.loopLimit());
    const toCtx = (songTime: number) => this.runStartCtx + (songTime - this.position) / rate;
    const minCtx = ctx.currentTime;
    // channels requested by setupLiveChannels/applyMixer arrived: give them their mute/gain/pan
    if (synth.midiChannels.length !== this.mixedChannels) this.applyMixer();
    const ready = synth.midiChannels.length;
    if (this.liveQueued.length) this.liveQueued = this.liveQueued.filter((q) => q.at > minCtx);
    for (const t of this.tracks) {
      if (t.kind !== "midi") continue;
      const notes = t.notes;
      // first note starting at or after now - 40 ms (late arrivals still sound)
      let a = 0, b = notes.length;
      const from = now - 0.04;
      while (a < b) {
        const m = (a + b) >> 1;
        if (notes[m].start < from) a = m + 1;
        else b = m;
      }
      for (let i = a; i < notes.length && notes[i].start < horizon; i++) {
        const n = notes[i];
        if (this.liveStarted.has(n)) continue;
        if (n.channel >= ready) continue; // not muted yet (channel still being created): try again next tick
        this.liveStarted.add(n);
        const at = Math.max(minCtx, toCtx(n.start));
        synth.noteOn(n.channel, n.pitch, n.velocity, { time: at });
        if (at > minCtx) this.liveQueued.push({ ch: n.channel, pitch: n.pitch, at });
        this.liveOffs.push({ ch: n.channel, pitch: n.pitch, at: Math.max(minCtx, toCtx(n.end)) });
      }
    }
    const offHorizon = toCtx(horizon);
    if (this.liveOffs.length) {
      const keep: typeof this.liveOffs = [];
      for (const o of this.liveOffs) {
        if (o.at <= offHorizon) synth.noteOff(o.ch, o.pitch, { time: o.at });
        else keep.push(o);
      }
      this.liveOffs = keep;
    }
  }

  private stopLive() {
    if (!this.liveTimer) return;
    window.clearInterval(this.liveTimer);
    this.liveTimer = 0;
    this.liveOffs = [];
    const engine = this.engine;
    if (!engine.isOwner(this) || !engine.synth || !engine.context) return;
    // Note-ons already queued in the synth (up to LIVE_LOOKAHEAD ahead) can't be unscheduled:
    // release each one right after it fires.
    const synth = engine.synth;
    synth.stopAll(true);
    const now = engine.context.currentTime;
    for (const q of this.liveQueued) if (q.at > now) synth.noteOff(q.ch, q.pitch, { time: q.at + 0.002 });
    this.liveQueued = [];
  }

  // ---------------------------------------------------------------- metronome

  /** Current metronome settings; `source` is the one in effect (its own, else {@link beatSource}). */
  get metronome(): MetronomeState {
    return { ...(this.metro as Omit<MetronomeState, "source">), source: this.metro.source ?? this.beatSource };
  }

  /**
   * Change metronome settings (partial), e.g. `setMetronome({ enabled: true })`. Emits `metronome`.
   * `source: undefined` (passed explicitly) makes the clicks follow {@link beatSource} again.
   */
  setMetronome(patch: MetronomeOptions): void {
    const resetSource = "source" in patch && patch.source === undefined;
    this.metro = { ...this.metro, ...stripUndefined(patch) };
    if (resetSource) delete this.metro.source;
    this.restartMetronome();
    this.emit("metronome", { metronome: this.metronome });
  }

  /**
   * Metronome click times in [t0, t1) for the current settings (or `source` override). Empty when the source has no
   * data: `"midi"` needs a song with tempo, `"beats"` a beat grid. Used for playback and export.
   */
  metronomeClicks(t0: number, t1: number, source = this.metronome.source, subdivision = this.metronome.subdivision): MetronomeClick[] {
    const tempoMap = this.song && this.song.hasTempo !== false ? this.tempoMap : null;
    return metronomeClicks(t0, t1, { tempoMap, beatGrid: this.beatGrid }, source, subdivision);
  }

  /** Reschedule upcoming clicks from now (settings or beat grid changed while playing). */
  private restartMetronome() {
    if (!this._playing || !this.engine.isOwner(this) || !this.engine.context) return;
    const from = this.schedTime();
    this.stopMetronome();
    this.startMetronome(from);
  }

  private startMetronome(t: number) {
    window.clearInterval(this.metroTimer);
    this.metroTimer = 0;
    if (!this.metro.enabled || !this.engine.isOwner(this) || !this.engine.context) return;
    const ctx = this.engine.context;
    if (!this.metroGain || this.metroGain.context !== ctx) {
      this.metroGain?.disconnect();
      this.metroGain = ctx.createGain();
      this.metroGain.connect(this.engine.output!);
    }
    this.metroGain.gain.setTargetAtTime(dbToGain(this.metronome.gainDb), ctx.currentTime, 0.005);
    this.metroNext = t;
    this.metroTick();
    this.metroTimer = window.setInterval(() => this.metroTick(), 25);
  }

  private metroTick() {
    if (!this._playing || !this.engine.isOwner(this) || !this.metroGain) return;
    const ctx = this.engine.context!;
    const rate = this._rate;
    const horizon = Math.min(this.schedTime() + LIVE_LOOKAHEAD * rate, this.duration, this.loopLimit());
    if (horizon <= this.metroNext) return;
    const clicks = this.metronomeClicks(this.metroNext, horizon);
    this.metroNext = horizon;
    if (!clicks.length) return;
    const m = this.metronome;
    const key = `${ctx.sampleRate}:${m.frequency}:${m.accentFrequency}`;
    if (!this.metroBufs || this.metroBufs.ctx !== ctx || this.metroBufs.key !== key) {
      this.metroBufs = { key, ctx, normal: makeClickBuffer(ctx, m.frequency), accent: makeClickBuffer(ctx, m.accentFrequency) };
    }
    for (const c of clicks) {
      const at = this.runStartCtx + (c.time - this.position) / rate;
      if (at < ctx.currentTime - 0.01) continue;
      const src = ctx.createBufferSource();
      src.buffer = c.level === 0 && m.accent ? this.metroBufs.accent : this.metroBufs.normal;
      const g = ctx.createGain();
      g.gain.value = clickGain(c.level, m.accent);
      src.connect(g).connect(this.metroGain);
      src.start(Math.max(at, ctx.currentTime));
      this.metroSrcs.push(src);
      src.onended = () => {
        const i = this.metroSrcs.indexOf(src);
        if (i >= 0) this.metroSrcs.splice(i, 1);
        g.disconnect();
      };
    }
  }

  private stopMetronome() {
    window.clearInterval(this.metroTimer);
    this.metroTimer = 0;
    for (const src of this.metroSrcs) {
      try {
        src.stop();
      } catch {}
      src.disconnect();
    }
    this.metroSrcs = [];
  }

  // ---------------------------------------------------------------- streaming content

  private updateDuration() {
    this.duration = Math.max(
      this.song?.duration ?? 0,
      this.minDuration,
      ...this.tracks.map((t) => (t.kind === "audio" ? t.offset + t.duration : 0)),
    );
    if (this._playing) this.armLoop(); // more (or less) of the A–B loop may have content now
  }

  /**
   * Add a MIDI lane at runtime. It goes after the existing MIDI lanes (MIDI lanes always come before audio tracks),
   * or where `at` / `before` / `after` say ({@link TrackPosition}; an unknown `before` / `after` id throws). Creates an
   * empty song first if nothing is loaded. Emits `tracks`. Returns the new lane.
   */
  addTrack(input: NoteTrackInput & TrackPosition = {}): MidiTrackData & Track {
    const k = this.placeIndex("midi", this.tracks.filter((t) => t.kind === "midi"), input);
    if (!this.song) {
      this.song = songFromNotes({ tracks: [], name: this.title || undefined });
      this.tempoMap = this.song.tempoMap;
    }
    // while a file song plays through the sequencer, a removed lane's channel still carries its events until reloaded
    const nextId = this.song.nextLaneId;
    const track = addNoteTrack(this.song, { ...input, notes: undefined }, this.song.live ? [] : this.retired) as MidiTrackData & Track;
    if (this.replacing) {
      // replaceTrack: the lane takes the old one's id, and no new id is used up
      track.id = this.replacing;
      this.song.nextLaneId = nextId;
    }
    const lanes = this.song.tracks.slice(0, -1) as (MidiTrackData & Track)[]; // addNoteTrack appended it
    lanes.splice(k, 0, track);
    this.order("midi", lanes);
    this.slots.set(track, this.nextSlot++);
    this.mixer.set(track.id, defaultMix());
    if (this._playing && this.engine.isOwner(this) && !this.engine.synth) this.ensureSynth();
    else if (this._playing && this.engine.isOwner(this) && this.engine.synth) {
      if (this.liveTimer) {
        this.setupLiveChannels(track, true);
        this.applyMixer();
      } else this.restartLiveIfNeeded();
    }
    if (!this.replacing) this.emit("tracks", { tracks: this.tracks, added: track });
    if (input.notes?.length) this.appendNotes(track.id, input.notes);
    return track;
  }

  /**
   * Add notes to a MIDI lane at runtime, e.g. as a model generates them. They are heard right away if
   * playback is at (or reaches) their time, and views animate them in. Emits `notes`.
   * Times are seconds; notes may arrive in any order (appending in time order is fastest).
   *
   * `track` picks the lane, which is **created on first use** (emitting `tracks`) if it doesn't exist yet, so
   * a song can start with no lanes and grow instruments as the model introduces them:
   * - a string: a track id (`"midi-0"`) or a lane name; an unknown name creates a piano lane with that name.
   * - a {@link NoteTrackInput}: matched by name (default: the GM instrument name, or "Drums"); created with
   *   its program / isDrum / channel / color if missing. Its `notes` field is ignored.
   */
  appendNotes(track: string | (NoteTrackInput & TrackPosition), notes: NoteInput[]): Note[] {
    const lane = this.findOrCreateLane(track);
    const song = this.song!;
    const wasLive = song.live;
    const added = insertNotes(song, lane, notes);
    const now = performance.now();
    for (const n of added) this.born.set(n, now);
    this.updateDuration();
    if (!wasLive && this._playing) this.restartLiveIfNeeded();
    this.emit("notes", { trackId: lane.id, notes: added });
    return added;
  }

  /** The MIDI lane `track` refers to (see {@link appendNotes}), creating it if needed. */
  lane(track: string | (NoteTrackInput & TrackPosition)): MidiTrackData & Track {
    return this.findOrCreateLane(track);
  }

  private findOrCreateLane(track: string | (NoteTrackInput & TrackPosition)): MidiTrackData & Track {
    const midi = this.tracks.filter((t): t is MidiTrackData & Track => t.kind === "midi");
    if (typeof track === "string") {
      return midi.find((t) => t.id === track) ?? midi.find((t) => t.name === track) ?? this.addTrack({ name: track });
    }
    const isDrum = track.isDrum ?? false;
    const name = track.name ?? (isDrum ? "Drums" : GM_PROGRAM_NAMES[track.program ?? 0]);
    return midi.find((t) => t.name === name) ?? this.addTrack({ ...track, name, notes: undefined });
  }

  /** Milliseconds since `note` was added with {@link appendNotes} (Infinity for loaded notes). Used for animations. */
  noteAge(note: Note): number {
    const b = this.born.get(note);
    return b === undefined ? Infinity : performance.now() - b;
  }

  /** Bring `song.bytes` up to date after runtime additions (used by MIDI / audio export). */
  syncSongBytes(): void {
    if (this.song) refreshSongBytes(this.song);
  }

  // ---------------------------------------------------------------- streaming audio

  private makeStreamTrack(a: AudioSource, index: number, id = `audio-${index}`): AudioTrackData & Track {
    const stream = new AudioStream(a.sampleRate ?? 44100, a.channels ?? 0);
    const peaks = new Peaks({ sampleRate: stream.sampleRate });
    const track = {
      kind: "audio",
      id,
      index,
      name: a.name ?? `Audio ${index + 1}`,
      subtitle: a.subtitle ?? "Audio",
      get buffer() {
        return stream.toBuffer();
      },
      peaks,
      offset: a.offset ?? 0,
      duration: 0,
      streaming: true,
      color: a.color,
      meta: a.meta,
    } as AudioTrackData & Track;
    this.streams.set(track, stream);
    return track;
  }

  /**
   * Add an audio track at runtime. It goes after all other tracks, or where `at` / `before` / `after` say among the
   * audio tracks ({@link TrackPosition}; an unknown `before` / `after` id throws). Emits `tracks`. Returns the new track.
   *
   * - With `src` (URL / bytes / File / AudioBuffer): the track is there at once (`loading: true`, empty waveform) and
   *   its audio loads in the background: an http(s) URL progressively, in byte-range chunks starting at the playhead,
   *   like {@link PlayerSource.progressiveAudio} (`progressiveAudio` here: options, or `false` to download and decode
   *   it whole; default true, with the chunk options of the last `load()` if it gave any), the waveform filling in as
   *   they arrive (`audio` events, then `audioloaded`); bytes / File / blob: URLs are decoded whole. Its length is known once the file header is read. While
   *   playing, it joins as its audio arrives and never makes playback wait (`buffering`). A failed load emits `error`
   *   and leaves an empty track.
   * - Without `src`: an empty streaming track, to fill with {@link appendAudio}.
   */
  addAudioTrack(input: AudioSource & TrackPosition & { progressiveAudio?: boolean | ProgressiveAudioOptions } = {}): AudioTrackData & Track {
    const audio = this.tracks.filter((t): t is AudioTrackData & Track => t.kind === "audio");
    const k = this.placeIndex("audio", audio, input);
    const n = this.replacing ? -1 : this.nextAudioId++;
    const id = this.replacing ?? `audio-${n}`;
    if (input.src !== undefined) return this.addSourceTrack(input as AudioSource & { src: BinarySource | AudioBuffer }, audio, k, id, `Audio ${n + 1}`, input.progressiveAudio);
    const track = this.makeStreamTrack({ ...input, name: input.name ?? `Audio ${n + 1}` }, k, id);
    audio.splice(k, 0, track);
    this.order("audio", audio);
    this.slots.set(track, this.nextSlot++);
    this.mixer.set(track.id, { ...defaultMix(), muted: !!input.muted, gainDb: input.gainDb ?? 0, trimDb: input.trimDb ?? 0 });
    if (this.engine.isOwner(this) && this.engine.context) {
      this.ensureAudioNodes();
      this.applyMixer();
    }
    if (!this.replacing) this.emit("tracks", { tracks: this.tracks, added: track });
    return track;
  }

  /** {@link addAudioTrack} with a `src`: the track at once, its audio in the background. */
  private addSourceTrack(
    a: AudioSource & { src: BinarySource | AudioBuffer },
    audio: (AudioTrackData & Track)[],
    k: number,
    id: string,
    fallbackName: string,
    progressive: boolean | ProgressiveAudioOptions = typeof this.progOpts === "object" ? this.progOpts : true,
  ): AudioTrackData & Track {
    const src = a.src;
    let buffer: AudioBuffer | null = src instanceof AudioBuffer ? src : null;
    let pa: ProgressiveAudio | null = null;
    const track = {
      kind: "audio",
      id,
      index: k,
      name: a.name ?? (src instanceof AudioBuffer ? "" : sourceName(src)) ?? fallbackName,
      subtitle: a.subtitle ?? "Audio",
      get buffer() {
        // nothing loaded yet (or the load failed): one sample of silence
        return pa ? pa.buffer() : (buffer ?? new AudioBuffer({ length: 1, sampleRate: 44100 }));
      },
      peaks: buffer ? new Peaks(buffer) : new Peaks({ sampleRate: 44100 }),
      offset: a.offset ?? 0,
      duration: buffer?.duration ?? 0,
      loading: !buffer,
      color: a.color,
      meta: a.meta,
    } as AudioTrackData & Track;
    if (!track.name) track.name = fallbackName;
    audio.splice(k, 0, track);
    this.order("audio", audio);
    this.slots.set(track, this.nextSlot++);
    this.mixer.set(track.id, { ...defaultMix(), muted: !!a.muted, gainDb: a.gainDb ?? 0, trimDb: a.trimDb ?? 0 });
    this.joining.add(track);
    if (this.engine.isOwner(this) && this.engine.context) {
      this.ensureAudioNodes();
      this.applyMixer();
    }
    this.updateDuration();
    if (!this.replacing) this.emit("tracks", { tracks: this.tracks, added: track });
    if (buffer) {
      // already decoded: like a loaded track (sounds from the current position when playing)
      if (this._playing && this.engine.isOwner(this) && this.engine.context) this.scheduleSegment(track, { start: 0, buffer } as AudioSegment);
      return track;
    }
    const alive = () => this.tracks.includes(track);
    const url = progressive !== false ? httpUrl(src) : null;
    const opts = typeof progressive === "object" ? progressive : {};
    const job = (async () => {
      if (url) {
        const p = await ProgressiveAudio.open(url, opts);
        if (!alive()) return;
        p.offset = track.offset;
        pa = p;
        this.progressive.set(track, p);
        track.peaks = p.peaks;
        track.duration = p.duration;
        this.updateDuration();
        this.emit("audio", { trackId: track.id, start: track.offset, end: track.offset + track.duration, refresh: true });
        // a loader of its own if none is running: it starts downloading now (whatever the last load()'s preload)
        const loader = (this.loader ??= new AudioLoader(() => this.currentTime, { ...opts, preload: "auto" }));
        this.attachProgressive(loader, track, p);
        loader.pump();
        return;
      }
      const decoded = await decodeAudio(await loadBinary(src as BinarySource));
      if (!alive()) return;
      buffer = decoded;
      track.peaks = new Peaks(decoded);
      track.duration = decoded.duration;
      track.loading = false;
      this.updateDuration();
      if (this._playing && this.engine.isOwner(this) && this.engine.context) this.scheduleSegment(track, { start: 0, buffer: decoded } as AudioSegment);
      this.emit("audio", { trackId: track.id, start: track.offset, end: track.offset + track.duration });
      this.emit("audioloaded", { trackId: track.id });
    })().catch((error) => {
      if (!alive()) return;
      track.loading = false;
      this.emit("error", { error });
    });
    this.pendingAudio.add(job);
    void job.finally(() => this.pendingAudio.delete(job));
    return track;
  }

  /**
   * Append PCM to a streaming audio track, e.g. as a model generates audio. Chunks are laid end to end from the
   * track's `offset`; they are heard right away if playback is at (or reaches) them, and the waveform grows.
   * A chunk that arrives after playback already passed its start plays from the current position.
   * Emits `audio`.
   *
   * `track` picks the track, which is **created on first use** (emitting `tracks`) if it doesn't exist yet:
   * - a string: a track id (`"audio-0"`) or a track name; an unknown name creates a track with that name
   *   (44.1 kHz; pass an object to set the sample rate).
   * - an `AudioSource` without `src`: matched by name (default "Audio"); created with its sampleRate /
   *   channels / offset / color / gainDb / trimDb if missing.
   * See {@link AudioChunk} for the sample formats.
   */
  appendAudio(track: string | (Omit<AudioSource, "src"> & TrackPosition), chunk: AudioChunk): void {
    const t = this.findOrCreateAudio(track);
    const stream = this.streams.get(t);
    if (!stream) throw new Error(`[midilane] appendAudio: "${t.id}" is not a streaming audio track`);
    const startSec = stream.duration;
    const chans = stream.append(chunk);
    if (!chans.length) return;
    t.peaks.append(chans);
    t.duration = stream.duration;
    this.updateDuration();
    if (this._playing && this.engine.isOwner(this) && this.engine.context) this.scheduleChunk(t, stream, chans, startSec);
    this.emit("audio", { trackId: t.id, start: t.offset + startSec, end: t.offset + t.duration });
  }

  private findOrCreateAudio(track: string | (Omit<AudioSource, "src"> & TrackPosition)): AudioTrackData & Track {
    const audio = this.tracks.filter((t): t is AudioTrackData & Track => t.kind === "audio");
    if (typeof track === "string") {
      return audio.find((t) => t.id === track) ?? audio.find((t) => t.name === track) ?? this.addAudioTrack({ name: track });
    }
    const name = track.name ?? "Audio";
    return audio.find((t) => t.name === name) ?? this.addAudioTrack({ ...track, name });
  }

  /**
   * Move a track to another place among the tracks of its kind (MIDI lanes stay before audio tracks): `to` is an
   * index among them, or a {@link TrackPosition}, counted without the moved track (`at: 0` = first). Only the order
   * changes: playback goes on untouched, and ids, mixer state and colours stay. Views show the new order (the
   * arrangement rows slide there, animated by `trackAnimation`). Emits `tracks` with `moved` (nothing if the track is
   * already there). Returns the track, or null for an unknown id; an unknown `before` / `after` id throws.
   *
   * The MIDI export follows the new order for songs built from notes or edited at runtime; a MIDI file loaded and
   * not otherwise changed is exported as it is.
   */
  moveTrack(track: string | Track, to: number | TrackPosition): Track | null {
    const t = typeof track === "string" ? this.tracks.find((tr) => tr.id === track) : this.tracks.includes(track) ? track : undefined;
    if (!t) return null;
    const list = this.tracks.filter((tr) => tr.kind === t.kind);
    const from = list.indexOf(t);
    list.splice(from, 1);
    const pos = typeof to === "number" ? { at: to } : to;
    if ((pos.before ?? pos.after) === t.id) return t; // relative to itself: stays
    const k = this.placeIndex(t.kind, list, pos);
    if (k === from) return t;
    list.splice(k, 0, t);
    this.order(t.kind, list);
    if (t.kind === "midi" && this.song?.live) this.song.stale = true;
    this.emit("tracks", { tracks: this.tracks, moved: t });
    return t;
  }

  /** Index in `list` (the tracks of one kind, without the one being placed) that `pos` asks for; default: the end. */
  private placeIndex(kind: Track["kind"], list: Track[], pos: TrackPosition): number {
    const ref = pos.before ?? pos.after;
    if (ref !== undefined) {
      const i = list.findIndex((t) => t.id === ref);
      if (i < 0) throw new Error(`[midilane] no ${kind === "midi" ? "MIDI" : "audio"} track "${ref}" to place a track ${pos.before !== undefined ? "before" : "after"}`);
      return pos.before !== undefined ? i : i + 1;
    }
    if (pos.at !== undefined && Number.isFinite(pos.at)) return Math.max(0, Math.min(list.length, Math.round(pos.at)));
    return list.length;
  }

  /** Make `list` the order of the tracks of `kind` (song lanes too), renumbering their `index`. */
  private order(kind: Track["kind"], list: Track[]) {
    list.forEach((t, i) => (t.index = i));
    if (kind === "midi" && this.song) this.song.tracks.splice(0, Infinity, ...(list as MidiTrackData[]));
    const midi = kind === "midi" ? list : this.tracks.filter((t) => t.kind === "midi");
    const audio = kind === "audio" ? list : this.tracks.filter((t) => t.kind === "audio");
    this.tracks.splice(0, Infinity, ...midi, ...audio);
  }

  /**
   * Remove a track at runtime (a MIDI lane or an audio track), by id or by the track object. Playback goes on: the
   * other tracks keep sounding without a restart, the removed one falls silent right away (an audio track fades out
   * over a few ms). The other tracks keep their ids, mixer state and palette colours; a removed id is never given to
   * a new track. Views drop the track (animated, like an added one). Emits `tracks` with `removed`. Returns the
   * removed track, or null if there is none with that id.
   *
   * A MIDI lane of a loaded file is taken out of the file too (export, the next play): its notes, controllers and
   * program changes go, the other lanes keep theirs. When the lane shares a synth channel with another lane (e.g. two
   * SMF tracks on one channel), a file song playing at that moment is reloaded at the current position, which leaves
   * a short gap in the MIDI (audio tracks are not affected).
   */
  removeTrack(track: string | Track): Track | null {
    const t = typeof track === "string" ? this.tracks.find((tr) => tr.id === track) : this.tracks.includes(track) ? track : undefined;
    if (!t) return null;
    this.tracks.splice(this.tracks.indexOf(t), 1);
    this.mixer.delete(t.id);
    if (t.kind === "midi") this.removeLane(t);
    else this.removeAudio(t);
    this.updateDuration();
    this.applyMixer(); // mutes the freed channels; the loader and a pending resume forget the track
    if (!this.replacing) this.emit("tracks", { tracks: this.tracks, removed: t });
    return t;
  }

  /**
   * Give a track new content at runtime, keeping its id, its place, its mixer state (mute / solo / fader / trim /
   * pan) and its colour: e.g. swap an audio track to another take, or a MIDI lane to another set of notes. Same as
   * {@link removeTrack} then {@link addTrack} / {@link addAudioTrack} in its place, without the interruption: playback
   * goes on, the old content falls silent at once (audio fades out over a few ms) and the new one is heard from the
   * current position (an audio `src` loads in the background as with `addAudioTrack`; streamed content can follow
   * with {@link appendNotes} / {@link appendAudio} on the same id).
   *
   * `input` is of the track's kind: a {@link NoteTrackInput} for a MIDI lane (`notes`, `program`, `isDrum`,
   * `channel`…), an {@link AudioSource} for an audio track (`src`, or none for an empty streaming track; `offset`,
   * `progressiveAudio`…). `name`, `color`, `meta` and, for MIDI, `program` / `isDrum` (for audio, `offset`) default
   * to the old track's; mixer fields in
   * `input` (`muted`, `gainDb`, `trimDb`) are ignored, the mixer stays as it was (change it with {@link setMixer}).
   * The track object is a new one: hold on to the id, or take the returned track.
   *
   * Views redraw the track in place (no add / remove animation; new notes and audio animate in as usual), and a
   * selection by id stays. Emits `tracks` with `replaced` (the new track) and `previous`. Returns the new track, or
   * null for an unknown id.
   */
  replaceTrack(track: string | Track, input: NoteTrackInput | (AudioSource & { progressiveAudio?: boolean | ProgressiveAudioOptions }) = {}): Track | null {
    const old = typeof track === "string" ? this.tracks.find((tr) => tr.id === track) : this.tracks.includes(track) ? track : undefined;
    if (!old) return null;
    const mix = { ...this.getMixer(old.id) };
    const slot = this.slots.get(old);
    const k = this.tracks.filter((t) => t.kind === old.kind).indexOf(old);
    const keep = { name: input.name ?? old.name, color: input.color ?? old.color, meta: input.meta ?? old.meta, at: k };
    const notes = old.kind === "midi" ? (input as NoteTrackInput).notes : undefined;
    let next: Track;
    this.replacing = old.id;
    try {
      this.removeTrack(old);
      next =
        old.kind === "midi"
          ? this.addTrack({ program: old.program, isDrum: old.isDrum, ...(input as NoteTrackInput), ...keep, notes: undefined })
          : this.addAudioTrack({ ...(input as AudioSource), ...keep, offset: (input as AudioSource).offset ?? old.offset });
    } finally {
      this.replacing = null;
    }
    if (slot !== undefined) this.slots.set(next, slot);
    this.mixer.set(next.id, mix);
    this.applyMixer();
    this.updateDuration();
    this.emit("tracks", { tracks: this.tracks, replaced: next, previous: old });
    if (notes?.length) this.appendNotes(next.id, notes);
    return next;
  }

  private removeLane(t: MidiTrackData & Track) {
    const song = this.song!;
    const lanes = song.tracks;
    const i = lanes.indexOf(t);
    if (i < 0) return;
    song.nextLaneId ??= 1 + Math.max(lanes.length - 1, ...lanes.map((l) => Number(l.id.slice(5)) || 0));
    lanes.splice(i, 1);
    lanes.forEach((l, k) => (l.index = k));
    const endOf = (l: MidiTrackData) => l.notes.reduce((e, n) => Math.max(e, n.end), 0);
    if (t.notes.length && endOf(t) >= song.duration - 1e-6) song.duration = Math.max(0, ...lanes.map(endOf));
    // channels no other lane plays: silence them now (notes still sounding, events still queued)
    const freed = t.channels.filter((ch) => !lanes.some((l) => l.channels.includes(ch)));
    for (const ch of freed) this.retired.add(ch);
    const synth = this.engine.isOwner(this) ? this.engine.synth : null;
    if (synth) for (const ch of freed) if (ch < synth.midiChannels.length) synth.controllerChange(ch, 120 as never, 0); // all sound off
    if (song.live) {
      song.stale = true;
      return;
    }
    const playingFile = this._playing && !!synth && !!this.engine.sequencer;
    removeLaneEvents(song, t);
    // muting can't single out a lane on a shared channel: play the file without it from here
    if (freed.length < t.channels.length && playingFile) void this.reloadSequencer();
  }

  /** Load `song.bytes` (changed while playing) into the sequencer and continue at the current position. */
  private async reloadSequencer() {
    const song = this.song!;
    const bytes = song.bytes;
    await this.engine.loadMidi(bytes);
    const seq = this.engine.sequencer;
    if (!seq || this.song !== song || song.live || song.bytes !== bytes || !this._playing || !this.engine.isOwner(this)) return;
    const t = this.currentTime;
    if (t >= song.duration) return;
    this.applyMixer();
    seq.playbackRate = this._rate;
    seq.currentTime = t;
    seq.play();
  }

  private removeAudio(t: AudioTrackData & Track) {
    this.tracks.forEach((a) => a.kind === "audio" && a.index > t.index && a.index--);
    const pa = this.progressive.get(t);
    if (pa) this.loader?.remove(pa);
    const nodes = this.audioNodes.get(t.id);
    if (!nodes) return;
    this.audioNodes.delete(t.id);
    const ctx = this.engine.context;
    const srcs = nodes.srcs;
    nodes.srcs = [];
    const release = () => {
      nodes.tap?.disconnect();
      nodes.gain.disconnect();
      nodes.pan.disconnect();
    };
    if (!ctx || !srcs.length) return release();
    // a short fade instead of a click; the nodes go once the last source has stopped
    const end = ctx.currentTime + 0.05;
    nodes.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
    let left = srcs.length;
    for (const src of srcs) {
      src.onended = () => {
        src.disconnect();
        if (--left === 0) release();
      };
      try {
        src.stop(end);
      } catch {
        src.onended(new Event("ended"));
      }
    }
  }

  /**
   * @internal Palette position of a track for the default colours: its position when it was created (or loaded),
   * so the colours of the others don't change when a track is added or removed.
   */
  paletteIndex(track: Track): number {
    return this.slots.get(track) ?? this.tracks.indexOf(track);
  }

  /** Play a just-appended chunk at its place on the timeline (or from now, if that is already past). */
  private scheduleChunk(t: AudioTrackData, stream: AudioStream, chans: Float32Array[], startSec: number) {
    this.ensureAudioNodes();
    const nodes = this.audioNodes.get(t.id);
    if (!nodes) return;
    const ctx = this.engine.context!;
    const rate = this._rate;
    const when = this.runStartCtx + (t.offset + startSec - this.position) / rate;
    const late = Math.max(0, (ctx.currentTime - when) * rate); // seconds of the chunk already passed
    if (late >= chans[0].length / stream.sampleRate) return;
    const src = ctx.createBufferSource();
    src.buffer = stream.chunkBuffer(chans);
    src.playbackRate.value = rate;
    src.connect(nodes.gain);
    src.start(Math.max(when, ctx.currentTime), late);
    this.trackSource(nodes, src);
  }

  private trackSource(nodes: { srcs: AudioBufferSourceNode[] }, src: AudioBufferSourceNode) {
    nodes.srcs.push(src);
    src.onended = () => {
      const i = nodes.srcs.indexOf(src);
      if (i >= 0) nodes.srcs.splice(i, 1);
      src.disconnect();
    };
  }

  private restartLiveIfNeeded() {
    // A file song just became live (or a lane was added): switch to the note scheduler at the current time.
    if (!this.engine.isOwner(this)) return;
    if (!this.engine.synth) this.ensureSynth();
    else void this.restartAt(this.currentTime);
  }

  private disposeAudioNodes() {
    this.stopSources();
    for (const n of this.audioNodes.values()) {
      n.tap?.disconnect();
      n.gain.disconnect();
      n.pan.disconnect();
    }
    this.audioNodes.clear();
  }

  // ---------------------------------------------------------------- grid

  /** Set (or clear with `null`) explicit beat / downbeat times. Views update immediately. */
  setBeatGrid(input: BeatGridInput | null): void {
    const g = input ? new BeatGrid(input) : null;
    this.beatGrid = g && !g.isEmpty ? g : null;
    this.restartMetronome();
    this.emit("grid", { beatGrid: this.beatGrid, beatSource: this.beatSource });
  }

  /**
   * Switch the shared beat source (see {@link beatSource}): ruler / grid, bar.beat display, tooltips, clip snapping,
   * transport tempo and metronome follow it unless overridden. Emits `grid` (and `metronome`).
   */
  setBeatSource(source: BeatSource): void {
    if (source === this.beatSource) return;
    this.beatSource = source;
    this.restartMetronome();
    this.emit("grid", { beatGrid: this.beatGrid, beatSource: source });
    this.emit("metronome", { metronome: this.metronome });
  }

  /** The beat source in effect: `"beats"` / `"midi"` after resolving `"auto"` (default: {@link beatSource}). */
  resolveBeatSource(source: BeatSource = this.beatSource): "midi" | "beats" {
    return source === "auto" ? (this.beatGrid ? "beats" : "midi") : source;
  }

  /** True when the MIDI tempo map is meaningful (a song with tempo; not notes without `bpm` or audio only). */
  get hasMidiTempo(): boolean {
    return !!this.song && this.song.hasTempo !== false;
  }

  /** The beat grid when the (resolved) source is `"beats"`, else null. */
  private gridFor(source?: BeatSource): BeatGrid | null {
    return this.resolveBeatSource(source) === "beats" ? this.beatGrid : null;
  }

  /**
   * Bar / beat (1-based) at `time` from the beat source. `bar` is 0 when there is no bar data (before the first
   * downbeat, or `"beats"` without a beat grid).
   */
  positionAt(time: number, source?: BeatSource): { bar: number; beat: number } {
    const g = this.gridFor(source);
    if (g) return g.positionAt(time);
    if (this.resolveBeatSource(source) === "beats") return { bar: 0, beat: 0 };
    const p = this.tempoMap.positionAt(time);
    return { bar: p.bar, beat: p.beat };
  }

  /** True when musical (bar) positions are available from the beat source. */
  hasBarsFor(source?: BeatSource): boolean {
    const g = this.gridFor(source);
    if (g) return g.hasBars;
    return this.resolveBeatSource(source) === "midi" && this.hasMidiTempo;
  }

  /** True when musical (bar) positions are available from {@link beatSource}. */
  get hasBars(): boolean {
    return this.hasBarsFor();
  }

  /** Start of the bar containing `time` (from the beat source). */
  barStart(time: number): number {
    const g = this.gridFor();
    if (g) return g.barStart(time);
    if (this.resolveBeatSource() === "beats") return time;
    return this.tempoMap.barToTime(this.tempoMap.positionAt(time).bar);
  }

  /** Start of the next bar after the one containing `time` (from the beat source). */
  barEnd(time: number): number {
    const g = this.gridFor();
    if (g) return g.barEnd(time);
    if (this.resolveBeatSource() === "beats") return time;
    return this.tempoMap.barToTime(this.tempoMap.positionAt(time).bar + 1);
  }

  /**
   * Tempo (BPM) at `time`, or `null` when the source has no data.
   * - `"midi"`: the MIDI tempo map.
   * - `"beats"`: the spacing of the beat grid around `time`.
   * - `"auto"`: `"beats"` if a beat grid is set, else `"midi"`.
   * Default: {@link beatSource}.
   */
  bpmAt(time: number, source: TempoSource = this.beatSource): number | null {
    if (this.resolveBeatSource(source) === "beats") {
      const bpm = this.beatGrid?.bpmAt(time) ?? NaN;
      return Number.isFinite(bpm) ? bpm : null;
    }
    return this.hasMidiTempo ? this.tempoMap.bpmAt(time) : null;
  }

  /** Approximate bar length (seconds) at `time`. */
  secondsPerBarAt(time: number): number {
    const g = this.gridFor();
    if (g?.hasBars) {
      const s = g.spacingAt(time, "bar");
      if (Number.isFinite(s)) return s;
    }
    return this.tempoMap.secondsPerBarAt(time);
  }

  // ---------------------------------------------------------------- appearance

  /** Change a track's color at runtime (`undefined` = back to palette/default). */
  setTrackColor(trackId: string, color: string | TrackColor | undefined): void {
    const t = this.tracks.find((tr) => tr.id === trackId);
    if (!t) return;
    t.color = color;
    this.emit("trackchange", { trackId });
  }

  // ---------------------------------------------------------------- mixer

  /** Mixer state of a track. */
  getMixer(trackId: string): MixerState {
    return { ...(this.mixer.get(trackId) ?? defaultMix()) };
  }

  /** Update mixer state (partial). */
  setMixer(trackId: string, patch: Partial<MixerState>): void {
    const m = this.mixer.get(trackId);
    if (!m) return;
    Object.assign(m, patch);
    m.pan = Math.max(-1, Math.min(1, m.pan));
    this.applyMixer();
    this.emit("mixer", { trackId, state: { ...m } });
  }

  setMuted(trackId: string, muted: boolean) { this.setMixer(trackId, { muted }); }
  setSolo(trackId: string, solo: boolean) { this.setMixer(trackId, { solo }); }
  setGainDb(trackId: string, gainDb: number) { this.setMixer(trackId, { gainDb }); }
  /** Set the hidden pre-fader gain ({@link MixerState.trimDb}); the fader doesn't move. */
  setTrimDb(trackId: string, trimDb: number) { this.setMixer(trackId, { trimDb }); }
  setPan(trackId: string, pan: number) { this.setMixer(trackId, { pan }); }

  /** Solo exactly one track (or clear solos with `null`). */
  soloOnly(trackId: string | null): void {
    for (const t of this.tracks) {
      const m = this.mixer.get(t.id)!;
      m.solo = t.id === trackId;
      this.emit("mixer", { trackId: t.id, state: { ...m } });
    }
    this.applyMixer();
  }

  /**
   * Whether {@link getLevel} can measure the track: audio tracks can; MIDI lanes too, unless the engine runs a
   * custom `workletUrl` (only the bundled worklet measures synth channels). Without an id: the master output,
   * always.
   */
  hasLevel(trackId?: string): boolean {
    if (trackId === undefined) return true;
    const t = this.tracks.find((t) => t.id === trackId);
    return t?.kind === "audio" || (t?.kind === "midi" && this.engine.canMeterChannels);
  }

  /**
   * Current output level for a meter: the sample peak (linear, 1 = 0 dBFS) of each channel over the last ~20 ms.
   * With a track id, the track after its fader and pan (so mute, solo and trim show); without, the master output.
   * A MIDI lane is measured on its synth channels (the loudest of them per side), dry: without the shared reverb /
   * chorus, so a lane's meter falls before its reverb tail does; lanes that share a channel show the same level.
   * `[0, 0]` while nothing has played yet or another player owns the engine; `null` for a track {@link hasLevel}
   * can't measure or an unknown id. Cheap enough to call every frame; the analysers
   * are created on the first call. Smoothing (fall-off, peak hold) is up to the meter.
   */
  getLevel(trackId?: string): number[] | null {
    if (trackId === undefined) return this.engine.isOwner(this) ? this.engine.masterLevel() : [0, 0];
    if (!this.hasLevel(trackId)) return null;
    const t = this.tracks.find((t) => t.id === trackId)!;
    if (t.kind === "midi") {
      if (!this.engine.isOwner(this)) return [0, 0];
      let l = 0, r = 0;
      for (const ch of t.channels) {
        const [a, b] = this.engine.channelLevel(ch);
        if (a > l) l = a;
        if (b > r) r = b;
      }
      return [l, r];
    }
    const nodes = this.audioNodes.get(trackId);
    if (!nodes) return [0, 0];
    nodes.tap ??= new LevelTap(nodes.pan);
    return nodes.tap.read();
  }

  /** Whether the track is audible after mute/solo resolution. */
  isAudible(trackId: string): boolean {
    const anySolo = [...this.mixer.values()].some((m) => m.solo);
    const m = this.mixer.get(trackId);
    if (!m) return false;
    return anySolo ? m.solo : !m.muted;
  }

  /**
   * Resolved per-synth-channel mixer state (a channel is muted only if every lane using it is inaudible;
   * gain/pan are averaged over its lanes). Used for playback and offline export.
   */
  channelMix(): Map<number, { muted: boolean; gain: number; pan: number }> {
    const chState = new Map<number, { audible: boolean; gain: number; pan: number; n: number }>();
    for (const t of this.tracks) {
      if (t.kind !== "midi") continue;
      const m = this.mixer.get(t.id)!;
      const audible = this.isAudible(t.id);
      for (const ch of t.channels) {
        const s = chState.get(ch) ?? { audible: false, gain: 0, pan: 0, n: 0 };
        s.audible ||= audible;
        s.gain += mixGain(m);
        s.pan += m.pan;
        s.n++;
        chState.set(ch, s);
      }
    }
    const out = new Map<number, { muted: boolean; gain: number; pan: number }>();
    for (const [ch, s] of chState) out.set(ch, { muted: !s.audible, gain: s.gain / s.n, pan: s.pan / s.n });
    // channels of removed lanes stay silent (until a new lane takes one over)
    for (const ch of this.retired) if (!out.has(ch)) out.set(ch, { muted: true, gain: 1, pan: 0 });
    return out;
  }

  /** Linear gain of an audio track (fader × trim) after mute/solo resolution. */
  audioGain(trackId: string): number {
    const m = this.mixer.get(trackId);
    return m && this.isAudible(trackId) ? mixGain(m) : 0;
  }

  /** Push mixer state to the synth channels and audio nodes. */
  private applyMixer() {
    // audibility decides which audio tracks load first and which ones playback waits for
    this.loader?.pump();
    this.checkResume();
    const engine = this.engine;
    if (!engine.isOwner(this) || !engine.context) return;
    const synth = engine.synth; // null while playing audio only
    if (synth) {
      const mix = this.channelMix();
      // channels the synth doesn't have yet are requested here and get their settings once they exist (liveTick)
      engine.ensureChannels(Math.max(0, ...mix.keys()) + 1);
      this.mixedChannels = synth.midiChannels.length;
      for (const [ch, s] of mix) {
        const c = synth.midiChannels[ch];
        if (!c) continue;
      c.setSystemParameter("isMuted", s.muted);
      c.setSystemParameter("gain", s.gain);
        c.setSystemParameter("pan", s.pan);
      }
    }
    for (const t of this.tracks) {
      if (t.kind !== "audio") continue;
      const nodes = this.audioNodes.get(t.id);
      if (!nodes) continue;
      const m = this.mixer.get(t.id)!;
      const ctx = engine.context!;
      nodes.gain.gain.setTargetAtTime(this.audioGain(t.id), ctx.currentTime, 0.01);
      nodes.pan.pan.setTargetAtTime(m.pan, ctx.currentTime, 0.01);
    }
  }

  /** Preview a pitch using the instrument of a MIDI track (engine must be initialised). */
  async previewNote(pitch: number, trackId?: string, velocity = 100): Promise<void> {
    this.engine.unlock();
    await this.engine.init();
    const ctx = this.engine.context!;
    if (ctx.state !== "running") await ctx.resume();
    const t = this.tracks.find((tr) => tr.id === trackId && tr.kind === "midi") as MidiTrackData | undefined;
    if (t && !this.playing) {
      this.engine.acquire(this);
      if (this.song && !this.song.live) await this.engine.loadMidi(this.song.bytes);
      const ch = t.channels[0];
      this.engine.ensureChannels(ch + 1); // channels >= 16 exist only once playback set them up
      this.engine.synth!.programChange(ch, t.program);
      this.engine.previewNote(ch, pitch, velocity);
    } else {
      this.engine.previewNote(t?.channels[0] ?? 0, pitch, velocity);
    }
  }

  /** Export as WAV / MP3 / Opus (offline render of MIDI + audio tracks) or the MIDI file. See {@link exportSong}. */
  export(format: ExportFormat, options?: ExportOptions): Promise<Blob> {
    return exportSong(this, format, options);
  }

  /** Stop playback, release the engine and drop listeners. */
  destroy(): void {
    this.pause();
    this.loader?.dispose();
    this.loader = null;
    this.media.release();
    this.disposeAudioNodes();
    this.metroGain?.disconnect();
    this.metroGain = null;
    this.engine.release(this);
    this.offStatus();
    this.removeAllListeners();
  }
}

/** The absolute http(s) URL of a source, or null (bytes, File, blob:/data: URLs…). */
function httpUrl(src: BinarySource | AudioBuffer): string | null {
  if (typeof src !== "string" && !(src instanceof URL)) return null;
  try {
    const u = new URL(String(src), typeof location !== "undefined" ? location.href : undefined);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function normalizeAudioSource(a: AudioSource | BinarySource): AudioSource {
  const binary = typeof a === "string" || a instanceof URL || a instanceof ArrayBuffer || ArrayBuffer.isView(a) || a instanceof Blob;
  if (!binary && typeof a === "object" && a !== null) return a as AudioSource;
  return { src: a as BinarySource };
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  const out: Partial<T> = {};
  for (const k in o) if (o[k] !== undefined) out[k] = o[k];
  return out;
}
