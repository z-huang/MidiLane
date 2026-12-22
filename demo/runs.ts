// 11 — Compare runs: one song, a drum lane per model run. Ticking a run adds its lane (player.addTrack, placed in the
// list's order with `before`), unticking removes it (player.removeTrack), "Rotate order" moves a lane
// (player.moveTrack): no reload, playback goes on, and the rows animate in / out / into place.
import { createMidiLane, type MidiLane, type NoteInput, type NoteTrackInput } from "../src/index";

const BPM = 100;
const BEAT = 60 / BPM;
const BARS = 4;

interface Run {
  name: string;
  color: string;
  /** Groove settings: seeded variations of one pattern, so the runs sound related but different. */
  seed: number;
  hats: 8 | 16;
  ghost: number; // chance of a ghost snare per off-beat sixteenth
  kicks: number; // chance of an extra kick per off-beat eighth
  swing: number; // seconds the off-beat eighths are late
  jitter: number; // timing noise (s), like a model that is a bit loose
  fill: boolean; // tom fill in the last bar
}

const RUNS: Run[] = [
  { name: "Ground truth", color: "#9aa0a6", seed: 1, hats: 8, ghost: 0.15, kicks: 0.25, swing: 0, jitter: 0, fill: true },
  { name: "Baseline", color: "#e0af68", seed: 7, hats: 8, ghost: 0, kicks: 0.05, swing: 0, jitter: 0.025, fill: false },
  { name: "Ours · audio only", color: "#7aa2f7", seed: 3, hats: 16, ghost: 0.1, kicks: 0.2, swing: 0, jitter: 0.012, fill: false },
  { name: "Ours · MIDI only", color: "#bb9af7", seed: 5, hats: 8, ghost: 0.2, kicks: 0.3, swing: 0.03, jitter: 0.006, fill: true },
  { name: "Ours · full", color: "#9ece6a", seed: 11, hats: 16, ghost: 0.12, kicks: 0.25, swing: 0.012, jitter: 0.004, fill: true },
];

/** Deterministic random numbers (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A run's drums over the song (GM drum map). */
function drums(run: Run): NoteInput[] {
  const r = rng(run.seed);
  const out: NoteInput[] = [];
  const hit = (pitch: number, t: number, velocity: number) =>
    out.push({ pitch, start: Math.max(0, t + (r() - 0.5) * 2 * run.jitter), duration: 0.08, velocity: Math.round(velocity) });
  for (let bar = 0; bar < BARS; bar++) {
    const b0 = bar * 4 * BEAT;
    const fillBar = run.fill && bar === BARS - 1;
    for (let s = 0; s < 16; s++) {
      const t = b0 + (s * BEAT) / 4 + (s % 4 === 2 ? run.swing : 0);
      if (fillBar && s >= 8) {
        // toms down the kit, crash on the next downbeat
        if (s % 2 === 0) hit([50, 48, 45, 43][(s - 8) / 2], t, 96 + r() * 20);
        continue;
      }
      if (s % (16 / run.hats) === 0) hit(s === 14 ? 46 : 42, t, (s % 4 === 0 ? 80 : 58) + r() * 14);
      if (s === 0 || s === 8) hit(36, t, 110);
      else if (s % 2 === 0 && s % 4 !== 0 && r() < run.kicks) hit(36, t, 92);
      if (s === 4 || s === 12) hit(38, t, 108 + r() * 12);
      else if (s % 2 === 1 && r() < run.ghost) hit(38, t, 34 + r() * 12);
    }
    if (bar === 0 || (run.fill && bar === BARS - 1)) hit(49, bar === 0 ? 0 : BARS * 4 * BEAT - 0.001, 100);
  }
  return out;
}

/** The song the drums play over: keys and bass (C – Am – F – G). */
function song(): NoteTrackInput[] {
  const chords = [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]];
  const keys: NoteInput[] = [], bass: NoteInput[] = [];
  chords.forEach((c, bar) => {
    const b0 = bar * 4 * BEAT;
    for (const beat of [0, 1.5, 2.5]) for (const p of c) keys.push({ pitch: p, start: b0 + beat * BEAT, duration: BEAT * 0.9, velocity: 62 });
    for (const [beat, oct] of [[0, 0], [2, 0], [3.5, 12]]) bass.push({ pitch: c[0] - 24 + oct, start: b0 + beat * BEAT, duration: BEAT * 0.8, velocity: 90 });
  });
  return [
    { name: "Keys", program: 4, notes: keys, color: "#73daca" },
    { name: "Bass", program: 33, notes: bass, color: "#2ac3de" },
  ];
}

const laneOf = (run: Run): NoteTrackInput => ({ name: run.name, isDrum: true, color: run.color, notes: drums(run) });

export function setupRuns(host: HTMLElement, list: HTMLElement, rotateBtn: HTMLButtonElement): MidiLane {
  const initial = [RUNS[0], RUNS[4]];
  const ml = createMidiLane(host, {
    notes: [...song(), ...initial.map(laneOf)],
    bpm: BPM,
    title: "Compare runs",
    layout: "tracks",
    loop: true,
    transport: ["play", "stop", "time"],
    tracks: { laneHeight: 48, clipMode: "none" },
  });
  const p = ml.player;
  const laneId = (run: Run) => p.tracks.find((t) => t.name === run.name)?.id;

  // drawn once, from the initial runs (the player is still loading them here); the boxes then hold the state
  const render = () => {
    list.innerHTML = "";
    for (const run of RUNS) {
      const on = initial.includes(run);
      const label = document.createElement("label");
      label.className = "opt run-opt";
      label.innerHTML = `<input type="checkbox"${on ? " checked" : ""}><i style="background:${run.color}"></i>${run.name}`;
      label.querySelector("input")!.onchange = (e) => toggle(run, (e.target as HTMLInputElement).checked);
      list.append(label);
    }
  };
  const toggle = (run: Run, on: boolean) => {
    const id = laneId(run);
    if (!on) {
      if (id) p.removeTrack(id); // the lane collapses; playback goes on
      return;
    }
    if (id) return;
    // in the list's order: in front of the next ticked run's lane, else after the last lane
    const next = RUNS.slice(RUNS.indexOf(run) + 1).map(laneId).find(Boolean);
    p.addTrack({ ...laneOf(run), ...(next ? { before: next } : {}) }); // the lane grows in, its notes sound right away
  };
  rotateBtn.onclick = () => {
    // the last drum lane goes in front of the first: one moveTrack, the rows slide
    const lanes = p.tracks.filter((t) => RUNS.some((r) => r.name === t.name));
    if (lanes.length > 1) p.moveTrack(lanes[lanes.length - 1].id, { before: lanes[0].id });
  };
  render();
  return ml;
}
