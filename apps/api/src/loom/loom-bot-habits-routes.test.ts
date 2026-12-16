import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
import { readConfirmedLoomBotHabitsPrompt } from "@designpod/studio-engine/bot-habits";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { mountLoomBotHabitsRoutes } from "./loom-bot-habits-routes.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function createAppFixture() {
  const dataDir = mkdtempSync(join(tmpdir(), "loom-new-habits-"));
  const engineDataRoot = join(dataDir, "loom-engine");
  const assetStore = new LoomPersonalAssetStore(join(engineDataRoot, "personal-assets", "space-1"));

  const img1 = assetStore.create(
    {
      name: "暖纸插画封面 01",
      kind: "image",
      style: "纸感插画",
      usage: "封面插画",
      tags: ["低饱和", "留白"],
      description: "暖纸质感左侧留白",
    },
    { bytes: PNG_1X1, filename: "cover1.png", mime: "image/png" },
  );
  assetStore.patch(img1.id, { favorite: true, rating: 5 });

  const img2 = assetStore.create(
    {
      name: "暖纸插画封面 02",
      kind: "image",
      style: "纸感插画",
      usage: "封面插画",
      tags: ["低饱和", "手绘"],
      description: "温和笔触",
    },
    { bytes: PNG_1X1, filename: "cover2.png", mime: "image/png" },
  );

  const actor: Actor = {
    userId: "user-1",
    spaceId: "space-1",
    email: "owner@example.com",
    isDeploymentOwner: true,
  };

  const app = new Hono();
  mountLoomBotHabitsRoutes(app, {
    engineDataRoot,
    requireActor: async () => actor,
    getPersonalAssetStore: () => assetStore,
    getDisabledSkillsForBot: () => [],
  });

  cleanups.push(() => {
    assetStore.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  return { app, dataDir, img1, img2 };
}

describe("Loom Bot Creative Habits routes (/api/loom/bots/:botId/habits)", () => {
  it("synthesizes certified images into pending visual boards, blocks pending prompt injection, and injects after approval", async () => {
    const { app, dataDir, img1 } = createAppFixture();

    const getRes = await app.request("/api/loom/bots/chief/habits");
    expect(getRes.status).toBe(200);
    const initial = (await getRes.json()) as {
      ok: boolean;
      overview: { summary: { certifiedImageCount: number; previewThumbnails: string[] } };
    };
    expect(initial.ok).toBe(true);
    expect(initial.overview.summary.certifiedImageCount).toBe(2);
    expect(initial.overview.summary.previewThumbnails).toHaveLength(2);

    // Synthesize -> creates pending visual board
    const synthRes = await app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: true, includeRules: true }),
    });
    expect(synthRes.status).toBe(200);
    const synth = (await synthRes.json()) as {
      createdBoards: number;
      overview: { visualBoards: Array<{ id: string; scene: string; status: string }> };
    };
    expect(synth.createdBoards).toBe(1);
    const pendingBoard = synth.overview.visualBoards[0]!;
    expect(pendingBoard.status).toBe("pending");
    expect(pendingBoard.scene).toBe("封面插画 · 纸感插画");

    // Pending visual board must never enter prompts before approval
    const promptBeforeApproval = readConfirmedLoomBotHabitsPrompt(dataDir, "space-1", "chief");
    expect(promptBeforeApproval).not.toContain("封面插画");
    expect(promptBeforeApproval).not.toContain(img1.id);

    // Approve board + add manual slides rule + pin skill
    const approveRes = await app.request(
      `/api/loom/bots/chief/habits/visual-boards/${pendingBoard.id}/decision`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      },
    );
    expect(approveRes.status).toBe(200);

    const ruleRes = await app.request("/api/loom/bots/chief/habits/style-rules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "slides",
        scene: "内部汇报",
        text: "结论直接写主标题，每页不超过 3 个要点",
      }),
    });
    expect(ruleRes.status).toBe(200);

    const imageRuleRes = await app.request("/api/loom/bots/chief/habits/style-rules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "image",
        scene: "画幅习惯",
        text: "头图配图默认使用 16:9 横版比例",
      }),
    });
    expect(imageRuleRes.status).toBe(200);

    const toolboxRes = await app.request("/api/loom/bots/chief/habits/toolbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "skill",
        id: "poster-craft",
        label: "海报设计",
        action: "pin",
      }),
    });
    expect(toolboxRes.status).toBe(200);

    // Prompt injection now includes confirmed board, anchor asset ID, manual rules, and pinned tool
    const prompt = readConfirmedLoomBotHabitsPrompt(dataDir, "space-1", "chief");
    expect(prompt).toContain("当前助手创作习惯（已确认）");
    expect(prompt).toContain("封面插画");
    expect(prompt).toContain(img1.id);
    expect(prompt).toContain("每页不超过 3 个要点");
    expect(prompt).toContain("海报设计");
    expect(prompt).toContain("16:9");
  });

  it("protects manual visual boards and does not resurrect deleted boards on re-synthesis", async () => {
    const { app, img1 } = createAppFixture();

    const addRes = await app.request("/api/loom/bots/chief/habits/visual-boards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scene: "封面插画",
        summary: "手工定制的暖纸风规则",
        avoid: "避免霓虹色",
        anchorAssetIds: [img1.id],
      }),
    });
    expect(addRes.status).toBe(200);

    // Re-synthesize must skip manual scene "封面插画"
    const synth1 = (await (
      await app.request("/api/loom/bots/chief/habits/synthesize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ includeVisual: true }),
      })
    ).json()) as { createdBoards: number };
    expect(synth1.createdBoards).toBe(0);

    // Delete the manual board -> adds deprecation fingerprint; re-synthesizing must not resurrect it
    const listAfterManual = (await (await app.request("/api/loom/bots/chief/habits")).json()) as {
      overview: { visualBoards: Array<{ id: string }> };
    };
    const boardId = listAfterManual.overview.visualBoards[0]!.id;
    const delRes = await app.request(`/api/loom/bots/chief/habits/visual-boards/${boardId}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);

    const synthAfterDelete = (await (
      await app.request("/api/loom/bots/chief/habits/synthesize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ includeVisual: true }),
      })
    ).json()) as { createdBoards: number };
    expect(synthAfterDelete.createdBoards).toBe(0);
  });

  it("extracts pending style rules from repeated user correction messages without resurrecting ignored ones", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-new-habits-msg-"));
    const engineDataRoot = join(dataDir, "loom-engine");
    const assetStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", "space-1"),
    );
    cleanups.push(() => {
      assetStore.close();
      rmSync(dataDir, { recursive: true, force: true });
    });

    const mockPrisma = {
      agentSkill: {
        findMany: async () => [{ id: "sk-1", name: "slides-deck", updatedAt: new Date() }],
      },
      thread: {
        findFirst: async () => ({ id: "thread-chief" }),
      },
      message: {
        findMany: async () => [
          {
            id: "m-1",
            blocks: [{ kind: "text", text: "以后做 PPT 别用太满的字，每页不超过 3 个要点" }],
            createdAt: new Date(Date.now() - 10_000),
          },
          {
            id: "m-2",
            blocks: [{ kind: "text", text: "记住了，海报不要用高饱和荧光紫背景" }],
            createdAt: new Date(Date.now() - 5_000),
          },
        ],
      },
    };

    const app = new Hono();
    mountLoomBotHabitsRoutes(app, {
      engineDataRoot,
      requireActor: async () =>
        ({
          userId: "user-1",
          spaceId: "space-1",
          email: "owner@example.com",
          isDeploymentOwner: true,
        }) satisfies Actor,
      getPersonalAssetStore: () => assetStore,
      getDisabledSkillsForBot: () => [],
      prisma: mockPrisma as never,
    });

    const synthRes = await app.request("/api/loom/bots/chief/habits/synthesize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeVisual: false, includeRules: true }),
    });
    expect(synthRes.status).toBe(200);
    const synthBody = (await synthRes.json()) as {
      createdRules: number;
      overview: {
        styleRules: Array<{
          id: string;
          type: string;
          status: string;
          text: string;
          evidence?: { quote: string } | null;
        }>;
      };
    };
    expect(synthBody.createdRules).toBeGreaterThanOrEqual(1);
    const slidesRule = synthBody.overview.styleRules.find((r) => r.type === "slides");
    expect(slidesRule).toBeDefined();
    expect(slidesRule?.status).toBe("pending");
    expect(slidesRule?.evidence?.quote).toContain("PPT");

    // Ignore this pending rule -> must not come back on next synthesize
    const ignoreRes = await app.request(
      `/api/loom/bots/chief/habits/style-rules/${slidesRule!.id}/decision`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "ignore" }),
      },
    );
    expect(ignoreRes.status).toBe(200);

    const synthAgain = (await (
      await app.request("/api/loom/bots/chief/habits/synthesize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ includeVisual: false, includeRules: true }),
      })
    ).json()) as { createdRules: number };
    expect(synthAgain.createdRules).toBe(0);
  });
});
