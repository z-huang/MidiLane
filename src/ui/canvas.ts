/**
 * HiDPI canvas that tracks its CSS size. Call `resize()` when the box changes;
 * draw in CSS pixels via `ctx`.
 */
export class HiDPICanvas {
  /** Counts resizes that cleared a canvas (setting its size erases it), so a view can tell a relayout did. */
  static clears = 0;
  readonly el: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  width = 0;
  height = 0;

  constructor(className?: string) {
    this.el = document.createElement("canvas");
    if (className) this.el.className = className;
    this.ctx = this.el.getContext("2d")!;
  }

  /** Set the CSS size; returns true if it changed. */
  resize(width: number, height: number): boolean {
    const dpr = window.devicePixelRatio || 1;
    width = Math.max(0, Math.round(width));
    height = Math.max(0, Math.round(height));
    const pw = Math.round(width * dpr), ph = Math.round(height * dpr);
    const changed = this.el.width !== pw || this.el.height !== ph;
    if (changed) {
      HiDPICanvas.clears++;
      this.el.width = pw;
      this.el.height = ph;
      this.el.style.width = width + "px";
      this.el.style.height = height + "px";
    }
    this.width = width;
    this.height = height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return changed;
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }
}

/** Path a rounded rectangle (radius clamped to the box). */
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | [number, number, number, number]): void {
  const rr = typeof r === "number" ? [r, r, r, r] : r;
  const m = Math.min(w, h) / 2;
  const [tl, tr, br, bl] = rr.map((v) => Math.max(0, Math.min(v, m)));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** Small DOM helper. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string; title?: string; attrs?: Record<string, string>; style?: Partial<CSSStyleDeclaration> } = {},
  children: (Node | string | null | undefined | false)[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.title) el.title = props.title;
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) el.setAttribute(k, v);
  if (props.style) Object.assign(el.style, props.style);
  for (const c of children) if (c) el.append(c);
  return el;
}

/** Format seconds as m:ss.mmm (or m:ss). */
export function formatTime(t: number, ms = true): string {
  t = Math.max(0, t);
  if (ms) t = Math.round(t * 10) / 10; // round first, so 59.96 s reads 1:00.0, not 0:60.0
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return ms ? `${m}:${s.toFixed(1).padStart(4, "0")}` : `${m}:${Math.floor(s).toString().padStart(2, "0")}`;
}

/** Inline SVG icons (stroke = currentColor). */
export const icons = {
  play: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"/></svg>',
  rewind: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 5v14M19 5.5v13L9 12z" stroke="currentColor" stroke-width="2" fill="currentColor" stroke-linejoin="round"/></svg>',
  loop: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
  // the letters A and B: repeat from A to B
  abLoop: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><g class="ml-ab-a" stroke="currentColor"><path d="M2 18L6 6l4 12M3.4 14h5.2"/></g><g class="ml-ab-b"><path d="M14.5 6v12h3.8a3.1 3.1 0 0 0 0-6.2h-3.8H18a2.9 2.9 0 0 0 0-5.8z"/></g></svg>',
  zoomIn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/></svg>',
  zoomOut: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M8 11h6"/></svg>',
  // "1:1": jump to the normal (readable) scale, like an image viewer's actual size; the counterpart of "fit".
  // Not a magnifier with a plus: that reads as "zoom in a step", but pressing this again changes nothing.
  zoomComfort: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l2.5-2v11M16.5 9l2.5-2v11"/><path d="M12 10.5v.01M12 15.5v.01" stroke-width="2.6"/></svg>',
  // arrows out to both edges: the whole song fits the width (corner brackets read as "full screen")
  fit: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5v14M21 5v14"/><path d="M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/></svg>',
  // the playhead held between two arrows, the usual DAW sign for this (Logic Pro's Catch button)
  follow: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 3h7v3L12 9.5 8.5 6z" fill="currentColor"/><path d="M12 9.5V21"/><path d="M3 10.5l4 4-4 4M21 10.5l-4 4 4 4"/></svg>',
  metronome: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 3h5l4 18h-13z"/><path d="M12 16l5-9"/><path d="M7.2 14h9.6"/></svg>',
  sidebar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="16" height="16"><circle cx="5.5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="18.5" cy="12" r="1.8" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  download: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
};

/**
 * Animate a legend after a track was added: the new chip fades in and, if the legend wrapped onto another
 * line, its height eases from `fromHeight` instead of jumping.
 */
export function animateLegendAdd(legend: HTMLElement, trackId: string, fromHeight: number, ms: number): void {
  if (ms <= 0 || typeof legend.animate !== "function" || legend.style.display === "none") return;
  const easing = "cubic-bezier(.2,.75,.25,1)";
  legend.querySelector(`[data-track-id="${CSS.escape(trackId)}"]`)?.animate(
    [{ opacity: 0, transform: "scale(.85)" }, { opacity: 1, transform: "none" }],
    { duration: ms, easing, fill: "backwards" },
  );
  const to = legend.getBoundingClientRect().height;
  if (fromHeight > 0 && Math.abs(to - fromHeight) >= 0.5) {
    legend.animate([{ height: fromHeight + "px", overflow: "hidden", flex: "none" }, { height: to + "px", overflow: "hidden", flex: "none" }], { duration: ms, easing });
  }
}
