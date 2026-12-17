import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type LoomLocale, pickLoomText, resolveLoomLocale } from "../locale-utils.js";
import {
  assertOutboundHttpUrl,
  fetchPublicResource,
  shouldAllowPrivateOutboundUrls,
} from "../inspiration/public-fetch.js";
import { compressOversizedReferenceImage } from "../media/media-service.js";

const execFileAsync = promisify(execFile);

export type LoomBrowserViewportMode = "mobile" | "tablet" | "desktop";
export type LoomBrowserControlMode = "idle" | "ai" | "user";

export interface LoomBrowserAiCursor {
  readonly x: number;
  readonly y: number;
  readonly targetBox?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly gesture?: "move" | "click" | "type" | "scroll" | "scan";
  readonly seq: number;
}

export interface LoomBrowserAiActivity {
  readonly active: boolean;
  readonly actionKind:
    | "open"
    | "snapshot"
    | "click"
    | "fill"
    | "type"
    | "press"
    | "scroll"
    | "wait"
    | "collect"
    | "idle";
  readonly label: string;
  readonly updatedAt: number;
  readonly cursor?: LoomBrowserAiCursor;
}

export interface LoomBrowserSessionState {
  readonly sessionId: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly viewportMode: LoomBrowserViewportMode;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly loadError: string | null;
  readonly active: boolean;
  readonly controlMode: LoomBrowserControlMode;
  readonly aiActivity?: LoomBrowserAiActivity | null;
}

export interface LoomBrowserExtractedImage {
  readonly src: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
}

export interface LoomBrowserExtractedColor {
  readonly hex: string;
  readonly count: number;
  readonly role: "background" | "surface" | "text" | "accent";
}

export interface LoomBrowserExtractedFont {
  readonly family: string;
  readonly role: "display" | "body" | "mono";
  readonly sizePx: number;
  readonly weight: string;
}

export interface LoomBrowserDesignSpecs {
  readonly colors: readonly LoomBrowserExtractedColor[];
  readonly fonts: readonly LoomBrowserExtractedFont[];
  readonly layoutSummary: string;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export interface LoomBrowserPageContent {
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly text: string;
  readonly images: readonly LoomBrowserExtractedImage[];
  readonly designSpecs?: LoomBrowserDesignSpecs;
}

export interface LoomBrowserSnapshotResult {
  readonly sessionId: string;
  readonly url: string;
  readonly title: string;
  readonly origin?: string;
  readonly snapshot: string;
  readonly refs: Record<string, { name?: string; role?: string }>;
}

export type LoomBrowserInputEvent =
  | {
      readonly type: "input_mouse";
      readonly eventType: "mouseMoved" | "mousePressed" | "mouseReleased" | "mouseWheel";
      readonly x: number;
      readonly y: number;
      readonly button?: "left" | "right" | "middle" | "none";
      readonly clickCount?: number;
      readonly deltaX?: number;
      readonly deltaY?: number;
      readonly modifiers?: number;
    }
  | {
      readonly type: "input_keyboard";
      readonly eventType: "keyDown" | "keyUp" | "char" | "rawKeyDown";
      readonly key?: string;
      readonly code?: string;
      readonly text?: string;
      readonly unmodifiedText?: string;
      readonly windowsVirtualKeyCode?: number;
      readonly modifiers?: number;
    };

export type LoomBrowserStreamMessage =
  | {
      readonly type: "frame";
      readonly data: string;
      readonly metadata?: {
        readonly deviceWidth?: number;
        readonly deviceHeight?: number;
        readonly scrollOffsetX?: number;
        readonly scrollOffsetY?: number;
        readonly pageScaleFactor?: number;
      };
    }
  | {
      readonly type: "status";
      readonly connected?: boolean;
      readonly screencasting?: boolean;
      readonly viewportWidth?: number;
      readonly viewportHeight?: number;
    }
  | {
      readonly type: "state";
      readonly state: LoomBrowserSessionState;
    }
  | {
      readonly type: "error";
      readonly message: string;
    };

export type LoomBrowserAiAction =
  | { readonly kind: "click"; readonly target: string }
  | { readonly kind: "fill"; readonly target: string; readonly text: string }
  | { readonly kind: "type"; readonly target: string; readonly text: string }
  | { readonly kind: "press"; readonly key: string }
  | {
      readonly kind: "scroll";
      readonly direction: "up" | "down" | "left" | "right";
      readonly amount?: number;
    }
  | { readonly kind: "wait"; readonly ms?: number; readonly selector?: string };

const VIEWPORT_PRESETS: Record<LoomBrowserViewportMode, { width: number; height: number }> = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1440, height: 900 },
};

const DEFAULT_CMD_TIMEOUT_MS = 35_000;
const WS_IDLE_DISCONNECT_MS = 20_000;
const AI_IDLE_TIMEOUT_MS = 45_000;
const CONTROL_POLL_MS = 250;

function pauseMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function augmentedEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const current = (baseEnv.PATH ?? "").split(path.delimiter).filter(Boolean);
  return {
    ...baseEnv,
    PATH: [...new Set([...extraPaths, ...current])].join(path.delimiter),
  };
}

const moduleRequire = createRequire(import.meta.url);
let cachedBundledAgentBrowserBin: string | null | undefined;

/**
 * Resolves the bundled `agent-browser` native binary (installed via `@designpod/studio-engine` dependencies)
 * so fresh users get working browser automation without installing `agent-browser` globally.
 */
export function resolveBundledAgentBrowserBin(): string | null {
  if (cachedBundledAgentBrowserBin !== undefined) return cachedBundledAgentBrowserBin;
  const plat = process.platform;
  const arch = process.arch;
  const ext = plat === "win32" ? ".exe" : "";
  const platformPkgs =
    plat === "linux"
      ? [`@agent-browser/cli-linux-${arch}-gnu`, `@agent-browser/cli-linux-${arch}-musl`]
      : [`@agent-browser/cli-${plat}-${arch}`];
  const candidateFiles = [`agent-browser-${plat}-${arch}${ext}`, `agent-browser${ext}`];
  for (const pkgName of platformPkgs) {
    try {
      const pkgJsonPath = moduleRequire.resolve(`${pkgName}/package.json`);
      const pkgDir = path.dirname(pkgJsonPath);
      for (const rel of [...candidateFiles.map((f) => path.join("bin", f)), ...candidateFiles]) {
        const candidate = path.join(pkgDir, rel);
        if (existsSync(candidate)) {
          cachedBundledAgentBrowserBin = candidate;
          return candidate;
        }
      }
    } catch {
      // Optional platform package not installed for this target; try JS launcher below.
    }
  }
  try {
    const pkgJsonPath = moduleRequire.resolve("agent-browser/package.json");
    const pkgDir = path.dirname(pkgJsonPath);
    for (const rel of [
      path.join("bin", `agent-browser-${plat}-${arch}${ext}`),
      path.join("bin", "agent-browser.js"),
    ]) {
      const candidate = path.join(pkgDir, rel);
      if (existsSync(candidate)) {
        cachedBundledAgentBrowserBin = candidate;
        return candidate;
      }
    }
  } catch {
    // Package not bundled; fall back to PATH lookup.
  }
  cachedBundledAgentBrowserBin = null;
  return null;
}

export function resolveAgentBrowserBin(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.AGENT_BROWSER_BIN?.trim();
  if (explicit) return explicit;
  return resolveBundledAgentBrowserBin() ?? "agent-browser";
}

export function sanitizeBrowserSessionId(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || "collector";
}

const LOCAL_FILE_EXT_RE =
  /\.(?:html?|htm|md|markdown|json|ya?ml|txt|csv|tsx?|jsx?|css|svg|png|jpe?g|webp|gif|pdf|pptx?)$/i;

function looksLikeHostSegment(raw: string): boolean {
  const hostPart = raw.split(/[/?#]/, 1)[0]?.trim() ?? "";
  if (!hostPart) return false;
  if (/^localhost(?::\d+)?$/i.test(hostPart)) return true;
  if (/^\[::1\](?::\d+)?$/.test(hostPart)) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(hostPart)) return true;
  const hostWithoutPort = hostPart.replace(/:\d+$/, "");
  if (!hostWithoutPort.includes(".")) return false;
  if (LOCAL_FILE_EXT_RE.test(hostWithoutPort)) return false;
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostWithoutPort);
}

function isValidWebHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (!clean) return false;
  if (clean === "localhost" || clean === "::1" || clean === "[::1]") return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)) return true;
  if (clean.includes(":")) return true; // IPv6
  if (!clean.includes(".")) return false;
  if (LOCAL_FILE_EXT_RE.test(clean)) return false;
  return true;
}

function isValidPersistedHttpUrl(raw: string): boolean {
  if (!raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isValidWebHostname(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!/\s/.test(trimmed) && looksLikeHostSegment(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function assertSafeHttpUrl(url: string, locale?: string | null): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(pickLoomText(locale, `无效网址：${url}`, `Invalid URL: ${url}`));
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      pickLoomText(locale, "仅支持 http / https 网页地址", "Only http / https URLs are supported"),
    );
  }
  if (!isValidWebHostname(parsed.hostname)) {
    throw new Error(
      pickLoomText(
        locale,
        `无效网页域名「${parsed.hostname}」；如果是本地画布文件，请切换到「画布」页签查看。`,
        `Invalid web hostname "${parsed.hostname}". For local workspace files, switch to the Canvas tab.`,
      ),
    );
  }
  return parsed.toString();
}

export interface LoomBrowserProfilePolicy {
  readonly isolationMode: "shared" | "per_bot";
  readonly persistCookies: boolean;
  readonly blockPopups: boolean;
}

export const DEFAULT_BROWSER_PROFILE_POLICY: LoomBrowserProfilePolicy = {
  isolationMode: "per_bot",
  persistCookies: true,
  blockPopups: true,
};

export function buildBrowserLaunchArgs(options: {
  readonly cliSessionName: string;
  readonly sessionId: string;
  readonly spaceId?: string;
  readonly profilesRoot: string;
  readonly policy: LoomBrowserProfilePolicy;
  readonly popupScriptPath: string;
  readonly includeProfile?: boolean;
}): string[] {
  const args = ["--session", options.cliSessionName];
  if (options.includeProfile === false) {
    return args;
  }

  if (options.policy.persistCookies) {
    if (options.policy.isolationMode === "shared") {
      const sharedSessionName = `loom-shared-${sanitizeBrowserSessionId(options.spaceId || "default").slice(0, 32)}`;
      args.push("--session-name", sharedSessionName);
    } else {
      args.push("--profile", path.join(options.profilesRoot, options.sessionId));
    }
  }

  if (options.policy.blockPopups) {
    args.push("--init-script", options.popupScriptPath);
  } else {
    args.push("--args", "--disable-popup-blocking");
  }

  return args;
}

interface PersistedControlRecord {
  controlMode: LoomBrowserControlMode;
  aiActivity: LoomBrowserAiActivity | null;
  url: string;
  title: string;
  active: boolean;
  loadError?: string | null;
  viewportMode: LoomBrowserViewportMode;
  viewportWidth: number;
  viewportHeight: number;
  updatedAt: number;
}

interface InternalSession {
  readonly sessionId: string;
  readonly cliSessionName: string;
  readonly profileDir: string;
  spaceId: string;
  locale: LoomLocale;
  appliedPolicy: LoomBrowserProfilePolicy | null;
  state: LoomBrowserSessionState;
  history: string[];
  historyIndex: number;
  streamPort: number | null;
  ws: WebSocket | null;
  wsConnecting: Promise<WebSocket | null> | null;
  wsDisconnectTimer: ReturnType<typeof setTimeout> | null;
  lastFrame: LoomBrowserStreamMessage | null;
  lastRefs: Record<string, { name?: string; role?: string }>;
  cursorSeq: number;
  lastControlSignature: string;
  lastControlStatKey: string;
  autoRecovering: boolean;
  controlPollTimer: ReturnType<typeof setInterval> | null;
  aiIdleTimer: ReturnType<typeof setTimeout> | null;
  readonly listeners: Set<(msg: LoomBrowserStreamMessage) => void>;
  queue: Promise<unknown>;
  persistQueue: Promise<unknown>;
}

function buildExtractPageScript(locale?: string | null): string {
  const isZh = resolveLoomLocale(locale) === "zh-CN";
  return `((isZh) => {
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

  // Real DOM design-spec sniffing (colors, fonts, layout summary)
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
  if (gridCount > 0) {
    cues.push(isZh ? (gridCount + " 处网格/弹性布局") : (gridCount + " grid/flex layouts"));
  }
  if (cardCount > 0) {
    const clampedCards = Math.min(cardCount, 48);
    cues.push(isZh ? (clampedCards + " 个卡片/圆角模块") : (clampedCards + " cards/rounded modules"));
  } else if (sectionCount > 0) {
    cues.push(isZh ? (sectionCount + " 个内容区块") : (sectionCount + " content sections"));
  }
  const layoutSummary = cues.length > 0
    ? (isZh
        ? ("识别为含" + cues.join("、") + "，检测到 " + images.length + " 项页面媒体资源，可直接提炼设计规范或采回画布。")
        : ("Detected " + cues.join(", ") + " and " + images.length + " media assets, ready for design-system extraction or canvas import."))
    : (isZh
        ? ("已完成当前页面渲染规范扫描，检测到 " + pickedColors.length + " 组代表配色与 " + images.length + " 项媒体资源。")
        : ("Completed page rendering scan with " + pickedColors.length + " palette colors and " + images.length + " media assets."));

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
})(${isZh ? "true" : "false"})`;
}

export class LoomAgentBrowserService {
  readonly #profilesRoot: string;
  readonly #sessions = new Map<string, InternalSession>();
  #policyResolver: ((spaceId: string) => LoomBrowserProfilePolicy) | null = null;
  #probeCache: {
    at: number;
    available: boolean;
    version?: string;
  } | null = null;

  constructor(dataRoot: string) {
    this.#profilesRoot = path.join(dataRoot, "browser-profiles");
  }

  setPolicyResolver(resolver: (spaceId: string) => LoomBrowserProfilePolicy): void {
    this.#policyResolver = resolver;
  }

  #resolvePolicy(spaceId: string): LoomBrowserProfilePolicy {
    return this.#policyResolver?.(spaceId) ?? DEFAULT_BROWSER_PROFILE_POLICY;
  }

  async #ensurePopupBlockScript(): Promise<string> {
    const scriptsDir = path.join(this.#profilesRoot, "_scripts");
    const scriptPath = path.join(scriptsDir, "block-popups.js");
    await mkdir(scriptsDir, { recursive: true });
    await writeFile(
      scriptPath,
      "(() => { try { window.open = () => null; } catch {} })();\n",
      "utf8",
    );
    return scriptPath;
  }

  #formatProbeResult(
    entry: { available: boolean; version?: string },
    locale?: string | null,
  ): { available: boolean; version?: string; message: string } {
    if (entry.available) {
      return {
        available: true,
        ...(entry.version ? { version: entry.version } : {}),
        message: pickLoomText(
          locale,
          `内置浏览器引擎已就绪（${entry.version || "agent-browser"}）`,
          `Built-in browser engine ready (${entry.version || "agent-browser"})`,
        ),
      };
    }
    return {
      available: false,
      message: pickLoomText(
        locale,
        "未检测到 agent-browser，请先运行 brew install agent-browser 或 npm i -g agent-browser。",
        "agent-browser not found. Install it first via brew install agent-browser or npm i -g agent-browser.",
      ),
    };
  }

  async probe(
    force = false,
    locale?: string | null,
  ): Promise<{ available: boolean; version?: string; message: string }> {
    const now = Date.now();
    if (!force && this.#probeCache && now - this.#probeCache.at < 15_000) {
      return this.#formatProbeResult(this.#probeCache, locale);
    }
    const env = augmentedEnv();
    const bin = resolveAgentBrowserBin(env);
    try {
      const { stdout, stderr } = await execFileAsync(bin, ["--version"], { env, timeout: 5_000 });
      const version = `${stdout}\n${stderr}`
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      this.#probeCache = {
        at: now,
        available: true,
        ...(version ? { version } : {}),
      };
      return this.#formatProbeResult(this.#probeCache, locale);
    } catch {
      this.#probeCache = {
        at: now,
        available: false,
      };
      return this.#formatProbeResult(this.#probeCache, locale);
    }
  }

  #getOrCreateSession(
    rawSessionId: string,
    defaultMode: LoomBrowserViewportMode = "desktop",
    spaceId?: string,
    locale?: string | null,
  ): InternalSession {
    const sessionId = sanitizeBrowserSessionId(rawSessionId);
    const existing = this.#sessions.get(sessionId);
    if (existing) {
      if (spaceId?.trim() && existing.spaceId !== spaceId.trim()) {
        existing.spaceId = spaceId.trim();
      }
      if (typeof locale === "string" && locale.trim()) {
        existing.locale = resolveLoomLocale(locale);
      }
      return existing;
    }

    const inferredSpace =
      spaceId?.trim() || (sessionId.includes("-") ? sessionId.split("-")[0] : "") || "default";
    const preset = VIEWPORT_PRESETS[defaultMode];
    const session: InternalSession = {
      sessionId,
      cliSessionName: `loom-${sessionId}`,
      profileDir: path.join(this.#profilesRoot, sessionId),
      spaceId: inferredSpace,
      locale: resolveLoomLocale(locale),
      appliedPolicy: null,
      state: {
        sessionId,
        url: "",
        title: "",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        viewportMode: defaultMode,
        viewportWidth: preset.width,
        viewportHeight: preset.height,
        loadError: null,
        active: false,
        controlMode: "idle",
        aiActivity: null,
      },
      history: [],
      historyIndex: -1,
      streamPort: null,
      ws: null,
      wsConnecting: null,
      wsDisconnectTimer: null,
      lastFrame: null,
      lastRefs: {},
      cursorSeq: 0,
      lastControlSignature: "",
      lastControlStatKey: "",
      autoRecovering: false,
      controlPollTimer: null,
      aiIdleTimer: null,
      listeners: new Set(),
      queue: Promise.resolve(),
      persistQueue: Promise.resolve(),
    };
    this.#sessions.set(sessionId, session);
    return session;
  }

  #controlFilePath(sessionId: string): string {
    return path.join(this.#profilesRoot, "_control", `${sessionId}.json`);
  }

  #stateControlSignature(state: LoomBrowserSessionState): string {
    const act = state.aiActivity;
    const cur = act?.cursor;
    return [
      state.controlMode,
      act?.updatedAt ?? 0,
      act?.label ?? "",
      cur?.seq ?? 0,
      state.url,
      state.title,
      state.active ? 1 : 0,
      state.loadError ?? "",
    ].join("|");
  }

  #persistControlState(session: InternalSession): Promise<void> {
    const record: PersistedControlRecord = {
      controlMode: session.state.controlMode,
      aiActivity: session.state.aiActivity ?? null,
      url: session.state.url,
      title: session.state.title,
      active: session.state.active,
      loadError: session.state.loadError ?? null,
      viewportMode: session.state.viewportMode,
      viewportWidth: session.state.viewportWidth,
      viewportHeight: session.state.viewportHeight,
      updatedAt: Date.now(),
    };
    session.lastControlSignature = this.#stateControlSignature(session.state);
    const controlDir = path.join(this.#profilesRoot, "_control");
    const targetPath = this.#controlFilePath(session.sessionId);
    const task = async () => {
      await mkdir(controlDir, { recursive: true });
      await writeFile(targetPath, JSON.stringify(record), "utf8");
    };
    const next = session.persistQueue.then(task, task).catch(() => undefined);
    session.persistQueue = next;
    return next;
  }

  #applyDiskRecord(session: InternalSession, rawText: string, broadcastChanges: boolean): void {
    let parsed: Partial<PersistedControlRecord>;
    try {
      parsed = JSON.parse(rawText) as Partial<PersistedControlRecord>;
    } catch {
      return;
    }
    let nextMode: LoomBrowserControlMode =
      parsed.controlMode === "ai" || parsed.controlMode === "user" ? parsed.controlMode : "idle";
    let nextActivity: LoomBrowserAiActivity | null = parsed.aiActivity ?? null;

    if (
      nextMode === "ai" &&
      nextActivity?.active &&
      Date.now() - nextActivity.updatedAt > AI_IDLE_TIMEOUT_MS
    ) {
      nextMode = "idle";
      nextActivity = null;
    }

    const restoredUrl =
      typeof parsed.url === "string" && parsed.url
        ? isValidPersistedHttpUrl(parsed.url)
          ? parsed.url
          : ""
        : undefined;
    const restoredLoadError =
      restoredUrl === ""
        ? null
        : typeof parsed.loadError === "string" && parsed.loadError.trim()
          ? parsed.loadError
          : parsed.loadError === null
            ? null
            : session.state.loadError;

    const nextState: LoomBrowserSessionState = {
      ...session.state,
      controlMode: nextMode,
      aiActivity: nextActivity,
      ...(restoredUrl !== undefined ? { url: restoredUrl } : {}),
      ...(restoredUrl === ""
        ? { title: "", active: false }
        : typeof parsed.title === "string" && parsed.title
          ? { title: parsed.title }
          : {}),
      ...(restoredUrl !== "" && typeof parsed.active === "boolean"
        ? { active: parsed.active || session.state.active }
        : {}),
      loadError: restoredLoadError,
      ...(parsed.viewportMode === "mobile" ||
      parsed.viewportMode === "tablet" ||
      parsed.viewportMode === "desktop"
        ? { viewportMode: parsed.viewportMode }
        : {}),
      ...(typeof parsed.viewportWidth === "number" && parsed.viewportWidth > 0
        ? { viewportWidth: parsed.viewportWidth }
        : {}),
      ...(typeof parsed.viewportHeight === "number" && parsed.viewportHeight > 0
        ? { viewportHeight: parsed.viewportHeight }
        : {}),
    };

    const nextSig = this.#stateControlSignature(nextState);
    if (nextSig === session.lastControlSignature) return;

    session.lastControlSignature = nextSig;
    session.state = nextState;
    if (nextActivity?.cursor?.seq && nextActivity.cursor.seq > session.cursorSeq) {
      session.cursorSeq = nextActivity.cursor.seq;
    }

    if (broadcastChanges) {
      this.#broadcast(session, { type: "state", state: session.state });
      if (session.state.active && session.state.url && session.listeners.size > 0) {
        void this.#ensureUpstreamSocket(session);
      }
    }
  }

  #syncFromDiskControlSync(session: InternalSession): void {
    try {
      const raw = readFileSync(this.#controlFilePath(session.sessionId), "utf8");
      this.#applyDiskRecord(session, raw, false);
    } catch {
      // Ignore missing control file
    }
  }

  async #syncFromDiskControl(session: InternalSession, broadcastChanges = true): Promise<void> {
    const filePath = this.#controlFilePath(session.sessionId);
    try {
      const st = await stat(filePath);
      const statKey = `${st.mtimeMs}:${st.size}`;
      if (statKey === session.lastControlStatKey && session.state.controlMode !== "ai") {
        return;
      }
      const raw = await readFile(filePath, "utf8");
      session.lastControlStatKey = statKey;
      this.#applyDiskRecord(session, raw, broadcastChanges);
    } catch {
      // Ignore missing control file
    }
  }

  async #assertAiMayControl(session: InternalSession): Promise<void> {
    await this.#syncFromDiskControl(session, false);
    if (session.state.controlMode === "user") {
      throw new Error(
        pickLoomText(
          session.locale,
          "用户已接管当前浏览器，请暂停操作并等待用户点击「交回 AI」后再继续。",
          "The user has taken control of the browser. Pause and wait for them to hand control back to AI.",
        ),
      );
    }
  }

  #scheduleAiIdle(session: InternalSession): void {
    if (session.aiIdleTimer) {
      clearTimeout(session.aiIdleTimer);
      session.aiIdleTimer = null;
    }
    session.aiIdleTimer = setTimeout(() => {
      session.aiIdleTimer = null;
      if (session.state.controlMode !== "ai") return;
      this.#updateState(session, { controlMode: "idle", aiActivity: null });
      void this.#persistControlState(session);
    }, AI_IDLE_TIMEOUT_MS);
  }

  async #beginAiActivity(
    session: InternalSession,
    input: {
      actionKind: LoomBrowserAiActivity["actionKind"];
      label: string;
      cursor?: Omit<LoomBrowserAiCursor, "seq">;
    },
  ): Promise<void> {
    let cursorPayload: LoomBrowserAiCursor | undefined;
    if (input.cursor) {
      session.cursorSeq += 1;
      cursorPayload = { ...input.cursor, seq: session.cursorSeq };
    }
    const aiActivity: LoomBrowserAiActivity = {
      active: true,
      actionKind: input.actionKind,
      label: input.label,
      updatedAt: Date.now(),
      ...(cursorPayload ? { cursor: cursorPayload } : {}),
    };
    this.#updateState(session, { controlMode: "ai", aiActivity });
    this.#scheduleAiIdle(session);
    await this.#persistControlState(session);
  }

  #describeTarget(session: InternalSession, rawTarget: string): string {
    const trimmed = rawTarget.trim();
    const refKey = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
    const refName = /^e\d+$/.test(refKey) ? session.lastRefs[refKey]?.name?.trim() : "";
    if (refName) return refName.slice(0, 18);
    if (trimmed.length > 18) return `${trimmed.slice(0, 17)}…`;
    return trimmed;
  }

  async #resolveTargetBox(
    session: InternalSession,
    formattedTarget: string,
  ): Promise<{
    box: { x: number; y: number; width: number; height: number };
    cx: number;
    cy: number;
  } | null> {
    try {
      const data = await this.#execCliJson<Record<string, unknown>>(
        session,
        ["get", "box", formattedTarget],
        { includeProfile: false, timeoutMs: 2_500 },
      );
      const rawBox =
        data && typeof data.box === "object" && data.box !== null
          ? (data.box as Record<string, unknown>)
          : data;
      const x = typeof rawBox?.x === "number" ? rawBox.x : Number.NaN;
      const y = typeof rawBox?.y === "number" ? rawBox.y : Number.NaN;
      const width = typeof rawBox?.width === "number" ? rawBox.width : Number.NaN;
      const height = typeof rawBox?.height === "number" ? rawBox.height : Number.NaN;
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        return null;
      }
      const vw = session.state.viewportWidth || 1280;
      const vh = session.state.viewportHeight || 800;
      const clampedW = Math.max(8, Math.min(vw, width));
      const clampedH = Math.max(8, Math.min(vh, height));
      const clampedX = Math.max(0, Math.min(vw - 8, x));
      const clampedY = Math.max(0, Math.min(vh - 8, y));
      const cx = Math.max(24, Math.min(vw - 24, Math.round(clampedX + clampedW / 2)));
      const cy = Math.max(28, Math.min(Math.max(80, vh - 78), Math.round(clampedY + clampedH / 2)));
      return {
        box: {
          x: Math.round(clampedX),
          y: Math.round(clampedY),
          width: Math.round(clampedW),
          height: Math.round(clampedH),
        },
        cx,
        cy,
      };
    } catch {
      return null;
    }
  }

  #enqueue<T>(session: InternalSession, task: () => Promise<T>): Promise<T> {
    const next = session.queue.then(task, task);
    session.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  #broadcast(session: InternalSession, msg: LoomBrowserStreamMessage): void {
    if (msg.type === "frame") {
      session.lastFrame = msg;
    }
    for (const listener of session.listeners) {
      try {
        listener(msg);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  #updateState(
    session: InternalSession,
    patch: Partial<LoomBrowserSessionState>,
  ): LoomBrowserSessionState {
    session.state = {
      ...session.state,
      ...patch,
      canGoBack: session.historyIndex > 0,
      canGoForward: session.historyIndex >= 0 && session.historyIndex < session.history.length - 1,
    };
    this.#broadcast(session, { type: "state", state: session.state });
    return session.state;
  }

  async #execCliJson<T = Record<string, unknown>>(
    session: InternalSession,
    args: string[],
    options?: { includeProfile?: boolean; timeoutMs?: number },
  ): Promise<T> {
    const env = augmentedEnv();
    const bin = resolveAgentBrowserBin(env);
    let leadingArgs: string[];
    if (options?.includeProfile === false) {
      leadingArgs = ["--session", session.cliSessionName];
    } else {
      const policy = this.#resolvePolicy(session.spaceId);
      session.appliedPolicy = policy;
      if (policy.persistCookies && policy.isolationMode === "per_bot") {
        await mkdir(session.profileDir, { recursive: true });
      }
      const popupScriptPath = policy.blockPopups
        ? await this.#ensurePopupBlockScript()
        : path.join(this.#profilesRoot, "_scripts", "block-popups.js");
      leadingArgs = buildBrowserLaunchArgs({
        cliSessionName: session.cliSessionName,
        sessionId: session.sessionId,
        spaceId: session.spaceId,
        profilesRoot: this.#profilesRoot,
        policy,
        popupScriptPath,
        includeProfile: true,
      });
    }
    const fullArgs = [...leadingArgs, ...args, "--json"];

    let stdout = "";
    let stderr = "";
    try {
      const res = await execFileAsync(bin, fullArgs, {
        env,
        timeout: options?.timeoutMs ?? DEFAULT_CMD_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      });
      stdout = res.stdout;
      stderr = res.stderr;
    } catch (err) {
      const execErr = err as { stdout?: string; stderr?: string; message?: string };
      stdout = execErr.stdout ?? "";
      stderr = execErr.stderr ?? "";
      const parsed = this.#tryParseJson(stdout);
      if (parsed && typeof parsed.error === "string" && parsed.error.trim()) {
        throw new Error(parsed.error.trim());
      }
      throw new Error(
        stderr.trim() ||
          execErr.message ||
          pickLoomText(session.locale, "浏览器命令执行失败", "Browser command failed"),
      );
    }

    const parsed = this.#tryParseJson(stdout);
    if (!parsed) {
      return {} as T;
    }
    if (parsed.success === false) {
      throw new Error(
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : pickLoomText(session.locale, "浏览器操作失败", "Browser action failed"),
      );
    }
    return (parsed.data ?? {}) as T;
  }

  #tryParseJson(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      // Sometimes agent-browser prints a status line before JSON
      const lines = trimmed.split(/\r?\n/).reverse();
      for (const line of lines) {
        const clean = line.trim();
        if (clean.startsWith("{") && clean.endsWith("}")) {
          try {
            return JSON.parse(clean) as Record<string, unknown>;
          } catch {
            // Continue searching
          }
        }
      }
      return null;
    }
  }

  async #ensureStreamPort(session: InternalSession): Promise<number | null> {
    if (session.streamPort) return session.streamPort;
    try {
      const status = await this.#execCliJson<{ enabled?: boolean; port?: number }>(
        session,
        ["stream", "status"],
        {
          includeProfile: false,
          timeoutMs: 8_000,
        },
      );
      if (typeof status.port === "number" && status.port > 0) {
        session.streamPort = status.port;
        return status.port;
      }
      const enabled = await this.#execCliJson<{ port?: number }>(session, ["stream", "enable"], {
        includeProfile: false,
        timeoutMs: 8_000,
      });
      if (typeof enabled.port === "number" && enabled.port > 0) {
        session.streamPort = enabled.port;
        return enabled.port;
      }
    } catch {
      // Stream may not be ready until first page is opened
    }
    return null;
  }

  async #ensureUpstreamSocket(session: InternalSession): Promise<WebSocket | null> {
    if (session.wsDisconnectTimer) {
      clearTimeout(session.wsDisconnectTimer);
      session.wsDisconnectTimer = null;
    }
    if (session.ws && session.ws.readyState === WebSocket.OPEN) {
      return session.ws;
    }
    if (session.wsConnecting) {
      return session.wsConnecting;
    }

    session.wsConnecting = (async () => {
      const port = await this.#ensureStreamPort(session);
      if (!port) return null;

      return await new Promise<WebSocket | null>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              ws.close();
            } catch {
              // Ignore
            }
            resolve(null);
          }
        }, 5_000);

        ws.onopen = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            session.ws = ws;
            resolve(ws);
          }
        };
        ws.onmessage = (event) => {
          if (typeof event.data !== "string") return;
          try {
            const payload = JSON.parse(event.data) as Record<string, unknown>;
            if (payload.type === "frame" && typeof payload.data === "string") {
              const meta = payload.metadata as Record<string, unknown> | undefined;
              const width =
                typeof meta?.deviceWidth === "number"
                  ? meta.deviceWidth
                  : session.state.viewportWidth;
              const height =
                typeof meta?.deviceHeight === "number"
                  ? meta.deviceHeight
                  : session.state.viewportHeight;
              if (
                width !== session.state.viewportWidth ||
                height !== session.state.viewportHeight
              ) {
                session.state = { ...session.state, viewportWidth: width, viewportHeight: height };
              }
              this.#broadcast(session, {
                type: "frame",
                data: payload.data,
                ...(meta
                  ? {
                      metadata: {
                        ...(typeof meta.deviceWidth === "number"
                          ? { deviceWidth: meta.deviceWidth }
                          : {}),
                        ...(typeof meta.deviceHeight === "number"
                          ? { deviceHeight: meta.deviceHeight }
                          : {}),
                        ...(typeof meta.scrollOffsetX === "number"
                          ? { scrollOffsetX: meta.scrollOffsetX }
                          : {}),
                        ...(typeof meta.scrollOffsetY === "number"
                          ? { scrollOffsetY: meta.scrollOffsetY }
                          : {}),
                        ...(typeof meta.pageScaleFactor === "number"
                          ? { pageScaleFactor: meta.pageScaleFactor }
                          : {}),
                      },
                    }
                  : {}),
              });
            } else if (payload.type === "tabs" && Array.isArray(payload.tabs)) {
              const activeTab =
                (payload.tabs as Array<Record<string, unknown>>).find((t) => t.active) ??
                (payload.tabs[0] as Record<string, unknown> | undefined);
              const nextUrl = typeof activeTab?.url === "string" ? activeTab.url : "";
              const nextTitle = typeof activeTab?.title === "string" ? activeTab.title : "";
              if (
                nextUrl &&
                nextUrl !== "about:blank" &&
                (nextUrl !== session.state.url || (nextTitle && nextTitle !== session.state.title))
              ) {
                if (nextUrl !== session.state.url) {
                  session.history = session.history.slice(0, session.historyIndex + 1);
                  session.history.push(nextUrl);
                  session.historyIndex = session.history.length - 1;
                }
                this.#updateState(session, {
                  url: nextUrl,
                  title: nextTitle || session.state.title,
                  loading: false,
                  active: true,
                  loadError: null,
                });
              }
            } else if (payload.type === "status") {
              this.#broadcast(session, {
                type: "status",
                ...(typeof payload.connected === "boolean" ? { connected: payload.connected } : {}),
                ...(typeof payload.screencasting === "boolean"
                  ? { screencasting: payload.screencasting }
                  : {}),
                ...(typeof payload.viewportWidth === "number"
                  ? { viewportWidth: payload.viewportWidth }
                  : {}),
                ...(typeof payload.viewportHeight === "number"
                  ? { viewportHeight: payload.viewportHeight }
                  : {}),
              });
            }
          } catch {
            // Ignore malformed message
          }
        };
        ws.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        };
        ws.onclose = () => {
          if (session.ws === ws) {
            session.ws = null;
            session.streamPort = null;
          }
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        };
      });
    })().finally(() => {
      session.wsConnecting = null;
    });

    return session.wsConnecting;
  }

  getState(
    rawSessionId: string,
    defaultMode: LoomBrowserViewportMode = "desktop",
    spaceId?: string,
    locale?: string | null,
  ): LoomBrowserSessionState {
    const session = this.#getOrCreateSession(rawSessionId, defaultMode, spaceId, locale);
    this.#syncFromDiskControlSync(session);
    return session.state;
  }

  listSessions(): readonly LoomBrowserSessionState[] {
    return Array.from(this.#sessions.values()).map((s) => s.state);
  }

  async setControlMode(
    rawSessionId: string,
    mode: LoomBrowserControlMode,
    locale?: string | null,
  ): Promise<LoomBrowserSessionState> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, locale);
    if (session.aiIdleTimer) {
      clearTimeout(session.aiIdleTimer);
      session.aiIdleTimer = null;
    }
    const aiActivity: LoomBrowserAiActivity | null =
      mode === "user"
        ? {
            active: false,
            actionKind: "idle",
            label: pickLoomText(session.locale, "已由你接管操作", "Controlled by you"),
            updatedAt: Date.now(),
          }
        : null;
    const nextState = this.#updateState(session, {
      controlMode: mode,
      aiActivity,
    });
    await this.#persistControlState(session);
    return nextState;
  }

  subscribeStream(
    rawSessionId: string,
    listener: (msg: LoomBrowserStreamMessage) => void,
    defaultMode: LoomBrowserViewportMode = "desktop",
    spaceId?: string,
    locale?: string | null,
  ): () => void {
    const session = this.#getOrCreateSession(rawSessionId, defaultMode, spaceId, locale);
    session.listeners.add(listener);
    if (session.wsDisconnectTimer) {
      clearTimeout(session.wsDisconnectTimer);
      session.wsDisconnectTimer = null;
    }

    this.#syncFromDiskControlSync(session);
    listener({ type: "state", state: session.state });
    if (session.lastFrame) {
      listener(session.lastFrame);
    }
    if (session.state.active && session.state.url) {
      void this.#ensureUpstreamSocket(session);
    } else if (
      !session.state.active &&
      session.state.url &&
      !session.state.loading &&
      !session.state.loadError &&
      !session.autoRecovering
    ) {
      if (!isValidPersistedHttpUrl(session.state.url)) {
        const cleared = this.#updateState(session, {
          url: "",
          title: "",
          loading: false,
          loadError: null,
          active: false,
        });
        listener({ type: "state", state: cleared });
        void this.#persistControlState(session);
      } else {
        session.autoRecovering = true;
        void this.navigate(
          session.sessionId,
          { action: "reload" },
          defaultMode,
          session.spaceId,
          { locale: session.locale },
        )
          .catch(() => undefined)
          .finally(() => {
            session.autoRecovering = false;
          });
      }
    }
    void this.#syncFromDiskControl(session);
    if (!session.controlPollTimer) {
      session.controlPollTimer = setInterval(() => {
        if (session.listeners.size === 0) return;
        void this.#syncFromDiskControl(session);
      }, CONTROL_POLL_MS);
    }

    return () => {
      session.listeners.delete(listener);
      if (session.listeners.size === 0 && session.controlPollTimer) {
        clearInterval(session.controlPollTimer);
        session.controlPollTimer = null;
      }
      if (session.listeners.size === 0 && session.ws && !session.wsDisconnectTimer) {
        session.wsDisconnectTimer = setTimeout(() => {
          session.wsDisconnectTimer = null;
          if (session.listeners.size === 0 && session.ws) {
            try {
              session.ws.close();
            } catch {
              // Ignore
            }
            session.ws = null;
          }
        }, WS_IDLE_DISCONNECT_MS);
      }
    };
  }

  #clampViewportSize(
    width?: number,
    height?: number,
  ): { readonly width: number; readonly height: number } | null {
    if (
      typeof width !== "number" ||
      typeof height !== "number" ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return null;
    }
    return {
      width: Math.max(360, Math.min(1920, Math.round(width))),
      height: Math.max(420, Math.min(1280, Math.round(height))),
    };
  }

  async sendInput(rawSessionId: string, event: LoomBrowserInputEvent): Promise<boolean> {
    const session = this.#getOrCreateSession(rawSessionId);
    await this.#syncFromDiskControl(session, false);
    if (session.state.controlMode === "ai") return false;
    if (!session.state.active) return false;
    if (session.ws && session.ws.readyState === WebSocket.OPEN) {
      session.ws.send(JSON.stringify(event));
      return true;
    }
    const ws = await this.#ensureUpstreamSocket(session);
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(event));
    return true;
  }

  async navigate(
    rawSessionId: string,
    input: {
      readonly action: "load" | "back" | "forward" | "reload" | "home" | "set-mode" | "resize";
      readonly url?: string;
      readonly mode?: LoomBrowserViewportMode;
      readonly width?: number;
      readonly height?: number;
    },
    defaultMode: LoomBrowserViewportMode = "desktop",
    spaceId?: string,
    options?: { readonly actor?: "ai" | "user"; readonly locale?: string | null },
  ): Promise<LoomBrowserSessionState> {
    const session = this.#getOrCreateSession(
      rawSessionId,
      defaultMode,
      spaceId,
      options?.locale,
    );
    const dynamicSize = this.#clampViewportSize(input.width, input.height);
    const isAi = options?.actor === "ai";
    return this.#enqueue(session, async () => {
      if (isAi) {
        await this.#assertAiMayControl(session);
      } else if (input.action !== "resize") {
        await this.#syncFromDiskControl(session, false);
        if (session.state.controlMode === "ai") {
          throw new Error(
            pickLoomText(
              session.locale,
              "AI 正在操作浏览器，请先点击「接管」再手动操作。",
              "AI is controlling the browser. Click Take Over before acting manually.",
            ),
          );
        }
      }

      if (input.action === "home") {
        session.lastFrame = null;
        const homeState = this.#updateState(session, {
          url: "",
          title: "",
          loading: false,
          loadError: null,
        });
        await this.#persistControlState(session);
        return homeState;
      }

      if (input.action === "resize") {
        if (session.state.viewportMode !== "desktop" || !dynamicSize) {
          return session.state;
        }
        if (
          Math.abs(dynamicSize.width - session.state.viewportWidth) <= 8 &&
          Math.abs(dynamicSize.height - session.state.viewportHeight) <= 8
        ) {
          return session.state;
        }
        if (session.state.active) {
          await this.#execCliJson(
            session,
            ["set", "viewport", String(dynamicSize.width), String(dynamicSize.height)],
            {
              includeProfile: false,
              timeoutMs: 8_000,
            },
          ).catch(() => undefined);
        }
        const resized = this.#updateState(session, {
          viewportWidth: dynamicSize.width,
          viewportHeight: dynamicSize.height,
        });
        await this.#persistControlState(session);
        return resized;
      }

      if (input.action === "set-mode") {
        const nextMode: LoomBrowserViewportMode =
          input.mode === "mobile" || input.mode === "tablet" ? input.mode : "desktop";
        const targetSize =
          nextMode === "desktop" && dynamicSize ? dynamicSize : VIEWPORT_PRESETS[nextMode];
        if (session.state.active) {
          await this.#execCliJson(
            session,
            ["set", "viewport", String(targetSize.width), String(targetSize.height)],
            {
              includeProfile: false,
              timeoutMs: 10_000,
            },
          ).catch(() => undefined);
        }
        const modeState = this.#updateState(session, {
          viewportMode: nextMode,
          viewportWidth: targetSize.width,
          viewportHeight: targetSize.height,
        });
        await this.#persistControlState(session);
        return modeState;
      }

      const effectiveAction =
        input.action === "reload" && !session.state.active && session.state.url
          ? "load"
          : input.action;

      if (effectiveAction === "load") {
        const rawTargetUrl = input.action === "reload" ? session.state.url : (input.url ?? "");
        const normalized = normalizeUrlInput(rawTargetUrl);
        if (!normalized) return session.state;
        const safeUrl = (
          await assertOutboundHttpUrl(assertSafeHttpUrl(normalized, session.locale))
        ).toString();
        const loadTargetSize =
          session.state.viewportMode === "desktop" && dynamicSize
            ? dynamicSize
            : {
                width: session.state.viewportWidth,
                height: session.state.viewportHeight,
              };
        this.#updateState(session, {
          url: safeUrl,
          loading: true,
          loadError: null,
          viewportWidth: loadTargetSize.width,
          viewportHeight: loadTargetSize.height,
        });
        if (isAi) {
          await this.#beginAiActivity(session, {
            actionKind: "open",
            label: pickLoomText(session.locale, "AI 正在打开网页…", "AI is opening webpage…"),
            cursor: {
              x: Math.round(loadTargetSize.width * 0.5),
              y: Math.round(loadTargetSize.height * 0.16),
              gesture: "move",
            },
          });
        } else {
          await this.#persistControlState(session);
        }
        try {
          const wasActive = session.state.active;
          const sizeChanged =
            !wasActive ||
            (session.state.viewportMode === "desktop" &&
              dynamicSize !== null &&
              (Math.abs(dynamicSize.width - session.state.viewportWidth) > 8 ||
                Math.abs(dynamicSize.height - session.state.viewportHeight) > 8));
          const data = await this.#execCliJson<{ url?: string; title?: string }>(session, [
            "open",
            safeUrl,
          ]);
          if (sizeChanged) {
            await this.#execCliJson(
              session,
              ["set", "viewport", String(loadTargetSize.width), String(loadTargetSize.height)],
              {
                includeProfile: false,
                timeoutMs: 8_000,
              },
            ).catch(() => undefined);
          }
          const finalUrl = typeof data.url === "string" && data.url ? data.url : safeUrl;
          const finalTitle = typeof data.title === "string" ? data.title : "";
          session.history = session.history.slice(0, session.historyIndex + 1);
          if (session.history.at(-1) !== finalUrl) {
            session.history.push(finalUrl);
            session.historyIndex = session.history.length - 1;
          }
          const nextState = this.#updateState(session, {
            url: finalUrl,
            title: finalTitle || session.state.title,
            loading: false,
            loadError: null,
            active: true,
          });
          if (isAi) {
            await this.#syncFromDiskControl(session, false);
            if (session.state.controlMode !== "user") {
              await this.#beginAiActivity(session, {
                actionKind: "open",
                label: pickLoomText(
                  session.locale,
                  "页面已打开，AI 正在查看…",
                  "Page loaded, AI is inspecting…",
                ),
                cursor: {
                  x: Math.round(loadTargetSize.width * 0.5),
                  y: Math.round(loadTargetSize.height * 0.25),
                  gesture: "scan",
                },
              });
            }
          } else {
            await this.#persistControlState(session);
          }
          void this.#ensureUpstreamSocket(session);
          return isAi ? session.state : nextState;
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : pickLoomText(session.locale, "页面加载失败", "Failed to load page");
          const errState = this.#updateState(session, {
            loading: false,
            loadError: msg,
          });
          await this.#persistControlState(session);
          return errState;
        }
      }

      if (!session.state.active) {
        return session.state;
      }

      this.#updateState(session, { loading: true, loadError: null });
      try {
        await this.#execCliJson(session, [input.action], { includeProfile: false });
        if (input.action === "back" && session.historyIndex > 0) {
          session.historyIndex -= 1;
        } else if (
          input.action === "forward" &&
          session.historyIndex < session.history.length - 1
        ) {
          session.historyIndex += 1;
        }
        const meta = await this.#readBasicMeta(session);
        const nextState = this.#updateState(session, {
          url: meta.url || session.state.url,
          title: meta.title || session.state.title,
          loading: false,
          loadError: null,
        });
        await this.#persistControlState(session);
        void this.#ensureUpstreamSocket(session);
        return nextState;
      } catch (err) {
        const errState = this.#updateState(session, {
          loading: false,
          loadError:
            err instanceof Error
              ? err.message
              : pickLoomText(session.locale, "导航失败", "Navigation failed"),
        });
        await this.#persistControlState(session);
        return errState;
      }
    });
  }

  async #readBasicMeta(session: InternalSession): Promise<{ url: string; title: string }> {
    try {
      const data = await this.#execCliJson<{ result?: string }>(
        session,
        ["eval", "JSON.stringify({ url: location.href, title: document.title })"],
        { includeProfile: false, timeoutMs: 8_000 },
      );
      if (typeof data.result === "string") {
        const parsed = JSON.parse(data.result) as { url?: unknown; title?: unknown };
        return {
          url: typeof parsed.url === "string" ? parsed.url : "",
          title: typeof parsed.title === "string" ? parsed.title : "",
        };
      }
    } catch {
      // Ignore transient eval errors
    }
    return { url: session.state.url, title: session.state.title };
  }

  async captureScreenshot(
    rawSessionId: string,
    options?: {
      readonly fullPage?: boolean;
      readonly actor?: "ai" | "user";
      readonly locale?: string | null;
    },
  ): Promise<{ bytes: Buffer; mime: "image/png"; url: string; title: string }> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, options?.locale);
    const isAi = options?.actor === "ai";
    return this.#enqueue(session, async () => {
      if (isAi) {
        await this.#assertAiMayControl(session);
      } else {
        await this.#syncFromDiskControl(session, false);
      }
      if (!session.state.active || !session.state.url) {
        throw new Error(
          pickLoomText(
            session.locale,
            "当前浏览器还没有打开任何网页",
            "No webpage is currently open in the browser",
          ),
        );
      }
      if (isAi) {
        const vw = session.state.viewportWidth || 1280;
        const vh = session.state.viewportHeight || 800;
        await this.#beginAiActivity(session, {
          actionKind: "collect",
          label: pickLoomText(session.locale, "正在截取页面画面…", "Capturing page screenshot…"),
          cursor: {
            x: Math.round(vw * 0.56),
            y: Math.round(vh * 0.36),
            gesture: "scan",
          },
        });
      }
      const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-browser-shot-"));
      const shotPath = path.join(tmpDir, "capture.png");
      try {
        const args = options?.fullPage
          ? ["screenshot", "--full", shotPath]
          : ["screenshot", shotPath];
        await this.#execCliJson(session, args, { includeProfile: false, timeoutMs: 20_000 });
        const bytes = await readFile(shotPath);
        return {
          bytes,
          mime: "image/png",
          url: session.state.url,
          title: session.state.title || session.state.url,
        };
      } finally {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  async extractPageContent(
    rawSessionId: string,
    options?: { readonly actor?: "ai" | "user"; readonly locale?: string | null },
  ): Promise<LoomBrowserPageContent> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, options?.locale);
    const isAi = options?.actor === "ai";
    return this.#enqueue(session, async () => {
      if (isAi) {
        await this.#assertAiMayControl(session);
      } else {
        await this.#syncFromDiskControl(session, false);
      }
      if (!session.state.active || !session.state.url) {
        throw new Error(
          pickLoomText(
            session.locale,
            "当前浏览器还没有打开任何网页",
            "No webpage is currently open in the browser",
          ),
        );
      }
      if (isAi) {
        const vw = session.state.viewportWidth || 1280;
        const vh = session.state.viewportHeight || 800;
        await this.#beginAiActivity(session, {
          actionKind: "collect",
          label: pickLoomText(session.locale, "正在采集页面内容…", "Collecting page content…"),
          cursor: {
            x: Math.round(vw * 0.52),
            y: Math.round(vh * 0.44),
            gesture: "scan",
          },
        });
      }
      const data = await this.#execCliJson<{ result?: string }>(
        session,
        ["eval", buildExtractPageScript(session.locale)],
        {
          includeProfile: false,
          timeoutMs: 15_000,
        },
      );
      if (typeof data.result !== "string") {
        return {
          url: session.state.url,
          title: session.state.title,
          description: "",
          text: "",
          images: [],
        };
      }
      const parsed = JSON.parse(data.result) as LoomBrowserPageContent;
      if (parsed.url && parsed.url !== session.state.url) {
        this.#updateState(session, { url: parsed.url, title: parsed.title || session.state.title });
      }
      return parsed;
    });
  }

  async fetchImageBytes(
    rawSessionId: string,
    imageUrl: string,
    locale?: string | null,
  ): Promise<{ bytes: Buffer; mime: string; ext: string }> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, locale);
    const trimmed = imageUrl.trim();
    if (trimmed.startsWith("data:image/")) {
      const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(trimmed);
      if (!match?.[1] || !match[2]) {
        throw new Error(pickLoomText(session.locale, "无效的图片数据", "Invalid image data"));
      }
      const mime = match[1].toLowerCase();
      return {
        bytes: Buffer.from(match[2], "base64"),
        mime,
        ext:
          mime.includes("jpeg") || mime.includes("jpg")
            ? ".jpg"
            : mime.includes("webp")
              ? ".webp"
              : ".png",
      };
    }

    const safeUrl = (
      await assertOutboundHttpUrl(assertSafeHttpUrl(trimmed, session.locale))
    ).toString();
    const headers: Record<string, string> = {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
    };
    if (session.state.url) {
      headers.referer = session.state.url;
    }

    let bytes: Buffer;
    let contentType: string;
    if (!shouldAllowPrivateOutboundUrls()) {
      const fetched = await fetchPublicResource(safeUrl, {
        maxBytes: 25 * 1024 * 1024,
        timeoutMs: 15_000,
        headers,
      });
      bytes = fetched.body;
      contentType = fetched.contentType;
    } else {
      const resp = await fetch(safeUrl, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        throw new Error(
          pickLoomText(
            session.locale,
            `抓取图片失败（HTTP ${resp.status}）`,
            `Failed to fetch image (HTTP ${resp.status})`,
          ),
        );
      }
      contentType = (resp.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
      if (contentType && !contentType.startsWith("image/")) {
        throw new Error(
          pickLoomText(
            session.locale,
            `目标资源不是图片（${contentType}）`,
            `Target resource is not an image (${contentType})`,
          ),
        );
      }
      const contentLen = Number(resp.headers.get("content-length") || "0");
      if (Number.isFinite(contentLen) && contentLen > 80 * 1024 * 1024) {
        throw new Error(
          pickLoomText(session.locale, "图片超过 80 MB 限制", "Image exceeds 80 MB limit"),
        );
      }
      bytes = Buffer.from(await resp.arrayBuffer());
    }
    if (bytes.length === 0) {
      throw new Error(pickLoomText(session.locale, "抓取到的图片为空", "Fetched image is empty"));
    }
    if (bytes.length > 80 * 1024 * 1024) {
      throw new Error(
        pickLoomText(session.locale, "图片超过 80 MB 限制", "Image exceeds 80 MB limit"),
      );
    }

    const ext =
      contentType.includes("jpeg") || contentType.includes("jpg")
        ? ".jpg"
        : contentType.includes("webp")
          ? ".webp"
          : contentType.includes("gif")
            ? ".gif"
            : ".png";

    if (bytes.length > 25 * 1024 * 1024) {
      const tmpDir = await mkdtemp(path.join(os.tmpdir(), "designpod-browser-img-"));
      try {
        const tmpFile = path.join(tmpDir, `source${ext}`);
        await writeFile(tmpFile, bytes);
        const compressed = await compressOversizedReferenceImage(
          tmpFile,
          bytes.length,
          Date.now(),
          25 * 1024 * 1024,
        );
        if (compressed) {
          return { bytes: compressed.bytes, mime: compressed.mime, ext: ".jpg" };
        }
      } finally {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw new Error(
        pickLoomText(
          session.locale,
          "图片超过 25 MB 限制且自动压缩失败",
          "Image exceeds 25 MB limit and could not be compressed",
        ),
      );
    }

    return { bytes, mime: contentType.startsWith("image/") ? contentType : "image/png", ext };
  }

  async snapshot(
    rawSessionId: string,
    options?: {
      readonly interactive?: boolean;
      readonly actor?: "ai" | "user";
      readonly locale?: string | null;
    },
  ): Promise<LoomBrowserSnapshotResult> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, options?.locale);
    const isAi = options?.actor === "ai";
    return this.#enqueue(session, async () => {
      if (isAi) {
        await this.#assertAiMayControl(session);
      } else {
        await this.#syncFromDiskControl(session, false);
      }
      if (!session.state.active || !session.state.url) {
        throw new Error(
          pickLoomText(
            session.locale,
            "当前浏览器还没有打开任何网页",
            "No webpage is currently open in the browser",
          ),
        );
      }
      if (isAi) {
        const vw = session.state.viewportWidth || 1280;
        const vh = session.state.viewportHeight || 800;
        await this.#beginAiActivity(session, {
          actionKind: "snapshot",
          label: pickLoomText(session.locale, "正在识别页面元素…", "Inspecting page elements…"),
          cursor: {
            x: Math.round(vw * 0.44),
            y: Math.round(vh * 0.28),
            gesture: "scan",
          },
        });
      }
      const args = options?.interactive === false ? ["snapshot"] : ["snapshot", "-i"];
      const data = await this.#execCliJson<{
        origin?: string;
        snapshot?: string;
        refs?: Record<string, { name?: string; role?: string }>;
      }>(session, args, { includeProfile: false, timeoutMs: 15_000 });
      const refs = data.refs && typeof data.refs === "object" ? data.refs : {};
      session.lastRefs = refs;
      const meta = await this.#readBasicMeta(session);
      if (meta.url && (meta.url !== session.state.url || meta.title !== session.state.title)) {
        this.#updateState(session, { url: meta.url, title: meta.title || session.state.title });
        await this.#persistControlState(session);
      }
      return {
        sessionId: session.sessionId,
        url: session.state.url,
        title: session.state.title,
        ...(typeof data.origin === "string" ? { origin: data.origin } : {}),
        snapshot: typeof data.snapshot === "string" ? data.snapshot : "",
        refs,
      };
    });
  }

  async evaluateReadOnly<T = unknown>(
    rawSessionId: string,
    expression: string,
    locale?: string | null,
  ): Promise<{ sessionId: string; url: string; title: string; result: T }> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, locale);
    return this.#enqueue(session, async () => {
      await this.#syncFromDiskControl(session, false);
      if (!session.state.active || !session.state.url) {
        throw new Error(
          pickLoomText(
            session.locale,
            "当前浏览器还没有打开任何网页",
            "No webpage is currently open in the browser",
          ),
        );
      }
      const data = await this.#execCliJson<{ result?: unknown }>(session, ["eval", expression], {
        includeProfile: false,
        timeoutMs: 20_000,
      });
      const raw = data && typeof data === "object" && "result" in data ? data.result : data;
      const parsed =
        typeof raw === "string" && (raw.startsWith("{") || raw.startsWith("["))
          ? (JSON.parse(raw) as T)
          : (raw as T);
      return {
        sessionId: session.sessionId,
        url: session.state.url,
        title: session.state.title,
        result: parsed,
      };
    });
  }

  async act(
    rawSessionId: string,
    action: LoomBrowserAiAction,
    options?: { readonly locale?: string | null },
  ): Promise<LoomBrowserSessionState> {
    const session = this.#getOrCreateSession(rawSessionId, "desktop", undefined, options?.locale);
    return this.#enqueue(session, async () => {
      await this.#assertAiMayControl(session);
      if (!session.state.active || !session.state.url) {
        throw new Error(
          pickLoomText(
            session.locale,
            "当前浏览器还没有打开任何网页",
            "No webpage is currently open in the browser",
          ),
        );
      }
      const formatTarget = (raw: string) => {
        const clean = raw.trim();
        if (/^e\d+$/.test(clean)) return `@${clean}`;
        return clean;
      };
      const vw = session.state.viewportWidth || 1280;
      const vh = session.state.viewportHeight || 800;
      const prevCursor = session.state.aiActivity?.cursor;
      let cursorX = prevCursor?.x ?? Math.round(vw * 0.5);
      let cursorY = prevCursor?.y ?? Math.round(vh * 0.4);

      if (action.kind === "click") {
        const formatted = formatTarget(action.target);
        const resolved = await this.#resolveTargetBox(session, formatted);
        const name = this.#describeTarget(session, action.target);
        if (resolved) {
          cursorX = resolved.cx;
          cursorY = resolved.cy;
        }
        await this.#beginAiActivity(session, {
          actionKind: "click",
          label: name
            ? pickLoomText(session.locale, `正在点击「${name}」`, `Clicking "${name}"`)
            : pickLoomText(session.locale, "正在点击元素", "Clicking element"),
          cursor: {
            x: cursorX,
            y: cursorY,
            ...(resolved ? { targetBox: resolved.box } : {}),
            gesture: "click",
          },
        });
        await pauseMs(260);
        await this.#execCliJson(session, ["click", formatted], {
          includeProfile: false,
        });
      } else if (action.kind === "fill" || action.kind === "type") {
        const formatted = formatTarget(action.target);
        const resolved = await this.#resolveTargetBox(session, formatted);
        const name = this.#describeTarget(session, action.target);
        if (resolved) {
          cursorX = resolved.cx;
          cursorY = resolved.cy;
        }
        await this.#beginAiActivity(session, {
          actionKind: action.kind,
          label: name
            ? pickLoomText(session.locale, `正在输入「${name}」`, `Typing into "${name}"`)
            : pickLoomText(session.locale, "正在输入内容", "Typing text"),
          cursor: {
            x: cursorX,
            y: cursorY,
            ...(resolved ? { targetBox: resolved.box } : {}),
            gesture: "type",
          },
        });
        await pauseMs(220);
        await this.#execCliJson(session, [action.kind, formatted, action.text], {
          includeProfile: false,
        });
      } else if (action.kind === "press") {
        await this.#beginAiActivity(session, {
          actionKind: "press",
          label: pickLoomText(session.locale, `正在按键 ${action.key}`, `Pressing ${action.key}`),
          cursor: {
            x: cursorX,
            y: cursorY,
            gesture: "type",
          },
        });
        await this.#execCliJson(session, ["press", action.key], { includeProfile: false });
      } else if (action.kind === "scroll") {
        const px = Math.max(100, Math.min(3000, Math.round(action.amount ?? 600)));
        cursorX = Math.round(vw * 0.5);
        cursorY = Math.round(
          vh * (action.direction === "up" ? 0.35 : action.direction === "down" ? 0.65 : 0.5),
        );
        const scrollLabel =
          action.direction === "up"
            ? pickLoomText(session.locale, "正在向上浏览页面", "Scrolling up")
            : action.direction === "down"
              ? pickLoomText(session.locale, "正在向下浏览页面", "Scrolling down")
              : pickLoomText(session.locale, "正在滑动页面", "Scrolling page");
        await this.#beginAiActivity(session, {
          actionKind: "scroll",
          label: scrollLabel,
          cursor: {
            x: cursorX,
            y: cursorY,
            gesture: "scroll",
          },
        });
        await this.#execCliJson(session, ["scroll", action.direction, String(px)], {
          includeProfile: false,
        });
      } else if (action.kind === "wait") {
        await this.#beginAiActivity(session, {
          actionKind: "wait",
          label: pickLoomText(session.locale, "正在等待页面加载…", "Waiting for page…"),
          cursor: {
            x: cursorX,
            y: cursorY,
            gesture: "scan",
          },
        });
        if (action.selector) {
          await this.#execCliJson(session, ["wait", action.selector], { includeProfile: false });
        } else {
          const ms = Math.max(100, Math.min(10_000, Math.round(action.ms ?? 1000)));
          await this.#execCliJson(session, ["wait", String(ms)], { includeProfile: false });
        }
      }

      const meta = await this.#readBasicMeta(session);
      await this.#syncFromDiskControl(session, false);
      const next = this.#updateState(session, {
        url: meta.url || session.state.url,
        title: meta.title || session.state.title,
        loading: false,
        loadError: null,
      });
      if (session.state.controlMode !== "user") {
        await this.#beginAiActivity(session, {
          actionKind: action.kind,
          label: pickLoomText(session.locale, "AI 正在查看下一步…", "AI is inspecting next step…"),
          cursor: {
            x: cursorX,
            y: cursorY,
            gesture: "move",
          },
        });
      } else {
        await this.#persistControlState(session);
      }
      void this.#ensureUpstreamSocket(session);
      return session.state ?? next;
    });
  }

  async closeSession(rawSessionId: string): Promise<void> {
    const sessionId = sanitizeBrowserSessionId(rawSessionId);
    const session = this.#sessions.get(sessionId);
    const cliSessionName = session?.cliSessionName ?? `loom-${sessionId}`;
    if (session) {
      if (session.controlPollTimer) {
        clearInterval(session.controlPollTimer);
        session.controlPollTimer = null;
      }
      if (session.aiIdleTimer) {
        clearTimeout(session.aiIdleTimer);
        session.aiIdleTimer = null;
      }
      if (session.wsDisconnectTimer) {
        clearTimeout(session.wsDisconnectTimer);
        session.wsDisconnectTimer = null;
      }
      if (session.ws) {
        try {
          session.ws.close();
        } catch {
          // Ignore
        }
        session.ws = null;
      }
      this.#sessions.delete(sessionId);
    }
    await rm(this.#controlFilePath(sessionId), { force: true }).catch(() => undefined);
    const env = augmentedEnv();
    const bin = resolveAgentBrowserBin(env);
    await execFileAsync(bin, ["--session", cliSessionName, "close"], {
      env,
      timeout: 5_000,
    }).catch(() => undefined);
  }

  async applySpacePolicy(spaceId: string, policy: LoomBrowserProfilePolicy): Promise<number> {
    let closedCount = 0;
    for (const session of Array.from(this.#sessions.values())) {
      if (session.spaceId !== spaceId) continue;
      const applied = session.appliedPolicy;
      if (
        !applied ||
        applied.isolationMode !== policy.isolationMode ||
        applied.persistCookies !== policy.persistCookies ||
        applied.blockPopups !== policy.blockPopups
      ) {
        await this.closeSession(session.sessionId);
        closedCount += 1;
      }
    }
    return closedCount;
  }

  closeAll(): void {
    for (const sessionId of Array.from(this.#sessions.keys())) {
      void this.closeSession(sessionId);
    }
  }
}

const sharedBrowserServices = new Map<string, LoomAgentBrowserService>();

export function getSharedLoomBrowserService(dataRoot: string): LoomAgentBrowserService {
  const key = path.resolve(dataRoot);
  let service = sharedBrowserServices.get(key);
  if (!service) {
    service = new LoomAgentBrowserService(key);
    sharedBrowserServices.set(key, service);
  }
  return service;
}
