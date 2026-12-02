import { Button } from "@loom/components";
import { Code, ExternalLink, FileText, FolderOpen, Send } from "lucide-react";
import React from "react";
import { type BlocksuiteDocHandle, mountBlocksuiteDocEditor, setBlocksuiteLocale } from "../blocksuite";
import { buildLoomFileUrl } from "../ipc-transport";
import {
  type LoomWorkspaceFileSyncPort,
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import {
  CopyIconButton,
  createReactPanelMount,
  type LoomPanelMountHandle,
  type LoomPanelToastAdapter,
  resolveSaveStatusLabel,
} from "./shared";

export interface LoomDocumentDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialMarkdown: string;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: LoomWorkspaceFileSyncPort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomDocumentDetailWorkspace(props: LoomDocumentDetailWorkspaceProps) {
  const isEn = (props.locale ?? "zh-CN").toLowerCase().startsWith("en");
  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [copyValue, setCopyValue] = React.useState(props.initialMarkdown);

  const rawMode = props.rawMode ?? internalRawMode;
  const toggleRawMode = () => {
    const next = !rawMode;
    setInternalRawMode(next);
    props.onRawModeChange?.(next);
  };

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const handleRef = React.useRef<BlocksuiteDocHandle | null>(null);
  const mountedKeyRef = React.useRef("");
  const lastAppliedInitialMarkdownRef = React.useRef(props.initialMarkdown);
  const lastSelfWriteAtRef = React.useRef(0);
  const copyValueRef = React.useRef(props.initialMarkdown);
  const saveStateRef = React.useRef(saveState);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  saveStateRef.current = saveState;
  copyValueRef.current = copyValue;

  React.useEffect(() => {
    setBlocksuiteLocale(props.locale);
  }, [props.locale]);

  const mountEditor = React.useCallback((agentId: string, filePath: string, initialMarkdown: string) => {
    const el = mountRef.current;
    if (!el) return;
    handleRef.current?.unmount();
    handleRef.current = null;
    mountedKeyRef.current = `${agentId}::${filePath}`;
    lastAppliedInitialMarkdownRef.current = initialMarkdown;
    setSaveState("idle");
    setCopyValue(initialMarkdown);

    handleRef.current = mountBlocksuiteDocEditor(el, {
      filePath,
      initialMarkdown,
      resolveAssetUrl: (relPath) => buildLoomFileUrl(agentId, relPath, propsRef.current.serverId),
      onWriteBase64File: async (assetPath, base64) => {
        const latest = propsRef.current;
        if (latest.readOnly || !latest.fileSyncPort.writeBase64File) return;
        await latest.fileSyncPort.writeBase64File({
          agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path: assetPath,
          base64,
        });
      },
      onSaveStateChange: (next) => setSaveState(next),
      onSaveMarkdown: async (markdown) => {
        const latest = propsRef.current;
        if (latest.readOnly) {
          latest.toast?.error?.("当前为只读权限，无法修改共享文档");
          throw new Error("read-only");
        }
        setCopyValue(markdown);
        lastSelfWriteAtRef.current = Date.now();
        await latest.fileSyncPort.writeFile({
          agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path: filePath,
          text: markdown,
        });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("loom:document-saved", {
              detail: { agentId, path: filePath, markdown, savedAt: Date.now() },
            }),
          );
        }
        latest.onSaved?.();
      },
    });
  }, []);

  React.useEffect(() => {
    mountEditor(propsRef.current.agentId, propsRef.current.filePath, propsRef.current.initialMarkdown);
    publishLoomLiveFocusWith(propsRef.current.fileSyncPort, {
      agentId: propsRef.current.agentId,
      serverId: propsRef.current.serverId,
      readOnly: propsRef.current.readOnly,
      activeView: "file",
      activeFilePath: propsRef.current.filePath,
      activeFileKind: "document",
    });

    const stopWatch = startExternalFileWatcherWith(propsRef.current.fileSyncPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () => saveStateRef.current === "saving",
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () => copyValueRef.current,
      onExternalContent: (nextMarkdown) => {
        setCopyValue(nextMarkdown);
        void handleRef.current?.updateExternalMarkdown(nextMarkdown);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("loom:document-saved", {
              detail: {
                agentId: propsRef.current.agentId,
                path: propsRef.current.filePath,
                markdown: nextMarkdown,
                savedAt: Date.now(),
              },
            }),
          );
        }
      },
    });

    return () => {
      stopWatch();
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = "";
    };
  }, [mountEditor]);

  React.useEffect(() => {
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (!mountRef.current) return;
    if (nextKey !== mountedKeyRef.current) {
      setInternalRawMode(false);
      propsRef.current.onRawModeChange?.(false);
      mountEditor(props.agentId, props.filePath, props.initialMarkdown);
      publishLoomLiveFocusWith(props.fileSyncPort, {
        agentId: props.agentId,
        serverId: props.serverId,
        readOnly: props.readOnly,
        activeView: "file",
        activeFilePath: props.filePath,
        activeFileKind: "document",
      });
      return;
    }
    if (props.initialMarkdown === lastAppliedInitialMarkdownRef.current) return;
    lastAppliedInitialMarkdownRef.current = props.initialMarkdown;
    setCopyValue(props.initialMarkdown);
    void handleRef.current?.updateExternalMarkdown(props.initialMarkdown);
  }, [
    mountEditor,
    props.agentId,
    props.filePath,
    props.fileSyncPort,
    props.initialMarkdown,
    props.readOnly,
    props.serverId,
  ]);

  const handleSendToAi = async () => {
    await handleRef.current?.flushSave();
    props.onStageText(`[文档：${props.fileName}] (${props.filePath})`);
    props.toast?.success?.(isEn ? "Document staged to chat" : "已将文档引用填入对话");
  };

  const statusLabel = resolveSaveStatusLabel(saveState, undefined, isEn);

  return (
    <>
      <header className="loom-detail-header">
        <div className="loom-detail-header-left">
          <span className="loom-detail-kind-icon" aria-hidden="true">
            <FileText size={15} />
          </span>
          <h2 className="loom-detail-title" title={props.filePath}>
            {props.fileName}
          </h2>
          {statusLabel ? (
            <span
              className="loom-detail-status"
              data-state={saveState}
              role={saveState === "error" ? "button" : undefined}
              tabIndex={saveState === "error" ? 0 : undefined}
              title={saveState === "error" ? (isEn ? "Click to retry saving" : "点击重试保存") : undefined}
              onClick={saveState === "error" ? () => void handleRef.current?.flushSave() : undefined}
              style={{
                fontSize: "11.5px",
                cursor: saveState === "error" ? "pointer" : undefined,
                color: saveState === "error" ? "var(--loom-danger, #dc2626)" : "var(--loom-muted, #6b7280)",
              }}
            >
              {statusLabel}
            </span>
          ) : null}
        </div>

        <div className="loom-detail-header-actions">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            className="loom-detail-ai-btn"
            onClick={() => void handleSendToAi()}
          >
            <Send size={13} aria-hidden="true" />
            <span>{isEn ? "Send to AI" : "发给 AI"}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={isEn ? "Raw Markdown" : "查看源码"}
            aria-label={isEn ? "Raw Markdown" : "查看源码"}
            aria-pressed={rawMode}
            onClick={toggleRawMode}
          >
            <Code size={14} aria-hidden="true" />
          </Button>

          <CopyIconButton value={copyValue} label={isEn ? "Copy" : "复制"} />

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

          {props.allowExternalOpen !== false ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={isEn ? "Open Externally" : "外部打开"}
              aria-label={isEn ? "Open Externally" : "外部打开"}
              onClick={props.onOpenExternally}
            >
              <ExternalLink size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      <div className="loom-detail-body" hidden={rawMode}>
        <div className="loom-detail-editor-mount" ref={mountRef} />
      </div>
    </>
  );
}

export function mountLoomDocumentDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomDocumentDetailWorkspaceProps,
): LoomPanelMountHandle<LoomDocumentDetailWorkspaceProps> {
  return createReactPanelMount(LoomDocumentDetailWorkspace, container, initialProps);
}
