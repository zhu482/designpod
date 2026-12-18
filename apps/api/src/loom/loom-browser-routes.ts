import {
  scopedBrowserSessionId,
  slugifyBrowserTitle,
} from "@designpod/canvas-contracts/browser-protocol";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type { Actor } from "@designpod/contracts";
import { resolveRequestLocale } from "@designpod/studio-engine";
import type {
  LoomBrowserControlMode,
  LoomBrowserInputEvent,
  LoomBrowserProfilePolicy,
  LoomBrowserViewportMode,
} from "@designpod/studio-engine/browser/agent-browser-service";
import { getSharedLoomBrowserService } from "@designpod/studio-engine/browser/agent-browser-service";
import { getSharedUserChromeService } from "@designpod/studio-engine/browser/user-chrome-service";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";

export interface MountLoomBrowserRoutesDeps {
  readonly engineDataRoot: string;
  readonly canvasStore: LoomCanvasStore;
  readonly getPersonalAssetStore: (spaceId: string) => LoomPersonalAssetStore;
  readonly onPersonalAssetSaved?: (spaceId: string, asset: LoomPersonalAsset) => void;
  readonly requireActor: (c: Context, spaceIdOverride?: string) => Promise<Actor | null>;
  readonly scopedAgentKey: (actor: Actor, rawAgentId: string) => string | null;
  readonly getBrowserPolicy?: (spaceId: string) => LoomBrowserProfilePolicy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function captureExtFromPayload(rawBase64: string, rawMime: unknown): string {
  const dataUriMime = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/i.exec(rawBase64)?.[1]?.toLowerCase();
  const mime =
    typeof rawMime === "string" && rawMime.trim().toLowerCase().startsWith("image/")
      ? rawMime.trim().toLowerCase()
      : (dataUriMime ?? "image/png");
  if (mime.includes("jpeg") || mime.includes("jpg")) return ".jpg";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("gif")) return ".gif";
  return ".png";
}

export function mountLoomBrowserRoutes(
  app: Hono,
  deps: MountLoomBrowserRoutesDeps,
): {
  applySpacePolicy: (spaceId: string, policy: LoomBrowserProfilePolicy) => Promise<number>;
  close: () => void;
} {
  const browserService = getSharedLoomBrowserService(deps.engineDataRoot);
  if (deps.getBrowserPolicy) {
    browserService.setPolicyResolver(deps.getBrowserPolicy);
  }

  app.get("/api/loom/browser/status", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const force = c.req.query("refresh") === "1";
    const locale = resolveRequestLocale(c.req.raw.headers);
    const status = await browserService.probe(force, locale);
    return c.json({ ok: true, ...status });
  });

  app.get("/api/loom/browser/user-chrome/status", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawCdp = c.req.query("cdp")?.trim() || undefined;
    try {
      const status = await getSharedUserChromeService().status({
        ...(rawCdp ? { cdp: rawCdp } : {}),
        passive: true,
      });
      return c.json({ ok: true, ...status });
    } catch (error) {
      return c.json(
        {
          ok: false,
          connected: false,
          readyToConnect: false,
          approvalPending: false,
          cdpTarget: rawCdp ?? "auto-connect",
          tabs: [],
          message: error instanceof Error ? error.message : String(error),
        },
        400,
      );
    }
  });

  app.post("/api/loom/browser/user-chrome/connect", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => ({}));
    const rawCdp =
      isRecord(body) && typeof body.cdp === "string" && body.cdp.trim()
        ? body.cdp.trim()
        : undefined;
    try {
      const status = await getSharedUserChromeService().connect(
        rawCdp ? { cdp: rawCdp } : undefined,
      );
      return c.json({ ok: true, ...status });
    } catch (error) {
      return c.json(
        {
          ok: false,
          connected: false,
          readyToConnect: false,
          approvalPending: false,
          cdpTarget: rawCdp ?? "auto-connect",
          tabs: [],
          message: error instanceof Error ? error.message : String(error),
        },
        400,
      );
    }
  });

  app.post("/api/loom/browser/user-chrome/collect", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.agentId !== "string" || !body.agentId.trim()) {
      return c.json({ ok: false, error: "agentId is required" }, 400);
    }
    const key = deps.scopedAgentKey(actor, body.agentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const mode = body.mode === "design_tokens" ? "design_tokens" : "screenshot";
    const rawCdp = typeof body.cdp === "string" && body.cdp.trim() ? body.cdp.trim() : undefined;
    const conn = rawCdp ? { cdp: rawCdp } : undefined;
    const chrome = getSharedUserChromeService();
    try {
      if (
        typeof body.tabIndex === "number" &&
        Number.isInteger(body.tabIndex) &&
        body.tabIndex >= 0
      ) {
        await chrome.switchTab(body.tabIndex, conn);
      }
      if (mode === "design_tokens") {
        const locale = resolveRequestLocale(c.req.raw.headers);
        const { extracted, designSnapshot } = await chrome.extractDesign({
          ...conn,
          isZh: locale.toLowerCase().startsWith("zh"),
        });
        return c.json({
          ok: true,
          mode: "design_tokens",
          url: extracted.url,
          title: extracted.title,
          designSpecs: extracted.designSpecs,
          designTokens: designSnapshot.designTokens,
          sections: designSnapshot.sections,
        });
      }
      const target =
        typeof body.target === "string" && body.target.trim() ? body.target.trim() : undefined;
      const padding =
        typeof body.padding === "number" && Number.isFinite(body.padding)
          ? Math.max(0, Math.min(80, Math.round(body.padding)))
          : undefined;
      const shot = await chrome.screenshot({
        ...conn,
        fullPage: body.fullPage === true,
        ...(target ? { target } : {}),
        ...(padding !== undefined ? { padding } : {}),
      });
      const label =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim()
          : shot.title || "browser-shot";
      const relPath = `inputs/collected/${Date.now()}-${slugifyBrowserTitle(label, "chrome-shot")}.png`;
      const savedFile = await deps.canvasStore.writeFile({
        agentId: key,
        path: relPath,
        base64: shot.bytes.toString("base64"),
      });
      return c.json({
        ok: true,
        mode: "screenshot",
        url: shot.url,
        title: shot.title,
        file: savedFile,
      });
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        400,
      );
    }
  });

  app.get("/api/loom/browser/sessions/:sessionId/state", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const modeQuery = c.req.query("mode");
    const defaultMode: LoomBrowserViewportMode =
      modeQuery === "mobile" || rawId === "collector"
        ? "mobile"
        : modeQuery === "tablet"
          ? "tablet"
          : "desktop";
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const locale = resolveRequestLocale(c.req.raw.headers);
    return c.json(browserService.getState(sessionId, defaultMode, actor.spaceId, locale));
  });

  app.post("/api/loom/browser/sessions/:sessionId/navigate", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.action !== "string") {
      return c.json({ ok: false, error: "action is required" }, 400);
    }
    const action = body.action;
    if (
      action !== "load" &&
      action !== "back" &&
      action !== "forward" &&
      action !== "reload" &&
      action !== "home" &&
      action !== "set-mode" &&
      action !== "resize"
    ) {
      return c.json({ ok: false, error: `Unsupported action: ${action}` }, 400);
    }
    const mode: LoomBrowserViewportMode | undefined =
      body.mode === "mobile" || body.mode === "tablet" || body.mode === "desktop"
        ? body.mode
        : undefined;
    const width =
      typeof body.width === "number" && Number.isFinite(body.width) && body.width > 0
        ? body.width
        : undefined;
    const height =
      typeof body.height === "number" && Number.isFinite(body.height) && body.height > 0
        ? body.height
        : undefined;
    const defaultMode: LoomBrowserViewportMode =
      mode ?? (rawId === "collector" ? "mobile" : "desktop");
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    try {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const state = await browserService.navigate(
        sessionId,
        {
          action,
          ...(typeof body.url === "string" ? { url: body.url } : {}),
          ...(mode ? { mode } : {}),
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
        },
        defaultMode,
        actor.spaceId,
        { locale },
      );
      return c.json(state);
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        400,
      );
    }
  });

  app.get("/api/loom/browser/sessions/:sessionId/stream", async (c) => {
    const querySpaceId = c.req.query("spaceId")?.trim() || undefined;
    const actor = await deps.requireActor(c, querySpaceId);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const modeQuery = c.req.query("mode");
    const defaultMode: LoomBrowserViewportMode =
      modeQuery === "mobile" || rawId === "collector"
        ? "mobile"
        : modeQuery === "tablet"
          ? "tablet"
          : "desktop";
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const locale = resolveRequestLocale(c.req.raw.headers);

    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {
          closed = true;
        });
      };

      const unsub = browserService.subscribeStream(
        sessionId,
        (msg) => {
          send(msg.type, msg);
        },
        defaultMode,
        actor.spaceId,
        locale,
      );

      const keepalive = setInterval(() => {
        if (closed) return;
        void stream.writeSSE({ event: "ping", data: String(Date.now()) }).catch(() => {
          closed = true;
        });
      }, 15_000);

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          closed = true;
          clearInterval(keepalive);
          unsub();
          resolve();
        });
      });
    });
  });

  app.post("/api/loom/browser/sessions/:sessionId/input", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const body = await c.req.json().catch(() => null);
    if (!isRecord(body) || (body.type !== "input_mouse" && body.type !== "input_keyboard")) {
      return c.json({ ok: false, error: "Invalid input event" }, 400);
    }
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const ok = await browserService.sendInput(
      sessionId,
      body as unknown as LoomBrowserInputEvent,
      actor.spaceId,
    );
    return c.json({ ok });
  });

  app.post("/api/loom/browser/sessions/:sessionId/control", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const body = await c.req.json().catch(() => ({}));
    const rawMode = isRecord(body) ? body.mode : undefined;
    if (rawMode !== "user" && rawMode !== "ai" && rawMode !== "idle") {
      return c.json({ ok: false, error: "mode must be user, ai, or idle" }, 400);
    }
    const mode: LoomBrowserControlMode = rawMode;
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const state = await browserService.setControlMode(sessionId, mode, locale, actor.spaceId);
    return c.json({ ok: true, state });
  });

  app.post("/api/loom/browser/sessions/:sessionId/capture", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.agentId !== "string" || !body.agentId.trim()) {
      return c.json({ ok: false, error: "agentId is required" }, 400);
    }
    const key = deps.scopedAgentKey(actor, body.agentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const target = body.target === "personal-asset" ? "personal-asset" : "canvas";
    const fullPage = body.fullPage === true;
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const shot = await browserService.captureScreenshot(sessionId, {
        fullPage,
        locale,
        spaceId: actor.spaceId,
      });
      const slug = slugifyBrowserTitle(shot.title, "browser-capture");
      const relPath = `inputs/collected/${Date.now()}-${slug}.png`;
      const savedFile = await deps.canvasStore.writeFile({
        agentId: key,
        path: relPath,
        base64: shot.bytes.toString("base64"),
      });

      if (target === "personal-asset") {
        const assetStore = deps.getPersonalAssetStore(actor.spaceId);
        const asset = await assetStore.saveFromWorkspaceFile(deps.canvasStore, {
          agentId: key,
          path: savedFile.path,
          name: shot.title || slug,
        });
        deps.onPersonalAssetSaved?.(actor.spaceId, asset);
        return c.json({ ok: true, filePath: savedFile.path, file: savedFile, asset });
      }
      return c.json({ ok: true, filePath: savedFile.path, file: savedFile });
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        400,
      );
    }
  });

  app.get("/api/loom/browser/sessions/:sessionId/extract", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const content = await browserService.extractPageContent(sessionId, {
        locale,
        spaceId: actor.spaceId,
      });
      return c.json({ ok: true, ...content });
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        400,
      );
    }
  });

  app.post("/api/loom/browser/upload-capture", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => ({}));
    if (
      !isRecord(body) ||
      typeof body.agentId !== "string" ||
      !body.agentId.trim() ||
      typeof body.base64 !== "string" ||
      !body.base64.trim()
    ) {
      return c.json({ ok: false, error: "agentId and base64 are required" }, 400);
    }
    const key = deps.scopedAgentKey(actor, body.agentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const ext = captureExtFromPayload(body.base64, body.mime);
    const cleanBase64 = body.base64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").trim();
    const bytes = Buffer.from(cleanBase64, "base64");
    if (bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
      return c.json({ ok: false, error: "Invalid capture size" }, 400);
    }
    const label =
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : "browser-capture";
    const relPath = `inputs/collected/${Date.now()}-${slugifyBrowserTitle(label, "browser-capture")}${ext}`;
    const savedFile = await deps.canvasStore.writeFile({
      agentId: key,
      path: relPath,
      base64: cleanBase64,
    });
    return c.json({ ok: true, filePath: savedFile.path, file: savedFile });
  });

  app.post("/api/loom/browser/sessions/:sessionId/save-image", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const body = await c.req.json().catch(() => ({}));
    if (
      !isRecord(body) ||
      typeof body.agentId !== "string" ||
      !body.agentId.trim() ||
      typeof body.imageUrl !== "string" ||
      !body.imageUrl.trim()
    ) {
      return c.json({ ok: false, error: "agentId and imageUrl are required" }, 400);
    }
    const key = deps.scopedAgentKey(actor, body.agentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    const target = body.target === "personal-asset" ? "personal-asset" : "canvas";
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const fetched = await browserService.fetchImageBytes(
        sessionId,
        body.imageUrl,
        locale,
        actor.spaceId,
      );
      const label =
        typeof body.title === "string" && body.title.trim() ? body.title.trim() : "web-image";
      const relPath = `inputs/collected/${Date.now()}-${slugifyBrowserTitle(label, "web-image")}${fetched.ext}`;
      const savedFile = await deps.canvasStore.writeFile({
        agentId: key,
        path: relPath,
        base64: fetched.bytes.toString("base64"),
      });
      if (target === "personal-asset") {
        const assetStore = deps.getPersonalAssetStore(actor.spaceId);
        const asset = await assetStore.saveFromWorkspaceFile(deps.canvasStore, {
          agentId: key,
          path: savedFile.path,
          name: label,
        });
        deps.onPersonalAssetSaved?.(actor.spaceId, asset);
        return c.json({ ok: true, filePath: savedFile.path, file: savedFile, asset });
      }
      return c.json({ ok: true, filePath: savedFile.path, file: savedFile });
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        400,
      );
    }
  });

  app.delete("/api/loom/browser/sessions/:sessionId", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawId = c.req.param("sessionId");
    const sessionId = scopedBrowserSessionId(actor.spaceId, rawId);
    await browserService.closeSession(sessionId);
    return c.json({ ok: true });
  });

  return {
    applySpacePolicy: (spaceId: string, policy: LoomBrowserProfilePolicy) =>
      browserService.applySpacePolicy(spaceId, policy),
    close: () => {
      void browserService.closeAll();
      getSharedUserChromeService().close();
    },
  };
}
