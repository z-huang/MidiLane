import { afterEach, expect, test, vi } from "vitest";
import { audioChanges } from "../../gradio-component/frontend/wav";
import { FakeServer } from "../support/fake-audio";

afterEach(() => vi.unstubAllGlobals());

/** 16-bit WAV of `frames` stereo frames: a ramp on the left (plus `noise`), its negative on the right. */
function wav(frames: number, { rate = 8000, noise = 0, junk = 0, bits = 16 } = {}): Uint8Array {
  const v = new DataView(new ArrayBuffer(44 + junk + frames * 4));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint16(34, bits, true);
  if (junk) {
    text(36, "LIST");
    v.setUint32(40, junk - 8, true);
  }
  text(36 + junk, "data");
  v.setUint32(40 + junk, frames * 4, true);
  for (let i = 0; i < frames; i++) {
    v.setInt16(44 + junk + i * 4, (i % 20000) + noise, true);
    v.setInt16(46 + junk + i * 4, -(i % 20000), true);
  }
  return new Uint8Array(v.buffer);
}
const track = (src: string, o = {}) => [{ src, name: "Model", ...o }];

test("only the new part is downloaded and added", async () => {
  const server = new FakeServer().add("/1.wav", wav(50_000)).add("/2.wav", wav(50_003, { noise: 1 })).install();
  const changes = await audioChanges(track("/1.wav"), track("/2.wav"), () => true);
  expect(changes).toEqual([{ audio: 0, add: [Int16Array.of(10_001, 10_002, 10_003), Int16Array.of(-10_000, -10_001, -10_002)] }]);
  const size = (r: string) => { const [a, b] = r.split("-").map(Number); return b! - a! + 1; };
  expect(server.requests.reduce((sum, r) => sum + size(r.range), 0)).toBeLessThan(60_000);
  // Gradio's answer to a range that ends after the file is broken
  for (const { url, range } of server.requests) expect(Number(range.split("-")[1])).toBeLessThan(44 + (url === "/1.wav" ? 50_000 : 50_003) * 4);
});

test("a track that was loaded as a file starts over as one that can be added to", async () => {
  new FakeServer().add("/1.wav", wav(10)).add("/2.wav", wav(12, { junk: 100 })).install();
  const [change] = (await audioChanges(track("/1.wav"), track("/2.wav"), () => false))!;
  expect(change).toMatchObject({ audio: 0, restart: { sampleRate: 8000, channels: 2 } });
  expect((change as { add: Int16Array[] }).add[0]).toHaveLength(12);
});

test("same file, and a new track after it", async () => {
  expect(await audioChanges(track("/1.wav"), [...track("/1.wav"), { src: "/b.mp3" }], () => true)).toEqual([{ audio: 1, create: { src: "/b.mp3" } }]);
});

test("other audio, shorter, other rate, other fields, other formats: not a continuation", async () => {
  new FakeServer()
    .add("/1.wav", wav(9000))
    .add("/other.wav", wav(9500, { noise: 500 }))
    .add("/short.wav", wav(8000))
    .add("/rate.wav", wav(9500, { rate: 16000 }))
    .add("/24.wav", wav(9500, { bits: 24 }))
    .add("/a.mp3", new Uint8Array(5000))
    .add("/ok.wav", wav(9500))
    .install();
  for (const url of ["/other.wav", "/short.wav", "/rate.wav", "/24.wav", "/a.mp3", "/missing.wav"]) expect(await audioChanges(track("/1.wav"), track(url), () => true), url).toBeNull();
  expect(await audioChanges(track("/1.wav"), track("/ok.wav", { offset: 1 }), () => true)).toBeNull();
  expect(await audioChanges(track("/1.wav"), [], () => true)).toBeNull();
  expect(await audioChanges(track("/1.wav"), track("/ok.wav"), () => true)).toHaveLength(1);
});
