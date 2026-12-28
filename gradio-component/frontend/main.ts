import { AudioEngine, createMidiLane, loadBinary, parseMidi, Player, STYLESHEET, type AudioSource, type LayoutName, type MidiLane, type MidiLaneOptions, type NoteTrackInput, type PlayerSource, type ThemeInput } from "midilane";
import { applyChanges, audioTracks, contentOf, continuation, type Content } from "./stream";
import { audioChanges } from "./wav";

/** Gradio's FileData, as far as we use it. */
interface FileData {
  path: string;
  url?: string | null;
  orig_name?: string | null;
}

/** What MidiLane.postprocess (midilane.py) sends: a PlayerSource with FileData in place of URLs. */
export interface Payload {
  lib?: FileData;
  soundfont?: FileData;
  source?: (Omit<PlayerSource, "midi" | "audio" | "notes"> & { midi?: FileData; notes?: { order: string[]; lanes: Record<string, NoteTrackInput> }; audio?: (Omit<AudioSource, "src"> & { src?: FileData })[] }) | null;
}

export interface Props {
  /** "" when Gradio has no value (e.g. after gr.ClearButton). */
  value: Payload | "" | null;
  layout: LayoutName;
  theme: "auto" | ThemeInput;
  height: number | null;
  interactive: boolean;
  autoplay: boolean;
  options: MidiLaneOptions | null;
}

/** What gr.HTML hands to `js_on_load`. */
export interface Context {
  element: HTMLElement;
  props: Props;
  trigger: (event: string, data?: unknown) => void;
  watch: (props: string | string[], callback: () => void) => void;
  upload: (file: File) => Promise<{ path: string; url: string }>;
}

// Gradio resets buttons, borders and line heights with selectors that beat MidiLane's own stylesheet (which is weak on
// purpose, so that a page can restyle it). So the same rules are added again, nested to outrank Gradio's.
const STYLE = `:root:root {
${STYLESHEET}
.ml-root{line-height:normal}
.mlg-drop{display:flex;align-items:center;justify-content:center;width:100%;min-height:140px;padding:16px;cursor:pointer;
  border:1px dashed var(--border-color-primary);border-radius:var(--radius-lg);background:var(--input-background-fill);color:var(--body-text-color-subdued);font-size:var(--text-md)}
.mlg-drop:hover,.mlg-over .mlg-drop{border-color:var(--color-accent);color:var(--body-text-color)}
.mlg-over .ml-root{outline:2px dashed var(--color-accent)}
.mlg-bar{display:flex;gap:12px;justify-content:flex-end;padding-top:6px;font-size:var(--text-sm);color:var(--body-text-color-subdued)}
.mlg-bar button:hover{color:var(--body-text-color)}
.mlg-error{padding:8px 0;color:var(--error-text-color,#dc2626);font-size:var(--text-sm)}
.mlg [hidden]{display:none}
.label-padding .mlg{margin-top:14px}
.html-container:not(.label-padding):has(.mlg){padding:0}
}`;

/** A song that grew: playback that ran out of notes this long ago (ms) or less goes on. With `autoplay`, always. */
const CAUGHT_UP_MS = 10_000;
/** After this long (ms) without a step, a grown MIDI file is loaded as a file (see `settle`). */
const SETTLE_MS = 1500;

const url = (file: FileData): string => file.url ?? file.path;

/** The {@link PlayerSource} for a value, or null when there is nothing to play. */
export function sourceOf(value: Props["value"]): PlayerSource | null {
  const source = value ? value.source : null;
  if (!source) return null;
  return {
    ...source,
    midi: source.midi && url(source.midi),
    notes: source.notes?.order.map((key) => source.notes!.lanes[key]!),
    audio: source.audio?.map((a) => ({ ...a, src: a.src && url(a.src) })),
  };
}

/** Options of the widget for the component's props. `options` wins over our defaults and what we derive from `height`. */
export function widgetOptions(props: Props, dark: boolean): MidiLaneOptions {
  const { layout, height } = props;
  const options = props.options ?? {};
  const own: MidiLaneOptions = { layout, theme: props.theme === "auto" ? (dark ? "dark" : "light") : props.theme };
  if (height && layout !== "pianoroll" && layout !== "falling") own.fill = true;
  return {
    ...own,
    ...options,
    // level meters in the volume faders, unlike the web widget
    tracks: { meter: "fader", ...options.tracks },
    pianoRoll: { meter: "fader", ...(height && layout === "pianoroll" && { height }), ...options.pianoRoll },
    falling: { ...(height && layout === "falling" && { height }), ...options.falling },
  };
}

/** One engine per soundfont; the default one is the shared engine. */
const engines = new Map<string, AudioEngine>();
function engineFor(soundFont: string | undefined): AudioEngine {
  if (!soundFont) return AudioEngine.shared();
  let engine = engines.get(soundFont);
  if (!engine) engines.set(soundFont, (engine = new AudioEngine({ soundFont })));
  return engine;
}

interface Mounted {
  element: HTMLElement;
  player: Player;
  destroy: () => void;
}
const mounted = new Set<Mounted>();

// gr.HTML has no unmount hook: stop players whose element has left the page (gr.render, a closed page)
let observer: MutationObserver | null = null;
let sweeping = false;
function sweep(): void {
  if (sweeping) return;
  sweeping = true;
  // later, so an element that is only being moved is back in the page by then
  setTimeout(() => {
    sweeping = false;
    for (const m of [...mounted]) if (!m.element.isConnected) m.destroy();
  });
}

const isDark = (): boolean => !!document.querySelector("html.dark, body.dark, .gradio-container.dark");

/** Called once per component, from `js_on_load`. */
export function mount({ element, props, trigger, watch, upload }: Context): void {
  if (!document.getElementById("mlg-style")) {
    const style = document.createElement("style");
    style.id = "mlg-style";
    style.textContent = STYLE;
    document.head.append(style);
  }
  const host = element.querySelector<HTMLElement>(".ml-gradio") ?? element;
  host.classList.add("mlg");

  const widget = document.createElement("div");
  const errorLine = document.createElement("div");
  errorLine.className = "mlg-error";
  errorLine.setAttribute("role", "alert");
  const showError = (error?: unknown) => {
    errorLine.hidden = error === undefined;
    errorLine.textContent = error === undefined ? "" : error instanceof Error ? error.message : String(error);
  };
  showError();

  const options = props.options ?? {};
  const player = new Player({
    engine: engineFor(props.value && props.value.soundfont ? url(props.value.soundfont) : undefined),
    loop: options.loop,
    metronome: options.metronome,
    beatSource: options.beatSource,
    mediaSession: options.mediaSession,
  });
  let ended = false;
  /** When playback last ran into the end of the song. */
  let endedAt = -Infinity;
  /** Paused by the user: a step that arrives doesn't start it again. */
  let paused = false;
  player.on("play", () => {
    ended = paused = false;
    for (const m of mounted) if (m.player !== player && m.player.engine !== player.engine) m.player.pause();
    trigger("play");
  });
  player.on("ended", () => {
    ended = true;
    endedAt = performance.now();
    trigger("stop");
  });
  player.on("pause", () => {
    // the pause at the end of the song is "stop", as for gr.Audio
    queueMicrotask(() => {
      if (!ended) {
        paused = true;
        trigger("pause");
      }
      ended = false;
      settleSoon();
    });
  });

  // -- upload
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".mid,.midi,.kar,.rmi,audio/midi";
  input.hidden = true;
  const button = (text: string, onclick: () => void, className = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.className = className;
    b.onclick = onclick;
    return b;
  };
  const pick = () => input.click();
  const drop = button("Drop a MIDI file here, or click to upload", pick, "mlg-drop");
  const bar = document.createElement("div");
  bar.className = "mlg-bar";
  bar.append(button("Upload another", pick), button("Clear", () => {
    setSource(null);
    trigger("clear");
  }));
  /** Set the value from the browser (Gradio fires `change` and sends it with the next event). */
  const setSource = (source: Payload["source"]) => {
    props.value = { ...(props.value || {}), source };
    update();
  };
  const send = async (file: File | undefined) => {
    if (!file) return;
    showError();
    drop.disabled = true;
    drop.textContent = "Uploading…";
    try {
      const { path, url } = await upload(file);
      // the marker makes Gradio treat it as a file
      setSource({ midi: { path, url, orig_name: file.name, meta: { _type: "gradio.FileData" } } as FileData, title: file.name.replace(/\.\w+$/, "") });
      trigger("upload");
    } catch (error) {
      showError(error);
    } finally {
      drop.disabled = false;
      drop.textContent = "Drop a MIDI file here, or click to upload";
    }
  };
  input.onchange = () => {
    void send(input.files?.[0]);
    input.value = "";
  };
  const over = (e: DragEvent, on: boolean) => {
    if (!props.interactive || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    host.classList.toggle("mlg-over", on);
  };
  host.addEventListener("dragover", (e) => over(e, true));
  host.addEventListener("dragleave", (e) => over(e, false));
  host.addEventListener("drop", (e) => {
    over(e, false);
    if (props.interactive) void send(e.dataTransfer?.files[0]);
  });

  host.replaceChildren(widget, drop, bar, input, errorLine);

  // -- the widget, rebuilt around the player when an option changes, so the music goes on
  let ml: MidiLane | null = null;
  let dark = isDark();
  const build = () => {
    ml?.destroy();
    const o = widgetOptions(props, dark);
    widget.style.height = o.fill && props.height ? `${props.height}px` : "";
    ml = createMidiLane(widget, { ...o, player, midi: undefined, notes: undefined, audio: undefined, onError: showError });
  };
  const layOut = () => {
    const empty = !(props.value && props.value.source);
    widget.hidden = empty && props.interactive;
    drop.hidden = !widget.hidden;
    bar.hidden = empty || !props.interactive;
  };

  // -- loading
  let content: Content | null = null;
  const load = async (source: PlayerSource, play: boolean) => {
    grownFile = null;
    content = null;
    await player.load(source);
    content = contentOf(source, player.song);
    await Promise.resolve(); // the "pause" of the old song is handled in a microtask
    paused = false;
    endedAt = -Infinity;
    if (play && props.autoplay && player.tracks.length) void player.play(); // not awaited: it may download the soundfont first
  };

  /** Append what `source` adds to the song that is loaded. False when it is another song. */
  const append = async (source: PlayerSource): Promise<boolean> => {
    if (!content) return false;
    let next: Content;
    if (source.midi) next = contentOf(source, parseMidi(await loadBinary(source.midi), source.parse));
    else next = contentOf(source, null);
    const changes = continuation(content, next);
    const audio = changes && (await audioChanges(content.audio, next.audio, (i) => !!audioTracks(player)[i]?.streaming));
    if (!changes || !audio) return false;
    const atEnd = player.currentTime >= player.duration - 0.05;
    applyChanges(player, changes, audio);
    content = next;
    if (source.midi && changes.length) grownFile = source;
    const caughtUp = atEnd && performance.now() - endedAt < CAUGHT_UP_MS;
    if (!player.playing && !paused && (props.autoplay || caughtUp)) void player.play();
    return true;
  };

  /**
   * Notes appended to a MIDI file are played without its pedals and pitch bends. So once the file has stopped growing
   * and nothing plays, load the last one as a file, at the same position and with the same mixer.
   */
  let grownFile: PlayerSource | null = null;
  let settleTimer = 0;
  const settleSoon = () => {
    window.clearTimeout(settleTimer);
    if (grownFile) settleTimer = window.setTimeout(() => void run(settle), SETTLE_MS);
  };
  const settle = async () => {
    if (!grownFile || player.playing) return;
    const source = grownFile;
    const time = player.currentTime;
    const mixer = player.tracks.map((t) => ({ ...player.getMixer(t.id) }));
    let play = false;
    const off = player.on("play", () => (play = true)); // pressed while it loads
    const wasPaused = paused, wasEndedAt = endedAt;
    try {
      await load(source, false);
    } finally {
      off();
    }
    player.tracks.forEach((t, i) => mixer[i] && player.setMixer(t.id, mixer[i]));
    player.seek(time);
    paused = wasPaused;
    endedAt = wasEndedAt;
    if (play) void player.play();
  };

  // One at a time, and of the values that arrive meanwhile only the last: each holds the whole song so far
  let busy: Promise<void> = Promise.resolve();
  let destroyed = false;
  const run = (job: () => Promise<void>): Promise<void> =>
    (busy = busy.then(async () => {
      if (destroyed) return;
      try {
        await job();
      } catch (error) {
        showError(error);
      }
    }));
  let queued = false;
  const update = (play = false) => {
    showError();
    layOut();
    if (queued) return;
    queued = true;
    void run(async () => {
      queued = false;
      const source = sourceOf(props.value) ?? {};
      if (!(await append(source))) await load(source, play);
      settleSoon();
    });
  };

  const themeObserver = new MutationObserver(() => {
    if (dark === isDark()) return;
    dark = isDark();
    if (props.theme === "auto" && !props.options?.theme) ml?.setTheme(dark ? "dark" : "light");
  });
  for (const el of [document.documentElement, document.body, element.closest(".gradio-container")])
    if (el) themeObserver.observe(el, { attributes: true, attributeFilter: ["class"] });

  const entry: Mounted = {
    element,
    player,
    destroy: () => {
      mounted.delete(entry);
      destroyed = true;
      window.clearTimeout(settleTimer);
      themeObserver.disconnect();
      ml?.destroy();
      player.destroy();
      if (!mounted.size) {
        observer?.disconnect();
        observer = null;
      }
    },
  };
  mounted.add(entry);
  if (!observer) (observer = new MutationObserver(sweep)).observe(document, { childList: true, subtree: true });

  build();
  update();
  watch("value", () => update(true));
  watch(["layout", "theme", "height", "options"], build);
  watch("interactive", layOut);
}
