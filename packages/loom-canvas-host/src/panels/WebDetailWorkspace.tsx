import { Check, Eye, Monitor, PanelLeft, PanelRight, Smartphone, Tablet } from "lucide-react";
import React from "react";
import { copyWebpageToFigmaClipboard } from "../figma-export";
import { buildLoomFileUrl } from "../ipc-transport";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import type {
  LoomWebEditorHandle,
  LoomWebEditorUiState,
  LoomWebSelectionContext,
} from "../webpage";
import { mountLoomWebEditor, webPageDisplayName } from "../webpage";

export type { LoomWebSelectionContext };

import {
  hasRelativeAssetRefs,
  inlineRelativeAssetsInHtml,
  restoreRelativeAssetsInHtml,
} from "../workspace/inline-relative-assets";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import {
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import type { LoomPanelMountHandle, LoomPanelToastAdapter } from "./shared";
import { createReactPanelMount } from "./shared";

export function formatWebSelectionChipLabel(selection: LoomWebSelectionContext): string {
  const tag = `<${selection.tag}>`;
  const rawText = selection.text.replace(/\s+/g, " ").trim();
  if (rawText) {
    const preview = rawText.length > 14 ? `${rawText.slice(0, 14)}…` : rawText;
    return `${tag} ${preview}`;
  }
  const rawLabel = selection.label
    .replace(/^<[^>]+>\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (rawLabel && rawLabel !== selection.tag) {
    const preview = rawLabel.length > 14 ? `${rawLabel.slice(0, 14)}…` : rawLabel;
    return `${tag} ${preview}`;
  }
  return tag;
}

export function formatWebSelectionPrompt(
  filePath: string,
  fileName: string,
  selection: LoomWebSelectionContext,
  locale?: string | null,
): string {
  const zh = isZhLocale(locale);
  const snippet = selection.html.trim();
  const excerpt = selection.text.trim();
  return [
    zh
      ? `[网页元素：${fileName} (${filePath}) · <${selection.tag}> ${selection.label}]`
      : `[Webpage element: ${fileName} (${filePath}) · <${selection.tag}> ${selection.label}]`,
    excerpt ? `${zh ? "元素文本：" : "Element text: "}${excerpt}` : "",
    snippet ? `\`\`\`html\n${snippet}\n\`\`\`` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildWebPageScopedPrompt(input: {
  filePath: string;
  fileName: string;
  userPrompt: string;
  selections?: readonly LoomWebSelectionContext[];
  locale?: string | null;
}): string {
  const zh = isZhLocale(input.locale);
  const hasSelections = Boolean(input.selections && input.selections.length > 0);
  const firstSelector = input.selections?.[0]?.path?.trim() || "";
  const sections: string[] = [
    zh
      ? `[当前网页局部编辑指令 · 仅修改当前页面：${input.fileName} (${input.filePath})]`
      : `[Webpage Targeted Edit · Current page only: ${input.fileName} (${input.filePath})]`,
    zh
      ? `执行铁律（指哪打哪，严禁重绘整页）：请仅原地修改当前网页 "${input.filePath}"${hasSelections ? "中下方选中的区块/元素" : ""}，其余未涉及区块 100% 保持原样，不要新建卡片。简单文案/样式微调直接用 \`loom_webpage(action="patch", file_path="${input.filePath}", ...)\`；结构或视觉局部调整调用 \`loom_webpage(action="generate", output_path="${input.filePath}", edit_mode="patch"${firstSelector ? `, target_selector="${firstSelector}"` : ""})\`，并在 prompt 中完整保留下方选中区块的 DOM 路径与 HTML 片段。严禁推倒重画或用 \`write_file\` 覆盖整页。`
      : `Execution rule (surgical edit only, NEVER redraw the whole page): Modify ONLY${hasSelections ? " the selected block/element below in" : ""} "${input.filePath}" and keep all untouched sections 100% verbatim; never create a new card. Use \`loom_webpage(action="patch", file_path="${input.filePath}", ...)\` for direct text/style tweaks, or \`loom_webpage(action="generate", output_path="${input.filePath}", edit_mode="patch"${firstSelector ? `, target_selector="${firstSelector}"` : ""})\` preserving the selected DOM path & HTML snippet below. Never rewrite from scratch.`,
  ];
  if (input.selections && input.selections.length > 0) {
    const blocks = input.selections.map((sel, index) => {
      const snippet = sel.html.trim();
      const excerpt = sel.text.trim();
      return [
        zh
          ? `选中区块 ${index + 1}：${formatWebSelectionChipLabel(sel)}（DOM 路径：${sel.path || "root"}）`
          : `Selected block ${index + 1}: ${formatWebSelectionChipLabel(sel)} (DOM path: ${sel.path || "root"})`,
        excerpt ? `${zh ? "区块文本：" : "Block text: "}${excerpt}` : "",
        snippet ? `\`\`\`html\n${snippet}\n\`\`\`` : "",
      ]
        .filter(Boolean)
        .join("\n");
    });
    sections.push(blocks.join("\n\n"));
  }
  sections.push(`${zh ? "修改要求：" : "Requested changes:"}\n${input.userPrompt.trim()}`);
  return sections.join("\n\n");
}

export interface LoomWebDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  isActive?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialHtml: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: LoomWorkspaceFileSyncPort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onAttachSelection?: ((selection: LoomWebSelectionContext) => void) | undefined;
  onFlushSaveReady?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  onSendPagePrompt?: ((prompt: string) => Promise<void> | void) | undefined;
  isAgentRunning?: boolean | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

const DEFAULT_WEB_UI_STATE: LoomWebEditorUiState = {
  tool: "move",
  viewport: "1280",
  zoom: 1,
  canUndo: false,
  canRedo: false,
  leftOpen: true,
  panelOpen: true,
  previewMode: false,
};

export function LoomWebDetailWorkspace(props: LoomWebDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const isActive = props.isActive !== false;
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [editorPainted, setEditorPainted] = React.useState(false);
  const [editorUi, setEditorUi] = React.useState<LoomWebEditorUiState>(DEFAULT_WEB_UI_STATE);
  const [figmaCopying, setFigmaCopying] = React.useState(false);
  const [figmaCopied, setFigmaCopied] = React.useState(false);

  const handleCopyDetailToFigma = React.useCallback(async () => {
    if (figmaCopying) return;
    setFigmaCopying(true);
    try {
      await handleRef.current?.flushSave();
      const vpWidth = editorUi.viewport === "390" ? 390 : editorUi.viewport === "768" ? 768 : 1440;
      const previewUrl = buildLoomFileUrl(props.agentId, props.filePath, props.serverId);
      const html = latestEditorHtmlRef.current || props.initialHtml;
      await copyWebpageToFigmaClipboard({
        title: props.fileName || "Webpage",
        viewportWidth: vpWidth,
        previewUrl,
        html,
      });
      setFigmaCopied(true);
    } catch (error) {
      const fallbackMsg = isEn ? "Failed to copy webpage to Figma" : "复制到 Figma 失败，请重试";
      const msg = error instanceof Error && error.message ? error.message : fallbackMsg;
      propsRef.current.toast?.error?.(msg);
    } finally {
      setFigmaCopying(false);
    }
  }, [
    editorUi.viewport,
    figmaCopying,
    isEn,
    props.agentId,
    props.fileName,
    props.filePath,
    props.initialHtml,
    props.serverId,
  ]);

  const rawMode = props.rawMode ?? false;

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const handleRef = React.useRef<LoomWebEditorHandle | null>(null);
  const mountedKeyRef = React.useRef("");
  const lastAppliedInitialHtmlRef = React.useRef(props.initialHtml);
  const lastSelfWriteAtRef = React.useRef(0);
  const latestEditorHtmlRef = React.useRef(props.initialHtml);
  const paintFallbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveStateRef = React.useRef(saveState);
  const assetCacheRef = React.useRef(new Map<string, string>());
  const reverseAssetMapRef = React.useRef(new Map<string, string>());
  const inlineSeqRef = React.useRef(0);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  saveStateRef.current = saveState;

  const applyExternalHtml = React.useCallback(
    async (agentId: string, filePath: string, rawHtml: string) => {
      if (!hasRelativeAssetRefs(rawHtml)) {
        latestEditorHtmlRef.current = rawHtml;
        handleRef.current?.updateExternalHtml(rawHtml);
        return;
      }
      const seq = ++inlineSeqRef.current;
      const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
        agentId,
        filePath,
        ...(propsRef.current.serverId !== undefined ? { serverId: propsRef.current.serverId } : {}),
        dataUrlCache: assetCacheRef.current,
        reverseMap: reverseAssetMapRef.current,
      });
      if (seq !== inlineSeqRef.current || mountedKeyRef.current !== `${agentId}::${filePath}`) {
        return;
      }
      latestEditorHtmlRef.current = hydrated;
      handleRef.current?.updateExternalHtml(hydrated);
    },
    [],
  );

  const mountEditor = React.useCallback(
    (agentId: string, filePath: string, initialHtml: string) => {
      const el = mountRef.current;
      if (!el) return;
      inlineSeqRef.current += 1;
      if (paintFallbackTimerRef.current !== null) {
        clearTimeout(paintFallbackTimerRef.current);
        paintFallbackTimerRef.current = null;
      }
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = `${agentId}::${filePath}`;
      lastAppliedInitialHtmlRef.current = initialHtml;
      latestEditorHtmlRef.current = initialHtml;
      setSaveState("idle");
      setEditorPainted(false);
      setEditorUi(DEFAULT_WEB_UI_STATE);
      paintFallbackTimerRef.current = setTimeout(() => {
        paintFallbackTimerRef.current = null;
        setEditorPainted(true);
      }, 1400);

      const displayName = webPageDisplayName(filePath, propsRef.current.locale);
      const needsInitialInline = hasRelativeAssetRefs(initialHtml);
      const initialInlineSeq = needsInitialInline ? ++inlineSeqRef.current : 0;
      const resolveInitialHtml = needsInitialInline
        ? async () => {
            const hydrated = await inlineRelativeAssetsInHtml(initialHtml, {
              agentId,
              filePath,
              ...(propsRef.current.serverId !== undefined
                ? { serverId: propsRef.current.serverId }
                : {}),
              dataUrlCache: assetCacheRef.current,
              reverseMap: reverseAssetMapRef.current,
            });
            if (
              initialInlineSeq !== inlineSeqRef.current ||
              mountedKeyRef.current !== `${agentId}::${filePath}`
            ) {
              return initialHtml;
            }
            return hydrated;
          }
        : undefined;

      handleRef.current = mountLoomWebEditor(el, {
        agentId,
        filePath,
        title: displayName,
        initialHtml,
        ...(resolveInitialHtml ? { resolveInitialHtml } : {}),
        ...(propsRef.current.theme ? { theme: propsRef.current.theme } : {}),
        ...(propsRef.current.locale ? { locale: propsRef.current.locale } : {}),
        onSaveStateChange: (next) => setSaveState(next),
        onUiStateChange: (nextUi) => setEditorUi(nextUi),
        onPainted: () => {
          if (paintFallbackTimerRef.current !== null) {
            clearTimeout(paintFallbackTimerRef.current);
            paintFallbackTimerRef.current = null;
          }
          setEditorPainted(true);
        },
        onSelectionChange: (nextSelection) => {
          const latest = propsRef.current;
          if (latest.isActive === false) return;
          publishLoomLiveFocusWith(latest.fileSyncPort, {
            agentId,
            serverId: latest.serverId,
            readOnly: latest.readOnly,
            activeView: "file",
            activeFilePath: filePath,
            activeFileKind: "webpage",
            activeElementLabel: nextSelection
              ? `<${nextSelection.tag}> ${nextSelection.label}`
              : "",
          });
        },
        onSendSelectionToAi: (targetSelection) => {
          void (async () => {
            await handleRef.current?.flushSave();
            const latest = propsRef.current;
            const en = !isZhLocale(latest.locale);
            if (targetSelection) {
              if (latest.onAttachSelection) {
                latest.onAttachSelection(targetSelection);
              } else {
                latest.onStageText(
                  formatWebSelectionPrompt(
                    filePath,
                    latest.fileName,
                    targetSelection,
                    latest.locale,
                  ),
                );
              }
              latest.toast?.success?.(
                en ? "Section added to input below" : "已将所选区块填入下方输入框",
              );
            }
          })();
        },
        onHtmlChange: (nextHtml) => {
          latestEditorHtmlRef.current = nextHtml;
        },
        onWriteHtml: async (path, html) => {
          const latest = propsRef.current;
          if (latest.readOnly) {
            latest.toast?.error?.(
              pickLocaleText(
                latest.locale,
                "当前为只读权限，无法修改共享网页",
                "Read-only permission: cannot modify shared webpage",
              ),
            );
            throw new Error("read-only");
          }
          const diskHtml = restoreRelativeAssetsInHtml(html, reverseAssetMapRef.current);
          latestEditorHtmlRef.current = html;
          lastSelfWriteAtRef.current = Date.now();
          await latest.fileSyncPort.writeFile({
            agentId,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
            path,
            text: diskHtml,
          });
          latest.onSaved?.();
        },
      });
    },
    [],
  );

  React.useEffect(() => {
    mountEditor(propsRef.current.agentId, propsRef.current.filePath, propsRef.current.initialHtml);

    const stopWatch = startExternalFileWatcherWith(propsRef.current.fileSyncPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () => saveStateRef.current === "saving",
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () =>
        restoreRelativeAssetsInHtml(latestEditorHtmlRef.current, reverseAssetMapRef.current),
      onExternalContent: (nextHtml) => {
        void applyExternalHtml(propsRef.current.agentId, propsRef.current.filePath, nextHtml);
      },
    });

    return () => {
      if (paintFallbackTimerRef.current !== null) {
        clearTimeout(paintFallbackTimerRef.current);
        paintFallbackTimerRef.current = null;
      }
      stopWatch();
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = "";
    };
  }, [applyExternalHtml, mountEditor]);

  React.useEffect(() => {
    if (!isActive) return;
    propsRef.current.onFlushSaveReady?.(async () => {
      await handleRef.current?.flushSave();
    });
    publishLoomLiveFocusWith(propsRef.current.fileSyncPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: props.readOnly,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "webpage",
      activeElementLabel: "",
    });
    return () => {
      propsRef.current.onFlushSaveReady?.(null);
    };
  }, [isActive, props.agentId, props.filePath, props.readOnly, props.serverId]);

  React.useEffect(() => {
    if (props.theme) handleRef.current?.setTheme(props.theme);
  }, [props.theme]);

  React.useEffect(() => {
    if (props.locale) handleRef.current?.setLocale(props.locale);
  }, [props.locale]);

  React.useEffect(() => {
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (!mountRef.current) return;
    if (nextKey !== mountedKeyRef.current) {
      propsRef.current.onRawModeChange?.(false);
      mountEditor(props.agentId, props.filePath, props.initialHtml);
      return;
    }
    if (props.initialHtml === lastAppliedInitialHtmlRef.current) return;
    lastAppliedInitialHtmlRef.current = props.initialHtml;
    void applyExternalHtml(props.agentId, props.filePath, props.initialHtml);
  }, [applyExternalHtml, mountEditor, props.agentId, props.filePath, props.initialHtml]);

  return (
    <>
      <header className="loom-detail-header loom-web-unified-header">
        {!rawMode ? (
          <div
            className="loom-web-vp-group"
            role="toolbar"
            aria-label={isEn ? "Viewport switcher" : "视口切换"}
          >
            <button
              type="button"
              className="loom-web-hud-vp"
              title={isEn ? "Desktop (1440px)" : "桌面视口 (1440px)"}
              aria-label={isEn ? "Desktop viewport" : "桌面视口"}
              aria-pressed={editorUi.viewport === "1280"}
              onClick={() => handleRef.current?.setViewport("1280")}
            >
              <Monitor size={13} aria-hidden="true" />
              <span className="loom-web-vp-label">{isEn ? "Desktop" : "桌面"}</span>
            </button>
            <button
              type="button"
              className="loom-web-hud-vp"
              title={isEn ? "Tablet (768px)" : "平板视口 (768px)"}
              aria-label={isEn ? "Tablet viewport" : "平板视口"}
              aria-pressed={editorUi.viewport === "768"}
              onClick={() => handleRef.current?.setViewport("768")}
            >
              <Tablet size={13} aria-hidden="true" />
              <span className="loom-web-vp-label">{isEn ? "Tablet" : "平板"}</span>
            </button>
            <button
              type="button"
              className="loom-web-hud-vp"
              title={isEn ? "Mobile (390px)" : "手机视口 (390px)"}
              aria-label={isEn ? "Mobile viewport" : "手机视口"}
              aria-pressed={editorUi.viewport === "390"}
              onClick={() => handleRef.current?.setViewport("390")}
            >
              <Smartphone size={13} aria-hidden="true" />
              <span className="loom-web-vp-label">{isEn ? "Mobile" : "手机"}</span>
            </button>
            <span className="loom-web-header-sep" aria-hidden="true" />
            <button
              type="button"
              className="loom-web-hud-vp"
              title={
                editorUi.previewMode
                  ? isEn
                    ? "Exit preview and resume editing"
                    : "退出预览，回到编辑模式"
                  : isEn
                    ? "Pure preview mode (interactive page without edit overlays)"
                    : "纯预览模式（隐藏编辑面板与选框，可正常点击页面交互）"
              }
              aria-label={isEn ? "Preview mode" : "预览模式"}
              aria-pressed={editorUi.previewMode}
              onClick={() => handleRef.current?.setPreviewMode(!editorUi.previewMode)}
            >
              <Eye size={13} aria-hidden="true" />
              <span className="loom-web-vp-label">{isEn ? "Preview" : "预览"}</span>
            </button>
            <span className="loom-web-header-sep" aria-hidden="true" />
            <button
              type="button"
              className="loom-web-hud-vp"
              data-testid="detail-copy-to-figma"
              disabled={figmaCopying}
              title={
                isEn
                  ? "Copy current viewport to Figma (press ⌘V in Figma)"
                  : "复制当前页面到 Figma（切到 Figma 按 ⌘V 粘贴）"
              }
              aria-label={isEn ? "Copy to Figma" : "复制到 Figma"}
              onClick={() => {
                void handleCopyDetailToFigma();
              }}
            >
              {figmaCopied ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <svg
                  width={13}
                  height={13}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.85}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 5.5A3.5 3.5 0 0 1 8.5 2H12v7H8.5A3.5 3.5 0 0 1 5 5.5z" />
                  <path d="M12 2h3.5a3.5 3.5 0 1 1 0 7H12V2z" />
                  <path d="M12 12.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0z" />
                  <path d="M5 19.5A3.5 3.5 0 0 1 8.5 16H12v3.5a3.5 3.5 0 1 1-7 0z" />
                  <path d="M5 12.5A3.5 3.5 0 0 1 8.5 9H12v7H8.5A3.5 3.5 0 0 1 5 12.5z" />
                </svg>
              )}
              <span className="loom-web-vp-label">{isEn ? "Copy to Figma" : "复制到 Figma"}</span>
            </button>
          </div>
        ) : null}
      </header>

      <div className="loom-detail-body" hidden={rawMode}>
        {!editorUi.previewMode && !editorUi.leftOpen ? (
          <button
            type="button"
            className="loom-web-float-toggle loom-web-float-toggle--left"
            title={isEn ? "Open layers" : "展开图层"}
            aria-label={isEn ? "Toggle layers panel" : "切换图层面板"}
            onClick={() => handleRef.current?.setLeftOpen(true)}
          >
            <PanelLeft size={16} aria-hidden="true" />
          </button>
        ) : null}

        {!editorUi.previewMode && !editorUi.panelOpen ? (
          <button
            type="button"
            className="loom-web-float-toggle loom-web-float-toggle--right"
            title={isEn ? "Open inspector" : "展开属性"}
            aria-label={isEn ? "Toggle inspector panel" : "切换属性面板"}
            onClick={() => handleRef.current?.setPanelOpen(true)}
          >
            <PanelRight size={16} aria-hidden="true" />
          </button>
        ) : null}

        <div className="loom-detail-editor-mount" ref={mountRef} />
        {!editorPainted && !rawMode ? (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
              background: "rgba(248, 250, 252, 0.72)",
              backdropFilter: "blur(2px)",
              zIndex: 5,
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 10,
                padding: "20px 28px",
                borderRadius: 16,
                background: "rgba(255, 255, 255, 0.92)",
                border: "1px solid rgba(15, 23, 42, 0.08)",
                boxShadow: "0 12px 32px rgba(15, 23, 42, 0.06)",
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  color: "rgba(15, 23, 42, 0.56)",
                  letterSpacing: "0.02em",
                }}
              >
                {isEn ? "Loading webpage editor…" : "正在加载网页编辑器…"}
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}

export function mountLoomWebDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomWebDetailWorkspaceProps,
): LoomPanelMountHandle<LoomWebDetailWorkspaceProps> {
  return createReactPanelMount(LoomWebDetailWorkspace, container, initialProps);
}
