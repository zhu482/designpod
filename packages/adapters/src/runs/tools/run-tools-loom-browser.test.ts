import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomBrowserToolHandlers } from "./run-tools-loom-browser.js";
import { getLoomServices, resolveTargetProjectId } from "./run-tools-loom-shared.js";

// 1x1 valid PNG so imageSizeOfBytes() returns { width: 1, height: 1 } cleanly.
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const mockBrowserState = {
  sessionId: "s-1",
  url: "https://image.baidu.com/search/index?tn=baiduimage&word=architecture",
  title: "Suzhou Museum I.M. Pei courtyard的搜索结果_百度",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  viewportMode: "desktop" as const,
  viewportWidth: 1280,
  viewportHeight: 800,
  loadError: null,
  active: true,
};

const mockCaptureScreenshot = vi.fn(async () => ({
  url: mockBrowserState.url,
  title: mockBrowserState.title,
  bytes: PNG_1X1,
}));
const mockActBatch = vi.fn(async () => ({
  state: { ...mockBrowserState },
  completed: 2,
  total: 2,
  snapshot: {
    sessionId: "s-1",
    url: mockBrowserState.url,
    title: mockBrowserState.title,
    snapshot: 'Page: Pricing\nSections:\n  [@s1] section "Pricing" (0,400 1200x500)',
    refs: { s1: { name: "Pricing", role: "section" } },
  },
}));

vi.mock("@designpod/studio-engine/browser/agent-browser-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@designpod/studio-engine/browser/agent-browser-service")>();
  return {
    ...actual,
    getSharedLoomBrowserService: () => ({
      setPolicyResolver: vi.fn(),
      getState: vi.fn(() => ({ ...mockBrowserState })),
      navigate: vi.fn(async () => ({ ...mockBrowserState })),
      snapshot: vi.fn(async () => ({
        url: mockBrowserState.url,
        title: mockBrowserState.title,
        snapshot: 'Page: Demo\n  [@s1] section "Hero" (0,0 1280x600)',
        refs: { s1: { name: "Hero", role: "section" } },
        designSnapshot: {
          url: mockBrowserState.url,
          title: mockBrowserState.title,
          viewport: { width: 1280, height: 800 },
          scrollY: 0,
          scrollHeight: 1600,
          elements: [],
          sections: [
            {
              ref: "s1",
              selector: "#hero",
              tag: "section",
              label: "Hero",
              x: 0,
              y: 0,
              width: 1280,
              height: 600,
            },
          ],
          colors: [{ hex: "#0F172A", count: 100, role: "background" }],
          fonts: [{ family: "Inter", role: "display", sizePx: 36, weight: "700" }],
          designTokens: { radii: ["16px"], spacings: ["24px"], gridCols: 3 },
          imageCount: 1,
          textPreview: "Hero section",
        },
      })),
      act: vi.fn(async () => ({ ...mockBrowserState })),
      actBatch: mockActBatch,
      captureScreenshot: mockCaptureScreenshot,
      extractPageContent: vi.fn(async () => ({
        url: mockBrowserState.url,
        title: mockBrowserState.title,
        description: "",
        text: "Architecture courtyard examples",
        images: [
          {
            src: "https://img.example.test/courtyard.png",
            alt: "Suzhou Museum I.M. Pei courtyard的搜索结果_百度",
          },
        ],
        designSpecs: {
          colors: [{ hex: "#0F172A", count: 100, role: "background" }],
          fonts: [{ family: "Inter", role: "display", sizePx: 36, weight: "700" }],
          layoutSummary: "Viewport 1280x800",
          viewportWidth: 1280,
          viewportHeight: 800,
        },
      })),
      fetchImageBytes: vi.fn(async () => ({
        bytes: PNG_1X1,
        ext: ".png",
        mimeType: "image/png",
      })),
    }),
  };
});

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-browser-tool-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeFakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-br", userId: "user-br" },
    runId: "run-br",
    bot: { id: "bot-br" },
    thread: { id: "thread-br", groupId: null },
    workerId: "worker-br",
    fence: 1,
    scripted: false,
    context: {
      operationId: "op-br",
      traceId: "trace-br",
      spaceId: "space-br",
      userId: "user-br",
      signal: new AbortController().signal,
    },
    state: {},
  } as unknown as RunContext;
}

async function runBrowserTool(
  name: keyof typeof loomBrowserToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
) {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    executionId: `exec-${name}`,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomBrowserToolHandlers[name]!(ctx, call);
  return output as Record<string, unknown>;
}

describe("loom browser tools canvas placement, edge linking, and empty prompts", () => {
  it("places browser node via layout zone without overlap and links collected cards via upstream edges", async () => {
    const dataDir = makeDataDir();
    const ctx = makeFakeContext(dataDir);
    const { canvasStore } = getLoomServices(dataDir);
    const key = "space-br::bot-br";
    const projectId = await resolveTargetProjectId(canvasStore, key);

    // Seed an existing image card near origin so the browser node must avoid colliding with it.
    await canvasStore.patchCanvasState({
      agentId: key,
      projectId,
      changes: {
        workbenchImages: [{ id: "existing-img", x: 140, y: 120, width: 320, height: 240 }],
      },
      base: {},
      expectedRevision: 0,
    });

    const opened = await runBrowserTool("loom_browser", ctx, {
      action: "open",
      url: mockBrowserState.url,
    });
    expect(opened.ok).toBe(true);
    const browserNodeId = String(opened.node_id);
    const sessionId = String(opened.session_id);

    const afterOpen = await canvasStore.getCanvasState(key, projectId);
    const basicAfterOpen = afterOpen.state.workbenchBasicNodes as Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    const browserNode = basicAfterOpen.find((n) => n.id === browserNodeId)!;
    expect(browserNode).toBeDefined();
    // Must not overlap existing-img at [140..460, 120..360].
    const overlapsExisting =
      browserNode.x < 460 &&
      browserNode.x + browserNode.width > 140 &&
      browserNode.y < 360 &&
      browserNode.y + browserNode.height > 120;
    expect(overlapsExisting).toBe(false);

    // Collect screenshot, text summary, and images using only session_id (omitting node_id).
    const shotRes = await runBrowserTool("loom_browser", ctx, {
      action: "collect",
      mode: "screenshot",
      session_id: sessionId,
    });
    expect(shotRes.ok).toBe(true);

    const textRes = await runBrowserTool("loom_browser", ctx, {
      action: "collect",
      mode: "text",
      session_id: sessionId,
    });
    expect(textRes.ok).toBe(true);

    const imagesRes = await runBrowserTool("loom_browser", ctx, {
      action: "collect",
      mode: "images",
      session_id: sessionId,
      max_images: 1,
    });
    expect(imagesRes.ok).toBe(true);
    const savedImages = imagesRes.saved_images as Array<{ nodeId?: string }>;
    expect(savedImages).toHaveLength(1);
    const collectedImageId = savedImages[0]!.nodeId!;

    const finalSnap = await canvasStore.getCanvasState(key, projectId);
    const images = finalSnap.state.workbenchImages as Array<{
      id: string;
      title?: string;
      prompt?: string;
    }>;
    const collectedImage = images.find((img) => img.id === collectedImageId);
    expect(collectedImage).toBeDefined();
    // Title is preserved, but page title is NOT stuffed into the image generation prompt.
    expect(collectedImage?.title).toContain("Suzhou Museum");
    expect(collectedImage?.prompt).toBe("");

    const shotCardId = (shotRes.card as { nodeId: string }).nodeId;
    const textCardId = (textRes.card as { nodeId: string }).nodeId;
    const edges = finalSnap.state.workbenchEdges as Array<{ source?: string; target?: string }>;
    expect(edges).toContainEqual(
      expect.objectContaining({ source: browserNodeId, target: shotCardId }),
    );
    expect(edges).toContainEqual(
      expect.objectContaining({ source: browserNodeId, target: textCardId }),
    );
    expect(edges).toContainEqual(
      expect.objectContaining({ source: browserNodeId, target: collectedImageId }),
    );
  });

  it("supports batched actions with auto-snapshot, targeted @sN section screenshot crop, and design_tokens collection", async () => {
    const dataDir = makeDataDir();
    const ctx = makeFakeContext(dataDir);
    const { canvasStore } = getLoomServices(dataDir);
    const key = "space-br::bot-br";
    const projectId = await resolveTargetProjectId(canvasStore, key);

    const opened = await runBrowserTool("loom_browser", ctx, {
      action: "open",
      url: mockBrowserState.url,
    });
    const sessionId = String(opened.session_id);

    const batchRes = await runBrowserTool("loom_browser", ctx, {
      action: "act",
      session_id: sessionId,
      actions: [
        { kind: "fill", target: "@e1", text: "pricing" },
        { kind: "click", target: "@e2" },
      ],
    });
    expect(batchRes.ok).toBe(true);
    expect(batchRes.stepsExecuted).toBe(2);
    expect(String(batchRes.snapshot)).toContain("@s1");
    expect(mockActBatch).toHaveBeenCalledWith(
      expect.any(String),
      [
        { kind: "fill", target: "@e1", text: "pricing" },
        { kind: "click", target: "@e2" },
      ],
      expect.objectContaining({ includeSnapshot: true }),
    );

    const cropRes = await runBrowserTool("loom_browser", ctx, {
      action: "collect",
      mode: "screenshot",
      session_id: sessionId,
      target: "@s1",
      padding: 12,
    });
    expect(cropRes.ok).toBe(true);
    expect(cropRes.target).toBe("@s1");
    expect(mockCaptureScreenshot).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ target: "@s1", padding: 12 }),
    );

    const tokenRes = await runBrowserTool("loom_browser", ctx, {
      action: "collect",
      mode: "design_tokens",
      session_id: sessionId,
    });
    expect(tokenRes.ok).toBe(true);
    expect(tokenRes.mode).toBe("design_tokens");
    const tokenCardId = (tokenRes.card as { nodeId: string }).nodeId;
    const snap = await canvasStore.getCanvasState(key, projectId);
    const basicNodes = snap.state.workbenchBasicNodes as Array<{ id: string; text?: string }>;
    const tokenCard = basicNodes.find((n) => n.id === tokenCardId);
    expect(tokenCard?.text).toContain("#0F172A");
    expect(tokenCard?.text).toContain("Inter");
    expect(tokenCard?.text).toContain("16px");
  });
});
