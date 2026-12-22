import { AudioEngine, Player, createMidiLane, mix, type ClipMode, type MidiLane, type ThemeInput } from "midilane";

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

interface Config { theme: "auto" | "dark" | "light"; clipMode: ClipMode; soundFont: string }
/** Per-editor state kept across webview reloads. */
interface State { rollHeight?: number }

const app = document.getElementById("app")!;
const msg = document.getElementById("msg")!;

let config: Config | null = null;
let file: { name: string; bytes: Uint8Array } | null = null;
let ml: MidiLane | null = null;
let player: Player | null = null;
let state: State = (vscode.getState() as State | undefined) ?? {};

function vsTheme(): "dark" | "light" {
  const cls = document.body.classList;
  return cls.contains("vscode-light") || cls.contains("vscode-high-contrast-light") ? "light" : "dark";
}
/** VS Code's own color variable (injected on <html>), or "" when absent. */
const vsColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--vscode-${name}`).trim();

/**
 * "auto": the preset matching VS Code's theme kind, with the editor background for every surface (outer area,
 * transport / ruler / track headers, lanes) so the widget blends into the editor. An explicit "dark"/"light" setting uses the plain preset.
 */
function themeOf(c: Config): ThemeInput {
  if (c.theme !== "auto") return c.theme;
  const kind = vsTheme();
  const bg = vsColor("editor-background");
  if (!bg) return kind;
  const fg = vsColor("editor-foreground") || (kind === "dark" ? "#ffffff" : "#000000");
  return {
    extends: kind,
    background: bg,
    panel: bg,
    lane: bg,
    laneAlt: mix(bg, fg, 0.035),
    selected: mix(bg, fg, 0.08),
    border: vsColor("editorGroup-border") || vsColor("panel-border") || mix(bg, fg, 0.12),
  };
}
const CLIP_MODES: ClipMode[] = ["segments", "single", "full", "none"];
const clipModeOf = (c: Config): ClipMode => (CLIP_MODES.includes(c.clipMode) ? c.clipMode : "none");

function showError(text: string) {
  msg.textContent = text;
  msg.style.display = "";
  vscode.postMessage({ type: "error", message: text });
}

function getPlayer(c: Config): Player {
  if (!player) {
    AudioEngine.configureShared({ soundFont: c.soundFont, preload: true });
    player = new Player({ mediaSession: false });
    player.on("error", ({ error }) => showError(error instanceof Error ? error.message : String(error)));
  }
  return player;
}

async function loadFile() {
  if (!config || !file) return;
  const p = getPlayer(config);
  try {
    await p.load({ midi: file.bytes.slice().buffer, title: file.name });
    msg.style.display = "none";
  } catch (e) {
    showError(`Cannot parse MIDI: ${(e as Error)?.message ?? e}`);
  }
  if (!ml) build();
  else fit();
}

/**
 * Create the widget around the player: track rows on top; clicking a track opens its piano roll below
 * (GarageBand style; E or the close button hides it), resizable by dragging its top edge.
 */
function build() {
  if (!config || !player) return;
  ml?.destroy();
  app.replaceChildren();
  ml = createMidiLane(app, {
    player,
    layout: "tracks+pianoroll",
    buttonTooltips: true,
    detailOpen: "onSelect",
    detailBar: false,
    resizableDetail: true,
    detailAnimationMs: DETAIL_ANIMATION_MS,
    onDetailToggle: () => fitFor(DETAIL_ANIMATION_MS + 50), // the track rows follow the roll as it eases open / closed
    onDetailResize: (height) => {
      state = { ...state, rollHeight: height };
      vscode.setState(state);
      fit();
    },
    theme: themeOf(config),
    // the track sidebar stays open (no drag-to-close, no edge handle) and its corner stays empty (no file name)
    sidebarEdgeHandle: false,
    tracks: { clipMode: clipModeOf(config), meter: "fader", collapsibleHeader: false, corner: null },
    pianoRoll: { velocityOpacity: true, height: state.rollHeight ?? 280 },
    transport: {
      position: "top",
      items: ["play", "stop", "time", "position", "tempo", "spacer", "status", "metronome", "follow", "zoomToggle"], // whole song ⇄ zoomed in around the playhead (also the Z key)
    },
  });
  // Fill the webview: the track rows take the room left, the piano roll sits at the bottom.
  // no focus ring: the widget is the whole page and keeps focus for its shortcuts
  Object.assign(ml.root.style, { display: "flex", flexDirection: "column", minHeight: "100vh", boxShadow: "none" });
  const rollSection = ml.pianoRoll?.root.parentElement;
  if (rollSection) rollSection.style.marginTop = "auto";
  ml.root.focus({ preventScroll: true }); // keyboard shortcuts work right away
  requestAnimationFrame(fit);
}

const DETAIL_ANIMATION_MS = 220;
let fitFrame = 0;
/** Re-fit every frame for `ms` (while the piano roll animates). */
function fitFor(ms: number) {
  cancelAnimationFrame(fitFrame);
  const end = performance.now() + ms;
  const loop = () => {
    fit();
    if (performance.now() < end) fitFrame = requestAnimationFrame(loop);
  };
  fitFrame = requestAnimationFrame(loop);
}

/** Size the track rows to the room the transport and the piano roll leave. */
function fit() {
  if (!ml?.arrangement) return;
  document.body.style.background = getComputedStyle(ml.root).backgroundColor;
  const H = window.innerHeight;
  const arrSection = ml.arrangement.root.parentElement!;
  const arrBody = (ml.root.querySelector(".ml-arr-body") as HTMLElement | null)?.offsetHeight ?? 0;
  let others = 2; // root border
  for (const el of ml.root.children) if (el !== arrSection) others += (el as HTMLElement).offsetHeight;
  const arrChrome = arrSection.offsetHeight - arrBody; // ruler row, borders
  ml.arrangement.update({ maxHeight: Math.max(60, H - others - arrChrome) });
  // keep some track rows visible when the roll is dragged up
  ml.options.maxDetailHeight = Math.max(120, H - 260);
}

let resizeFrame = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(fit);
});

window.addEventListener("message", (e) => {
  const data = e.data;
  if (data?.type === "config") {
    const prev = config;
    config = data as Config;
    if (!prev) return void loadFile();
    if (!ml) return;
    ml.setTheme(themeOf(config));
    if (clipModeOf(prev) !== clipModeOf(config)) ml.arrangement?.update({ clipMode: clipModeOf(config) });
    fit();
  } else if (data?.type === "file") {
    const bin = atob(data.base64 ?? "");
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bytes.length === 0) return showError(`${data.name} is empty`);
    file = { name: data.name, bytes };
    void loadFile();
  } else if (data?.type === "error") {
    showError(data.message);
  }
});

// Follow VS Code theme switches (the body class and the --vscode-* variables on <html> change).
let themeFrame = 0;
const themeObserver = new MutationObserver(() => {
  cancelAnimationFrame(themeFrame);
  themeFrame = requestAnimationFrame(() => {
    if (ml && config?.theme === "auto") {
      ml.setTheme(themeOf(config));
      fit();
    }
  });
});
themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

vscode.postMessage({ type: "ready" });
