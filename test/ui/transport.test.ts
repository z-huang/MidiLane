// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_TRANSPORT_ITEMS, TransportBar, type TransportOptions } from "../../src/ui/transport";
import { Viewport } from "../../src/ui/viewport";
import { Player } from "../../src/core/player";
import { loadedPlayer, twoLaneSong } from "./dom";

let player: Player;
let bars: TransportBar[] = [];
beforeEach(async () => {
  player = await loadedPlayer(twoLaneSong(), { bpm: 120, title: "Song" });
});
afterEach(() => {
  bars.forEach((b) => b.destroy());
  bars = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function bar(opts: Partial<TransportOptions> = {}): TransportBar {
  const b = new TransportBar({ player, ...opts });
  document.body.append(b.el);
  bars.push(b);
  return b;
}
const fittedViewport = () => {
  const vp = new Viewport({ zoomAnimationMs: 0 });
  vp.reportWidth({}, 1000);
  vp.setDuration(99);
  return vp;
};
const button = (b: TransportBar, title: RegExp) => [...b.el.querySelectorAll("button")].find((x) => title.test(x.title))!;
const emit = (p: Player, ev: string, payload: unknown) => (p as unknown as { emit: (e: string, x: unknown) => void }).emit(ev, payload);

describe("items", () => {
  test("default items: play, stop, time, position, title, status, follow, zoomToggle", () => {
    expect(DEFAULT_TRANSPORT_ITEMS).toEqual(["play", "stop", "time", "position", "title", "status", "follow", "zoomToggle"]);
    const b = bar({ viewport: fittedViewport() });
    expect([...b.el.querySelectorAll<HTMLButtonElement>("button:not(.ml-more)")].map((x) => x.title)).toEqual([
      "Play / pause (space)",
      "Stop",
      "Follow playhead (F)",
      "Zoom in around the playhead (Z)",
    ]);
    expect(b.el.querySelectorAll(".ml-time")).toHaveLength(2);
    expect(b.el.querySelector(".ml-title")!.textContent).toBe("Song");
    expect(b.el.querySelector(".ml-status")).not.toBeNull();
  });

  test("viewport items are left out without a viewport", () => {
    const b = bar({ items: ["play", "follow", "zoomIn", "zoomOut", "fit", "zoomComfort"] });
    expect(b.el.querySelectorAll("button:not(.ml-more)")).toHaveLength(1);
  });

  test("custom order, spacer and user elements", () => {
    const mine = document.createElement("em");
    const b = bar({ items: ["time", "spacer", mine, "rewind"], className: "x" });
    expect([...b.el.children].map((c) => c.tagName + "." + c.className)).toEqual(["SPAN.ml-time", "DIV.ml-spacer", "EM.", "BUTTON.ml-btn ", "BUTTON.ml-btn ml-more"]);
    expect(b.el.classList.contains("x")).toBe(true);
  });

  test("sidebar item needs the sidebar option", () => {
    expect(bar({ items: ["sidebar"] }).el.querySelector("button:not(.ml-more)")).toBeNull();
    let visible = true;
    const toggle = vi.fn(() => (visible = !visible));
    const b = bar({ items: ["sidebar"], sidebar: { visible: () => visible, toggle } });
    const btn = b.el.querySelector("button")!;
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    btn.click();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.classList.contains("ml-on")).toBe(false);
  });

  test("buttons are type=button with an aria-label", () => {
    for (const btn of bar({ viewport: fittedViewport() }).el.querySelectorAll("button")) {
      expect(btn.type).toBe("button");
      expect(btn.getAttribute("aria-label")).toBe(btn.title);
    }
  });
});

// The corner transport used to cut its last buttons off (scrolling sideways, no scrollbar): a half-visible icon
// that keyboard focus still landed on. Buttons that don't fit now move into a "⋯" menu, rightmost first.
describe("overflow menu", () => {
  /** Fake layout: every visible child is 40 px wide; the bar is `width` px. */
  const sized = (b: TransportBar, width: number) => {
    Object.defineProperty(b.el, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(b.el, "scrollWidth", { configurable: true, get: () => [...b.el.children].filter((c) => (c as HTMLElement).style.display !== "none").length * 40 });
    b.fit();
  };
  const visibleTitles = (b: TransportBar) => [...b.el.querySelectorAll<HTMLButtonElement>("button")].filter((x) => x.style.display !== "none").map((x) => x.title);

  // Regression: the bar was fitted before the song loaded; the position and tempo then pushed buttons off its edge.
  test("fits again when its texts get wider, not only when the bar does", () => {
    const observed: Element[] = [];
    let resized = () => {};
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: () => void) { resized = cb; }
      observe(el: Element) { observed.push(el); }
      disconnect() {}
    });
    try {
      const b = bar({ viewport: fittedViewport(), items: ["play", "time", "position", "tempo", "fit"] });
      expect(observed).toEqual([b.el, ...b.el.querySelectorAll(".ml-time")]);
      expect(observed).toHaveLength(4);
      sized(b, 200);
      expect(b.overflowed).toEqual([]);
      Object.defineProperty(b.el, "clientWidth", { configurable: true, get: () => 160 });
      resized();
      expect(b.overflowed.map((x) => x.title)).toEqual(["Zoom to fit (0)"]); // play always stays
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("everything fits: no ⋯ button", () => {
    const b = bar({ viewport: fittedViewport(), items: ["play", "stop", "fit", "zoomComfort"] });
    sized(b, 400);
    expect(visibleTitles(b)).toEqual(["Play / pause (space)", "Stop", "Zoom to fit (0)", "Zoom to 1:1 around the playhead (1)"]);
    expect(b.overflowed).toEqual([]);
  });

  test("too narrow: the rightmost buttons move into ⋯; play and stop stay; widening brings them back", () => {
    const b = bar({ viewport: fittedViewport(), items: ["play", "stop", "follow", "fit", "zoomComfort"] });
    sized(b, 160); // 4 slots: play, stop, follow, ⋯
    expect(visibleTitles(b)).toEqual(["Play / pause (space)", "Stop", "Follow playhead (F)", "More"]);
    expect(b.overflowed.map((x) => x.title)).toEqual(["Zoom to fit (0)", "Zoom to 1:1 around the playhead (1)"]);
    sized(b, 80); // play and stop are never collapsed
    expect(visibleTitles(b)).toEqual(["Play / pause (space)", "Stop", "More"]);
    sized(b, 400);
    expect(b.overflowed).toEqual([]);
    expect(visibleTitles(b)).not.toContain("More");
  });

  test("the ⋯ menu runs the hidden buttons, shows toggle state, and lists download formats", () => {
    const vp = fittedViewport();
    const b = bar({ viewport: vp, items: ["play", "stop", "follow", "fit", "download"] });
    sized(b, 120);
    const fit = vi.spyOn(vp, "fit");
    button(b, /^More$/).click();
    const menu = document.querySelector(".ml-menu")!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button")];
    expect(items.map((x) => x.textContent)).toEqual(["Follow playhead (F)✓", "Zoom to fit (0)", "Download WAV", "Download MP3", "Download MIDI"]);
    expect(items[0].getAttribute("role")).toBe("menuitemcheckbox");
    items[1].click();
    expect(fit).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".ml-menu")).toBeNull();
  });
});

describe("buttons call the player / viewport", () => {
  test("play toggles, stop stops, rewind seeks to 0", () => {
    const toggle = vi.spyOn(player, "toggle").mockImplementation(() => undefined);
    const stop = vi.spyOn(player, "stop").mockImplementation(() => {});
    const seek = vi.spyOn(player, "seek").mockImplementation(() => {});
    const b = bar({ items: ["play", "stop", "rewind"] });
    button(b, /^Play/).click();
    button(b, /^Stop/).click();
    button(b, /^Back to start/).click();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(0);
  });

  test("button clicks don't bubble (the widget's own click handlers stay out of it)", () => {
    vi.spyOn(player, "stop").mockImplementation(() => {});
    const b = bar({ items: ["stop"] });
    const outer = vi.fn();
    b.el.addEventListener("click", outer);
    button(b, /^Stop/).click();
    expect(outer).not.toHaveBeenCalled();
  });

  test("zoom in / out by 1.5×, fit, readable zoom around the playhead", () => {
    const vp = fittedViewport();
    const b = bar({ viewport: vp, items: ["zoomIn", "zoomOut", "fit", "zoomComfort"] });
    button(b, /^Zoom in/).click();
    expect(vp.pxPerSecond).toBeCloseTo(15, 9);
    button(b, /^Zoom out/).click();
    expect(vp.pxPerSecond).toBeCloseTo(10, 9);
    button(b, /^Zoom in/).click();
    button(b, /^Zoom to fit/).click();
    expect(vp.pxPerSecond).toBeCloseTo(10, 9);
    expect(vp.scrollTime).toBe(0);
    player.seek(3);
    button(b, /around the playhead/).click();
    expect(vp.pxPerSecond).toBe(80);
    expect(vp.timeToX(3)).toBeCloseTo(30, 6); // the playhead stays where it was on screen
  });

  // One button instead of "fit" + "zoomComfort" (two icons new users couldn't tell apart): it shows what a press does.
  test("zoomToggle: whole song ⇄ readable zoom around the playhead; label and icon show what a press does", () => {
    const vp = fittedViewport();
    const b = bar({ viewport: vp, items: ["zoomToggle"] });
    const btn = b.el.querySelector<HTMLButtonElement>("button:not(.ml-more)")!;
    expect(btn.title).toBe("Zoom in around the playhead (Z)");
    const fittedIcon = btn.innerHTML;
    player.seek(3);
    btn.click();
    expect(vp.pxPerSecond).toBe(80);
    expect(vp.timeToX(3)).toBeCloseTo(30, 6);
    expect(btn.title).toBe("Show the whole song (Z)");
    expect(btn.getAttribute("aria-label")).toBe("Show the whole song (Z)");
    expect(btn.innerHTML).not.toBe(fittedIcon);
    btn.click();
    expect(vp.isFitted).toBe(true);
    expect(vp.scrollTime).toBe(0);
    expect(btn.title).toBe("Zoom in around the playhead (Z)");
    vp.zoom(2); // zoomed some other way (wheel, keys): the button offers the whole song
    expect(btn.title).toBe("Show the whole song (Z)");
  });

  test("follow toggles off and back to the previous mode", () => {
    const vp = fittedViewport();
    vp.follow = "center";
    const b = bar({ viewport: vp, items: ["follow"] });
    const btn = button(b, /Follow/);
    expect(btn.classList.contains("ml-on")).toBe(true);
    btn.click();
    expect(vp.follow).toBe("off");
    expect(btn.classList.contains("ml-on")).toBe(false);
    btn.click();
    expect(vp.follow).toBe("center");
  });

  test("loop and metronome toggle and show their state", () => {
    const b = bar({ items: ["loop", "metronome"] });
    const loop = button(b, /^Loop/), metro = button(b, /^Metronome/);
    loop.click();
    expect(player.loop).toBe(true);
    expect(loop.classList.contains("ml-on")).toBe(true);
    metro.click();
    expect(player.metronome.enabled).toBe(true);
    expect(metro.getAttribute("aria-pressed")).toBe("true");
    expect(metro.style.opacity).toBe(""); // the song has a tempo: there are clicks
  });

  test("the play icon follows play / pause events", () => {
    const b = bar({ items: ["play"] });
    const btn = button(b, /^Play/);
    const paused = btn.innerHTML;
    vi.spyOn(player, "playing", "get").mockReturnValue(true);
    emit(player, "play", undefined);
    expect(btn.innerHTML).not.toBe(paused);
  });
});

describe("time, position, tempo (2d68a6d)", () => {
  test("time shows current / total; position bar.beat follows timeupdate", () => {
    const b = bar({ items: ["time", "position"] });
    const [time, pos] = b.el.querySelectorAll<HTMLElement>(".ml-time");
    expect(time.textContent).toBe("0:00.0 / 0:04.0");
    expect(pos.textContent).toBe("1.1");
    emit(player, "timeupdate", { time: 2.6 });
    expect(time.textContent).toBe("0:02.6 / 0:04.0");
    expect(pos.textContent).toBe("2.2");
  });

  test("tempo shows the rounded BPM and hides without tempo data", async () => {
    const b = bar({ items: ["tempo"] });
    const tempo = b.el.querySelector<HTMLElement>(".ml-tempo")!;
    expect(tempo.textContent).toBe("120 BPM");
    expect(tempo.style.display).toBe("");
    const noTempo = await loadedPlayer(twoLaneSong()); // no bpm: no MIDI tempo
    const b2 = new TransportBar({ player: noTempo, items: ["tempo", "position"] });
    bars.push(b2);
    expect(b2.el.querySelector<HTMLElement>(".ml-tempo")!.style.display).toBe("none");
    expect(b2.el.querySelector<HTMLElement>(".ml-time:not(.ml-tempo)")!.style.display).toBe("none");
  });

  test("tempoSource 'beats' reads the beat grid; setting undefined follows the player again", async () => {
    await player.load({ notes: twoLaneSong(), bpm: 120, beatGrid: { beats: [0, 0.6, 1.2, 1.8, 2.4] } });
    const b = bar({ items: ["tempo"], tempoSource: "beats" });
    const tempo = b.el.querySelector<HTMLElement>(".ml-tempo")!;
    expect(tempo.textContent).toBe("100 BPM");
    b.tempoSource = "midi";
    expect(tempo.textContent).toBe("120 BPM");
    b.tempoSource = undefined;
    expect(b.tempoSource).toBe(player.beatSource);
  });

  test("title option overrides the player title", () => {
    expect(bar({ items: ["title"], title: "Mine" }).el.querySelector(".ml-title")!.textContent).toBe("Mine");
  });
});

describe("status", () => {
  test("errors show in the status item with ml-error; engine loading messages too", () => {
    const b = bar({ items: ["status"] });
    const status = b.el.querySelector(".ml-status")!;
    emit(player, "error", { error: new Error("boom") });
    expect(status.textContent).toBe("boom");
    expect(status.classList.contains("ml-error")).toBe(true);
    emit(player, "status", { status: "loading", message: "Loading synth…" });
    expect(status.textContent).toBe("Loading synth…");
    expect(status.classList.contains("ml-error")).toBe(false);
    emit(player, "status", { status: "ready" });
    expect(status.textContent).toBe("");
  });

  test("an engine error status shows as an error, without the [midilane] prefix", () => {
    const b = bar({ items: ["status"] });
    const status = b.el.querySelector(".ml-status")!;
    emit(player, "status", { status: "error", message: "[midilane] MIDI playback needs HTTPS or localhost" });
    expect(status.textContent).toBe("MIDI playback needs HTTPS or localhost");
    expect(status.classList.contains("ml-error")).toBe(true);
    emit(player, "error", { error: new Error("[midilane] MIDI playback needs HTTPS or localhost") });
    expect(status.textContent).toBe("MIDI playback needs HTTPS or localhost");
  });
});

describe("download item (d1fccf1)", () => {
  test("one format: a direct button that hands the file to onExport", async () => {
    const onExport = vi.fn();
    const b = bar({ items: ["download"], download: { formats: ["midi"], fileName: "take.wav", onExport } });
    const btn = button(b, /^Download MIDI$/);
    expect(btn.hasAttribute("aria-haspopup")).toBe(false);
    btn.click();
    await vi.waitFor(() => expect(onExport).toHaveBeenCalled());
    const [blob, name, format] = onExport.mock.calls[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(name).toBe("take.mid");
    expect(format).toBe("midi");
    expect(btn.title).toBe("Download MIDI"); // progress text restored
  });

  test("several formats: a menu, with MIDI disabled when there is no song", async () => {
    const empty = new Player({ mediaSession: false });
    const b = new TransportBar({ player: empty, items: ["download"] });
    document.body.append(b.el);
    bars.push(b);
    const btn = button(b, /^Download…$/);
    expect(btn.getAttribute("aria-haspopup")).toBe("menu");
    btn.click();
    const menu = document.querySelector(".ml-menu")!;
    expect([...menu.querySelectorAll("button")].map((x) => [x.textContent, x.disabled])).toEqual([
      ["WAV", true],
      ["MP3", true],
      ["MIDI", true],
    ]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".ml-menu")).toBeNull();
  });

  // "Opus" used to be listed everywhere and failed with an error where the browser can't encode it.
  describe("Opus is only offered where the browser can encode it", () => {
    const stubEncoder = (isConfigSupported: (c: AudioEncoderConfig) => Promise<{ supported: boolean }>) => {
      const check = vi.fn(isConfigSupported);
      vi.stubGlobal("AudioEncoder", { isConfigSupported: check });
      return check;
    };
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const formats = (b: TransportBar) => {
      button(b, /^Download…$/).click();
      const labels = [...document.querySelectorAll(".ml-menu button")].map((x) => x.textContent);
      button(b, /^Download…$/).click();
      return labels;
    };

    test("supported: listed once the browser confirms, checked with the export's bitrate", async () => {
      const check = stubEncoder(async () => ({ supported: true }));
      const b = bar({ items: ["download"], download: { exportOptions: { opusBitrate: 96000 } } });
      expect(formats(b)).toEqual(["WAV", "MP3", "MIDI"]); // not known yet
      await settle();
      expect(formats(b)).toEqual(["WAV", "MP3", "Opus", "MIDI"]);
      expect(check).toHaveBeenCalledWith({ codec: "opus", sampleRate: 48000, numberOfChannels: 2, bitrate: 96000 });
    });

    test.each([
      ["no WebCodecs", () => vi.stubGlobal("AudioEncoder", undefined)],
      ["no Opus encoder", () => stubEncoder(async () => ({ supported: false }))],
      ["the check fails", () => stubEncoder(async () => { throw new TypeError("bad config"); })],
    ])("%s: not listed", async (_, stub) => {
      stub();
      const b = bar({ items: ["download"] });
      await settle();
      expect(formats(b)).toEqual(["WAV", "MP3", "MIDI"]);
    });

    test("one format left: the button exports it directly", async () => {
      stubEncoder(async () => ({ supported: false }));
      const b = bar({ items: ["download"], download: { formats: ["opus", "midi"] } });
      await settle();
      const btn = button(b, /^Download MIDI$/);
      expect(btn.hasAttribute("aria-haspopup")).toBe(false);
      const download = vi.spyOn(b, "download").mockResolvedValue();
      btn.click();
      expect(download).toHaveBeenCalledWith("midi");
    });

    test("only Opus: the button is hidden (also after fit) unless supported", async () => {
      const make = () => bar({ items: ["download"], download: { formats: ["opus"] } });
      const display = (b: TransportBar) => b.el.querySelector<HTMLButtonElement>("button:not(.ml-more)")!.style.display;
      stubEncoder(async () => ({ supported: false }));
      const no = make();
      await settle();
      no.fit();
      expect(display(no)).toBe("none");
      stubEncoder(async () => ({ supported: true }));
      const yes = make();
      await settle();
      expect(display(yes)).toBe("");
      expect(button(yes, /^Download Opus$/)).toBeTruthy();
    });
  });

  test("a download button in the ⋯ menu stays hidden after an export", async () => {
    const b = bar({ items: ["download"], download: { formats: ["midi"], onExport: () => {} } });
    const btn = button(b, /^Download MIDI$/);
    btn.style.display = "none"; // as fit() leaves it
    btn.dataset.overflow = "1";
    await b.download("midi");
    expect(btn.style.display).toBe("none");
  });

  test("the menu closes on a second click and on destroy", () => {
    const b = bar({ items: ["download"] });
    const btn = button(b, /^Download…$/);
    btn.click();
    expect(document.querySelectorAll(".ml-menu")).toHaveLength(1);
    expect(btn.classList.contains("ml-on")).toBe(true);
    btn.click();
    expect(document.querySelector(".ml-menu")).toBeNull();
    btn.click();
    b.destroy();
    expect(document.querySelector(".ml-menu")).toBeNull();
  });

  test("a function fileName gets the format", async () => {
    const onExport = vi.fn();
    const b = bar({ items: ["download"], download: { formats: ["midi"], fileName: (f) => `x-${f}`, onExport } });
    await b.download("midi");
    expect(onExport.mock.calls[0][1]).toBe("x-midi.mid");
    b.downloadFileName = "renamed";
    await b.download("midi");
    expect(onExport.mock.calls[1][1]).toBe("renamed.mid");
  });

  test("export errors show in the status item (without the [midilane] prefix)", async () => {
    const b = bar({ items: ["status", "download"], download: { formats: ["midi"], onExport: () => { throw new Error("[midilane] disk full"); } } });
    await b.download("midi");
    const status = b.el.querySelector(".ml-status")!;
    expect(status.textContent).toBe("disk full");
    expect(status.classList.contains("ml-error")).toBe(true);
    expect(b.el.querySelector(".ml-busy")).toBeNull();
  });
});

describe("destroy", () => {
  test("removes the element and stops listening to the player", () => {
    const b = bar({ items: ["time", "status"] });
    const time = b.el.querySelector(".ml-time")!;
    b.destroy();
    expect(b.el.isConnected).toBe(false);
    emit(player, "timeupdate", { time: 3 });
    emit(player, "error", { error: "x" });
    expect(time.textContent).toBe("0:00.0 / 0:04.0");
    expect(b.el.querySelector(".ml-status")!.textContent).toBe("");
  });
});
