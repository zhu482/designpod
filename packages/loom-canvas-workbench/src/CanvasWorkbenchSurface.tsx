"use client";
import "./canvas-workbench.css";
import type { ClipEditorHost } from "./platform/clip-editor-host";
import { ClipEditorHostContext } from "./platform/clip-editor-host";

/**
 * DA 与 OEM 产品的统一画布宿主。
 *
 * 职责边界很窄——**只做注入和包裹，不做业务**：
 * 1. 注入运行时上下文（projectId + Workspace 身份），供画布 API 拼真实路径；
 * 2. 注入宿主能力（AI 任务提交、附件暂存、视图导航），替换原版的 iframe 桥；
 * 3. 挂上 `.canvas-workbench` 作用域根，让画布领域样式生效且不外溢；
 * 4. 套上原版的状态 Provider，把画布状态落到 DA daemon。
 *
 * 画布和存储共用一套标准。
 */

import type { WorkspaceCollabContext } from "@designpod/canvas-contracts";
import { memo, useMemo } from "react";
import type { ViewName } from "./app/router";
import { setViewNavigator } from "./app/router";
import { resolveCanvasLocale } from "./locales/node-catalog";
import type {
  AgentTaskDisplay,
  CanvasArtifactGenerationResult,
  CanvasTextGenerationResult,
  HostConversationMessage,
} from "./platform/agent-bridge";
import {
  setAgentTaskSubmitter,
  setHostChatAttachmentStager,
  setHostConversationReader,
} from "./platform/agent-bridge";
import { setCanvasHostContext } from "./platform/api-base";
import type { ArtifactOpener, TextDocumentOpener } from "./platform/artifact-bridge";
import { setArtifactOpener, setTextDocumentOpener } from "./platform/artifact-bridge";
import { CanvasSurfaceProvider } from "./platform/canvas-compat";
import { CanvasLocaleProvider } from "./platform/canvas-locale";
import type { CanvasObjectReference } from "./platform/object-bridge";
import { setCanvasObjectStager } from "./platform/object-bridge";
import type { CanvasUiHost } from "./platform/ui-host";
import { CanvasUiHostProvider } from "./platform/ui-host";
import type { CanvasWorkflowBridge } from "./platform/workflow-bridge";
import { CanvasWorkflowBridgeProvider } from "./platform/workflow-bridge";
import Workbench from "./Workbench";
import type { CanvasArtifactLaunchRequest } from "./workbench/canvas-artifact";
import type { CanvasNodeCreationRequest } from "./workbench/canvas-node-catalog";
import type { CanvasImageGenerationLaunchRequest } from "./workbench/image-generation-launch";
import type { CanvasPresentationGenerationLaunchRequest } from "./workbench/presentation-generation-launch";
export type CanvasWorkbenchSurfaceProps = {
  clipEditor?: import("./platform/clip-editor-host").ClipEditorHost;
  nodeCreationRequest?: CanvasNodeCreationRequest | null;
  onNodeCreationConsumed?: (nonce: string, nodeId: string) => void;
  projectId: string;
  /** Active Loom sub-project ID (e.g. 'default' or 'proj-xxx') used for SSE incremental delta routing. */
  canvasProjectId?: string;
  onInteractionActiveChange?: (active: boolean) => void;
  /** 宿主提供公共 Popover / Dialog 壳，画板包只保留领域内容。 */
  uiHost: CanvasUiHost;
  /** Host-provided Workflows bridge for two-way canvas <-> workflow packaging. */
  workflowBridge?: CanvasWorkflowBridge | null;
  /** Active product locale. Omitted keeps the historical Chinese canvas chrome. */
  locale?: string | null;
  preview?: { state: Record<string, unknown>; files: Record<string, string> };
  businessModules?: readonly string[];
  disabledMediaProviders?: readonly string[];
  /** 宿主当前 Agent；只用于画布内尚未手动选择过的能力默认值。 */
  activeAgentId?: string;
  workspaceContext?: WorkspaceCollabContext | null;
  /**
   * 把画布生成的 AI 指令交给宿主的对话运行时执行。
   *
   * 原版靠 `postMessage` 递给外层 iframe；原生挂载后由宿主直接接管。
   */
  onSubmitAgentTask?: (
    text: string,
    display?: AgentTaskDisplay,
    attachments?: File[],
  ) => Promise<void>;
  /** 把画布图片暂存到当前对话输入框，不直接发送。 */
  onStageChatAttachments?: (attachments: File[]) => Promise<void>;
  onStageCanvasObject?: (reference: CanvasObjectReference) => void;
  /**
   * 读宿主当前对话的全部消息，供建档时归档原始指令与澄清问答（脚本提取，
   * 禁止 AI 总结改写）。不传则归档跳过，不阻断建档。
   */
  readHostConversation?: () => HostConversationMessage[];
  /** 画布内的「返回首页」等导航动作交回宿主路由。 */
  onNavigate?: (view: ViewName, extra?: Record<string, string>) => void;
  /** 打开最终产物对应的项目文件或实时产物 Tab。 */
  onOpenArtifact?: ArtifactOpener;
  /** 创建或聚焦画布文本节点绑定的 Markdown 文档，并返回文档真实内容。 */
  onOpenTextDocument?: TextDocumentOpener;
  /** Terminal host-chat responses ready to be applied to their bound nodes. */
  textGenerationResults?: CanvasTextGenerationResult[];
  artifactGenerationResults?: CanvasArtifactGenerationResult[];
  /** Ephemeral live progress; never persisted into the canvas document. */
  artifactGenerationProgress?: CanvasArtifactGenerationResult[];
  /** One-shot request from a generator to place its completed output onto the canvas. */
  artifactLaunchRequest?: CanvasArtifactLaunchRequest | null;
  onArtifactLaunchConsumed?: (nonce: string) => void;
  /** One-shot Home -> canvas image task, executed by the normal image card. */
  imageGenerationLaunchRequest?: CanvasImageGenerationLaunchRequest | null;
  onImageGenerationLaunchConsumed?: (nonce: string) => void;
  /** One-shot Home -> canvas PPT task, executed by the normal PPT card. */
  presentationGenerationLaunchRequest?: CanvasPresentationGenerationLaunchRequest | null;
  onPresentationGenerationLaunchConsumed?: (nonce: string) => void;
};

const EMPTY_STRING_ARRAY: readonly string[] = [];
const EMPTY_CLIP_EDITOR: ClipEditorHost = {};

export const CanvasWorkbenchSurface = memo(function CanvasWorkbenchSurface({
  projectId,
  canvasProjectId,
  onInteractionActiveChange,
  uiHost,
  workflowBridge,
  locale,
  activeAgentId,
  workspaceContext,
  onSubmitAgentTask,
  onStageChatAttachments,
  onStageCanvasObject,
  readHostConversation,
  onNavigate,
  onOpenArtifact,
  onOpenTextDocument,
  clipEditor,
  nodeCreationRequest,
  onNodeCreationConsumed,
  textGenerationResults,
  artifactGenerationResults,
  artifactGenerationProgress,
  artifactLaunchRequest,
  onArtifactLaunchConsumed,
  imageGenerationLaunchRequest,
  onImageGenerationLaunchConsumed,
  presentationGenerationLaunchRequest,
  onPresentationGenerationLaunchConsumed,
  preview,
  businessModules = EMPTY_STRING_ARRAY,
  disabledMediaProviders = EMPTY_STRING_ARRAY,
}: CanvasWorkbenchSurfaceProps) {
  // 注入发生在**渲染阶段**，而不是 useEffect 里。
  //
  // 这是必须的：React 的 effect 是自底向上跑的，子组件（如 Workbench 里的
  // FlowHome）的挂载 effect 早于本组件的 effect，那时若上下文还没就位，
  // 子树的 projectApiFetch 会直接抛 "host context is not initialized"。
  //
  // 同理，这里**不做**卸载清空。清空看似干净，实际会开一个致命的空窗：
  // StrictMode 与 Fast Refresh 都会「挂载 → 清理 → 再挂载」，而卸载清理跑在
  // 子组件 effect 之后，于是刚注入好的上下文被随后的清理抹掉，下一轮子树请求
  // 立刻炸。上下文是按 projectId 幂等覆盖的模块级单例，读它的只有画布子树，
  // 留着不清不会污染任何人——留着才是对的。
  const canvasHostContext = useMemo(() => {
    const context = {
      projectId,
      ...(canvasProjectId ? { canvasProjectId } : {}),
      workspaceContext,
      businessModules,
      disabledMediaProviders,
      preview,
    };
    setCanvasHostContext(context);
    return context;
  }, [
    projectId,
    canvasProjectId,
    workspaceContext,
    businessModules,
    disabledMediaProviders,
    preview,
  ]);

  useMemo(() => {
    setAgentTaskSubmitter(onSubmitAgentTask ?? null);
    setHostChatAttachmentStager(onStageChatAttachments ?? null);
    setCanvasObjectStager(onStageCanvasObject ?? null);
    setHostConversationReader(readHostConversation ?? null);
    setViewNavigator(onNavigate ?? null);
    setArtifactOpener(onOpenArtifact ?? null);
    setTextDocumentOpener(onOpenTextDocument ?? null);
  }, [
    onSubmitAgentTask,
    onStageChatAttachments,
    onStageCanvasObject,
    readHostConversation,
    onNavigate,
    onOpenArtifact,
    onOpenTextDocument,
  ]);

  return (
    <div
      className="canvas-workbench"
      data-testid="canvas-workbench-surface"
      data-locale={resolveCanvasLocale(locale)}
    >
      <CanvasLocaleProvider locale={locale}>
        <ClipEditorHostContext.Provider value={clipEditor ?? EMPTY_CLIP_EDITOR}>
          <CanvasUiHostProvider value={uiHost}>
            <CanvasWorkflowBridgeProvider bridge={workflowBridge}>
              <CanvasSurfaceProvider
                key={projectId}
                requestContext={canvasHostContext}
                snapshot={preview?.state}
                onInteractionActiveChange={onInteractionActiveChange}
              >
                <Workbench
                  activeAgentId={activeAgentId}
                  nodeCreationRequest={nodeCreationRequest}
                  onNodeCreationConsumed={onNodeCreationConsumed}
                  artifactLaunchRequest={artifactLaunchRequest}
                  onArtifactLaunchConsumed={onArtifactLaunchConsumed}
                  imageGenerationLaunchRequest={imageGenerationLaunchRequest}
                  onImageGenerationLaunchConsumed={onImageGenerationLaunchConsumed}
                  presentationGenerationLaunchRequest={presentationGenerationLaunchRequest}
                  onPresentationGenerationLaunchConsumed={onPresentationGenerationLaunchConsumed}
                  textGenerationResults={textGenerationResults}
                  artifactGenerationResults={artifactGenerationResults}
                  artifactGenerationProgress={artifactGenerationProgress}
                />
              </CanvasSurfaceProvider>
            </CanvasWorkflowBridgeProvider>
          </CanvasUiHostProvider>
        </ClipEditorHostContext.Provider>
      </CanvasLocaleProvider>
    </div>
  );
});

export default CanvasWorkbenchSurface;
