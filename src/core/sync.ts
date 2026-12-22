import type { Unsubscribe } from "./emitter";
import type { Player } from "./player";

/** Something that has a player: a {@link Player}, or a widget exposing one (e.g. `MidiLane`). */
export type SyncTarget = Player | { readonly player: Player };

const playerOf = (t: SyncTarget): Player => ("player" in t ? t.player : t);

/** Options of {@link syncTime} / {@link TimeSync}. */
export interface TimeSyncOptions {
  /**
   * Seeking a member while another one plays (a click or drag on its timeline, its keys, `seek()`) hands playback
   * over to it: the playing one pauses and follows, and the sought one plays from there (after a drag: from the drop
   * position). Useful when the members are shown side by side and the one you click on is the one you want to hear.
   * {@link Player.stop} on a paused member doesn't hand over. Default false (the playing member keeps playing).
   */
  handOverOnSeek?: boolean;
}

const isTarget = (x: unknown): x is SyncTarget => !!x && typeof x === "object" && ("player" in x || "seek" in x);

/**
 * Keeps the playback position of several players in step (see {@link syncTime}).
 *
 * - Seeking any member seeks all of them.
 * - While one member plays, the paused members mirror its clock: their playheads, transports and views move along
 *   (views follow and glow sounding notes, see {@link Player.following}).
 * - Scrubbing (dragging the playhead of) any member holds the playing one silent until the drag ends; with
 *   {@link TimeSyncOptions.handOverOnSeek} the scrubbed member plays from there instead.
 * - With {@link TimeSyncOptions.handOverOnSeek}, seeking a paused member while another plays hands playback over.
 * - Pressing play on another member hands playback over at the current position: with the shared
 *   {@link AudioEngine} only one player sounds at a time, so the one that was playing pauses and follows.
 *
 * Positions are clamped to each player's own `duration`. `load()` still rewinds the loaded player to 0.
 */
export class TimeSync {
  private readonly subs = new Map<Player, Unsubscribe[]>();
  /** Re-entrancy guard: events caused by our own seeks / mirrors are not relayed again. */
  private busy = false;
  /** Members held by another member's scrub (released when it ends, or when either is removed). */
  private held = new Set<Player>();

  constructor(targets: Iterable<SyncTarget> = [], private readonly opts: TimeSyncOptions = {}) {
    for (const t of targets) this.add(t);
  }

  /** Linked players, in the order they were added. */
  get players(): Player[] {
    return [...this.subs.keys()];
  }

  /** Link another player (or widget). It jumps to the group's current position. */
  add(target: SyncTarget): void {
    const p = playerOf(target);
    if (this.subs.has(p)) return;
    const ref = this.leader() ?? this.players[0];
    this.subs.set(p, [
      p.on("timeupdate", ({ time }) => {
        if (p.playing) this.relay(p, (q) => q.mirrorTime(time, true));
      }),
      p.on("pause", () => {
        if (!this.leader()) this.relay(p, (q) => q.mirrorTime(p.currentTime, false));
      }),
      p.on("seek", ({ time, stop }) => {
        if (this.busy) return;
        this.relay(p, (q) => q.seek(time));
        if (!stop) this.handOver(p);
      }),
      // a drag on one member holds the playing one too, so its seeks don't restart the sound on every move
      p.on("scrub", ({ active }) => {
        if (this.busy) return;
        if (active) {
          const leader = this.leader();
          this.relay(p, (q) => {
            if (this.held.has(q)) return;
            this.held.add(q);
            q.beginScrub();
          });
          this.handOver(p, leader);
        } else this.releaseHeld();
      }),
    ]);
    if (ref && !p.playing) this.guard(() => p.mirrorTime(ref.currentTime, ref.playing));
  }

  /** Unlink a player (or widget). It keeps its position. */
  remove(target: SyncTarget): void {
    const p = playerOf(target);
    const offs = this.subs.get(p);
    if (!offs) return;
    for (const off of offs) off();
    this.subs.delete(p);
    if (this.held.delete(p)) p.endScrub();
    else if (p.scrubbing) this.releaseHeld();
    if (p.following) p.mirrorTime(p.currentTime, false);
  }

  /** Unlink everything. */
  destroy(): void {
    for (const p of this.players) this.remove(p);
  }

  /** The member currently playing, if any. */
  leader(): Player | null {
    for (const p of this.subs.keys()) if (p.playing) return p;
    return null;
  }

  /**
   * {@link TimeSyncOptions.handOverOnSeek}: `p` takes over from the playing member. During a scrub of `p` the held
   * leader won't resume and `p` plays when the drag ends.
   */
  private handOver(p: Player, leader = this.leader()) {
    if (!this.opts.handOverOnSeek || !leader || leader === p) return;
    this.guard(() => leader.pause());
    void p.play();
  }

  private releaseHeld() {
    const held = [...this.held];
    this.held.clear();
    this.guard(() => held.forEach((q) => q.endScrub()));
  }

  private relay(from: Player, fn: (q: Player) => void) {
    this.guard(() => {
      for (const q of this.subs.keys()) if (q !== from) fn(q);
    });
  }

  private guard(fn: () => void) {
    if (this.busy) return;
    this.busy = true;
    try {
      fn();
    } finally {
      this.busy = false;
    }
  }
}

/**
 * Link the playback position of several players or `MidiLane` widgets, e.g. a generated and a ground-truth MIDI
 * shown one above the other. See {@link TimeSync}.
 *
 * ```ts
 * const gen = createMidiLane(elA, { midi: "gen.mid", layout: "pianoroll" });
 * const gt = createMidiLane(elB, { midi: "gt.mid", layout: "pianoroll" });
 * const sync = syncTime(gen, gt);   // seek either, play either: both playheads move together
 * sync.destroy();                   // unlink
 * ```
 */
export function syncTime(...args: (SyncTarget | TimeSyncOptions)[]): TimeSync {
  const last = args[args.length - 1];
  const opts = last && !isTarget(last) ? (args.pop() as TimeSyncOptions) : {};
  return new TimeSync(args as SyncTarget[], opts);
}
