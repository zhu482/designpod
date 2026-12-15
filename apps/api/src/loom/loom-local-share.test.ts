import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  detectAllTrustedLanIpv4s,
  detectLanIpv4,
  detectLocalHostnames,
  isLoopbackOrigin,
  LoomLocalShareManager,
} from "./loom-local-share.js";

function createFakeProcess() {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
  };
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = vi.fn(() => {
    proc.emit("exit", 0);
    return true;
  });
  return proc;
}

describe("LoomLocalShareManager", () => {
  it("stays disabled for non-loopback public server origins", async () => {
    const manager = new LoomLocalShareManager({
      webOrigin: "https://loom.example.com",
      detectIp: () => "192.168.1.20",
      resolveBinary: () => "/opt/homebrew/bin/cloudflared",
    });

    expect(isLoopbackOrigin("https://loom.example.com")).toBe(false);
    expect(manager.isEnabled()).toBe(false);
    expect(manager.activeOrigin()).toBe("https://loom.example.com");
    expect(manager.trustedOrigins()).toEqual([]);

    const status = await manager.setMode("tunnel");
    expect(status.enabled).toBe(false);
    expect(status.activeOrigin).toBe("https://loom.example.com");
  });

  it("uses LAN IPv4 by default on loopback and switches cleanly to/from cloudflared tunnel", async () => {
    const fakeProc = createFakeProcess();
    const spawnTunnel = vi.fn(() => {
      setTimeout(() => {
        fakeProc.stderr.emit(
          "data",
          Buffer.from("INF |  https://cool-loom-demo.trycloudflare.com  |\n"),
        );
      }, 10);
      return fakeProc as unknown as ChildProcess;
    });

    const manager = new LoomLocalShareManager({
      webOrigin: "http://127.0.0.1:5173",
      detectIp: () => "172.16.88.102",
      resolveBinary: () => "/opt/homebrew/bin/cloudflared",
      spawnTunnel,
    });

    expect(manager.isEnabled()).toBe(true);
    expect(manager.activeOrigin()).toBe("http://172.16.88.102:5173");
    expect(manager.trustedOrigins()).toEqual(["http://172.16.88.102:5173"]);

    const tunnelStatus = await manager.setMode("tunnel");
    expect(spawnTunnel).toHaveBeenCalledWith(
      "/opt/homebrew/bin/cloudflared",
      "http://127.0.0.1:5173",
    );
    expect(tunnelStatus.mode).toBe("tunnel");
    expect(tunnelStatus.tunnelStatus).toBe("running");
    expect(tunnelStatus.activeOrigin).toBe("https://cool-loom-demo.trycloudflare.com");
    expect(manager.trustedOrigins()).toEqual([
      "http://172.16.88.102:5173",
      "https://cool-loom-demo.trycloudflare.com",
    ]);

    const lanStatus = await manager.setMode("lan");
    expect(fakeProc.kill).toHaveBeenCalledWith("SIGTERM");
    expect(lanStatus.mode).toBe("lan");
    expect(lanStatus.tunnelStatus).toBe("idle");
    expect(lanStatus.activeOrigin).toBe("http://172.16.88.102:5173");
  });

  it("prefers en0 private IPv4 over virtual/link-local interfaces", () => {
    const ip = detectLanIpv4({
      lo0: [
        {
          address: "127.0.0.1",
          netmask: "255.0.0.0",
          family: "IPv4",
          mac: "",
          internal: true,
          cidr: null,
        },
      ],
      utun3: [
        {
          address: "10.0.0.2",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
      en5: [
        {
          address: "169.254.10.2",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
      en0: [
        {
          address: "172.16.88.102",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
    });
    expect(ip).toBe("172.16.88.102");
  });

  it("trusts secondary LAN NICs, Tailscale CGNAT IPs, and host .local names while excluding docker/link-local", () => {
    const trustedIps = detectAllTrustedLanIpv4s({
      lo0: [
        {
          address: "127.0.0.1",
          netmask: "255.0.0.0",
          family: "IPv4",
          mac: "",
          internal: true,
          cidr: null,
        },
      ],
      docker0: [
        {
          address: "172.17.0.1",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
      en5: [
        {
          address: "169.254.10.2",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
      utun4: [
        {
          address: "100.89.12.34",
          netmask: "255.192.0.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
      en1: [
        {
          address: "192.168.50.8",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
      en0: [
        {
          address: "172.16.88.102",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "",
          internal: false,
          cidr: null,
        },
      ],
    });
    expect(trustedIps).toEqual(["172.16.88.102", "100.89.12.34", "192.168.50.8"]);
    expect(detectLocalHostnames("Design-Studio-Mac")).toEqual(["design-studio-mac.local"]);
    expect(detectLocalHostnames("studio.local.")).toEqual(["studio.local"]);
    expect(detectLocalHostnames("localhost")).toEqual([]);

    const manager = new LoomLocalShareManager({
      webOrigin: "http://127.0.0.1:45173",
      detectIp: () => "172.16.88.102",
      detectTrustedIps: () => trustedIps,
      detectHostnames: () => detectLocalHostnames("Design-Studio-Mac"),
    });
    expect(manager.lanOrigin()).toBe("http://172.16.88.102:45173");
    expect(manager.trustedOrigins()).toEqual([
      "http://172.16.88.102:45173",
      "http://100.89.12.34:45173",
      "http://192.168.50.8:45173",
      "http://design-studio-mac.local:45173",
    ]);
  });

  it("persists tunnel mode across restarts without letting stop() erase it, and resets on lan mode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odb-local-share-"));
    const stateFilePath = join(dir, "local-share-state.json");
    const spawnFor = (url: string) =>
      vi.fn(() => {
        const proc = createFakeProcess();
        setTimeout(() => {
          proc.stderr.emit("data", Buffer.from(`INF |  ${url}  |\n`));
        }, 5);
        return proc as unknown as ChildProcess;
      });

    try {
      const first = new LoomLocalShareManager({
        webOrigin: "http://127.0.0.1:45173",
        detectIp: () => "172.16.88.102",
        resolveBinary: () => "/opt/homebrew/bin/cloudflared",
        spawnTunnel: spawnFor("https://first-boot.trycloudflare.com"),
        stateFilePath,
      });
      const firstStatus = await first.setMode("tunnel");
      expect(firstStatus.mode).toBe("tunnel");
      first.stop();

      // Restarting creates a new manager that restores tunnel mode automatically.
      const second = new LoomLocalShareManager({
        webOrigin: "http://127.0.0.1:45173",
        detectIp: () => "172.16.88.102",
        resolveBinary: () => "/opt/homebrew/bin/cloudflared",
        spawnTunnel: spawnFor("https://restored-boot.trycloudflare.com"),
        stateFilePath,
      });
      const restored = await second.restorePersistedMode();
      expect(restored?.mode).toBe("tunnel");
      expect(restored?.tunnelStatus).toBe("running");
      expect(restored?.activeOrigin).toBe("https://restored-boot.trycloudflare.com");

      // Explicitly switching back to LAN clears persisted tunnel preference.
      await second.setMode("lan");
      const third = new LoomLocalShareManager({
        webOrigin: "http://127.0.0.1:45173",
        detectIp: () => "172.16.88.102",
        resolveBinary: () => "/opt/homebrew/bin/cloudflared",
        spawnTunnel: spawnFor("https://should-not-run.trycloudflare.com"),
        stateFilePath,
      });
      expect(await third.restorePersistedMode()).toBeNull();
      expect(third.getStatus().mode).toBe("lan");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
