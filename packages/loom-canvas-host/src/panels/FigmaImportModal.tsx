import { Button, Input, Textarea } from "@loom/components";
import type { LoomFigmaImportResult } from "@loom/contracts/ipc";
import { Check, ExternalLink, File as FileIcon, FileInput, Layers, Link2, X } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { createReactPanelMount, type LoomPanelMountHandle } from "./shared";

export type FigmaPluginSlug = "figma-context" | "figma" | "figma-console";

export interface LoomFigmaMcpServerLike {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly url: string;
  readonly enabled: boolean;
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
    slug: "figma-context",
    title: "Framelink Figma Context",
    badge: "免费版推荐",
    description: "只需 Figma Personal Access Token，提取压缩后的布局与样式上下文，还原界面高性价比。",
    matchers: ["figma-context", "figma-developer-mcp", "framelink"],
  },
  {
    slug: "figma",
    title: "Figma 官方桌面 MCP",
    badge: "官方只读",
    description: "直连本机 Figma 桌面端 (127.0.0.1:3845)，需付费 Dev/Full 席位，可直接读取变量与截图。",
    matchers: ["figma-desktop", "127.0.0.1:3845", "mcp.figma.com"],
  },
  {
    slug: "figma-console",
    title: "Southleft Figma Console",
    badge: "双向读写",
    description: "支持从链接读 Token/结构，也支持通过桌面桥接回写画布与校验设计系统，适合设计系统迭代。",
    matchers: ["figma-console", "figma-console-mcp", "southleft"],
  },
];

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

export interface ParsedFigmaUrlInfo {
  valid: boolean;
  kindLabel: string;
  fileKey?: string | undefined;
  nodeId?: string | undefined;
  normalizedUrl: string;
}

export function parseFigmaUrlInfo(rawUrl: string): ParsedFigmaUrlInfo {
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
  const kindMap: Record<string, string> = {
    design: "Design 设计稿",
    file: "Figma 文件",
    board: "FigJam 白板",
    slides: "Figma Slides 演示",
    proto: "交互原型",
    make: "Figma Make",
  };
  const rawNode = parsed.searchParams.get("node-id") ?? undefined;
  const nodeId = rawNode ? rawNode.replace("-", ":") : undefined;
  return {
    valid: Boolean(match),
    kindLabel: match?.[1] ? (kindMap[match[1]] ?? "Figma 链接") : "Figma 链接",
    ...(match?.[2] !== undefined ? { fileKey: match[2] } : {}),
    ...(nodeId !== undefined ? { nodeId } : {}),
    normalizedUrl: parsed.toString(),
  };
}

export function matchFigmaMcpServer(server: LoomFigmaMcpServerLike, option: FigmaMcpOption): boolean {
  const haystack = `${server.id} ${server.name} ${server.command} ${server.args.join(" ")} ${server.url}`.toLowerCase();
  return option.matchers.some((needle) => haystack.includes(needle));
}

export function buildFigmaUrlPrompt(input: {
  rawUrl: string;
  urlInfo: ParsedFigmaUrlInfo;
  enabledServerNames: readonly string[];
  notes: string;
}): string {
  const lines = [
    "请通过 Figma MCP 读取这个设计链接，提取布局结构、视觉样式与设计 Token，并在当前工作区还原实现：",
    `- 设计链接：${input.urlInfo.normalizedUrl || input.rawUrl.trim()}`,
    input.urlInfo.fileKey
      ? `- File Key：${input.urlInfo.fileKey}${input.urlInfo.nodeId ? ` · Node ID：${input.urlInfo.nodeId}` : ""}`
      : "",
    input.enabledServerNames.length > 0
      ? `- 已启用 MCP：${input.enabledServerNames.join(" / ")}（请优先调用 MCP 工具获取完整节点树、变量与截图）`
      : "- 若暂未配置 Figma MCP，请提醒我在「插件市场 → Figma」先配置 Token，或直接上传 `.fig` 本地副本",
    input.notes.trim() ? `- 补充需求：\n${input.notes.trim()}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

export interface LoomFigmaImportModalHostProps {
  open: boolean;
  agentId?: string | undefined;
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
}

export function LoomFigmaImportModalView(props: LoomFigmaImportModalHostProps) {
  const [tab, setTab] = React.useState<"file" | "url">("file");
  const [dragOver, setDragOver] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [selectedFilename, setSelectedFilename] = React.useState("");
  const [fileNotes, setFileNotes] = React.useState("");
  const [importResult, setImportResult] = React.useState<LoomFigmaImportResult | null>(null);
  const [editableFilePrompt, setEditableFilePrompt] = React.useState("");

  const [figmaUrl, setFigmaUrl] = React.useState("");
  const [urlNotes, setUrlNotes] = React.useState("");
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

  const servers = liveServers ?? props.mcpServers ?? [];
  const urlInfo = parseFigmaUrlInfo(figmaUrl);
  const activeFigmaServers = FIGMA_MCP_OPTIONS.map((option) => {
    const matched = servers.find((srv) => matchFigmaMcpServer(srv, option));
    return {
      option,
      matched,
      status: matched ? (matched.enabled ? "enabled" : "disabled") : "missing",
    } as const;
  });
  const hasEnabledFigmaMcp = activeFigmaServers.some((entry) => entry.status === "enabled");

  const processLocalFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!/\.(fig|jam|deck)$/i.test(lower)) {
      setError("请选择 .fig、.jam 或 .deck 格式的 Figma 本地导出文件。");
      return;
    }
    if (!props.agentId) {
      setError("当前没有选中的对话助手，请先打开或新建一个对话。");
      return;
    }

    setError(null);
    setImporting(true);
    setSelectedFilename(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength === 0) {
        throw new Error("所选文件为空，请重新从 Figma 导出（File → Save local copy）。");
      }
      const base64 = bytesToBase64(bytes);
      const result = await props.onImportFigmaFile({
        agentId: props.agentId,
        filename: file.name,
        base64,
        ...(fileNotes.trim() ? { notes: fileNotes.trim() } : {}),
      });
      setImportResult(result);
      setEditableFilePrompt(result.suggestedPrompt);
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
      setError("当前没有选中的对话助手，请先打开或新建一个对话。");
      return;
    }
    const promptText = editableFilePrompt.trim() || importResult.suggestedPrompt;
    await props.onStageFileResult({
      result: importResult,
      promptText,
      filename: selectedFilename || "figma-design",
    });
    props.onClose();
  };

  const handleStageUrl = () => {
    if (!props.agentId) {
      setError("当前没有选中的对话助手，请先打开或新建一个对话。");
      return;
    }
    if (!urlInfo.valid) {
      setError("请输入有效的 Figma 设计链接（例如 https://www.figma.com/design/...）。");
      return;
    }
    const enabledNames = activeFigmaServers
      .filter((item) => item.status === "enabled" && item.matched)
      .map((item) => item.matched?.name || item.option.title);
    const promptText = buildFigmaUrlPrompt({
      rawUrl: figmaUrl,
      urlInfo,
      enabledServerNames: enabledNames,
      notes: urlNotes,
    });
    props.onStageUrlPrompt(promptText);
    props.onClose();
  };

  return createPortal(
    <div
      className="loom-figma-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div className="loom-figma-modal" role="dialog" aria-modal="true" aria-labelledby="loom-figma-modal-title">
        <div className="loom-figma-modal-header">
          <div>
            <div className="loom-figma-modal-title-row">
              <Layers size={16} aria-hidden="true" />
              <h2 id="loom-figma-modal-title" className="loom-figma-modal-title">
                导入 Figma 设计稿
              </h2>
            </div>
            <p className="loom-figma-modal-subtitle">
              支持离线解析本地 .fig / .jam / .deck，也支持通过 Figma MCP 直连在线链接。生成后仅填入输入框，不会自动发送。
            </p>
          </div>
          <button type="button" className="loom-figma-modal-close" onClick={props.onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="loom-figma-modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className="loom-figma-modal-tab"
            aria-selected={tab === "file"}
            onClick={() => {
              setTab("file");
              setError(null);
            }}
          >
            <FileInput size={14} aria-hidden="true" />
            <span>本地文件 (.fig / .jam / .deck)</span>
          </button>
          <button
            type="button"
            role="tab"
            className="loom-figma-modal-tab"
            aria-selected={tab === "url"}
            onClick={() => {
              setTab("url");
              setError(null);
            }}
          >
            <Link2 size={14} aria-hidden="true" />
            <span>Figma 链接 &amp; MCP</span>
          </button>
        </div>

        <div className="loom-figma-modal-body">
          {error ? <div className="loom-figma-error">{error}</div> : null}

          {tab === "file" ? (
            <>
              <div className="loom-figma-field">
                <label className="loom-figma-field-label" htmlFor="loom-figma-file-notes">
                  <span>补充需求（可选，解析前填写会自动写入上下文提示词）</span>
                </label>
                <Input
                  id="loom-figma-file-notes"
                  type="text"
                  className="loom-figma-input"
                  placeholder="例如：先还原首页 Hero 和导航栏，保持主色调与字体层级"
                  value={fileNotes}
                  onChange={(e) => setFileNotes(e.target.value)}
                />
              </div>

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
                <FileIcon size={20} aria-hidden="true" />
                <div className="loom-figma-dropzone-title">
                  {importing
                    ? `正在离线解析 ${selectedFilename || "Figma 文件"}…`
                    : selectedFilename
                      ? `已选择：${selectedFilename}（点击或拖入可替换）`
                      : "点击选择或拖入 .fig / .jam / .deck 文件"}
                </div>
                <div className="loom-figma-dropzone-hint">
                  完全本地解析，无需 Figma 账号或联网；自动提取图层树、色板、字体、切图与缩略图写入工作区 figma/ 目录。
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
                        <span className="loom-figma-stat-pill">{importResult.inventory.pageCount} 页面</span>
                        <span className="loom-figma-stat-pill">{importResult.inventory.frameCount} 画板</span>
                        <span className="loom-figma-stat-pill">{importResult.inventory.nodeCount} 节点</span>
                        <span className="loom-figma-stat-pill">{importResult.inventory.componentCount} 组件</span>
                        <span className="loom-figma-stat-pill">{importResult.inventory.assetCount} 切图</span>
                      </div>
                    </div>
                  </div>

                  {importResult.inventory.colors.length > 0 ? (
                    <div className="loom-figma-swatches">
                      {importResult.inventory.colors.slice(0, 8).map((color) => (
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

                  <div className="loom-figma-field">
                    <label className="loom-figma-field-label" htmlFor="loom-figma-result-prompt">
                      <span>将填入输入框的提示词（可先微调）</span>
                      <span>目录：{importResult.snapshotDir}</span>
                    </label>
                    <Textarea
                      id="loom-figma-result-prompt"
                      className="loom-figma-textarea"
                      value={editableFilePrompt}
                      onChange={(e) => setEditableFilePrompt(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="loom-figma-field">
                <label className="loom-figma-field-label" htmlFor="loom-figma-url-input">
                  <span>Figma 设计链接</span>
                  {urlInfo.valid ? (
                    <span>
                      {urlInfo.kindLabel}
                      {urlInfo.nodeId ? ` · Node ${urlInfo.nodeId}` : ""}
                    </span>
                  ) : null}
                </label>
                <Input
                  id="loom-figma-url-input"
                  type="url"
                  className="loom-figma-input"
                  placeholder="https://www.figma.com/design/xxxx/Project?node-id=1-2"
                  value={figmaUrl}
                  onChange={(e) => setFigmaUrl(e.target.value)}
                />
                {figmaUrl.trim() && !urlInfo.valid ? (
                  <div className="loom-figma-url-meta">请粘贴包含 /design/、/file/、/board/ 或 /slides/ 的 Figma 链接。</div>
                ) : null}
              </div>

              <div className="loom-figma-field">
                <label className="loom-figma-field-label" htmlFor="loom-figma-url-notes">
                  <span>你想让助手怎么做（可选）</span>
                </label>
                <Textarea
                  id="loom-figma-url-notes"
                  className="loom-figma-textarea"
                  placeholder="例如：帮我读取这个页面并按响应式卡片布局实现成 React 页面"
                  value={urlNotes}
                  onChange={(e) => setUrlNotes(e.target.value)}
                />
              </div>

              <div className="loom-figma-field">
                <div className="loom-figma-field-label">
                  <span>可用的 Figma MCP 连接（按需任选其一配置）</span>
                  <span>{hasEnabledFigmaMcp ? "已检测到可用 MCP" : "尚未启用 MCP"}</span>
                </div>
                <div className="loom-figma-mcp-list">
                  {activeFigmaServers.map((entry) => (
                    <div
                      key={entry.option.slug}
                      className={`loom-figma-mcp-card${entry.status === "enabled" ? " is-ready" : ""}`}
                    >
                      <div className="loom-figma-mcp-info">
                        <div className="loom-figma-mcp-title-row">
                          <span className="loom-figma-mcp-name">{entry.option.title}</span>
                          <span className="loom-figma-mcp-badge">{entry.option.badge}</span>
                          {entry.status === "enabled" ? (
                            <span className="loom-figma-mcp-badge is-ready">
                              <Check size={10} aria-hidden="true" /> 已就绪
                            </span>
                          ) : (
                            <span className="loom-figma-mcp-badge">
                              {entry.status === "disabled" ? "已安装未启用" : "未配置"}
                            </span>
                          )}
                        </div>
                        <div className="loom-figma-mcp-desc">{entry.option.description}</div>
                      </div>
                      <Button
                        variant={entry.status === "enabled" ? "ghost" : "secondary"}
                        size="xs"
                        type="button"
                        onClick={() => props.onOpenPluginSetup(entry.option.slug)}
                      >
                        <span>{entry.status === "missing" ? "去配置" : "管理"}</span>
                        <ExternalLink size={12} aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="loom-figma-modal-footer">
          <span className="loom-figma-footer-note">只填草稿不自动发送，可继续编辑文字或补充参考图</span>
          <div className="loom-figma-footer-actions">
            <Button variant="ghost" size="sm" type="button" onClick={props.onClose}>
              取消
            </Button>
            {tab === "file" ? (
              <Button
                variant="primary"
                size="sm"
                type="button"
                disabled={!importResult || importing}
                onClick={() => void handleStageFile()}
              >
                填入输入框
              </Button>
            ) : (
              <Button variant="primary" size="sm" type="button" disabled={!urlInfo.valid} onClick={handleStageUrl}>
                生成提示词并填入
              </Button>
            )}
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
