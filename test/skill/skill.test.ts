import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import * as midilane from "../../src/index";

// skills/midilane is installed on its own (`npx skills add`), away from this repo: these guard what would break there.
const dir = new URL("../../skills/midilane/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, dir), "utf8");
const skill = read("SKILL.md");
const starter = read("assets/starter.html");

describe("agent skill", () => {
  test("has the frontmatter agents need to find it", () => {
    const front = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? "";
    expect(/^name: (.*)$/m.exec(front)?.[1]).toBe("midilane"); // = the folder name
    const description = /^description: (.*)$/m.exec(front)?.[1] ?? "";
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(1024); // limit of the skill format
    expect(description).not.toMatch(/: | #/); // would need quoting in YAML
  });

  test("stays short: details belong in docs/, which people without the skill read too", () => {
    expect(skill.length).toBeLessThan(6_000);
  });

  test("links only to files inside the skill", () => {
    const links = [...skill.matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]!);
    expect(links).toContain("assets/starter.html");
    for (const link of links) {
      expect(link).not.toMatch(/^\.\.|^\//);
      expect(existsSync(new URL(link, dir)), link).toBe(true);
    }
  });

  test("imports only names the library exports", () => {
    const names = [...(skill + starter).matchAll(/import \{([^}]+)\} from "[^"]*midilane[^"]*"/g)].flatMap((m) => m[1]!.split(",").map((n) => n.trim()));
    expect(names).toContain("createMidiLane");
    for (const name of names) expect(midilane, name).toHaveProperty(name);
  });

  test("names pages that exist in the docs it sends agents to", () => {
    const docs = new URL("../../docs/", import.meta.url);
    const pages = [...skill.matchAll(/`((?:api\/)?[\w-]+\.md)`/g)].map((m) => m[1]!).filter((p) => p !== "API.md");
    expect(pages).toContain("api/widget.md");
    for (const page of pages) expect(existsSync(new URL(page, docs)), page).toBe(true);
  });
});
