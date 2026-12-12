import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import type {
  DesignSystemExtractInput,
  DesignSystemImportInput,
  DesignSystemPatchInput,
} from "@designpod/canvas-contracts/design-system";
import {
  getSharedLoomBrowserService,
  sanitizeBrowserSessionId,
} from "@designpod/studio-engine/browser/agent-browser-service";
import type { WebEvalPayload } from "@designpod/studio-engine/design-system";
import {
  DesignSystemReferencedError,
  evidenceFromWebPayload,
  extractImageEvidence,
  extractVideoEvidence,
  extractWebViaAgentBrowser,
  LoomDesignSystemStore,
  localizeDesignSystemAsset,
  localizeDesignSystemSummary,
  renderDesignSystemV3Markdown,
  resolveDesignSystemsMirrorBase,
  WEB_EXTRACTION_DOM_SCRIPT,
  writeTempMediaFile,
} from "@designpod/studio-engine/design-system";
import {
  assertOutboundHttpUrl,
  fetchPublicResource,
  shouldAllowPrivateOutboundUrls,
} from "@designpod/studio-engine/inspiration/public-fetch";
import type { Actor } from "@designpod/contracts";
import type { Context, Hono } from "hono";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";

export interface MountLoomDesignSystemRoutesDeps {
  readonly engineDataRoot: string;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly findCanvasReferences?: (spaceId: string, designSystemId: string) => readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function scopedSpaceKey(spaceId: string): string {
  const clean = spaceId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 128);
  return clean || "default";
}

function scopedBrowserSessionId(spaceId: string, rawSessionId: string): string {
  const cleanSpace = sanitizeBrowserSessionId(spaceId).slice(0, 16);
  const cleanSession = sanitizeBrowserSessionId(rawSessionId);
  if (cleanSession.startsWith(`${cleanSpace}-`)) return cleanSession;
  return `${cleanSpace}-${cleanSession}`;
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

function saveCoverBase64ToSpaceMedia(
  engineDataRoot: string,
  spaceId: string,
  rawBase64: string | undefined,
): string | undefined {
  if (!rawBase64 || typeof rawBase64 !== "string") return undefined;
  const trimmed = rawBase64.trim();
  if (!trimmed) return undefined;
  let ext = "jpg";
  let cleanB64 = trimmed;
  const dataUrlMatch = /^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(trimmed);
  if (dataUrlMatch) {
    const rawExt = (dataUrlMatch[1] || "jpeg").toLowerCase();
    ext = rawExt.includes("png") ? "png" : rawExt.includes("webp") ? "webp" : "jpg";
    cleanB64 = dataUrlMatch[2] || "";
  }
  try {
    const bytes = Buffer.from(cleanB64, "base64");
    if (bytes.length < 256 || bytes.length > 15 * 1024 * 1024) return undefined;
    const mediaDir = join(engineDataRoot, "design-systems", scopedSpaceKey(spaceId), "media");
    mkdirSync(mediaDir, { recursive: true });
    const filename = `ds-cover-${randomUUID().slice(0, 10)}.${ext}`;
    writeFileSync(join(mediaDir, filename), bytes);
    return `/api/loom/design-systems/media/${filename}`;
  } catch {
    return undefined;
  }
}

function webEvalPayloadFromSnapshot(
  snapshot: NonNullable<DesignSystemExtractInput["snapshot"]>,
): WebEvalPayload {
  const colors = Array.isArray(snapshot.colors) ? snapshot.colors : [];
  const fonts = Array.isArray(snapshot.fonts) ? snapshot.fonts : [];
  const bgCandidates = colors
    .filter((c) => /背景|bg|surface|canvas/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(10, c.count || 10) }));
  const textCandidates = colors
    .filter((c) => /文字|text|ink|正文|标题/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(10, c.count || 10) }));
  const ctaCandidates = colors
    .filter((c) => /主色|按钮|强调|accent|cta|primary|brand/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(10, c.count || 10) }));
  const borderCandidates = colors
    .filter((c) => /边框|border|line|分割/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(5, c.count || 5) }));

  const fallbackAll = colors.map((c, idx) => ({
    key: c.hex,
    weight: Math.max(5, c.count || (colors.length - idx) * 10),
  }));
  const backgrounds = bgCandidates.length > 0 ? bgCandidates : fallbackAll.slice(0, 3);
  const texts = textCandidates.length > 0 ? textCandidates : fallbackAll.slice(0, 2);
  const ctas = ctaCandidates.length > 0 ? ctaCandidates : fallbackAll.slice(0, 3);

  const displayFonts = fonts
    .filter((f) => /display|heading|title|h1|h2/i.test(f.role))
    .map((f) => ({ key: f.family, weight: 20 }));
  const bodyFonts = fonts
    .filter((f) => /body|text|paragraph/i.test(f.role))
    .map((f) => ({ key: f.family, weight: 20 }));
  const monoFonts = fonts
    .filter((f) => /mono|code/i.test(f.role))
    .map((f) => ({ key: f.family, weight: 10 }));

  return {
    title: snapshot.title || snapshot.url,
    url: snapshot.url,
    bodyBg: backgrounds[0]?.key || "#FFFFFF",
    backgrounds,
    texts,
    ctas,
    borders: borderCandidates,
    displayFonts:
      displayFonts.length > 0
        ? displayFonts
        : fonts.slice(0, 1).map((f) => ({ key: f.family, weight: 15 })),
    bodyFonts:
      bodyFonts.length > 0
        ? bodyFonts
        : fonts.slice(0, 2).map((f) => ({ key: f.family, weight: 15 })),
    monoFonts,
    radii: { card: "16px", button: "9999px", input: "12px", image: "14px" },
    shadows: ["0 10px 28px rgba(12, 18, 24, 0.08)"],
    hasBackdropBlur: false,
    motionMs: 140,
    motionCurve: "ease-out",
  };
}

export function mountLoomDesignSystemRoutes(
  app: Hono,
  deps: MountLoomDesignSystemRoutesDeps,
): {
  readonly getStore: (spaceId: string) => LoomDesignSystemStore;
} {
  const stores = new Map<string, LoomDesignSystemStore>();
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
    const store = getStore(actor.spaceId);
    const result = await store.listWithMirror();
    return c.json({
      ok: true,
      assets: result.assets.map((item) => localizeDesignSystemSummary(item, locale)),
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
      const headers = new Headers({
        "content-type": mime,
        etag,
        "x-content-type-options": "nosniff",
        "cache-control": isPrivateSpaceFile ? "private, max-age=3600" : "public, max-age=3600",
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

    // Read-through cloud mirror fallback (shared default mirror or explicit env override)
    const cdnBase = resolveDesignSystemsMirrorBase();
    if (cdnBase) {
      try {
        const remoteRes = await fetch(`${cdnBase}/media/${encodeURIComponent(rawName)}`, {
          signal: AbortSignal.timeout(8_000),
        });
        if (remoteRes.ok) {
          const buf = Buffer.from(await remoteRes.arrayBuffer());
          try {
            mkdirSync(join(deps.engineDataRoot, "design-systems", "shared-media"), {
              recursive: true,
            });
            writeFileSync(sharedMedia, buf);
          } catch {
            // non-fatal disk cache miss
          }
          return new Response(buf, {
            status: 200,
            headers: {
              "content-type": remoteRes.headers.get("content-type") || mime,
              "cache-control": "public, max-age=3600",
            },
          });
        }
      } catch {
        // fall through to 404
      }
    }

    return c.json({ ok: false, error: "Media not found" }, 404);
  });

  app.get("/api/loom/design-systems/:id", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const store = getStore(actor.spaceId);
    const asset = await store.getWithMirror(c.req.param("id"));
    if (!asset) return c.json({ ok: false, error: "Design system not found" }, 404);
    return c.json({ ok: true, asset: localizeDesignSystemAsset(asset, locale) });
  });

  app.get("/api/loom/design-systems/:id/export", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const store = getStore(actor.spaceId);
    const id = c.req.param("id");
    await store.getWithMirror(id);
    const bundle = store.exportBundle(id);
    if (!bundle) return c.json({ ok: false, error: "Design system not found" }, 404);
    return c.json({ ok: true, bundle });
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
        { ok: false, error: "mode (url | browser-session | image | video) is required" },
        400,
      );
    }
    const input = body as unknown as DesignSystemExtractInput;
    const captureMode = input.captureMode === "deep" ? "deep" : "quick";
    const store = getStore(actor.spaceId);

    try {
      const coverImageUrl = saveCoverBase64ToSpaceMedia(
        deps.engineDataRoot,
        actor.spaceId,
        input.coverBase64,
      );

      if (input.mode === "browser-snapshot") {
        if (!input.snapshot?.url) {
          return c.json(
            { ok: false, error: "snapshot.url is required for browser-snapshot mode" },
            400,
          );
        }
        const start = Date.now();
        // Run full v2.4 DOM extractor (CSS Color 4 + CTA scoring + radii + shadows + motion + real typography)
        // when the URL is reachable, while keeping Electron's live cover screenshot & falling back cleanly
        // to the live Electron snapshot for login-gated/intranet pages.
        let evidence: ReturnType<typeof evidenceFromWebPayload>;
        const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
        try {
          if (!isTestEnv && /^https?:\/\//i.test(input.snapshot.url)) {
            const fullEvidence = await extractWebViaAgentBrowser(input.snapshot.url, {
              captureMode,
            });
            evidence = {
              ...fullEvidence,
              title: input.snapshot.title || fullEvidence.title,
            };
          } else {
            throw new Error("use snapshot");
          }
        } catch {
          const webPayload = webEvalPayloadFromSnapshot(input.snapshot);
          evidence = evidenceFromWebPayload(webPayload, Math.max(80, Date.now() - start), {
            captureMode,
          });
        }
        const v3Markdown = renderDesignSystemV3Markdown(evidence, {
          name: input.name,
          liveUrl: /^https?:\/\//i.test(input.snapshot.url) ? input.snapshot.url : undefined,
          tags: input.tags ?? [pickLoomText(locale, "浏览器提取", "Browser extract")],
        });
        const asset = store.importMarkdown({
          markdown: v3Markdown,
          name: input.name,
          source: input.snapshot.url,
          ...(/^https?:\/\//i.test(input.snapshot.url) ? { liveUrl: input.snapshot.url } : {}),
          ...(coverImageUrl
            ? {
                coverImageUrl,
                previewFrames: [
                  { url: coverImageUrl, label: pickLoomText(locale, "首屏 Hero", "Hero"), scrollRatio: 0 },
                ],
              }
            : {}),
        });
        return c.json({ ok: true, asset }, 201);
      }

      if (input.mode === "browser-session") {
        if (!input.sessionId) {
          return c.json(
            { ok: false, error: "sessionId is required for browser-session mode" },
            400,
          );
        }
        const start = Date.now();
        const browserService = getSharedLoomBrowserService(deps.engineDataRoot);
        const scopedId = scopedBrowserSessionId(actor.spaceId, input.sessionId);
        const evaluated = await browserService.evaluateReadOnly<WebEvalPayload>(
          scopedId,
          `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`,
          locale,
        );
        let sessionCoverUrl = coverImageUrl;
        if (!sessionCoverUrl) {
          try {
            const shot = await browserService.captureScreenshot(scopedId, {
              fullPage: false,
              actor: "user",
              locale,
            });
            sessionCoverUrl = saveCoverBase64ToSpaceMedia(
              deps.engineDataRoot,
              actor.spaceId,
              `data:image/png;base64,${shot.bytes.toString("base64")}`,
            );
          } catch {
            // Cover screenshot is optional; never fail extraction
          }
        }
        const evidence = evidenceFromWebPayload(
          { ...evaluated.result, url: evaluated.url, title: evaluated.title },
          Date.now() - start,
          { captureMode },
        );
        const v3Markdown = renderDesignSystemV3Markdown(evidence, {
          name: input.name,
          liveUrl: /^https?:\/\//i.test(evaluated.url) ? evaluated.url : undefined,
          tags: input.tags ?? [pickLoomText(locale, "浏览器提取", "Browser extract")],
        });
        const asset = store.importMarkdown({
          markdown: v3Markdown,
          name: input.name,
          source: evaluated.url,
          ...(/^https?:\/\//i.test(evaluated.url) ? { liveUrl: evaluated.url } : {}),
          ...(sessionCoverUrl
            ? {
                coverImageUrl: sessionCoverUrl,
                previewFrames: [
                  { url: sessionCoverUrl, label: pickLoomText(locale, "首屏 Hero", "Hero"), scrollRatio: 0 },
                ],
              }
            : {}),
        });
        return c.json({ ok: true, asset }, 201);
      }

      if (input.mode === "url") {
        if (!input.url || !/^https?:\/\//i.test(input.url.trim())) {
          return c.json({ ok: false, error: "Valid http(s) url is required" }, 400);
        }
        const targetUrl = input.url.trim();
        let resolvedCoverUrl = coverImageUrl;
        let fetchedCover: { base64: string; mime: string; filename: string } | null = null;
        if (!resolvedCoverUrl && input.imageUrl && /^https?:\/\//i.test(input.imageUrl.trim())) {
          fetchedCover = await fetchImageUrlAsData(input.imageUrl);
          if (fetchedCover) {
            resolvedCoverUrl = saveCoverBase64ToSpaceMedia(
              deps.engineDataRoot,
              actor.spaceId,
              `data:${fetchedCover.mime};base64,${fetchedCover.base64}`,
            );
          }
        }
        let localShotPath: string | undefined;
        let localShotUrl: string | undefined;
        if (!resolvedCoverUrl) {
          const mediaDir = join(
            deps.engineDataRoot,
            "design-systems",
            scopedSpaceKey(actor.spaceId),
            "media",
          );
          mkdirSync(mediaDir, { recursive: true });
          const shotFilename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
          localShotPath = join(mediaDir, shotFilename);
          localShotUrl = `/api/loom/design-systems/media/${shotFilename}`;
        }
        try {
          const evidence = await extractWebViaAgentBrowser(targetUrl, {
            captureMode,
            ...(localShotPath ? { screenshotPath: localShotPath } : {}),
          });
          if (!resolvedCoverUrl && localShotPath && localShotUrl && existsSync(localShotPath)) {
            resolvedCoverUrl = localShotUrl;
          }
          const v3Markdown = renderDesignSystemV3Markdown(evidence, {
            name: input.name,
            liveUrl: targetUrl,
            tags: input.tags ?? [pickLoomText(locale, "网页提取", "Web extract")],
          });
          const asset = store.importMarkdown({
            markdown: v3Markdown,
            name: input.name,
            source: targetUrl,
            liveUrl: targetUrl,
            ...(resolvedCoverUrl
              ? {
                  coverImageUrl: resolvedCoverUrl,
                  previewFrames: [
                    { url: resolvedCoverUrl, label: pickLoomText(locale, "首屏 Hero", "Hero"), scrollRatio: 0 },
                  ],
                }
              : {}),
          });
          return c.json({ ok: true, asset }, 201);
        } catch (webErr) {
          // Graceful fallback: if live URL extraction fails (anti-bot / timeout), extract from cover screenshot
          const fallbackImg =
            fetchedCover ?? (input.imageUrl ? await fetchImageUrlAsData(input.imageUrl) : null);
          if (!fallbackImg) throw webErr;
          if (!resolvedCoverUrl) {
            resolvedCoverUrl = saveCoverBase64ToSpaceMedia(
              deps.engineDataRoot,
              actor.spaceId,
              `data:${fallbackImg.mime};base64,${fallbackImg.base64}`,
            );
          }
          const temp = writeTempMediaFile(fallbackImg.base64, fallbackImg.filename);
          try {
            const evidence = await extractImageEvidence(temp.filePath, {
              sourceLabel: targetUrl,
              captureMode,
            });
            const v3Markdown = renderDesignSystemV3Markdown(evidence, {
              name: input.name,
              liveUrl: targetUrl,
              tags: input.tags ?? [
                pickLoomText(locale, "网页提取", "Web extract"),
                pickLoomText(locale, "视觉降级提取", "Visual fallback"),
              ],
            });
            const asset = store.importMarkdown({
              markdown: v3Markdown,
              name: input.name,
              source: targetUrl,
              liveUrl: targetUrl,
              ...(resolvedCoverUrl
                ? {
                    coverImageUrl: resolvedCoverUrl,
                    previewFrames: [
                      { url: resolvedCoverUrl, label: pickLoomText(locale, "首屏 Hero", "Hero"), scrollRatio: 0 },
                    ],
                  }
                : {}),
            });
            return c.json({ ok: true, asset }, 201);
          } finally {
            temp.cleanup();
          }
        }
      }

      if (input.mode === "image" || input.mode === "video") {
        let base64Payload = input.base64;
        let resolvedFilename = input.filename;
        let resolvedCoverUrl = coverImageUrl;
        if (!base64Payload && input.mode === "image" && input.imageUrl) {
          const fetched = await fetchImageUrlAsData(input.imageUrl);
          if (fetched) {
            base64Payload = fetched.base64;
            resolvedFilename = resolvedFilename || fetched.filename;
            if (!resolvedCoverUrl) {
              resolvedCoverUrl = saveCoverBase64ToSpaceMedia(
                deps.engineDataRoot,
                actor.spaceId,
                `data:${fetched.mime};base64,${fetched.base64}`,
              );
            }
          }
        }
        if (!base64Payload) {
          return c.json({ ok: false, error: "base64 media payload or imageUrl is required" }, 400);
        }
        const temp = writeTempMediaFile(
          base64Payload,
          resolvedFilename || (input.mode === "image" ? "reference.png" : "reference.mp4"),
        );
        try {
          const evidence =
            input.mode === "image"
              ? await extractImageEvidence(temp.filePath, {
                  sourceLabel: resolvedFilename || "uploaded-image",
                  captureMode,
                })
              : await extractVideoEvidence(temp.filePath, {
                  sourceLabel: resolvedFilename || "uploaded-video",
                  captureMode,
                });
          const v3Markdown = renderDesignSystemV3Markdown(evidence, {
            name: input.name,
            tags: input.tags ?? [
              input.mode === "image"
                ? pickLoomText(locale, "图片提取", "Image extract")
                : pickLoomText(locale, "视频提取", "Video extract"),
            ],
          });
          const asset = store.importMarkdown({
            markdown: v3Markdown,
            name: input.name,
            source:
              resolvedFilename || (input.mode === "image" ? "uploaded-image" : "uploaded-video"),
            ...(resolvedCoverUrl
              ? {
                  coverImageUrl: resolvedCoverUrl,
                  previewFrames: [
                    {
                      url: resolvedCoverUrl,
                      label: pickLoomText(locale, "参考视觉", "Reference visual"),
                      scrollRatio: 0,
                    },
                  ],
                }
              : {}),
          });
          return c.json({ ok: true, asset }, 201);
        } finally {
          temp.cleanup();
        }
      }

      return c.json({ ok: false, error: `Unsupported extract mode: ${String(input.mode)}` }, 400);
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
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body)) return c.json({ ok: false, error: "Invalid JSON body" }, 400);
    const store = getStore(actor.spaceId);
    const id = c.req.param("id");
    await store.getWithMirror(id);
    const updated = store.patch(id, body as DesignSystemPatchInput);
    if (!updated) return c.json({ ok: false, error: "Design system not found" }, 404);
    return c.json({ ok: true, asset: updated });
  });

  app.post("/api/loom/design-systems/:id/rollback", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => ({}));
    if (!isRecord(body) || typeof body.versionId !== "string" || !body.versionId.trim()) {
      return c.json({ ok: false, error: "versionId is required" }, 400);
    }
    const store = getStore(actor.spaceId);
    const id = c.req.param("id");
    await store.getWithMirror(id);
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
