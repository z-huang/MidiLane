import type { AudioSource } from "midilane";
import { canonical } from "./json";

// Growing audio: every step of a generator is a WAV file with all audio so far. Only its header, a few short pieces to
// compare and the new part are downloaded.

/** A 16-bit PCM WAV file on a server that answers range requests. */
interface Wav {
  url: string;
  rate: number;
  channels: number;
  /** Byte position of the first frame. */
  start: number;
  frames: number;
}

/** Bytes `from` to `to` (exclusive), and the size of the file. The range must lie within the file: Gradio's answer is broken otherwise. */
async function read(url: string, from: number, to: number): Promise<{ bytes: ArrayBuffer; total: number }> {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${to - 1}` } });
  const total = Number(res.headers.get("Content-Range")?.split("/")[1]);
  if (res.status !== 206 || !total) {
    void res.body?.cancel();
    throw new Error("no range requests");
  }
  return { bytes: await res.arrayBuffer(), total };
}

/** Bytes of the shortest possible header (all of it, in most files). */
const MIN_HEADER = 44;
const MAX_HEADER = 4096;

async function open(url: string): Promise<Wav | null> {
  const { bytes, total } = await read(url, 0, MIN_HEADER);
  return parse(url, bytes, total) ?? (total > MIN_HEADER ? parse(url, (await read(url, 0, Math.min(MAX_HEADER, total))).bytes, total) : null);
}

function parse(url: string, bytes: ArrayBuffer, total: number): Wav | null {
  const v = new DataView(bytes);
  const id = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  if (v.byteLength < 12 || id(0) !== "RIFF" || id(8) !== "WAVE") return null;
  let rate = 0, channels = 0;
  for (let at = 12; at + 8 <= v.byteLength; ) {
    const size = v.getUint32(at + 4, true);
    if (id(at) === "fmt ") {
      if (at + 24 > v.byteLength) return null;
      const format = v.getUint16(at + 8, true);
      // 0xfffe: "extensible", whose real format comes later in the chunk
      const pcm = format === 1 || (format === 0xfffe && at + 34 <= v.byteLength && v.getUint16(at + 32, true) === 1);
      if (!pcm || v.getUint16(at + 22, true) !== 16) return null;
      channels = v.getUint16(at + 10, true);
      rate = v.getUint32(at + 12, true);
    } else if (id(at) === "data") {
      const start = at + 8;
      return channels ? { url, rate, channels, start, frames: Math.floor(Math.min(size, total - start) / (2 * channels)) } : null;
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

/** Interleaved samples of frames `from` to `to`. */
async function samples(wav: Wav, from: number, to: number): Promise<Int16Array> {
  if (to <= from) return new Int16Array(0);
  const frame = 2 * wav.channels;
  return new Int16Array((await read(wav.url, wav.start + from * frame, wav.start + to * frame)).bytes);
}

function split(data: Int16Array, channels: number): Int16Array[] {
  return Array.from({ length: channels }, (_, c) => Int16Array.from({ length: Math.floor(data.length / channels) }, (_, i) => data[i * channels + c]!));
}

/** Frames per piece that is compared, and how far samples may be apart (a model that decodes again rounds differently). */
const PIECE = 2048;
const TOLERANCE = 16;

async function startsWith(next: Wav, old: Wav): Promise<boolean> {
  if (next.rate !== old.rate || next.channels !== old.channels || next.frames < old.frames) return false;
  const last = Math.max(0, old.frames - PIECE);
  const same = await Promise.all(
    [...new Set([0, last >> 1, last])].map(async (from) => {
      const to = Math.min(old.frames, from + PIECE);
      const [a, b] = await Promise.all([samples(old, from, to), samples(next, from, to)]);
      return a.length === b.length && a.every((x, i) => Math.abs(x - b[i]!) <= TOLERANCE);
    }),
  );
  return same.every(Boolean);
}

/** The change for the audio track at index `audio`: `create` it, or add samples (`restart`: to an emptied track). */
export type AudioChange = { audio: number } & ({ create: AudioSource } | { add: Int16Array[]; restart?: { sampleRate: number; channels: number } });

/**
 * The changes that turn the audio tracks `old` into `next`, or null when they don't continue them. New tracks come
 * after the old ones. `streaming` says whether a track is one that can be added to already.
 */
export async function audioChanges(old: AudioSource[], next: AudioSource[], streaming: (audio: number) => boolean): Promise<AudioChange[] | null> {
  if (next.length < old.length) return null;
  const changes = await Promise.all(
    next.map(async (track, audio): Promise<AudioChange | undefined | null> => {
      const before = old[audio];
      if (!before) return { audio, create: track };
      const { src: a, ...oldRest } = before;
      const { src: b, ...rest } = track;
      if (canonical(oldRest) !== canonical(rest)) return null;
      if (a === b) return undefined;
      if (typeof a !== "string" || typeof b !== "string") return null;
      try {
        const [from, to] = await Promise.all([open(a), open(b)]);
        if (!from || !to || !(await startsWith(to, from))) return null;
        if (streaming(audio)) return to.frames > from.frames ? { audio, add: split(await samples(to, from.frames, to.frames), to.channels) } : undefined;
        return { audio, add: split(await samples(to, 0, to.frames), to.channels), restart: { sampleRate: to.rate, channels: Math.min(2, to.channels) } };
      } catch {
        return null; // the file is loaded the usual way, which reports what is wrong with it
      }
    }),
  );
  return changes.includes(null) ? null : changes.filter((c) => !!c);
}
