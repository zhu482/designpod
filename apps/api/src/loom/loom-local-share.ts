import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname } from "node:path";

export type LocalShareMode = "lan" | "tunnel";
export type LocalShareTunnelStatus = "idle" | "starting" | "running" | "error";

export interface LocalShareStatus {
  readonly enabled: boolean;
  readonly mode: LocalShareMode;
  readonly activeOrigin: string;
  readonly lanOrigin: string | null;
  readonly tunnelOrigin: string | null;
  readonly tunnelStatus: LocalShareTunnelStatus;
  readonly tunnelAvailable: boolean;
  readonly tunnelError: string | null;
}

const TRY_CLOUDFLARE_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const TUNNEL_START_TIMEOUT_MS = 20_000;
const IGNORED_IFACE_RE =
  /^(lo|utun|tun|tap|awdl|llw|bridge|docker|br-|veth|vmnet|vboxnet|tailscale)/i;
const NON_LAN_VIRTUAL_IFACE_RE = /^(lo|awdl|llw|bridge|docker|br-|veth|vmnet|vboxnet)/i;
const TAILSCALE_IFACE_RE = /^(tailscale|utun|tun)/i;
const SAFE_HOSTNAME_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/;
const PREFERRED_IFACE_RE = /^(en0|en1|eth0|wlan0|wlp)/i;

export function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function isPrivateLanIpv4(ip: string): boolean {
  if (/^10\./.test(ip)) return true;
  if (/^192\.168\./.test(ip)) return true;
  const match = /^172\.(\d+)\./.exec(ip);
  if (match) {
    const second = Number(match[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

export function isTailscaleIpv4(ip: string): boolean {
  const match = /^100\.(\d+)\./.exec(ip);
  if (!match) return false;
  const second = Number(match[1]);
  return second >= 64 && second <= 127;
}

export function detectLanIpv4(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): string | null {
  const candidates: Array<{ ip: string; score: number }> = [];
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries || IGNORED_IFACE_RE.test(ifaceName)) continue;
    for (const info of entries) {
      if (info.internal) continue;
      const isV4 = info.family === "IPv4" || (info.family as unknown) === 4;
      if (!isV4 || !info.address || info.address.startsWith("169.254.")) continue;
      let score = 0;
      if (isPrivateLanIpv4(info.address)) score += 10;
      if (PREFERRED_IFACE_RE.test(ifaceName)) score += 5;
      if (ifaceName === "en0") score += 3;
      candidates.push({ ip: info.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? null;
}

/**
 * Returns every usable host IPv4 address for Origin trust checks: all physical/bridge-free LAN
 * interfaces (e.g. Ethernet + Wi-Fi) plus Tailscale CGNAT (100.64.0.0/10) tunnel interfaces.
 */
export function detectAllTrustedLanIpv4s(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): string[] {
  const primary = detectLanIpv4(interfaces);
  const ips: string[] = [];
  const seen = new Set<string>();
  const add = (ip: string | null) => {
    if (!ip || seen.has(ip)) return;
    seen.add(ip);
    ips.push(ip);
  };
  add(primary);

  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries || NON_LAN_VIRTUAL_IFACE_RE.test(ifaceName)) continue;
    for (const info of entries) {
      if (info.internal) continue;
      const isV4 = info.family === "IPv4" || (info.family as unknown) === 4;
      if (!isV4 || !info.address || info.address.startsWith("169.254.")) continue;
      if (TAILSCALE_IFACE_RE.test(ifaceName) && !isTailscaleIpv4(info.address)) continue;
      if (IGNORED_IFACE_RE.test(ifaceName) && !TAILSCALE_IFACE_RE.test(ifaceName)) continue;
      add(info.address);
    }
  }
  return ips;
}

/**
 * Returns this host's own Bonjour / mDNS `.local` hostname (never a wildcard).
 */
export function detectLocalHostnames(rawHostname: string = os.hostname()): string[] {
  const base = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!base || base === "localhost" || !SAFE_HOSTNAME_RE.test(base)) return [];
  const localName = base.endsWith(".local") ? base : `${base}.local`;
  return [localName];
}

export function resolveCloudflaredBinary(): string | null {
  const knownPaths = [
    process.env.CLOUDFLARED_BIN?.trim(),
    "/opt/homebrew/bin/cloudflared",
    "/usr/local/bin/cloudflared",
    "/usr/bin/cloudflared",
  ].filter((p): p is string => Boolean(p));

  for (const candidate of knownPaths) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function buildLanOrigin(webOrigin: string, lanIp: string | null): string | null {
  if (!lanIp) return null;
  try {
    const parsed = new URL(webOrigin);
    const portPart = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//${lanIp}${portPart}`;
  } catch {
    return null;
  }
}

export interface LoomLocalShareOptions {
  readonly webOrigin: string;
  readonly detectIp?: () => string | null;
  readonly detectTrustedIps?: () => readonly string[];
  readonly detectHostnames?: () => readonly string[];
  readonly resolveBinary?: () => string | null;
  readonly spawnTunnel?: (binary: string, targetUrl: string) => ChildProcess;
  readonly stateFilePath?: string;
}

/**
 * Local-only invite reachability manager.
 * - Inactive automatically whenever `webOrigin` is a real non-loopback domain.
 * - In local mode, supports switching invite links between:
 *   1. `lan`: machine's real LAN IPv4 (e.g. `http://192.168.x.x:5173`)
 *   2. `tunnel`: managed `cloudflared` quick tunnel (`https://*.trycloudflare.com`)
 */
export class LoomLocalShareManager {
  private readonly webOrigin: string;
  private readonly enabled: boolean;
  private readonly detectIp: () => string | null;
  private readonly detectTrustedIps: () => readonly string[];
  private readonly detectHostnames: () => readonly string[];
  private readonly resolveBinary: () => string | null;
  private readonly spawnTunnel: (binary: string, targetUrl: string) => ChildProcess;
  private readonly stateFilePath: string | null;

  private mode: LocalShareMode = "lan";
  private tunnelOrigin: string | null = null;
  private tunnelStatus: LocalShareTunnelStatus = "idle";
  private tunnelError: string | null = null;
  private tunnelProc: ChildProcess | null = null;
  private startingPromise: Promise<LocalShareStatus> | null = null;

  constructor(options: LoomLocalShareOptions) {
    this.webOrigin = options.webOrigin.replace(/\/+$/, "");
    this.enabled = isLoopbackOrigin(this.webOrigin);
    this.detectIp = options.detectIp ?? detectLanIpv4;
    this.detectTrustedIps =
      options.detectTrustedIps ??
      (options.detectIp
        ? () => {
            const ip = options.detectIp?.();
            return ip ? [ip] : [];
          }
        : detectAllTrustedLanIpv4s);
    this.detectHostnames =
      options.detectHostnames ?? (options.detectIp ? () => [] : detectLocalHostnames);
    this.resolveBinary = options.resolveBinary ?? resolveCloudflaredBinary;
    this.spawnTunnel =
      options.spawnTunnel ??
      ((binary, targetUrl) =>
        spawn(binary, ["tunnel", "--no-autoupdate", "--url", targetUrl], {
          stdio: ["ignore", "pipe", "pipe"],
        }));
    this.stateFilePath = options.stateFilePath?.trim() || null;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  lanOrigin(): string | null {
    if (!this.enabled) return null;
    return buildLanOrigin(this.webOrigin, this.detectIp());
  }

  activeOrigin(): string {
    if (!this.enabled) return this.webOrigin;
    if (this.mode === "tunnel" && this.tunnelOrigin) return this.tunnelOrigin;
    return this.lanOrigin() ?? this.webOrigin;
  }

  trustedOrigins(): readonly string[] {
    if (!this.enabled) return [];
    const origins: string[] = [];
    const seen = new Set<string>();
    const add = (origin: string | null | undefined) => {
      if (!origin || seen.has(origin)) return;
      seen.add(origin);
      origins.push(origin);
    };
    for (const ip of this.detectTrustedIps()) {
      add(buildLanOrigin(this.webOrigin, ip));
    }
    for (const host of this.detectHostnames()) {
      add(buildLanOrigin(this.webOrigin, host));
    }
    add(this.tunnelOrigin);
    return origins;
  }

  getStatus(): LocalShareStatus {
    const lan = this.lanOrigin();
    const tunnelAvailable = this.enabled && Boolean(this.resolveBinary());
    return {
      enabled: this.enabled,
      mode: this.mode,
      activeOrigin: this.activeOrigin(),
      lanOrigin: lan,
      tunnelOrigin: this.tunnelOrigin,
      tunnelStatus: this.tunnelStatus,
      tunnelAvailable,
      tunnelError: this.tunnelError,
    };
  }

  async restorePersistedMode(): Promise<LocalShareStatus | null> {
    if (!this.enabled || !this.stateFilePath) return null;
    const saved = this.readPersistedMode();
    if (saved === "tunnel" && this.resolveBinary()) {
      return this.setMode("tunnel");
    }
    return null;
  }

  async setMode(nextMode: LocalShareMode): Promise<LocalShareStatus> {
    if (!this.enabled) return this.getStatus();

    if (nextMode === "lan") {
      this.mode = "lan";
      this.tunnelError = null;
      this.persistMode("lan");
      this.stopTunnelProcess();
      return this.getStatus();
    }

    // Tunnel mode: persist the operator's preference immediately so transient tunnel exits or
    // shutdown do not forget the desire to resume tunnel mode on the next boot.
    this.persistMode("tunnel");
    this.mode = "tunnel";
    if (this.tunnelStatus === "running" && this.tunnelOrigin && this.tunnelProc) {
      return this.getStatus();
    }
    if (this.startingPromise) {
      return this.startingPromise;
    }

    const binary = this.resolveBinary();
    if (!binary) {
      this.mode = "lan";
      this.tunnelStatus = "error";
      this.tunnelError = "未检测到 cloudflared，请先运行 brew install cloudflared";
      return this.getStatus();
    }

    this.tunnelStatus = "starting";
    this.tunnelError = null;
    this.startingPromise = this.startTunnelProcess(binary).finally(() => {
      this.startingPromise = null;
    });
    return this.startingPromise;
  }

  stop(): void {
    this.stopTunnelProcess();
  }

  private readPersistedMode(): LocalShareMode | null {
    if (!this.stateFilePath) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.stateFilePath, "utf8")) as { mode?: unknown };
      return parsed?.mode === "tunnel" || parsed?.mode === "lan" ? parsed.mode : null;
    } catch {
      return null;
    }
  }

  private persistMode(mode: LocalShareMode): void {
    if (!this.stateFilePath) return;
    const tmpPath = `${this.stateFilePath}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      mkdirSync(dirname(this.stateFilePath), { recursive: true });
      writeFileSync(tmpPath, `${JSON.stringify({ mode })}\n`, "utf8");
      renameSync(tmpPath, this.stateFilePath);
    } catch {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // Ignore persistence cleanup failures.
      }
    }
  }

  private stopTunnelProcess(): void {
    const proc = this.tunnelProc;
    this.tunnelProc = null;
    this.tunnelOrigin = null;
    this.tunnelStatus = "idle";
    if (!proc) return;
    try {
      proc.kill("SIGTERM");
    } catch {
      // Ignore already-exited child.
    }
  }

  private startTunnelProcess(binary: string): Promise<LocalShareStatus> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(this.getStatus());
      };

      let proc: ChildProcess;
      try {
        proc = this.spawnTunnel(binary, this.webOrigin);
      } catch (error) {
        this.mode = "lan";
        this.tunnelStatus = "error";
        this.tunnelError = error instanceof Error ? error.message : "启动内网穿透失败";
        finish();
        return;
      }

      this.tunnelProc = proc;

      const onOutput = (chunk: Buffer | string) => {
        if (this.tunnelProc !== proc) return;
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        const match = TRY_CLOUDFLARE_URL_RE.exec(text);
        if (match && !this.tunnelOrigin) {
          this.tunnelOrigin = match[0].toLowerCase();
          this.tunnelStatus = "running";
          this.tunnelError = null;
          finish();
        }
      };

      proc.stdout?.on("data", onOutput);
      proc.stderr?.on("data", onOutput);

      proc.once("error", (error) => {
        if (this.tunnelProc !== proc) return;
        this.tunnelProc = null;
        this.tunnelOrigin = null;
        this.mode = "lan";
        this.tunnelStatus = "error";
        this.tunnelError = error.message || "启动内网穿透失败";
        finish();
      });

      proc.once("exit", (code) => {
        if (this.tunnelProc !== proc) return;
        this.tunnelProc = null;
        this.tunnelOrigin = null;
        if (this.mode === "tunnel") {
          this.mode = "lan";
          this.tunnelStatus = "error";
          this.tunnelError = `内网穿透已断开 (code ${code ?? "unknown"})`;
        } else {
          this.tunnelStatus = "idle";
        }
        finish();
      });

      const timer = setTimeout(() => {
        if (this.tunnelProc !== proc || this.tunnelOrigin) return;
        this.stopTunnelProcess();
        this.mode = "lan";
        this.tunnelStatus = "error";
        this.tunnelError = "连接内网穿透超时，请检查当前网络后重试";
        finish();
      }, TUNNEL_START_TIMEOUT_MS);
    });
  }
}
