import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LoomBotHabitsStore,
  localizeHabitScene,
  type LoomBotHabitsContext,
} from "./bot-habits.js";
import {
  BrowserCaptureValidationError,
  decodeBrowserCaptureImageBody,
  parseBrowserCaptureEnvelope,
} from "./browser-capture-contract.js";
import { applyQueuedOp, LoomCanvasStore, LoomPathForbiddenError } from "./canvas-store.js";
import { LoomCliRuntimeManager } from "./cli-runtime-manager.js";
import {
  localizeTaxonomyLabel,
  PURPOSE_BUCKETS,
  PURPOSE_LABELS_EN,
  STYLE_BUCKETS,
  STYLE_LABELS_EN,
} from "./inspiration/taxonomy.js";
import { renderApiImage, testApiProviderConnection } from "./media/api-providers.js";
import { renderApiMusic } from "./media/api-providers-extended.js";
import {
  cutoutCapabilityError,
  getLoomMediaModelsCatalog,
  getMediaModelsCatalog,
  DESIGNPOD_IMAGE_MODELS,
  localizeMediaModelCatalog,
} from "./media/models.js";
import {
  extractPromptText,
  parseAnalysisMetadataJson,
} from "./personal-asset-analysis.js";
import {
  getMotionRecipeTitle,
  DESIGNPOD_MOTION_RECIPES,
  localizeMotionRecipe,
  resolveMotionRecipe,
} from "./web-design/motion-recipes.js";
import { LoomWorkflowRunner } from "./workflows/workflow-runner.js";
import { LoomWorkflowStore } from "./workflows/workflow-store.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("English localization across @designpod/studio-engine", () => {
  it("localizes media model catalog, providers, and cutout capability errors", () => {
    const zhCatalog = getLoomMediaModelsCatalog();
    const enCatalog = getLoomMediaModelsCatalog("en");
    expect(getMediaModelsCatalog("en")).toEqual(enCatalog);
    expect(localizeMediaModelCatalog(zhCatalog, "en")).toEqual(enCatalog);

    expect(zhCatalog.providers.every((p) => p.hint.length > 0)).toBe(true);
    expect(enCatalog.providers.every((p) => p.hint.length > 0)).toBe(true);

    const zhCustomImg = zhCatalog.providers.find((p) => p.id === "custom-image");
    const enCustomImg = enCatalog.providers.find((p) => p.id === "custom-image");
    expect(zhCustomImg?.label).toBe("自定义图像 API");
    expect(enCustomImg?.label).toBe("Custom Image API");
    expect(enCustomImg?.hint).not.toMatch(/[\u4e00-\u9fa5]/);

    for (const model of enCatalog.image) {
      expect(model.hint).not.toMatch(/[\u4e00-\u9fa5]/);
    }
    for (const model of enCatalog.video) {
      expect(model.hint).not.toMatch(/[\u4e00-\u9fa5]/);
    }
    for (const model of enCatalog.music ?? []) {
      expect(model.hint).not.toMatch(/[\u4e00-\u9fa5]/);
    }

    const seedream = DESIGNPOD_IMAGE_MODELS.find((m) => m.id === "doubao-seedream-4-5-251128")!;
    expect(cutoutCapabilityError(seedream)).toContain("不支持透明底抠图");
    expect(cutoutCapabilityError(seedream, "en")).toContain(
      "does not support transparent background cutout",
    );
  });

  it("localizes CLI runtime snapshot descriptions, guidance, and disabled errors", async () => {
    const dir = makeTempDir("loom-cli-locale-");
    const manager = new LoomCliRuntimeManager({
      configFilePath: join(dir, "cli-config.json"),
      cipher: {
        canPersist: () => true,
        encrypt: (plain: string) => Buffer.from(plain, "utf8"),
        decrypt: (buf: Buffer) => buf.toString("utf8"),
      },
      managementEnabled: false,
      deps: {
        execFileImpl: async () => {
          throw new Error("not installed");
        },
        homedir: () => dir,
        env: {},
      },
    });

    const zhSnapshot = await manager.listSnapshot();
    const enSnapshot = await manager.listSnapshot({ locale: "en" });

    const zhHermes = zhSnapshot.providers.find((p) => p.id === "hermes")!;
    const enHermes = enSnapshot.providers.find((p) => p.id === "hermes")!;
    expect(zhHermes.description).toMatch(/[\u4e00-\u9fa5]/);
    expect(enHermes.description).not.toMatch(/[\u4e00-\u9fa5]/);
    expect(enHermes.installCommand).toContain("Visit https://hermes-agent.nousresearch.com");

    const enActive = await manager.listActiveChatProviders("en");
    for (const p of enActive) {
      expect(p.description).not.toMatch(/[\u4e00-\u9fa5]/);
    }

    await expect(manager.startAction("codex", "install", "en")).rejects.toThrow(
      /In-app CLI management is disabled in this deployment/,
    );
  });

  it("preserves taxonomy buckets/IDs and exposes English labels + localizeTaxonomyLabel", () => {
    expect(PURPOSE_BUCKETS[0]).toBe("海报·品牌");
    expect(STYLE_BUCKETS[0]).toBe("摄影写实");
    for (const bucket of PURPOSE_BUCKETS) {
      expect(PURPOSE_LABELS_EN[bucket]).toBeTruthy();
      expect(localizeTaxonomyLabel(bucket)).toBe(bucket);
      expect(localizeTaxonomyLabel(bucket, "en")).toBe(PURPOSE_LABELS_EN[bucket]);
    }
    for (const bucket of STYLE_BUCKETS) {
      expect(STYLE_LABELS_EN[bucket]).toBeTruthy();
      expect(localizeTaxonomyLabel(bucket)).toBe(bucket);
      expect(localizeTaxonomyLabel(bucket, "en")).toBe(STYLE_LABELS_EN[bucket]);
    }
  });

  it("localizes bot habits default scenes, synthesis results, and error messages", () => {
    const dir = makeTempDir("loom-habits-locale-");
    const store = new LoomBotHabitsStore(dir);
    const ctx: LoomBotHabitsContext = {
      assets: [
        {
          id: "asset-1",
          owner: "local-personal",
          spaceId: "space-1",
          parentId: null,
          name: "img_001.png",
          kind: "image",
          description: "Minimalist poster",
          tags: [],
          rating: 5,
          favorite: true,
          source: {},
          versions: [],
          createdAt: 1,
          updatedAt: 1,
          deletedAt: null,
          revision: 1,
        },
      ],
      recentMessages: [
        {
          id: "msg-1",
          content: "参考灵感「极简冷调胶片风」做一张海报",
          createdAt: 10,
        },
      ],
    };

    expect(localizeHabitScene("灵感参考偏好")).toBe("灵感参考偏好");
    expect(localizeHabitScene("灵感参考偏好", "en")).toBe("Visual Inspiration");

    const zhSynth = store.synthesize("space-1", "bot-1", {}, ctx);
    expect(zhSynth.overview.visualBoards[0]?.scene).toBe("常用视觉参考");
    expect(zhSynth.overview.styleRules[0]?.scene).toBe("灵感参考偏好");

    const enSynth = store.synthesize("space-1", "bot-2", {}, ctx, undefined, "en");
    expect(enSynth.overview.visualBoards[0]?.scene).toBe("General Visual References");
    expect(enSynth.overview.visualBoards[0]?.summary).toContain(
      "Synthesized from 1 library reference images",
    );
    expect(enSynth.overview.styleRules[0]?.scene).toBe("Visual Inspiration");

    const emptySynth = store.synthesize(
      "space-1",
      "bot-empty",
      {},
      { assets: [] },
      undefined,
      "en",
    );
    expect(emptySynth.skippedReason).toMatch(/No certified library images/);

    expect(() =>
      store.upsertStyleRule("space-1", "bot-1", { type: "text", text: "   " }, ctx, "en"),
    ).toThrow(/Rule text cannot be empty/);
  });

  it("exposes English titles and localized resolution blocks in motion-recipes", () => {
    const recipe = DESIGNPOD_MOTION_RECIPES[0]!;
    expect(getMotionRecipeTitle(recipe)).toBe(recipe.zhTitle);
    expect(getMotionRecipeTitle(recipe, "en")).toBe(recipe.title);
    expect(localizeMotionRecipe(recipe, "en").title).toBe(recipe.title);

    const resolvedZh = resolveMotionRecipe({
      format: "webpage",
      prompt: "SaaS developer tool",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(resolvedZh.promptBlock).toContain("纯代码档");

    const resolvedEn = resolveMotionRecipe({
      format: "webpage",
      prompt: "SaaS developer tool",
      capabilities: { hasImage: false, hasVideo: false },
      locale: "en",
    });
    expect(resolvedEn.reason).toContain("WebGL2 Monochrome Optical Shader");
    expect(resolvedEn.promptBlock).toContain("Motion & Composition Engine");
    expect(resolvedEn.promptBlock).toContain("Fallback discipline:");
  });

  it("localizes media API provider errors and connection tests", async () => {
    const res = await testApiProviderConnection(
      "kling",
      { provider: "kling", source: "none" },
      undefined,
      "en",
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain("Access Key and Secret Key");

    const seedream = DESIGNPOD_IMAGE_MODELS.find((m) => m.id === "doubao-seedream-4-5-251128")!;
    await expect(
      renderApiImage({
        model: seedream,
        prompt: "test",
        aspect: "1:1",
        resolution: "1K",
        referenceImages: [],
        credentials: { provider: "volcengine", source: "none" },
        locale: "en",
      }),
    ).rejects.toThrow(/Volcengine Ark API Key is not configured/);

    await expect(
      renderApiMusic({
        model: {
          id: "suno-v4",
          label: "Suno v4",
          hint: "Suno",
          provider: "suno",
          transport: "api",
          caps: ["t2m"],
        },
        prompt: "ambient",
        credentials: { provider: "suno", source: "none" },
        locale: "en",
      }),
    ).rejects.toThrow(/Suno gateway Base URL is not configured/);
  });

  it("localizes browser-capture-contract validation errors", () => {
    expect(() => parseBrowserCaptureEnvelope({}, "en")).toThrowError(BrowserCaptureValidationError);
    expect(() => parseBrowserCaptureEnvelope({}, "en")).toThrow(/Unsupported schema: undefined/);
    expect(() => decodeBrowserCaptureImageBody(new Uint8Array([1, 2]), "en")).toThrow(
      /Incomplete image capture body/,
    );
  });

  it("localizes canvas-store project defaults, op card fallbacks, and errors", async () => {
    expect(new LoomPathForbiddenError(undefined, "en").message).toContain(
      "Access denied to paths outside the workspace",
    );

    const enState = applyQueuedOp({}, { type: "add-text", text: "Hello" }, "en");
    const enNodes = enState?.workbenchBasicNodes as Array<{ title?: string }> | undefined;
    expect(enNodes?.[0]?.title).toBe("Text Card");

    const dir = makeTempDir("loom-canvas-locale-");
    const store = new LoomCanvasStore((id) => (id === "agent-1" ? dir : null));

    const zhProjects = await store.listProjects("agent-1");
    expect(zhProjects.projects[0]?.title).toBe("默认项目");

    const enProjects = await store.listProjects("agent-1", "en");
    expect(enProjects.projects[0]?.title).toBe("Default Project");

    const createdEn = await store.createProject("agent-1", undefined, "en");
    expect(createdEn.title).toBe("Untitled Project 1");

    await expect(store.renameProject("agent-1", "", "Name", "en")).rejects.toThrow(
      /Invalid project ID/,
    );
  });

  it("localizes workflow runner and personal asset analysis errors", () => {
    const dir = makeTempDir("loom-wf-locale-");
    const wfStore = new LoomWorkflowStore(dir);
    const runner = new LoomWorkflowRunner({
      store: wfStore,
      runLlmPrompt: async () => "",
      locale: "en",
    });

    expect(() => runner.startRun("missing-wf")).toThrow(/Workflow not found: missing-wf/);
    expect(() => parseAnalysisMetadataJson("not-json", "en")).toThrow(
      /AI response did not contain valid JSON/,
    );
    expect(() => extractPromptText("   ", "en")).toThrow(/AI failed to generate a valid prompt/);
  });
});
