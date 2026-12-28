// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { mount, sourceOf, widgetOptions, type Context, type Props } from "../../gradio-component/frontend/main";
import { AudioEngine, Player, STYLESHEET, type NoteTrackInput } from "../../src/index";
import { installFakeCanvas } from "../support/fake-canvas";

const props = (p: Partial<Props> = {}): Props => ({ value: null, layout: "tracks", theme: "auto", height: null, interactive: false, autoplay: false, options: {}, ...p });
const lanes = (...list: NoteTrackInput[]) => ({ source: { notes: { order: list.map((_, i) => `${i}`), lanes: Object.fromEntries(list.map((lane, i) => [i, lane])) } } });
const notes = (pitch: number) => lanes({ name: `Lane ${pitch}`, notes: [{ pitch, start: 0, end: 1 }] });
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("props → options", () => {
  test("files become URLs, an empty value nothing", () => {
    expect(sourceOf("")).toBeNull();
    expect(sourceOf({ source: null })).toBeNull();
    const s = sourceOf({ source: { midi: { path: "/a.mid", url: "/file=/a.mid" }, audio: [{ src: { path: "https://x/b.wav" }, name: "B" }] } })!;
    expect(s.midi).toBe("/file=/a.mid");
    expect(s.audio).toEqual([{ src: "https://x/b.wav", name: "B" }]);
  });

  test("note lanes come as a dict and their order", () => {
    const [a, b] = [{ name: "A" }, { name: "B" }];
    expect(sourceOf({ source: { notes: { order: ["b", "a"], lanes: { a, b } } } })!.notes).toEqual([b, a]);
  });

  test("theme and height", () => {
    expect(widgetOptions(props({ height: 300 }), true)).toMatchObject({ theme: "dark", fill: true });
    expect(widgetOptions(props({ theme: "light" }), true).theme).toBe("light");
    const roll = widgetOptions(props({ layout: "pianoroll", height: 300, options: { pianoRoll: { showLegend: false } as never } }), false);
    expect(roll.pianoRoll).toEqual({ meter: "fader", height: 300, showLegend: false });
    expect(roll.fill).toBeUndefined();
  });

  test("the volume faders have level meters unless `options` says otherwise", () => {
    expect(widgetOptions(props(), false).tracks).toEqual({ meter: "fader" });
    const own = widgetOptions(props({ options: { tracks: { meter: false, laneHeight: 50 } } }), false);
    expect(own.tracks).toEqual({ meter: false, laneHeight: 50 });
  });
});

describe("mount", () => {
  let restore: () => void;
  beforeEach(() => (restore = installFakeCanvas()));
  afterEach(async () => {
    document.body.replaceChildren();
    await settle();
    restore();
    vi.restoreAllMocks();
  });

  function component(p: Partial<Props> = {}) {
    const element = document.createElement("div");
    element.innerHTML = '<div class="ml-gradio"></div>';
    document.body.append(element);
    const watchers: [string[], () => void][] = [];
    const c = {
      element,
      props: props(p),
      trigger: vi.fn(),
      upload: vi.fn(async (f: File) => ({ path: `/tmp/${f.name}`, url: `/file=/tmp/${f.name}` })),
      watch: ((keys, cb) => void watchers.push([[keys].flat(), cb])) as Context["watch"],
    };
    mount(c);
    /** As when a Python event updates the component. */
    const update = async (patch: Partial<Props>) => {
      Object.assign(c.props, patch);
      for (const [keys, cb] of watchers) if (keys.some((k) => k in patch)) cb();
      await settle();
    };
    return { ...c, update };
  }

  test("a new value replaces the tracks; other options rebuild the view and keep them", async () => {
    const c = component({ value: notes(60) });
    await settle();
    expect(c.element.textContent).toContain("Lane 60");
    await c.update({ value: notes(62) });
    expect(c.element.textContent).toContain("Lane 62");
    expect(c.element.textContent).not.toContain("Lane 60");
    await c.update({ height: 300 });
    expect(c.element.querySelectorAll(".ml-root")).toHaveLength(1);
    expect(c.element.textContent).toContain("Lane 62");
  });

  test("a longer song is appended to: same view, mixer kept, no load", async () => {
    const lane = (...pitches: number[]) => lanes({ name: "Lead", notes: pitches.map((pitch, i) => ({ pitch, start: i, end: i + 1 })) });
    const load = vi.spyOn(Player.prototype, "load");
    const append = vi.spyOn(Player.prototype, "appendNotes");
    const c = component({ value: lane(60) });
    await settle();
    await c.update({ value: lane(60, 62) });
    expect(load).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
    // values that arrive faster than they are handled
    void c.update({ value: lane(60, 62, 64) });
    await c.update({ value: lane(60, 62, 64, 65) });
    expect((append.mock.contexts[0] as Player).song!.tracks[0]!.notes.map((n) => n.pitch)).toEqual([60, 62, 64, 65]);
    await c.update({ value: lane(70) });
    expect(load).toHaveBeenCalledTimes(2);
  });

  test("MidiLane's styles are added again so that they outrank Gradio's reset (M / S had no background)", () => {
    component();
    const css = document.getElementById("mlg-style")!.textContent!;
    expect(css.startsWith(":root:root {")).toBe(true);
    expect(css).toContain(STYLESHEET);
  });

  test("the upload area shows only when interactive and empty", async () => {
    const visible = (c: { element: HTMLElement }) => !c.element.querySelector<HTMLElement>(".mlg-drop")!.hidden;
    expect(visible(component())).toBe(false);
    expect(visible(component({ interactive: true }))).toBe(true);
    const c = component({ interactive: true, value: notes(60) });
    expect(visible(c)).toBe(false);
    [...c.element.querySelectorAll<HTMLButtonElement>(".mlg-bar button")].at(-1)!.click();
    expect(visible(c)).toBe(true);
    expect(c.props.value).toEqual({ source: null });
    expect(c.trigger).toHaveBeenCalledWith("clear");
  });

  test("a component taken out of the page lets go of its player (gr.HTML has no unmount hook)", async () => {
    const release = vi.spyOn(AudioEngine.shared(), "release");
    const c = component({ value: notes(60) });
    await settle();
    // moved within the page: stays
    document.body.append(document.createElement("section"));
    document.querySelector("section")!.append(c.element);
    await settle();
    expect(c.element.querySelector(".ml-root")).not.toBeNull();
    release.mockClear();
    c.element.remove();
    await settle();
    expect(c.element.querySelector(".ml-root")).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
