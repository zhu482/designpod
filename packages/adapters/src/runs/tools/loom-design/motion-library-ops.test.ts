import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunContext } from "../../assembly/run-context.js";
import type { ToolCall } from "../run-tool-gate.js";
import { loomToolHandlers } from "../run-tools-loom.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-motion-tool-"));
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
      // ignore temp cleanup errors
    }
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-motion" },
    bot: { id: "bot-motion" },
    thread: { groupId: null },
    runModel: { provider: "openai", id: "gpt-4o-mini", apiKey: "test-key" },
  } as unknown as RunContext;
}

async function runInspirationTool(ctx: RunContext, args: Record<string, unknown>) {
  let output: unknown;
  const call: ToolCall = {
    name: "loom_inspiration",
    args,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers.loom_inspiration!(ctx, call);
  return output as Record<string, unknown>;
}

describe("loom_inspiration motion library actions", () => {
  it("runs get_schema -> get_motion_facets -> search_motion -> lossless get_motion end to end", async () => {
    const ctx = fakeContext(makeDataDir());

    const schema = await runInspirationTool(ctx, { action: "get_schema" });
    expect(schema.ok).toBe(true);
    expect((schema.motion as { total: number }).total).toBeGreaterThanOrEqual(7);
    const channels = schema.channels as Array<{ id: string; total: number }>;
    expect(channels.some((ch) => ch.id === "motion" && ch.total >= 7)).toBe(true);

    const facets = await runInspirationTool(ctx, { action: "get_motion_facets" });
    expect(facets.ok).toBe(true);
    expect(facets.total).toBeGreaterThanOrEqual(7);

    // Stage 1: compact metadata search with hard available_assets gate
    const searchSlides = await runInspirationTool(ctx, {
      action: "search_motion",
      medium: "slides",
      available_assets: ["data-series"],
      q: "数据柱状图递增",
    });
    expect(searchSlides.ok).toBe(true);
    const items = searchSlides.items as Array<{
      id: string;
      templateHtml?: string;
      supports_progress_t: boolean;
    }>;
    expect(items[0]?.id).toBe("mb-staggered-metric-bars");
    expect(items[0]?.supports_progress_t).toBe(true);
    // Compact stage must NEVER inline templateHtml
    expect(items[0]?.templateHtml).toBeUndefined();

    // Stage 1b: 6-axis filtered web / app / video tool queries
    const searchWebMorph = await runInspirationTool(ctx, {
      action: "search_motion",
      medium: "web",
      driver: "click",
      placement: "card",
      intent: "morph",
      q: "卡片原地变形展开",
    });
    expect(searchWebMorph.ok).toBe(true);
    expect((searchWebMorph.items as Array<{ id: string }>)[0]?.id).toBe("mb-morphing-card-dialog");

    const searchVideoFlip = await runInspirationTool(ctx, {
      action: "search_motion",
      medium: "video",
      supports_progress_t: true,
      intent: "callout",
      q: "功能卡 3D 翻面揭结论",
    });
    expect(searchVideoFlip.ok).toBe(true);
    expect((searchVideoFlip.items as Array<{ id: string }>)[0]?.id).toBe("mb-card-flip-3d-reveal");

    // Stage 2: lossless verbatim source retrieval with React adapter hint
    const detailReact = await runInspirationTool(ctx, {
      action: "get_motion",
      item_id: "mb-card-flip-3d-reveal",
      target: "react",
    });
    expect(detailReact.ok).toBe(true);
    expect(detailReact.requestedTarget).toBe("react");
    expect(typeof detailReact.adapterHint).toBe("string");
    expect(detailReact.templateHtml as string).toContain("setProgress");

    // Stage 2: lossless verbatim source retrieval
    const detail = await runInspirationTool(ctx, {
      action: "get_motion",
      item_id: "mb-staggered-metric-bars",
    });
    expect(detail.ok).toBe(true);
    expect(detail.id).toBe("mb-staggered-metric-bars");
    expect(typeof detail.templateHtml).toBe("string");
    expect(detail.templateHtml as string).toContain("setProgress");
    expect(detail.templateHtml as string).toContain("prefers-reduced-motion");
    expect(typeof detail.integrationContract).toBe("string");

    // Missing or invalid IDs fail cleanly without leaking paths
    const missing = await runInspirationTool(ctx, {
      action: "get_motion",
      item_id: "../etc/passwd",
    });
    expect(missing.error).toContain("not found");
  });
});
