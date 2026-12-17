import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import { afterEach, describe, expect, it } from "vitest";
import { loomTools } from "../../tools/builtin-loom.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { DESIGNPOD_STUDIO_SYSTEM_PROMPT } from "../assembly/run-instructions.prompt.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const TINY_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-module2-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient cleanup locks.
    }
  }
});

function fakeContext(dataDir: string, spaceId = "space-m2", botId = "bot-m2"): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId },
    bot: { id: botId },
    thread: { groupId: null },
    runModel: { provider: "openai", id: "gpt-4o-mini", apiKey: "test-key" },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
) {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers[name]!(ctx, call);
  return output as Record<string, unknown>;
}

describe("Module 2: Design System Center (DESIGN.md)", () => {
  it("supports list, get with versions, import_markdown, patch, rollback, guarded delete, audit, and export", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const { canvasStore } = getLoomServices(dataDir);
    const agentKey = "space-m2::bot-m2";

    // 1. Official presets live in loom_inspiration, custom user specs live in loom_library
    const presetList = await runTool("loom_inspiration", ctx, {
      action: "search_design_systems",
      limit: 10,
    });
    expect(presetList.ok).toBe(true);
    const presets = presetList.assets as Array<{ id: string; isPreset: boolean }>;
    expect(presets.length).toBeGreaterThan(0);
    expect(presets.every((p) => p.isPreset)).toBe(true);

    // Unified L2 Read: loom_library can read official presets cleanly without cross-tool errors
    const unifiedOfficialGet = await runTool("loom_library", ctx, {
      action: "get_design_system",
      asset_id: presets[0]!.id,
    });
    expect(unifiedOfficialGet.ok).toBe(true);
    expect(unifiedOfficialGet.origin).toBe("public-inspiration");
    expect(unifiedOfficialGet.owner).toBe("official");
    expect((unifiedOfficialGet.asset as { depth: string }).depth).toBe("visual");

    // 2. Read official preset via loom_inspiration & adopt into Personal Library
    const firstPresetGet = await runTool("loom_inspiration", ctx, {
      action: "get_design_system",
      asset_id: presets[0]!.id,
    });
    expect(firstPresetGet.ok).toBe(true);
    const seedMarkdown = (firstPresetGet.asset as { markdown: string }).markdown;

    const adopted = await runTool("loom_inspiration", ctx, {
      action: "adopt_design_system",
      asset_id: presets[0]!.id,
      name: "采纳的官方规范",
    });
    expect(adopted.ok).toBe(true);
    expect((adopted.asset as { isPreset: boolean }).isPreset).toBe(false);

    // Import markdown v1 -> patch to v2 -> get with versions -> rollback to v1 via loom_library
    const imported = await runTool("loom_library", ctx, {
      action: "import_design_system",
      name: "品牌测试规范 v1",
      markdown: seedMarkdown,
    });
    expect(imported.ok).toBe(true);
    expect(imported.savedTo).toBe("个人资产库 · 设计规范");
    const customId = (imported.asset as { id: string }).id;

    // Unified L2 Read: loom_inspiration can read user-owned specs cleanly without cross-tool errors
    const unifiedCustomGet = await runTool("loom_inspiration", ctx, {
      action: "get_design_system",
      asset_id: customId,
    });
    expect(unifiedCustomGet.ok).toBe(true);
    expect(unifiedCustomGet.origin).toBe("personal-library");
    expect(unifiedCustomGet.owner).toBe("personal");

    const patchedMarkdown = `${seedMarkdown}\n\n<!-- PATCH_V2_MARKER -->\n`;
    const patched = await runTool("loom_library", ctx, {
      action: "patch_design_system",
      asset_id: customId,
      name: "品牌测试规范 v2",
      markdown: patchedMarkdown,
    });
    expect(patched.ok).toBe(true);
    expect((patched.asset as { versionCount: number }).versionCount).toBe(2);

    const gotV2 = await runTool("loom_library", ctx, {
      action: "get_design_system",
      asset_id: customId,
    });
    expect(gotV2.ok).toBe(true);
    const versions = (gotV2.asset as { versions: Array<{ versionId: string }> }).versions;
    expect(versions).toHaveLength(2);
    expect((gotV2.asset as { markdown: string }).markdown).toContain("PATCH_V2_MARKER");

    const v1Id = versions[0]!.versionId;
    const rolled = await runTool("loom_library", ctx, {
      action: "rollback_design_system",
      asset_id: customId,
      version_id: v1Id,
    });
    expect(rolled.ok).toBe(true);
    expect((rolled.asset as { versionCount: number }).versionCount).toBe(3);

    const gotAfterRollback = await runTool("loom_library", ctx, {
      action: "get_design_system",
      asset_id: customId,
    });
    expect((gotAfterRollback.asset as { markdown: string }).markdown).not.toContain(
      "PATCH_V2_MARKER",
    );

    const badRollback = await runTool("loom_library", ctx, {
      action: "rollback_design_system",
      asset_id: customId,
      version_id: "ver-does-not-exist",
    });
    expect(String(badRollback.error)).toMatch(/not found/i);

    // 3. Audit saved asset AND raw low-quality markdown
    const auditGood = await runTool("loom_library", ctx, {
      action: "audit_design_system",
      asset_id: customId,
    });
    expect(auditGood.ok).toBe(true);
    expect(typeof auditGood.totalScore).toBe("number");
    expect(auditGood.contrastAudit).toBeDefined();

    const auditBad = await runTool("loom_library", ctx, {
      action: "audit_design_system",
      markdown: "# Broken Design System\nOnly random text with #123456 stray hex.\n",
    });
    expect(auditBad.ok).toBe(true);
    expect(auditBad.allGatesPassed).toBe(false);
    expect((auditBad.recommendations as string[]).length).toBeGreaterThan(0);

    // 4. Export tokens inline and to workspace files
    const exportedCss = await runTool("loom_library", ctx, {
      action: "export_design_system",
      asset_id: customId,
      format: "css",
    });
    expect(exportedCss.ok).toBe(true);
    expect(String(exportedCss.content)).toContain(":root");

    const exportedJson = await runTool("loom_library", ctx, {
      action: "export_design_system",
      asset_id: customId,
      format: "json",
    });
    expect(exportedJson.ok).toBe(true);
    expect(() => JSON.parse(String(exportedJson.content))).not.toThrow();

    const exportedAll = await runTool("loom_library", ctx, {
      action: "export_design_system",
      asset_id: customId,
      format: "all",
      output_path: "outputs/tokens-export",
    });
    expect(exportedAll.ok).toBe(true);
    expect(exportedAll.writtenFiles).toEqual([
      "outputs/tokens-export/DESIGN.md",
      "outputs/tokens-export/tokens.css",
      "outputs/tokens-export/design-tokens.json",
    ]);
    for (const rel of exportedAll.writtenFiles as string[]) {
      const abs = await canvasStore.resolveSafeFilePath(agentKey, rel);
      expect(existsSync(abs)).toBe(true);
    }

    // 5. Delete guard checks (confirm required, preset protected, custom succeeds)
    const unconfirmedDelete = await runTool("loom_library", ctx, {
      action: "delete_design_system",
      asset_id: customId,
    });
    expect(String(unconfirmedDelete.error)).toMatch(/confirm=true/i);

    const presetDelete = await runTool("loom_library", ctx, {
      action: "delete_design_system",
      asset_id: presets[0]!.id,
      confirm: true,
    });
    expect(String(presetDelete.error)).toContain("受保护");

    const customDelete = await runTool("loom_library", ctx, {
      action: "delete_design_system",
      asset_id: customId,
      confirm: true,
    });
    expect(customDelete.ok).toBe(true);
    expect(customDelete.deleted).toBe(true);

    const customListAfter = await runTool("loom_library", ctx, {
      action: "search",
      kind: "design_system",
    });
    const remainingCustom = customListAfter.designSystems as Array<{
      id: string;
      isPreset: boolean;
    }>;
    expect(remainingCustom.some((a) => a.id === customId)).toBe(false);
    expect(remainingCustom.every((a) => !a.isPreset)).toBe(true);

    // 6. Verify schema, skill & system prompt coverage
    const libSchema = loomTools.find((t) => t.name === "loom_library");
    expect(libSchema).toBeDefined();
    const actionEnum = (
      libSchema?.inputSchema.properties as { action?: { enum?: string[] } } | undefined
    )?.action?.enum;
    expect(actionEnum).toEqual(
      expect.arrayContaining([
        "overview",
        "search",
        "use",
        "save",
        "extract_design_system",
        "rollback_design_system",
        "delete_design_system",
        "audit_design_system",
        "export_design_system",
      ]),
    );

    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_library");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_inspiration");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("extract·patch·rollback·audit·export");
  });

  it("extracts DESIGN.md from workspace image, personal-asset:<id>, and synthetic video", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);
    const { canvasStore } = services;
    const agentKey = "space-m2::bot-m2";

    await canvasStore.writeFile({
      agentId: agentKey,
      path: "inputs/ui-ref.png",
      base64: TINY_PNG_BYTES.toString("base64"),
    });

    // Missing file guard
    const missingImg = await runTool("loom_library", ctx, {
      action: "extract_design_system",
      extract_from: "image",
      file_path: "inputs/not-found.png",
    });
    expect(String(missingImg.error)).toMatch(/not found/i);

    // Workspace image extraction
    const extractedFromImage = await runTool("loom_library", ctx, {
      action: "extract_design_system",
      extract_from: "image",
      file_path: "inputs/ui-ref.png",
      name: "参考截图规范",
      capture_mode: "quick",
    });
    expect(extractedFromImage.ok).toBe(true);
    expect(extractedFromImage.savedTo).toBe("个人资产库 · 设计规范");
    const imgAsset = extractedFromImage.asset as {
      id: string;
      name: string;
      coverImageUrl?: string;
      markdown: string;
    };
    expect(imgAsset.name).toBe("参考截图规范");
    expect(imgAsset.coverImageUrl).toMatch(/^\/api\/loom\/design-systems\/media\/ds-cover-/);
    const dsStore = services.getDesignSystemStore("space-m2");
    expect(existsSync(dsStore.resolveLocalMediaPath(imgAsset.coverImageUrl)!)).toBe(true);
    expect(imgAsset.markdown).toContain("参考截图规范");

    // Personal Library staging (`personal-asset:<id>`)
    const personalStore = services.getPersonalAssetStore("space-m2");
    const savedPersonal = await personalStore.saveFromWorkspaceFile(canvasStore, {
      agentId: agentKey,
      path: "inputs/ui-ref.png",
      name: "资料库参考图",
    });
    const extractedFromPersonal = await runTool("loom_library", ctx, {
      action: "extract_design_system",
      extract_from: "image",
      file_path: `personal-asset:${savedPersonal.id}`,
      name: "资料库提取规范",
    });
    expect(extractedFromPersonal.ok).toBe(true);
    expect((extractedFromPersonal.asset as { name: string }).name).toBe("资料库提取规范");

    // Video extraction (using synthetic MP4 if ffmpeg is available)
    const missingVid = await runTool("loom_library", ctx, {
      action: "extract_design_system",
      extract_from: "video",
      file_path: "inputs/missing-video.mp4",
    });
    expect(String(missingVid.error)).toMatch(/not found/i);

    const ffmpeg = await resolveFfmpegBinary();
    if (ffmpeg) {
      await canvasStore.writeFile({
        agentId: agentKey,
        path: "inputs/.keep",
        text: "ok",
      });
      const absMp4 = await canvasStore.resolveSafeFilePath(agentKey, "inputs/sample-motion.mp4");
      execFileSync(
        ffmpeg,
        [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=#1e293b:s=160x120:d=0.6",
          "-pix_fmt",
          "yuv420p",
          absMp4,
        ],
        { stdio: "pipe" },
      );

      const extractedVideo = await runTool("loom_library", ctx, {
        action: "extract_design_system",
        extract_from: "video",
        file_path: "inputs/sample-motion.mp4",
        name: "视频动效视觉规范",
      });
      expect(extractedVideo.ok).toBe(true);
      expect(extractedVideo.savedTo).toBe("个人资产库 · 设计规范");
      const vidAsset = extractedVideo.asset as {
        name: string;
        coverImageUrl?: string;
        markdown: string;
      };
      expect(vidAsset.name).toBe("视频动效视觉规范");
      expect(vidAsset.coverImageUrl).toMatch(/^\/api\/loom\/design-systems\/media\/ds-cover-/);
      expect(existsSync(dsStore.resolveLocalMediaPath(vidAsset.coverImageUrl)!)).toBe(true);
      expect(vidAsset.markdown).toContain("视频动效视觉规范");
    }
  });

  it("supports structured 6-axis filtering on loom_inspiration action='search_design_systems'", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const allRes = await runTool("loom_inspiration", ctx, {
      action: "search_design_systems",
      limit: 20,
    });
    expect(allRes.ok).toBe(true);
    const allAssets = allRes.assets as Array<{
      id: string;
      polarity: "light" | "dark";
      colorHue: string;
      fontStyle: string;
    }>;
    expect(allAssets.length).toBeGreaterThan(0);

    const firstDark = allAssets.find((a) => a.polarity === "dark") ?? allAssets[0]!;
    const filtered = await runTool("loom_inspiration", ctx, {
      action: "search_design_systems",
      tone: firstDark.polarity,
      color_hue: firstDark.colorHue,
      font_style: firstDark.fontStyle,
      limit: 50,
    });
    expect(filtered.ok).toBe(true);
    const matches = filtered.assets as Array<{ id: string }>;
    expect(matches.some((m) => m.id === firstDark.id)).toBe(true);

    const oppositeTone = firstDark.polarity === "dark" ? "light" : "dark";
    const excluded = await runTool("loom_inspiration", ctx, {
      action: "search_design_systems",
      tone: oppositeTone,
      query: firstDark.id,
      limit: 10,
    });
    expect(excluded.ok).toBe(true);
    const excludedAssets = excluded.assets as Array<{ id: string; polarity: string }>;
    expect(excludedAssets.some((a) => a.id === firstDark.id)).toBe(false);
    expect(excludedAssets.every((a) => a.polarity === oppositeTone)).toBe(true);
  });

  it("closes L2: default merged search prioritizes v6 full specs, auto-clones on official patch, and merges 2x2 sections", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // 1. Auto-clone-on-write when patching an official preset ID
    const presetRes = await runTool("loom_inspiration", ctx, {
      action: "search_design_systems",
      scope: "official",
      limit: 5,
    });
    const officialId = (presetRes.assets as Array<{ id: string }>)[0]!.id;
    const autoCloned = await runTool("loom_library", ctx, {
      action: "patch_design_system",
      asset_id: officialId,
      name: "官方克隆定制版",
    });
    expect(autoCloned.ok).toBe(true);
    expect(autoCloned.clonedFromOfficialId).toBe(officialId);
    expect((autoCloned.asset as { isPreset: boolean; id: string }).isPreset).toBe(false);
    expect((autoCloned.asset as { id: string }).id).not.toBe(officialId);

    // 2. Import a v6 full-site spec and a v6 full section spec, then verify unified L2 priority
    const v6SiteMd = [
      "---",
      'schema: "loom.design-system/v6"',
      'depth: "full-site"',
      'granularity: "site"',
      'name: "Kineta Flagship Audio v6"',
      'description: "Industrial acoustics minimal monograph"',
      'polarity: "light"',
      'tags: ["音响硬件", "工业设计", "极简"]',
      "colors:",
      '  background: "#E5E4E0"',
      '  on-background: "#1D1D1D"',
      '  surface: "#F2F1ED"',
      '  primary: "#1D1D1D"',
      '  on-primary: "#F2F1ED"',
      "---",
      "## 9. Full-Site Modular Acts",
      "### Act 0 · Chrome",
      "### Act 1 · Hero",
    ].join("\n");
    const v6SectionMd = [
      "---",
      'schema: "loom.design-system/v6"',
      'depth: "full"',
      'granularity: "section"',
      'name: "Swiss Pricing Ledger Block"',
      'description: "Modular editorial pricing table section with interactive toggle"',
      'polarity: "light"',
      'tags: ["定价表", "pricing", "瑞士网格"]',
      "colors:",
      '  background: "#F5F4F0"',
      '  on-background: "#161615"',
      '  surface: "#FFFFFF"',
      '  primary: "#161615"',
      '  on-primary: "#FFFFFF"',
      "---",
      "## 9. Modular Acts",
      "### Act 1 · Pricing Ledger",
    ].join("\n");

    const importedSite = await runTool("loom_library", ctx, {
      action: "import_design_system",
      markdown: v6SiteMd,
    });
    expect(importedSite.ok).toBe(true);
    const v6SiteId = (importedSite.asset as { id: string }).id;

    const importedSection = await runTool("loom_library", ctx, {
      action: "import_design_system",
      markdown: v6SectionMd,
    });
    expect(importedSection.ok).toBe(true);
    const v6SectionId = (importedSection.asset as { id: string }).id;

    // Default merged search (`scope: "all"`) surfaces v6 full site #1 and excludes section blocks
    const mergedSiteSearch = await runTool("loom_inspiration", ctx, {
      action: "search_design_systems",
      query: "音响硬件 工业设计",
      limit: 5,
    });
    expect(mergedSiteSearch.ok).toBe(true);
    const siteHits = mergedSiteSearch.assets as Array<{
      id: string;
      depth: string;
      granularity: string;
    }>;
    expect(siteHits[0]?.id).toBe(v6SiteId);
    expect(siteHits[0]?.depth).toBe("full");
    expect(siteHits.some((a) => a.id === v6SectionId)).toBe(false);

    // Unified 2x2 section search prioritizes v6 full section blocks ahead of legacy screenshot sections
    const sectionSearch = await runTool("loom_inspiration", ctx, {
      action: "search_web",
      web_scope: "section",
      q: "pricing 定价表",
      limit: 6,
    });
    expect(sectionSearch.ok).toBe(true);
    const sectionItems = sectionSearch.items as Array<{
      id: string;
      depth: string;
      granularity: string;
    }>;
    expect(sectionItems[0]?.id).toBe(v6SectionId);
    expect(sectionItems[0]?.depth).toBe("full");
    expect(sectionItems[0]?.granularity).toBe("section");
  });
});
