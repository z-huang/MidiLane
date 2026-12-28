// Interactive options explorer: every control maps to a MidiLane option. Most changes are applied
// live via update APIs; layout / transport changes remount the widget on the same Player (no reload).
import { createMidiLane, DEFAULT_TRANSPORT_ITEMS, Player, type LayoutName, type MidiLane, type ThemeInput, type Track } from "../src/index";
import { highlight } from "./highlight";
import { setupDialog } from "./shared";

type Scope = "root" | "transport" | "tracks" | "pianoRoll" | "waveform" | "falling";
type Value = string | number | boolean;
interface Ctl {
  key: string;
  label: string;
  scope: Scope;
  def: Value;
  /** select options (value → label) */
  options?: Record<string, string>;
  range?: [min: number, max: number, step: number];
  hint?: string;
  /** toggle chips (multi-select); the value is a comma-joined list in this order, or "default" */
  chips?: readonly string[];
  /** structural: needs a remount */
  remount?: boolean;
  /** at its default value, leave the option unset so the library picks automatically */
  autoAtDefault?: boolean;
  /** layouts where the option has an effect (greyed out in the others); default: all */
  layouts?: LayoutName[];
}

const NOT_FALLING: LayoutName[] = ["tracks", "pianoroll", "tracks+pianoroll"];
/** Transport items the "falling" layout leaves out (they act on the horizontal viewport). */
const FALLING_HIDDEN_ITEMS = new Set(["follow", "zoomIn", "zoomOut", "fit", "zoomComfort", "zoomToggle", "sidebar"]);

/** All built-in transport items, in the order the playground lays them out. */
const TRANSPORT_ITEMS = ["play", "rewind", "stop", "time", "position", "tempo", "title", "status", "spacer", "loop", "abLoop", "metronome", "follow", "zoomIn", "zoomOut", "fit", "zoomComfort", "zoomToggle", "download", "sidebar"] as const;

const GROUPS: { title: string; scope: Scope | "general"; layouts?: LayoutName[]; ctls: Ctl[] }[] = [
  {
    title: "General",
    scope: "general",
    ctls: [
      { key: "layout", label: "layout", scope: "root", def: "tracks", remount: true, options: { tracks: "tracks", pianoroll: "pianoroll", "tracks+pianoroll": "tracks+pianoroll", falling: "falling" } },
      { key: "transport", label: "transport", scope: "root", def: true, remount: true },
      { key: "sidebar", label: "sidebar", scope: "root", def: "auto", options: { auto: "auto", true: "true", false: "false" }, autoAtDefault: true, hint: "track sidebar; auto: on, off in pianoroll", layouts: NOT_FALLING },
      { key: "sidebarEdgeHandle", label: "sidebarEdgeHandle", scope: "root", def: true, remount: true, hint: "hidden sidebar: drag it out from the left edge", layouts: NOT_FALLING },
      { key: "timeUnit", label: "timeUnit", scope: "root", def: "auto", options: { auto: "auto", bars: "bars", seconds: "seconds" } },
      { key: "showRuler", label: "showRuler", scope: "root", def: true },
      { key: "showGrid", label: "showGrid", scope: "root", def: true },
      { key: "gridDetail", label: "gridDetail", scope: "root", def: "sub", options: { bar: "bar", beat: "beat", sub: "sub" } },
      { key: "gridSubdivision", label: "gridSubdivision", scope: "root", def: 4, range: [1, 8, 1], hint: "max grid lines per beat" },
      { key: "follow", label: "follow", scope: "root", def: "anchor", options: { anchor: "anchor", page: "page", center: "center", off: "off" }, layouts: NOT_FALLING },
      { key: "followAnchor", label: "followAnchor", scope: "root", def: 0.25, range: [0, 1, 0.05], hint: "follow: anchor", layouts: NOT_FALLING },
      { key: "followCatchUp", label: "followCatchUp", scope: "root", def: 1, range: [0.05, 3, 0.05], hint: "follow: anchor", layouts: NOT_FALLING },
      { key: "loop", label: "loop", scope: "root", def: false },
      { key: "wheelZoom", label: "wheelZoom", scope: "root", def: "modifier", options: { modifier: "modifier", always: "always", off: "off" } },
      { key: "touchGestures", label: "touchGestures", scope: "root", def: true, remount: true, hint: "touch: drag pans, pinch zooms, tap seeks" },
      { key: "colorPicker", label: "colorPicker", scope: "root", def: true },
    ],
  },
  {
    title: "Transport",
    scope: "transport",
    ctls: [
      { key: "items", label: "items", scope: "transport", def: "default", remount: true, chips: TRANSPORT_ITEMS, hint: "click to toggle; shown in this order" },
      { key: "position", label: "position", scope: "transport", def: "corner", remount: true, options: { corner: "corner", top: "top" }, hint: "corner falls back to top without ruler / headers", layouts: ["tracks", "tracks+pianoroll"] },
      { key: "tempoSource", label: "tempoSource", scope: "transport", def: "auto", remount: true, options: { auto: "auto", midi: "midi", beats: "beats" }, hint: "\"tempo\" item" },
    ],
  },
  {
    title: "Tracks view",
    scope: "tracks",
    layouts: ["tracks", "tracks+pianoroll"],
    ctls: [
      { key: "headerWidth", label: "headerWidth", scope: "tracks", def: 260, range: [0, 480, 10], hint: "0 hides headers" },
      { key: "maxHeaderFraction", label: "maxHeaderFraction", scope: "tracks", def: 0.4, range: [0.2, 1, 0.05], hint: "header ≤ this share of the width (phones); 1 = no cap" },
      { key: "resizableHeader", label: "resizableHeader", scope: "tracks", def: true, hint: "drag the header edge; double-click resets" },
      { key: "minHeaderWidth", label: "minHeaderWidth", scope: "tracks", def: 120, range: [40, 300, 10], hint: "resizableHeader" },
      { key: "narrowHeaderWidth", label: "narrowHeaderWidth", scope: "tracks", def: 210, range: [0, 400, 10], hint: "narrower: hide volume + pan" },
      { key: "maxHeaderWidth", label: "maxHeaderWidth", scope: "tracks", def: 480, range: [200, 800, 10], hint: "resizableHeader" },
      { key: "laneHeight", label: "laneHeight", scope: "tracks", def: 72, range: [16, 160, 2], hint: "header: <64 no mixer, <40 one line, <28 name only" },
      { key: "pinnedTracks", label: "pinnedTracks", scope: "tracks", def: "none", options: { none: "none", first: "midi-0", two: "midi-1, midi-3", drums: "drums", audio: "audio tracks" }, hint: "stay at the top while the others scroll; few tracks: raise laneHeight to see it" },
      { key: "showMixer", label: "showMixer", scope: "tracks", def: true },
      { key: "showMuteSolo", label: "showMuteSolo", scope: "tracks", def: true },
      { key: "meter", label: "meter", scope: "tracks", def: "false", options: { false: "false", fader: "fader", strip: "strip" }, hint: "level meter per track: in the fader / a strip at the right edge" },
      { key: "faderTooltip", label: "faderTooltip", scope: "tracks", def: false, hint: "dB bubble over the knob (knob / meter: fader)" },
      { key: "faderFill", label: "faderFill", scope: "tracks", def: false, hint: "fill up to the knob; not with meter: fader" },
      { key: "stripColor", label: "stripColor", scope: "tracks", def: "base", options: { base: "base", light: "light" }, hint: "strip / pan arc shade; light = note color" },
      { key: "clipMode", label: "clipMode", scope: "tracks", def: "none", options: { segments: "segments", single: "single", full: "full", none: "none" } },
      { key: "clipGapBars", label: "clipGapBars", scope: "tracks", def: 2, range: [0.5, 8, 0.5], hint: "clipMode: segments" },
      { key: "snapClipsToBars", label: "snapClipsToBars", scope: "tracks", def: true },
      { key: "clipHeaderHeight", label: "clipHeaderHeight", scope: "tracks", def: 22, range: [0, 32, 1], hint: "0 hides the title bar" },
      { key: "clipLabel", label: "clipLabel", scope: "tracks", def: "name", options: { name: "track name", none: "(empty)", index: "i / n" } },
      { key: "pitchRange", label: "pitchRange", scope: "tracks", def: "fit", options: { fit: "fit", piano: "[21, 108]" } },
      { key: "minPitchSpan", label: "minPitchSpan", scope: "tracks", def: 12, range: [1, 48, 1], hint: "pitchRange: fit" },
      { key: "maxNoteHeight", label: "maxNoteHeight", scope: "tracks", def: 5, range: [1, 16, 1] },
      { key: "velocityOpacity", label: "velocityOpacity", scope: "tracks", def: false },
      { key: "drumStyle", label: "drumStyle", scope: "tracks", def: "dots", options: { dots: "dots", bars: "bars" } },
      { key: "style", label: "waveform.style", scope: "waveform", def: "mirror", options: { mirror: "mirror", bars: "bars", line: "line" }, hint: "audio tracks" },
      { key: "symmetric", label: "waveform.symmetric", scope: "waveform", def: "auto", options: { auto: "auto", true: "true", false: "false" }, autoAtDefault: true, hint: "auto: on for bars, off otherwise" },
      { key: "normalize", label: "waveform.normalize", scope: "waveform", def: "true", options: { true: "true", track: "track", false: "false" }, hint: "true: one scale for all audio tracks" },
      { key: "gain", label: "waveform.gain", scope: "waveform", def: 0.9, range: [0.1, 3, 0.1] },
    ],
  },
  {
    title: "Piano roll",
    scope: "pianoRoll",
    layouts: ["pianoroll", "tracks+pianoroll"],
    ctls: [
      { key: "height", label: "height", scope: "pianoRoll", def: 480, range: [120, 800, 10] },
      { key: "sidebarWidth", label: "sidebarWidth", scope: "pianoRoll", def: 220, range: [80, 480, 10], hint: "sidebar (pianoroll layout)", layouts: ["pianoroll"] },
      { key: "resizableSidebar", label: "resizableSidebar", scope: "pianoRoll", def: true, hint: "drag the sidebar edge; double-click resets", layouts: ["pianoroll"] },
      { key: "sidebarRowHeight", label: "sidebarRowHeight", scope: "pianoRoll", def: 72, range: [16, 160, 2], hint: "header: <64 no mixer, <40 one line, <28 name only", layouts: ["pianoroll"] },
      { key: "meter", label: "meter", scope: "pianoRoll", def: "false", options: { false: "false", fader: "fader", strip: "strip" }, hint: "sidebar rows: level meter per track", layouts: ["pianoroll"] },
      { key: "faderTooltip", label: "faderTooltip", scope: "pianoRoll", def: false, hint: "sidebar rows: dB bubble over the knob", layouts: ["pianoroll"] },
      { key: "faderFill", label: "faderFill", scope: "pianoRoll", def: false, hint: "sidebar rows: fill up to the knob", layouts: ["pianoroll"] },
      { key: "stripColor", label: "stripColor", scope: "pianoRoll", def: "base", options: { base: "base", light: "light" }, hint: "sidebar rows: strip / pan arc shade", layouts: ["pianoroll"] },
      { key: "colorBy", label: "colorBy", scope: "pianoRoll", def: "track", options: { track: "track", velocity: "velocity", pitch: "pitch" } },
      { key: "velocityOpacity", label: "velocityOpacity", scope: "pianoRoll", def: false },
      { key: "keyRange", label: "keyRange", scope: "pianoRoll", def: "auto", options: { auto: "auto", full: "full" } },
      { key: "keyPadding", label: "keyPadding", scope: "pianoRoll", def: "auto", options: { auto: "auto", "+0": "0", "+2": "2", "+3": "3", "+6": "6", "+12": "12", "+24": "24" }, hint: "keyRange: auto; auto fits the height" },
      { key: "usedPitchesOnly", label: "usedPitchesOnly", scope: "pianoRoll", def: "false", options: { false: "false", drums: "drums", true: "true" }, hint: "rows only for pitches with notes" },
      { key: "minNoteHeight", label: "minNoteHeight", scope: "pianoRoll", def: 5, range: [2, 20, 1] },
      { key: "maxNoteHeight", label: "maxNoteHeight", scope: "pianoRoll", def: 18, range: [4, 40, 1] },
      { key: "showKeyboard", label: "showKeyboard", scope: "pianoRoll", def: true },
      { key: "keyboardWidth", label: "keyboardWidth", scope: "pianoRoll", def: 64, range: [24, 140, 2], autoAtDefault: true, hint: "untouched: auto (118 for drum names)" },
      { key: "keyStyle", label: "keyStyle", scope: "pianoRoll", def: "auto", options: { auto: "auto", piano: "piano", rows: "rows" }, autoAtDefault: true, hint: 'auto: "rows" when keyLabels is "all"' },
      { key: "keyLabels", label: "keyLabels", scope: "pianoRoll", def: "c", options: { c: "c", all: "all", none: "none" } },
      { key: "middleCOctave", label: "middleCOctave", scope: "pianoRoll", def: 4, range: [3, 5, 1] },
      { key: "noteRadius", label: "noteRadius", scope: "pianoRoll", def: 2, range: [0, 8, 0.5] },
      { key: "noteOutline", label: "noteOutline", scope: "pianoRoll", def: false },
      { key: "drumStyle", label: "drumStyle", scope: "pianoRoll", def: "dots", options: { dots: "dots", diamonds: "diamonds", bars: "bars" } },
      { key: "showPedals", label: "showPedals", scope: "pianoRoll", def: false, hint: "sustain / sostenuto / soft pedal strip (CC64/66/67)" },
      { key: "pedalHeight", label: "pedalHeight", scope: "pianoRoll", def: 14, range: [6, 32, 1], hint: "showPedals" },
      { key: "highlightActive", label: "highlightActive", scope: "pianoRoll", def: true },
      { key: "tooltip", label: "tooltip", scope: "pianoRoll", def: true },
      { key: "dimInaudible", label: "dimInaudible", scope: "pianoRoll", def: true },
      { key: "showLegend", label: "showLegend", scope: "pianoRoll", def: "auto", options: { auto: "auto", true: "true", false: "false" } },
      { key: "legendHoverHighlight", label: "legendHoverHighlight", scope: "pianoRoll", def: true },
      { key: "legendHoverDim", label: "legendHoverDim", scope: "pianoRoll", def: 0.2, range: [0, 1, 0.05], hint: "legendHoverHighlight" },
      { key: "legendHoverDuration", label: "legendHoverDuration", scope: "pianoRoll", def: 200, range: [0, 1000, 50], hint: "ms" },
      { key: "rulerHeight", label: "rulerHeight", scope: "pianoRoll", def: 34, range: [16, 48, 1] },
    ],
  },
  {
    title: "Falling notes",
    scope: "falling",
    layouts: ["falling"],
    ctls: [
      { key: "height", label: "height", scope: "falling", def: 440, range: [200, 800, 10] },
      { key: "lookahead", label: "lookahead", scope: "falling", def: 3, range: [0.5, 10, 0.25], hint: "seconds visible above the keys" },
      { key: "keyboardHeight", label: "keyboardHeight", scope: "falling", def: 90, range: [30, 200, 2], autoAtDefault: true, hint: "untouched: auto" },
      { key: "keyRange", label: "keyRange", scope: "falling", def: "auto", options: { auto: "auto", full: "full" } },
      { key: "colorBy", label: "colorBy", scope: "falling", def: "track", options: { track: "track", velocity: "velocity", pitch: "pitch" } },
      { key: "velocityOpacity", label: "velocityOpacity", scope: "falling", def: false },
      { key: "keyLabels", label: "keyLabels", scope: "falling", def: "c", options: { c: "c", none: "none" } },
      { key: "middleCOctave", label: "middleCOctave", scope: "falling", def: 4, range: [3, 5, 1] },
      { key: "noteRadius", label: "noteRadius", scope: "falling", def: 4, range: [0, 10, 0.5] },
      { key: "noteOutline", label: "noteOutline", scope: "falling", def: true },
      { key: "highlightActive", label: "highlightActive", scope: "falling", def: true },
      { key: "hitGlow", label: "hitGlow", scope: "falling", def: true },
      { key: "hideDrums", label: "hideDrums", scope: "falling", def: false },
      { key: "dimInaudible", label: "dimInaudible", scope: "falling", def: true },
      { key: "oneFingerScrub", label: "oneFingerScrub", scope: "falling", def: false, remount: true, hint: "touch: one finger scrubs (default: two)" },
      { key: "showLegend", label: "showLegend", scope: "falling", def: "auto", options: { auto: "auto", true: "true", false: "false" } },
    ],
  },
];

const ALL = GROUPS.flatMap((g) => g.ctls);
const id = (c: Ctl) => `${c.scope}.${c.key}`;
const values = new Map<string, Value>(ALL.map((c) => [id(c), c.def]));
const v = (scope: Scope, key: string) => values.get(`${scope}.${key}`)!;

// Values whose runtime form differs from the control value.
const CLIP_LABELS: Record<string, { fn: (t: Track, i: number, n: number) => string; src: string }> = {
  name: { fn: (t) => t.name, src: "(track) => track.name" },
  none: { fn: () => "", src: '() => ""' },
  index: { fn: (_t, i, n) => (n > 1 ? `${i + 1}/${n}` : ""), src: '(track, i, n) => (n > 1 ? `${i + 1}/${n}` : "")' },
};
const PINNED: Record<string, { value: string[] | ((t: Track) => boolean); src: string }> = {
  none: { value: [], src: "[]" },
  first: { value: ["midi-0"], src: '["midi-0"]' },
  two: { value: ["midi-1", "midi-3"], src: '["midi-1", "midi-3"]' },
  drums: { value: (t) => t.kind === "midi" && t.isDrum, src: '(track) => track.kind === "midi" && track.isDrum' },
  audio: { value: (t) => t.kind === "audio", src: '(track) => track.kind === "audio"' },
};
/** Effective transport items for a `transport.items` value ("default" = the layout's default). */
function transportItems(val: Value): string[] {
  if (val !== "default") return String(val).split(",").filter(Boolean);
  const lay = v("root", "layout");
  if (lay === "falling") return ["play", "stop", "time", "position", "title", "status"];
  return lay === "pianoroll" ? [...DEFAULT_TRANSPORT_ITEMS] : ["play", "stop", "time", "spacer", "zoomToggle"];
}

function runtime(c: Ctl, val: Value): unknown {
  if (c.autoAtDefault && val === c.def) return undefined;
  if (c.scope === "transport" && c.key === "items") return val === "default" ? undefined : transportItems(val);
  if (c.key === "clipLabel") return CLIP_LABELS[val as string].fn;
  if (c.key === "pinnedTracks") return PINNED[val as string].value;
  if (c.key === "pitchRange") return val === "piano" ? [21, 108] : "fit";
  if (c.key === "showLegend") return val === "auto" ? "auto" : val === "true";
  if (c.key === "sidebar") return val === "true";
  if (c.key === "symmetric") return val === "true";
  if (c.key === "keyPadding") return val === "auto" ? "auto" : Number(val);
  if (c.key === "usedPitchesOnly") return val === "drums" ? "drums" : val === "true";
  if (c.key === "normalize") return val === "track" ? "track" : val === "true";
  if (c.key === "meter") return val === "false" ? false : val;
  return val;
}
function source(c: Ctl, val: Value): string {
  if (c.scope === "transport" && c.key === "items") return `[${transportItems(val).map((x) => JSON.stringify(x)).join(", ")}]`;
  if (c.key === "clipLabel") return CLIP_LABELS[val as string].src;
  if (c.key === "pinnedTracks") return PINNED[val as string].src;
  if (c.key === "pitchRange") return val === "piano" ? "[21, 108]" : '"fit"';
  if (c.key === "showLegend") return String(val === "auto" ? '"auto"' : val);
  if (c.key === "sidebar") return String(val === "true");
  if (c.key === "symmetric") return String(val === "true");
  if (c.key === "keyPadding") return val === "auto" ? '"auto"' : String(Number(val));
  if (c.key === "usedPitchesOnly") return val === "drums" ? '"drums"' : String(val === "true");
  if (c.key === "normalize") return val === "track" ? '"track"' : String(val === "true");
  if (c.key === "meter") return val === "false" ? "false" : JSON.stringify(val);
  return typeof val === "string" ? JSON.stringify(val) : String(val);
}

function scopeObject(scope: Scope): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const c of ALL) if (c.scope === scope) o[c.key] = runtime(c, values.get(id(c))!);
  return o;
}

export interface Playground {
  load(files: File[], splitByChannel: boolean): Promise<void>;
  setTheme(theme: ThemeInput): void;
  readonly widget: MidiLane | null;
}

export function createPlayground(opts: {
  panel: HTMLElement;
  host: HTMLElement;
  code: HTMLElement;
  theme: () => ThemeInput;
  onMount: (ml: MidiLane, prev: MidiLane | null) => void;
}): Playground {
  const player = new Player();
  let ml: MidiLane | null = null;
  let sourceDesc = { midi: "", audio: [] as string[] }; // empty until something is loaded

  const layout = () => v("root", "layout") as LayoutName;
  // track list height cap (px); on phones a smaller one keeps the player short enough to stay pinned above the options
  const tracksMaxNow = () => (matchMedia("(max-width: 960px)").matches ? Math.max(170, Math.min(420, Math.round(window.innerHeight * 0.3))) : 420);
  const TRACKS_MIN = 150; // tracks+pianoroll: never squeeze the track list below this

  function mount() {
    const prev = ml;
    prev?.destroy();
    const root = scopeObject("root");
    ml = createMidiLane(opts.host, {
      player,
      theme: opts.theme(),
      layout: root.layout as LayoutName,
      sidebar: root.sidebar as boolean | undefined,
      sidebarEdgeHandle: root.sidebarEdgeHandle as boolean,
      onSidebarToggle: syncSidebar,
      transport: root.transport ? scopeObject("transport") : false,
      timeUnit: root.timeUnit as "auto",
      showRuler: root.showRuler as boolean,
      showGrid: root.showGrid as boolean,
      gridDetail: root.gridDetail as "sub",
      gridSubdivision: root.gridSubdivision as number,
      follow: root.follow as "anchor",
      followAnchor: root.followAnchor as number,
      followCatchUp: root.followCatchUp as number,
      wheelZoom: root.wheelZoom as "modifier",
      colorPicker: root.colorPicker as boolean,
      touchGestures: root.touchGestures as boolean,
      tracks: { maxHeight: tracksMaxNow(), emptyHeight: 360, emptyText: "", ...scopeObject("tracks"), waveform: scopeObject("waveform"), onHeaderResize: syncHeaderWidth },
      pianoRoll: { ...scopeObject("pianoRoll"), onSidebarResize: syncSidebarWidth },
      falling: scopeObject("falling"),
    });
    player.loop = root.loop as boolean;
    fitTracks();
    opts.onMount(ml, prev);
    syncPanel();
  }

  // tracks+pianoroll: fit both views on screen. The track list gets priority: it takes its natural
  // height, up to everything left after a minimum piano roll. While the height slider is untouched the
  // piano roll fills the rest (between PR_MIN and PR_DEFAULT); a user-set height is kept as is and the
  // track list scrolls in whatever remains.
  const PR_DEFAULT = 480;
  const PR_MIN = 200;
  let fittedPrHeight = PR_DEFAULT; // the piano roll height actually used (shown in the code)
  function fitTracks() {
    const arr = ml?.arrangement;
    const body = opts.host.querySelector<HTMLElement>(".ml-arr-body");
    if (!arr || !body) return;
    if (layout() !== "tracks+pianoroll") {
      arr.update({ maxHeight: tracksMaxNow() });
      return;
    }
    const pr = ml!.pianoRoll!;
    const prNow = pr.root.querySelector<HTMLElement>(".ml-pr-body")?.offsetHeight ?? 0;
    const chrome = opts.host.offsetHeight - body.offsetHeight - prNow; // transport, rulers
    const stickTop = parseFloat(getComputedStyle(opts.host.closest(".pg-main") ?? opts.host).top) || 68;
    const avail = window.innerHeight - stickTop - 16 - chrome; // below the sticky top bar, small bottom gap
    const userHeight = v("pianoRoll", "height") as number;
    const natural = body.scrollHeight; // full track list height, ignoring the current max-height
    let prTarget: number, tracksMax: number;
    if (userHeight !== PR_DEFAULT) {
      prTarget = userHeight;
      tracksMax = Math.max(TRACKS_MIN, avail - prTarget);
    } else {
      const tracksH = Math.max(Math.min(TRACKS_MIN, natural), Math.min(natural, avail - PR_MIN));
      prTarget = Math.max(PR_MIN, Math.min(PR_DEFAULT, avail - tracksH));
      tracksMax = Math.max(TRACKS_MIN, avail - prTarget);
    }
    if (prTarget !== prNow) {
      fittedPrHeight = prTarget;
      pr.update({ height: prTarget });
      renderCode();
    }
    arr.update({ maxHeight: tracksMax });
  }
  window.addEventListener("resize", () => fitTracks());
  // The first fit can run before the track rows have their final size (mount, load, track
  // changes), so refit whenever the widget's size changes. fitTracks is idempotent, so this settles.
  let fitQueued = false;
  new ResizeObserver(() => {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => {
      fitQueued = false;
      fitTracks();
    });
  }).observe(opts.host);

  function applyLive(c: Ctl) {
    if (!ml) return;
    const val = runtime(c, values.get(id(c))!);
    switch (c.scope) {
      case "root":
        if (c.key === "loop") player.loop = val as boolean;
        else if (c.key === "sidebar") ml.setSidebar((val as boolean | undefined) ?? layout() !== "pianoroll");
        else if (c.key.startsWith("follow")) (ml.viewport as unknown as Record<string, unknown>)[c.key] = val;
        else ml.updateViews({ [c.key]: val });
        break;
      case "tracks":
        ml.arrangement?.update({ [c.key]: val });
        break;
      case "waveform":
        ml.arrangement?.update({ waveform: scopeObject("waveform") });
        break;
      case "pianoRoll":
        ml.pianoRoll?.update({ [c.key]: val });
        if (c.key === "height") fitTracks();
        break;
      case "falling":
        ml.falling?.update({ [c.key]: val });
        break;
    }
  }

  // the "sidebar" transport button → reflect it in the sidebar select and the code
  function syncSidebar(visible: boolean) {
    const c = ALL.find((x) => x.scope === "root" && x.key === "sidebar")!;
    const val = visible === (layout() !== "pianoroll") ? "auto" : String(visible);
    if (values.get(id(c)) === val) return;
    values.set(id(c), val);
    inputs.get(id(c))!.set(val);
    markModified(c);
    renderCode();
  }

  // dragging the piano roll sidebar edge → reflect it in the sidebarWidth slider and the code
  function syncSidebarWidth(w: number) {
    const c = ALL.find((x) => x.scope === "pianoRoll" && x.key === "sidebarWidth")!;
    values.set(id(c), w);
    inputs.get(id(c))!.set(w);
    markModified(c);
    renderCode();
  }

  // dragging the header edge → reflect it in the headerWidth slider and the code
  function syncHeaderWidth(w: number) {
    const c = ALL.find((x) => x.scope === "tracks" && x.key === "headerWidth")!;
    values.set(id(c), w);
    inputs.get(id(c))!.set(w);
    markModified(c);
    renderCode();
  }

  // ----- panel -----
  const inputs = new Map<string, { set: (val: Value) => void; row: HTMLElement }>();
  /** Transport item chips, to hide the ones the current layout leaves out. */
  const itemChips = new Map<string, HTMLElement>();
  const groupEls: { el: HTMLElement; layouts?: LayoutName[] }[] = [];

  function onChange(c: Ctl, val: Value) {
    values.set(id(c), val);
    if (c.remount) mount();
    else applyLive(c);
    renderCode();
    markModified(c);
  }

  function markModified(c: Ctl) {
    inputs.get(id(c))!.row.classList.toggle("mod", values.get(id(c)) !== c.def);
  }

  for (const g of GROUPS) {
    const box = document.createElement("details");
    box.className = "pg-group";
    box.open = true;
    const sum = document.createElement("summary");
    sum.innerHTML = `<span>${g.title}</span>${g.scope === "general" ? "" : `<code>${g.scope}: { … }</code>`}`;
    box.append(sum);
    for (const c of g.ctls) box.append(buildRow(c));
    opts.panel.append(box);
    groupEls.push({ el: box, layouts: g.layouts });
  }
  const reset = document.createElement("button");
  reset.className = "pg-reset";
  reset.textContent = "Reset all";
  reset.onclick = () => {
    for (const c of ALL) {
      values.set(id(c), c.def);
      inputs.get(id(c))!.set(c.def);
      markModified(c);
    }
    mount();
    renderCode();
  };
  // The generated code opens in a dialog so it never sits under (or gets cut off by) the widget.
  const dlg = opts.code.closest("dialog");
  const codeBtn = document.createElement("button");
  codeBtn.className = "pg-reset";
  codeBtn.textContent = "Show code";
  if (dlg) {
    const { open, close } = setupDialog(dlg);
    codeBtn.onclick = open;
    dlg.querySelector<HTMLButtonElement>("#pg-code-close")?.addEventListener("click", close);
    const copy = dlg.querySelector<HTMLButtonElement>("#pg-code-copy");
    copy?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(opts.code.textContent ?? "");
        copy.textContent = "Copied";
      } catch {
        copy.textContent = "Copy failed";
      }
      setTimeout(() => (copy.textContent = "Copy"), 1200);
    });
  }
  const tools = document.createElement("div");
  tools.className = "pg-tools";
  tools.append(codeBtn, reset);
  opts.panel.prepend(tools);

  function buildRow(c: Ctl): HTMLElement {
    const row = document.createElement("label");
    row.className = "pg-row";
    const name = document.createElement("span");
    name.className = "pg-name";
    name.textContent = c.label;
    if (c.hint) name.title = c.hint;
    const ctl = document.createElement("span");
    ctl.className = "pg-ctl";
    let set: (val: Value) => void;
    if (c.chips) {
      const box = document.createElement("span");
      box.className = "pg-chips";
      const btns = c.chips.map((item) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = item;
        itemChips.set(item, b);
        b.onclick = (e) => {
          e.preventDefault();
          const cur = new Set(transportItems(values.get(id(c))!));
          if (cur.has(item)) cur.delete(item);
          else cur.add(item);
          onChange(c, c.chips!.filter((x) => cur.has(x)).join(","));
          set(values.get(id(c))!);
        };
        box.append(b);
        return b;
      });
      set = (val) => {
        const cur = new Set(transportItems(val));
        btns.forEach((b, i) => b.classList.toggle("on", cur.has(c.chips![i])));
      };
      row.classList.add("pg-row-chips");
      ctl.append(box);
    } else if (typeof c.def === "boolean") {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "pg-switch";
      cb.onchange = () => onChange(c, cb.checked);
      set = (val) => (cb.checked = val as boolean);
      ctl.append(cb);
    } else if (c.options) {
      const sel = document.createElement("select");
      for (const [val, label] of Object.entries(c.options)) sel.add(new Option(label, val));
      sel.onchange = () => onChange(c, sel.value);
      set = (val) => (sel.value = String(val));
      ctl.append(sel);
    } else {
      const [min, max, step] = c.range!;
      const r = document.createElement("input");
      r.type = "range";
      Object.assign(r, { min, max, step });
      const out = document.createElement("output");
      r.oninput = () => {
        out.textContent = r.value;
        onChange(c, +r.value);
      };
      set = (val) => {
        r.value = String(val);
        out.textContent = String(val);
      };
      ctl.append(r, out);
    }
    set(c.def);
    row.append(name, ctl);
    if (c.hint) {
      const hint = document.createElement("span");
      hint.className = "pg-hint";
      hint.textContent = c.hint;
      row.append(hint);
    }
    inputs.set(id(c), { set, row });
    return row;
  }

  function syncPanel() {
    // "default" transport items depend on the layout
    for (const c of ALL) if (c.chips) inputs.get(id(c))?.set(values.get(id(c))!);
    for (const g of groupEls) g.el.classList.toggle("inactive", !!g.layouts && !g.layouts.includes(layout()));
    for (const c of ALL) {
      const off = !!c.layouts && !c.layouts.includes(layout());
      const row = inputs.get(id(c))!.row;
      row.classList.toggle("inactive", off);
      row.title = off ? `No effect in the "${layout()}" layout` : "";
    }
    for (const [item, chip] of itemChips) chip.hidden = layout() === "falling" && FALLING_HIDDEN_ITEMS.has(item);
  }

  // ----- code -----
  function renderCode() {
    const lay = layout();
    const changed = (scope: Scope) =>
      ALL.filter((c) => c.scope === scope && c.key !== "layout" && values.get(id(c)) !== c.def);
    const lines = ["createMidiLane(el, {"];
    if (sourceDesc.midi) lines.push(`  midi: ${sourceDesc.midi},`);
    if (sourceDesc.audio.length) lines.push(`  audio: [${sourceDesc.audio.join(", ")}],`);
    lines.push(`  layout: ${JSON.stringify(lay)},`);
    for (const c of changed("root")) lines.push(`  ${c.key}: ${source(c, values.get(id(c))!)},`);
    const sub = (name: string, scope: Scope, extra: string[] = []) => {
      const body = [...changed(scope).map((c) => `${c.key}: ${source(c, values.get(id(c))!)}`), ...extra];
      if (!body.length) return;
      if (body.join(", ").length < 60) lines.push(`  ${name}: { ${body.join(", ")} },`);
      else lines.push(`  ${name}: {`, ...body.map((b) => `    ${b},`), "  },");
    };
    if (v("root", "transport")) sub("transport", "transport");
    if (lay === "falling") sub("falling", "falling");
    else if (lay !== "pianoroll") {
      const wf = changed("waveform").map((c) => `${c.key}: ${source(c, values.get(id(c))!)}`);
      sub("tracks", "tracks", wf.length ? [`waveform: { ${wf.join(", ")} }`] : []);
    }
    if (lay !== "tracks" && lay !== "falling") {
      // the playground default (480) differs from the library defaults (380 / 320), so always show it
      const extra = v("pianoRoll", "height") === 480 ? [`height: ${layout() === "tracks+pianoroll" ? fittedPrHeight : 480}`] : [];
      sub("pianoRoll", "pianoRoll", extra);
    }
    lines.push("});");
    opts.code.innerHTML = highlight(lines.join("\n"));
  }

  mount();
  renderCode();

  return {
    get widget() {
      return ml;
    },
    async load(files, splitByChannel) {
      const isMidi = (f: File) => /\.(mid|midi|kar|rmi)$/i.test(f.name);
      const midi = files.find(isMidi);
      const audio = files.filter((f) => !isMidi(f)).map((f) => ({ src: f, name: f.name.replace(/\.[^.]+$/, "") }));
      sourceDesc = {
        midi: midi ? JSON.stringify(midi.name) : audio.length ? "" : '"media/band.mid"',
        audio: audio.map((a) => `{ src: ${JSON.stringify(a.name)} }`),
      };
      renderCode();
      await player.load({
        midi: midi ?? (audio.length ? undefined : "./media/band.mid"),
        audio,
        title: midi?.name.replace(/\.[^.]+$/, "") ?? (audio.length ? "Audio" : "Band demo"),
        parse: { splitBy: splitByChannel ? "channel" : "auto" },
      });
      requestAnimationFrame(fitTracks); // the track rows may change height once loaded
    },
    setTheme(theme) {
      ml?.setTheme(theme);
    },
  };
}
