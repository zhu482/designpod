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

    // Stage 1c: whole-page director cast planning tool call
    const castRes = await runInspirationTool(ctx, {
      action: "plan_motion_cast",
      max_signatures: 1,
      max_choreographed: 2,
      sections: [
        {
          name: "核心对比",
          content_shape: "feature-to-metric-pair",
          narrative_job: "reveal-payoff",
          available_assets: [],
        },
        {
          name: "步骤故事",
          content_shape: "multi-item-cards",
          narrative_job: "unpack-steps",
          available_assets: [],
        },
        {
          name: "价格指标",
          content_shape: "single-kpi-number",
          narrative_job: "elevate-number",
          available_assets: [],
        },
      ],
    });
    expect(castRes.ok).toBe(true);
    const castAssignments = castRes.assignments as Array<{
      section: string;
      decision: string;
      block?: { id: string; energy_role?: string };
    }>;
    expect(castAssignments).toHaveLength(3);
    const assigned = castAssignments.filter((a) => a.decision === "assigned" && Boolean(a.block?.id));
    expect(assigned.length).toBeGreaterThanOrEqual(2);
    const uniqueIds = new Set(assigned.map((a) => a.block?.id));
    expect(uniqueIds.size).toBe(assigned.length);
    expect(
      assigned.filter((a) => a.block?.energy_role === "signature").length,
    ).toBeLessThanOrEqual(1);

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

  it("extracts both CSS motion rules and JS physics without CSS starving <script>", async () => {
    const { compactMotionKernelSource } = await import("./motion-library-ops.js");
    const longStaticCss = Array.from(
      { length: 80 },
      (_, i) => `.static-box-${i} { background: var(--surface); padding: 12px; border-radius: 8px; }`,
    ).join("\n");
    const tpl = `
      <section class="demo"></section>
      <style>
        ${longStaticCss}
        @keyframes slitOpen { from { clip-path: inset(50% 0 50% 0); } to { clip-path: inset(0); } }
        .card { transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1); }
      </style>
      <script>
        function physicsKernel(t) { return 1 - Math.pow(1 - t, 3); }
        window.DesignPodMotion = window.DesignPodMotion || {};
        window.DesignPodMotion["demo"] = () => ({ setProgress: physicsKernel });
      </script>
    `;
    const compacted = compactMotionKernelSource(tpl, 2400);
    expect(compacted).toContain("@keyframes slitOpen");
    expect(compacted).toContain("physicsKernel");
    expect(compacted).not.toContain("window.DesignPodMotion");

    // Explicit @dp-motion-kernel marker is returned verbatim without preview chrome
    const marked = `
      <div class="preview-shell">preview only</div>
      <!-- @dp-motion-kernel -->
      <style>.slit { clip-path: inset(50% 0 50% 0); transition: clip-path 600ms cubic-bezier(.22,1,.36,1); }</style>
      <!-- /@dp-motion-kernel -->
    `;
    const exact = compactMotionKernelSource(marked, 2400);
    expect(exact).toContain(".slit");
    expect(exact).not.toContain("preview-shell");
  });
});
