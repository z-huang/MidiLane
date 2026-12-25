import type { TempoMap } from "../core/tempo";
import type { BeatGrid } from "../core/beatgrid";
import { alpha, fontPx, type Theme } from "./theme";
import type { Viewport } from "./viewport";
import { formatTime } from "./canvas";

/**
 * Ruler / grid unit.
 * - `"bars"`: bars/beats from the MIDI tempo map.
 * - `"beats"`: the user-supplied beat/downbeat times (`beatGrid`).
 * - `"seconds"`: clock time.
 * - `"auto"` (default): follows the player's `beatSource` (`"beats"` → beat grid, `"midi"` → tempo map); seconds
 *   when that source has no data.
 */
export type TimeUnit = "bars" | "beats" | "seconds" | "auto";

/** Finest grid level drawn in the lane background: bars only, + beats, + subdivisions (default). */
export type GridDetail = "bar" | "beat" | "sub";

export interface GridSpec {
  /** x positions by level: 0 bar, 1 beat, 2 subdivision. */
  lines: { x: number; level: 0 | 1 | 2; label?: string }[];
}

const SECOND_STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/**
 * Compute grid lines for the visible range.
 * @param subdivision Max lines per beat (e.g. 4 → 16ths). Density adapts to zoom.
 */
export function computeGrid(vp: Viewport, tempo: TempoMap, unit: "bars" | "beats" | "seconds", subdivision = 4, minLabelPx = 44, beatGrid?: BeatGrid | null, width = vp.width): GridSpec {
  const t0 = vp.scrollTime, t1 = vp.xToTime(width);
  const lines: GridSpec["lines"] = [];
  if (unit === "beats" && beatGrid) {
    for (const l of beatGrid.lines(t0, t1, vp.pxPerSecond, subdivision, minLabelPx)) lines.push({ x: vp.timeToX(l.time), level: l.level, label: l.label });
    return { lines };
  }
  if (unit === "seconds") {
    const step = SECOND_STEPS.find((s) => s * vp.pxPerSecond >= minLabelPx * 1.3) ?? 600;
    const minor = step / (step >= 1 && step % 5 === 0 ? 5 : 4);
    const start = Math.floor(t0 / minor) * minor;
    for (let t = start; t <= t1 + minor; t += minor) {
      const isMajor = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      lines.push({
        x: vp.timeToX(t),
        level: isMajor ? 0 : minor * vp.pxPerSecond >= 10 ? 1 : 2,
        label: isMajor ? formatSec(t, step) : undefined,
      });
    }
    return { lines };
  }
  const secPerBar = tempo.secondsPerBarAt((t0 + t1) / 2);
  const pxPerBar = secPerBar * vp.pxPerSecond;
  let barStep = 1;
  while (pxPerBar * barStep < 14) barStep *= 2;
  let labelStep = barStep;
  while (pxPerBar * labelStep < minLabelPx) labelStep *= 2;
  const beatsPerBar = tempo.timeSignatureAtTick(tempo.timeToTick(t0)).numerator;
  const pxPerBeat = pxPerBar / beatsPerBar;
  const showBeats = barStep === 1 && pxPerBeat >= 8;
  let sub = 1;
  for (const s of [subdivision, 4, 2]) if (s > 1 && s <= subdivision && pxPerBeat / s >= 7) { sub = s; break; }
  const grid = tempo.gridLines(t0, t1, showBeats ? sub : 0, barStep, showBeats);
  for (const g of grid) {
    lines.push({
      x: vp.timeToX(g.time),
      level: g.level,
      label: g.level === 0 && (g.bar - 1) % labelStep === 0 ? String(g.bar) : undefined,
    });
  }
  return { lines };
}

function formatSec(t: number, step: number): string {
  if (step < 1) return t.toFixed(step < 0.1 ? 2 : 1) + "s";
  if (t < 60 && step < 60) return Math.round(t) + "s";
  return formatTime(t, false);
}

/** Draw vertical grid lines in a canvas of the given height. */
export function drawGrid(ctx: CanvasRenderingContext2D, grid: GridSpec, theme: Theme, y0: number, y1: number, detail: GridDetail = "sub"): void {
  const colors = [theme.gridBar, theme.gridBeat, theme.gridSub];
  const maxLevel = detail === "bar" ? 0 : detail === "beat" ? 1 : 2;
  for (let level = maxLevel; level >= 0; level--) {
    ctx.beginPath();
    for (const l of grid.lines) {
      if (l.level !== level) continue;
      const x = Math.round(l.x) + 0.5;
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
    }
    ctx.strokeStyle = colors[level];
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/** Shade an A–B loop from `x0` to `x1` on a lane / note grid; with `x1` null only its start is marked. */
export function drawLoopRange(ctx: CanvasRenderingContext2D, x0: number, x1: number | null, theme: Theme, width: number, height: number): void {
  if (x1 !== null) {
    const a = Math.max(0, x0), b = Math.min(width, x1);
    if (b > a) {
      ctx.fillStyle = alpha(theme.accent, 0.09);
      ctx.fillRect(a, 0, b - a, height);
    }
  }
  ctx.fillStyle = alpha(theme.accent, 0.5);
  for (const x of x1 === null ? [x0] : [x0, x1]) if (x >= -1 && x <= width) ctx.fillRect(Math.round(x), 0, 1, height);
}

/** Draw a ruler (labels + ticks) into a canvas. */
export function drawRuler(ctx: CanvasRenderingContext2D, grid: GridSpec, theme: Theme, width: number, height: number): void {
  ctx.fillStyle = theme.panel;
  ctx.fillRect(0, 0, width, height);
  ctx.font = `${fontPx(theme, "lg")}px ${theme.font}`;
  ctx.textBaseline = "middle";
  for (const l of grid.lines) {
    const x = Math.round(l.x) + 0.5;
    if (x < -40 || x > width + 1) continue;
    if (l.level === 0) {
      ctx.strokeStyle = theme.gridBar;
      ctx.beginPath();
      ctx.moveTo(x, l.label ? 4 : height * 0.55);
      ctx.lineTo(x, height);
      ctx.stroke();
      if (l.label) {
        ctx.fillStyle = theme.rulerText;
        ctx.fillText(l.label, x + 6, height / 2);
      }
    } else if (l.level === 1) {
      ctx.strokeStyle = theme.gridBeat;
      ctx.beginPath();
      ctx.moveTo(x, height * 0.72);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
  }
  ctx.fillStyle = theme.border;
  ctx.fillRect(0, height - 1, width, 1);
}
