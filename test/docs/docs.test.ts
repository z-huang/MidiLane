import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// Keeps docs/ readable for people and coding agents: links work, nothing is undocumented, no page or line grows huge.
const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const pages = [
  "README.md",
  "docs/API.md",
  "docs/CUSTOMIZATION.md",
  "docs/THEMING.md",
  "docs/TROUBLESHOOTING.md",
  "docs/BROWSER-BUGS.md",
  ...readdirSync(new URL("docs/api/", root)).map((f) => `docs/api/${f}`),
];
const withoutCode = (md: string) => md.replace(/^```[\s\S]*?^```/gm, "");
/** GitHub's heading → anchor. */
const slug = (h: string) => h.replace(/`/g, "").trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/ /g, "-");
const anchors = (md: string) => [...withoutCode(md).matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1]!));

/** Names of the options an interface declares itself. */
function options(file: string, name: string): string[] {
  const src = read(file);
  const start = src.search(new RegExp(`^export interface ${name}\\b`, "m"));
  expect(start, name).toBeGreaterThanOrEqual(0);
  const body = src.slice(start, src.indexOf("\n}", start));
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!);
}

describe("docs", () => {
  test.each(pages)("%s: links lead somewhere", (page) => {
    const base = new URL(page, root);
    for (const [, link] of withoutCode(read(page)).matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
      const [path, hash] = link!.split("#");
      const target = path ? new URL(path, base) : base;
      expect(existsSync(target), link).toBe(true);
      if (hash) expect(anchors(readFileSync(target, "utf8")), link).toContain(hash);
    }
  });

  test.each(pages.filter((p) => p.startsWith("docs/A") || p.startsWith("docs/api/")))("%s: short enough to read", (page) => {
    const md = read(page);
    expect(md.length).toBeLessThan(16_000);
    for (const line of withoutCode(md).split("\n")) expect(line.length, line.slice(0, 80)).toBeLessThanOrEqual(400);
  });

  test("API.md lists every page in docs/api", () => {
    for (const page of pages.filter((p) => p.startsWith("docs/api/"))) expect(read("docs/API.md")).toContain(`(${page.slice(5)}`);
  });

  test.each([
    ["src/ui/midilane.ts", "MidiLaneOptions", "widget"],
    ["src/ui/midilane.ts", "TransportConfig", "widget"],
    ["src/ui/arrangement.ts", "ArrangementViewOptions", "tracks-view"],
    ["src/ui/pianoroll.ts", "PianoRollViewOptions", "piano-roll"],
    ["src/ui/fallingnotes.ts", "FallingNotesViewOptions", "falling-notes"],
    ["src/ui/view.ts", "BaseViewOptions", "view-options"],
    ["src/core/engine.ts", "EngineOptions", "engine"],
    ["src/core/export.ts", "ExportOptions", "export"],
    ["src/core/player.ts", "PlayerSource", "player"],
    ["src/core/player.ts", "AudioSource", "audio"],
    ["src/core/metronome.ts", "MetronomeOptions", "timing"],
  ])("%s: every option of %s is on its page", (file, name, page) => {
    const names = options(file, name);
    expect(names.length).toBeGreaterThan(0);
    const md = read(`docs/api/${page}.md`);
    expect(names.filter((n) => !new RegExp(`\\b${n}\\b`).test(md))).toEqual([]);
  });
});
