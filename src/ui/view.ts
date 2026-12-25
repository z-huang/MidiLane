import type { LoopRange, Player, Track } from "../core/player";
import type { Note } from "../core/midi";
import type { Unsubscribe } from "../core/emitter";
import { applyThemeVars, parseColor, resolveTheme, toTrackColor, type Theme, type ThemeInput, type TrackColor } from "./theme";
import { injectStyles } from "./styles";
import { Viewport, type FollowMode } from "./viewport";
import { computeGrid, drawLoopRange, type GridDetail, type GridSpec, type TimeUnit } from "./grid";
import { h, HiDPICanvas } from "./canvas";
import { openColorPopover } from "./colorpicker";

/** Options shared by every view. */
export interface BaseViewOptions {
  /** The player to visualise. Required. */
  player: Player;
  /** Share zoom/scroll with other views by passing the same instance. Default: a new one. */
  viewport?: Viewport;
  /** Theme preset or overrides. Default "dark". */
  theme?: ThemeInput;
  /** Ruler/grid unit. Default "auto". */
  timeUnit?: TimeUnit;
  /** Max grid lines per beat. Default 4. */
  gridSubdivision?: number;
  /** Draw the time grid in lanes / piano roll. Default true. */
  showGrid?: boolean;
  /** Finest grid level drawn: "bar" | "beat" | "sub". Default "sub" (density still adapts to zoom). */
  gridDetail?: GridDetail;
  /** Show the ruler. Default true. */
  showRuler?: boolean;
  /** Ruler height in px. Default 34. */
  rulerHeight?: number;
  /**
   * Click on the ruler or the lanes / note grid to seek; with a mouse or pen, dragging there scrubs the playhead
   * (playback is held silent until release). Touch: tap seeks, dragging the ruler scrubs (see `touchGestures`).
   * Default true.
   */
  clickToSeek?: boolean;
  /**
   * Set the A–B loop on the ruler ({@link Player.setLoopRange}): shift + drag selects the stretch to repeat (snaps to
   * grid lines nearby; hold alt for free placement), shift + click clears it, and its edges can be dragged (touch too).
   * `false`: the loop is only shown. Ignored by `FallingNotesView` (no ruler). Default true.
   */
  loopDrag?: boolean;
  /**
   * Touch gestures on timelines: one-finger horizontal drag pans (with momentum), two-finger pinch zooms, tap
   * seeks; dragging on the ruler scrubs. Vertical swipes still scroll the page (the piano roll scrolls its pitch
   * rows first when they overflow). `false` = touches act like a mouse (touch-down seeks).
   * `FallingNotesView`: two-finger vertical drag scrubs, pinch changes the fall speed (see its `oneFingerScrub`).
   * Default true.
   */
  touchGestures?: boolean;
  /**
   * Mouse-wheel behaviour: `"modifier"` (default) = ctrl/⌘+wheel zooms, shift+wheel / trackpad
   * horizontal swipe scrolls; `"always"` = plain wheel zooms; `"off"` = no wheel handling.
   */
  wheelZoom?: "modifier" | "always" | "off";
  /** Playhead follow mode while playing. Default "anchor". Ignored if `viewport` is passed. */
  follow?: FollowMode;
  /** Playhead x for `follow: "anchor"` (fraction of width). Default 0.25. Ignored if `viewport` is passed. */
  followAnchor?: number;
  /** Show the playhead line. Default true. */
  showPlayhead?: boolean;
  /**
   * Track color: return a CSS color or a `{base, light}` pair. Default: theme palette by index
   * (or the track's own `color`).
   */
  trackColor?: (track: Track, index: number, theme: Theme) => string | TrackColor | undefined;
  /**
   * Static track colors: an array (by track position when loaded, MIDI lanes first, then audio; a track added at
   * runtime takes the next entry, and moving / removing tracks doesn't shift them) or a map keyed by
   * track id (`"midi-0"`, `"audio-1"`) or track name. Entries are CSS colors or `{ base, light }`.
   */
  trackColors?: TrackColorMap;
  /**
   * Click a track's color strip / legend dot to pick a color. `true` / `"popover"` opens an in-page
   * picker at the click position; `"native"` uses the browser's `<input type="color">` (on macOS
   * Chrome that opens the system panel, which can't be positioned); `false` disables. Default true.
   */
  colorPicker?: boolean | "popover" | "native";
  /**
   * Fade / pop-in duration (ms) for notes added at runtime with `player.appendNotes()` (e.g. a model
   * streaming its output). 0 = no animation. Default 450.
   */
  noteAnimation?: number;
  /**
   * Duration (ms) of the animation when a track is added at runtime (e.g. `player.appendNotes()` meeting a new
   * instrument) or removed ({@link Player.removeTrack}). Arrangement: the track area eases to its new height and
   * a new row fades in. Piano roll / falling notes: a new legend chip fades in and the legend height eases if it
   * wraps. 0 = instant. Default 320.
   */
  trackAnimation?: number;
  /** Don't wrap in a themed `.ml-root` (used when embedding in a composite). */
  embedded?: boolean;
  /** Inject the default stylesheet. Default true. */
  injectCSS?: boolean;
  /** Extra class on the root element. */
  className?: string;
}

/** Static color assignment: array by track index, or map by id / name. */
export type TrackColorMap = (string | TrackColor | null | undefined)[] | Record<string, string | TrackColor>;

/**
 * Resolve a track's colors. Precedence: `trackColor()` function → `track.color`
 * (overrides / `setTrackColor`) → `trackColors` (id, then name, then index) → theme palette.
 */
export function trackColorOf(
  track: Track,
  index: number,
  theme: Theme,
  fn?: BaseViewOptions["trackColor"],
  colors?: TrackColorMap,
  /** Position in the palette and in a `trackColors` array: the track's position when loaded / created. Default `index`. */
  paletteIndex = index,
): TrackColor {
  let fromMap: string | TrackColor | null | undefined;
  if (Array.isArray(colors)) fromMap = colors[paletteIndex];
  else if (colors) fromMap = colors[track.id] ?? colors[track.name];
  const c = fn?.(track, index, theme) ?? track.color ?? fromMap ?? theme.palette[paletteIndex % theme.palette.length];
  return toTrackColor(c, theme);
}

/**
 * Base class: handles theme, viewport, player subscriptions, wheel/seek interaction,
 * resize observation and a frame-coalesced redraw loop. Subclasses implement `layout()`,
 * `draw()` and optionally `drawFrame(time)` (called every frame while playing).
 */
export abstract class BaseView {
  readonly root: HTMLElement;
  readonly player: Player;
  readonly viewport: Viewport;
  theme: Theme;
  protected opts: BaseViewOptions;
  protected subs: Unsubscribe[] = [];
  protected grid: GridSpec = { lines: [] };
  private rafId = 0;
  private dirty = false;
  private ro: ResizeObserver;
  protected destroyed = false;

  constructor(protected container: HTMLElement, opts: BaseViewOptions) {
    injectStyles(opts.injectCSS ?? true);
    this.opts = opts;
    this.player = opts.player;
    this.theme = resolveTheme(opts.theme);
    this.viewport = opts.viewport ?? new Viewport({ follow: opts.follow, followAnchor: opts.followAnchor });
    this.root = h("div", { class: (opts.embedded ? "" : "ml-root ") + (opts.className ?? "") });
    if (!opts.embedded) {
      applyThemeVars(this.root, this.theme);
      this.root.tabIndex = 0;
    }
    container.append(this.root);

    this.subs.push(
      this.viewport.on("change", () => this.invalidate()),
      this.player.on("load", () => this.onLoad()),
      this.player.on("mixer", () => this.invalidate()),
      this.player.on("trackchange", () => { this.rebuild(); this.syncDuration(); this.relayout(); }),
      this.player.on("grid", () => { this.rebuild(); this.syncDuration(); this.relayout(); }),
      this.player.on("looprange", () => this.invalidate()),
      this.player.on("timeupdate", ({ time }) => this.onTime(time)),
      this.player.on("tracks", ({ added, removed, moved, replaced, previous }) => {
        if (added) this.onTrackAdded(added);
        if (replaced) this.onTrackReplaced(replaced, previous!);
        if (removed) this.onTrackRemoved(removed);
        if (moved) this.onTrackMoved(moved);
        this.syncDuration();
      }),
      this.player.on("notes", ({ trackId, notes }) => { this.onNotes(trackId, notes); this.syncDuration(); }),
      this.player.on("audio", (ev) => { this.onAudio(ev.trackId, ev); this.syncDuration(); }),
    );
    this.ro = new ResizeObserver(() => this.relayout());
    queueMicrotask(() => !this.destroyed && this.ro.observe(this.root));
    // Mounted on a player that already has content: render it once subclasses finish constructing.
    if (this.player.tracks.length) queueMicrotask(() => !this.destroyed && this.onLoad());
  }

  /** Effective time unit. */
  protected get unit(): "bars" | "beats" | "seconds" {
    const p = this.player;
    const u = this.opts.timeUnit ?? "auto";
    if (u === "seconds") return u;
    // "auto" follows the player's beat source; an explicit unit falls back when its source has no data
    const want = u === "auto" ? p.resolveBeatSource() : u === "beats" ? "beats" : "midi";
    if (want === "beats" && p.beatGrid) return "beats";
    if (want === "midi" && p.hasMidiTempo) return "bars";
    if (u !== "auto") return p.beatGrid ? "beats" : p.hasMidiTempo ? "bars" : "seconds";
    return "seconds";
  }

  protected colorOf(track: Track): TrackColor {
    const p = this.player;
    return trackColorOf(track, p.tracks.indexOf(track), this.theme, this.opts.trackColor, this.opts.trackColors, p.paletteIndex(track));
  }

  protected onLoad(): void {
    this.rebuild();
    this.viewport.setExtent(this, this.contentEnd(), "fit");
    this.relayout();
  }

  /** How far this view's drawn content reaches (seconds). Default: the song length. */
  protected contentEnd(): number {
    return this.player.duration;
  }

  /** Keep the viewport's length in step with content that grows at runtime. */
  protected syncDuration(): void {
    // Length unknown: show 0 → end of the content (incl. e.g. bar-snapped clip boxes), easing as it grows.
    // Length known (`minDuration`): `player.duration` stays at it, so nothing changes.
    // A view the user has zoomed into keeps its zoom.
    this.viewport.setExtent(this, this.contentEnd(), "grow", 600);
  }



  /** A lane was added at runtime. Default: rebuild. */
  protected onTrackAdded(_track: Track): void {
    this.rebuild();
    this.relayout();
  }

  /** A track was removed at runtime ({@link Player.removeTrack}). Default: rebuild. */
  protected onTrackRemoved(_track: Track): void {
    this.rebuild();
    this.relayout();
  }

  /** A track got new content at runtime ({@link Player.replaceTrack}; same id, new object). Default: rebuild. */
  protected onTrackReplaced(_track: Track, _previous: Track): void {
    this.rebuild();
    this.relayout();
  }

  /** A track was moved at runtime ({@link Player.moveTrack}). Default: rebuild. */
  protected onTrackMoved(_track: Track): void {
    this.rebuild();
    this.relayout();
  }

  /** Notes were appended to a lane at runtime. Default: redraw. Override to update caches first. */
  protected onNotes(_trackId: string, _notes: Note[]): void {
    this.invalidate();
  }

  /** Audio was appended to a streaming audio track. Default: redraw. */
  protected onAudio(_trackId: string, _ev?: { start: number; end: number; refresh?: boolean }): void {
    this.invalidate();
  }

  private animating = false;
  /** Ask for another redraw next frame (call from `draw()` while a custom animation is running). */
  protected keepAnimating(): void {
    this.animating = true;
  }
  /**
   * Appear-animation progress of a note: 0 → 1 over {@link BaseViewOptions.noteAnimation} ms after it was
   * appended, 1 for loaded notes. While any drawn note is < 1, the view keeps redrawing.
   */
  protected appear(note: Note): number {
    const ms = this.opts.noteAnimation ?? 450;
    if (ms <= 0) return 1;
    const age = this.player.noteAge(note);
    if (age >= ms) return 1;
    this.animating = true;
    return Math.max(0, age / ms);
  }

  private lastTime = -1;
  protected onTime(time: number): void {
    this.lastTime = time;
    if (this.player.playing || this.player.following) this.viewport.followTime(time);
    // Following scrolled the view: redraw the static layer now, not next frame, so it lines up with the
    // per-frame overlay (otherwise active notes are drawn one frame ahead of the notes under them).
    if (this.dirty) {
      cancelAnimationFrame(this.rafId);
      this.redraw();
    } else this.drawFrame(time);
  }

  /** Re-measure and redraw. */
  relayout(): void {
    if (this.destroyed) return;
    const clears = HiDPICanvas.clears;
    this.layout();
    if (HiDPICanvas.clears === clears) return this.invalidate();
    // A canvas was resized, which erases it: redraw now. Waiting for the next frame let the browser paint the
    // erased canvases once (e.g. lanes going blank as a scrollbar comes or goes while a neighbouring panel animates).
    if (this.dirty) cancelAnimationFrame(this.rafId);
    this.redraw();
  }

  /** Schedule a redraw on the next frame. */
  invalidate(): void {
    if (this.dirty || this.destroyed) return;
    this.dirty = true;
    this.rafId = requestAnimationFrame(() => this.redraw());
  }

  private redraw(): void {
    this.dirty = false;
    this.animating = false;
    this.grid = computeGrid(this.viewport, this.player.tempoMap, this.unit, this.opts.gridSubdivision ?? 4, 44, this.player.beatGrid, this.contentWidth);
    this.draw();
    this.syncLoopBand();
    this.drawFrame(this.lastTime >= 0 ? this.lastTime : this.player.currentTime);
    if (this.animating) this.invalidate();
  }

  /** Change theme at runtime. */
  setTheme(theme: ThemeInput): void {
    this.theme = resolveTheme(theme);
    if (!this.opts.embedded) applyThemeVars(this.root, this.theme);
    this.rebuild();
    this.relayout();
    // Draw the new colors now, not next frame, so they are on the canvases when this returns: a page that snapshots
    // the switch (a View Transition cross-fade) would otherwise capture the old colors, since it holds frames back.
    if (this.dirty) {
      cancelAnimationFrame(this.rafId);
      this.redraw();
    }
  }

  /** Rebuild DOM (tracks changed). */
  protected abstract rebuild(): void;
  /** Measure DOM, resize canvases, report widths. */
  /**
   * This view's own content-area width (px). It can differ from `viewport.width` when the viewport is
   * shared with a view whose header/keyboard is a different width; use it for culling and visibility.
   */
  protected get contentWidth(): number {
    return this.ownContentWidth || this.viewport.width;
  }
  protected ownContentWidth = 0;

  protected abstract layout(): void;
  /** Full static redraw. */
  protected abstract draw(): void;
  /** Per-frame overlay (playhead etc.). */
  protected drawFrame(_time: number): void {}

  /** Open a color picker for a track at the click position (used by color strips / legend dots). */
  protected pickColor(track: Track, anchor: HTMLElement, ev?: MouseEvent): void {
    const r = anchor.getBoundingClientRect();
    const x = ev && (ev.clientX || ev.clientY) ? ev.clientX : r.left;
    const y = ev && (ev.clientX || ev.clientY) ? ev.clientY : r.bottom;
    if (this.opts.colorPicker === "native") {
      const input = document.createElement("input");
      input.type = "color";
      input.value = toHex(this.colorOf(track).base);
      input.style.cssText = `position:fixed;opacity:0;pointer-events:none;width:1px;height:1px;left:${x}px;top:${y}px`;
      document.body.append(input);
      input.addEventListener("input", () => this.player.setTrackColor(track.id, input.value));
      input.addEventListener("change", () => input.remove());
      input.addEventListener("blur", () => setTimeout(() => input.remove(), 0));
      input.click();
      return;
    }
    openColorPopover({
      value: this.colorOf(track).base,
      x,
      y,
      theme: this.theme,
      onInput: (hex) => this.player.setTrackColor(track.id, hex),
    });
  }

  // ---------------------------------------------------------------- A–B loop

  /** The loop being dragged out, shown instead of the player's until it is dropped. */
  private loopPreview: LoopRange | null = null;
  private loopBand?: { ruler: HTMLElement; band: HTMLElement; handles: HTMLElement[] };

  /** What to show of the A–B loop: `end` is null while only its start is marked. */
  protected get shownLoop(): { start: number; end: number | null } | null {
    const mark = this.player.loopMark;
    return this.loopPreview ?? this.player.loopRange ?? (mark === null ? null : { start: mark, end: null });
  }

  /** Shade the A–B loop on a canvas whose x is the viewport's (call from `draw()`, under the notes). */
  protected drawLoop(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const r = this.shownLoop;
    if (r) drawLoopRange(ctx, this.viewport.timeToX(r.start), r.end === null ? null : this.viewport.timeToX(r.end), this.theme, width, height);
  }

  /** Set up a ruler: seek / scrub ({@link bindTimeline}) plus the A–B loop band with its draggable edges. */
  protected bindRuler(ruler: HTMLElement): void {
    const handles = ["Loop start", "Loop end"].map((title) => h("div", { class: "ml-loop-handle", title }));
    const band = h("div", { class: "ml-loop-band" });
    ruler.append(h("div", { class: "ml-loop-clip" }, [band, ...handles]));
    this.loopBand = { ruler, band, handles };
    handles.forEach((el, i) =>
      el.addEventListener("pointerdown", (ev) => {
        const r = this.player.loopRange;
        if (ev.button !== 0 || !r) return;
        ev.stopPropagation(); // not a seek
        this.dragLoop(el, ev, i ? r.start : r.end);
      }),
    );
    this.bindTimeline(ruler, {
      scrub: true,
      onClick: (_t, ev) => {
        if (ev.type !== "pointerdown" || ev.button !== 0 || !ev.shiftKey || this.opts.loopDrag === false) return;
        this.dragLoop(ruler, ev);
        return true;
      },
    });
  }

  /** Drag out a loop from the pressed point, or, with `fixed` (time of the other edge), move one edge. */
  private dragLoop(el: HTMLElement, down: PointerEvent, fixed?: number): void {
    const vp = this.viewport;
    const timeAt = (ev: PointerEvent) => {
      let x = ev.clientX - this.loopBand!.ruler.getBoundingClientRect().left;
      if (!ev.altKey) {
        let best = 7;
        const at = x;
        for (const l of this.grid.lines) if (Math.abs(l.x - at) < best) [best, x] = [Math.abs(l.x - at), l.x];
      }
      return Math.max(0, Math.min(vp.xToTime(x), this.player.duration));
    };
    const from = fixed ?? timeAt(down);
    let moved = false;
    el.setPointerCapture?.(down.pointerId);
    vp.interacting = true; // the timeline stays put under the pointer while playing
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== down.pointerId) return;
      if (!moved && Math.abs(ev.clientX - down.clientX) < 3) return;
      moved = true;
      const t = timeAt(ev);
      this.loopPreview = { start: Math.min(from, t), end: Math.max(from, t) };
      this.invalidate();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== down.pointerId) return;
      vp.interacting = false;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      const range = this.loopPreview;
      this.loopPreview = null;
      this.invalidate();
      if (ev.type === "pointercancel") return;
      if (moved) this.player.setLoopRange(range);
      else if (fixed === undefined) this.player.setLoopRange(null);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  /** Move the ruler's loop band and handles to where the loop is now. */
  private syncLoopBand(): void {
    const b = this.loopBand;
    if (!b) return;
    const r = this.shownLoop;
    b.band.style.display = r ? "" : "none";
    const x0 = r ? this.viewport.timeToX(r.start) : 0;
    const x1 = r && r.end !== null ? this.viewport.timeToX(r.end) : x0;
    b.band.style.left = x0 + "px";
    b.band.style.width = x1 - x0 + "px";
    const grab = !!r && r.end !== null && this.opts.loopDrag !== false;
    b.handles.forEach((el, i) => {
      el.style.display = grab ? "" : "none";
      el.style.left = (i ? x1 : x0) + "px";
    });
  }

  /** Scroll the timeline for a user gesture; see {@link Viewport.scrollByHand} (stops following during playback). */
  private scrollByHand(dx: number): void {
    this.viewport.scrollByHand(dx, this.player.playing);
  }

  /**
   * Attach wheel zoom/scroll + click-to-seek to an element whose left edge is time `scrollTime`.
   * `onClickEmpty` receives the time (return true to suppress seeking).
   *
   * Touch (see {@link bindTouch}): one-finger horizontal drag pans (with momentum), two-finger pinch zooms, a tap
   * seeks / clicks. On a `scrub` element (the ruler) a one-finger drag scrubs the playhead instead of panning.
   */
  protected bindTimeline(
    el: HTMLElement,
    options: { seek?: boolean; scrub?: boolean; onClick?: (time: number, ev: PointerEvent) => boolean | void; onTap?: (ev: PointerEvent) => void; panY?: (dy: number) => boolean } = {},
  ): void {
    const mode = this.opts.wheelZoom ?? "modifier";
    if (mode !== "off") {
      el.addEventListener(
        "wheel",
        (ev) => {
          const rect = el.getBoundingClientRect();
          const x = ev.clientX - rect.left;
          const zoom = mode === "always" ? !ev.shiftKey : ev.ctrlKey || ev.metaKey;
          if (zoom) {
            ev.preventDefault();
            const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
            this.viewport.zoom(Math.exp(-dy * 0.0025), this.viewport.xToTime(x));
            return;
          }
          const dx = ev.shiftKey && !ev.deltaX ? ev.deltaY : ev.deltaX;
          if (Math.abs(dx) > Math.abs(ev.shiftKey ? 0 : ev.deltaY) * 0.5 && dx !== 0) {
            ev.preventDefault();
            this.scrollByHand(dx);
          }
        },
        { passive: false },
      );
    }
    const seek = options.seek !== false && this.opts.clickToSeek !== false;
    if (this.opts.touchGestures !== false) {
      this.bindTouch(el, {
        scrub: seek && options.scrub ? (x) => this.player.seek(this.viewport.xToTime(x)) : undefined,
        panY: options.panY,
        onTap: (ev) => {
          const t = this.viewport.xToTime(ev.clientX - el.getBoundingClientRect().left);
          options.onTap?.(ev);
          if (options.onClick?.(t, ev) === true || !seek) return;
          this.player.seek(t);
        },
      });
    }
    if (!seek) {
      if (options.onClick) el.addEventListener("pointerdown", (ev) => {
        if (ev.pointerType === "touch" && this.opts.touchGestures !== false) return;
        const rect = el.getBoundingClientRect();
        options.onClick!(this.viewport.xToTime(ev.clientX - rect.left), ev);
      });
      return;
    }
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || (ev.pointerType === "touch" && this.opts.touchGestures !== false)) return;
      const rect = el.getBoundingClientRect();
      const t = this.viewport.xToTime(ev.clientX - rect.left);
      if (options.onClick?.(t, ev) === true) return;
      this.player.seek(t);
      // mouse / pen: dragging scrubs, on the ruler and on the lanes / note grid alike (touch keeps its own gestures:
      // a drag pans there, see bindTouch). The scrub starts at the first move, so a plain click only seeks.
      el.setPointerCapture?.(ev.pointerId);
      let scrubbing = false;
      const move = (e: PointerEvent) => {
        if (!scrubbing) {
          if (Math.abs(e.clientX - ev.clientX) < 3) return;
          scrubbing = true;
          this.player.beginScrub();
        }
        this.player.seek(this.viewport.xToTime(e.clientX - rect.left));
      };
      const up = () => {
        if (scrubbing) this.player.endScrub();
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
  }

  /**
   * Call `cb` on press: pointer-down for mouse / pen (instant), but for touch only on a tap (finger lifted without
   * moving), so a swipe that scrolls the page doesn't trigger it (e.g. auditioning a piano key).
   */
  protected onPress(el: HTMLElement, cb: (ev: PointerEvent) => void): void {
    let down: { id: number; x: number; y: number } | null = null;
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      if (ev.pointerType !== "touch") cb(ev);
      else down = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    });
    el.addEventListener("pointerup", (ev) => {
      if (down?.id === ev.pointerId && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 10) cb(ev);
      down = null;
    });
    el.addEventListener("pointercancel", () => (down = null));
  }

  /**
   * Touch gestures on a timeline element: tap, one-finger pan (horizontal; vertical too if `panY` is given and
   * returns true while it can scroll) with momentum, or one-finger scrub (`scrub`), and two-finger pinch zoom.
   * Without `panY` the element keeps native vertical page scrolling (`touch-action: pan-y`).
   */
  protected bindTouch(
    el: HTMLElement,
    o: { onTap?: (ev: PointerEvent) => void; scrub?: (x: number) => void; panY?: (dy: number) => boolean },
  ): void {
    let scrubbing = false;
    const scrubTo = (x: number) => {
      if (!scrubbing) {
        scrubbing = true;
        this.player.beginScrub();
      }
      o.scrub!(x);
    };
    const scrubEnd = () => {
      if (!scrubbing) return;
      scrubbing = false;
      this.player.endScrub();
    };
    this.subs.push(scrubEnd);
    el.style.touchAction = o.panY || o.scrub ? "none" : "pan-y";
    const vp = this.viewport;
    const pts = new Map<number, { x: number; y: number }>();
    let moved = false;
    let pinch: { dist: number; mid: number } | null = null;
    let samples: { t: number; x: number }[] = [];
    let fling = 0;
    let caught = false; // this touch stopped a fling: not a tap
    const stopFling = () => {
      caught = fling !== 0;
      if (fling) cancelAnimationFrame(fling);
      fling = 0;
    };
    const left = () => el.getBoundingClientRect().left;
    const pinchState = () => {
      const [a, b] = [...pts.values()];
      return { dist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), mid: (a.x + b.x) / 2 - left() };
    };
    const end = (ev: PointerEvent) => {
      if (!pts.has(ev.pointerId)) return;
      pts.delete(ev.pointerId);
      if (pts.size === 1) {
        // pinch → one finger: continue as a pan from here, never a tap
        pinch = null;
        moved = true;
        samples = [];
        return;
      }
      if (pts.size) return;
      vp.interacting = false;
      scrubEnd();
      if (ev.type === "pointercancel") return;
      if (!moved && !pinch) {
        if (!caught) o.onTap?.(ev);
        return;
      }
      if (o.scrub || pinch) return;
      // momentum: velocity over the last ~80 ms
      const now = performance.now();
      const recent = samples.filter((s) => now - s.t < 80);
      if (recent.length < 2) return;
      const dt = recent[recent.length - 1].t - recent[0].t;
      let v = dt > 0 ? (recent[recent.length - 1].x - recent[0].x) / dt : 0; // px/ms
      if (Math.abs(v) < 0.15) return;
      let last = now;
      const follow = vp.follow;
      const step = () => {
        // following turned back on (follow button / F) mid-fling: stop coasting, or the fling turns it off again
        if (vp.follow !== follow && vp.follow !== "off") return void (fling = 0);
        const t = performance.now();
        const d = t - last;
        last = t;
        const before = vp.scrollTime;
        this.scrollByHand(-v * d);
        v *= Math.pow(0.995, d);
        fling = Math.abs(v) > 0.02 && vp.scrollTime !== before ? requestAnimationFrame(step) : 0;
      };
      fling = requestAnimationFrame(step);
    };
    el.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType !== "touch") return;
      stopFling();
      if (pts.size >= 2) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      el.setPointerCapture(ev.pointerId);
      vp.interacting = true;
      if (pts.size === 1) {
        moved = false;
        pinch = null;
        samples = [{ t: performance.now(), x: ev.clientX }];
        if (o.scrub) {
          moved = true; // the ruler seeks on touch-down, like with a mouse
          scrubTo(ev.clientX - left());
        }
      } else pinch = pinchState();
    });
    el.addEventListener("pointermove", (ev) => {
      const p = pts.get(ev.pointerId);
      if (!p) return;
      const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
      if (pinch && pts.size === 2) {
        p.x = ev.clientX;
        p.y = ev.clientY;
        const next = pinchState();
        // zoom about the previous midpoint, then follow the midpoint as it moves
        vp.zoom(next.dist / pinch.dist, vp.xToTime(pinch.mid));
        this.scrollByHand(pinch.mid - next.mid);
        pinch = next;
        return;
      }
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      p.x = ev.clientX;
      p.y = ev.clientY;
      if (o.scrub) {
        scrubTo(ev.clientX - left());
        return;
      }
      this.scrollByHand(-dx);
      o.panY?.(-dy);
      const now = performance.now();
      samples.push({ t: now, x: ev.clientX });
      if (samples.length > 8) samples.shift();
    });
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    this.subs.push(stopFling);
  }

  /** Remove DOM and listeners. */
  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.ro.disconnect();
    this.subs.forEach((u) => u());
    this.viewport.detach(this);
    this.root.remove();
  }
}

function toHex(c: string): string {
  return "#" + parseColor(c).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}
