// @vitest-environment jsdom

import { act } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  Handle: () => null,
  NodeResizer: () => null,
  useReactFlow: () => ({}),
  useNodeId: () => 'node-test',
  useStore: (selector?: (state: { transform: [number, number, number] }) => unknown) =>
    typeof selector === 'function' ? selector({ transform: [0, 0, 1] }) : undefined,
}));

import { setAgentTaskSubmitter } from '../platform/agent-bridge';
import { setCanvasHostContext } from '../platform/api-base';
import { CanvasCompatProvider } from '../platform/canvas-compat';
import { CanvasLocaleProvider } from '../platform/canvas-locale';
import { CanvasUiHostProvider, type CanvasUiHost } from '../platform/ui-host';
import { BasicCanvasNode, buildBasicCanvasNode, type CanvasBasicNode } from './BasicCanvasNode';
import { ImageAssetNode, buildImageNode } from './ImageAssetNode';

function createTestUiHost(): CanvasUiHost {
  return {
    renderPopover: ({ trigger }) => <>{trigger}</>,
    renderHoverCard: ({ trigger }) => <>{trigger}</>,
    renderDialog: () => null,
    renderMenu: ({ trigger }) => <>{trigger}</>,
    renderTabs: ({ items, value, onValueChange }) => (
      <div>
        {items.map(item => (
          <button key={item.value} type="button" onClick={() => onValueChange(item.value)}>
            {item.label}
          </button>
        ))}
        <span>{value}</span>
      </div>
    ),
  };
}

function setTextareaValue(textarea: HTMLTextAreaElement, nextValue: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(textarea, nextValue);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function pressPlainEnter(textarea: HTMLTextAreaElement) {
  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  );
}

describe('All canvas card composers & silent submissions', () => {
  let container: HTMLDivElement;
  let root: Root;
  let submitSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    setCanvasHostContext({ projectId: 'proj-test' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    submitSpy = vi.fn().mockResolvedValue(undefined);
    setAgentTaskSubmitter(submitSpy as unknown as Parameters<typeof setAgentTaskSubmitter>[0]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
        if (url.includes('/api/canvas/state')) {
          return new Response(
            JSON.stringify({ ok: true, state: {}, revision: 1 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(null, { status: 404 });
      }),
    );
  });

  afterEach(() => {
    setAgentTaskSubmitter(null);
    setCanvasHostContext(null);
    vi.unstubAllGlobals();
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  async function renderBasicNode(node: CanvasBasicNode, onPatch = vi.fn()) {
    const flowNode = buildBasicCanvasNode({
      node,
      selected: true,
      onPatch,
      onRemove: vi.fn(),
      onDuplicate: vi.fn(),
      onPickImage: vi.fn(),
      onAddConnectedNode: vi.fn(),
    });
    const uiHost = createTestUiHost();
    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: 'proj-test' }}>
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

  it('HTML webpage card submits with canvasArtifactGeneration, clears input, does not refill node.text, and forwards sourcePath on follow-up edit', async () => {
    const htmlNode: CanvasBasicNode = {
      id: 'page-1',
      kind: 'page',
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: '网页',
      artifactFormat: 'html',
      text: '上一轮保存的提示词',
      projectFilePath: 'outputs/pages/canvas-web-v1.html',
    };
    const onPatch = vi.fn();
    await renderBasicNode(htmlNode, onPatch);

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="网页生成提示词"]',
    );
    expect(textarea).not.toBeNull();
    // Stale node.text must NOT be mirrored into the card input box.
    expect(textarea!.value).toBe('');

    await act(async () => {
      setTextareaValue(textarea!, '把顶部导航改成深色风格');
    });
    await act(async () => {
      pressPlainEnter(textarea!);
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasArtifactGeneration).toMatchObject({
      nodeId: 'page-1',
      format: 'html',
      sourcePath: 'outputs/pages/canvas-web-v1.html',
    });
    expect(display.canvasArtifactGeneration.outputPath).toMatch(/^outputs\/pages\/canvas-web-/);
    // Card textarea clears immediately and stays empty after parent state updates.
    expect(textarea!.value).toBe('');
  });

  it('PPT presentation card submits via canvasArtifactGeneration and clears input on Enter', async () => {
    const pptNode: CanvasBasicNode = {
      id: 'ppt-1',
      kind: 'page',
      x: 0,
      y: 0,
      width: 640,
      height: 496,
      title: '演示文稿',
      artifactFormat: 'presentation',
      text: '旧的 PPT 提示词',
    };
    await renderBasicNode(pptNode);

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="演示文稿生成提示词"]',
    );
    expect(textarea).not.toBeNull();
    expect(textarea!.value).toBe('');

    await act(async () => {
      setTextareaValue(textarea!, '制作一页 Q4 产品发布会大纲');
    });
    await act(async () => {
      pressPlainEnter(textarea!);
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasArtifactGeneration).toMatchObject({
      nodeId: 'ppt-1',
      format: 'presentation',
    });
    expect(textarea!.value).toBe('');
  });

  it('Text card submits via canvasTextGeneration and clears textInstruction on patch', async () => {
    const textNode: CanvasBasicNode = {
      id: 'text-1',
      kind: 'text',
      x: 0,
      y: 0,
      width: 420,
      height: 520,
      title: '文本',
      textInstruction: '写一段赛博朋克城市开场',
    };
    const { onPatch } = await renderBasicNode(textNode);

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="文本生成提示词"]',
    );
    expect(textarea).not.toBeNull();

    await act(async () => {
      pressPlainEnter(textarea!);
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasTextGeneration).toMatchObject({ nodeId: 'text-1' });
    expect(onPatch).toHaveBeenCalledWith(
      'text-1',
      expect.objectContaining({ textInstruction: '' }),
    );
  });

  it('Storyboard card submits with outputKind storyboard and clears storyboardPrompt', async () => {
    const storyboardNode: CanvasBasicNode = {
      id: 'sb-1',
      kind: 'storyboard',
      x: 0,
      y: 0,
      width: 420,
      height: 520,
      title: '镜头脚本',
      storyboardEntryMode: 'generate',
      storyboardPrompt: '雨水夜景镜头，低机位推镜',
    };
    const { onPatch } = await renderBasicNode(storyboardNode);

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="分镜生成补充信息"]',
    );
    expect(textarea).not.toBeNull();

    await act(async () => {
      pressPlainEnter(textarea!);
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [, display] = submitSpy.mock.calls[0]!;
    expect(display.canvasTextGeneration).toMatchObject({
      nodeId: 'sb-1',
      outputKind: 'storyboard',
    });
    expect(onPatch).toHaveBeenCalledWith(
      'sb-1',
      expect.objectContaining({ storyboardPrompt: '' }),
    );
  });

  it('Image follow-up card invokes direct image onGenerate (never main chat) and clears promptDraft', async () => {
    const onGenerate = vi.fn().mockResolvedValue(undefined);
    const flowNode = buildImageNode({
      image: {
        id: 'img-1',
        name: 'cat.png',
        src: '/api/loom/agents/chief/files?path=cat.png',
        x: 0,
        y: 0,
        status: 'ready',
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
        onCropCommit: vi.fn(),
        onAnnotationCommit: vi.fn(),
      },
    });
    const uiHost = createTestUiHost();

    await act(async () => {
      root.render(
        <CanvasLocaleProvider locale="zh-CN">
          <CanvasCompatProvider requestContext={{ projectId: 'proj-test' }}>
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

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="图片生成提示词"]',
    );
    expect(textarea).not.toBeNull();

    await act(async () => {
      setTextareaValue(textarea!, '给小猫加一副墨镜');
    });
    await act(async () => {
      pressPlainEnter(textarea!);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onGenerate).toHaveBeenCalledWith(
      'img-1',
      expect.objectContaining({ prompt: '给小猫加一副墨镜' }),
    );
    expect(submitSpy).not.toHaveBeenCalled();
    expect(textarea!.value).toBe('');
  });
});
