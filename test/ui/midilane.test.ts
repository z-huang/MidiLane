// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createMidiLane, MidiLane, type MidiLaneOptions } from "../../src/ui/midilane";
import { Viewport } from "../../src/ui/viewport";
import { lightTheme } from "../../src/ui/theme";
import { frame, installFakeLayout, key, loadedPlayer, pointer, setSize, twoLaneSong } from "./dom";

let restore: () => void;
beforeAll(() => {
  restore = installFakeLayout();
  HTMLElement.prototype.setPointerCapture ??= () => {};
});
afterAll(() => restore());

let widgets: MidiLane[] = [];
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error");
});
afterEach(() => {
  widgets.forEach((w) => w.destroy());
  widgets = [];
  document.body.replaceChildren();
  expect(errors).not.toHaveBeenCalled(); // listener errors are only logged by the emitter
  vi.restoreAllMocks();
});

/** Create a widget with the two-lane song, sized 1000 px wide, and wait for it to render. */
async function widget(opts: MidiLaneOptions = {}): Promise<MidiLane> {
  const host = document.createElement("div");
  document.body.append(host);
  const ml = createMidiLane(host, { notes: twoLaneSong(), bpm: 120, title: "Song", mediaSession: false, zoomAnimationMs: 0, ...opts });
  widgets.push(ml);
  await ml.ready;
  await frame();
  for (const v of [ml.arrangement, ml.pianoRoll, ml.falling]) {
    if (!v) continue;
    setSize(v.root, 1000);
    v.relayout();
  }
  await frame();
  return ml;
}
const buttons = (ml: MidiLane) => [...(ml.transport?.el.querySelectorAll<HTMLButtonElement>("button:not(.ml-more)") ?? [])].map((b) => b.title);

// In a plain "tracks" layout a click only highlighted the row, which looked like it should do something.
describe("track selection default", () => {
  const clickHeader = (ml: MidiLane, id: string) =>
    ml.arrangement!.rowElement(id)!.querySelector(".ml-header")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));

  test("'tracks': clicking a header doesn't select (nothing uses the selection)", async () => {
    const ml = await widget({ layout: "tracks" });
    clickHeader(ml, "midi-0");
    expect(ml.arrangement!.selectedTrack).toBeNull();
    expect(ml.arrangement!.rowElement("midi-0")!.classList.contains("ml-selected")).toBe(false);
  });

  test("'tracks' with onTrackSelect or selectable: true selects; 'tracks+pianoroll' always does", async () => {
    const seen: (string | undefined)[] = [];
    const a = await widget({ layout: "tracks", tracks: { onTrackSelect: (t) => seen.push(t?.id) } });
    clickHeader(a, "midi-1");
    expect(seen).toEqual(["midi-1"]);
    const b = await widget({ layout: "tracks", tracks: { selectable: true } });
    clickHeader(b, "midi-1");
    expect(b.arrangement!.selectedTrack?.id).toBe("midi-1");
    const c = await widget({ layout: "tracks+pianoroll" });
    clickHeader(c, "midi-1");
    expect(c.arrangement!.selectedTrack?.id).toBe("midi-1");
  });
});

describe("layouts", () => {
  test("tracks (default): arrangement only, transport in the corner", async () => {
    const ml = await widget();
    expect(ml).toBeInstanceOf(MidiLane);
    expect(ml.arrangement).not.toBeNull();
    expect(ml.pianoRoll).toBeNull();
    expect(ml.falling).toBeNull();
    expect(ml.root.querySelector(".ml-corner .ml-transport")).toBe(ml.transport!.el);
    expect(buttons(ml)).toEqual(["Play / pause (space)", "Stop", "Zoom in around the playhead (Z)"]);
    expect(ml.root.querySelector(".ml-arr .ml-row")).not.toBeNull();
  });

  test("pianoroll: piano roll only, DEFAULT_TRANSPORT_ITEMS in a row of its own, no sidebar by default", async () => {
    const ml = await widget({ layout: "pianoroll" });
    expect(ml.arrangement).toBeNull();
    expect(ml.pianoRoll).not.toBeNull();
    expect(buttons(ml)).toEqual(["Play / pause (space)", "Stop", "Follow playhead (F)", "Zoom in around the playhead (Z)"]);
    expect(ml.transport!.el.parentElement!.classList.contains("ml-section")).toBe(true);
    expect(ml.sidebarVisible).toBe(false);
    expect(ml.root.querySelector<HTMLElement>(".ml-pr-body")!.style.height).toBe("380px");
  });

  test("tracks+pianoroll: both views, roll height 320, first MIDI track selected", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    expect(ml.arrangement).not.toBeNull();
    expect(ml.pianoRoll).not.toBeNull();
    expect(ml.root.querySelector<HTMLElement>(".ml-pr-body")!.style.height).toBe("320px");
    expect(ml.arrangement!.selectedTrack?.id).toBe("midi-0");
    expect(ml.pianoRoll!.focusTrackId).toBe("midi-0");
    expect(ml.viewport).toBe(ml.arrangement!.viewport);
    expect(ml.viewport).toBe(ml.pianoRoll!.viewport);
  });

  // detailOpen: "onSelect" (GarageBand style): the roll appears only once a track is selected.
  test("tracks+pianoroll with detailOpen: 'onSelect'", async () => {
    const toggles: boolean[] = [];
    const ml = await widget({ layout: "tracks+pianoroll", detailOpen: "onSelect", onDetailToggle: (o) => toggles.push(o) });
    const section = ml.pianoRoll!.root.parentElement!;
    expect(ml.detailOpen).toBe(false);
    expect(section.style.display).toBe("none");
    expect(ml.arrangement!.selectedTrack).toBeNull(); // no first-track auto selection
    ml.arrangement!.select("midi-1");
    expect(ml.detailOpen).toBe(true);
    expect(section.style.display).toBe("");
    expect(ml.pianoRoll!.focusTrackId).toBe("midi-1");
    ml.root.querySelector<HTMLButtonElement>(".ml-pr-close")!.click();
    expect(ml.detailOpen).toBe(false);
    key(ml.root, { key: "e" });
    expect(ml.detailOpen).toBe(true);
    key(ml.root, { key: "Escape" }); // Esc closes an open roll, and does nothing when it is closed
    expect(ml.detailOpen).toBe(false);
    key(ml.root, { key: "Escape" });
    expect(ml.detailOpen).toBe(false);
    key(ml.root, { key: "e" });
    expect(toggles).toEqual([true, false, true, false, true]);
    // a click on the selected track toggles the roll; a click on another track opens it
    const click = (id: string) =>
      ml.arrangement!.rowElement(id)!.querySelector(".ml-header")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    click("midi-1");
    expect(ml.detailOpen).toBe(false);
    click("midi-1");
    expect(ml.detailOpen).toBe(true);
    ml.setDetailOpen(false);
    click("midi-0");
    expect(ml.detailOpen).toBe(true);
    expect(ml.pianoRoll!.focusTrackId).toBe("midi-0");
    // default: no close button, E does nothing
    const def = await widget({ layout: "tracks+pianoroll" });
    expect(def.root.querySelector(".ml-pr-close")).toBeNull();
    key(def.root, { key: "e" });
    expect(def.detailOpen).toBe(true);
  });

  test("detailOpen: 'onSelect' animates the roll's height open and closed (detailAnimationMs); 0 = at once", async () => {
    const heights: string[][] = [];
    const animate = vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement, keyframes) {
      heights.push((keyframes as Keyframe[]).map((k) => String(k.height)));
      return { cancel() {} } as unknown as Animation;
    });
    const ml = await widget({ layout: "tracks+pianoroll", detailOpen: "onSelect", detailAnimationMs: 30 });
    const section = ml.pianoRoll!.root.parentElement!;
    ml.setDetailOpen(true);
    expect(heights.at(-1)![0]).toBe("0px"); // grows from 0
    ml.setDetailOpen(false);
    expect(heights.at(-1)![1]).toBe("0px"); // shrinks to 0
    expect(section.style.display).toBe(""); // still on screen while it closes
    await new Promise((r) => setTimeout(r, 50));
    expect(section.style.display).toBe("none");
    const n = heights.length;
    const instant = await widget({ layout: "tracks+pianoroll", detailOpen: "onSelect", detailAnimationMs: 0 });
    instant.setDetailOpen(true);
    instant.setDetailOpen(false);
    expect(instant.pianoRoll!.root.parentElement!.style.display).toBe("none");
    expect(heights.length).toBe(n);
    animate.mockRestore();
  });

  test("tracks+pianoroll with resizableDetail: dragging the top edge sets the roll height (clamped), double-click resets", async () => {
    const sizes: number[] = [];
    const ml = await widget({ layout: "tracks+pianoroll", resizableDetail: true, maxDetailHeight: 400, onDetailResize: (h) => sizes.push(h) });
    const handle = ml.root.querySelector<HTMLElement>(".ml-vresize")!;
    const body = ml.root.querySelector<HTMLElement>(".ml-pr-body")!;
    pointer(handle, "pointerdown", { clientY: 500 });
    pointer(handle, "pointermove", { clientY: 450 }); // up 50 px: taller
    expect(ml.pianoRoll!.height).toBe(370);
    expect(body.style.height).toBe("370px");
    pointer(handle, "pointermove", { clientY: 0 });
    expect(ml.pianoRoll!.height).toBe(400); // maxDetailHeight
    pointer(handle, "pointerup", { clientY: 0 });
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(ml.pianoRoll!.height).toBe(320);
    expect(sizes).toEqual([370, 400, 320]);
    expect((await widget({ layout: "tracks+pianoroll" })).root.querySelector(".ml-vresize")).toBeNull();
  });

  // The VS Code extension used to size the track rows itself; `fill` replaced that.
  test("fill: the dragged roll leaves room for the track rows; tracks layouts only", async () => {
    const ml = await widget({ layout: "tracks+pianoroll", resizableDetail: true, fill: true });
    expect(ml.root.classList.contains("ml-fill")).toBe(true);
    setSize(ml.root, 1000, 1200);
    setSize(ml.pianoRoll!.root.parentElement!, 1000, 320 + 34); // note area + ruler
    const handle = ml.root.querySelector<HTMLElement>(".ml-vresize")!;
    pointer(handle, "pointerdown", { clientY: 1500 });
    pointer(handle, "pointermove", { clientY: 0 });
    pointer(handle, "pointerup", { clientY: 0 });
    expect(ml.pianoRoll!.height).toBe(1200 - 34 - 180); // past the usual 800, short of hiding the rows

    expect((await widget({ layout: "tracks+pianoroll" })).root.classList.contains("ml-fill")).toBe(false);
    expect((await widget({ layout: "pianoroll", fill: true })).root.classList.contains("ml-fill")).toBe(false);
  });

  test("buttonTooltips: styled tooltips on the widget's buttons; off by default", async () => {
    expect((await widget()).root.querySelector(".ml-btn-tip")).toBeNull();
    const ml = await widget({ buttonTooltips: true });
    expect(ml.root.querySelector(".ml-btn-tip")).not.toBeNull();
    ml.destroy();
    expect(document.querySelector(".ml-btn-tip")).toBeNull();
  });

  test("falling: falling-notes view only; viewport items are dropped even when listed", async () => {
    const ml = await widget({ layout: "falling", transport: ["play", "fit", "zoomIn", "follow", "sidebar", "loop"] });
    expect(ml.falling).not.toBeNull();
    expect(ml.arrangement).toBeNull();
    expect(ml.pianoRoll).toBeNull();
    expect(buttons(ml)).toEqual(["Play / pause (space)", "Loop"]);
    const def = await widget({ layout: "falling" });
    expect(def.transport!.el.querySelectorAll(".ml-time")).toHaveLength(2); // time + position
    expect(def.transport!.el.querySelector(".ml-title")).not.toBeNull();
  });

  test("transport: false / custom items / position top", async () => {
    expect((await widget({ transport: false })).transport).toBeNull();
    const top = await widget({ transport: { items: ["play", "tempo"], position: "top" } });
    expect(top.root.querySelector(".ml-corner .ml-transport")).toBeNull();
    expect(top.transport!.el.querySelector(".ml-tempo")!.textContent).toBe("120 BPM");
    // the corner shows the song title when the transport isn't there
    expect(top.root.querySelector(".ml-corner .ml-title")!.textContent).toBe("Song");
  });

  test("the transport leaves the corner when the ruler row is hidden", async () => {
    const ml = await widget({ showRuler: false });
    expect(ml.root.querySelector(".ml-corner .ml-transport")).toBeNull();
    expect(ml.transport!.el.isConnected).toBe(true);
    ml.setShowRuler(true);
    expect(ml.root.querySelector(".ml-corner .ml-transport")).toBe(ml.transport!.el);
  });

  test("tracks.corner is shown when the transport is not in the corner", async () => {
    const corner = document.createElement("b");
    corner.textContent = "mine";
    const ml = await widget({ transport: false, tracks: { corner } });
    expect(ml.root.querySelector(".ml-corner b")).toBe(corner);
  });
});

describe("detail roll (tracks+pianoroll)", () => {
  test("follows the selection; setDetailMode switches between the selected and all tracks", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    const legend = ml.root.querySelector<HTMLElement>(".ml-pr .ml-legend")!;
    expect(ml.pianoRoll!.focusTrackId).toBe("midi-0");
    ml.arrangement!.select("midi-1");
    expect(ml.pianoRoll!.focusTrackId).toBe("midi-1");
    expect(legend.style.display).toBe("none");
    ml.setDetailMode("all");
    expect(legend.style.display).toBe(""); // all tracks: legend with both
    ml.setDetailMode("selected");
    expect(legend.style.display).toBe("none");
  });

  test("detailMode 'all' initially", async () => {
    const ml = await widget({ layout: "tracks+pianoroll", detailMode: "all" });
    expect(ml.root.querySelector<HTMLElement>(".ml-pr .ml-legend")!.style.display).toBe("");
  });
});

describe("keyboard shortcuts", () => {
  test("M / S mute / solo the selected arrangement track; alt+S solos exclusively (2c5700f)", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    const p = ml.player;
    ml.arrangement!.select("midi-1");
    expect(key(ml.root, { code: "KeyM", key: "m" }).defaultPrevented).toBe(true);
    expect(p.getMixer("midi-1").muted).toBe(true);
    key(ml.root, { code: "KeyM", key: "m" });
    expect(p.getMixer("midi-1").muted).toBe(false);
    p.setSolo("midi-0", true);
    key(ml.root, { code: "KeyS", key: "ß", altKey: true }); // alt+S types ß on macOS: matched by code
    expect([p.getMixer("midi-0").solo, p.getMixer("midi-1").solo]).toEqual([false, true]);
    key(ml.root, { code: "KeyS", key: "ß", altKey: true });
    expect([p.getMixer("midi-0").solo, p.getMixer("midi-1").solo]).toEqual([false, false]);
    key(ml.root, { code: "KeyS", key: "s" });
    expect(p.getMixer("midi-1").solo).toBe(true);
  });

  test("M / S without a selection, or with ctrl / ⌘, do nothing", async () => {
    const ml = await widget();
    const ev = key(ml.root, { code: "KeyM", key: "m" });
    expect(ev.defaultPrevented).toBe(false);
    ml.arrangement!.select("midi-0");
    key(ml.root, { code: "KeyM", key: "m", metaKey: true });
    key(ml.root, { code: "KeyS", key: "s", ctrlKey: true });
    expect(ml.player.getMixer("midi-0")).toMatchObject({ muted: false, solo: false });
  });

  test("in the pianoroll layout, M / S act on the sidebar's focused track", async () => {
    const ml = await widget({ layout: "pianoroll", sidebar: true });
    key(ml.root, { code: "KeyM", key: "m" });
    expect(ml.player.getMixer("midi-0").muted).toBe(false);
    ml.pianoRoll!.update({ focusTrackId: "midi-0" });
    key(ml.root, { code: "KeyM", key: "m" });
    expect(ml.player.getMixer("midi-0").muted).toBe(true);
  });

  test("space, Home, ← / →", async () => {
    const ml = await widget();
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    expect(key(ml.root, { key: " ", code: "Space" }).defaultPrevented).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    key(ml.root, { key: "ArrowRight" });
    expect(ml.player.currentTime).toBe(2);
    key(ml.root, { key: "ArrowRight" });
    key(ml.root, { key: "ArrowRight" });
    expect(ml.player.currentTime).toBe(4); // clamped to the song
    key(ml.root, { key: "ArrowLeft" });
    expect(ml.player.currentTime).toBe(2);
    key(ml.root, { key: "Home" });
    expect(ml.player.currentTime).toBe(0);
  });

  test("Enter rewinds to 0, but not on a focused button (Enter clicks it)", async () => {
    const ml = await widget();
    ml.player.seek(2);
    expect(key(ml.root, { key: "Enter" }).defaultPrevented).toBe(true);
    expect(ml.player.currentTime).toBe(0);
    ml.player.seek(2);
    const btn = ml.root.querySelector("button")!;
    expect(key(btn, { key: "Enter" }).defaultPrevented).toBe(false);
    expect(ml.player.currentTime).toBe(2);
  });

  // Regression: after clicking a transport button with the mouse, the button kept the focus, so Enter clicked it again
  // instead of rewinding.
  test("a mouse click on a button leaves the focus on the widget, so Enter still rewinds", async () => {
    const ml = await widget();
    const btn = ml.root.querySelector<HTMLButtonElement>(".ml-btn")!;
    pointer(btn, "pointerdown");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    btn.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true); // the browser doesn't move the focus to the button
    expect(document.activeElement).toBe(ml.root);
    ml.player.seek(2);
    key(document.activeElement!, { key: "Enter" });
    expect(ml.player.currentTime).toBe(0);
  });

  // Z used to be the VS Code extension's own shortcut; now every widget has it.
  test("Z toggles whole song ⇄ readable zoom around the playhead", async () => {
    const ml = await widget({ minDuration: 60 });
    const vp = ml.viewport;
    expect(vp.isFitted).toBe(true);
    ml.player.seek(30);
    expect(key(ml.root, { key: "z" }).defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(vp.pxPerSecond).toBe(80));
    expect(vp.isFitted).toBe(false);
    expect(vp.scrollTime).toBeLessThan(30);
    expect(vp.endTime).toBeGreaterThan(30); // the playhead is in view
    key(ml.root, { key: "Z" });
    await vi.waitFor(() => expect(vp.isFitted).toBe(true));
    expect(vp.scrollTime).toBe(0);
  });

  test("+ / = / − zoom by 1.5, 0 fits, 1 zooms to a readable scale (387cac2)", async () => {
    const ml = await widget({ minDuration: 60 }); // fit ≈ 12 px/s, so the readable zoom (80) is closer
    const vp = ml.viewport;
    const fit = vp.pxPerSecond;
    key(ml.root, { key: "+" });
    expect(vp.pxPerSecond).toBeCloseTo(fit * 1.5, 9);
    key(ml.root, { key: "=" });
    expect(vp.pxPerSecond).toBeCloseTo(fit * 2.25, 9);
    key(ml.root, { key: "-" });
    expect(vp.pxPerSecond).toBeCloseTo(fit * 1.5, 9);
    key(ml.root, { key: "0" });
    expect(vp.pxPerSecond).toBeCloseTo(fit, 9);
    key(ml.root, { key: "1" });
    expect(vp.pxPerSecond).toBe(80);
  });

  test("shortcuts are ignored while typing in an input", async () => {
    const ml = await widget();
    ml.arrangement!.select("midi-0");
    const input = document.createElement("input");
    ml.root.append(input);
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    key(input, { key: " ", code: "Space" });
    key(input, { code: "KeyM", key: "m" });
    expect(toggle).not.toHaveBeenCalled();
    expect(ml.player.getMixer("midi-0").muted).toBe(false);
  });

  test("keyboardShortcuts: false", async () => {
    const ml = await widget({ keyboardShortcuts: false });
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    key(ml.root, { key: " ", code: "Space" });
    expect(toggle).not.toHaveBeenCalled();
  });

  test('keyboardShortcuts: "document": keys anywhere on the page, not only on the widget', async () => {
    const ml = await widget({ keyboardShortcuts: "document" });
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    expect(key(document.body, { key: " ", code: "Space" }).defaultPrevented).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    key(document.body, { key: "ArrowRight" });
    expect(ml.player.currentTime).toBe(2);
    key(ml.root, { key: " ", code: "Space" }); // on the widget itself: once, not twice
    expect(toggle).toHaveBeenCalledTimes(2);
    key(document.body, { key: " ", code: "Space", ctrlKey: true });
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  test('keyboardShortcuts: "document": Space on a focused button plays / pauses instead of clicking it', async () => {
    const ml = await widget({ keyboardShortcuts: "document" });
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    const button = document.createElement("button");
    document.body.append(button);
    key(button, { key: " ", code: "Space" });
    const up = new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
    button.dispatchEvent(up);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(up.defaultPrevented).toBe(true); // the keyup is what clicks a button
    const other = new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
    button.dispatchEvent(other); // a keyup without our keydown (e.g. typed into a field) is left alone
    expect(other.defaultPrevented).toBe(false);
  });

  test('keyboardShortcuts: "document": left alone while typing; a slider keeps its arrows but Space plays', async () => {
    const ml = await widget({ keyboardShortcuts: "document" });
    ml.arrangement!.select("midi-0");
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    const text = document.createElement("input"), area = document.createElement("textarea"), edit = document.createElement("div");
    edit.contentEditable = "true";
    const range = document.createElement("input");
    range.type = "range";
    document.body.append(text, area, edit, range);
    for (const el of [text, area, edit]) {
      key(el, { key: " ", code: "Space" });
      key(el, { code: "KeyM", key: "m" });
    }
    expect(toggle).not.toHaveBeenCalled();
    expect(ml.player.getMixer("midi-0").muted).toBe(false);
    key(range, { key: "ArrowRight" });
    expect(ml.player.currentTime).toBe(0);
    key(range, { key: " ", code: "Space" });
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  test('keyboardShortcuts: "document": destroy() removes the page listeners', async () => {
    const ml = await widget({ keyboardShortcuts: "document" });
    const toggle = vi.spyOn(ml.player, "toggle").mockImplementation(() => undefined);
    ml.destroy();
    widgets = widgets.filter((w) => w !== ml);
    key(document.body, { key: " ", code: "Space" });
    expect(toggle).not.toHaveBeenCalled();
  });

  test("falling: + / − change the fall speed; 0, 1 and M / S do nothing", async () => {
    const ml = await widget({ layout: "falling", falling: { lookahead: 3 } });
    const zoom = vi.spyOn(ml.falling!, "zoom");
    key(ml.root, { key: "+" });
    key(ml.root, { key: "-" });
    expect(zoom.mock.calls.map((c) => c[0])).toEqual([1.5, 1 / 1.5]);
    const vpBefore = [ml.viewport.pxPerSecond, ml.viewport.scrollTime];
    key(ml.root, { key: "0" });
    key(ml.root, { key: "1" });
    expect([ml.viewport.pxPerSecond, ml.viewport.scrollTime]).toEqual(vpBefore);
    key(ml.root, { code: "KeyM", key: "m" });
    expect(ml.player.tracks.every((t) => !ml.player.getMixer(t.id).muted)).toBe(true);
  });
});

describe("sidebar (c6c36b3)", () => {
  test("setSidebar / toggleSidebar hide and show the header column and sync the transport button", async () => {
    const onSidebarToggle = vi.fn();
    const ml = await widget({ transport: ["play", "sidebar"], onSidebarToggle });
    const btn = ml.transport!.el.querySelector<HTMLButtonElement>('button[title^="Show / hide"]')!;
    expect(ml.sidebarVisible).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    btn.click();
    expect(ml.sidebarVisible).toBe(false);
    expect(ml.arrangement!.headerWidth).toBe(0);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(onSidebarToggle).toHaveBeenLastCalledWith(false);
    ml.setSidebar(false); // unchanged: no callback
    expect(onSidebarToggle).toHaveBeenCalledTimes(1);
    ml.toggleSidebar();
    expect(ml.arrangement!.headerWidth).toBe(260);
    expect(onSidebarToggle).toHaveBeenLastCalledWith(true);
  });

  test("dragging the header edge closed updates the widget state", async () => {
    const onSidebarToggle = vi.fn();
    const ml = await widget({ onSidebarToggle });
    const edge = ml.root.querySelector<HTMLElement>(".ml-hresize")!;
    pointer(edge, "pointerdown", { clientX: 260 });
    pointer(edge, "pointermove", { clientX: 5 });
    pointer(edge, "pointerup", { clientX: 5 });
    expect(ml.sidebarVisible).toBe(false);
    expect(onSidebarToggle).toHaveBeenCalledWith(false);
  });

  test("tracks+pianoroll: the detail roll has no edge handle to drag a track list out", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    const prEdge = ml.pianoRoll!.root.querySelector<HTMLElement>(".ml-hresize")!;
    expect(prEdge.style.display).toBe("none");
    const opt = await widget({ layout: "tracks+pianoroll", pianoRoll: { sidebarEdgeHandle: true } });
    expect(opt.pianoRoll!.root.querySelector<HTMLElement>(".ml-hresize")!.style.display).toBe("");
  });

  test("pianoroll: the sidebar is the track list; falling: no sidebar", async () => {
    const pr = await widget({ layout: "pianoroll" });
    pr.setSidebar(true);
    expect(pr.pianoRoll!.sidebarWidth).toBeGreaterThan(0);
    expect(pr.root.querySelectorAll(".ml-pr-sidebar .ml-row")).toHaveLength(2);
    const fall = await widget({ layout: "falling", sidebar: true });
    expect(fall.sidebarVisible).toBe(false);
    fall.setSidebar(true);
    expect(fall.sidebarVisible).toBe(false);
  });

  test("sidebar: false starts hidden", async () => {
    const ml = await widget({ sidebar: false });
    expect(ml.arrangement!.headerWidth).toBe(0);
  });
});

describe("runtime options", () => {
  test("setTheme switches the widget and every view", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    ml.setTheme("light");
    expect(ml.theme).toBe(lightTheme);
    expect(ml.arrangement!.theme).toEqual(lightTheme);
    expect(ml.pianoRoll!.theme).toEqual(lightTheme);
    expect(ml.root.style.getPropertyValue("--ml-background")).toBe(lightTheme.background);
  });

  test("updateViews forwards to every view of the layout", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    const a = vi.spyOn(ml.arrangement!, "update");
    const b = vi.spyOn(ml.pianoRoll!, "update");
    ml.updateViews({ gridDetail: "bar" });
    expect(a).toHaveBeenCalledWith({ gridDetail: "bar" });
    expect(b).toHaveBeenCalledWith({ gridDetail: "bar" });
  });

  test("a shared viewport is used as is (follow options ignored)", async () => {
    const vp = new Viewport({ follow: "page" });
    const ml = await widget({ viewport: vp, follow: "center" });
    expect(ml.viewport).toBe(vp);
    expect(vp.follow).toBe("page");
  });

  test("load errors go to onError", async () => {
    const onError = vi.fn();
    const host = document.createElement("div");
    const ml = new MidiLane(host, { midi: new Uint8Array([1, 2, 3]), onError, mediaSession: false });
    widgets.push(ml);
    await ml.ready.catch(() => {});
    expect(onError).toHaveBeenCalled();
  });

  test("a missing container throws", () => {
    expect(() => createMidiLane("#nope")).toThrow(/container not found/);
  });
});

describe("destroy", () => {
  test("removes the DOM, stops shortcuts and destroys an owned player", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    const destroyPlayer = vi.spyOn(ml.player, "destroy");
    const root = ml.root;
    ml.destroy();
    widgets = widgets.filter((w) => w !== ml);
    expect(root.isConnected).toBe(false);
    expect(document.querySelector(".ml-tooltip")).toBeNull();
    expect(destroyPlayer).toHaveBeenCalled();
  });

  test("a player brought by the user is not destroyed and can be reused", async () => {
    const player = await loadedPlayer(twoLaneSong(), { bpm: 120 });
    const destroyPlayer = vi.spyOn(player, "destroy");
    const ml = await widget({ player, notes: undefined });
    expect(ml.arrangement!.visibleTracks).toHaveLength(2);
    ml.destroy();
    widgets = [];
    expect(destroyPlayer).not.toHaveBeenCalled();
    const again = await widget({ player, notes: undefined });
    player.setMuted("midi-0", true); // events reach only the live widget
    expect(again.arrangement!.rowElement("midi-0")).toBeDefined();
  });
});

describe("removeTrack", () => {
  test("tracks+pianoroll: removing the selected track selects the first remaining one and the roll follows", async () => {
    const ml = await widget({ layout: "tracks+pianoroll" });
    expect(ml.arrangement!.selectedTrack?.id).toBe("midi-0");
    ml.player.removeTrack("midi-0");
    expect(ml.arrangement!.selectedTrack?.id).toBe("midi-1");
    expect(ml.pianoRoll!.focusTrackId).toBe("midi-1");
  });
});

describe("F key", () => {
  test("toggles following the playhead, back to the mode it had; the follow button follows", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const ml = createMidiLane(host, { notes: twoLaneSong(), bpm: 120, mediaSession: false, follow: "page", transport: { items: ["follow"], position: "top" } });
    widgets.push(ml);
    await ml.ready;
    const btn = ml.transport!.el.querySelector<HTMLButtonElement>("button[title^='Follow playhead']")!;
    expect(btn.title).toBe("Follow playhead (F)");
    key(ml.root, { key: "f" });
    expect(ml.viewport.follow).toBe("off");
    expect(btn.classList.contains("ml-on")).toBe(false);
    key(ml.root, { key: "F" });
    expect(ml.viewport.follow).toBe("page");
    expect(btn.classList.contains("ml-on")).toBe(true);
    btn.click(); // the button and the key share the state
    expect(ml.viewport.follow).toBe("off");
    key(ml.root, { key: "f" });
    expect(ml.viewport.follow).toBe("page");
  });
});

describe("shortcuts with an input method or a non-Latin layout", () => {
  test("F / E / Esc / space work by physical key when ev.key is 'Process' or another script's letter", async () => {
    const ml = await widget({ layout: "tracks+pianoroll", detailOpen: "onSelect", follow: "page" });
    key(ml.root, { key: "Process", code: "KeyF" }); // Chinese IME on
    expect(ml.viewport.follow).toBe("off");
    key(ml.root, { key: "а", code: "KeyF" }); // Cyrillic layout
    expect(ml.viewport.follow).toBe("page");
    key(ml.root, { key: "ㄍ", code: "KeyE" }); // Zhuyin
    expect(ml.detailOpen).toBe(true);
    key(ml.root, { key: "Process", code: "Escape" });
    expect(ml.detailOpen).toBe(false);
    const toggle = vi.spyOn(ml.player, "toggle").mockResolvedValue();
    key(ml.root, { key: "Process", code: "Space" });
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe("setTransportItems", () => {
  test("swaps the buttons in place, keeping the views, the zoom and runtime transport settings", async () => {
    const ml = await widget({ layout: "pianoroll" });
    const roll = ml.pianoRoll, row = ml.transport!.el.parentElement!;
    ml.viewport.zoom(3);
    const px = ml.viewport.pxPerSecond;
    ml.transport!.tempoSource = "beats";
    ml.setTransportItems(["stop", "abLoop", "play"]);
    expect(buttons(ml)).toEqual(["Stop", "Loop: set start A at the playhead (L)", "Play / pause (space)"]);
    expect([...row.children]).toEqual([ml.transport!.el]);
    expect(ml.pianoRoll).toBe(roll);
    expect(ml.viewport.pxPerSecond).toBe(px);
    expect(ml.transport!.tempoSource).toBe("beats");
    ml.setTransportItems();
    expect(buttons(ml)).toHaveLength(4);
  });

  test("in the arrangement corner; nothing with transport: false; falling drops what it can't use", async () => {
    const a = await widget();
    a.setTransportItems(["play"]);
    expect(a.root.querySelector(".ml-corner .ml-transport")).toBe(a.transport!.el);
    expect(a.root.querySelectorAll(".ml-transport")).toHaveLength(1);
    const b = await widget({ transport: false });
    b.setTransportItems(["play"]);
    expect(b.transport).toBeNull();
    const c = await widget({ layout: "falling" });
    c.setTransportItems(["play", "follow"]);
    expect(buttons(c)).toEqual(["Play / pause (space)"]);
  });
});
