/** Anything that can be turned into bytes: URL string, ArrayBuffer, typed array, Blob/File. */
export type BinarySource = string | URL | ArrayBuffer | ArrayBufferView | Blob;

/** Download progress of {@link loadBinary}. `total` is null when the server sends no Content-Length. */
export interface LoadProgress {
  loaded: number;
  total: number | null;
}

/** Options of {@link loadBinary}. */
export interface LoadBinaryOptions {
  /** Called while a URL downloads (not for in-memory sources). */
  onProgress?: (progress: LoadProgress) => void;
  /**
   * Name of a Cache Storage cache (`caches.open(name)`) to keep URL downloads in across visits: a hit is read from
   * there without touching the network, a miss is fetched and stored. Ignored for in-memory sources and where Cache
   * Storage is unavailable (insecure `http:` pages, some embedded webviews); cache errors (quota…) fall back to
   * fetching. Default: none (plain `fetch`, HTTP cache only).
   */
  cache?: string;
}

/** Load a {@link BinarySource} into an ArrayBuffer. */
export async function loadBinary(src: BinarySource, options: LoadBinaryOptions = {}): Promise<ArrayBuffer> {
  if (typeof src === "string" || src instanceof URL) {
    const url = String(src);
    const cache = options.cache ? await openCache(options.cache) : null;
    const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
    if (hit) return readBody(hit, options.onProgress);
    const res = await fetch(src);
    if (!res.ok) throw new Error(`[midilane] Failed to fetch ${url}: ${res.status} ${res.statusText}`);
    const bytes = await readBody(res, options.onProgress);
    if (cache) {
      const headers: Record<string, string> = { "content-length": String(bytes.byteLength) };
      const type = res.headers.get("content-type");
      if (type) headers["content-type"] = type;
      // Store a copy (the caller may transfer `bytes`); a failed put (quota…) only costs the next visit a download.
      await cache.put(url, new Response(bytes.slice(0), { headers })).catch(() => {});
    }
    return bytes;
  }
  if (src instanceof ArrayBuffer) return src;
  if (ArrayBuffer.isView(src)) return src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer;
  if (src instanceof Blob) return src.arrayBuffer();
  throw new Error("[midilane] Unsupported binary source");
}

/** Open a Cache Storage cache, or null where there is none (insecure context, no `caches`) or it can't be opened. */
async function openCache(name: string): Promise<Cache | null> {
  try {
    return typeof caches === "undefined" ? null : await caches.open(name);
  } catch {
    return null; // SecurityError (opaque origin, storage blocked…)
  }
}

/** Read a response body, reporting progress while it streams. */
async function readBody(res: Response, onProgress?: (progress: LoadProgress) => void): Promise<ArrayBuffer> {
  if (!onProgress || !res.body) return res.arrayBuffer();
  const header = Number(res.headers.get("content-length"));
  // Content-Length is the encoded size; with compression it doesn't match the body, so don't trust it.
  const total = header > 0 && !res.headers.get("content-encoding") ? header : null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  onProgress({ loaded, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({ loaded, total });
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

/** Best-effort display name for a source (file name / URL basename). */
export function sourceName(src: unknown): string {
  if (typeof src === "string" || src instanceof URL) {
    const s = String(src).split(/[?#]/)[0];
    return decodeURIComponent(s.substring(s.lastIndexOf("/") + 1)).replace(/\.[^.]+$/, "");
  }
  if (typeof File !== "undefined" && src instanceof File) return src.name.replace(/\.[^.]+$/, "");
  return "";
}

let decodeCtx: OfflineAudioContext | null = null;
/** Decode compressed audio (wav/mp3/ogg/flac…) without needing a running AudioContext. */
export async function decodeAudio(bytes: ArrayBuffer, ctx?: BaseAudioContext): Promise<AudioBuffer> {
  const c = ctx ?? (decodeCtx ??= new OfflineAudioContext(1, 1, 44100));
  return c.decodeAudioData(bytes.slice(0));
}

/**
 * Multi-resolution min/max peak cache for waveform drawing.
 * Building is O(samples) once; queries are O(pixels). Can grow with {@link Peaks.append} (streamed audio), or be
 * created with a fixed length and filled out of order with {@link Peaks.write} (progressively loaded audio;
 * samples not written yet are NaN and draw as gaps).
 */
export class Peaks {
  duration = 0;
  readonly sampleRate: number;
  /** Mono mixdown (capacity may exceed `length`). NaN = not loaded yet. */
  private data: Float32Array;
  private length = 0;
  private readonly binSize = 256;
  private mins: Float32Array;
  private maxs: Float32Array;
  private rawMax = 0;
  /** Absolute peak of what has been written so far; 0 for silence or when nothing is loaded. */
  get peak(): number {
    return this.rawMax;
  }
  /** Like {@link peak}, but 1 instead of 0 (safe to divide by when normalising). */
  get absMax(): number {
    return this.rawMax || 1;
  }

  /**
   * From a decoded buffer, or empty with a sample rate (fill it with {@link append}), or with a sample rate and a
   * `length` in samples (all unloaded; fill it with {@link write}).
   */
  constructor(source: AudioBuffer | { sampleRate: number; length?: number }) {
    this.sampleRate = source.sampleRate;
    this.data = new Float32Array(0);
    this.mins = new Float32Array(0);
    this.maxs = new Float32Array(0);
    if ("getChannelData" in source) {
      const buf = source as AudioBuffer;
      const chans: Float32Array[] = [];
      for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
      this.append(chans);
    } else if (source.length) {
      const n = source.length;
      this.data = new Float32Array(n).fill(NaN);
      const bins = Math.ceil(n / this.binSize);
      this.mins = new Float32Array(bins).fill(NaN);
      this.maxs = new Float32Array(bins).fill(NaN);
      this.length = n;
      this.duration = n / this.sampleRate;
    }
  }

  /** Append samples (one array per channel, all the same length; mixed down to mono). */
  append(channels: Float32Array[]): void {
    const add = channels[0]?.length ?? 0;
    if (!add) return;
    const start = this.length;
    const n = start + add;
    if (n > this.data.length) {
      const grown = new Float32Array(Math.max(n, Math.ceil(this.data.length * 1.5)));
      grown.set(this.data.subarray(0, start));
      this.data = grown;
    }
    this.length = n;
    this.duration = n / this.sampleRate;
    const bins = Math.ceil(n / this.binSize);
    if (bins > this.mins.length) {
      const cap = Math.max(bins, Math.ceil(this.mins.length * 1.5));
      const mins = new Float32Array(cap), maxs = new Float32Array(cap);
      mins.set(this.mins);
      maxs.set(this.maxs);
      this.mins = mins;
      this.maxs = maxs;
    }
    this.mix(start, channels);
  }

  /** Write samples at sample `start` of a fixed-length cache (see the constructor). Past the end is dropped. */
  write(start: number, channels: Float32Array[]): void {
    const add = Math.min(channels[0]?.length ?? 0, this.length - start);
    if (add <= 0 || start < 0) return;
    this.mix(start, add === channels[0].length ? channels : channels.map((c) => c.subarray(0, add)));
  }

  /** Mark `count` samples from `start` as not loaded again. */
  clear(start: number, count: number): void {
    const s = Math.max(0, start), e = Math.min(this.length, start + count);
    if (e <= s) return;
    this.data.fill(NaN, s, e);
    this.rebin(s, e);
  }

  private mix(start: number, channels: Float32Array[]) {
    const add = channels[0].length;
    const mono = this.data;
    const k = channels.length;
    if (k === 1) mono.set(channels[0], start);
    else for (let i = 0; i < add; i++) {
      let v = 0;
      for (let c = 0; c < k; c++) v += channels[c][i];
      mono[start + i] = v / k;
    }
    this.rebin(start, start + add);
  }

  /** Recompute the bins covering samples [s, e). */
  private rebin(s: number, e: number) {
    const mono = this.data, n = this.length;
    for (let b = Math.floor(s / this.binSize), last = Math.ceil(e / this.binSize); b < last; b++) {
      let mn = Infinity, mx = -Infinity;
      const end = Math.min(n, (b + 1) * this.binSize);
      for (let i = b * this.binSize; i < end; i++) {
        const v = mono[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      if (mn === Infinity) {
        this.mins[b] = this.maxs[b] = NaN;
        continue;
      }
      this.mins[b] = mn;
      this.maxs[b] = mx;
      this.rawMax = Math.max(this.rawMax, Math.abs(mn), Math.abs(mx));
    }
  }

  /**
   * Min/max per output column for the time range [t0, t1).
   * Columns outside the audio (or not loaded yet) are NaN.
   */
  range(t0: number, t1: number, columns: number): { min: Float32Array; max: Float32Array } {
    const min = new Float32Array(columns).fill(NaN);
    const max = new Float32Array(columns).fill(NaN);
    const spc = ((t1 - t0) * this.sampleRate) / columns; // samples per column
    const n = this.length;
    for (let x = 0; x < columns; x++) {
      const s0 = Math.floor((t0 * this.sampleRate) + x * spc);
      const s1 = Math.max(s0 + 1, Math.floor(t0 * this.sampleRate + (x + 1) * spc));
      if (s1 <= 0 || s0 >= n) continue;
      const a = Math.max(0, s0), b = Math.min(n, s1);
      let mn = Infinity, mx = -Infinity;
      if (b - a > this.binSize * 2) {
        const b0 = Math.ceil(a / this.binSize), b1 = Math.floor(b / this.binSize);
        for (let i = a; i < b0 * this.binSize; i++) { const v = this.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        for (let k = b0; k < b1; k++) { if (this.mins[k] < mn) mn = this.mins[k]; if (this.maxs[k] > mx) mx = this.maxs[k]; }
        for (let i = b1 * this.binSize; i < b; i++) { const v = this.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      } else {
        for (let i = a; i < b; i++) { const v = this.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      }
      if (mn === Infinity) continue;
      min[x] = mn;
      max[x] = mx;
    }
    return { min, max };
  }
}
