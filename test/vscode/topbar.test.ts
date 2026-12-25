// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_TOP_BAR, TOP_BAR_ITEMS, TopBarEditor, topBarOf, transportItems, type TopBarItem } from "../../vscode-extension/webview/topbar";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("midilane.topBar", () => {
  test("package.json lists the same items and default", () => {
    const setting = JSON.parse(readFileSync("vscode-extension/package.json", "utf8")).contributes.configuration.properties["midilane.topBar"];
    expect(setting.items.enum).toEqual(TOP_BAR_ITEMS);
    expect(setting.items.enumDescriptions).toHaveLength(TOP_BAR_ITEMS.length);
    expect(setting.default).toEqual(DEFAULT_TOP_BAR);
  });

  test("typed by hand: unknown items and repeats are left out", () => {
    expect(topBarOf(["play", "nope", 3, "play", "spacer", "spacer", "spacer", "spacer", "stop"])).toEqual(["play", "spacer", "spacer", "spacer", "stop"]);
    expect(topBarOf([])).toEqual([]);
    expect(topBarOf("play")).toEqual(DEFAULT_TOP_BAR);
  });

  test("the status is always there", () => {
    expect(transportItems(DEFAULT_TOP_BAR)).toEqual(["play", "stop", "time", "position", "tempo", "spacer", "status", "metronome", "follow", "zoomToggle"]);
    expect(transportItems(["title", "spacer"])).toEqual(["title", "status", "spacer"]);
    expect(transportItems(["play"])).toEqual(["play", "status"]);
  });
});

describe("TopBarEditor", () => {
  /** Items in the bar are 40 px wide from x = 0; the bar is 400 × 48 at the top. */
  function open(items: TopBarItem[]) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("tb-bar")) return new DOMRect(0, 0, 400, 48);
      const i = this.parentElement?.classList.contains("tb-bar") ? [...this.parentElement.children].indexOf(this) : -1;
      return i < 0 ? new DOMRect(0, 200, 90, 60) : new DOMRect(i * 40, 8, 40, 32);
    });
    const onChange = vi.fn();
    const ed = new TopBarEditor(items, { look: () => document.createElement("i"), onChange });
    ed.open();
    const fire = (el: Element, type: string, x: number, y: number) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, detail: 1, pointerId: 1, clientX: x, clientY: y }));
    const chip = (i: number) => ed.el.querySelectorAll(".tb-chip")[i];
    const tile = (item: string) => ed.el.querySelector(`.tb-tile[data-item=${item}]`)!;
    const drag = (el: Element, from: [number, number], to: [number, number]) => {
      fire(el, "pointerdown", ...from);
      fire(ed.el, "pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      fire(ed.el, "pointermove", ...to);
      fire(ed.el, "pointerup", ...to);
      fire(ed.el, "click", ...to);
    };
    return { ed, onChange, chip, tile, drag, fire };
  }

  test("drag along the bar, out of it, and in from below", () => {
    const { ed, onChange, chip, tile, drag } = open(["play", "stop", "time"]);
    drag(chip(0), [20, 24], [75, 24]); // past stop and time, which moved up
    expect(ed.items).toEqual(["stop", "time", "play"]);
    drag(chip(1), [60, 24], [60, 300]);
    expect(ed.items).toEqual(["stop", "play"]);
    drag(tile("title"), [20, 230], [30, 24]);
    expect(ed.items).toEqual(["stop", "title", "play"]);
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([["stop", "time", "play"], ["stop", "play"], ["stop", "title", "play"]]);
    expect(ed.el.querySelector(".tb-held, .tb-gap")).toBeNull();
  });

  test("an item from below that misses the bar changes nothing, also one that is already in it", () => {
    const { ed, onChange, tile, drag } = open(["play", "stop"]);
    drag(tile("title"), [20, 230], [200, 230]);
    drag(tile("play"), [20, 230], [200, 230]);
    expect(ed.items).toEqual(["play", "stop"]);
    drag(tile("play"), [20, 230], [390, 24]); // moves the one in the bar
    expect(ed.items).toEqual(["stop", "play"]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test("a click below adds or removes once, by pointer and by keyboard", () => {
    const { ed, tile, fire } = open(["play"]);
    const press = () => {
      fire(tile("abLoop"), "pointerdown", 20, 230);
      fire(ed.el, "pointerup", 20, 230);
      fire(tile("abLoop"), "click", 20, 230);
    };
    press();
    expect(ed.items).toEqual(["play", "abLoop"]);
    expect(tile("abLoop").getAttribute("aria-pressed")).toBe("true");
    press();
    expect(ed.items).toEqual(["play"]);
    (tile("stop") as HTMLElement).click(); // Enter on it: a click without a pointer
    (tile("stop") as HTMLElement).click();
    (tile("stop") as HTMLElement).click();
    expect(ed.items).toEqual(["play", "stop"]);
  });

  test("arrow keys and Delete in the bar; Reset reports null", () => {
    const { ed, onChange, chip } = open(["play", "stop", "time"]);
    const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    key(chip(0), "ArrowRight");
    expect(ed.items).toEqual(["stop", "play", "time"]);
    expect(document.activeElement).toBe(chip(1));
    key(chip(1), "Delete");
    expect(ed.items).toEqual(["stop", "time"]);
    const reset = [...ed.el.querySelectorAll("button")].find((b) => b.textContent === "Reset to Default")!;
    reset.click();
    expect(ed.items).toEqual(DEFAULT_TOP_BAR);
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(reset.disabled).toBe(true);
  });
});
