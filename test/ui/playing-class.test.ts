// @vitest-environment happy-dom
// `.ml-playing` on the widget root while its player plays: the CSS hook the demo uses to outline the A/B player
// you hear.
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMidiLane } from "../../src/ui/midilane";
import type { Player } from "../../src/core/player";
import { flush, installAudioGlobals } from "../support/fake-audio";
import { lane, samePlayer, setup } from "../player/helpers";
import { syncTime } from "../../src/core/sync";
import { installFakeLayout } from "./dom";

let restore: () => void;
let restoreLayout: () => void;
beforeEach(() => {
  restore = installAudioGlobals();
  restoreLayout = installFakeLayout();
});
afterEach(() => {
  document.body.replaceChildren();
  restoreLayout();
  restore();
});

const widget = (player: Player) => {
  const host = document.createElement("div");
  document.body.append(host);
  return createMidiLane(host, { player, layout: "pianoroll", mediaSession: false });
};

test("set while playing, kept while a scrub holds playback, cleared on pause", async () => {
  const player = setup().player;
  await player.load({ notes: [lane(8)] });
  const ml = widget(player);
  expect(ml.root.classList.contains("ml-playing")).toBe(false);
  await player.play();
  expect(ml.root.classList.contains("ml-playing")).toBe(true);
  player.beginScrub();
  expect(ml.root.classList.contains("ml-playing")).toBe(true);
  player.endScrub();
  await flush(1);
  player.pause();
  expect(ml.root.classList.contains("ml-playing")).toBe(false);
  ml.destroy();
});

test("moves to the other widget when playback is handed over (syncTime)", async () => {
  const env = setup();
  const a = env.player, b = samePlayer(env);
  await a.load({ notes: [lane(8)] });
  await b.load({ notes: [lane(8, {}, 72)] });
  const wa = widget(a), wb = widget(b);
  syncTime(wa, wb, { handOverOnSeek: true });
  await a.play();
  b.seek(1);
  await flush(1);
  expect(wa.root.classList.contains("ml-playing")).toBe(false);
  expect(wb.root.classList.contains("ml-playing")).toBe(true);
});
