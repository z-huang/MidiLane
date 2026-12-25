// A–B loop: setLoopRange / markLoop / PlayerSource.loopRange.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, audioBuffer, installAudioGlobals } from "../support/fake-audio";
import { note, smf, tempo } from "../support/midi";
import { lane, record, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** 8 quarter notes at 120 BPM, 4 s. */
const MIDI = () => smf([[tempo(0, 120)], Array.from({ length: 8 }, (_, i) => note(i * 480, 480, 0, 60 + i)).flat()]);

async function loaded(loopRange?: { start: number; end: number }) {
  const env = setup();
  await env.player.load({ midi: MIDI(), loopRange });
  return env;
}

describe("playback", () => {
  test("repeats the range without `loop`, `ended` or `pause`", async () => {
    const { player, seq } = await loaded({ start: 1, end: 2 });
    await player.play(); // from 0: leads into the loop
    const ev = record(player, "ended", "pause", "seek");
    await advance(1.9);
    expect(player.currentTime).toBeCloseTo(1.9, 2);
    await advance(0.2);
    expect(player.currentTime).toBeCloseTo(1.1, 1);
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=1", "play"]);
    await advance(5);
    expect(player.currentTime).toBeGreaterThanOrEqual(1);
    expect(player.currentTime).toBeLessThan(2);
    expect(ev).toEqual([]);
  });

  test("follows the playback rate", async () => {
    const { player } = await loaded({ start: 1, end: 2 });
    player.seek(1);
    player.playbackRate = 0.5;
    await player.play();
    await advance(1.9);
    expect(player.currentTime).toBeCloseTo(1.95, 2);
    await advance(0.2);
    expect(player.currentTime).toBeCloseTo(1.05, 1);
  });

  // The note scheduler works 100 ms ahead: the note on the loop's end (the next downbeat) must not be queued.
  test("notes and clicks at the end of the range don't sound", async () => {
    const env = setup({ player: { metronome: { enabled: true } } });
    const notes = [0, 0.5, 1, 1.5].map((start, i) => ({ pitch: 60 + i, start, duration: 0.25 }));
    await env.player.load({ notes: [{ notes }], bpm: 120, loopRange: { start: 0, end: 1 } });
    await env.player.play();
    await advance(3.2);
    const pitches = new Set(JSON.stringify(env.synth.noteOns()).match(/6[0-3]/g));
    expect([...pitches].sort()).toEqual(["60", "61"]);
    const clicks = env.ctx.played.map((s) => s.started!.when).sort((a, b) => a - b);
    for (let i = 1; i < clicks.length; i++) expect(clicks[i]! - clicks[i - 1]!).toBeGreaterThan(0.4);
  });

  test("audio restarts at the loop's start", async () => {
    const { player, ctx } = setup();
    await player.load({ audio: [{ src: audioBuffer(4) }], progressiveAudio: false, loopRange: { start: 1, end: 2 } });
    player.seek(1.5);
    await player.play();
    await advance(0.6);
    expect(ctx.played.map((s) => s.started!.offset)).toEqual([1.5, 1]);
    expect(ctx.sounding).toHaveLength(1);
  });

  test("playing or seeking past the end goes to the start; a paused seek stays", async () => {
    const { player } = await loaded({ start: 1, end: 2 });
    player.seek(3);
    expect(player.currentTime).toBe(3);
    await player.play();
    expect(player.currentTime).toBeCloseTo(1, 2);
    player.seek(3.5);
    expect(player.currentTime).toBeCloseTo(1, 2);
    player.seek(0.5);
    expect(player.currentTime).toBeCloseTo(0.5, 2);
  });

  test("set while playing: jumps back when already past it; cleared: plays on to the end", async () => {
    const { player } = await loaded();
    await player.play();
    await advance(3);
    player.setLoopRange({ start: 1, end: 2 });
    expect(player.currentTime).toBeCloseTo(1, 2);
    await advance(0.5);
    player.setLoopRange(null);
    const ev = record(player, "ended");
    await advance(1);
    expect(player.currentTime).toBeCloseTo(2.5, 1);
    await advance(2);
    expect(ev).toHaveLength(1);
  });

  test("a range reaching past the content loops at the end of the song, and further once content is added", async () => {
    const { player } = setup();
    await player.load({ notes: [lane(4)], loopRange: { start: 1, end: 3 } }); // 1.75 s
    await player.play();
    await advance(1.9);
    expect(player.currentTime).toBeLessThan(1.3);
    player.appendNotes("midi-0", [{ pitch: 70, start: 3.5, duration: 0.5 }]);
    await advance(1.5);
    expect(player.currentTime).toBeGreaterThan(2.4);
  });
});

describe("state", () => {
  test("ends in either order; too short or invalid = none", async () => {
    const { player } = await loaded();
    player.setLoopRange({ start: 2, end: 1 });
    expect(player.loopRange).toEqual({ start: 1, end: 2 });
    for (const bad of [{ start: 1, end: 1.01 }, { start: NaN, end: 2 }]) {
      player.setLoopRange(bad);
      expect(player.loopRange).toBeNull();
    }
  });

  test("markLoop: start, end, clear", async () => {
    const { player } = await loaded();
    const ev = record(player, "looprange");
    player.seek(1);
    player.markLoop();
    player.seek(2);
    player.markLoop();
    player.markLoop();
    expect(ev.map((e) => e.payload)).toEqual([
      { range: null, mark: 1 },
      { range: { start: 1, end: 2 }, mark: null },
      { range: null, mark: null },
    ]);
  });

  test("load() replaces it", async () => {
    const { player } = await loaded({ start: 1, end: 2 });
    const ev = record(player, "looprange");
    await player.load({ midi: MIDI() });
    expect(player.loopRange).toBeNull();
    expect(ev).toHaveLength(1);
  });
});
