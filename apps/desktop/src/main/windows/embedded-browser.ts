import { existsSync } from "node:fs";
import path from "node:path";
import type {
  OdbDesktopBrowserBounds,
  OdbDesktopBrowserCollectEvent,
  OdbDesktopBrowserExtractResult,
  OdbDesktopBrowserFetchedImage,
  OdbDesktopBrowserState,
} from "@opendesignbot/contracts";
import type { WebContents } from "electron";
import { app, BrowserWindow, clipboard, ipcMain, Menu, WebContentsView } from "electron";
import { desktopLocale } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";

function isZhDesktop(): boolean {
  return desktopLocale().startsWith("zh");
}

function dl(en: string, zh: string): string {
  return isZhDesktop() ? zh : en;
}

type EmbeddedGridMode = "off" | "columns" | "baseline8";
type EmbeddedViewportMode = "mobile" | "desktop";

const MOBILE_BROWSER_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

interface EmbeddedBrowserEntry {
  readonly sessionId: string;
  readonly view: WebContentsView;
  readonly owner: BrowserWindow;
  readonly desktopUserAgent: string;
  attached: boolean;
  visible: boolean;
  lastBounds: OdbDesktopBrowserBounds | null;
  gridMode: EmbeddedGridMode;
  viewportMode: EmbeddedViewportMode;
  url: string;
  title: string;
  loading: boolean;
  loadError: string | null;
}

function normalizeGridMode(raw: unknown): EmbeddedGridMode {
  if (raw === "columns" || raw === "baseline8" || raw === "off") return raw;
  return raw === true ? "columns" : "off";
}

function buildExtractPageScript(isZh: boolean): string {
  return `(() => {
  const isZh = ${JSON.stringify(isZh)};
  const seen = new Set();
  const images = [];
  const addImg = (src, alt, w, h) => {
    if (!src || typeof src !== "string") return;
    const clean = src.trim();
    if (!clean || clean.startsWith("data:image/svg") || clean.startsWith("blob:")) return;
    if (!/^https?:\\/\\//i.test(clean) && !clean.startsWith("data:image/")) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    images.push({ src: clean, alt: String(alt || "").slice(0, 120), width: Math.round(w || 0), height: Math.round(h || 0) });
  };

  for (const img of Array.from(document.images || [])) {
    const rect = img.getBoundingClientRect();
    const w = img.naturalWidth || rect.width || 0;
    const h = img.naturalHeight || rect.height || 0;
    if (w < 64 && h < 64) continue;
    addImg(img.currentSrc || img.src || img.getAttribute("data-src") || "", img.alt || img.title || "", w, h);
  }

  for (const el of Array.from(document.querySelectorAll("[style*='background-image'], figure, picture source")).slice(0, 200)) {
    if (el.tagName === "SOURCE") {
      const srcset = el.getAttribute("srcset") || "";
      const first = srcset.split(",")[0]?.trim().split(/\\s+/)[0];
      if (first) addImg(first, "", 400, 300);
      continue;
    }
    const bg = getComputedStyle(el).backgroundImage || "";
    const match = /url\\(["']?([^"')]+)["']?\\)/i.exec(bg);
    if (match && match[1]) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 80 && rect.height >= 80) {
        addImg(match[1], el.getAttribute("aria-label") || "", rect.width, rect.height);
      }
    }
  }

  images.sort((a, b) => (b.width * b.height) - (a.width * a.height));

  const parseRgb = (raw) => {
    if (!raw || typeof raw !== "string") return null;
    const m = /^rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)$/i.exec(raw.trim());
    if (!m) return null;
    const alpha = m[4] !== undefined ? Number(m[4]) : 1;
    if (!Number.isFinite(alpha) || alpha < 0.4) return null;
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    const hex = "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("").toUpperCase();
    return { r, g, b, hex };
  };

  const colorMap = new Map();
  const addColor = (raw, weight, roleHint) => {
    const parsed = parseRgb(raw);
    if (!parsed) return;
    const prev = colorMap.get(parsed.hex);
    if (prev) {
      prev.weight += weight;
      prev.count += 1;
    } else {
      colorMap.set(parsed.hex, { ...parsed, weight, count: 1, role: roleHint });
    }
  };

  if (document.documentElement) {
    const rootStyle = getComputedStyle(document.documentElement);
    addColor(rootStyle.backgroundColor, 12, "background");
  }
  if (document.body) {
    const bodyStyle = getComputedStyle(document.body);
    addColor(bodyStyle.backgroundColor, 14, "background");
    addColor(bodyStyle.color, 10, "text");
  }

  const sampleEls = Array.from(document.querySelectorAll("header, nav, main, section, article, aside, button, a, h1, h2, h3, p, div")).slice(0, 240);
  let gridCount = 0;
  let cardCount = 0;
  for (const el of sampleEls) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "grid" || cs.display === "inline-grid" || cs.display === "flex") {
      gridCount += 1;
    }
    if (el.tagName === "ARTICLE" || (rect.width >= 160 && rect.height >= 120 && rect.width <= 600 && cs.borderRadius && cs.borderRadius !== "0px")) {
      cardCount += 1;
    }
    const areaFactor = Math.max(1, Math.min(8, Math.round((rect.width * rect.height) / 30000)));
    const tag = el.tagName;
    const isInteractive = tag === "BUTTON" || tag === "A";
    addColor(cs.backgroundColor, isInteractive ? 6 : areaFactor, isInteractive ? "accent" : "surface");
    addColor(cs.color, tag.startsWith("H") ? 5 : 2, "text");
    if (cs.borderTopColor && cs.borderTopWidth !== "0px") {
      addColor(cs.borderTopColor, 1, "surface");
    }
  }

  const sortedColors = Array.from(colorMap.values()).sort((a, b) => b.weight - a.weight);
  const pickedColors = [];
  for (const candidate of sortedColors) {
    const tooClose = pickedColors.some((item) => {
      const dr = item.r - candidate.r;
      const dg = item.g - candidate.g;
      const db = item.b - candidate.b;
      return Math.sqrt(dr * dr + dg * dg + db * db) < 22;
    });
    if (!tooClose) {
      const maxC = Math.max(candidate.r, candidate.g, candidate.b);
      const minC = Math.min(candidate.r, candidate.g, candidate.b);
      const sat = maxC - minC;
      const role = candidate.role === "accent" && sat >= 28 ? "accent" : candidate.role;
      pickedColors.push({ hex: candidate.hex, count: candidate.count, role, r: candidate.r, g: candidate.g, b: candidate.b });
    }
    if (pickedColors.length >= 8) break;
  }

  const pickFirstVisible = (selectors) => {
    for (const sel of selectors) {
      for (const el of Array.from(document.querySelectorAll(sel)).slice(0, 12)) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && (el.textContent || "").trim()) {
          return el;
        }
      }
    }
    return null;
  };
  const cleanFamily = (raw) => String(raw || "").split(",")[0].replace(/["']/g, "").trim() || "System UI";
  const fonts = [];
  const seenFontKey = new Set();
  const pushFont = (el, role) => {
    if (!el) return;
    const cs = getComputedStyle(el);
    const family = cleanFamily(cs.fontFamily);
    const sizePx = Math.round(parseFloat(cs.fontSize) || 14);
    const weight = String(cs.fontWeight || "400");
    const key = role + ":" + family;
    if (seenFontKey.has(key)) return;
    seenFontKey.add(key);
    fonts.push({ family, role, sizePx, weight });
  };

  pushFont(pickFirstVisible(["h1", "h2"]), "display");
  pushFont(pickFirstVisible(["p", "article", "main"]) || document.body, "body");
  pushFont(pickFirstVisible(["code", "pre", "kbd"]), "mono");

  const hasHeader = Boolean(document.querySelector("header, nav"));
  const hasH1 = Boolean(pickFirstVisible(["h1"]));
  const sectionCount = document.querySelectorAll("section, article").length;
  const cues = [];
  if (hasHeader) cues.push(isZh ? "顶部导航结构" : "top navigation");
  if (hasH1) cues.push(isZh ? "Hero 主视觉标题" : "hero headline");
  if (gridCount > 0) cues.push(isZh ? gridCount + " 处网格/弹性布局" : gridCount + " grid/flex layouts");
  if (cardCount > 0) cues.push(isZh ? Math.min(cardCount, 48) + " 个卡片/圆角模块" : Math.min(cardCount, 48) + " card/rounded blocks");
  else if (sectionCount > 0) cues.push(isZh ? sectionCount + " 个内容区块" : sectionCount + " content sections");
  const layoutSummary = cues.length > 0
    ? (isZh
        ? "识别为含" + cues.join("、") + "，检测到 " + images.length + " 项页面媒体资源，可直接提炼设计规范或采回画布。"
        : "Detected " + cues.join(", ") + " with " + images.length + " media assets, ready to extract design specs or collect to canvas.")
    : (isZh
        ? "已完成当前页面渲染规范扫描，检测到 " + pickedColors.length + " 组代表配色与 " + images.length + " 项媒体资源。"
        : "Scanned page styles: detected " + pickedColors.length + " key colors and " + images.length + " media assets.");

  const metaDesc = document.querySelector("meta[name='description']")?.getAttribute("content")
    || document.querySelector("meta[property='og:description']")?.getAttribute("content")
    || "";
  const rawText = (document.body?.innerText || "").replace(/\\s+\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim();
  return JSON.stringify({
    url: location.href,
    title: document.title || location.hostname,
    description: metaDesc.slice(0, 400),
    text: rawText.slice(0, 12000),
    images: images.slice(0, 48),
    designSpecs: {
      colors: pickedColors.map((c) => ({ hex: c.hex, count: c.count, role: c.role })),
      fonts,
      layoutSummary,
      viewportWidth: window.innerWidth || 0,
      viewportHeight: window.innerHeight || 0,
    },
  });
})()`;
}

function gridOverlayScript(mode: EmbeddedGridMode): string {
  return `(() => {
    const id = "__loom_grid_overlay__";
    const win = window;
    const prevCleanup = win.__loomGridCleanup__;
    if (typeof prevCleanup === "function") {
      try { prevCleanup(); } catch {}
      win.__loomGridCleanup__ = null;
    }
    const existing = document.getElementById(id);
    if (existing) existing.remove();
    const mode = ${JSON.stringify(mode)};
    if (mode === "off") return true;

    const root = document.createElement("div");
    root.id = id;
    root.setAttribute("aria-hidden", "true");
    Object.assign(root.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483647",
      pointerEvents: "none",
      boxSizing: "border-box",
      overflow: "hidden",
    });

    const render = () => {
      root.innerHTML = "";
      const w = win.innerWidth || 1440;
      const colCount = w <= 480 ? 4 : w <= 900 ? 8 : 12;
      const gutterPx = w <= 480 ? 12 : w <= 900 ? 16 : 20;
      const marginPx = w <= 480 ? 16 : w <= 900 ? 24 : 32;

      if (mode === "columns") {
        const grid = document.createElement("div");
        Object.assign(grid.style, {
          display: "grid",
          width: "100%",
          height: "100%",
          gridTemplateColumns: "repeat(" + colCount + ", minmax(0, 1fr))",
          gap: gutterPx + "px",
          padding: "0 " + marginPx + "px",
          boxSizing: "border-box",
        });
        for (let i = 0; i < colCount; i += 1) {
          const col = document.createElement("div");
          Object.assign(col.style, {
            position: "relative",
            height: "100%",
            borderLeft: "1px solid rgba(244, 63, 94, 0.28)",
            borderRight: "1px solid rgba(244, 63, 94, 0.28)",
            background: "rgba(244, 63, 94, 0.09)",
          });
          const num = document.createElement("span");
          num.textContent = String(i + 1);
          Object.assign(num.style, {
            position: "absolute",
            top: "6px",
            left: "50%",
            transform: "translateX(-50%)",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: "10px",
            fontWeight: "500",
            lineHeight: "1",
            color: "rgba(244, 63, 94, 0.88)",
          });
          col.appendChild(num);
          grid.appendChild(col);
        }
        root.appendChild(grid);

        const center = document.createElement("div");
        Object.assign(center.style, {
          position: "absolute",
          top: "0",
          bottom: "0",
          left: "50%",
          width: "1px",
          transform: "translateX(-50%)",
          borderLeft: "1px dashed rgba(244, 63, 94, 0.45)",
        });
        root.appendChild(center);
      } else {
        const layer = document.createElement("div");
        Object.assign(layer.style, {
          width: "100%",
          height: "100%",
          backgroundImage: [
            "linear-gradient(to right, rgba(244, 63, 94, 0.14) 1px, transparent 1px)",
            "linear-gradient(to bottom, rgba(244, 63, 94, 0.14) 1px, transparent 1px)",
            "linear-gradient(to right, rgba(244, 63, 94, 0.30) 1px, transparent 1px)",
            "linear-gradient(to bottom, rgba(244, 63, 94, 0.30) 1px, transparent 1px)",
          ].join(", "),
          backgroundSize: "8px 8px, 8px 8px, 32px 32px, 32px 32px",
        });
        root.appendChild(layer);
      }

      const hud = document.createElement("div");
      Object.assign(hud.style, {
        position: "absolute",
        top: "12px",
        right: "12px",
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        padding: "4px 10px",
        borderRadius: "9999px",
        background: "rgba(20, 21, 24, 0.86)",
        color: "#ffffff",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "11px",
        fontWeight: "500",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.2)",
        backdropFilter: "blur(8px)",
      });
      const dot = document.createElement("span");
      Object.assign(dot.style, {
        width: "6px",
        height: "6px",
        borderRadius: "9999px",
        background: "#F43F5E",
        display: "inline-block",
      });
      const text = document.createElement("span");
      text.textContent = mode === "columns"
        ? ${JSON.stringify(isZhDesktop())}
          ? colCount + " 栏 · " + gutterPx + "px 槽 · " + marginPx + "px 边距"
          : colCount + " cols · " + gutterPx + "px gutter · " + marginPx + "px margin"
        : ${JSON.stringify(dl("8px / 32px spacing grid", "8px / 32px 间距网格"))};
      hud.appendChild(dot);
      hud.appendChild(text);
      root.appendChild(hud);
    };

    render();
    (document.body || document.documentElement)?.appendChild(root);
    const onResize = () => render();
    win.addEventListener("resize", onResize);
    win.__loomGridCleanup__ = () => win.removeEventListener("resize", onResize);
    return true;
  })()`;
}

function sanitizeSessionId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!/\s/.test(trimmed) && (trimmed.includes(".") || /^localhost(:\d+)?(\/|$)/i.test(trimmed))) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function assertSafeHttpUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(dl("Only http / https URLs are supported", "仅支持 http / https 网页地址"));
  }
  return parsed.toString();
}

function validBounds(bounds: unknown): bounds is OdbDesktopBrowserBounds {
  if (!bounds || typeof bounds !== "object") return false;
  const b = bounds as Record<string, unknown>;
  return (
    typeof b.x === "number" &&
    typeof b.y === "number" &&
    typeof b.width === "number" &&
    typeof b.height === "number" &&
    Number.isFinite(b.x) &&
    Number.isFinite(b.y) &&
    Number.isFinite(b.width) &&
    Number.isFinite(b.height) &&
    b.width >= 20 &&
    b.height >= 20
  );
}

function snapshotOf(entry: EmbeddedBrowserEntry): OdbDesktopBrowserState {
  const wc = entry.view.webContents;
  const history = wc.navigationHistory;
  const currentUrl = entry.url || wc.getURL();
  const safeUrl = currentUrl === "about:blank" ? "" : currentUrl;
  return {
    sessionId: entry.sessionId,
    url: safeUrl,
    title: entry.title || (safeUrl ? wc.getTitle() : ""),
    loading: entry.loading,
    canGoBack: Boolean(safeUrl && history?.canGoBack()),
    canGoForward: Boolean(safeUrl && history?.canGoForward()),
    viewportMode: entry.viewportMode,
    loadError: entry.loadError,
  };
}

function collectorPreloadPath(): string | undefined {
  const bundled = path.join(import.meta.dirname, "browser-collector-preload.cjs");
  if (existsSync(bundled)) return bundled;
  const source = path.join(
    import.meta.dirname,
    "..",
    "..",
    "preload",
    "browser-collector-preload.cjs",
  );
  return existsSync(source) ? source : undefined;
}

async function fetchImageViaSession(
  entry: EmbeddedBrowserEntry,
  imageUrl: string,
): Promise<OdbDesktopBrowserFetchedImage> {
  const trimmed = imageUrl.trim();
  if (trimmed.startsWith("data:image/")) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(trimmed);
    if (!match?.[1] || !match[2]) {
      throw new Error(dl("Invalid image data", "无效的图片数据"));
    }
    const mime = match[1].toLowerCase();
    const ext =
      mime.includes("jpeg") || mime.includes("jpg")
        ? ".jpg"
        : mime.includes("webp")
          ? ".webp"
          : mime.includes("gif")
            ? ".gif"
            : ".png";
    return { base64: match[2], mime, ext };
  }

  const safeUrl = assertSafeHttpUrl(trimmed);
  const ses = entry.view.webContents.session;
  const resp = await ses.fetch(safeUrl, {
    headers: {
      referer: entry.url || safeUrl,
    },
    redirect: "follow",
  });
  if (!resp.ok) {
    throw new Error(dl(`Failed to fetch image (HTTP ${resp.status})`, `抓取图片失败（HTTP ${resp.status}）`));
  }
  const contentType = (resp.headers.get("content-type") || "image/png")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  const bytes = Buffer.from(await resp.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error(dl("Fetched image is empty", "抓取到的图片为空"));
  }
  if (bytes.length > 25 * 1024 * 1024) {
    throw new Error(dl("Image exceeds the 25 MB limit", "图片超过 25 MB 限制"));
  }
  const mime = contentType.startsWith("image/") ? contentType : "image/png";
  const ext =
    mime.includes("jpeg") || mime.includes("jpg")
      ? ".jpg"
      : mime.includes("webp")
        ? ".webp"
        : mime.includes("gif")
          ? ".gif"
          : ".png";
  return {
    base64: bytes.toString("base64"),
    mime,
    ext,
  };
}

export function startEmbeddedBrowser(): void {
  const entries = new Map<string, EmbeddedBrowserEntry>();
  const preloadFile = collectorPreloadPath();

  const pushState = (entry: EmbeddedBrowserEntry) => {
    if (entry.owner.isDestroyed() || entry.owner.webContents.isDestroyed()) return;
    entry.owner.webContents.send("desktop.browser.state", snapshotOf(entry));
  };

  const pushCollect = (entry: EmbeddedBrowserEntry, payload: OdbDesktopBrowserCollectEvent) => {
    if (entry.owner.isDestroyed() || entry.owner.webContents.isDestroyed()) return;
    entry.owner.webContents.send("desktop.browser.collect", payload);
  };

  const emitImageCollect = async (
    entry: EmbeddedBrowserEntry,
    target: "canvas" | "library",
    imageUrl: string,
    title?: string,
    pageUrl?: string,
    pageTitle?: string,
  ) => {
    let image: OdbDesktopBrowserFetchedImage | undefined;
    try {
      image = await fetchImageViaSession(entry, imageUrl);
    } catch {
      // Fallback gracefully so renderer can still surface an explicit error or fallback route
    }
    pushCollect(entry, {
      sessionId: entry.sessionId,
      kind: "image",
      target,
      pageUrl: pageUrl || entry.url,
      pageTitle: pageTitle || entry.title || entry.url,
      ...(title ? { title } : {}),
      imageUrl,
      ...(image ? { image } : {}),
    });
  };

  const hideEntry = (entry: EmbeddedBrowserEntry) => {
    if (!entry.owner.isDestroyed() && entry.attached) {
      try {
        entry.owner.contentView.removeChildView(entry.view);
      } catch {
        // Ignore if already removed
      }
    }
    entry.attached = false;
    entry.visible = false;
    entry.lastBounds = null;
  };

  const destroyEntry = (sessionId: string) => {
    const entry = entries.get(sessionId);
    if (!entry) return;
    entries.delete(sessionId);
    hideEntry(entry);
    try {
      if (!entry.view.webContents.isDestroyed()) {
        entry.view.webContents.close();
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  const getOrCreateEntry = (
    event: { sender: WebContents },
    rawSessionId: string,
  ): EmbeddedBrowserEntry | null => {
    const sessionId = sanitizeSessionId(rawSessionId);
    if (!sessionId) return null;
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner || owner.isDestroyed()) return null;

    const existing = entries.get(sessionId);
    if (existing) {
      if (existing.owner === owner && !existing.view.webContents.isDestroyed()) {
        return existing;
      }
      destroyEntry(sessionId);
    }

    const view = new WebContentsView({
      webPreferences: {
        partition: "persist:loom-browser",
        ...(preloadFile ? { preload: preloadFile } : {}),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: true,
        webgl: true,
        plugins: false,
        backgroundThrottling: false,
      },
    });

    const initialViewportMode: EmbeddedViewportMode =
      sessionId === "collector" ? "mobile" : "desktop";
    const desktopUserAgent = view.webContents.getUserAgent();
    if (initialViewportMode === "mobile") {
      view.webContents.setUserAgent(MOBILE_BROWSER_USER_AGENT);
    }

    const entry: EmbeddedBrowserEntry = {
      sessionId,
      view,
      owner,
      desktopUserAgent,
      attached: false,
      visible: false,
      lastBounds: null,
      gridMode: "off",
      viewportMode: initialViewportMode,
      url: "",
      title: "",
      loading: false,
      loadError: null,
    };
    entries.set(sessionId, entry);

    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      try {
        const safe = assertSafeHttpUrl(url);
        entry.loadError = null;
        void wc.loadURL(safe).catch(() => undefined);
      } catch {
        // Block non-http popups
      }
      return { action: "deny" };
    });

    wc.on("did-start-loading", () => {
      if (!entry.url && wc.getURL() === "about:blank") return;
      entry.loading = true;
      pushState(entry);
    });

    wc.on("did-stop-loading", () => {
      entry.loading = false;
      const nextUrl = wc.getURL();
      if (nextUrl && nextUrl !== "about:blank") {
        entry.url = nextUrl;
      }
      if (!entry.title) {
        const pageTitle = wc.getTitle();
        if (pageTitle && pageTitle !== "about:blank") {
          entry.title = pageTitle;
        }
      }
      pushState(entry);
    });

    wc.on("did-finish-load", () => {
      if (entry.gridMode !== "off" && entry.url) {
        void wc.executeJavaScript(gridOverlayScript(entry.gridMode)).catch(() => undefined);
      }
    });

    wc.on("did-navigate", (_evt, url) => {
      if (url === "about:blank") {
        entry.url = "";
        entry.title = "";
      } else {
        entry.url = url;
        entry.loadError = null;
      }
      pushState(entry);
    });

    wc.on("did-navigate-in-page", (_evt, url, isMainFrame) => {
      if (!isMainFrame || url === "about:blank") return;
      entry.url = url;
      pushState(entry);
    });

    wc.on("page-title-updated", (_evt, title) => {
      if (title && title !== "about:blank") {
        entry.title = title;
        pushState(entry);
      }
    });

    wc.on("did-fail-load", (_evt, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || validatedURL === "about:blank") return;
      entry.loading = false;
      entry.loadError = errorDescription || dl(`Page failed to load (${errorCode})`, `页面加载失败 (${errorCode})`);
      pushState(entry);
    });

    wc.on("context-menu", (_evt, params) => {
      if (entry.owner.isDestroyed() || wc.isDestroyed()) return;
      const selectionText = params.selectionText.trim();
      const template: Electron.MenuItemConstructorOptions[] = [];

      if (params.mediaType === "image" && params.srcURL) {
        const srcUrl = params.srcURL;
        template.push(
          {
            label: dl("Add Image to Canvas", "图片入画布"),
            click: () => {
              void emitImageCollect(entry, "canvas", srcUrl, entry.title);
            },
          },
          {
            label: dl("Save Image to Library…", "保存图片到资料库…"),
            click: () => {
              void emitImageCollect(entry, "library", srcUrl, entry.title);
            },
          },
          { type: "separator" },
          {
            label: dl("Copy Image", "复制图片"),
            click: () => wc.copyImageAt(params.x, params.y),
          },
          {
            label: dl("Copy Image Address", "复制图片地址"),
            click: () => clipboard.writeText(srcUrl),
          },
        );
      } else if (selectionText) {
        template.push(
          {
            label: dl("Save Selection to Library…", "保存选中文字到资料库…"),
            click: () => {
              pushCollect(entry, {
                sessionId: entry.sessionId,
                kind: "selection",
                target: "library",
                pageUrl: entry.url,
                pageTitle: entry.title || entry.url,
                title: selectionText.replace(/\s+/g, " ").slice(0, 32),
                text: selectionText.slice(0, 12000),
              });
            },
          },
          {
            label: dl("Add Selection to Canvas", "选中文字采回画布"),
            click: () => {
              pushCollect(entry, {
                sessionId: entry.sessionId,
                kind: "selection",
                target: "canvas",
                pageUrl: entry.url,
                pageTitle: entry.title || entry.url,
                title: selectionText.replace(/\s+/g, " ").slice(0, 32),
                text: selectionText.slice(0, 12000),
              });
            },
          },
          { type: "separator" },
          {
            label: dl("Copy", "复制"),
            click: () => wc.copy(),
          },
        );
      } else {
        template.push(
          {
            label: dl("Back", "后退"),
            enabled: Boolean(wc.navigationHistory?.canGoBack()),
            click: () => wc.navigationHistory?.goBack(),
          },
          {
            label: dl("Forward", "前进"),
            enabled: Boolean(wc.navigationHistory?.canGoForward()),
            click: () => wc.navigationHistory?.goForward(),
          },
          {
            label: dl("Reload", "刷新"),
            enabled: Boolean(entry.url),
            click: () => wc.reload(),
          },
        );
      }

      if (template.length > 0) {
        Menu.buildFromTemplate(template).popup({ window: entry.owner });
      }
    });

    owner.once("closed", () => {
      for (const candidate of Array.from(entries.values())) {
        if (candidate.owner === owner) {
          destroyEntry(candidate.sessionId);
        }
      }
    });

    return entry;
  };

  app.on("before-quit", () => {
    for (const id of Array.from(entries.keys())) {
      destroyEntry(id);
    }
  });

  handleIpc("desktop.browser.sync", (event, rawInput) => {
    if (!rawInput || typeof rawInput !== "object") return null;
    const input = rawInput as {
      sessionId?: string;
      visible?: boolean;
      bounds?: OdbDesktopBrowserBounds;
    };
    const sessionId = sanitizeSessionId(input.sessionId);
    if (!sessionId) return null;

    if (!input.visible) {
      const existing = entries.get(sessionId);
      if (!existing) return null;
      hideEntry(existing);
      return snapshotOf(existing);
    }

    if (!validBounds(input.bounds)) return null;
    const entry = getOrCreateEntry(event, sessionId);
    if (!entry) return null;

    for (const other of entries.values()) {
      if (other !== entry && other.owner === entry.owner && other.attached) {
        hideEntry(other);
      }
    }

    const justAttached = !entry.attached;
    if (justAttached) {
      entry.owner.contentView.addChildView(entry.view);
      entry.attached = true;
    }
    const nextBounds: OdbDesktopBrowserBounds = {
      x: Math.round(input.bounds.x),
      y: Math.round(input.bounds.y),
      width: Math.round(input.bounds.width),
      height: Math.round(input.bounds.height),
    };
    const prev = entry.lastBounds;
    if (
      justAttached ||
      !prev ||
      prev.x !== nextBounds.x ||
      prev.y !== nextBounds.y ||
      prev.width !== nextBounds.width ||
      prev.height !== nextBounds.height
    ) {
      entry.view.setBounds(nextBounds);
      entry.lastBounds = nextBounds;
    }
    if (justAttached || !entry.visible) {
      entry.view.setVisible(true);
      entry.visible = true;
    }
    return snapshotOf(entry);
  });

  const applyViewportMode = (
    entry: EmbeddedBrowserEntry,
    nextMode: EmbeddedViewportMode,
    reloadIfLoaded: boolean,
  ) => {
    if (entry.viewportMode === nextMode) return;
    entry.viewportMode = nextMode;
    const wc = entry.view.webContents;
    if (!wc.isDestroyed()) {
      wc.setUserAgent(nextMode === "mobile" ? MOBILE_BROWSER_USER_AGENT : entry.desktopUserAgent);
      if (reloadIfLoaded && entry.url) {
        entry.loadError = null;
        wc.reload();
      }
    }
    pushState(entry);
  };

  handleIpc("desktop.browser.navigate", async (event, rawInput) => {
    if (!rawInput || typeof rawInput !== "object") return null;
    const input = rawInput as {
      sessionId?: string;
      action?: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
      url?: string;
      mode?: EmbeddedViewportMode;
    };
    const sessionId = sanitizeSessionId(input.sessionId);
    if (!sessionId || !input.action) return null;

    if (input.action === "home") {
      const existing = entries.get(sessionId);
      if (!existing) return null;
      hideEntry(existing);
      existing.url = "";
      existing.title = "";
      existing.loading = false;
      existing.loadError = null;
      void existing.view.webContents.loadURL("about:blank").catch(() => undefined);
      const snap = snapshotOf(existing);
      pushState(existing);
      return snap;
    }

    const entry = getOrCreateEntry(event, sessionId);
    if (!entry) return null;
    const wc = entry.view.webContents;

    if (input.action === "set-mode") {
      const nextMode: EmbeddedViewportMode = input.mode === "desktop" ? "desktop" : "mobile";
      applyViewportMode(entry, nextMode, true);
      return snapshotOf(entry);
    }

    if (input.mode === "mobile" || input.mode === "desktop") {
      applyViewportMode(entry, input.mode, false);
    }

    if (input.action === "load") {
      const normalized = normalizeUrlInput(input.url ?? "");
      if (!normalized) return snapshotOf(entry);
      const safeUrl = assertSafeHttpUrl(normalized);
      entry.url = safeUrl;
      entry.loading = true;
      entry.loadError = null;
      pushState(entry);
      void wc.loadURL(safeUrl).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("ERR_ABORTED")) return;
        entry.loading = false;
        entry.loadError = msg;
        pushState(entry);
      });
      return snapshotOf(entry);
    }

    if (input.action === "back" && wc.navigationHistory.canGoBack()) {
      entry.loadError = null;
      wc.navigationHistory.goBack();
    } else if (input.action === "forward" && wc.navigationHistory.canGoForward()) {
      entry.loadError = null;
      wc.navigationHistory.goForward();
    } else if (input.action === "reload" && entry.url) {
      entry.loadError = null;
      wc.reload();
    }
    return snapshotOf(entry);
  });

  handleIpc("desktop.browser.setGrid", async (_event, rawSessionId, mode) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry || entry.view.webContents.isDestroyed()) return false;
    entry.gridMode = normalizeGridMode(mode);
    if (!entry.url) return true;
    await entry.view.webContents
      .executeJavaScript(gridOverlayScript(entry.gridMode))
      .catch(() => {
        // Ignore transient eval errors
      });
    return true;
  });

  handleIpc("desktop.browser.extract", async (_event, rawSessionId) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry?.url || entry.view.webContents.isDestroyed()) return null;
    const rawJson = await entry.view.webContents.executeJavaScript(
      buildExtractPageScript(isZhDesktop()),
      true,
    );
    if (typeof rawJson !== "string") return null;
    return JSON.parse(rawJson) as OdbDesktopBrowserExtractResult;
  });

  handleIpc("desktop.browser.capture", async (_event, rawSessionId, fullPage) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry?.url || entry.view.webContents.isDestroyed()) return null;
    const wc = entry.view.webContents;

    if (fullPage) {
      let attached = false;
      try {
        if (!wc.debugger.isAttached()) {
          wc.debugger.attach("1.3");
          attached = true;
        }
        const res = (await wc.debugger.sendCommand("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
        })) as { data?: string };
        if (typeof res?.data === "string" && res.data.length > 0) {
          return {
            base64: res.data,
            title: entry.title || entry.url,
            url: entry.url,
          };
        }
      } catch {
        // Fallback to standard viewport capturePage below
      } finally {
        if (attached) {
          try {
            wc.debugger.detach();
          } catch {
            // Ignore
          }
        }
      }
    }

    const image = await wc.capturePage();
    return {
      base64: image.toPNG().toString("base64"),
      title: entry.title || entry.url,
      url: entry.url,
    };
  });

  ipcMain.on("__loom_browser_collector__", (event, rawPayload) => {
    const entry = Array.from(entries.values()).find(
      (item) => item.view.webContents === event.sender,
    );
    if (!entry || !rawPayload || typeof rawPayload !== "object") return;
    const msg = rawPayload as {
      kind?: string;
      target?: string;
      imageUrl?: string;
      text?: string;
      title?: string;
      pageUrl?: string;
      pageTitle?: string;
    };
    const target = msg.target === "library" ? "library" : "canvas";
    if (msg.kind === "image" && typeof msg.imageUrl === "string" && msg.imageUrl.trim()) {
      void emitImageCollect(
        entry,
        target,
        msg.imageUrl.trim(),
        typeof msg.title === "string" ? msg.title.slice(0, 120) : undefined,
        typeof msg.pageUrl === "string" ? msg.pageUrl : undefined,
        typeof msg.pageTitle === "string" ? msg.pageTitle : undefined,
      );
      return;
    }
    if (msg.kind === "selection" && typeof msg.text === "string" && msg.text.trim()) {
      pushCollect(entry, {
        sessionId: entry.sessionId,
        kind: "selection",
        target,
        pageUrl: typeof msg.pageUrl === "string" ? msg.pageUrl : entry.url,
        pageTitle: typeof msg.pageTitle === "string" ? msg.pageTitle : entry.title || entry.url,
        ...(typeof msg.title === "string" ? { title: msg.title.slice(0, 120) } : {}),
        text: msg.text.slice(0, 12000),
      });
    }
  });

  handleIpc("desktop.browser.fetchImage", async (_event, rawSessionId, rawImageUrl) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry || entry.view.webContents.isDestroyed() || typeof rawImageUrl !== "string") {
      return null;
    }
    try {
      return await fetchImageViaSession(entry, rawImageUrl);
    } catch {
      return null;
    }
  });

  handleIpc("desktop.browser.close", (_event, rawSessionId) => {
    const sessionId = sanitizeSessionId(rawSessionId);
    if (!sessionId) return false;
    destroyEntry(sessionId);
    return true;
  });
}
