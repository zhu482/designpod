// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@xyflow/react", () => ({
  Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
  Handle: () => null,
  NodeResizer: () => null,
  useReactFlow: () => ({}),
  useNodeId: () => "node-test",
  useStore: (selector?: (state: { transform: [number, number, number] }) => unknown) =>
    typeof selector === "function" ? selector({ transform: [0, 0, 1] }) : undefined,
}));

import { setAgentTaskSubmitter } from "../platform/agent-bridge";
import { setCanvasHostContext } from "../platform/api-base";
import { setArtifactOpener } from "../platform/artifact-bridge";
import { CanvasCompatProvider } from "../platform/canvas-compat";
import { CanvasLocaleProvider } from "../platform/canvas-locale";
import { ClipEditorHostContext } from "../platform/clip-editor-host";
import type { CanvasUiHost } from "../platform/ui-host";
import { CanvasUiHostProvider } from "../platform/ui-host";
import type { BasicCanvasNodeData, CanvasBasicNode } from "./BasicCanvasNode";
import { BasicCanvasNode, buildBasicCanvasNode } from "./BasicCanvasNode";
import { buildImageNode, ImageAssetNode } from "./ImageAssetNode";
import { progressiveHtmlStreamStore } from "./progressive-html-morph";

function createTestUiHost(): CanvasUiHost {
  return {
    renderPopover: ({ trigger }) => <>{trigger}</>,
    renderHoverCard: ({ trigger }) => <>{trigger}</>,
    renderDialog: () => null,
    renderMenu: ({ trigger }) => <>{trigger}</>,
    renderTabs: ({ items, value, onValueChange }) => (
      <div>
        {items.map((item) => (
          <button key={item.value} type="button" onClick={() => onValueChange(item.value)}>
            {item.label}
          </button>
        ))}
        <span>{value}</span>
      </div>
    ),
  };
}

function setComposerInputValue(
  input: HTMLTextAreaElement | (HTMLDivElement & { value?: string }),
  nextValue: string,
) {
  if (input instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    setter?.call(input, nextValue);
  } else {
    input.value = nextValue;
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function pressPlainEnter(target: HTMLElement) {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
}

describe("All canvas card composers & silent submissions", () => {
  let container: HTMLDivElement;
  let root: Root;
  let submitSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    setCanvasHostContext({ projectId: "proj-test" });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    submitSpy = vi.fn().mockResolvedValue(undefined);
    setAgentTaskSubmitter(submitSpy as unknown as Parameters<typeof setAgentTaskSubmitter>[0]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url =
          typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
        if (url.includes("/api/canvas/state")) {
          return new Response(JSON.stringify({ ok: true, state: {}, revision: 1 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(null, { status: 404 });
      }),
    );
  });

  afterEach(() => {
    setAgentTaskSubmitter(null);
    setArtifactOpener(null);
    setCanvasHostContext(null);
    vi.unstubAllGlobals();
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  async function renderBasicNode(
    node: CanvasBasicNode,
    onPatch = vi.fn(),
    onSpawnDerivedNode?: BasicCanvasNodeData["onSpawnDerivedNode"],
    uiHostOverrides?: Partial<CanvasUiHost>,
  ) {
    const flowNode = buildBasicCanvasNode({
      node,
      selected: true,
      onPatch,
      onSpawnDerivedNode,
      onRemove: vi.fn(),
      onDuplicate: vi.fn(),
      onPickImage: vi.fn(),
      onAddConnectedNode: vi.fn(),
    });
    const uiHost = { ...createTestUiHost(), ...uiHostOverrides };
    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: "proj-test" }}>
            <CanvasUiHostProvider value={uiHost}>
              <BasicCanvasNode
                id={flowNode.id}
                type="basicCanvas"
                data={flowNode.data}
                selected={true}
                draggable={true}
                selectable={true}
                deletable={true}
                dragging={false}
                zIndex={1}
                isConnectable={true}
                positionAbsoluteX={0}
                positionAbsoluteY={0}
              />
            </CanvasUiHostProvider>
          </CanvasCompatProvider>
        </CanvasLocaleProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return { onPatch };
  }

  it("Populated HTML webpage card spawns a new derived card on follow-up edit, forwards sourcePath, and renders no in-card version history bar", async () => {
    const htmlNode: CanvasBasicNode = {
      id: "page-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "网页",
      artifactFormat: "html",
      text: "上一轮保存的提示词",
      projectFilePath: "outputs/pages/canvas-web-v1.html",
      resultHistory: [
        { projectFilePath: "outputs/pages/canvas-web-v0.html" },
        { projectFilePath: "outputs/pages/canvas-web-v1.html" },
      ],
    };
    const onPatch = vi.fn();
    const onSpawnDerivedNode = vi.fn(() => "page-derived-2");
    await renderBasicNode(htmlNode, onPatch, onSpawnDerivedNode);

    // No in-card version history bar should render.
    expect(container.querySelector(".canvas-result-history")).toBeNull();

    const editor = container.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"][aria-label="网页生成提示词"]',
    );
    expect(editor).not.toBeNull();
    // Stale node.text must NOT be mirrored into the card input box.
    expect(editor!.value).toBe("");

    await act(async () => {
      setComposerInputValue(editor!, "把顶部导航改成深色风格");
    });
    await act(async () => {
      pressPlainEnter(editor!);
      await Promise.resolve();
    });

    expect(onSpawnDerivedNode).toHaveBeenCalledTimes(1);
    expect(onSpawnDerivedNode).toHaveBeenCalledWith(
      "page-1",
      expect.objectContaining({
        projectFilePath: undefined,
        text: "把顶部导航改成深色风格",
        generation: expect.objectContaining({ status: "running" }),
      }),
    );
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasArtifactGeneration).toMatchObject({
      nodeId: "page-derived-2",
      format: "html",
      sourcePath: "outputs/pages/canvas-web-v1.html",
    });
    expect(display.canvasArtifactGeneration.outputPath).toMatch(/^outputs\/pages\/canvas-web-/);
    // Card editor clears immediately and stays empty after parent state updates.
    expect(editor!.value).toBe("");
  });

  it("Populated Text card spawns a derived card on follow-up generation without mutating original text or showing version bar", async () => {
    const textNode: CanvasBasicNode = {
      id: "text-filled-1",
      kind: "text",
      x: 0,
      y: 0,
      width: 420,
      height: 520,
      title: "文案",
      text: "原有正文内容",
      textInstruction: "改得更简洁有力",
      resultHistory: [{ text: "第一版" }, { text: "原有正文内容" }],
    };
    const onPatch = vi.fn();
    const onSpawnDerivedNode = vi.fn(() => "text-derived-2");
    await renderBasicNode(textNode, onPatch, onSpawnDerivedNode);

    expect(container.querySelector(".canvas-result-history")).toBeNull();
    const composer = container.querySelector('[data-action-ui-id="text-generation-composer"]');
    expect(composer).not.toBeNull();
    const editor = composer!.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"]',
    );
    expect(editor).not.toBeNull();
    await act(async () => {
      pressPlainEnter(editor!);
      await Promise.resolve();
    });

    expect(onSpawnDerivedNode).toHaveBeenCalledTimes(1);
    expect(onSpawnDerivedNode).toHaveBeenCalledWith(
      "text-filled-1",
      expect.objectContaining({
        text: "",
        generation: expect.objectContaining({ status: "running" }),
      }),
    );
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasTextGeneration).toMatchObject({
      nodeId: "text-derived-2",
    });
    // Source card only clears its prompt instruction, preserving its original text.
    expect(onPatch).toHaveBeenCalledWith("text-filled-1", { textInstruction: "" });
  });

  it("Failed empty HTML webpage card retries in-place instead of spawning a duplicate card", async () => {
    const failedEmptyPage: CanvasBasicNode = {
      id: "page-failed-empty",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "网页",
      artifactFormat: "html",
      generation: {
        requestId: "req-old-failed",
        status: "failed",
        previewPath: "outputs/pages/canvas-web-unwritten.html",
        error: "生成超时",
      },
    };
    const onPatch = vi.fn();
    const onSpawnDerivedNode = vi.fn(() => "should-not-be-called");
    await renderBasicNode(failedEmptyPage, onPatch, onSpawnDerivedNode);

    const editor = container.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"][aria-label="网页生成提示词"]',
    );
    expect(editor).not.toBeNull();
    await act(async () => {
      setComposerInputValue(editor!, "重新生成落地页");
    });
    await act(async () => {
      pressPlainEnter(editor!);
      await Promise.resolve();
    });

    expect(onSpawnDerivedNode).not.toHaveBeenCalled();
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasArtifactGeneration.nodeId).toBe("page-failed-empty");
  });

  it("PPT presentation card submits via canvasArtifactGeneration and clears input on Enter", async () => {
    const pptNode: CanvasBasicNode = {
      id: "ppt-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "演示文稿",
      artifactFormat: "presentation",
      text: "旧的 PPT 提示词",
    };
    await renderBasicNode(pptNode);

    const editor = container.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"][aria-label="演示文稿生成提示词"]',
    );
    expect(editor).not.toBeNull();
    expect(editor!.value).toBe("");

    await act(async () => {
      setComposerInputValue(editor!, "制作一页 Q4 产品发布会大纲");
    });
    await act(async () => {
      pressPlainEnter(editor!);
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasArtifactGeneration).toMatchObject({
      nodeId: "ppt-1",
      format: "presentation",
    });
    expect(editor!.value).toBe("");
  });

  it("renders awaiting_confirmation checkpoint CTA and resumes via useSavedPrompt without spawning a derived card", async () => {
    const ckptPage: CanvasBasicNode = {
      id: "page-ckpt",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "包豪斯官网",
      text: "做一个包豪斯展览官网",
      generation: {
        requestId: "req-ckpt-1",
        status: "awaiting_confirmation",
        previewPath: "outputs/pages/ckpt.html",
        detail: "蓝图与规范已就绪，可直接编辑左侧过程卡后继续生成",
      },
    };
    const onPatch = vi.fn();
    const onSpawnDerivedNode = vi.fn(() => "should-not-spawn");
    await renderBasicNode(ckptPage, onPatch, onSpawnDerivedNode);

    const continueBtn = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("按左侧蓝图继续生成"),
    );
    expect(continueBtn).toBeDefined();

    await act(async () => {
      continueBtn!.click();
      await Promise.resolve();
    });

    expect(onSpawnDerivedNode).not.toHaveBeenCalled();
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasArtifactGeneration.nodeId).toBe("page-ckpt");
  });

  it("Webpage card locks linked upstream chips while allowing removal of local + chips via onPatch", async () => {
    const onPatch = vi.fn();
    const onRemoveReference = vi.fn();
    const htmlNode: CanvasBasicNode = {
      id: "page-inline-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "网页",
      artifactFormat: "html",
      linkedAttachments: [
        {
          sourceNodeId: "img-src-1",
          name: "hero.png",
          path: "inputs/hero.png",
          mimeType: "image/png",
          size: 1200,
        },
        {
          sourceNodeId: "ds-src-1",
          name: "Linear Design System",
          path: "inputs/design-systems/linear-DESIGN.md",
          mimeType: "text/markdown",
          size: 800,
          content: "# Design",
        },
      ],
      localAttachments: [
        {
          sourceNodeId: "",
          name: "local-ref.png",
          path: "inputs/local-ref.png",
          mimeType: "image/png",
          size: 900,
        },
      ],
    };
    const flowNode = buildBasicCanvasNode({
      node: htmlNode,
      selected: true,
      onPatch,
      onRemoveReference,
      onRemove: vi.fn(),
      onDuplicate: vi.fn(),
      onPickImage: vi.fn(),
      onAddConnectedNode: vi.fn(),
    });
    const uiHost = createTestUiHost();
    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: "proj-test" }}>
            <CanvasUiHostProvider value={uiHost}>
              <BasicCanvasNode
                id={flowNode.id}
                type="basicCanvas"
                data={flowNode.data}
                selected={true}
                draggable={true}
                selectable={true}
                deletable={true}
                dragging={false}
                zIndex={1}
                isConnectable={true}
                positionAbsoluteX={0}
                positionAbsoluteY={0}
              />
            </CanvasUiHostProvider>
          </CanvasCompatProvider>
        </CanvasLocaleProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const composer = container.querySelector('[data-action-ui-id="webpage-generation-composer"]');
    expect(composer).not.toBeNull();
    expect(composer!.classList.contains("loom-card-composer")).toBe(true);
    const editor = composer!.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"]',
    );
    expect(editor).not.toBeNull();
    expect(editor!.querySelectorAll('[data-inline-token-kind="image"]')).toHaveLength(2);
    expect(editor!.querySelectorAll('[data-inline-token-kind="pill"]')).toHaveLength(1);

    // Linked upstream chips from canvas edges are locked (no remove button).
    expect(editor!.querySelector('button[aria-label*="hero.png"]')).toBeNull();
    expect(editor!.querySelector('button[aria-label*="Linear Design System"]')).toBeNull();

    // Local + chip is removable and updates localAttachments without breaking canvas edges.
    const removeLocalBtn = editor!.querySelector<HTMLButtonElement>(
      'button[aria-label*="local-ref.png"]',
    );
    expect(removeLocalBtn).not.toBeNull();
    await act(async () => {
      removeLocalBtn!.click();
    });
    expect(onPatch).toHaveBeenCalledWith("page-inline-1", { localAttachments: [] });
    expect(onRemoveReference).not.toHaveBeenCalled();
  });

  it("Text card shows unified CanvasCardComposer on selection (even with legacy textEntryMode edit) and submits via canvasTextGeneration", async () => {
    const textNode = {
      id: "text-1",
      kind: "text",
      x: 0,
      y: 0,
      width: 420,
      height: 520,
      title: "文本",
      textEntryMode: "edit",
      textInstruction: "写一段赛博朋克城市开场",
    } as CanvasBasicNode;
    const { onPatch } = await renderBasicNode(textNode);

    const starter = container.querySelector(".canvas-node-starter");
    expect(starter).not.toBeNull();
    expect(starter!.querySelector(".canvas-node-starter-title")?.textContent).toBe("空白文本");
    // Single-clicking the ticket card header must NOT jump into manual inline editing.
    const starterHead = starter!.querySelector<HTMLElement>(".canvas-node-starter-head")!;
    await act(async () => {
      starterHead.click();
    });
    expect(container.querySelector(".basic-text-inline-editor")).toBeNull();

    const composer = container.querySelector('[data-action-ui-id="text-generation-composer"]');
    expect(composer).not.toBeNull();
    expect(composer!.classList.contains("loom-card-composer")).toBe(true);
    const editor = container.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"][aria-label="文本生成提示词"]',
    );
    expect(editor).not.toBeNull();

    await act(async () => {
      pressPlainEnter(editor!);
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasTextGeneration).toMatchObject({ nodeId: "text-1" });
    expect(onPatch).toHaveBeenCalledWith(
      "text-1",
      expect.objectContaining({ textInstruction: "" }),
    );
  });

  it("Legacy storyboard card renders safely as a fallback card and opens into the unified timeline player", async () => {
    const onOpenTimeline = vi.fn();
    const storyboardNode: CanvasBasicNode = {
      id: "sb-1",
      kind: "storyboard",
      x: 0,
      y: 0,
      width: 360,
      height: 220,
      title: "历史镜头脚本",
      storyboard: {
        version: 1,
        aspectRatio: "16:9",
        visualStyle: "cinematic",
        referenceRoles: {},
        shots: [
          {
            id: "shot-1",
            description: "雨水夜景镜头，低机位推镜",
            shotSize: "中景",
            cameraMovement: "固定",
            durationSec: 4,
            dialogue: "",
            selectedImagePath: "outputs/images/shot-1.png",
          },
        ],
      },
    };
    const flowNode = buildBasicCanvasNode({
      node: storyboardNode,
      selected: true,
      onPatch: vi.fn(),
      onRemove: vi.fn(),
      onDuplicate: vi.fn(),
      onPickImage: vi.fn(),
      onAddConnectedNode: vi.fn(),
    });
    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: "proj-test" }}>
            <CanvasUiHostProvider value={createTestUiHost()}>
              <ClipEditorHostContext.Provider value={{ onOpenTimeline }}>
                <BasicCanvasNode
                  id={flowNode.id}
                  type="basicCanvas"
                  data={flowNode.data}
                  selected={true}
                  draggable={true}
                  selectable={true}
                  deletable={true}
                  dragging={false}
                  zIndex={1}
                  isConnectable={true}
                  positionAbsoluteX={0}
                  positionAbsoluteY={0}
                />
              </ClipEditorHostContext.Provider>
            </CanvasUiHostProvider>
          </CanvasCompatProvider>
        </CanvasLocaleProvider>,
      );
      await Promise.resolve();
    });

    expect(container.textContent).toContain("1 个镜头");
    const openBtn = container.querySelector<HTMLButtonElement>("button.basic-output-open");
    expect(openBtn).not.toBeNull();
    await act(async () => {
      openBtn!.click();
      await Promise.resolve();
    });
    expect(onOpenTimeline).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: "sb-1",
        title: "历史镜头脚本",
        timeline: expect.objectContaining({
          clips: [
            expect.objectContaining({
              id: "shot-1",
              kind: "image",
              path: "outputs/images/shot-1.png",
              duration: 4,
            }),
          ],
        }),
      }),
    );
  });

  async function renderSelectedImage(
    image: Partial<Parameters<typeof buildImageNode>[0]["image"]>,
  ) {
    const onGenerate = vi.fn().mockResolvedValue(undefined);
    const onUploadReference = vi.fn(async (file: File) => ({ path: file.name }));
    const flowNode = buildImageNode({
      image: {
        id: "img-1",
        name: "cat.png",
        src: "/api/loom/agents/chief/files?path=cat.png",
        x: 0,
        y: 0,
        status: "ready",
        ...image,
      },
      callbacks: {
        onReplace: vi.fn(),
        onDownload: vi.fn(),
        onGenerate,
        onTogglePrompt: vi.fn(),
        onRemove: vi.fn(),
        onDuplicate: vi.fn(),
        onRetry: vi.fn(),
        onRotate: vi.fn(),
        onCutout: vi.fn(),
        onAddToChat: vi.fn(),
        onSendAnnotatedToAI: vi.fn(),
        onAddConnectedNode: vi.fn(),
        onUploadReference,
        onCropCommit: vi.fn(),
        onAnnotationCommit: vi.fn(),
      },
    });
    const uiHost = createTestUiHost();

    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: "proj-test" }}>
            <CanvasUiHostProvider value={uiHost}>
              <ImageAssetNode
                id={flowNode.id}
                type="imageAsset"
                data={flowNode.data}
                selected={true}
                draggable={true}
                selectable={true}
                deletable={true}
                dragging={false}
                zIndex={1}
                isConnectable={true}
                positionAbsoluteX={0}
                positionAbsoluteY={0}
              />
            </CanvasUiHostProvider>
          </CanvasCompatProvider>
        </CanvasLocaleProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    return { onGenerate, onUploadReference };
  }

  it("shows imported inspiration as a material even when it has a seed prompt", async () => {
    await renderSelectedImage({
      chatSyncZone: "moodboard",
      prompt: "海报",
      ratio: "3:4",
    });
    expect(container.querySelector(".image-asset-media")).not.toBeNull();
    expect(container.querySelector(".image-asset-prompt-composer")).toBeNull();
    expect(container.querySelector("[data-image-drop-target]")).toBeNull();
  });

  it("keeps generated results editable and pastes image files into the focused composer", async () => {
    const { onUploadReference } = await renderSelectedImage({
      chatSyncZone: "moodboard",
      assetKind: "generated",
    });
    const editor = container.querySelector('[data-composer-input="true"]')!;
    const file = new File(["a"], "sample.png", { type: "image/png" });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [file] } });
    await act(async () => {
      editor.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      editor.dispatchEvent(paste);
    });
    expect(paste.defaultPrevented).toBe(true);
    expect(onUploadReference).toHaveBeenCalledExactlyOnceWith(file);
    expect(
      container.querySelector("[data-image-drop-target]")?.getAttribute("data-image-drop-target"),
    ).toBe("img-1");
  });

  it("Image follow-up card invokes direct image onGenerate (never main chat) and clears promptDraft", async () => {
    const { onGenerate } = await renderSelectedImage({ assetKind: "generated" });
    const editor = container.querySelector<HTMLDivElement & { value?: string }>(
      '[data-composer-input="true"][aria-label="图片生成提示词"]',
    );
    expect(editor).not.toBeNull();

    await act(async () => {
      setComposerInputValue(editor!, "给小猫加一副墨镜");
    });
    await act(async () => {
      pressPlainEnter(editor!);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onGenerate).toHaveBeenCalledWith(
      "img-1",
      expect.objectContaining({ prompt: "给小猫加一副墨镜" }),
    );
    expect(submitSpy).not.toHaveBeenCalled();
    expect(editor!.value).toBe("");
  });

  it("Image follow-up composer shows contextual placeholder cleanly in single-image mode and prepends current image as 图1 when other image refs exist", async () => {
    const callbacks = {
      onReplace: vi.fn(),
      onDownload: vi.fn(),
      onGenerate: vi.fn().mockResolvedValue(undefined),
      onTogglePrompt: vi.fn(),
      onRemove: vi.fn(),
      onDuplicate: vi.fn(),
      onRetry: vi.fn(),
      onRotate: vi.fn(),
      onCutout: vi.fn(),
      onAddToChat: vi.fn(),
      onSendAnnotatedToAI: vi.fn(),
      onAddConnectedNode: vi.fn(),
      onCropCommit: vi.fn(),
      onAnnotationCommit: vi.fn(),
    };
    const singleNode = buildImageNode({
      image: {
        id: "img-single",
        name: "cat.png",
        path: "assets/cat.png",
        src: "/api/loom/agents/chief/files?path=assets/cat.png",
        x: 0,
        y: 0,
        status: "ready",
      },
      callbacks,
    });
    const uiHost = createTestUiHost();

    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: "proj-test" }}>
            <CanvasUiHostProvider value={uiHost}>
              <ImageAssetNode
                id={singleNode.id}
                type="imageAsset"
                data={singleNode.data}
                selected={true}
                draggable={true}
                selectable={true}
                deletable={true}
                dragging={false}
                zIndex={1}
                isConnectable={true}
                positionAbsoluteX={0}
                positionAbsoluteY={0}
              />
            </CanvasUiHostProvider>
          </CanvasCompatProvider>
        </CanvasLocaleProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const singleComposer = container.querySelector(
      '[data-action-ui-id="image-asset-prompt-composer"]',
    );
    expect(singleComposer).not.toBeNull();
    expect(singleComposer!.textContent).toContain("基于当前图片修改或继续生成…");
    expect(singleComposer!.querySelectorAll('[data-inline-token-kind="image"]')).toHaveLength(0);

    const multiNode = buildImageNode({
      image: {
        id: "img-multi",
        name: "cat.png",
        path: "assets/cat.png",
        src: "/api/loom/agents/chief/files?path=assets/cat.png",
        x: 0,
        y: 0,
        status: "ready",
      },
      linkedAttachments: [
        {
          sourceNodeId: "img-ref-1",
          name: "sunglasses.png",
          path: "assets/sunglasses.png",
          mimeType: "image/png",
          size: 1200,
        },
      ],
      callbacks,
    });

    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: "proj-test" }}>
            <CanvasUiHostProvider value={uiHost}>
              <ImageAssetNode
                id={multiNode.id}
                type="imageAsset"
                data={multiNode.data}
                selected={true}
                draggable={true}
                selectable={true}
                deletable={true}
                dragging={false}
                zIndex={1}
                isConnectable={true}
                positionAbsoluteX={0}
                positionAbsoluteY={0}
              />
            </CanvasUiHostProvider>
          </CanvasCompatProvider>
        </CanvasLocaleProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const multiComposer = container.querySelector(
      '[data-action-ui-id="image-asset-prompt-composer"]',
    );
    const chips = Array.from(
      multiComposer!.querySelectorAll<HTMLElement>('[data-inline-token-kind="image"]'),
    );
    expect(chips).toHaveLength(2);
    expect(chips[0]?.textContent).toContain("图1");
    expect(chips[0]?.querySelector('[title*="当前图片"]')).not.toBeNull();
    expect(chips[0]?.querySelector('button[aria-label*="cat.png"]')).toBeNull();
    expect(chips[1]?.textContent).toContain("图2");
    expect(chips[1]?.querySelector('button[aria-label*="sunglasses.png"]')).toBeNull();
  });

  it("shows subtle streaming border and bottom pill while progressive HTML streams", async () => {
    const streamingPage: CanvasBasicNode = {
      id: "page-streaming-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "慢屿咖啡",
      artifactFormat: "html",
      generation: {
        requestId: "req-stream-1",
        status: "running",
        previewPath: "outputs/pages/stream-test.html",
      },
    };
    progressiveHtmlStreamStore.pushHtml(
      "page-streaming-1",
      "<html><body><main><h1>把日子慢慢冲开</h1></main></body></html>",
    );
    try {
      await renderBasicNode(streamingPage);
      const frame = container.querySelector<HTMLElement>(".basic-output-frame");
      const pill = container.querySelector<HTMLElement>(".basic-output-stream-pill");
      const wave = container.querySelector<HTMLElement>(
        '.canvas-generating-wave[data-wave-variant="revise"]',
      );
      expect(frame?.dataset.streaming).toBe("true");
      expect(wave).not.toBeNull();
      expect(pill).not.toBeNull();
      expect(pill?.textContent?.trim().length).toBeGreaterThan(0);
    } finally {
      progressiveHtmlStreamStore.clear("page-streaming-1");
    }
  });

  it("shows non-blocking polish pill and compact version switcher on unlocked versioned page card", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
        if (url.includes("/api/canvas/state")) {
          return new Response(JSON.stringify({ ok: true, state: {}, revision: 1 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (init?.method === "HEAD" && url.includes("landing.html")) {
          return new Response(null, { status: 200, headers: { etag: '"v2"' } });
        }
        if (url.includes(".loom/versions/page-v/v1.html")) {
          return new Response("<html><body><h1>Version 1</h1></body></html>", { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    const versionedPage: CanvasBasicNode = {
      id: "page-v",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "品牌官网",
      artifactFormat: "html",
      projectFilePath: "outputs/pages/landing.html",
      activeVersionId: "v2",
      resultHistory: [
        {
          id: "v1",
          version: 1,
          label: "初始生成",
          projectFilePath: ".loom/versions/page-v/v1.html",
        },
        {
          id: "v2",
          version: 2,
          label: "视觉自动精修",
          summary: "自动优化 2 处视觉细节",
          projectFilePath: ".loom/versions/page-v/v2.html",
        },
      ],
    };
    const onPatch = vi.fn();
    progressiveHtmlStreamStore.pushPolishingStatus("page-v", "正在自动精修细节…", "working");
    try {
      await renderBasicNode(versionedPage, onPatch);
      // Let HEAD preview probe resolve
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.querySelector(".canvas-result-history")).toBeNull();
      const polishPill = container.querySelector<HTMLElement>(
        '.basic-output-stream-pill[data-polish-phase="working"]',
      );
      expect(polishPill?.textContent).toContain("正在自动精修细节…");

      const versionTrigger = container.querySelector<HTMLButtonElement>(
        ".basic-output-version-trigger",
      );
      expect(versionTrigger).not.toBeNull();
      expect(versionTrigger?.textContent).toContain("v2");

      await act(async () => {
        versionTrigger!.click();
      });
      const menuItems = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".basic-output-version-item"),
      );
      expect(menuItems).toHaveLength(2);
      expect(menuItems[0]?.textContent).toContain("v2 · 视觉自动精修");
      expect(menuItems[1]?.textContent).toContain("v1 · 初始生成");

      await act(async () => {
        menuItems[1]!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onPatch).toHaveBeenCalledWith("page-v", { activeVersionId: "v1" });
      expect(container.querySelector(".basic-output-variants-trigger")).toBeNull();
    } finally {
      progressiveHtmlStreamStore.clearPolishingStatus("page-v");
    }
  });

  it("renders dragged persisted artifact immediately as ready while HEAD with credentials: include is still pending", async () => {
    let resolveHead!: (res: Response) => void;
    const headCalls: Array<{ url: string; credentials?: RequestCredentials }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
        if (init?.method === "HEAD") {
          headCalls.push({ url, credentials: init.credentials });
          return new Promise<Response>((resolve) => {
            resolveHead = resolve;
          });
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }),
    );

    const draggedArtifactNode: CanvasBasicNode = {
      id: "basic-artifact-drag-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "工业史档案",
      artifactFormat: "html",
      projectFilePath: "outputs/pages/industrial.html",
      artifact: {
        id: "project-file:outputs/pages/industrial.html",
        projectId: "proj-test",
        title: "工业史档案",
        summary: "网页产物 · 14.7 KB",
        renderer: "html",
        preview: { artifactFormat: "html" },
        resource: {
          kind: "project-file",
          path: "outputs/pages/industrial.html",
          mimeType: "text/html",
        },
        capabilities: ["edit", "export", "download"],
        status: "ready",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    };

    await renderBasicNode(draggedArtifactNode);

    // Even before HEAD resolves, card must NOT flash the empty AI draft surface.
    expect(container.textContent).not.toContain("进入详情可视化精修，或在下方让 AI 生成网页");
    expect(container.querySelector('[data-testid="canvas-preview-loading"]')).toBeNull();
    expect(container.querySelector("iframe.basic-output-live-preview")).not.toBeNull();
    expect(headCalls.length).toBeGreaterThanOrEqual(1);
    expect(headCalls[0]?.credentials).toBe("include");

    await act(async () => {
      resolveHead(new Response(null, { status: 200, headers: { etag: '"ind-1"' } }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector("iframe.basic-output-live-preview")).not.toBeNull();
  });

  it("transitions persisted artifact to missing state on 404 without showing empty draft or overwriting on detail click", async () => {
    const createWebPageFile = vi.fn(async () => undefined);
    const openArtifactSpy = vi.fn(async () => undefined);
    setArtifactOpener(openArtifactSpy);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "HEAD") {
          return new Response(null, { status: 404 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    const missingArtifactNode: CanvasBasicNode = {
      id: "basic-artifact-missing-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "已删除网页",
      artifactFormat: "html",
      projectFilePath: "outputs/pages/deleted.html",
      artifact: {
        id: "project-file:outputs/pages/deleted.html",
        projectId: "proj-test",
        title: "已删除网页",
        summary: "网页产物 · 10 KB",
        renderer: "html",
        preview: { artifactFormat: "html" },
        resource: {
          kind: "project-file",
          path: "outputs/pages/deleted.html",
          mimeType: "text/html",
        },
        capabilities: ["edit", "export", "download"],
        status: "ready",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    };

    await renderBasicNode(missingArtifactNode, vi.fn(), undefined, { createWebPageFile });

    expect(container.querySelector('[data-testid="canvas-preview-missing"]')).not.toBeNull();
    expect(container.textContent).toContain("文件不存在或已被移动");
    expect(container.textContent).not.toContain("进入详情可视化精修，或在下方让 AI 生成网页");

    const frame = container.querySelector(".basic-output-frame");
    await act(async () => {
      frame?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      await Promise.resolve();
    });
    expect(createWebPageFile).not.toHaveBeenCalled();
    expect(openArtifactSpy).not.toHaveBeenCalled();
  });

  it("keeps genuinely empty draft page card in empty state when no project file exists", async () => {
    const emptyDraftNode: CanvasBasicNode = {
      id: "basic-draft-1",
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "新建网页",
      artifactFormat: "html",
    };

    await renderBasicNode(emptyDraftNode);

    expect(container.textContent).toContain("进入详情可视化精修，或在下方让 AI 生成网页");
    expect(container.querySelector('[data-testid="canvas-preview-missing"]')).toBeNull();
    expect(container.querySelector('[data-testid="canvas-preview-loading"]')).toBeNull();
  });

  it("double-buffers streaming preview into final preview without unmounting stream iframe or flashing blank", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "HEAD") {
          return new Response(null, { status: 200, headers: { etag: '"v1"' } });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    let fireVisualReady: (() => void) | undefined;
    const uiHostOverride: Partial<CanvasUiHost> = {
      renderArtifactPreview: ({ src, onVisualReady }) => {
        fireVisualReady = onVisualReady;
        return (
          <div data-testid="final-preview-host" data-src={src}>
            final-preview
          </div>
        );
      },
    };

    const cardId = "basic-handoff-page-1";
    progressiveHtmlStreamStore.pushHtml(
      cardId,
      "<!doctype html><html><body><section><h1>Streaming Hero</h1></section></body></html>",
      "正在实时构建页面…",
    );

    const runningNode: CanvasBasicNode = {
      id: cardId,
      kind: "page",
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: "流式交接测试",
      artifactFormat: "html",
      generation: {
        requestId: "req-handoff-1",
        status: "running",
        previewPath: "outputs/pages/handoff.html",
      },
    };

    await renderBasicNode(runningNode, vi.fn(), undefined, uiHostOverride);

    const streamIframeDuringRun = container.querySelector<HTMLIFrameElement>(
      "iframe.basic-output-live-preview",
    );
    expect(streamIframeDuringRun).not.toBeNull();
    expect(container.querySelector('[data-testid="final-preview-host"]')).toBeNull();

    // Backend commits v1 and flips generation.status -> "succeeded"
    const completedNode: CanvasBasicNode = {
      ...runningNode,
      projectFilePath: "outputs/pages/handoff.html",
      artifact: {
        id: "project-file:outputs/pages/handoff.html",
        projectId: "proj-test",
        title: "流式交接测试",
        summary: "网页产物",
        renderer: "html",
        preview: { artifactFormat: "html" },
        resource: {
          kind: "project-file",
          path: "outputs/pages/handoff.html",
          mimeType: "text/html",
        },
        capabilities: ["edit", "export", "download"],
        status: "ready",
        updatedAt: "2026-12-16T00:00:00.000Z",
      },
      generation: {
        requestId: "req-handoff-1",
        status: "succeeded",
        previewPath: "outputs/pages/handoff.html",
      },
    };

    await renderBasicNode(completedNode, vi.fn(), undefined, uiHostOverride);

    // Same streaming iframe instance stays mounted underneath while final preview loads at opacity: 0
    const streamIframeDuringHandoff = container.querySelector<HTMLIFrameElement>(
      "iframe.basic-output-live-preview",
    );
    expect(streamIframeDuringHandoff).toBe(streamIframeDuringRun);
    const finalHost = container.querySelector<HTMLElement>('[data-testid="final-preview-host"]');
    expect(finalHost).not.toBeNull();
    expect(finalHost?.parentElement?.style.opacity).toBe("0");
    expect(typeof fireVisualReady).toBe("function");

    // Once final preview paints and signals visual readiness, handoff lifts cleanly
    await act(async () => {
      fireVisualReady?.();
      await Promise.resolve();
    });
    expect(container.querySelector("iframe.basic-output-live-preview")).toBeNull();
    expect(finalHost?.parentElement?.style.opacity).toBe("");
    expect(finalHost?.parentElement?.style.position).toBe("absolute");
  });

  it("keeps PPT presentation card dimensions locked with zero height/width jump across generating -> done", () => {
    const callbacks = {
      onPatch: vi.fn(),
      onDuplicate: vi.fn(),
      onRemove: vi.fn(),
      onPickImage: vi.fn(),
      onAddConnectedNode: vi.fn(),
    };
    const legacyGenerating = buildBasicCanvasNode({
      node: {
        id: "ppt-legacy-1",
        kind: "page",
        artifactFormat: "presentation",
        title: "季度汇报",
        x: 120,
        y: 80,
        width: 640,
        height: 360,
        generation: { requestId: "r-1", status: "running" },
      },
      ...callbacks,
    });
    const legacyDone = buildBasicCanvasNode({
      node: {
        id: "ppt-legacy-1",
        kind: "page",
        artifactFormat: "presentation",
        title: "季度汇报",
        x: 120,
        y: 80,
        width: 640,
        height: 360,
        projectFilePath: "outputs/presentations/q4.html",
      },
      ...callbacks,
    });
    // Previously `legacyGenerating` rendered 640x300 then jumped +60px to 640x360 on completion!
    expect(legacyGenerating.width).toBe(640);
    expect(legacyGenerating.height).toBe(360);
    expect(legacyDone.width).toBe(640);
    expect(legacyDone.height).toBe(360);

    // Truly empty legacy 640x360 draft normalizes BOTH width & height as a 16:9 pair (534x300)
    const legacyEmpty = buildBasicCanvasNode({
      node: {
        id: "ppt-legacy-empty",
        kind: "page",
        artifactFormat: "presentation",
        title: "演示文稿",
        x: 120,
        y: 80,
        width: 640,
        height: 360,
      },
      ...callbacks,
    });
    expect(legacyEmpty.width).toBe(534);
    expect(legacyEmpty.height).toBe(300);
  });
});
