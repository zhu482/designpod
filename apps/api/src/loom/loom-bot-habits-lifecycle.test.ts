import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
import {
  habitsFilePathForBot,
  readConfirmedLoomBotHabitDefaults,
  readConfirmedLoomBotHabitsPrompt,
  readConfirmedLoomBotTasteProfile,
} from "@designpod/studio-engine/bot-habits";
import { searchPersonalAssetsWithGraph } from "@designpod/studio-engine/personal-asset-recall";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LoomBotHabitsAiRunner } from "./loom-bot-habits-routes.js";
import {
  extractBotToolHistorySignals,
  mountLoomBotHabitsRoutes,
} from "./loom-bot-habits-routes.js";
import {
  listRecentCanvasArtifactPrompts,
  mountLoomCanvasArtifactJobRoutes,
} from "./loom-canvas-artifact-jobs.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const ACTOR: Actor = {
  userId: "user-stress-1",
  spaceId: "space-stress-1",
  email: "stress@example.com",
  isDeploymentOwner: true,
};

function createLifecycleFixture(options?: {
  messages?: Array<{ id: string; text: string; createdAt?: Date }>;
  runPrompt?: LoomBotHabitsAiRunner;
}) {
  const dataDir = mkdtempSync(join(tmpdir(), "loom-habits-stress-"));
  const engineDataRoot = join(dataDir, "loom-engine");
  const assetStore = new LoomPersonalAssetStore(
    join(engineDataRoot, "personal-assets", ACTOR.spaceId),
  );

  // Cluster A: East Asian Graphic Brand Posters (from Inspiration)
  const poster1 = assetStore.create(
    {
      name: "集集集度放空學校",
      kind: "image",
      style: "国风·东方",
      usage: "海报·品牌",
      tags: ["平面海报", "东方排版", "创意字体"],
      description: "高对比几何造型与灵动曲线字体结合的东方展览海报",
      source: { url: "https://eastasiangraphicsarchive.com/poster-1" },
    },
    { bytes: PNG_1X1, filename: "poster-1.png", mime: "image/png" },
  );
  assetStore.patch(poster1.id, { favorite: true, rating: 5 });

  const poster2 = assetStore.create(
    {
      name: "Chiu Gee Crafted Canton Syrup",
      kind: "image",
      style: "国风·东方",
      usage: "海报·品牌",
      tags: ["平面海报", "东方排版", "品牌视觉"],
      description: "传统糖水品牌海报，红米白配色与灵动排版节奏",
      source: { url: "https://eastasiangraphicsarchive.com/poster-2" },
    },
    { bytes: PNG_1X1, filename: "poster-2.png", mime: "image/png" },
  );
  assetStore.patch(poster2.id, { favorite: true, rating: 5 });

  // Cluster B: Warm Editorial Illustrations (from Inspiration, scoped to chief bot)
  const illus1 = assetStore.create(
    {
      name: "Stylized Mid-Century Modern Illustration",
      kind: "image",
      style: "插画·绘画",
      usage: "场景·空间",
      tags: ["编辑插画", "暖色调", "留白"],
      description: "暖色调中世纪现代风格插画，画面简洁舒展",
      source: { projectId: `${ACTOR.spaceId}::chief` },
    },
    { bytes: PNG_1X1, filename: "illus-1.png", mime: "image/png" },
  );

  // Noise: untagged hash-named screenshot
  const untagged = assetStore.create(
    {
      name: "08deeceeeaf25bba50ca0a52fdf1d621.jpg",
      kind: "image",
    },
    { bytes: PNG_1X1, filename: "08deeceeeaf25bba50ca0a52fdf1d621.png", mime: "image/png" },
  );

  const messageList = (options?.messages ?? []).map((m, idx) => ({
    id: m.id,
    blocks: [{ kind: "text", text: m.text }],
    createdAt: m.createdAt ?? new Date(Date.now() - (idx + 1) * 5_000),
  }));

  const mockPrisma = {
    agentSkill: {
      findMany: async () => [
        { id: "sk-1", name: "poster-craft", updatedAt: new Date() },
        { id: "sk-2", name: "slides-story", updatedAt: new Date() },
      ],
    },
    thread: {
      findFirst: async () => ({ id: "thread-chief" }),
    },
    message: {
      findMany: async () => messageList,
    },
  };

  const app = new Hono();
  mountLoomBotHabitsRoutes(app, {
    engineDataRoot,
    requireActor: async () => ACTOR,
    getPersonalAssetStore: () => assetStore,
    getDisabledSkillsForBot: () => [],
    prisma: mockPrisma as never,
    runPrompt: options?.runPrompt,
  });

  cleanups.push(() => {
    assetStore.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  return {
    app,
    dataDir,
    engineDataRoot,
    assetStore,
    assets: { poster1, poster2, illus1, untagged },
    pushMessage: (id: string, text: string) => {
      messageList.unshift({
        id,
        blocks: [{ kind: "text", text }],
        createdAt: new Date(),
      });
    },
  };
}

describe("Creative Habits full-lifecycle stress & quality suite", () => {
  it("runs complete AI vision + dialogue synthesis, enforces pending gate, protects manual edits, prevents resurrection even under LLM paraphrasing, and surfaces genuinely new items", async () => {
    let visionCalls = 0;
    let ruleCalls = 0;
    const materializedPathsSeen: string[] = [];

    const aiRunner: LoomBotHabitsAiRunner = vi.fn(async (_scope, prompt, imagePaths) => {
      if (prompt.includes('"boards"')) {
        visionCalls += 1;
        if (imagePaths && imagePaths.length > 0) {
          for (const p of imagePaths) {
            expect(existsSync(p)).toBe(true);
            materializedPathsSeen.push(p);
          }
        }
        // Extract real assetIds from prompt JSON so we test real ID validation + hallucinated ID stripping
        const ids = [...prompt.matchAll(/"assetId":\s*"(pa_[^"]+)"/g)].map((m) => m[1]!);
        if (visionCalls === 1) {
          return JSON.stringify({
            boards: [
              {
                scene: "东方品牌海报",
                summary: "高对比几何构图配灵动东方字体，米白与朱红点缀，留白克制",
                avoid: "避免高饱和霓虹渐变与拥挤小字",
                anchorAssetIds: [ids[0]!, ids[1]!, "pa_hallucinated_fake_id"],
              },
              {
                scene: "暖色编辑插画",
                summary: "低饱和暖纸笔触插画，主体松弛居中，层次简洁",
                avoid: "不要僵硬 3D 塑料光感",
                anchorAssetIds: [ids[2]!],
              },
            ],
          });
        }
        // Round 2: AI tries to overwrite manual scene, resurrect ignored scene, AND propose a brand new scene!
        return JSON.stringify({
          boards: [
            {
              scene: "手工产品首图",
              summary: "AI 试图覆盖的手工画风文案",
              avoid: "",
              anchorAssetIds: [ids[0]!],
            },
            {
              scene: "暖色编辑插画",
              summary: "AI 试图复活被用户点不要的画风",
              avoid: "",
              anchorAssetIds: [ids[2]!],
            },
            {
              scene: "极简建筑摄影",
              summary: "冷灰建筑几何光影，大片纯净天空留白",
              avoid: "避免杂乱行人干扰",
              anchorAssetIds: [ids[ids.length - 1]!],
            },
          ],
        });
      }

      ruleCalls += 1;
      if (ruleCalls === 1) {
        return JSON.stringify({
          rules: [
            {
              type: "slides",
              scene: "内部汇报",
              text: "每页只讲一个核心结论，要点不超过 3 条",
              messageId: "msg-ppt",
              quote: "以后做 PPT 每页只讲一个核心结论，要点不要超过 3 条",
            },
            {
              type: "image",
              scene: "海报配图",
              text: "图上不要堆砌大段文字，保持四周留白",
              messageId: "msg-img",
              quote: "海报图上别堆砌大段文字，四周留白多一点",
            },
            {
              type: "text",
              scene: "通用文案",
              text: "开头直接说结论，不要绕弯子用套话",
              messageId: "msg-text",
              quote: "写文案直接先说结论，少用客套废话",
            },
          ],
        });
      }
      // Round 2: AI paraphrases ignored rule from same messageId, duplicates manual rule, AND extracts 1 genuinely new webpage rule
      return JSON.stringify({
        rules: [
          {
            type: "text",
            scene: "通用文案",
            text: "所有文案请先抛核心结论，避免客套空话",
            messageId: "msg-text",
            quote: "写文案直接先说结论，少用客套废话",
          },
          {
            type: "slides",
            scene: "内部汇报",
            text: "单页 PPT 只讲一个核心结论，要点不超过 3 条",
            messageId: "msg-ppt",
            quote: "以后做 PPT 每页只讲一个核心结论，要点不要超过 3 条",
          },
          {
            type: "webpage",
            scene: "产品落地页",
            text: "首屏只保留一个核心行动按钮，卡片留白充足",
            messageId: "msg-web-new",
            quote: "以后做网页首屏只留一个主按钮，卡片之间留白充足",
          },
        ],
      });
    });

    const fx = createLifecycleFixture({
      runPrompt: aiRunner,
      messages: [
        { id: "msg-noise-1", text: "帮我画一只正在喝咖啡的橘猫" },
        {
          id: "msg-ppt",
          text: "[当前画布项目: 未命名项目 1] 以后做 PPT 每页只讲一个核心结论，要点不要超过 3 条 @poster-craft",
        },
        { id: "msg-img", text: "海报图上别堆砌大段文字，四周留白多一点" },
        { id: "msg-text", text: "写文案直接先说结论，少用客套废话" },
        { id: "msg-noise-2", text: "把右上角日期改成周五就行，谢谢" },
      ],
    });

    // 1. Round-1 synthesis -> all items land as PENDING; temp image files cleaned up
    const synth1Res = await fx.app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: true, includeRules: true }),
    });
    expect(synth1Res.status).toBe(200);
    const synth1 = (await synth1Res.json()) as {
      createdBoards: number;
      createdRules: number;
      overview: {
        visualBoards: Array<{
          id: string;
          scene: string;
          status: string;
          anchorAssets: Array<{ assetId: string }>;
        }>;
        styleRules: Array<{ id: string; type: string; status: string; text: string }>;
        toolbox: { skills: Array<{ id: string; useCount: number }> };
      };
    };

    expect(synth1.createdBoards).toBe(2);
    expect(synth1.createdRules).toBe(3);
    // Only unanalyzed images (at most 1 compact 2x2 sheet) should touch disk, and temp files must be cleaned up immediately.
    expect(materializedPathsSeen.length).toBeLessThanOrEqual(1);
    for (const tmpFile of materializedPathsSeen) {
      expect(existsSync(tmpFile)).toBe(false);
    }
    // Hallucinated anchorAssetId must be stripped out!
    const posterBoard = synth1.overview.visualBoards.find((b) => b.scene === "东方品牌海报")!;
    expect(posterBoard.anchorAssets.map((a) => a.assetId)).not.toContain("pa_hallucinated_fake_id");
    expect(posterBoard.anchorAssets).toHaveLength(2);
    // Real @poster-craft mention boosted skill usage count
    const posterSkill = synth1.overview.toolbox.skills.find((s) => s.id === "poster-craft");
    expect(posterSkill?.useCount).toBeGreaterThanOrEqual(2);

    // 2. STRICT PENDING GATE: no pending visual board or pending rule may leak into runtime prompts
    const promptBeforeApproval = readConfirmedLoomBotHabitsPrompt(
      fx.dataDir,
      ACTOR.spaceId,
      "chief",
    );
    expect(promptBeforeApproval).not.toContain("东方品牌海报");
    expect(promptBeforeApproval).not.toContain("暖色编辑插画");
    expect(promptBeforeApproval).not.toContain("每页只讲一个核心结论");
    expect(promptBeforeApproval).not.toContain("图上不要堆砌大段文字");
    expect(promptBeforeApproval).not.toContain("开头直接说结论");
    // Auto-observed frequent skill (@poster-craft used >=2x) IS available without approval
    expect(promptBeforeApproval).toContain("poster-craft");

    // 3. Human Review:
    // - Approve "东方品牌海报"
    // - Ignore "暖色编辑插画"
    // - Edit-Approve slides rule
    // - Ignore text rule (comes from msg-text)
    // - Add a manual board "手工产品首图" & set default aspect ratio "3:4"
    const illusBoard = synth1.overview.visualBoards.find((b) => b.scene === "暖色编辑插画")!;
    const slidesRule = synth1.overview.styleRules.find((r) => r.type === "slides")!;
    const textRule = synth1.overview.styleRules.find((r) => r.type === "text")!;

    expect(
      (
        await fx.app.request(
          `/api/loom/bots/chief/habits/visual-boards/${posterBoard.id}/decision`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "approve" }),
          },
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await fx.app.request(
          `/api/loom/bots/chief/habits/visual-boards/${illusBoard.id}/decision`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "ignore" }),
          },
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await fx.app.request(`/api/loom/bots/chief/habits/style-rules/${slidesRule.id}/decision`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "approve",
            text: "每页只讲一个核心结论，要点严格不超过 3 条（手工确认）",
          }),
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await fx.app.request(`/api/loom/bots/chief/habits/style-rules/${textRule.id}/decision`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "ignore" }),
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await fx.app.request("/api/loom/bots/chief/habits/visual-boards", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scene: "手工产品首图",
            summary: "我亲手写死的产品首图标准，绝对不能被自动覆盖",
            avoid: "不要过度磨皮",
            anchorAssetIds: [fx.assets.poster1.id],
          }),
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await fx.app.request("/api/loom/bots/chief/habits/style-rules", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "image",
            scene: "默认画幅与导出",
            text: "社媒配图默认使用 3:4 竖版比例，常用 PNG 导出",
          }),
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await fx.app.request("/api/loom/bots/chief/habits/toolbox", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "skill",
            id: "poster-craft",
            label: "poster-craft",
            action: "pin",
          }),
        })
      ).status,
    ).toBe(200);

    // 4. Add a genuinely new Inspiration image & new user correction message, then trigger Round-2 synthesis!
    const archImg = fx.assetStore.create(
      {
        name: "Nordic Minimal Architecture",
        kind: "image",
        style: "摄影写实",
        usage: "建筑空间",
        tags: ["建筑摄影", "极简"],
        source: { projectId: `${ACTOR.spaceId}::chief` },
      },
      { bytes: PNG_1X1, filename: "arch.png", mime: "image/png" },
    );
    fx.pushMessage("msg-web-new", "以后做网页首屏只留一个主按钮，卡片之间留白充足");

    const synth2Res = await fx.app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: true, includeRules: true }),
    });
    expect(synth2Res.status).toBe(200);
    const synth2 = (await synth2Res.json()) as {
      createdBoards: number;
      createdRules: number;
      overview: {
        visualBoards: Array<{ scene: string; summary: string; status: string; source: string }>;
        styleRules: Array<{ type: string; text: string; status: string; source: string }>;
      };
    };

    // ONLY the genuinely new board ("极简建筑摄影") and genuinely new rule ("webpage") should be added as pending!
    expect(synth2.createdBoards).toBe(1);
    expect(synth2.createdRules).toBe(1);

    // Manual board is 100% untouched
    const manualBoard = synth2.overview.visualBoards.find((b) => b.scene === "手工产品首图")!;
    expect(manualBoard.summary).toBe("我亲手写死的产品首图标准，绝对不能被自动覆盖");
    expect(manualBoard.source).toBe("manual");
    expect(manualBoard.status).toBe("confirmed");

    // Ignored board ("暖色编辑插画") did NOT resurrect!
    expect(synth2.overview.visualBoards.find((b) => b.scene === "暖色编辑插画")).toBeUndefined();

    // Ignored text rule did NOT resurrect even though AI paraphrased msg-text!
    expect(synth2.overview.styleRules.find((r) => r.type === "text")).toBeUndefined();

    // New board & new webpage rule landed as PENDING (require human approval!)
    const newArchBoard = synth2.overview.visualBoards.find((b) => b.scene === "极简建筑摄影")!;
    expect(newArchBoard.status).toBe("pending");
    const newWebRule = synth2.overview.styleRules.find((r) => r.type === "webpage")!;
    expect(newWebRule.status).toBe("pending");

    // 5. Verify prompt assembly & defaults ONLY contain CONFIRMED items (never pending items!)
    const promptBlock = readConfirmedLoomBotHabitsPrompt(fx.dataDir, ACTOR.spaceId, "chief");
    expect(promptBlock).toContain("东方品牌海报");
    expect(promptBlock).toContain(`personal-asset:${fx.assets.poster1.id}`);
    expect(promptBlock).toContain("手工产品首图");
    expect(promptBlock).toContain("每页只讲一个核心结论，要点严格不超过 3 条（手工确认）");
    expect(promptBlock).toContain("社媒配图默认使用 3:4 竖版比例");
    expect(promptBlock).not.toContain("极简建筑摄影");
    expect(promptBlock).not.toContain("首屏只保留一个核心行动按钮");
    expect(promptBlock).not.toContain("图上不要堆砌大段文字"); // still pending!
    expect(archImg.id).toBeTruthy();

    expect(readConfirmedLoomBotHabitDefaults(fx.dataDir, ACTOR.spaceId, "chief")).toEqual({
      imageRatio: "3:4",
      exportFormat: "PNG",
    });

    // 6. Verify canvas artifact generation injects confirmed slides rules into PPT & never leaks pending webpage rules
    const capturedArtifactPrompts: string[] = [];
    const artifactApp = new Hono();
    mountLoomCanvasArtifactJobRoutes(artifactApp, {
      dataDir: fx.dataDir,
      sessionActor: async () => ACTOR,
      runPersonalAssetPrompt: async (_scope, p) => {
        capturedArtifactPrompts.push(p);
        return '<!DOCTYPE html><html><body><section class="slide">OK</section></body></html>';
      },
    });

    const pptJobRes = await artifactApp.request(
      "/api/loom/agents/chief/canvas/generate-artifact/jobs",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "做一个季度设计复盘 PPT",
          format: "presentation",
          outputPath: "outputs/presentations/q4-review.html",
        }),
      },
    );
    expect(pptJobRes.status).toBe(202);
    const { job } = (await pptJobRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await artifactApp.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      expect(((await poll.json()) as { job: { status: string } }).job.status).toBe("succeeded");
    });

    expect(capturedArtifactPrompts[0]).toContain(
      "每页只讲一个核心结论，要点严格不超过 3 条（手工确认）",
    );
    expect(capturedArtifactPrompts[0]).not.toContain("首屏只保留一个核心行动按钮");
  });

  it("gracefully falls back to deterministic synthesis when AI runner fails or returns invalid JSON", async () => {
    const failingAi: LoomBotHabitsAiRunner = vi.fn(async () => {
      throw new Error("Simulated upstream LLM timeout");
    });

    const fx = createLifecycleFixture({
      runPrompt: failingAi,
      messages: [
        { id: "m-1", text: "以后做 PPT 每页不要超过 3 个要点，结论先行" },
        { id: "m-2", text: "明天下午三点开会" },
      ],
    });

    const res = await fx.app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: true, includeRules: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      createdBoards: number;
      createdRules: number;
    };
    expect(body.ok).toBe(true);
    expect(body.createdBoards).toBeGreaterThanOrEqual(1);
    expect(body.createdRules).toBe(1);
  });

  it("enforces hard budgets, cross-bot isolation, and survives corrupt JSON files safely", async () => {
    const fx = createLifecycleFixture();

    // Fill up to max 6 confirmed visual boards -> 7th must return 400 VISUAL_BOARD_LIMIT
    for (let i = 1; i <= 6; i += 1) {
      const r = await fx.app.request("/api/loom/bots/chief/habits/visual-boards", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scene: `画风场景 ${i}`,
          summary: `简洁画面描述 ${i}`,
          anchorAssetIds: [fx.assets.poster1.id],
        }),
      });
      expect(r.status).toBe(200);
    }
    const overflowBoard = await fx.app.request("/api/loom/bots/chief/habits/visual-boards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scene: "画风场景 7",
        summary: "超出上限应拒绝",
        anchorAssetIds: [],
      }),
    });
    expect(overflowBoard.status).toBe(400);
    expect(((await overflowBoard.json()) as { code: string }).code).toBe("VISUAL_BOARD_LIMIT");

    // Fill up to max 6 rules for image -> 7th must return 400 STYLE_RULE_LIMIT
    for (let i = 1; i <= 6; i += 1) {
      const r = await fx.app.request("/api/loom/bots/chief/habits/style-rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "image",
          text: `图片创作硬规矩编号 ${i}，保持干净构图`,
        }),
      });
      expect(r.status).toBe(200);
    }
    const overflowRule = await fx.app.request("/api/loom/bots/chief/habits/style-rules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "image",
        text: "第 7 条规则应被拦截",
      }),
    });
    expect(overflowRule.status).toBe(400);
    expect(((await overflowRule.json()) as { code: string }).code).toBe("STYLE_RULE_LIMIT");

    // Cross-bot isolation: bot "designer" must NOT see "chief"'s habits
    expect(readConfirmedLoomBotHabitsPrompt(fx.dataDir, ACTOR.spaceId, "chief")).toContain(
      "画风场景 1",
    );
    expect(readConfirmedLoomBotHabitsPrompt(fx.dataDir, ACTOR.spaceId, "designer")).toBe("");

    // Corrupt JSON resilience: must never crash prompt reader or defaults reader
    const corruptPath = habitsFilePathForBot(fx.engineDataRoot, ACTOR.spaceId, "broken-bot");
    writeFileSync(corruptPath, "{not-valid-json", "utf8");
    expect(readConfirmedLoomBotHabitsPrompt(fx.dataDir, ACTOR.spaceId, "broken-bot")).toBe("");
    expect(readConfirmedLoomBotHabitDefaults(fx.dataDir, ACTOR.spaceId, "broken-bot")).toEqual({
      imageRatio: null,
      exportFormat: null,
    });
  });

  it("strips Loom hidden context & system wrappers and separates distinct visual styles sharing the same usage", async () => {
    const fx = createLifecycleFixture({
      messages: [
        {
          id: "sys-1",
          text: "帮我打开百度搜图\n\n<<<DESIGNPOD_HIDDEN_CONTEXT>>>\n不要绕开浏览器改用 web_search/web_fetch，也不要另开第二张浏览器卡片\n<<<END_LOOM_HIDDEN_CONTEXT>>>",
        },
        {
          id: "sys-2",
          text: "[当前演示文稿编辑指令 · 第 1/3 页] 作用域要求：请仅针对当前这一个演示文稿文件进行修改和回写",
        },
        {
          id: "sys-3",
          text: "请按用户要求撰写文本。只返回完整的最终正文，不要附加解释，不要调用工具。\n\n用户要求：\n写一段30字以内的极简陶瓷双层杯卖点文案，只输出正文",
        },
        {
          id: "real-user-1",
          text: "以后写产品文案直接先说结论，不要绕弯子 <<<DESIGNPOD_HIDDEN_CONTEXT>>> [当前画布项目：未命名项目 1] <<<END_LOOM_HIDDEN_CONTEXT>>>",
        },
      ],
    });

    // Add a photorealistic poster sharing usage="海报·品牌" with the East Asian graphic posters
    fx.assetStore.create(
      {
        name: "舞台写实歌手海报",
        kind: "image",
        style: "摄影写实",
        usage: "海报·品牌",
        tags: ["舞台摄影"],
        description: "一位四五十岁的中年大叔在舞台上抱着吉他唱歌",
      },
      { bytes: PNG_1X1, filename: "singer.png", mime: "image/png" },
    );

    const res = await fx.app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: true, includeRules: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      createdBoards: number;
      createdRules: number;
      overview: {
        visualBoards: Array<{ scene: string; summary: string }>;
        styleRules: Array<{
          type: string;
          text: string;
          evidence?: { quote?: string | null } | null;
        }>;
      };
    };

    // System prompts & one-off task prompt MUST NOT become rules; ONLY real-user-1 should!
    expect(body.createdRules).toBe(1);
    expect(body.overview.styleRules[0]?.text).toContain("直接先说结论");
    expect(body.overview.styleRules[0]?.evidence?.quote).not.toContain("DESIGNPOD_HIDDEN_CONTEXT");

    // East Asian Graphic Posters MUST stay separate from photorealistic singer and never steal singer's subject text!
    const easternBoard = body.overview.visualBoards.find((b) => b.scene.includes("国风·东方"));
    expect(easternBoard).toBeDefined();
    expect(easternBoard?.summary).not.toContain("中年大叔");
    expect(easternBoard?.summary).not.toContain("摄影写实");
  });

  it("extracts real skill_read counts and dominant export format from bot toolHistory, closes into prompts, respects mute, and captures implicit inspiration/style preferences", async () => {
    const botToolMessages = [
      {
        createdAt: new Date(),
        toolHistory: JSON.stringify({
          steps: [
            {
              tool: "skill_read",
              calls: [
                { arguments: JSON.stringify({ name: "Loom Web Design" }) },
                { arguments: JSON.stringify({ name: "Loom Web Design" }) },
                { arguments: JSON.stringify({ name: "Loom Media" }) },
              ],
            },
            {
              tool: "loom_media",
              calls: [
                { arguments: JSON.stringify({ kind: "image", prompt: "a" }) },
                { arguments: JSON.stringify({ kind: "image", prompt: "b" }) },
                { arguments: JSON.stringify({ kind: "image", prompt: "c" }) },
              ],
            },
          ],
        }),
      },
      {
        createdAt: new Date(Date.now() - 10_000),
        toolHistory: JSON.stringify({
          steps: [
            {
              tool: "skill_read",
              calls: [
                { arguments: JSON.stringify({ name: "Loom Media" }) },
                { arguments: JSON.stringify({ name: "Loom UI Craft" }) },
              ],
            },
            {
              tool: "loom_webpage",
              calls: [
                {
                  arguments: JSON.stringify({
                    action: "generate",
                    outputPath: "outputs/pages/a.html",
                  }),
                },
              ],
            },
          ],
        }),
      },
    ];

    const extracted = extractBotToolHistorySignals(botToolMessages);
    expect(extracted.skills.get("Loom Web Design")?.count).toBe(2);
    expect(extracted.skills.get("Loom Media")?.count).toBe(2);
    expect(extracted.skills.get("Loom UI Craft")?.count).toBe(1);
    expect(extracted.inferredExportFormat).toBe("PNG");

    const dataDir = mkdtempSync(join(tmpdir(), "loom-habits-tools-"));
    const engineDataRoot = join(dataDir, "loom-engine");
    const assetStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", ACTOR.spaceId),
    );
    cleanups.push(() => {
      assetStore.close();
      rmSync(dataDir, { recursive: true, force: true });
    });

    const userMessages = [
      {
        id: "u-insp-1",
        blocks: [
          {
            kind: "text",
            text: "参考灵感「写实厚涂风格，伦勃朗三角光，老照片柔焦滤镜」（来源：即梦），帮我做同款风格创作",
          },
        ],
        createdAt: new Date(),
      },
      {
        id: "u-web-1",
        blocks: [{ kind: "text", text: "帮我生成一个讲柯基历史的网页，要精致一些，精品一些。" }],
        createdAt: new Date(Date.now() - 2_000),
      },
      {
        id: "u-hello",
        blocks: [{ kind: "text", text: "你好" }],
        createdAt: new Date(Date.now() - 5_000),
      },
    ];

    const mockPrisma = {
      agentSkill: {
        findMany: async () => [{ id: "sk-u", name: "web-landing", updatedAt: new Date() }],
      },
      thread: { findFirst: async () => ({ id: "t-1" }) },
      message: {
        findMany: async (args: { where?: { role?: string } }) =>
          args.where?.role === "bot" ? botToolMessages : userMessages,
      },
    };

    const app = new Hono();
    mountLoomBotHabitsRoutes(app, {
      engineDataRoot,
      requireActor: async () => ACTOR,
      getPersonalAssetStore: () => assetStore,
      getDisabledSkillsForBot: () => [],
      prisma: mockPrisma as never,
    });

    // GET habits immediately surfaces real toolHistory skills + inferred PNG export format
    const getRes = await app.request("/api/loom/bots/chief/habits");
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      overview: {
        toolbox: {
          skills: Array<{ id: string; useCount: number }>;
          defaults: { exportFormat: string | null };
        };
      };
    };
    expect(getBody.overview.toolbox.skills.map((s) => s.id)).toEqual(
      expect.arrayContaining(["Loom Web Design", "Loom Media", "Loom UI Craft", "web-landing"]),
    );
    expect(getBody.overview.toolbox.defaults.exportFormat).toBe("PNG");

    // Prompt injection includes observed frequent skills (>=2x), while unconfirmed observed export format stays OUT of runtime prompts until user approves a visible rule
    const promptWithObserved = readConfirmedLoomBotHabitsPrompt(dataDir, ACTOR.spaceId, "chief");
    expect(promptWithObserved).toContain("Loom Web Design");
    expect(promptWithObserved).toContain("Loom Media");
    expect(promptWithObserved).not.toContain("常用导出 PNG");
    expect(readConfirmedLoomBotHabitDefaults(dataDir, ACTOR.spaceId, "chief")).toEqual({
      imageRatio: null,
      exportFormat: null,
    });

    // Muting Loom Media removes it from prompt immediately
    await app.request("/api/loom/bots/chief/habits/toolbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "skill",
        id: "Loom Media",
        label: "Loom Media",
        action: "mute",
      }),
    });
    expect(readConfirmedLoomBotHabitsPrompt(dataDir, ACTOR.spaceId, "chief")).not.toContain(
      "Loom Media",
    );

    // Synthesize captures implicit inspiration & webpage quality preferences strictly as PENDING
    const synthRes = await app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: false, includeRules: true }),
    });
    expect(synthRes.status).toBe(200);
    const synthBody = (await synthRes.json()) as {
      createdRules: number;
      overview: { styleRules: Array<{ type: string; status: string; text: string }> };
    };
    expect(synthBody.createdRules).toBe(2);
    expect(synthBody.overview.styleRules.every((r) => r.status === "pending")).toBe(true);
    expect(
      synthBody.overview.styleRules.some((r) => r.type === "image" && r.text.includes("写实厚涂")),
    ).toBe(true);
    expect(
      synthBody.overview.styleRules.some(
        (r) => r.type === "webpage" && r.text.includes("精致精品"),
      ),
    ).toBe(true);
  });

  it("isolates bot-scoped assets, persists autoSummarize, resolves conflicting rules via replace, and exposes flexible taste profile", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-habits-bot-scope-"));
    const engineDataRoot = join(dataDir, "loom-engine");
    const assetStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", ACTOR.spaceId),
    );
    cleanups.push(() => {
      assetStore.close();
      rmSync(dataDir, { recursive: true, force: true });
    });

    // Asset owned strictly by bot-alpha (must NEVER bleed into bot-beta!)
    const alphaAsset = assetStore.create(
      {
        name: "Alpha Cyber Poster",
        kind: "image",
        style: "赛博霓虹",
        description: "暗黑高饱和赛博朋克霓虹海报",
        source: { projectId: `${ACTOR.spaceId}::bot-alpha` },
      },
      { bytes: PNG_1X1, filename: "alpha.png", mime: "image/png" },
    );
    assetStore.patch(alphaAsset.id, { favorite: true, rating: 5 });

    // Asset owned strictly by bot-beta
    const betaAsset = assetStore.create(
      {
        name: "Beta Minimal Landing",
        kind: "webpage",
        style: "浅色极细线极简",
        description: "浅雾灰白底、高留白、1px 极细线极简产品官网",
        source: { projectId: `${ACTOR.spaceId}::bot-beta` },
      },
      {
        bytes: Buffer.from("<html><body><h1>Minimal</h1></body></html>"),
        filename: "beta.html",
        mime: "text/html",
      },
    );
    assetStore.patch(betaAsset.id, { favorite: true, rating: 5 });

    let capturedVisualPrompt = "";
    const app = new Hono();
    mountLoomBotHabitsRoutes(app, {
      engineDataRoot,
      requireActor: async () => ACTOR,
      getPersonalAssetStore: () => assetStore,
      getDisabledSkillsForBot: () => [],
      getCanvasDesignSystemsForBot: async () => [{ id: "ds_mist", title: "浅雾黑曜石", count: 3 }],
      runPrompt: async (_scope, prompt, imagePaths) => {
        if (prompt.includes('"boards"')) {
          capturedVisualPrompt = prompt;
          // Because betaAsset already has L1 summary, zero images should be re-sent!
          expect(imagePaths).toBeUndefined();
          return JSON.stringify({
            boards: [
              {
                scene: "浅色极简官网风",
                summary: "浅暖灰白底、高留白、1px 极细线卡片",
                avoid: "避免荧光霓虹色",
                anchorAssetIds: [betaAsset.id],
                evidenceSummary: "来自 1 份收藏网页与画布绑定",
              },
            ],
          });
        }
        const existingMatch = prompt.match(/id=(sr_[a-zA-Z0-9_-]+)/);
        return JSON.stringify({
          rules: [
            {
              type: "image",
              scene: "画幅与构图",
              text: "常规配图优先 3:4 竖版，主体四周保留安全留白",
              replacesRuleId: existingMatch?.[1] ?? null,
              sourceSummary: "近 6 次生成均为 3:4",
            },
          ],
        });
      },
    });

    // 1. Toggle autoSummarize OFF and verify persistence
    const setRes = await app.request("/api/loom/bots/bot-beta/habits/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoSummarize: false }),
    });
    expect(setRes.status).toBe(200);
    expect(
      ((await setRes.json()) as { overview: { autoSummarize: boolean } }).overview.autoSummarize,
    ).toBe(false);

    // 2. Seed an existing confirmed 16:9 image rule on bot-beta
    const seedRes = await app.request("/api/loom/bots/bot-beta/habits/style-rules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "image",
        scene: "画幅习惯",
        text: "默认使用 16:9 横版构图",
      }),
    });
    expect(seedRes.status).toBe(200);
    const oldRuleId = (
      (await seedRes.json()) as { overview: { styleRules: Array<{ id: string }> } }
    ).overview.styleRules[0]!.id;

    // 3. Synthesize on bot-beta -> MUST NOT contain alphaAsset, MUST surface conflict replacesRuleId
    const synthRes = await app.request("/api/loom/bots/bot-beta/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: true, includeRules: true }),
    });
    expect(synthRes.status).toBe(200);
    expect(capturedVisualPrompt).toContain(betaAsset.id);
    expect(capturedVisualPrompt).not.toContain(alphaAsset.id);

    const synthJson = (await synthRes.json()) as {
      overview: {
        visualBoards: Array<{ id: string; status: string }>;
        styleRules: Array<{
          id: string;
          status: string;
          text: string;
          replacesRuleId?: string | null;
          replacesText?: string | null;
        }>;
      };
    };
    const pendingConflict = synthJson.overview.styleRules.find((r) => r.status === "pending")!;
    expect(pendingConflict.replacesRuleId).toBe(oldRuleId);
    expect(pendingConflict.replacesText).toContain("16:9");

    // 4. Approve visual board and REPLACE old rule with new 3:4 rule
    await app.request(
      `/api/loom/bots/bot-beta/habits/visual-boards/${synthJson.overview.visualBoards[0]!.id}/decision`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      },
    );
    const replaceRes = await app.request(
      `/api/loom/bots/bot-beta/habits/style-rules/${pendingConflict.id}/decision`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "replace" }),
      },
    );
    expect(replaceRes.status).toBe(200);
    const afterReplace = (await replaceRes.json()) as {
      overview: { styleRules: Array<{ id: string; status: string; text: string }> };
    };
    expect(afterReplace.overview.styleRules.some((r) => r.id === oldRuleId)).toBe(false);
    expect(afterReplace.overview.styleRules).toHaveLength(1);

    // 5. Verify flexible ratio extraction & soft taste profile for downstream generation & search
    const defaults = readConfirmedLoomBotHabitDefaults(dataDir, ACTOR.spaceId, "bot-beta");
    expect(defaults.imageRatio).toBe("3:4");

    const taste = readConfirmedLoomBotTasteProfile(dataDir, ACTOR.spaceId, "bot-beta");
    expect(taste).not.toBeNull();
    expect(taste!.overallStyleTerms.some((term) => term.includes("极简"))).toBe(true);
    expect(taste!.avoidTerms.some((term) => term.includes("荧光霓虹色"))).toBe(true);

    // 6. Soft preference boost in asset recall: ranks preferred aesthetic higher without hard-filtering others
    const recall = await searchPersonalAssetsWithGraph(assetStore.list(), {
      query: "",
      preferenceTerms: taste!.overallStyleTerms,
      avoidTerms: taste!.avoidTerms,
      limit: 5,
    });
    expect(recall.hits.length).toBeGreaterThanOrEqual(2);
    expect(recall.hits[0]!.assetId).toBe(betaAsset.id);
    expect(recall.hits.some((h) => h.assetId === alphaAsset.id)).toBe(true);
  });

  it("includes direct canvas card conversations (image, webpage, and slides cards) in per-bot habit synthesis", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-habits-card-chat-"));
    const engineDataRoot = join(dataDir, "loom-engine");
    const assetStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", ACTOR.spaceId),
    );
    cleanups.push(() => {
      assetStore.close();
      rmSync(dataDir, { recursive: true, force: true });
    });

    // Persist a direct webpage card job on bot-card-a and an unrelated one on bot-card-b
    const artifactApp = new Hono();
    mountLoomCanvasArtifactJobRoutes(artifactApp, {
      dataDir,
      sessionActor: async () => ACTOR,
      runPersonalAssetPrompt: async () => "<!doctype html><html><body><h1>OK</h1></body></html>",
    });
    const webCardRes = await artifactApp.request(
      "/api/loom/agents/bot-card-a/canvas/generate-artifact/jobs",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "卡片改版要求：首屏只留一个核心行动按钮，卡片保持充足留白",
          format: "html",
          outputPath: "outputs/pages/card-a.html",
        }),
      },
    );
    expect(webCardRes.status).toBe(202);
    const otherBotCardRes = await artifactApp.request(
      "/api/loom/agents/bot-card-b/canvas/generate-artifact/jobs",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "另一个助手的赛博霓虹页",
          format: "html",
          outputPath: "outputs/pages/card-b.html",
        }),
      },
    );
    expect(otherBotCardRes.status).toBe(202);

    const scopedPrompts = listRecentCanvasArtifactPrompts(
      engineDataRoot,
      ACTOR.spaceId,
      "bot-card-a",
    );
    expect(scopedPrompts).toHaveLength(1);
    expect(scopedPrompts[0]!.prompt).toContain("首屏只留一个核心行动按钮");

    let capturedRulesPrompt = "";
    const habitsApp = new Hono();
    mountLoomBotHabitsRoutes(habitsApp, {
      engineDataRoot,
      requireActor: async () => ACTOR,
      getPersonalAssetStore: () => assetStore,
      getDisabledSkillsForBot: () => [],
      getRecentMediaTasksForBot: async () => [
        {
          id: "img-task-1",
          surface: "image",
          aspect: "3:4",
          prompt: "小红书封面保持极简浅色留白，不要堆砌文字",
          createdAt: Date.now() - 1_000,
        },
        {
          id: "img-task-2",
          surface: "image",
          aspect: "3:4",
          prompt: "竖版主图同样用柔和自然光与干净背景",
          createdAt: Date.now(),
        },
      ],
      getRecentCanvasArtifactPromptsForBot: async (spaceId, botId) =>
        listRecentCanvasArtifactPrompts(engineDataRoot, spaceId, botId),
      runPrompt: async (_scope, prompt) => {
        capturedRulesPrompt = prompt;
        return JSON.stringify({
          rules: [
            {
              type: "webpage",
              scene: "网页卡片",
              text: "首屏只保留一个核心行动按钮，卡片保持充足留白",
              messageId: `card-artifact:${scopedPrompts[0]!.id}`,
              quote: "首屏只留一个核心行动按钮，卡片保持充足留白",
            },
          ],
        });
      },
    });

    const synthRes = await habitsApp.request("/api/loom/bots/bot-card-a/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: false, includeRules: true }),
    });
    expect(synthRes.status).toBe(200);
    // Both direct image-card prompts/ratios AND webpage-card prompts reach the rules synthesizer
    expect(capturedRulesPrompt).toContain("[图片卡片] 小红书封面保持极简浅色留白");
    expect(capturedRulesPrompt).toContain("[网页卡片] 卡片改版要求：首屏只留一个核心行动按钮");
    expect(capturedRulesPrompt).not.toContain("另一个助手的赛博霓虹页");
    expect(capturedRulesPrompt).toContain("3:4");

    const synthBody = (await synthRes.json()) as {
      createdRules: number;
      overview: { styleRules: Array<{ type: string; text: string; status: string }> };
    };
    expect(synthBody.createdRules).toBeGreaterThanOrEqual(1);
    expect(
      synthBody.overview.styleRules.some(
        (r) => r.type === "webpage" && r.status === "pending" && r.text.includes("核心行动按钮"),
      ),
    ).toBe(true);
  });
});
