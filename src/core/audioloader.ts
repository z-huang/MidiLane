// Progressive audio loading: audio files are fetched in byte-range chunks, and chunks of all tracks are
// interleaved so the audio at the playhead becomes playable on every track as early as possible. After a seek,
// chunks around the new position come first. See docs/api/audio.md ("Progressive loading").

import { decodeAudio, Peaks } from "./audio";
import { probeFormat, type AudioFormat, type PlacedAudio } from "./audioformats";

/** Options for progressive audio loading ({@link PlayerSource.progressiveAudio}). */
export interface ProgressiveAudioOptions {
  /** Range requests in flight at once, across all tracks. Default 3. */
  concurrency?: number;
  /** Target chunk length in seconds of audio. Default 4. */
  chunkSeconds?: number;
  /**
   * Like `<audio preload>`: `"auto"` starts downloading the audio right after `load()`; `"metadata"` only reads the
   * file headers (tracks, durations), and downloading starts on the first `play()` or `seek()`. Default "auto".
   */
  preload?: "auto" | "metadata";
}

/** A decoded piece of a progressively loaded track. */
export interface AudioSegment {
  /** First sample (track-local). */
  start: number;
  buffer: AudioBuffer;
  /** False while its position is an estimate (VBR MP3 before the chunks in front of it are loaded). */
  exact: boolean;
}

const enum State {
  Idle,
  Loading,
  Done,
  Failed,
}

interface Chunk {
  a: number;
  b: number;
  /** Estimated track-local samples. */
  s0: number;
  s1: number;
  state: State;
  tries: number;
  ctrl?: AbortController;
  units?: number;
  seg?: AudioSegment;
}

export interface ProgressiveListener {
  /** A new piece became playable. */
  segment(seg: AudioSegment): void;
  /** Provisional pieces were moved to their exact place. */
  moved(): void;
  /** Everything is loaded; `buffer()` is now the whole file. */
  complete(): void;
  /** A chunk failed for good (after retries). */
  error(error: unknown): void;
}

const PROBE_BYTES = 16 * 1024; // formats read further when their header is longer
/** Chunk size for files loaded whole (format not supported progressively). */
const RAW_CHUNK = 1024 * 1024;
const MAX_TRIES = 3;
/** Seconds after the focus that count as urgent (≥ the player's resume threshold). */
const URGENT_AHEAD = 3;

class HttpError extends Error {}

async function fetchRange(url: string, a: number, b: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array; status: number; total: number | null }> {
  const res = await fetch(url, { headers: { Range: `bytes=${a}-${b - 1}` }, signal });
  if (!res.ok) throw new HttpError(`[midilane] Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  const range = res.headers.get("content-range");
  const m = range && /\/(\d+)\s*$/.exec(range);
  let total = m ? Number(m[1]) : null;
  if (res.status !== 206) {
    void res.body?.cancel().catch(() => {});
    const len = Number(res.headers.get("content-length"));
    return { bytes: new Uint8Array(0), status: res.status, total: len > 0 && !res.headers.get("content-encoding") ? len : null };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (total === null) {
    // Content-Range not exposed (cross-origin without Access-Control-Expose-Headers): ask for the size
    const head = await fetch(url, { method: "HEAD", signal }).catch(() => null);
    const len = Number(head?.headers.get("content-length"));
    total = len > 0 ? len : null;
  }
  return { bytes, status: 206, total };
}

/** One audio file loaded in chunks. */
export class ProgressiveAudio {
  /** Null = not decodable piece by piece: downloaded (still in chunks) and decoded once complete. */
  readonly format: AudioFormat | null;
  sampleRate: number;
  channels: number;
  /** Total samples (0 while unknown). */
  length: number;
  peaks: Peaks;
  /** Sorted by start. After completion: one segment holding the whole file. */
  segments: AudioSegment[] = [];
  complete = false;
  /** Gave up (a chunk kept failing, or the whole-file decode failed). */
  failed = false;
  /** Timeline offset of the track (seconds). */
  offset = 0;
  listener: ProgressiveListener | null = null;
  readonly chunks: Chunk[] = [];
  private raw: Uint8Array | null = null;
  private full: AudioBuffer | null = null;
  private rendered: AudioBuffer | null = null;
  private settling = false;

  private constructor(
    readonly url: string,
    readonly total: number | null,
    format: AudioFormat | null,
    head: Uint8Array | null,
    chunkSeconds: number,
  ) {
    this.format = format;
    this.sampleRate = format?.sampleRate ?? 44100;
    this.channels = format?.channels ?? 2;
    this.length = format?.length ?? 0;
    this.peaks = new Peaks({ sampleRate: this.sampleRate, length: this.length });
    if (format) {
      const span = format.dataEnd - format.dataStart;
      const seconds = Math.max(0.001, format.length / format.sampleRate);
      const size = Math.max(format.minChunk, Math.min(8 * 1024 * 1024, Math.round((span / seconds) * chunkSeconds)));
      const n = Math.max(1, Math.round(span / size));
      for (let k = 0; k < n; k++) {
        const a = format.dataStart + Math.round((span * k) / n), b = format.dataStart + Math.round((span * (k + 1)) / n);
        this.chunks.push({ a, b, s0: format.sampleAt(a), s1: k === n - 1 ? format.length : format.sampleAt(b), state: State.Idle, tries: 0 });
      }
    } else if (total) {
      this.raw = new Uint8Array(total);
      for (let a = 0; a < total; a += RAW_CHUNK) this.chunks.push({ a, b: Math.min(total, a + RAW_CHUNK), s0: 0, s1: 0, state: State.Idle, tries: 0 });
      if (head?.length) {
        // the probe already holds the start of the file
        this.raw.set(head.subarray(0, Math.min(head.length, this.chunks[0].b)));
        if (head.length >= this.chunks[0].b) this.chunks[0].state = State.Done;
      }
    } else {
      this.chunks.push({ a: 0, b: 0, s0: 0, s1: 0, state: State.Idle, tries: 0 }); // one plain GET
    }
  }

  /** Probe `url` (reads its header). Throws when the URL can't be fetched. */
  static async open(url: string, options: ProgressiveAudioOptions = {}): Promise<ProgressiveAudio> {
    const chunkSeconds = options.chunkSeconds ?? 4;
    const probe = await fetchRange(url, 0, PROBE_BYTES);
    if (probe.status !== 206 || probe.total === null) return new ProgressiveAudio(url, null, null, null, chunkSeconds); // no range support
    const total = probe.total;
    const head = probe.bytes;
    const read = async (a: number, b: number) => {
      b = Math.min(b, total);
      if (b <= head.length) return head.subarray(a, b);
      return (await fetchRange(url, a, b)).bytes;
    };
    let format: AudioFormat | null = null;
    try {
      format = await probeFormat(head, total, read);
    } catch {
      format = null;
    }
    if (format && !(format.length > 0 && format.sampleRate > 0 && format.channels > 0)) format = null;
    return new ProgressiveAudio(url, total, format, head, chunkSeconds);
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }

  /** Bytes downloaded so far / in total (null while unknown). */
  get progress(): { loaded: number; total: number | null } {
    let loaded = 0;
    for (const c of this.chunks) if (c.state === State.Done) loaded += c.b - c.a;
    return { loaded: this.complete ? (this.total ?? loaded) : loaded, total: this.total };
  }

  /** The whole file once complete; before that, what is loaded with silence in the gaps. */
  buffer(): AudioBuffer {
    if (this.full) return this.full;
    if (this.rendered) return this.rendered;
    const buf = new AudioBuffer({ length: Math.max(1, this.length), numberOfChannels: Math.max(1, this.channels), sampleRate: this.sampleRate });
    for (const s of this.segments) {
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const src = s.buffer.getChannelData(Math.min(c, s.buffer.numberOfChannels - 1));
        const n = Math.min(src.length, buf.length - s.start);
        if (n > 0 && s.start >= 0) buf.copyToChannel(src.subarray(0, n), c, s.start);
      }
    }
    return (this.rendered = buf);
  }

  /** Samples loaded without a gap from `from`: the end of that run (`from` itself if nothing is loaded there). */
  coveredUntil(from: number): number {
    if (this.complete) return Math.max(from, this.length);
    const tol = 2;
    let end = from;
    for (const s of this.segments) {
      const e = s.start + s.buffer.length;
      if (s.start > end + tol) {
        if (e > from) break;
        continue;
      }
      if (e > end) end = e;
    }
    return end;
  }

  /**
   * Split the not-yet-requested chunk containing track-local sample `sample` at that point, so loading can start
   * right there (after a seek) instead of at the chunk's start. The part before it loads later, like any chunk.
   */
  splitAt(sample: number): void {
    const f = this.format;
    if (!f || this.complete || sample <= 0 || sample >= this.length) return;
    const i = this.chunks.findIndex((c) => c.s1 > sample);
    const c = this.chunks[i];
    if (!c || c.state !== State.Idle || sample <= c.s0) return;
    // last byte whose (estimated) sample is at or before the target; sampleAt grows with the byte position
    let lo = c.a, hi = c.b;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (f.sampleAt(mid) <= sample) lo = mid;
      else hi = mid;
    }
    const MIN = 4096; // not worth a request of its own
    if (lo - c.a < MIN || c.b - lo < MIN) return;
    const tail: Chunk = { a: lo, b: c.b, s0: f.sampleAt(lo), s1: c.s1, state: State.Idle, tries: 0 };
    c.b = lo;
    c.s1 = tail.s0;
    this.chunks.splice(i + 1, 0, tail);
  }

  /** Whether [t, t + ahead] (track-local seconds) can be played. */
  readyAt(t: number, ahead: number): boolean {
    if (this.complete || this.failed) return true; // a failed track plays what it has rather than stalling
    if (!this.format) return false;
    const s = Math.max(0, Math.floor(t * this.sampleRate));
    const e = Math.min(this.length, Math.ceil((t + ahead) * this.sampleRate));
    if (s >= this.length) return true;
    if (this.coveredUntil(s) >= e) return true;
    // chunks that finished without producing audio there (undecodable data) must not stall playback forever
    return this.chunks.every((c) => c.s1 <= s || c.s0 >= e || c.state === State.Done || c.state === State.Failed);
  }

  /** @internal Called by the loader with a chunk's bytes. */
  async ingest(chunk: Chunk, base: number, bytes: Uint8Array): Promise<void> {
    if (!this.format) {
      if (this.raw) this.raw.set(bytes, chunk.a);
      else this.raw = bytes;
      return;
    }
    const placed = await this.format.decode(bytes, base, chunk.a, chunk.b);
    chunk.units = placed?.units;
    if (placed && placed.chans.length && placed.chans[0].length) this.place(chunk, placed);
  }

  private place(chunk: Chunk, p: PlacedAudio) {
    const buffer = new AudioBuffer({ length: p.chans[0].length, numberOfChannels: this.channels, sampleRate: this.sampleRate });
    for (let c = 0; c < this.channels; c++) buffer.copyToChannel(p.chans[Math.min(c, p.chans.length - 1)] as Float32Array<ArrayBuffer>, c);
    const seg: AudioSegment = { start: p.start, buffer, exact: p.exact };
    chunk.seg = seg;
    this.insert(seg);
    this.peaks.write(seg.start, p.chans);
    this.rendered = null;
    this.listener?.segment(seg);
  }

  private insert(seg: AudioSegment) {
    let i = this.segments.length;
    while (i > 0 && this.segments[i - 1].start > seg.start) i--;
    this.segments.splice(i, 0, seg);
  }

  /** MP3: move provisionally placed chunks once every chunk in front of them is loaded. */
  private fixPositions() {
    const f = this.format;
    if (!f?.unitStart) return;
    let units = 0, moved = false;
    for (const c of this.chunks) {
      if (c.state !== State.Done || c.units === undefined) break;
      const seg = c.seg;
      if (seg && !seg.exact) {
        seg.exact = true;
        const start = Math.max(0, f.unitStart(units));
        // now that it is placed, cut what runs past the end of the file
        if (f.exactLength && start + seg.buffer.length > this.length) {
          const keep = Math.max(1, this.length - start);
          const cut = new AudioBuffer({ length: keep, numberOfChannels: seg.buffer.numberOfChannels, sampleRate: seg.buffer.sampleRate });
          for (let k = 0; k < cut.numberOfChannels; k++) cut.copyToChannel(seg.buffer.getChannelData(k).subarray(0, keep), k);
          this.peaks.clear(seg.start, seg.buffer.length);
          seg.buffer = cut;
          moved = true;
        }
        if (start !== seg.start) {
          this.peaks.clear(seg.start, seg.buffer.length);
          this.segments.splice(this.segments.indexOf(seg), 1);
          seg.start = start;
          this.insert(seg);
          const chans: Float32Array[] = [];
          for (let k = 0; k < seg.buffer.numberOfChannels; k++) chans.push(seg.buffer.getChannelData(k));
          this.peaks.write(seg.start, chans);
          moved = true;
        }
      }
      units += c.units;
    }
    if (moved) {
      // neighbours may have been cleared under the old position: repaint them
      for (const s of this.segments) {
        const chans: Float32Array[] = [];
        for (let k = 0; k < s.buffer.numberOfChannels; k++) chans.push(s.buffer.getChannelData(k));
        this.peaks.write(s.start, chans);
      }
      this.rendered = null;
      this.listener?.moved();
    }
  }

  /** @internal A chunk finished (or failed for good). */
  async settle(): Promise<void> {
    this.fixPositions();
    if (this.chunks.some((c) => c.state === State.Failed)) this.failed = true;
    if (this.complete || this.settling || this.chunks.some((c) => c.state === State.Idle || c.state === State.Loading)) return;
    if (!this.format) {
      const raw = this.raw;
      if (!raw || this.failed) return;
      this.settling = true;
      try {
        this.full = await decodeAudio(raw.buffer as ArrayBuffer);
      } catch (error) {
        this.failed = true;
        throw error;
      } finally {
        this.settling = false;
        this.raw = null;
      }
      this.sampleRate = this.full.sampleRate;
      this.channels = this.full.numberOfChannels;
      this.length = this.full.length;
      this.peaks = new Peaks(this.full);
    } else {
      let end = 0;
      for (const s of this.segments) end = Math.max(end, s.start + s.buffer.length);
      if (!this.format.exactLength && end > 0 && end !== this.length) {
        this.length = end;
        this.rendered = null;
        this.full = this.buffer();
        this.peaks = new Peaks(this.full);
      } else {
        this.full = this.buffer();
      }
    }
    this.rendered = null;
    this.segments = [{ start: 0, buffer: this.full, exact: true }];
    for (const c of this.chunks) c.seg = undefined;
    this.complete = true;
    this.listener?.complete();
  }
}

/**
 * Schedules chunk downloads of several {@link ProgressiveAudio}s: always the next chunk of the track whose loaded
 * audio runs out soonest after the focus time (the playhead), so all tracks fill up around it together. Once
 * everything after the focus is loaded, the rest follows in time order. Audible sources (see {@link add}) go first:
 * inaudible (muted / not soloed) ones only get requests while no audible source has anything left to load.
 */
export class AudioLoader {
  private sources: ProgressiveAudio[] = [];
  private active = 0;
  private disposed = false;
  /** False until {@link start} (preload "metadata"). */
  private started: boolean;
  private served = new Map<ProgressiveAudio, number>();
  private audible = new Map<ProgressiveAudio, () => boolean>();
  private serial = 0;
  private readonly concurrency: number;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly focus: () => number,
    options: ProgressiveAudioOptions = {},
  ) {
    this.concurrency = Math.max(1, options.concurrency ?? 3);
    this.started = (options.preload ?? "auto") === "auto";
  }

  /** Begin downloading (a no-op once started). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.splitAtFocus();
    this.pump();
  }

  /** Make every source's next chunk begin at the focus (see {@link ProgressiveAudio.splitAt}). */
  private splitAtFocus() {
    const t = this.focus();
    for (const s of this.sources) s.splitAt(Math.floor((t - s.offset) * s.sampleRate));
  }

  /** `audible`: whether the track is heard right now (default always); call {@link pump} when that changes. */
  add(src: ProgressiveAudio, audible?: () => boolean): void {
    this.sources.push(src);
    if (audible) this.audible.set(src, audible);
    // nothing left to download (a small file the header probe read whole): no chunk will run, so settle it now
    if (!src.complete && !src.failed && src.chunks.every((c) => c.state === State.Done)) void this.finish(src);
  }

  get done(): boolean {
    return this.sources.every((s) => s.complete || s.failed);
  }

  /** Resolves once every source is complete (or failed). */
  whenDone(): Promise<void> {
    if (this.done) return Promise.resolve();
    return new Promise((r) => this.waiters.push(r));
  }

  /** The focus moved (seek): drop requests far from it, then refill. */
  refocus(): void {
    this.splitAtFocus();
    const t = this.focus();
    for (const s of this.sources) {
      if (!s.format) continue;
      const local = (t - s.offset) * s.sampleRate;
      for (const c of s.chunks) {
        if (c.state !== State.Loading) continue;
        if (c.s1 < local - s.sampleRate || c.s0 > local + 30 * s.sampleRate) c.ctrl?.abort();
      }
    }
    this.pump();
  }

  pump(): void {
    while (this.started && !this.disposed && this.active < this.concurrency) {
      const next = this.pick();
      if (!next) break;
      void this.run(next.src, next.chunk);
    }
  }

  /** Stop loading `src` (its track was removed): its requests are aborted and it no longer counts for {@link done}. */
  remove(src: ProgressiveAudio): void {
    const i = this.sources.indexOf(src);
    if (i < 0) return;
    this.sources.splice(i, 1);
    this.served.delete(src);
    this.audible.delete(src);
    src.listener = null;
    for (const c of src.chunks) c.ctrl?.abort();
    if (this.done) {
      const w = this.waiters;
      this.waiters = [];
      w.forEach((r) => r());
    }
    this.pump();
  }

  dispose(): void {
    this.disposed = true;
    for (const s of this.sources) for (const c of s.chunks) c.ctrl?.abort();
    for (const s of this.sources) s.listener = null;
    this.sources = [];
    const w = this.waiters;
    this.waiters = [];
    w.forEach((r) => r());
  }

  private pick(): { src: ProgressiveAudio; chunk: Chunk } | null {
    const audible: ProgressiveAudio[] = [], silent: ProgressiveAudio[] = [];
    for (const s of this.sources) (this.audible.get(s)?.() ?? true ? audible : silent).push(s);
    const p = this.pickFrom(audible);
    if (p !== undefined) return p;
    return this.pickFrom(silent) ?? null;
  }

  /** The next chunk among `sources`: null = wait (urgent requests in flight), undefined = nothing left to load. */
  private pickFrom(sources: ProgressiveAudio[]): { src: ProgressiveAudio; chunk: Chunk } | null | undefined {
    const t = this.focus();
    let best: { src: ProgressiveAudio; chunk: Chunk; h: number; served: number } | null = null;
    const consider = (src: ProgressiveAudio, chunk: Chunk, h: number) => {
      const served = this.served.get(src) ?? 0;
      if (!best || h < best.h - 1e-9 || (Math.abs(h - best.h) <= 1e-9 && served < best.served)) best = { src, chunk, h, served };
    };
    // 0. urgent: what playback at the focus waits for. While any of it is missing, nothing else is requested,
    //    so it doesn't share the bandwidth with look-ahead.
    let urgentLoading = false;
    for (const src of sources) {
      if (src.complete || src.failed) continue;
      if (!src.format) {
        const c = src.chunks.find((k) => k.state === State.Idle);
        if (c) consider(src, c, -Infinity);
        else if (src.chunks.some((k) => k.state === State.Loading)) urgentLoading = true;
        continue;
      }
      const from = Math.max(0, (t - src.offset) * src.sampleRate);
      const to = Math.min(src.length, (t + URGENT_AHEAD - src.offset) * src.sampleRate);
      for (const c of src.chunks) {
        if (c.s1 <= from || c.s0 >= to) continue;
        if (c.state === State.Idle) {
          consider(src, c, src.offset + c.s0 / src.sampleRate);
          break;
        }
        if (c.state === State.Loading) urgentLoading = true;
      }
    }
    if (!best && urgentLoading) return null;
    // 1. per track, the first chunk not yet requested after the playhead: the track running out soonest wins
    if (!best) for (const src of sources) {
      if (src.complete || src.failed || !src.format) continue; // whole-file sources: phase 0
      const local = Math.max(0, (t - src.offset) * src.sampleRate);
      if (local >= src.length) continue;
      let j = src.chunks.findIndex((c) => c.s1 > local);
      if (j < 0) continue;
      while (j < src.chunks.length && src.chunks[j].state !== State.Idle) j++;
      if (j >= src.chunks.length) continue;
      consider(src, src.chunks[j], src.offset + src.chunks[j].s0 / src.sampleRate);
    }
    // 2. everything after the playhead is requested: the rest, earliest first
    if (!best) {
      for (const src of sources) {
        if (src.complete || src.failed || !src.format) continue;
        const c = src.chunks.find((k) => k.state === State.Idle);
        if (c) consider(src, c, src.offset + c.s0 / src.sampleRate);
      }
    }
    if (!best) return undefined;
    const b = best as { src: ProgressiveAudio; chunk: Chunk };
    this.served.set(b.src, ++this.serial);
    return b;
  }

  private async run(src: ProgressiveAudio, chunk: Chunk) {
    this.active++;
    chunk.state = State.Loading;
    const ctrl = (chunk.ctrl = new AbortController());
    try {
      const f = src.format;
      let base = chunk.a, bytes: Uint8Array;
      if (!src.total) {
        const res = await fetch(src.url, { signal: ctrl.signal });
        if (!res.ok) throw new HttpError(`[midilane] Failed to fetch ${src.url}: ${res.status} ${res.statusText}`);
        bytes = new Uint8Array(await res.arrayBuffer());
        base = 0;
      } else {
        const lo = f ? Math.max(0, chunk.a - f.preBytes) : chunk.a;
        const hi = f ? Math.min(src.total, chunk.b + f.postBytes) : chunk.b;
        const r = await fetchRange(src.url, lo, hi, ctrl.signal);
        if (r.status !== 206) throw new HttpError(`[midilane] ${src.url}: the server stopped answering range requests`);
        base = lo;
        bytes = r.bytes;
      }
      if (this.disposed) return;
      await src.ingest(chunk, base, bytes);
      chunk.state = State.Done;
    } catch (error) {
      if (this.disposed) return;
      if (ctrl.signal.aborted) chunk.state = State.Idle;
      else if (++chunk.tries < MAX_TRIES && !(error instanceof HttpError && /: 4\d\d /.test(error.message))) {
        chunk.state = State.Idle;
        await new Promise((r) => setTimeout(r, 300 * chunk.tries));
      } else {
        chunk.state = State.Failed;
        src.listener?.error(error);
      }
    } finally {
      chunk.ctrl = undefined;
      this.active--;
    }
    if (this.disposed) return;
    await this.finish(src);
  }

  /** After a chunk: let the source settle (complete / failed), wake waiters, request more. */
  private async finish(src: ProgressiveAudio) {
    try {
      await src.settle();
    } catch (error) {
      src.listener?.error(error);
    }
    if (this.done) {
      const w = this.waiters;
      this.waiters = [];
      w.forEach((r) => r());
    }
    this.pump();
  }
}
