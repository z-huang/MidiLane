// Player transport: play / pause / seek / stop / loop / playbackRate / ended / timeupdate, engine start-up,
// engine ownership, the AudioContext being suspended by the OS, and loading while playing.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { advance, audioBuffer, FakeServer, flush, installAudioGlobals } from "../support/fake-audio";
import { note, smf, tempo } from "../support/midi";
import { lane, record, samePlayer, setup } from "./helpers";

let restore: () => void;
beforeEach(() => (restore = installAudioGlobals()));
afterEach(() => restore());

/** 8 quarter notes at 120 BPM: notes at 0, 0.5 … 3.5 s, the last one ends at 4 s. */
const MIDI = () => smf([[tempo(0, 120)], Array.from({ length: 8 }, (_, i) => note(i * 480, 480, 0, 60 + i)).flat()]);

async function playingMidi() {
  const env = setup();
  await env.player.load({ midi: MIDI() });
  await env.player.play();
  return env;
}

describe("play / pause / currentTime", () => {
  test("first play initialises the engine, loads the MIDI into the sequencer and starts it at 0", async () => {
    const { player, seq, calls, engine } = setup();
    const bytes = MIDI();
    await player.load({ midi: bytes });
    const ev = record(player, "play");
    expect(player.playing).toBe(false);
    await player.play();
    expect(ev.map((e) => e.event)).toEqual(["play"]);
    expect(calls.init).toBe(1);
    expect(engine.isOwner(player)).toBe(true);
    expect(seq.loaded).toHaveLength(1);
    expect(new Uint8Array(seq.loaded[0])).toEqual(new Uint8Array(bytes));
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=0", "play"]);
    expect(player.playing).toBe(true);
  });

  test("currentTime follows the audio clock while playing and stays put while paused", async () => {
    const { player } = await playingMidi();
    await advance(1.25);
    expect(player.currentTime).toBeCloseTo(1.25, 3);
    player.pause();
    const at = player.currentTime;
    await advance(2);
    expect(player.currentTime).toBe(at);
    expect(player.playing).toBe(false);
  });

  test("currentTime is the audible time: it lags the context clock by the output latency, never going below the start", async () => {
    const { player, ctx } = setup();
    ctx.outputLatency = 0.05;
    await advance(1); // contextTime > 0, so engine.now() uses getOutputTimestamp
    await player.load({ midi: MIDI() });
    await player.play();
    expect(player.currentTime).toBe(0); // clamped: the start isn't audible yet
    await advance(0.5);
    expect(player.currentTime).toBeCloseTo(0.45, 3);
  });

  test("pause emits pause + timeupdate with the paused time; the sequencer is paused", async () => {
    const { player, seq } = await playingMidi();
    await advance(0.5);
    const ev = record(player, "pause", "timeupdate");
    player.pause();
    expect(ev.map((e) => e.event)).toEqual(["pause", "timeupdate"]);
    expect((ev[1].payload as { time: number }).time).toBeCloseTo(0.5, 3);
    expect(seq.ops.at(-1)).toBe("pause");
  });

  test("pausing and resuming many times doesn't drift: only playing time counts", async () => {
    const { player } = await playingMidi();
    for (let i = 0; i < 20; i++) {
      await advance(0.1);
      player.pause();
      await advance(0.37); // paused time must not count
      await player.play();
    }
    expect(player.currentTime).toBeCloseTo(2, 2);
  });

  test("timeupdate fires every frame while playing, with increasing times", async () => {
    const { player } = await playingMidi();
    const times: number[] = [];
    player.on("timeupdate", ({ time }) => times.push(time));
    await advance(0.5);
    expect(times.length).toBeGreaterThanOrEqual(25);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
  });

  test("play() without content does nothing", async () => {
    const { player, calls } = setup();
    const ev = record(player, "play");
    await player.play();
    expect(ev).toEqual([]);
    expect(calls.init).toBe(0);
    expect(player.playing).toBe(false);
  });

  test("pause while the engine is still loading cancels the start", async () => {
    const { player, seq, releaseInit } = setup({ engine: { holdInit: true } });
    await player.load({ midi: MIDI() });
    const ev = record(player, "play", "pause");
    const p = player.play();
    expect(player.playing).toBe(true); // pending
    player.pause();
    releaseInit();
    await p;
    expect(ev.map((e) => e.event)).toEqual(["play", "pause"]);
    expect(player.playing).toBe(false);
    expect(seq.ops).not.toContain("play");
  });

  test("audio-only songs don't start the synthesizer (no soundfont download)", async () => {
    const { player, calls, ctx, engine } = setup();
    await player.load({ audio: [{ src: audioBuffer(3) }], progressiveAudio: false });
    await player.play();
    expect(calls.init).toBe(0);
    expect(engine.synth).toBeNull();
    expect(ctx.played).toHaveLength(1);
    expect(player.playing).toBe(true);
  });

  test("toggle() and stop()", async () => {
    const { player } = setup();
    await player.load({ midi: MIDI() });
    await player.toggle();
    expect(player.playing).toBe(true);
    await advance(1);
    player.toggle();
    expect(player.playing).toBe(false);
    expect(player.currentTime).toBeCloseTo(1, 3);
    const ev = record(player, "seek");
    player.stop();
    expect(player.currentTime).toBe(0);
    expect(ev.map((e) => e.payload)).toEqual([{ time: 0, stop: true }]);
  });
});

describe("seek", () => {
  test("seek while paused only moves the position", async () => {
    const { player, seq } = setup();
    await player.load({ midi: MIDI() });
    const ev = record(player, "seek", "timeupdate");
    player.seek(1.5);
    expect(player.currentTime).toBe(1.5);
    expect(ev.map((e) => [e.event, e.payload])).toEqual([["seek", { time: 1.5 }], ["timeupdate", { time: 1.5 }]]);
    expect(seq.ops).toEqual([]);
  });

  test("seek is clamped to [0, duration]", async () => {
    const { player } = setup();
    await player.load({ midi: MIDI() });
    expect(player.duration).toBeCloseTo(4, 6);
    const ev = record(player, "seek");
    player.seek(-3);
    expect(player.currentTime).toBe(0);
    player.seek(99);
    expect(player.currentTime).toBe(player.duration);
    expect(ev.map((e) => e.payload)).toEqual([{ time: 0 }, { time: player.duration }]);
  });

  test("seek while playing restarts the sequencer at the new time and keeps playing from there", async () => {
    const { player, seq } = await playingMidi();
    await advance(0.5);
    player.seek(3);
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=3", "play"]);
    expect(player.currentTime).toBeCloseTo(3, 3);
    await advance(0.5);
    expect(player.currentTime).toBeCloseTo(3.5, 3);
    expect(player.playing).toBe(true);
  });

  // Regression: a686a6c + c388c55. Seek while paused, then play: the sequencer must get currentTime = t *before*
  // play() (seek-then-play clears the notes held at pause), and exactly once: a686a6c's workaround seeked again after
  // play(), which c388c55 removed once the patched worklet resumed at the requested time.
  test("seek while paused, then play: sequencer gets currentTime = t before play(), and no second seek", async () => {
    const { player, seq } = await playingMidi();
    await advance(1);
    player.pause();
    player.seek(2.5);
    await player.play();
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=2.5", "play"]);
    expect(seq.ops.slice(seq.ops.lastIndexOf("play") + 1)).toEqual([]);
    expect(player.currentTime).toBeCloseTo(2.5, 3);
  });

  test("seek past the end while playing: playback ends at the end", async () => {
    const { player, seq } = await playingMidi();
    const ev = record(player, "ended", "pause");
    player.seek(10);
    expect(seq.ops.at(-1)).toBe("pause"); // nothing left for the sequencer to play
    await advance(0.05);
    expect(ev.map((e) => e.event)).toEqual(["pause", "ended"]);
    expect(player.playing).toBe(false);
    expect(player.currentTime).toBe(player.duration);
  });
});

describe("end of song, loop", () => {
  test("playback stops at the end with `ended`, position at the end", async () => {
    const { player } = await playingMidi();
    const ev = record(player, "ended");
    await advance(4.2);
    expect(ev).toHaveLength(1);
    expect(player.playing).toBe(false);
    expect(player.currentTime).toBe(player.duration);
  });

  test("play at the end starts again from 0", async () => {
    const { player, seq } = await playingMidi();
    await advance(4.2);
    await player.play();
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=0", "play"]);
    expect(player.currentTime).toBeCloseTo(0, 3);
  });

  test("loop: wraps to 0 and keeps playing, no `ended`", async () => {
    const { player, seq } = setup({ player: { loop: true } });
    await player.load({ midi: MIDI() });
    await player.play();
    const ev = record(player, "ended", "pause");
    await advance(4.5);
    expect(ev).toEqual([]);
    expect(player.playing).toBe(true);
    expect(player.currentTime).toBeLessThan(1);
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=0", "play"]);
  });
});

describe("playbackRate", () => {
  test("initial rate: the clock and the sequencer run at it", async () => {
    const { player, seq } = setup({ player: { playbackRate: 2 } });
    await player.load({ midi: MIDI() });
    await player.play();
    expect(seq.lastStart()).toEqual(["rate=2", "currentTime=0", "play"]);
    await advance(1);
    expect(player.currentTime).toBeCloseTo(2, 3);
  });

  test("changing the rate mid-play keeps the position continuous and restarts at the new rate", async () => {
    const { player, seq } = await playingMidi();
    await advance(1);
    player.playbackRate = 0.5;
    expect(player.currentTime).toBeCloseTo(1, 3);
    expect(seq.lastStart()[0]).toBe("rate=0.5");
    await advance(1);
    expect(player.currentTime).toBeCloseTo(1.5, 3);
  });

  test("changing the rate while paused applies on the next play", async () => {
    const { player, seq } = setup();
    await player.load({ midi: MIDI() });
    player.playbackRate = 1.5;
    expect(seq.ops).toEqual([]);
    await player.play();
    expect(seq.lastStart()[0]).toBe("rate=1.5");
  });

  test("audio sources are resampled at the rate", async () => {
    const { player, ctx } = setup();
    await player.load({ audio: [{ src: audioBuffer(4) }], progressiveAudio: false });
    await player.play();
    await advance(1);
    player.playbackRate = 2;
    const [first, second] = ctx.played;
    expect(first.stopped).toBe(true);
    expect(second.playbackRate.value).toBe(2);
    expect(second.started!.offset).toBeCloseTo(1, 3);
  });
});

// Regression: bc66b2e. iOS suspends the AudioContext from the Dynamic Island / lock screen / a phone call: the player
// must stop its clock with it (pause), and continue when the context runs again, unless the user paused meanwhile.
describe("AudioContext suspended by the OS", () => {
  test("interruption pauses the player (clock stops); running again resumes where it was", async () => {
    const { player, ctx, seq } = await playingMidi();
    await advance(1);
    const ev = record(player, "pause", "play");
    ctx.interrupt();
    expect(player.playing).toBe(false);
    const at = player.currentTime;
    expect(at).toBeCloseTo(1, 3);
    await advance(5);
    expect(player.currentTime).toBe(at);
    await ctx.resume();
    await flush(1);
    expect(player.playing).toBe(true);
    expect(seq.lastStart()).toEqual(["rate=1", `currentTime=${at}`, "play"]);
    expect(ev.map((e) => e.event)).toEqual(["pause", "play"]);
  });

  test("a user pause during the interruption is kept when the context resumes", async () => {
    const { player, ctx } = await playingMidi();
    await advance(1);
    ctx.interrupt();
    player.pause();
    await ctx.resume();
    await flush(1);
    expect(player.playing).toBe(false);
  });

  test("a context resumed while the player was paused anyway doesn't start it", async () => {
    const { player, ctx } = await playingMidi();
    player.pause();
    await ctx.suspend();
    await ctx.resume();
    await flush(1);
    expect(player.playing).toBe(false);
  });
});

describe("engine ownership", () => {
  test("two players on one engine: starting one pauses the other", async () => {
    const env = setup();
    const a = env.player;
    const b = samePlayer(env);
    await a.load({ midi: MIDI() });
    await b.load({ notes: [lane(4)] });
    await a.play();
    await advance(1);
    const evA = record(a, "pause");
    await b.play();
    expect(evA).toHaveLength(1);
    expect(a.playing).toBe(false);
    expect(a.currentTime).toBeCloseTo(1, 3);
    expect(b.playing).toBe(true);
    expect(env.engine.isOwner(b)).toBe(true);
    expect(env.engine.isOwner(a)).toBe(false);
    // the paused player no longer drives the engine
    const ops = env.seq.ops.length;
    a.seek(2);
    expect(env.seq.ops.length).toBe(ops);
  });

  test("taking over resets the previous owner's channel mixer (mute) before applying the new one", async () => {
    const env = setup();
    const a = env.player;
    const b = samePlayer(env);
    await a.load({ notes: [lane(4, { channel: 3 })] });
    await b.load({ notes: [lane(4, { channel: 5 })] });
    a.setMuted("midi-0", true);
    await a.play();
    expect(env.synth.midiChannels[3].params.isMuted).toBe(true);
    await b.play();
    expect(env.synth.midiChannels[3].params.isMuted).toBe(false);
    expect(env.synth.midiChannels[5].params.isMuted).toBe(false);
  });

  test("destroy() releases the engine and pauses", async () => {
    const { player, engine, seq } = await playingMidi();
    player.destroy();
    expect(player.playing).toBe(false);
    expect(engine.isOwner(player)).toBe(false);
    expect(seq.ops.at(-1)).toBe("pause");
  });
});

describe("loading while playing", () => {
  test("load() pauses, rewinds, stops the old audio and plays the new song on the next play", async () => {
    const { player, ctx, seq, synth } = setup();
    await player.load({ midi: MIDI(), audio: [{ src: audioBuffer(4) }], progressiveAudio: false });
    await player.play();
    await advance(1);
    const ev = record(player, "pause", "load");
    await player.load({ notes: [lane(4)] });
    expect(ev.map((e) => e.event)).toEqual(["pause", "load"]);
    expect(player.playing).toBe(false);
    expect(player.currentTime).toBe(0);
    expect(ctx.sounding).toEqual([]);
    expect(ctx.gains.filter((g) => g.disconnects > 0).length).toBeGreaterThan(0); // the old track's nodes are gone
    expect(player.tracks.map((t) => t.id)).toEqual(["midi-0"]);
    await player.play();
    expect(seq.paused).toBe(true); // a notes song plays through the note scheduler
    expect(synth.noteOns().length).toBeGreaterThan(0);
  });

  // Bug fixed with these tests: play() pressed while a load() was still fetching played the old song, and when the load
  // finished the player stayed "playing" over the new song with nothing restarted (silence, clock running).
  test("play pressed while a new song is still loading: the load stops it and rewinds", async () => {
    const server = new FakeServer().add("http://test/b.mid", MIDI()).install();
    const { player, seq } = setup();
    await player.load({ notes: [lane(8)] });
    server.hold("http://test/b.mid");
    const loading = player.load({ midi: "http://test/b.mid" });
    await player.play(); // still the old song
    await advance(0.5);
    const ev = record(player, "pause", "load");
    server.release("http://test/b.mid");
    await loading;
    expect(ev.map((e) => e.event)).toEqual(["pause", "load"]);
    expect(player.playing).toBe(false);
    expect(player.currentTime).toBe(0);
    await player.play();
    expect(seq.loaded).toHaveLength(1); // the new file
    expect(seq.lastStart()).toEqual(["rate=1", "currentTime=0", "play"]);
  });

  test("a newer load() wins over an older one that finishes later", async () => {
    const { player } = setup();
    let resolveFetch!: (r: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((r) => (resolveFetch = r))); // unstubbed by restore()
    const older = player.load({ midi: "http://test/old.mid", title: "old" });
    await player.load({ notes: [lane(2)], title: "new" });
    resolveFetch(new Response(MIDI()));
    await older;
    expect(player.title).toBe("new");
    expect(player.song?.live).toBe(true);
  });
});
