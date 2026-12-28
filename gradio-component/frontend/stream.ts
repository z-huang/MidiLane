import type { AudioSource, MidiSong, NoteInput, NoteTrackInput, ParseMidiOptions, Player } from "midilane";
import { canonical } from "./json";
import type { AudioChange } from "./wav";

// A generator yields the whole song so far at every step. Here we work out what a step added, so that it can be
// appended to the song that plays instead of loading everything again.

interface PlainNote {
  pitch: number;
  start: number;
  end: number;
  velocity: number;
}

interface Lane {
  /** The lane without its notes. */
  input: NoteTrackInput;
  notes: PlainNote[];
}

/** What is loaded, in a form that can be compared. */
export interface Content {
  /** Everything but the notes, the audio and the title (tempo, beats, …) as JSON: when it changes, the song is loaded again. */
  rest: string;
  lanes: Lane[];
  /** Compared by `audioChanges`. */
  audio: AudioSource[];
}

/**
 * What to do with the lane at index `lane` of the new song: `add` notes to it, `replace` its content, or `create` it
 * there. In lane order, so that the lanes before it are in place already.
 */
export type Change = { lane: number } & ({ add: NoteInput[] } | { replace: NoteTrackInput } | { create: NoteTrackInput });

const plain = (n: NoteInput): PlainNote => ({ pitch: n.pitch, start: n.start, end: n.end ?? n.start + (n.duration ?? 0.25), velocity: n.velocity ?? 100 });

interface Source {
  notes?: NoteTrackInput[];
  midi?: unknown;
  audio?: unknown[];
  title?: string;
  parse?: ParseMidiOptions;
}

export function contentOf(source: Source, song: MidiSong | null): Content {
  const { notes, midi, audio: files, title: _, ...rest } = source;
  const audio = (files ?? []) as AudioSource[]; // sourceOf() makes no others
  if (midi && song) {
    return {
      rest: canonical([rest, song.tempoMap.tempos, song.tempoMap.timeSignatures]),
      lanes: song.tracks.map((t) => ({ input: { name: t.name, program: t.program, isDrum: t.isDrum }, notes: t.notes.map(plain) })),
      audio,
    };
  }
  return { rest: canonical(rest), lanes: (notes ?? []).map(({ notes = [], ...input }) => ({ input, notes: notes.map(plain) })), audio };
}

const ms = (t: number) => Math.round(t * 1000);
const startKey = (n: PlainNote) => `${n.pitch}:${ms(n.start)}`;
const fullKey = (n: PlainNote) => `${startKey(n)}:${ms(n.end)}:${n.velocity}`;

/** The change that turns lane `old` into `next` (undefined = none), or null when they are not the same lane. */
function laneChange(old: Lane, next: Lane, songEnd: number): { add: NoteInput[] } | { replace: NoteTrackInput } | undefined | null {
  const { name: oldName, ...oldInput } = old.input;
  const { name, ...input } = next.input;
  if (canonical(oldInput) !== canonical(input)) return null;
  const left = new Map<string, number>();
  for (const n of old.notes) left.set(fullKey(n), (left.get(fullKey(n)) ?? 0) + 1);
  const added = next.notes.filter((n) => {
    const count = left.get(fullKey(n));
    if (!count) return true;
    left.set(fullKey(n), count - 1);
    return false;
  });
  // a MIDI file's lanes are named after their instruments while there is one, then after its tracks
  let replace = name !== oldName;
  // old notes that are gone: only fine if a longer one took their place
  for (const n of old.notes) {
    const count = left.get(fullKey(n));
    if (!count) continue;
    left.set(fullKey(n), count - 1);
    if (ms(n.end) < ms(songEnd) - 1 || !added.some((a) => startKey(a) === startKey(n) && a.end > n.end)) return null;
    replace = true;
  }
  if (replace) return { replace: { ...next.input, notes: next.notes } };
  return added.length ? { add: added } : undefined;
}

/**
 * The changes that turn the notes of `old` into those of `next`, or null when `next` is another song. It continues the old one when every
 * old lane and note is still there, in the same order; new lanes can be anywhere (an instrument that comes in late).
 * Notes that lasted to the end of the old song may have become longer (a model's output cut in the middle of a note).
 */
export function continuation(old: Content, next: Content): Change[] | null {
  if (old.rest !== next.rest || !(old.lanes.length || old.audio.length)) return null;
  let end = 0;
  for (const lane of old.lanes) for (const n of lane.notes) end = Math.max(end, n.end);
  const changes: Change[] = [];
  let i = 0;
  next.lanes.forEach((lane, k) => {
    const before = old.lanes[i];
    const change = before ? laneChange(before, lane, end) : null;
    if (change === null) changes.push({ lane: k, create: { ...lane.input, notes: lane.notes } });
    else {
      i++;
      if (change) changes.push({ lane: k, ...change });
    }
  });
  return i === old.lanes.length ? changes : null;
}

export const audioTracks = (player: Player) => player.tracks.filter((t) => t.kind === "audio");

/** Apply the changes of {@link continuation} and `audioChanges` to the player; playback goes on. */
export function applyChanges(player: Player, changes: Change[], audio: AudioChange[] = []): void {
  // replaceTrack() empties a track before it fills it: without this the song would get shorter for a moment, and the
  // views would jump and lose their zoom
  const { minDuration } = player;
  player.minDuration = player.duration;
  try {
    for (const c of changes) {
      if ("create" in c) {
        player.addTrack({ ...c.create, at: c.lane });
        continue;
      }
      const id = player.tracks.filter((t) => t.kind === "midi")[c.lane]!.id;
      if ("add" in c) player.appendNotes(id, c.add);
      else player.replaceTrack(id, c.replace);
    }
    for (const c of audio) {
      if ("create" in c) {
        player.addAudioTrack(c.create);
        continue;
      }
      const id = audioTracks(player)[c.audio]!.id;
      if (c.restart) player.replaceTrack(id, c.restart);
      player.appendAudio(id, c.add);
    }
  } finally {
    player.minDuration = minDuration;
  }
}
