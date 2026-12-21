// src/core/audio.ts: loadBinary, sourceName, decodeAudio, Peaks.
import { afterEach, describe, expect, test, vi } from "vitest";
import { decodeAudio, loadBinary, Peaks, sourceName } from "../../src/core/audio";
import { bufferOf, installFakeAudio } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const bytes = (...v: number[]) => new Uint8Array(v);

describe("loadBinary", () => {
  test("ArrayBuffer is returned as is", async () => {
    const ab = bytes(1, 2, 3).buffer;
    expect(await loadBinary(ab)).toBe(ab);
  });

  test("a typed-array view copies exactly its window (not the whole underlying buffer)", async () => {
    const backing = bytes(9, 9, 1, 2, 3, 9);
    const view = backing.subarray(2, 5);
    const out = await loadBinary(view);
    expect([...new Uint8Array(out)]).toEqual([1, 2, 3]);
    // a copy: changing the source afterwards doesn't change the result
    backing[2] = 7;
    expect(new Uint8Array(out)[0]).toBe(1);
    // DataView with an offset
    const dv = new DataView(backing.buffer, 3, 2);
    expect([...new Uint8Array(await loadBinary(dv))]).toEqual([2, 3]);
  });

  test("Blob", async () => {
    const out = await loadBinary(new Blob([bytes(4, 5, 6)]));
    expect([...new Uint8Array(out)]).toEqual([4, 5, 6]);
  });

  test("unsupported sources throw", async () => {
    await expect(loadBinary(42 as never)).rejects.toThrow(/Unsupported binary source/);
  });

  test("URL: fetched; string and URL objects both work", async () => {
    const fetch = vi.fn(async () => new Response(bytes(1, 2, 3, 4)));
    vi.stubGlobal("fetch", fetch);
    expect(new Uint8Array(await loadBinary("https://x.test/a.mid")).length).toBe(4);
    expect(new Uint8Array(await loadBinary(new URL("https://x.test/b.mid"))).length).toBe(4);
    expect(fetch.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual(["https://x.test/a.mid", "https://x.test/b.mid"]);
  });

  test("URL: HTTP errors reject with the status", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 404, statusText: "Not Found" }));
    await expect(loadBinary("https://x.test/missing.wav")).rejects.toThrow(/missing\.wav: 404 Not Found/);
  });

  /** A response whose body arrives in the given pieces. */
  const streamed = (pieces: Uint8Array[], headers: Record<string, string>) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const p of pieces) c.enqueue(p);
          c.close();
        },
      }),
      { headers },
    );

  test("URL with onProgress: streams the body, reports loaded / total and concatenates the pieces", async () => {
    vi.stubGlobal("fetch", async () => streamed([bytes(1, 2), bytes(3), bytes(4, 5, 6)], { "content-length": "6" }));
    const progress: { loaded: number; total: number | null }[] = [];
    const out = await loadBinary("https://x.test/f.bin", { onProgress: (p) => progress.push({ ...p }) });
    expect([...new Uint8Array(out)]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(progress).toEqual([
      { loaded: 0, total: 6 },
      { loaded: 2, total: 6 },
      { loaded: 3, total: 6 },
      { loaded: 6, total: 6 },
    ]);
  });

  test("onProgress: total is null without Content-Length, and with Content-Encoding (encoded size ≠ body size)", async () => {
    vi.stubGlobal("fetch", async () => streamed([bytes(1, 2, 3)], {}));
    const a: (number | null)[] = [];
    await loadBinary("https://x.test/f.bin", { onProgress: (p) => a.push(p.total) });
    expect(a).toEqual([null, null]);

    vi.stubGlobal("fetch", async () => streamed([bytes(1, 2, 3)], { "content-length": "2", "content-encoding": "gzip" }));
    const b: { loaded: number; total: number | null }[] = [];
    await loadBinary("https://x.test/f.bin", { onProgress: (p) => b.push({ ...p }) });
    expect(b.at(-1)).toEqual({ loaded: 3, total: null });
  });

  test("onProgress is not called for in-memory sources", async () => {
    const onProgress = vi.fn();
    await loadBinary(bytes(1), { onProgress });
    await loadBinary(new Blob([bytes(1)]), { onProgress });
    expect(onProgress).not.toHaveBeenCalled();
  });
});

describe("sourceName", () => {
  test.each([
    ["https://h.test/media/song.mid", "song"],
    ["https://h.test/media/my%20song.v2.mp3?token=1#t=3", "my song.v2"],
    ["relative/path/stem.wav", "stem"],
    ["noext", "noext"],
    ["https://h.test/dir/", ""],
  ])("%s → %j", (src, name) => {
    expect(sourceName(src)).toBe(name);
  });

  test("URL objects, Files and other values", () => {
    expect(sourceName(new URL("https://h.test/a/b/drums.flac"))).toBe("drums");
    expect(sourceName(new File([], "bass.ogg"))).toBe("bass");
    expect(sourceName(new Blob([]))).toBe("");
    expect(sourceName(new ArrayBuffer(1))).toBe("");
    expect(sourceName(undefined)).toBe("");
  });
});

describe("decodeAudio", () => {
  test("decodes a copy of the bytes (decodeAudioData detaches its argument)", async () => {
    const seen: ArrayBuffer[] = [];
    const decodeAudioData = vi.fn(async (ab: ArrayBuffer) => {
      seen.push(ab);
      return bufferOf([new Float32Array(3)], 8000);
    });
    const src = bytes(1, 2, 3).buffer;
    const buf = await decodeAudio(src, { decodeAudioData } as unknown as BaseAudioContext);
    expect(buf.length).toBe(3);
    expect(seen[0]).not.toBe(src);
    expect([...new Uint8Array(seen[0])]).toEqual([1, 2, 3]);
  });

  test("without a context it uses a shared OfflineAudioContext", async () => {
    const { decoded } = installFakeAudio(() => [new Float32Array(5)]);
    const buf = await decodeAudio(bytes(1, 2).buffer);
    expect(buf.length).toBe(5);
    expect(decoded).toHaveLength(1);
  });
});

describe("Peaks", () => {
  const ramp = (n: number, f: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i));

  test("from an AudioBuffer: mono mixdown of all channels, duration, absMax", () => {
    const l = ramp(1000, () => 0.5), r = ramp(1000, () => -0.1);
    const p = new Peaks(bufferOf([l, r], 1000));
    expect(p.duration).toBe(1);
    expect(p.sampleRate).toBe(1000);
    const { min, max } = p.range(0, 1, 4);
    for (let x = 0; x < 4; x++) {
      expect(min[x]).toBeCloseTo(0.2, 6);
      expect(max[x]).toBeCloseTo(0.2, 6);
    }
    expect(p.absMax).toBeCloseTo(0.2, 6);
  });

  test("absMax of silence is 1 (no division by zero when normalising)", () => {
    expect(new Peaks(bufferOf([new Float32Array(10)], 100)).absMax).toBe(1);
    expect(new Peaks({ sampleRate: 100 }).absMax).toBe(1);
  });

  test("range: min/max per column; short columns read samples, long ones use the bins — same result", () => {
    const n = 48000;
    const data = ramp(n, (i) => Math.sin(i / 37) * (i / n));
    const p = new Peaks(bufferOf([data], 48000));
    for (const columns of [7, 100, 3000]) {
      const { min, max } = p.range(0.1, 0.9, columns);
      const spc = (0.8 * 48000) / columns;
      for (let x = 0; x < columns; x++) {
        const s0 = Math.floor(0.1 * 48000 + x * spc), s1 = Math.max(s0 + 1, Math.floor(0.1 * 48000 + (x + 1) * spc));
        let mn = Infinity, mx = -Infinity;
        for (let i = s0; i < s1; i++) (mn = Math.min(mn, data[i])), (mx = Math.max(mx, data[i]));
        expect(min[x]).toBe(mn);
        expect(max[x]).toBe(mx);
      }
    }
  });

  test("range: columns before 0 or after the end are NaN; partial overlap is clipped", () => {
    const p = new Peaks(bufferOf([ramp(100, (i) => i / 100)], 100)); // 1 s
    const { min, max } = p.range(-1, 2, 3); // [-1,0) [0,1) [1,2)
    expect(min[0]).toBeNaN();
    expect(max[2]).toBeNaN();
    expect(min[1]).toBe(0);
    expect(max[1]).toBeCloseTo(0.99, 6);
    const half = p.range(0.5, 1.5, 1);
    expect(half.min[0]).toBeCloseTo(0.5, 6);
    expect(half.max[0]).toBeCloseTo(0.99, 6);
  });

  test("append (streamed audio): grows, keeps old samples, duration follows", () => {
    const p = new Peaks({ sampleRate: 1000 });
    expect(p.duration).toBe(0);
    p.append([]); // nothing
    p.append([new Float32Array(0)]);
    expect(p.duration).toBe(0);
    for (let k = 0; k < 50; k++) p.append([ramp(100, () => k / 100)]); // grows capacity many times
    expect(p.duration).toBe(5);
    const { min, max } = p.range(0, 5, 50);
    for (let k = 0; k < 50; k++) {
      expect(min[k]).toBeCloseTo(k / 100, 6);
      expect(max[k]).toBeCloseTo(k / 100, 6);
    }
    expect(p.absMax).toBeCloseTo(0.49, 6);
  });

  test("append mixes stereo to mono", () => {
    const p = new Peaks({ sampleRate: 10 });
    p.append([ramp(10, () => 1), ramp(10, () => 0)]);
    expect(p.range(0, 1, 1).max[0]).toBe(0.5);
  });

  test("fixed length (progressive loading): all NaN until written; write out of order; gaps stay NaN", () => {
    const p = new Peaks({ sampleRate: 1000, length: 4000 });
    expect(p.duration).toBe(4);
    const empty = p.range(0, 4, 4);
    expect([...empty.min].every(Number.isNaN)).toBe(true);
    p.write(3000, [ramp(1000, () => 0.3)]);
    p.write(1000, [ramp(1000, () => -0.2)]);
    const { min, max } = p.range(0, 4, 4);
    expect(min[0]).toBeNaN();
    expect(min[1]).toBeCloseTo(-0.2, 6);
    expect(min[2]).toBeNaN();
    expect(max[3]).toBeCloseTo(0.3, 6);
    // a column half loaded shows the loaded half (NaN never wins a comparison)
    const c = p.range(0.5, 1.5, 1);
    expect(c.min[0]).toBeCloseTo(-0.2, 6);
  });

  test("write: past the end is dropped, negative starts are ignored", () => {
    const p = new Peaks({ sampleRate: 100, length: 100 });
    p.write(90, [ramp(50, () => 0.7)]); // only 10 fit
    expect(p.range(0.9, 1, 1).max[0]).toBeCloseTo(0.7, 6);
    expect(p.duration).toBe(1);
    p.write(-5, [ramp(10, () => 0.9)]);
    expect(p.range(0, 0.1, 1).max[0]).toBeNaN();
    p.write(100, [ramp(10, () => 0.9)]);
    expect(p.absMax).toBeCloseTo(0.7, 6);
  });

  test("write across bin boundaries keeps neighbouring bins correct (rebinning only touched bins)", () => {
    const p = new Peaks({ sampleRate: 1000, length: 2048 }); // 8 bins of 256
    p.write(0, [ramp(2048, () => 0.1)]);
    p.write(300, [ramp(10, () => 0.9)]); // inside bin 1
    // long column → bin path
    const all = p.range(0, 2.048, 1);
    expect(all.max[0]).toBeCloseTo(0.9, 6);
    expect(all.min[0]).toBeCloseTo(0.1, 6);
    // bins other than 1 untouched
    expect(p.range(0.512, 2.048, 1).max[0]).toBeCloseTo(0.1, 6);
  });

  test("clear: marks samples unloaded again (only the cleared ones)", () => {
    const p = new Peaks({ sampleRate: 1000, length: 3000 });
    p.write(0, [ramp(3000, () => 0.5)]);
    p.clear(1000, 1000);
    const { max } = p.range(0, 3, 3);
    expect(max[0]).toBeCloseTo(0.5, 6);
    expect(max[1]).toBeNaN();
    expect(max[2]).toBeCloseTo(0.5, 6);
    p.clear(-100, 50); // outside: no-op
    p.clear(2990, 100); // clipped to the end
    expect(p.range(2.99, 3, 1).max[0]).toBeNaN();
    expect(p.range(2.98, 2.99, 1).max[0]).toBeCloseTo(0.5, 6);
  });
});

/** Minimal Cache Storage: one Map per cache name, plus a log of `open()` names. */
function fakeCaches(options: { putFails?: boolean } = {}) {
  const stores = new Map<string, Map<string, Response>>();
  const opened: string[] = [];
  const storage = {
    async open(name: string) {
      opened.push(name);
      let store = stores.get(name);
      if (!store) stores.set(name, (store = new Map()));
      const s = store;
      return {
        async match(url: string) {
          return s.get(url)?.clone();
        },
        async put(url: string, res: Response) {
          if (options.putFails) throw new DOMException("full", "QuotaExceededError");
          s.set(url, res);
        },
      };
    },
  };
  vi.stubGlobal("caches", storage);
  return { stores, opened };
}

describe("loadBinary cache (Cache Storage, for soundfonts)", () => {
  test("a miss is fetched and stored; the next load is read from the cache without fetching", async () => {
    const { stores } = fakeCaches();
    const fetch = vi.fn(async () => new Response(bytes(1, 2, 3), { headers: { "content-type": "audio/x-sf2" } }));
    vi.stubGlobal("fetch", fetch);
    const first = await loadBinary("https://x.test/gm.sf3", { cache: "sf" });
    expect([...new Uint8Array(first)]).toEqual([1, 2, 3]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(stores.get("sf")?.get("https://x.test/gm.sf3")?.headers.get("content-type")).toBe("audio/x-sf2");

    // the stored copy is independent of the returned buffer (which the engine may transfer / detach)
    new Uint8Array(first).fill(0);
    const progress: { loaded: number; total: number | null }[] = [];
    const second = await loadBinary("https://x.test/gm.sf3", { cache: "sf", onProgress: (p) => progress.push({ ...p }) });
    expect([...new Uint8Array(second)]).toEqual([1, 2, 3]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(progress.at(-1)).toEqual({ loaded: 3, total: 3 });
  });

  test("without the option, nothing is cached", async () => {
    const { opened } = fakeCaches();
    const fetch = vi.fn(async () => new Response(bytes(1)));
    vi.stubGlobal("fetch", fetch);
    await loadBinary("https://x.test/a.sf2");
    await loadBinary("https://x.test/a.sf2");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(opened).toEqual([]);
  });

  test("HTTP errors are not cached", async () => {
    const { stores } = fakeCaches();
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));
    await expect(loadBinary("https://x.test/a.sf2", { cache: "sf" })).rejects.toThrow(/500/);
    expect(stores.get("sf")?.size).toBe(0);
  });

  test("no Cache Storage (insecure http: page), open() refused or put() failing: falls back to fetching", async () => {
    const fetch = vi.fn(async () => new Response(bytes(7)));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("caches", undefined);
    expect([...new Uint8Array(await loadBinary("https://x.test/a.sf2", { cache: "sf" }))]).toEqual([7]);
    vi.stubGlobal("caches", { open: async () => Promise.reject(new DOMException("no", "SecurityError")) });
    expect([...new Uint8Array(await loadBinary("https://x.test/a.sf2", { cache: "sf" }))]).toEqual([7]);
    fakeCaches({ putFails: true });
    expect([...new Uint8Array(await loadBinary("https://x.test/a.sf2", { cache: "sf" }))]).toEqual([7]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
