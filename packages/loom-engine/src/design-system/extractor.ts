import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import type {
  DesignSystemAsset,
  DesignSystemDepth,
  DesignSystemExtractInput,
  DesignSystemPreviewFrame,
} from "@designpod/canvas-contracts/design-system";
import { pickLoomText } from "../locale-utils.js";
import { getSharedLoomBrowserService } from "../browser/agent-browser-service.js";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import { auditDesignSystemMarkdown } from "./compiler.js";
import {
  type ExtractedDesignEvidence,
  type WebDeepStructureBundle,
  type WebEvalPayload,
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
  /** Optional multimodal LLM runner enabling `captureMode: "deep"` -> `v6 full` capsule synthesis. */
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

function extractSourceDomain(rawUrl: string | undefined): string {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return "";
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Hard QA gate for LLM-distilled `v6.0` `depth: "full"` capsules.
 * Guarantees Canvas 6-Tab compatibility, >=3 modular Acts, zero hex inside Section 2,
 * and zero source-domain leakage before accepting the deep output.
 */
export function validateDistilledV6FullMarkdown(
  markdown: string,
  options?: { readonly sourceUrl?: string },
): { readonly valid: boolean; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  const text = markdown.trim();
  if (!text.startsWith("---")) {
    return { valid: false, reasons: ["Missing YAML frontmatter"] };
  }
  const { parsed, audit } = auditDesignSystemMarkdown(text);
  if (!parsed.v3 || parsed.v3.schema !== "loom.design-system/v6") {
    reasons.push("Frontmatter must declare schema: loom.design-system/v6 / schema_version: 6.0");
  }
  if (parsed.v3?.depth !== "full") {
    reasons.push('Frontmatter must resolve depth: "full"');
  }
  if (!audit.gates.yamlParsedOk || !audit.gates.frontmatterOk || audit.totalScore < 80) {
    reasons.push(`Design system compiler audit failed (${audit.totalScore}/100)`);
  }
  if (!/##\s*1\.\s+/i.test(text) || !/##\s*2\.\s+/i.test(text)) {
    reasons.push("Missing required Section 1 (Global World Kernel) or Section 2 (Modular Acts)");
  }
  const sec2Match = /##\s*2\.[^\n]*\n([\s\S]*?)(?=\n##\s*3\.|$)/i.exec(text);
  const sec2Body = sec2Match?.[1] ?? "";
  const actHeaders = sec2Body.match(/^###\s+Act\s+\d+/gim) ?? [];
  if (actHeaders.length < 3) {
    reasons.push(`Need at least 3 modular Acts in Section 2 (found ${actHeaders.length})`);
  }
  if (/#[0-9a-fA-F]{3,8}\b/.test(sec2Body)) {
    reasons.push("Section 2 must not contain raw #HEX values (use Section 1 CSS variables only)");
  }
  const domain = extractSourceDomain(options?.sourceUrl);
  if (domain && domain.length >= 5) {
    const bodyWithoutFm = text.replace(/^---[\s\S]*?---/, "").toLowerCase();
    if (bodyWithoutFm.includes(domain)) {
      reasons.push(`Leaked source domain '${domain}' in template body`);
    }
  }
  return { valid: reasons.length === 0, reasons };
}

function buildV6FullDistillationPrompt(input: {
  readonly baselineVisualMarkdown: string;
  readonly structure?: WebDeepStructureBundle;
  readonly rawHtmlSnippet?: string;
  readonly sourceUrl?: string;
  readonly frameCount: number;
}): string {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(input.baselineVisualMarkdown);
  const baselineFm = (fmMatch?.[1] ?? "")
    .replace(/^depth\s*:.*$/m, 'depth: "full"')
    .trim();
  const domainHint = extractSourceDomain(input.sourceUrl);
  const structureBlock = input.structure
    ? JSON.stringify(input.structure, null, 2).slice(0, 7000)
    : undefined;
  const htmlBlock = input.rawHtmlSnippet ? input.rawHtmlSnippet.slice(0, 14_000) : undefined;

  return [
    "You are a senior Swiss/awwwards web design architect compiling a **100% business-stripped, cross-industry reusable `v6.0` Full Web Template Capsule (`depth: \"full\"`)**.",
    "",
    "### MANDATORY OUTPUT CONTRACT (Return ONLY the raw Markdown document starting with `---`, NO explanations)",
    "1. **Keep & Upgrade Frontmatter**: Start with the exact measured YAML tokens below (`colors`, `typography`, `rounded`, `spacing`, `motion`, `components`) so the visual card renders with 100% measured fidelity, keeping `schema: \"loom.design-system/v6\"`, `schema_version: \"6.0\"`, `depth: \"full\"`, `granularity: \"site\"`, adding `acts_total`, `act_roles`, `core_acts`, bilingual `tags` (EN + ZH), and concise pure-visual `aesthetic_summary` + `aesthetic_summary_zh` (ZERO code tokens like `gsap`, `border-radius`, `px;`, `rgba(` in summaries).",
    "2. **Strict Business Stripping**: ZERO mentions of the source domain" +
      (domainHint ? ` (\`${domainHint}\`)` : "") +
      ", brand names, client logos, or original marketing copy in the body.",
    "3. **Section Structure**:",
    "   - `## 1. GLOBAL WORLD KERNEL`: Fixed 10-Token Semantic `:root` CSS contract (`--surface-base`, `--surface-subtle`, `--surface-invert`, `--surface-accent`, `--ink-primary`, `--ink-muted`, `--ink-invert`, `--ink-invert-muted`, `--ink-on-accent`, `--hairline`, `--radius-base`, `--ease-editorial`), master grid + `overflow-x: clip`, typography pairing & CJK optical scale, anti-AI-slop rules.",
    "   - `## 2. MODULAR SELF-CONTAINED ACTS`: At least 4 concrete Acts formatted as `### Act N [CORE|SWAP|OPTIONAL | role: <slug> | span: <X.Xvh> | y_px: [start, end]]` with **Desktop Layout** (grid cols, gaps, ratios), **Mobile (`<768px`)** collapse rules, **Copy Budget**, **Art-Direction Media Slots** (lighting/material/contrast), and **Scoped Motion Kernel** inside valid ` ```js ` (GPU-only `transform`/`opacity`/`clip-path`).",
    "   - **CRITICAL**: ZERO raw `#HEX` colors inside `## 2.` — consume ONLY Section 1 CSS variables!",
    "   - `## 3. ELASTICITY & CROSS-TEMPLATE REMIX CONTRACT`: Spine / swap rules + responsive breakpoints.",
    "",
    "### MEASURED BASELINE FRONTMATTER (Preserve all measured hexes, fonts, radii, motion)",
    "```yaml",
    baselineFm,
    "```",
    ...(structureBlock
      ? [
          "",
          `### MEASURED LIVE DOM STRUCTURE & SCROLL ACTS (${input.frameCount} viewport frame(s) attached)`,
          "```json",
          structureBlock,
          "```",
        ]
      : []),
    ...(htmlBlock
      ? [
          "",
          "### SOURCE HTML STRUCTURE (Strip all business copy; distill pure spatial geometry, tokens, and motion)",
          "```html",
          htmlBlock,
          "```",
        ]
      : []),
  ].join("\n");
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
 * Browser canvas card, Browser detail workspace, Inspiration gallery, and local HTML cards).
 *
 * - Always emits clean `loom.design-system/v6` (`schema_version: "6.0"`).
 * - `image` / `video` / `quick` web modes -> deterministic `depth: "visual"` (~1-3s, 0 LLM cost).
 * - `url` / `browser-session` / `browser-snapshot` / `html` with `captureMode: "deep"` and an
 *   available multimodal runner -> distills full multi-act `depth: "full"` v6 capsule with hard
 *   QA validation and automatic fallback to `depth: "visual"`.
 */
export async function extractDesignSystemAsset(
  req: ExtractDesignSystemRequest,
): Promise<ExtractDesignSystemResult> {
  const { store, engineDataRoot, spaceKey, input, locale } = req;
  const captureMode = input.captureMode === "deep" ? "deep" : "quick";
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
        req.sourceOverride || input.sourceLabel || (req.localFilePath ? basename(req.localFilePath) : "local-html");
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
        } else {
          throw new Error("use snapshot");
        }
      } catch {
        const webPayload = webEvalPayloadFromSnapshot(input.snapshot);
        evidence = evidenceFromWebPayload(webPayload, Math.max(80, Date.now() - start), {
          captureMode,
        });
      }
      if (resolvedCover?.absPath && !deepFramePaths.includes(resolvedCover.absPath)) {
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
      if (!resolvedCover && input.imageUrl && req.fetchImageUrl && /^https?:\/\//i.test(input.imageUrl.trim())) {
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
          ...(localShotPath ? { screenshotPath: localShotPath } : {}),
          ...(deepDir ? { deepFramesDir: deepDir } : {}),
        });
        evidence = deepRes.evidence;
        deepStructure = deepRes.structure;
        deepFramePaths = [...deepRes.framePaths];
        if (!resolvedCover && localShotPath && localShotUrl && existsSync(localShotPath)) {
          resolvedCover = { url: localShotUrl, absPath: localShotPath };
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
        const existingFrames = deepFramePaths.filter((p) => existsSync(p)).slice(0, 4);
        const prompt = buildV6FullDistillationPrompt({
          baselineVisualMarkdown: baselineMarkdown,
          ...(deepStructure ? { structure: deepStructure } : {}),
          ...(deepHtmlSource ? { rawHtmlSnippet: deepHtmlSource } : {}),
          ...(resolvedLiveUrl ? { sourceUrl: resolvedLiveUrl } : {}),
          frameCount: existingFrames.length,
        });
        const rawLlm = await req.runMultimodalPrompt(
          prompt,
          existingFrames.length > 0 ? existingFrames : undefined,
          { maxTokens: 6000, reasoning: "low" },
        );
        const candidateMd = unwrapMarkdownFences(rawLlm);
        const qa = validateDistilledV6FullMarkdown(candidateMd, {
          ...(resolvedLiveUrl ? { sourceUrl: resolvedLiveUrl } : {}),
        });
        if (qa.valid) {
          finalMarkdown = candidateMd;
          extractedDepth = "full";
        } else {
          fallbackReason = `deep-qa-fallback: ${qa.reasons.slice(0, 2).join("; ")}`;
        }
      } catch (err) {
        fallbackReason = `deep-llm-error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    const previewFrames: readonly DesignSystemPreviewFrame[] | undefined = resolvedCover
      ? [{ url: resolvedCover.url, label: coverLabel, scrollRatio: 0 }]
      : undefined;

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
