import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { scopedBrowserSessionId } from "@designpod/canvas-contracts/browser-protocol";
import type {
  DesignSystemExtractInput,
  DesignSystemImportInput,
  DesignSystemPatchInput,
} from "@designpod/canvas-contracts/design-system";
import type { Actor } from "@designpod/contracts";
import { bestEffort } from "@designpod/logging";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import {
  DesignSystemReferencedError,
  extractDesignSystemAsset,
  LoomDesignSystemStore,
  localizeDesignSystemAsset,
  localizeDesignSystemSummary,
  resolveDesignSystemsMirrorBase,
} from "@designpod/studio-engine/design-system";
import { CloudSearchHttpError } from "@designpod/studio-engine/inspiration/cloud-search-client";
import {
  assertOutboundHttpUrl,
  fetchPublicResource,
  shouldAllowPrivateOutboundUrls,
} from "@designpod/studio-engine/inspiration/public-fetch";
import type { Context, Hono } from "hono";

export interface MountLoomDesignSystemRoutesDeps {
  readonly engineDataRoot: string;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly findCanvasReferences?: (spaceId: string, designSystemId: string) => readonly string[];
  readonly runPersonalAssetPrompt?: (
    scope: { userId: string; spaceId: string },
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      maxTokens?: number | undefined;
      reasoning?: "off" | "low" | "medium" | "high" | undefined;
    },
  ) => Promise<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function scopedSpaceKey(spaceId: string): string {
  const clean = spaceId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 128);
  return clean || "default";
}

function extFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  return "jpg";
}

async function fetchImageUrlAsData(
  imageUrl: string,
): Promise<{ base64: string; mime: string; filename: string } | null> {
  if (!/^https?:\/\//i.test(imageUrl.trim())) return null;
  try {
    const safeUrl = (await assertOutboundHttpUrl(imageUrl.trim())).toString();
    let buf: Buffer;
    let mime: string;
    if (!shouldAllowPrivateOutboundUrls()) {
      const fetched = await fetchPublicResource(safeUrl, {
        maxBytes: 8 * 1024 * 1024,
        timeoutMs: 12_000,
        headers: { Accept: "image/webp,image/png,image/jpeg,image/*;q=0.8" },
      });
      buf = fetched.body;
      mime = fetched.contentType;
    } else {
      const res = await fetch(safeUrl, {
        signal: AbortSignal.timeout(12_000),
        referrerPolicy: "no-referrer",
        headers: { Accept: "image/webp,image/png,image/jpeg,image/*;q=0.8" },
      });
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ct.startsWith("image/")) return null;
      buf = Buffer.from(await res.arrayBuffer());
      mime = ct;
    }
    if (buf.byteLength === 0 || buf.byteLength > 8 * 1024 * 1024) return null;
    return {
      base64: buf.toString("base64"),
      mime,
      filename: `reference.${extFromMime(mime)}`,
    };
  } catch {
    return null;
  }
}

export function mountLoomDesignSystemRoutes(
  app: Hono,
  deps: MountLoomDesignSystemRoutesDeps,
): {
  readonly getStore: (spaceId: string) => LoomDesignSystemStore;
} {
  const stores = new Map<string, LoomDesignSystemStore>();
  const inflightMediaFetches = new Map<
    string,
    Promise<{ readonly bytes: Buffer; readonly contentType: string } | null>
  >();
  const getStore = (spaceId: string): LoomDesignSystemStore => {
    const key = scopedSpaceKey(spaceId);
    let store = stores.get(key);
    if (!store) {
      store = new LoomDesignSystemStore(join(deps.engineDataRoot, "design-systems", key));
      stores.set(key, store);
    }
    return store;
  };

  app.get("/api/loom/design-systems", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const rawGranularity = (c.req.query("granularity") ?? "site").trim().toLowerCase();
    const rawScope = (c.req.query("scope") ?? "all").trim().toLowerCase();
    const store = getStore(actor.spaceId);
    const granularity =
      rawGranularity === "all" ? "all" : rawGranularity === "section" ? "section" : "site";

    if (rawScope === "library" || rawScope === "custom") {
      const personal = store.listPersonal(granularity);
      return c.json({
        ok: true,
        assets: personal.map((item) => localizeDesignSystemSummary(item, locale)),
      });
    }

    if (rawScope === "market" || rawScope === "official") {
      const market = await store.searchMarket({ granularity, offset: 0, limit: 36 });
      return c.json({
        ok: true,
        assets: market.items.map((item) => localizeDesignSystemSummary(item, locale)),
        total: market.total,
        catalogTotal: market.catalogTotal,
        hasMore: market.hasMore,
      });
    }

    const result = await store.listWithMirror();
    const filtered =
      granularity === "all"
        ? result.assets
        : granularity === "section"
          ? result.assets.filter((item) => item.granularity === "section")
          : result.assets.filter((item) => item.granularity !== "section");
    return c.json({
      ok: true,
      assets: filtered.map((item) => localizeDesignSystemSummary(item, locale)),
    });
  });

  app.get("/api/loom/design-systems/search", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const store = getStore(actor.spaceId);

    const rawScope = (c.req.query("scope") ?? "market").trim().toLowerCase();
    const rawGranularity = (c.req.query("granularity") ?? "site").trim().toLowerCase();
    const granularity =
      rawGranularity === "all" ? "all" : rawGranularity === "section" ? "section" : "site";
    const rawTone = (c.req.query("tone") ?? "all").trim().toLowerCase();
    const tone = rawTone === "light" || rawTone === "dark" ? rawTone : "all";
    const rawOffset = Number.parseInt(c.req.query("offset") ?? "0", 10);
    const rawLimit = Number.parseInt(c.req.query("limit") ?? "36", 10);
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(60, rawLimit)) : 36;
    const includeCounts = c.req.query("includeCounts") !== "0";

    const queryInput = {
      q: c.req.query("q") ?? undefined,
      tag: c.req.query("tag") ?? undefined,
      tone,
      colorHue: c.req.query("colorHue") ?? undefined,
      domain: c.req.query("domain") ?? undefined,
      websiteCategory: c.req.query("websiteCategory") ?? undefined,
      style: c.req.query("style") ?? undefined,
      layout: c.req.query("layout") ?? undefined,
      fontStyle: c.req.query("fontStyle") ?? undefined,
      granularity,
      offset,
      limit,
      includeCounts,
    } as const;

    if (rawScope === "library" || rawScope === "custom") {
      const localRes = store.searchLocalPool(store.listPersonal("all"), queryInput);
      return c.json({
        ok: true,
        ...localRes,
        items: localRes.items.map((item) => localizeDesignSystemSummary(item, locale)),
      });
    }

    if (rawScope === "all") {
      const personalAll = store.searchLocalPool(store.listPersonal("all"), {
        ...queryInput,
        offset: 0,
        limit: 10_000,
        includeCounts: false,
      });
      const personalItems = personalAll.items;
      const personalTotal = personalItems.length;
      const personalCatalogTotal = personalAll.catalogTotal;
      const personalSlice =
        offset < personalTotal ? personalItems.slice(offset, offset + limit) : [];
      const marketOffset = Math.max(0, offset - personalTotal);
      const remainingLimit = Math.max(0, limit - personalSlice.length);
      const marketRes = await store.searchMarket({
        ...queryInput,
        offset: marketOffset,
        limit: Math.max(1, remainingLimit),
        includeCounts: queryInput.includeCounts,
      });
      const seen = new Set(personalSlice.map((item) => item.id));
      const marketSlice =
        remainingLimit > 0
          ? marketRes.items.filter((item) => !seen.has(item.id)).slice(0, remainingLimit)
          : [];
      const merged = [...personalSlice, ...marketSlice];
      const total = personalTotal + marketRes.total;
      const browsableTotal = personalTotal + marketRes.browsableTotal;
      const catalogTotal = personalCatalogTotal + marketRes.catalogTotal;
      const hasMore =
        offset + merged.length < browsableTotal &&
        (remainingLimit === 0 ? marketRes.total > 0 : marketSlice.length > 0 || marketRes.hasMore);
      return c.json({
        ok: true,
        ...marketRes,
        items: merged.map((item) => localizeDesignSystemSummary(item, locale)),
        total,
        browsableTotal,
        catalogTotal,
        offset,
        limit,
        hasMore,
      });
    }

    const marketRes = await store.searchMarket(queryInput);
    return c.json({
      ok: true,
      ...marketRes,
      items: marketRes.items.map((item) => localizeDesignSystemSummary(item, locale)),
    });
  });

  app.get("/api/loom/design-systems/media/:filename", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawName = c.req.param("filename");
    if (!/^[a-zA-Z0-9._-]+$/.test(rawName) || rawName === "." || rawName === "..") {
      return c.json({ ok: false, error: "Invalid filename" }, 400);
    }
    const spaceMedia = join(
      deps.engineDataRoot,
      "design-systems",
      scopedSpaceKey(actor.spaceId),
      "media",
      rawName,
    );
    const sharedMedia = join(deps.engineDataRoot, "design-systems", "shared-media", rawName);
    const filePath = existsSync(spaceMedia)
      ? spaceMedia
      : existsSync(sharedMedia)
        ? sharedMedia
        : null;

    const ext = extname(rawName).toLowerCase();
    const mime =
      ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : ext === ".svg"
            ? "image/svg+xml"
            : ext === ".avif"
              ? "image/avif"
              : "image/jpeg";

    if (filePath) {
      const info = await stat(filePath);
      if (!info.isFile()) {
        return c.json({ ok: false, error: "Not found" }, 404);
      }
      const etag = `W/"${info.size}-${Math.trunc(info.mtimeMs)}"`;
      const isPrivateSpaceFile = filePath === spaceMedia;
      const isImmutableShared = !isPrivateSpaceFile && /^v\d+-/.test(rawName);
      const headers = new Headers({
        "content-type": mime,
        etag,
        "x-content-type-options": "nosniff",
        "cache-control": isPrivateSpaceFile
          ? "private, max-age=3600"
          : isImmutableShared
            ? "public, max-age=31536000, immutable"
            : "public, max-age=3600",
        ...(mime === "image/svg+xml" ? { "content-security-policy": "sandbox" } : {}),
      });
      const ifNoneMatch = c.req.header("if-none-match");
      if (
        ifNoneMatch &&
        (ifNoneMatch === "*" || ifNoneMatch.split(",").some((t) => t.trim() === etag))
      ) {
        return new Response(null, { status: 304, headers });
      }
      const bytes = await readFile(filePath);
      return new Response(bytes, { status: 200, headers });
    }

    // Coalesced non-blocking read-through cloud mirror fallback (avoids duplicate fetches & sync I/O)
    const cdnBase = resolveDesignSystemsMirrorBase();
    if (cdnBase) {
      let pending = inflightMediaFetches.get(rawName);
      if (!pending) {
        pending = (async () => {
          try {
            const remoteRes = await fetch(`${cdnBase}/media/${encodeURIComponent(rawName)}`, {
              signal: AbortSignal.timeout(15_000),
            });
            if (!remoteRes.ok) return null;
            const buf = Buffer.from(await remoteRes.arrayBuffer());
            if (buf.byteLength === 0) return null;
            const contentType = remoteRes.headers.get("content-type") || mime;
            const sharedDir = join(deps.engineDataRoot, "design-systems", "shared-media");
            const tmpPath = `${sharedMedia}.${randomUUID().slice(0, 8)}.tmp`;
            try {
              await mkdir(sharedDir, { recursive: true });
              await writeFile(tmpPath, buf);
              await rename(tmpPath, sharedMedia);
            } catch {
              void bestEffort("design-systems.media-tmp-cleanup", unlink(tmpPath));
            }
            return { bytes: buf, contentType };
          } catch {
            return null;
          }
        })().finally(() => {
          inflightMediaFetches.delete(rawName);
        });
        inflightMediaFetches.set(rawName, pending);
      }

      const fetched = await pending;
      if (fetched) {
        const isImmutableShared = /^v\d+-/.test(rawName);
        return new Response(new Uint8Array(fetched.bytes), {
          status: 200,
          headers: {
            "content-type": fetched.contentType,
            "x-content-type-options": "nosniff",
            "cache-control": isImmutableShared
              ? "public, max-age=31536000, immutable"
              : "public, max-age=3600",
          },
        });
      }
    }

    return c.json({ ok: false, error: "Media not found" }, 404);
  });

  app.get("/api/loom/design-systems/:id", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const store = getStore(actor.spaceId);
    try {
      const asset = await store.getWithMirror(c.req.param("id"));
      if (!asset) return c.json({ ok: false, error: "Design system not found" }, 404);
      return c.json({ ok: true, asset: localizeDesignSystemAsset(asset, locale) });
    } catch (err) {
      if (err instanceof CloudSearchHttpError && err.status === 429) {
        return c.json(
          {
            ok: false,
            code: "quota_exceeded",
            ...(err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}),
            error: pickLoomText(
              locale,
              "当前小时查看完整设计规范已达上限（100 套/小时），请稍后再试",
              "Hourly full design system limit reached (100/hour). Please try again later.",
            ),
          },
          429,
        );
      }
      return c.json({ ok: false, error: "Failed to load design system" }, 502);
    }
  });

  app.get("/api/loom/design-systems/:id/similar", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const id = c.req.param("id");
    const rawLimit = Number.parseInt(c.req.query("limit") ?? "12", 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(24, rawLimit)) : 12;
    const store = getStore(actor.spaceId);
    const similar = await store.getSimilarWithCloud(id, limit);
    const items = similar.map((item) => localizeDesignSystemSummary(item, locale));
    return c.json({ ok: true, items });
  });

  app.get("/api/loom/design-systems/:id/export", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const store = getStore(actor.spaceId);
    const id = c.req.param("id");
    try {
      const asset = await store.getWithMirror(id);
      const bundle = asset ? store.exportBundleForAsset(asset) : store.exportBundle(id);
      if (!bundle) return c.json({ ok: false, error: "Design system not found" }, 404);
      return c.json({ ok: true, bundle });
    } catch (err) {
      if (err instanceof CloudSearchHttpError && err.status === 429) {
        return c.json(
          {
            ok: false,
            code: "quota_exceeded",
            ...(err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}),
            error: pickLoomText(
              locale,
              "当前小时导出完整设计规范已达上限（100 套/小时），请稍后再试",
              "Hourly full design system limit reached (100/hour). Please try again later.",
            ),
          },
          429,
        );
      }
      return c.json({ ok: false, error: "Failed to export design system" }, 502);
    }
  });

  app.post("/api/loom/design-systems/import", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.markdown !== "string" || !body.markdown.trim()) {
      return c.json({ ok: false, error: "markdown is required" }, 400);
    }
    const input: DesignSystemImportInput = {
      markdown: body.markdown,
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.source === "string" ? { source: body.source } : {}),
      ...(typeof body.liveUrl === "string" && body.liveUrl.trim()
        ? { liveUrl: body.liveUrl.trim() }
        : {}),
      ...(Array.isArray(body.tags)
        ? { tags: body.tags.filter((t): t is string => typeof t === "string") }
        : {}),
      ...(isRecord(body.facets)
        ? { facets: body.facets as DesignSystemImportInput["facets"] }
        : {}),
      ...(typeof body.coverImageUrl === "string" && body.coverImageUrl.trim()
        ? { coverImageUrl: body.coverImageUrl.trim() }
        : {}),
      ...(typeof body.brandIconUrl === "string" && body.brandIconUrl.trim()
        ? { brandIconUrl: body.brandIconUrl.trim() }
        : {}),
      ...(Array.isArray(body.previewFrames)
        ? { previewFrames: body.previewFrames as DesignSystemImportInput["previewFrames"] }
        : {}),
    };
    try {
      const store = getStore(actor.spaceId);
      const asset = store.importMarkdown(input);
      return c.json({ ok: true, asset }, 201);
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "Failed to import DESIGN.md" },
        400,
      );
    }
  });

  app.post("/api/loom/design-systems/extract", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.mode !== "string") {
      return c.json(
        {
          ok: false,
          error:
            "mode (url | browser-session | browser-snapshot | image | video | html) is required",
        },
        400,
      );
    }
    const input = body as unknown as DesignSystemExtractInput;
    const allowedModes = new Set([
      "url",
      "browser-session",
      "browser-snapshot",
      "image",
      "video",
      "html",
    ]);
    if (!allowedModes.has(input.mode)) {
      return c.json({ ok: false, error: `Unsupported extract mode: ${String(input.mode)}` }, 400);
    }
    if (input.mode === "browser-snapshot" && !input.snapshot?.url) {
      return c.json(
        { ok: false, error: "snapshot.url is required for browser-snapshot mode" },
        400,
      );
    }
    if (input.mode === "browser-session" && !input.sessionId) {
      return c.json({ ok: false, error: "sessionId is required for browser-session mode" }, 400);
    }
    if (input.mode === "url" && (!input.url || !/^https?:\/\//i.test(input.url.trim()))) {
      return c.json({ ok: false, error: "Valid http(s) url is required" }, 400);
    }
    if (input.mode === "html" && !input.html?.trim()) {
      return c.json({ ok: false, error: "html content is required for html mode" }, 400);
    }
    if (
      (input.mode === "image" || input.mode === "video") &&
      !input.base64 &&
      !(input.mode === "image" && input.imageUrl)
    ) {
      return c.json({ ok: false, error: "base64 media payload or imageUrl is required" }, 400);
    }

    const store = getStore(actor.spaceId);
    try {
      const result = await extractDesignSystemAsset({
        store,
        engineDataRoot: deps.engineDataRoot,
        spaceKey: scopedSpaceKey(actor.spaceId),
        input,
        locale,
        ...(input.mode === "browser-session" && input.sessionId
          ? { scopedBrowserSessionId: scopedBrowserSessionId(actor.spaceId, input.sessionId) }
          : {}),
        browserActor: "user",
        fetchImageUrl: fetchImageUrlAsData,
        ...(deps.runPersonalAssetPrompt
          ? {
              runMultimodalPrompt: (prompt, imagePaths, options) =>
                deps.runPersonalAssetPrompt!(
                  { userId: actor.userId, spaceId: actor.spaceId },
                  prompt,
                  imagePaths,
                  options,
                ),
            }
          : {}),
      });
      return c.json(
        {
          ok: true,
          asset: result.asset,
          extractedDepth: result.extractedDepth,
          ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
        },
        201,
      );
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : "Design system extraction failed",
        },
        500,
      );
    }
  });

  app.patch("/api/loom/design-systems/:id", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body)) return c.json({ ok: false, error: "Invalid JSON body" }, 400);
    const store = getStore(actor.spaceId);
    const id = c.req.param("id");
    const existing = store.get(id);
    if (!existing) {
      return c.json({ ok: false, error: "Design system not found" }, 404);
    }
    if (existing.isPreset) {
      return c.json(
        {
          ok: false,
          code: "preset_protected",
          error: pickLoomText(
            locale,
            "官方精选样板受保护，请先保存到个人资料库后再编辑",
            "Official featured presets are protected. Save a copy to your Library before editing.",
          ),
        },
        403,
      );
    }
    const updated = store.patch(id, body as DesignSystemPatchInput);
    if (!updated) return c.json({ ok: false, error: "Design system not found" }, 404);
    return c.json({ ok: true, asset: updated });
  });

  app.post("/api/loom/design-systems/:id/rollback", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.versionId !== "string" || !body.versionId.trim()) {
      return c.json({ ok: false, error: "versionId is required" }, 400);
    }
    const store = getStore(actor.spaceId);
    const id = c.req.param("id");
    const existing = store.get(id);
    if (!existing) return c.json({ ok: false, error: "Design system not found" }, 404);
    if (existing.isPreset) {
      return c.json(
        {
          ok: false,
          code: "preset_protected",
          error: pickLoomText(
            locale,
            "官方精选样板受保护，不可直接回滚版本",
            "Official featured presets are protected and cannot be rolled back directly.",
          ),
        },
        403,
      );
    }
    const rolled = store.rollbackVersion(id, body.versionId.trim());
    if (!rolled) return c.json({ ok: false, error: "Design system or version not found" }, 404);
    return c.json({ ok: true, asset: rolled });
  });

  app.delete("/api/loom/design-systems/:id", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const id = c.req.param("id");
    const force = c.req.query("force") === "1";
    const store = getStore(actor.spaceId);
    const referencedBy = deps.findCanvasReferences?.(actor.spaceId, id) ?? [];
    try {
      const res = store.remove(id, { referencedBy, force });
      if (!res.deleted) {
        if (res.reason === "preset_protected") {
          return c.json(
            {
              ok: false,
              error: pickLoomText(
                locale,
                "官方精选样板受保护，不可直接删除",
                "Official featured presets are protected and cannot be deleted directly",
              ),
              code: "preset_protected",
            },
            403,
          );
        }
        return c.json({ ok: false, error: "Design system not found" }, 404);
      }
      return c.json({ ok: true, deleted: true });
    } catch (err) {
      if (err instanceof DesignSystemReferencedError) {
        return c.json(
          {
            ok: false,
            error: err.message,
            code: "referenced_by_canvas",
            referencedBy: err.referencedBy,
          },
          409,
        );
      }
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "Delete failed" },
        500,
      );
    }
  });

  return { getStore };
}
