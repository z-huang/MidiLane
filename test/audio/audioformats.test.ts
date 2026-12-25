// src/core/audioformats.ts: header parsing (probeFormat) and per-chunk decoding for WAV / MP3 / FLAC / Ogg / MP4.
// WAV decodes in JS, so it is tested directly. Compressed formats go through decodeAudioData, faked here:
// - structural tests use a fake decoder (tail alignment, ownership of frames / packets, exact flags);
// - "sample-exact" tests decode with ffmpeg (what Chrome's decodeAudioData uses) and check that chunks decoded
//   on their own and put together equal the whole file decoded at once (docs/api/audio.md promises that).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { probeFormat, type AudioFormat } from "../../src/core/audioformats";
import { FFMPEG_BIN, ffmpegDecode, fixture, hasFfmpeg, installFakeAudio, makeWav, reader } from "./helpers";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function probe(bytes: Uint8Array, headSize = 16384) {
  const { read, reads } = reader(bytes);
  const fmt = await probeFormat(bytes.subarray(0, headSize), bytes.length, read);
  return { fmt, reads };
}

async function probeFixture(name: string) {
  const bytes = fixture(name);
  const { fmt, reads } = await probe(bytes);
  if (!fmt) throw new Error(`${name}: not recognised`);
  return { bytes, fmt, reads };
}

/** Decode chunk [a, b) the way the loader does: with preBytes / postBytes around it. */
function decodeChunk(fmt: AudioFormat, bytes: Uint8Array, a: number, b: number) {
  const lo = Math.max(0, a - fmt.preBytes), hi = Math.min(bytes.length, b + fmt.postBytes);
  return fmt.decode(bytes.subarray(lo, hi), lo, a, b);
}

// ------------------------------------------------------------------ probe

describe("probeFormat: detection", () => {
  test("too short or unknown data → null", async () => {
    expect((await probe(new Uint8Array(8))).fmt).toBeNull();
    expect((await probe(new Uint8Array(4096).fill(0x55))).fmt).toBeNull();
    const midi = new TextEncoder().encode("MThd\0\0\0\x06\0\x01\0\x02\0\x60MTrk");
    expect((await probe(midi)).fmt).toBeNull();
  });

  test.each([
    // name, kind, sampleRate, channels, length (samples; = ffmpeg's decoded length), exactLength
    ["wav_u8_mono.wav", "wav", 8000, 1, 2000, true],
    ["wav_s16_stereo.wav", "wav", 8000, 2, 2000, true],
    ["wav_s24_mono.wav", "wav", 8000, 1, 2000, true],
    ["wav_s32_mono.wav", "wav", 8000, 1, 2000, true],
    ["wav_f32_mono.wav", "wav", 8000, 1, 2000, true],
    ["wav_f64_mono.wav", "wav", 8000, 1, 2000, true],
    ["wav_list.wav", "wav", 8000, 1, 2000, true],
    ["wav_ext_3ch.wav", "wav", 8000, 3, 2000, true],
    ["mp3_cbr.mp3", "mp3", 22050, 1, 22050, true],
    ["mp3_vbr.mp3", "mp3", 22050, 1, 22050, true],
    ["mp3_id3.mp3", "mp3", 22050, 1, 22050, true],
    ["mp3_stereo.mp3", "mp3", 44100, 2, 44100, true],
    ["mp3_notag.mp3", "mp3", 22050, 1, 41 * 576, false],
    ["flac_mono.flac", "flac", 8000, 1, 2000, true],
    ["flac_stereo.flac", "flac", 8000, 2, 8000, true],
    ["ogg_vorbis.ogg", "ogg", 22050, 2, 22080, true],
    ["ogg_opus.opus", "ogg", 48000, 1, 48000, true],
    ["mp4_aac.m4a", "mp4", 22050, 1, 22050, true],
    ["mp4_aac_faststart.m4a", "mp4", 22050, 1, 22050, true],
  ] as const)("%s: %s %i Hz × %i, %i samples", async (name, kind, rate, channels, length, exactLength) => {
    const { fmt, bytes } = await probeFixture(name);
    expect(fmt.kind).toBe(kind);
    expect(fmt.sampleRate).toBe(rate);
    expect(fmt.channels).toBe(channels);
    expect(fmt.length).toBe(length);
    expect(fmt.exactLength).toBe(exactLength);
    expect(fmt.dataStart).toBeGreaterThanOrEqual(0);
    expect(fmt.dataEnd).toBeLessThanOrEqual(bytes.length);
    expect(fmt.dataEnd).toBeGreaterThan(fmt.dataStart);
    // sampleAt: 0 at the data start, never decreasing, ≈ length at the data end
    expect(fmt.sampleAt(fmt.dataStart)).toBe(0);
    let prev = 0;
    for (let p = fmt.dataStart; p <= fmt.dataEnd; p += 97) {
      const s = fmt.sampleAt(p);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
    expect(Math.abs(fmt.sampleAt(fmt.dataEnd) - fmt.length)).toBeLessThanOrEqual(kind === "mp4" ? 0 : 1152);
  });
});

describe("WAV", () => {
  test("header: data offset with and without a LIST chunk; WAVE_FORMAT_EXTENSIBLE", async () => {
    expect((await probeFixture("wav_s16_stereo.wav")).fmt.dataStart).toBe(44);
    const list = await probeFixture("wav_list.wav");
    expect(list.fmt.dataStart).toBe(112); // fmt (24) + LIST (68) before data
    expect(list.fmt.dataEnd).toBe(list.bytes.length);
    expect((await probeFixture("wav_ext_3ch.wav")).fmt.dataStart).toBe(68); // 40-byte extensible fmt
  });

  test("all sample formats decode to the same signal (within the format's quantisation)", async () => {
    const ref = await probeFixture("wav_f64_mono.wav");
    const want = (await ref.fmt.decode(ref.bytes, 0, ref.fmt.dataStart, ref.fmt.dataEnd))!.chans[0];
    expect(Math.max(...want.map(Math.abs))).toBeGreaterThan(0.1); // not silence
    for (const [name, tol] of [
      ["wav_u8_mono.wav", 1 / 128],
      ["wav_s24_mono.wav", 1 / 8388608],
      ["wav_s32_mono.wav", 1e-7],
      ["wav_f32_mono.wav", 1e-7],
      ["wav_list.wav", 1 / 32768],
      ["wav_ext_3ch.wav", 1 / 32768],
    ] as const) {
      const { fmt, bytes } = await probeFixture(name);
      const p = (await fmt.decode(bytes, 0, fmt.dataStart, fmt.dataEnd))!;
      expect(p.exact).toBe(true);
      expect(p.start).toBe(0);
      expect(p.chans).toHaveLength(fmt.channels);
      for (const ch of p.chans) {
        expect(ch.length).toBe(2000);
        for (let i = 0; i < 2000; i++) expect(Math.abs(ch[i] - want[i]), `${name}[${i}]`).toBeLessThanOrEqual(tol);
      }
    }
    // stereo: ffmpeg's mono → stereo upmix scales the signal; both channels carry it, de-interleaved
    const { fmt, bytes } = await probeFixture("wav_s16_stereo.wav");
    const [l, r] = (await fmt.decode(bytes, 0, fmt.dataStart, fmt.dataEnd))!.chans;
    expect([...l]).toEqual([...r]);
    const k = l[1] / want[1];
    for (let i = 0; i < 2000; i++) expect(Math.abs(l[i] - k * want[i])).toBeLessThanOrEqual(2 / 32768);
  });

  test("integer scaling and channel de-interleaving are exact (synthetic file)", async () => {
    const values = [0, 1, -1, 32767, -32768, 12345];
    const bytes = makeWav({ sampleRate: 1000, channels: 2, bits: 16, frames: values.length, sample: (i, c) => (c ? Math.min(32767, -values[i]) : values[i]) });
    const { fmt } = await probe(bytes);
    const p = (await fmt!.decode(bytes, 0, fmt!.dataStart, fmt!.dataEnd))!;
    expect([...p.chans[0]]).toEqual(values.map((v) => Math.fround(v / 32768)));
    expect(p.chans[1][3]).toBe(Math.fround(-32767 / 32768));
    expect(p.chans[1][4]).toBe(Math.fround(32767 / 32768));
  });

  test("24-bit sign extension and 8-bit offset binary", async () => {
    const w24 = makeWav({ sampleRate: 1000, channels: 1, bits: 24, frames: 4, sample: (i) => [0x7fffff, -0x800000, -1, 1][i] });
    const f24 = (await probe(w24)).fmt!;
    const p24 = (await f24.decode(w24, 0, f24.dataStart, f24.dataEnd))!;
    expect([...p24.chans[0]]).toEqual([0x7fffff / 0x800000, -1, -1 / 0x800000, 1 / 0x800000].map(Math.fround));
    const w8 = makeWav({ sampleRate: 1000, channels: 1, bits: 8, frames: 3, sample: (i) => [-128, 0, 127][i] });
    const f8 = (await probe(w8)).fmt!;
    expect([...(await f8.decode(w8, 0, f8.dataStart, f8.dataEnd))!.chans[0]]).toEqual([-1, 0, 127 / 128].map(Math.fround));
  });

  test("odd-sized chunk before data: the RIFF pad byte is skipped", async () => {
    const bytes = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 10, sample: (i) => i * 100, extra: [{ id: "junk", size: 7 }, { id: "LIST", size: 3 }] });
    const { fmt } = await probe(bytes);
    expect(fmt).not.toBeNull();
    expect(fmt!.dataStart).toBe(36 + 8 + 8 + 8 + 4 + 8); // fmt, junk 7+1, LIST 3+1, data header
    expect(fmt!.length).toBe(10);
    const p = (await fmt!.decode(bytes, 0, fmt!.dataStart, fmt!.dataEnd))!;
    expect(p.chans[0][9]).toBe(Math.fround(900 / 32768));
  });

  test("header chunks beyond the probed head are read through `read`", async () => {
    const bytes = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 100, sample: () => 0, extra: [{ id: "junk", size: 40000 }] });
    const { fmt, reads } = await probe(bytes, 16384);
    expect(fmt!.dataStart).toBe(36 + 8 + 40000 + 8);
    expect(reads.length).toBeGreaterThan(0);
  });

  test("streamed / RF64 / truncated data sizes: the data runs to the end of the file", async () => {
    for (const dataSize of [0, 0xffffffff, 1_000_000]) {
      const bytes = makeWav({ sampleRate: 8000, channels: 2, bits: 16, frames: 50, sample: () => 0, dataSize });
      const fmt = (await probe(bytes)).fmt!;
      expect(fmt.dataEnd, `dataSize ${dataSize}`).toBe(bytes.length);
      expect(fmt.length).toBe(50);
    }
    const rf64 = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 10, sample: () => 0, dataSize: 0xffffffff });
    rf64.set([0x52, 0x46, 0x36, 0x34]); // "RF64"
    expect((await probe(rf64)).fmt?.length).toBe(10);
  });

  test("a trailing partial sample frame (odd byte length) is ignored", async () => {
    const whole = makeWav({ sampleRate: 8000, channels: 2, bits: 16, frames: 20, sample: (i) => i });
    const bytes = new Uint8Array(whole.length + 3);
    bytes.set(whole);
    new DataView(bytes.buffer).setUint32(whole.length - 20 * 4 - 4, 20 * 4 + 3, true); // data size includes 3 stray bytes
    const fmt = (await probe(bytes)).fmt!;
    expect(fmt.length).toBe(20);
    const p = (await fmt.decode(bytes, 0, fmt.dataStart, fmt.dataEnd))!;
    expect(p.chans[0].length).toBe(20);
  });

  test("unsupported: compressed WAV (ADPCM), odd bit depths, no fmt chunk", async () => {
    const adpcm = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 4, sample: () => 0 });
    new DataView(adpcm.buffer).setUint16(20, 2, true);
    expect((await probe(adpcm)).fmt).toBeNull();
    const b12 = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 4, sample: () => 0 });
    new DataView(b12.buffer).setUint16(34, 12, true);
    expect((await probe(b12)).fmt).toBeNull();
    const nofmt = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 4, sample: () => 0 });
    nofmt.set([0x6a, 0x75, 0x6e, 0x6b], 12); // "fmt " → "junk"
    expect((await probe(nofmt)).fmt).toBeNull();
  });

  test("chunks: any byte range decodes the whole sample frames that start inside it; together they tile the file", async () => {
    const bytes = makeWav({ sampleRate: 8000, channels: 3, bits: 24, frames: 1000, sample: (i, c) => i * 3 + c });
    const fmt = (await probe(bytes)).fmt!;
    expect(fmt.preBytes).toBe(0);
    expect(fmt.postBytes).toBe(9); // one sample frame
    const cuts = [fmt.dataStart, fmt.dataStart + 1, fmt.dataStart + 100, fmt.dataStart + 2000, fmt.dataStart + 2001, fmt.dataEnd];
    let next = 0;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const p = await decodeChunk(fmt, bytes, cuts[k], cuts[k + 1]);
      if (!p) continue; // a range with no frame start in it owns nothing
      expect(p.start).toBe(next);
      for (let i = 0; i < p.chans[0].length; i++) for (let c = 0; c < 3; c++) expect(p.chans[c][i] * 8388608).toBeCloseTo((p.start + i) * 3 + c, 3);
      next = p.start + p.chans[0].length;
    }
    expect(next).toBe(1000);
  });

  test("chunk past the end of the data owns nothing", async () => {
    const bytes = makeWav({ sampleRate: 8000, channels: 1, bits: 16, frames: 10, sample: () => 0 });
    const fmt = (await probe(bytes)).fmt!;
    expect(await fmt.decode(bytes, 0, fmt.dataEnd, fmt.dataEnd + 100)).toBeNull();
    expect(fmt.sampleAt(0)).toBe(0); // before the data: clamped
  });
});

// ------------------------------------------------------------------ MP3

describe("MP3", () => {
  test("CBR with Info + LAME tag: the tag frame is skipped, encoder delay (+529 decoder delay) and padding trimmed", async () => {
    const { fmt, bytes } = await probeFixture("mp3_cbr.mp3");
    // MPEG-2 layer III, 32 kbps @ 22.05 kHz: 576-sample frames of 104/105 bytes; the first (tag) frame is 182 bytes
    expect(fmt.dataStart).toBe(182);
    expect(fmt.dataEnd).toBe(bytes.length);
    // LAME tag delay 576: 576 + 529 samples are dropped at the start, like a full decode
    expect(fmt.unitStart!(0)).toBe(-1105);
    expect(fmt.unitStart!(2)).toBe(2 * 576 - 1105);
    expect(fmt.length).toBe(22050); // 41 frames × 576 − 1105 − (padding − 529)
  });

  test("ID3v2 tag in front: header found after it (read past the probe head when the tag is long)", async () => {
    const { fmt } = await probeFixture("mp3_id3.mp3");
    expect(fmt.dataStart).toBe(63 + 182); // 10-byte ID3 header + 53 bytes of frames, then the tag frame
    expect(fmt.length).toBe(22050);

    // a 20 KB ID3 tag (with footer flag): the frames lie beyond the 16 KB head
    const mp3 = fixture("mp3_cbr.mp3");
    const tagSize = 20000;
    const big = new Uint8Array(10 + tagSize + 10 + mp3.length);
    big.set([0x49, 0x44, 0x33, 4, 0, 0x10, (tagSize >> 21) & 0x7f, (tagSize >> 14) & 0x7f, (tagSize >> 7) & 0x7f, tagSize & 0x7f]);
    big.set(mp3, 10 + tagSize + 10);
    const { fmt: f2, reads } = await probe(big);
    expect(f2?.kind).toBe("mp3");
    expect(f2!.dataStart).toBe(10 + tagSize + 10 + 182);
    expect(reads.some(([a]) => a === 10 + tagSize + 10)).toBe(true);
  });

  test("VBR with Xing + TOC: byte → sample mapping follows the TOC, not the average frame size", async () => {
    const { fmt } = await probeFixture("mp3_vbr.mp3");
    expect(fmt.length).toBe(22050);
    expect(fmt.exactLength).toBe(true);
    // the TOC maps the end of the data to all 41 frames, the start to frame 0
    expect(fmt.sampleAt(fmt.dataEnd)).toBe(41 * 576 - 1105);
    expect(fmt.sampleAt(fmt.dataStart)).toBe(0);
  });

  test("MPEG-1 stereo: Xing tag at the stereo side-info offset", async () => {
    const { fmt } = await probeFixture("mp3_stereo.mp3");
    expect(fmt.dataStart).toBe(208);
    expect(fmt.channels).toBe(2);
    expect(fmt.unitStart!(1)).toBe(1152 - 1105);
  });

  test("no Xing tag: length estimated from the frame size (exactLength false), nothing trimmed", async () => {
    const { fmt } = await probeFixture("mp3_notag.mp3");
    expect(fmt.dataStart).toBe(0);
    expect(fmt.exactLength).toBe(false);
    expect(fmt.unitStart!(1)).toBe(576);
  });

  test("bytes that merely look like a frame sync are not a stream (needs two consistent headers)", async () => {
    const d = new Uint8Array(20000);
    d[0] = 0xff;
    d[1] = 0xfb;
    d[2] = 0x90;
    expect((await probe(d)).fmt).toBeNull();
  });

  describe("decode (fake decoder)", () => {
    // the fake decoder returns `n` samples numbered from the end: -n … -1, so placement by the END is visible
    let lastBytes = 0;
    beforeEach(() => {
      installFakeAudio((bytes) => {
        lastBytes = bytes.length;
        const n = 5000;
        return [Float32Array.from({ length: n }, (_, i) => i - n)];
      });
    });

    test("first chunk: exact, starts at 0 (trim cut off), ends with the decoder's last sample", async () => {
      const { fmt, bytes } = await probeFixture("mp3_cbr.mp3");
      const b = fmt.dataStart + 1000;
      const p = (await decodeChunk(fmt, bytes, fmt.dataStart, b))!;
      expect(p.exact).toBe(true);
      expect(p.start).toBe(0);
      // frames starting in [dataStart, b): 10 frames of ~104.5 bytes
      expect(p.units).toBe(10);
      expect(p.chans[0].length).toBe(10 * 576 - 1105);
      expect(p.chans[0].at(-1)).toBe(-1);
    });

    test("later chunk: provisional start (exact false) + frame count for fixing it later", async () => {
      const { fmt, bytes } = await probeFixture("mp3_cbr.mp3");
      const a = fmt.dataStart + 1000, b = fmt.dataStart + 2000;
      const p = (await decodeChunk(fmt, bytes, a, b))!;
      expect(p.exact).toBe(false);
      expect(p.units).toBe(10);
      expect(p.chans[0].length).toBe(10 * 576);
      expect(p.chans[0].at(-1)).toBe(-1);
      // CBR: the estimate is the true position (10 frames before it)
      expect(p.start).toBe(fmt.unitStart!(10));
    });

    test("a range holding no frame start owns nothing", async () => {
      const { fmt, bytes } = await probeFixture("mp3_cbr.mp3");
      const p = (await decodeChunk(fmt, bytes, fmt.dataStart + 10, fmt.dataStart + 20))!;
      expect(p.units).toBe(0);
      expect(p.chans).toHaveLength(0);
    });

    test("the last chunk is cut at the file's length (end padding)", async () => {
      const { fmt, bytes } = await probeFixture("mp3_cbr.mp3");
      const p = (await decodeChunk(fmt, bytes, fmt.dataStart, fmt.dataEnd))!;
      expect(p.start + p.chans[0].length).toBe(fmt.length);
    });

    // Regression (fixed with this test suite): a provisional start estimated below 0 (a chunk among the first frames)
    // was clipped there, dropping the chunk's first samples for good; the loader later moved the chunk to its exact
    // place but the audio was gone (a gap of up to the encoder delay).
    test("an early provisional chunk keeps all its samples (start estimate clamped to 0, not clipped)", async () => {
      const { fmt, bytes } = await probeFixture("mp3_vbr.mp3");
      const p = (await decodeChunk(fmt, bytes, fmt.dataStart + 1, fmt.dataStart + 400))!;
      expect(p.exact).toBe(false);
      expect(p.units).toBeGreaterThan(0);
      expect(p.start).toBeGreaterThanOrEqual(0);
      expect(p.chans[0].length).toBe(p.units! * 576);
    });

    // Regression (fix in this test suite's change): the warm-up before a chunk was a fixed 8 frames, too little for
    // small (low-bitrate VBR) frames, where the bit reservoir reaches further back: the first frames of the chunk
    // then decoded wrong. The warm-up now spans at least 2 KB.
    test("warm-up before a mid-file chunk covers the bit reservoir: ≥ 2 KB of frames before the chunk", async () => {
      const { fmt, bytes } = await probeFixture("mp3_vbr.mp3"); // frames of ~45 bytes
      const a = fmt.dataStart + 1300;
      const p = (await decodeChunk(fmt, bytes, a, fmt.dataEnd))!;
      const ownBytes = fmt.dataEnd - a;
      // everything from the first frame to the chunk is given to the decoder (the file is shorter than 2 KB + 8 frames)
      expect(lastBytes).toBeGreaterThanOrEqual(ownBytes + 1300 - 100);
      expect(p.exact).toBe(false);
    });
  });
});

// ------------------------------------------------------------------ FLAC

describe("FLAC", () => {
  test("STREAMINFO: rate / channels / total samples; data after the metadata blocks", async () => {
    const { fmt, reads } = await probeFixture("flac_stereo.flac");
    expect(fmt.length).toBe(8000);
    expect(fmt.preBytes).toBe(0);
    // metadata blocks are walked with small reads (STREAMINFO, then the others' headers)
    expect(reads[0]).toEqual([4, 8]);
    expect(fmt.dataStart).toBeGreaterThan(42);
  });

  test("decode: whole frames whose header starts in the chunk; synthesized header has no total length / MD5", async () => {
    const seen: Uint8Array[] = [];
    installFakeAudio((b) => {
      seen.push(b.slice());
      return [new Float32Array(1152 * 2), new Float32Array(1152 * 2)];
    });
    const { fmt, bytes } = await probeFixture("flac_stereo.flac");
    const p = (await decodeChunk(fmt, bytes, fmt.dataStart, fmt.dataStart + 1))!;
    // a chunk of 1 byte at the first frame header still owns that frame (header starts inside)
    expect(p.start).toBe(0);
    expect(p.chans[0].length).toBe(1152);
    expect(p.exact).toBe(true);
    const head = seen[0];
    expect(String.fromCharCode(...head.subarray(0, 4))).toBe("fLaC");
    expect(head[4]).toBe(0x80); // last-metadata-block flag + STREAMINFO
    expect([...head.subarray(8 + 14, 8 + 34)].every((v) => v === 0)).toBe(true); // total samples + MD5 cleared
    // a range inside a frame (no header start) owns nothing
    expect(await decodeChunk(fmt, bytes, fmt.dataStart + 2, fmt.dataStart + 50)).toBeNull();
  });
});

// ------------------------------------------------------------------ Ogg

describe("Ogg", () => {
  test("Opus: 48 kHz, length = last granule − pre-skip; data after the two header packets", async () => {
    const { fmt } = await probeFixture("ogg_opus.opus");
    expect(fmt.dataStart).toBe(135); // OpusHead page (47) + OpusTags page (88)
    expect(fmt.length).toBe(48000);
  });

  test("Vorbis: data after the three header packets", async () => {
    const { fmt } = await probeFixture("ogg_vorbis.ogg");
    expect(fmt.dataStart).toBe(3405);
  });

  test("a corrupted page CRC is not a page: the stream isn't recognised", async () => {
    const bytes = fixture("ogg_opus.opus").slice();
    bytes[30] ^= 0xff; // inside the first page
    expect((await probe(bytes)).fmt).toBeNull();
  });

  test("a chunk with no complete packet before it asks for more data (throws, preBytes grows)", async () => {
    installFakeAudio(() => [new Float32Array(1)]);
    const { fmt, bytes } = await probeFixture("ogg_vorbis.ogg");
    const second = 5998; // second data page
    const before = fmt.preBytes;
    await expect(fmt.decode(bytes.subarray(second), second, second, bytes.length)).rejects.toThrow(/needs more data/);
    expect(fmt.preBytes).toBe(before * 2);
  });

  test("a range with no page start owns nothing", async () => {
    installFakeAudio(() => [new Float32Array(1)]);
    const { fmt, bytes } = await probeFixture("ogg_opus.opus");
    expect(await decodeChunk(fmt, bytes, 200, 300)).toBeNull();
  });
  describe.skipIf(!hasFfmpeg)("pages bigger than the probe window (ffmpeg's ~1 s pages at 160 kb/s, ~19 KB)", () => {
    /** 5 s of noise as Opus, and where its pages start. */
    function bigPages() {
      const dir = mkdtempSync(join(tmpdir(), "ml-ogg-"));
      const out = join(dir, "f.opus");
      try {
        const r = spawnSync(FFMPEG_BIN, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "anoisesrc=d=5:a=0.3:r=48000", "-c:a", "libopus", "-b:a", "160k", out]);
        if (r.status !== 0) throw new Error(String(r.stderr));
        const bytes = new Uint8Array(readFileSync(out));
        const pages: { at: number; size: number }[] = [];
        for (let i = 0; i + 27 <= bytes.length; ) {
          const nseg = bytes[i + 26];
          let size = 27 + nseg;
          for (let k = 0; k < nseg; k++) size += bytes[i + 27 + k];
          pages.push({ at: i, size });
          i += size;
        }
        return { bytes, data: pages.slice(2) }; // after OpusHead + OpusTags
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    test("the probe takes the page size from the header of a data page cut off at the end of its window", async () => {
      const { bytes, data } = bigPages();
      expect(data[0].at + data[0].size).toBeGreaterThan(16384); // the first data page does not fit in the window
      const { fmt } = await probe(bytes);
      expect(fmt!.postBytes).toBeGreaterThanOrEqual(data[0].size); // enough to finish a page a chunk ends in
    });

    test("a chunk whose own page is cut off at the end of its bytes asks for more after it (throws, postBytes grows)", async () => {
      installFakeAudio(() => [new Float32Array(1)]);
      const { bytes, data } = bigPages();
      const { fmt } = await probe(bytes);
      // the chunk owns pages 0 and 1 (page 1 starts inside it) but its bytes end inside page 1
      const a = data[0].at, b = data[1].at + 1, cut = data[1].at + 100;
      const before = fmt!.postBytes;
      await expect(fmt!.decode(bytes.subarray(0, cut), 0, a, b)).rejects.toThrow(/needs more data after it/);
      expect(fmt!.postBytes).toBeGreaterThan(before);
      // with the whole page it decodes (page 1 is not dropped: the output ends at its granule)
      const placed = await fmt!.decode(bytes.subarray(0, data[1].at + data[1].size), 0, a, b);
      expect(placed).not.toBeNull();
    });
  });
});

// ------------------------------------------------------------------ MP4

describe("MP4 / AAC", () => {
  test("moov after mdat and moov in front give the same timeline; edit list drops the 1024 priming samples", async () => {
    const end = await probeFixture("mp4_aac.m4a");
    const front = await probeFixture("mp4_aac_faststart.m4a");
    expect(end.fmt.length).toBe(front.fmt.length);
    expect(end.fmt.dataEnd - end.fmt.dataStart).toBe(front.fmt.dataEnd - front.fmt.dataStart);
    // first packet is priming: chunk at the data start begins at sample 0 after the edit
    expect(end.fmt.sampleAt(end.fmt.dataStart)).toBe(0);
    expect(end.fmt.preBytes).toBeGreaterThan(0);
  });

  test("decode wraps each packet in an ADTS header and places by packet time (priming cut)", async () => {
    const seen: Uint8Array[] = [];
    installFakeAudio((b) => {
      seen.push(b.slice());
      let frames = 0;
      for (let p = 0; p < b.length; p += ((b[p + 3] & 3) << 11) | (b[p + 4] << 3) | (b[p + 5] >> 5)) frames++;
      return [Float32Array.from({ length: frames * 1024 }, (_, i) => i - frames * 1024)];
    });
    const { fmt, bytes } = await probeFixture("mp4_aac.m4a");
    const p = (await decodeChunk(fmt, bytes, fmt.dataStart, fmt.dataEnd))!;
    expect(p.start).toBe(0);
    expect(p.chans[0].length).toBe(22050);
    // the last packet decodes to a full 1024 samples, of which the sample table keeps 22050 − 21504 = 546
    expect(p.chans[0].at(-1)).toBe(-1024 + 546 - 1);
    const adts = seen[0];
    expect(adts[0]).toBe(0xff);
    expect(adts[1]).toBe(0xf1);
    expect((adts[2] >> 6) + 1).toBe(2); // AAC LC
    expect(AAC_RATES[(adts[2] >> 2) & 0xf]).toBe(22050);
  });

  test("files with a video track, fragmented files and non-AAC audio are not progressive", async () => {
    // fragmented: a moof box before moov
    const bytes = fixture("mp4_aac.m4a");
    const frag = new Uint8Array(bytes.length + 8);
    frag.set(bytes.subarray(0, 28)); // ftyp
    frag.set([0, 0, 0, 8, 0x6d, 0x6f, 0x6f, 0x66], 28); // empty "moof"
    frag.set(bytes.subarray(28), 36);
    expect((await probe(frag)).fmt).toBeNull();
    // a "vide" handler anywhere → null
    const vid = fixture("mp4_aac_faststart.m4a").slice();
    const s = String.fromCharCode(...vid);
    const at = s.indexOf("soun");
    expect(at).toBeGreaterThan(0);
    vid.set([0x76, 0x69, 0x64, 0x65], at);
    expect((await probe(vid)).fmt).toBeNull();
  });
});
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

// ------------------------------------------------------------------ sample-exact chunked decoding (ffmpeg)

describe.skipIf(!hasFfmpeg)("chunked decode equals whole-file decode (ffmpeg as decodeAudioData)", () => {
  /**
   * Decode the data region split into `parts` chunks (in reverse order, like a seek), place MP3 chunks with
   * unitStart like the loader does once earlier chunks are known, and return the assembled signal.
   */
  async function assemble(fmt: AudioFormat, bytes: Uint8Array, parts: number) {
    const out = Array.from({ length: fmt.channels }, () => new Float32Array(fmt.length).fill(NaN));
    const span = fmt.dataEnd - fmt.dataStart;
    const placed: { k: number; start: number; chans: Float32Array[]; exact: boolean; units: number }[] = [];
    for (let k = parts - 1; k >= 0; k--) {
      const a = fmt.dataStart + Math.round((span * k) / parts), b = fmt.dataStart + Math.round((span * (k + 1)) / parts);
      const p = await decodeChunk(fmt, bytes, a, b);
      if (p) placed.push({ k, start: p.start, chans: p.chans, exact: p.exact, units: p.units ?? 0 });
    }
    placed.sort((x, y) => x.k - y.k);
    let units = 0;
    for (const p of placed) {
      const start = p.exact || !fmt.unitStart ? p.start : Math.max(0, fmt.unitStart(units));
      units += p.units;
      for (let c = 0; c < fmt.channels && p.chans.length; c++) out[c].set(p.chans[c].subarray(0, Math.max(0, fmt.length - start)), start);
    }
    return out;
  }

  test.each([
    "mp3_cbr.mp3",
    "mp3_vbr.mp3", // regression: 8-frame warm-up was too short for these small frames
    "mp3_id3.mp3",
    "mp3_stereo.mp3",
    "mp3_notag.mp3",
    "flac_mono.flac",
    "flac_stereo.flac",
    "ogg_vorbis.ogg",
    "ogg_opus.opus",
    "mp4_aac.m4a",
    "mp4_aac_faststart.m4a",
  ])("%s", async (name) => {
    installFakeAudio(ffmpegDecode);
    const { fmt, bytes } = await probeFixture(name);
    const full = await ffmpegDecode(bytes, fmt.sampleRate);
    expect(full[0].length).toBeGreaterThanOrEqual(fmt.length);
    for (const parts of [1, 2, 3, 5, 8]) {
      // real chunks are ≥ 32 KB; a fragment of one or two tiny frames isn't decodable at all (ffmpeg / Chrome)
      if ((fmt.dataEnd - fmt.dataStart) / parts < 300) continue;
      const got = await assemble(fmt, bytes, parts);
      for (let c = 0; c < fmt.channels; c++) {
        let bad = -1;
        for (let i = 0; i < fmt.length && bad < 0; i++) if (!(Math.abs(got[c][i] - full[c][i]) <= 1e-6)) bad = i;
        expect(bad, `${name}: ${parts} chunks, channel ${c}: first mismatch at sample`).toBe(-1);
      }
    }
  });
});
