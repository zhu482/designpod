// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasLocaleProvider } from "../platform/canvas-locale";
import {
  CanvasExportButton,
  formatStoryboardAsMarkdown,
  sanitizeExportFileName,
} from "./CanvasExportButton";

describe("CanvasExportButton", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  const mount = (node: React.ReactElement) => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(node);
    });
    return container;
  };

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  it("sanitizes filenames and formats storyboard plans cleanly into Markdown", () => {
    expect(sanitizeExportFileName("Linear 设计系统 / 官网拆解.html", "webpage")).toBe(
      "Linear 设计系统 - 官网拆解",
    );
    expect(sanitizeExportFileName("   ///   ", "fallback")).toBe("fallback");

    const md = formatStoryboardAsMarkdown("夏日品牌短片", {
      summary: "30 秒清新开场",
      shots: [
        {
          number: 1,
          title: "冰块落杯",
          duration: "4s",
          shotSize: "特写",
          camera: "慢动作俯拍",
          visualPrompt: "Crystal ice cubes dropping into cold brew glass",
          dialogue: "夏日第一口清爽",
        },
      ],
    });
    expect(md).toContain("# 夏日品牌短片");
    expect(md).toContain("## Shot 1 · 冰块落杯");
    expect(md).toContain("Duration: 4s | Framing: 特写 | Camera: 慢动作俯拍");
    expect(md).toContain("Dialogue: 夏日第一口清爽");

    const canonicalMd = formatStoryboardAsMarkdown("品牌短片", {
      aspectRatio: "9:16",
      visualStyle: "胶片暖调",
      assets: [{ kind: "character", name: "林夏", description: "白色亚麻衬衫" }],
      shots: [
        {
          description: "咖啡馆晨光推镜",
          durationSec: 5,
          shotSize: "全景",
          cameraMovement: "推进",
          lighting: "逆光暖阳",
          sound: "磨豆机轻响",
          finalPrompt: "Sunlit indie coffee shop wide push-in shot",
        },
      ],
    });
    expect(canonicalMd).toContain("Aspect Ratio: 9:16 | Visual Style: 胶片暖调");
    expect(canonicalMd).toContain("- [Character] 林夏: 白色亚麻衬衫");
    expect(canonicalMd).toContain("Duration: 5s | Framing: 全景 | Camera: 推进");
    expect(canonicalMd).toContain("- Description: 咖啡馆晨光推镜");
    expect(canonicalMd).toContain("- Visual Prompt: Sunlit indie coffee shop wide push-in shot");
    expect(canonicalMd).toContain("- Lighting: 逆光暖阳");
    expect(canonicalMd).toContain("- Sound: 磨豆机轻响");
  });

  it("renders nothing when neither onDownload nor options are provided", () => {
    const el = mount(
      <CanvasLocaleProvider locale="zh-CN">
        <CanvasExportButton />
      </CanvasLocaleProvider>,
    );
    expect(el.innerHTML).toBe("");
  });

  it("executes single-click direct download and guards against concurrent double-clicks", async () => {
    let resolvePending: (() => void) | undefined;
    const onDownload = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const el = mount(
      <CanvasLocaleProvider locale="zh-CN">
        <CanvasExportButton onDownload={onDownload} tooltip="下载 HTML" />
      </CanvasLocaleProvider>,
    );

    const btn = el.querySelector<HTMLButtonElement>('[data-testid="canvas-card-export-btn"]')!;
    expect(btn).toBeTruthy();

    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      resolvePending?.();
      await Promise.resolve();
    });
    expect(btn.getAttribute("aria-busy")).toBeNull();
  });

  it("opens multi-format dropdown, runs selected format, and closes on Escape", async () => {
    const onPptx = vi.fn(async () => {});
    const onPdf = vi.fn(async () => {});

    const el = mount(
      <CanvasLocaleProvider locale="zh-CN">
        <CanvasExportButton
          testId="ppt-export"
          tooltip="导出演示文稿"
          options={[
            { id: "pptx", label: "导出 PPTX", onSelect: onPptx },
            { id: "pdf", label: "导出 PDF", onSelect: onPdf },
          ]}
        />
      </CanvasLocaleProvider>,
    );

    const trigger = el.querySelector<HTMLButtonElement>('[data-testid="ppt-export"]')!;
    act(() => {
      trigger.click();
    });
    expect(el.querySelector('[role="menu"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="ppt-export-option-pptx"]')?.textContent).toContain(
      "导出 PPTX",
    );
    expect(el.querySelector('[data-testid="ppt-export-option-pdf"]')?.textContent).toContain(
      "导出 PDF",
    );

    // Escape closes menu
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(el.querySelector('[role="menu"]')).toBeNull();

    // Reopen and click PPTX
    act(() => {
      trigger.click();
    });
    const pptxBtn = el.querySelector<HTMLButtonElement>('[data-testid="ppt-export-option-pptx"]')!;
    await act(async () => {
      pptxBtn.click();
      await Promise.resolve();
    });
    expect(onPptx).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[role="menu"]')).toBeNull();
  });
});
