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

vi.mock("@designpod/studio-engine/browser/agent-browser-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@designpod/studio-engine/browser/agent-browser-service")>();
  return {
    ...actual,
    getSharedLoomBrowserService: () => ({
      setPolicyResolver: vi.fn(),
      navigate: vi.fn(async () => ({ ...mockBrowserState })),
      snapshot: vi.fn(async () => ({
        url: mockBrowserState.url,
        title: mockBrowserState.title,
        snapshot: "",
        refs: {},
      })),
      act: vi.fn(async () => ({ ...mockBrowserState })),
      captureScreenshot: vi.fn(async () => ({
        url: mockBrowserState.url,
        title: mockBrowserState.title,
        bytes: PNG_1X1,
      })),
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
    expect(edges).toContainEqual(expect.objectContaining({ source: browserNodeId, target: shotCardId }));
    expect(edges).toContainEqual(expect.objectContaining({ source: browserNodeId, target: textCardId }));
    expect(edges).toContainEqual(
      expect.objectContaining({ source: browserNodeId, target: collectedImageId }),
    );
  });
});
