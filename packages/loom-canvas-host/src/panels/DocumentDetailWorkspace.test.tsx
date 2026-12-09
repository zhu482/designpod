// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";

import {
  LoomDocumentDetailWorkspace,
  mountLoomDocumentDetailWorkspace,
} from "./DocumentDetailWorkspace";
import { looksLikeMarkdown } from "../document";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createMockFileSyncPort(): LoomWorkspaceFileSyncPort {
  return {
    readTextFile: vi.fn(async () => ({ content: "# Test\n\nBody\n", size: 13 })),
    writeFile: vi.fn(async () => ({ ok: true })),
    writeBase64File: vi.fn(async () => ({ ok: true })),
    statFile: vi.fn(async () => ({ exists: true, size: 10, mtimeMs: 1 })),
  };
}

describe("DocumentDetailWorkspace (TipTap)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders TipTap document editor with title and formatted blocks without BlockSuite", () => {
    const fileSyncPort = createMockFileSyncPort();
    const initialMarkdown = [
      "# 产品规格",
      "",
      '<span style="color: #c62222">红色重点</span> 段落。',
      "",
      "- [x] 已完成事项",
      "",
    ].join("\n");

    act(() => {
      root.render(
        <LoomDocumentDetailWorkspace
          agentId="bot-1"
          filePath="docs/spec.md"
          fileName="spec.md"
          initialMarkdown={initialMarkdown}
          locale="zh-CN"
          fileSyncPort={fileSyncPort}
          onOpenExternally={() => undefined}
          onStageText={() => undefined}
        />,
      );
    });

    const titleHeading = container.querySelector<HTMLElement>(".loom-doc-prosemirror h1");
    expect(titleHeading?.textContent).toBe("产品规格");

    const coloredSpan = container.querySelector<HTMLElement>(".loom-doc-prosemirror span[style]");
    expect(coloredSpan?.textContent).toBe("红色重点");

    const checkedBox = container.querySelector<HTMLInputElement>(
      'ul[data-type="taskList"] input[type="checkbox"]',
    );
    expect(checkedBox?.checked).toBe(true);
  });

  it("supports mountLoomDocumentDetailWorkspace imperative mount & unmount", () => {
    const fileSyncPort = createMockFileSyncPort();
    const mountDiv = document.createElement("div");
    document.body.appendChild(mountDiv);

    let handle!: ReturnType<typeof mountLoomDocumentDetailWorkspace>;
    act(() => {
      handle = mountLoomDocumentDetailWorkspace(mountDiv, {
        agentId: "bot-1",
        filePath: "docs/a.md",
        fileName: "a.md",
        initialMarkdown: "# Hello\n\nWorld\n",
        locale: "en",
        fileSyncPort,
        onOpenExternally: () => undefined,
        onStageText: () => undefined,
      });
    });

    expect(mountDiv.querySelector(".loom-doc-prosemirror h1")?.textContent).toBe("Hello");

    act(() => {
      handle.unmount();
    });
    mountDiv.remove();
  });

  it("detects markdown paste candidates accurately", () => {
    expect(looksLikeMarkdown("## 二级标题\n\n- 第一项")).toBe(true);
    expect(looksLikeMarkdown("- [ ] 待办事项")).toBe(true);
    expect(looksLikeMarkdown("这是包含 **加粗** 的句子")).toBe(true);
    expect(looksLikeMarkdown("普通纯文本一句话")).toBe(false);
  });

  it("renders inline red/green AI diff marks and supports toggle, per-hunk revert, and reject/accept all", async () => {
    const fileSyncPort = createMockFileSyncPort();
    const initialMd = [
      "# 标题",
      "",
      "我们今天完成初步版本开发。",
      "",
      "将被删除的旧段落说明。",
      "",
    ].join("\n");
    const updatedMd = [
      "# 标题",
      "",
      "我们今天完成最终版上线准备。",
      "",
      "AI 全新补充的检查清单。",
      "",
    ].join("\n");

    await act(async () => {
      root.render(
        <LoomDocumentDetailWorkspace
          agentId="bot-1"
          filePath="docs/ai.md"
          fileName="ai.md"
          initialMarkdown={initialMd}
          locale="zh-CN"
          fileSyncPort={fileSyncPort}
          onOpenExternally={() => undefined}
          onStageText={() => undefined}
        />,
      );
      await new Promise((r) => setTimeout(r, 15));
    });

    await act(async () => {
      root.render(
        <LoomDocumentDetailWorkspace
          agentId="bot-1"
          filePath="docs/ai.md"
          fileName="ai.md"
          initialMarkdown={updatedMd}
          locale="zh-CN"
          fileSyncPort={fileSyncPort}
          onOpenExternally={() => undefined}
          onStageText={() => undefined}
        />,
      );
      await new Promise((r) => setTimeout(r, 15));
    });

    const diffBar = container.querySelector('[data-testid="loom-doc-ai-diff-bar"]');
    expect(diffBar).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="loom-doc-diff-ins"]').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('[data-testid="loom-doc-diff-del"]').length).toBeGreaterThan(0);
    expect(container.querySelector(".loom-doc-diff-block-added")).not.toBeNull();

    // Toggle diff visibility off and back on
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-testid="loom-doc-ai-toggle-diff"]');
    expect(toggleBtn).not.toBeNull();
    await act(async () => {
      toggleBtn?.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="loom-doc-diff-ins"]')).toBeNull();
    await act(async () => {
      toggleBtn?.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="loom-doc-diff-ins"]')).not.toBeNull();

    // Reject a single hunk (the added block) while keeping the modified paragraph
    const rejectHunkBtns = container.querySelectorAll<HTMLButtonElement>(
      'button[data-testid^="loom-doc-diff-reject-"]',
    );
    expect(rejectHunkBtns.length).toBeGreaterThan(0);
    const lastRejectBtn = rejectHunkBtns[rejectHunkBtns.length - 1]!;
    await act(async () => {
      lastRejectBtn.click();
      await Promise.resolve();
    });
    expect(container.querySelector(".loom-doc-prosemirror")?.textContent).not.toContain("AI 全新补充");
    const pmText = container.querySelector(".loom-doc-prosemirror")?.textContent ?? "";
    expect(pmText).toContain("最终");
    expect(pmText).toContain("上线准备");
    expect(container.querySelector('[data-testid="loom-doc-diff-deleted-block"]')).not.toBeNull();

    // Reject all remaining changes -> restores full original text
    const undoAllBtn = container.querySelector<HTMLButtonElement>('[data-testid="loom-doc-ai-undo-btn"]');
    expect(undoAllBtn).not.toBeNull();
    await act(async () => {
      undoAllBtn?.click();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="loom-doc-ai-diff-bar"]')).toBeNull();
    expect(container.querySelector(".loom-doc-prosemirror")?.textContent).toContain("初步版本开发");
    expect(container.querySelector(".loom-doc-prosemirror")?.textContent).toContain("将被删除的旧段落说明");
    expect(fileSyncPort.writeFile).toHaveBeenCalled();
  });

    it("wires export button, image lightbox callback, find bar, and database status filter", async () => {
    const fileSyncPort = createMockFileSyncPort();
    const onPreviewImage = vi.fn();
    const dbMeta = {
      v: 1,
      title: "任务表",
      columns: [
        { name: "名称", type: "rich-text" },
        {
          name: "状态",
          type: "select",
          data: {
            options: [
              { id: "opt_todo", value: "待办", color: "coral" },
              { id: "opt_done", value: "已完成", color: "sage" },
            ],
          },
        },
      ],
    };
    const md = [
      "# 验收文档",
      "",
      "检索关键词 alpha 和再次 alpha。",
      "",
      "![示意图](https://example.com/demo.png)",
      "",
      "| 名称 | 状态 |",
      "| --- | --- |",
      "| A | 待办 |",
      "| B | 已完成 |",
      `<!-- loom-db: ${JSON.stringify(dbMeta)} -->`,
      "",
    ].join("\n");

    await act(async () => {
      root.render(
        <LoomDocumentDetailWorkspace
          agentId="bot-1"
          filePath="docs/features.md"
          fileName="features.md"
          initialMarkdown={md}
          locale="zh-CN"
          fileSyncPort={fileSyncPort}
          onOpenExternally={() => undefined}
          onStageText={() => undefined}
          onPreviewImage={onPreviewImage}
        />,
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(container.querySelector('[data-testid="loom-doc-export-trigger"]')).not.toBeNull();
    const filterBar = container.querySelector('[data-testid="loom-doc-db-filter-bar"]');
    expect(filterBar).not.toBeNull();
    expect(container.querySelectorAll(".loom-doc-db-table tbody tr")).toHaveLength(2);
    const todoFilterPill = Array.from(filterBar?.querySelectorAll("button") ?? []).find((btn) =>
      btn.textContent?.includes("待办"),
    );
    expect(todoFilterPill).toBeTruthy();
    act(() => {
      todoFilterPill?.click();
    });
    expect(container.querySelectorAll(".loom-doc-db-table tbody tr")).toHaveLength(1);

    const img = container.querySelector<HTMLImageElement>('[data-testid="loom-doc-image"] img');
    expect(img).not.toBeNull();
    act(() => {
      img?.click();
    });
    expect(onPreviewImage).toHaveBeenCalledWith({
      src: "https://example.com/demo.png",
      alt: "示意图",
      caption: "",
    });

    act(() => {
      window.dispatchEvent(new CustomEvent("loom:doc-find-open"));
    });
    const findBar = container.querySelector('[data-testid="loom-doc-find-bar"]');
    expect(findBar).not.toBeNull();
  });
});
