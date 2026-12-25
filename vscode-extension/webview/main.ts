import { AudioEngine, Player, TransportBar, Viewport, applyThemeVars, createMidiLane, mix, resolveTheme, type ClipMode, type MidiLane, type ThemeInput } from "midilane";
import { TopBarEditor, topBarOf, transportItems, type TopBarItem } from "./topbar";

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

interface Config { theme: "auto" | "dark" | "light"; clipMode: ClipMode; topBar: unknown; soundFont: string }
/** Per-editor state kept across webview reloads. */
interface State { rollHeight?: number }

const app = document.getElementById("app")!;
const msg = document.getElementById("msg")!;

let config: Config | null = null;
let file: { name: string; bytes: Uint8Array } | null = null;
let ml: MidiLane | null = null;
let player: Player | null = null;
/** The top bar as shown. */
let topBar: TopBarItem[] = [];
let topBarEditor: TopBarEditor | null = null;
/** Changes of the top bar not in the settings yet: until then, what the settings say is out of date. */
let topBarSaves = 0;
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
}

/**
 * Create the widget around the player: track rows on top; clicking a track opens its piano roll below
 * (GarageBand style; E or the close button hides it), resizable by dragging its top edge.
 */
function build() {
  if (!config || !player) return;
  ml?.destroy();
  topBar = topBarOf(config.topBar);
  app.replaceChildren();
  ml = createMidiLane(app, {
    player,
    layout: "tracks+pianoroll",
    buttonTooltips: true,
    detailOpen: "onSelect",
    resizableDetail: true,
    fill: true, // the whole webview (#app is 100vh): the track rows scroll in the room the roll leaves
    onDetailResize: (height) => {
      state = { ...state, rollHeight: height };
      vscode.setState(state);
    },
    theme: themeOf(config),
    // the track sidebar stays open (no drag-to-close, no edge handle) and its corner stays empty (no file name)
    sidebarEdgeHandle: false,
    tracks: { clipMode: clipModeOf(config), meter: "fader", collapsibleHeader: false, corner: null },
    pianoRoll: { velocityOpacity: true, height: state.rollHeight ?? 280 },
    transport: {
      position: "top",
      items: transportItems(topBar),
    },
  });
  // right-clicking the bar offers "Customize Top Bar…" (webview/context in package.json)
  const bar = ml.transport!.el.parentElement!;
  bar.dataset.vscodeContext = JSON.stringify({ webviewSection: "topBar", preventDefaultContextMenuItems: true });
  // no focus ring: the widget is the whole page and keeps focus for its shortcuts
  ml.root.style.boxShadow = "none";
  ml.root.focus({ preventScroll: true }); // keyboard shortcuts work right away
  syncBackground();
}

function setTopBar(items: TopBarItem[]) {
  if (!ml || items.join() === topBar.join()) return;
  topBar = items;
  ml.setTransportItems(transportItems(items));
  if (!items.includes("sidebar")) ml.setSidebar(true); // no other way to get it back
}

/** What an item looks like: taken from a real transport, with sample text. */
function lookOf(item: TopBarItem): HTMLElement {
  const bar = new TransportBar({
    player: player!,
    viewport: new Viewport(),
    items: [item],
    sidebar: { visible: () => false, toggle: () => {} },
  });
  const el = bar.el.firstElementChild!.cloneNode(true) as HTMLElement;
  bar.destroy();
  el.style.display = el.style.opacity = "";
  el.classList.remove("ml-on", "ml-buffering");
  el.removeAttribute("title");
  if (item === "time") el.innerHTML = "<b>0:05.0</b> / 3:20.0";
  const text = { position: "3.2", tempo: "120 BPM", title: "Song Title" }[item as string];
  if (text) el.textContent = text;
  return el;
}

function customizeTopBar() {
  if (!ml || !config || topBarEditor) return;
  topBarEditor = new TopBarEditor(topBar, {
    look: lookOf,
    onChange: (items) => {
      topBarSaves++;
      setTopBar(items ?? topBarOf(null));
      vscode.postMessage({ type: "topBar", items });
    },
    onClose: () => {
      topBarEditor = null;
      ml?.root.focus({ preventScroll: true });
    },
  });
  themeEditor();
  topBarEditor.open();
}

function themeEditor() {
  if (topBarEditor && config) applyThemeVars(topBarEditor.el, resolveTheme(themeOf(config)));
}

/** The page behind the widget (seen while it overscrolls) matches it. */
function syncBackground() {
  if (ml) document.body.style.background = getComputedStyle(ml.root).backgroundColor;
}

window.addEventListener("message", (e) => {
  const data = e.data;
  if (data?.type === "config") {
    const prev = config;
    config = data as Config;
    if (!prev) return void loadFile();
    if (!ml) return;
    ml.setTheme(themeOf(config));
    themeEditor();
    if (topBarSaves === 0) {
      setTopBar(topBarOf(config.topBar));
      topBarEditor?.setItems(topBar);
    }
    if (clipModeOf(prev) !== clipModeOf(config)) ml.arrangement?.update({ clipMode: clipModeOf(config) });
    syncBackground();
  } else if (data?.type === "customizeTopBar") {
    customizeTopBar();
  } else if (data?.type === "topBarSaved") {
    topBarSaves--; // the config follows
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
      themeEditor();
      syncBackground();
    }
  });
});
themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

vscode.postMessage({ type: "ready" });
