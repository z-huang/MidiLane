import { Emitter } from "../core/emitter";

/**
 * How the view follows the playhead.
 * - `"anchor"`: the playhead settles at a fixed x ({@link ViewportOptions.followAnchor}) and the content scrolls
 *   under it. Left of the anchor it simply moves along with time; right of it the view glides until the
 *   playhead is back on the anchor.
 * - `"page"`: jump a page when the playhead reaches the right edge.
 * - `"center"`: keep the playhead centred.
 * - `"off"`: never scroll.
 */
export type FollowMode = "anchor" | "page" | "center" | "off";

export interface ViewportOptions {
  /** Max zoom in px per second. Default 1500. */
  maxPxPerSecond?: number;
  /** Extra time after the end that can be scrolled to (seconds). Default 1. */
  tailPadding?: number;
  /** Follow behaviour while playing. Default "anchor". */
  follow?: FollowMode;
  /** Playhead position for `follow: "anchor"`, as a fraction of the view width (0–1). Default 0.25. */
  followAnchor?: number;
  /**
   * Zoom of {@link Viewport.zoomComfort} (the `"zoomComfort"` transport item, shortcut `1`): a scale where notes
   * and bars are easy to read regardless of the song length, in px per second. Default 80.
   */
  comfortPxPerSecond?: number;
  /**
   * Duration (ms) of animated zooms: the zoom / fit / readable-zoom buttons and the + / − / 0 / 1 shortcuts (wheel and
   * pinch zoom stay immediate). `0` = jump. Default 250.
   */
  zoomAnimationMs?: number;
  /** How fast the view glides the playhead back to the anchor: time constant in seconds. Default 1. */
  followCatchUp?: number;
}

/**
 * Horizontal time window shared by views. Pass the same instance to several views to
 * keep their zoom & scroll in sync.
 */
/** Hand-scroll events closer together than this belong to one gesture (trackpad momentum included), in ms. */
const HAND_GAP_MS = 150;

/** `change`: zoom / scroll changed. `follow`: {@link Viewport.follow} changed through {@link Viewport.toggleFollow} / {@link Viewport.stopFollowing}. */
export class Viewport extends Emitter<{ change: void; follow: void }> {
  /** Zoom level. */
  pxPerSecond = 100;
  /** Time at the left edge of the content area. */
  scrollTime = 0;
  /** Content width (px) of the narrowest view sharing this viewport. */
  width = 0;
  /** Timeline length in seconds. */
  duration = 0;
  follow: FollowMode;
  /** The mode {@link toggleFollow} turns back on. */
  private lastFollow: FollowMode = "anchor";
  /** See {@link ViewportOptions.followAnchor} (mutable). */
  followAnchor: number;
  /** See {@link ViewportOptions.followCatchUp} (mutable). */
  followCatchUp: number;
  /** See {@link ViewportOptions.comfortPxPerSecond} (mutable). */
  comfortPxPerSecond: number;
  /** See {@link ViewportOptions.zoomAnimationMs} (mutable). */
  zoomAnimationMs: number;
  /** True while the user is touching / dragging a timeline; following the playhead is paused meanwhile. */
  interacting = false;
  readonly maxPxPerSecond: number;
  readonly tailPadding: number;
  private fitted = true; // a fresh viewport shows the whole (empty) timeline
  private widths = new Map<object, number>();
  private lastFollowTime = NaN;
  private lastFollowWall = 0;

  constructor(options: ViewportOptions = {}) {
    super();
    this.maxPxPerSecond = options.maxPxPerSecond ?? 1500;
    this.tailPadding = options.tailPadding ?? 1;
    this.follow = options.follow ?? "anchor";
    this.followAnchor = options.followAnchor ?? 0.25;
    this.followCatchUp = options.followCatchUp ?? 1;
    this.comfortPxPerSecond = options.comfortPxPerSecond ?? 80;
    this.zoomAnimationMs = options.zoomAnimationMs ?? 250;
  }

  /**
   * Views report their content width. The viewport uses the narrowest one, so "fit" shows the whole timeline
   * in every view sharing it (a wider view just has some empty space on the right).
   */
  reportWidth(view: object, width: number): void {
    if (width <= 0) return;
    this.widths.set(view, width);
    this.applyWidth();
  }

  /** Forget a view's width (e.g. on destroy). */
  detach(view: object): void {
    this.extents.delete(view);
    if (this.widths.delete(view)) this.applyWidth();
  }

  private extents = new Map<object, number>();

  /**
   * Views report how far their drawn content reaches (seconds; e.g. bar-snapped clip boxes can end after the
   * last note). The timeline length is the largest report. `"fit"` (on load) sets it and fits the zoom;
   * `"grow"` (content added at runtime) updates it keeping a user zoom, easing a fitted view over `animateMs`.
   */
  setExtent(view: object, end: number, mode: "fit" | "grow", animateMs = 0): void {
    this.extents.set(view, Math.max(0, end));
    const d = Math.max(...this.extents.values());
    if (mode === "fit") this.setDuration(d);
    else if (d !== this.duration) this.setDuration(d, true, animateMs);
  }

  /**
   * Right edge (seconds) of the content area while the view is fitted, i.e. what is revealed of the timeline
   * (excluding the tail padding); Infinity when the user has zoomed / scrolled. Views clamp growing content
   * to it so it never pokes out past the right edge while the zoom eases out.
   */
  get revealEnd(): number {
    if (!this.fitted || !this.width) return Infinity;
    return this.scrollTime + this.width / this.pxPerSecond - this.tailPadding;
  }

  private applyWidth(): void {
    if (!this.widths.size) return;
    const width = Math.min(...this.widths.values());
    if (width === this.width) return;
    const wasFit = this.fitted;
    this.width = width;
    if (wasFit || this.pxPerSecond < this.minPxPerSecond) this.fit(false);
    else this.clamp();
    this.emit("change", undefined);
  }

  get minPxPerSecond(): number {
    if (!this.width) return 1;
    // an empty timeline shows just the tail padding (not 1 px/s, which would show ~1000 s of ruler)
    return Math.min(this.maxPxPerSecond, this.width / (Math.max(0, this.duration) + Math.max(0.5, this.tailPadding)));
  }

  /** Visible end time. */
  get endTime(): number {
    return this.scrollTime + this.width / this.pxPerSecond;
  }

  timeToX(t: number): number {
    return (t - this.scrollTime) * this.pxPerSecond;
  }

  xToTime(x: number): number {
    return this.scrollTime + x / this.pxPerSecond;
  }

  /**
   * Set the timeline length. Re-fits the zoom, unless `keepZoom` and the user has zoomed in
   * (used while content streams in, so a zoomed view isn't reset on every addition).
   * `animateMs` > 0 eases a re-fit from the current zoom instead of jumping.
   */
  setDuration(d: number, keepZoom = false, animateMs = 0): void {
    this.duration = d;
    if (keepZoom && !this.fitted && this.width) {
      this.stopTween();
      if (this.pxPerSecond < this.minPxPerSecond) this.pxPerSecond = this.minPxPerSecond;
      this.clamp();
    } else if (animateMs > 0 && this.width && typeof requestAnimationFrame === "function") {
      this.fitted = true;
      this.chaseFit(animateMs);
    } else this.fit(false);
    this.emit("change", undefined);
  }

  private tween: { raf: number; target?: { s: number; pps: number } } | null = null;

  /**
   * Glide zoom / scroll toward "fit the whole timeline". The target is re-read every frame, so calling this
   * again while it runs (e.g. on every streamed note) just moves the target instead of restarting. A critically
   * damped spring is used, so the speed changes smoothly: content that grows in uneven chunks still gives an
   * even, continuous widening rather than stop-and-go steps.
   */
  private chaseFit(ms: number): void {
    if (this.tween) return;
    const tw = { raf: 0 };
    this.tween = tw;
    let last = performance.now();
    let vel = 0; // d(visible seconds)/dt
    const omega = 8 / Math.max(0.05, ms / 1000); // settles in about `ms`
    const step = () => {
      if (this.tween !== tw) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000); // clamp after a background-tab pause
      last = now;
      // spring on the visible length (1/pps), so the right edge moves at an even pace
      const vis = 1 / this.pxPerSecond, target = 1 / this.minPxPerSecond;
      vel += (omega * omega * (target - vis) - 2 * omega * vel) * dt;
      let nv = vis + vel * dt;
      // never overshoot the target (it would read as "grows, then shrinks back")
      if ((target - vis) * (target - nv) < 0) {
        nv = target;
        vel = 0;
      }
      if (nv < 1e-3) nv = 1e-3;
      this.scrollTime += (0 - this.scrollTime) * Math.min(1, omega * dt);
      const done = Math.abs(target - nv) < target * 1e-3 && Math.abs(vel) < target * 1e-2 && Math.abs(this.scrollTime) < 1e-3;
      if (done) {
        this.tween = null;
        this.pxPerSecond = this.minPxPerSecond;
        this.scrollTime = 0;
      } else {
        this.pxPerSecond = 1 / nv;
        tw.raf = requestAnimationFrame(step);
      }
      this.emit("change", undefined);
    };
    tw.raf = requestAnimationFrame(step);
  }

  private stopTween(): void {
    if (!this.tween) return;
    cancelAnimationFrame(this.tween.raf);
    this.tween = null;
  }


  /** True while the whole timeline fits (after {@link fit}, or zoomed out all the way); false once zoomed in. */
  get isFitted(): boolean {
    return this.fitted;
  }

  /**
   * Whole song ⇄ readable zoom: {@link zoomComfort} around `time` when fitted, else {@link fit} (the Z shortcut).
   * `animate`: glide there over {@link zoomAnimationMs}.
   */
  toggleZoom(time?: number, animate = false): void {
    if (this.fitted) this.zoomComfort(time, animate);
    else this.fit(true, animate);
  }

  /** Zoom so the whole timeline fits. `animate`: glide there over {@link zoomAnimationMs}. */
  fit(emit = true, animate = false): void {
    if (animate && emit) return this.animateTo(0, this.minPxPerSecond, true);
    this.stopTween();
    this.pxPerSecond = this.minPxPerSecond;
    this.scrollTime = 0;
    this.fitted = true;
    if (emit) this.emit("change", undefined);
  }

  /** Turn following the playhead off, or back on in the mode it had (the "Follow playhead" button, F key). */
  toggleFollow(): void {
    if (this.follow !== "off") return this.stopFollowing();
    this.follow = this.lastFollow;
    // turned on in the middle of a scroll (trackpad momentum still coming in): ignore the rest of that scroll, or
    // its next event would turn following straight back off
    this.ignoreHand = performance.now() - this.lastHand < HAND_GAP_MS;
    this.emit("follow", undefined);
  }

  /** When the last hand scroll came in ({@link scrollByHand}). */
  private lastHand = -Infinity;
  /** Ignoring a scroll that was under way when following was turned on, until it pauses. */
  private ignoreHand = false;

  /**
   * Scroll for a user gesture (wheel / trackpad, touch pan, fling, pinch). During playback (`playing`) this turns
   * following off, which would otherwise pull the view straight back to the playhead. A scroll stream that was under
   * way when following was turned on (e.g. trackpad momentum) is ignored until it pauses for {@link HAND_GAP_MS}.
   */
  scrollByHand(dx: number, playing: boolean): void {
    const now = performance.now();
    const gap = now - this.lastHand;
    this.lastHand = now;
    if (this.ignoreHand) {
      if (gap < HAND_GAP_MS) return;
      this.ignoreHand = false;
    }
    if (playing && dx) this.stopFollowing();
    this.scrollBy(dx);
  }

  /**
   * Turn following the playhead off ({@link toggleFollow} turns it back on in the mode it had). Views call it when
   * the timeline is scrolled by hand during playback, which following would otherwise undo on the next frame.
   */
  stopFollowing(): void {
    if (this.follow === "off") return;
    this.lastFollow = this.follow;
    this.follow = "off";
    this.emit("follow", undefined);
  }

  /**
   * Zoom to {@link comfortPxPerSecond} (or the whole timeline, when that is already closer). With `time` (e.g. the
   * playhead), it stays where it is on screen when visible, otherwise the view scrolls to put it at
   * {@link followAnchor}. Without it, the zoom keeps the view's center. Does nothing when the view is already
   * at that zoom (or animating to it). `animate`: glide there over {@link zoomAnimationMs}.
   */
  zoomComfort(time?: number, animate = false): void {
    if (!this.width) return;
    const target = Math.max(this.minPxPerSecond, Math.min(this.maxPxPerSecond, this.comfortPxPerSecond));
    const { s, pps } = this.baseView(animate);
    // already at (or gliding to) the comfortable scale: nothing to do, don't scroll either
    if (Math.abs(pps - target) <= target * 1e-6) return;
    if (target <= this.minPxPerSecond + 1e-9) return this.fit(true, animate);
    if (time === undefined) return this.zoom(target / pps, undefined, animate);
    const end = s + this.width / pps;
    const frac = time >= s && time <= end ? (time - s) / (end - s) : Math.max(0, Math.min(1, this.followAnchor));
    this.setView(time - (frac * this.width) / target, target, animate);
  }

  /** Zoom by `factor` keeping `anchorTime` under the same x. `animate`: glide there over {@link zoomAnimationMs}. */
  zoom(factor: number, anchorTime?: number, animate = false): void {
    // while a zoom animation runs, step from where it is heading, so quick repeated presses add up
    const { s, pps } = this.baseView(animate);
    const anchor = anchorTime ?? s + this.width / pps / 2;
    const x = (anchor - s) * pps;
    const next = Math.max(this.minPxPerSecond, Math.min(this.maxPxPerSecond, pps * factor));
    if (next === pps) return;
    const fitted = next <= this.minPxPerSecond + 1e-9;
    const scroll = this.clampScroll(anchor - x / next, next);
    if (animate) return this.animateTo(scroll, next, fitted);
    this.stopTween();
    this.pxPerSecond = next;
    this.scrollTime = scroll;
    this.fitted = fitted;
    this.emit("change", undefined);
  }

  /** Set zoom & scroll explicitly. `animate`: glide there over {@link zoomAnimationMs}. */
  setView(scrollTime: number, pxPerSecond = this.pxPerSecond, animate = false): void {
    const pps = Math.max(this.minPxPerSecond, Math.min(this.maxPxPerSecond, pxPerSecond));
    const scroll = this.clampScroll(scrollTime, pps);
    if (animate) return this.animateTo(scroll, pps, false);
    this.stopTween();
    this.pxPerSecond = pps;
    this.scrollTime = scroll;
    this.fitted = false;
    this.emit("change", undefined);
  }

  /** True while an animated zoom ({@link zoom}, {@link fit}, … with `animate`) is running. */
  get animating(): boolean {
    return !!this.tween?.target;
  }

  /** The view a new zoom step starts from: the running animation's target, else the current view. */
  private baseView(animate: boolean): { s: number; pps: number } {
    const t = animate ? this.tween?.target : undefined;
    return t ? { s: t.s, pps: t.pps } : { s: this.scrollTime, pps: this.pxPerSecond };
  }

  /**
   * Glide to (scroll, pps). The zoom is interpolated geometrically around the point that sits at the same x in
   * both views, so it reads as zooming into / out of that spot rather than as a zoom plus a separate pan.
   */
  private animateTo(s1: number, p1: number, fitted: boolean): void {
    const ms = this.zoomAnimationMs;
    if (!(ms > 0) || !this.width || typeof requestAnimationFrame !== "function") {
      this.stopTween();
      this.pxPerSecond = p1;
      this.scrollTime = s1;
      this.fitted = fitted;
      this.emit("change", undefined);
      return;
    }
    this.stopTween();
    const s0 = this.scrollTime, v0 = 1 / this.pxPerSecond, v1 = 1 / p1;
    const pan = Math.abs(v0 - v1) < v1 * 1e-6;
    const f = pan ? 0 : (s1 * v0 - s0 * v1) / (v0 - v1); // time at the same x in both views
    const t0 = performance.now();
    const tw: { raf: number; target: { s: number; pps: number } } = { raf: 0, target: { s: s1, pps: p1 } };
    this.tween = tw;
    this.fitted = false;
    const step = () => {
      if (this.tween !== tw) return;
      const k = Math.min(1, (performance.now() - t0) / ms);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; // ease in-out cubic
      if (k >= 1) {
        this.tween = null;
        this.pxPerSecond = p1;
        this.scrollTime = s1;
        this.fitted = fitted;
      } else {
        const v = v0 * Math.pow(v1 / v0, e);
        this.pxPerSecond = 1 / v;
        this.scrollTime = pan ? s0 + (s1 - s0) * e : f - ((f - s0) * v) / v0;
        tw.raf = requestAnimationFrame(step);
      }
      this.emit("change", undefined);
    };
    tw.raf = requestAnimationFrame(step);
  }

  /** Show the range [t0, t1]. */
  showRange(t0: number, t1: number): void {
    if (!this.width) return;
    this.setView(t0, this.width / Math.max(0.01, t1 - t0));
  }

  scrollBy(dx: number): void {
    this.stopTween();
    const prev = this.scrollTime;
    this.scrollTime += dx / this.pxPerSecond;
    this.clamp();
    if (prev !== this.scrollTime) {
      this.fitted = false;
      this.emit("change", undefined);
    }
  }

  private clampScroll(scroll: number, pps: number): number {
    const max = Math.max(0, this.duration + this.tailPadding - this.width / pps);
    return Math.max(0, Math.min(max, scroll));
  }

  private clamp(): void {
    const visible = this.width / this.pxPerSecond;
    const max = Math.max(0, this.duration + this.tailPadding - visible);
    this.scrollTime = Math.max(0, Math.min(max, this.scrollTime));
  }

  /** Keep `time` visible according to {@link follow}. Returns true if the view moved. */
  followTime(time: number): boolean {
    // fitted (or easing toward fit): the whole timeline is the view, nothing to follow
    if (this.follow === "off" || !this.width || this.fitted || this.interacting || this.animating) return false;
    const visible = this.width / this.pxPerSecond;
    if (visible >= this.duration + this.tailPadding - 1e-6) return false;
    const prev = this.scrollTime;
    if (this.follow === "anchor") {
      this.followAnchorStep(time, visible);
    } else if (this.follow === "center") {
      this.scrollTime = time - visible / 2;
    } else if (time < this.scrollTime || time > this.scrollTime + visible * 0.95) {
      this.scrollTime = time - visible * 0.05;
    }
    this.clamp();
    if (prev !== this.scrollTime) {
      this.emit("change", undefined);
      return true;
    }
    return false;
  }

  /** One frame of anchor following. Safe to call several times per frame (shared viewport). */
  private followAnchorStep(time: number, visible: number): void {
    const now = performance.now();
    const gap = Math.max(0, (now - this.lastFollowWall) / 1000);
    const dt = gap > 0.1 ? 1 / 60 : gap; // first frame after a pause: don't lurch
    const advance = time - this.lastFollowTime; // song time since the previous call (NaN on first call)
    this.lastFollowWall = now;
    this.lastFollowTime = time;
    const anchorX = Math.max(0, Math.min(1, this.followAnchor)) * visible;
    const offset = time - (this.scrollTime + anchorX); // > 0: playhead is right of the anchor
    if (time < this.scrollTime || time > this.scrollTime + visible) {
      // Off screen (seek / manual scroll): snap to the anchor.
      this.scrollTime = time - anchorX;
    } else if (offset > 0) {
      // Keep pace with playback, then remove part of the remaining offset (exponential glide).
      const pace = advance > 0 && advance < 1 ? Math.min(advance, offset) : 0;
      const k = 1 - Math.exp(-dt / Math.max(0.01, this.followCatchUp));
      this.scrollTime += pace + (offset - pace) * k;
    }
  }
}
