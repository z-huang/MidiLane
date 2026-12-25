// @vitest-environment happy-dom
// A–B loop in the widget: shift + drag on the ruler, its handles, the L key and the "abLoop" button.
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { createMidiLane, type MidiLane, type MidiLaneOptions } from "../../src/ui/midilane";
import { frame, installFakeLayout, key, pointer, setSize, twoLaneSong } from "./dom";

let restore: () => void;
beforeAll(() => {
  restore = installFakeLayout();
  HTMLElement.prototype.setPointerCapture ??= () => {};
});
afterAll(() => restore());
let ml: MidiLane;
afterEach(() => ml.destroy());

async function widget(opts: MidiLaneOptions = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  ml = createMidiLane(host, { notes: twoLaneSong(), bpm: 120, mediaSession: false, layout: "pianoroll", ...opts });
  await ml.ready;
  await frame();
  const v = ml.pianoRoll ?? ml.falling!;
  setSize(v.root, 1000);
  v.relayout();
  await frame();
  return ml.root.querySelector<HTMLElement>(".ml-ruler-wrap")!;
}
const x = (t: number) => ml.viewport.timeToX(t);
function drag(el: HTMLElement, from: number, to: number, init: PointerEventInit = {}) {
  pointer(el, "pointerdown", { clientX: from, ...init });
  pointer(el, "pointermove", { clientX: to, ...init });
  pointer(el, "pointerup", { clientX: to, ...init });
}

test("shift + drag sets the loop, snapped to the grid, without seeking; shift + click clears it", async () => {
  const ruler = await widget();
  drag(ruler, x(3) - 3, x(1) + 3, { shiftKey: true }); // right to left works too
  expect(ml.player.loopRange!.start).toBeCloseTo(1, 6);
  expect(ml.player.loopRange!.end).toBeCloseTo(3, 6);
  expect(ml.player.currentTime).toBe(0);
  await frame();
  const band = ml.root.querySelector<HTMLElement>(".ml-loop-band")!;
  expect(parseFloat(band.style.left)).toBeCloseTo(x(1), 3);
  expect(parseFloat(band.style.width)).toBeCloseTo(x(3) - x(1), 3);
  pointer(ruler, "pointerdown", { clientX: 50, shiftKey: true });
  pointer(ruler, "pointerup", { clientX: 50, shiftKey: true });
  expect(ml.player.loopRange).toBeNull();
});

test("alt places it freely; a plain drag still scrubs", async () => {
  const ruler = await widget();
  drag(ruler, x(1) + 3, x(3) + 3, { shiftKey: true, altKey: true });
  expect(x(ml.player.loopRange!.start)).toBeCloseTo(x(1) + 3, 3);
  ml.player.setLoopRange(null);
  drag(ruler, x(1), x(2));
  expect(ml.player.loopRange).toBeNull();
  expect(ml.player.currentTime).toBeCloseTo(2, 6);
});

test("an edge can be dragged, by touch too, without seeking", async () => {
  await widget({ loopRange: { start: 1, end: 2 } });
  const [start, end] = ml.root.querySelectorAll<HTMLElement>(".ml-loop-handle");
  drag(end!, x(2), x(3), { pointerType: "touch" });
  expect(ml.player.loopRange!.end).toBeCloseTo(3, 6);
  drag(start!, x(1), x(0));
  expect(ml.player.loopRange!.start).toBeCloseTo(0, 6);
  expect(ml.player.currentTime).toBe(0);
});

test("loopDrag: false leaves shift + drag to scrubbing and hides the handles", async () => {
  const ruler = await widget({ loopDrag: false, loopRange: { start: 1, end: 2 } });
  drag(ruler, x(0), x(3), { shiftKey: true });
  expect(ml.player.loopRange).toEqual({ start: 1, end: 2 });
  expect(ml.root.querySelector<HTMLElement>(".ml-loop-handle")!.style.display).toBe("none");
});

test.each(["pianoroll", "falling"] as const)("L key and the abLoop button: start, end, clear (%s)", async (layout) => {
  await widget({ layout, transport: ["play", "abLoop"] });
  const b = ml.root.querySelector<HTMLButtonElement>("[data-ab]")!;
  ml.player.seek(1);
  key(ml.root, { key: "l" });
  expect([ml.player.loopMark, b.dataset.ab]).toEqual([1, "a"]);
  ml.player.seek(2);
  b.click();
  expect(ml.player.loopRange).toEqual({ start: 1, end: 2 });
  expect(b.getAttribute("aria-pressed")).toBe("true");
  await frame();
  key(ml.root, { key: "l", metaKey: true }); // the browser's address bar
  expect(ml.player.loopRange).not.toBeNull();
  key(ml.root, { key: "l" });
  expect(ml.player.loopRange).toBeNull();
});
