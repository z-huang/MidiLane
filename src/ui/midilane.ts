import type { MetronomeOptions } from "../core/metronome";
import type { MediaSessionInfo } from "../core/mediasession";
import { Player, type PlayerSource, type Track, type TempoSource, type BeatSource } from "../core/player";
import type { AudioEngine } from "../core/engine";
import type { MidiTrackData } from "../core/midi";
import type { BeatGridInput } from "../core/beatgrid";
import { ArrangementView, type ArrangementViewOptions } from "./arrangement";
import { PianoRollView, type PianoRollViewOptions } from "./pianoroll";
import { FallingNotesView, type FallingNotesViewOptions } from "./fallingnotes";
import { TransportBar, type TransportDownloadOptions, type TransportItem, type TransportOptions } from "./transport";
import { Viewport, type FollowMode } from "./viewport";
import { applyThemeVars, resolveTheme, type Theme, type ThemeInput, type TrackColor } from "./theme";
import { injectStyles } from "./styles";
import { h, icons } from "./canvas";
import { bindButtonTips } from "./buttontips";
import { shortcutKey } from "./keys";
import type { GridDetail, TimeUnit } from "./grid";
import type { BaseViewOptions, TrackColorMap } from "./view";

/**
 * Layout presets.
 * - `"tracks"`: one row per track (MIDI clips + audio waveforms). Layouts 1 & 2.
 * - `"pianoroll"`: all MIDI tracks on one piano roll, colored per track. Layout 3.
 * - `"tracks+pianoroll"`: tracks on top, piano roll of the selected track below (the reference screenshot).
 * - `"falling"`: Synthesia-style falling notes onto a horizontal keyboard.
 */
export type LayoutName = "tracks" | "pianoroll" | "tracks+pianoroll" | "falling";

/** Transport items that do nothing in the "falling" layout (no horizontal zoom / scroll, no track sidebar). */
const VIEWPORT_ITEMS: readonly TransportItem[] = ["follow", "zoomIn", "zoomOut", "fit", "zoomComfort", "zoomToggle", "sidebar"];

/** The layout's default transport items, or the given ones minus those that do nothing in the layout. */
function transportItemsFor(layout: LayoutName, items?: (TransportItem | HTMLElement)[]): (TransportItem | HTMLElement)[] | undefined {
  if (layout === "falling") {
    return (items ?? ["play", "stop", "time", "position", "title", "status"]).filter((i) => typeof i !== "string" || !VIEWPORT_ITEMS.includes(i));
  }
  return items ?? (layout === "pianoroll" ? undefined : ["play", "stop", "time", "spacer", "zoomToggle"]);
}

/** Object form of {@link MidiLaneOptions.transport}. */
export interface TransportConfig {
  /**
   * Items in order. Default: `["play", "stop", "time", "spacer", "zoomToggle"]` (tracks layouts), `DEFAULT_TRANSPORT_ITEMS` ("pianoroll")
   * or `["play", "stop", "time", "position", "title", "status"]` ("falling").
   * "falling" leaves out `"follow"`, `"zoomIn"`, `"zoomOut"`, `"fit"`, `"zoomComfort"`, `"zoomToggle"` and `"sidebar"` even when listed (no horizontal
   * zoom or track sidebar there). `"sidebar"` is in no default: add it to get a button that shows / hides the sidebar.
   */
  items?: (TransportItem | HTMLElement)[];
  /**
   * `"corner"`: in the cell above the track headers, left of the ruler. Falls back to `"top"` when that cell
   * is hidden (`showRuler: false`, `headerWidth: 0`) or squeezed under 200 px by `tracks.maxHeaderFraction` (e.g. on
   * phones), and in the "pianoroll" / "falling" layouts.
   * `"top"`: its own full-width row above the views (room for more items).
   * Default "corner".
   */
  position?: "corner" | "top";
  /**
   * Where the `"tempo"` item reads the BPM: "midi", "beats" (beat grid) or "auto" (beats if given, else MIDI).
   * Default: the player's `beatSource` ("auto" unless changed).
   */
  tempoSource?: TempoSource;
  /** Text of the `"title"` item. Default: player title. */
  title?: string;
  /** Spinning ring around the play button while playback waits for audio to load. Default true. */
  bufferingSpinner?: boolean;
  /** Formats / behaviour of the `"download"` item (one format = direct export, several = a menu). */
  download?: TransportDownloadOptions;
}

/** Options for {@link MidiLane} / {@link createMidiLane}. */
export interface MidiLaneOptions extends PlayerSource {
  /** Layout preset. Default "tracks". */
  layout?: LayoutName;
  /** Bring your own player (otherwise one is created). */
  player?: Player;
  /** Engine for a newly created player. Default: shared engine. */
  engine?: AudioEngine;
  /** Theme preset or overrides. Default "dark". */
  theme?: ThemeInput;
  /**
   * Transport bar. `false` hides it, an array picks the items, an object configures it
   * (see {@link TransportConfig}). Default true.
   */
  transport?: boolean | (TransportItem | HTMLElement)[] | TransportConfig;
  /** Shared view options. */
  timeUnit?: TimeUnit;
  /**
   * Share zoom / scroll with other widgets: pass another widget's `ml.viewport` (or a `new Viewport()`). The
   * timeline then spans the longest content of all sharing widgets. With it, `follow`, `followAnchor` and
   * `followCatchUp` are ignored (set them on that viewport). Default: a viewport of its own. Not used by "falling".
   * Combine with {@link syncTime} to also link the playheads.
   */
  viewport?: Viewport;
  /** Playhead follow mode while playing. Default "anchor". Ignored by the "falling" layout and with `viewport`. */
  follow?: FollowMode;
  /** Playhead x for `follow: "anchor"`, as a fraction of the view width. Default 0.25. Ignored by "falling". */
  followAnchor?: number;
  /** Glide time constant (seconds) when the playhead is right of the anchor; larger = slower. Default 1. Ignored by "falling". */
  followCatchUp?: number;
  /**
   * Zoom of the `"zoomComfort"` button / `1` shortcut in px per second ({@link Viewport.zoomComfort}). Default 80.
   * Ignored by "falling" and with `viewport` (set it on that viewport).
   */
  comfortPxPerSecond?: number;
  /**
   * Duration (ms) of animated zooms: zoom / fit / readable-zoom buttons and the + / − / 0 / 1 shortcuts (wheel and
   * pinch stay immediate). `0` = jump. Default 250. Ignored by "falling" and with `viewport` (set it on that viewport).
   */
  zoomAnimationMs?: number;
  /** Per-track color function (highest precedence). */
  trackColor?: (track: Track, index: number, theme: Theme) => string | TrackColor | undefined;
  /** Static track colors: array by track index, or map by track id / name. */
  trackColors?: TrackColorMap;
  /** Click color strips / legend dots to pick colors (`"native"` = browser input). Default true. */
  colorPicker?: boolean | "popover" | "native";
  /** Show the time grid in lanes and piano roll. Default true. */
  showGrid?: boolean;
  /** Finest grid level: "bar" | "beat" | "sub". Default "sub". */
  gridDetail?: GridDetail;
  /** Max grid lines per beat. Default 4. */
  gridSubdivision?: number;
  /** Show rulers. Default true. "falling" has no ruler: `false` only hides the bar numbers on its grid lines. */
  showRuler?: boolean;
  wheelZoom?: "modifier" | "always" | "off";
  /**
   * Touch gestures on timelines: drag pans (with momentum), pinch zooms, tap seeks, drag on the ruler scrubs.
   * "falling": two-finger drag scrubs, pinch changes the fall speed. Default true. See {@link BaseViewOptions.touchGestures}.
   */
  touchGestures?: boolean;
  /** Shift + drag on the ruler sets the A–B loop, its edges can be dragged. Ignored by "falling" (no ruler). Default true. */
  loopDrag?: boolean;
  /**
   * Space = play/pause, Home / Enter = rewind to 0 (Enter not on a focused button or link), ←/→ = ±2 s, +/- = zoom, 0 = fit, 1 = readable zoom around the playhead (when the widget has focus). Default true.
   * M / S = mute / solo the selected track (alt+S: solo it exclusively); the selected track is the arrangement's
   * selected row (in "tracks", rows are selectable only with `tracks.selectable` / `tracks.onTrackSelect`), or the
   * piano roll's focused track (sidebar click). In "falling", +/- change the fall speed,
   * 0 / 1 do nothing and M / S do nothing (no track selection).
   * L = A–B loop: set the start at the playhead, then the end, then clear ({@link Player.markLoop}).
   * `"document"`: the same keys anywhere on the page, not only while the widget has focus (for a page built around
   * one player; with several, each would react). They are left alone while typing (text fields, selects,
   * contenteditable) and with ctrl / ⌘; on a focused slider or other form control only Space plays / pauses (the
   * control keeps its arrow keys), and Space on a focused button plays / pauses instead of clicking it.
   */
  keyboardShortcuts?: boolean | "document";
  /** Pop-in duration (ms) for appended notes. 0 = off. Default 450. */
  noteAnimation?: number;
  /** Animation (ms) when a track is added or removed at runtime. 0 = off. Default 320. */
  trackAnimation?: number;
  /** Loop the whole song. Default false. To repeat a part of it, see `loopRange`. */
  loop?: boolean;
  /**
   * Metronome for a newly created player (off by default; ignored with `player`). Toggle it with the `"metronome"`
   * transport item or `ml.player.setMetronome()`. Its beats follow `beatSource` unless `metronome.source` is set.
   */
  metronome?: MetronomeOptions;
  /**
   * OS media controls (iOS lock screen / Dynamic Island, Android notification, media keys) for a newly created
   * player (ignored with `player`): song title instead of the page's domain. See {@link PlayerOptions.mediaSession}.
   * Default true.
   */
  mediaSession?: boolean | MediaSessionInfo;
  /**
   * Track sidebar: the column of track headers (color, name, instrument, M/S, volume, pan) left of the timeline.
   * "tracks" / "tracks+pianoroll": the arrangement's header column (sized by `tracks.headerWidth`);
   * "pianoroll": a track list left of the keyboard (`pianoRoll.sidebarWidth`, `pianoRoll.sidebarRowHeight`; it
   * replaces the auto legend). Not available in "falling". Toggle with {@link MidiLane.setSidebar} or the
   * `"sidebar"` transport item. Default: true, except "pianoroll" (false).
   */
  sidebar?: boolean;
  /**
   * While the sidebar is hidden, keep a thin handle at the widget's left edge to drag it back out (or double-click
   * it open). Sets `tracks.headerEdgeHandle` / `pianoRoll.sidebarEdgeHandle`. Default true. In "tracks+pianoroll" it is the
   * arrangement's handle only: the detail piano roll has none (`pianoRoll.sidebarEdgeHandle: true` to add one).
   */
  sidebarEdgeHandle?: boolean;
  /** Called when the track sidebar is shown / hidden ({@link MidiLane.setSidebar}, `"sidebar"` transport item). */
  onSidebarToggle?: (visible: boolean) => void;
  /** Options forwarded to the {@link ArrangementView}. Only "tracks" and "tracks+pianoroll". */
  tracks?: Partial<ArrangementViewOptions>;
  /**
   * Options forwarded to the {@link PianoRollView}. Only "pianoroll" and "tracks+pianoroll"; in the latter the widget
   * overwrites `tracks`, `focusTrackId` and `keyLabels` from the track selection (use `detailMode`).
   */
  pianoRoll?: Partial<PianoRollViewOptions>;
  /** Options forwarded to the {@link FallingNotesView} ("falling" layout). */
  falling?: Partial<FallingNotesViewOptions>;
  /** What the bottom roll shows initially. Only "tracks+pianoroll". Default "selected". */
  detailMode?: "selected" | "all";
  /**
   * When the bottom roll is on screen. Only "tracks+pianoroll". `"always"`: from the start, with the first MIDI track
   * selected. `"onSelect"` (GarageBand style): hidden, with nothing selected, until a track is selected (click its
   * header or a clip). Clicking the selected track again, the close button (right end of the roll's
   * ruler), Esc, the E key or {@link MidiLane.setDetailOpen} hide it again (E and
   * another click also open it). Default "always".
   */
  detailOpen?: "always" | "onSelect";
  /**
   * Duration of the bottom roll's open / close animation (its height eases between 0 and full), in ms. `0` = show /
   * hide at once. Only "tracks+pianoroll". Default 220.
   */
  detailAnimationMs?: number;
  /**
   * The bottom roll was shown / hidden (selection, close button, E key, {@link MidiLane.setDetailOpen}). Called when
   * the change starts; the height animation ({@link detailAnimationMs}) runs after it.
   */
  onDetailToggle?: (open: boolean) => void;
  /**
   * Drag the top edge of the bottom roll to change its height (`pianoRoll.height`); double-click resets it. Only
   * "tracks+pianoroll". Default false.
   */
  resizableDetail?: boolean;
  /**
   * Drag limits of {@link resizableDetail}, in px of note area. Default 80 / 800. With {@link fill} the roll also
   * stops where it would leave less than about two track rows, and there is no other upper limit by default.
   */
  minDetailHeight?: number;
  maxDetailHeight?: number;
  /** While the bottom roll is resized by dragging (height of its note area). */
  onDetailResize?: (height: number) => void;
  /**
   * Styled tooltips on hover over the widget's buttons (transport, track headers, the roll's close button, buttons
   * you put in the transport), shown sooner than the browser's own `title` tooltip, with the shortcut from a
   * trailing "(…)" in the title as a key cap: "Play / pause (space)". Not on touch. Default false (the browser's tooltip).
   */
  buttonTooltips?: boolean;
  /**
   * Fill the container's height (which must be set, e.g. `height: 100vh`) instead of growing with the content: the
   * track rows take the room the transport and the bottom roll leave and scroll past it; the bottom roll sits at the
   * bottom. Only "tracks" and "tracks+pianoroll" (the other layouts have a fixed `height`). Default false.
   */
  fill?: boolean;
  /** Extra class on the root. */
  className?: string;
  /** Called after content loads. */
  onLoad?: (ml: MidiLane) => void;
  /** Called on load / playback errors. Default: console.error. */
  onError?: (error: unknown) => void;
}

/**
 * Batteries-included widget: player + transport + views in one themed box.
 *
 * ```ts
 * const ml = createMidiLane("#demo", { midi: "song.mid", layout: "tracks+pianoroll" });
 * ```
 */
export class MidiLane {
  readonly root: HTMLElement;
  readonly player: Player;
  readonly viewport: Viewport;
  readonly theme: Theme;
  transport: TransportBar | null = null;
  private transportOptions?: TransportOptions;
  arrangement: ArrangementView | null = null;
  pianoRoll: PianoRollView | null = null;
  /** Present for the "falling" layout. */
  falling: FallingNotesView | null = null;
  /** Resolves once the initial content is loaded. */
  readonly ready: Promise<void>;
  private ownsPlayer: boolean;
  private detailMode: "selected" | "all";
  /** Section above the views that holds the transport when it is not in the corner. */
  private transportRow!: HTMLElement;
  /** Arrangement corner cell (tracks layouts). */
  private cornerEl?: HTMLElement;
  private transportInCorner = false;
  private showRuler: boolean;
  private transportPosition: "corner" | "top" = "corner";
  /** `tracks.corner` as given by the user (we own the arrangement's corner callback). */
  private userCorner: ArrangementViewOptions["corner"];
  private unsubs: (() => void)[] = [];
  private sidebarShown: boolean;
  /** "tracks+pianoroll": section holding the bottom roll. */
  private detailSection?: HTMLElement;
  private detailShown = true;

  constructor(container: HTMLElement | string, readonly options: MidiLaneOptions = {}) {
    const host = typeof container === "string" ? document.querySelector<HTMLElement>(container) : container;
    if (!host) throw new Error(`[midilane] container not found: ${container}`);
    injectStyles(true);
    this.theme = resolveTheme(options.theme);
    this.root = h("div", { class: "ml-root " + (options.className ?? "") });
    applyThemeVars(this.root, this.theme);
    this.root.tabIndex = 0;
    host.append(this.root);

    this.ownsPlayer = !options.player;
    this.player = options.player ?? new Player({ engine: options.engine, loop: options.loop, metronome: options.metronome, beatSource: options.beatSource, mediaSession: options.mediaSession });
    this.viewport = options.viewport ?? new Viewport({ follow: options.follow, followAnchor: options.followAnchor, followCatchUp: options.followCatchUp, comfortPxPerSecond: options.comfortPxPerSecond, zoomAnimationMs: options.zoomAnimationMs });
    this.detailMode = options.detailMode ?? "selected";
    const layout = options.layout ?? "tracks";
    this.sidebarShown = layout !== "falling" && (options.sidebar ?? (layout === "pianoroll" ? !!options.pianoRoll?.sidebar : options.tracks?.showHeaders !== false));

    const shared = {
      player: this.player,
      viewport: this.viewport,
      theme: this.theme,
      embedded: true,
      timeUnit: options.timeUnit,
      trackColor: options.trackColor,
      trackColors: options.trackColors,
      colorPicker: options.colorPicker,
      showGrid: options.showGrid,
      gridDetail: options.gridDetail,
      gridSubdivision: options.gridSubdivision,
      showRuler: options.showRuler,
      wheelZoom: options.wheelZoom,
      touchGestures: options.touchGestures,
      loopDrag: options.loopDrag,
      noteAnimation: options.noteAnimation,
      trackAnimation: options.trackAnimation,
    };

    this.showRuler = options.showRuler !== false;
    const tc = options.transport;
    const cfg: TransportConfig = Array.isArray(tc) ? { items: tc } : typeof tc === "object" ? tc : {};
    this.transportPosition = cfg.position ?? "corner";
    this.userCorner = options.tracks?.corner;
    if (tc !== false) {
      this.transport = new TransportBar((this.transportOptions = {
        player: this.player,
        viewport: this.viewport,
        items: transportItemsFor(layout, cfg.items),
        tempoSource: cfg.tempoSource,
        title: cfg.title,
        download: cfg.download,
        bufferingSpinner: cfg.bufferingSpinner,
        sidebar: layout === "falling" ? undefined : { visible: () => this.sidebarShown, toggle: () => this.toggleSidebar() },
      }));
    }
    this.transportRow = h("div", { class: "ml-section", style: { display: "none" } });
    this.root.append(this.transportRow);

    if (layout === "falling") {
      const sec = h("div", { class: "ml-section" });
      this.root.append(sec);
      this.falling = new FallingNotesView(sec, { ...shared, ...options.falling });
    } else if (layout === "pianoroll") {
      const sec = h("div", { class: "ml-section" });
      this.root.append(sec);
      const userToggle = options.pianoRoll?.onSidebarToggle;
      this.pianoRoll = new PianoRollView(sec, {
        ...shared,
        ...options.pianoRoll,
        sidebar: this.sidebarShown,
        sidebarEdgeHandle: options.sidebarEdgeHandle ?? options.pianoRoll?.sidebarEdgeHandle,
        onSidebarToggle: (visible) => {
          this.sidebarToggledByView(visible);
          userToggle?.(visible);
        },
      });
    } else {
      const top = h("div", { class: "ml-section ml-tracks-section" });
      this.root.append(top);
      if (options.fill) this.root.classList.add("ml-fill");
      const userSelect = options.tracks?.onTrackSelect;
      const userToggle = options.tracks?.onHeaderToggle;
      const userClick = options.tracks?.onTrackClick;
      const arr = (this.arrangement = new ArrangementView(top, {
        ...shared,
        ...options.tracks,
        // Selecting only shows a highlight unless something uses it: on by default where the detail roll follows
        // it ("tracks+pianoroll") or the page listens (onTrackSelect)
        selectable: options.tracks?.selectable ?? (layout === "tracks+pianoroll" || !!userSelect),
        showHeaders: this.sidebarShown,
        headerEdgeHandle: options.sidebarEdgeHandle ?? options.tracks?.headerEdgeHandle,
        onHeaderToggle: (visible) => {
          this.sidebarToggledByView(visible);
          userToggle?.(visible);
        },
        corner: (el) => {
          this.cornerEl = el;
          this.renderCorner();
        },
        onTrackClick: (t) => {
          // a click on the selected track toggles the roll (a new selection opens it in onTrackSelect)
          if (options.detailOpen === "onSelect" && this.arrangement?.selectedTrack?.id === t.id) this.setDetailOpen(!this.detailShown);
          userClick?.(t);
        },
        onTrackSelect: (t) => {
          this.syncDetail();
          if (t && options.detailOpen === "onSelect") this.setDetailOpen(true);
          userSelect?.(t);
        },
      }));
      // re-place the transport when headerWidth / showRuler change through the view directly
      const update = arr.update.bind(arr);
      arr.update = (patch) => {
        if ("corner" in patch) {
          this.userCorner = patch.corner;
          patch = { ...patch };
          delete patch.corner;
        }
        update(patch);
        if ("showRuler" in patch) this.showRuler = patch.showRuler !== false;
        this.placeTransport();
      };
      if (layout === "tracks+pianoroll") {
        const bottom = (this.detailSection = h("div", { class: "ml-section ml-detail-section", style: { position: "relative" } }));
        this.root.append(bottom);
        this.pianoRoll = new PianoRollView(bottom, {
          ...shared,
          height: 320,
          // the track list is the arrangement above: no handle to drag a second one out of the detail roll
          sidebarEdgeHandle: false,
          ...options.pianoRoll,
        });
        if (options.resizableDetail) this.bindDetailResizer(bottom);
        if (options.detailOpen === "onSelect") {
          const close = this.closeButton();
          bottom.append(close);
          this.detailShown = false;
          bottom.style.display = "none";
        }
      }
    }

    this.placeTransport();
    if (this.arrangement) {
      // the header (and so the corner) shrinks in narrow containers: move the transport out when it can't fit
      const ro = new ResizeObserver(() => requestAnimationFrame(() => this.placeTransport()));
      ro.observe(this.root);
      this.unsubs.push(() => ro.disconnect());
    }
    if (options.keyboardShortcuts !== false) this.bindKeys(options.keyboardShortcuts === "document");
    if (options.buttonTooltips) this.unsubs.push(bindButtonTips(this.root));
    const onLoaded = () => {
      if (this.arrangement && !this.arrangement.selectedTrack) {
        const first = this.player.tracks.find((t) => t.kind === "midi");
        if (first && layout === "tracks+pianoroll" && options.detailOpen !== "onSelect") this.arrangement.select(first.id, false);
      }
      this.renderCorner();
      this.syncDetail();
    };
    // Bring-your-own player that is already loaded: sync after the views render it.
    if (this.player.tracks.length) queueMicrotask(onLoaded);
    this.unsubs.push(
      this.player.on("load", onLoaded),
      // A lane added at runtime: the views update themselves (with animation). Only pick a first selection;
      // re-syncing the detail roll every time would re-render its legend and cut the legend animation.
      this.player.on("tracks", () => this.arrangement && !this.arrangement.selectedTrack && onLoaded()),
      this.player.on("error", ({ error }) => (options.onError ?? ((e) => console.error("[midilane]", e)))(error)),
    );
    // `.ml-playing` on the root while the player plays (a CSS hook, e.g. to outline the one you hear among several;
    // no style of its own). A scrub holding playback keeps it.
    const markPlaying = () => this.root.classList.toggle("ml-playing", this.player.playing);
    markPlaying();
    for (const ev of ["play", "pause", "scrub", "load"] as const) this.unsubs.push(this.player.on(ev, markPlaying));

    const hasSource = options.midi !== undefined || options.notes !== undefined || (options.audio?.length ?? 0) > 0;
    this.ready = hasSource
      ? this.load(options).then(() => options.onLoad?.(this))
      : Promise.resolve();
    this.ready.catch(() => {});
  }

  /** Load new content (replaces current). */
  load(source: PlayerSource): Promise<void> {
    return this.player.load(source);
  }

  /** Empty every track, keeping the lanes, mixer, tempo and length (see {@link Player.clear}). */
  clear(): void {
    this.player.clear();
  }

  play() { return this.player.play(); }
  pause() { this.player.pause(); }
  toggle() { return this.player.toggle(); }
  seek(time: number) { this.player.seek(time); }

  /** Change a track's color (`undefined` resets to the palette / `trackColors`). */
  setTrackColor(trackId: string, color: string | TrackColor | undefined): void {
    this.player.setTrackColor(trackId, color);
  }

  /** Set or clear explicit beat / downbeat times for the ruler and grid. */
  setBeatGrid(grid: BeatGridInput | null): void {
    this.player.setBeatGrid(grid);
  }

  /** Switch where beats / bars / tempo come from (ruler, bar.beat, tempo, metronome). See {@link Player.setBeatSource}. */
  setBeatSource(source: BeatSource): void {
    this.player.setBeatSource(source);
  }

  /** Show / hide the time grid in all views. */
  setShowGrid(show: boolean): void {
    this.updateViews({ showGrid: show });
  }

  /** Show / hide the time ruler (the time row above lanes / piano roll) in all views. */
  setShowRuler(show: boolean): void {
    this.updateViews({ showRuler: show });
  }

  /**
   * Update options shared by all views at runtime, e.g.
   * `ml.updateViews({ timeUnit: "seconds", gridDetail: "beat", trackColors: [...] })`.
   */
  updateViews(patch: Partial<Omit<BaseViewOptions, "player" | "viewport" | "embedded">>): void {
    if ("showRuler" in patch) this.showRuler = patch.showRuler !== false;
    this.arrangement?.update(patch);
    this.pianoRoll?.update(patch);
    this.falling?.update(patch);
    this.placeTransport();
  }

  /**
   * Change the transport's items without rebuilding the widget. `undefined` = the layout's default items. The bar is
   * made anew, so read {@link MidiLane.transport} again afterwards. Does nothing with `transport: false`.
   */
  setTransportItems(items?: (TransportItem | HTMLElement)[]): void {
    if (!this.transport || !this.transportOptions) return;
    this.transport.destroy();
    this.transportOptions.items = transportItemsFor(this.options.layout ?? "tracks", items);
    this.transport = new TransportBar(this.transportOptions);
    this.placeTransport();
  }

  /** Put the transport in the arrangement corner or in its own row, whichever applies now. */
  private placeTransport(): void {
    const tb = this.transport;
    const inCorner = !!tb && this.cornerVisible && this.transportPosition === "corner";
    if (inCorner !== this.transportInCorner || (tb && !tb.el.parentElement)) {
      this.transportInCorner = inCorner;
      if (tb && !inCorner) {
        tb.el.style.cssText = "";
        this.transportRow.append(tb.el);
      }
      this.renderCorner();
    }
    this.transportRow.style.display = tb && !inCorner ? "" : "none";
  }

  /** Fill the arrangement corner: the transport, else `tracks.corner`, else the song title. */
  private renderCorner(): void {
    const el = this.cornerEl;
    if (!el) return;
    el.replaceChildren();
    const c = this.userCorner;
    if (this.transportInCorner && this.transport) {
      this.transport.el.style.cssText = "background:transparent;padding:0;height:100%;flex:1;min-width:0";
      el.append(this.transport.el);
    } else if (c === null) return;
    else if (c instanceof HTMLElement) el.append(c);
    else if (typeof c === "function") c(el);
    else el.append(h("div", { class: "ml-title", text: this.player.title || "" }));
  }

  /** The arrangement's corner cell is on screen (needs the ruler row and track headers). */
  private get cornerVisible(): boolean {
    const a = this.arrangement;
    return !!a && this.showRuler && a.headerWidth > 0 && !(a.headerCapped && a.headerWidth < 200);
  }

  /** Whether the track sidebar is shown (see {@link MidiLaneOptions.sidebar}). Always false in "falling". */
  get sidebarVisible(): boolean {
    return this.sidebarShown;
  }

  /**
   * Show / hide the track sidebar: the arrangement's header column ("tracks", "tracks+pianoroll") or the piano
   * roll's track list ("pianoroll"). Does nothing in "falling".
   */
  setSidebar(show: boolean): void {
    if (show === this.sidebarShown || this.falling) return;
    this.sidebarShown = show;
    if (this.arrangement) this.arrangement.update({ showHeaders: show });
    else this.pianoRoll?.update({ sidebar: show });
    this.transport?.refresh();
    this.options.onSidebarToggle?.(show);
  }

  /** A view hid / showed its sidebar itself (edge dragged closed / back open): sync the state and the transport button. */
  private sidebarToggledByView(visible: boolean): void {
    if (this.sidebarShown === visible) return;
    this.sidebarShown = visible;
    this.transport?.refresh();
    this.options.onSidebarToggle?.(visible);
  }

  /** Flip the track sidebar (see {@link setSidebar}). */
  toggleSidebar(): void {
    this.setSidebar(!this.sidebarShown);
  }

  /** "tracks+pianoroll": switch bottom roll between the selected track and all tracks. */
  setDetailMode(mode: "selected" | "all"): void {
    this.detailMode = mode;
    this.syncDetail();
  }

  /** "tracks+pianoroll": whether the bottom roll is on screen (see {@link MidiLaneOptions.detailOpen}). */
  get detailOpen(): boolean {
    return !!this.detailSection && this.detailShown;
  }

  /** "tracks+pianoroll": show / hide the bottom roll. */
  setDetailOpen(open: boolean): void {
    const sec = this.detailSection;
    if (!sec || open === this.detailShown) return;
    this.detailShown = open;
    const ms = this.options.detailAnimationMs ?? 220;
    // where a running open / close animation has got to, so a quick toggle reverses from there
    const from = this.detailAnim ? sec.getBoundingClientRect().height : open ? 0 : sec.offsetHeight;
    this.endDetailAnim();
    sec.style.display = "";
    if (open) this.pianoRoll?.relayout();
    if (ms > 0 && typeof sec.animate === "function") {
      const to = open ? sec.offsetHeight : 0;
      const anim = sec.animate(
        [{ height: from + "px", overflow: "hidden" }, { height: to + "px", overflow: "hidden" }],
        { duration: ms, easing: "cubic-bezier(.2,.75,.25,1)", fill: "forwards" },
      );
      // cancel() (on finishing or reversing) rejects `finished`: handled, or browsers log an uncaught AbortError
      anim.finished?.catch(() => {});
      // a timer rather than onfinish / finished, which not every DOM runs; fill "forwards" holds the end meanwhile
      const timer = setTimeout(() => this.endDetailAnim(), ms);
      this.detailAnim = { anim, timer };
    } else if (!open) sec.style.display = "none";
    this.options.onDetailToggle?.(open);
  }

  /** The bottom roll's running open / close animation. */
  private detailAnim?: { anim: Animation; timer: ReturnType<typeof setTimeout> };

  /** Stop the open / close animation where it is headed: a closed roll ends hidden. */
  private endDetailAnim(): void {
    const a = this.detailAnim;
    if (!a) return;
    this.detailAnim = undefined;
    clearTimeout(a.timer);
    if (!this.detailShown && this.detailSection) this.detailSection.style.display = "none";
    a.anim.cancel();
  }

  /** `fill`: the tallest note area that still leaves some track rows visible. No limit otherwise. */
  private detailRoom(): number {
    if (!this.options.fill || !this.detailSection) return Infinity;
    const heightOf = (el: HTMLElement) => el.getBoundingClientRect().height;
    const chrome = heightOf(this.detailSection) - this.pianoRoll!.height; // the roll's bar, ruler, pedal lane, legend
    return this.root.clientHeight - heightOf(this.transportRow) - chrome - FILL_MIN_TRACKS;
  }

  private bindDetailResizer(sec: HTMLElement) {
    const pr = this.pianoRoll!;
    const initial = pr.height;
    const el = h("div", { class: "ml-vresize", attrs: { title: "Drag to resize (double-click to reset)" } });
    sec.append(el);
    const set = (height: number) => {
      const min = this.options.minDetailHeight ?? 80;
      const max = Math.max(min, Math.min(this.options.maxDetailHeight ?? (this.options.fill ? Infinity : 800), this.detailRoom()));
      const v = Math.round(Math.max(min, Math.min(max, height)));
      if (v === pr.height) return;
      pr.setHeight(v);
      this.options.onDetailResize?.(v);
    };
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      el.classList.add("ml-dragging");
      const y0 = ev.clientY;
      const h0 = pr.height;
      const move = (e: PointerEvent) => set(h0 + y0 - e.clientY);
      const up = () => {
        el.classList.remove("ml-dragging");
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
    el.addEventListener("dblclick", () => set(initial));
  }

  private closeButton(): HTMLElement {
    const close = h("button", { class: "ml-btn ml-pr-close", attrs: { type: "button", title: "Close (Esc / E)", "aria-label": "Close piano roll" } });
    close.innerHTML = icons.close;
    close.onclick = () => this.setDetailOpen(false);
    return close;
  }

  private syncDetail() {
    const pr = this.pianoRoll;
    if (!pr || !this.arrangement) return;
    const sel = this.arrangement.selectedTrack;
    const all = this.detailMode === "all" || !sel || sel.kind !== "midi";
    pr.update({ tracks: all ? undefined : [sel!.id], focusTrackId: sel?.id ?? null, keyLabels: !all && (sel as MidiTrackData).isDrum ? "all" : "c" });
  }

  private bindKeys(page: boolean) {
    let spaceDown = false;
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement;
      // the key as a shortcut: still "f" with a Chinese IME on or a Cyrillic layout (see shortcutKey)
      const key = shortcutKey(ev);
      if (page) {
        if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || isTextEntry(el)) return;
        if (key !== " " && el.closest?.("input,select,textarea,[role=slider]")) return;
        if (key === " ") spaceDown = true;
      } else if (el.closest("input,textarea,select")) return;
      const p = this.player;
      if ((ev.code === "KeyM" || ev.code === "KeyS") && !ev.ctrlKey && !ev.metaKey) {
        // ev.code, not ev.key: alt+S types "ß" on macOS
        const id = this.arrangement?.selectedTrack?.id ?? this.pianoRoll?.focusTrackId ?? null;
        if (!id || !p.tracks.some((t) => t.id === id)) return;
        ev.preventDefault();
        const m = p.getMixer(id);
        if (ev.code === "KeyM") p.setMuted(id, !m.muted);
        else if (ev.altKey) p.soloOnly(m.solo ? null : id);
        else p.setSolo(id, !m.solo);
        return;
      }
      switch (key) {
        case " ": ev.preventDefault(); void p.toggle(); break;
        case "Enter":
          // Enter activates a focused button / link: leave it to them
          if (el.closest?.("button,a[href],summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[role=switch]")) break;
          ev.preventDefault(); p.seek(0); break;
        case "Home": ev.preventDefault(); p.seek(0); break;
        case "ArrowLeft": ev.preventDefault(); p.seek(p.currentTime - 2); break;
        case "ArrowRight": ev.preventDefault(); p.seek(p.currentTime + 2); break;
        case "+": case "=": this.falling ? this.falling.zoom(1.5) : this.viewport.zoom(1.5, undefined, true); break;
        case "-": this.falling ? this.falling.zoom(1 / 1.5) : this.viewport.zoom(1 / 1.5, undefined, true); break;
        case "0": if (!this.falling) this.viewport.fit(true, true); break;
        case "1": if (!this.falling) this.viewport.zoomComfort(p.currentTime, true); break;
        case "z": case "Z":
          // whole song ⇄ readable zoom around the playhead
          if (this.falling || ev.altKey) break;
          ev.preventDefault();
          if (ev.repeat) break; // holding Z doesn't flip back and forth
          this.viewport.toggleZoom(p.currentTime, true);
          break;
        case "f": case "F":
          if (this.falling || ev.altKey) break;
          ev.preventDefault();
          this.viewport.toggleFollow(); // the transport's follow button updates on the viewport's "follow" event
          break;
        case "l": case "L":
          if (ev.altKey || ev.ctrlKey || ev.metaKey) break; // ⌘L: the address bar
          ev.preventDefault();
          if (!ev.repeat) p.markLoop();
          break;
        case "e": case "E":
          if (this.options.detailOpen === "onSelect" && !ev.altKey) { ev.preventDefault(); this.setDetailOpen(!this.detailShown); }
          break;
        case "Escape":
          if (this.options.detailOpen === "onSelect" && this.detailShown) { ev.preventDefault(); this.setDetailOpen(false); }
          break;
      }
    };
    if (page) {
      // a focused button clicks on Space's keyup: not when that Space played / paused
      const onUp = (ev: KeyboardEvent) => {
        const key = shortcutKey(ev);
        if (key === " " && spaceDown) ev.preventDefault();
        if (key === " ") spaceDown = false;
      };
      document.addEventListener("keydown", onKey);
      document.addEventListener("keyup", onUp);
      this.unsubs.push(() => { document.removeEventListener("keydown", onKey); document.removeEventListener("keyup", onUp); });
    } else this.root.addEventListener("keydown", onKey);
    // clicking anywhere focuses the widget so shortcuts work
    this.root.addEventListener("pointerdown", () => this.root.focus({ preventScroll: true }));
    // ...and a mouse click on a button (transport, M / S, …) doesn't move the focus to it: a focused button takes
    // Enter (and Space) for itself, so after clicking e.g. Stop, Enter would click Stop again instead of rewinding.
    // Keyboard users who tab to a button still get Enter = click.
    this.root.addEventListener("mousedown", (ev) => {
      if ((ev.target as Element).closest?.("button")) ev.preventDefault();
    });
  }

  /** Change theme at runtime. */
  setTheme(theme: ThemeInput): void {
    const t = resolveTheme(theme);
    (this as { theme: Theme }).theme = t;
    applyThemeVars(this.root, t);
    this.arrangement?.setTheme(t);
    this.pianoRoll?.setTheme(t);
    this.falling?.setTheme(t);
  }

  destroy(): void {
    this.endDetailAnim();
    this.unsubs.forEach((u) => u());
    this.transport?.destroy();
    this.arrangement?.destroy();
    this.pianoRoll?.destroy();
    this.falling?.destroy();
    if (this.ownsPlayer) this.player.destroy();
    this.root.remove();
  }
}

/** `fill`: height kept for the arrangement while the bottom roll is dragged up (ruler + about two rows), in px. */
const FILL_MIN_TRACKS = 180;

/** An element that takes typed text (keys typed into it are not shortcuts). */
function isTextEntry(el: HTMLElement): boolean {
  if (!el?.closest) return false;
  if (el.closest("textarea,select,[contenteditable]:not([contenteditable=false])")) return true;
  const input = el.closest("input");
  return !!input && !["range", "checkbox", "radio", "button", "submit", "reset", "color", "file", "image"].includes(input.type);
}

/** Create a {@link MidiLane}. `container` can be an element or a CSS selector. */
export function createMidiLane(container: HTMLElement | string, options: MidiLaneOptions = {}): MidiLane {
  return new MidiLane(container, options);
}
