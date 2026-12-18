import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPENUI_ALLOWED_COMPONENTS, parseOpenUiStream } from "@designpod/core/openui";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { afterEach, describe, expect, it } from "vitest";
import { previewFastL1WebsiteDesignSystemMatch } from "./l1-webpage-entry-resolver.js";
import {
  buildLockedPreflightPrompt,
  evaluateWebpagePreflight,
  isOpenUiPreflightExperimentActive,
} from "./webpage-preflight.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("webpage-preflight (6-scenario baseline vs preflight verification)", () => {
  it("keeps the experiment strictly off by default and activates only when listed", () => {
    expect(isOpenUiPreflightExperimentActive(undefined)).toBe(false);
    expect(isOpenUiPreflightExperimentActive("")).toBe(false);
    expect(isOpenUiPreflightExperimentActive("other-exp")).toBe(false);
    expect(isOpenUiPreflightExperimentActive("foo,openui-design-preflight,bar")).toBe(true);
  });

  it("Scenario 1: open-text website triggers 1-screen preflight with Direction #1 matching baseline winner", () => {
    const dsStore = new LoomDesignSystemStore(makeTempDir("dp-preflight-ds-"));
    const prompt = "帮我做一个精品咖啡品牌的官网首页，突出产地烘焙和门店体验";
    const title = "精品咖啡官网";

    const baseline = previewFastL1WebsiteDesignSystemMatch({ prompt, title, dsStore });
    const preflight = evaluateWebpagePreflight({
      prompt,
      title,
      agentId: "bot-1",
      projectId: "proj-1",
      outputPath: "outputs/pages/coffee.html",
      dsStore,
    });

    expect(preflight.shouldPreflight).toBe(true);
    if (!preflight.shouldPreflight) return;

    expect(preflight.reason).toBe("open-text-new-build");
    expect(preflight.latencyMs).toBeLessThan(150);
    expect(preflight.payload.directions.length).toBeGreaterThanOrEqual(1);
    expect(preflight.payload.directions.length).toBeLessThanOrEqual(3);
    // Worst-case quality guarantee: Direction #1 matches the baseline auto-match winner.
    if (baseline.matched) {
      expect(preflight.payload.directions[0]?.id).toBe(baseline.matched.id);
    }
    // Hospitality domain polarity guard keeps light default.
    expect(preflight.payload.defaultTone).toBe("light");

    const parsed = parseOpenUiStream(preflight.openuiSource, {
      allowedComponents: OPENUI_ALLOWED_COMPONENTS,
    });
    expect(parsed.root?.name).toBe("PreflightCard");
    expect(parsed.diagnostics).toEqual([]);
  });

  it("Scenario 2: open-text mobile App UI detects mobile viewport and attaches matching brand assets", () => {
    const dsStore = new LoomDesignSystemStore(makeTempDir("dp-preflight-app-ds-"));
    const personalStore = new LoomPersonalAssetStore(makeTempDir("dp-preflight-assets-"));
    personalStore.create({
      kind: "image",
      name: "Aurora Brand Logo",
      description: "Primary app logo mark",
      tags: ["logo", "brand", "aurora"],
      mimeType: "image/png",
      sizeBytes: 1200,
    });

    const preflight = evaluateWebpagePreflight({
      prompt: "帮我设计一个 Aurora 手机端 App 记账界面",
      title: "Aurora 记账 App",
      agentId: "bot-1",
      outputPath: "outputs/pages/aurora-app.html",
      dsStore,
      personalAssetStore: personalStore,
    });

    expect(preflight.shouldPreflight).toBe(true);
    if (!preflight.shouldPreflight) return;
    expect(preflight.payload.channel).toBe("app-ui");
    expect(preflight.payload.defaultViewport).toBe("mobile");
    expect(preflight.payload.assets.some((a) => a.title === "Aurora Brand Logo")).toBe(true);
  });

  it("Scenario 3: multi-spec canvas conflict surfaces both canvas design systems first", () => {
    const dsStore = new LoomDesignSystemStore(makeTempDir("dp-preflight-multi-ds-"));
    const catalog = dsStore.list().assets;
    expect(catalog.length).toBeGreaterThanOrEqual(2);
    const firstId = catalog[0]!.id;
    const secondId = catalog[1]!.id;

    const preflight = evaluateWebpagePreflight({
      prompt: "做一个新的活动着陆页",
      title: "活动着陆页",
      agentId: "bot-1",
      outputPath: "outputs/pages/campaign.html",
      dsStore,
      canvasState: {
        workbenchBasicNodes: [
          { id: "n1", kind: "design-system", designSystemId: firstId },
          { id: "n2", kind: "design-system", designSystemId: secondId },
        ],
      },
    });

    expect(preflight.shouldPreflight).toBe(true);
    if (!preflight.shouldPreflight) return;
    expect(preflight.reason).toBe("multi-canvas-spec-conflict");
    expect(preflight.payload.directions[0]?.id).toBe(firstId);
    expect(preflight.payload.directions[0]?.source).toBe("canvas");
    expect(preflight.payload.directions[1]?.id).toBe(secondId);
  });

  it("Scenarios 4-6 (anti-nagging): bypasses edits, grounded refs/specs, inherited suite specs, and skip intents", () => {
    const dsStore = new LoomDesignSystemStore(makeTempDir("dp-preflight-bypass-ds-"));
    const base = {
      prompt: "做一个产品官网首页",
      title: "产品官网",
      agentId: "bot-1",
      outputPath: "outputs/pages/home.html",
      dsStore,
    };

    // Scenario 4: Edit existing page
    const editRes = evaluateWebpagePreflight({ ...base, hasExistingHtml: true, editMode: "patch" });
    expect(editRes.shouldPreflight).toBe(false);
    if (!editRes.shouldPreflight) expect(editRes.reason).toBe("edit-existing");

    // Scenario 5a: Explicit design system already picked
    const explicitDsRes = evaluateWebpagePreflight({ ...base, hasExplicitDesignSystem: true });
    expect(explicitDsRes.shouldPreflight).toBe(false);
    if (!explicitDsRes.shouldPreflight) expect(explicitDsRes.reason).toBe("explicit-design-system");

    // Scenario 5b: Sibling page inheriting canvas design system
    const inheritedRes = evaluateWebpagePreflight({
      ...base,
      hasInheritedCanvasDesignSystem: true,
    });
    expect(inheritedRes.shouldPreflight).toBe(false);
    if (!inheritedRes.shouldPreflight) {
      expect(inheritedRes.reason).toBe("inherited-canvas-design-system");
    }

    // Scenario 5c: User uploaded reference image
    const refImgRes = evaluateWebpagePreflight({ ...base, hasUserReferenceImages: true });
    expect(refImgRes.shouldPreflight).toBe(false);
    if (!refImgRes.shouldPreflight) expect(refImgRes.reason).toBe("user-reference-image");

    // Scenario 6a: User explicitly asks to skip
    const skipPhraseRes = evaluateWebpagePreflight({
      ...base,
      prompt: "帮我做一个产品官网首页，不用问直接出示范稿",
    });
    expect(skipPhraseRes.shouldPreflight).toBe(false);
    if (!skipPhraseRes.shouldPreflight) expect(skipPhraseRes.reason).toBe("user-requested-skip");

    // Scenario 6b: Habit opt-out
    const habitRes = evaluateWebpagePreflight({ ...base, habitsDisablePreflight: true });
    expect(habitRes.shouldPreflight).toBe(false);
    if (!habitRes.shouldPreflight) expect(habitRes.reason).toBe("habit-disabled");
  });

  it("formats locked confirmation prompt cleanly for zero-roundtrip direct dispatch", () => {
    const locked = buildLockedPreflightPrompt("Build a studio portfolio", {
      directionId: "ds-1",
      viewport: "mobile",
      tone: "dark",
      selectedAssetIds: ["a-1"],
      customNote: "Keep hero typography oversized",
    });
    expect(locked).toContain("mobile portrait (390x844)");
    expect(locked).toContain("dark theme");
    expect(locked).toContain("Keep hero typography oversized");
  });
});
