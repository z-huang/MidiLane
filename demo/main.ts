import { createMidiLane, formatTime, linkHighlight, Player, syncTime, type LayoutName, type MidiLane, type MidiLaneOptions } from "../src/index";
import { GEN_BARS, GEN_BPM, GEN_SECONDS, generate } from "./generate";
import { highlightAll } from "./highlight";
import { setupCodeBlocks } from "./codeblocks";
import { setupDialog, setupEngine, setupThemeSwitch } from "./shared";
import { installThrottle, type ThrottledRequest } from "./throttle";
import { setupRuns } from "./runs";

const engine = setupEngine();
const all: MidiLane[] = [];
const BAR3 = (2 * 4 * 60) / 112; // 2 bars at 112 BPM
/** Track header look for every demo whose rows show the fader (72 px, the default): a filled fader, strip in the note color. */
const HEADER = { faderFill: true, stripColor: "light" } as const;

// 1 — multi-track MIDI + audio
all.push(
  createMidiLane("#demo-2", {
    midi: "./media/band.mid",
    title: "Band demo + stems",
    audio: [
      { src: "./media/vocal-take.wav", name: "Vocal take", offset: BAR3 },
      { src: "./media/room-mic.wav", name: "Room mic", gainDb: -6 },
    ],
    layout: "tracks",
    tracks: HEADER,
  }),
);

// 2 — combined piano roll
all.push(
  createMidiLane("#demo-3", {
    midi: "./media/piano-generated.mid",
    title: "Model sample #042",
    layout: "pianoroll",
    pianoRoll: { height: 360, velocityOpacity: true, showPedals: true },
  }),
);

// 3 — tracks + detail (reference screenshot layout)
all.push(
  createMidiLane("#demo-4", {
    midi: "./media/band.mid",
    title: "Band demo",
    audio: [{ src: "./media/vocal-take.wav", name: "Vocal take", offset: BAR3 }],
    layout: "tracks+pianoroll",
    tracks: { ...HEADER, maxHeight: 440 }, // 72 px lanes: all six tracks without scrolling
  }),
);

// 4 — falling notes (Synthesia style)
all.push(
  createMidiLane("#demo-falling", {
    midi: "./media/piano-generated.mid",
    title: "Model sample #042",
    layout: "falling",
    falling: { height: 420, lookahead: 3 },
  }),
);

// 5 — live generation: a toy model streams notes into a player; the widget can be re-created in another
// layout around the same player while it runs.
const genPlayer = new Player({ engine });
const genEl = document.getElementById("demo-gen")!;
let genLayout: LayoutName = "tracks+pianoroll";
let genLengthKnown = false;
const makeGen = () =>
  createMidiLane(genEl, {
    player: genPlayer,
    layout: genLayout,
    detailMode: "all",
    theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
    transport: ["play", "stop", "time", "position", "tempo", "spacer", "status", "follow", "fit", "zoomComfort", "download"],
    tracks: { laneHeight: 44, emptyText: "No instruments yet: press Generate", emptyHeaderText: "" },
    pianoRoll: { height: genLayout === "pianoroll" ? 380 : 260 },
    falling: { height: 420, lookahead: 4 },
  });
// No instruments and no length up front; bpm is optional too (without it rulers show seconds) but this toy
// model writes in bars, so the bar ruler is nicer.
const loadEmptyGen = (title: string) =>
  genPlayer.load({ notes: [], bpm: GEN_BPM, title, minDuration: genLengthKnown ? GEN_SECONDS : undefined });
void loadEmptyGen("Live generation");
let genMc = makeGen();
all.push(genMc);
{
  const btn = document.getElementById("gen-btn") as HTMLButtonElement;
  const status = document.getElementById("gen-status")!;
  const playAlong = document.getElementById("gen-play") as HTMLInputElement;
  const withAudio = document.getElementById("gen-audio") as HTMLInputElement;
  let ctrl: AbortController | null = null;
  segment("gen-len", "len", (v) => (genLengthKnown = v === "1")); // applies to the next Generate
  segment("gen-layout", "layout", (v) => {
    genLayout = v as LayoutName;
    const i = all.indexOf(genMc);
    genMc.destroy(); // the player is ours, so it (and a running generation) survives
    genMc = makeGen();
    all[i] = genMc;
  });
  btn.onclick = async () => {
    if (ctrl) return ctrl.abort();
    const c = (ctrl = new AbortController());
    void engine.init().catch(() => {}); // unlock audio inside the click so "play along" can start later
    const seed = Math.floor(Math.random() * 1e5);
    await loadEmptyGen(`Sample · seed ${seed}`);
    btn.textContent = "Stop";
    let started = false;
    let notes = 0;
    const t0 = performance.now();
    await generate(genPlayer, {
      seed,
      speed: () => 5, // generate 5× faster than realtime
      signal: c.signal,
      audio: withAudio.checked,
      onProgress: (s) => {
        notes = s.notes;
        const bar = Math.min(GEN_BARS, Math.floor((s.step - 1) / 16) + 1);
        const audio = s.audioSeconds ? ` · ${s.audioSeconds.toFixed(1)} s audio` : "";
        status.textContent = `Generating… bar ${bar}/${GEN_BARS} · ${s.notes} notes${audio} · ${Math.round(s.tokPerSec)} tok/s`;
        // start once ~1 bar is buffered, like a streaming audio player
        if (playAlong.checked && !started && s.step >= 16) {
          started = true;
          void genPlayer.play();
        }
      },
    });
    ctrl = null;
    btn.textContent = "Generate";
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    status.textContent = c.signal.aborted ? `Stopped · ${notes} notes kept` : `Done · ${notes} notes in ${secs} s · seed ${seed}`;
  };
}

// Beat grid. Simulated beat-tracker output for a rubato performance:
// the MIDI is at a steady 96 BPM, but the "performed" beats drift (slow start, push in the middle).
// We warp the MIDI timing on the grid only, so it is visibly different from the tempo-map grid.
const beats: number[] = [];
const downbeats: number[] = [];
{
  let t = 0;
  for (let i = 0; i < 12 * 4 + 1; i++) {
    beats.push(+t.toFixed(4));
    if (i % 4 === 0) downbeats.push(+t.toFixed(4));
    t += 0.625 * (1 + 0.12 * Math.sin(i / 6)); // 96 BPM ± 12 %
  }
}
const gridDemo = createMidiLane("#demo-grid", {
  midi: "./media/piano-generated.mid",
  title: "Model sample #042",
  layout: "tracks+pianoroll",
  beatGrid: { beats, downbeats },
  transport: {
    items: ["play", "stop", "time", "position", "spacer", "status", "follow", "fit", "zoomComfort", "download"],
    position: "top",
  },
  tracks: HEADER,
  pianoRoll: { height: 260 },
});
all.push(gridDemo);
function segment(id: string, attr: string, fn: (v: string) => void) {
  document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b));
      fn(b.dataset[attr]!);
    };
  });
}
// "Given beats" / "MIDI tempo" switch the shared beat source (ruler, grid, bar.beat, clip edges); "Seconds" only the ruler unit.
segment("gc-unit", "unit", (v) => {
  if (v !== "seconds") gridDemo.setBeatSource(v as "beats" | "midi");
  gridDemo.updateViews({ timeUnit: v === "seconds" ? "seconds" : "auto" });
});
segment("gc-detail", "detail", (v) => gridDemo.updateViews({ gridDetail: v as "bar" | "beat" | "sub" }));

// Tempo & metronome: same performance + beat times. Grid, bar.beat, tempo display and clicks all follow
// the player's beatSource: the given beats or the MIDI tempo map.
const metroDemo = createMidiLane("#demo-metro", {
  midi: "./media/piano-generated.mid",
  title: "Model sample #042",
  beatGrid: { beats, downbeats },
  beatSource: "beats",
  metronome: { enabled: true },
  transport: {
    items: ["play", "stop", "time", "position", "tempo", "metronome", "spacer", "status", "fit", "zoomComfort"],
    position: "top",
  },
  tracks: { laneHeight: 44 },
});
all.push(metroDemo);
segment("mt-source", "source", (v) => metroDemo.setBeatSource(v as "beats" | "midi"));
segment("mt-click", "click", (v) => metroDemo.player.setMetronome({ enabled: v === "on" }));
segment("mt-sub", "sub", (v) => metroDemo.player.setMetronome({ subdivision: +v }));
metroDemo.player.on("metronome", ({ metronome: m }) => {
  // keep the buttons in sync with the transport toggle
  const on = m.enabled ? "on" : "off";
  document.querySelectorAll<HTMLButtonElement>("#mt-click button").forEach((x) => x.classList.toggle("on", x.dataset.click === on));
});

// Results grid — many compact players sharing one engine.
const samples = [
  { url: "./media/piano-generated.mid", label: "#042 · ours", tag: "4/4 · 96 BPM", colorBy: "velocity" as const },
  { url: "./media/piano-waltz.mid", label: "#117 · ours", tag: "3/4 · 132 BPM", colorBy: "velocity" as const },
  { url: "./media/piano-generated.mid", label: "#042 · by track", tag: "track colors", colorBy: "track" as const },
  { url: "./media/band.mid", label: "band · baseline", tag: "5 tracks", colorBy: "track" as const },
];
const grid = document.getElementById("results-grid")!;
for (const s of samples) {
  const card = document.createElement("div");
  card.className = "result-card";
  card.innerHTML = `<div class="result-meta"><b>${s.label}</b><span class="pill">${s.tag}</span></div>`;
  const cell = document.createElement("div");
  card.append(cell);
  grid.append(card);
  all.push(
    createMidiLane(cell, {
      midi: s.url,
      title: s.label,
      layout: "pianoroll",
      transport: ["play", "time", "spacer", "status"],
      pianoRoll: { height: 150, colorBy: s.colorBy, showLegend: false, keyboardWidth: 36, keyLabels: "none", rulerHeight: 24 },
    }),
  );
}

// 9 — A/B compare: two widgets, one viewport (zoom / scroll), linked playheads and legend hover.
{
  const host = document.getElementById("demo-compare")!;
  const opts: MidiLaneOptions = {
    layout: "pianoroll",
    transport: ["play", "time", "title", "spacer", "follow", "fit", "zoomComfort"],
    pianoRoll: { height: 170 },
  };
  const gen = createMidiLane(host, { ...opts, midi: "./media/drums-generated.mid", title: "Generated" });
  const gt = createMidiLane(host, { ...opts, midi: "./media/drums-groundtruth.mid", title: "Groundtruth", viewport: gen.viewport });
  syncTime(gen, gt);
  linkHighlight(gen, gt);
  all.push(gen, gt);
}

// 10 — progressive loading: the six stems of a real song over a simulated slow link (demo/throttle.ts wraps fetch
// for them). The headers load with the page (preload "metadata"), so the tracks show before anything plays.
{
  const STEMS = ["vocals", "drums", "bass", "guitar", "piano", "other"];
  const DIR = "./media/stems/";
  const throttle = installThrottle((u) => u.includes("/media/stems/") && u.includes(".opus"), { kbps: 3000 });
  const ml = createMidiLane("#demo-prog", {
    engine,
    layout: "tracks",
    timeUnit: "seconds", // ruler in time (the beat grid still drives the bar.beat position and tempo display)
    transport: ["play", "stop", "time"], // the play button spins while waiting for audio
    tracks: { laneHeight: 44, clipMode: "none", emptyText: "Reading the file headers…", emptyHeaderText: "" },
  });
  all.push(ml);
  const p = ml.player;
  const btn = document.getElementById("prog-btn") as HTMLButtonElement;
  const status = document.getElementById("prog-status")!;
  segment("prog-bw", "kbps", (v) => (throttle.kbps = Number(v)));

  // beat annotations of the song (time \t beat-in-bar): ruler in bars, tempo display
  const beatGrid = fetch(`${DIR}beats.tsv`).then((r) => r.text()).then((text) => {
    const rows = text.trim().split("\n").map((l) => l.split("\t").map(Number));
    return { beats: rows.map((r) => r[0]), downbeats: rows.filter((r) => r[1] === 1).map((r) => r[0]) };
  }).catch(() => undefined);

  // file sizes, for the downloaded / total figure
  const sizes = new Map<string, number>();
  void Promise.all(STEMS.map(async (f) => {
    const r = await fetch(`${DIR}${f}.opus`, { method: "HEAD" });
    sizes.set(f, Number(r.headers.get("content-length")) || 0);
  }));
  // downloaded bytes, for the status line
  let downloaded = 0; // finished requests
  const inflight = new Set<ThrottledRequest>();
  const fmtKB = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const resetCount = () => {
    downloaded = 0;
    inflight.clear();
  };
  throttle.onRequest = (req) => inflight.add(req);
  throttle.onDone = (req) => {
    if (inflight.delete(req)) downloaded += req.received;
  };

  // status line: downloaded bytes, time from pressing play to the first sound
  let t0 = 0, firstSound = 0, run = 0;
  const showStatus = () => {
    if (!t0) return;
    let inFlight = 0;
    for (const r of inflight) inFlight += r.received;
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    const parts = [`Downloaded ${fmtKB(downloaded + inFlight)}${total ? ` / ${fmtKB(total)}` : ""}`];
    if (firstSound) parts.push(`first sound after ${((firstSound - t0) / 1000).toFixed(1)} s`);
    else parts.push(`waiting ${((performance.now() - t0) / 1000).toFixed(1)} s…`);
    if (p.buffering) parts.push("buffering");
    status.textContent = parts.join(" · ");
  };
  setInterval(showStatus, 200);
  p.on("play", () => {
    if (!t0) t0 = performance.now(); // also when started with the widget's own play button
  });
  p.on("timeupdate", () => {
    if (t0 && !firstSound && p.playing && !p.buffering && p.currentTime > 0) firstSound = performance.now();
  });

  /** (Re)load the stems: only the file headers; the audio downloads from the first play / seek. */
  const loadStems = async () => {
    // a query string per load, so nothing comes from the browser cache of an earlier run
    const v = Date.now();
    const audio = STEMS.map((f) => ({ src: `${DIR}${f}.opus?v=${v}`, name: f, subtitle: "Opus" }));
    await ml.load({
      audio,
      title: "Stems",
      beatGrid: await beatGrid,
      progressiveAudio: { preload: "metadata" },
    });
  };
  void loadStems().then(() => (status.textContent = `${p.tracks.length} tracks · ${formatTime(p.duration)} · only the file headers are loaded: press play`));

  btn.onclick = async () => {
    const my = ++run;
    void engine.initAudio(); // inside the click (autoplay policy); audio only, so no soundfont is needed
    p.pause();
    resetCount();
    t0 = performance.now();
    firstSound = 0;
    await loadStems();
    if (my === run) await ml.play();
  };
}

// 11 — compare runs: ticking / unticking a run adds / removes its lane while playing (demo/runs.ts)
all.push(setupRuns(document.getElementById("demo-runs")!, document.getElementById("runs-list")!, document.getElementById("runs-rotate") as HTMLButtonElement));

// Theme switch (the choice is shared with the playground page).
const theme = setupThemeSwitch(all);
if (theme !== "dark") for (const ml of all) ml.setTheme(theme);

// In-page links (sidebar, "Get started"): a quick scroll of fixed length. The browser's own smooth scrolling takes
// longer the further it goes, which felt slow across this long page.
{
  const DURATION = 300;
  const HEAD_GAP = 24; // px between the top (or the sticky bar) and the section heading
  const easeOut = (t: number) => 1 - (1 - t) ** 3;
  let raf = 0;
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const scrollToEl = (el: HTMLElement) => {
    stop();
    // Line up the section's heading (not its top padding) with the top of the window, or under the sticky bar the
    // sidebar becomes on narrow screens (its height varies: it wraps on phones). Re-read every frame: widgets loading
    // above can move the section.
    const head = el.querySelector<HTMLElement>(":scope > .sec-head") ?? el;
    const side = document.querySelector<HTMLElement>(".side");
    const targetY = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const bar = side && matchMedia("(max-width: 900px)").matches ? side.offsetHeight : 0;
      return Math.max(0, Math.min(max, head.getBoundingClientRect().top + scrollY - bar - HEAD_GAP));
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return scrollTo({ top: targetY(), behavior: "instant" });
    const from = scrollY;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / DURATION);
      scrollTo({ top: from + (targetY() - from) * easeOut(t), behavior: "instant" });
      raf = t < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  };
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const el = a.hash.length > 1 ? document.getElementById(decodeURIComponent(a.hash.slice(1))) : null;
    if (!el) return;
    e.preventDefault();
    history.pushState(null, "", a.hash);
    scrollToEl(el);
  });
  // the user scrolling by hand takes over
  for (const ev of ["wheel", "touchstart", "keydown"]) window.addEventListener(ev, () => raf && stop(), { passive: true });
}

// Highlight the sidebar link for the section being read.
{
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.toc a[href^="#"]')];
  const sections = links.map((a) => document.querySelector<HTMLElement>(a.hash)!);
  const toc = document.querySelector<HTMLElement>(".toc")!;
  let current = -2;
  // After a sidebar click, show that link until the jump settles (widgets loading above can still shift the page).
  let pinned = -1, pinTimer = 0;
  const show = (idx: number) => {
    if (idx === current) return;
    current = idx;
    links.forEach((a, i) => {
      a.classList.toggle("on", i === idx);
      if (i === idx) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    });
    // Keep the active link visible when the nav overflows horizontally (narrow screens).
    const a = links[idx];
    if (a && toc.scrollWidth > toc.clientWidth) {
      toc.scrollTo({ left: a.offsetLeft - toc.offsetLeft - 16, behavior: "smooth" });
    }
  };
  const update = () => {
    if (pinned >= 0) return show(pinned);
    // the current section is the last one whose top has passed a line a third down the viewport (a fixed 80 px
    // line picked the previous section whenever a heading landed just below it)
    const line = window.innerHeight * 0.33;
    let idx = -1;
    sections.forEach((s, i) => { if (s.getBoundingClientRect().top <= line) idx = i; });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) idx = sections.length - 1;
    show(idx);
  };
  links.forEach((a, i) => a.addEventListener("click", () => {
    pinned = i;
    show(i);
    clearTimeout(pinTimer);
    pinTimer = window.setTimeout(() => { pinned = -1; update(); }, 900);
  }));
  // the user scrolling by hand ends the pin right away
  for (const ev of ["wheel", "touchstart", "keydown"]) window.addEventListener(ev, () => { if (pinned >= 0) { pinned = -1; update(); } }, { passive: true });
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  // widgets grow as they load: re-check when the page height changes
  new ResizeObserver(update).observe(document.body);
  update();
}

// Shortcuts dialog: sidebar button, "Shortcuts" links, or the ? key.
{
  const dlg = document.getElementById("shortcuts-dlg") as HTMLDialogElement;
  const { open, close, toggle } = setupDialog(dlg);
  document.getElementById("shortcuts-btn")!.addEventListener("click", open);
  document.querySelectorAll("[data-open-shortcuts]").forEach((b) => b.addEventListener("click", open));
  dlg.querySelector("[data-close]")!.addEventListener("click", close);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
    e.preventDefault();
    toggle();
  });
}

highlightAll();
setupCodeBlocks();

// Expose for console tinkering.
Object.assign(window, { midilane: { all, engine, genPlayer } });
