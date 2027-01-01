import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import type {
  DesignSystemAsset,
  DesignSystemCaptureMode,
  DesignSystemDepth,
  DesignSystemExtractInput,
  DesignSystemPreviewFrame,
} from "@designpod/canvas-contracts/design-system";
import { getSharedLoomBrowserService } from "../browser/agent-browser-service.js";
import { pickLoomText } from "../locale-utils.js";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import type {
  ExtractedDesignEvidence,
  WebDeepFrameRecord,
  WebDeepStructureBundle,
  WebEvalPayload,
} from "./preprocessors.js";
import {
  evidenceFromWebPayload,
  extractHtmlEvidence,
  extractImageEvidence,
  extractVideoEvidence,
  extractWebDeepCaptureViaAgentBrowser,
  renderDesignSystemV6VisualMarkdown,
  WEB_DEEP_STRUCTURE_SCRIPT,
  WEB_EXTRACTION_DOM_SCRIPT,
  webEvalPayloadFromSnapshot,
  writeTempMediaFile,
} from "./preprocessors.js";
import type { LoomDesignSystemStore } from "./store.js";
import { buildV7FullDistillationPrompt, buildV7RepairPrompt } from "./v7-distill.prompt.js";
import { buildPaletteSummary, classifyMotionPrimitives } from "./v7-motion-metrics.js";
import { validateDistilledFullMarkdown } from "./v7-validator.js";

const execFileAsync = promisify(execFile);

export interface RemoteImagePayload {
  readonly base64: string;
  readonly mime: string;
  readonly filename: string;
}

export type DesignSystemMultimodalRunner = (
  prompt: string,
  imagePaths?: readonly string[],
  options?: {
    readonly maxTokens?: number;
    readonly reasoning?: "off" | "low" | "medium" | "high";
  },
) => Promise<string>;

export interface ExtractDesignSystemRequest {
  readonly store: LoomDesignSystemStore;
  readonly engineDataRoot: string;
  readonly spaceKey: string;
  readonly input: DesignSystemExtractInput;
  readonly locale?: string;
  /** Optional local file path (for Chat tools extracting workspace image/video/html files). */
  readonly localFilePath?: string;
  /** Optional source label override persisted on the asset. */
  readonly sourceOverride?: string;
  /** Scoped browser session ID when mode is `browser-session`. */
  readonly scopedBrowserSessionId?: string;
  readonly browserActor?: "user" | "ai";
  /** Optional extra tags prepended to mode tags (e.g., ["对话提取"]). */
  readonly extraTags?: readonly string[];
  /** Optional fetcher for remote `imageUrl` payloads (SSRF-guarded by API caller). */
  readonly fetchImageUrl?: (imageUrl: string) => Promise<RemoteImagePayload | null>;
  /** Optional multimodal LLM runner enabling `captureMode: "deep"` -> `v7.7 full` capsule synthesis. */
  readonly runMultimodalPrompt?: DesignSystemMultimodalRunner;
}

export interface ExtractDesignSystemResult {
  readonly asset: DesignSystemAsset;
  readonly evidence: ExtractedDesignEvidence;
  readonly extractedDepth: DesignSystemDepth;
  readonly fallbackReason?: string;
}

function designSystemMediaDir(engineDataRoot: string, spaceKey: string): string {
  const dir = join(engineDataRoot, "design-systems", spaceKey, "media");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function saveCoverBase64ToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  rawBase64: string | undefined,
): { readonly url: string; readonly absPath: string } | undefined {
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
    if (bytes.length < 64 || bytes.length > 15 * 1024 * 1024) return undefined;
    const mediaDir = designSystemMediaDir(engineDataRoot, spaceKey);
    const filename = `ds-cover-${randomUUID().slice(0, 10)}.${ext}`;
    const absPath = join(mediaDir, filename);
    writeFileSync(absPath, bytes);
    return { url: `/api/loom/design-systems/media/${filename}`, absPath };
  } catch {
    return undefined;
  }
}

function copyLocalImageToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  absImagePath: string,
): { readonly url: string; readonly absPath: string } | undefined {
  try {
    const mediaDir = designSystemMediaDir(engineDataRoot, spaceKey);
    const rawExt = extname(absImagePath).toLowerCase();
    const ext = rawExt && [".png", ".jpg", ".jpeg", ".webp"].includes(rawExt) ? rawExt : ".png";
    const filename = `ds-cover-${randomUUID().slice(0, 10)}${ext}`;
    const dest = join(mediaDir, filename);
    copyFileSync(absImagePath, dest);
    return { url: `/api/loom/design-systems/media/${filename}`, absPath: dest };
  } catch {
    return undefined;
  }
}

async function extractVideoCoverToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  absVideoPath: string,
): Promise<{ readonly url: string; readonly absPath: string } | undefined> {
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const mediaDir = designSystemMediaDir(engineDataRoot, spaceKey);
    const filename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
    const outPath = join(mediaDir, filename);
    await execFileAsync(
      ffmpegBin,
      ["-v", "error", "-y", "-i", absVideoPath, "-frames:v", "1", outPath],
      { timeout: 15_000 },
    );
    return existsSync(outPath)
      ? { url: `/api/loom/design-systems/media/${filename}`, absPath: outPath }
      : undefined;
  } catch {
    return undefined;
  }
}

function unwrapMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:markdown|md)?\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  const inner = fenced ? fenced[1]!.trim() : trimmed;
  const fmIdx = inner.indexOf("---\n");
  if (fmIdx > 0 && fmIdx < 120) {
    return inner.slice(fmIdx).trim();
  }
  return inner;
}

/**
 * Backwards-compatible alias for the upgraded V7.7 + V6.0 full-capsule deterministic QA gate.
 */
export const validateDistilledV6FullMarkdown = validateDistilledFullMarkdown;

function persistDeepPreviewFrames(
  engineDataRoot: string,
  spaceKey: string,
  cover: { readonly url: string; readonly absPath: string } | undefined,
  coverLabel: string,
  frameRecords: readonly WebDeepFrameRecord[],
): readonly DesignSystemPreviewFrame[] | undefined {
  const frames: DesignSystemPreviewFrame[] = [];
  const seenPaths = new Set<string>();
  const hasHeroCover = Boolean(cover);
  if (cover) {
    frames.push({ url: cover.url, label: coverLabel, scrollRatio: 0 });
    seenPaths.add(cover.absPath);
  }
  for (const rec of frameRecords) {
    if (!existsSync(rec.path) || seenPaths.has(rec.path)) continue;
    // Avoid duplicating Hero (`scrollRatio === 0`) when a clean cover frame is already persisted.
    if (hasHeroCover && rec.scrollRatio === 0 && rec.yVh === 0) continue;
    seenPaths.add(rec.path);
    const copied = copyLocalImageToDesignSystemMedia(engineDataRoot, spaceKey, rec.path);
    if (!copied) continue;
    frames.push({
      url: copied.url,
      label: rec.label || `y=${rec.yVh}vh`,
      scrollRatio: rec.scrollRatio,
    });
  }
  return frames.length > 0 ? frames : undefined;
}

function mergeTags(
  extraTags: readonly string[] | undefined,
  explicitTags: readonly string[] | undefined,
  fallbackTags: readonly string[],
): string[] {
  const base = explicitTags && explicitTags.length > 0 ? explicitTags : fallbackTags;
  return Array.from(new Set([...(extraTags ?? []), ...base].filter(Boolean)));
}

/**
 * Unified Design System Extraction Engine (Single Source of Truth for API routes, Chat tools,
 * Browser canvas card, Browser detail workspace, Inspiration gallery, MCP server, and local HTML).
 *
 * - Always produces a deterministic baseline (`loom.design-system/v6`, `depth: "visual"`).
 * - `url` / `browser-session` / `browser-snapshot` / `html` default to `captureMode: "deep"`,
 *   distilling a full multi-act `loom.design-system/v7` (`schema_version: "7.0"`, `depth: "full"`)
 *   capsule with hard QA + repair, gracefully falling back to the visual baseline if unavailable.
 */
/**
 * Single Source of Truth for extraction depth policy across EVERY product & CLI entry point:
 * - Web / browser / HTML modes default to `"deep"` (full V7.7 capsule) unless caller explicitly
 *   requests `"quick"`.
 * - Pure static image / video modes default to `"quick"` (deterministic visual tokens).
 */
export function resolveDefaultCaptureMode(
  mode: DesignSystemExtractInput["mode"],
  explicit?: DesignSystemCaptureMode,
): DesignSystemCaptureMode {
  if (explicit === "quick" || explicit === "deep") return explicit;
  return mode === "image" || mode === "video" ? "quick" : "deep";
}

export async function extractDesignSystemAsset(
  req: ExtractDesignSystemRequest,
): Promise<ExtractDesignSystemResult> {
  const { store, engineDataRoot, spaceKey, input, locale } = req;
  const captureMode = resolveDefaultCaptureMode(input.mode, input.captureMode);
  const initialCover = saveCoverBase64ToDesignSystemMedia(
    engineDataRoot,
    spaceKey,
    input.coverBase64,
  );
  const cleanupDirs: string[] = [];

  try {
    let evidence: ExtractedDesignEvidence;
    let resolvedSource: string;
    let resolvedLiveUrl: string | undefined;
    let resolvedCover = initialCover;
    let coverLabel = pickLoomText(locale, "首屏 Hero", "Hero");
    let modeFallbackTags: string[];
    let deepStructure: WebDeepStructureBundle | undefined;
    let deepHtmlSource: string | undefined;
    let deepFramePaths: string[] = [];
    let deepFrameRecords: WebDeepFrameRecord[] = [];
    let supportsDeepFull = false;

    if (input.mode === "html") {
      let rawHtml = input.html?.trim() || "";
      if (!rawHtml && req.localFilePath && existsSync(req.localFilePath)) {
        rawHtml = readFileSync(req.localFilePath, "utf8").trim();
      }
      if (!rawHtml) {
        throw new Error("html content or local HTML file path is required for html mode");
      }
      const sourceLabel =
        req.sourceOverride ||
        input.sourceLabel ||
        (req.localFilePath ? basename(req.localFilePath) : "local-html");
      evidence = extractHtmlEvidence(rawHtml, {
        sourceLabel,
        ...(input.name ? { name: input.name } : {}),
        captureMode,
      });
      resolvedSource = sourceLabel;
      coverLabel = pickLoomText(locale, "网页首屏视觉", "Webpage Hero Visual");
      modeFallbackTags = [pickLoomText(locale, "网页代码提取", "HTML extract")];
      deepHtmlSource = rawHtml;
      supportsDeepFull = true;
    } else if (input.mode === "browser-snapshot") {
      if (!input.snapshot?.url) {
        throw new Error("snapshot.url is required for browser-snapshot mode");
      }
      const start = Date.now();
      const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
      const isHttpUrl = /^https?:\/\//i.test(input.snapshot.url);
      if (isHttpUrl) resolvedLiveUrl = input.snapshot.url;
      resolvedSource = req.sourceOverride || input.snapshot.url;
      modeFallbackTags = [pickLoomText(locale, "浏览器提取", "Browser extract")];
      supportsDeepFull = true;

      try {
        if (!isTestEnv && isHttpUrl) {
          const deepDir =
            captureMode === "deep" ? mkdtempSync(join(tmpdir(), "loom-ds-deep-")) : undefined;
          if (deepDir) cleanupDirs.push(deepDir);
          const deepRes = await extractWebDeepCaptureViaAgentBrowser(input.snapshot.url, {
            captureMode,
            ...(deepDir ? { deepFramesDir: deepDir } : {}),
          });
          evidence = {
            ...deepRes.evidence,
            title: input.snapshot.title || deepRes.evidence.title,
          };
          deepStructure = deepRes.structure;
          deepFramePaths = [...deepRes.framePaths];
          deepFrameRecords = [...(deepRes.frameRecords ?? [])];
        } else {
          throw new Error("use snapshot");
        }
      } catch {
        const webPayload = webEvalPayloadFromSnapshot(input.snapshot);
        evidence = evidenceFromWebPayload(webPayload, Math.max(80, Date.now() - start), {
          captureMode,
        });
      }
      // Only prepend snapshot cover when headless deep capture yielded no frames (e.g. login-gated page).
      if (deepFramePaths.length === 0 && resolvedCover?.absPath) {
        deepFramePaths.unshift(resolvedCover.absPath);
      }
    } else if (input.mode === "browser-session") {
      const sessionId = req.scopedBrowserSessionId || input.sessionId;
      if (!sessionId) {
        throw new Error("sessionId is required for browser-session mode");
      }
      const start = Date.now();
      const browserService = getSharedLoomBrowserService(engineDataRoot);
      const evaluated = await browserService.evaluateReadOnly<WebEvalPayload>(
        sessionId,
        `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`,
        locale,
      );
      if (captureMode === "deep") {
        try {
          const structEval = await browserService.evaluateReadOnly<WebDeepStructureBundle>(
            sessionId,
            `JSON.stringify(${WEB_DEEP_STRUCTURE_SCRIPT})`,
            locale,
          );
          deepStructure = structEval.result;
        } catch {
          // Best-effort deep structure capture
        }
      }
      if (!resolvedCover) {
        try {
          const shot = await browserService.captureScreenshot(sessionId, {
            fullPage: false,
            actor: req.browserActor ?? "user",
            locale,
          });
          resolvedCover = saveCoverBase64ToDesignSystemMedia(
            engineDataRoot,
            spaceKey,
            `data:image/png;base64,${shot.bytes.toString("base64")}`,
          );
        } catch {
          // Cover screenshot is optional
        }
      }
      evidence = evidenceFromWebPayload(
        { ...evaluated.result, url: evaluated.url, title: evaluated.title },
        Date.now() - start,
        { captureMode },
      );
      resolvedSource = req.sourceOverride || evaluated.url;
      if (/^https?:\/\//i.test(evaluated.url)) resolvedLiveUrl = evaluated.url;
      coverLabel = pickLoomText(locale, "浏览器视觉", "Browser Visual");
      modeFallbackTags = [pickLoomText(locale, "浏览器提取", "Browser extract")];
      if (resolvedCover?.absPath) deepFramePaths = [resolvedCover.absPath];
      // Best-effort multi-screen V7.7 keyframe capture for public URLs without scrolling the user's open tab.
      const isTestEnvSession = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
      const AUTH_WALL_RE = /\/(?:login|signin|sign-in|auth|sso|oauth)(?:[/?#]|$)/i;
      if (captureMode === "deep" && !isTestEnvSession && resolvedLiveUrl) {
        try {
          const deepDir = mkdtempSync(join(tmpdir(), "loom-ds-deep-"));
          cleanupDirs.push(deepDir);
          const deepRes = await extractWebDeepCaptureViaAgentBrowser(resolvedLiveUrl, {
            captureMode: "deep",
            deepFramesDir: deepDir,
          });
          const redirectedToAuthWall =
            !AUTH_WALL_RE.test(resolvedLiveUrl) &&
            Boolean(deepRes.structure?.finalUrl && AUTH_WALL_RE.test(deepRes.structure.finalUrl));
          if (!redirectedToAuthWall) {
            if (deepRes.structure) {
              deepStructure = deepRes.structure;
            }
            if (deepRes.framePaths.length > 0) {
              // Replace single live-tab cover with the clean overlay-free multi-screen V7.7 sweep
              // so Hero is never sent twice to the multimodal distiller.
              deepFramePaths = [...deepRes.framePaths];
            }
            if (deepRes.frameRecords && deepRes.frameRecords.length > 0) {
              deepFrameRecords = [...deepRes.frameRecords];
            }
          }
        } catch {
          // Keep live browser-session V7.7 probe + cover (essential for auth-gated / local pages).
        }
      }
      if (deepStructure && (!deepStructure.palette || !deepStructure.motionPrimitives)) {
        const palette = deepStructure.palette ?? buildPaletteSummary(deepStructure);
        const classified = classifyMotionPrimitives({
          motionLibsDetail: deepStructure.motionLibsDetail,
          canvases: deepStructure.canvases,
          layeredDepthStages: deepStructure.layeredDepthStages,
          stickyTracks: deepStructure.stickyTracks,
          videos: deepStructure.videos,
          scrollTriggers: deepStructure.scrollTriggers,
          opticalMasks: deepStructure.opticalMasks,
          selectorTransitions: deepStructure.selectorTransitions,
        });
        deepStructure = {
          ...deepStructure,
          palette,
          motionPrimitives: deepStructure.motionPrimitives ?? classified.motionPrimitives,
          parsedMotionTracks: deepStructure.parsedMotionTracks ?? classified.parsedMotionTracks,
        };
      }
      supportsDeepFull = true;
    } else if (input.mode === "url") {
      if (!input.url || !/^https?:\/\//i.test(input.url.trim())) {
        throw new Error("Valid http(s) url is required");
      }
      const targetUrl = input.url.trim();
      resolvedSource = req.sourceOverride || targetUrl;
      resolvedLiveUrl = targetUrl;
      coverLabel = pickLoomText(locale, "网页首屏视觉", "Webpage Hero Visual");
      modeFallbackTags = [pickLoomText(locale, "网页提取", "Web extract")];

      let fetchedCover: RemoteImagePayload | null = null;
      if (
        !resolvedCover &&
        input.imageUrl &&
        req.fetchImageUrl &&
        /^https?:\/\//i.test(input.imageUrl.trim())
      ) {
        fetchedCover = await req.fetchImageUrl(input.imageUrl.trim());
        if (fetchedCover) {
          resolvedCover = saveCoverBase64ToDesignSystemMedia(
            engineDataRoot,
            spaceKey,
            `data:${fetchedCover.mime};base64,${fetchedCover.base64}`,
          );
        }
      }

      let localShotPath: string | undefined;
      let localShotUrl: string | undefined;
      if (!resolvedCover) {
        const mediaDir = designSystemMediaDir(engineDataRoot, spaceKey);
        const shotFilename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
        localShotPath = join(mediaDir, shotFilename);
        localShotUrl = `/api/loom/design-systems/media/${shotFilename}`;
      }
      const deepDir =
        captureMode === "deep" ? mkdtempSync(join(tmpdir(), "loom-ds-deep-")) : undefined;
      if (deepDir) cleanupDirs.push(deepDir);

      try {
        const deepRes = await extractWebDeepCaptureViaAgentBrowser(targetUrl, {
          captureMode,
          ...(!deepDir && localShotPath ? { screenshotPath: localShotPath } : {}),
          ...(deepDir ? { deepFramesDir: deepDir } : {}),
        });
        evidence = deepRes.evidence;
        deepStructure = deepRes.structure;
        deepFramePaths = [...deepRes.framePaths];
        deepFrameRecords = [...(deepRes.frameRecords ?? [])];
        if (!resolvedCover) {
          if (deepFrameRecords[0]?.path && existsSync(deepFrameRecords[0].path)) {
            resolvedCover = copyLocalImageToDesignSystemMedia(
              engineDataRoot,
              spaceKey,
              deepFrameRecords[0].path,
            );
          } else if (localShotPath && localShotUrl && existsSync(localShotPath)) {
            resolvedCover = { url: localShotUrl, absPath: localShotPath };
          }
        }
        supportsDeepFull = true;
      } catch (webErr) {
        const fallbackImg =
          fetchedCover ??
          (input.imageUrl && req.fetchImageUrl ? await req.fetchImageUrl(input.imageUrl) : null);
        if (!fallbackImg) throw webErr;
        if (!resolvedCover) {
          resolvedCover = saveCoverBase64ToDesignSystemMedia(
            engineDataRoot,
            spaceKey,
            `data:${fallbackImg.mime};base64,${fallbackImg.base64}`,
          );
        }
        const temp = writeTempMediaFile(fallbackImg.base64, fallbackImg.filename);
        cleanupDirs.push(temp.dir);
        evidence = await extractImageEvidence(temp.filePath, {
          sourceLabel: targetUrl,
          captureMode,
        });
        modeFallbackTags = [
          pickLoomText(locale, "网页提取", "Web extract"),
          pickLoomText(locale, "视觉降级提取", "Visual fallback"),
        ];
        supportsDeepFull = false;
      }
    } else if (input.mode === "image" || input.mode === "video") {
      let filePathToAnalyze = req.localFilePath;
      let resolvedFilename = input.filename;
      if (filePathToAnalyze && existsSync(filePathToAnalyze)) {
        resolvedFilename = resolvedFilename || basename(filePathToAnalyze);
        if (!resolvedCover) {
          resolvedCover =
            input.mode === "image"
              ? copyLocalImageToDesignSystemMedia(engineDataRoot, spaceKey, filePathToAnalyze)
              : await extractVideoCoverToDesignSystemMedia(
                  engineDataRoot,
                  spaceKey,
                  filePathToAnalyze,
                );
        }
      } else {
        let base64Payload = input.base64;
        if (!base64Payload && input.mode === "image" && input.imageUrl && req.fetchImageUrl) {
          const fetched = await req.fetchImageUrl(input.imageUrl);
          if (fetched) {
            base64Payload = fetched.base64;
            resolvedFilename = resolvedFilename || fetched.filename;
            if (!resolvedCover) {
              resolvedCover = saveCoverBase64ToDesignSystemMedia(
                engineDataRoot,
                spaceKey,
                `data:${fetched.mime};base64,${fetched.base64}`,
              );
            }
          }
        }
        if (!base64Payload) {
          throw new Error("base64 media payload, imageUrl, or localFilePath is required");
        }
        const temp = writeTempMediaFile(
          base64Payload,
          resolvedFilename || (input.mode === "image" ? "reference.png" : "reference.mp4"),
        );
        cleanupDirs.push(temp.dir);
        filePathToAnalyze = temp.filePath;
        if (!resolvedCover && input.mode === "image") {
          resolvedCover = saveCoverBase64ToDesignSystemMedia(
            engineDataRoot,
            spaceKey,
            base64Payload.startsWith("data:")
              ? base64Payload
              : `data:${input.mime || "image/png"};base64,${base64Payload}`,
          );
        }
      }

      evidence =
        input.mode === "image"
          ? await extractImageEvidence(filePathToAnalyze, {
              sourceLabel: resolvedFilename || "uploaded-image",
              captureMode,
            })
          : await extractVideoEvidence(filePathToAnalyze, {
              sourceLabel: resolvedFilename || "uploaded-video",
              captureMode,
            });
      resolvedSource =
        req.sourceOverride ||
        resolvedFilename ||
        (input.mode === "image" ? "uploaded-image" : "uploaded-video");
      coverLabel =
        input.mode === "image"
          ? pickLoomText(locale, "参考视觉", "Reference visual")
          : pickLoomText(locale, "关键帧视觉", "Keyframe Visual");
      modeFallbackTags = [
        input.mode === "image"
          ? pickLoomText(locale, "图片提取", "Image extract")
          : pickLoomText(locale, "视频提取", "Video extract"),
      ];
      supportsDeepFull = false;
    } else {
      throw new Error(`Unsupported extract mode: ${String((input as { mode?: unknown }).mode)}`);
    }

    const mergedTags = mergeTags(req.extraTags, input.tags, modeFallbackTags);
    const baselineMarkdown = renderDesignSystemV6VisualMarkdown(evidence, {
      ...(input.name ? { name: input.name } : {}),
      ...(resolvedLiveUrl ? { liveUrl: resolvedLiveUrl } : {}),
      tags: mergedTags,
    });

    let finalMarkdown = baselineMarkdown;
    let extractedDepth: DesignSystemDepth = "visual";
    let fallbackReason: string | undefined;

    if (captureMode === "deep" && supportsDeepFull && req.runMultimodalPrompt) {
      try {
        const existingFrames = deepFramePaths.filter((p) => existsSync(p));
        const frameSummary = existingFrames.map((fp, idx) => {
          const rec = deepFrameRecords.find((r) => r.path === fp);
          return {
            file: `kf_${String(idx).padStart(2, "0")}.webp`,
            yVh: rec?.yVh ?? 0,
            label: rec?.label || (idx === 0 ? "hero" : `screen-${idx}`),
          };
        });
        const prompt = buildV7FullDistillationPrompt({
          baselineVisualMarkdown: baselineMarkdown,
          ...(deepStructure ? { structure: deepStructure } : {}),
          ...(deepHtmlSource ? { rawHtmlSnippet: deepHtmlSource } : {}),
          ...(resolvedLiveUrl ? { sourceUrl: resolvedLiveUrl } : {}),
          ...(frameSummary.length > 0 ? { frameSummary } : {}),
          frameCount: existingFrames.length,
        });
        const rawLlm = await req.runMultimodalPrompt(
          prompt,
          existingFrames.length > 0 ? existingFrames : undefined,
          // Explicitly request full output budget (model-oneshot defaults to 1200 tokens when omitted,
          // which would truncate V7.7 capsules; resolveCompletionMaxTokens clamps safely per model).
          { reasoning: "medium", maxTokens: 65_536 },
        );
        let candidateMd = unwrapMarkdownFences(rawLlm);
        let qa = validateDistilledFullMarkdown(candidateMd, {
          ...(resolvedLiveUrl ? { sourceUrl: resolvedLiveUrl } : {}),
          ...(deepStructure ? { structure: deepStructure } : {}),
        });
        // Single targeted self-healing repair pass when deterministic V7.7 QA spots concrete defects.
        if (!qa.valid && candidateMd.startsWith("---")) {
          try {
            const repairPrompt = buildV7RepairPrompt({
              draftMarkdown: candidateMd,
              reasons: qa.reasons,
              ...(resolvedLiveUrl ? { sourceUrl: resolvedLiveUrl } : {}),
            });
            const repairedRaw = await req.runMultimodalPrompt(repairPrompt, undefined, {
              reasoning: "medium",
              maxTokens: 65_536,
            });
            const repairedCandidate = unwrapMarkdownFences(repairedRaw);
            const repairedQa = validateDistilledFullMarkdown(repairedCandidate, {
              ...(resolvedLiveUrl ? { sourceUrl: resolvedLiveUrl } : {}),
              ...(deepStructure ? { structure: deepStructure } : {}),
            });
            if (repairedQa.valid) {
              candidateMd = repairedCandidate;
              qa = repairedQa;
            }
          } catch {
            // Fall through to graceful visual fallback with original QA reasons.
          }
        }
        if (qa.valid) {
          finalMarkdown = candidateMd;
          extractedDepth = "full";
        } else {
          fallbackReason = `deep-qa-fallback: ${qa.reasons.slice(0, 3).join("; ")}`;
        }
      } catch (err) {
        fallbackReason = `deep-llm-error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    const previewFrames = persistDeepPreviewFrames(
      engineDataRoot,
      spaceKey,
      resolvedCover,
      coverLabel,
      deepFrameRecords,
    );

    const asset = store.importMarkdown({
      markdown: finalMarkdown,
      ...(input.name ? { name: input.name } : {}),
      source: resolvedSource,
      ...(resolvedLiveUrl ? { liveUrl: resolvedLiveUrl } : {}),
      tags: mergedTags,
      ...(resolvedCover ? { coverImageUrl: resolvedCover.url } : {}),
      ...(previewFrames ? { previewFrames } : {}),
    });

    return {
      asset,
      evidence,
      extractedDepth,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  } finally {
    for (const dir of cleanupDirs) {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  }
}
