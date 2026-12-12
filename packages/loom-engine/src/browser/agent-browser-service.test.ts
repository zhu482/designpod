import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildBrowserLaunchArgs, LoomAgentBrowserService } from "./agent-browser-service";

describe("buildBrowserLaunchArgs", () => {
  const profilesRoot = "/tmp/loom-engine/browser-profiles";
  const popupScriptPath = "/tmp/loom-engine/browser-profiles/_scripts/block-popups.js";

  it("uses per-session profile directory and popup init script by default", () => {
    const args = buildBrowserLaunchArgs({
      cliSessionName: "loom-sp1-collector",
      sessionId: "sp1-collector",
      spaceId: "space-1",
      profilesRoot,
      popupScriptPath,
      policy: {
        isolationMode: "per_bot",
        persistCookies: true,
        blockPopups: true,
      },
    });

    expect(args).toEqual([
      "--session",
      "loom-sp1-collector",
      "--profile",
      path.join(profilesRoot, "sp1-collector"),
      "--init-script",
      popupScriptPath,
    ]);
    expect(args).not.toContain("--session-name");
    expect(args).not.toContain("--disable-popup-blocking");
  });

  it("uses workspace shared session name when isolationMode is shared", () => {
    const args = buildBrowserLaunchArgs({
      cliSessionName: "loom-sp1-node-1",
      sessionId: "sp1-node-1",
      spaceId: "space_alpha",
      profilesRoot,
      popupScriptPath,
      policy: {
        isolationMode: "shared",
        persistCookies: true,
        blockPopups: true,
      },
    });

    expect(args).toEqual([
      "--session",
      "loom-sp1-node-1",
      "--session-name",
      "loom-shared-space_alpha",
      "--init-script",
      popupScriptPath,
    ]);
    expect(args).not.toContain("--profile");
  });

  it("runs ephemerally and disables popup blocking when both persistence and blocking are off", () => {
    const args = buildBrowserLaunchArgs({
      cliSessionName: "loom-sp1-node-2",
      sessionId: "sp1-node-2",
      spaceId: "space-1",
      profilesRoot,
      popupScriptPath,
      policy: {
        isolationMode: "per_bot",
        persistCookies: false,
        blockPopups: false,
      },
    });

    expect(args).toEqual(["--session", "loom-sp1-node-2", "--args", "--disable-popup-blocking"]);
    expect(args).not.toContain("--profile");
    expect(args).not.toContain("--session-name");
    expect(args).not.toContain("--init-script");
  });

  it("returns only --session when includeProfile is false", () => {
    const args = buildBrowserLaunchArgs({
      cliSessionName: "loom-sp1-node-3",
      sessionId: "sp1-node-3",
      spaceId: "space-1",
      profilesRoot,
      popupScriptPath,
      policy: {
        isolationMode: "per_bot",
        persistCookies: true,
        blockPopups: true,
      },
      includeProfile: false,
    });

    expect(args).toEqual(["--session", "loom-sp1-node-3"]);
  });
});

describe("LoomAgentBrowserService viewport presets", () => {
  it("initializes desktop, tablet, and mobile sessions with expected viewport dimensions", () => {
    const service = new LoomAgentBrowserService("/tmp/loom-engine-test-viewports");
    const desktop = service.getState("vp-desktop", "desktop", "space-1");
    const tablet = service.getState("vp-tablet", "tablet", "space-1");
    const mobile = service.getState("vp-mobile", "mobile", "space-1");

    expect(desktop.viewportMode).toBe("desktop");
    expect(desktop.viewportWidth).toBe(1440);
    expect(desktop.viewportHeight).toBe(900);

    expect(tablet.viewportMode).toBe("tablet");
    expect(tablet.viewportWidth).toBe(768);
    expect(tablet.viewportHeight).toBe(1024);

    expect(mobile.viewportMode).toBe("mobile");
    expect(mobile.viewportWidth).toBe(390);
    expect(mobile.viewportHeight).toBe(844);
  });

  it("resizes desktop viewport with clamping and ignores resize in non-desktop mode", async () => {
    const service = new LoomAgentBrowserService("/tmp/loom-engine-test-resize");
    const resized = await service.navigate(
      "resize-desk",
      { action: "resize", width: 2400, height: 300 },
      "desktop",
      "space-1",
    );
    expect(resized.viewportWidth).toBe(1920);
    expect(resized.viewportHeight).toBe(420);

    const mobileResized = await service.navigate(
      "resize-mob",
      { action: "resize", width: 1200, height: 800 },
      "mobile",
      "space-1",
    );
    expect(mobileResized.viewportMode).toBe("mobile");
    expect(mobileResized.viewportWidth).toBe(390);
    expect(mobileResized.viewportHeight).toBe(844);
  });
});

describe("LoomAgentBrowserService control takeover & cross-process sync", () => {
  it("sets user takeover mode, clears cursor, and blocks subsequent AI act()", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-browser-takeover-"));
    try {
      const service = new LoomAgentBrowserService(tmpDir);
      const state = await service.setControlMode("s1", "user");
      expect(state.controlMode).toBe("user");
      expect(state.aiActivity?.cursor).toBeUndefined();
      expect(state.aiActivity?.label).toBe("已由你接管操作");

      await expect(service.act("s1", { kind: "click", target: "@e1" })).rejects.toThrow(
        /用户已接管/,
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("syncs takeover and release state across separate service instances sharing dataRoot", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-browser-xproc-"));
    try {
      const apiService = new LoomAgentBrowserService(tmpDir);
      const workerService = new LoomAgentBrowserService(tmpDir);

      await apiService.setControlMode("shared-tab", "user");
      expect(workerService.getState("shared-tab").controlMode).toBe("user");
      await expect(
        workerService.act("shared-tab", { kind: "scroll", direction: "down", amount: 300 }),
      ).rejects.toThrow(/用户已接管/);

      await apiService.setControlMode("shared-tab", "idle");
      expect(workerService.getState("shared-tab").controlMode).toBe("idle");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks user input and user navigation while AI controlMode is active until taken over", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-browser-ai-lock-"));
    try {
      const apiService = new LoomAgentBrowserService(tmpDir);
      const { mkdir, writeFile } = await import("node:fs/promises");
      await mkdir(path.join(tmpDir, "browser-profiles", "_control"), { recursive: true });
      await writeFile(
        path.join(tmpDir, "browser-profiles", "_control", "locked-tab.json"),
        JSON.stringify({
          controlMode: "ai",
          aiActivity: {
            active: true,
            actionKind: "click",
            label: "正在点击「搜索」",
            updatedAt: Date.now(),
            cursor: { x: 240, y: 120, gesture: "click", seq: 1 },
          },
          url: "https://example.com/",
          title: "Example",
          active: true,
          viewportMode: "desktop",
          viewportWidth: 1440,
          viewportHeight: 900,
          updatedAt: Date.now(),
        }),
        "utf8",
      );

      expect(apiService.getState("locked-tab").controlMode).toBe("ai");
      await expect(
        apiService.sendInput("locked-tab", {
          type: "input_mouse",
          eventType: "mousePressed",
          x: 100,
          y: 100,
          button: "left",
        }),
      ).resolves.toBe(false);
      await expect(
        apiService.navigate("locked-tab", { action: "load", url: "https://example.org" }),
      ).rejects.toThrow(/请先点击「接管」/);

      const userState = await apiService.setControlMode("locked-tab", "user");
      expect(userState.controlMode).toBe("user");
      // Without an active upstream WS in unit tests sendInput returns false, but not due to ai lock;
      // verify navigate("home") works again once taken over.
      const homeState = await apiService.navigate("locked-tab", { action: "home" });
      expect(homeState.url).toBe("");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("scrubs corrupted single-label pseudo URLs restored from disk and rejects invalid hostnames", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-browser-corrupt-"));
    try {
      const svc = new LoomAgentBrowserService(tmpDir);
      const controlDir = path.join(tmpDir, "loom-browser", "profiles", "_control");
      await mkdir(controlDir, { recursive: true });
      await writeFile(
        path.join(controlDir, "f9fdc5523575b919-collector.json"),
        JSON.stringify({
          controlMode: "idle",
          aiActivity: null,
          url: "https://outputs/pages/page-and-brick.html",
          title: "",
          active: false,
          viewportMode: "desktop",
          viewportWidth: 1440,
          viewportHeight: 900,
          updatedAt: Date.now(),
        }),
        "utf8",
      );

      const state = svc.getState("f9fdc5523575b919-collector", "mobile");
      expect(state.url).toBe("");
      expect(state.loadError).toBeNull();
      expect(state.active).toBe(false);

      await expect(
        svc.navigate("f9fdc5523575b919-collector", {
          action: "load",
          url: "https://outputs/pages/page-and-brick.html",
        }),
      ).rejects.toThrow(/无效网页域名/);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
