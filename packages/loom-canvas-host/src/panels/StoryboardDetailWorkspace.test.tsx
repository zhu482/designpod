// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoomTimelineDetailScope } from "./StoryboardDetailWorkspace";
import {
  buildTimelineScopedPrompt,
  LoomStoryboardDetailWorkspace,
} from "./StoryboardDetailWorkspace";
import type { LoomVideoWorkspacePort } from "./VideoDetailWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

describe("LoomStoryboardDetailWorkspace", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createStubVideoPort(): LoomVideoWorkspacePort {
    return {
      statFile: vi.fn(async () => ({ exists: false, size: 0, mtimeMs: 0 })),
      readTextFile: vi.fn(async () => ({ content: "", size: 0 })),
      writeFile: vi.fn(async () => ({
        path: "ok",
        size: 1,
        mtimeMs: 1,
        mimeType: "application/json",
      })),
      writeBase64File: vi.fn(async () => ({})),
      listFiles: vi.fn(async () => ({ files: [] })),
    };
  }

  const legacyV1Json = JSON.stringify({
    aspectRatio: "16:9",
    visualStyle: "Ethereal mist studio",
    assets: [{ id: "char-1", kind: "character", name: "主角", description: "冷静克制" }],
    shots: [
      {
        id: "shot-1",
        description: "开场慢推镜头扫过哑光机身",
        durationSec: 4,
        dialogue: "安静，从这一秒开始",
      },
      {
        id: "shot-2",
        description: "360 度悬浮旋转特写",
        durationSec: 3,
      },
    ],
  });

  it("renders decluttered storyline player, edits & persists v2 JSON, leaves gap, undoes, and opens export modal", async () => {
    vi.useFakeTimers();
    const videoPort = createStubVideoPort();
    const onSaved = vi.fn();

    await act(async () => {
      root.render(
        <LoomStoryboardDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath="outputs/storyboards/launch.storyboard.json"
          fileName="launch.storyboard.json"
          initialRawContent={legacyV1Json}
          locale="zh-CN"
          theme="light"
          fileSyncPort={videoPort}
          videoPort={videoPort}
          onOpenExternally={vi.fn()}
          onStageText={vi.fn()}
          onSaved={onSaved}
        />,
      );
    });

    // Header has minimal center tabs (故事线 / 素材) and Export CTA
    expect(container.textContent).toContain("故事线");
    expect(container.textContent).toContain("素材");
    expect(container.textContent).toContain("导出");

    // Both segments render in storyline sidebar & bottom timeline
    expect(container.querySelectorAll(".loom-sl-row")).toHaveLength(2);
    expect(container.querySelectorAll(".loom-sl-clip")).toHaveLength(2);

    // Clicking "删并留空" turns the first selected shot into a gap
    const leaveGapBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "删并留空",
    );
    expect(leaveGapBtn).toBeDefined();
    await act(async () => {
      leaveGapBtn?.click();
    });
    expect(container.querySelectorAll(".loom-sl-clip.is-gap")).toHaveLength(1);

    // Debounced auto-save writes canonical v2 JSON
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    const storyboardWrites = vi
      .mocked(videoPort.writeFile)
      .mock.calls.filter(([arg]) => arg.path === "outputs/storyboards/launch.storyboard.json");
    expect(storyboardWrites.length).toBeGreaterThanOrEqual(1);
    const savedPayload = JSON.parse(storyboardWrites.at(-1)?.[0].text ?? "{}");
    expect(savedPayload.version).toBe(2);
    expect(savedPayload.segments[0]?.state).toBe("gap");

    // Undo restores the deleted shot
    const undoBtn = container.querySelector<HTMLButtonElement>('button[aria-label="撤销"]');
    expect(undoBtn?.disabled).toBe(false);
    await act(async () => {
      undoBtn?.click();
    });
    expect(container.querySelectorAll(".loom-sl-clip.is-gap")).toHaveLength(0);

    // Switching to 素材 tab shows linked assets
    const assetsTab = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "素材",
    );
    await act(async () => {
      assetsTab?.click();
    });
    expect(container.textContent).toContain("主角");

    // Clicking 导出 opens ExportVideoModal
    const exportBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "导出",
    );
    await act(async () => {
      exportBtn?.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("opens .timeline.json manifests directly in the unified storyline player and persists dual-compatible envelopes", async () => {
    vi.useFakeTimers();
    const videoPort = createStubVideoPort();
    const manifestJson = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-node-9",
      title: "产品时间轴",
      width: 1920,
      height: 1080,
      clips: [
        {
          id: "c1",
          kind: "video",
          name: "第一段",
          path: "outputs/videos/a.mp4",
          mimeType: "video/mp4",
          start: 0,
          sourceIn: 0,
          duration: 3.5,
        },
      ],
    });

    await act(async () => {
      root.render(
        <LoomStoryboardDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath=".loom/video-edits/timeline-clip-node-9.timeline.json"
          fileName="timeline-clip-node-9.timeline.json"
          initialRawContent={manifestJson}
          locale="zh-CN"
          theme="light"
          fileSyncPort={videoPort}
          videoPort={videoPort}
          onOpenExternally={vi.fn()}
          onStageText={vi.fn()}
        />,
      );
    });

    expect(container.querySelectorAll(".loom-sl-row")).toHaveLength(1);
    expect(container.querySelectorAll(".loom-sl-clip.is-video")).toHaveLength(1);

    // Add a beat and confirm saved file stays a valid loom-timeline-manifest with embedded storyline
    const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("加一幕"),
    );
    await act(async () => {
      addBtn?.click();
    });
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    const writes = vi
      .mocked(videoPort.writeFile)
      .mock.calls.filter(
        ([arg]) => arg.path === ".loom/video-edits/timeline-clip-node-9.timeline.json",
      );
    expect(writes.length).toBeGreaterThanOrEqual(1);
    const saved = JSON.parse(writes.at(-1)?.[0].text ?? "{}") as {
      kind: string;
      nodeId: string;
      storyline?: { version: number; segments: unknown[] };
    };
    expect(saved.kind).toBe("loom-timeline-manifest");
    expect(saved.nodeId).toBe("clip-node-9");
    expect(saved.storyline?.version).toBe(2);
    expect(saved.storyline?.segments).toHaveLength(2);
  });

  it("reports active segment scope to native AI composer, flushes on demand, and dispatches loom:timeline-saved", async () => {
    vi.useFakeTimers();
    const videoPort = createStubVideoPort();
    const scopes: Array<LoomTimelineDetailScope | null> = [];
    let flushSave: (() => Promise<void>) | null = null;
    const savedEvents: Array<CustomEvent> = [];
    const onTimelineSaved = (ev: Event) => savedEvents.push(ev as CustomEvent);
    window.addEventListener("loom:timeline-saved", onTimelineSaved);

    try {
      const manifestJson = JSON.stringify({
        kind: "loom-timeline-manifest",
        version: 1,
        nodeId: "clip-live-1",
        title: "新品发布片",
        width: 1920,
        height: 1080,
        clips: [
          {
            id: "seg-a",
            kind: "video",
            name: "开场动效",
            path: ".loom/video-baked/html-111.mp4",
            mimeType: "video/mp4",
            sourceNodeId: "page-1",
            sourceHtmlPath: "outputs/pages/hero.motion.html",
            start: 0,
            sourceIn: 0,
            duration: 4,
          },
        ],
      });

      await act(async () => {
        root.render(
          <LoomStoryboardDetailWorkspace
            agentId="agent-1"
            projectId="proj-1"
            filePath=".loom/video-edits/timeline-clip-live-1.timeline.json"
            fileName="timeline-clip-live-1.timeline.json"
            initialRawContent={manifestJson}
            locale="zh-CN"
            theme="light"
            fileSyncPort={videoPort}
            videoPort={videoPort}
            onOpenExternally={vi.fn()}
            onStageText={vi.fn()}
            onTimelineScopeChange={(scope) => scopes.push(scope)}
            onFlushSaveReady={(fn) => {
              flushSave = fn;
            }}
          />,
        );
      });

      const latestScope = scopes.at(-1);
      expect(latestScope).toMatchObject({
        displayTitle: "新品发布片",
        sourceNodeId: "clip-live-1",
        totalSegments: 1,
        segmentIndex: 0,
        segmentId: "seg-a",
        segmentHtmlPath: "outputs/pages/hero.motion.html",
      });

      const scopedPrompt = buildTimelineScopedPrompt({
        filePath: ".loom/video-edits/timeline-clip-live-1.timeline.json",
        fileName: "timeline-clip-live-1.timeline.json",
        userPrompt: "把第一镜改成 5 秒并加标题字幕",
        scope: latestScope ?? undefined,
      });
      expect(scopedPrompt).toContain("timeline-clip-live-1.timeline.json");
      expect(scopedPrompt).toContain("card_id: clip-live-1");
      expect(scopedPrompt).toContain("outputs/pages/hero.motion.html");
      expect(scopedPrompt).toContain("把第一镜改成 5 秒并加标题字幕");

      // Make an edit and immediately flush via onFlushSaveReady (before debounce timer expires)
      const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("加一幕"),
      );
      await act(async () => {
        addBtn?.click();
      });
      await act(async () => {
        await flushSave?.();
      });

      expect(savedEvents).toHaveLength(1);
      expect(savedEvents[0]?.detail).toMatchObject({
        agentId: "agent-1",
        nodeId: "clip-live-1",
        title: "新品发布片",
      });
    } finally {
      window.removeEventListener("loom:timeline-saved", onTimelineSaved);
    }
  });

  it("hot-reloads open timeline player when the Agent writes updated manifest to disk", async () => {
    vi.useFakeTimers();
    let diskMtime = 1000;
    let diskContent = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-hot-1",
      title: "热刷新测试",
      width: 1280,
      height: 720,
      clips: [
        {
          id: "c1",
          kind: "image",
          name: "第1镜",
          path: "outputs/images/a.png",
          mimeType: "image/png",
          start: 0,
          sourceIn: 0,
          duration: 3,
        },
      ],
    });
    const videoPort = createStubVideoPort();
    videoPort.statFile = vi.fn(async () => ({
      exists: true,
      size: diskContent.length,
      mtimeMs: diskMtime,
    }));
    videoPort.readTextFile = vi.fn(async () => ({
      content: diskContent,
      size: diskContent.length,
      mtimeMs: diskMtime,
    }));

    await act(async () => {
      root.render(
        <LoomStoryboardDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath=".loom/video-edits/timeline-clip-hot-1.timeline.json"
          fileName="timeline-clip-hot-1.timeline.json"
          initialRawContent={diskContent}
          locale="zh-CN"
          theme="light"
          fileSyncPort={videoPort}
          videoPort={videoPort}
          onOpenExternally={vi.fn()}
          onStageText={vi.fn()}
        />,
      );
      await Promise.resolve();
    });

    expect(container.querySelectorAll(".loom-sl-row")).toHaveLength(1);

    // Simulate Agent calling loom_clip(render_code_video) to append a 2nd video clip on disk
    diskMtime = 5000;
    diskContent = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      nodeId: "clip-hot-1",
      title: "热刷新测试",
      width: 1280,
      height: 720,
      clips: [
        {
          id: "c1",
          kind: "image",
          name: "第1镜",
          path: "outputs/images/a.png",
          mimeType: "image/png",
          start: 0,
          sourceIn: 0,
          duration: 3,
        },
        {
          id: "c2",
          kind: "video",
          name: "AI 代码动效",
          path: "outputs/videos/ai-motion.mp4",
          mimeType: "video/mp4",
          start: 3,
          sourceIn: 0,
          duration: 4,
        },
      ],
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    expect(container.querySelectorAll(".loom-sl-row")).toHaveLength(2);
    expect(container.querySelectorAll(".loom-sl-clip.is-video")).toHaveLength(1);
  });
});
