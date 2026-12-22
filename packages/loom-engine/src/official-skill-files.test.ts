import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { officialSkillFilesPath, officialSkillReferences } from "./official-skill-files.js";
import { createOfficialSkillsMirror } from "./official-skills-mirror.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("officialSkillReferences & officialSkillsMirror.loadReferences", () => {
  it("extracts deduplicated local reference paths and ignores traversal or sibling-skill links", () => {
    const md = [
      "Read references/layout.md and ./references/layout.md.",
      "Also see {baseDir}/references/sub/tokens.json and references/data.yaml.",
      "Do not load other-skill/references/external.md or references/../secret.md.",
    ].join("\n");
    expect(officialSkillReferences(md)).toEqual([
      "references/layout.md",
      "references/sub/tokens.json",
      "references/data.yaml",
    ]);
  });

  it("degrades cleanly to {} when companion bundle is missing or malformed, and returns only valid declared files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "official-skill-refs-"));
    tempDirs.push(dir);
    const cache = join(dir, "official-skills-cache");
    mkdirSync(join(cache, "md"), { recursive: true });
    const mirror = createOfficialSkillsMirror({ dataDir: dir, env: { VITEST: "true" } });
    const markdown =
      "---\nname: studio\ndescription: Studio\n---\n\nSee references/a.md and references/b.md.";

    // Missing bundle -> empty object, never throws
    expect(await mirror.loadReferences("studio", markdown)).toEqual({});

    // Malformed JSON -> empty object, never throws
    const bundlePath = join(cache, officialSkillFilesPath("studio", markdown));
    writeFileSync(bundlePath, "{bad json");
    expect(await mirror.loadReferences("studio", markdown)).toEqual({});

    // Partial bundle with extra undeclared key -> returns only declared non-empty subset
    writeFileSync(
      bundlePath,
      JSON.stringify({
        "references/a.md": "Guide A",
        "references/b.md": "   ",
        "references/undeclared.md": "Should not leak",
      }),
    );
    expect(await mirror.loadReferences("studio", markdown)).toEqual({
      "references/a.md": "Guide A",
    });
  });
});
