// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { ArrangementView, type ArrangementViewOptions } from "../../src/ui/arrangement";
import { PianoRollView, type PianoRollViewOptions } from "../../src/ui/pianoroll";
import { FallingNotesView } from "../../src/ui/fallingnotes";
import { BaseView } from "../../src/ui/view";
import { Viewport } from "../../src/ui/viewport";
import { alpha, lightTheme } from "../../src/ui/theme";
import { Player } from "../../src/core/player";
import { GM_DRUM_NAMES, noteName } from "../../src/core/gm";
import { CHAR_WIDTH, fakeContextOf } from "../support/fake-canvas";
import { cc, note, smf, tempo } from "../support/midi";
import { frame, installFakeLayout, loadedPlayer, pointer, setSize, twoLaneSong } from "./dom";

let restore: () => void;
beforeAll(() => {
  restore = installFakeLayout();
  HTMLElement.prototype.setPointerCapture ??= () => {};
});
afterAll(() => restore());

let views: BaseView[] = [];
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error");
});
afterEach(() => {
  views.forEach((v) => v.destroy());
  views = [];
  document.body.replaceChildren();
  // a listener that throws is only logged by the emitter: fail the test instead
  expect(errors).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

function container(): HTMLElement {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

/** Mount a view, give its root a width and let it render. */
async function mount<V extends BaseView>(make: (el: HTMLElement) => V, width = 800): Promise<V> {
  const v = make(container());
  views.push(v);
  setSize(v.root, width);
  await frame();
  v.relayout();
  await frame();
  return v;
}
const arrangement = (player: Player, opts: Partial<ArrangementViewOptions> = {}, width = 800) =>
  mount((el) => new ArrangementView(el, { player, ...opts }), width);
const pianoRoll = (player: Player, opts: Partial<PianoRollViewOptions> = {}, width = 800) =>
  mount((el) => new PianoRollView(el, { player, ...opts }), width);
const q = <E extends HTMLElement = HTMLElement>(v: BaseView, sel: string) => v.root.querySelector<E>(sel)!;

describe("ArrangementView", () => {
  // Regression b8bc0d3: with nothing loaded, the header column and divider stay so the widget keeps its shape.
  test("empty arrangement keeps the header column and shows placeholders", async () => {
    const v = await arrangement(new Player({ mediaSession: false }));
    const row = q(v, ".ml-empty-row");
    expect(row.style.height).toBe("96px");
    const header = row.querySelector<HTMLElement>(".ml-empty-header")!;
    expect(header.style.width).toBe("260px");
    expect(header.style.display).toBe("");
    expect(header.textContent).toBe("No tracks");
    expect(row.querySelector(".ml-empty")!.textContent).toBe("Nothing loaded");
    expect(q(v, ".ml-hresize").style.display).toBe("");
  });

  test("empty arrangement options: emptyText, emptyHeaderText, emptyHeight, no headers", async () => {
    const v = await arrangement(new Player({ mediaSession: false }), { emptyText: "Drop a file", emptyHeaderText: "", emptyHeight: 40, headerWidth: 0 });
    expect(q(v, ".ml-empty").textContent).toBe("Drop a file");
    expect(q(v, ".ml-empty-header").textContent).toBe("");
    expect(q(v, ".ml-empty-header").style.display).toBe("none");
    expect(q(v, ".ml-empty-row").style.height).toBe("40px");
  });

  test("one row per track, MIDI lanes first, with header widths", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    const rows = [...v.root.querySelectorAll<HTMLElement>(".ml-row")];
    expect(rows.map((r) => r.dataset.trackId)).toEqual(["midi-0", "midi-1"]);
    expect(rows.map((r) => r.querySelector<HTMLElement>(".ml-header")!.style.width)).toEqual(["260px", "260px"]);
    expect(v.rowElement("midi-1")).toBe(rows[1]);
    expect(rows[0].querySelector(".ml-h-name")!.textContent).toBe("Piano");
  });

  test("trackFilter / trackSort", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p, { trackSort: (a, b) => b.index - a.index });
    expect(v.visibleTracks.map((t) => t.id)).toEqual(["midi-1", "midi-0"]);
    v.update({ trackFilter: (t) => t.name === "Drums" });
    expect([...v.root.querySelectorAll<HTMLElement>(".ml-row")].map((r) => r.dataset.trackId)).toEqual(["midi-1"]);
  });

  describe("pinnedTracks", () => {
    const song = () => ["A", "B", "C", "D"].map((name) => ({ name, notes: [{ pitch: 60, start: 0, end: 1 }] }));
    const rows = (v: ArrangementView) => [...v.root.querySelectorAll<HTMLElement>(".ml-row")];
    const stuck = (v: ArrangementView) => rows(v).filter((r) => r.classList.contains("ml-pinned")).map((r) => [r.dataset.trackId, r.style.top]);
    const pinnedView = async (pinnedTracks: ArrangementViewOptions["pinnedTracks"], height: number) => {
      const v = await arrangement(await loadedPlayer(song(), { bpm: 120 }), { laneHeight: 50, pinnedTracks });
      setSize(q(v, ".ml-arr-body"), 800, height);
      v.relayout();
      return v;
    };

    test("come first in their usual order and stick below each other", async () => {
      const v = await pinnedView(["midi-3", "midi-1"], 150);
      expect(v.visibleTracks.map((t) => t.id)).toEqual(["midi-1", "midi-3", "midi-0", "midi-2"]);
      expect(stuck(v)).toEqual([["midi-1", "0px"], ["midi-3", "50px"]]);
      expect(rows(v).map((r) => r.classList.contains("ml-pinned-last"))).toEqual([false, true, false, false]);
    });

    test("take a function, and change at runtime", async () => {
      const v = await pinnedView((t) => t.name === "C", 150);
      expect(stuck(v)).toEqual([["midi-2", "0px"]]);
      v.update({ pinnedTracks: [] });
      expect(stuck(v)).toEqual([]);
      expect(v.visibleTracks.map((t) => t.id)).toEqual(["midi-0", "midi-1", "midi-2", "midi-3"]);
    });

    test("leave room for one scrolling row, also after the height changes", async () => {
      const v = await pinnedView(["midi-0", "midi-1", "midi-2"], 149);
      expect(stuck(v)).toEqual([["midi-0", "0px"]]);
      expect(rows(v)[0].classList.contains("ml-pinned-last")).toBe(true);
      setSize(q(v, ".ml-arr-body"), 800, 200);
      v.relayout();
      expect(stuck(v)).toEqual([["midi-0", "0px"], ["midi-1", "50px"], ["midi-2", "100px"]]);
      expect(rows(v).map((r) => r.classList.contains("ml-pinned-last"))).toEqual([false, false, true, false]);
    });
  });

  // Rows of 48–63 px used to squeeze both header rows (name + M/S, instrument + fader + pan) into too little
  // height. Headers now pick a layout that fits the row.
  test("header density follows the row height: full / medium / compact / tiny", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const classes = async (h: number) => {
      const v = await arrangement(p, { laneHeight: h });
      const row = v.rowElement("midi-0")!;
      const out = ["ml-medium", "ml-compact", "ml-tiny"].filter((c) => row.classList.contains(c));
      expect(row.style.height).toBe(h + "px");
      v.destroy();
      return out;
    };
    expect(await classes(72)).toEqual([]);
    expect(await classes(64)).toEqual([]);
    expect(await classes(56)).toEqual(["ml-medium"]);
    expect(await classes(40)).toEqual(["ml-medium"]);
    expect(await classes(32)).toEqual(["ml-compact"]);
    expect(await classes(20)).toEqual(["ml-compact", "ml-tiny"]);
  });

  describe("clips", () => {
    const gapSong = () => [{ name: "Lead", notes: [{ pitch: 60, start: 0, end: 1 }, { pitch: 62, start: 1.5, end: 2.5 }, { pitch: 64, start: 10, end: 11 }] }];
    const spans = (v: ArrangementView, id = "midi-0") => v.computeClips(v.player.tracks.find((t) => t.id === id)!).map((c) => [c.start, c.end]);

    test("segments split at silences of ≥ clipGapBars bars and snap to bars", async () => {
      const v = await arrangement(await loadedPlayer(gapSong(), { bpm: 120 }), { clipMode: "segments" }); // 2 s per bar
      expect(spans(v)).toEqual([[0, 4], [10, 12]]);
      v.update({ clipGapBars: 5 }); // 10 s gap needed: the 7.5 s silence no longer splits
      expect(spans(v)).toEqual([[0, 12]]);
    });

    test("snapClipsToBars false keeps note edges; touching snapped spans merge", async () => {
      const v = await arrangement(await loadedPlayer(gapSong(), { bpm: 120 }), { clipMode: "segments", snapClipsToBars: false });
      expect(spans(v)).toEqual([[0, 2.5], [10, 11]]);
      v.update({ snapClipsToBars: true, clipGapBars: 1 }); // gaps 0.5 s → one span; 7.5 s gap → split
      expect(spans(v)).toEqual([[0, 4], [10, 12]]);
    });

    test("clipMode defaults to none: no clip boxes for MIDI or audio tracks", async () => {
      const v = await arrangement(await loadedPlayer(gapSong(), { bpm: 120 }));
      expect(spans(v)).toEqual([]);
      const audio = { kind: "audio", offset: 0, duration: 5, name: "Take" } as unknown as Parameters<ArrangementView["computeClips"]>[0];
      expect(v.computeClips(audio)).toEqual([]);
    });

    test("single / full / none", async () => {
      const v = await arrangement(await loadedPlayer(gapSong(), { bpm: 120 }), { clipMode: "single" });
      expect(spans(v)).toEqual([[0, 12]]);
      v.update({ clipMode: "full", snapClipsToBars: false });
      expect(spans(v)).toEqual([[0, v.player.duration]]);
      v.update({ clipMode: "none" });
      expect(spans(v)).toEqual([]);
    });

    test("without tempo (seconds), clips are not snapped; labels from clipLabel", async () => {
      const v = await arrangement(await loadedPlayer(gapSong()), { clipMode: "segments", clipLabel: (t, i, n) => `${t.name} ${i + 1}/${n}` });
      const clips = v.computeClips(v.player.tracks[0]);
      expect(clips.map((c) => c.label)).toEqual(["Lead 1/2", "Lead 2/2"]);
      expect(clips[0].end).toBe(2.5);
    });

    test("a zero-length song (empty lane) has no clips and draws without errors", async () => {
      const p = await loadedPlayer([{ name: "Empty", notes: [] }]);
      expect(p.duration).toBe(0);
      const v = await arrangement(p);
      expect(spans(v)).toEqual([]);
      expect(v.viewport.duration).toBe(0);
      expect(Number.isFinite(v.viewport.pxPerSecond)).toBe(true);
    });
  });

  describe("selection", () => {
    test("clicking a header selects its track and calls onTrackSelect; controls don't", async () => {
      const onTrackSelect = vi.fn();
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { onTrackSelect });
      const row = v.rowElement("midi-1")!;
      pointer(row.querySelector(".ml-mute")!, "pointerdown");
      expect(v.selectedTrack).toBeNull();
      pointer(row.querySelector(".ml-h-name")!, "pointerdown");
      expect(v.selectedTrack?.id).toBe("midi-1");
      expect(row.classList.contains("ml-selected")).toBe(true);
      expect(onTrackSelect).toHaveBeenCalledWith(v.selectedTrack);
      v.select(null, false);
      expect(row.classList.contains("ml-selected")).toBe(false);
      expect(onTrackSelect).toHaveBeenCalledTimes(1);
    });

    test("selectable: false", async () => {
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { selectable: false });
      pointer(v.rowElement("midi-0")!.querySelector(".ml-h-name")!, "pointerdown");
      expect(v.selectedTrack).toBeNull();
    });
  });

  // Regression b0cb44f: update({ maxHeight }) must resize the scroll area right away.
  test("maxHeight applies on construction and on update", async () => {
    const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { maxHeight: 100 });
    const body = q(v, ".ml-arr-body");
    expect(body.style.maxHeight).toBe("100px");
    v.update({ maxHeight: 300 });
    expect(body.style.maxHeight).toBe("300px");
    v.update({ maxHeight: undefined });
    expect(body.style.maxHeight).toBe("");
  });

  describe("header column", () => {
    test("narrow mode below narrowHeaderWidth (default 210); 0 = never", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await arrangement(p, { headerWidth: 180 });
      expect(v.root.classList.contains("ml-h-narrow")).toBe(true);
      // f87b47c: the instrument name is still in the narrow header
      expect(v.rowElement("midi-0")!.querySelector(".ml-h-sub")!.textContent).toBe("Acoustic Grand Piano");
      v.setHeaderWidth(260);
      expect(v.root.classList.contains("ml-h-narrow")).toBe(false);
      v.update({ headerWidth: 150, narrowHeaderWidth: 0 });
      expect(v.root.classList.contains("ml-h-narrow")).toBe(false);
    });

    test("maxHeaderFraction caps the header in narrow widgets (at least 80 px)", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await arrangement(p, {}, 400);
      expect(v.headerWidth).toBe(160);
      expect(v.headerCapped).toBe(true);
      expect(v.rowElement("midi-0")!.querySelector<HTMLElement>(".ml-header")!.style.width).toBe("160px");
      setSize(v.root, 100);
      v.relayout();
      expect(v.headerWidth).toBe(80);
      v.update({ maxHeaderFraction: 1 });
      expect(v.headerWidth).toBe(260);
      expect(v.headerCapped).toBe(false);
    });

    test("the content width (viewport width) excludes the header", async () => {
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }));
      expect(v.viewport.width).toBe(800 - 260);
    });

    test("setHeaderWidth clamps to min / max and reports", async () => {
      const onHeaderResize = vi.fn();
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { onHeaderResize, maxHeaderFraction: 1, maxHeaderWidth: 400 });
      v.setHeaderWidth(10);
      expect(v.headerWidth).toBe(120);
      v.setHeaderWidth(5000);
      expect(v.headerWidth).toBe(400);
      expect(onHeaderResize.mock.calls.map((c) => c[0])).toEqual([120, 400]);
    });

    // c6c36b3: drag the edge to resize; below half of minHeaderWidth it collapses; dragging back reopens.
    test("dragging the edge resizes, collapses and reopens the headers", async () => {
      const onHeaderToggle = vi.fn();
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { onHeaderToggle, maxHeaderFraction: 1 });
      const edge = q(v, ".ml-hresize");
      pointer(edge, "pointerdown", { clientX: 260 });
      pointer(edge, "pointermove", { clientX: 300 });
      expect(v.headerWidth).toBe(300);
      pointer(edge, "pointermove", { clientX: 20 }); // 20 px < 60: collapse
      expect(v.headerWidth).toBe(0);
      expect(onHeaderToggle).toHaveBeenLastCalledWith(false);
      expect(edge.style.display).toBe(""); // kept while dragging
      pointer(edge, "pointermove", { clientX: 200 });
      expect(v.headerWidth).toBe(200);
      expect(onHeaderToggle).toHaveBeenLastCalledWith(true);
      pointer(edge, "pointermove", { clientX: 0 });
      pointer(edge, "pointerup", { clientX: 0 });
      expect(v.headerWidth).toBe(0);
      expect(edge.classList.contains("ml-hresize-edge")).toBe(true); // edge handle while hidden
      // released while hidden: the width from before the drag comes back when shown again
      edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(v.headerWidth).toBe(260);
      expect(onHeaderToggle).toHaveBeenLastCalledWith(true);
    });

    test("collapsibleHeader: false never hides; double-click resets the width", async () => {
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { collapsibleHeader: false, maxHeaderFraction: 1 });
      const edge = q(v, ".ml-hresize");
      pointer(edge, "pointerdown", { clientX: 260 });
      pointer(edge, "pointermove", { clientX: 0 });
      pointer(edge, "pointerup", { clientX: 0 });
      expect(v.headerWidth).toBe(120);
      edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(v.headerWidth).toBe(260);
    });

    test("hidden headers: no edge handle when headerEdgeHandle is false", async () => {
      const v = await arrangement(await loadedPlayer(twoLaneSong(), { bpm: 120 }), { showHeaders: false, headerEdgeHandle: false });
      expect(v.headerWidth).toBe(0);
      expect(q(v, ".ml-hresize").style.display).toBe("none");
      expect(q(v, ".ml-corner").style.display).toBe("none");
    });
  });

  // Regression a5d28eb: waveform.symmetric mirrors each column's absolute peak about the center line.
  test("waveform symmetric option mirrors one-sided audio", async () => {
    const p = new Player({ mediaSession: false });
    p.appendAudio("Wave", new Float32Array(4410).fill(0.5)); // 0.1 s, all positive
    const lowest = async (symmetric?: boolean) => {
      const v = await arrangement(p, { clipMode: "none", showGrid: false, waveformAnimation: 0, waveform: { symmetric } });
      setSize(v.rowElement("audio-0")!.querySelector(".ml-lane")!, 540);
      v.relayout();
      await frame();
      const ctx = fakeContextOf(v.rowElement("audio-0")!.querySelector("canvas")!);
      const ys = ctx.callsOf("lineTo").map((c) => c.args[1] as number);
      v.destroy();
      return Math.max(...ys);
    };
    const mid = 3 + (71 - 6) / 2; // pad 3, row height 72 → canvas 71
    expect(await lowest()).toBeLessThanOrEqual(mid + 0.5 + 1e-6); // only the positive half is drawn
    expect(await lowest(true)).toBeGreaterThan(mid + 20); // mirrored below the center line
  });

  // Guards: a near-silent audio track was scaled to its own peak and looked as loud as the others.
  test("waveform normalize: one scale for all audio tracks, or per track", async () => {
    const p = new Player({ mediaSession: false });
    p.appendAudio("Loud", new Float32Array(4410).fill(0.5));
    p.appendAudio("Quiet", new Float32Array(4410).fill(0.05));
    p.appendAudio("Silent", new Float32Array(4410));
    const heights = async (normalize?: boolean | "track") => {
      const v = await arrangement(p, { clipMode: "none", showGrid: false, waveformAnimation: 0, waveform: { normalize, gain: 1 } });
      const lanes = ["audio-0", "audio-1", "audio-2"].map((id) => v.rowElement(id)!);
      for (const el of lanes) setSize(el.querySelector(".ml-lane")!, 540);
      v.relayout();
      await frame();
      const half = (71 - 6) / 2, mid = 3 + half; // pad 3, row height 72 → canvas 71
      const out = lanes.map((el) => {
        const ys = fakeContextOf(el.querySelector("canvas")!).callsOf("lineTo").map((c) => c.args[1] as number);
        return (mid - Math.min(...ys)) / half;
      });
      v.destroy();
      return out;
    };
    const flat = 0.5 / ((71 - 6) / 2); // silence: a hairline
    const close = (got: number[], want: number[]) => got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 5));
    close(await heights(), [1, 0.1, flat]);
    close(await heights("track"), [1, 1, flat]);
    close(await heights(false), [0.5, 0.05, flat]);
  });
});

describe("mouse drag on the timeline scrubs", () => {
  // Guards: a mouse drag on the piano roll's note grid / the arrangement's lanes scrubs like the ruler (it used to
  // seek once on press and ignore the drag); a plain click only seeks (no scrub hold); touch drags still pan.
  const drag = async (make: (p: Player) => Promise<BaseView>, sel: string) => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await make(p);
    const el = q(v, sel);
    const scrubs: boolean[] = [];
    p.on("scrub", (e) => scrubs.push(e.active));
    return { p, v, el, scrubs, at: (x: number) => v.viewport.xToTime(x - el.getBoundingClientRect().left) };
  };

  for (const [name, make, sel] of [
    ["piano roll note grid", (p: Player) => pianoRoll(p), ".ml-pr-grid"],
    ["arrangement lane", (p: Player) => arrangement(p), ".ml-lane"],
  ] as const) {
    test(name, async () => {
      const { p, el, scrubs, at } = await drag(make, sel);
      const left = el.getBoundingClientRect().left;
      pointer(el, "pointerdown", { clientX: left + 100 });
      expect(p.currentTime).toBeCloseTo(at(left + 100));
      pointer(el, "pointerup", { clientX: left + 100 });
      expect(scrubs).toEqual([]); // a click seeks without holding playback

      pointer(el, "pointerdown", { clientX: left + 100 });
      pointer(el, "pointermove", { clientX: left + 101 }); // under the 3 px threshold: still a click
      expect(scrubs).toEqual([]);
      pointer(el, "pointermove", { clientX: left + 300, buttons: 1 });
      expect(scrubs).toEqual([true]);
      expect(p.currentTime).toBeCloseTo(at(left + 300));
      pointer(el, "pointerup", { clientX: left + 300 });
      expect(scrubs).toEqual([true, false]);
      pointer(el, "pointermove", { clientX: left + 400 }); // released: moves no longer seek
      expect(p.currentTime).toBeCloseTo(at(left + 300));
    });
  }

  test("touch drag on the note grid does not scrub (it pans)", async () => {
    const { p, el, scrubs } = await drag((pl) => pianoRoll(pl), ".ml-pr-grid");
    const left = el.getBoundingClientRect().left;
    const t0 = p.currentTime;
    pointer(el, "pointerdown", { clientX: left + 300, pointerType: "touch" });
    pointer(el, "pointermove", { clientX: left + 100, pointerType: "touch" });
    pointer(el, "pointerup", { clientX: left + 100, pointerType: "touch" });
    expect(scrubs).toEqual([]);
    expect(p.currentTime).toBe(t0);
  });

  test("clickToSeek: false turns the drag off too", async () => {
    const { p, el, scrubs } = await drag((pl) => pianoRoll(pl, { clickToSeek: false }), ".ml-pr-grid");
    const left = el.getBoundingClientRect().left;
    pointer(el, "pointerdown", { clientX: left + 100 });
    pointer(el, "pointermove", { clientX: left + 300, buttons: 1 });
    pointer(el, "pointerup", { clientX: left + 300 });
    expect(scrubs).toEqual([]);
    expect(p.currentTime).toBe(0);
  });
});

describe("PianoRollView", () => {
  const keyLabels = (v: PianoRollView) => fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-keys canvas")!).texts();
  const freshLabels = async (v: PianoRollView) => {
    const ctx = fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-keys canvas")!);
    ctx.reset();
    v.relayout();
    await frame();
    return keyLabels(v);
  };

  // Regression 9f979b0: usedPitchesOnly gives rows only to pitches that have notes.
  test("usedPitchesOnly: one labelled row per used pitch, top to bottom", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p, { tracks: ["midi-1"], usedPitchesOnly: true });
    expect(await freshLabels(v)).toEqual([42, 38, 36].map((n) => GM_DRUM_NAMES[n]));
  });

  test("usedPitchesOnly 'drums' only applies while every shown track is a drum track", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p, { tracks: ["midi-1"], usedPitchesOnly: "drums" });
    expect(await freshLabels(v)).toHaveLength(3);
    v.update({ tracks: undefined });
    const labels = await freshLabels(v);
    expect(labels.every((l) => /^C-?\d$/.test(l))).toBe(true); // full keyboard, C labels only
  });

  // Drum kits aren't scales: a drum-only roll used to draw a piano (black-key stubs cutting the names, empty rows
  // Drum hits have no meaningful length: the default draws a dot centered on the onset, sized by the zoom.
  describe("drumStyle", () => {
    const notesCtx = async (v: PianoRollView) => {
      const ctx = fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-grid canvas")!);
      ctx.reset();
      v.relayout();
      await frame();
      return ctx;
    };

    test("default 'dots': one dot per drum hit, centered on the onset, melodic notes stay bars", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { viewport: new Viewport({ zoomAnimationMs: 0 }) });
      v.viewport.setView(0, 100);
      const ctx = await notesCtx(v);
      const arcs = ctx.callsOf("arc");
      expect(arcs.map((c) => c.args[0])).toEqual([0, 1, 3.5].map((t) => v.viewport.timeToX(t)));
      expect(arcs.every((c) => (c.args[2] as number) <= 6)).toBe(true);
      expect(ctx.callsOf("moveTo").length).toBeGreaterThanOrEqual(3); // the three piano notes (roundRect)
    });

    test("dots shrink as the view zooms out", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { tracks: ["midi-1"], viewport: new Viewport({ zoomAnimationMs: 0 }) }, 200);
      v.viewport.setView(0, 300);
      const big = (await notesCtx(v)).callsOf("arc")[0].args[2] as number;
      v.viewport.setView(0, 1); // clamped to the fitted zoom (~30 px/s)
      const small = (await notesCtx(v)).callsOf("arc")[0].args[2] as number;
      expect(big).toBe(6);
      expect(small).toBeLessThan(2);
    });

    test("'bars' and 'diamonds' draw no dots", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      for (const drumStyle of ["bars", "diamonds"] as const) {
        const v = await pianoRoll(p, { tracks: ["midi-1"], drumStyle });
        expect((await notesCtx(v)).callsOf("arc")).toHaveLength(0);
      }
    });
  });

  // for unused pitches, names truncated at a fixed 118 px). Now it's a fitted list of the kit pieces in use.
  describe("drum tracks: keyStyle 'drums'", () => {
    const keysCtx = (v: PianoRollView) => fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-keys canvas")!);
    const redraw = async (v: PianoRollView) => {
      const ctx = keysCtx(v);
      ctx.reset();
      v.relayout();
      await frame();
      return ctx;
    };

    // Regression: switching songs with Player.clear() (then load()) flashed a default piano range (C3–C5 padded to
    // the height) in a drum roll while the next song loaded: the emptied lanes have no notes to pack rows from.
    test("between songs (clear() until the next load) the kit rows stay; the next song's rows replace them", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { tracks: ["midi-1"], theme: lightTheme });
      const names = [42, 38, 36].map((n) => GM_DRUM_NAMES[n]);
      p.clear();
      await frame();
      const ctx = await redraw(v);
      expect(ctx.texts()).toEqual(names);
      expect(ctx.calls.some((c) => c.fillStyle === lightTheme.keyWhite || c.fillStyle === lightTheme.keyBlack)).toBe(false);
      await p.load({ notes: [{ name: "Piano", program: 0, notes: [] }, { name: "Drums", isDrum: true, notes: [{ pitch: 49, start: 0, duration: 0.1 }] }] });
      await frame();
      expect((await redraw(v)).texts()).toEqual([GM_DRUM_NAMES[49]]);
    });

    test("default: packed rows of the used kit pieces, no piano keys, left-aligned full names", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { tracks: ["midi-1"], theme: lightTheme });
      const ctx = await redraw(v);
      const names = [42, 38, 36].map((n) => GM_DRUM_NAMES[n]);
      expect(ctx.texts()).toEqual(names); // no "…": the column fits them
      expect(ctx.callsOf("fillText").every((c) => c.args[1] === 10)).toBe(true);
      expect(ctx.calls.some((c) => c.fillStyle === lightTheme.keyWhite || c.fillStyle === lightTheme.keyBlack)).toBe(false);
      const longest = Math.max(...names.map((n) => n.length * CHAR_WIDTH));
      const kw = parseFloat(q(v, ".ml-pr-keys").style.width);
      expect(kw).toBeGreaterThanOrEqual(longest + 16);
      expect(kw).toBeLessThanOrEqual(180);
    });

    test("a small kit fills more of the height: packed rows grow up to 48 px (was 18 px, leaving the area empty)", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { tracks: ["midi-1"], height: 300 });
      const ys = (await redraw(v)).callsOf("fillText").map((c) => c.args[2] as number);
      expect(ys[1] - ys[0]).toBe(48);
      v.update({ maxNoteHeight: 18 }); // an explicit cap still wins
      const capped = (await redraw(v)).callsOf("fillText").map((c) => c.args[2] as number);
      expect(capped[1] - capped[0]).toBe(18);
    });

    test("usedPitchesOnly: false keeps every pitch in range, still as a list (kit pieces named, no keys)", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { tracks: ["midi-1"], usedPitchesOnly: false, theme: lightTheme });
      const ctx = await redraw(v);
      expect(ctx.texts().length).toBeGreaterThan(3);
      expect(ctx.texts()).toEqual(expect.arrayContaining([GM_DRUM_NAMES[36], GM_DRUM_NAMES[38], GM_DRUM_NAMES[42]]));
      expect(ctx.calls.some((c) => c.fillStyle === lightTheme.keyBlack)).toBe(false);
    });

    test("an explicit keyStyle 'piano' is respected; mixed drum + melodic rolls keep the piano", async () => {
      const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
      const v = await pianoRoll(p, { tracks: ["midi-1"], usedPitchesOnly: false, keyStyle: "piano", theme: lightTheme });
      expect((await redraw(v)).calls.some((c) => c.fillStyle === lightTheme.keyBlack)).toBe(true);
      v.update({ tracks: undefined, keyStyle: undefined });
      expect((await redraw(v)).calls.some((c) => c.fillStyle === lightTheme.keyBlack)).toBe(true);
      expect(q(v, ".ml-pr-keys").style.width).toBe("64px");
    });
  });

  // 972a1a4: keyPadding "auto" pads the note range until rows reach maxNoteHeight, filling the height.
  test("keyPadding 'auto' fills the height with context keys around the notes", async () => {
    const p = await loadedPlayer([{ name: "Lead", notes: [60, 62, 64, 65, 67].map((pitch, i) => ({ pitch, start: i, end: i + 1 })) }]);
    const v = await pianoRoll(p, { keyLabels: "all", height: 380 });
    // 380 px / 18 px → 22 rows; notes span 60..67 (8 rows) → 7 extra keys on each side
    const labels = await freshLabels(v);
    expect(labels).toHaveLength(22);
    expect(labels[0]).toBe(noteName(74, 4));
    expect(labels[21]).toBe(noteName(53, 4));
    v.update({ keyPadding: 2 }); // fixed padding: at least two octaves
    const fixed = await freshLabels(v);
    expect(fixed).toHaveLength(25);
    expect(fixed[0]).toBe(noteName(76, 4));
  });

  describe("showPedals", () => {
    const pedalSong = () =>
      smf([[tempo(0, 120), ...note(0, 1920, 0, 60), cc(0, 0, 64, 127), cc(960, 0, 64, 0), cc(480, 0, 67, 127), cc(720, 0, 67, 0)]]);
    const midiPlayer = async () => {
      const p = new Player({ mediaSession: false });
      await p.load({ midi: pedalSong() });
      return p;
    };
    const notesCtx = (v: PianoRollView) => fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-grid canvas")!);

    test("default: no strip, the body keeps `height`", async () => {
      const v = await pianoRoll(await midiPlayer(), { height: 300 });
      expect(q(v, ".ml-pr-body").style.height).toBe("300px");
      expect(keyLabels(v)).not.toContain("Ped.");
    });

    test("true: one labelled row per pedal type below the note area; the spans are drawn there", async () => {
      const v = await pianoRoll(await midiPlayer(), { height: 300, showPedals: true, pedalHeight: 16 });
      expect(q(v, ".ml-pr-body").style.height).toBe("332px");
      expect(await freshLabels(v)).toEqual(expect.arrayContaining(["Ped.", "Soft"]));
      expect(keyLabels(v)).not.toContain("Sost."); // no sostenuto data → no row
      const ctx = notesCtx(v);
      ctx.reset();
      v.relayout();
      await frame();
      const color = (v as unknown as { colorOf(t: unknown): { light: string } }).colorOf(v.player.tracks[0]).light;
      // roundRect paths start with moveTo(x + r, y)
      const spans = ctx.callsOf("moveTo").filter((c) => (c.args[1] as number) >= 300);
      expect(spans).toHaveLength(2);
      expect(spans.every((c) => c.fillStyle === color)).toBe(true);
      const [ped, soft] = spans.sort((a, b) => (a.args[1] as number) - (b.args[1] as number));
      expect(ped.args[1]).toBeLessThan(316); // first row: sustain
      expect(soft.args[1]).toBeGreaterThanOrEqual(316);
      expect((soft.args[0] as number) - (ped.args[0] as number)).toBeCloseTo(v.viewport.timeToX(0.5) - v.viewport.timeToX(0), 3);
    });

    test("an array picks the types; the tooltip names the pedal", async () => {
      const v = await pianoRoll(await midiPlayer(), { height: 300, showPedals: ["soft"], pedalHeight: 16 });
      expect(q(v, ".ml-pr-body").style.height).toBe("316px");
      const labels = await freshLabels(v);
      expect(labels).toContain("Soft");
      expect(labels).not.toContain("Ped.");
      const grid = q(v, ".ml-pr-grid");
      const x = v.viewport.timeToX(0.6);
      pointer(grid, "pointermove", { clientX: x, clientY: 308, pointerType: "mouse" });
      const tip = document.querySelector<HTMLElement>(".ml-tooltip")!;
      expect(tip.style.display).toBe("");
      expect(tip.textContent).toContain("Soft pedal");
    });
  });

  test("keyRange 'full' / fixed and middleCOctave", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p, { keyRange: [48, 72], middleCOctave: 3, height: 500 });
    expect(await freshLabels(v)).toEqual(["C4", "C3", "C2"]);
    v.update({ keyRange: "full", noteHeight: 10 }); // 128 rows overflow: only the visible (top) rows are labelled
    expect((await freshLabels(v)).slice(0, 2)).toEqual(["C8", "C7"]);
  });

  // Regression b0cb44f: labels are cut to the keyboard; black-key labels sit beside the key when they fit,
  // otherwise inside it, never across both.
  test("key labels are fitted to the keyboard width", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p, { tracks: ["midi-1"], usedPitchesOnly: true, keyboardWidth: 50 });
    const labels = await freshLabels(v);
    expect(labels).toHaveLength(3);
    for (const l of labels) expect(l.length * CHAR_WIDTH).toBeLessThanOrEqual(50 - 10);
    expect(labels.some((l) => l.endsWith("…"))).toBe(true);
  });

  test("black-key labels: in the white area on wide keyboards, inside the key on narrow ones", async () => {
    const p = await loadedPlayer([{ name: "Lead", notes: [{ pitch: 61, start: 0, end: 1 }] }]);
    const labelX = async (keyboardWidth: number) => {
      const v = await pianoRoll(p, { keyLabels: "all", keyStyle: "piano", keyRange: [60, 62], keyboardWidth, height: 60 });
      const ctx = fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-keys canvas")!);
      ctx.reset();
      v.relayout();
      await frame();
      const call = ctx.callsOf("fillText").find((c) => c.args[0] === "C#4")!;
      v.destroy();
      return call.args[1] as number;
    };
    expect(await labelX(120)).toBe(120 - 5); // right edge of the white area
    const blackW = Math.round(Math.min(48 * 0.62, 40));
    expect(await labelX(48)).toBe(blackW - 5); // inside the black key
  });

  test("legend: automatic with ≥ 2 tracks; click mutes, alt-click solos", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    const legend = q(v, ".ml-legend");
    expect(legend.style.display).toBe("");
    const chips = [...legend.querySelectorAll<HTMLElement>(".ml-chip")];
    expect(chips.map((c) => c.textContent)).toEqual(["Piano", "Drums"]);
    chips[0].click();
    expect(p.getMixer("midi-0").muted).toBe(true);
    expect(legend.querySelector('[data-track-id="midi-0"]')!.classList.contains("ml-off")).toBe(true); // re-rendered on mixer change
    legend.querySelector<HTMLElement>('[data-track-id="midi-1"]')!.dispatchEvent(new MouseEvent("click", { altKey: true }));
    expect(p.getMixer("midi-1").solo).toBe(true);
    v.update({ tracks: ["midi-0"] });
    expect(legend.style.display).toBe("none");
  });

  // Legend chips used to be mouse-only divs, and the re-render on every mixer change dropped focus.
  test("legend chips work from the keyboard: Enter mutes (alt+Enter solos) and focus survives the re-render", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    const chip = () => q(v, '.ml-legend [data-track-id="midi-0"]');
    expect([chip().getAttribute("role"), chip().tabIndex]).toEqual(["button", 0]);
    chip().focus();
    chip().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(p.getMixer("midi-0").muted).toBe(true);
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(chip()); // a new element, focused again
    chip().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", altKey: true, bubbles: true }));
    expect(p.getMixer("midi-0").solo).toBe(true);
  });

  test("sidebar: headers per track; a click focuses the track, a second click unfocuses", async () => {
    const onTrackSelect = vi.fn();
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p, { sidebar: true, onTrackSelect });
    expect(q(v, ".ml-legend").style.display).toBe("none"); // the sidebar replaces the legend
    expect(v.sidebarWidth).toBe(220);
    const rows = () => [...v.root.querySelectorAll<HTMLElement>(".ml-pr-sidebar .ml-row")];
    expect(rows().map((r) => r.dataset.trackId)).toEqual(["midi-0", "midi-1"]);
    rows()[1].querySelector<HTMLElement>(".ml-h-name")!.click();
    expect(v.focusTrackId).toBe("midi-1");
    expect(onTrackSelect).toHaveBeenLastCalledWith(p.tracks[1]);
    expect(rows()[1].classList.contains("ml-selected")).toBe(true);
    rows()[1].querySelector<HTMLElement>(".ml-h-name")!.click();
    expect(v.focusTrackId).toBeNull();
    expect(onTrackSelect).toHaveBeenLastCalledWith(null);
    rows()[0].querySelector<HTMLElement>(".ml-mute")!.click(); // a control: no focus change
    expect(v.focusTrackId).toBeNull();
    expect(p.getMixer("midi-0").muted).toBe(true);
  });

  test("sidebar width: capped at 40 % of the view, narrow mode under 210 px, drag to collapse", async () => {
    const onSidebarToggle = vi.fn();
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p, { sidebar: true, onSidebarToggle }, 500);
    expect(v.sidebarWidth).toBe(200);
    expect(v.root.classList.contains("ml-h-narrow")).toBe(true);
    expect(v.viewport.width).toBe(500 - 200 - 64);
    const edge = q(v, ".ml-hresize");
    pointer(edge, "pointerdown", { clientX: 200 });
    pointer(edge, "pointermove", { clientX: 10 });
    pointer(edge, "pointerup", { clientX: 10 });
    expect(v.sidebarWidth).toBe(0);
    expect(onSidebarToggle).toHaveBeenCalledWith(false);
    edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(v.sidebarWidth).toBe(200);
    expect(onSidebarToggle).toHaveBeenLastCalledWith(true);
  });

  test("highlightTrack notifies listeners with the shown track (or null)", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    const fn = vi.fn();
    const off = v.onHighlightChange(fn);
    v.highlightTrack("midi-1");
    expect(v.highlightedTrackId).toBe("midi-1");
    expect(fn).toHaveBeenLastCalledWith("midi-1", p.tracks[1]);
    expect(q(v, '.ml-chip[data-track-id="midi-1"]').classList.contains("ml-hot")).toBe(true);
    v.highlightTrack("midi-1"); // unchanged: no event
    expect(fn).toHaveBeenCalledTimes(1);
    v.highlightTrack("nope");
    expect(fn).toHaveBeenLastCalledWith("nope", null);
    off();
    v.highlightTrack(null);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test("hovering a legend chip emphasizes its track (legendHoverHighlight)", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    const chip = q(v, '.ml-chip[data-track-id="midi-0"]');
    chip.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(v.highlightedTrackId).toBe("midi-0");
    q(v, ".ml-legend").dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    expect(v.highlightedTrackId).toBeNull();
    v.update({ legendHoverHighlight: false });
    q(v, '.ml-chip[data-track-id="midi-0"]').dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(v.highlightedTrackId).toBeNull();
  });

  test("destroy removes the tooltip from <body> and the root", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    expect(document.querySelectorAll(".ml-tooltip")).toHaveLength(1);
    v.destroy();
    expect(document.querySelectorAll(".ml-tooltip")).toHaveLength(0);
    expect(v.root.isConnected).toBe(false);
  });
});

describe("FallingNotesView", () => {
  test("auto key range: whole octaves, at least three, drums ignored", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await mount((el) => new FallingNotesView(el, { player: p }), 600);
    const ctx = fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-fall-keys canvas")!);
    ctx.reset();
    v.relayout();
    await frame();
    expect(ctx.texts()).toEqual(["C3", "C4", "C5", "C6"]); // 60..67 → C3..C6
  });

  test("zoom changes the fall speed within limits; legend with ≥ 2 tracks; hideDrums", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await mount((el) => new FallingNotesView(el, { player: p, lookahead: 3 }), 600);
    const lookahead = () => (v as unknown as { lookahead: number }).lookahead;
    v.zoom(1.5);
    expect(lookahead()).toBeCloseTo(2, 9);
    v.zoom(1000);
    expect(lookahead()).toBe(0.5);
    v.zoom(1e-6);
    expect(lookahead()).toBe(30);
    expect(q(v, ".ml-legend").style.display).toBe("");
    v.update({ hideDrums: true });
    expect(q(v, ".ml-legend").style.display).toBe("none");
  });
});

// It used to flash in the theme's `keyActive` blue, which looked like the first track's color.
describe("a clicked key lights up in the color of the track it sounds as", () => {
  const colors: Record<string, string> = { "midi-0": "#112233", "midi-1": "#445566" };
  const press = async (v: BaseView, keys: string, x: number, y: number) => {
    const heard = vi.spyOn(v["player"], "previewNote").mockResolvedValue();
    const el = q(v, keys);
    v["player"].seek(4); // the end: no note is sounding, so only the clicked key is lit
    await frame();
    const canvases = [...el.querySelectorAll("canvas")].map((c) => fakeContextOf(c));
    canvases.forEach((c) => c.reset());
    pointer(el, "pointerdown", { clientX: x, clientY: y });
    pointer(el, "pointerup", { clientX: x, clientY: y });
    return { track: heard.mock.calls[0]?.[1], used: canvases.flatMap((c) => c.calls.map((k) => k.fillStyle)) };
  };
  const trackColor = (t: { id: string }) => ({ base: "#000001", light: colors[t.id] });
  const lit = (color: string) => alpha(color, 0.85); // how a lit key is painted

  test("piano roll: the focused track, else the first shown", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    for (const [focusTrackId, id] of [["midi-1", "midi-1"], [null, "midi-0"], ["audio-0", "midi-0"]] as const) {
      const v = await pianoRoll(p, { focusTrackId, trackColor, keyStyle: "piano" });
      const r = await press(v, ".ml-pr-keys", 5, 100);
      expect(r.track).toBe(id);
      expect(r.used).toContain(lit(colors[id]));
      expect(r.used).not.toContain(lit(colors[id === "midi-0" ? "midi-1" : "midi-0"]));
      expect(r.used).not.toContain(lit(v.theme.keyActive));
      vi.restoreAllMocks();
    }
  });

  test("falling notes: the first shown track", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await mount((el) => new FallingNotesView(el, { player: p, trackColor }));
    const r = await press(v, ".ml-fall-keys", 100, 40);
    expect(r.track).toBe("midi-0");
    expect(r.used).toContain(lit(colors["midi-0"]));
    expect(r.used).not.toContain(lit(v.theme.keyActive));
  });
});

describe("shared viewport (regression 48c157e)", () => {
  // Views sharing a viewport with a narrower one must draw (playhead, notes) up to their own width.
  test("each view shows its playhead and notes up to its own content width", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const vp = new Viewport({ zoomAnimationMs: 0 });
    const narrow = await pianoRoll(p, { viewport: vp }, 500);
    const wide = await pianoRoll(p, { viewport: vp }, 800);
    expect(vp.width).toBe(500 - 64);
    vp.setView(0, 200);
    p.mirrorTime(3.5, false); // x = 700
    await frame();
    expect(q(narrow, ".ml-playhead").style.visibility).toBe("hidden");
    expect(q(wide, ".ml-playhead").style.visibility).toBe("visible");
    // the drum hit at 3.5 s (x = 700) is drawn in the wide view only
    const hitAt700 = (v: PianoRollView) =>
      fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-grid canvas")!).callsOf("arc").some((c) => (c.args[0] as number) >= 699 && (c.args[0] as number) <= 703);
    for (const v of [narrow, wide]) fakeContextOf(v.root.querySelector<HTMLCanvasElement>(".ml-pr-grid canvas")!).reset();
    vp.setView(0, 200 + 1e-9);
    await frame();
    expect(hitAt700(narrow)).toBe(false);
    expect(hitAt700(wide)).toBe(true);
  });

  test("resizing a view to 0 width (hidden) keeps the viewport and doesn't throw", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    const before = [v.viewport.width, v.viewport.pxPerSecond];
    setSize(v.root, 0);
    v.relayout();
    await frame();
    expect([v.viewport.width, v.viewport.pxPerSecond]).toEqual(before);
    setSize(v.root, 1260);
    v.relayout();
    expect(v.viewport.width).toBe(1000);
  });

  test("destroying one view lets the viewport use the remaining view's width", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const vp = new Viewport();
    const narrow = await pianoRoll(p, { viewport: vp }, 500);
    await pianoRoll(p, { viewport: vp }, 800);
    narrow.destroy();
    expect(vp.width).toBe(800 - 64);
  });
});

describe("runtime theme switch and destroy", () => {
  test("setTheme updates the CSS variables and the view's theme", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    expect(v.root.style.getPropertyValue("--ml-background")).not.toBe(lightTheme.background);
    v.setTheme("light");
    expect(v.theme).toBe(lightTheme);
    expect(v.root.style.getPropertyValue("--ml-background")).toBe(lightTheme.background);
    expect(v.rowElement("midi-0")).toBeDefined(); // rows rebuilt
  });

  test("setTheme redraws every view type before returning, not next frame (View Transition snapshots)", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const vs = [await arrangement(p), await pianoRoll(p), await mount((el) => new FallingNotesView(el, { player: p }))];
    await frame();
    for (const v of vs) {
      const draw = vi.spyOn(v as unknown as { draw: () => void }, "draw");
      v.setTheme("light");
      expect(draw, v.constructor.name).toHaveBeenCalled(); // during the call, not on a later frame
      draw.mockRestore();
    }
  });

  test("embedded views don't get their own themed root", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p, { embedded: true });
    expect(v.root.classList.contains("ml-root")).toBe(false);
    v.setTheme("light");
    expect(v.root.style.getPropertyValue("--ml-background")).toBe("");
  });

  test("after destroy, player events and viewport changes do nothing", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const vp = new Viewport();
    const views2 = [await arrangement(p, { viewport: vp }), await pianoRoll(p, { viewport: vp }), await mount((el) => new FallingNotesView(el, { player: p, viewport: vp }))];
    const canvases = views2.flatMap((v) => [...v.root.querySelectorAll("canvas")]);
    for (const v of views2) v.destroy();
    for (const v of views2) expect(v.root.isConnected).toBe(false);
    canvases.forEach((c) => fakeContextOf(c).reset());
    const raf = vi.spyOn(window, "requestAnimationFrame");
    await p.load({ notes: twoLaneSong(), bpm: 90 });
    p.setMuted("midi-0", true);
    p.mirrorTime(1, false);
    vp.zoom(2);
    await frame();
    expect(raf).toHaveBeenCalledTimes(1); // only our own frame()
    expect(canvases.every((c) => fakeContextOf(c).calls.length === 0)).toBe(true);
  });
});

describe("removeTrack in the views", () => {
  const threeLanes = () => [...twoLaneSong(), { name: "Bass", program: 33, notes: [{ pitch: 40, start: 0, end: 2 }] }];

  test("arrangement: the row goes, a selection on it is cleared (onTrackSelect(null))", async () => {
    const onTrackSelect = vi.fn();
    const p = await loadedPlayer(threeLanes(), { bpm: 120 });
    const v = await arrangement(p, { onTrackSelect, selectedTrackId: "midi-1" });
    p.removeTrack("midi-1");
    expect([...v.root.querySelectorAll<HTMLElement>(".ml-row")].map((r) => r.dataset.trackId)).toEqual(["midi-0", "midi-2"]);
    expect(v.selectedTrack).toBeNull();
    expect(onTrackSelect).toHaveBeenCalledWith(null);
  });

  test("piano roll: the legend chip goes; the other tracks keep their colours", async () => {
    const p = await loadedPlayer(threeLanes(), { bpm: 120 });
    const v = await pianoRoll(p);
    const chipColor = (id: string) => v.root.querySelector<HTMLElement>(`.ml-chip[data-track-id="${id}"] i`)?.style.background;
    const before = chipColor("midi-2");
    expect(before).toBeTruthy();
    v.highlightTrack("midi-1");
    p.removeTrack("midi-1");
    expect([...v.root.querySelectorAll<HTMLElement>(".ml-chip")].map((c) => c.dataset.trackId)).toEqual(["midi-0", "midi-2"]);
    expect(v.highlightedTrackId).toBeNull();
    expect(chipColor("midi-2")).toBe(before);
  });
});

describe("replaceTrack in the views", () => {
  const threeLanes = () => [...twoLaneSong(), { name: "Bass", program: 33, notes: [{ pitch: 40, start: 0, end: 2 }] }];
  const rowIds = (v: BaseView) => [...v.root.querySelectorAll<HTMLElement>(".ml-row")].map((r) => r.dataset.trackId);

  test("arrangement: the row stays in place and selected (no onTrackSelect), showing the new track", async () => {
    const onTrackSelect = vi.fn();
    const p = await loadedPlayer(threeLanes(), { bpm: 120 });
    const v = await arrangement(p, { onTrackSelect, selectedTrackId: "midi-1" });
    const t = p.replaceTrack("midi-1", { notes: [{ pitch: 50, start: 0, end: 4 }] });
    expect(rowIds(v)).toEqual(["midi-0", "midi-1", "midi-2"]);
    expect(v.selectedTrack).toBe(t);
    expect(v.rowElement("midi-1")!.classList.contains("ml-selected")).toBe(true);
    expect(onTrackSelect).not.toHaveBeenCalled();
  });

  test("piano roll: the legend chip keeps its place and colour; a track filter by id still shows it", async () => {
    const p = await loadedPlayer(threeLanes(), { bpm: 120 });
    const v = await pianoRoll(p, { tracks: ["midi-1"] });
    const all = await pianoRoll(p);
    const chipColor = (id: string) => all.root.querySelector<HTMLElement>(`.ml-chip[data-track-id="${id}"] i`)?.style.background;
    const before = chipColor("midi-1");
    p.replaceTrack("midi-1", { notes: [{ pitch: 50, start: 0, end: 4 }] });
    expect([...all.root.querySelectorAll<HTMLElement>(".ml-chip")].map((c) => c.dataset.trackId)).toEqual(["midi-0", "midi-1", "midi-2"]);
    expect(chipColor("midi-1")).toBe(before);
    v.highlightTrack("midi-1");
    expect(v.highlightedTrackId).toBe("midi-1");
  });
});

describe("track positions in the views", () => {
  const threeLanes = () => [...twoLaneSong(), { name: "Bass", program: 33, notes: [{ pitch: 40, start: 0, end: 2 }] }];
  const rowIds = (v: BaseView) => [...v.root.querySelectorAll<HTMLElement>(".ml-row")].map((r) => r.dataset.trackId);

  test("arrangement: rows follow addTrack positions and moveTrack; selection stays on its track", async () => {
    const p = await loadedPlayer(threeLanes(), { bpm: 120 });
    const v = await arrangement(p, { selectedTrackId: "midi-1" });
    p.addTrack({ name: "Lead", at: 0 });
    expect(rowIds(v)).toEqual(["midi-3", "midi-0", "midi-1", "midi-2"]);
    p.moveTrack("midi-2", { before: "midi-0" });
    expect(rowIds(v)).toEqual(["midi-3", "midi-2", "midi-0", "midi-1"]);
    expect(v.selectedTrack?.id).toBe("midi-1");
    expect(v.rowElement("midi-1")!.classList.contains("ml-selected")).toBe(true);
  });

  test("piano roll: the legend follows the order; colours stay with their tracks", async () => {
    const p = await loadedPlayer(threeLanes(), { bpm: 120 });
    const v = await pianoRoll(p);
    const chips = () => [...v.root.querySelectorAll<HTMLElement>(".ml-chip")];
    const colors = new Map(chips().map((c) => [c.dataset.trackId, c.querySelector<HTMLElement>("i")!.style.background]));
    p.moveTrack("midi-2", 0);
    expect(chips().map((c) => c.dataset.trackId)).toEqual(["midi-2", "midi-0", "midi-1"]);
    for (const c of chips()) expect(c.querySelector<HTMLElement>("i")!.style.background).toBe(colors.get(c.dataset.trackId));
  });
});

describe("arrangement: changes before the next frame animate as one", () => {
  test("addTrack then update({ laneHeight }) in the same step: the new row still fades in, the height animates once", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    const calls: { el: Element; keyframes: Keyframe[] }[] = [];
    const animate = vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement, keyframes) {
      calls.push({ el: this, keyframes: keyframes as Keyframe[] });
      return { cancel() {}, onfinish: null } as unknown as Animation;
    });
    p.addTrack({ name: "Pad" });
    v.update({ laneHeight: 48 }); // e.g. a page shrinking the lanes to fit one more
    const row = v.rowElement("midi-2")!;
    expect(calls.some((c) => c.el === row && c.keyframes[0].opacity === 0)).toBe(true); // on the row as it is now
    expect(row.style.height).toBe("48px");
    animate.mockRestore();
  });
});

// The VS Code extension sets maxHeight every frame while the bottom roll eases open / closed: rebuilding the rows each
// time left their canvases blank until the next frame, so the tracks flashed empty during the animation.
describe("arrangement: update({ maxHeight }) keeps the rows", () => {
  test("same row elements and canvases, body height applied", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    const row = v.rowElement("midi-0")!;
    const canvas = row.querySelector("canvas")!;
    v.update({ maxHeight: 120 });
    expect(v.rowElement("midi-0")).toBe(row);
    expect(row.querySelector("canvas")).toBe(canvas);
    expect(v.root.querySelector<HTMLElement>(".ml-arr-body")!.style.maxHeight).toBe("120px");
    v.update({ maxHeight: 120, laneHeight: 50 }); // with anything else: rebuilt as before
    expect(v.rowElement("midi-0")).not.toBe(row);
  });
});

// Resizing a canvas erases it. relayout() used to redraw only on the next frame, so the browser painted the erased
// lanes once: the tracks flashed blank when the arrangement's scrollbar came or went (VS Code extension, bottom roll
// easing open / closed). A relayout that resized a canvas now redraws at once; one that didn't still waits a frame.
describe("relayout redraws at once when it resized a canvas", () => {
  test("arrangement narrower: drawn in the same task; same size: on the next frame", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    const draw = vi.spyOn(v as unknown as { draw(): void }, "draw");
    v.relayout(); // nothing changed size
    expect(draw).not.toHaveBeenCalled();
    await frame();
    expect(draw).toHaveBeenCalledTimes(1);
    setSize(v.root, 780); // e.g. a scrollbar took 20 px
    v.relayout();
    expect(draw).toHaveBeenCalledTimes(2);
    await frame();
    expect(draw).toHaveBeenCalledTimes(2); // no extra frame queued
  });
});

// Scrolling the timeline by hand while following the playhead: following pulled the view straight back, so the piano
// roll couldn't be scrolled during playback. A hand scroll during playback now turns following off.
describe("hand scroll during playback turns following off", () => {
  const wheel = (el: Element, deltaX: number) =>
    el.dispatchEvent(new WheelEvent("wheel", { deltaX, deltaY: 0, bubbles: true, cancelable: true }));

  test("piano roll: a horizontal wheel / trackpad scroll while playing stops following ('follow' event); paused, it doesn't", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    v.viewport.follow = "anchor";
    v.viewport.zoom(4); // room to scroll
    const events: string[] = [];
    v.viewport.on("follow", () => events.push(v.viewport.follow));
    const grid = q(v, ".ml-pr-grid");
    wheel(grid, 40); // paused: just scrolls
    expect(v.viewport.follow).toBe("anchor");
    Object.defineProperty(p, "playing", { get: () => true, configurable: true });
    const before = v.viewport.scrollTime;
    wheel(grid, 40);
    expect(v.viewport.follow).toBe("off");
    expect(v.viewport.scrollTime).toBeGreaterThan(before);
    expect(events).toEqual(["off"]);
    v.viewport.toggleFollow(); // the follow button / F key bring it back in the same mode
    expect(v.viewport.follow).toBe("anchor");
    wheel(grid, 0); // no horizontal movement (a vertical scroll): following stays
    expect(v.viewport.follow).toBe("anchor");
  });

  // Pressing F while a trackpad scroll was still coasting: the next momentum event turned following straight back off.
  test("following turned on mid-scroll: the rest of that scroll (momentum) is ignored; a new scroll after a pause stops it again", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    v.viewport.follow = "anchor";
    v.viewport.zoom(4);
    Object.defineProperty(p, "playing", { get: () => true, configurable: true });
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const grid = q(v, ".ml-pr-grid");
    wheel(grid, 40);
    expect(v.viewport.follow).toBe("off");
    now += 16;
    v.viewport.toggleFollow(); // F while the scroll is still coasting
    expect(v.viewport.follow).toBe("anchor");
    for (let i = 0; i < 20; i++) { // momentum events, ~60 Hz
      now += 16;
      wheel(grid, 10);
    }
    expect(v.viewport.follow).toBe("anchor");
    now += 400; // the scroll ended; a new one is the user's
    wheel(grid, 40);
    expect(v.viewport.follow).toBe("off");
    vi.restoreAllMocks();
  });

  test("following turned on after the scroll ended: the next scroll stops it as usual", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await pianoRoll(p);
    v.viewport.follow = "anchor";
    v.viewport.zoom(4);
    Object.defineProperty(p, "playing", { get: () => true, configurable: true });
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    wheel(q(v, ".ml-pr-grid"), 40);
    now += 1000;
    v.viewport.toggleFollow();
    now += 16;
    wheel(q(v, ".ml-pr-grid"), 40);
    expect(v.viewport.follow).toBe("off");
    vi.restoreAllMocks();
  });

  test("arrangement lanes too", async () => {
    const p = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const v = await arrangement(p);
    v.viewport.follow = "page";
    v.viewport.zoom(4);
    Object.defineProperty(p, "playing", { get: () => true, configurable: true });
    wheel(q(v, ".ml-lane"), -30);
    expect(v.viewport.follow).toBe("off");
  });
});

describe("cell above the piano roll's track sidebar", () => {
  const cell = (v: PianoRollView) => v.root.querySelector<HTMLElement>(".ml-pr-sb-corner")!;
  async function roll(opts: Partial<PianoRollViewOptions> = {}) {
    const v = new PianoRollView(container(), { player: await loadedPlayer(twoLaneSong()), sidebar: true, ...opts });
    views.push(v);
    return v;
  }

  test("is empty by default (it said \"Tracks\")", async () => {
    expect(cell(await roll()).childNodes.length).toBe(0);
  });

  test("sidebarCorner: an element or a function, also through update()", async () => {
    const el = document.createElement("b");
    const v = await roll({ sidebarCorner: el });
    expect(cell(v).firstChild).toBe(el);
    v.update({ sidebarWidth: 200 });
    expect(cell(v).firstChild).toBe(el);
    v.update({ sidebarCorner: (c) => void (c.textContent = "Mix") });
    expect(cell(v).textContent).toBe("Mix");
    v.update({ sidebarCorner: null });
    expect(cell(v).childNodes.length).toBe(0);
  });
});
