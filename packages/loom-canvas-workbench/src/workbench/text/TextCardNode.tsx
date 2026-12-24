"use client";

import { Button } from "@designpod/canvas-components";
import type { ArtifactDescriptor } from "@designpod/canvas-contracts";
import {
  countTextDocumentChars,
  isPdfDocumentSource,
  resolveTextDocumentTitle,
  resolveWordDocumentBadge,
} from "@designpod/canvas-contracts";
import type { Node, NodeProps } from "@xyflow/react";
import { Handle, NodeResizer, Position } from "@xyflow/react";
import { Maximize2, Pencil } from "lucide-react";
import React from "react";
import { bn } from "../../locales/basic-node";
import { cr } from "../../locales/canvas-remainder";
import { submitAgentTask } from "../../platform/agent-bridge";
import { getCanvasHostContext, projectFileUrl } from "../../platform/api-base";
import { openArtifact, openTextDocument } from "../../platform/artifact-bridge";
import { resolveSavedCardPrompt } from "../../platform/canvas-card-retry";
import { useCanvasLocale } from "../../platform/canvas-locale";
import { useCanvasUiHost } from "../../platform/ui-host";
import { Icon } from "../../ui/Icon";
import type { BasicCanvasNodeData, CanvasBasicNode } from "../BasicCanvasNode";
import { CanvasNodeLabel } from "../BasicCanvasNode";
import { CanvasCardMoreMenu } from "../CanvasCardMoreMenu";
import { CanvasEditableTitle, handleCanvasCardKeyDown } from "../CanvasCardPrimitives";
import { useIsCanvasComposerOwner } from "../CanvasComposerChrome";
import { CanvasFailedState } from "../CanvasFailedState";
import { CanvasGeneratingWave } from "../CanvasGeneratingWave";
import { CanvasNodeSourceHandle } from "../CanvasNodeSourceHandle";
import { CanvasNodeStarter, CanvasTicketFooter } from "../CanvasNodeStarter";
import { CanvasOutputFrame, CanvasOutputStatus } from "../CanvasOutputNode";
import { useCanvasRenderDetail } from "../CanvasRenderPolicy";
import { resolveWorkflowStepFailure } from "../CanvasWorkflowStepBadge";
import { useRegisterCascadeRunner } from "../canvas-cascade-refresh";
import { CANVAS_INPUT_SELECTOR } from "../canvas-interaction";
import type { CanvasLinkedAttachment } from "../canvas-linked-attachments";
import {
  linkedAttachmentsFingerprint,
  mergeCanvasAttachments,
  reorderAttachmentPaths,
} from "../canvas-linked-attachments";
import { excludedCanvasDownstreamKinds } from "../canvas-node-catalog";
import type { ImageConnectedNodeKind } from "../ImageAssetNode";
import { canvasTextDocumentPath } from "../model/canvas-text-files";
import { ResultCard } from "../ResultCard";
import type { InlineCanvasAttachmentItem } from "../useInlineCanvasTokens";
import { useInlineAttachmentEditor } from "../useInlineCanvasTokens";
import { TextCardSharedActions } from "./TextCardActions";
import { TextCardComposer } from "./TextCardComposer";
import { TextCardInlineEditor } from "./TextCardInlineEditor";
import {
  resolveTextCardUiState,
  TEXT_CARD_DEFAULT_HEIGHT,
  TEXT_CARD_DEFAULT_WIDTH,
} from "./text-card-state";
import { useTextCardStream } from "./text-stream-store";

function safeProjectFileUrl(relativePath: string | undefined): string {
  if (!relativePath?.trim()) return "";
  try {
    return projectFileUrl(relativePath);
  } catch {
    return "";
  }
}

function isUpstreamStale(node: CanvasBasicNode, hasOutput: boolean): boolean {
  if (!hasOutput || !node.lastGeneratedInputsHash) return false;
  const linked = node.linkedAttachments || [];
  if (linked.length === 0) return false;
  return linkedAttachmentsFingerprint(linked) !== node.lastGeneratedInputsHash;
}

async function loadLinkedAttachmentFile(attachment: CanvasLinkedAttachment): Promise<File> {
  if (attachment.validationError) throw new Error(attachment.validationError);
  const ensureTextFileName = (rawName: string, mimeType: string) => {
    const trimmed = rawName.trim() || "document";
    if (/\.[a-z0-9]{1,8}$/i.test(trimmed)) return trimmed;
    if (mimeType === "text/markdown" || mimeType === "text/plain" || !mimeType) {
      return `${trimmed}.md`;
    }
    return trimmed;
  };
  if (attachment.content !== undefined) {
    const mimeType = attachment.mimeType || "text/markdown";
    return new File([attachment.content], ensureTextFileName(attachment.name, mimeType), {
      type: mimeType,
    });
  }
  const response = await fetch(projectFileUrl(attachment.path), { credentials: "include" });
  if (!response.ok) {
    throw new Error(bn().prompts.linkedAttachmentHttp(attachment.name, response.status));
  }
  const blob = await response.blob();
  const mimeType = attachment.mimeType || blob.type || "text/markdown";
  return new File([blob], ensureTextFileName(attachment.name, mimeType), {
    type: mimeType,
  });
}

function CanvasPdfCardSurface({
  filePath,
  title,
  selected,
  onPageCount,
}: {
  readonly filePath: string;
  readonly title: string;
  readonly selected?: boolean;
  readonly onPageCount?: (count: number) => void;
}) {
  const { nearby } = useCanvasRenderDetail();
  const isZh = useCanvasLocale() === "zh-CN";
  const uiHost = useCanvasUiHost();
  if (uiHost?.renderPdfPreview) {
    return <>{uiHost.renderPdfPreview({ filePath, title, selected, nearby, onPageCount })}</>;
  }
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        width: "100%",
        height: "100%",
        minHeight: 160,
        padding: 20,
        textAlign: "center",
        color: "#475569",
        background: "#ffffff",
      }}
    >
      <Icon name="file" size={24} />
      <span style={{ fontSize: 13, fontWeight: 600, color: "#0f172a", wordBreak: "break-word" }}>
        {title}
      </span>
      <span style={{ fontSize: 11.5, color: "#64748b" }}>{isZh ? "PDF 文档" : "PDF Document"}</span>
    </div>
  );
}

export function TextArtifactNode({
  data,
  selected,
}: Pick<NodeProps<Node<BasicCanvasNodeData>>, "data" | "selected">) {
  const item = data.node;
  const isZh = useCanvasLocale() === "zh-CN";
  const textUiHost = useCanvasUiHost();
  const selectText = () => data.onSelect?.(item.id);
  const isComposerOwner = useIsCanvasComposerOwner(item.id);
  const isSoleSelected = Boolean(selected && isComposerOwner);
  const [editingInline, setEditingInline] = React.useState(false);
  const [editorFocused, setEditorFocused] = React.useState(false);

  React.useEffect(() => {
    if (!isSoleSelected) {
      setEditingInline(false);
      setEditorFocused(false);
    }
  }, [isSoleSelected]);

  const [toolbarContainer, setToolbarContainer] = React.useState<HTMLElement | null>(null);
  const [composerExpanded, setComposerExpanded] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const submissionRef = React.useRef(false);
  const lastInstructionRef = React.useRef("");
  const wfStep = resolveWorkflowStepFailure(data.workflowStepBadge);
  const running = submitting || item.generation?.status === "running" || wfStep.running;
  const liveStream = useTextCardStream(item.id, running);
  const streamedText = running && liveStream?.text?.trim() ? liveStream.text : "";

  const linkedAttachments = React.useMemo(
    () =>
      mergeCanvasAttachments(
        item.linkedAttachments,
        item.localAttachments,
        item.linkedAttachmentOrder,
      ),
    [item.linkedAttachmentOrder, item.linkedAttachments, item.localAttachments],
  );
  const prompt = item.textInstruction || "";
  const hasInstruction = Boolean(prompt.trim());
  const savedRetryPrompt = resolveSavedCardPrompt({
    draft: prompt,
    lastSubmitted: lastInstructionRef.current,
    textInstruction: item.textInstruction,
    generationPrompt: item.generation?.prompt,
    title: item.title,
  });
  const canRetryText = Boolean(savedRetryPrompt);

  const textAttachmentByTokenId = React.useMemo(() => {
    const map = new Map<string, CanvasLinkedAttachment>();
    for (const attachment of linkedAttachments) {
      map.set(`att:${attachment.sourceNodeId ? "link" : "local"}:${attachment.path}`, attachment);
    }
    return map;
  }, [linkedAttachments]);

  const textInlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(
    () =>
      linkedAttachments.map((attachment) => ({
        id: `att:${attachment.sourceNodeId ? "link" : "local"}:${attachment.path}`,
        kind: attachment.mimeType.startsWith("image/") ? "image" : "pill",
        locked: Boolean(attachment.sourceNodeId),
      })),
    [linkedAttachments],
  );

  const handleTextInstructionChange = React.useCallback(
    (nextPlain: string) => {
      data.onPatch(item.id, { textInstruction: nextPlain });
    },
    [data, item.id],
  );

  const handleRemoveTextInlineItem = React.useCallback(
    (tokenId: string) => {
      const target = textAttachmentByTokenId.get(tokenId);
      if (!target || target.sourceNodeId) return;
      data.onPatch(item.id, {
        localAttachments: (item.localAttachments ?? []).filter(
          (entry) => entry.path !== target.path,
        ),
      });
    },
    [data, item.id, item.localAttachments, textAttachmentByTokenId],
  );

  const textInlineEditor = useInlineAttachmentEditor({
    ownerKey: item.id,
    externalText: prompt,
    items: textInlineItems,
    onTextChange: handleTextInstructionChange,
    onRemoveItem: handleRemoveTextInlineItem,
    indexPrefix: isZh ? "图" : "Image",
    commitDebounceMs: 160,
  });

  const textInlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of textInlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [textInlineEditor.tokens]);

  const orderedTextAttachments = React.useMemo(() => {
    if (linkedAttachments.length <= 1) return linkedAttachments;
    const placed: CanvasLinkedAttachment[] = [];
    const seen = new Set<string>();
    for (const tok of textInlineEditor.tokens) {
      const att = textAttachmentByTokenId.get(tok.id);
      if (att && !seen.has(tok.id)) {
        seen.add(tok.id);
        placed.push(att);
      }
    }
    for (const att of linkedAttachments) {
      const id = `att:${att.sourceNodeId ? "link" : "local"}:${att.path}`;
      if (!seen.has(id)) {
        seen.add(id);
        placed.push(att);
      }
    }
    return placed;
  }, [linkedAttachments, textAttachmentByTokenId, textInlineEditor.tokens]);

  const handleSwapTextAttachments = React.useCallback(
    (fromPath: string, toPath: string) => {
      if (fromPath === toPath) return;
      const fromAtt = linkedAttachments.find((entry) => entry.path === fromPath);
      const toAtt = linkedAttachments.find((entry) => entry.path === toPath);
      if (fromAtt && toAtt) {
        textInlineEditor.swapTokenIds(
          `att:${fromAtt.sourceNodeId ? "link" : "local"}:${fromAtt.path}`,
          `att:${toAtt.sourceNodeId ? "link" : "local"}:${toAtt.path}`,
        );
      }
      const nextOrder = reorderAttachmentPaths(
        linkedAttachments.map((entry) => entry.path),
        fromPath,
        toPath,
      );
      data.onPatch(item.id, { linkedAttachmentOrder: nextOrder });
    },
    [data, item.id, linkedAttachments, textInlineEditor],
  );

  async function generateText(useLastInstruction = false) {
    const flushedPrompt = textInlineEditor.flushPendingTextChange();
    const rawInstruction = (
      useLastInstruction
        ? resolveSavedCardPrompt({
            draft: flushedPrompt,
            lastSubmitted: lastInstructionRef.current,
            textInstruction: item.textInstruction,
            generationPrompt: item.generation?.prompt,
            title: item.title,
          })
        : flushedPrompt.trim()
    ).trim();
    if (submissionRef.current || running || !rawInstruction) return;
    lastInstructionRef.current = rawInstruction;
    submissionRef.current = true;
    setSubmitting(true);
    const requestId = globalThis.crypto.randomUUID();
    const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
    const shouldSpawnDerived =
      !useLastInstruction && Boolean(item.text?.trim()) && Boolean(data.onSpawnDerivedNode);
    const targetNodeId = shouldSpawnDerived
      ? (data.onSpawnDerivedNode!(item.id, {
          text: "",
          textInstruction: "",
          projectFilePath: undefined,
          generation: { requestId, status: "running", baseText: "", prompt: rawInstruction },
        }) ?? item.id)
      : item.id;
    if (shouldSpawnDerived) {
      if (flushedPrompt.trim()) data.onPatch(item.id, { textInstruction: "" });
    } else {
      data.onPatch(item.id, {
        ...(inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
        ...(flushedPrompt.trim() ? { textInstruction: "" } : {}),
        generation: {
          requestId,
          status: "running",
          baseText: item.text || "",
          prompt: rawInstruction,
        },
      });
    }
    try {
      textUiHost?.getExecutionSnapshot?.();
      const files = await Promise.all(orderedTextAttachments.map(loadLinkedAttachmentFile));
      const targetOutputPath =
        targetNodeId === item.id
          ? documentPath
          : canvasTextDocumentPath({ id: targetNodeId, projectFilePath: undefined });
      await submitAgentTask(
        bn().prompts.textGeneration(rawInstruction, item.text || "", item.textOptions || {}),
        {
          kind: "instruction-card",
          title: bn().actions.generateText,
          visiblePrompt: rawInstruction || bn().actions.generateText,
          canvasTextGeneration: {
            requestId,
            nodeId: targetNodeId,
            outputKind: "text",
            instruction: rawInstruction,
            ...(item.text?.trim() ? { currentText: item.text } : {}),
            ...(item.textOptions?.length ? { length: item.textOptions.length } : {}),
            outputPath: targetOutputPath,
          },
          taskContext: {
            targetLabel: item.title || bn().labels.text,
            baseVersionKind: "target-snapshot",
            baseVersionSource: JSON.stringify({
              text: item.text || "",
              prompt: rawInstruction,
              options: item.textOptions || {},
              attachments: orderedTextAttachments.map(({ name, path }) => ({ name, path })),
            }),
          },
        },
        files,
      );
    } catch (error) {
      data.onPatch(targetNodeId, {
        generation: {
          requestId,
          status: "failed",
          prompt: rawInstruction,
          error: error instanceof Error ? error.message : bn().errors.startFailed,
        },
      });
    } finally {
      submissionRef.current = false;
      setSubmitting(false);
    }
  }

  const inlineEditorRef = React.useRef<HTMLDivElement>(null);
  const focusEditorRequestedRef = React.useRef(false);
  const beginInlineEditing = (focusEditor = true, selectNode = true) => {
    if (running) return;
    if (selectNode) selectText();
    focusEditorRequestedRef.current = focusEditor;
    setEditingInline(true);
  };

  React.useEffect(() => {
    if (!focusEditorRequestedRef.current || !selected) return;
    const input = inlineEditorRef.current?.querySelector<HTMLElement>(CANVAS_INPUT_SELECTOR);
    if (!input) return;
    focusEditorRequestedRef.current = false;
    input.focus({ preventScroll: true });
  }, [editingInline, selected]);

  const enterTextEditing = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    beginInlineEditing();
  };

  const [openingDocument, setOpeningDocument] = React.useState(false);
  const [pdfPageCount, setPdfPageCount] = React.useState<number | null>(null);

  const isPdf = isPdfDocumentSource(item.projectFilePath, item.sourceMime);
  const wordExtBadge = resolveWordDocumentBadge(item.projectFilePath, item.sourceMime);
  const documentPath = canvasTextDocumentPath(item);
  const hydratedFilePathRef = React.useRef<string>("");
  const onPatchRef = React.useRef(data.onPatch);
  onPatchRef.current = data.onPatch;

  React.useEffect(() => {
    if (isPdf || wordExtBadge || running) return;
    if (item.text?.trim()) return;
    const linkedPath = item.projectFilePath?.trim() || "";
    if (!linkedPath || !/\.(md|markdown|txt)$/i.test(linkedPath)) return;
    if (hydratedFilePathRef.current === linkedPath) return;
    const url = safeProjectFileUrl(linkedPath);
    if (!url) return;
    hydratedFilePathRef.current = linkedPath;
    let cancelled = false;
    void fetch(url, { credentials: "include" })
      .then((res) => (res.ok ? res.text() : ""))
      .then((content) => {
        if (!cancelled && content.trim()) {
          onPatchRef.current(item.id, { text: content });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isPdf, item.id, item.projectFilePath, item.text, running, wordExtBadge]);

  const displayMarkdown = streamedText || item.text || "";
  const artifact = React.useMemo<ArtifactDescriptor>(
    () => ({
      id: `canvas-text-${item.id}`,
      projectId: "",
      title: item.title || bn().labels.text,
      renderer: "document",
      resource: {
        kind: "project-file",
        path: isPdf && item.projectFilePath ? item.projectFilePath : documentPath,
        mimeType: isPdf ? "application/pdf" : "text/markdown",
      },
      preview: displayMarkdown.trim() ? { markdown: displayMarkdown } : undefined,
      capabilities: isPdf ? [] : ["edit"],
      status: "ready",
      updatedAt: new Date(0).toISOString(),
    }),
    [displayMarkdown, documentPath, isPdf, item.id, item.projectFilePath, item.title],
  );

  async function openEditor() {
    if (openingDocument) return;
    setOpeningDocument(true);
    try {
      if (isPdf && item.projectFilePath) {
        await openArtifact({
          kind: "project-file",
          path: item.projectFilePath,
          mimeType: "application/pdf",
        });
        return;
      }
      const result = await openTextDocument({
        preferContent: Boolean(item.text?.trim()),
        path: documentPath,
        title: item.title || bn().labels.text,
        content: item.text || "",
      });
      const patch: Partial<CanvasBasicNode> = {};
      if (!item.projectFilePath) {
        patch.projectFilePath = documentPath;
      }
      if (result.content !== (item.text || "")) {
        patch.text = result.content;
      }
      if (Object.keys(patch).length > 0) {
        data.onPatch(item.id, patch);
      }
    } catch {
      // Detail view is optional; keep the inline document available on failure.
    } finally {
      setOpeningDocument(false);
    }
  }

  function startConnected(kind: ImageConnectedNodeKind) {
    if (running) return;
    data.onAddConnectedNode(item.id, kind, {
      x: item.x,
      y: item.y,
      width: item.width || TEXT_CARD_DEFAULT_WIDTH,
      height: item.height || TEXT_CARD_DEFAULT_HEIGHT,
    });
  }

  const isPreview = Boolean(getCanvasHostContext().preview);
  const isEmpty = isPdf ? false : !displayMarkdown.trim();
  const textFailed = !running && (item.generation?.status === "failed" || wfStep.failed);
  const textError = item.generation?.error || wfStep.error;
  const textRetry =
    wfStep.onRetry ??
    (canRetryText
      ? () => {
          void generateText(true);
        }
      : undefined);
  const textRetryLabel = wfStep.onRetry ? (isZh ? "重试此步" : "Retry step") : undefined;
  const displayTitle = resolveTextDocumentTitle({
    title: item.title,
    text: displayMarkdown,
    fallback: isPdf ? (isZh ? "PDF 文档" : "PDF Document") : bn().labels.text,
  });
  const textCharCount = countTextDocumentChars(displayMarkdown);
  const upstreamUpdated = isUpstreamStale(item, !isEmpty);

  useRegisterCascadeRunner(item.id, {
    title: () => displayTitle,
    trigger: () => generateText(true),
    isRunning: () => running,
    isStale: () => upstreamUpdated,
    canRun: () => !running && canRetryText,
  });

  const uiState = resolveTextCardUiState({
    isEmpty,
    isPdf,
    isPreview,
    selected: Boolean(selected),
    isSoleSelected,
    running,
    failed: textFailed,
    editingInline,
    editorFocused,
  });

  const contextActions =
    isPreview || !selected ? null : (
      <CanvasTicketFooter
        className="basic-text-context-actions nodrag nopan"
        ariaLabel={bn().actions.continueFromText}
      >
        <Button
          type="button"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            startConnected("clip");
          }}
        >
          <Icon name="storyboard" size={15} />
          <span>{isZh ? "时间轴" : "Timeline"}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            startConnected("image");
          }}
        >
          <Icon name="image" size={15} />
          <span>{bn().actions.generateImage}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            startConnected("video");
          }}
        >
          <Icon name="video" size={15} />
          <span>{bn().actions.textToVideo}</span>
        </Button>
      </CanvasTicketFooter>
    );

  return (
    <article
      ref={setToolbarContainer}
      data-canvas-node-surface
      className={`basic-text-artifact-node${selected ? " is-selected" : ""}${isEmpty ? " is-empty" : " is-filled"}${openingDocument ? " is-opening-document" : ""}`}
      tabIndex={0}
      onKeyDown={(event) =>
        handleCanvasCardKeyDown(event, { onRemove: () => data.onRemove(item.id) })
      }
    >
      <NodeResizer
        isVisible={selected}
        minWidth={200}
        minHeight={100}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) =>
          data.onPatch(item.id, { width: params.width, height: params.height })
        }
      />
      <CanvasNodeLabel
        kind="text"
        title={
          <>
            <CanvasEditableTitle
              title={displayTitle}
              onRename={(title) => data.onPatch(item.id, { title })}
            />
            {upstreamUpdated &&
              (hasInstruction && !running ? (
                <button
                  type="button"
                  className="canvas-upstream-stale-badge is-clickable nodrag nopan"
                  title={cr().upstreamUpdatedHint}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    void generateText();
                  }}
                >
                  {cr().upstreamUpdated} ↻
                </button>
              ) : (
                <span className="canvas-upstream-stale-badge" title={cr().upstreamUpdatedHint}>
                  {cr().upstreamUpdated}
                </span>
              ))}
            <span className="basic-text-char-count">
              {isPdf
                ? pdfPageCount
                  ? `PDF · ${pdfPageCount} ${isZh ? "页" : "p"}`
                  : "PDF"
                : wordExtBadge
                  ? `${wordExtBadge} · ${textCharCount} ${isZh ? "字" : "chars"}`
                  : `${textCharCount} ${isZh ? "字" : "chars"}`}
            </span>
          </>
        }
        actions={undefined}
      />

      {uiState.showEmptyPrimaryBar ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={bn().actions.editText}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={bn().panels.writeYourself}
            onClick={() => beginInlineEditing()}
          >
            <Pencil size={14.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{isZh ? "自己编写" : "Write"}</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      ) : null}

      {uiState.showFilledPrimaryBar ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={bn().actions.editText}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {!isPdf ? (
            <Button
              type="button"
              variant="ghost"
              className="basic-output-open loom-tooltip"
              data-tooltip={bn().actions.editText}
              onClick={enterTextEditing}
            >
              <Pencil size={14.5} strokeWidth={1.75} aria-hidden="true" />
              <span>{bn().actions.editText}</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={
              isPdf ? (isZh ? "查看 PDF 文档" : "View PDF") : isZh ? "打开详情文档" : "Open detail"
            }
            onClick={(event) => {
              event.stopPropagation();
              void openEditor();
            }}
          >
            <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{isZh ? "预览" : "Preview"}</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <TextCardSharedActions
            item={item}
            isZh={isZh}
            isPdf={isPdf}
            isEmpty={isEmpty}
            variant="card-bar"
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      ) : null}

      {uiState.viewMode === "inline-edit" ? (
        <TextCardInlineEditor
          item={item}
          isZh={isZh}
          isEmpty={isEmpty}
          selected={Boolean(selected)}
          showFormatToolbar={uiState.showInlineFormatToolbar}
          toolbarContainer={toolbarContainer}
          editorRef={inlineEditorRef}
          contextActions={contextActions}
          onSelect={selectText}
          onFocusChange={(focused) => {
            if (focused) setEditingInline(true);
            setEditorFocused(focused);
          }}
          onExitEditing={() => {
            setEditorFocused(false);
            setEditingInline(false);
          }}
          onChangeText={(text) => data.onPatch(item.id, { text })}
          onOpenDetail={() => {
            void openEditor();
          }}
          onDuplicate={() => data.onDuplicate(item.id)}
          onRemove={() => data.onRemove(item.id)}
        />
      ) : uiState.viewMode === "generating" ? (
        <CanvasOutputFrame state="generating">
          <CanvasOutputStatus
            detail={(item.generation as { detail?: string } | undefined)?.detail}
          />
        </CanvasOutputFrame>
      ) : uiState.viewMode === "failed" ? (
        <CanvasOutputFrame state="failed">
          <CanvasFailedState
            kind="text"
            error={textError}
            retryLabel={textRetryLabel}
            onRetry={textRetry}
          />
        </CanvasOutputFrame>
      ) : uiState.viewMode === "empty" ? (
        <div className="basic-text-starter-card node-drag-surface">
          <CanvasNodeStarter
            icon="text"
            title={isZh ? "空白文本" : "Blank text"}
            subtitle={
              isZh
                ? "双击直接落笔，或选用下方快捷指令"
                : "Double-click to write, or pick an action below"
            }
            actionsLabel={isZh ? "快捷指令" : "Quick actions"}
            onHeaderDoubleClick={(event) => {
              event.stopPropagation();
              beginInlineEditing();
            }}
            actions={
              <>
                <Button
                  type="button"
                  variant="ghost"
                  onDoubleClick={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    beginInlineEditing();
                  }}
                >
                  <Icon name="edit" size={16} />
                  <span>{bn().panels.writeYourself}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    startConnected("clip");
                  }}
                >
                  <Icon name="storyboard" size={16} />
                  <span>{isZh ? "时间轴" : "Timeline"}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    startConnected("image");
                  }}
                >
                  <Icon name="image" size={16} />
                  <span>{bn().actions.generateImage}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    startConnected("video");
                  }}
                >
                  <Icon name="video" size={16} />
                  <span>{bn().actions.textToVideo}</span>
                </Button>
              </>
            }
          />
        </div>
      ) : isPdf && item.projectFilePath ? (
        <div
          className="basic-text-result article-review-node node-drag-surface"
          data-generating={running ? "true" : undefined}
          onDoubleClick={(event) => {
            event.stopPropagation();
            void openEditor();
          }}
        >
          <CanvasPdfCardSurface
            filePath={item.projectFilePath}
            title={displayTitle}
            selected={selected}
            onPageCount={setPdfPageCount}
          />
          {contextActions}
          {running ? (
            <CanvasGeneratingWave
              variant="revise"
              label={
                (item.generation as { detail?: string } | undefined)?.detail ||
                bn().status.generating
              }
            />
          ) : null}
          {!running && textFailed ? (
            <CanvasFailedState
              compact
              kind="text"
              error={textError}
              retryLabel={textRetryLabel}
              onRetry={textRetry}
            />
          ) : null}
        </div>
      ) : (
        <div
          className={`basic-text-result article-review-node node-drag-surface${selected ? " nowheel" : ""}`}
          data-generating={running ? "true" : undefined}
          onWheel={selected ? (event) => event.stopPropagation() : undefined}
          onDoubleClick={(event) => {
            event.stopPropagation();
            void openEditor();
          }}
        >
          <ResultCard
            artifact={artifact}
            showHeader={false}
            showFooter={false}
            openLabel={bn().actions.selectTextCard}
            onOpen={(event) => {
              event.stopPropagation();
              selectText();
            }}
          />
          {contextActions}
          {running ? (
            <CanvasGeneratingWave
              variant="revise"
              label={
                (item.generation as { detail?: string } | undefined)?.detail ||
                bn().status.generating
              }
            />
          ) : null}
          {!running && textFailed ? (
            <CanvasFailedState
              compact
              kind="text"
              error={textError}
              retryLabel={textRetryLabel}
              onRetry={textRetry}
            />
          ) : null}
        </div>
      )}

      {uiState.showComposer ? (
        <TextCardComposer
          item={item}
          isZh={isZh}
          running={running}
          hasInstruction={hasInstruction}
          expanded={composerExpanded}
          onToggleExpand={() => setComposerExpanded((current) => !current)}
          onSubmit={() => {
            void generateText();
          }}
          onPatchOptions={(textOptions) => data.onPatch(item.id, { textOptions })}
          inlineEditor={textInlineEditor}
          linkedAttachments={linkedAttachments}
          attachmentByTokenId={textAttachmentByTokenId}
          inlineImageOrder={textInlineImageOrder}
          onSwapAttachments={handleSwapTextAttachments}
        />
      ) : null}

      <Handle
        type="target"
        position={Position.Left}
        className="basic-node-handle basic-node-handle-target"
      />
      <CanvasNodeSourceHandle
        excludedKinds={excludedCanvasDownstreamKinds("text")}
        onAddNode={(kind) => startConnected(kind)}
      />
    </article>
  );
}
