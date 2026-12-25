import type { Track } from "../core/player";
import { firstVisibleNote, type MidiTrackData, type Note } from "../core/midi";
import { isBlackKey, noteName } from "../core/gm";
import { BaseView, type BaseViewOptions } from "./view";
import { HiDPICanvas, animateLegendAdd, h, roundRect } from "./canvas";
import { computeGrid, type GridSpec } from "./grid";
import type { Viewport } from "./viewport";
import { alpha, fontPx, mix, type TrackColor } from "./theme";
import { keyButton } from "./trackheader";

export interface FallingNotesViewOptions extends BaseViewOptions {
  /** Which MIDI tracks to show: ids, or a predicate. Default: all MIDI tracks. */
  tracks?: string[] | ((track: MidiTrackData) => boolean);
  /** Note coloring. Default "track". A function gets the note and its track. */
  colorBy?: "track" | "velocity" | "pitch" | ((note: Note, track: MidiTrackData) => string);
  /** Opacity follows velocity. Default false. */
  velocityOpacity?: boolean;
  /** Total height (note area + keyboard) in px. Default 440. */
  height?: number;
  /** Keyboard height in px. Default "auto" (from the white-key width, 56–130 px). */
  keyboardHeight?: number | "auto";
  /** Seconds of music visible above the keyboard (fall time). Default 3. */
  lookahead?: number;
  /**
   * Visible keys. "auto" = the notes' range widened to whole octaves (C to C, at least 3 octaves);
   * "full" = the 88 piano keys (A0–C8); or `[lo, hi]` MIDI note numbers. Default "auto".
   */
  keyRange?: "auto" | "full" | [number, number];
  /** Which keys get labels. Default "c". */
  keyLabels?: "c" | "none";
  /** Octave number of middle C (60). Default 4 → C4. */
  middleCOctave?: number;
  /** Highlight keys of sounding notes. Default true. */
  highlightActive?: boolean;
  /** Glow on the keyboard edge where notes land. Default true. */
  hitGlow?: boolean;
  /** Click a key to hear it (on touch: tap, so swiping over the keys still scrolls the page). Default true. */
  previewOnKeyClick?: boolean;
  /**
   * Touch: let one finger drag on the note area scrub through the song (the page then can't be scrolled by
   * swiping over it; good for full-screen / app layouts). Default false: one finger scrolls the page, two
   * fingers scrub. Pinch always changes the fall speed. Needs `touchGestures` (default true).
   */
  oneFingerScrub?: boolean;
  /** Show the track legend (mute by click, solo by alt-click). Default: auto (≥2 tracks). */
  showLegend?: boolean | "auto";
  /** Fade notes of muted tracks. Default true. */
  dimInaudible?: boolean;
  /** Note corner radius. Default 4. */
  noteRadius?: number;
  /** Outline notes. Default true. */
  noteOutline?: boolean;
  /** Drop drum tracks. Default false. */
  hideDrums?: boolean;
}

/** Lowest / highest pitches of the 88-key piano. */
const PIANO_LO = 21, PIANO_HI = 108;

/**
 * Falling-notes view (Synthesia style): a horizontal keyboard at the bottom, notes fall from the
 * top and hit the keys as they sound. Time runs vertically; it does not use the shared viewport's
 * zoom (use `lookahead` / {@link FallingNotesView.zoom} instead).
 *
 * Wheel scrubs through the song; ctrl/⌘ + wheel changes the fall speed. Touch: two-finger vertical drag
 * scrubs, pinch changes the fall speed (see `oneFingerScrub`).
 */
export class FallingNotesView extends BaseView {
  declare protected opts: FallingNotesViewOptions;
  private body!: HTMLElement;
  private area!: HTMLElement;
  private keysWrap!: HTMLElement;
  private bg = new HiDPICanvas();
  private notes = new HiDPICanvas();
  private keys = new HiDPICanvas();
  private keysOverlay = new HiDPICanvas();
  private legend!: HTMLElement;
  private shown: MidiTrackData[] = [];
  private lo = 48;
  private hi = 84;
  /** White-key index → pitch layout. */
  private whiteW = 10;
  private blackW = 6;
  private keyX = new Float32Array(128);
  private keyW = new Float32Array(128);
  private areaH = 0;
  private kbH = 0;
  private width = 0;
  /** A key just clicked, lit for a moment in the color of the track it sounds as. */
  private flashKey: { pitch: number; until: number; track?: MidiTrackData } | null = null;

  constructor(container: HTMLElement, options: FallingNotesViewOptions) {
    super(container, options);
    this.root.classList.add("ml-fall");
    this.build();
    this.subs.push(this.player.on("mixer", () => this.renderLegend()));
    if (this.player.tracks.length) this.onLoad();
  }

  private get lookahead(): number {
    return Math.max(0.25, this.opts.lookahead ?? 3);
  }

  private build() {
    this.area = h("div", { class: "ml-fall-area" }, [this.bg.el, this.notes.el]);
    this.keysWrap = h("div", { class: "ml-fall-keys" }, [this.keys.el, this.keysOverlay.el]);
    this.body = h("div", { class: "ml-fall-body", style: { height: (this.opts.height ?? 440) + "px" } }, [this.area, this.keysWrap]);
    this.legend = h("div", { class: "ml-legend" });
    this.root.append(this.body, this.legend);

    if ((this.opts.wheelZoom ?? "modifier") !== "off") {
      let wheelScrub: ReturnType<typeof setTimeout> | 0 = 0;
      this.subs.push(() => {
        if (wheelScrub) this.player.endScrub();
        clearTimeout(wheelScrub);
      });
      this.area.addEventListener("wheel", (ev) => {
        const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
        if (ev.ctrlKey || ev.metaKey || this.opts.wheelZoom === "always") {
          ev.preventDefault();
          this.zoom(Math.exp(-dy * 0.0025));
          return;
        }
        if (Math.abs(dy) <= Math.abs(ev.deltaX) || !this.player.duration) return;
        ev.preventDefault();
        // hold playback while the wheel keeps turning (no restart per tick); resume shortly after it stops
        if (!wheelScrub) this.player.beginScrub();
        clearTimeout(wheelScrub);
        wheelScrub = setTimeout(() => {
          wheelScrub = 0;
          this.player.endScrub();
        }, 200);
        // wheel down = notes move down = time advances
        this.player.seek(this.player.currentTime + (dy / Math.max(1, this.areaH)) * this.lookahead);
      }, { passive: false });
    }
    if (this.opts.touchGestures !== false) this.bindAreaTouch();
    this.onPress(this.keysWrap, (ev) => {
      if (this.opts.previewOnKeyClick === false) return;
      const r = this.keysWrap.getBoundingClientRect();
      const pitch = this.hitKey(ev.clientX - r.left, ev.clientY - r.top);
      if (pitch < 0) return;
      const track = this.shown[0];
      void this.player.previewNote(pitch, track?.id);
      this.flashKey = { pitch, until: performance.now() + 250, track };
      this.drawFrame(this.player.currentTime);
      setTimeout(() => this.drawFrame(this.player.currentTime), 260);
    });
  }

  /**
   * Touch on the note area. Default: one finger scrolls the page as usual; two fingers drag vertically to scrub
   * (notes follow the fingers) and pinch to change the fall speed. `oneFingerScrub`: one finger scrubs too.
   * Touch events (not pointer events) so a two-finger gesture can be claimed with preventDefault on iOS too.
   */
  private bindAreaTouch(): void {
    const area = this.area;
    const need = this.opts.oneFingerScrub ? 1 : 2;
    area.style.touchAction = need === 1 ? "none" : "pan-y";
    type G = { y: number; dist: number };
    let last: G | null = null;
    const state = (ts: TouchList): G | null => {
      if (ts.length < need) return null;
      if (ts.length === 1) return { y: ts[0].clientY, dist: 0 };
      const [a, b] = [ts[0], ts[1]];
      return { y: (a.clientY + b.clientY) / 2, dist: Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) };
    };
    let scrubbing = false;
    const scrubEnd = () => {
      if (!scrubbing) return;
      scrubbing = false;
      this.player.endScrub();
    };
    this.subs.push(scrubEnd);
    const reset = (ev: TouchEvent) => {
      last = state(ev.touches);
      if (!last) scrubEnd();
    };
    area.addEventListener("touchstart", reset, { passive: true });
    area.addEventListener("touchend", reset, { passive: true });
    area.addEventListener("touchcancel", reset, { passive: true });
    area.addEventListener(
      "touchmove",
      (ev) => {
        const s = state(ev.touches);
        // not our gesture, or the browser is already scrolling the page with it
        if (!s || !last || !ev.cancelable || (s.dist > 0) !== (last.dist > 0)) {
          last = s;
          return;
        }
        ev.preventDefault();
        if (!scrubbing) {
          scrubbing = true;
          this.player.beginScrub();
        }
        if (s.dist && last.dist) this.zoom(s.dist / last.dist);
        const dy = s.y - last.y; // fingers down = notes move down = time advances
        if (dy && this.player.duration) this.player.seek(Math.max(0, this.player.currentTime + (dy / Math.max(1, this.areaH)) * this.lookahead));
        last = s;
      },
      { passive: false },
    );
  }

  /** Multiply the fall speed (`factor` > 1 = notes zoomed in / fewer seconds visible). */
  zoom(factor: number): void {
    this.opts.lookahead = Math.max(0.5, Math.min(30, this.lookahead / factor));
    this.invalidate();
  }

  /** Change which tracks are shown (ids or predicate). */
  setTracks(tracks: FallingNotesViewOptions["tracks"]): void {
    this.update({ tracks });
  }

  /** Update options at runtime (shallow merge) and redraw. */
  update(patch: Partial<FallingNotesViewOptions>): void {
    Object.assign(this.opts, patch);
    if (patch.height !== undefined) this.body.style.height = patch.height + "px";
    this.rebuild();
    this.relayout();
  }

  protected onTrackAdded(track: Track): void {
    const from = this.legend.style.display === "none" ? 0 : this.legend.getBoundingClientRect().height;
    super.onTrackAdded(track);
    animateLegendAdd(this.legend, track.id, from, this.opts.trackAnimation ?? 320);
  }

  protected onTrackRemoved(track: Track): void {
    const from = this.legend.style.display === "none" ? 0 : this.legend.getBoundingClientRect().height;
    super.onTrackRemoved(track);
    animateLegendAdd(this.legend, track.id, from, this.opts.trackAnimation ?? 320); // eases the legend's height
  }

  protected onNotes(trackId: string, notes: Note[]): void {
    const t = this.shown.find((tr) => tr.id === trackId);
    if (t && !t.isDrum && (this.opts.keyRange ?? "auto") === "auto" && notes.some((n) => n.pitch < this.lo || n.pitch > this.hi)) {
      this.computeRange();
      this.relayout();
      return;
    }
    this.invalidate();
  }

  protected rebuild(): void {
    const sel = this.opts.tracks;
    let midi = this.player.tracks.filter((t): t is MidiTrackData & Track => t.kind === "midi");
    if (this.opts.hideDrums) midi = midi.filter((t) => !t.isDrum);
    this.shown = !sel ? midi : Array.isArray(sel) ? midi.filter((t) => sel.includes(t.id)) : midi.filter(sel);
    this.computeRange();
    this.renderLegend();
  }

  private computeRange() {
    const kr = this.opts.keyRange ?? "auto";
    let lo: number, hi: number;
    if (kr === "full") [lo, hi] = [PIANO_LO, PIANO_HI];
    else if (Array.isArray(kr)) [lo, hi] = kr;
    else {
      lo = 127;
      hi = 0;
      for (const t of this.shown) {
        if (!t.notes.length || t.isDrum) continue;
        lo = Math.min(lo, t.pitchRange[0]);
        hi = Math.max(hi, t.pitchRange[1]);
      }
      if (lo > hi) [lo, hi] = [48, 84];
      lo = Math.floor(lo / 12) * 12;
      hi = Math.ceil((hi + 1) / 12) * 12;
      // widen to 3 octaves, alternating up / down
      for (let up = true; hi - lo < 36; up = !up) {
        if ((up && hi <= 115) || lo < 12) hi += 12;
        else lo -= 12;
      }
    }
    // the edge keys must be white so the keyboard starts / ends cleanly
    lo = Math.max(0, Math.min(127, lo));
    hi = Math.max(lo, Math.min(127, hi));
    if (isBlackKey(lo)) lo--;
    if (isBlackKey(hi)) hi++;
    this.lo = lo;
    this.hi = hi;
  }

  private renderLegend() {
    const show = this.opts.showLegend ?? "auto";
    const visible = show === true || (show === "auto" && this.shown.length > 1);
    this.legend.style.display = visible ? "" : "none";
    if (!visible) return;
    // re-rendered on every mixer change: keep keyboard focus on the same chip
    const focused = this.legend.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const refocus = focused && { id: focused.closest<HTMLElement>(".ml-chip")?.dataset.trackId, dot: focused.tagName === "I" };
    this.legend.replaceChildren(
      ...this.shown.map((t) => {
        const c = this.colorOf(t);
        const m = this.player.getMixer(t.id);
        const chip = h("div", {
          class: "ml-chip" + (this.player.isAudible(t.id) ? "" : " ml-off") + (m.solo ? " ml-soloed" : ""),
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
    const w = (this.width = this.root.clientWidth);
    this.ownContentWidth = w;
    const total = this.body.clientHeight;
    let whites = 0;
    for (let p = this.lo; p <= this.hi; p++) if (!isBlackKey(p)) whites++;
    this.whiteW = w / Math.max(1, whites);
    this.blackW = this.whiteW * 0.62;
    const kh = this.opts.keyboardHeight ?? "auto";
    this.kbH = Math.round(Math.min(total * 0.4, kh === "auto" ? Math.max(56, Math.min(130, this.whiteW * 5)) : kh));
    this.areaH = Math.max(0, total - this.kbH);
    let wi = 0;
    for (let p = this.lo; p <= this.hi; p++) {
      if (isBlackKey(p)) {
        this.keyX[p] = wi * this.whiteW - this.blackW / 2;
        this.keyW[p] = this.blackW;
      } else {
        this.keyX[p] = wi * this.whiteW;
        this.keyW[p] = this.whiteW;
        wi++;
      }
    }
    this.area.style.height = this.areaH + "px";
    this.keysWrap.style.height = this.kbH + "px";
    this.bg.resize(w, this.areaH);
    this.notes.resize(w, this.areaH);
    this.keys.resize(w, this.kbH);
    this.keysOverlay.resize(w, this.kbH);
  }

  /** Pitch under a point on the keyboard (-1 if none). Black keys win on the upper part. */
  private hitKey(x: number, y: number): number {
    if (y < this.kbH * 0.62) {
      for (let p = this.lo; p <= this.hi; p++) if (isBlackKey(p) && x >= this.keyX[p] && x < this.keyX[p] + this.blackW) return p;
    }
    for (let p = this.lo; p <= this.hi; p++) if (!isBlackKey(p) && x >= this.keyX[p] && x < this.keyX[p] + this.whiteW) return p;
    return -1;
  }

  protected draw(): void {
    const theme = this.theme;
    const { ctx, width, height } = this.bg;
    ctx.fillStyle = theme.lane;
    ctx.fillRect(0, 0, width, height);
    // black-key columns + octave / F separators, like the piano roll's rows turned upright
    for (let p = this.lo; p <= this.hi; p++) {
      if (isBlackKey(p)) {
        ctx.fillStyle = theme.laneAlt;
        ctx.fillRect(this.keyX[p], 0, this.blackW, height);
      } else if (p % 12 === 0 || p % 12 === 5) {
        ctx.fillStyle = p % 12 === 0 ? theme.gridBar : theme.gridBeat;
        ctx.fillRect(Math.round(this.keyX[p]) - 0.5, 0, 1, height);
      }
    }
    this.drawKeys();
  }

  private noteColor(n: Note, t: MidiTrackData, c: TrackColor): string {
    const cb = this.opts.colorBy ?? "track";
    if (typeof cb === "function") return cb(n, t);
    if (cb === "velocity") return `hsl(${220 - (n.velocity / 127) * 200}, 75%, ${45 + (n.velocity / 127) * 20}%)`;
    if (cb === "pitch") return `hsl(${(n.pitch % 12) * 30}, 65%, 65%)`;
    return c.light;
  }

  /** Grid lines between `time` (bottom) and `time + lookahead` (top); `x` = px above the keyboard. */
  private gridAt(time: number, pps: number): GridSpec {
    const vp = {
      scrollTime: time,
      pxPerSecond: pps,
      width: this.areaH,
      xToTime: (x: number) => time + x / pps,
      timeToX: (t: number) => (t - time) * pps,
    } as unknown as Viewport;
    return computeGrid(vp, this.player.tempoMap, this.unit, this.opts.gridSubdivision ?? 4, 44, this.player.beatGrid, this.areaH);
  }

  protected drawFrame(time: number): void {
    if (!this.width) return;
    const theme = this.theme;
    const { ctx, width, height } = this.notes;
    ctx.clearRect(0, 0, width, height);
    const pps = height / this.lookahead;
    const yOf = (t: number) => height - (t - time) * pps;

    if (this.opts.showGrid !== false && height > 0) {
      const detail = this.opts.gridDetail ?? "sub";
      const max = detail === "bar" ? 0 : detail === "beat" ? 1 : 2;
      const colors = [theme.gridBar, theme.gridBeat, theme.gridSub];
      for (const l of this.gridAt(time, pps).lines) {
        if (l.level > max) continue;
        ctx.fillStyle = colors[l.level];
        ctx.fillRect(0, Math.round(height - l.x) - 0.5, width, 1);
        if (l.label && this.opts.showRuler !== false) {
          ctx.fillStyle = theme.rulerText;
          ctx.font = `${fontPx(theme, "sm")}px ${theme.font}`;
          ctx.textBaseline = "bottom";
          ctx.textAlign = "left";
          ctx.fillText(l.label, 4, Math.round(height - l.x) - 2);
        }
      }
    }

    const loop = this.shownLoop;
    if (loop) {
      const bottom = Math.min(height, yOf(loop.start)), top = Math.max(0, yOf(loop.end ?? loop.start));
      ctx.fillStyle = alpha(theme.accent, 0.09);
      if (bottom > top) ctx.fillRect(0, top, width, bottom - top);
      ctx.fillStyle = alpha(theme.accent, 0.6);
      for (const t of loop.end === null ? [loop.start] : [loop.start, loop.end]) ctx.fillRect(0, Math.round(yOf(t)) - 1, width, 2);
    }

    const t0 = time, t1 = time + this.lookahead;
    const active = new Map<number, string>();
    const showActive = (this.opts.highlightActive ?? true) && (this.player.playing || time > 0);
    const outline = this.opts.noteOutline ?? true;
    const velOp = this.opts.velocityOpacity ?? false;
    const radius = this.opts.noteRadius ?? 4;
    // white-key notes first so black-key notes sit on top where they overlap
    for (const pass of [false, true]) {
      for (const t of this.shown) {
        const c = this.colorOf(t);
        const audible = this.player.isAudible(t.id);
        const base = !audible && (this.opts.dimInaudible ?? true) ? theme.mutedOpacity : 1;
        const notes = t.notes;
        for (let i = firstVisibleNote(notes, t0, t.maxNoteLength); i < notes.length; i++) {
          const n = notes[i];
          if (n.start > t1) break;
          if (n.end < t0 || n.pitch < this.lo || n.pitch > this.hi || isBlackKey(n.pitch) !== pass) continue;
          const color = this.noteColor(n, t, c);
          const sounding = n.start <= time && n.end > time;
          if (sounding && audible && showActive) active.set(n.pitch, color);
          const kx = this.keyX[n.pitch], kw = this.keyW[n.pitch];
          const inset = pass ? 0.5 : Math.max(1, kw * 0.08);
          const x = kx + inset, w = kw - inset * 2;
          const top = yOf(n.end), bottom = yOf(n.start);
          const hgt = Math.max(3, bottom - top);
          const ap = this.appear(n);
          ctx.globalAlpha = base * (velOp ? 0.3 + 0.7 * (n.velocity / 127) : 1) * (ap < 1 ? 0.2 + 0.8 * ap : 1);
          ctx.fillStyle = sounding && showActive && audible ? mix(color, "#ffffff", 0.35) : ap < 1 ? mix(mix(color, "#ffffff", 0.75), color, ap) : color;
          roundRect(ctx, x, bottom - hgt, w, hgt, Math.min(radius, w / 2, hgt / 2));
          ctx.fill();
          if (outline && w >= 5) {
            ctx.strokeStyle = alpha("#000000", 0.4);
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
    }
    ctx.globalAlpha = 1;

    if ((this.opts.hitGlow ?? true) && active.size) {
      for (const [p, color] of active) {
        const cx = this.keyX[p] + this.keyW[p] / 2;
        const r = Math.max(this.whiteW * 1.6, 18);
        const g = ctx.createRadialGradient(cx, height, 0, cx, height, r);
        g.addColorStop(0, alpha(mix(color, "#ffffff", 0.4), 0.75));
        g.addColorStop(1, alpha(color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, height - r, r * 2, r);
      }
    }
    // hit line
    ctx.fillStyle = alpha(theme.playhead, 0.55);
    ctx.fillRect(0, height - 2, width, 2);

    const fk = this.flashKey;
    if (fk && performance.now() < fk.until) active.set(fk.pitch, fk.track ? this.colorOf(fk.track).light : theme.keyActive);
    this.drawKeys(active);
  }

  private drawKeys(active?: Map<number, string>) {
    const target = active ? this.keysOverlay : this.keys;
    const { ctx, width, height } = target;
    ctx.clearRect(0, 0, width, height);
    if (active && active.size === 0) return;
    const theme = this.theme;
    const blackH = Math.round(height * 0.62);
    if (!active) {
      ctx.fillStyle = theme.keyWhite;
      ctx.fillRect(0, 0, width, height);
    }
    for (let p = this.lo; p <= this.hi; p++) {
      if (isBlackKey(p)) continue;
      const x = this.keyX[p];
      if (active) {
        const act = active.get(p);
        if (!act) continue;
        ctx.fillStyle = alpha(act, 0.85);
        ctx.fillRect(x, 0, this.whiteW, height);
        continue;
      }
      const g = ctx.createLinearGradient(0, 0, 0, height);
      g.addColorStop(0, "rgba(0,0,0,0.14)");
      g.addColorStop(0.12, "rgba(0,0,0,0)");
      g.addColorStop(0.92, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0.12)");
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, this.whiteW, height);
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.fillRect(Math.round(x + this.whiteW) - 0.5, 0, 1, height);
    }
    for (let p = this.lo; p <= this.hi; p++) {
      if (!isBlackKey(p)) continue;
      const act = active?.get(p);
      if (active && !act && !active.has(p - 1) && !active.has(p + 1)) continue;
      const x = this.keyX[p];
      ctx.fillStyle = theme.keyBlack;
      roundRect(ctx, x, 0, this.blackW, blackH, [0, 0, 3, 3]);
      ctx.fill();
      if (act) {
        ctx.fillStyle = alpha(act, 0.85);
        roundRect(ctx, x, 0, this.blackW, blackH, [0, 0, 3, 3]);
        ctx.fill();
      } else if (this.blackW >= 5) {
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(x + 1, blackH - Math.max(2, blackH * 0.1), this.blackW - 2, Math.max(1, blackH * 0.06));
      }
    }
    if (active) return;
    ctx.fillStyle = theme.border;
    ctx.fillRect(0, 0, width, 1);
    if ((this.opts.keyLabels ?? "c") === "c" && this.whiteW >= 9) {
      const ml = this.opts.middleCOctave ?? 4;
      ctx.font = `${Math.max(8, Math.min(12, this.whiteW * 0.55))}px ${theme.font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = mix(theme.keyWhite, theme.keyBlack, 0.7);
      for (let p = this.lo; p <= this.hi; p++) {
        if (p % 12 !== 0) continue;
        ctx.fillText(noteName(p, ml), this.keyX[p] + this.whiteW / 2, height - 4);
      }
    }
  }
}
