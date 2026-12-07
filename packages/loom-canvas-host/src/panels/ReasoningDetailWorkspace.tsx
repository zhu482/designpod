import { Button } from "@loom/components";
import { FolderOpen, Send, Sparkles, Workflow } from "lucide-react";
import React from "react";
import {
  type BlocksuiteReasoningHandle,
  mountBlocksuiteReasoningEditor,
  reasoningDisplayName,
  registerActiveReasoningHandle,
  setBlocksuiteLocale,
} from "../blocksuite";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { formatReasoningChatTag } from "../workspace/chat-tags";
import {
  type LoomWorkspaceFileSyncPort,
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import {
  createReactPanelMount,
  type LoomPanelMountHandle,
  type LoomPanelToastAdapter,
  resolveSaveStatusLabel,
} from "./shared";

export interface LoomReasoningWritePort extends LoomWorkspaceFileSyncPort {
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
}

export interface LoomReasoningDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  filePath: string;
  initialRawContent: string;
  locale?: string | undefined;
  fileSyncPort: LoomReasoningWritePort;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomReasoningDetailWorkspace(props: LoomReasoningDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [selectionCount, setSelectionCount] = React.useState(0);
  const [sendingToAi, setSendingToAi] = React.useState(false);

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const handleRef = React.useRef<BlocksuiteReasoningHandle | null>(null);
  const unregisterRef = React.useRef<(() => void) | null>(null);
  const mountedKeyRef = React.useRef("");
  const lastSelfWriteAtRef = React.useRef(0);
  const currentRawRef = React.useRef(props.initialRawContent);
  const busyRef = React.useRef(false);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  busyRef.current = saveState === "saving" || sendingToAi;

  React.useEffect(() => {
    setBlocksuiteLocale(props.locale);
  }, [props.locale]);

  const mountBoard = React.useCallback((agentId: string, filePath: string, initialRawContent: string) => {
    const el = mountRef.current;
    if (!el) return;
    unregisterRef.current?.();
    unregisterRef.current = null;
    handleRef.current?.unmount();
    handleRef.current = null;
    mountedKeyRef.current = `${agentId}::${filePath}`;
    currentRawRef.current = initialRawContent;
    setSaveState("idle");
    setSelectionCount(0);

    let notifiedProjectRefresh = false;
    const nextHandle = mountBlocksuiteReasoningEditor(el, {
      agentId,
      filePath,
      initialRawContent,
      locale: propsRef.current.locale,
      onWriteTextFile: async (path, text) => {
        const latest = propsRef.current;
        if (latest.readOnly) {
          latest.toast?.error?.(
            pickLocaleText(latest.locale, "当前为只读权限，无法修改共享白板", "Read-only permission: cannot modify shared whiteboard"),
          );
          throw new Error("read-only");
        }
        if (path === filePath) {
          lastSelfWriteAtRef.current = Date.now();
          currentRawRef.current = text;
        }
        await latest.fileSyncPort.writeFile({
          agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path,
          text,
        });
        if (!notifiedProjectRefresh && path === filePath) {
          notifiedProjectRefresh = true;
          latest.onSaved?.();
        }
      },
      onWriteBase64File: async (path, base64) => {
        const latest = propsRef.current;
        if (latest.readOnly) {
          latest.toast?.error?.(
            pickLocaleText(latest.locale, "当前为只读权限，无法修改共享白板", "Read-only permission: cannot modify shared whiteboard"),
          );
          throw new Error("read-only");
        }
        await latest.fileSyncPort.writeBase64File({
          agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path,
          base64,
        });
      },
      onSaveStateChange: (next) => setSaveState(next),
      onSelectionCountChange: (count) => setSelectionCount(count),
    });

    handleRef.current = nextHandle;
    unregisterRef.current = registerActiveReasoningHandle(agentId, filePath, nextHandle);
  }, []);

  React.useEffect(() => {
    mountBoard(propsRef.current.agentId, propsRef.current.filePath, propsRef.current.initialRawContent);
    publishLoomLiveFocusWith(propsRef.current.fileSyncPort, {
      agentId: propsRef.current.agentId,
      serverId: propsRef.current.serverId,
      readOnly: propsRef.current.readOnly,
      activeView: "file",
      activeFilePath: propsRef.current.filePath,
      activeFileKind: "reasoning",
    });

    const stopWatch = startExternalFileWatcherWith(propsRef.current.fileSyncPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () => busyRef.current,
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () => currentRawRef.current,
      onExternalContent: (nextContent) => {
        mountBoard(propsRef.current.agentId, propsRef.current.filePath, nextContent);
        propsRef.current.toast?.success?.(
          pickLocaleText(propsRef.current.locale, "思考白板已同步 AI 最新修改", "Synced latest AI changes to whiteboard"),
        );
      },
    });

    return () => {
      stopWatch();
      unregisterRef.current?.();
      unregisterRef.current = null;
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = "";
    };
  }, [mountBoard]);

  React.useEffect(() => {
    publishLoomLiveFocusWith(props.fileSyncPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: props.readOnly,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "reasoning",
    });
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (!mountRef.current || nextKey === mountedKeyRef.current) return;
    mountBoard(props.agentId, props.filePath, props.initialRawContent);
  }, [mountBoard, props.agentId, props.filePath, props.fileSyncPort, props.initialRawContent, props.readOnly, props.serverId]);

  const handleSendToAi = async (scope: "all" | "selection") => {
    if (!handleRef.current || sendingToAi) return;
    setSendingToAi(true);
    try {
      const exported = await handleRef.current.exportForAi(scope);
      const label = exported.selectedOnly
        ? isEn
          ? `${exported.title} (${exported.selectedCount})`
          : `${exported.title} · 已选${exported.selectedCount}项`
        : exported.title;
      window.dispatchEvent(
        new CustomEvent("loom:stage-composer-context", {
          detail: {
            id: `whiteboard:${exported.tagRefId}`,
            kind: "canvas",
            label: isEn ? `Whiteboard · ${label}` : `白板 · ${label}`,
            hiddenContext: formatReasoningChatTag(label, exported.tagRefId, props.locale),
            openChat: true,
          },
        }),
      );
      props.toast?.success?.(
        exported.selectedOnly
          ? isEn
            ? "Selected board items staged to chat"
            : "已将所选白板元素发到对话"
          : isEn
            ? "Whiteboard staged to chat"
            : "已将推演白板发到对话",
      );
    } catch {
      props.toast?.error?.(isEn ? "Failed to export whiteboard context" : "导出白板上下文失败");
    } finally {
      setSendingToAi(false);
    }
  };

  const displayTitle = reasoningDisplayName(props.filePath, props.locale);
  const statusLabel = resolveSaveStatusLabel(saveState, undefined, isEn);

  return (
    <>
      <header className="loom-detail-header">
        <div className="loom-detail-header-left">
          <span className="loom-detail-kind-icon" aria-hidden="true">
            <Workflow size={15} />
          </span>
          <h2 className="loom-detail-title" title={props.filePath}>
            {displayTitle}
          </h2>
          {statusLabel ? (
            <span
              className="loom-detail-status"
              style={{
                fontSize: "11.5px",
                color: saveState === "error" ? "var(--loom-danger, #dc2626)" : "var(--loom-muted, #6b7280)",
              }}
            >
              {statusLabel}
            </span>
          ) : null}
        </div>

        <div className="loom-detail-header-actions">
          {selectionCount > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="loom-detail-ai-btn"
              disabled={sendingToAi}
              onClick={() => void handleSendToAi("selection")}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>{isEn ? `Send Selection (${selectionCount})` : `发所选 (${selectionCount}) 给 AI`}</span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant="secondary"
            size="xs"
            className="loom-detail-ai-btn"
            disabled={sendingToAi}
            onClick={() => void handleSendToAi("all")}
          >
            <Send size={13} aria-hidden="true" />
            <span>{isEn ? "Send to AI" : "发给 AI"}</span>
          </Button>

          {props.onReveal ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={isEn ? "Reveal in Finder" : "在访达中显示"}
              aria-label={isEn ? "Reveal in Finder" : "在访达中显示"}
              onClick={props.onReveal}
            >
              <FolderOpen size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      <div className="loom-detail-body loom-reasoning-body">
        <div className="loom-detail-editor-mount" ref={mountRef} />
      </div>
    </>
  );
}

export function mountLoomReasoningDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomReasoningDetailWorkspaceProps,
): LoomPanelMountHandle<LoomReasoningDetailWorkspaceProps> {
  return createReactPanelMount(LoomReasoningDetailWorkspace, container, initialProps);
}
