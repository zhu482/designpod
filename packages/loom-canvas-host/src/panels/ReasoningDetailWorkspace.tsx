import React from "react";
import { pickLocaleText } from "../locale-utils";
import type { WhiteboardHandle } from "../whiteboard";
import { PlaitWhiteboard } from "../whiteboard";
import { formatReasoningChatTag } from "../workspace/chat-tags";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import {
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import type { LoomPanelMountHandle, LoomPanelToastAdapter } from "./shared";
import { createReactPanelMount } from "./shared";

export interface LoomReasoningWritePort extends LoomWorkspaceFileSyncPort {
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
}

export interface LoomReasoningSelectionContext {
  tag: string;
  path: string;
  label: string;
  text: string;
  html: string;
}

export interface LoomReasoningDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  isActive?: boolean | undefined;
  filePath: string;
  initialRawContent: string;
  locale?: string | undefined;
  fileSyncPort: LoomReasoningWritePort;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomReasoningSelectionContext) => void) | undefined;
  onRegisterFlushSave?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomReasoningDetailWorkspace(props: LoomReasoningDetailWorkspaceProps) {
  const isZh = props.locale ? !props.locale.toLowerCase().startsWith("en") : true;
  const isEn = !isZh;
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [sendingToAi, setSendingToAi] = React.useState(false);
  const [externalReload, setExternalReload] = React.useState<
    { version: number; rawContent: string } | undefined
  >(undefined);

  const handleRef = React.useRef<WhiteboardHandle | null>(null);
  const lastSelfWriteAtRef = React.useRef(0);
  const currentRawRef = React.useRef(props.initialRawContent);
  const busyRef = React.useRef(false);
  const notifiedProjectRefreshRef = React.useRef(false);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  busyRef.current = saveState === "saving" || sendingToAi;

  React.useEffect(() => {
    currentRawRef.current = props.initialRawContent;
    notifiedProjectRefreshRef.current = false;
    setSaveState("idle");
    setExternalReload(undefined);
  }, [props.agentId, props.filePath, props.initialRawContent]);

  React.useEffect(() => {
    const register = props.onRegisterFlushSave;
    if (!register) return;
    register(async () => {
      await handleRef.current?.flushSave();
    });
    return () => {
      register(null);
    };
  }, [props.onRegisterFlushSave]);

  React.useEffect(() => {
    if (props.isActive === false) return;
    publishLoomLiveFocusWith(props.fileSyncPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: props.readOnly,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "reasoning",
    });
  }, [
    props.agentId,
    props.filePath,
    props.fileSyncPort,
    props.isActive,
    props.readOnly,
    props.serverId,
  ]);

  React.useEffect(() => {
    const stopWatch = startExternalFileWatcherWith(propsRef.current.fileSyncPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () => busyRef.current,
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () => currentRawRef.current,
      onExternalContent: (nextContent) => {
        currentRawRef.current = nextContent;
        setExternalReload((prev) => ({
          version: (prev?.version ?? 0) + 1,
          rawContent: nextContent,
        }));
        propsRef.current.toast?.success?.(
          pickLocaleText(
            propsRef.current.locale,
            "思考白板已同步 AI 最新修改",
            "Synced latest AI changes to whiteboard",
          ),
        );
      },
    });
    return () => stopWatch();
  }, [props.agentId, props.filePath]);

  const handleWriteTextFile = React.useCallback(async (path: string, text: string) => {
    const latest = propsRef.current;
    if (latest.readOnly) {
      latest.toast?.error?.(
        pickLocaleText(
          latest.locale,
          "当前为只读权限，无法修改共享白板",
          "Read-only permission: cannot modify shared whiteboard",
        ),
      );
      throw new Error("read-only");
    }
    if (path === latest.filePath) {
      lastSelfWriteAtRef.current = Date.now();
      currentRawRef.current = text;
    }
    await latest.fileSyncPort.writeFile({
      agentId: latest.agentId,
      ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
      path,
      text,
    });
    if (!notifiedProjectRefreshRef.current && path === latest.filePath) {
      notifiedProjectRefreshRef.current = true;
      latest.onSaved?.();
    }
  }, []);

  const handleWriteBase64File = React.useCallback(async (path: string, base64: string) => {
    const latest = propsRef.current;
    if (latest.readOnly) {
      latest.toast?.error?.(
        pickLocaleText(
          latest.locale,
          "当前为只读权限，无法修改共享白板",
          "Read-only permission: cannot modify shared whiteboard",
        ),
      );
      throw new Error("read-only");
    }
    await latest.fileSyncPort.writeBase64File({
      agentId: latest.agentId,
      ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
      path,
      base64,
    });
  }, []);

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
      if (props.onAttachSelection && exported.selectedOnly) {
        props.onAttachSelection({
          tag: "whiteboard",
          path: `wb-selection:${exported.tagRefId}`,
          label: isEn
            ? `Selected (${exported.selectedCount})`
            : `白板选区 (${exported.selectedCount}项)`,
          text: exported.markdown,
          html: "",
        });
        props.toast?.success?.(
          isEn ? "Selected items attached to composer" : "已将所选内容带入底部输入框",
        );
        return;
      }
      if (props.onAttachSelection && !exported.selectedOnly) {
        const composerInput = document.querySelector<HTMLElement>(
          '[data-testid="composer-bar"] [data-composer-input="true"], [data-testid="composer-bar"] [data-testid="composer-input"], [data-testid="composer-bar"] textarea',
        );
        if (composerInput) {
          composerInput.focus();
          props.toast?.success?.(
            isEn
              ? "Whiteboard synced — type below to ask AI"
              : "白板已同步，直接在底部输入指令即可",
          );
          return;
        }
      }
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

  const handleSendSelectionToAi = React.useCallback(() => {
    void handleSendToAi("selection");
  }, [isEn, props.locale, props.toast, sendingToAi]);

  return (
    <div className="loom-detail-body loom-reasoning-body" data-save-state={saveState}>
      <PlaitWhiteboard
        key={`${props.agentId}::${props.filePath}`}
        agentId={props.agentId}
        filePath={props.filePath}
        initialRawContent={props.initialRawContent}
        externalReload={externalReload}
        isActive={props.isActive}
        readOnly={props.readOnly}
        locale={props.locale}
        sendingToAi={sendingToAi}
        onSendSelectionToAi={handleSendSelectionToAi}
        onWriteTextFile={handleWriteTextFile}
        onWriteBase64File={handleWriteBase64File}
        onSaveStateChange={setSaveState}
        onHandleReady={(nextHandle) => {
          handleRef.current = nextHandle;
        }}
      />
    </div>
  );
}

export function mountLoomReasoningDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomReasoningDetailWorkspaceProps,
): LoomPanelMountHandle<LoomReasoningDetailWorkspaceProps> {
  return createReactPanelMount(LoomReasoningDetailWorkspace, container, initialProps);
}
