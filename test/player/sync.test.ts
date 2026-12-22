// syncTime / TimeSync (595657d): linked players seek together, paused members mirror the playing one, scrubs hold the
// playing member, and play hands over between members sharing an engine.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { advance, flush, installAudioGlobals } from "../support/fake-audio";
import { syncTime, TimeSync } from "../../src/core/sync";
import { lane, record, samePlayer, setup } from "./helpers";

/** Mirroring happens on the leader's timeupdate, i.e. once per animation frame. */
const FRAME = 0.017;

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** Three players on one engine: a and b 8 s long, c 2 s long. */
async function trio() {
  const env = setup();
  const a = env.player, b = samePlayer(env), c = samePlayer(env);
  await a.load({ notes: [lane(16)] });
  await b.load({ notes: [lane(16, {}, 72)] });
  await c.load({ notes: [lane(4)] });
  return { env, a, b, c };
}

describe("seek", () => {
  test("seeking one member seeks all, clamped to each one's duration, without echo", async () => {
    const { a, b, c } = await trio();
    const sync = syncTime(a, b, c);
    const evB = record(b, "seek");
    a.seek(3);
    expect([a.currentTime, b.currentTime, c.currentTime]).toEqual([3, 3, c.duration]);
    expect(evB.map((e) => e.payload)).toEqual([{ time: 3 }]); // once, not relayed back and forth
    sync.destroy();
  });

  test("accepts widgets ({ player }) as targets", async () => {
    const { a, b } = await trio();
    const sync = new TimeSync([{ player: a }, b]);
    expect(sync.players).toEqual([a, b]);
    b.seek(2);
    expect(a.currentTime).toBe(2);
  });
});

describe("following a playing member", () => {
  test("paused members mirror the clock (following) without seeking; they stop when it pauses", async () => {
    const { a, b } = await trio();
    syncTime(a, b);
    const evB = record(b, "seek");
    await a.play();
    await advance(1);
    expect(b.following).toBe(true);
    expect(b.playing).toBe(false);
    expect(a.currentTime - b.currentTime).toBeGreaterThanOrEqual(0);
    expect(a.currentTime - b.currentTime).toBeLessThanOrEqual(FRAME); // mirrored once per frame
    a.pause();
    expect(b.following).toBe(false);
    expect(b.currentTime).toBe(a.currentTime);
    expect(evB).toEqual([]);
  });

  test("play on another member hands over at the current position (shared engine: the first pauses and follows)", async () => {
    const { a, b } = await trio();
    syncTime(a, b);
    await a.play();
    await advance(1.5);
    await b.play();
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(true);
    expect(Math.abs(b.currentTime - 1.5)).toBeLessThanOrEqual(FRAME); // b's mirrored position (last frame)
    await advance(0.5);
    expect(a.following).toBe(true);
    expect(Math.abs(a.currentTime - b.currentTime)).toBeLessThanOrEqual(FRAME);
  });

  test("add() jumps the new member to the group's position; remove() unlinks it and stops it following", async () => {
    const { a, b, c } = await trio();
    const sync = syncTime(a);
    await a.play();
    await advance(1);
    sync.add(b);
    expect(b.currentTime).toBeCloseTo(1, 2);
    expect(b.following).toBe(true);
    sync.remove(b);
    expect(b.following).toBe(false);
    const at = b.currentTime;
    await advance(1);
    expect(b.currentTime).toBe(at);
    a.seek(0.25);
    expect(b.currentTime).toBe(at);
    sync.add(c);
    sync.add(c); // no double subscription
    expect(sync.players).toEqual([a, c]);
  });

  test("load() of a member rewinds only that member", async () => {
    const { a, b } = await trio();
    syncTime(a, b);
    a.seek(3);
    await b.load({ notes: [lane(8)] });
    expect(b.currentTime).toBe(0);
    expect(a.currentTime).toBe(3);
  });
});

describe("scrub", () => {
  test("scrubbing a paused member holds the playing one, which resumes at the drop position", async () => {
    const { a, b } = await trio();
    syncTime(a, b);
    await a.play();
    await advance(1);
    b.beginScrub();
    expect(a.scrubbing).toBe(true);
    expect(a.playing).toBe(true); // held, not stopped
    b.seek(4);
    expect(a.currentTime).toBe(4);
    b.endScrub();
    await flush(1);
    expect(a.scrubbing).toBe(false);
    await advance(0.5);
    expect(a.currentTime).toBeCloseTo(4.5, 2);
  });

  // handOverOnSeek: in the A/B demo, clicking or dragging the time on one widget should make that one the one you hear.
  test("handOverOnSeek: seeking a paused member hands playback over at the new position", async () => {
    const { a, b } = await trio();
    syncTime(a, b, { handOverOnSeek: true });
    await a.play();
    await advance(1);
    b.seek(3); // a click on b's ruler
    await flush(1);
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(true);
    await advance(0.5);
    expect(b.currentTime).toBeCloseTo(3.5, 2);
    expect(a.following).toBe(true);
  });

  test("handOverOnSeek: stop() on the paused member doesn't start it", async () => {
    const { a, b } = await trio();
    syncTime(a, b, { handOverOnSeek: true });
    await a.play();
    await advance(1);
    b.stop();
    await flush(1);
    expect(b.playing).toBe(false);
    expect(a.playing).toBe(true);
  });

  test("without handOverOnSeek, seeking a paused member keeps the playing one", async () => {
    const { a, b } = await trio();
    syncTime(a, b);
    await a.play();
    b.seek(3);
    await flush(1);
    expect(a.playing).toBe(true);
    expect(b.playing).toBe(false);
  });

  test("handOverOnSeek: scrubbing a paused member makes it play from the drop position; the playing one follows", async () => {
    const { a, b } = await trio();
    syncTime(a, b, { handOverOnSeek: true });
    await a.play();
    await advance(1);
    b.beginScrub();
    expect(b.playing).toBe(true); // shows as playing during the drag already
    expect(a.playing).toBe(false);
    b.seek(4);
    b.endScrub();
    await flush(1);
    expect(a.scrubbing).toBe(false);
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(true);
    await advance(0.5);
    expect(b.currentTime).toBeCloseTo(4.5, 2);
    expect(a.following).toBe(true);
    expect(b.currentTime - a.currentTime).toBeLessThanOrEqual(FRAME);
  });

  test("handOverOnSeek: scrubbing the playing member keeps it playing; nothing paused starts", async () => {
    const { a, b } = await trio();
    syncTime(a, b, { handOverOnSeek: true });
    await a.play();
    a.beginScrub();
    a.seek(2);
    a.endScrub();
    a.seek(1); // seeking the playing member: no hand-over either
    await flush(1);
    expect(a.playing).toBe(true);
    expect(b.playing).toBe(false);

    a.pause();
    b.beginScrub(); // nothing plays: a plain scrub, nobody starts
    b.endScrub();
    await flush(1);
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(false);
  });

  test("removing the scrubbing member releases the held one", async () => {
    const { a, b } = await trio();
    const sync = syncTime(a, b);
    await a.play();
    b.beginScrub();
    sync.remove(b);
    await flush(1);
    expect(a.scrubbing).toBe(false);
    expect(a.playing).toBe(true);
  });
});
