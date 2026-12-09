import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  listArtifactVersions,
  recordArtifactVersion,
  restoreArtifactVersion,
  toCanvasVersionSnapshot,
} from "./artifact-versions.js";
import { LoomCanvasStore } from "./canvas-store.js";

const tempDirs: string[] = [];

function createTempStore() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "loom-artifact-versions-")));
  tempDirs.push(dir);
  return new LoomCanvasStore((agentId) => {
    const root = join(dir, agentId.replace(/[^a-zA-Z0-9_-]/g, "_"));
    mkdirSync(root, { recursive: true });
    return root;
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("artifact-versions", () => {
  it("records immutable v1/v2/v3 snapshots and deduplicates identical content", async () => {
    const store = createTempStore();
    const agentKey = "space-1::bot-1";
    const cardId = "page-hero-01";
    const targetPath = "outputs/pages/landing.html";

    const v1 = await recordArtifactVersion(store, agentKey, {
      cardId,
      targetPath,
      content: "<html><body><h1>v1</h1></body></html>",
      source: "initial",
      label: "初始生成",
    });
    expect(v1.id).toBe("v1");
    expect(v1.version).toBe(1);
    expect(v1.snapshotPath).toBe(".loom/versions/page-hero-01/v1.html");

    const dup = await recordArtifactVersion(store, agentKey, {
      cardId,
      targetPath,
      content: "<html><body><h1>v1</h1></body></html>",
      source: "auto-polish",
      label: "视觉自动精修",
    });
    expect(dup.id).toBe("v1");

    const v2 = await recordArtifactVersion(store, agentKey, {
      cardId,
      targetPath,
      content: "<html><body><h1>v2 polished</h1></body></html>",
      source: "auto-polish",
      label: "视觉自动精修",
      summary: "已优化 2 处对比度",
      visualScore: 8.8,
      fixedCount: 2,
    });
    expect(v2.id).toBe("v2");
    expect(v2.version).toBe(2);
    expect(v2.fixedCount).toBe(2);

    const listed = await listArtifactVersions(store, agentKey, cardId);
    expect(listed.versions).toHaveLength(2);
    expect(listed.activeVersionId).toBe("v2");

    const snap = toCanvasVersionSnapshot(v2);
    expect(snap).toMatchObject({
      id: "v2",
      version: 2,
      label: "视觉自动精修",
      projectFilePath: ".loom/versions/page-hero-01/v2.html",
    });
  });

  it("restores v1 without erasing v2 so users can toggle before/after freely", async () => {
    const store = createTempStore();
    const agentKey = "space-1::bot-2";
    const cardId = "deck-launch";
    const targetPath = "outputs/presentations/launch.html";

    await recordArtifactVersion(store, agentKey, {
      cardId,
      targetPath,
      content: "<html><body><section>Slide v1</section></body></html>",
      source: "initial",
      label: "初始生成",
    });
    await recordArtifactVersion(store, agentKey, {
      cardId,
      targetPath,
      content: "<html><body><section>Slide v2</section></body></html>",
      source: "surgical-patch",
      label: "局部精修",
    });

    const restoredV1 = await restoreArtifactVersion(store, agentKey, {
      cardId,
      versionId: "v1",
    });
    expect(restoredV1.version.id).toBe("v1");
    expect(restoredV1.savedPath).toBe(targetPath);
    const activeAfterV1 = await store.readTextFile(agentKey, targetPath);
    expect(activeAfterV1.content).toContain("Slide v1");

    const listedMid = await listArtifactVersions(store, agentKey, cardId);
    expect(listedMid.versions).toHaveLength(2);
    expect(listedMid.activeVersionId).toBe("v1");

    await restoreArtifactVersion(store, agentKey, {
      cardId,
      versionId: "v2",
    });
    const activeAfterV2 = await store.readTextFile(agentKey, targetPath);
    expect(activeAfterV2.content).toContain("Slide v2");
  });
});
