// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LoomFigmaImportModalView,
  type LoomFigmaMcpServerLike,
} from "./FigmaImportModal";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
}

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  document.body.innerHTML = "";
});

function renderModal(props: Partial<Parameters<typeof LoomFigmaImportModalView>[0]> = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const fullProps: Parameters<typeof LoomFigmaImportModalView>[0] = {
    open: true,
    agentId: "bot-1",
    onClose: vi.fn(),
    onImportFigmaFile: vi.fn(async () => ({
      snapshotDir: "figma/demo",
      contextPath: "figma/demo/DESIGN-context.md",
      label: "Demo",
      files: ["figma/demo/DESIGN-context.md"],
      inventory: {
        decoded: true,
        format: "fig",
        pageCount: 1,
        frameCount: 3,
        nodeCount: 24,
        componentCount: 2,
        assetCount: 4,
        hasThumbnail: false,
        colors: ["#141518", "#FFFFFF"],
        fonts: ["Instrument Sans"],
        warnings: [],
      },
      suggestedPrompt: "请读取 figma/demo/DESIGN-context.md",
    })),
    onStageFileResult: vi.fn(),
    onStageUrlPrompt: vi.fn(),
    onOpenPluginSetup: vi.fn(),
    ...props,
  };
  act(() => {
    root!.render(<LoomFigmaImportModalView {...fullProps} />);
  });
  return fullProps;
}

describe("LoomFigmaImportModalView", () => {
  it("renders segmented tabs, dropzone, and unified optional note input", () => {
    renderModal();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain("导入 Figma 设计稿");
    const tabs = [...document.body.querySelectorAll('[role="tab"]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["本地文件", "Figma 链接"]);
    expect(document.body.querySelector(".loom-figma-dropzone")?.textContent).toContain(
      "点击选择或拖入本地文件",
    );
    expect(document.body.querySelector("#loom-figma-notes-input")).toBeTruthy();
    const submit = document.body.querySelector<HTMLButtonElement>(".loom-figma-btn-primary");
    expect(submit?.disabled).toBe(true);
  });

  it("handles preinstalled pending-auth MCP pill click, refresh, and URL staging", async () => {
    let authed = false;
    const onListMcpServers = vi.fn(async (): Promise<readonly LoomFigmaMcpServerLike[]> => [
      {
        id: "srv-figma",
        name: "Figma",
        command: "",
        args: [],
        url: "https://mcp.figma.com/mcp",
        enabled: true,
        oauthStatus: authed ? "connected" : "none",
        healthStatus: authed ? "ok" : "unknown",
      },
    ]);
    const onConnectMcpServer = vi.fn(async () => {
      authed = true;
    });

    const props = renderModal({ onListMcpServers, onConnectMcpServer });
    await act(flush);

    const urlTab = [...document.body.querySelectorAll<HTMLButtonElement>('[role="tab"]')][1]!;
    await act(async () => {
      urlTab.click();
    });

    const pill = document.body.querySelector<HTMLButtonElement>(".loom-figma-mcp-pill");
    expect(pill?.textContent).toContain("Figma MCP 待授权 · 点击授权");

    await act(async () => {
      pill!.click();
      await flush();
    });

    expect(onConnectMcpServer).toHaveBeenCalledWith("srv-figma");
    expect(document.body.querySelector(".loom-figma-mcp-pill")?.textContent).toContain(
      "Figma MCP 已就绪",
    );

    const urlInput = document.body.querySelector<HTMLInputElement>("#loom-figma-url-input")!;
    const noteInput = document.body.querySelector<HTMLInputElement>("#loom-figma-notes-input")!;
    await act(async () => {
      const setNativeValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setNativeValue.call(urlInput, "https://www.figma.com/design/abc123/Home?node-id=1-2");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
      setNativeValue.call(noteInput, "保持顶部导航留白");
      noteInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const submit = document.body.querySelector<HTMLButtonElement>(".loom-figma-btn-primary")!;
    expect(submit.disabled).toBe(false);
    await act(async () => {
      submit.click();
    });

    expect(props.onStageUrlPrompt).toHaveBeenCalledWith(
      expect.stringContaining("https://www.figma.com/design/abc123/Home?node-id=1-2"),
    );
    expect(props.onStageUrlPrompt).toHaveBeenCalledWith(expect.stringContaining("Node ID：1:2"));
    expect(props.onStageUrlPrompt).toHaveBeenCalledWith(
      expect.stringContaining("保持顶部导航留白"),
    );
    expect(props.onClose).toHaveBeenCalled();
  });

  it("imports local .fig file, shows compact preview, and stages prompt", async () => {
    const props = renderModal();
    const input = document.body.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array([1, 2, 3, 4])], "Homepage_v3.fig", {
      type: "application/octet-stream",
    });

    await act(async () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await flush();
    });

    expect(props.onImportFigmaFile).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "bot-1",
        filename: "Homepage_v3.fig",
      }),
    );
    expect(document.body.querySelector(".loom-figma-preview-card")?.textContent).toContain("Demo");
    expect(document.body.querySelector(".loom-figma-dropzone-title")?.textContent).toContain(
      "已选择：Homepage_v3.fig",
    );

    const submit = document.body.querySelector<HTMLButtonElement>(".loom-figma-btn-primary")!;
    expect(submit.disabled).toBe(false);
    await act(async () => {
      submit.click();
    });

    expect(props.onStageFileResult).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: "Homepage_v3.fig",
        promptText: "请读取 figma/demo/DESIGN-context.md",
      }),
    );
  });
});
