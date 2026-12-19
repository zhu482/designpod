// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoomVideoWorkspacePort } from "./VideoDetailWorkspace";
import { LoomVideoDetailWorkspace } from "./VideoDetailWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

describe("LoomVideoDetailWorkspace", () => {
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
    vi.restoreAllMocks();
  });

  function createStubPort(): LoomVideoWorkspacePort {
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
      listFiles: vi.fn(async () => ({
        files: [{ path: "outputs/videos/demo.mp4", size: 1024, mtimeMs: 1, mimeType: "video/mp4" }],
      })),
    };
  }

  it("renders native video studio with zero iframes, rich inspector, and working tabs/modals", async () => {
    vi.useFakeTimers();
    const port = createStubPort();
    await act(async () => {
      root.render(
        <LoomVideoDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath="outputs/videos/demo.mp4"
          fileName="demo.mp4"
          locale="zh-CN"
          theme="light"
          videoPort={port}
          onOpenExternally={vi.fn()}
          onBackToCanvas={vi.fn()}
        />,
      );
    });

    // Zero iframe guarantee
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    expect(container.querySelector(".loom-vs-root")).not.toBeNull();

    // Advance past jsdom metadata probe fallback timeout
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });
    vi.useRealTimers();

    // Switch to Text tab and insert a preset
    const textTabBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("文字"),
    );
    expect(textTabBtn).toBeTruthy();
    await act(async () => {
      textTabBtn!.click();
    });

    const presetCard = container.querySelector(
      ".loom-vs-text-preset-card",
    ) as HTMLButtonElement | null;
    expect(presetCard).not.toBeNull();
    await act(async () => {
      presetCard!.click();
    });

    // Inspector should now show Text editing controls without floating stage toolbar or element header bar
    expect(container.querySelector("textarea.loom-vs-textarea")).not.toBeNull();
    expect(container.querySelector(".loom-vs-stage-actions")).toBeNull();
    expect(container.querySelector(".loom-vs-ebar")).toBeNull();
    expect(container.querySelector(".loom-video-spec-pill")).toBeNull();
    expect(container.querySelectorAll(".loom-vs-clip").length).toBeGreaterThanOrEqual(1);

    // Click RangeField value badge to toggle inline numeric editor
    const valBtn = container.querySelector(".loom-vs-field-val-btn") as HTMLButtonElement | null;
    expect(valBtn).not.toBeNull();
    await act(async () => {
      valBtn!.click();
    });
    expect(container.querySelector("input.loom-vs-field-num-input")).not.toBeNull();

    // Collapse & expand Left Assets and Right Inspector panels (panel close × -> floating reopen toggle)
    const closeLeftBtn = container.querySelector(
      'button[aria-label="展开/收起素材栏"]',
    ) as HTMLButtonElement | null;
    const closeRightBtn = container.querySelector(
      'button[aria-label="展开/收起检查器"]',
    ) as HTMLButtonElement | null;
    expect(closeLeftBtn).not.toBeNull();
    expect(closeRightBtn).not.toBeNull();
    await act(async () => {
      closeLeftBtn!.click();
      closeRightBtn!.click();
    });
    expect(container.querySelector(".loom-vs-pane-left")).toBeNull();
    expect(container.querySelector(".loom-vs-pane-right")).toBeNull();
    const reopenLeftBtn = container.querySelector(
      'button[aria-label="展开/收起素材栏"]',
    ) as HTMLButtonElement | null;
    const reopenRightBtn = container.querySelector(
      'button[aria-label="展开/收起检查器"]',
    ) as HTMLButtonElement | null;
    expect(reopenLeftBtn).not.toBeNull();
    expect(reopenRightBtn).not.toBeNull();
    await act(async () => {
      reopenLeftBtn!.click();
      reopenRightBtn!.click();
    });
    expect(container.querySelector(".loom-vs-pane-left")).not.toBeNull();
    expect(container.querySelector(".loom-vs-pane-right")).not.toBeNull();

    // Switch to Captions tab
    const captionsBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("字幕"),
    );
    await act(async () => {
      captionsBtn!.click();
    });
    expect(container.textContent).toContain("导入 SRT/VTT");

    // Deselect clip via Escape -> Right Inspector shows unified Canvas settings
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.textContent).toContain("画面比例");
    expect(container.textContent).toContain("画布底色");
    expect(container.textContent).toContain("参考辅助线");
    expect(container.textContent).not.toContain("片段属性");

    // Open Export Modal
    const exportBtn = container.querySelector(
      ".loom-video-header-primary",
    ) as HTMLButtonElement | null;
    expect(exportBtn).not.toBeNull();
    await act(async () => {
      exportBtn!.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.textContent).toContain("MP4 (H.264)");
  });

  it("supports dragging media to preview canvas and dragging text presets to timeline with live drop feedback", async () => {
    vi.useFakeTimers();
    const port = createStubPort();
    await act(async () => {
      root.render(
        <LoomVideoDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath="timelines/demo.timeline.json"
          fileName="demo"
          locale="zh-CN"
          theme="light"
          videoPort={port}
          onOpenExternally={vi.fn()}
          onBackToCanvas={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });

    const createDataTransfer = () => {
      const store = new Map<string, string>();
      return {
        effectAllowed: "all",
        dropEffect: "copy",
        files: [] as unknown as FileList,
        items: [] as unknown as DataTransferItemList,
        get types() {
          return Array.from(store.keys());
        },
        setData(k: string, v: string) {
          store.set(k, v);
        },
        getData(k: string) {
          return store.get(k) ?? "";
        },
      };
    };

    // 1. Drag a media card onto Preview Stage
    const mediaBtn = container.querySelector(".loom-vs-media-card > button") as HTMLElement | null;
    const stagePane = container.querySelector(".loom-vs-pane-center") as HTMLElement | null;
    expect(mediaBtn).not.toBeNull();
    expect(stagePane).not.toBeNull();
    expect(mediaBtn!.getAttribute("draggable")).toBe("true");

    const dt1 = createDataTransfer();
    const startEv = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(startEv, "dataTransfer", { value: dt1 });
    await act(async () => {
      mediaBtn!.dispatchEvent(startEv);
    });

    const overStageEv = new Event("dragover", { bubbles: true, cancelable: true });
    Object.defineProperty(overStageEv, "dataTransfer", { value: dt1 });
    await act(async () => {
      stagePane!.dispatchEvent(overStageEv);
    });
    expect(overStageEv.defaultPrevented).toBe(true);
    expect(container.querySelector(".loom-vs-stage-drop-overlay")).not.toBeNull();

    const dropStageEv = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropStageEv, "dataTransfer", { value: dt1 });
    await act(async () => {
      stagePane!.dispatchEvent(dropStageEv);
      await vi.advanceTimersByTimeAsync(2600);
    });
    expect(container.querySelector(".loom-vs-stage-drop-overlay")).toBeNull();
    expect(container.querySelectorAll(".loom-vs-clip").length).toBe(1);

    // Drag a SECOND media onto the occupied Preview Stage -> must STACK upward onto a new overlay track!
    const dt1b = createDataTransfer();
    const startEv2 = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(startEv2, "dataTransfer", { value: dt1b });
    await act(async () => {
      mediaBtn!.dispatchEvent(startEv2);
    });
    const overStageEv2 = new Event("dragover", { bubbles: true, cancelable: true });
    Object.defineProperty(overStageEv2, "dataTransfer", { value: dt1b });
    await act(async () => {
      stagePane!.dispatchEvent(overStageEv2);
    });
    expect(container.querySelector(".loom-vs-stage-drop-overlay")?.textContent).toContain("叠加");
    const dropStageEv2 = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropStageEv2, "dataTransfer", { value: dt1b });
    await act(async () => {
      stagePane!.dispatchEvent(dropStageEv2);
      await vi.advanceTimersByTimeAsync(2600);
    });
    vi.useRealTimers();
    // Both base and overlay clips exist simultaneously on separate video tracks (视频 2 above 主视频)
    expect(container.querySelectorAll(".loom-vs-clip").length).toBe(2);
    expect(container.querySelectorAll(".loom-vs-tl-lane").length).toBe(4);
    expect(container.querySelectorAll(".loom-vs-layer").length).toBe(2);

    // 2. Switch to Text presets and drag a preset onto Timeline scroll area
    const textTabBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("文字"),
    );
    await act(async () => {
      textTabBtn!.click();
    });
    const presetCard = container.querySelector(".loom-vs-text-preset-card") as HTMLElement | null;
    const tlScroll = container.querySelector(".loom-vs-tl-scroll") as HTMLElement | null;
    expect(presetCard).not.toBeNull();
    expect(tlScroll).not.toBeNull();
    expect(presetCard!.getAttribute("draggable")).toBe("true");

    const dt2 = createDataTransfer();
    const startTextEv = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(startTextEv, "dataTransfer", { value: dt2 });
    await act(async () => {
      presetCard!.dispatchEvent(startTextEv);
    });

    const overTlEv = new Event("dragover", { bubbles: true, cancelable: true });
    Object.defineProperty(overTlEv, "dataTransfer", { value: dt2 });
    Object.defineProperty(overTlEv, "clientX", { value: 140 });
    Object.defineProperty(overTlEv, "clientY", { value: 45 });
    await act(async () => {
      tlScroll!.dispatchEvent(overTlEv);
    });
    expect(overTlEv.defaultPrevented).toBe(true);
    expect(container.querySelector(".loom-vs-tl-drop-ghost")).not.toBeNull();

    const dropTlEv = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropTlEv, "dataTransfer", { value: dt2 });
    Object.defineProperty(dropTlEv, "clientX", { value: 140 });
    Object.defineProperty(dropTlEv, "clientY", { value: 45 });
    await act(async () => {
      tlScroll!.dispatchEvent(dropTlEv);
    });
    expect(container.querySelector(".loom-vs-tl-drop-ghost")).toBeNull();
    expect(container.querySelectorAll(".loom-vs-clip.kind-text").length).toBe(1);
  });

  it("flushes pending autosave to the original file path when switching projects and honors manifest autoAction='export'", async () => {
    vi.useFakeTimers();
    const writes: Array<{ path: string; text: string }> = [];
    const port: LoomVideoWorkspacePort = {
      statFile: vi.fn(async () => ({ exists: false, size: 0, mtimeMs: 0 })),
      readTextFile: vi.fn(async ({ path }) => {
        if (path.endsWith(".timeline.json")) {
          return {
            content: JSON.stringify({
              kind: "loom-timeline-manifest",
              version: 1,
              nodeId: "node-b",
              title: "Project B",
              width: 1280,
              height: 720,
              autoAction: "export",
              clips: [
                {
                  id: "clip-b",
                  kind: "image",
                  name: "B",
                  path: "b.png",
                  mimeType: "image/png",
                  start: 0,
                  sourceIn: 0,
                  duration: 3,
                },
              ],
            }),
            size: 100,
          };
        }
        return { content: "", size: 0 };
      }),
      writeFile: vi.fn(async (input) => {
        writes.push({ path: input.path, text: input.text });
        return {
          path: input.path,
          size: input.text.length,
          mtimeMs: 1,
          mimeType: "application/json",
        };
      }),
      writeBase64File: vi.fn(async () => ({})),
      listFiles: vi.fn(async () => ({ files: [] })),
    };

    await act(async () => {
      root.render(
        <LoomVideoDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath="outputs/videos/project-a.mp4"
          fileName="project-a.mp4"
          locale="zh-CN"
          theme="light"
          videoPort={port}
          onOpenExternally={vi.fn()}
          onBackToCanvas={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });

    // Queue an edit on project-a (debounced 500ms) and immediately switch to project-b.
    const textTabBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("文字"),
    );
    await act(async () => {
      textTabBtn!.click();
    });
    const presetCard = container.querySelector(".loom-vs-text-preset-card") as HTMLButtonElement;
    await act(async () => {
      presetCard.click();
    });

    await act(async () => {
      root.render(
        <LoomVideoDetailWorkspace
          agentId="agent-1"
          projectId="proj-1"
          filePath=".loom/video-edits/timeline-node-b.timeline.json"
          fileName="timeline-node-b.timeline.json"
          locale="zh-CN"
          theme="light"
          videoPort={port}
          onOpenExternally={vi.fn()}
          onBackToCanvas={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    vi.useRealTimers();

    // The flushed edit from project-a must target project-a's edit JSON, never project-b's.
    expect(writes.length).toBeGreaterThanOrEqual(1);
    expect(writes[0]!.path).toContain("project-a");
    expect(writes[0]!.path).not.toContain("node-b");

    // autoAction: "export" on project-b should open the export modal automatically.
    expect(container.querySelector(".loom-vs-modal")).not.toBeNull();
  });
});
