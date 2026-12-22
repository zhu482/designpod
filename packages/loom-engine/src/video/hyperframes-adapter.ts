import { copyFile, mkdir, mkdtemp, readFile, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type CodeVideoDriveMode = "hook" | "css-animations" | "hyperframes";

export interface CodeVideoLintIssue {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly fixHint?: string | undefined;
  readonly file?: string | undefined;
}

export interface CodeVideoLintResult {
  readonly ok: boolean;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly errors: readonly CodeVideoLintIssue[];
  readonly warnings: readonly CodeVideoLintIssue[];
}

export interface AdaptLegacyHtmlInput {
  readonly html: string;
  readonly durationSec: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly transparent: boolean;
  readonly audio?:
    | {
        readonly relativeSrc: string;
        readonly offsetSec?: number | undefined;
        readonly volume?: number | undefined;
        readonly fadeInSec?: number | undefined;
        readonly fadeOutSec?: number | undefined;
      }
    | undefined;
}

export interface PreparedHyperframesProject {
  readonly projectDir: string;
  readonly entryFile: string;
  readonly driveMode: CodeVideoDriveMode;
  readonly allowOutsideProjectAssets: boolean;
  readonly cleanupDir: string | null;
}

const NATIVE_HF_RE =
  /\bdata-composition-id\s*=|\bdata-composition-src\s*=|\bwindow\.__timelines\b|["']hf-seek["']/i;
const HOOK_RE = /\bwindow\.(?:__dpRenderAt|__seek|renderAt)\b/;

export function detectCodeVideoDriveMode(html: string): CodeVideoDriveMode {
  if (NATIVE_HF_RE.test(html)) {
    return "hyperframes";
  }
  if (HOOK_RE.test(html)) {
    return "hook";
  }
  return "css-animations";
}

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function buildAudioTag(input: AdaptLegacyHtmlInput): string {
  if (!input.audio) return "";
  const attrs: string[] = [
    `id="dp-external-audio"`,
    `src="${escapeAttr(input.audio.relativeSrc)}"`,
    `data-start="0"`,
    `data-duration="${input.durationSec.toFixed(3)}"`,
  ];
  const offset = Math.max(0, input.audio.offsetSec ?? 0);
  if (offset > 0) {
    attrs.push(`data-media-start="${offset.toFixed(3)}"`);
  }
  const volume = input.audio.volume;
  if (typeof volume === "number" && Number.isFinite(volume)) {
    const clamped = Math.max(0, Math.min(2, volume));
    if (Math.abs(clamped - 1) > 0.001) {
      attrs.push(`data-volume="${clamped.toFixed(3)}"`);
    }
  }
  const fadeIn = Math.max(0, Math.min(input.durationSec * 0.5, input.audio.fadeInSec ?? 0));
  if (fadeIn > 0.01) {
    attrs.push(`data-fade-in="${fadeIn.toFixed(3)}"`);
  }
  const fadeOut = Math.max(0, Math.min(input.durationSec * 0.5, input.audio.fadeOutSec ?? 0));
  if (fadeOut > 0.01) {
    attrs.push(`data-fade-out="${fadeOut.toFixed(3)}"`);
  }
  return `<audio ${attrs.join(" ")} loop preload="auto"></audio>`;
}

function buildSeekBridgeScript(input: AdaptLegacyHtmlInput): string {
  const totalFrames = Math.max(1, Math.round(input.durationSec * input.fps));
  return `<script data-dp-hf-bridge>
(function () {
  var metaBase = {
    totalFrames: ${totalFrames},
    fps: ${input.fps},
    durationSec: ${input.durationSec},
    width: ${input.width},
    height: ${input.height}
  };
  function resolveHook() {
    if (typeof window.__dpRenderAt === "function") return window.__dpRenderAt;
    if (typeof window.__seek === "function") return window.__seek;
    if (typeof window.renderAt === "function") return window.renderAt;
    return null;
  }
  function applySeek(timeSec) {
    var t = typeof timeSec === "number" && Number.isFinite(timeSec) ? timeSec : 0;
    var hook = resolveHook();
    if (hook) {
      var frame = Math.round(t * metaBase.fps);
      return hook(t, {
        frame: frame,
        totalFrames: metaBase.totalFrames,
        fps: metaBase.fps,
        durationSec: metaBase.durationSec,
        width: metaBase.width,
        height: metaBase.height
      });
    }
    var ms = t * 1000;
    var anims = typeof document.getAnimations === "function" ? document.getAnimations() : [];
    for (var i = 0; i < anims.length; i += 1) {
      try {
        anims[i].pause();
        anims[i].currentTime = ms;
      } catch (_err) {}
    }
  }
  window.addEventListener("hf-seek", function (ev) {
    var detail = ev && ev.detail ? ev.detail : {};
    var time = typeof detail.time === "number" ? detail.time : 0;
    var res = applySeek(time);
    if (res && typeof res.then === "function" && typeof detail.waitUntil === "function") {
      detail.waitUntil(res);
    }
  });
  var init = function () {
    applySeek(0);
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
</script>`;
}

/**
 * Adapts a single-file DesignPod HTML animation (`window.__dpRenderAt`, `window.__seek`,
 * `window.renderAt`, or plain CSS `@keyframes`) into a deterministic HyperFrames composition
 * document with `data-no-timeline` so capture starts without polling for `window.__timelines`.
 */
export function adaptLegacyHtmlToHyperframes(input: AdaptLegacyHtmlInput): string {
  const driveMode = detectCodeVideoDriveMode(input.html);
  const audioTag = buildAudioTag(input);

  if (driveMode === "hyperframes") {
    if (!audioTag) return input.html;
    if (/<\/body\s*>/i.test(input.html)) {
      return input.html.replace(/<\/body\s*>/i, `${audioTag}\n</body>`);
    }
    return `${input.html}\n${audioTag}`;
  }

  const headMatch = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(input.html);
  const bodyMatch = /<body([^>]*)>([\s\S]*?)<\/body>/i.exec(input.html);
  const bodyAttrs = bodyMatch?.[1] ?? "";
  const bodyStyleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(bodyAttrs);
  const bodyInlineStyle = (bodyStyleMatch?.[1] ?? bodyStyleMatch?.[2] ?? "").trim();
  const bodyClassMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(bodyAttrs);
  const bodyClass = (bodyClassMatch?.[1] ?? bodyClassMatch?.[2] ?? "").trim();

  const innerBody = bodyMatch
    ? (bodyMatch[2] ?? "")
    : input.html
        .replace(/<!doctype[^>]*>/i, "")
        .replace(/<\/?html[^>]*>/gi, "")
        .replace(/<head[^>]*>[\s\S]*?<\/head>/i, "")
        .trim();

  const headInner = headMatch?.[1] ?? "";
  const rootStyleParts = [
    "display:inherit",
    "flex-direction:inherit",
    "align-items:inherit",
    "justify-content:inherit",
    "place-items:inherit",
    "gap:inherit",
    "background:inherit",
    "color:inherit",
    "font:inherit",
    bodyInlineStyle,
    "position:relative",
    `width:${input.width}px`,
    `height:${input.height}px`,
    "overflow:hidden",
  ];
  if (input.transparent) {
    rootStyleParts.push("background:transparent");
  }
  const rootStyle = rootStyleParts.filter(Boolean).join(";");

  const resetCss = [
    `html,body{margin:0;padding:0;width:${input.width}px;height:${input.height}px;overflow:hidden;${input.transparent ? "background:transparent!important;" : ""}}`,
    input.transparent ? "#dp-hf-root{background:transparent!important;}" : "",
  ]
    .filter(Boolean)
    .join("");

  const bridge = buildSeekBridgeScript(input);
  const classAttr = bodyClass ? ` class="${escapeAttr(bodyClass)}"` : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
${headInner}
<style data-dp-hf-reset>${resetCss}</style>
</head>
<body>
<div id="dp-hf-root"${classAttr} data-composition-id="dp-root" data-start="0" data-duration="${input.durationSec.toFixed(3)}" data-width="${input.width}" data-height="${input.height}" data-no-timeline style="${escapeAttr(rootStyle)}">
${innerBody}
${audioTag}
</div>
${bridge}
</body>
</html>`;
}

async function stageAudioIntoDir(audioAbsPath: string, targetDir: string): Promise<string> {
  const ext = path.extname(audioAbsPath).toLowerCase() || ".wav";
  const fileName = `__dp_audio${ext}`;
  const destPath = path.join(targetDir, fileName);
  // Copy rather than symlink because HyperFrames rejects media paths whose realpath escapes projectDir.
  await copyFile(audioAbsPath, destPath);
  return fileName;
}

/**
 * Prepares a HyperFrames project directory on disk for `executeRenderJob`.
 * Native HyperFrames compositions render in place so relative `compositions/` and `assets/`
 * resolve cleanly; legacy single-file HTML renders from an isolated temp directory that is
 * removed when rendering finishes.
 */
export async function prepareHyperframesProject(params: {
  readonly html: string;
  readonly sourceHtmlAbsPath?: string | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly durationSec: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly transparent: boolean;
  readonly audioAbsPath?: string | undefined;
  readonly audioOffsetSec?: number | undefined;
  readonly audioVolume?: number | undefined;
  readonly audioFadeInSec?: number | undefined;
  readonly audioFadeOutSec?: number | undefined;
}): Promise<PreparedHyperframesProject> {
  const driveMode = detectCodeVideoDriveMode(params.html);
  const { writeFile } = await import("node:fs/promises");

  // Native HyperFrames project directory on disk with no injected external audio: render directly in place.
  if (driveMode === "hyperframes" && params.sourceHtmlAbsPath && !params.audioAbsPath) {
    const projectDir = path.dirname(params.sourceHtmlAbsPath);
    const entryFile = path.basename(params.sourceHtmlAbsPath);
    return {
      projectDir,
      entryFile,
      driveMode,
      allowOutsideProjectAssets: Boolean(params.workspaceRoot),
      cleanupDir: null,
    };
  }

  // Stage into a clean temp directory (or alongside the native project when injecting external audio).
  const stagingDir = await mkdtemp(path.join(os.tmpdir(), "dp-hyperframes-"));
  const audioRel = params.audioAbsPath
    ? await stageAudioIntoDir(params.audioAbsPath, stagingDir)
    : undefined;

  const entryFile = "index.html";
  const adapted = adaptLegacyHtmlToHyperframes({
    html: params.html,
    durationSec: params.durationSec,
    fps: params.fps,
    width: params.width,
    height: params.height,
    transparent: params.transparent,
    ...(audioRel
      ? {
          audio: {
            relativeSrc: audioRel,
            offsetSec: params.audioOffsetSec,
            volume: params.audioVolume,
            fadeInSec: params.audioFadeInSec,
            fadeOutSec: params.audioFadeOutSec,
          },
        }
      : {}),
  });

  // For native HyperFrames projects with external audio, mirror sibling entries so relative assets resolve.
  if (driveMode === "hyperframes" && params.sourceHtmlAbsPath) {
    const { readdir } = await import("node:fs/promises");
    const sourceDir = path.dirname(params.sourceHtmlAbsPath);
    const entries = await readdir(sourceDir);
    for (const name of entries) {
      if (name === path.basename(params.sourceHtmlAbsPath) || name === entryFile) continue;
      const src = path.join(sourceDir, name);
      const dst = path.join(stagingDir, name);
      try {
        await symlink(src, dst);
      } catch {
        // Ignore symlink collision on duplicate names.
      }
    }
  } else if (params.workspaceRoot) {
    // Expose workspace assets under stagingDir when legacy HTML references relative files.
    const { readdir } = await import("node:fs/promises");
    const assetBase = params.sourceHtmlAbsPath
      ? path.dirname(params.sourceHtmlAbsPath)
      : params.workspaceRoot;
    try {
      const entries = await readdir(assetBase);
      for (const name of entries) {
        if (name === entryFile || name.startsWith("__dp_audio")) continue;
        const src = path.join(assetBase, name);
        const dst = path.join(stagingDir, name);
        try {
          await symlink(src, dst);
        } catch {
          // Ignore symlink failure for inaccessible entries.
        }
      }
    } catch {
      // Asset base may not exist for pure inline HTML.
    }
  }

  await mkdir(stagingDir, { recursive: true });
  await writeFile(path.join(stagingDir, entryFile), adapted, "utf8");

  return {
    projectDir: stagingDir,
    entryFile,
    driveMode,
    allowOutsideProjectAssets: Boolean(params.workspaceRoot),
    cleanupDir: stagingDir,
  };
}

function mapLintResult(raw: {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  findings: ReadonlyArray<{
    code: string;
    severity: "error" | "warning" | "info";
    message: string;
    file?: string;
    line?: number;
    column?: number;
    fixHint?: string;
  }>;
}): CodeVideoLintResult {
  const errors: CodeVideoLintIssue[] = [];
  const warnings: CodeVideoLintIssue[] = [];
  for (const f of raw.findings) {
    const issue: CodeVideoLintIssue = {
      code: f.code,
      severity: f.severity,
      message: f.message,
      ...(f.file ? { file: f.file } : {}),
      ...(f.line !== undefined ? { line: f.line } : {}),
      ...(f.column !== undefined ? { column: f.column } : {}),
      ...(f.fixHint ? { fixHint: f.fixHint } : {}),
    };
    if (f.severity === "error") errors.push(issue);
    else if (f.severity === "warning") warnings.push(issue);
  }
  return {
    ok: raw.ok && errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings,
  };
}

/**
 * Runs HyperFrames static composition lint directly in-process (avoiding the worker-thread
 * timeout seen on Node 26). Returns structured errors and warnings for Agent self-repair.
 */
export async function lintCodeVideoHtml(
  html: string,
  options?: {
    readonly filePath?: string | undefined;
    readonly host?: "cli" | "studio" | undefined;
  },
): Promise<CodeVideoLintResult> {
  const { lintHyperframeHtml } = await import("@hyperframes/lint");
  const raw = await lintHyperframeHtml(html, {
    filePath: options?.filePath ?? "index.html",
    host: options?.host ?? "cli",
  });
  return mapLintResult(raw);
}

/**
 * Runs HyperFrames static lint over an entire multi-file project directory on disk.
 */
export async function lintCodeVideoProject(
  projectDir: string,
  entryFile = "index.html",
): Promise<CodeVideoLintResult> {
  const { lintProject } = await import("@hyperframes/lint");
  const raw = await lintProject(projectDir, entryFile, { host: "cli" });
  const allFindings = raw.results.flatMap((entry) =>
    entry.result.findings.map((finding) => ({
      ...finding,
      file: finding.file ?? entry.file,
    })),
  );
  return mapLintResult({
    ok: raw.totalErrors === 0,
    errorCount: raw.totalErrors,
    warningCount: raw.totalWarnings,
    findings: allFindings,
  });
}

const COMP_SRC_ATTR_RE = /\bdata-composition-src\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;

/**
 * Recursively collects local `data-composition-src` sub-composition files belonging to a
 * HyperFrames entry HTML (bounded depth, staying within the entry directory) so bake caches
 * invalidate whenever any mounted sub-scene changes.
 */
export async function collectHyperframesDependencyPaths(
  entryHtmlAbsPath: string,
  maxDepth = 5,
): Promise<readonly string[]> {
  const projectRoot = path.resolve(path.dirname(entryHtmlAbsPath));
  const visited = new Set<string>([path.resolve(entryHtmlAbsPath)]);
  const deps: string[] = [];

  async function walk(filePath: string, depth: number): Promise<void> {
    if (depth >= maxDepth) return;
    let html: string;
    try {
      html = await readFile(filePath, "utf8");
    } catch {
      return;
    }
    const dir = path.dirname(filePath);
    COMP_SRC_ATTR_RE.lastIndex = 0;
    let match: RegExpExecArray | null = COMP_SRC_ATTR_RE.exec(html);
    while (match !== null) {
      const rawRef = (match[1] ?? match[2] ?? "").trim();
      if (rawRef && !/^(?:https?:|data:|blob:)/i.test(rawRef)) {
        const cleaned = rawRef.split(/[?#]/)[0] ?? rawRef;
        const resolved = path.resolve(dir, cleaned);
        const rel = path.relative(projectRoot, resolved);
        if (!rel.startsWith("..") && !path.isAbsolute(rel) && !visited.has(resolved)) {
          visited.add(resolved);
          deps.push(resolved);
          await walk(resolved, depth + 1);
        }
      }
      match = COMP_SRC_ATTR_RE.exec(html);
    }
  }

  await walk(path.resolve(entryHtmlAbsPath), 0);
  deps.sort();
  return deps;
}
