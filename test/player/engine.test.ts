// AudioEngine: context / output setup, ownership, statechange forwarding, synth channels, MIDI loading, the clock.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AudioEngine, DEFAULT_SOUNDFONT_CACHE, DEFAULT_SOUNDFONT_URL, type EngineClient } from "../../src/core/engine";
import { advance, createTestEngine, FakeAudioContext, installAudioGlobals, type FakeGainNode } from "../support/fake-audio";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

const client = (): EngineClient & { released: number; states: string[] } => {
  const c = {
    released: 0,
    states: [] as string[],
    releaseEngine: () => void c.released++,
    contextStateChanged: (s: string) => void c.states.push(s),
  };
  return c;
};

describe("initAudio", () => {
  test("uses the given context, builds output (masterGain) → destination, once", async () => {
    const { engine, ctx } = createTestEngine({ masterGain: 0.5 });
    expect(engine.audioReady).toBe(false);
    await engine.initAudio();
    await engine.initAudio();
    expect(engine.context).toBe(ctx as unknown as AudioContext);
    const out = engine.output as unknown as FakeGainNode;
    expect(ctx.gains).toEqual([out]);
    expect(out.gain.value).toBe(0.5);
    expect(out.outputs).toEqual([ctx.destination]);
  });

  test("a suspended context is resumed right away (inside the gesture)", async () => {
    const { engine, ctx } = createTestEngine({ state: "suspended" });
    await engine.initAudio();
    expect(ctx.resumeCalls).toBe(1);
    expect(ctx.state).toBe("running");
  });

  test("unlock() resumes a suspended context, and leaves a running one alone", async () => {
    const { engine, ctx } = createTestEngine();
    engine.unlock(); // no context yet: nothing to do
    await engine.initAudio();
    engine.unlock();
    expect(ctx.resumeCalls).toBe(0);
    await ctx.suspend();
    engine.unlock();
    expect(ctx.resumeCalls).toBe(1);
  });
});

describe("init without AudioWorklet", () => {
  test("insecure HTTP: rejects with a readable error and an error status, not a TypeError on addModule", async () => {
    const ctx = new FakeAudioContext();
    expect((ctx as unknown as AudioContext).audioWorklet).toBeUndefined();
    const engine = new AudioEngine({ ignoreSilentSwitch: false, audioContext: ctx as unknown as AudioContext, workletUrl: "w.js" });
    const statuses: { status: string; message?: string }[] = [];
    engine.on("status", (s) => statuses.push(s));
    vi.stubGlobal("isSecureContext", false);
    try {
      await expect(engine.init()).rejects.toThrow(/needs HTTPS or localhost/);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(statuses.at(-1)).toMatchObject({ status: "error", message: expect.stringMatching(/needs HTTPS or localhost/) });
  });
});

describe("ownership", () => {
  test("acquire tells the previous owner to stop; release / isOwner", () => {
    const { engine } = createTestEngine();
    const a = client(), b = client();
    engine.acquire(a);
    engine.acquire(a);
    expect(a.released).toBe(0);
    engine.acquire(b);
    expect(a.released).toBe(1);
    expect(engine.isOwner(b)).toBe(true);
    engine.release(a); // not the owner: no effect
    expect(engine.isOwner(b)).toBe(true);
    engine.release(b);
    expect(engine.isOwner(b)).toBe(false);
  });

  test("a takeover resets every synth channel (mute / gain / pan)", async () => {
    const { engine, synth } = createTestEngine();
    await engine.init();
    synth.midiChannels[3].setSystemParameter("isMuted", true);
    synth.midiChannels[3].setSystemParameter("gain", 0.2);
    engine.acquire(client());
    engine.acquire(client());
    expect(synth.midiChannels[3].params).toEqual({ isMuted: false, gain: 1, pan: 0 });
  });

  // Regression: bc66b2e. The OS suspending / resuming the context reaches the owning player.
  test("context state changes are forwarded to the owner only", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.initAudio();
    const a = client(), b = client();
    engine.acquire(a);
    ctx.interrupt();
    engine.acquire(b);
    await ctx.resume();
    expect(a.states).toEqual(["interrupted"]);
    expect(b.states).toEqual(["running"]);
  });
});

describe("now()", () => {
  test("0 without a context", () => {
    expect(new AudioEngine().now()).toBe(0);
  });

  test("running: the output timestamp extrapolated with wall time", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.initAudio();
    ctx.getOutputTimestamp = () => ({ contextTime: 2, performanceTime: performance.now() - 250 });
    expect(engine.now()).toBeCloseTo(2.25, 2);
  });

  test("without a usable timestamp (contextTime 0): currentTime", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.initAudio();
    await advance(0.5);
    ctx.getOutputTimestamp = () => ({ contextTime: 0, performanceTime: 0 });
    expect(engine.now()).toBeCloseTo(0.5, 9);
  });

  // Regression: on the first play the time showed the page's age (e.g. 0:01.8), then went back to 0.
  test("a timestamp without performanceTime (Chrome, output device starting) is not extrapolated", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.initAudio();
    await advance(0.5);
    ctx.getOutputTimestamp = () => ({ contextTime: 0.005, performanceTime: 0 });
    expect(engine.now()).toBeCloseTo(0.5, 9);
  });

  // Regression: the time ran to 0.1 s and back to 0 while the start wasn't audible yet.
  test("doesn't go back when the first sound comes out", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.initAudio();
    ctx.outputLatency = 0.17;
    let last = 0;
    for (let i = 0; i < 30; i++) {
      await advance(0.016);
      expect(engine.now()).toBeGreaterThanOrEqual(last - 1e-6);
      last = engine.now();
    }
    expect(last).toBeCloseTo(0.31, 2);
  });

  // Regression: bc66b2e. Suspended / interrupted: the clock is frozen, so no extrapolation with wall time.
  test("suspended: the frozen context time, not extrapolated", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.initAudio();
    await advance(1);
    ctx.getOutputTimestamp = () => ({ contextTime: 1, performanceTime: performance.now() - 5000 });
    ctx.interrupt();
    await advance(3);
    expect(engine.now()).toBeCloseTo(1, 9);
  });
});

describe("synth channels", () => {
  // Regression: 6b4385c. addNewChannel() is asynchronous: channels are requested once, not in a loop on midiChannels.
  test("ensureChannels requests the missing channels once; true once they exist", async () => {
    const { engine, synth } = createTestEngine();
    expect(engine.ensureChannels(4)).toBe(false); // no synth yet
    await engine.init();
    expect(engine.ensureChannels(16)).toBe(true);
    expect(engine.ensureChannels(20)).toBe(false);
    expect(engine.ensureChannels(20)).toBe(false);
    expect(engine.ensureChannels(18)).toBe(false);
    expect(synth.log.filter((e) => e.type === "addNewChannel")).toHaveLength(4);
    await advance(0);
    expect(synth.midiChannels).toHaveLength(20);
    expect(engine.ensureChannels(20)).toBe(true);
    expect(engine.ensureChannels(21)).toBe(false);
    expect(synth.log.filter((e) => e.type === "addNewChannel")).toHaveLength(5);
  });

  test("previewNote plays a note and releases it after its duration", async () => {
    const { engine, synth } = createTestEngine();
    await engine.init();
    engine.previewNote(2, 64, 90, 0.3);
    expect(synth.noteOns()).toEqual([expect.objectContaining({ channel: 2, pitch: 64, velocity: 90 })]);
    await advance(0.29);
    expect(synth.noteOffs()).toEqual([]);
    await advance(0.02);
    expect(synth.noteOffs()).toEqual([expect.objectContaining({ channel: 2, pitch: 64 })]);
  });
});

describe("loadMidi", () => {
  test("loads into the sequencer once per bytes object, and leaves it paused", async () => {
    const { engine, seq } = createTestEngine();
    await expect(engine.loadMidi(new ArrayBuffer(4))).rejects.toThrow(/not initialised/);
    await engine.init();
    const a = new ArrayBuffer(4), b = new ArrayBuffer(4);
    await engine.loadMidi(a);
    await engine.loadMidi(a);
    await engine.loadMidi(b);
    expect(seq.ops.filter((o) => o === "load")).toHaveLength(2);
    expect(seq.ops.at(-1)).toBe("pause");
    expect(seq.loaded[0]).not.toBe(a); // a copy is transferred, the caller's buffer stays usable
  });
});

describe("shared engine / destroy", () => {
  test("configureShared replaces the idle shared engine, and warns once it has started", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const first = AudioEngine.configureShared({ masterGain: 0.3 });
      expect(AudioEngine.shared()).toBe(first);
      first.context = new FakeAudioContext() as unknown as AudioContext; // started
      const again = AudioEngine.configureShared({ masterGain: 0.9 });
      expect(again).toBe(first);
      expect(warn).toHaveBeenCalledTimes(1);
      first.context = null;
      first.destroy();
      expect(AudioEngine.shared()).not.toBe(first);
      AudioEngine.shared().destroy();
    } finally {
      warn.mockRestore();
    }
  });

  test("destroy doesn't close a context it was given", async () => {
    const { engine, ctx } = createTestEngine();
    await engine.init();
    engine.destroy();
    expect(ctx.state).toBe("running");
    expect(engine.synth).toBeNull();
    expect(engine.status).toBe("idle");
  });
});

describe("soundFontCache", () => {
  /** Stub fetch and Cache Storage; return the cache names opened and the fetch mock. */
  const stub = () => {
    const opened: string[] = [];
    vi.stubGlobal("caches", {
      open: async (name: string) => {
        opened.push(name);
        return { match: async () => undefined, put: async () => {} };
      },
    });
    const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2])));
    vi.stubGlobal("fetch", fetch);
    return { opened, fetch };
  };
  afterEach(() => vi.unstubAllGlobals());

  test("default: the soundfont goes through the midilane-soundfont cache", async () => {
    const { opened, fetch } = stub();
    await new AudioEngine().prefetchSoundFont();
    expect(opened).toEqual([DEFAULT_SOUNDFONT_CACHE]);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe(DEFAULT_SOUNDFONT_URL);
  });

  test("a string names the cache; false turns caching off", async () => {
    const { opened } = stub();
    await new AudioEngine({ soundFont: "https://x.test/a.sf2", soundFontCache: "mine" }).prefetchSoundFont();
    await new AudioEngine({ soundFont: "https://x.test/a.sf2", soundFontCache: false }).prefetchSoundFont();
    expect(opened).toEqual(["mine"]);
  });

  test("the default soundfont URL is pinned to a release (not a branch), so cached copies never go stale", () => {
    expect(DEFAULT_SOUNDFONT_URL).toMatch(/@\d+\.\d+\.\d+\//);
  });
});
