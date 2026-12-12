import type { LoomFigmaImportResult } from "@designpod/canvas-contracts/ipc";
import { FilePlus2, FileUp, Link2, X } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { createReactPanelMount, type LoomPanelMountHandle } from "./shared";

export type FigmaPluginSlug = "figma-context" | "figma" | "figma-console";

export interface LoomFigmaMcpServerLike {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly url: string;
  readonly enabled: boolean;
  readonly oauthStatus?: "none" | "connected" | "reconnect" | undefined;
  readonly healthStatus?: string | undefined;
}

export interface FigmaMcpOption {
  readonly slug: FigmaPluginSlug;
  readonly title: string;
  readonly badge: string;
  readonly description: string;
  readonly matchers: readonly string[];
}

export const FIGMA_MCP_OPTIONS: readonly FigmaMcpOption[] = [
  {
    slug: "figma",
    title: "Figma 官方 MCP（已预装）",
    badge: "官方远程 · OAuth",
    description:
      "已默认预装官方远程服务 (mcp.figma.com/mcp)，一键授权 Figma 账号即可读取画板、变量与截图；也兼容本机桌面端 (127.0.0.1:3845)。",
    matchers: ["mcp.figma.com", "figma-desktop", "127.0.0.1:3845"],
  },
  {
    slug: "figma-context",
    title: "Framelink Figma Context",
    badge: "免费版推荐",
    description: "只需 Figma Personal Access Token，提取压缩后的布局与样式上下文，还原界面高性价比。",
    matchers: ["figma-context", "figma-developer-mcp", "framelink"],
  },
  {
    slug: "figma-console",
    title: "Southleft Figma Console",
    badge: "双向读写",
    description: "支持从链接读 Token/结构，也支持通过桌面桥接回写画布与校验设计系统，适合设计系统迭代。",
    matchers: ["figma-console", "figma-console-mcp", "southleft"],
  },
];

export const FIGMA_MCP_OPTIONS_EN: readonly FigmaMcpOption[] = [
  {
    slug: "figma",
    title: "Figma Official MCP (Preinstalled)",
    badge: "Official Remote · OAuth",
    description:
      "Preinstalled official remote MCP (mcp.figma.com/mcp). Authorize your Figma account in one click to read frames, variables, and screenshots; also supports local Desktop (127.0.0.1:3845).",
    matchers: ["mcp.figma.com", "figma-desktop", "127.0.0.1:3845"],
  },
  {
    slug: "figma-context",
    title: "Framelink Figma Context",
    badge: "Free Tier Pick",
    description: "Requires only a Figma Personal Access Token to extract compact layout and style context efficiently.",
    matchers: ["figma-context", "figma-developer-mcp", "framelink"],
  },
  {
    slug: "figma-console",
    title: "Southleft Figma Console",
    badge: "Read & Write",
    description: "Read tokens and structure from links and write back to canvas or validate design systems via desktop bridge.",
    matchers: ["figma-console", "figma-console-mcp", "southleft"],
  },
];

export function getFigmaMcpOptions(locale?: string | null): readonly FigmaMcpOption[] {
  return isZhLocale(locale) ? FIGMA_MCP_OPTIONS : FIGMA_MCP_OPTIONS_EN;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${bytes} B`;
}

export interface ParsedFigmaUrlInfo {
  valid: boolean;
  kindLabel: string;
  fileKey?: string | undefined;
  nodeId?: string | undefined;
  normalizedUrl: string;
}

export function parseFigmaUrlInfo(rawUrl: string, locale?: string | null): ParsedFigmaUrlInfo {
  const zh = isZhLocale(locale);
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: false, kindLabel: "", normalizedUrl: "" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
  } catch {
    return { valid: false, kindLabel: "", normalizedUrl: trimmed };
  }
  if (!/^(www\.)?figma\.com$/i.test(parsed.hostname)) {
    return { valid: false, kindLabel: "", normalizedUrl: parsed.toString() };
  }
  const match = /^\/(design|file|board|slides|proto|make)\/([a-zA-Z0-9]+)/.exec(parsed.pathname);
  const kindMap: Record<string, string> = zh
    ? {
        design: "Design 设计稿",
        file: "Figma 文件",
        board: "FigJam 白板",
        slides: "Figma Slides 演示",
        proto: "交互原型",
        make: "Figma Make",
      }
    : {
        design: "Figma Design",
        file: "Figma File",
        board: "FigJam Board",
        slides: "Figma Slides",
        proto: "Prototype",
        make: "Figma Make",
      };
  const fallbackKind = zh ? "Figma 链接" : "Figma Link";
  const rawNode = parsed.searchParams.get("node-id") ?? undefined;
  const nodeId = rawNode ? rawNode.replace("-", ":") : undefined;
  return {
    valid: Boolean(match),
    kindLabel: match?.[1] ? (kindMap[match[1]] ?? fallbackKind) : fallbackKind,
    ...(match?.[2] !== undefined ? { fileKey: match[2] } : {}),
    ...(nodeId !== undefined ? { nodeId } : {}),
    normalizedUrl: parsed.toString(),
  };
}

export function matchFigmaMcpServer(server: LoomFigmaMcpServerLike, option: FigmaMcpOption): boolean {
  const haystack = `${server.id} ${server.name} ${server.command} ${server.args.join(" ")} ${server.url}`.toLowerCase();
  if (option.matchers.some((needle) => haystack.includes(needle))) return true;
  if (option.slug === "figma") {
    return server.id.trim().toLowerCase() === "figma" || server.name.trim().toLowerCase() === "figma";
  }
  return false;
}

export function buildFigmaUrlPrompt(input: {
  rawUrl: string;
  urlInfo: ParsedFigmaUrlInfo;
  enabledServerNames: readonly string[];
  notes: string;
  locale?: string | null;
}): string {
  const zh = isZhLocale(input.locale);
  const lines = zh
    ? [
        "请通过 Figma MCP 读取这个设计链接，提取布局结构、视觉样式与设计 Token，并在当前工作区还原实现：",
        `- 设计链接：${input.urlInfo.normalizedUrl || input.rawUrl.trim()}`,
        input.urlInfo.fileKey
          ? `- File Key：${input.urlInfo.fileKey}${input.urlInfo.nodeId ? ` · Node ID：${input.urlInfo.nodeId}` : ""}`
          : "",
        input.enabledServerNames.length > 0
          ? `- 已启用 MCP：${input.enabledServerNames.join(" / ")}（请优先调用 MCP 工具获取完整节点树、变量与截图）`
          : "- 若暂未配置 Figma MCP，请提醒我在「插件市场 → Figma」先配置 Token，或直接上传 `.fig` 本地副本",
        input.notes.trim() ? `- 补充需求：\n${input.notes.trim()}` : "",
      ]
    : [
        "Please read this Figma link via Figma MCP, extract its layout structure, visual styles, and design tokens, and implement it in the current workspace:",
        `- Design link: ${input.urlInfo.normalizedUrl || input.rawUrl.trim()}`,
        input.urlInfo.fileKey
          ? `- File Key: ${input.urlInfo.fileKey}${input.urlInfo.nodeId ? ` · Node ID: ${input.urlInfo.nodeId}` : ""}`
          : "",
        input.enabledServerNames.length > 0
          ? `- Enabled MCP: ${input.enabledServerNames.join(" / ")} (prefer MCP tools for the full node tree, variables, and screenshots)`
          : "- If Figma MCP is not configured yet, remind me to configure it in Plugins → Figma, or upload a local `.fig` copy instead",
        input.notes.trim() ? `- Additional notes:\n${input.notes.trim()}` : "",
      ];
  return lines.filter(Boolean).join("\n");
}

export interface LoomFigmaImportModalHostProps {
  open: boolean;
  agentId?: string | undefined;
  locale?: string | null;
  mcpServers?: readonly LoomFigmaMcpServerLike[] | undefined;
  onClose: () => void;
  onListMcpServers?: (() => Promise<readonly LoomFigmaMcpServerLike[]>) | undefined;
  onImportFigmaFile: (input: {
    agentId: string;
    filename: string;
    base64: string;
    notes?: string | undefined;
  }) => Promise<LoomFigmaImportResult>;
  onStageFileResult: (input: {
    result: LoomFigmaImportResult;
    promptText: string;
    filename: string;
  }) => Promise<void> | void;
  onStageUrlPrompt: (promptText: string) => void;
  onOpenPluginSetup: (slug: FigmaPluginSlug) => void;
  onConnectMcpServer?: ((serverId: string) => Promise<void> | void) | undefined;
  onSaveAsDesignSystem?: ((input: { name: string; markdown: string }) => Promise<void> | void) | undefined;
}

export function LoomFigmaImportModalView(props: LoomFigmaImportModalHostProps) {
  const [tab, setTab] = React.useState<"file" | "url">("file");
  const [dragOver, setDragOver] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [savingDesignSystem, setSavingDesignSystem] = React.useState(false);
  const [savedDesignSystem, setSavedDesignSystem] = React.useState(false);
  const [connectingServerId, setConnectingServerId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [selectedFilename, setSelectedFilename] = React.useState("");
  const [selectedFileSize, setSelectedFileSize] = React.useState<number | null>(null);
  const [notes, setNotes] = React.useState("");
  const [importResult, setImportResult] = React.useState<LoomFigmaImportResult | null>(null);

  const [figmaUrl, setFigmaUrl] = React.useState("");
  const [liveServers, setLiveServers] = React.useState<readonly LoomFigmaMcpServerLike[] | null>(null);

  React.useEffect(() => {
    if (!props.open) return;
    setError(null);
    let cancelled = false;
    if (props.onListMcpServers) {
      void props
        .onListMcpServers()
        .then((list) => {
          if (!cancelled) setLiveServers(list);
        })
        .catch(() => undefined);
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [props.open, props.onClose, props.onListMcpServers]);

  if (!props.open || typeof document === "undefined") return null;

  const zh = isZhLocale(props.locale);
  const t = (zhText: string, enText: string) => pickLocaleText(props.locale, zhText, enText);
  const servers = liveServers ?? props.mcpServers ?? [];
  const urlInfo = parseFigmaUrlInfo(figmaUrl, props.locale);
  const activeFigmaServers = getFigmaMcpOptions(props.locale).map((option) => {
    const matched = servers.find((srv) => matchFigmaMcpServer(srv, option));
    const needsAuth = Boolean(
      matched &&
        matched.enabled &&
        matched.url.includes("mcp.figma.com") &&
        matched.healthStatus !== "ok" &&
        matched.oauthStatus !== "connected",
    );
    const status = !matched
      ? "missing"
      : !matched.enabled
        ? "disabled"
        : needsAuth
          ? "needs-auth"
          : "enabled";
    return {
      option,
      matched,
      status,
    } as const;
  });
  const enabledEntry = activeFigmaServers.find((entry) => entry.status === "enabled");
  const pendingAuthEntry = activeFigmaServers.find((entry) => entry.status === "needs-auth");
  const disabledEntry = activeFigmaServers.find((entry) => entry.status === "disabled");

  const handleConnectServer = async (serverId: string, fallbackSlug: FigmaPluginSlug) => {
    if (!props.onConnectMcpServer) {
      props.onOpenPluginSetup(fallbackSlug);
      return;
    }
    setError(null);
    setConnectingServerId(serverId);
    try {
      await props.onConnectMcpServer(serverId);
      if (props.onListMcpServers) {
        const refreshed = await props.onListMcpServers();
        setLiveServers(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectingServerId(null);
    }
  };

  const processLocalFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!/\.(fig|jam|deck)$/i.test(lower)) {
      setError(t("请选择 .fig、.jam 或 .deck 格式的 Figma 本地导出文件。", "Please choose a local Figma export file (.fig, .jam, or .deck)."));
      return;
    }
    if (!props.agentId) {
      setError(t("当前没有选中的对话助手，请先打开或新建一个对话。", "No active assistant conversation selected. Open or create a chat first."));
      return;
    }

    setError(null);
    setImporting(true);
    setSavedDesignSystem(false);
    setSelectedFilename(file.name);
    setSelectedFileSize(file.size);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength === 0) {
        throw new Error(t("所选文件为空，请重新从 Figma 导出（File → Save local copy）。", "Selected file is empty. Please re-export from Figma (File → Save local copy)."));
      }
      const base64 = bytesToBase64(bytes);
      const result = await props.onImportFigmaFile({
        agentId: props.agentId,
        filename: file.name,
        base64,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setImportResult(result);
    } catch (err) {
      setImportResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleStageFile = async () => {
    if (!importResult) return;
    if (!props.agentId) {
      setError(t("当前没有选中的对话助手，请先打开或新建一个对话。", "No active assistant conversation selected. Open or create a chat first."));
      return;
    }
    const trimmedNotes = notes.trim();
    const basePrompt = importResult.suggestedPrompt;
    const promptText =
      trimmedNotes && !basePrompt.includes(trimmedNotes)
        ? `${basePrompt}\n${t("我的补充要求：", "Additional notes: ")}${trimmedNotes}`
        : basePrompt;
    await props.onStageFileResult({
      result: importResult,
      promptText,
      filename: selectedFilename || "figma-design",
    });
    props.onClose();
  };

  const handleStageUrl = () => {
    if (!props.agentId) {
      setError(t("当前没有选中的对话助手，请先打开或新建一个对话。", "No active assistant conversation selected. Open or create a chat first."));
      return;
    }
    if (!urlInfo.valid) {
      setError(t("请输入有效的 Figma 设计链接（例如 https://www.figma.com/design/...）。", "Please enter a valid Figma URL (e.g. https://www.figma.com/design/...)."));
      return;
    }
    const enabledNames = activeFigmaServers
      .filter((item) => item.status === "enabled" && item.matched)
      .map((item) => item.matched?.name || item.option.title);
    const promptText = buildFigmaUrlPrompt({
      rawUrl: figmaUrl,
      urlInfo,
      enabledServerNames: enabledNames,
      notes,
      locale: props.locale,
    });
    props.onStageUrlPrompt(promptText);
    props.onClose();
  };

  const isConnectingMcp = Boolean(
    pendingAuthEntry?.matched && connectingServerId === pendingAuthEntry.matched.id,
  );

  const mcpPillState = enabledEntry
    ? {
        dotClass: "is-ready",
        label: t("Figma MCP 已就绪", "Figma MCP Ready"),
        onClick: () => props.onOpenPluginSetup(enabledEntry.option.slug),
      }
    : pendingAuthEntry?.matched
      ? {
          dotClass: "is-pending",
          label: isConnectingMcp
            ? t("正在授权 Figma…", "Authorizing Figma…")
            : t("Figma MCP 待授权 · 点击授权", "Figma MCP Needs Auth · Click to Connect"),
          onClick: () =>
            void handleConnectServer(pendingAuthEntry.matched!.id, pendingAuthEntry.option.slug),
        }
      : disabledEntry
        ? {
            dotClass: "is-pending",
            label: t("Figma MCP 未启用 · 管理", "Figma MCP Disabled · Manage"),
            onClick: () => props.onOpenPluginSetup(disabledEntry.option.slug),
          }
        : {
            dotClass: "is-missing",
            label: t("配置 Figma MCP", "Configure Figma MCP"),
            onClick: () => props.onOpenPluginSetup("figma"),
          };

  const dropzoneTitle = importing
    ? zh
      ? `正在离线解析 ${selectedFilename || "Figma 文件"}…`
      : `Parsing ${selectedFilename || "Figma file"} offline…`
    : selectedFilename
      ? zh
        ? `已选择：${selectedFilename}`
        : `Selected: ${selectedFilename}`
      : t("点击选择或拖入本地文件", "Click to choose or drop a local file");

  const dropzoneHint = importing
    ? t("正在提取图层树、色板与切图资源…", "Extracting layer tree, color palette, and assets…")
    : selectedFileSize !== null && importResult
      ? `${formatBytes(selectedFileSize)} · ${t("点击可重新选择", "Click to reselect")}`
      : t("支持 .fig · .jam · .deck 离线解析", "Supports offline parsing for .fig · .jam · .deck");

  const canSubmit = tab === "file" ? Boolean(importResult) && !importing : urlInfo.valid;

  return createPortal(
    <div
      className="loom-figma-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        className="loom-figma-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loom-figma-modal-title"
      >
        <div className="loom-figma-modal-header">
          <div className="loom-figma-modal-heading">
            <h2 id="loom-figma-modal-title" className="loom-figma-modal-title">
              {t("导入 Figma 设计稿", "Import Figma Design")}
            </h2>
            <p className="loom-figma-modal-subtitle">
              {t(
                "解析图层结构与设计 Token，导入后自动填入当前输入框。",
                "Parse layer structure and design tokens, then stage into the composer.",
              )}
            </p>
          </div>
          <button
            type="button"
            className="loom-figma-modal-close"
            onClick={props.onClose}
            aria-label={t("关闭弹窗", "Close dialog")}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="loom-figma-modal-tabs" role="tablist" aria-label={t("导入方式", "Import method")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "file"}
            className="loom-figma-modal-tab"
            onClick={() => setTab("file")}
          >
            <FileUp size={15} aria-hidden="true" />
            <span>{t("本地文件", "Local file")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "url"}
            className="loom-figma-modal-tab"
            onClick={() => setTab("url")}
          >
            <Link2 size={15} aria-hidden="true" />
            <span>{t("Figma 链接", "Figma link")}</span>
          </button>
        </div>

        {error ? <div className="loom-figma-error">{error}</div> : null}

        {tab === "file" ? (
          <div role="tabpanel" className="loom-figma-panel">
            <label
              className={`loom-figma-dropzone${dragOver ? " is-dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer?.files?.[0];
                if (file) void processLocalFile(file);
              }}
            >
              <input
                type="file"
                accept=".fig,.jam,.deck"
                disabled={importing}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) void processLocalFile(file);
                }}
              />
              <div className="loom-figma-dropzone-icon" aria-hidden="true">
                <FilePlus2 size={20} strokeWidth={1.75} />
              </div>
              <div className="loom-figma-dropzone-text">
                <span className="loom-figma-dropzone-title">{dropzoneTitle}</span>
                <span className="loom-figma-dropzone-hint">{dropzoneHint}</span>
              </div>
            </label>

            {importResult ? (
              <div className="loom-figma-preview-card">
                <div className="loom-figma-preview-top">
                  {importResult.thumbnailBase64 ? (
                    <img
                      className="loom-figma-preview-thumb"
                      src={`data:image/png;base64,${importResult.thumbnailBase64}`}
                      alt={importResult.label}
                    />
                  ) : null}
                  <div className="loom-figma-preview-meta">
                    <div className="loom-figma-preview-name">{importResult.label}</div>
                    <div className="loom-figma-stats-row">
                      <span className="loom-figma-stat-pill">
                        {importResult.inventory.pageCount} {t("页面", "pages")}
                      </span>
                      <span className="loom-figma-stat-pill">
                        {importResult.inventory.frameCount} {t("画板", "frames")}
                      </span>
                      <span className="loom-figma-stat-pill">
                        {importResult.inventory.nodeCount} {t("节点", "nodes")}
                      </span>
                      <span className="loom-figma-stat-pill">
                        {importResult.inventory.assetCount} {t("切图", "assets")}
                      </span>
                    </div>
                  </div>
                </div>

                {importResult.inventory.colors.length > 0 ? (
                  <div className="loom-figma-swatches">
                    {importResult.inventory.colors.slice(0, 6).map((color) => (
                      <span key={color} className="loom-figma-swatch">
                        <span className="loom-figma-swatch-dot" style={{ background: color }} />
                        {color}
                      </span>
                    ))}
                  </div>
                ) : null}

                {importResult.inventory.warnings.length > 0 ? (
                  <ul className="loom-figma-warnings">
                    {importResult.inventory.warnings.map((w, idx) => (
                      <li key={`${idx}-${w}`}>{w}</li>
                    ))}
                  </ul>
                ) : null}

                {props.onSaveAsDesignSystem && importResult.designSystemMarkdown ? (
                  <div style={{ marginTop: 10, display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="loom-figma-btn-secondary"
                      disabled={savingDesignSystem || savedDesignSystem}
                      onClick={() => {
                        if (!importResult.designSystemMarkdown) return;
                        setSavingDesignSystem(true);
                        void Promise.resolve(
                          props.onSaveAsDesignSystem!({
                            name: importResult.label,
                            markdown: importResult.designSystemMarkdown,
                          }),
                        )
                          .then(() => setSavedDesignSystem(true))
                          .catch((err) =>
                            setError(err instanceof Error ? err.message : String(err)),
                          )
                          .finally(() => setSavingDesignSystem(false));
                      }}
                    >
                      {savedDesignSystem
                        ? t("已存为设计规范", "Saved as DESIGN.md")
                        : savingDesignSystem
                          ? t("保存中…", "Saving…")
                          : t("存为设计规范 (DESIGN.md)", "Save as DESIGN.md")}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div role="tabpanel" className="loom-figma-panel">
            <div className="loom-figma-label-row">
              <label htmlFor="loom-figma-url-input" className="loom-figma-label">
                {t("设计稿或节点链接", "Design or node link")}
              </label>
              <button
                type="button"
                className="loom-figma-mcp-pill"
                disabled={isConnectingMcp}
                onClick={mcpPillState.onClick}
              >
                <span className={`loom-figma-mcp-dot ${mcpPillState.dotClass}`} aria-hidden="true" />
                <span>{mcpPillState.label}</span>
              </button>
            </div>

            <div className="loom-figma-url-wrap">
              <span className="loom-figma-url-icon" aria-hidden="true">
                <Link2 size={16} />
              </span>
              <input
                id="loom-figma-url-input"
                type="url"
                className="loom-figma-text-input is-url"
                placeholder="https://www.figma.com/design/..."
                aria-label={t("Figma 链接", "Figma link")}
                value={figmaUrl}
                onChange={(e) => setFigmaUrl(e.target.value)}
              />
            </div>

            {figmaUrl.trim() && !urlInfo.valid ? (
              <p className="loom-figma-helper is-error">
                {t(
                  "请粘贴包含 /design/、/file/、/board/ 或 /slides/ 的 Figma 链接。",
                  "Paste a Figma link containing /design/, /file/, /board/, or /slides/.",
                )}
              </p>
            ) : urlInfo.valid ? (
              <p className="loom-figma-helper">
                {t("已识别：", "Detected: ")}
                {urlInfo.kindLabel}
                {urlInfo.nodeId ? ` · Node ${urlInfo.nodeId}` : ""}
              </p>
            ) : (
              <p className="loom-figma-helper">
                {t(
                  "支持粘贴整个文件或指定 Frame 节点链接（含 node-id）。",
                  "Supports full file links or specific Frame links (with node-id).",
                )}
              </p>
            )}
          </div>
        )}

        <label className="loom-figma-field" htmlFor="loom-figma-notes-input">
          <span className="loom-figma-label">{t("补充需求（可选）", "Additional notes (optional)")}</span>
          <input
            id="loom-figma-notes-input"
            type="text"
            className="loom-figma-text-input"
            placeholder={t(
              "例如：优先还原首页 Hero 与导航栏，保持主色调与字体层级",
              "e.g., Focus on the hero section and navbar, preserving colors and typography",
            )}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>

        <div className="loom-figma-modal-footer">
          <span className="loom-figma-footer-note">{t("仅填入草稿，不自动发送", "Staged as draft only, not sent automatically")}</span>
          <div className="loom-figma-footer-actions">
            <button type="button" className="loom-figma-btn-secondary" onClick={props.onClose}>
              {t("取消", "Cancel")}
            </button>
            <button
              type="button"
              className="loom-figma-btn-primary"
              disabled={!canSubmit}
              onClick={() => (tab === "file" ? void handleStageFile() : handleStageUrl())}
            >
              {t("填入输入框", "Insert into composer")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function mountLoomFigmaImportModal(
  container: HTMLElement,
  initialProps: LoomFigmaImportModalHostProps,
): LoomPanelMountHandle<LoomFigmaImportModalHostProps> {
  return createReactPanelMount(LoomFigmaImportModalView, container, initialProps);
}
