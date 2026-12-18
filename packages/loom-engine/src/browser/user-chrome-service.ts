import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  BrowserDesignSnapshot,
  BrowserExtractedPageData,
} from "@designpod/canvas-contracts/browser-protocol";
import {
  assertSafeBrowserHttpUrl,
  normalizeBrowserUrl,
} from "@designpod/canvas-contracts/browser-protocol";
import { resolveAgentBrowserBin } from "./agent-browser-service.js";
import { UserChromeDirectCdp } from "./user-chrome-cdp.js";

const execFileAsync = promisify(execFile);

const DEFAULT_USER_CHROME_SESSION = "loom-user-chrome";
const DEFAULT_CMD_TIMEOUT_MS = 25_000;
const STATUS_CMD_TIMEOUT_MS = 15_000;
const MAX_SNAPSHOT_CHARS = 16_000;
const MAX_TEXT_CHARS = 16_000;

export interface UserChromeConnectionOptions {
  /**
   * Optional CDP port (e.g. `9222`) or endpoint URL (`http://127.0.0.1:9222` / `ws://...`).
   * Omit to use `--auto-connect`, which automatically discovers the user's running Chrome.
   */
  readonly cdp?: string | number;
  /** Optional session name override (defaults to `loom-user-chrome`). */
  readonly session?: string;
}

export interface UserChromeTab {
  readonly index: number;
  readonly title: string;
  readonly url: string;
  readonly active: boolean;
}

export interface UserChromeStatus {
  readonly connected: boolean;
  readonly readyToConnect?: boolean;
  readonly detectedBrowser?: string;
  readonly approvalPending: boolean;
  readonly cdpTarget: string;
  readonly browserName?: string;
  readonly transport?: "cdp" | "cli";
  readonly tabs: readonly UserChromeTab[];
  readonly message: string;
  readonly setupGuide?: string;
}

export interface UserChromeActionInput {
  readonly action:
    | "click"
    | "dblclick"
    | "fill"
    | "type"
    | "select"
    | "press"
    | "hover"
    | "scroll"
    | "back"
    | "forward"
    | "reload"
    | "wait";
  readonly target?: string;
  readonly text?: string;
  readonly value?: string;
  readonly key?: string;
  readonly direction?: "up" | "down" | "left" | "right";
  readonly amount?: number;
  readonly ms?: number;
}

export interface UserChromeExecResult {
  readonly stdout: string;
  readonly stderr: string;
}

export type UserChromeExecFn = (
  bin: string,
  args: readonly string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv },
) => Promise<UserChromeExecResult>;

const SETUP_GUIDE_ZH = [
  "在 Chrome 地址栏打开 `chrome://inspect/#remote-debugging`，勾选启用远程调试即可，无需配置任何端口。",
  "点击连接时 Chrome 会弹出「允许远程调试」确认框，点「允许」即可直接连接。",
].join("\n");

function augmentedEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const current = (baseEnv.PATH ?? "").split(path.delimiter).filter(Boolean);
  return {
    ...baseEnv,
    PATH: [...new Set([...extraPaths, ...current])].join(path.delimiter),
  };
}

function defaultExec(
  bin: string,
  args: readonly string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv },
): Promise<UserChromeExecResult> {
  return execFileAsync(bin, [...args], {
    timeout: options.timeoutMs,
    maxBuffer: 12 * 1024 * 1024,
    env: options.env,
  }).then((res) => ({
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
  }));
}

export function normalizeUserChromeCdpTarget(raw?: string | number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const text = String(raw).trim();
  if (!text) return undefined;
  if (/^\d{2,5}$/.test(text)) {
    const port = Number(text);
    if (port < 1 || port > 65535) throw new Error(`无效的 CDP 端口：${text}`);
    return String(port);
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`无效的 CDP 地址：${text}（请填端口号如 9222，或本地 http/ws 地址）`);
  }
  if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
    throw new Error(`不支持的 CDP 协议：${parsed.protocol}`);
  }
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)) {
    throw new Error(
      "出于安全限制，仅允许连接本机 Chrome/Chromium 的 CDP 端点（127.0.0.1 / localhost）",
    );
  }
  return parsed.toString();
}

export function normalizeSafeWebUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("url 不能为空");
  if (/^(?:javascript|data|file|chrome):/i.test(trimmed)) {
    throw new Error(`出于安全限制，仅允许打开 http/https 网页：${trimmed}`);
  }
  const normalized = normalizeBrowserUrl(trimmed);
  try {
    return assertSafeBrowserHttpUrl(normalized, "zh-CN");
  } catch {
    throw new Error(`出于安全限制，仅允许打开 http/https 网页：${trimmed}`);
  }
}

export function normalizeSelectorRef(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^e\d+$/i.test(trimmed)) return `@${trimmed.toLowerCase()}`;
  return trimmed;
}

export function parseAgentBrowserTabsOutput(raw: string): UserChromeTab[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // Try JSON format first (`--json`)
  const jsonStart = trimmed.indexOf("{");
  const arrStart = trimmed.indexOf("[");
  const candidateIdx =
    jsonStart >= 0 && arrStart >= 0 ? Math.min(jsonStart, arrStart) : Math.max(jsonStart, arrStart);
  if (candidateIdx >= 0) {
    try {
      const parsed = JSON.parse(trimmed.slice(candidateIdx)) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === "object" &&
            Array.isArray((parsed as { data?: { tabs?: unknown[] }; tabs?: unknown[] }).data?.tabs)
          ? (parsed as { data: { tabs: unknown[] } }).data.tabs
          : parsed &&
              typeof parsed === "object" &&
              Array.isArray((parsed as { tabs?: unknown[] }).tabs)
            ? (parsed as { tabs: unknown[] }).tabs
            : null;
      if (list) {
        const tabs: UserChromeTab[] = [];
        list.forEach((item, idx) => {
          if (!item || typeof item !== "object") return;
          const rec = item as Record<string, unknown>;
          const index = typeof rec.index === "number" ? rec.index : idx;
          const title = typeof rec.title === "string" ? rec.title : "";
          const url = typeof rec.url === "string" ? rec.url : "";
          const active = Boolean(rec.active);
          if (title || url) tabs.push({ index, title, url, active });
        });
        if (tabs.length > 0) return tabs;
      }
    } catch {
      // Fall back to line-based parser below.
    }
  }

  // Fallback line parser: `[0] * Title - https://...` or `→ [1] Title (https://...)`
  const tabs: UserChromeTab[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const match = /^(?:([*→>])\s*)?\[(\d+)\]\s*(?:([*→>])\s*)?(.+)$/.exec(clean);
    if (!match) continue;
    const active = Boolean(match[1] || match[3]);
    const index = Number(match[2]);
    const rest = (match[4] ?? "").trim();
    const urlMatch = /(https?:\/\/\S+|chrome:\/\/\S+|about:\S+)\s*$/.exec(rest);
    const url = urlMatch ? urlMatch[1]!.replace(/[)\]]+$/, "") : "";
    const title = urlMatch
      ? rest
          .slice(0, urlMatch.index)
          .replace(/[\s\-–—|(]+$/, "")
          .trim()
      : rest;
    tabs.push({ index, title, url, active });
  }
  return tabs;
}

export function buildUserChromePrefixArgs(options?: UserChromeConnectionOptions): string[] {
  const session = options?.session?.trim() || DEFAULT_USER_CHROME_SESSION;
  const cdp = normalizeUserChromeCdpTarget(options?.cdp);
  if (cdp) {
    return ["--session", session, "--cdp", cdp];
  }
  return ["--session", session, "--auto-connect"];
}

function classifyConnectionError(error: unknown): {
  approvalPending: boolean;
  message: string;
} {
  const raw =
    error instanceof Error
      ? `${error.message} ${(error as { stderr?: string }).stderr ?? ""}`.trim()
      : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes("waiting for remote-debugging approval") || lower.includes("approval")) {
    return {
      approvalPending: true,
      message:
        "Chrome 正在等待你点击“允许远程调试”弹窗授权，请在 Chrome 弹窗中点击「允许」后重试。",
    };
  }
  if (
    lower.includes("enoent") ||
    lower.includes("not found") ||
    lower.includes("command not found")
  ) {
    return {
      approvalPending: false,
      message: "未找到内置 agent-browser 可执行文件，请检查 DesignPod 依赖安装。",
    };
  }
  if (
    lower.includes("econnrefused") ||
    lower.includes("no running chrome") ||
    lower.includes("could not connect") ||
    lower.includes("auto-connect") ||
    lower.includes("auto-launch") ||
    lower.includes("timed out") ||
    lower.includes("timeout")
  ) {
    return {
      approvalPending: false,
      message: "未能连接到你本机的 Chrome/Chromium 浏览器（远程调试未开启或浏览器未启动）。",
    };
  }
  return {
    approvalPending: false,
    message: raw.slice(0, 400) || "连接本机 Chrome 失败。",
  };
}

function extractCommandText(stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        data?: {
          text?: string;
          value?: unknown;
          snapshot?: string;
          url?: string;
          title?: string;
          result?: unknown;
        };
      };
      const d = parsed.data;
      if (d) {
        if (typeof d.snapshot === "string") return d.snapshot;
        if (typeof d.text === "string") return d.text;
        if (typeof d.url === "string") return d.url;
        if (typeof d.title === "string") return d.title;
        if (d.result !== undefined) {
          return typeof d.result === "string" ? d.result : JSON.stringify(d.result);
        }
        if (d.value !== undefined) {
          return typeof d.value === "string" ? d.value : JSON.stringify(d.value);
        }
      }
    } catch {
      // Plain text output.
    }
  }
  return trimmed;
}

export class LoomUserChromeService {
  readonly #exec: UserChromeExecFn;
  readonly #env: NodeJS.ProcessEnv;
  readonly #resolveBin: () => string;
  readonly #directCdp: UserChromeDirectCdp;
  readonly #preferDirectCdp: boolean;

  constructor(deps?: {
    exec?: UserChromeExecFn;
    env?: NodeJS.ProcessEnv;
    resolveBin?: () => string;
    preferDirectCdp?: boolean;
  }) {
    this.#exec = deps?.exec ?? defaultExec;
    this.#env = deps?.env ?? process.env;
    this.#resolveBin = deps?.resolveBin ?? (() => resolveAgentBrowserBin(this.#env));
    this.#directCdp = new UserChromeDirectCdp();
    // When callers inject a custom CLI `exec` stub (e.g. unit tests), honor it unless opted into direct CDP.
    this.#preferDirectCdp = deps?.preferDirectCdp ?? !deps?.exec;
  }

  close(): void {
    this.#directCdp.close();
  }

  async #run(
    subArgs: readonly string[],
    options?: UserChromeConnectionOptions & { timeoutMs?: number },
  ): Promise<string> {
    const bin = this.#resolveBin();
    const prefix = buildUserChromePrefixArgs(options);
    try {
      const res = await this.#exec(bin, [...prefix, ...subArgs], {
        timeoutMs: options?.timeoutMs ?? DEFAULT_CMD_TIMEOUT_MS,
        env: augmentedEnv(this.#env),
      });
      return res.stdout;
    } catch (error) {
      const classified = classifyConnectionError(error);
      throw new Error(
        classified.approvalPending
          ? classified.message
          : `${classified.message}\n${SETUP_GUIDE_ZH}`,
      );
    }
  }

  async #currentPageMeta(
    options?: UserChromeConnectionOptions,
  ): Promise<{ url: string; title: string }> {
    const [urlOut, titleOut] = await Promise.all([
      this.#run(["get", "url"], { ...options, timeoutMs: 10_000 }).catch(() => ""),
      this.#run(["get", "title"], { ...options, timeoutMs: 10_000 }).catch(() => ""),
    ]);
    return {
      url: extractCommandText(urlOut).split(/\r?\n/)[0]?.trim() ?? "",
      title: extractCommandText(titleOut).split(/\r?\n/)[0]?.trim() ?? "",
    };
  }

  async status(
    options?: UserChromeConnectionOptions & { readonly passive?: boolean },
  ): Promise<UserChromeStatus> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    const cdpTarget = normalizedCdp ?? "auto-connect";

    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.probe(normalizedCdp);
      if (direct?.connected) {
        const tabs: UserChromeTab[] = direct.tabs.map((t) => ({
          index: t.index,
          title: t.title,
          url: t.url,
          active: t.active,
        }));
        return {
          connected: true,
          readyToConnect: false,
          approvalPending: false,
          cdpTarget: direct.cdpTarget,
          browserName: direct.browserName,
          transport: "cdp",
          tabs,
          message: `已连接 ${direct.browserName}（共 ${tabs.length} 个标签页）。`,
        };
      }
      if (direct?.readyToConnect) {
        return {
          connected: false,
          readyToConnect: true,
          detectedBrowser: direct.detectedBrowser ?? direct.browserName,
          approvalPending: false,
          cdpTarget: direct.cdpTarget,
          browserName: direct.browserName,
          transport: "cdp",
          tabs: [],
          message: `检测到本机 ${direct.browserName}，点击连接并在 Chrome 弹窗中点「允许」即可。`,
        };
      }
      if (options?.passive) {
        return {
          connected: false,
          readyToConnect: false,
          approvalPending: false,
          cdpTarget,
          tabs: [],
          message: "未检测到已开启远程调试的 Chrome 浏览器。",
          setupGuide: SETUP_GUIDE_ZH,
        };
      }
    }

    const bin = this.#resolveBin();
    const prefix = buildUserChromePrefixArgs(options);
    try {
      const res = await this.#exec(bin, [...prefix, "tab", "list", "--json"], {
        timeoutMs: STATUS_CMD_TIMEOUT_MS,
        env: augmentedEnv(this.#env),
      });
      const tabs = parseAgentBrowserTabsOutput(res.stdout);
      return {
        connected: true,
        readyToConnect: false,
        approvalPending: false,
        cdpTarget,
        transport: "cli",
        tabs,
        message: `已连接到你的本机浏览器（共 ${tabs.length} 个标签页）。`,
      };
    } catch (error) {
      const classified = classifyConnectionError(error);
      return {
        connected: false,
        readyToConnect: false,
        approvalPending: classified.approvalPending,
        cdpTarget,
        tabs: [],
        message: classified.message,
        setupGuide: SETUP_GUIDE_ZH,
      };
    }
  }

  async connect(options?: UserChromeConnectionOptions): Promise<UserChromeStatus> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);

    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.connect(normalizedCdp, 25_000);
      if (direct?.connected) {
        const tabs: UserChromeTab[] = direct.tabs.map((t) => ({
          index: t.index,
          title: t.title,
          url: t.url,
          active: t.active,
        }));
        return {
          connected: true,
          readyToConnect: false,
          approvalPending: false,
          cdpTarget: direct.cdpTarget,
          browserName: direct.browserName,
          transport: "cdp",
          tabs,
          message: `已连接 ${direct.browserName}（共 ${tabs.length} 个标签页）。`,
        };
      }
      if (direct?.approvalPending) {
        return {
          connected: false,
          readyToConnect: true,
          detectedBrowser: direct.detectedBrowser ?? direct.browserName,
          approvalPending: true,
          cdpTarget: direct.cdpTarget,
          browserName: direct.browserName,
          transport: "cdp",
          tabs: [],
          message: "请在 Chrome 弹出的「允许远程调试」窗口中点击「允许」，然后重试连接。",
        };
      }
    }

    return this.status({ ...options, passive: false });
  }

  async listTabs(
    options?: UserChromeConnectionOptions,
  ): Promise<{ tabs: readonly UserChromeTab[] }> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const directTabs = await this.#directCdp.listTabs(normalizedCdp);
      if (directTabs) {
        return {
          tabs: directTabs.map((t) => ({
            index: t.index,
            title: t.title,
            url: t.url,
            active: t.active,
          })),
        };
      }
    }
    const stdout = await this.#run(["tab", "list", "--json"], options);
    return { tabs: parseAgentBrowserTabsOutput(stdout) };
  }

  async switchTab(
    tabIndex: number,
    options?: UserChromeConnectionOptions,
  ): Promise<{ tabIndex: number; url: string; title: string }> {
    if (!Number.isInteger(tabIndex) || tabIndex < 0) {
      throw new Error("tab_index 必须为非负整数");
    }
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const switched = await this.#directCdp.switchTab(tabIndex, normalizedCdp);
      if (switched) return switched;
    }
    await this.#run(["tab", String(tabIndex)], options);
    const meta = await this.#currentPageMeta(options);
    return { tabIndex, ...meta };
  }

  async closeTab(
    tabIndex: number,
    options?: UserChromeConnectionOptions,
  ): Promise<{ closedTabIndex: number; tabs: readonly UserChromeTab[] }> {
    if (!Number.isInteger(tabIndex) || tabIndex < 0) {
      throw new Error("tab_index 必须为非负整数");
    }
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const closed = await this.#directCdp.closeTab(tabIndex, normalizedCdp);
      if (closed) {
        return {
          closedTabIndex: closed.closedTabIndex,
          tabs: closed.tabs.map((t) => ({
            index: t.index,
            title: t.title,
            url: t.url,
            active: t.active,
          })),
        };
      }
    }
    await this.#run(["tab", "close", String(tabIndex)], options);
    const { tabs } = await this.listTabs(options);
    return { closedTabIndex: tabIndex, tabs };
  }

  async open(
    url: string,
    options?: UserChromeConnectionOptions & { newTab?: boolean },
  ): Promise<{ url: string; title: string; newTab: boolean }> {
    const safeUrl = normalizeSafeWebUrl(url);
    const newTab = options?.newTab !== false;
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const opened = await this.#directCdp.open(safeUrl, { newTab, cdp: normalizedCdp });
      if (opened) return opened;
    }
    if (newTab) {
      await this.#run(["tab", "new", safeUrl], options);
    } else {
      await this.#run(["open", safeUrl], options);
    }
    const meta = await this.#currentPageMeta(options);
    return { url: meta.url || safeUrl, title: meta.title, newTab };
  }

  async snapshot(
    options?: UserChromeConnectionOptions & { interactive?: boolean; annotate?: boolean },
  ): Promise<{
    url: string;
    title: string;
    snapshot: string;
    truncated: boolean;
    designSnapshot?: BrowserDesignSnapshot;
    screenshot?: { bytes: Buffer; mimeType: "image/png" };
  }> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.snapshot({ cdp: normalizedCdp });
      if (direct) {
        const truncated = direct.snapshot.length > MAX_SNAPSHOT_CHARS;
        const snapshot = truncated
          ? `${direct.snapshot.slice(0, MAX_SNAPSHOT_CHARS)}\n…[truncated]`
          : direct.snapshot;
        let screenshot: { bytes: Buffer; mimeType: "image/png" } | undefined;
        if (options?.annotate) {
          const cap = await this.screenshot({ ...options, annotate: false });
          screenshot = { bytes: cap.bytes, mimeType: cap.mimeType };
        }
        return {
          url: direct.url,
          title: direct.title,
          snapshot,
          truncated,
          designSnapshot: direct.designSnapshot,
          ...(screenshot ? { screenshot } : {}),
        };
      }
    }

    const interactive = options?.interactive !== false;
    const raw = await this.#run(interactive ? ["snapshot", "-i"] : ["snapshot"], options);
    const text = extractCommandText(raw);
    const truncated = text.length > MAX_SNAPSHOT_CHARS;
    const snapshot = truncated ? `${text.slice(0, MAX_SNAPSHOT_CHARS)}\n…[truncated]` : text;
    const meta = await this.#currentPageMeta(options);
    let screenshot: { bytes: Buffer; mimeType: "image/png" } | undefined;
    if (options?.annotate) {
      const cap = await this.screenshot({ ...options, annotate: true });
      screenshot = { bytes: cap.bytes, mimeType: cap.mimeType };
    }
    return { ...meta, snapshot, truncated, ...(screenshot ? { screenshot } : {}) };
  }

  async act(
    actions: readonly UserChromeActionInput[],
    options?: UserChromeConnectionOptions & { snapshotAfter?: boolean },
  ): Promise<{
    completed: number;
    total?: number;
    failedStepIndex?: number;
    error?: string;
    url: string;
    title: string;
    snapshot?: string;
  }> {
    if (!actions.length) throw new Error("至少需要提供 1 个操作");
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.act(actions, {
        cdp: normalizedCdp,
        snapshotAfter: options?.snapshotAfter !== false,
      });
      if (direct) {
        return {
          completed: direct.completed,
          total: direct.total,
          ...(direct.failedStepIndex !== undefined
            ? { failedStepIndex: direct.failedStepIndex }
            : {}),
          ...(direct.error ? { error: direct.error } : {}),
          url: direct.url,
          title: direct.title,
          ...(direct.snapshot ? { snapshot: direct.snapshot } : {}),
        };
      }
    }

    let completed = 0;
    for (const item of actions.slice(0, 20)) {
      const target = item.target ? normalizeSelectorRef(item.target) : "";
      switch (item.action) {
        case "click":
          if (!target) throw new Error("click 需要提供 target（如 @e1 或 CSS 选择器）");
          await this.#run(["click", target], options);
          break;
        case "dblclick":
          if (!target) throw new Error("dblclick 需要提供 target");
          await this.#run(["dblclick", target], options);
          break;
        case "hover":
          if (!target) throw new Error("hover 需要提供 target");
          await this.#run(["hover", target], options);
          break;
        case "fill":
          if (!target) throw new Error("fill 需要提供 target");
          await this.#run(["fill", target, item.text ?? item.value ?? ""], options);
          break;
        case "type":
          if (target) {
            await this.#run(["type", target, item.text ?? item.value ?? ""], options);
          } else {
            await this.#run(["keyboard", "inserttext", item.text ?? item.value ?? ""], options);
          }
          break;
        case "select":
          if (!target) throw new Error("select 需要提供 target");
          await this.#run(["select", target, item.value ?? item.text ?? ""], options);
          break;
        case "press":
          await this.#run(["press", item.key?.trim() || "Enter"], options);
          break;
        case "scroll": {
          const dir = item.direction ?? "down";
          const amount =
            typeof item.amount === "number" && Number.isFinite(item.amount)
              ? Math.max(50, Math.min(5000, Math.round(item.amount)))
              : 600;
          await this.#run(["scroll", dir, String(amount)], options);
          break;
        }
        case "back":
          await this.#run(["back"], options);
          break;
        case "forward":
          await this.#run(["forward"], options);
          break;
        case "reload":
          await this.#run(["reload"], options);
          break;
        case "wait":
          if (target) {
            await this.#run(["wait", target], options);
          } else {
            const ms =
              typeof item.ms === "number" && Number.isFinite(item.ms)
                ? Math.max(100, Math.min(15_000, Math.round(item.ms)))
                : 1_000;
            await this.#run(["wait", String(ms)], options);
          }
          break;
        default:
          throw new Error(`不支持的浏览器操作：${String((item as { action?: unknown }).action)}`);
      }
      completed += 1;
    }
    if (options?.snapshotAfter !== false) {
      const snap = await this.snapshot({ ...options, interactive: true });
      return { completed, url: snap.url, title: snap.title, snapshot: snap.snapshot };
    }
    const meta = await this.#currentPageMeta(options);
    return { completed, ...meta };
  }

  async readText(
    options?: UserChromeConnectionOptions,
  ): Promise<{ url: string; title: string; text: string; truncated: boolean }> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.readText(normalizedCdp);
      if (direct) {
        const truncated = direct.text.length > MAX_TEXT_CHARS;
        return {
          url: direct.url,
          title: direct.title,
          text: truncated ? `${direct.text.slice(0, MAX_TEXT_CHARS)}\n…[truncated]` : direct.text,
          truncated,
        };
      }
    }
    let raw = "";
    try {
      raw = await this.#run(["read"], options);
    } catch {
      raw = await this.#run(["get", "text", "body"], options);
    }
    const text = extractCommandText(raw);
    const truncated = text.length > MAX_TEXT_CHARS;
    const meta = await this.#currentPageMeta(options);
    return {
      ...meta,
      text: truncated ? `${text.slice(0, MAX_TEXT_CHARS)}\n…[truncated]` : text,
      truncated,
    };
  }

  async screenshot(
    options?: UserChromeConnectionOptions & {
      annotate?: boolean;
      fullPage?: boolean;
      target?: string;
      padding?: number;
    },
  ): Promise<{ url: string; title: string; bytes: Buffer; mimeType: "image/png" }> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp && !options?.annotate) {
      const direct = await this.#directCdp.screenshot({
        cdp: normalizedCdp,
        ...(options?.fullPage !== undefined ? { fullPage: options.fullPage } : {}),
        ...(options?.target ? { target: options.target } : {}),
        ...(options?.padding !== undefined ? { padding: options.padding } : {}),
      });
      if (direct) return direct;
    }

    const tempDir = await mkdtemp(path.join(os.tmpdir(), "loom-user-chrome-shot-"));
    const outFile = path.join(tempDir, "capture.png");
    try {
      const args = [
        "screenshot",
        ...(options?.annotate ? ["--annotate"] : []),
        ...(options?.fullPage ? ["--full"] : []),
        outFile,
      ];
      await this.#run(args, options);
      const bytes = await readFile(outFile);
      const meta = await this.#currentPageMeta(options);
      return { ...meta, bytes, mimeType: "image/png" };
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async extractDesign(options?: UserChromeConnectionOptions & { isZh?: boolean }): Promise<{
    readonly extracted: BrowserExtractedPageData;
    readonly designSnapshot: BrowserDesignSnapshot;
  }> {
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.extractDesign({
        cdp: normalizedCdp,
        isZh: options?.isZh,
      });
      if (direct) return direct;
    }
    throw new Error(
      `提取页面设计规范需要直接 CDP 连接。请开启浏览器远程调试后重试。\n${SETUP_GUIDE_ZH}`,
    );
  }

  async evalJs(
    expression: string,
    options?: UserChromeConnectionOptions,
  ): Promise<{ url: string; title: string; result: string }> {
    const expr = expression.trim();
    if (!expr) throw new Error("expression 不能为空");
    const normalizedCdp = normalizeUserChromeCdpTarget(options?.cdp);
    if (this.#preferDirectCdp) {
      const direct = await this.#directCdp.evalJs(expr, normalizedCdp);
      if (direct) return direct;
    }
    const raw = await this.#run(["eval", expr], options);
    const meta = await this.#currentPageMeta(options);
    return { ...meta, result: extractCommandText(raw) };
  }
}

let sharedUserChromeService: LoomUserChromeService | undefined;

export function getSharedUserChromeService(): LoomUserChromeService {
  sharedUserChromeService ??= new LoomUserChromeService();
  return sharedUserChromeService;
}
