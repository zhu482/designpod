import { join, resolve } from "node:path";
import type { Actor } from "@designpod/contracts";
import type { LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine/locale-utils";
import {
  getExternalDocStatus,
  importExternalFeishuDoc,
  publishExternalFeishuDoc,
} from "@designpod/studio-engine/text-engine";
import type { Context, Hono } from "hono";

export interface MountLoomExternalDocRoutesDeps {
  readonly dataDir: string;
  readonly canvasStore: LoomCanvasStore;
  readonly appCliManager: LoomAppCliManager;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) {
    return null;
  }
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || null;
}

function workspaceRootFor(dataDir: string, spaceId: string, agentId: string): string {
  const cleanSpace = sanitizeSegment(spaceId) ?? "default";
  return join(resolve(dataDir), "loom-workspaces", cleanSpace, agentId);
}

export function mountLoomExternalDocRoutes(app: Hono, deps: MountLoomExternalDocRoutesDeps): void {
  app.get("/api/loom/agents/:agentId/canvas/external-doc/link", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const filePath = c.req.query("path")?.trim() ?? "";
    const workspaceRoot = workspaceRootFor(deps.dataDir, actor.spaceId, cleanAgent);
    const status = await getExternalDocStatus({
      appCliManager: deps.appCliManager,
      workspaceRoot,
      filePath,
    });
    return c.json({ ok: true, ...status });
  });

  app.post("/api/loom/agents/:agentId/canvas/external-doc/import", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid request body" }, 400);
    }
    const appId = typeof body.app === "string" ? body.app.trim().toLowerCase() : "feishu";
    if (appId !== "feishu") {
      return c.json(
        {
          ok: false,
          error: pickLoomText(
            locale,
            "当前最小闭环仅支持飞书文档（feishu）导入",
            'Only "feishu" is currently supported for external document import',
          ),
        },
        400,
      );
    }
    const docUrl = typeof body.docUrl === "string" ? body.docUrl.trim() : "";
    if (!docUrl) {
      return c.json(
        {
          ok: false,
          error: pickLoomText(locale, "请提供飞书文档链接或文档标识", "docUrl is required"),
        },
        400,
      );
    }

    const cleanSpace = sanitizeSegment(actor.spaceId) ?? "default";
    const agentKey = `${cleanSpace}::${cleanAgent}`;
    const workspaceRoot = workspaceRootFor(deps.dataDir, actor.spaceId, cleanAgent);

    const result = await importExternalFeishuDoc({
      appCliManager: deps.appCliManager,
      canvasStore: deps.canvasStore,
      agentKey,
      workspaceRoot,
      docUrl,
      ...(typeof body.targetPath === "string" && body.targetPath.trim()
        ? { targetPath: body.targetPath.trim() }
        : {}),
    });

    if (!result.ok) {
      return c.json(result, result.needsConnect ? 409 : 502);
    }
    return c.json(result);
  });

  app.post("/api/loom/agents/:agentId/canvas/external-doc/publish", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid request body" }, 400);
    }
    const appId = typeof body.app === "string" ? body.app.trim().toLowerCase() : "feishu";
    if (appId !== "feishu") {
      return c.json(
        {
          ok: false,
          error: pickLoomText(
            locale,
            "当前最小闭环仅支持发布到飞书文档（feishu）",
            'Only "feishu" is currently supported for external document publish',
          ),
        },
        400,
      );
    }
    const filePath = typeof body.filePath === "string" ? body.filePath.trim() : "";
    if (!filePath) {
      return c.json({ ok: false, error: "filePath is required" }, 400);
    }

    const cleanSpace = sanitizeSegment(actor.spaceId) ?? "default";
    const agentKey = `${cleanSpace}::${cleanAgent}`;
    const workspaceRoot = workspaceRootFor(deps.dataDir, actor.spaceId, cleanAgent);
    const mode = body.mode === "create" || body.mode === "update" ? body.mode : undefined;

    try {
      const result = await publishExternalFeishuDoc({
        appCliManager: deps.appCliManager,
        canvasStore: deps.canvasStore,
        agentKey,
        workspaceRoot,
        filePath,
        ...(typeof body.title === "string" && body.title.trim()
          ? { title: body.title.trim() }
          : {}),
        ...(mode ? { mode } : {}),
        ...(typeof body.targetDocUrl === "string" && body.targetDocUrl.trim()
          ? { targetDocUrl: body.targetDocUrl.trim() }
          : {}),
        ...(typeof body.coverImagePath === "string" && body.coverImagePath.trim()
          ? { coverImagePath: body.coverImagePath.trim() }
          : {}),
        ...(typeof body.parentToken === "string" && body.parentToken.trim()
          ? { parentToken: body.parentToken.trim() }
          : {}),
      });

      if (!result.ok) {
        return c.json(result, result.needsConnect ? 409 : 502);
      }
      return c.json(result);
    } catch (error) {
      return c.json(
        {
          ok: false,
          app: "feishu",
          error: error instanceof Error ? error.message : "Failed to publish document",
        },
        500,
      );
    }
  });
}
