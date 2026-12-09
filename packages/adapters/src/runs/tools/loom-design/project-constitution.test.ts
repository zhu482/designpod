import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  loadProjectConstitution,
  persistProjectAnchorPreview,
  persistProjectDesignSystemIfUnset,
} from "./project-constitution.js";

const tempDirs: string[] = [];

function makeWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-constitution-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("project-constitution", () => {
  it("keeps existing design system when overwrite is false, and clears stale anchor when switching with overwrite: true", () => {
    const ws = makeWorkspace();
    const projectId = "proj-1";
    const oldAnchorPath = join(ws, "old-anchor.png");
    const newAnchorPath = join(ws, "new-anchor.png");
    writeFileSync(oldAnchorPath, "png-old");
    writeFileSync(newAnchorPath, "png-new");

    expect(
      persistProjectDesignSystemIfUnset(ws, projectId, { id: "ds-sociotype", name: "Sociotype" }),
    ).toBe(true);
    expect(
      persistProjectAnchorPreview(ws, projectId, {
        cardId: "card-old",
        title: "银盐暗房",
        kind: "webpage",
        previewPath: oldAnchorPath,
      }),
    ).toBe(true);

    // Without overwrite, stays pinned to Sociotype & old anchor
    expect(
      persistProjectDesignSystemIfUnset(ws, projectId, {
        id: "ds-antigravity",
        name: "Antigravity",
      }),
    ).toBe(false);
    expect(loadProjectConstitution(ws, projectId)?.designSystemId).toBe("ds-sociotype");
    expect(loadProjectConstitution(ws, projectId)?.anchorPreview?.cardId).toBe("card-old");

    // With overwrite: true (explicit user/agent switch), updates DS and clears stale anchor
    expect(
      persistProjectDesignSystemIfUnset(
        ws,
        projectId,
        { id: "ds-antigravity", name: "Antigravity" },
        { overwrite: true },
      ),
    ).toBe(true);
    const afterSwitch = loadProjectConstitution(ws, projectId);
    expect(afterSwitch?.designSystemId).toBe("ds-antigravity");
    expect(afterSwitch?.designSystemName).toBe("Antigravity");
    expect(afterSwitch?.anchorPreview).toBeUndefined();

    // New flagship card can now become the fresh anchor
    expect(
      persistProjectAnchorPreview(ws, projectId, {
        cardId: "card-new",
        title: "AI 发展史",
        kind: "webpage",
        previewPath: newAnchorPath,
      }),
    ).toBe(true);
    expect(loadProjectConstitution(ws, projectId)?.anchorPreview?.cardId).toBe("card-new");
  });
});
