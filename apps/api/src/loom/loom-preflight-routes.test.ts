import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateWebpagePreflight } from "@designpod/adapters/loom-artifact-engine";
import type { Actor } from "@designpod/contracts";
import {
  OPENUI_ALLOWED_COMPONENTS,
  parseDesignPreflightPayload,
  parseOpenUiStream,
} from "@designpod/core/openui";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { mountLoomPreflightRoutes } from "./loom-preflight-routes.js";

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

const TEST_ACTOR: Actor = {
  userId: "user-test-1",
  spaceId: "space-test-1",
  email: "tester@example.com",
  isDeploymentOwner: false,
};

function pct(sorted: readonly number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

describe("loom-preflight HTTP routes & stress matrix", () => {
  it("enforces authentication and evaluates open-text vs bypass scenarios end-to-end", async () => {
    const engineDataRoot = makeTempDir("dp-api-preflight-");
    const canvasStore = new LoomCanvasStore(join(engineDataRoot, "canvas"));
    let authed: Actor | null = null;

    const app = new Hono();
    mountLoomPreflightRoutes(app, {
      engineDataRoot,
      canvasStore,
      requireActor: async () => authed,
    });

    const unauth = await app.request("/api/loom/agents/bot-1/preflight/webpage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Build a coffee brand homepage" }),
    });
    expect(unauth.status).toBe(401);

    authed = TEST_ACTOR;
    const openText = await app.request("/api/loom/agents/bot-1/preflight/webpage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "帮我做一个精品咖啡品牌的官网首页" }),
    });
    expect(openText.status).toBe(200);
    const openJson = (await openText.json()) as {
      ok: boolean;
      shouldPreflight: boolean;
      latencyMs: number;
      openuiSource?: string;
      payload?: { directions: unknown[] };
    };
    expect(openJson.ok).toBe(true);
    expect(openJson.shouldPreflight).toBe(true);
    expect(openJson.latencyMs).toBeLessThan(150);
    expect(openJson.openuiSource).toContain("root = PreflightCard");
    expect(openJson.payload?.directions.length).toBeGreaterThanOrEqual(1);

    const editRes = await app.request("/api/loom/agents/bot-1/preflight/webpage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "把首屏按钮颜色改成黑色",
        hasExistingHtml: true,
        editMode: "patch",
      }),
    });
    expect(editRes.status).toBe(200);
    const editJson = (await editRes.json()) as {
      ok: boolean;
      shouldPreflight: boolean;
      reason: string;
    };
    expect(editJson.ok).toBe(true);
    expect(editJson.shouldPreflight).toBe(false);
    expect(editJson.reason).toBe("edit-existing");
  });

  it("passes 24-scenario boundary matrix, adversarial DSL stress, 200-asset scale, and 100 concurrent HTTP requests", async () => {
    const engineDataRoot = makeTempDir("dp-api-stress-");
    const dsStore = new LoomDesignSystemStore(
      join(engineDataRoot, "design-systems", "space-test-1"),
    );
    const paStore = new LoomPersonalAssetStore(
      join(engineDataRoot, "personal-assets", "space-test-1"),
    );
    const canvasStore = new LoomCanvasStore(join(engineDataRoot, "canvas"));

    // Seed 200 personal assets (mix of logos, product shots, text docs)
    for (let i = 0; i < 200; i++) {
      paStore.create({
        kind: i % 10 === 0 ? "text" : "image",
        name:
          i === 0
            ? "Acme Brand Logo"
            : i === 1
              ? "Coffee Roaster Hero Shot"
              : `Asset Item ${i} ${i % 7 === 0 ? "saas dashboard" : "misc"}`,
        description: `Seeded asset ${i}`,
        tags: i === 0 ? ["logo", "brand"] : i === 1 ? ["coffee", "product"] : [`tag-${i % 15}`],
        mimeType: i % 10 === 0 ? "text/plain" : "image/png",
        sizeBytes: 1024 + i,
      });
    }

    // Group A: 12 Open-Text Creation Scenarios
    const openTextCases = [
      {
        label: "咖啡官网",
        prompt: "帮我做一个精品咖啡品牌的官网首页",
        vp: "desktop",
        tone: "light",
      },
      { label: "SaaS协作站", prompt: "做一个 AI 研发协作平台官网首页", vp: "desktop" },
      {
        label: "硬件发布会",
        prompt: "设计一个智能眼镜新品发布会落地页，突出工业质感",
        vp: "desktop",
      },
      { label: "建筑作品集", prompt: "做一个独立建筑设计工作室的作品集网站", vp: "desktop" },
      { label: "手机记账App", prompt: "设计一个极简手机端记账 App 首页", vp: "mobile" },
      { label: "iOS健康App", prompt: "帮我画一个 iOS 睡眠监测手机 App 界面", vp: "mobile" },
      {
        label: "医疗诊所站",
        prompt: "做一个口腔诊所的预约与介绍官网",
        vp: "desktop",
        tone: "light",
      },
      { label: "高端护肤站", prompt: "做一个植物护肤品牌的主打新品着陆页", vp: "desktop" },
      { label: "B端订单后台", prompt: "设计一个电商订单履约管理后台页面", vp: "desktop" },
      { label: "实时监控大屏", prompt: "做一个集群算力实时监控仪表盘", vp: "desktop" },
      {
        label: "英文Portfolio",
        prompt: "Build a minimalist industrial design studio portfolio website",
        vp: "desktop",
      },
      { label: "极短4字需求", prompt: "做个官网", vp: "desktop" },
    ] as const;

    for (const tc of openTextCases) {
      const r = evaluateWebpagePreflight({
        prompt: tc.prompt,
        title: tc.label,
        agentId: "bot-1",
        projectId: "proj-1",
        outputPath: "outputs/pages/test.html",
        dsStore,
        personalAssetStore: paStore,
      });
      expect(r.shouldPreflight, `${tc.label} should trigger preflight`).toBe(true);
      if (!r.shouldPreflight) continue;
      expect(r.payload.defaultViewport, `${tc.label} viewport`).toBe(tc.vp);
      if ("tone" in tc && tc.tone) {
        expect(r.payload.defaultTone, `${tc.label} tone`).toBe(tc.tone);
      }
      expect(r.payload.directions.length).toBeGreaterThanOrEqual(1);
      expect(r.payload.directions.length).toBeLessThanOrEqual(3);
      expect(parseDesignPreflightPayload(r.payload)).not.toBeNull();
      const parsed = parseOpenUiStream(r.openuiSource, {
        allowedComponents: OPENUI_ALLOWED_COMPONENTS,
      });
      expect(parsed.root?.name).toBe("PreflightCard");
      expect(parsed.diagnostics).toEqual([]);
    }

    // Group B: 12 Must-Bypass Anti-Nagging Scenarios (0% false positives)
    const bypassCases: Array<{ label: string; prompt?: string; extra?: Record<string, unknown> }> =
      [
        { label: "改已有网页", extra: { hasExistingHtml: true } },
        { label: "Patch局部改", extra: { editMode: "patch" } },
        { label: "Surgical手术改", extra: { editMode: "surgical" } },
        { label: "已选设计规范", extra: { hasExplicitDesignSystem: true } },
        { label: "续做子页继承规范", extra: { hasInheritedCanvasDesignSystem: true } },
        { label: "用户上传参考图", extra: { hasUserReferenceImages: true } },
        { label: "显式传灵感ID", extra: { hasExplicitInspirationIds: true } },
        { label: "参考URL仿写", prompt: "参考 https://example.com 做一个同风格官网" },
        { label: "中文跳过口癖1", prompt: "做一个咖啡官网，不用问直接出" },
        { label: "中文跳过口癖2", prompt: "别问了你来定，给我出个 SaaS 首页" },
        { label: "英文跳过口癖", prompt: "Create a SaaS landing page, just build it" },
        { label: "习惯开关关闭", extra: { habitsDisablePreflight: true } },
      ];
    for (const tc of bypassCases) {
      const r = evaluateWebpagePreflight({
        prompt: tc.prompt ?? "做一个产品官网首页",
        title: tc.label,
        agentId: "bot-1",
        outputPath: "outputs/pages/test.html",
        dsStore,
        personalAssetStore: paStore,
        ...(tc.extra ?? {}),
      });
      expect(r.shouldPreflight, `${tc.label} must bypass`).toBe(false);
    }

    // Group C: Multi-canvas 5-spec conflict cap + Nasty prompt escaping + Char-by-char streaming + Adversarial DSL
    const fiveIds = dsStore
      .list()
      .assets.slice(0, 5)
      .map((a) => a.id);
    const multi5 = evaluateWebpagePreflight({
      prompt: "做一个新活动页",
      title: "活动页",
      agentId: "bot-1",
      outputPath: "outputs/pages/c.html",
      dsStore,
      canvasState: {
        workbenchBasicNodes: fiveIds.map((id, idx) => ({
          id: `n-${idx}`,
          kind: "design-system",
          designSystemId: id,
        })),
      },
    });
    expect(multi5.shouldPreflight).toBe(true);
    if (multi5.shouldPreflight) {
      expect(multi5.reason).toBe("multi-canvas-spec-conflict");
      expect(multi5.payload.directions).toHaveLength(3);
    }

    const nasty = evaluateWebpagePreflight({
      prompt: `做一个官网 "quoted" \n </script><img src=x onerror=alert(1)> ${"A".repeat(4800)}`,
      title: `Title "with" \\ quotes \n newline`,
      agentId: "bot-1",
      outputPath: "outputs/pages/nasty.html",
      dsStore,
      personalAssetStore: paStore,
    });
    expect(nasty.shouldPreflight).toBe(true);
    if (nasty.shouldPreflight) {
      for (let i = 1; i <= nasty.openuiSource.length; i++) {
        parseOpenUiStream(nasty.openuiSource.slice(0, i), {
          allowedComponents: OPENUI_ALLOWED_COMPONENTS,
        });
      }
    }

    const deep = `root = PreflightCard(${"[".repeat(120)}1${"]".repeat(120)})`;
    const proto = `root = PreflightCard({"__proto__": {"polluted": true}, "constructor": 1})`;
    const cycle = `root = PreflightCard(a)\na = b\nb = a`;
    const huge = Array.from(
      { length: 10_000 },
      (_, i) => `x${i} = DirectionOption("id${i}", "n${i}", "official", false)`,
    ).join("\n");
    expect(
      parseOpenUiStream(deep, { allowedComponents: OPENUI_ALLOWED_COMPONENTS }).diagnostics.length,
    ).toBeGreaterThan(0);
    parseOpenUiStream(proto, { allowedComponents: OPENUI_ALLOWED_COMPONENTS });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(
      parseOpenUiStream(cycle, { allowedComponents: OPENUI_ALLOWED_COMPONENTS }).root,
    ).not.toBeNull();
    expect(
      Object.keys(
        parseOpenUiStream(huge, { allowedComponents: OPENUI_ALLOWED_COMPONENTS }).bindings,
      ).length,
    ).toBeLessThanOrEqual(250);

    // Group D: 500x Warm Engine + Parser Throughput (with 200 personal assets)
    const engineTimes: number[] = [];
    for (let i = 0; i < 500; i++) {
      const tc = openTextCases[i % openTextCases.length]!;
      const t0 = performance.now();
      const res = evaluateWebpagePreflight({
        prompt: `${tc.prompt} #${i}`,
        title: tc.label,
        agentId: "bot-1",
        projectId: "proj-1",
        outputPath: `outputs/pages/p-${i}.html`,
        dsStore,
        personalAssetStore: paStore,
      });
      if (res.shouldPreflight) {
        parseOpenUiStream(res.openuiSource, { allowedComponents: OPENUI_ALLOWED_COMPONENTS });
      }
      engineTimes.push(performance.now() - t0);
    }
    engineTimes.sort((a, b) => a - b);
    expect(pct(engineTimes, 0.99)).toBeLessThan(25);

    // Group E: 100 Concurrent HTTP Requests (valid open-text + bypass + 400 + 401 mix)
    const app = new Hono();
    mountLoomPreflightRoutes(app, {
      engineDataRoot,
      canvasStore,
      requireActor: async (c) => (c.req.header("x-test-auth") === "ok" ? TEST_ACTOR : null),
    });
    const statuses = { 200: 0, 400: 0, 401: 0, other: 0 };
    const httpTimes: number[] = [];
    await Promise.all(
      Array.from({ length: 100 }, async (_, i) => {
        const t0 = performance.now();
        const isUnauth = i % 10 === 0;
        const isBadBody = i % 10 === 1;
        const isBypass = i % 5 === 2;
        const res = await app.request(`/api/loom/agents/bot-${i % 4}/preflight/webpage`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(isUnauth ? {} : { "x-test-auth": "ok" }),
          },
          body: isBadBody
            ? JSON.stringify({ prompt: "" })
            : JSON.stringify({
                prompt: openTextCases[i % openTextCases.length]!.prompt,
                ...(isBypass ? { hasExistingHtml: true, editMode: "patch" } : {}),
              }),
        });
        httpTimes.push(performance.now() - t0);
        if (res.status === 200) statuses[200]++;
        else if (res.status === 400) statuses[400]++;
        else if (res.status === 401) statuses[401]++;
        else statuses.other++;
      }),
    );
    httpTimes.sort((a, b) => a - b);
    expect(statuses).toEqual({ 200: 80, 400: 10, 401: 10, other: 0 });
    expect(pct(httpTimes, 0.99)).toBeLessThan(200);
  });
});
