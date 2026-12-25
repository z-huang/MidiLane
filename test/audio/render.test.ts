// src/core/export.ts renderMix with real sound: a real Player whose MIDI is synthesized by the real spessasynth_core
// (its built-in one-preset saw-wave bank stands in for the soundfont), and audio tracks mixed by a small
// OfflineAudioContext that computes samples (Node has none). Guards that an export has the notes at the right time and
// pitch, and that mute / solo / gain / pan / offset reach it. export.test.ts covers length, metronome, normalisation.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BasicSoundBank } from "spessasynth_core";
import { renderMix, type ExportOptions } from "../../src/core/export";
import { Player } from "../../src/core/player";
import type { NoteTrackInput } from "../../src/core/notes";
import { bufferOf, FakeAudioBuffer } from "./helpers";

const SR = 44100;
const A4 = 69, A5 = 81;

beforeEach(() => {
  vi.stubGlobal("window", globalThis); // Player uses window timers
  vi.stubGlobal("AudioBuffer", FakeAudioBuffer);
  vi.stubGlobal("OfflineAudioContext", MixingContext);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function song(tracks: NoteTrackInput[]): Promise<Player> {
  const p = new Player({ mediaSession: false });
  vi.spyOn(p.engine, "prefetchSoundFont").mockResolvedValue(SAW_BANK);
  await p.load({ notes: tracks });
  return p;
}
const SAW_BANK = BasicSoundBank.getSampleSoundBankFile();
const lane = (pitch: number, start = 0, end = 1): NoteTrackInput => ({ notes: [{ pitch, start, end, velocity: 100 }] });
const render = (p: Player, o: ExportOptions = {}) => renderMix(p, { sampleRate: SR, tail: 0, ...o });

/** RMS of `x` between two times (s). */
function rms(x: Float32Array, from = 0, to = x.length / SR): number {
  const part = x.subarray(Math.round(from * SR), Math.round(to * SR));
  return Math.sqrt(part.reduce((s, v) => s + v * v, 0) / part.length);
}
/** Amplitude of the sine at `hz` in `x` between two times (s), Hann-windowed. */
function tone(x: Float32Array, hz: number, from: number, to: number): number {
  const a = Math.round(from * SR), n = Math.round((to - from) * SR);
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const v = x[a + i] * (1 - Math.cos((2 * Math.PI * i) / n));
    re += v * Math.cos((2 * Math.PI * hz * i) / SR);
    im += v * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / n;
}
const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

describe("MIDI", () => {
  test("a note sounds from its start to its end, and nothing before it", async () => {
    const [l, r] = await render(await song([lane(A4, 0.5, 1)]), { tail: 1 });
    for (const x of [l, r]) {
      expect(l.length).toBe(2 * SR);
      expect(rms(x, 0, 0.49)).toBeLessThan(1e-5);
      const on = rms(x, 0.55, 0.95);
      expect(on).toBeGreaterThan(0.01);
      expect(rms(x, 1.7, 2)).toBeLessThan(on * 0.05); // released
    }
    const onset = l.findIndex((v) => Math.abs(v) > 0.005) / SR;
    expect(Math.abs(onset - 0.5)).toBeLessThan(0.01);
  });

  test.each([44100, 48000])("notes have the right pitch at %i Hz", async (sampleRate) => {
    const p = await song([{ notes: [{ pitch: A4, start: 0, end: 0.5 }, { pitch: 76, start: 0.5, end: 1 }] }]);
    const [l] = await render(p, { sampleRate });
    const k = SR / sampleRate; // tone() counts in samples at SR
    const level = (pitch: number, from: number, to: number) => tone(l, hz(pitch) * k, from / k, to / k);
    expect(level(A4, 0.1, 0.45)).toBeGreaterThan(10 * level(76, 0.1, 0.45));
    expect(level(76, 0.65, 0.95)).toBeGreaterThan(5 * level(A4, 0.65, 0.95));
    // a semitone off would be the louder one if the tuning were wrong
    for (const off of [-1, 1]) expect(level(A4, 0.1, 0.45)).toBeGreaterThan(10 * level(A4 + off, 0.1, 0.45));
  });

  test("mute and solo", async () => {
    const p = await song([lane(A4), lane(76)]);
    const levels = async (o?: ExportOptions) => {
      const [l] = await render(p, o);
      return [tone(l, hz(A4), 0.2, 0.9), tone(l, hz(76), 0.2, 0.9)];
    };
    const both = await levels();
    expect(Math.min(...both)).toBeGreaterThan(0.005);

    p.setMuted("midi-0", true);
    const muted = await levels();
    expect(muted[0]).toBeLessThan(both[0] * 0.01);
    expect(muted[1]).toBeCloseTo(both[1], 3);
    const unmixed = await levels({ useMixer: false });
    expect(unmixed[0]).toBeCloseTo(both[0], 3);

    p.setMuted("midi-0", false);
    p.setSolo("midi-0", true);
    const solo = await levels();
    expect(solo[0]).toBeCloseTo(both[0], 3);
    expect(solo[1]).toBeLessThan(both[1] * 0.01);
  });

  test("gain: −6 dB fader and −6 dB trim each halve the level", async () => {
    const p = await song([lane(A4)]);
    const level = async () => rms((await render(p))[0], 0.2, 0.9);
    const full = await level();
    p.setGainDb("midi-0", -6.0206);
    expect((await level()) / full).toBeCloseTo(0.5, 2);
    p.setTrimDb("midi-0", -6.0206);
    expect((await level()) / full).toBeCloseTo(0.25, 2);
  });

  test("pan: −1 is left, +1 is right, 0 is centered", async () => {
    const p = await song([lane(A4)]);
    const sides = async (pan: number) => {
      p.setPan("midi-0", pan);
      const [l, r] = await render(p);
      return [rms(l, 0.2, 0.9), rms(r, 0.2, 0.9)];
    };
    const [cl, cr] = await sides(0);
    expect(cl / cr).toBeCloseTo(1, 1);
    const [ll, lr] = await sides(-1);
    expect(ll).toBeGreaterThan(5 * lr);
    const [rl, rr] = await sides(1);
    expect(rr).toBeGreaterThan(5 * rl);
  });

  test("lanes past channel 16 (a second MIDI port) are heard and follow their own mixer", async () => {
    const p = await song([...Array.from({ length: 16 }, () => lane(A4)), lane(A5 - 5)]);
    p.setSolo("midi-16", true);
    const [l] = await render(p);
    const own = tone(l, hz(A5 - 5), 0.2, 0.9);
    expect(own).toBeGreaterThan(0.005);
    expect(tone(l, hz(A4), 0.2, 0.9)).toBeLessThan(own * 0.05);
  });
});

describe("audio tracks", () => {
  /** A mono buffer holding `value` for `seconds`. */
  const dc = (value: number, seconds: number) => bufferOf([new Float32Array(Math.round(seconds * SR)).fill(value)], SR);
  const audioOnly = async (...audio: { src: AudioBuffer; offset?: number }[]) => {
    const p = new Player({ mediaSession: false });
    await p.load({ audio });
    return p;
  };
  const CENTER = Math.SQRT1_2; // equal-power pan of a mono source

  test("tracks are summed at their offsets", async () => {
    const p = await audioOnly({ src: dc(0.2, 1) }, { src: dc(0.4, 0.5), offset: 0.25 });
    const [l, r] = await render(p);
    expect(l.length).toBe(SR);
    for (const x of [l, r]) {
      expect(x[Math.round(0.2 * SR)]).toBeCloseTo(0.2 * CENTER, 5);
      expect(x[Math.round(0.5 * SR)]).toBeCloseTo(0.6 * CENTER, 5);
      expect(x[Math.round(0.8 * SR)]).toBeCloseTo(0.2 * CENTER, 5);
    }
  });

  test("a negative offset skips the start of the file", async () => {
    const ramp = bufferOf([Float32Array.from({ length: SR }, (_, i) => i / SR)], SR);
    const [l] = await render(await audioOnly({ src: ramp, offset: -0.25 }));
    expect(l[0]).toBeCloseTo(0.25 * CENTER, 4);
    expect(l[Math.round(0.5 * SR)]).toBeCloseTo(0.75 * CENTER, 4);
  });

  test("mute, gain and pan; useMixer: false ignores them", async () => {
    const p = await audioOnly({ src: dc(0.4, 0.1) }, { src: dc(0.2, 0.1) });
    p.setMuted("audio-1", true);
    p.setGainDb("audio-0", -6.0206);
    p.setPan("audio-0", -1);
    const [l, r] = await render(p);
    expect(l[100]).toBeCloseTo(0.2, 4);
    expect(r[100]).toBeCloseTo(0, 5);
    const [dry] = await render(p, { useMixer: false });
    expect(dry[100]).toBeCloseTo(0.6 * CENTER, 5);
  });

  test("MIDI and audio end up in the same mix", async () => {
    const p = await song([lane(A4)]);
    const [midi] = await render(p);
    p.addAudioTrack({ src: dc(0.1, 1) });
    await p.audioLoaded();
    const progress: number[] = [];
    const [mix] = await render(p, { onProgress: (f) => progress.push(f) });
    for (const i of [1000, 20000, 40000]) expect(mix[i] - midi[i]).toBeCloseTo(0.1 * CENTER, 3);
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });
});

test("aborting stops the render", async () => {
  const p = await song([lane(A4, 0, 600)]); // long enough that it can't finish before the abort is seen
  const ctl = new AbortController();
  const reason = new Error("cancelled");
  let last = 0;
  await expect(render(p, { signal: ctl.signal, onProgress: (f) => { last = f; ctl.abort(reason); } })).rejects.toBe(reason);
  expect(last).toBeLessThan(1);
});

// ------------------------------------------------------------------ an OfflineAudioContext that mixes

type Stereo = [Float32Array, Float32Array];

/** Buffer source → gain → stereo panner → destination, per the Web Audio spec. No resampling. */
class MixingContext {
  readonly destination = new MixNode();
  constructor(_channels: number, readonly length: number, readonly sampleRate: number) {}
  createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
    return new FakeAudioBuffer({ numberOfChannels, length, sampleRate });
  }
  createBufferSource() {
    return new MixSource(this);
  }
  createGain() {
    const gain = { value: 1 };
    return Object.assign(new MixNode((c) => c.map((x) => x.map((v) => v * gain.value))), { gain });
  }
  createStereoPanner() {
    const pan = { value: 0 };
    return Object.assign(new MixNode((c) => {
      const p = pan.value;
      const a = ((c.length === 1 ? (p + 1) / 2 : p <= 0 ? p + 1 : p) * Math.PI) / 2;
      const gl = Math.cos(a), gr = Math.sin(a);
      if (c.length === 1) return [c[0].map((v) => v * gl), c[0].map((v) => v * gr)];
      const [l, r] = c;
      return p <= 0 ? [l.map((v, i) => v + r[i] * gl), r.map((v) => v * gr)] : [l.map((v) => v * gl), r.map((v, i) => v + l[i] * gr)];
    }), { pan });
  }
  async startRendering() {
    const out = this.createBuffer(2, this.length, this.sampleRate);
    const sum: Stereo = [new Float32Array(this.length), new Float32Array(this.length)];
    for (const c of this.destination.pull()) sum.forEach((s, ch) => (c[ch] ?? c[0]).forEach((v, i) => (s[i] += v)));
    sum.forEach((s, ch) => out.copyToChannel(s, ch));
    return out;
  }
}

class MixNode {
  private inputs: MixNode[] = [];
  constructor(private process: (c: Float32Array[]) => Float32Array[] = (c) => c) {}
  connect<T extends MixNode>(to: T): T {
    to.inputs.push(this);
    return to;
  }
  /** Channels of every connected input, processed. */
  pull(): Float32Array[][] {
    return this.inputs.flatMap((n) => n.pull()).map((c) => this.process(c));
  }
}

class MixSource extends MixNode {
  buffer: FakeAudioBuffer | null = null;
  private started?: [when: number, offset: number];
  constructor(private ctx: MixingContext) {
    super();
  }
  start(when = 0, offset = 0) {
    if (when < 0 || offset < 0) throw new RangeError("start() times must be >= 0");
    this.started = [when, offset];
  }
  override pull(): Float32Array[][] {
    const { buffer: b, started, ctx } = this;
    if (!b || !started) return [];
    if (b.sampleRate !== ctx.sampleRate) throw new Error("MixingContext does not resample");
    const at = Math.round(started[0] * ctx.sampleRate), skip = Math.round(started[1] * ctx.sampleRate);
    return [Array.from({ length: b.numberOfChannels }, (_, c) => {
      const out = new Float32Array(ctx.length);
      out.set(b.getChannelData(c).subarray(skip, skip + Math.max(0, ctx.length - at)), Math.min(at, ctx.length));
      return out;
    })];
  }
}
