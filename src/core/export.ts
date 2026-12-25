import { clickGain, clickSamples } from "./metronome";
import { BasicMIDI, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer, type BasicSoundBank } from "spessasynth_core";
import type { Player } from "./player";
import { fileChannel } from "./notes";

/** File formats {@link exportSong} can produce. */
export type ExportFormat = "wav" | "mp3" | "opus" | "midi";

/** All formats, in menu order. */
export const EXPORT_FORMATS: ExportFormat[] = ["wav", "mp3", "opus", "midi"];

/** Human-readable labels for {@link ExportFormat}s. */
export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  wav: "WAV",
  mp3: "MP3",
  opus: "Opus",
  midi: "MIDI",
};

const EXT: Record<ExportFormat, string> = { wav: "wav", mp3: "mp3", opus: "opus", midi: "mid" };
const MIME: Record<ExportFormat, string> = { wav: "audio/wav", mp3: "audio/mpeg", opus: "audio/ogg; codecs=opus", midi: "audio/midi" };

/** Options for {@link exportSong} / {@link renderMix}. */
export interface ExportOptions {
  /** Output sample rate for WAV/MP3. Default 44100 (Opus always renders at 48000). */
  sampleRate?: number;
  /** Seconds rendered after the end so notes/reverb can ring out. Default 1. */
  tail?: number;
  /** Apply the current mute / solo / gain / pan. Default true. */
  useMixer?: boolean;
  /** Scale the mix so its peak hits -0.1 dBFS (only ever turns down if it would clip, unless true). Default false. */
  normalize?: boolean;
  /** MP3 bitrate in kbps. Default 192. */
  mp3Bitrate?: number;
  /** Opus bitrate in bits/s. Default 128000. */
  opusBitrate?: number;
  /**
   * Mix in the metronome clicks (audio formats only), with the player's metronome source / volume / accent /
   * subdivision. `true` exports them even when the metronome is switched off; `"auto"` only when it is on.
   * Default false.
   */
  metronome?: boolean | "auto";
  /** Progress callback, 0…1 (audio formats only). */
  onProgress?: (fraction: number) => void;
  /** Abort a long render. */
  signal?: AbortSignal;
}

/**
 * File name for an export of `player`: `base` (default: the player title, else "export") with the format's
 * extension. A known audio/MIDI extension already on `base` is replaced; characters invalid in file names become "_".
 */
export function exportFileName(player: Player, format: ExportFormat, base?: string): string {
  const name = (base ?? player.title ?? "").replace(/\.(midi?|wav|mp3|ogg|opus)$/i, "").replace(/[\\/:*?"<>|]+/g, "_").trim() || "export";
  return `${name}.${EXT[format]}`;
}

/**
 * Export the player's content as a file. MIDI returns the loaded file's bytes; audio formats
 * render MIDI (with the engine's soundfont) plus audio tracks offline, faster than realtime.
 */
export async function exportSong(player: Player, format: ExportFormat, options: ExportOptions = {}): Promise<Blob> {
  if (format === "midi") {
    if (!player.song) throw new Error("[midilane] nothing to export: no MIDI loaded");
    player.syncSongBytes();
    return new Blob([player.song.bytes], { type: MIME.midi });
  }
  const sampleRate = format === "opus" ? 48000 : options.sampleRate ?? 44100;
  // Share of the progress bar spent rendering; the rest is encoding.
  const split = format === "mp3" ? 0.4 : format === "opus" ? 0.8 : 1;
  const report = options.onProgress;
  const [left, right] = await renderMix(player, { ...options, sampleRate, onProgress: report && ((f) => report(f * split)) });
  const encProgress = (f: number) => {
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
    report?.(split + f * (1 - split));
  };
  let blob: Blob;
  switch (format) {
    case "wav":
      blob = new Blob([encodeWav(left, right, sampleRate)], { type: MIME.wav });
      break;
    case "mp3":
      blob = new Blob(await encodeMp3(left, right, sampleRate, options.mp3Bitrate ?? 192, encProgress), { type: MIME.mp3 });
      break;
    case "opus":
      blob = new Blob(await encodeOpus(left, right, sampleRate, options.opusBitrate ?? 128000, encProgress), { type: MIME.opus });
      break;
  }
  report?.(1);
  return blob;
}

/** Trigger a browser download of `blob`. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ------------------------------------------------------------------ render

const bankCache = new WeakMap<ArrayBuffer, BasicSoundBank>();
const BLOCK = 128;
const yieldToUI = () => new Promise<void>((r) => setTimeout(r, 0));

/** Render the whole song (MIDI + audio tracks) to stereo PCM at `options.sampleRate` (default 44100). */
export async function renderMix(player: Player, options: ExportOptions = {}): Promise<[Float32Array, Float32Array]> {
  const sampleRate = options.sampleRate ?? 44100;
  const useMixer = options.useMixer ?? true;
  await player.audioLoaded(); // progressively loaded audio must be complete (its length may still change)
  const duration = player.duration + (options.tail ?? 1);
  if (!player.tracks.length || !(duration > 0)) throw new Error("[midilane] nothing to export");
  const length = Math.ceil(duration * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const hasAudio = player.tracks.some((t) => t.kind === "audio");
  const progress = (f: number) => options.onProgress?.(hasAudio ? f * 0.9 : f);

  if (player.song) {
    player.syncSongBytes();
    const sfBytes = await player.engine.prefetchSoundFont();
    let bank = bankCache.get(sfBytes);
    if (!bank) bankCache.set(sfBytes, (bank = SoundBankLoader.fromArrayBuffer(sfBytes.slice(0))));
    const synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false });
    synth.soundBankManager.addSoundBank(bank, "main");
    await synth.ready;
    synth.setSystemParameter("autoAllocateVoices", true);
    const seq = new SpessaSynthSequencer(synth);
    seq.skipToFirstNoteOn = false;
    seq.loopCount = 0;
    seq.loadNewSongList([BasicMIDI.fromArrayBuffer(player.song.bytes.slice(0))]);
    seq.play();
    if (useMixer) {
      for (const [abs, s] of player.channelMix()) {
        const ch = fileChannel(player.song, abs);
        while (synth.midiChannels.length <= ch) synth.createMIDIChannel();
        const c = synth.midiChannels[ch];
        c.setSystemParameter("isMuted", s.muted);
        c.setSystemParameter("gain", s.gain);
        c.setSystemParameter("pan", s.pan);
      }
    }
    let i = 0;
    let lastYield = performance.now();
    while (i < length) {
      seq.processTick();
      const n = Math.min(BLOCK, length - i);
      synth.process(left, right, i, n);
      i += n;
      if (performance.now() - lastYield > 30) {
        if (options.signal?.aborted) throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
        progress(i / length);
        await yieldToUI();
        lastYield = performance.now();
      }
    }
    // No synth.destroy(): it would destroy the cached sound bank too. The synth is just garbage-collected.
  }

  if (hasAudio) {
    // Mix audio tracks (resampled, with gain/pan) through an OfflineAudioContext.
    const ctx = new OfflineAudioContext(2, length, sampleRate);
    const midiBuf = ctx.createBuffer(2, length, sampleRate);
    midiBuf.copyToChannel(left, 0);
    midiBuf.copyToChannel(right, 1);
    const midiSrc = ctx.createBufferSource();
    midiSrc.buffer = midiBuf;
    midiSrc.connect(ctx.destination);
    midiSrc.start(0);
    for (const t of player.tracks) {
      if (t.kind !== "audio") continue;
      const m = player.getMixer(t.id);
      const gain = ctx.createGain();
      gain.gain.value = useMixer ? player.audioGain(t.id) : 1;
      const pan = ctx.createStereoPanner();
      pan.pan.value = useMixer ? m.pan : 0;
      const src = ctx.createBufferSource();
      src.buffer = t.buffer;
      src.connect(gain).connect(pan).connect(ctx.destination);
      src.start(Math.max(0, t.offset), Math.max(0, -t.offset));
    }
    const out = await ctx.startRendering();
    out.copyFromChannel(left, 0);
    out.copyFromChannel(right, 1);
  }

  const m = player.metronome;
  if (options.metronome === true || (options.metronome === "auto" && m.enabled)) {
    const normal = clickSamples(sampleRate, m.frequency);
    const accent = clickSamples(sampleRate, m.accentFrequency);
    const master = Math.pow(10, m.gainDb / 20);
    for (const c of player.metronomeClicks(0, player.duration)) {
      const buf = c.level === 0 && m.accent ? accent : normal;
      const g = master * clickGain(c.level, m.accent);
      const start = Math.round(c.time * sampleRate);
      const n = Math.min(buf.length, length - start);
      for (let k = 0; k < n; k++) {
        left[start + k] += buf[k] * g;
        right[start + k] += buf[k] * g;
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const target = 0.989; // -0.1 dBFS
  if (peak > 0 && (options.normalize || peak > 1)) {
    const g = target / peak;
    for (let i = 0; i < length; i++) {
      left[i] *= g;
      right[i] *= g;
    }
  }
  options.onProgress?.(1);
  return [left, right];
}

// ------------------------------------------------------------------ encoders

function toInt16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const s = Math.max(-1, Math.min(1, x[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** 16-bit stereo PCM WAV. */
export function encodeWav(left: Float32Array, right: Float32Array, sampleRate: number): ArrayBuffer {
  const n = left.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + n * 4, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, n * 4, true);
  const l = toInt16(left), r = toInt16(right);
  const pcm = new Int16Array(buf, 44, n * 2);
  for (let i = 0; i < n; i++) { pcm[2 * i] = l[i]; pcm[2 * i + 1] = r[i]; }
  return buf;
}

async function encodeMp3(left: Float32Array, right: Float32Array, sampleRate: number, kbps: number, progress: (f: number) => void): Promise<Uint8Array<ArrayBuffer>[]> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const enc = new Mp3Encoder(2, sampleRate, kbps);
  const l = toInt16(left), r = toInt16(right);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const STEP = 1152 * 8;
  let lastYield = performance.now();
  for (let i = 0; i < l.length; i += STEP) {
    const out = enc.encodeBuffer(l.subarray(i, i + STEP), r.subarray(i, i + STEP));
    if (out.length) chunks.push(new Uint8Array(out));
    if (performance.now() - lastYield > 30) {
      progress(i / l.length);
      await yieldToUI();
      lastYield = performance.now();
    }
  }
  const end = enc.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  return chunks;
}

const opusConfig = (bitrate: number, sampleRate = 48000): AudioEncoderConfig => ({ codec: "opus", sampleRate, numberOfChannels: 2, bitrate });

/** Whether this browser can export Opus: it has WebCodecs (secure contexts only) with an Opus encoder. Never rejects. */
export async function canExportOpus(bitrate = 128000): Promise<boolean> {
  if (typeof AudioEncoder === "undefined") return false;
  try {
    return !!(await AudioEncoder.isConfigSupported(opusConfig(bitrate))).supported;
  } catch {
    return false;
  }
}

/** Opus in an Ogg container, encoded with WebCodecs. */
async function encodeOpus(left: Float32Array, right: Float32Array, sampleRate: number, bitrate: number, progress: (f: number) => void): Promise<Uint8Array<ArrayBuffer>[]> {
  if (typeof AudioEncoder === "undefined") throw new Error("[midilane] Opus export needs WebCodecs (AudioEncoder), which this browser lacks");
  const config = opusConfig(bitrate, sampleRate);
  if (!(await canExportOpus(bitrate))) throw new Error("[midilane] this browser cannot encode Opus");

  const packets: { data: Uint8Array; samples: number }[] = [];
  let description: Uint8Array | undefined;
  let failure: unknown;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples: Math.round(((chunk.duration ?? 20000) * 48000) / 1e6) });
      const d = meta?.decoderConfig?.description;
      if (d && !description) description = new Uint8Array(d instanceof ArrayBuffer ? d : (d as ArrayBufferView).buffer.slice(0));
    },
    error: (e) => { failure = e; },
  });
  enc.configure(config);
  const FRAME = sampleRate; // 1 s per AudioData
  for (let i = 0; i < left.length; i += FRAME) {
    const n = Math.min(FRAME, left.length - i);
    const planar = new Float32Array(n * 2);
    planar.set(left.subarray(i, i + n), 0);
    planar.set(right.subarray(i, i + n), n);
    const data = new AudioData({ format: "f32-planar", sampleRate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / sampleRate) * 1e6), data: planar });
    enc.encode(data);
    data.close();
    progress(i / left.length);
    while (enc.encodeQueueSize > 2) await yieldToUI();
  }
  await enc.flush();
  enc.close();
  if (failure) throw failure;

  // OpusHead: reuse the encoder's if it gave one, else build it (pre-skip 312 = libopus lookahead).
  const isHead = description && description.length >= 19 && String.fromCharCode(...description.subarray(0, 8)) === "OpusHead";
  const head = isHead ? description! : opusHead(312, sampleRate);
  const preSkip = new DataView(head.buffer, head.byteOffset).getUint16(10, true);
  const vendor = new TextEncoder().encode("midilane");
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode("OpusTags"));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const ogg = new OggWriter();
  ogg.page([head], 0n, 0x02);
  ogg.page([tags], 0n, 0);
  const totalGranule = BigInt(preSkip + Math.round((left.length * 48000) / sampleRate));
  let granule = 0n;
  let batch: Uint8Array[] = [];
  let segs = 0;
  let batchSamples = 0;
  for (let k = 0; k < packets.length; k++) {
    const p = packets[k];
    const pSegs = Math.floor(p.data.length / 255) + 1;
    if (batch.length && (segs + pSegs > 255 || batchSamples >= 48000)) {
      ogg.page(batch, granule, 0);
      batch = []; segs = 0; batchSamples = 0;
    }
    batch.push(p.data);
    segs += pSegs;
    batchSamples += p.samples;
    granule += BigInt(p.samples);
  }
  ogg.page(batch, granule < totalGranule ? granule : totalGranule, 0x04);
  return ogg.chunks;
}

function opusHead(preSkip: number, inputRate: number): Uint8Array {
  const b = new Uint8Array(19);
  const v = new DataView(b.buffer);
  b.set(new TextEncoder().encode("OpusHead"));
  b[8] = 1; b[9] = 2;
  v.setUint16(10, preSkip, true);
  v.setUint32(12, inputRate, true);
  v.setInt16(16, 0, true);
  b[18] = 0;
  return b;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

class OggWriter {
  chunks: Uint8Array<ArrayBuffer>[] = [];
  private seq = 0;
  private serial = (Math.random() * 0xffffffff) >>> 0;

  page(packets: Uint8Array[], granule: bigint, flags: number) {
    const lacing: number[] = [];
    for (const p of packets) {
      let n = p.length;
      while (n >= 255) { lacing.push(255); n -= 255; }
      lacing.push(n);
    }
    const bodyLen = packets.reduce((s, p) => s + p.length, 0);
    const page = new Uint8Array(27 + lacing.length + bodyLen);
    const v = new DataView(page.buffer);
    page.set([0x4f, 0x67, 0x67, 0x53]); // "OggS"
    page[4] = 0;
    page[5] = flags;
    v.setBigUint64(6, granule, true);
    v.setUint32(14, this.serial, true);
    v.setUint32(18, this.seq++, true);
    page[26] = lacing.length;
    page.set(lacing, 27);
    let o = 27 + lacing.length;
    for (const p of packets) { page.set(p, o); o += p.length; }
    let crc = 0;
    for (let i = 0; i < page.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ page[i]) & 0xff]) >>> 0;
    v.setUint32(22, crc, true);
    this.chunks.push(page);
  }
}
