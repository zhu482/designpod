import React from "react";
import { isZhLocale } from "./locale-utils";
import type { LoomCanvasBackend, LoomCanvasFileInfo } from "./types";

export {
  formatReasoningStatsBadge,
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./whiteboard/codec";
export type { LoomReasoningSavedDetail } from "./whiteboard/paths";
export { DESIGNPOD_REASONING_SAVED_EVENT } from "./whiteboard/paths";

interface DesktopThumbnailBridge {
  captureHtml?: (input: {
    url?: string;
    html?: string;
    baseUrl?: string;
    isPresentation?: boolean;
    outputWidth?: number;
    fullPage?: boolean;
    viewportWidth?: number;
    maxHeight?: number;
    priority?: "high" | "low";
  }) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
}

function getDesktopThumbnailBridge(): DesktopThumbnailBridge | null {
  if (typeof window === "undefined") return null;
  const desktop = (window as unknown as { odbDesktop?: { thumbnail?: DesktopThumbnailBridge } })
    .odbDesktop;
  return desktop?.thumbnail?.captureHtml ? desktop.thumbnail : null;
}

export function hasDesktopThumbnailBridge(): boolean {
  return getDesktopThumbnailBridge() !== null;
}

export function getCachedStaticHtmlThumbnail(cacheKey: string): string | null | undefined {
  return htmlThumbMemoryCache.get(cacheKey);
}

export function setCachedStaticHtmlThumbnail(cacheKey: string, value: string | null): void {
  setMemoryCache(cacheKey, value);
}

const INTERNAL_SLUG_RE =
  /^(?:canvas-)?(?:basic-(?:text|sketch|page|storyboard|video|audio|table)|ppt|webpage|page|doc|clip|sketch)-[a-z0-9_-]+$/i;
const LEADING_TIMESTAMP_RE = /^\d{10,14}[-_]+/;
const IMPORT_SUFFIX_RE = /-[a-z0-9]{7,9}-[a-z0-9]{4}(?=\.[^.]+$)/i;
const STRIP_DISPLAY_EXT_RE =
  /\.(?:reasoning\.json|sketch\.json|storyboard\.json|timeline\.json|video-edit\.json|deck\.html?|slides\.html?|ppt\.html?|html?|markdown|md|txt)$/i;

function defaultFileKindTitle(
  filePath: string,
  isPresentation: boolean | undefined,
  isZh: boolean,
): string {
  const lower = filePath.toLowerCase();
  if (isPresentation || /(?:ppt|deck|slide)/i.test(lower))
    return isZh ? "未命名演示文稿" : "Untitled Presentation";
  if (/\.html?$/i.test(lower)) return isZh ? "未命名网页" : "Untitled Webpage";
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return isZh ? "思考白板" : "Reasoning Board";
  if (/\.storyboard\.json$/i.test(lower)) return isZh ? "分镜脚本" : "Storyboard";
  if (/\.(?:timeline|video-edit)\.json$/i.test(lower)) return isZh ? "剪辑工程" : "Video Timeline";
  if (/\.(?:md|markdown|txt)$/i.test(lower)) return isZh ? "未命名文档" : "Untitled Document";
  return isZh ? "未命名文件" : "Untitled File";
}

export function formatWorkspaceFileTitle(
  file: Pick<LoomCanvasFileInfo, "path" | "title" | "isPresentation">,
  locale?: string | null,
): string {
  const isZh = isZhLocale(locale);
  const explicit = file.title?.trim();
  if (explicit) return explicit;
  const leaf = file.path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || file.path;
  let cleaned = leaf;
  for (let i = 0; i < 2; i += 1) {
    const next = cleaned.replace(LEADING_TIMESTAMP_RE, "");
    if (next && next !== cleaned) {
      cleaned = next;
    } else {
      break;
    }
  }
  const rawStemBeforeSuffix = cleaned.replace(STRIP_DISPLAY_EXT_RE, "").trim();
  if (!rawStemBeforeSuffix || INTERNAL_SLUG_RE.test(rawStemBeforeSuffix)) {
    return defaultFileKindTitle(file.path, file.isPresentation, isZh);
  }
  cleaned = cleaned.replace(IMPORT_SUFFIX_RE, "");
  const stem = cleaned.replace(STRIP_DISPLAY_EXT_RE, "").trim();
  if (!stem || INTERNAL_SLUG_RE.test(stem)) {
    return defaultFileKindTitle(file.path, file.isPresentation, isZh);
  }
  if (STRIP_DISPLAY_EXT_RE.test(cleaned)) {
    return stem;
  }
  return cleaned;
}

export function isPdfFile(filePath: string, mimeType = ""): boolean {
  return mimeType.toLowerCase() === "application/pdf" || /\.pdf$/i.test(filePath);
}

export function buildPdfPageThumbUrl(fileUrl: string, width = 420): string {
  const sep = fileUrl.includes("?") ? "&" : "?";
  return `${fileUrl}${sep}pdf=page&page=1&width=${width}`;
}

export function formatMiniDocBadge(filePath: string, mimeType = ""): string {
  const lower = filePath.toLowerCase();
  if (isPdfFile(lower, mimeType)) return "PDF";
  if (/\.docx?$/i.test(lower)) return "DOCX";
  if (/\.xlsx?$/i.test(lower)) return "XLSX";
  if (/\.csv$/i.test(lower)) return "CSV";
  if (/\.tsv$/i.test(lower)) return "TSV";
  if (/\.mdx?$|markdown$/i.test(lower)) return "MD";
  if (/\.txt$/i.test(lower)) return "TXT";
  if (/\.json$/i.test(lower)) return "JSON";
  if (/\.tsx?$/i.test(lower)) return "TS";
  if (/\.jsx?$/i.test(lower)) return "JS";
  if (/\.py$/i.test(lower)) return "PY";
  if (/\.css$|\.scss$/i.test(lower)) return "CSS";
  if (/\.sql$/i.test(lower)) return "SQL";
  if (/\.ya?ml$/i.test(lower)) return "YAML";
  if (/\.sh$/i.test(lower)) return "SH";
  const ext = lower.split(".").pop();
  if (ext && ext.length <= 5 && ext !== lower) return ext.toUpperCase();
  return "DOC";
}

export function isMonospaceDocFile(filePath: string, mimeType = ""): boolean {
  const lower = filePath.toLowerCase();
  const mime = mimeType.toLowerCase();
  return (
    /\.(?:csv|tsv|json|ts|tsx|js|jsx|mjs|cjs|css|scss|py|go|rs|sql|sh|yml|yaml|xml|toml)$/i.test(
      lower,
    ) || mime.includes("json")
  );
}

const MAX_MEMORY_THUMBS = 240;
const htmlThumbMemoryCache = new Map<string, string | null>();
const htmlThumbInFlight = new Map<string, Promise<string | null>>();

export type ClientThumbnailPriority = "high" | "low";

interface ClientCaptureTask {
  readonly priority: ClientThumbnailPriority;
  readonly signal?: AbortSignal | undefined;
  readonly run: () => Promise<void>;
  readonly onCancelled?: (() => void) | undefined;
  cleanupAbort?: () => void;
}

const clientCaptureQueue: ClientCaptureTask[] = [];
let clientCaptureRunning = false;

function drainClientCaptureQueue(): void {
  if (clientCaptureRunning) return;
  while (clientCaptureQueue.length > 0) {
    const highIdx = clientCaptureQueue.findIndex(
      (item) => item.priority === "high" && !item.signal?.aborted,
    );
    const nextIdx = highIdx >= 0 ? highIdx : 0;
    const next = clientCaptureQueue.splice(nextIdx, 1)[0];
    if (!next) return;
    next.cleanupAbort?.();
    next.cleanupAbort = undefined;
    if (next.signal?.aborted) {
      next.onCancelled?.();
      continue;
    }
    clientCaptureRunning = true;
    void next
      .run()
      .catch(() => undefined)
      .finally(() => {
        clientCaptureRunning = false;
        drainClientCaptureQueue();
      });
    return;
  }
}

function enqueueClientCapture(task: ClientCaptureTask): void {
  if (task.signal?.aborted) {
    task.onCancelled?.();
    return;
  }
  if (task.signal) {
    const onAbort = () => {
      const idx = clientCaptureQueue.indexOf(task);
      if (idx >= 0) {
        clientCaptureQueue.splice(idx, 1);
        task.cleanupAbort?.();
        task.cleanupAbort = undefined;
        task.onCancelled?.();
      }
    };
    task.signal.addEventListener("abort", onAbort, { once: true });
    task.cleanupAbort = () => task.signal?.removeEventListener("abort", onAbort);
  }
  clientCaptureQueue.push(task);
  drainClientCaptureQueue();
}

function setMemoryCache(key: string, value: string | null): void {
  htmlThumbMemoryCache.set(key, value);
  while (htmlThumbMemoryCache.size > MAX_MEMORY_THUMBS) {
    const oldest = htmlThumbMemoryCache.keys().next().value;
    if (oldest !== undefined) htmlThumbMemoryCache.delete(oldest);
  }
}

function toAbsoluteUrl(url: string): string {
  if (typeof window === "undefined") return url;
  try {
    return new URL(url, window.location.href).toString();
  } catch {
    return url;
  }
}

import { scopeLoomHttpUrl } from "./loom-file-url";

const AGENT_HTML_FILE_PATH_RE =
  /\/api\/loom(?:\/spaces\/([^/?#]+))?\/files\/agent\/([^/?#]+)\/([^?#]+)$/i;

/**
 * Derives the server-rendered cached thumbnail URL (`/api/loom/agents/:agentId/thumbnails/render`)
 * for any agent workspace HTML file URL so browser-only sessions (without Electron's offscreen
 * `captureHtml` bridge) and desktop fallback paths render real webpage/presentation thumbnails.
 */
export function deriveServerHtmlThumbnailUrl(
  sourceUrl: string,
  options?: {
    isPresentation?: boolean;
    fullPage?: boolean;
    viewportWidth?: number;
    cacheKey?: string;
  },
): string | null {
  const clean = sourceUrl.trim();
  if (!clean) return null;
  let pathname = clean;
  let queryRev = "";
  try {
    const parsed = new URL(clean, "http://localhost");
    pathname = parsed.pathname;
    queryRev =
      parsed.searchParams.get("v") ??
      parsed.searchParams.get("rev") ??
      parsed.searchParams.get("ver") ??
      parsed.searchParams.get("live") ??
      "";
  } catch {
    // Keep raw path fallback.
  }
  const match = AGENT_HTML_FILE_PATH_RE.exec(pathname);
  if (!match?.[2] || !match[3]) return null;
  const rawSpaceId = match[1] ? decodeURIComponent(match[1]) : undefined;
  const rawAgentId = match[2];
  let relPath: string;
  try {
    relPath = match[3]
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/")
      .replace(/^\/+/, "");
  } catch {
    relPath = match[3].replace(/^\/+/, "");
  }
  if (!/\.html?$/i.test(relPath)) return null;
  const mode = options?.isPresentation ? "presentation" : options?.fullPage ? "canvas" : "hero";
  const w = Math.max(360, Math.min(4096, Math.round(options?.viewportWidth ?? 1280)));
  const cacheRev =
    queryRev ||
    (options?.cacheKey?.includes("@")
      ? options.cacheKey.slice(options.cacheKey.lastIndexOf("@") + 1)
      : "");
  const revParam = cacheRev && cacheRev !== "0" ? `&rev=${encodeURIComponent(cacheRev)}` : "";
  return scopeLoomHttpUrl(
    `/api/loom/agents/${rawAgentId}/thumbnails/render?path=${encodeURIComponent(relPath)}&mode=${mode}&w=${w}${revParam}`,
    rawSpaceId,
  );
}

export function requestStaticHtmlThumbnail(options: {
  cacheKey: string;
  sourceUrl: string;
  html?: string;
  baseUrl?: string;
  isPresentation?: boolean;
  fullPage?: boolean;
  viewportWidth?: number;
  outputWidth?: number;
  maxHeight?: number;
  priority?: ClientThumbnailPriority;
  signal?: AbortSignal;
  onPersist?: (dataUrl: string) => Promise<{ thumbnailUrl: string } | null>;
}): Promise<string | null> {
  if (htmlThumbMemoryCache.has(options.cacheKey)) {
    return Promise.resolve(htmlThumbMemoryCache.get(options.cacheKey) ?? null);
  }
  if (options.signal?.aborted) {
    return Promise.resolve(null);
  }
  const existing = htmlThumbInFlight.get(options.cacheKey);
  if (existing) return existing;

  const serverFallbackUrl = deriveServerHtmlThumbnailUrl(options.sourceUrl, {
    isPresentation: options.isPresentation,
    fullPage: options.fullPage,
    viewportWidth: options.viewportWidth,
    cacheKey: options.cacheKey,
  });
  const bridge = getDesktopThumbnailBridge();
  if (!bridge?.captureHtml) {
    if (serverFallbackUrl) {
      setMemoryCache(options.cacheKey, serverFallbackUrl);
      return Promise.resolve(serverFallbackUrl);
    }
    return Promise.resolve(null);
  }

  const priority = options.priority ?? "high";
  const task = new Promise<string | null>((resolve) => {
    const finishAborted = () => {
      htmlThumbInFlight.delete(options.cacheKey);
      resolve(null);
    };

    const run = async () => {
      if (options.signal?.aborted) {
        finishAborted();
        return;
      }
      try {
        const result = await bridge.captureHtml!({
          ...(options.html
            ? {
                html: options.html,
                baseUrl: toAbsoluteUrl(options.baseUrl ?? options.sourceUrl),
              }
            : { url: toAbsoluteUrl(options.sourceUrl) }),
          isPresentation: Boolean(options.isPresentation),
          outputWidth: options.outputWidth ?? (options.fullPage ? 720 : 560),
          ...(options.fullPage ? { fullPage: true } : {}),
          ...(options.viewportWidth ? { viewportWidth: options.viewportWidth } : {}),
          ...(options.maxHeight ? { maxHeight: options.maxHeight } : {}),
          priority,
        });
        if (result?.ok && result.dataUrl) {
          setMemoryCache(options.cacheKey, result.dataUrl);
          if (options.onPersist) {
            void options
              .onPersist(result.dataUrl)
              .then((saved) => {
                if (saved?.thumbnailUrl) {
                  setMemoryCache(options.cacheKey, saved.thumbnailUrl);
                }
              })
              .catch(() => undefined);
          }
          resolve(result.dataUrl);
          return;
        }
        if (serverFallbackUrl) {
          setMemoryCache(options.cacheKey, serverFallbackUrl);
          resolve(serverFallbackUrl);
          return;
        }
        resolve(null);
      } catch {
        if (serverFallbackUrl) {
          setMemoryCache(options.cacheKey, serverFallbackUrl);
          resolve(serverFallbackUrl);
          return;
        }
        resolve(null);
      } finally {
        htmlThumbInFlight.delete(options.cacheKey);
      }
    };

    enqueueClientCapture({
      priority,
      signal: options.signal,
      run,
      onCancelled: finishAborted,
    });
  });

  htmlThumbInFlight.set(options.cacheKey, task);
  return task;
}

export function prewarmWorkspaceHtmlThumbnail(input: {
  agentId: string;
  path: string;
  html: string;
  mtimeMs?: number;
  isPresentation?: boolean;
  backend: Pick<LoomCanvasBackend, "saveWorkspaceThumbnail" | "statFile">;
  baseUrl?: string;
}): void {
  const bridge = getDesktopThumbnailBridge();
  if (!bridge?.captureHtml || !input.backend.saveWorkspaceThumbnail) return;
  enqueueClientCapture({
    priority: "low",
    run: async () => {
      try {
        let mtimeMs = input.mtimeMs ?? 0;
        if (mtimeMs <= 0) {
          const stat = await input.backend.statFile(input.agentId, input.path).catch(() => null);
          if (stat?.exists && stat.mtimeMs > 0) mtimeMs = stat.mtimeMs;
        }
        if (mtimeMs <= 0) return;
        const result = await bridge.captureHtml!({
          html: input.html,
          ...(input.baseUrl ? { baseUrl: toAbsoluteUrl(input.baseUrl) } : {}),
          isPresentation: Boolean(input.isPresentation),
          outputWidth: 560,
          priority: "low",
        });
        if (!result?.ok || !result.dataUrl) return;
        const cacheKey = `ws:${input.agentId}:${input.path}@${Math.floor(mtimeMs)}`;
        setMemoryCache(cacheKey, result.dataUrl);
        const saved = await input.backend.saveWorkspaceThumbnail!({
          agentId: input.agentId,
          path: input.path,
          mtimeMs,
          dataUrl: result.dataUrl,
          ...(input.isPresentation ? { variant: "presentation" } : {}),
        }).catch(() => null);
        if (saved?.thumbnailUrl) {
          setMemoryCache(cacheKey, saved.thumbnailUrl);
        }
      } catch {
        // Best-effort background thumbnail prewarm.
      }
    },
  });
}

export function StaticHtmlThumb({
  cacheKey,
  sourceUrl,
  cachedThumbnailUrl,
  isPresentation = false,
  priority = "low",
  deferServerRender = false,
  onNeedVisiblePrewarm,
  onPersist,
  fallback,
  className,
}: {
  cacheKey: string;
  sourceUrl: string | null;
  cachedThumbnailUrl?: string | null;
  isPresentation?: boolean;
  priority?: ClientThumbnailPriority;
  /** When true in browser mode, wait for external prewarm coordinator instead of firing /thumbnails/render <img> sockets. */
  deferServerRender?: boolean;
  onNeedVisiblePrewarm?: () => void;
  onPersist?: (dataUrl: string) => Promise<{ thumbnailUrl: string } | null>;
  fallback: React.ReactNode;
  className?: string;
}) {
  const hostRef = React.useRef<HTMLSpanElement | null>(null);
  const prewarmNotifiedRef = React.useRef(false);
  const [visible, setVisible] = React.useState(false);
  const [imgFailed, setImgFailed] = React.useState(false);
  const [src, setSrc] = React.useState<string | null>(() => {
    if (cachedThumbnailUrl) return cachedThumbnailUrl;
    return htmlThumbMemoryCache.get(cacheKey) ?? null;
  });

  React.useEffect(() => {
    setImgFailed(false);
    prewarmNotifiedRef.current = false;
    if (cachedThumbnailUrl) {
      setMemoryCache(cacheKey, cachedThumbnailUrl);
      setSrc(cachedThumbnailUrl);
      return;
    }
    const mem = htmlThumbMemoryCache.get(cacheKey);
    if (mem !== undefined) {
      setSrc(mem);
    } else {
      setSrc(null);
    }
  }, [cacheKey, cachedThumbnailUrl]);

  React.useEffect(() => {
    if (src || !sourceUrl) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "180px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [sourceUrl, src]);

  React.useEffect(() => {
    if (!visible || src || !sourceUrl) return;
    if (htmlThumbMemoryCache.has(cacheKey) && htmlThumbMemoryCache.get(cacheKey) === null) return;
    if (deferServerRender && !hasDesktopThumbnailBridge()) {
      if (!prewarmNotifiedRef.current) {
        prewarmNotifiedRef.current = true;
        onNeedVisiblePrewarm?.();
      }
      return;
    }
    const controller = new AbortController();
    let active = true;
    void requestStaticHtmlThumbnail({
      cacheKey,
      sourceUrl,
      isPresentation,
      priority,
      signal: controller.signal,
      onPersist,
    }).then((resolved) => {
      if (active && resolved) setSrc(resolved);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    cacheKey,
    deferServerRender,
    isPresentation,
    onNeedVisiblePrewarm,
    onPersist,
    priority,
    sourceUrl,
    src,
    visible,
  ]);

  return (
    <span
      ref={hostRef}
      className={className ? `loom-static-html-thumb ${className}` : "loom-static-html-thumb"}
    >
      {src && !imgFailed ? (
        <img
          src={src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          data-presentation={isPresentation ? "true" : "false"}
          onError={() => setImgFailed(true)}
        />
      ) : (
        fallback
      )}
    </span>
  );
}

export function MiniDocumentThumb({
  title,
  excerpt,
  badge,
  monospace = false,
  compact = false,
}: {
  title: string;
  excerpt?: string | null;
  badge: string;
  monospace?: boolean;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <span className="loom-mini-doc-compact" aria-hidden="true">
        <span className="loom-mini-doc-compact-badge">{badge}</span>
        <span className="loom-mini-doc-compact-lines">
          <span />
          <span />
        </span>
      </span>
    );
  }
  const cleanExcerpt = excerpt?.trim() ?? "";
  return (
    <span className={`loom-mini-doc-thumb${monospace ? " is-mono" : ""}`} aria-hidden="true">
      <span className="loom-mini-doc-head">
        <span className="loom-mini-doc-badge">{badge}</span>
      </span>
      <span className="loom-mini-doc-title">{title}</span>
      {cleanExcerpt ? (
        <span className="loom-mini-doc-excerpt">{cleanExcerpt}</span>
      ) : (
        <span className="loom-mini-doc-skeleton">
          <span style={{ width: "86%" }} />
          <span style={{ width: "72%" }} />
          <span style={{ width: "58%" }} />
        </span>
      )}
    </span>
  );
}

export function PdfPageThumb({
  fileUrl,
  title,
  compact = false,
}: {
  fileUrl: string;
  title: string;
  compact?: boolean;
}) {
  const [failed, setFailed] = React.useState(false);
  const thumbUrl = React.useMemo(
    () => buildPdfPageThumbUrl(fileUrl, compact ? 160 : 420),
    [compact, fileUrl],
  );

  React.useEffect(() => {
    setFailed(false);
  }, [thumbUrl]);

  if (failed) {
    return <MiniDocumentThumb title={title} badge="PDF" compact={compact} />;
  }
  return (
    <img
      src={thumbUrl}
      alt=""
      draggable={false}
      loading="lazy"
      decoding="async"
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: "top center",
        background: "#ffffff",
      }}
      onError={() => setFailed(true)}
    />
  );
}
