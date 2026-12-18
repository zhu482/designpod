import os from "node:os";
import path from "node:path";
import type {
  BrowserBatchStep,
  BrowserDesignSnapshot,
  BrowserExtractedPageData,
} from "@designpod/canvas-contracts/browser-protocol";
import { CdpClient, listCdpTargets, readDevToolsActivePort } from "./cdp-client.js";
import { CdpSessionDriver } from "./cdp-session-driver.js";
import { formatDesignSnapshotForLlm } from "./desktop-native-target.js";

export interface DirectCdpTabTarget {
  readonly index: number;
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly active: boolean;
  readonly webSocketDebuggerUrl?: string;
}

export interface DirectCdpEndpointInfo {
  readonly connected: boolean;
  readonly readyToConnect?: boolean;
  readonly detectedBrowser?: string;
  readonly approvalPending?: boolean;
  readonly cdpTarget: string;
  readonly httpBase?: string;
  readonly browserWsUrl?: string;
  readonly browserName: string;
  readonly tabs: readonly DirectCdpTabTarget[];
}

export interface DirectCdpActionInput {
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

interface DiscoveredCandidate {
  readonly wsUrl?: string;
  readonly httpBase?: string;
  readonly browserName: string;
  readonly source: "devtools-active-port" | "http-port" | "explicit";
}

interface ActiveTabSession {
  readonly tab: DirectCdpTabTarget;
  readonly client: CdpClient;
  readonly cdpSessionId?: string;
  readonly driver: CdpSessionDriver;
}

function candidateBrowserProfileDirs(): Array<{ readonly name: string; readonly dir: string }> {
  const home = os.homedir();
  if (process.platform === "darwin") {
    const appSupport = path.join(home, "Library", "Application Support");
    return [
      { name: "Google Chrome", dir: path.join(appSupport, "Google", "Chrome") },
      { name: "Google Chrome Canary", dir: path.join(appSupport, "Google", "Chrome Canary") },
      { name: "Arc", dir: path.join(appSupport, "Arc", "User Data") },
      { name: "Microsoft Edge", dir: path.join(appSupport, "Microsoft Edge") },
      { name: "Brave", dir: path.join(appSupport, "BraveSoftware", "Brave-Browser") },
      { name: "Chromium", dir: path.join(appSupport, "Chromium") },
    ];
  }
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return [
      { name: "Google Chrome", dir: path.join(localAppData, "Google", "Chrome", "User Data") },
      { name: "Microsoft Edge", dir: path.join(localAppData, "Microsoft", "Edge", "User Data") },
      {
        name: "Brave",
        dir: path.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data"),
      },
      { name: "Chromium", dir: path.join(localAppData, "Chromium", "User Data") },
    ];
  }
  const configDir = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return [
    { name: "Google Chrome", dir: path.join(configDir, "google-chrome") },
    { name: "Chromium", dir: path.join(configDir, "chromium") },
    { name: "Brave", dir: path.join(configDir, "BraveSoftware", "Brave-Browser") },
    { name: "Microsoft Edge", dir: path.join(configDir, "microsoft-edge") },
  ];
}

function isInspectablePageTarget(target: { readonly type: string; readonly url: string }): boolean {
  if (target.type !== "page") return false;
  const u = target.url.toLowerCase();
  return !u.startsWith("devtools://") && !u.startsWith("chrome-extension://");
}

function normalizeHttpBase(cdp: string): string | null {
  const trimmed = cdp.trim();
  if (/^\d{2,5}$/.test(trimmed)) return `http://127.0.0.1:${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/+$/, "");
  return null;
}

async function fetchVersionInfo(
  httpBase: string,
  timeoutMs: number,
): Promise<{ browserName?: string; browserWsUrl?: string } | null> {
  try {
    const res = await fetch(`${httpBase}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      ...(typeof data.Browser === "string" && data.Browser.trim()
        ? { browserName: data.Browser.trim() }
        : {}),
      ...(typeof data.webSocketDebuggerUrl === "string" && data.webSocketDebuggerUrl
        ? { browserWsUrl: data.webSocketDebuggerUrl }
        : {}),
    };
  } catch {
    return null;
  }
}

async function probeHttpEndpoint(
  httpBase: string,
  fallbackName: string,
  timeoutMs: number,
  activeTargetId?: string,
): Promise<DirectCdpEndpointInfo | null> {
  try {
    const [version, rawTargets] = await Promise.all([
      fetchVersionInfo(httpBase, timeoutMs),
      listCdpTargets(httpBase, timeoutMs),
    ]);
    const pageTargets = rawTargets.filter(isInspectablePageTarget);
    const hasActive = Boolean(activeTargetId && pageTargets.some((t) => t.id === activeTargetId));
    const tabs: DirectCdpTabTarget[] = pageTargets.map((t, idx) => ({
      index: idx,
      id: t.id,
      title: t.title || t.url,
      url: t.url,
      active: hasActive ? t.id === activeTargetId : idx === 0,
      ...(t.webSocketDebuggerUrl ? { webSocketDebuggerUrl: t.webSocketDebuggerUrl } : {}),
    }));
    return {
      connected: true,
      cdpTarget: httpBase,
      httpBase,
      ...(version?.browserWsUrl ? { browserWsUrl: version.browserWsUrl } : {}),
      browserName: version?.browserName ?? fallbackName,
      tabs,
    };
  } catch {
    return null;
  }
}

async function discoverCandidate(normalizedCdp?: string): Promise<DiscoveredCandidate | null> {
  if (normalizedCdp) {
    if (/^wss?:\/\//i.test(normalizedCdp)) {
      return { wsUrl: normalizedCdp, browserName: "Google Chrome", source: "explicit" };
    }
    const httpBase = normalizeHttpBase(normalizedCdp);
    if (httpBase) {
      const version = await fetchVersionInfo(httpBase, 1_500);
      return {
        httpBase,
        ...(version?.browserWsUrl ? { wsUrl: version.browserWsUrl } : {}),
        browserName: version?.browserName ?? "Google Chrome",
        source: "explicit",
      };
    }
    return null;
  }

  // Keep unit tests isolated from whatever Chrome happens to be running on the developer's machine.
  if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") {
    return null;
  }

  // 1. Zero-port auto-discovery: Chrome 136+ / Edge / Arc / Brave `DevToolsActivePort`
  for (const entry of candidateBrowserProfileDirs()) {
    const wsUrl = await readDevToolsActivePort(entry.dir);
    if (wsUrl) {
      return {
        wsUrl,
        browserName: entry.name,
        source: "devtools-active-port",
      };
    }
  }

  // 2. Fallback: local loopback port 9222 if user launched Chromium with remote debugging
  const fallbackVersion = await fetchVersionInfo("http://127.0.0.1:9222", 500);
  if (fallbackVersion) {
    return {
      httpBase: "http://127.0.0.1:9222",
      ...(fallbackVersion.browserWsUrl ? { wsUrl: fallbackVersion.browserWsUrl } : {}),
      browserName: fallbackVersion.browserName ?? "Google Chrome",
      source: "http-port",
    };
  }

  return null;
}

/**
 * Persistent direct CDP manager for the user's own Chrome / Edge / Arc / Brave browser.
 * Supports Chrome 136+ zero-port `DevToolsActivePort` browser-level WebSockets (automatically
 * triggering Chrome's native "Allow remote debugging?" dialog) AND legacy HTTP CDP ports.
 */
export class UserChromeDirectCdp {
  #activeTargetId: string | undefined;
  #browserClient: CdpClient | null = null;
  #browserWsUrl = "";
  #browserName = "Google Chrome";
  #browserHttpBase: string | undefined;

  #attachedTargetId = "";
  #attachedSessionId: string | undefined;
  #driver: CdpSessionDriver | null = null;

  close(): void {
    this.#resetPageSession();
    if (this.#browserClient) {
      try {
        this.#browserClient.close();
      } catch {
        // Ignore already-closed client
      }
      this.#browserClient = null;
      this.#browserWsUrl = "";
      this.#browserHttpBase = undefined;
    }
  }

  #resetPageSession(): void {
    this.#attachedTargetId = "";
    this.#attachedSessionId = undefined;
    this.#driver = null;
  }

  async #listTargetsViaBrowserWs(client: CdpClient): Promise<DirectCdpTabTarget[]> {
    const res = await client.send<{
      targetInfos?: Array<{ targetId?: string; type?: string; title?: string; url?: string }>;
    }>("Target.getTargets", {}, { timeoutMs: 25_000 });
    const infos = Array.isArray(res.targetInfos) ? res.targetInfos : [];
    const pages = infos.filter(
      (t): t is { targetId: string; type: string; title?: string; url: string } =>
        typeof t.targetId === "string" &&
        typeof t.type === "string" &&
        typeof t.url === "string" &&
        isInspectablePageTarget({ type: t.type, url: t.url }),
    );
    const hasActive = Boolean(
      this.#activeTargetId && pages.some((p) => p.targetId === this.#activeTargetId),
    );
    return pages.map((p, idx) => ({
      index: idx,
      id: p.targetId,
      title: p.title || p.url,
      url: p.url,
      active: hasActive ? p.targetId === this.#activeTargetId : idx === 0,
    }));
  }

  /**
   * Passive status check: NEVER unexpectedly pops Chrome's "Allow remote debugging?" dialog.
   * Reports `readyToConnect: true` when Chrome's `DevToolsActivePort` is present on disk so UI
   * can prompt the user to click Connect once.
   */
  async probe(normalizedCdp?: string): Promise<DirectCdpEndpointInfo | null> {
    if (this.#browserClient && !this.#browserClient.closed) {
      try {
        const tabs = await this.#listTargetsViaBrowserWs(this.#browserClient);
        return {
          connected: true,
          cdpTarget: this.#browserHttpBase ?? this.#browserWsUrl,
          ...(this.#browserHttpBase ? { httpBase: this.#browserHttpBase } : {}),
          browserWsUrl: this.#browserWsUrl,
          browserName: this.#browserName,
          tabs,
        };
      } catch {
        this.close();
      }
    }

    const candidate = await discoverCandidate(normalizedCdp);
    if (!candidate) return null;

    if (candidate.httpBase) {
      const httpInfo = await probeHttpEndpoint(
        candidate.httpBase,
        candidate.browserName,
        1_500,
        this.#activeTargetId,
      );
      if (httpInfo) return httpInfo;
    }

    if (candidate.wsUrl && candidate.source === "devtools-active-port") {
      return {
        connected: false,
        readyToConnect: true,
        detectedBrowser: candidate.browserName,
        cdpTarget: candidate.wsUrl,
        browserWsUrl: candidate.wsUrl,
        browserName: candidate.browserName,
        tabs: [],
      };
    }

    return null;
  }

  /**
   * Actively initiates the browser-level WebSocket connection, triggering Chrome's native
   * "Allow remote debugging?" dialog when connecting via `DevToolsActivePort`.
   */
  async connect(normalizedCdp?: string, timeoutMs = 25_000): Promise<DirectCdpEndpointInfo | null> {
    if (this.#browserClient && !this.#browserClient.closed) {
      const current = await this.probe(normalizedCdp);
      if (current?.connected) return current;
    }

    const candidate = await discoverCandidate(normalizedCdp);
    if (!candidate) return null;

    if (!candidate.wsUrl && candidate.httpBase) {
      return probeHttpEndpoint(
        candidate.httpBase,
        candidate.browserName,
        2_500,
        this.#activeTargetId,
      );
    }
    if (!candidate.wsUrl) return null;

    this.close();
    try {
      const client = await CdpClient.connect(candidate.wsUrl, { timeoutMs });
      const [versionRes, tabs] = await Promise.all([
        client
          .send<{ product?: string }>("Browser.getVersion", {}, { timeoutMs })
          .catch(() => ({ product: undefined })),
        this.#listTargetsViaBrowserWs(client),
      ]);
      this.#browserClient = client;
      this.#browserWsUrl = candidate.wsUrl;
      this.#browserHttpBase = candidate.httpBase;
      this.#browserName = versionRes.product?.trim() || candidate.browserName;
      return {
        connected: true,
        cdpTarget: candidate.httpBase ?? candidate.wsUrl,
        ...(candidate.httpBase ? { httpBase: candidate.httpBase } : {}),
        browserWsUrl: candidate.wsUrl,
        browserName: this.#browserName,
        tabs,
      };
    } catch (err) {
      this.close();
      const raw = err instanceof Error ? err.message : String(err);
      const lower = raw.toLowerCase();
      if (
        candidate.source === "devtools-active-port" &&
        (lower.includes("timed out") || lower.includes("closed") || lower.includes("error"))
      ) {
        return {
          connected: false,
          readyToConnect: true,
          approvalPending: true,
          detectedBrowser: candidate.browserName,
          cdpTarget: candidate.wsUrl,
          browserWsUrl: candidate.wsUrl,
          browserName: candidate.browserName,
          tabs: [],
        };
      }
      throw err;
    }
  }

  async #ensureBrowserClient(normalizedCdp?: string): Promise<CdpClient | null> {
    if (this.#browserClient && !this.#browserClient.closed) {
      return this.#browserClient;
    }
    const connected = await this.connect(normalizedCdp, 25_000);
    if (!connected?.connected) {
      if (connected?.approvalPending) {
        throw new Error(
          "Chrome 正在等待你点击“允许远程调试”弹窗授权，请在 Chrome 弹窗中点击「允许」后重试。",
        );
      }
      return null;
    }
    return this.#browserClient;
  }

  async #attachActiveTab(normalizedCdp?: string): Promise<ActiveTabSession> {
    const client = await this.#ensureBrowserClient(normalizedCdp);
    if (!client) {
      throw new Error("DIRECT_CDP_UNAVAILABLE");
    }

    let tabs = await this.#listTargetsViaBrowserWs(client);
    let tab =
      tabs.find((t) => t.id === this.#activeTargetId) ?? tabs.find((t) => t.active) ?? tabs[0];

    if (!tab) {
      const created = await client.send<{ targetId?: string }>("Target.createTarget", {
        url: "about:blank",
      });
      if (!created.targetId) throw new Error("DIRECT_CDP_NO_PAGE_TARGET");
      this.#activeTargetId = created.targetId;
      tabs = await this.#listTargetsViaBrowserWs(client);
      tab = tabs.find((t) => t.id === created.targetId) ?? tabs[0];
    }
    if (!tab) throw new Error("DIRECT_CDP_NO_PAGE_TARGET");

    this.#activeTargetId = tab.id;
    if (this.#attachedTargetId === tab.id && this.#attachedSessionId && this.#driver) {
      return { tab, client, cdpSessionId: this.#attachedSessionId, driver: this.#driver };
    }

    this.#resetPageSession();
    const attached = await client.send<{ sessionId?: string }>("Target.attachToTarget", {
      targetId: tab.id,
      flatten: true,
    });
    if (!attached.sessionId) {
      throw new Error(`Failed to attach to browser tab ${tab.id}`);
    }
    const driver = new CdpSessionDriver(client, {
      kind: "user-chrome",
      sessionId: `user-chrome-${tab.id}`,
      cdpSessionId: attached.sessionId,
      ownClient: false,
    });
    await driver.ensureDomains();
    this.#attachedTargetId = tab.id;
    this.#attachedSessionId = attached.sessionId;
    this.#driver = driver;
    return { tab, client, cdpSessionId: attached.sessionId, driver };
  }

  async listTabs(normalizedCdp?: string): Promise<readonly DirectCdpTabTarget[] | null> {
    const client = await this.#ensureBrowserClient(normalizedCdp);
    if (client) {
      return this.#listTargetsViaBrowserWs(client);
    }
    const probed = await this.probe(normalizedCdp);
    return probed?.connected ? probed.tabs : null;
  }

  async switchTab(
    tabIndex: number,
    normalizedCdp?: string,
  ): Promise<{ tabIndex: number; url: string; title: string } | null> {
    const client = await this.#ensureBrowserClient(normalizedCdp);
    if (client) {
      const tabs = await this.#listTargetsViaBrowserWs(client);
      const tab = tabs[tabIndex];
      if (!tab) {
        throw new Error(`标签页索引 ${tabIndex} 超出范围（当前共 ${tabs.length} 个标签页）`);
      }
      await client.send("Target.activateTarget", { targetId: tab.id }).catch(() => undefined);
      this.#activeTargetId = tab.id;
      this.#resetPageSession();
      return { tabIndex, url: tab.url, title: tab.title };
    }
    const probed = await this.probe(normalizedCdp);
    if (!probed?.connected) return null;
    const tab = probed.tabs[tabIndex];
    if (!tab) {
      throw new Error(`标签页索引 ${tabIndex} 超出范围（当前共 ${probed.tabs.length} 个标签页）`);
    }
    if (probed.httpBase) {
      await fetch(`${probed.httpBase}/json/activate/${encodeURIComponent(tab.id)}`, {
        signal: AbortSignal.timeout(3_000),
      }).catch(() => undefined);
    }
    this.#activeTargetId = tab.id;
    this.#resetPageSession();
    return { tabIndex, url: tab.url, title: tab.title };
  }

  async closeTab(
    tabIndex: number,
    normalizedCdp?: string,
  ): Promise<{ closedTabIndex: number; tabs: readonly DirectCdpTabTarget[] } | null> {
    const client = await this.#ensureBrowserClient(normalizedCdp);
    if (!client) return null;
    const tabs = await this.#listTargetsViaBrowserWs(client);
    const tab = tabs[tabIndex];
    if (!tab) {
      throw new Error(`标签页索引 ${tabIndex} 超出范围（当前共 ${tabs.length} 个标签页）`);
    }
    if (this.#activeTargetId === tab.id) {
      this.#activeTargetId = undefined;
      this.#resetPageSession();
    }
    await client.send("Target.closeTarget", { targetId: tab.id });
    const nextTabs = await this.#listTargetsViaBrowserWs(client);
    return { closedTabIndex: tabIndex, tabs: nextTabs };
  }

  async open(
    url: string,
    options: { readonly newTab: boolean; readonly cdp?: string },
  ): Promise<{ url: string; title: string; newTab: boolean } | null> {
    const client = await this.#ensureBrowserClient(options.cdp);
    if (!client) return null;
    if (options.newTab) {
      const created = await client.send<{ targetId?: string }>("Target.createTarget", {
        url: "about:blank",
      });
      if (created.targetId) {
        await client
          .send("Target.activateTarget", { targetId: created.targetId })
          .catch(() => undefined);
        this.#activeTargetId = created.targetId;
        this.#resetPageSession();
      }
    }
    const { driver } = await this.#attachActiveTab(options.cdp);
    const loaded = await driver.navigate(url, { timeoutMs: 20_000 });
    return { url: loaded.url || url, title: loaded.title, newTab: options.newTab };
  }

  async snapshot(options: { readonly cdp?: string; readonly maxElements?: number }): Promise<{
    url: string;
    title: string;
    snapshot: string;
    refs: Record<string, { name?: string; role?: string }>;
    designSnapshot: BrowserDesignSnapshot;
  } | null> {
    let conn: ActiveTabSession;
    try {
      conn = await this.#attachActiveTab(options.cdp);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("DIRECT_CDP_")) return null;
      throw err;
    }
    const snap = await conn.driver.snapshot({ maxElements: options.maxElements ?? 120 });
    const formatted = formatDesignSnapshotForLlm(snap);
    return {
      url: snap.url || conn.tab.url,
      title: snap.title || conn.tab.title,
      snapshot: formatted.text,
      refs: formatted.refs,
      designSnapshot: snap,
    };
  }

  async act(
    actions: readonly DirectCdpActionInput[],
    options: { readonly cdp?: string; readonly snapshotAfter: boolean },
  ): Promise<{
    completed: number;
    total: number;
    failedStepIndex?: number;
    error?: string;
    url: string;
    title: string;
    snapshot?: string;
    designSnapshot?: BrowserDesignSnapshot;
  } | null> {
    let conn: ActiveTabSession;
    try {
      conn = await this.#attachActiveTab(options.cdp);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("DIRECT_CDP_")) return null;
      throw err;
    }

    const clamped = actions.slice(0, 20);
    let completed = 0;
    let failedStepIndex: number | undefined;
    let errorMessage: string | undefined;
    let lastUrl = conn.tab.url;
    let lastTitle = conn.tab.title;
    let lastDesignSnap: BrowserDesignSnapshot | undefined;

    let idx = 0;
    while (idx < clamped.length) {
      const item = clamped[idx]!;
      if (item.action === "back" || item.action === "forward" || item.action === "reload") {
        try {
          if (item.action === "back") await conn.driver.back();
          else if (item.action === "forward") await conn.driver.forward();
          else await conn.driver.reload();
          completed += 1;
        } catch (err) {
          failedStepIndex = idx;
          errorMessage = err instanceof Error ? err.message : String(err);
          break;
        }
        idx += 1;
        continue;
      }

      const chunkStart = idx;
      const batchSteps: BrowserBatchStep[] = [];
      while (idx < clamped.length) {
        const cur = clamped[idx]!;
        if (cur.action === "back" || cur.action === "forward" || cur.action === "reload") break;
        if (cur.action === "click" || cur.action === "dblclick") {
          if (!cur.target?.trim()) throw new Error(`${cur.action} 需要提供 target`);
          batchSteps.push({ action: "click", target: cur.target.trim() });
          if (cur.action === "dblclick") {
            batchSteps.push({ action: "click", target: cur.target.trim() });
          }
        } else if (cur.action === "hover") {
          if (!cur.target?.trim()) throw new Error("hover 需要提供 target");
          batchSteps.push({ action: "hover", target: cur.target.trim() });
        } else if (cur.action === "fill" || cur.action === "type") {
          if (!cur.target?.trim()) throw new Error(`${cur.action} 需要提供 target`);
          batchSteps.push({
            action: "fill",
            target: cur.target.trim(),
            value: cur.text ?? cur.value ?? "",
            clear: cur.action === "fill",
          });
        } else if (cur.action === "select") {
          if (!cur.target?.trim()) throw new Error("select 需要提供 target");
          batchSteps.push({
            action: "select",
            target: cur.target.trim(),
            value: cur.value ?? cur.text ?? "",
          });
        } else if (cur.action === "press") {
          batchSteps.push({
            action: "press",
            key: cur.key?.trim() || "Enter",
            ...(cur.target?.trim() ? { target: cur.target.trim() } : {}),
          });
        } else if (cur.action === "scroll") {
          batchSteps.push({
            action: "scroll",
            direction: cur.direction ?? "down",
            amount: cur.amount ?? 600,
            ...(cur.target?.trim() ? { target: cur.target.trim() } : {}),
          });
        } else if (cur.action === "wait") {
          batchSteps.push({ action: "wait", ms: cur.ms ?? 800 });
        }
        idx += 1;
      }

      const isLastChunk = idx >= clamped.length;
      const res = await conn.driver.act(batchSteps, {
        includeSnapshot: options.snapshotAfter && isLastChunk,
        returnErrorReport: true,
      });
      completed += res.completed;
      lastUrl = res.url || lastUrl;
      lastTitle = res.title || lastTitle;
      if (res.snapshot) lastDesignSnap = res.snapshot;
      if (res.failedStepIndex !== undefined) {
        failedStepIndex = chunkStart + res.failedStepIndex;
        errorMessage = res.error;
        break;
      }
    }

    if (options.snapshotAfter && !lastDesignSnap) {
      try {
        const freshSnap = await conn.driver.snapshot({ maxElements: 120 });
        lastDesignSnap = freshSnap;
        lastUrl = freshSnap.url || lastUrl;
        lastTitle = freshSnap.title || lastTitle;
      } catch {
        // Best-effort post-act snapshot
      }
    }

    const formatted = lastDesignSnap ? formatDesignSnapshotForLlm(lastDesignSnap) : null;
    return {
      completed,
      total: clamped.length,
      ...(failedStepIndex !== undefined ? { failedStepIndex } : {}),
      ...(errorMessage ? { error: errorMessage } : {}),
      url: lastUrl,
      title: lastTitle,
      ...(formatted ? { snapshot: formatted.text } : {}),
      ...(lastDesignSnap ? { designSnapshot: lastDesignSnap } : {}),
    };
  }

  async screenshot(options: {
    readonly cdp?: string;
    readonly fullPage?: boolean;
    readonly target?: string;
    readonly padding?: number;
  }): Promise<{ url: string; title: string; bytes: Buffer; mimeType: "image/png" } | null> {
    let conn: ActiveTabSession;
    try {
      conn = await this.#attachActiveTab(options.cdp);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("DIRECT_CDP_")) return null;
      throw err;
    }
    const shot = await conn.driver.capture({
      ...(options.fullPage !== undefined ? { fullPage: options.fullPage } : {}),
      ...(options.target ? { target: options.target } : {}),
      ...(options.padding !== undefined ? { padding: options.padding } : {}),
      format: "png",
    });
    return {
      url: shot.url || conn.tab.url,
      title: shot.title || conn.tab.title,
      bytes: Buffer.from(shot.base64, "base64"),
      mimeType: "image/png",
    };
  }

  async extractDesign(options: { readonly cdp?: string; readonly isZh?: boolean }): Promise<{
    readonly extracted: BrowserExtractedPageData;
    readonly designSnapshot: BrowserDesignSnapshot;
  } | null> {
    let conn: ActiveTabSession;
    try {
      conn = await this.#attachActiveTab(options.cdp);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("DIRECT_CDP_")) return null;
      throw err;
    }
    const [extracted, designSnapshot] = await Promise.all([
      conn.driver.extractPage({ isZh: Boolean(options.isZh) }),
      conn.driver.snapshot({ maxElements: 120 }),
    ]);
    return { extracted, designSnapshot };
  }

  async readText(
    normalizedCdp?: string,
  ): Promise<{ url: string; title: string; text: string } | null> {
    let conn: ActiveTabSession;
    try {
      conn = await this.#attachActiveTab(normalizedCdp);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("DIRECT_CDP_")) return null;
      throw err;
    }
    const res = await conn.client.send<{
      result?: { value?: { url?: string; title?: string; text?: string } };
    }>(
      "Runtime.evaluate",
      {
        expression: `(() => {
        const root = document.querySelector("main, article, [role='main']") || document.body;
        const text = (root?.innerText || document.body?.innerText || "").replace(/\\n{3,}/g, "\\n\\n").trim();
        return { url: location.href, title: document.title || "", text };
      })()`,
        returnByValue: true,
      },
      { sessionId: conn.cdpSessionId },
    );
    const val = res.result?.value;
    return {
      url: val?.url || conn.tab.url,
      title: val?.title || conn.tab.title,
      text: val?.text || "",
    };
  }

  async evalJs(
    expression: string,
    normalizedCdp?: string,
  ): Promise<{ url: string; title: string; result: string } | null> {
    let conn: ActiveTabSession;
    try {
      conn = await this.#attachActiveTab(normalizedCdp);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("DIRECT_CDP_")) return null;
      throw err;
    }
    const res = await conn.client.send<{
      result?: { value?: unknown; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      { sessionId: conn.cdpSessionId },
    );
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "JavaScript evaluation failed",
      );
    }
    const val = res.result?.value;
    const result =
      typeof val === "string"
        ? val
        : val === undefined
          ? (res.result?.description ?? "undefined")
          : JSON.stringify(val);
    const meta = await conn.client.send<{
      result?: { value?: { url?: string; title?: string } };
    }>(
      "Runtime.evaluate",
      {
        expression: "({ url: location.href, title: document.title || '' })",
        returnByValue: true,
      },
      { sessionId: conn.cdpSessionId },
    );
    return {
      url: meta.result?.value?.url || conn.tab.url,
      title: meta.result?.value?.title || conn.tab.title,
      result,
    };
  }
}
