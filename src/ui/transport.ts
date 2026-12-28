import type { Player, TempoSource } from "../core/player";
import type { Unsubscribe } from "../core/emitter";
import type { Viewport } from "./viewport";
import { formatTime, h, icons } from "./canvas";
import { LevelMeter } from "./meter";
import { canExportOpus, downloadBlob, EXPORT_FORMAT_LABELS, EXPORT_FORMATS, exportFileName, exportSong, type ExportFormat, type ExportOptions } from "../core/export";

/** Built-in transport items. */
export type TransportItem =
  | "play"
  | "stop"
  | "rewind"
  | "time"
  | "position"
  | "tempo"
  | "title"
  | "status"
  | "spacer"
  | "loop"
  | "abLoop"
  | "follow"
  | "zoomIn"
  | "zoomOut"
  | "fit"
  | "zoomComfort"
  | "zoomToggle"
  | "metronome"
  | "download"
  | "sidebar"
  | "meter";

/** Options of the `"download"` transport item. */
export interface TransportDownloadOptions {
  /**
   * Formats offered. One format: the button exports it directly. Several: the button opens a menu.
   * Default `["wav", "mp3", "opus", "midi"]`. `"opus"` is left out where the browser can't encode it
   * ({@link canExportOpus}); with no format left, the button is hidden.
   */
  formats?: ExportFormat[];
  /**
   * Download file name. A string is the name without extension (the format's extension is added; a
   * `.wav`/`.mp3`/`.mid`… already on it is replaced). A function gets the format and player and returns
   * the name the same way. Default: the player title. Change later with {@link TransportBar.downloadFileName}.
   */
  fileName?: string | ((format: ExportFormat, player: Player) => string);
  /** Render / encoder options (sample rate, bitrates, tail, mixer…). See {@link ExportOptions}. */
  exportOptions?: Omit<ExportOptions, "onProgress" | "signal">;
  /** Called with the file instead of downloading it (e.g. to upload it). Default: browser download. */
  onExport?: (blob: Blob, fileName: string, format: ExportFormat) => void;
}

export interface TransportOptions {
  player: Player;
  /** Needed for zoom/fit/follow buttons. */
  viewport?: Viewport;
  /**
   * Items in order. Strings are built-ins; elements are inserted as-is.
   * Default: `["play", "stop", "time", "position", "title", "status", "follow", "zoomToggle"]`.
   * `"zoomToggle"` is one button for whole song ⇄ readable zoom around the playhead ({@link Viewport.toggleZoom}, the Z
   * key); its icon shows what a press does. `"fit"` and `"zoomComfort"` are the two halves as separate buttons.
   */
  items?: (TransportItem | HTMLElement)[];
  /** Extra class. */
  className?: string;
  /** Title text (default: player title). */
  title?: string;
  /**
   * Where the `"tempo"` item reads the BPM: `"midi"` (tempo map), `"beats"` (spacing of the beat grid)
   * or `"auto"` (beat grid if set, else MIDI). Hidden when the source has no data.
   * Default: the player's `beatSource` ("auto" unless changed), shared with the ruler, bar.beat display and
   * metronome, so the shown tempo always matches them.
   */
  tempoSource?: TempoSource;
  /** Formats and behaviour of the `"download"` item. */
  download?: TransportDownloadOptions;
  /**
   * While playback waits for audio that hasn't loaded yet (see `PlayerSource.progressiveAudio`), a ring spins
   * around the play button. It appears only after 250 ms of waiting, so short stalls don't flicker. Default true.
   */
  bufferingSpinner?: boolean;
  /**
   * Backs the `"sidebar"` item (show / hide the track sidebar): its current state and how to toggle it. Without it
   * the item is left out. {@link MidiLane} fills this in.
   */
  sidebar?: { visible: () => boolean; toggle: () => void };
}

/** An entry of a transport popup menu. */
interface MenuItem {
  label: string;
  /** SVG markup shown before the label. */
  icon?: string;
  /** Toggle state (shows a check, role menuitemcheckbox); undefined = a plain action. */
  checked?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** Default transport layout. */
export const DEFAULT_TRANSPORT_ITEMS: TransportItem[] = ["play", "stop", "time", "position", "title", "status", "follow", "zoomToggle"];

/** Play/stop/time toolbar. Can be placed anywhere (`.el`). */
export class TransportBar {
  readonly el: HTMLElement;
  private subs: Unsubscribe[] = [];
  private timeEl?: HTMLElement;
  private posEl?: HTMLElement;
  private tempoEl?: HTMLElement;
  private titleEl?: HTMLElement;
  private playBtn?: HTMLButtonElement;
  private statusEl?: HTMLElement;
  private followBtn?: HTMLButtonElement;
  private zoomToggleBtn?: HTMLButtonElement;
  /** Whether {@link zoomToggleBtn} currently shows the fitted state (its icon is only swapped when this changes). */
  private zoomShownFitted?: boolean;
  private loopBtn?: HTMLButtonElement;
  private abBtn?: HTMLButtonElement;
  private metroBtn?: HTMLButtonElement;
  private downloadBtn?: HTMLButtonElement;
  private sidebarBtn?: HTMLButtonElement;
  private meter?: LevelMeter;
  private exporting = false;
  /** Set once the browser confirms it can encode Opus; until then the format isn't offered. */
  private opusSupported = false;
  private closeMenu?: () => void;
  /** "⋯" button collecting the buttons that don't fit (see {@link TransportBar.fit}). */
  private moreBtn: HTMLButtonElement;
  private ro?: ResizeObserver;

  constructor(private opts: TransportOptions) {
    const p = opts.player;
    this.el = h("div", { class: "ml-transport " + (opts.className ?? "") });
    const vp = opts.viewport;
    for (const item of opts.items ?? DEFAULT_TRANSPORT_ITEMS) {
      if (item instanceof HTMLElement) { this.el.append(item); continue; }
      switch (item) {
        case "play":
          this.playBtn = btn(icons.play, "Play / pause (space)", () => void p.toggle(), "ml-btn-play");
          this.el.append(this.playBtn);
          break;
        case "stop": {
          const b = btn(icons.stop, "Stop", () => p.stop());
          b.dataset.item = "stop";
          this.el.append(b);
          break;
        }
        case "rewind":
          this.el.append(btn(icons.rewind, "Back to start", () => p.seek(0)));
          break;
        case "time":
          this.el.append((this.timeEl = h("span", { class: "ml-time" })));
          break;
        case "position":
          this.el.append((this.posEl = h("span", { class: "ml-time" })));
          break;
        case "tempo":
          this.el.append((this.tempoEl = h("span", { class: "ml-time ml-tempo" })));
          break;
        case "title":
          this.el.append((this.titleEl = h("div", { class: "ml-title" })));
          break;
        case "status":
          this.el.append((this.statusEl = h("div", { class: "ml-status" })));
          break;
        case "spacer":
          this.el.append(h("div", { class: "ml-spacer" }));
          break;
        case "loop":
          this.loopBtn = btn(icons.loop, "Loop", () => { p.loop = !p.loop; this.refresh(); });
          this.el.append(this.loopBtn);
          break;
        case "abLoop":
          this.abBtn = btn(icons.abLoop, "", () => p.markLoop());
          this.el.append(this.abBtn);
          break;
        case "metronome":
          this.metroBtn = btn(icons.metronome, "Metronome", () => p.setMetronome({ enabled: !p.metronome.enabled }));
          this.el.append(this.metroBtn);
          break;
        case "follow":
          if (!vp) break;
          this.followBtn = btn(icons.follow, "Follow playhead (F)", () => { vp.toggleFollow(); this.refresh(); });
          this.el.append(this.followBtn);
          break;
        case "zoomIn":
          if (vp) this.el.append(btn(icons.zoomIn, "Zoom in (⌘/ctrl + wheel)", () => vp.zoom(1.5, undefined, true)));
          break;
        case "zoomOut":
          if (vp) this.el.append(btn(icons.zoomOut, "Zoom out", () => vp.zoom(1 / 1.5, undefined, true)));
          break;
        case "fit":
          if (vp) this.el.append(btn(icons.fit, "Zoom to fit (0)", () => vp.fit(true, true)));
          break;
        case "zoomComfort":
          if (vp) this.el.append(btn(icons.zoomComfort, "Zoom to 1:1 around the playhead (1)", () => vp.zoomComfort(p.currentTime, true)));
          break;
        case "zoomToggle":
          if (!vp) break;
          this.zoomToggleBtn = btn(icons.zoomIn, "", () => vp.toggleZoom(p.currentTime, true));
          this.el.append(this.zoomToggleBtn);
          break;
        case "sidebar": {
          const sb = opts.sidebar;
          if (!sb) break;
          this.sidebarBtn = btn(icons.sidebar, "Show / hide track sidebar", () => { sb.toggle(); this.refresh(); });
          this.el.append(this.sidebarBtn);
          break;
        }
        case "meter":
          this.meter = new LevelMeter({ player: p, orientation: "horizontal", className: "ml-meter-master" });
          this.el.append(this.meter.el);
          break;
        case "download": {
          this.downloadBtn = btn(icons.download, "", () => {
            const formats = this.downloadFormats;
            if (formats.length === 1) void this.download(formats[0]);
            else this.toggleMenu();
          });
          this.el.append(this.downloadBtn);
          this.updateDownloadBtn();
          if (this.requestedFormats.includes("opus")) {
            void canExportOpus(opts.download?.exportOptions?.opusBitrate).then((ok) => {
              if (!ok) return;
              this.opusSupported = true;
              this.updateDownloadBtn();
              this.fit();
            });
          }
          break;
        }
      }
    }
    // Buttons that don't fit go into a "⋯" menu (rightmost first) instead of being cut off or scrolled away.
    this.moreBtn = btn(icons.more, "More", () => this.toggleMoreMenu(), "ml-more");
    this.moreBtn.setAttribute("aria-haspopup", "menu");
    this.moreBtn.style.display = "none";
    this.el.append(this.moreBtn);
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => this.fit());
      this.ro.observe(this.el);
      // the time, position and tempo get wider when a song loads
      for (const text of this.el.querySelectorAll(".ml-time")) this.ro.observe(text);
    }
    this.subs.push(
      p.on("timeupdate", ({ time }) => this.updateTime(time)),
      p.on("play", () => this.refresh()),
      ...(this.opts.viewport
        ? [this.opts.viewport.on("follow", () => this.refresh()), this.opts.viewport.on("change", () => this.updateZoomToggle())]
        : []),
      p.on("pause", () => this.refresh()),
      p.on("load", () => this.refresh()),
      p.on("grid", () => this.refresh()),
      p.on("metronome", () => this.refresh()),
      p.on("looprange", () => this.refresh()),
      p.on("tracks", () => this.refresh()),
      p.on("notes", () => !p.playing && this.updateTime(p.currentTime)),
      p.on("audio", () => !p.playing && this.updateTime(p.currentTime)),
      p.on("status", ({ status, message }) => {
        // an engine failure (e.g. no AudioWorklet over insecure HTTP) is shown as an error until the next status
        if (status === "error") return this.setStatus((message ?? "Audio failed to start").replace(/^\[midilane\] /, ""), true);
        this.engineMessage = status === "loading" ? message ?? "Loading…" : "";
        this.showEngineStatus();
      }),
      p.on("soundfont", () => this.showEngineStatus()),
      p.on("buffering", ({ buffering }) => {
        this.showEngineStatus();
        this.showBuffering(buffering);
      }),
      p.on("error", ({ error }) => this.setStatus(String((error as Error)?.message ?? error).replace(/^\[midilane\] /, ""), true)),
    );
    this.refresh();
    this.showEngineStatus();
  }

  private engineMessage = "";
  private bufferTimer = 0;

  /** Spinner ring around the play button while buffering (after a short delay; removed at once). */
  private showBuffering(on: boolean) {
    clearTimeout(this.bufferTimer);
    const btn = this.playBtn;
    if (!btn) return;
    if (!on || this.opts.bufferingSpinner === false) {
      btn.classList.remove("ml-buffering");
      btn.removeAttribute("aria-busy");
      return;
    }
    this.bufferTimer = window.setTimeout(() => {
      if (!this.opts.player.buffering) return;
      btn.classList.add("ml-buffering");
      btn.setAttribute("aria-busy", "true");
    }, 250);
  }

  /** Engine status text, with the soundfont download percentage while it downloads; "Buffering…" while audio loads. */
  private showEngineStatus() {
    if (this.exporting) return;
    const sf = this.opts.player.engine.soundFontProgress;
    if (sf && !sf.done) {
      const amount = sf.total
        ? `${Math.floor((sf.loaded / sf.total) * 100)}%`
        : `${(sf.loaded / 1048576).toFixed(1)} MB`;
      this.setStatus(`Loading soundfont… ${amount}`, false);
    } else if (this.opts.player.buffering) {
      this.setStatus("Buffering…", false);
    } else {
      this.setStatus(this.engineMessage, false);
    }
  }

  private setStatus(text: string, isError: boolean) {
    if (!this.statusEl) return;
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle("ml-error", isError);
  }

  private updateTime(time: number) {
    const p = this.opts.player;
    if (this.timeEl) this.timeEl.innerHTML = `<b>${formatTime(time)}</b> / ${formatTime(p.duration)}`;
    if (this.posEl) {
      const pos = p.positionAt(time);
      if (p.hasBars && pos.bar > 0) {
        this.posEl.textContent = `${pos.bar}.${pos.beat}`;
        this.posEl.style.display = "";
      } else this.posEl.style.display = "none";
    }
    if (this.tempoEl) {
      const bpm = p.bpmAt(time, this.tempoSource);
      this.tempoEl.style.display = bpm === null ? "none" : "";
      if (bpm !== null) this.tempoEl.textContent = `${Math.round(bpm)} BPM`;
    }
  }

  /**
   * Current tempo source of the `"tempo"` item (see {@link TransportOptions.tempoSource}). Set `undefined` to follow
   * the player's `beatSource` again.
   */
  get tempoSource(): TempoSource {
    return this.opts.tempoSource ?? this.opts.player.beatSource;
  }
  set tempoSource(source: TempoSource | undefined) {
    this.opts.tempoSource = source;
    this.refresh();
  }

  private get requestedFormats(): ExportFormat[] {
    const f = this.opts.download?.formats;
    return f?.length ? f : EXPORT_FORMATS;
  }

  /** The requested formats this browser can produce. */
  private get downloadFormats(): ExportFormat[] {
    return this.requestedFormats.filter((f) => f !== "opus" || this.opusSupported);
  }

  /** Label the download button for the formats on offer; hide it when there are none. */
  private updateDownloadBtn(): void {
    const b = this.downloadBtn;
    if (!b) return;
    const formats = this.downloadFormats;
    const single = formats.length === 1;
    const label = single ? `Download ${EXPORT_FORMAT_LABELS[formats[0]]}` : "Download…";
    if (!this.exporting) b.title = label; // else it shows the progress
    b.setAttribute("aria-label", label);
    if (single) b.removeAttribute("aria-haspopup");
    else b.setAttribute("aria-haspopup", "menu");
    if (!formats.length) b.style.display = "none";
    else if (b.dataset.overflow !== "1") b.style.display = ""; // in the "⋯" menu: stays hidden
  }

  /** File name of the `"download"` item (see {@link TransportDownloadOptions.fileName}). `undefined` = player title. */
  get downloadFileName(): TransportDownloadOptions["fileName"] {
    return this.opts.download?.fileName;
  }
  set downloadFileName(name: TransportDownloadOptions["fileName"]) {
    this.opts.download = { ...this.opts.download, fileName: name };
  }

  /** Whether `format` can be exported from what is loaded. */
  private canExport(format: ExportFormat): boolean {
    const p = this.opts.player;
    return format === "midi" ? !!p.song : p.tracks.length > 0;
  }

  /**
   * Export the loaded song as `format` and hand it to `download.onExport` (default: a browser download).
   * This is what the `"download"` item runs; call it to trigger an export programmatically.
   */
  async download(format: ExportFormat): Promise<void> {
    if (this.exporting || !this.canExport(format)) return;
    const p = this.opts.player;
    const cfg = this.opts.download ?? {};
    this.exporting = true;
    this.downloadBtn?.classList.add("ml-busy");
    const label = EXPORT_FORMAT_LABELS[format];
    // Progress goes to the "status" item when present, and to the button tooltip either way.
    const progress = (text: string) => {
      this.setStatus(text, false);
      if (this.downloadBtn) this.downloadBtn.title = text;
    };
    progress(`Exporting ${label}…`);
    try {
      const blob = await exportSong(p, format, {
        ...cfg.exportOptions,
        onProgress: (f) => progress(`Exporting ${label}… ${Math.round(f * 100)}%`),
      });
      const fn = cfg.fileName;
      const name = exportFileName(p, format, typeof fn === "function" ? fn(format, p) : fn);
      (cfg.onExport ?? downloadBlob)(blob, name, format);
      this.setStatus("", false);
    } catch (error) {
      this.setStatus(String((error as Error)?.message ?? error).replace(/^\[midilane\] /, ""), true);
    } finally {
      this.exporting = false;
      this.updateDownloadBtn();
      this.downloadBtn?.classList.remove("ml-busy");
    }
  }

  private toggleMenu(): void {
    if (this.closeMenu) return this.closeMenu();
    const anchor = this.downloadBtn;
    if (!anchor || this.exporting) return;
    this.openMenu(anchor, "Download as", this.downloadFormats.map((f) => ({
      label: EXPORT_FORMAT_LABELS[f],
      disabled: !this.canExport(f),
      run: () => void this.download(f),
    })));
  }

  /** Buttons that can move into the "⋯" menu: every button but play / stop and "⋯" itself, user elements excluded. */
  private get collapsible(): HTMLButtonElement[] {
    return [...this.el.children].filter(
      (c): c is HTMLButtonElement => c instanceof HTMLButtonElement && c.classList.contains("ml-btn") && !c.classList.contains("ml-btn-play") && c !== this.moreBtn && c.dataset.item !== "stop" &&
        (c !== this.downloadBtn || this.downloadFormats.length > 0),
    );
  }

  /** Buttons currently moved into the "⋯" menu, in bar order. */
  get overflowed(): HTMLButtonElement[] {
    return this.collapsible.filter((b) => b.dataset.overflow === "1");
  }

  /**
   * Fit the bar to its width: show every button, then while it overflows move buttons into the "⋯" menu,
   * rightmost first. Runs on resize; call it after changing the bar's container by hand.
   */
  fit(): void {
    const el = this.el;
    const all = this.collapsible;
    for (const b of all) {
      b.style.display = "";
      delete b.dataset.overflow;
    }
    this.moreBtn.style.display = "none";
    const over = () => el.scrollWidth > el.clientWidth + 1;
    if (!el.clientWidth || !over()) return;
    this.moreBtn.style.display = "";
    for (let i = all.length - 1; i >= 0 && over(); i--) {
      all[i].style.display = "none";
      all[i].dataset.overflow = "1";
    }
    if (!this.overflowed.length) this.moreBtn.style.display = "none";
  }

  private toggleMoreMenu(): void {
    if (this.closeMenu) return this.closeMenu();
    const items: MenuItem[] = [];
    for (const b of this.overflowed) {
      if (b === this.downloadBtn) {
        // a collapsed download button lists its formats directly
        for (const f of this.downloadFormats) {
          items.push({ label: `Download ${EXPORT_FORMAT_LABELS[f]}`, icon: icons.download, disabled: !this.canExport(f) || this.exporting, run: () => void this.download(f) });
        }
        continue;
      }
      const on = b.classList.contains("ml-on");
      items.push({ label: b.getAttribute("aria-label") ?? b.title, icon: b.innerHTML, checked: b.hasAttribute("aria-pressed") ? on : undefined, run: () => b.click() });
    }
    this.openMenu(this.moreBtn, "", items);
  }

  /** A popup menu below (or above) `anchor`, in <body>. */
  private openMenu(anchor: HTMLElement, label: string, items: MenuItem[]): void {
    const menu = h("div", { class: "ml-menu", attrs: { role: "menu" } });
    // The menu lives in <body>; carry over the theme variables from where the button sits.
    const cs = getComputedStyle(anchor);
    for (const v of ["--ml-panel", "--ml-text", "--ml-text-dim", "--ml-border", "--ml-hover", "--ml-radius", "--ml-font", "--ml-font-size", "--ml-accent"]) {
      const val = cs.getPropertyValue(v);
      if (val) menu.style.setProperty(v, val);
    }
    if (label) menu.append(h("div", { class: "ml-menu-label" }, [label]));
    for (const it of items) {
      const role = it.checked === undefined ? "menuitem" : "menuitemcheckbox";
      const item = h("button", { class: "ml-menu-item", attrs: { type: "button", role } }) as HTMLButtonElement;
      if (it.icon) item.append(h("span", { class: "ml-menu-icon" }));
      if (it.icon) (item.firstChild as HTMLElement).innerHTML = it.icon;
      item.append(h("span", { class: "ml-menu-text", text: it.label }));
      if (it.checked !== undefined) {
        item.setAttribute("aria-checked", String(it.checked));
        item.append(h("span", { class: "ml-menu-check", text: it.checked ? "✓" : "" }));
      }
      item.disabled = !!it.disabled;
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        close();
        it.run();
      });
      menu.append(item);
    }
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const pad = 8, mw = menu.offsetWidth, mh = menu.offsetHeight;
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - pad) top = r.top - mh - 4;
    menu.style.left = Math.max(pad, Math.min(r.right - mw, window.innerWidth - mw - pad)) + "px";
    menu.style.top = Math.max(pad, top) + "px";
    anchor.classList.add("ml-on");
    anchor.setAttribute("aria-expanded", "true");
    (menu.querySelector("button:not(:disabled)") as HTMLButtonElement | null)?.focus();

    const onDown = (e: PointerEvent) => {
      if (!menu.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); anchor.focus(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const els = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const i = els.indexOf(document.activeElement as HTMLButtonElement);
        els[(i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length]?.focus();
      }
    };
    const close = () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      menu.remove();
      anchor.classList.remove("ml-on");
      anchor.removeAttribute("aria-expanded");
      this.closeMenu = undefined;
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    this.closeMenu = close;
  }

  /** Re-sync button states. */
  /**
   * The `"zoomToggle"` button shows what a press does: zoom in around the playhead while the whole song fits, back to
   * the whole song once zoomed in.
   */
  private updateZoomToggle(): void {
    const b = this.zoomToggleBtn;
    const vp = this.opts.viewport;
    if (!b || !vp) return;
    const fitted = vp.isFitted;
    if (fitted === this.zoomShownFitted) return;
    this.zoomShownFitted = fitted;
    const label = fitted ? "Zoom in around the playhead (Z)" : "Show the whole song (Z)";
    b.innerHTML = fitted ? icons.zoomIn : icons.zoomOut;
    b.title = label;
    b.setAttribute("aria-label", label);
  }

  refresh(): void {
    const p = this.opts.player;
    if (this.playBtn) this.playBtn.innerHTML = p.playing ? icons.pause : icons.play;
    if (this.titleEl) {
      const t = this.opts.title ?? p.title;
      this.titleEl.textContent = t;
      this.titleEl.title = t;
    }
    this.updateZoomToggle();
    this.followBtn?.classList.toggle("ml-on", this.opts.viewport?.follow !== "off");
    this.followBtn?.setAttribute("aria-pressed", String(this.opts.viewport?.follow !== "off"));
    this.loopBtn?.classList.toggle("ml-on", p.loop);
    this.loopBtn?.setAttribute("aria-pressed", String(p.loop));
    if (this.abBtn) {
      const on = p.loopRange !== null, marked = p.loopMark !== null;
      const label = on ? "Clear A–B loop (L)" : marked ? "Loop: set end B at the playhead (L)" : "Loop: set start A at the playhead (L)";
      this.abBtn.classList.toggle("ml-on", on);
      this.abBtn.dataset.ab = on ? "ab" : marked ? "a" : "";
      this.abBtn.title = label;
      this.abBtn.setAttribute("aria-label", label);
      this.abBtn.setAttribute("aria-pressed", String(on));
    }
    if (this.metroBtn) {
      const on = p.metronome.enabled;
      this.metroBtn.classList.toggle("ml-on", on);
      this.metroBtn.setAttribute("aria-pressed", String(on));
      // dim when the chosen source has nothing to click on (e.g. "beats" without a beat grid)
      const span = Math.max(4, p.duration);
      this.metroBtn.style.opacity = p.metronomeClicks(0, span).length ? "" : "0.45";
    }
    if (this.sidebarBtn) {
      const on = this.opts.sidebar!.visible();
      this.sidebarBtn.classList.toggle("ml-on", on);
      this.sidebarBtn.setAttribute("aria-pressed", String(on));
    }
    this.updateTime(p.currentTime);
  }

  destroy(): void {
    clearTimeout(this.bufferTimer);
    this.ro?.disconnect();
    this.closeMenu?.();
    this.subs.forEach((u) => u());
    this.meter?.destroy();
    this.el.remove();
  }
}

function btn(icon: string, title: string, onClick: () => void, extra = ""): HTMLButtonElement {
  const b = h("button", { class: "ml-btn " + extra, title, attrs: { type: "button", "aria-label": title } });
  b.innerHTML = icon;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}
