import type { Track } from "../core/player";
import { firstVisibleNote, type MidiTrackData, type Note, type Pedal, type PedalType } from "../core/midi";
import { GM_DRUM_NAMES, isBlackKey, noteName } from "../core/gm";
import { BaseView, type BaseViewOptions } from "./view";
import { HiDPICanvas, animateLegendAdd, formatTime, h, roundRect } from "./canvas";
import { drawGrid, drawRuler } from "./grid";
import { alpha, applyThemeVars, fontPx, mix, type TrackColor } from "./theme";

/** Packed rows (`usedPitchesOnly`, e.g. a drum kit): row height cap, and the note height inside taller rows. */
const PACKED_ROW_MAX = 48, PACKED_NOTE_MAX = 20;

/** Text insets of the "drums" key list. */
const DRUM_PAD_L = 10, DRUM_PAD_R = 6;
import { buildTrackHeader, densityClass, isHeaderControl, keyButton, type FaderRange, type TrackHeaderItem } from "./trackheader";

/** Minimum keys above/below the notes with keyPadding "auto". */
const AUTO_PAD_MIN = 2;
const PEDAL_TYPES: PedalType[] = ["sustain", "sostenuto", "soft"];
const PEDAL_LABELS: Record<PedalType, string> = { sustain: "Ped.", sostenuto: "Sost.", soft: "Soft" };
const PEDAL_NAMES: Record<PedalType, string> = { sustain: "Sustain pedal", sostenuto: "Sostenuto pedal", soft: "Soft pedal" };

export interface PianoRollViewOptions extends BaseViewOptions {
  /**
   * Which MIDI tracks to show: ids, or a predicate. Default: all MIDI tracks.
   * Change later with {@link PianoRollView.setTracks}.
   */
  tracks?: string[] | ((track: MidiTrackData) => boolean);
  /** Note coloring. Default "track". A function gets the note and its track. */
  colorBy?: "track" | "velocity" | "pitch" | ((note: Note, track: MidiTrackData) => string);
  /** Opacity follows velocity (works with any colorBy). Default false. */
  velocityOpacity?: boolean;
  /** Height of the note area in px. Default 380. */
  height?: number;
  /** Fixed key row height. Default: fit the key range into `height` (clamped to [minNoteHeight, maxNoteHeight]). */
  noteHeight?: number;
  /** Default 5. */
  minNoteHeight?: number;
  /** Default 18 (48 for packed `usedPitchesOnly` rows, e.g. a drum kit; their notes then stay at most 20 px tall). */
  maxNoteHeight?: number;
  /**
   * Visible pitch range. "auto" = notes ± `keyPadding` (with a fixed `keyPadding`, at least 2 octaves).
   * Default "auto".
   */
  keyRange?: "auto" | "full" | [number, number];
  /**
   * Extra keys above/below the notes in the auto range. "auto" picks it from the height and the note range:
   * pad until the rows would drop to `maxNoteHeight`, so short note ranges fill the
   * area with context keys and wide ranges stay tight (at least 2 keys). Default "auto".
   */
  keyPadding?: number | "auto";
  /**
   * Only give rows to pitches that have notes, packed together (no empty rows in between). Handy for drums,
   * which use a few scattered pitches. `"drums"` = only while every shown track is a drum track.
   * When active, `keyRange` / `keyPadding` are ignored, the keyboard is drawn as labelled rows
   * (`keyStyle` ignored) and every row is labelled (`keyLabels: "c"` acts as `"all"`). Default "drums"
   * (a drum kit is a set of instruments, not a scale: no empty rows for unused pitches).
   */
  usedPitchesOnly?: boolean | "drums";
  /** Show the keyboard. Default true. */
  showKeyboard?: boolean;
  /** Keyboard width. Default 64; with `keyStyle` "drums", fitted to the longest drum name (72–180). */
  keyboardWidth?: number;
  /** Which keys get labels. Default "c". */
  keyLabels?: "c" | "all" | "none";
  /**
   * Keyboard drawing style. "piano" = realistic keys (7 equal-width white keys per octave with black keys on top);
   * "rows" = one strip per pitch row; "drums" = a list of drum names (no keys: drums have no pitch), a hit lights
   * its row in the track color. Default "drums" while every shown track is a drum track, else "piano"
   * ("rows" when `keyLabels` is "all").
   */
  keyStyle?: "piano" | "rows" | "drums";
  /** Octave number of middle C (60). Default 4 → C4. Use 3 for Yamaha/Ableton naming. */
  middleCOctave?: number;
  /** Click a key to hear it. Default true. */
  previewOnKeyClick?: boolean;
  /** Highlight sounding notes and keys during playback. Default true. */
  highlightActive?: boolean;
  /** Hover tooltip with note details. Default true. */
  tooltip?: boolean | ((note: Note, track: MidiTrackData) => string);
  /**
   * Track sidebar left of the keyboard: one header per shown track (color, name, instrument, M/S, volume, pan),
   * like the arrangement's header column. Click a header to focus its track (drawn on top, others dimmed; click
   * again to unfocus), hover it to emphasize its notes (see `legendHoverHighlight`). Default false.
   */
  sidebar?: boolean;
  /** Sidebar width (px). Never more than 40% of the view width (but at least 80 px). Default 220. */
  sidebarWidth?: number;
  /** Drag the sidebar's right edge to resize it (double-click resets). Default true. */
  resizableSidebar?: boolean;
  /** Min / max sidebar width when dragging its edge. Default 120 / 480. */
  minSidebarWidth?: number;
  maxSidebarWidth?: number;
  /** Called while the sidebar is resized by dragging. */
  onSidebarResize?: (width: number) => void;
  /**
   * Dragging the sidebar edge below half of `minSidebarWidth` hides the sidebar (`sidebar: false`); dragging back
   * out in the same drag shows it again. Released while hidden, the width from before the drag is kept for when
   * it is shown again. Default true.
   */
  collapsibleSidebar?: boolean;
  /**
   * While the sidebar is hidden (`sidebar: false`), keep a drag handle at the left edge so it can be dragged back
   * out (or double-clicked open). Needs `resizableSidebar`. Default true.
   */
  sidebarEdgeHandle?: boolean;
  /** Called when a drag of the sidebar edge hid / showed the sidebar (see {@link collapsibleSidebar}). */
  onSidebarToggle?: (visible: boolean) => void;
  /** Height of a sidebar row (px), same default as the arrangement's `laneHeight`. The header adapts to it like the arrangement's (see `headerDensity`). Default 72. */
  sidebarRowHeight?: number;
  /** Content of the cell above the sidebar's track list (an element, or a function that fills the cell), like the arrangement's `corner`. Default: empty. */
  sidebarCorner?: HTMLElement | ((el: HTMLElement) => void) | null;
  /** Show the dB fader + pan in sidebar rows (hidden anyway when the sidebar is under 210 px). Default true. */
  showMixer?: boolean;
  /** Show M / S buttons in sidebar rows. Default true. */
  showMuteSolo?: boolean;
  /**
   * Order / rows of the header parts, e.g. `[["name", "fader", "mute", "solo"], ["sub", "pan"]]`. `"name"`, `"sub"`
   * and `"spacer"` stretch, so what follows them sits at the right; parts left out are hidden. Rows under 64 px
   * show only the first row. Default `[["name","mute","solo"],["sub","fader","pan"]]`.
   */
  headerLayout?: TrackHeaderItem[][];
  /**
   * Volume fader range, e.g. `{ min: -80, max: 12 }`. The far left is silence (-∞); `curve` (default 2.2) gives
   * more resolution near the top. Default `{ min: -60, max: 6, curve: 2.2 }`.
   */
  faderRange?: FaderRange;
  /**
   * Show the dB value in a bubble over the knob on hover / drag / focus, on the volume fader
   * (with or without `meter: "fader"`). Default false.
   */
  faderTooltip?: boolean;
  /**
   * Without `meter: "fader"`: a quiet fill from the left end to the knob, so the level reads at
   * a glance. Default false.
   */
  faderFill?: boolean;
  /**
   * Shade of the track color for the header's color strip and pan arc: `"base"` (darker)
   * or `"light"` (the note / waveform shade, so the strip matches the lane). Default `"base"`.
   */
  stripColor?: "base" | "light";
  /**
   * Level meter in the track headers (audio tracks; MIDI lanes on their synth channels, dry, unless the engine uses a
   * custom `workletUrl`): `"strip"` a vertical stereo
   * meter at the right edge, shown at every row height; `"fader"` a stereo meter filling the volume fader's background (GarageBand style), hidden with
   * the fader (short rows, narrow headers, `showMixer: false`); `false` none. In the sidebar rows.
   * Default false (no meters).
   */
  meter?: "strip" | "fader" | false;
  /** Sidebar row subtitle. Default: GM instrument name. */
  subtitle?: (track: Track) => string;
  /** Called when a sidebar click changes {@link focusTrackId} (`null` = unfocused). */
  onTrackSelect?: (track: MidiTrackData | null) => void;
  /** Show the track legend (with mute/solo by click / alt-click). Default: auto (≥2 tracks and no `sidebar`). */
  showLegend?: boolean | "auto";
  /**
   * Hovering a legend chip emphasizes that track's notes: drawn on top at full opacity while the
   * other tracks fade to `legendHoverDim`. Default true.
   */
  legendHoverHighlight?: boolean;
  /** Opacity multiplier for the non-hovered tracks while a track is emphasized. Default 0.2. */
  legendHoverDim?: number;
  /** Fade duration (ms) when the emphasized track changes. 0 = instant. Default 200. */
  legendHoverDuration?: number;
  /** Fade notes of muted tracks. Default true. */
  dimInaudible?: boolean;
  /**
   * Drum note style (a hit has no meaningful length, so none of these show the note's duration). "dots" = a round
   * dot centered on the onset, at most 12 px across and shrinking as you zoom out so dense hi-hats stay apart;
   * "diamonds" = a diamond centered on the onset (drum-editor style); "bars" = a short fixed-width bar starting at
   * the onset. Default "dots".
   */
  drumStyle?: "dots" | "bars" | "diamonds";
  /**
   * Pedal strip below the notes: the pedal-down spans (sustain CC64, sostenuto CC66, soft CC67) of the shown
   * tracks, one row per pedal type, colored per track. `true` = every type that occurs; an array = only those
   * types (in that order). Types without data get no row, so the strip is absent when there are no pedals.
   * It is added below the `height` note area. Default false.
   */
  showPedals?: boolean | PedalType[];
  /** Height of one pedal row (px). Default 14. */
  pedalHeight?: number;
  /** Note corner radius. Default 2. */
  noteRadius?: number;
  /** Outline notes (helps overlapping tracks). Default false. */
  noteOutline?: boolean;
  /** Track drawn on top (e.g. the selected one). */
  focusTrackId?: string | null;
  /** Element placed above the ruler (e.g. tabs). */
  topBar?: HTMLElement | null;
  /** Text in the keyboard corner. Default "". */
  cornerText?: string;
}

/**
 * Piano roll. Shows one or many MIDI tracks on a shared pitch grid, colored per track
 * (layout 3), or the selected track only (detail panel).
 */
export class PianoRollView extends BaseView {
  declare protected opts: PianoRollViewOptions;
  private corner!: HTMLElement;
  private rulerWrap!: HTMLElement;
  private top!: HTMLElement;
  private ruler = new HiDPICanvas();
  private keysWrap!: HTMLElement;
  private keys = new HiDPICanvas();
  private keysOverlay = new HiDPICanvas();
  private gridWrap!: HTMLElement;
  private notesCanvas = new HiDPICanvas();
  private overlay = new HiDPICanvas();
  private legend!: HTMLElement;
  private sbCorner!: HTMLElement;
  private sbList!: HTMLElement;
  private sbRefresh: (() => void)[] = [];
  private sbResizer!: HTMLElement;
  private initialSidebarWidth?: number;
  /** A drag of the sidebar edge is in progress (keeps the handle, and its pointer capture, while collapsed). */
  private sbResizing = false;
  private playheadClip!: HTMLElement;
  private playhead!: HTMLElement;
  private tooltipEl!: HTMLElement;
  private body!: HTMLElement;
  private shown: MidiTrackData[] = [];
  private lo = 21;
  private hi = 108;
  private rowH = 10;
  private scrollY = 0;
  private bodyH = 0;
  /** Pedal rows shown below the notes (top to bottom). */
  private pedalTypes: PedalType[] = [];
  /** Note pitch range for keyRange "auto" + keyPadding "auto" (padding resolved in layout); null otherwise. */
  private autoSpan: [number, number] | null = null;
  /** usedPitchesOnly: the pitches that get a row, top to bottom; null = every pitch in lo..hi. */
  private rows: number[] | null = null;
  /**
   * Between songs (`Player.clear()` until the next load, nothing to show): the rows / keys of the last song are
   * kept (`held`), with its drum-ness, so the roll doesn't flash a default piano range while the next one loads.
   */
  private held = false;
  private heldDrums = false;
  /** A range has been computed from notes (something to hold). */
  private ranged = false;
  private rowIdx = new Map<number, number>();
  private hoveredId: string | null = null;
  private highlightFns = new Set<(trackId: string | null, track: MidiTrackData | null) => void>();
  /** Track kept on top while the emphasis fades in / out. */
  private topId: string | null = null;
  /** Current (animated) emphasis opacity per track id. */
  private emph = new Map<string, number>();
  private emphLast = 0;

  constructor(container: HTMLElement, options: PianoRollViewOptions) {
    super(container, options);
    this.root.classList.add("ml-pr");
    this.buildChrome();
    this.subs.push(this.player.on("mixer", () => {
      this.renderLegend();
      this.sbRefresh.forEach((f) => f());
    }));
    if (this.player.tracks.length) this.onLoad();
  }

  private get kw() {
    if (this.opts.showKeyboard === false) return 0;
    if (this.opts.keyboardWidth !== undefined) return this.opts.keyboardWidth;
    if (this.keyStyle === "drums" && this.labelMode !== "none") return this.drumListWidth;
    // drum names need more room
    return this.labelMode === "all" && this.allDrums ? 118 : 64;
  }

  /** Keyboard style in effect (see the `keyStyle` option). */
  private get keyStyle(): "piano" | "rows" | "drums" {
    const s = this.opts.keyStyle;
    if (s === "drums" || (this.allDrums && (s === undefined || this.rows))) return "drums";
    if (this.rows) return "rows";
    return s ?? (this.opts.keyLabels === "all" ? "rows" : "piano");
  }

  /** Name shown for a pitch row. */
  private rowLabel(p: number): string {
    const ml = this.opts.middleCOctave ?? 4;
    return this.allDrums ? GM_DRUM_NAMES[p] ?? noteName(p, ml) : noteName(p, ml);
  }

  private drumLabelFont(): string {
    return `${Math.max(9, Math.min(fontPx(this.theme, "sm"), Math.floor(this.rowH * 0.8) || 99))}px ${this.theme.font}`;
  }

  /** Width that fits the longest drum name (the list column of `keyStyle` "drums"). */
  private get drumListWidth(): number {
    const ctx = this.keys?.ctx;
    if (!ctx) return 118;
    ctx.save();
    ctx.font = `${fontPx(this.theme, "sm")}px ${this.theme.font}`;
    let w = 0;
    for (const p of this.rowPitches()) w = Math.max(w, ctx.measureText(this.rowLabel(p)).width);
    ctx.restore();
    return Math.min(180, Math.max(72, Math.ceil(w) + DRUM_PAD_L + DRUM_PAD_R));
  }

  /** Effective sidebar width (0 = hidden). */
  get sidebarWidth(): number {
    if (!this.opts.sidebar) return 0;
    const w = this.opts.sidebarWidth ?? 220;
    const rw = this.root.clientWidth;
    return rw ? Math.round(Math.min(w, Math.max(80, rw * 0.4))) : w;
  }

  private get allDrums(): boolean {
    if (this.held) return this.heldDrums;
    return this.shown.length > 0 && this.shown.every((t) => t.isDrum);
  }

  /** keyLabels in effect: compact rows label every row. */
  private get labelMode(): "c" | "all" | "none" {
    const l = this.opts.keyLabels ?? "c";
    return this.rows && l === "c" ? "all" : l;
  }

  private get rowCount(): number {
    return this.rows ? this.rows.length : this.hi - this.lo + 1;
  }

  /** Row index of a pitch (0 = top), -1 when it has no row. */
  private rowOf(p: number): number {
    if (this.rows) return this.rowIdx.get(p) ?? -1;
    return p < this.lo || p > this.hi ? -1 : this.hi - p;
  }

  /** Pitches with a row, top to bottom. */
  private rowPitches(): number[] {
    if (this.rows) return this.rows;
    const out: number[] = [];
    for (let p = this.hi; p >= this.lo; p--) out.push(p);
    return out;
  }

  private renderSidebarCorner() {
    const c = this.opts.sidebarCorner;
    this.sbCorner.replaceChildren();
    if (typeof c === "function") c(this.sbCorner);
    else if (c) this.sbCorner.append(c);
  }

  private buildChrome() {
    const rh = this.opts.showRuler === false ? 0 : this.opts.rulerHeight ?? 34;
    if (this.opts.topBar) this.root.append(this.opts.topBar);
    this.corner = h("div", { class: "ml-corner", text: this.opts.cornerText ?? "", style: { width: this.kw + "px", color: "var(--ml-text-dim)", display: this.kw ? "" : "none" } });
    this.rulerWrap = h("div", { class: "ml-ruler-wrap" }, [this.ruler.el]);
    this.sbCorner = h("div", { class: "ml-corner ml-pr-sb-corner" });
    this.renderSidebarCorner();
    this.sbList = h("div", { class: "ml-pr-sidebar" });
    this.sbList.addEventListener("pointerover", (ev) => {
      if (!(this.opts.legendHoverHighlight ?? true) || ev.pointerType === "touch") return;
      const row = (ev.target as HTMLElement).closest<HTMLElement>(".ml-row");
      this.highlightTrack(row?.dataset.trackId ?? null);
    });
    this.sbList.addEventListener("pointerleave", () => {
      if (this.opts.legendHoverHighlight ?? true) this.highlightTrack(null);
    });
    const top = (this.top = h("div", { class: "ml-pr-top", style: { height: rh + "px", display: rh ? "" : "none" } }, [this.sbCorner, this.corner, this.rulerWrap]));
    this.keysWrap = h("div", { class: "ml-pr-keys", style: { width: this.kw + "px", display: this.kw ? "" : "none" } }, [this.keys.el, this.keysOverlay.el]);
    this.gridWrap = h("div", { class: "ml-pr-grid" }, [this.notesCanvas.el, this.overlay.el]);
    this.body = h("div", { class: "ml-pr-body", style: { height: (this.opts.height ?? 380) + "px" } }, [this.sbList, this.keysWrap, this.gridWrap]);
    this.legend = h("div", { class: "ml-legend" });
    // delegated: chips are re-created on every mixer change
    this.legend.addEventListener("pointerover", (ev) => {
      if (!(this.opts.legendHoverHighlight ?? true) || ev.pointerType === "touch") return;
      const chip = (ev.target as HTMLElement).closest<HTMLElement>(".ml-chip");
      this.highlightTrack(chip?.dataset.trackId ?? null);
    });
    this.legend.addEventListener("pointerleave", () => {
      if (this.opts.legendHoverHighlight ?? true) this.highlightTrack(null);
    });
    this.playhead = h("div", { class: "ml-playhead" });
    this.playheadClip = h("div", { class: "ml-playhead-clip", style: { left: this.sidebarWidth + this.kw + "px" } }, [this.playhead]);
    if (this.opts.showPlayhead === false) this.playheadClip.style.display = "none";
    // The tooltip lives in <body> (position: fixed) so it is never clipped by the widget's overflow:hidden.
    this.tooltipEl = h("div", { class: "ml-tooltip", style: { display: "none", fontFamily: this.theme.font } });
    applyThemeVars(this.tooltipEl, this.theme); // outside the root: carry the theme over
    document.body.append(this.tooltipEl);
    this.sbResizer = h("div", { class: "ml-hresize", attrs: { title: "Drag to resize (double-click to reset)" } });
    this.bindSidebarResizer();
    this.root.append(top, this.body, this.legend, this.playheadClip, this.sbResizer);

    this.bindRuler(this.rulerWrap);
    this.bindTimeline(this.gridWrap, {
      panY: (dy) => {
        const maxScroll = Math.max(0, this.rowCount * this.rowH - this.bodyH);
        const next = Math.max(0, Math.min(maxScroll, this.scrollY + dy));
        if (next === this.scrollY) return false;
        this.scrollY = next;
        this.invalidate();
        return true;
      },
      // touch has no hover: a tap on a note shows its tooltip for a moment
      onTap: (ev) => {
        if (this.opts.tooltip === false) return;
        this.hover(ev);
        clearTimeout(this.tipTimer);
        this.tipTimer = setTimeout(this.hideTooltip, 2500);
      },
    });
    // vertical scroll / zoom
    const onWheel = (ev: WheelEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      if (ev.altKey) {
        ev.preventDefault();
        this.opts.noteHeight = Math.max(3, Math.min(40, this.rowH * Math.exp(-ev.deltaY * 0.003)));
        this.relayout();
        return;
      }
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      const maxScroll = Math.max(0, this.rowCount * this.rowH - this.bodyH);
      if (maxScroll <= 0) return;
      const next = Math.max(0, Math.min(maxScroll, this.scrollY + ev.deltaY));
      if (next === this.scrollY) return; // let the page scroll at the edges
      ev.preventDefault();
      this.scrollY = next;
      this.invalidate();
    };
    this.gridWrap.addEventListener("wheel", onWheel, { passive: false });
    this.keysWrap.addEventListener("wheel", onWheel, { passive: false });
    this.onPress(this.keysWrap, (ev) => {
      if (this.opts.previewOnKeyClick === false) return;
      const y = ev.clientY - this.keysWrap.getBoundingClientRect().top;
      const pitch = this.yToPitch(y);
      if (pitch < 0 || pitch > 127) return;
      // the focused track's instrument (not when it is an audio track, or not shown: then the first shown one)
      const track = this.shown.find((t) => t.id === this.opts.focusTrackId) ?? this.shown[0];
      void this.player.previewNote(pitch, track?.id);
      this.flashKey = { pitch, until: performance.now() + 250, track };
      this.drawFrame(this.player.currentTime);
      setTimeout(() => this.drawFrame(this.player.currentTime), 260);
    });
    if (this.opts.tooltip !== false) {
      this.gridWrap.addEventListener("pointermove", (ev) => {
        if (ev.pointerType === "touch") return;
        if (ev.buttons & 1) this.hideTooltip(); // dragging scrubs: no tooltip following the pointer
        else this.hover(ev);
      });
      this.gridWrap.addEventListener("pointerleave", (ev) => ev.pointerType !== "touch" && (this.tooltipEl.style.display = "none"));
      // fixed positioning would leave it floating if the page scrolls under a stationary cursor
      window.addEventListener("scroll", this.hideTooltip, { passive: true, capture: true });
      this.subs.push(() => window.removeEventListener("scroll", this.hideTooltip, true));
    }
  }

  private bindSidebarResizer() {
    const el = this.sbResizer;
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      el.classList.add("ml-dragging");
      this.sbResizing = true;
      const x0 = ev.clientX;
      const w0 = this.sidebarWidth;
      // started from the edge handle (sidebar hidden): a collapse restores the width it had
      let collapsed = !this.opts.sidebar;
      const restore = collapsed ? this.opts.sidebarWidth : w0;
      const move = (e: PointerEvent) => {
        const w = w0 + e.clientX - x0;
        const under = this.opts.collapsibleSidebar !== false && w < (this.opts.minSidebarWidth ?? 120) / 2;
        if (under !== collapsed) {
          collapsed = under;
          if (under && this.opts.sidebarWidth !== undefined) this.opts.sidebarWidth = restore;
          this.update({ sidebar: !under });
          this.opts.onSidebarToggle?.(!under);
        }
        if (!under) this.setSidebarWidth(w);
      };
      const up = () => {
        this.sbResizing = false;
        this.relayout();
        el.classList.remove("ml-dragging");
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
    el.addEventListener("dblclick", () => {
      if (this.opts.sidebar) return this.setSidebarWidth(this.initialSidebarWidth ?? 220);
      this.update({ sidebar: true });
      this.opts.onSidebarToggle?.(true);
    });
  }

  /** Resize the sidebar (clamped to min/maxSidebarWidth). */
  setSidebarWidth(width: number): void {
    const min = this.opts.minSidebarWidth ?? 120;
    const max = Math.max(min, this.opts.maxSidebarWidth ?? 480);
    const w = Math.round(Math.max(min, Math.min(max, width)));
    if (w === this.sidebarWidth) return;
    this.initialSidebarWidth ??= this.opts.sidebarWidth ?? 220;
    this.opts.sidebarWidth = w;
    this.relayout();
    this.opts.onSidebarResize?.(w);
  }

  /** A key just clicked, lit for a moment in the color of the track it sounds as. */
  private flashKey: { pitch: number; until: number; track?: MidiTrackData } | null = null;
  private tipTimer?: ReturnType<typeof setTimeout>;
  private hideTooltip = () => {
    if (this.tooltipEl) this.tooltipEl.style.display = "none";
  };

  /**
   * Emphasize one track's notes (others fade to `legendHoverDim`), or `null` to clear.
   * Used by `legendHoverHighlight`; call it yourself to link other UI (e.g. arrangement rows).
   * An id that isn't shown fades every track (e.g. the instrument hovered elsewhere is missing here).
   */
  highlightTrack(trackId: string | null): void {
    if (this.hoveredId === trackId) return;
    this.hoveredId = trackId;
    if (trackId) this.topId = trackId;
    this.legend.querySelectorAll<HTMLElement>(".ml-chip").forEach((c) => c.classList.toggle("ml-hot", c.dataset.trackId === trackId));
    this.invalidate();
    const track = (trackId && this.shown.find((t) => t.id === trackId)) || null;
    for (const fn of [...this.highlightFns]) fn(trackId, track);
  }

  /**
   * Listen for changes of the emphasized track (legend hover or {@link highlightTrack}). `track` is null when
   * cleared or when the id isn't shown here. Returns an unsubscribe function. See also {@link linkHighlight}.
   */
  onHighlightChange(fn: (trackId: string | null, track: MidiTrackData | null) => void): () => void {
    this.highlightFns.add(fn);
    return () => this.highlightFns.delete(fn);
  }

  /** Track drawn on top / chosen in the sidebar ({@link PianoRollViewOptions.focusTrackId}), or null. */
  get focusTrackId(): string | null {
    return this.opts.focusTrackId ?? null;
  }

  /** Track currently emphasized via {@link highlightTrack} / legend hover. */
  get highlightedTrackId(): string | null {
    return this.hoveredId;
  }

  /** Shown tracks in draw order (emphasized track last, i.e. on top). */
  private get drawOrder(): MidiTrackData[] {
    const hId = this.topId;
    if (!hId || !this.shown.some((t) => t.id === hId)) return this.shown;
    return [...this.shown.filter((t) => t.id !== hId), ...this.shown.filter((t) => t.id === hId)];
  }

  /** Emphasis opacity a track is heading to (hover emphasis, else focus dimming). */
  private emphTarget(t: MidiTrackData): number {
    const hId = this.hoveredId;
    if (hId) return hId === t.id ? 1 : this.opts.legendHoverDim ?? 0.2;
    if (this.shown.length < 2) return 1;
    const focus = this.opts.focusTrackId;
    return focus && focus !== t.id ? 0.45 : 1;
  }

  /** Advance the emphasis fade one step; keeps redrawing until settled. */
  private stepEmphasis() {
    const now = performance.now();
    const dur = this.opts.legendHoverDuration ?? 200;
    const dt = this.emphLast ? now - this.emphLast : 16;
    // exponential approach: ~95% of the way after `dur`
    const k = dur > 0 ? 1 - Math.exp((-3 * dt) / dur) : 1;
    let moving = false;
    for (const t of this.shown) {
      const target = this.emphTarget(t);
      const cur = this.emph.get(t.id);
      let next = cur === undefined ? target : cur + (target - cur) * k;
      if (Math.abs(target - next) < 0.004) next = target;
      else moving = true;
      this.emph.set(t.id, next);
    }
    if (moving) {
      this.emphLast = now;
      this.invalidate();
    } else {
      this.emphLast = 0;
      if (!this.hoveredId) this.topId = null;
    }
  }

  /** Change which tracks are shown (ids or predicate). */
  setTracks(tracks: PianoRollViewOptions["tracks"]): void {
    this.opts.tracks = tracks;
    this.rebuild();
    this.relayout();
  }

  /** Update options at runtime (shallow merge) and redraw. */
  update(patch: Partial<PianoRollViewOptions>): void {
    Object.assign(this.opts, patch);
    if (patch.sidebarWidth !== undefined) this.initialSidebarWidth = patch.sidebarWidth;
    if (patch.cornerText !== undefined) this.corner.textContent = patch.cornerText;
    if ("sidebarCorner" in patch) this.renderSidebarCorner();
    this.rebuild();
    this.relayout();
  }

  /** Height of the note area (`height` option). */
  get height(): number {
    return this.opts.height ?? 380;
  }

  /** Change the note area's height without rebuilding (e.g. while it is dragged). */
  setHeight(height: number): void {
    if (height === this.opts.height) return;
    this.opts.height = height;
    this.relayout();
  }

  /** Scroll vertically so `pitch` is centred. */
  centerPitch(pitch: number): void {
    const r = this.rowOf(pitch);
    if (r < 0) return;
    const y = r * this.rowH;
    const maxScroll = Math.max(0, this.rowCount * this.rowH - this.bodyH);
    this.scrollY = Math.max(0, Math.min(maxScroll, y - this.bodyH / 2));
    this.invalidate();
  }

  protected rebuild(): void {
    if (this.tooltipEl) applyThemeVars(this.tooltipEl, this.theme); // rebuild runs on setTheme
    const sel = this.opts.tracks;
    const midi = this.player.tracks.filter((t): t is MidiTrackData & Track => t.kind === "midi");
    this.shown = !sel ? midi : Array.isArray(sel) ? midi.filter((t) => sel.includes(t.id)) : midi.filter(sel);
    // focus track drawn last (on top)
    const f = this.opts.focusTrackId;
    if (f) this.shown = [...this.shown.filter((t) => t.id !== f), ...this.shown.filter((t) => t.id === f)];
    this.computeRange();
    this.computePedals();
    this.renderLegend();
    this.renderSidebar();
  }

  private computePedals() {
    const sp = this.opts.showPedals ?? false;
    const want = sp === true ? PEDAL_TYPES : sp || [];
    const has = new Set<PedalType>();
    for (const t of this.shown) for (const p of t.pedals ?? []) has.add(p.type);
    this.pedalTypes = want.filter((ty, i) => has.has(ty) && want.indexOf(ty) === i);
  }

  private get pedalRowH(): number {
    return this.opts.pedalHeight ?? 14;
  }

  /** Height of the pedal strip (0 = none). */
  private get pedalH(): number {
    return this.pedalTypes.length * this.pedalRowH;
  }

  private renderSidebar() {
    this.sbRefresh = [];
    const show = !!this.opts.sidebar;
    this.sbList.style.display = this.sbCorner.style.display = show ? "" : "none";
    if (!show) {
      this.sbList.replaceChildren();
      return;
    }
    const rh = this.opts.sidebarRowHeight ?? 72;
    const focus = this.opts.focusTrackId ?? null;
    const tracks = this.shown.slice().sort((a, b) => a.index - b.index);
    if (!tracks.length) {
      this.sbList.replaceChildren(h("div", { class: "ml-empty-header-text ml-pr-sb-empty", text: "No tracks" }));
      return;
    }
    this.sbList.replaceChildren(
      ...tracks.map((t) => {
        const header = h("div", { class: "ml-header" });
        const row = h("div", { class: "ml-row" + (t.id === focus ? " ml-selected" : "") + densityClass(rh), style: { height: rh + "px" }, attrs: { "data-track-id": t.id } }, [header]);
        this.sbRefresh.push(buildTrackHeader(header, t, {
          player: this.player,
          color: this.colorOf(t),
          showMixer: this.opts.showMixer,
          showMuteSolo: this.opts.showMuteSolo,
          subtitle: this.opts.subtitle,
          layout: this.opts.headerLayout,
          faderRange: this.opts.faderRange,
          faderTooltip: this.opts.faderTooltip,
          faderFill: this.opts.faderFill,
          stripColor: this.opts.stripColor,
          meter: this.opts.meter,
          pickColor: this.opts.colorPicker !== false ? (anchor, ev) => this.pickColor(t, anchor, ev) : undefined,
        }));
        header.addEventListener("click", (ev) => {
          if (isHeaderControl(ev.target)) return;
          const next = this.opts.focusTrackId === t.id ? null : t.id;
          this.update({ focusTrackId: next });
          this.opts.onTrackSelect?.(next ? t : null);
        });
        return row;
      }),
    );
  }

  private computeRange() {
    const empty = !this.shown.some((t) => t.notes.length);
    if (empty && this.player.cleared && this.ranged) {
      this.held = true;
      return;
    }
    this.held = false;
    this.ranged = !empty;
    if (!empty) this.heldDrums = this.allDrums;
    const kr = this.opts.keyRange ?? "auto";
    this.autoSpan = null;
    this.rows = null;
    this.rowIdx.clear();
    const used = this.opts.usedPitchesOnly ?? "drums";
    if (used === true || (used === "drums" && this.allDrums)) {
      const set = new Set<number>();
      for (const t of this.shown) for (const n of t.notes) set.add(n.pitch);
      if (set.size) {
        this.rows = [...set].sort((a, b) => b - a);
        this.rows.forEach((p, i) => this.rowIdx.set(p, i));
        this.lo = this.rows[this.rows.length - 1];
        this.hi = this.rows[0];
        this.scrollY = 0;
        return;
      }
    }
    if (kr === "full") [this.lo, this.hi] = [0, 127];
    else if (Array.isArray(kr)) [this.lo, this.hi] = kr;
    else {
      let lo = 127, hi = 0;
      for (const t of this.shown) {
        if (!t.notes.length) continue;
        lo = Math.min(lo, t.pitchRange[0]);
        hi = Math.max(hi, t.pitchRange[1]);
      }
      if (lo > hi) [lo, hi] = [48, 72];
      const kp = this.opts.keyPadding ?? "auto";
      this.autoSpan = kp === "auto" ? [lo, hi] : null;
      const pad = kp === "auto" ? AUTO_PAD_MIN : kp;
      lo -= pad;
      hi += pad;
      if (hi - lo < 24) {
        const mid = Math.round((lo + hi) / 2);
        lo = mid - 12;
        hi = mid + 12;
      }
      this.lo = Math.max(0, lo);
      this.hi = Math.min(127, hi);
    }
    this.scrollY = 0;
  }

  /** keyPadding "auto": pad the note range until the rows reach the preferred height, filling the area. */
  private applyAutoPadding() {
    const [nlo, nhi] = this.autoSpan!;
    // not noteHeight: wheel-zooming the rows sets it, and that should zoom, not re-pad
    const rowPref = this.opts.maxNoteHeight ?? 18;
    const rows = Math.ceil(this.bodyH / rowPref); // ceil: rows end up ≤ rowPref and fill the height exactly
    const span = nhi - nlo + 1;
    const extra = Math.max(2 * AUTO_PAD_MIN, rows - span);
    let lo = nlo - Math.floor(extra / 2);
    let hi = nhi + Math.ceil(extra / 2);
    // keep the total when one end hits the MIDI range
    if (lo < 0) [hi, lo] = [Math.min(127, hi - lo), 0];
    if (hi > 127) [lo, hi] = [Math.max(0, lo - (hi - 127)), 127];
    this.lo = lo;
    this.hi = hi;
  }

  private renderLegend() {
    const show = this.opts.showLegend ?? "auto";
    const visible = show === true || (show === "auto" && this.shown.length > 1 && !this.opts.sidebar);
    this.legend.style.display = visible ? "" : "none";
    if (!visible) return;
    // re-rendered on every mixer change: keep keyboard focus on the same chip
    const focused = this.legend.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const refocus = focused && { id: focused.closest<HTMLElement>(".ml-chip")?.dataset.trackId, dot: focused.tagName === "I" };
    this.legend.replaceChildren(
      ...this.shown
        .slice()
        .sort((a, b) => a.index - b.index)
        .map((t) => {
          const c = this.colorOf(t);
          const m = this.player.getMixer(t.id);
          const chip = h("div", {
            class: "ml-chip" + (this.player.isAudible(t.id) ? "" : " ml-off") + (m.solo ? " ml-soloed" : "") + (t.id === this.hoveredId ? " ml-hot" : ""),
            attrs: { "data-track-id": t.id },
            title: "Click: mute · Alt/⌥-click: solo",
          }, [h("i", { style: { background: c.light } }), t.name]);
          const dot = chip.firstElementChild as HTMLElement;
          if (this.opts.colorPicker !== false) {
            dot.classList.add("ml-pickable");
            dot.title = "Change color";
            dot.onclick = (ev) => {
              ev.stopPropagation();
              this.pickColor(t, dot, ev);
            };
          }
          keyButton(chip, `${t.name}: mute (alt: solo)`);
          chip.setAttribute("aria-pressed", String(m.muted));
          if (dot.classList.contains("ml-pickable")) keyButton(dot, `Change color of ${t.name}`);
          chip.onclick = (ev) => {
            if (ev.altKey) this.player.setSolo(t.id, !m.solo);
            else this.player.setMuted(t.id, !m.muted);
          };
          return chip;
        }),
    );
    if (refocus?.id) {
      const chip = [...this.legend.querySelectorAll<HTMLElement>(".ml-chip")].find((c) => c.dataset.trackId === refocus.id);
      ((refocus.dot ? chip?.querySelector("i") : chip) as HTMLElement | null | undefined)?.focus({ preventScroll: true });
    }
  }

  protected layout(): void {
    const sw = this.sidebarWidth;
    this.sbCorner.style.width = this.sbList.style.width = sw + "px";
    this.root.classList.toggle("ml-h-narrow", sw > 0 && sw < 210);
    const w = this.root.clientWidth - sw - this.kw;
    this.ownContentWidth = w;
    this.viewport.reportWidth(this, w);
    const rh = this.opts.showRuler === false ? 0 : this.opts.rulerHeight ?? 34;
    this.top.style.height = rh + "px";
    this.top.style.display = rh ? "" : "none";
    this.ruler.resize(w, rh);
    const ph = this.pedalH;
    this.body.style.height = (this.opts.height ?? 380) + ph + "px";
    this.bodyH = Math.max(0, this.body.clientHeight - ph);
    if (!this.rows && this.autoSpan && (this.opts.keyRange ?? "auto") === "auto") this.applyAutoPadding();
    const keys = this.rowCount;
    const fit = this.bodyH / keys;
    // packed rows (a few drum pieces) grow taller to fill more of the area; their notes keep a normal size
    const maxH = this.opts.maxNoteHeight ?? (this.rows ? PACKED_ROW_MAX : 18);
    this.rowH = this.opts.noteHeight ?? Math.max(this.opts.minNoteHeight ?? 5, Math.min(maxH, fit));
    if (this.opts.noteHeight === undefined && this.rowH > fit && fit >= (this.opts.minNoteHeight ?? 5)) this.rowH = fit;
    const maxScroll = Math.max(0, keys * this.rowH - this.bodyH);
    if (this.scrollY > maxScroll) this.scrollY = maxScroll;
    // touch: drag scrolls the pitch rows only when they overflow; otherwise vertical swipes scroll the page
    if (this.opts.touchGestures !== false) this.gridWrap.style.touchAction = maxScroll > 0 ? "none" : "pan-y";
    this.notesCanvas.resize(w, this.bodyH + ph);
    this.overlay.resize(w, this.bodyH + ph);
    this.keys.resize(this.kw, this.bodyH + ph);
    this.keysOverlay.resize(this.kw, this.bodyH + ph);
    const kw = this.kw;
    this.corner.style.width = kw + "px";
    this.corner.style.display = kw ? "" : "none";
    this.keysWrap.style.width = kw + "px";
    this.keysWrap.style.display = kw ? "" : "none";
    // playhead spans ruler + note area only (not the top bar / legend)
    this.playheadClip.style.left = sw + kw + "px";
    this.playheadClip.style.top = (this.opts.topBar?.offsetHeight ?? 0) + "px";
    this.playheadClip.style.bottom = "auto";
    this.playheadClip.style.height = rh + this.bodyH + ph + "px";
    const rs = this.sbResizer.style;
    const resizable = this.opts.resizableSidebar !== false;
    const edge = resizable && !this.opts.sidebar && this.opts.sidebarEdgeHandle !== false;
    rs.display = (sw && resizable) || this.sbResizing || edge ? "" : "none";
    this.sbResizer.classList.toggle("ml-hresize-edge", !sw);
    this.sbResizer.title = sw ? "Drag to resize (double-click to reset)" : "Drag to show the track sidebar";
    rs.left = sw + "px";
    rs.top = this.playheadClip.style.top;
    rs.bottom = "auto";
    rs.height = rh + this.bodyH + ph + "px";
  }

  private pitchToY(p: number): number {
    return (this.rows ? this.rowOf(p) : this.hi - p) * this.rowH - this.scrollY;
  }

  /** Pitch of the row at y, -1 when there is none. */
  private yToPitch(y: number): number {
    if (y >= this.bodyH) return -1; // pedal strip
    const r = Math.floor((y + this.scrollY) / this.rowH);
    if (this.rows) return this.rows[r] ?? -1;
    return this.hi - r;
  }

  protected draw(): void {
    const theme = this.theme;
    if (this.opts.showRuler !== false) drawRuler(this.ruler.ctx, this.grid, theme, this.ruler.width, this.ruler.height);
    this.drawKeys();
    const { ctx, width } = this.notesCanvas;
    const height = this.bodyH;
    ctx.clearRect(0, 0, width, this.notesCanvas.height);
    // rows
    const rows = this.rowPitches();
    for (let i = 0; i < rows.length; i++) {
      const p = rows[i];
      const y = this.pitchToY(p);
      if (y > height || y + this.rowH < 0) continue;
      ctx.fillStyle = (this.rows ? i % 2 === 1 : isBlackKey(p)) ? theme.laneAlt : theme.lane;
      ctx.fillRect(0, y, width, this.rowH);
      if (this.rows) {
        ctx.fillStyle = theme.gridBeat;
        ctx.fillRect(0, Math.round(y + this.rowH) - 0.5, width, 1);
      } else if (p % 12 === 0 || p % 12 === 5) {
        ctx.fillStyle = p % 12 === 0 ? theme.gridBar : theme.gridBeat;
        ctx.fillRect(0, Math.round(y + this.rowH) - 0.5, width, 1);
      }
    }
    const ph = this.pedalH;
    if (ph) {
      ctx.fillStyle = theme.panel;
      ctx.fillRect(0, height, width, ph);
    }
    if (this.opts.showGrid !== false) drawGrid(ctx, this.grid, theme, 0, height + ph, this.opts.gridDetail);
    this.drawLoop(ctx, width, height + ph);
    this.stepEmphasis();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    for (const t of this.drawOrder) this.drawTrackNotes(ctx, t, false, 0);
    ctx.restore();
    if (ph) this.drawPedals(ctx, width, height);
  }

  /** Visible pedal spans of a track, per row. */
  private *visiblePedals(t: MidiTrackData, t0: number, t1: number): Generator<[Pedal, number]> {
    for (const p of t.pedals ?? []) {
      if (p.start > t1) break;
      if (p.end < t0) continue;
      const row = this.pedalTypes.indexOf(p.type);
      if (row >= 0) yield [p, row];
    }
  }

  private drawPedals(ctx: CanvasRenderingContext2D, width: number, top: number) {
    const theme = this.theme;
    const vp = this.viewport;
    const rh = this.pedalRowH;
    ctx.fillStyle = theme.border;
    ctx.fillRect(0, top, width, 1);
    const t0 = vp.scrollTime, t1 = vp.xToTime(width);
    const bh = Math.max(2, rh - 5);
    for (const t of this.drawOrder) {
      const c = this.colorOf(t);
      const dim = (this.opts.dimInaudible ?? true) && !this.player.isAudible(t.id) ? theme.mutedOpacity : 1;
      const emph = this.emph.get(t.id) ?? this.emphTarget(t);
      ctx.globalAlpha = 0.7 * dim * emph;
      ctx.fillStyle = c.light;
      for (const [p, row] of this.visiblePedals(t, t0, t1)) {
        const x = vp.timeToX(p.start);
        const w = Math.max(2, vp.timeToX(p.end) - x);
        roundRect(ctx, x, top + row * rh + 3, w, bh, Math.min(2, bh / 2));
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Pedal types held down at `time` → color of the (topmost) track holding it. */
  private activePedals(time: number): Map<PedalType, string> {
    const out = new Map<PedalType, string>();
    for (const t of this.drawOrder) {
      if (!this.player.isAudible(t.id)) continue;
      for (const [p] of this.visiblePedals(t, time, time)) if (p.start <= time && p.end > time) out.set(p.type, this.colorOf(t).light);
    }
    return out;
  }

  protected onTrackAdded(track: Track): void {
    const from = this.legend.style.display === "none" ? 0 : this.legend.getBoundingClientRect().height;
    super.onTrackAdded(track);
    animateLegendAdd(this.legend, track.id, from, this.opts.trackAnimation ?? 320);
  }

  protected onTrackRemoved(track: Track): void {
    const from = this.legend.style.display === "none" ? 0 : this.legend.getBoundingClientRect().height;
    if (this.hoveredId === track.id) this.highlightTrack(null);
    if (this.topId === track.id) this.topId = null;
    super.onTrackRemoved(track);
    animateLegendAdd(this.legend, track.id, from, this.opts.trackAnimation ?? 320); // eases the legend's height
  }

  protected onNotes(trackId: string, notes: Note[]): void {
    // Grow the key range when a streamed note falls outside it (fixed ranges stay as they are).
    // Compact rows: a new pitch needs its own row.
    const compact = this.rows || (this.opts.usedPitchesOnly ?? false) !== false;
    if ((compact || (this.opts.keyRange ?? "auto") === "auto") && this.shown.some((t) => t.id === trackId)) {
      const [lo, hi] = this.autoSpan ?? [this.lo, this.hi];
      const outside = this.rows ? (n: Note) => !this.rowIdx.has(n.pitch) : (n: Note) => n.pitch < lo || n.pitch > hi;
      if (notes.some(outside)) {
        this.computeRange();
        this.relayout();
        return;
      }
    }
    this.invalidate();
  }

  private noteColor(n: Note, t: MidiTrackData, c: TrackColor): string {
    const cb = this.opts.colorBy ?? "track";
    if (typeof cb === "function") return cb(n, t);
    if (cb === "velocity") return `hsl(${220 - (n.velocity / 127) * 200}, 75%, ${45 + (n.velocity / 127) * 20}%)`;
    if (cb === "pitch") return `hsl(${(n.pitch % 12) * 30}, 65%, 65%)`;
    return c.light;
  }

  private drawTrackNotes(ctx: CanvasRenderingContext2D, t: MidiTrackData, activeOnly: boolean, time: number) {
    const vp = this.viewport;
    const theme = this.theme;
    const c = this.colorOf(t);
    const inaudible = !this.player.isAudible(t.id);
    const dim = (this.opts.dimInaudible ?? true) && inaudible;
    if (activeOnly && inaudible) return;
    const t0 = activeOnly ? time : vp.scrollTime;
    const t1 = activeOnly ? time : vp.xToTime(this.contentWidth);
    const notes = t.notes;
    const rowH = this.rowH;
    // notes fill their row, except tall packed rows: there they stay note-sized, centered
    const cap = this.rows && this.opts.maxNoteHeight === undefined && this.opts.noteHeight === undefined ? PACKED_NOTE_MAX : Infinity;
    const nh0 = Math.min(cap, Math.max(2, rowH - (rowH > 6 ? 2 : 1)));
    const rad = Math.min(this.opts.noteRadius ?? 2, nh0 / 2);
    const outline = this.opts.noteOutline ?? false;
    const velOp = this.opts.velocityOpacity ?? false;
    const drumStyle = t.isDrum ? this.opts.drumStyle ?? "dots" : null;
    const diamonds = drumStyle === "diamonds";
    const dots = drumStyle === "dots";
    // dot radius: fits the note height, at most 6 px, and shrinks with the zoom (≈ 0.04 s per radius)
    const dotMax = Math.max(1.5, Math.min(6, vp.pxPerSecond * 0.04));
    const baseAlpha = dim ? theme.mutedOpacity : 1;
    const emph = this.emph.get(t.id) ?? this.emphTarget(t);
    for (let i = firstVisibleNote(notes, t0, t.maxNoteLength); i < notes.length; i++) {
      const n = notes[i];
      if (n.start > t1) break;
      if (n.end < t0 || (activeOnly && !(n.start <= time && n.end > time))) continue;
      if (this.rowOf(n.pitch) < 0) continue;
      const ap = activeOnly ? 1 : this.appear(n);
      const nh = ap < 1 ? nh0 * (0.45 + 0.55 * easeOut(ap)) : nh0;
      const y = this.pitchToY(n.pitch) + (rowH - nh) / 2;
      if (y > this.bodyH || y + nh < 0) continue;
      const x = vp.timeToX(n.start);
      const w = Math.max(2, vp.timeToX(n.end) - x);
      const color = ap < 1 ? mix(mix(this.noteColor(n, t, c), "#ffffff", 0.75), this.noteColor(n, t, c), ap) : this.noteColor(n, t, c);
      ctx.globalAlpha = baseAlpha * (velOp ? 0.3 + 0.7 * (n.velocity / 127) : 1) * emph * (ap < 1 ? 0.2 + 0.8 * ap : 1);
      if (ap < 1) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 14 * (1 - ap);
      }
      if (activeOnly) {
        ctx.globalAlpha = emph;
        ctx.shadowColor = alpha(color, 0.6);
        ctx.shadowBlur = 4;
        ctx.fillStyle = mix(color, "#ffffff", 0.55);
      } else ctx.fillStyle = color;
      if (dots) {
        const r = Math.max(1.5, Math.min(dotMax, nh / 2));
        ctx.beginPath();
        ctx.arc(x, y + nh / 2, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (diamonds) {
        const s = nh / 2 + 1;
        ctx.beginPath();
        ctx.moveTo(x, y + nh / 2 - s);
        ctx.lineTo(x + s, y + nh / 2);
        ctx.lineTo(x, y + nh / 2 + s);
        ctx.lineTo(x - s, y + nh / 2);
        ctx.closePath();
        ctx.fill();
      } else {
        const ww = t.isDrum ? Math.min(w, Math.max(4, nh0 * 0.6)) : w - 0.5;
        roundRect(ctx, x, y, ww, nh, rad);
        ctx.fill();
        if (outline && !activeOnly && nh >= 5) {
          ctx.strokeStyle = alpha("#000000", 0.35);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  private drawKeys(active?: Map<number, string>, pedals?: Map<PedalType, string>) {
    if (!this.kw) return;
    const target = active ? this.keysOverlay : this.keys;
    const { ctx, width } = target;
    const height = this.bodyH;
    ctx.clearRect(0, 0, width, target.height);
    if (this.pedalH) this.drawPedalLabels(ctx, width, height, active ? pedals ?? new Map() : undefined);
    if (active && active.size === 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    const style = this.keyStyle;
    if (style === "drums") this.drawKeyDrums(ctx, width, height, active);
    else if (style === "rows") this.drawKeyRows(ctx, width, height, active);
    else this.drawKeyPiano(ctx, width, height, active);
    if (!active && style !== "drums") this.drawKeyLabels(ctx, width, height);
    ctx.restore();
    if (!active) {
      ctx.fillStyle = this.theme.border;
      ctx.fillRect(width - 1, 0, 1, height + this.pedalH);
    }
  }

  /** Pedal row labels left of the strip; on the overlay (`active` given) only the rows of held pedals, lit. */
  private drawPedalLabels(ctx: CanvasRenderingContext2D, width: number, top: number, active?: Map<PedalType, string>) {
    const theme = this.theme;
    const rh = this.pedalRowH;
    if (!active) {
      ctx.fillStyle = theme.panel;
      ctx.fillRect(0, top, width, this.pedalH);
      ctx.fillStyle = theme.border;
      ctx.fillRect(0, top, width, 1);
    }
    ctx.font = `${Math.max(8, Math.min(11, rh * 0.75))}px ${theme.font}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    this.pedalTypes.forEach((ty, i) => {
      const y = top + i * rh;
      const on = active?.get(ty);
      if (active && !on) return;
      if (on) {
        ctx.fillStyle = alpha(on, 0.85);
        ctx.fillRect(0, y + 1, width - 1, rh - 1);
      }
      if (rh < 8) return;
      ctx.fillStyle = on ? "#111" : theme.textDim;
      ctx.fillText(fitText(ctx, PEDAL_LABELS[ty], width - 10), width - 5, y + rh / 2 + 0.5);
    });
  }

  private blackKeyWidth(width: number): number {
    return Math.round(Math.min(width * 0.62, 40));
  }

  /**
   * Vertical span [top, bottom] of a white key in "piano" style. C–E share the 5 rows from C to E (3 keys),
   * F–B share the 7 rows from F to B (4 keys), so B|C and E|F edges stay on row boundaries.
   */
  private whiteKeySpan(p: number): [number, number] {
    const pc = p % 12;
    const octBottom = this.pitchToY(p - pc) + this.rowH;
    const [start, rows, n, idx] = pc < 5 ? [0, 5, 3, [0, 2, 4].indexOf(pc)] : [5, 7, 4, [5, 7, 9, 11].indexOf(pc)];
    const kh = (rows / n) * this.rowH;
    const bottom = octBottom - start * this.rowH - idx * kh;
    return [bottom - kh, bottom];
  }

  private drawKeyPiano(ctx: CanvasRenderingContext2D, width: number, height: number, active?: Map<number, string>) {
    const theme = this.theme;
    const blackW = this.blackKeyWidth(width);
    const visible = (top: number, bottom: number) => bottom >= 0 && top <= height;
    if (!active) {
      ctx.fillStyle = theme.keyWhite;
      ctx.fillRect(0, 0, width, height);
    }
    // white keys (one beyond each end so partial keys at the range edges are complete)
    for (let p = this.lo - 1; p <= this.hi + 1; p++) {
      if (p < 0 || p > 127 || isBlackKey(p)) continue;
      const [top, bottom] = this.whiteKeySpan(p);
      if (!visible(top, bottom)) continue;
      if (active) {
        const act = active.get(p);
        if (!act) continue;
        ctx.fillStyle = alpha(act, 0.85);
        ctx.fillRect(0, top, width, bottom - top);
      } else {
        // subtle shading towards the black-key end, then the key edge
        const g = ctx.createLinearGradient(0, 0, width, 0);
        g.addColorStop(0, "rgba(0,0,0,0.10)");
        g.addColorStop(0.25, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, top, width, bottom - top);
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.fillRect(0, Math.round(bottom) - 0.5, width, 1);
      }
    }
    // black keys on top (redrawn on the overlay so active white keys don't cover them)
    for (let p = this.lo; p <= this.hi; p++) {
      if (!isBlackKey(p)) continue;
      const y = this.pitchToY(p);
      if (!visible(y, y + this.rowH)) continue;
      const act = active?.get(p);
      if (active && !act && !this.blackNeedsRedraw(p, active)) continue;
      ctx.fillStyle = theme.keyBlack;
      roundRect(ctx, 0, y, blackW, this.rowH, [0, 3, 3, 0]);
      ctx.fill();
      if (act) {
        ctx.fillStyle = alpha(act, 0.85);
        roundRect(ctx, 0, y, blackW, this.rowH, [0, 3, 3, 0]);
        ctx.fill();
      } else if (this.rowH >= 6) {
        // highlight strip suggesting the key's top face
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(1, y + 1, blackW - 4, Math.max(1, this.rowH * 0.18));
      }
    }
  }

  /** On the overlay, a black key must be repainted when an adjacent white key is highlighted underneath it. */
  private blackNeedsRedraw(p: number, active: Map<number, string>): boolean {
    return active.has(p - 1) || active.has(p + 1);
  }

  private drawKeyRows(ctx: CanvasRenderingContext2D, width: number, height: number, active?: Map<number, string>) {
    const theme = this.theme;
    const blackW = this.blackKeyWidth(width);
    if (!active) {
      ctx.fillStyle = theme.keyWhite;
      ctx.fillRect(0, 0, width, height);
    }
    for (const p of this.rowPitches()) {
      const y = this.pitchToY(p);
      if (y > height || y + this.rowH < 0) continue;
      // compact rows aren't adjacent semitones: plain labelled strips, no black-key stubs
      const black = !this.rows && isBlackKey(p);
      if (active) {
        const act = active.get(p);
        if (!act) continue;
        ctx.fillStyle = alpha(act, 0.85);
        if (black) ctx.fillRect(0, y + 1, blackW, this.rowH - 2);
        else ctx.fillRect(0, y, width, this.rowH);
        continue;
      }
      if (black) {
        ctx.fillStyle = theme.keyBlack;
        roundRect(ctx, 0, y + 1, blackW, this.rowH - 2, [0, 2, 2, 0]);
        ctx.fill();
      } else {
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        ctx.fillRect(0, Math.round(y + this.rowH) - 0.5, width, 1);
      }
    }
  }

  /**
   * "drums" style: a list of instrument names on the panel color, zebra rows matching the note grid, no keys.
   * On the overlay a hit tints its row and lights a bar at the grid edge, so the name stays readable.
   */
  private drawKeyDrums(ctx: CanvasRenderingContext2D, width: number, height: number, active?: Map<number, string>) {
    const theme = this.theme;
    const rows = this.rowPitches();
    if (active) {
      for (const p of rows) {
        const act = active.get(p);
        if (!act) continue;
        const y = this.pitchToY(p);
        if (y > height || y + this.rowH < 0) continue;
        ctx.fillStyle = alpha(act, 0.22);
        ctx.fillRect(0, y, width - 1, this.rowH);
        ctx.fillStyle = act;
        ctx.fillRect(width - 4, y + 1, 3, Math.max(1, this.rowH - 2));
      }
      return;
    }
    ctx.fillStyle = theme.panel;
    ctx.fillRect(0, 0, width, height);
    const labels = this.labelMode !== "none" && this.rowH >= 7;
    ctx.font = this.drumLabelFont();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const alt = alpha(theme.text, 0.035);
    for (let i = 0; i < rows.length; i++) {
      const p = rows[i];
      const y = this.pitchToY(p);
      if (y > height || y + this.rowH < 0) continue;
      // zebra like the note grid: alternate rows when packed, black-key rows when chromatic
      if (this.rows ? i % 2 === 1 : isBlackKey(p)) {
        ctx.fillStyle = alt;
        ctx.fillRect(0, y, width, this.rowH);
      }
      ctx.fillStyle = theme.border;
      ctx.fillRect(0, Math.round(y + this.rowH) - 0.5, width, 1);
      if (!labels) continue;
      // chromatic rows: the GM kit pieces in full text, other pitches dimmed
      ctx.fillStyle = this.rows || GM_DRUM_NAMES[p] ? theme.text : theme.textDim;
      ctx.fillText(fitText(ctx, this.rowLabel(p), width - DRUM_PAD_L - DRUM_PAD_R), DRUM_PAD_L, y + this.rowH / 2 + 0.5);
    }
  }

  private drawKeyLabels(ctx: CanvasRenderingContext2D, width: number, height: number) {
    const labels = this.labelMode;
    if (labels === "none" || this.rowH < 7) return;
    const ml = this.opts.middleCOctave ?? 4;
    const blackW = this.blackKeyWidth(width);
    const drumNames = this.allDrums && labels === "all";
    const { keyWhite, keyBlack } = this.theme;
    const onWhite = mix(keyWhite, keyBlack, 0.85), beside = mix(keyWhite, keyBlack, 0.65), onBlack = mix(keyBlack, keyWhite, 0.85);
    ctx.font = `${Math.max(9, Math.min(13, this.rowH * 0.9))}px ${this.theme.font}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    const pad = 5;
    for (const p of this.rowPitches()) {
      if (labels === "c" && p % 12 !== 0) continue;
      const y = this.pitchToY(p);
      if (y > height || y + this.rowH < 0) continue;
      const text = drumNames ? GM_DRUM_NAMES[p] ?? noteName(p, ml) : noteName(p, ml);
      const cy = y + this.rowH / 2 + 0.5;
      if (this.rows || !isBlackKey(p)) {
        ctx.fillStyle = onWhite;
        ctx.fillText(fitText(ctx, text, width - pad * 2), width - pad, cy);
        continue;
      }
      // Black-key rows: on the white area right of the key when the label fits there,
      // otherwise inside the key itself (light text), never straddling both.
      const whiteRoom = width - blackW - pad * 2;
      if (whiteRoom >= Math.min(ctx.measureText(text).width, 40)) {
        ctx.fillStyle = beside;
        ctx.fillText(fitText(ctx, text, whiteRoom), width - pad, cy);
      } else {
        ctx.fillStyle = onBlack;
        ctx.fillText(fitText(ctx, text, blackW - pad * 2), blackW - pad, cy);
      }
    }
  }


  protected drawFrame(time: number): void {
    const x = this.viewport.timeToX(time);
    this.playhead.style.transform = `translateX(${Math.round(x)}px)`;
    this.playhead.style.visibility = x < -1 || x > this.contentWidth + 1 ? "hidden" : "visible";
    const { ctx, width, height } = this.overlay;
    ctx.clearRect(0, 0, width, height);
    const activeKeys = new Map<number, string>();
    let activePedals: Map<PedalType, string> | undefined;
    const running = this.player.playing || this.player.following;
    const highlight = (this.opts.highlightActive ?? true) && (running || this.player.currentTime > 0);
    if (highlight && running) {
      if (this.pedalH) activePedals = this.activePedals(time);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, this.bodyH);
      ctx.clip();
      for (const t of this.drawOrder) {
        this.drawTrackNotes(ctx, t, true, time);
        if (!this.player.isAudible(t.id)) continue;
        const c = this.colorOf(t);
        const notes = t.notes;
        for (let i = firstVisibleNote(notes, time, t.maxNoteLength); i < notes.length && notes[i].start <= time; i++) {
          const n = notes[i];
          if (n.end > time) activeKeys.set(n.pitch, this.noteColor(n, t, c));
        }
      }
      ctx.restore();
    }
    const fk = this.flashKey;
    if (fk && performance.now() < fk.until) activeKeys.set(fk.pitch, fk.track ? this.colorOf(fk.track).light : this.theme.keyActive);
    this.drawKeys(activeKeys, activePedals);
  }

  private hover(ev: PointerEvent) {
    const rect = this.gridWrap.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    const time = this.viewport.xToTime(x);
    if (y >= this.bodyH) return this.hoverPedal(ev, time, Math.floor((y - this.bodyH) / this.pedalRowH));
    const pitch = this.yToPitch(y);
    let hit: { n: Note; t: MidiTrackData } | null = null;
    const slop = 3 / this.viewport.pxPerSecond;
    for (let k = this.shown.length - 1; k >= 0 && !hit; k--) {
      const t = this.shown[k];
      const notes = t.notes;
      for (let i = firstVisibleNote(notes, time - slop, t.maxNoteLength); i < notes.length && notes[i].start <= time + slop; i++) {
        const n = notes[i];
        if (n.pitch === pitch && n.end + slop >= time) { hit = { n, t }; break; }
      }
    }
    if (!hit) {
      this.tooltipEl.style.display = "none";
      return;
    }
    const { n, t } = hit;
    const tip = this.opts.tooltip;
    if (typeof tip === "function") this.tooltipEl.innerHTML = tip(n, t);
    else {
      const pos = this.player.positionAt(n.start);
      const pname = t.isDrum ? GM_DRUM_NAMES[n.pitch] ?? noteName(n.pitch, this.opts.middleCOctave ?? 4) : noteName(n.pitch, this.opts.middleCOctave ?? 4);
      this.tooltipEl.innerHTML =
        `<b>${escapeHtml(pname)}</b> · ${n.pitch} &nbsp;<span style="opacity:.6">${escapeHtml(t.name)}</span><br>` +
        `vel ${n.velocity} · ${formatTime(n.start)}${this.player.hasBars && pos.bar > 0 ? ` (bar ${pos.bar}.${pos.beat})` : ""} · ${((n.end - n.start) * 1000).toFixed(0)} ms`;
    }
    this.placeTooltip(ev);
  }

  private hoverPedal(ev: PointerEvent, time: number, row: number) {
    const type = this.pedalTypes[row];
    const slop = 3 / this.viewport.pxPerSecond;
    let hit: { p: Pedal; t: MidiTrackData } | null = null;
    for (let k = this.shown.length - 1; k >= 0 && !hit; k--) {
      const t = this.shown[k];
      for (const p of t.pedals ?? []) {
        if (p.start > time + slop) break;
        if (p.type === type && p.end + slop >= time) { hit = { p, t }; break; }
      }
    }
    if (!hit) {
      this.tooltipEl.style.display = "none";
      return;
    }
    const { p, t } = hit;
    const pos = this.player.positionAt(p.start);
    this.tooltipEl.innerHTML =
      `<b>${PEDAL_NAMES[p.type]}</b> &nbsp;<span style="opacity:.6">${escapeHtml(t.name)}</span><br>` +
      `${formatTime(p.start)}${this.player.hasBars && pos.bar > 0 ? ` (bar ${pos.bar}.${pos.beat})` : ""} · ${((p.end - p.start) * 1000).toFixed(0)} ms`;
    this.placeTooltip(ev);
  }

  private placeTooltip(ev: PointerEvent) {
    const tipEl = this.tooltipEl;
    tipEl.style.fontFamily = this.theme.font;
    tipEl.style.display = "";
    // Place bottom-right of the cursor; flip to the other side when it would leave the window.
    const gap = 12, margin = 4;
    const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    let tx = ev.clientX + gap, ty = ev.clientY + gap;
    if (tx + tw > vw - margin) tx = ev.clientX - gap - tw;
    if (ty + th > vh - margin) ty = ev.clientY - gap - th;
    tx = Math.max(margin, Math.min(tx, vw - tw - margin));
    ty = Math.max(margin, Math.min(ty, vh - th - margin));
    tipEl.style.transform = `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`;
  }

  destroy(): void {
    this.highlightFns.clear();
    this.tooltipEl.remove();
    super.destroy();
  }

}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** `text`, cut with an ellipsis so it fits in `maxW` px with the context's current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (maxW <= 0) return "";
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo ? text.slice(0, lo) + "…" : "";
}

function easeOut(p: number): number {
  return 1 - Math.pow(1 - p, 3);
}
