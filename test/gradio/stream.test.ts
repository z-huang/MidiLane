// @vitest-environment happy-dom
import { describe, expect, test } from "vitest";
import { applyChanges, contentOf, continuation } from "../../gradio-component/frontend/stream";
import { parseMidi, Player } from "../../src/index";
import { note, program, smf, trackName } from "../support/midi";

const n = (pitch: number, start: number, end: number) => ({ pitch, start, end });
const song = (...lanes: ReturnType<typeof n>[][]) => contentOf({ notes: lanes.map((notes, i) => ({ name: `L${i}`, notes })) }, null);

describe("continuation", () => {
  test("added notes and lanes", () => {
    const c = continuation(song([n(60, 0, 1)]), song([n(60, 0, 1), n(62, 1, 2)], [n(40, 0, 2)]))!;
    expect(c).toEqual([
      { lane: 0, add: [{ ...n(62, 1, 2), velocity: 100 }] },
      { lane: 1, create: { name: "L1", notes: [{ ...n(40, 0, 2), velocity: 100 }] } },
    ]);
  });

  test("nothing before: load it", () => expect(continuation(song(), song([n(60, 0, 1)]))).toBeNull());

  test("nothing new: no changes", () => expect(continuation(song([n(60, 0, 1)]), song([n(60, 0, 1)]))).toEqual([]));

  test("the order of keys doesn't matter (Gradio sends differences, which can change it)", () => {
    const of = (source: object) => contentOf(source as never, null);
    const notes = [n(60, 0, 1)];
    const a = of({ bpm: 90, timeSignature: [3, 4], beatGrid: { beats: [0], downbeats: [0] }, notes: [{ name: "A", program: 3, color: "red", notes }] });
    const b = of({ notes: [{ notes, color: "red", program: 3, name: "A" }], beatGrid: { downbeats: [0], beats: [0] }, timeSignature: [3, 4], bpm: 90 });
    expect(continuation(a, b)).toEqual([]);
  });

  test("two equal notes are two notes", () => {
    expect(continuation(song([n(60, 0, 1)]), song([n(60, 0, 1), n(60, 0, 1)]))).toHaveLength(1);
    expect(continuation(song([n(60, 0, 1), n(60, 0, 1)]), song([n(60, 0, 1)]))).toBeNull();
  });

  test("a note cut off at the end may get longer, others may not change", () => {
    const old = song([n(60, 0, 1), n(62, 1, 2)]);
    expect(continuation(old, song([n(60, 0, 1), n(62, 1, 3)]))).toEqual([{ lane: 0, replace: { name: "L0", notes: song([n(60, 0, 1), n(62, 1, 3)]).lanes[0]!.notes } }]);
    expect(continuation(old, song([n(60, 0, 1.5), n(62, 1, 3)]))).toBeNull();
  });

  test("another song, tempo, instrument or audio: load it", () => {
    const old = contentOf({ notes: [{ program: 1, notes: [n(60, 0, 1)] }], bpm: 100 } as never, null);
    const next = (o: object, program = 1) => contentOf({ notes: [{ program, notes: [n(60, 0, 1), n(61, 1, 2)] }], bpm: 100, ...o } as never, null);
    expect(continuation(old, next({ title: "New title" }))).toHaveLength(1);
    expect(continuation(old, next({ bpm: 90 }))).toBeNull();
    expect(continuation(old, next({}, 2))).toBeNull();
    expect(continuation(old, song([n(70, 0, 1)]))).toBeNull();
  });
});

test("a growing MIDI file ends up with the notes of the last one", async () => {
  const file = (...events: ReturnType<typeof note>[]) => smf([events.flat()]);
  // the last step has two tracks: the lane that had its instrument's name gets its track's name, and a lane comes before it
  const steps = [
    file(note(0, 480, 0, 60)),
    file(note(0, 960, 0, 60)),
    file(note(0, 960, 0, 60), note(960, 480, 0, 64)),
    smf([[trackName("Bass"), program(0, 1, 33), ...note(960, 480, 1, 40)], [trackName("Piano"), ...note(0, 960, 0, 60), ...note(960, 480, 0, 64)]]),
  ];
  const player = new Player({ mediaSession: false });
  await player.load({ midi: steps[0] });
  let content = contentOf({ midi: true }, player.song);
  for (const step of steps.slice(1)) {
    const next = contentOf({ midi: true }, parseMidi(step));
    applyChanges(player, continuation(content, next)!);
    content = next;
  }
  expect(contentOf({ midi: true }, player.song).lanes).toEqual(content.lanes);
  expect(player.tracks.map((t) => t.name)).toEqual(["Bass", "Piano"]);
  player.destroy();
});

test("the song never gets shorter while a track is replaced (the views would jump)", async () => {
  const player = new Player({ mediaSession: false });
  await player.load({ notes: [{ name: "L0", notes: [n(60, 0, 1), n(62, 1, 4)] }] });
  const durations: number[] = [];
  for (const ev of ["tracks", "notes", "audio"] as const) player.on(ev, () => durations.push(player.duration));
  applyChanges(player, continuation(song([n(60, 0, 1), n(62, 1, 4)]), song([n(60, 0, 1), n(62, 1, 5)]))!);
  expect(durations).toEqual([4, 5]);

  player.appendAudio({ name: "Model", sampleRate: 100 }, new Int16Array(800));
  durations.length = 0;
  applyChanges(player, [], [{ audio: 0, restart: { sampleRate: 100, channels: 1 }, add: [new Int16Array(900)] }]);
  expect(durations).toEqual([8, 9]);
  expect(player.minDuration).toBe(0);
  player.destroy();
});
