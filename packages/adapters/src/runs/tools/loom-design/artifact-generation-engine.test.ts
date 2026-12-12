import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { selectAutoDesignSystemForArtifact } from "./artifact-generation-engine.js";

function makeV4Summary(
  overrides: Partial<DesignSystemAssetSummary> & { id: string; name: string },
): DesignSystemAssetSummary {
  return {
    description: overrides.description ?? overrides.name,
    descriptionEn: overrides.descriptionEn ?? overrides.name,
    source: "https://example.com",
    liveUrl: "https://example.com",
    schemaVersion: "4.0",
    modality: "preset",
    density: "comfortable",
    confidence: 0.94,
    tags: overrides.tags ?? ["编辑", "排版"],
    tagsEn: overrides.tagsEn ?? ["Editorial", "Typography"],
    facets: overrides.facets ?? { domain: ["设计"], style: ["编辑排版"] },
    isPreset: true,
    currentVersionId: "v1",
    versionCount: 1,
    coverImageUrl: "/api/loom/design-systems/media/cover.webp",
    previewSwatches: [],
    previewTheme: overrides.previewTheme ?? {
      isDark: false,
      background: "#FBF9F5",
      surface: "#FFFFFF",
      ink: "#141518",
      mutedInk: "#666A73",
      primary: "#141518",
      onPrimary: "#FFFFFF",
      border: "#E6E4DF",
      dots: ["#141518"],
    },
    displayFont: "Instrument Serif",
    bodyFont: "Inter",
    materialArchetype: "warm-paper",
    auditScore: 100,
    auditPassed: true,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const STUB_MODEL = {
  id: "test-model",
  provider: "test",
} as unknown as AgentRunModel;

describe("selectAutoDesignSystemForArtifact", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function setupSpaceIndex(spaceId: string, summaries: DesignSystemAssetSummary[]) {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "odb-select-ds-"));
    tempDirs.push(tmpRoot);
    const dir = path.join(tmpRoot, "loom-engine", "design-systems", spaceId);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "index.json"),
      JSON.stringify({ schemaVersion: 2, seededPresets: [], summaries }),
      "utf8",
    );
    return tmpRoot;
  }

  it("picks the exact valid ID chosen semantically by the LLM", async () => {
    const dataDir = await setupSpaceIndex("space-a", [
      makeV4Summary({
        id: "ref-neon-arcade",
        name: "Neon Arcade",
        previewTheme: {
          isDark: true,
          background: "#0A0C0E",
          surface: "#12151B",
          ink: "#FFFFFF",
          mutedInk: "#8F96A3",
          primary: "#38BDF8",
          onPrimary: "#0A0C0E",
          border: "#222732",
          dots: ["#38BDF8"],
        },
      }),
      makeV4Summary({
        id: "ref-editorial-museum",
        name: "Archival Monograph",
        tags: ["工艺美术", "博物馆", "编年史"],
        tagsEn: ["Arts and Crafts", "Museum", "Chronicle"],
      }),
    ]);

    const mockRuntime = {
      async *run() {
        yield { type: "text", text: "[ref-editorial-museum]" };
        yield { type: "done", text: "[ref-editorial-museum]" };
      },
    } as unknown as AgentRuntime;

    const picked = await selectAutoDesignSystemForArtifact({
      dataDir,
      spaceId: "space-a",
      prompt: "生成一个讲工艺美术史与现代设计的网页",
      track: "c-side-showcase",
      format: "webpage",
      runtime: mockRuntime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
    });

    expect(picked?.id).toBe("ref-editorial-museum");
  });

  it("falls back to shortlist top candidate when LLM throws or outputs an unknown ID", async () => {
    const dataDir = await setupSpaceIndex("space-b", [
      makeV4Summary({ id: "ref-daylight-journal", name: "Daylight Journal" }),
      makeV4Summary({
        id: "ref-dark-console",
        name: "Dark Console",
        previewTheme: {
          isDark: true,
          background: "#0B0D10",
          surface: "#14181F",
          ink: "#F4F4F6",
          mutedInk: "#8A92A0",
          primary: "#60A5FA",
          onPrimary: "#0B0D10",
          border: "#202632",
          dots: ["#60A5FA"],
        },
      }),
    ]);

    const badOutputRuntime = {
      async *run() {
        yield { type: "text", text: "nonexistent-ds-id" };
      },
    } as unknown as AgentRuntime;

    const pickedOnInvalid = await selectAutoDesignSystemForArtifact({
      dataDir,
      spaceId: "space-b",
      prompt: "做一个极简设计史网页",
      track: "c-side-showcase",
      format: "webpage",
      runtime: badOutputRuntime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
    });
    expect(pickedOnInvalid?.id).toBe("ref-daylight-journal");

    const throwingRuntime = {
      async *run() {
        throw new Error("network hiccup");
      },
    } as unknown as AgentRuntime;

    const pickedOnError = await selectAutoDesignSystemForArtifact({
      dataDir,
      spaceId: "space-b",
      prompt: "做一个极简设计史网页",
      track: "c-side-showcase",
      format: "webpage",
      runtime: throwingRuntime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
    });
    expect(pickedOnError?.id).toBe("ref-daylight-journal");
  });

  it("returns undefined cleanly when no v4 design systems exist", async () => {
    const emptyRoot = await mkdtemp(path.join(os.tmpdir(), "odb-select-empty-"));
    tempDirs.push(emptyRoot);

    const picked = await selectAutoDesignSystemForArtifact({
      dataDir: emptyRoot,
      spaceId: "space-empty",
      prompt: "生成一个网页",
      track: "c-side-showcase",
      format: "webpage",
    });
    expect(picked).toBeUndefined();
  });
});
