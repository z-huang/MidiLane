import type { Track, MixerState } from "../core/player";
import type { MidiTrackData, Note } from "../core/midi";
import { firstVisibleNote } from "../core/midi";
import { BaseView, type BaseViewOptions } from "./view";
import { HiDPICanvas, h, roundRect } from "./canvas";
import { drawGrid, drawRuler } from "./grid";
import { alpha, fontPx, mix, type Theme, type TrackColor } from "./theme";
import type { Viewport } from "./viewport";
import { buildTrackHeader, densityClass, isHeaderControl, type FaderRange, type TrackHeaderItem } from "./trackheader";

/** How MIDI notes are grouped into clip boxes. */
export type ClipMode =
  /** Split where there is a silence of at least `clipGapBars` bars (default). */
  | "segments"
  /** One clip from first to last note. */
  | "single"
  /** One clip spanning the entire song. */
  | "full"
  /** No clip boxes: notes (and audio waveforms) drawn directly on the lane. */
  | "none";

/** A clip box on a lane. */
export interface Clip {
  start: number;
  end: number;
  label: string;
}

/** Arguments passed to a custom {@link ArrangementViewOptions.drawLane}. */
export interface LaneDrawContext {
  ctx: CanvasRenderingContext2D;
  track: Track;
  color: TrackColor;
  theme: Theme;
  viewport: Viewport;
  width: number;
  height: number;
  clips: Clip[];
  /** True when the track is muted / not soloed. */
  inaudible: boolean;
  selected: boolean;
}

/** Arguments passed to {@link ArrangementViewOptions.renderHeader}. */
export interface HeaderRenderContext {
  track: Track;
  color: TrackColor;
  mixer: MixerState;
  view: ArrangementView;
}

export interface ArrangementViewOptions extends BaseViewOptions {
  /** Width of the track header column. Default 260. 0 hides headers. */
  headerWidth?: number;
  /**
   * Show the track header column. `false` hides it but keeps `headerWidth` (and a dragged width) for when it is
   * shown again. Default true.
   */
  showHeaders?: boolean;
  /** Drag the header column's right edge to resize it (double-click resets). Default true. */
  resizableHeader?: boolean;
  /** Min width when dragging the header edge. Default 120. */
  minHeaderWidth?: number;
  /** Max width when dragging the header edge. Default 480. */
  maxHeaderWidth?: number;
  /**
   * The header never takes more than this fraction of the widget's width (but at least 80 px), so the timeline
   * stays usable on phones and in narrow containers. 1 = no cap. Default 0.4.
   */
  maxHeaderFraction?: number;
  /** Below this header width, hide the mixer (volume + pan); name, instrument and M/S remain. 0 = never. Default 210. */
  narrowHeaderWidth?: number;
  /** Called while the header is resized by dragging. */
  onHeaderResize?: (width: number) => void;
  /**
   * Dragging the header edge below half of `minHeaderWidth` hides the headers (`showHeaders: false`); dragging back
   * out in the same drag shows them again. Released while hidden, the width from before the drag is kept for when
   * they are shown again. Default true.
   */
  collapsibleHeader?: boolean;
  /**
   * While the headers are hidden (`showHeaders: false`), keep a drag handle at the left edge so they can be dragged
   * back out (or double-clicked open). Needs `resizableHeader`. Default true.
   */
  headerEdgeHandle?: boolean;
  /** Called when a drag of the header edge hid / showed the headers (see {@link collapsibleHeader}). */
  onHeaderToggle?: (visible: boolean) => void;
  /**
   * Row height in px, or a function per track. Default 72 (MIDI) / 72 (audio).
   * Headers adapt to the row height (see `headerDensity`): ≥ 64 px full (72 on touch screens); 40–63 name over
   * instrument with M/S, no fader / pan; 28–39 one line, name + M/S; under 28 the name only.
   */
  laneHeight?: number | ((track: Track) => number);
  /** Max height of the scrollable track area (px). Default: unlimited (grows with tracks). */
  maxHeight?: number;
  /** Show the dB fader + pan controls in headers. Default true. */
  showMixer?: boolean;
  /** Show M / S buttons. Default true. */
  showMuteSolo?: boolean;
  /**
   * Order / rows of the header parts, e.g. `[["name", "fader", "mute", "solo"], ["sub", "pan"]]`. `"name"`, `"sub"`
   * and `"spacer"` stretch, so what follows them sits at the right; parts left out are hidden. Rows under 64 px
   * show only the first row. Ignored with `renderHeader`. Default `[["name","mute","solo"],["sub","fader","pan"]]`.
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
   * the fader (short rows, narrow headers, `showMixer: false`); `false` none. Ignored with `renderHeader`.
   * Default false (no meters).
   */
  meter?: "strip" | "fader" | false;
  /** Header subtitle. Default: GM instrument name / "Audio". */
  subtitle?: (track: Track) => string;
  /** Replace the default header contents. Return an element (or mutate `el`). */
  renderHeader?: (el: HTMLElement, ctx: HeaderRenderContext) => HTMLElement | void;
  /** Content of the top-left corner cell (above headers). Default: song title. */
  corner?: HTMLElement | ((el: HTMLElement) => void) | null;
  /** Clip grouping for MIDI tracks. `"none"` also drops the clip box of audio tracks: notes and waveforms are drawn directly on the lane. Default "none". */
  clipMode?: ClipMode;
  /**
   * Duration (ms) of the animation when clip boxes change because notes were added at runtime
   * (`player.appendNotes()`): boxes grow / extend smoothly instead of jumping to their new size. 0 = instant. Default 280.
   */
  clipAnimation?: number;
  /**
   * Duration (ms) of the animation when audio arrives (a piece of a progressively loaded track, or
   * `player.appendAudio()`): the new part of the waveform grows out of the center line, sweeping left to right,
   * instead of popping in. 0 = instant. Default 450.
   */
  waveformAnimation?: number;
  /** Silence (in bars) that splits clips in `"segments"` mode. Default 2. */
  clipGapBars?: number;
  /** Snap clip edges to bar lines. Default true. */
  snapClipsToBars?: boolean;
  /** Clip label. Default: track name. */
  clipLabel?: (track: Track, clipIndex: number, clipCount: number) => string;
  /** Clip title bar height. 0 hides it; too short for the text = a plain color strip. Default 22. */
  clipHeaderHeight?: number;
  /** Drum lane style. Default "dots". */
  drumStyle?: "dots" | "bars";
  /** Vertical pitch range inside clips: per-track fit or a fixed [lo, hi]. Default "fit". */
  pitchRange?: "fit" | [number, number];
  /** Minimum pitch span used by "fit" (keeps 1-note tracks from looking huge). Default 12. */
  minPitchSpan?: number;
  /** Max note bar thickness inside clips (px). Default 5. */
  maxNoteHeight?: number;
  /** Modulate note opacity by velocity. Default false. */
  velocityOpacity?: boolean;
  /** Waveform rendering. */
  waveform?: {
    /**
     * `"mirror"`: filled envelope; `"bars"`: rounded bars; `"line"`: one min→max stroke per pixel column.
     * Default "mirror".
     */
    style?: "mirror" | "bars" | "line";
    /**
     * Draw the waveform symmetric about the center line, using each column's absolute peak
     * (`max(|max|, |min|)`) above and below, instead of the actual positive / negative peaks.
     * Default false for `"mirror"` and `"line"`, true for `"bars"`.
     */
    symmetric?: boolean;
    /**
     * `true`: one scale for all audio tracks, the loudest peak among them fills the row, so quiet tracks look quiet;
     * `"track"`: each track is scaled to its own peak; `false`: no scaling (full scale fills the row). Default true.
     */
    normalize?: boolean | "track";
    /** Extra vertical gain. Default 0.9. */
    gain?: number;
    /**
     * How parts of a progressively loaded track that haven't arrived yet are drawn: `"hatch"` (diagonal stripes,
     * so they stand apart from loaded silence) or `"none"` (left blank). Default "hatch".
     */
    unloaded?: "hatch" | "none";
  };
  /**
   * Allow selecting tracks by clicking (a highlight; drives `onTrackSelect` and the M / S keyboard shortcuts).
   * Default true; in a {@link MidiLane} "tracks" layout false unless `onTrackSelect` is set (nothing else uses it there).
   */
  selectable?: boolean;
  /** Initially selected track id. */
  selectedTrackId?: string | null;
  /** Called when the selection changes. */
  onTrackSelect?: (track: Track | null) => void;
  /**
   * Called on every click that selects (a header outside its controls, or a clip), also when the track is
   * already selected; before the selection changes. Needs `selectable`.
   */
  onTrackClick?: (track: Track) => void;
  /** Only show tracks for which this returns true. */
  trackFilter?: (track: Track) => boolean;
  /** Custom track order. */
  trackSort?: (a: Track, b: Track) => number;
  /**
   * Tracks kept at the top while the others scroll under them, like frozen rows in a spreadsheet: ids, or a function
   * that returns true for them. They come first, in their usual order. Only visible when the track area itself
   * scrolls (`maxHeight`, or a widget with `fill`). Default none.
   */
  pinnedTracks?: string[] | ((track: Track) => boolean);
  /** Custom lane renderer. Return `true` to skip the default drawing (grid is already drawn). */
  drawLane?: (lane: LaneDrawContext) => boolean | void;
  /** Text when nothing is loaded. */
  emptyText?: string;
  /** Placeholder in the header column when there are no tracks (`""` = none). Default "No tracks". */
  emptyHeaderText?: string;
  /** Height (px) of the track area when nothing is loaded; the header column and divider stay visible. Default 96. */
  emptyHeight?: number;
}

interface Row {
  track: Track;
  el: HTMLElement;
  header: HTMLElement;
  lane: HTMLElement;
  canvas: HiDPICanvas;
  clips: Clip[];
  refresh: () => void;
  height: number;
}

/**
 * Multi-track arrangement: one row per track. MIDI tracks render as clips with mini
 * piano rolls; audio tracks render as waveforms. Covers layouts 1 and 2.
 */
export class ArrangementView extends BaseView {
  declare protected opts: ArrangementViewOptions;
  private top!: HTMLElement;
  private cornerEl!: HTMLElement;
  private rulerWrap!: HTMLElement;
  private ruler = new HiDPICanvas();
  private body!: HTMLElement;
  private playheadClip!: HTMLElement;
  private resizer!: HTMLElement;
  private initialHeaderWidth = 260;
  private playhead!: HTMLElement;
  private rows: Row[] = [];
  private selectedId: string | null;

  constructor(container: HTMLElement, options: ArrangementViewOptions) {
    super(container, options);
    this.selectedId = options.selectedTrackId ?? null;
    this.root.classList.add("ml-arr");
    this.buildChrome();
    this.subs.push(this.player.on("mixer", () => this.rows.forEach((r) => r.refresh())));
    if (this.player.tracks.length) this.onLoad();
    else this.rebuild(); // empty state
  }

  /** Current header width in px (0 = headers hidden). */
  get headerWidth(): number {
    if (this.opts.showHeaders === false) return 0;
    const w = this.opts.headerWidth ?? 260;
    const f = this.opts.maxHeaderFraction ?? 0.4;
    if (!w || !this.rootWidth || f >= 1) return w;
    return Math.round(Math.min(w, Math.max(80, this.rootWidth * f)));
  }
  /** True when the header is narrower than `headerWidth` because of `maxHeaderFraction`. */
  get headerCapped(): boolean {
    return this.opts.showHeaders !== false && this.headerWidth < (this.opts.headerWidth ?? 260);
  }
  private rootWidth = 0;
  private appliedHeaderWidth = -1;

  /** Push the (effective) header width to the DOM. */
  private applyHeaderWidth(): void {
    const w = this.headerWidth;
    if (w === this.appliedHeaderWidth) return;
    this.appliedHeaderWidth = w;
    this.cornerEl.style.width = w + "px";
    for (const r of this.rows) r.header.style.width = w + "px";
    this.body.querySelectorAll<HTMLElement>(".ml-empty-row > .ml-header").forEach((el) => (el.style.width = w + "px"));
    this.playheadClip.style.left = w + "px";
    this.syncResizer();
  }

  private buildChrome() {
    const rh = this.opts.showRuler === false ? 0 : this.opts.rulerHeight ?? 34;
    this.cornerEl = h("div", { class: "ml-corner", style: { width: this.headerWidth + "px", display: this.headerWidth ? "" : "none" } });
    this.rulerWrap = h("div", { class: "ml-ruler-wrap" }, [this.ruler.el]);
    this.top = h("div", { class: "ml-arr-top", style: { height: rh + "px", display: rh ? "" : "none" } }, [this.cornerEl, this.rulerWrap]);
    this.body = h("div", { class: "ml-arr-body" });
    if (this.opts.maxHeight) this.body.style.maxHeight = this.opts.maxHeight + "px";
    this.playhead = h("div", { class: "ml-playhead" });
    this.playheadClip = h("div", { class: "ml-playhead-clip", style: { left: this.headerWidth + "px" } }, [this.playhead]);
    if (this.opts.showPlayhead === false) this.playheadClip.style.display = "none";
    this.resizer = h("div", { class: "ml-hresize", attrs: { title: "Drag to resize (double-click to reset)" } });
    this.initialHeaderWidth = this.headerWidth;
    this.bindResizer();
    this.root.append(this.top, this.body, this.playheadClip, this.resizer);
    this.syncResizer();
    this.bindRuler(this.rulerWrap);
    this.renderCorner();
  }

  private syncResizer() {
    const w = this.headerWidth;
    this.root.classList.toggle("ml-h-narrow", w < (this.opts.narrowHeaderWidth ?? 210));
    const resizable = this.opts.resizableHeader !== false;
    const edge = resizable && this.opts.showHeaders === false && this.opts.headerEdgeHandle !== false;
    this.resizer.style.display = (resizable && w) || this.resizing || edge ? "" : "none";
    this.resizer.classList.toggle("ml-hresize-edge", !w);
    this.resizer.title = w ? "Drag to resize (double-click to reset)" : "Drag to show the track headers";
    this.resizer.style.left = w + "px";
  }

  /** A drag of the header edge is in progress (keeps the handle, and its pointer capture, while collapsed). */
  private resizing = false;

  private bindResizer() {
    const el = this.resizer;
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      el.classList.add("ml-dragging");
      this.resizing = true;
      const x0 = ev.clientX;
      const w0 = this.headerWidth;
      // started from the edge handle (headers hidden): a collapse restores the width they had
      let collapsed = this.opts.showHeaders === false;
      const restore = collapsed ? this.opts.headerWidth ?? 260 : w0;
      const move = (e: PointerEvent) => {
        const w = w0 + e.clientX - x0;
        const under = this.opts.collapsibleHeader !== false && w < (this.opts.minHeaderWidth ?? 120) / 2;
        if (under !== collapsed) {
          collapsed = under;
          if (under) this.opts.headerWidth = restore;
          this.update({ showHeaders: !under });
          this.opts.onHeaderToggle?.(!under);
        }
        if (!under) this.setHeaderWidth(w);
      };
      const up = () => {
        this.resizing = false;
        this.syncResizer();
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
      if (this.opts.showHeaders !== false) return this.setHeaderWidth(this.initialHeaderWidth);
      this.update({ showHeaders: true });
      this.opts.onHeaderToggle?.(true);
    });
  }

  /** Resize the header column without rebuilding rows (clamped to min/maxHeaderWidth). */
  setHeaderWidth(width: number): void {
    const min = this.opts.minHeaderWidth ?? 120;
    const max = Math.max(min, this.opts.maxHeaderWidth ?? 480);
    const w = Math.round(Math.max(min, Math.min(max, width)));
    if (w === this.headerWidth) return;
    this.opts.headerWidth = w;
    this.applyHeaderWidth();
    this.relayout();
    this.opts.onHeaderResize?.(w);
  }

  private renderCorner() {
    const c = this.opts.corner;
    this.cornerEl.replaceChildren();
    if (c === null) return;
    if (c instanceof HTMLElement) this.cornerEl.append(c);
    else if (typeof c === "function") c(this.cornerEl);
    else this.cornerEl.append(h("div", { class: "ml-title", text: this.player.title || "" }));
  }

  private isPinned(track: Track): boolean {
    const pin = this.opts.pinnedTracks;
    return typeof pin === "function" ? pin(track) : pin?.includes(track.id) ?? false;
  }

  /** Visible tracks in display order (pinned ones first). */
  get visibleTracks(): Track[] {
    let t = this.player.tracks.filter((tr) => this.opts.trackFilter?.(tr) ?? true);
    if (this.opts.trackSort) t = [...t].sort(this.opts.trackSort);
    if (this.opts.pinnedTracks) {
      const pinned = new Set(t.filter((tr) => this.isPinned(tr)));
      t = [...pinned, ...t.filter((tr) => !pinned.has(tr))];
    }
    return t;
  }

  /** Currently selected track. */
  get selectedTrack(): Track | null {
    return this.player.tracks.find((t) => t.id === this.selectedId) ?? null;
  }

  /** Select a track by id (or `null`). */
  select(trackId: string | null, notify = true): void {
    if (this.selectedId === trackId) return;
    this.selectedId = trackId;
    for (const r of this.rows) r.el.classList.toggle("ml-selected", r.track.id === trackId);
    this.invalidate();
    if (notify) this.opts.onTrackSelect?.(this.selectedTrack);
  }

  /** Update options at runtime (shallow merge) and redraw. */
  update(patch: Partial<ArrangementViewOptions>): void {
    Object.assign(this.opts, patch);
    this.cornerEl.style.width = this.headerWidth + "px";
    this.cornerEl.style.display = this.headerWidth ? "" : "none";
    this.playheadClip.style.left = this.headerWidth + "px";
    if (patch.headerWidth !== undefined) this.initialHeaderWidth = this.headerWidth;
    if ("maxHeight" in patch) this.body.style.maxHeight = this.opts.maxHeight ? this.opts.maxHeight + "px" : "";
    // only the body's height changed: keep the rows (and their drawn canvases). Rebuilding would leave them blank
    // until the next frame, and a page that sets maxHeight every frame (following an animation) never sees them.
    if (Object.keys(patch).every((k) => k === "maxHeight")) return this.relayout();
    this.syncResizer();
    // in the middle of a track change (e.g. lanes made smaller to fit one more): animate along with it
    if (this.rowSnap || this.heightAnim) return this.animateRowChange();
    this.rebuild();
    this.relayout();
  }

  protected rebuild(): void {
    this.renderCorner();
    const scrollTop = this.body.scrollTop;
    this.body.replaceChildren();
    this.body.style.scrollPaddingTop = "";
    this.rows = [];
    const tracks = this.visibleTracks;
    if (!tracks.length) {
      // keep the header column + divider so the empty widget has the same shape as a loaded one
      const hw = this.headerWidth;
      this.body.append(
        h("div", { class: "ml-row ml-empty-row", style: { height: (this.opts.emptyHeight ?? 96) + "px" } }, [
          h("div", { class: "ml-header ml-empty-header", style: { width: hw + "px", display: hw ? "" : "none" } }, [
            h("div", { class: "ml-empty-header-text", text: this.opts.emptyHeaderText ?? "No tracks" }),
          ]),
          h("div", { class: "ml-empty", text: this.opts.emptyText ?? "Nothing loaded" }),
        ]),
      );
      return;
    }
    for (const track of tracks) this.rows.push(this.buildRow(track));
    this.body.append(...this.rows.map((r) => r.el));
    this.body.scrollTop = scrollTop;
  }

  private laneHeightOf(track: Track): number {
    const lh = this.opts.laneHeight;
    if (typeof lh === "function") return lh(track);
    return lh ?? 72;
  }

  private buildRow(track: Track): Row {
    const color = this.colorOf(track);
    const height = this.laneHeightOf(track);
    const header = h("div", { class: "ml-header", style: { width: this.headerWidth + "px", display: this.headerWidth ? "" : "none" } });
    const canvas = new HiDPICanvas();
    const lane = h("div", { class: "ml-lane" }, [canvas.el]);
    const el = h("div", { class: "ml-row" + (track.id === this.selectedId ? " ml-selected" : "") + densityClass(height), style: { height: height + "px" } }, [header, lane]);
    el.dataset.trackId = track.id;
    const row: Row = { track, el, header, lane, canvas, clips: this.computeClips(track), refresh: () => {}, height };
    row.refresh = this.buildHeader(row, color);

    if (this.opts.selectable !== false) header.addEventListener("pointerdown", (ev) => {
      if (isHeaderControl(ev.target)) return;
      this.opts.onTrackClick?.(track);
      this.select(track.id);
    });
    this.bindTimeline(lane, {
      onClick: (time) => {
        if (this.opts.selectable === false) return;
        const onClip = row.clips.some((c) => time >= c.start && time <= c.end);
        if (!onClip) return;
        this.opts.onTrackClick?.(track);
        this.select(track.id);
      },
    });
    return row;
  }

  private buildHeader(row: Row, color: TrackColor): () => void {
    const { track, header } = row;
    const p = this.player;
    if (this.opts.renderHeader) {
      const render = () => {
        header.replaceChildren();
        const out = this.opts.renderHeader!(header, { track, color, mixer: p.getMixer(track.id), view: this });
        if (out) header.append(out);
      };
      render();
      return render;
    }
    return buildTrackHeader(header, track, {
      player: p,
      color,
      showMixer: this.opts.showMixer,
      showMuteSolo: this.opts.showMuteSolo,
      subtitle: this.opts.subtitle,
      layout: this.opts.headerLayout,
      faderRange: this.opts.faderRange,
      faderTooltip: this.opts.faderTooltip,
      faderFill: this.opts.faderFill,
      stripColor: this.opts.stripColor,
      meter: this.opts.meter,
      pickColor: this.opts.colorPicker !== false ? (anchor, ev) => this.pickColor(track, anchor, ev) : undefined,
    });
  }

  /** Compute clip boxes for a track. */
  computeClips(track: Track): Clip[] {
    const p = this.player;
    const label = (i: number, n: number) => this.opts.clipLabel?.(track, i, n) ?? track.name;
    const mode = this.opts.clipMode ?? "none";
    if (track.kind === "audio") return mode === "none" ? [] : [{ start: track.offset, end: track.offset + track.duration, label: label(0, 1) }];
    if (mode === "none" || !track.notes.length) return [];
    let spans: [number, number][];
    if (mode === "full") spans = [[0, this.player.duration]];
    else {
      let first = Infinity, last = 0;
      for (const n of track.notes) {
        first = Math.min(first, n.start);
        last = Math.max(last, n.end);
      }
      if (mode === "single") spans = [[first, last]];
      else {
        spans = [];
        const gapBars = this.opts.clipGapBars ?? 2;
        let cur: [number, number] | null = null;
        for (const n of track.notes) {
          if (cur && n.start - cur[1] < p.secondsPerBarAt(cur[1]) * gapBars) cur[1] = Math.max(cur[1], n.end);
          else {
            if (cur) spans.push(cur);
            cur = [n.start, n.end];
          }
        }
        if (cur) spans.push(cur);
      }
    }
    if (this.opts.snapClipsToBars !== false && p.hasBars) {
      spans = spans.map(([s, e]) => [p.barStart(s), p.barEnd(Math.max(s, e - 1e-4))]);
      // merge touching spans after snapping
      const merged: [number, number][] = [];
      for (const sp of spans) {
        const prev = merged[merged.length - 1];
        if (prev && sp[0] <= prev[1] + 1e-6) prev[1] = Math.max(prev[1], sp[1]);
        else merged.push([...sp]);
      }
      spans = merged;
    }
    return spans.map(([start, end], i) => ({ start, end, label: label(i, spans.length) }));
  }

  protected layout(): void {
    const rh = this.opts.showRuler === false ? 0 : this.opts.rulerHeight ?? 34;
    this.top.style.height = rh + "px";
    this.top.style.display = rh ? "" : "none";
    this.rootWidth = this.root.clientWidth;
    this.applyHeaderWidth();
    const width = this.rulerWrap.clientWidth || this.root.clientWidth - this.headerWidth;
    this.ownContentWidth = width;
    this.viewport.reportWidth(this, width);
    this.ruler.resize(width, rh);
    this.syncPinned();
    for (const r of this.rows) r.canvas.resize(r.lane.clientWidth, r.height - 1);
  }

  /**
   * Make the pinned rows stick below each other. Those that would leave no room for one scrolling row scroll like
   * the rest, or the other tracks could not be reached.
   */
  private syncPinned(): void {
    if (!this.opts.pinnedTracks) return; // rows are rebuilt when the option changes
    const pinned = this.rows.filter((r) => this.isPinned(r.track));
    const room = this.body.clientHeight - (this.rows[pinned.length]?.height ?? 0);
    let top = 0;
    let last: Row | null = null;
    for (const r of pinned) {
      const fits = top + r.height <= room;
      r.el.classList.toggle("ml-pinned", fits);
      r.el.classList.remove("ml-pinned-last");
      r.el.style.top = fits ? top + "px" : "";
      if (!fits) {
        top = Infinity; // the rows after it scroll too
        continue;
      }
      top += r.height;
      last = r;
    }
    if (last && last !== this.rows[this.rows.length - 1]) last.el.classList.add("ml-pinned-last");
    // keyboard focus on a control scrolls its row out from under the pinned ones
    this.body.style.scrollPaddingTop = last ? parseFloat(last.el.style.top) + last.height + "px" : "";
  }

  protected draw(): void {
    const theme = this.theme;
    if (this.opts.showRuler !== false) drawRuler(this.ruler.ctx, this.grid, theme, this.ruler.width, this.ruler.height);
    for (const r of this.rows) this.drawRow(r);
  }

  private drawRow(row: Row): void {
    const { ctx, width, height } = row.canvas;
    const theme = this.theme;
    const track = row.track;
    const color = this.colorOf(track);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = theme.lane;
    ctx.fillRect(0, 0, width, height);
    if (this.opts.showGrid !== false) drawGrid(ctx, this.grid, theme, 0, height, this.opts.gridDetail);
    this.drawLoop(ctx, width, height);
    const inaudible = !this.player.isAudible(track.id);
    const selected = track.id === this.selectedId;
    const shown = this.shownClips(row);
    const custom = this.opts.drawLane?.({ ctx, track, color, theme, viewport: this.viewport, width, height, clips: shown, inaudible, selected });
    if (custom === true) return;
    ctx.save();
    if (inaudible) ctx.globalAlpha = theme.mutedOpacity;
    const vp = this.viewport;
    const pad = 3;
    const headerH = this.opts.clipHeaderHeight ?? 22;
    const r = theme.radius;
    const clips = shown.length || (track.kind === "audio" && (this.opts.clipMode ?? "none") !== "none") ? shown : null;

    if (!clips) {
      // clipMode "none": draw notes / the waveform directly on the lane
      if (track.kind === "midi") this.drawNotes(ctx, track, color, 0, width, pad, height - pad * 2);
      else {
        const x0 = vp.timeToX(track.offset), x1 = vp.timeToX(track.offset + track.duration);
        if (x1 > 0 && x0 < width) this.drawWave(ctx, track, color, Math.max(0, x0), Math.min(width, x1), pad, height - pad * 2);
      }
    } else {
      for (const clip of clips) {
        const x0 = vp.timeToX(clip.start), x1 = vp.timeToX(clip.end);
        if (x1 < -2 || x0 > width + 2) continue;
        const cx = Math.max(x0, -r - 2) + 1, cw = Math.min(x1, width + r + 2) - cx - 1;
        if (cw <= 0) continue;
        const y = pad, ch = height - pad * 2;
        roundRect(ctx, cx, y, cw, ch, r);
        ctx.fillStyle = mix(theme.lane, color.base, theme.clipTint);
        ctx.fill();
        const hh = headerH > 0 && ch > headerH + 10 ? headerH : 0;
        if (hh) {
          roundRect(ctx, cx, y, cw, hh, [r, r, 0, 0]);
          ctx.fillStyle = color.base;
          ctx.fill();
          if (cw > 24 && clip.label && hh >= fontPx(theme, "lg") + 2) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(cx, y, cw - 4, hh);
            ctx.clip();
            ctx.fillStyle = "rgba(255,255,255,0.95)";
            ctx.font = `500 ${fontPx(theme, "lg")}px ${theme.font}`;
            ctx.textBaseline = "middle";
            ctx.fillText(clip.label, Math.max(cx, 0) + 8, y + hh / 2 + 0.5);
            ctx.restore();
          }
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, y + hh, cw, ch - hh);
        ctx.clip();
        const by = y + hh + 3, bh = ch - hh - 6;
        if (track.kind === "midi") this.drawNotes(ctx, track, color, Math.max(0, x0), Math.min(width, x1), by, bh);
        else this.drawWave(ctx, track, color, Math.max(0, x0), Math.min(width, x1), by, bh);
        ctx.restore();
        if (selected) {
          roundRect(ctx, cx + 0.75, y + 0.75, cw - 1.5, ch - 1.5, r);
          ctx.strokeStyle = color.light;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private drawNotes(ctx: CanvasRenderingContext2D, track: MidiTrackData, color: TrackColor, x0: number, x1: number, y: number, h: number) {
    const vp = this.viewport;
    let lo: number, hi: number;
    const pr = this.opts.pitchRange ?? "fit";
    if (pr === "fit") {
      [lo, hi] = track.pitchRange;
      const span = this.opts.minPitchSpan ?? 12;
      if (hi - lo < span) {
        const mid = (lo + hi) / 2;
        lo = Math.floor(mid - span / 2);
        hi = lo + span;
      }
    } else [lo, hi] = pr;
    const rows = hi - lo + 1;
    const noteH = Math.max(1.5, Math.min(this.opts.maxNoteHeight ?? 5, (h / rows) * 0.8));
    const step = h / rows;
    const t0 = vp.xToTime(x0), t1 = vp.xToTime(x1);
    const notes = track.notes;
    const dots = track.isDrum && (this.opts.drumStyle ?? "dots") === "dots";
    const velOp = this.opts.velocityOpacity ?? false;
    const baseAlpha = ctx.globalAlpha;
    const flash = mix(color.light, "#ffffff", 0.7);
    ctx.fillStyle = color.light;
    for (let i = firstVisibleNote(notes, t0, track.maxNoteLength); i < notes.length; i++) {
      const n = notes[i];
      if (n.start > t1) break;
      if (n.end < t0) continue;
      const ny = y + (hi - n.pitch) * step + (step - noteH) / 2;
      const p = this.appear(n);
      ctx.globalAlpha = baseAlpha * (velOp ? 0.35 + 0.65 * (n.velocity / 127) : 1) * (p < 1 ? 0.25 + 0.75 * p : 1);
      ctx.fillStyle = p < 1 ? mix(flash, color.light, p) : color.light;
      const nx = vp.timeToX(n.start);
      if (dots) {
        const rad = Math.max(1.4, Math.min(2.6, noteH * 0.55, step * 0.5));
        ctx.beginPath();
        ctx.arc(nx + rad, ny + noteH / 2, rad, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const w = Math.max(2, vp.timeToX(n.end) - nx - 1);
        roundRect(ctx, nx, ny, w, noteH, Math.min(2, noteH / 2));
        ctx.fill();
      }
    }
    ctx.globalAlpha = baseAlpha;
  }

  private heightAnim: Animation | null = null;
  /** Layout before the first of several track changes made before the next frame (see animateRowChange). */
  private rowSnap: { from: number; tops: Map<string, number> } | null = null;
  private bodyOverflow = "";

  protected onTrackAdded(_track: Track): void {
    this.animateRowChange();
  }

  protected onTrackRemoved(track: Track): void {
    if (track.id === this.selectedId) this.select(null);
    this.animateRowChange();
  }

  protected onTrackMoved(_track: Track): void {
    this.animateRowChange();
  }

  protected onTrackReplaced(track: Track, previous: Track): void {
    // animations of the old content
    this.waveAnims.delete(track.id);
    this.clipAnims.delete(track.id);
    super.onTrackReplaced(track, previous);
  }

  /**
   * Rebuild after a track was added / removed / moved: new rows fade in, rows that changed place slide there, the
   * body eases to its new height.
   */
  private animateRowChange(): void {
    const ms = this.opts.trackAnimation ?? 320;
    const body = this.body;
    // several changes before the next frame (e.g. a MIDI and an audio track added together, then the lanes made
    // smaller to fit them) animate as one: from the state before the first of them
    let snap = this.rowSnap;
    if (!snap) {
      // mid-animation height if one is running
      const s = (snap = this.rowSnap = { from: body.getBoundingClientRect().height, tops: new Map(this.rows.map((r) => [r.track.id, r.el.offsetTop])) });
      const done = () => this.rowSnap === s && (this.rowSnap = null);
      requestAnimationFrame(done);
      setTimeout(done, 100); // no frames in a hidden tab
    }
    const { from, tops } = snap;
    this.stopHeightAnim();
    this.rebuild();
    this.relayout();
    if (ms <= 0 || typeof body.animate !== "function") return;
    const easing = "cubic-bezier(.2,.75,.25,1)";
    for (const r of this.rows) {
      const top = tops.get(r.track.id);
      if (top === undefined) {
        r.el.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: ms, easing, fill: "backwards" });
        continue;
      }
      const dy = top - r.el.offsetTop;
      if (Math.abs(dy) >= 0.5) r.el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: ms, easing });
    }
    const to = body.getBoundingClientRect().height;
    if (Math.abs(to - from) < 0.5) return;
    this.bodyOverflow = body.style.overflow;
    body.style.overflow = "hidden"; // no scrollbar flash while the height is between the two sizes
    const anim = (this.heightAnim = body.animate(
      // flex: none, or the flex basis (the body is a flex item) would override the animated height
      [{ height: from + "px", flex: "none" }, { height: to + "px", flex: "none" }],
      { duration: ms, easing },
    ));
    anim.onfinish = () => this.heightAnim === anim && this.stopHeightAnim();
  }

  private stopHeightAnim() {
    const a = this.heightAnim;
    if (!a) return;
    this.heightAnim = null;
    a.cancel();
    this.body.style.overflow = this.bodyOverflow;
  }

  protected onNotes(trackId: string, _notes: Note[]): void {
    this.refreshClips(trackId);
  }

  protected onAudio(trackId: string, ev?: { start: number; end: number; refresh?: boolean }): void {
    const ms = this.opts.waveformAnimation ?? 450;
    if (ev && !ev.refresh && ms > 0 && ev.end > ev.start) {
      const list = this.waveAnims.get(trackId) ?? [];
      list.push({ start: ev.start, end: ev.end, t0: performance.now() });
      this.waveAnims.set(trackId, list);
    }
    this.refreshClips(trackId);
  }

  /** Waveform ranges (timeline seconds) still growing in, per track id. */
  private waveAnims = new Map<string, { start: number; end: number; t0: number }[]>();

  /**
   * Per-column amplitude factor (0..1) for a track's waveform: < 1 where audio arrived less than
   * `waveformAnimation` ms ago (the reveal sweeps left to right across each arrived range). Null when settled.
   */
  private waveReveal(trackId: string, t0: number, t1: number, cols: number): Float32Array | null {
    const list = this.waveAnims.get(trackId);
    if (!list) return null;
    const ms = Math.max(1, this.opts.waveformAnimation ?? 450);
    const now = performance.now();
    const live = list.filter((a) => now - a.t0 < ms * 1.6);
    if (!live.length) {
      this.waveAnims.delete(trackId);
      return null;
    }
    this.waveAnims.set(trackId, live);
    this.keepAnimating();
    const f = new Float32Array(cols).fill(1);
    const dt = (t1 - t0) / cols;
    for (const a of live) {
      const i0 = Math.max(0, Math.floor((a.start - t0) / dt)), i1 = Math.min(cols, Math.ceil((a.end - t0) / dt));
      const span = Math.max(1e-9, a.end - a.start);
      for (let i = i0; i < i1; i++) {
        // the sweep: the right end of the range starts 60% of the duration later than the left end
        const lag = Math.min(1, Math.max(0, (t0 + i * dt - a.start) / span)) * 0.6;
        const p = Math.min(1, Math.max(0, (now - a.t0) / ms - lag));
        const e = 1 - Math.pow(1 - p, 3);
        if (e < f[i]) f[i] = e;
      }
    }
    return f;
  }

  /** Recompute a row's clips after its content grew, easing the boxes to their new extent. */
  private refreshClips(trackId: string): void {
    const row = this.rows.find((r) => r.track.id === trackId);
    if (row) {
      const prev = this.shownClips(row); // mid-animation spans if one is running
      row.clips = this.computeClips(row.track);
      const changed = prev.length !== row.clips.length || prev.some((c, i) => Math.abs(c.start - row.clips[i].start) > 1e-6 || Math.abs(c.end - row.clips[i].end) > 1e-6);
      if (changed && (this.opts.clipAnimation ?? 280) > 0) this.clipAnims.set(trackId, { from: prev, t0: performance.now() });
    }
    this.invalidate();
  }

  protected contentEnd(): number {
    let end = this.player.duration;
    for (const r of this.rows) for (const c of r.clips) if (c.end > end) end = c.end;
    return end;
  }

  /** Clip spans being animated from (per track id); kept across row rebuilds. */
  private clipAnims = new Map<string, { from: Clip[]; t0: number }>();

  /**
   * Clips as currently drawn: while a clip animation runs, each target clip eases from the old clips it overlaps
   * (a brand-new clip grows from its start).
   */
  private shownClips(row: Row): Clip[] {
    // While a fitted view eases out to new content, boxes grow with it instead of poking out on the right.
    const reveal = this.viewport.revealEnd;
    const clamp = (cs: Clip[]) => (reveal === Infinity || !cs.some((c) => c.end > reveal) ? cs : cs.map((c) => ({ ...c, end: Math.max(c.start, Math.min(c.end, reveal)) })));
    const a = this.clipAnims.get(row.track.id);
    if (!a) return clamp(row.clips);
    const p = (performance.now() - a.t0) / Math.max(1, this.opts.clipAnimation ?? 280);
    if (p >= 1) {
      this.clipAnims.delete(row.track.id);
      return clamp(row.clips);
    }
    this.keepAnimating();
    const e = 1 - Math.pow(1 - p, 3);
    return clamp(row.clips.map((c) => {
      let fs = Infinity, fe = -Infinity;
      for (const o of a.from) {
        if (o.end < c.start - 1e-6 || o.start > c.end + 1e-6) continue;
        fs = Math.min(fs, o.start);
        fe = Math.max(fe, o.end);
      }
      if (fs === Infinity) fs = fe = c.start;
      return { ...c, start: fs + (c.start - fs) * e, end: fe + (c.end - fe) * e };
    }));
  }

  /** Factor that `waveform.normalize` scales a track's samples by. */
  private waveNorm(track: Extract<Track, { kind: "audio" }>): number {
    const mode = this.opts.waveform?.normalize ?? true;
    if (mode === false) return 1;
    if (mode === "track") return 1 / track.peaks.absMax;
    let peak = 0;
    for (const t of this.player.tracks) if (t.kind === "audio") peak = Math.max(peak, t.peaks.peak);
    return 1 / (peak || 1);
  }

  private drawWave(ctx: CanvasRenderingContext2D, track: Extract<Track, { kind: "audio" }>, color: TrackColor, x0: number, x1: number, y: number, h: number) {
    const vp = this.viewport;
    const cfg = this.opts.waveform ?? {};
    const style = cfg.style ?? "mirror";
    const cols = Math.max(1, Math.ceil(x1 - x0));
    const t0 = vp.xToTime(x0) - track.offset, t1 = vp.xToTime(x0 + cols) - track.offset;
    const { min, max } = track.peaks.range(t0, t1, cols);
    const scale = this.waveNorm(track) * (cfg.gain ?? 0.9) * (h / 2);
    const mid = y + h / 2;
    const grow = this.waveReveal(track.id, t0 + track.offset, t1 + track.offset, cols);
    if (grow) for (let i = 0; i < cols; i++) if (grow[i] < 1 && !isNaN(max[i])) { max[i] *= grow[i]; min[i] *= grow[i]; }
    if (cfg.symmetric ?? style === "bars") {
      for (let i = 0; i < cols; i++) {
        if (isNaN(max[i])) continue;
        const a = Math.max(max[i], -min[i]);
        max[i] = a;
        min[i] = -a;
      }
    }
    if (track.loading && (cfg.unloaded ?? "hatch") === "hatch") this.drawUnloaded(ctx, max, t0, t1, cols, track.duration, color, x0, y, h);
    ctx.fillStyle = color.light;
    ctx.strokeStyle = color.light;
    if (style === "line") {
      ctx.beginPath();
      for (let i = 0; i < cols; i++) {
        if (isNaN(max[i])) continue;
        ctx.moveTo(x0 + i + 0.5, mid - max[i] * scale);
        ctx.lineTo(x0 + i + 0.5, mid - min[i] * scale + 0.5);
      }
      ctx.lineWidth = 1;
      ctx.stroke();
      return;
    }
    if (style === "bars") {
      const bw = 2, gap = 1;
      for (let i = 0; i < cols; i += bw + gap) {
        let hi = 0, lo = 0;
        for (let k = i; k < Math.min(cols, i + bw + gap); k++) {
          if (isNaN(max[k])) continue;
          hi = Math.max(hi, max[k]);
          lo = Math.max(lo, -min[k]);
        }
        if (!hi && !lo) continue;
        const top = Math.max(0.5, hi * scale), bottom = Math.max(0.5, lo * scale);
        roundRect(ctx, x0 + i, mid - top, bw, top + bottom, 1);
        ctx.fill();
      }
      return;
    }
    // mirror: filled envelope, one shape per run of loaded columns (audio still loading leaves gaps)
    ctx.beginPath();
    for (let i = 0; i < cols; ) {
      if (isNaN(max[i])) {
        i++;
        continue;
      }
      let j = i;
      while (j < cols && !isNaN(max[j])) j++;
      ctx.moveTo(x0 + i, mid - Math.max(0.5, max[i] * scale));
      for (let k = i + 1; k < j; k++) ctx.lineTo(x0 + k, mid - Math.max(0.5, max[k] * scale));
      for (let k = j - 1; k >= i; k--) ctx.lineTo(x0 + k, mid - Math.min(-0.5, min[k] * scale));
      ctx.closePath();
      i = j;
    }
    ctx.fill();
    ctx.globalAlpha *= 0.5;
    ctx.fillStyle = alpha(color.light, 0.6);
    ctx.fillRect(x0, mid - 0.5, cols, 1);
  }

  /** Diagonal stripes over the columns of a still-loading track whose audio hasn't arrived. */
  private drawUnloaded(ctx: CanvasRenderingContext2D, max: Float32Array, t0: number, t1: number, cols: number, duration: number, color: TrackColor, x0: number, y: number, h: number) {
    const dt = (t1 - t0) / cols;
    ctx.save();
    ctx.beginPath();
    let any = false;
    for (let i = 0; i < cols; ) {
      const t = t0 + i * dt;
      if (!isNaN(max[i]) || t < 0 || t >= duration) {
        i++;
        continue;
      }
      let j = i;
      while (j < cols && isNaN(max[j]) && t0 + j * dt < duration) j++;
      ctx.rect(x0 + i, y, j - i, h);
      any = true;
      i = j;
    }
    if (any) {
      ctx.clip();
      ctx.beginPath();
      for (let x = x0 - h; x < x0 + cols; x += 7) {
        ctx.moveTo(x, y + h);
        ctx.lineTo(x + h, y);
      }
      ctx.strokeStyle = alpha(color.light, 0.16);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  protected drawFrame(time: number): void {
    const x = this.viewport.timeToX(time);
    this.playhead.style.transform = `translateX(${Math.round(x)}px)`;
    this.playhead.style.visibility = x < -1 || x > this.contentWidth + 1 ? "hidden" : "visible";
  }

  /** The DOM row for a track (for custom decoration). */
  rowElement(trackId: string): HTMLElement | undefined {
    return this.rows.find((r) => r.track.id === trackId)?.el;
  }
}
