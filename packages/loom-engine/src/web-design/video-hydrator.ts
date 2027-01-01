import { execFile } from "node:child_process";
import { access, mkdir, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { extractDesignSystemGroundHint } from "./image-hydrator.js";

const execFileAsync = promisify(execFile);

/**
 * Art-directed HTML video slot hydrator (`data-loom-video-slot="..."` + template tokens).
 *
 * Bridges webpage/presentation layout and Loom Media Service video generation:
 * - Art-directs video prompts with anti-AI-slop cinematography guardrails (zero neon blue/purple,
 *   zero text/watermarks, harmonized with active DESIGN.md ground hex).
 * - Supports two signature playback roles:
 *   1. `ambient-loop`: full-bleed serene looping hero/section video with crisp first-frame poster.
 *   2. `scroll-scrub`: continuous dolly/motion clip automatically unpacked via `ffmpeg` into
 *      high-craft JPEG frames so Canvas scroll-scrubbing runs at 60fps with zero seek stutter,
 *      while also keeping the raw MP4 available for instant playback toggle.
 * - Gracefully degrades when `ffmpeg` is absent (keeps raw `<video src="...">` intact).
 */

export type LoomVideoRole = "ambient-loop" | "scroll-scrub";

export interface LoomVideoSlotSpec {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly duration?: number;
  readonly role?: LoomVideoRole;
  readonly keyframeSlot?: string;
  readonly endframeSlot?: string;
}

export interface ResolvedArtifactVideoAsset {
  readonly slot: string;
  readonly url: string;
  readonly posterUrl?: string;
  readonly frameUrls?: readonly string[];
  readonly role: LoomVideoRole;
  readonly prompt: string;
}

export interface ExtractVideoMediaResult {
  readonly posterRelPath?: string;
  readonly frameRelPaths: readonly string[];
  readonly ffmpegAvailable: boolean;
}

const DEFAULT_SCRUB_MAX_FRAMES = 45;
const MAX_SCRUB_FRAMES_CAP = 45;
const SCRUB_SCALE_WIDTH = 960;
const FFMPEG_TIMEOUT_MS = 45_000;

export function buildArtDirectedVideoPrompt(input: {
  rawPrompt: string;
  role?: LoomVideoRole;
  designSystemText?: string;
  styleAnchor?: string;
}): string {
  const ground = extractDesignSystemGroundHint(input.designSystemText);
  const parts: string[] = [input.rawPrompt.trim()];
  const role: LoomVideoRole = input.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";

  if (role === "scroll-scrub") {
    parts.push(
      "Cinematography direction (scroll-scrubbed stage): one continuous, steady, linear camera dolly push-in or precision physical motion progression from opening composition to crisp macro detail with zero jump cuts, zero abrupt flashes, and consistent focus.",
    );
  } else {
    parts.push(
      "Cinematography direction (ambient hero loop): calm, slow, natural atmospheric motion with restrained camera stability suitable for seamless background playback behind crisp editorial typography.",
    );
  }

  if (ground.hex) {
    parts.push(
      `Lighting & palette harmony: harmonize ambient shadows and surface tone with webpage ground ${ground.hex} (${ground.isDark ? "refined dark studio key light, zero garish neon" : "natural diffused daylight, crisp architectural shadows"}).`,
    );
  }
  if (input.styleAnchor?.trim()) {
    parts.push(`Cohesive site art direction: ${input.styleAnchor.trim()}.`);
  }
  parts.push(
    "Hard constraint: strictly NO text, NO logos, NO subtitles, NO watermarks, and NO purple/blue/cyan neon glow.",
  );
  return parts.join(" ");
}

function augmentedPathEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const current = (baseEnv.PATH ?? "").split(path.delimiter).filter(Boolean);
  return {
    ...baseEnv,
    PATH: [...new Set([...extraPaths, ...current])].join(path.delimiter),
  };
}

export async function resolveFfmpegBinary(
  explicitBin?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const home = os.homedir();
  const candidates = [
    explicitBin?.trim(),
    env.FFMPEG_BIN?.trim(),
    path.join(home, ".local", "bin", "ffmpeg"),
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "ffmpeg",
  ].filter((v): v is string => Boolean(v));

  const runEnv = augmentedPathEnv(env);
  for (const candidate of candidates) {
    if (candidate.includes(path.sep)) {
      try {
        await access(candidate);
        return candidate;
      } catch {
        continue;
      }
    }
    try {
      await execFileAsync(candidate, ["-version"], { env: runEnv, timeout: 4_000 });
      return candidate;
    } catch {}
  }
  return null;
}

/**
 * Extracts a first-frame JPEG poster (always) and optional scroll-scrubbed JPEG frame sequence
 * (when `role === "scroll-scrub"`) into the workspace next to the generated video file.
 * Never throws if `ffmpeg` is missing or extraction fails — callers cleanly fall back to raw MP4.
 */
export async function extractVideoPosterAndFrames(input: {
  readonly videoAbsPath: string;
  readonly workspaceRootAbs: string;
  readonly videoRelPath: string;
  readonly role: LoomVideoRole;
  readonly maxFrames?: number;
  readonly ffmpegBin?: string;
}): Promise<ExtractVideoMediaResult> {
  const ffmpeg = await resolveFfmpegBinary(input.ffmpegBin);
  if (!ffmpeg) {
    return { frameRelPaths: [], ffmpegAvailable: false };
  }

  const env = augmentedPathEnv();
  const relClean = input.videoRelPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const relDir = path.posix.dirname(relClean);
  const baseName = path.posix.basename(relClean, path.posix.extname(relClean));
  const assetSubDirRel =
    relDir && relDir !== "." ? `${relDir}/${baseName}-frames` : `${baseName}-frames`;
  const assetSubDirAbs = path.resolve(input.workspaceRootAbs, assetSubDirRel);

  // Guard workspace containment before writing extracted frames.
  const normalizedRoot = path.resolve(input.workspaceRootAbs) + path.sep;
  if (!assetSubDirAbs.startsWith(normalizedRoot)) {
    return { frameRelPaths: [], ffmpegAvailable: true };
  }

  await mkdir(assetSubDirAbs, { recursive: true });

  const posterRelPath = `${assetSubDirRel}/poster.jpg`;
  const posterAbsPath = path.join(assetSubDirAbs, "poster.jpg");
  let extractedPoster: string | undefined;

  try {
    await execFileAsync(
      ffmpeg,
      [
        "-y",
        "-i",
        input.videoAbsPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=1280:-2",
        "-q:v",
        "3",
        posterAbsPath,
      ],
      { env, timeout: FFMPEG_TIMEOUT_MS },
    );
    await access(posterAbsPath);
    extractedPoster = posterRelPath;
  } catch {
    extractedPoster = undefined;
  }

  const frameRelPaths: string[] = [];
  if (input.role === "scroll-scrub") {
    const cap = Math.max(
      12,
      Math.min(MAX_SCRUB_FRAMES_CAP, Math.round(input.maxFrames ?? DEFAULT_SCRUB_MAX_FRAMES)),
    );
    const webpPattern = path.join(assetSubDirAbs, "f%03d.webp");
    const jpgPattern = path.join(assetSubDirAbs, "f%03d.jpg");
    try {
      let entries: string[] = [];
      try {
        await execFileAsync(
          ffmpeg,
          [
            "-y",
            "-i",
            input.videoAbsPath,
            "-vf",
            `fps=10,scale=${SCRUB_SCALE_WIDTH}:-2`,
            "-frames:v",
            String(cap),
            "-c:v",
            "libwebp",
            "-quality",
            "72",
            "-f",
            "image2",
            webpPattern,
          ],
          { env, timeout: FFMPEG_TIMEOUT_MS },
        );
        entries = (await readdir(assetSubDirAbs))
          .filter((name) => /^f\d{3}\.webp$/i.test(name))
          .sort((a, b) => a.localeCompare(b));
        if (entries.length === 0) {
          throw new Error("libwebp image2 muxer produced 0 frames");
        }
      } catch {
        await execFileAsync(
          ffmpeg,
          [
            "-y",
            "-i",
            input.videoAbsPath,
            "-vf",
            `fps=10,scale=${SCRUB_SCALE_WIDTH}:-2`,
            "-frames:v",
            String(cap),
            "-q:v",
            "5",
            jpgPattern,
          ],
          { env, timeout: FFMPEG_TIMEOUT_MS },
        );
        entries = (await readdir(assetSubDirAbs))
          .filter((name) => /^f\d{3}\.jpg$/i.test(name))
          .sort((a, b) => a.localeCompare(b));
      }
      for (const name of entries) {
        frameRelPaths.push(`${assetSubDirRel}/${name}`);
      }
      if (!extractedPoster && frameRelPaths.length > 0) {
        extractedPoster = frameRelPaths[0];
      }
    } catch {
      // Non-blocking: fall back to raw <video> playback + poster if frame extraction fails.
    }
  }

  return {
    ...(extractedPoster ? { posterRelPath: extractedPoster } : {}),
    frameRelPaths,
    ffmpegAvailable: true,
  };
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splices resolved background videos (MP4 URL, extracted poster JPEG, and optional ffmpeg
 * scroll-scrubbed frame arrays) into generated HTML cleanly:
 * 1. Replaces `<video data-loom-video-slot="...">` attributes (`src`, `poster`, `data-loom-video-frames`).
 * 2. Replaces container elements `<div|section|figure|aside data-loom-video-slot="...">` by injecting
 *    a full-bleed `<video>` element with `autoplay muted loop playsinline` + `poster`.
 * 3. Replaces template tokens `{{DESIGNPOD_VIDEO_URL:<slot>}}`, `{{DESIGNPOD_VIDEO_POSTER:<slot>}}`, and
 *    `{{DESIGNPOD_VIDEO_FRAMES:<slot>}}` inside inline scripts (for Canvas scroll-scrubbing).
 * 4. Embeds/updates a structured `<script type="application/json" id="loom-video-manifest">` right
 *    before `</body>` so client scripts can read every resolved video/poster/frame list reliably.
 */
export function injectResolvedVideoSlotsIntoHtml(
  html: string,
  resolvedVideos: ReadonlyMap<string, ResolvedArtifactVideoAsset>,
  specs: readonly LoomVideoSlotSpec[] = [],
): string {
  if (resolvedVideos.size === 0) return html;
  const labelBySlot = new Map(specs.map((s) => [s.slot, s.prompt.slice(0, 80)]));
  let output = html;

  for (const [slot, asset] of resolvedVideos.entries()) {
    const escapedSlot = escapeRegExp(slot);
    const safeUrl = escapeHtmlAttr(asset.url);
    const safePoster = asset.posterUrl ? escapeHtmlAttr(asset.posterUrl) : "";
    const safeLabel = escapeHtmlAttr(labelBySlot.get(slot) || asset.prompt.slice(0, 80) || slot);
    const framesJson = JSON.stringify(asset.frameUrls ?? []);
    const safeFramesAttr = escapeHtmlAttr(framesJson);

    // 1. Direct template token substitution (safe for inline JS & attributes).
    output = output
      .replaceAll(`{{DESIGNPOD_VIDEO_URL:${slot}}}`, asset.url)
      .replaceAll(`{{DESIGNPOD_VIDEO_POSTER:${slot}}}`, asset.posterUrl ?? "")
      .replaceAll(`{{DESIGNPOD_VIDEO_FRAMES:${slot}}}`, framesJson);

    // 2. Existing `<video ... data-loom-video-slot="slot" ...>` tags.
    const videoTagRe = new RegExp(
      `<video\\b([^>]*\\bdata-loom-video-slot=["']${escapedSlot}["'][^>]*)>`,
      "gi",
    );
    output = output.replace(videoTagRe, (_match, attrs: string) => {
      let nextAttrs = attrs
        .replace(/\s*\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bposter\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-video-frames\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-video-hydrated\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
      const extras = [
        `src="${safeUrl}"`,
        ...(safePoster ? [`poster="${safePoster}"`] : []),
        ...(asset.frameUrls?.length ? [`data-loom-video-frames="${safeFramesAttr}"`] : []),
        `data-loom-video-hydrated="true"`,
      ];
      nextAttrs = nextAttrs.trim();
      return `<video ${extras.join(" ")}${nextAttrs ? ` ${nextAttrs}` : ""}>`;
    });

    // 3. Container elements `<div|figure|section|aside ... data-loom-video-slot="slot" ...>...</tag>`.
    const boxTagRe = new RegExp(
      `<(div|figure|section|aside)\\b([^>]*\\bdata-loom-video-slot=["']${escapedSlot}["'][^>]*)>([\\s\\S]*?)<\\/\\1>`,
      "gi",
    );
    output = output.replace(boxTagRe, (_match, tag: string, attrs: string, inner: string) => {
      if (/<video\b/i.test(inner)) {
        return `<${tag}${attrs}>${inner}</${tag}>`;
      }
      const posterPart = safePoster ? ` poster="${safePoster}"` : "";
      const framesPart = asset.frameUrls?.length
        ? ` data-loom-video-frames="${safeFramesAttr}"`
        : "";
      return `<${tag}${attrs}><video src="${safeUrl}"${posterPart}${framesPart} autoplay muted loop playsinline aria-label="${safeLabel}" data-loom-video-hydrated="true" style="width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit;"></video></${tag}>`;
    });
  }

  // 4. Upsert machine-readable manifest so Canvas scrubbers & late-backfill scripts can inspect resolved assets.
  const manifestObj: Record<
    string,
    { url: string; posterUrl?: string; frames: readonly string[]; role: LoomVideoRole }
  > = {};
  for (const [slot, asset] of resolvedVideos.entries()) {
    manifestObj[slot] = {
      url: asset.url,
      ...(asset.posterUrl ? { posterUrl: asset.posterUrl } : {}),
      frames: asset.frameUrls ?? [],
      role: asset.role,
    };
  }
  const safeManifestJson = JSON.stringify(manifestObj).replaceAll("</script>", "<\\/script>");
  const manifestTag = `<script type="application/json" id="loom-video-manifest">${safeManifestJson}</script>`;
  const existingManifestRe =
    /<script\b[^>]*\bid=["']loom-video-manifest["'][^>]*>[\s\S]*?<\/script>/i;
  if (existingManifestRe.test(output)) {
    output = output.replace(existingManifestRe, () => manifestTag);
  } else if (/<\/body>/i.test(output)) {
    output = output.replace(/<\/body>/i, () => `${manifestTag}\n</body>`);
  } else {
    output = `${output}\n${manifestTag}`;
  }

  return output;
}
