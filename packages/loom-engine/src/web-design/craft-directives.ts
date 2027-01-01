import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCompactFontMenuPrompt } from "./font-catalog.js";
import { classifyWebEntryChannel } from "./l1-entry-router.js";

const WEB_DESIGN_REFS_REL = join("skills", "dp-web-design", "references");
const MOTION_DIRECTOR_REFS_REL = join("skills", "dp-motion-director", "references");
const SVG_CRAFT_DIR_REL = join("skills", "dp-svg-craft");
const VISUAL_DIRECTOR_DIR_REL = join("skills", "dp-visual-director");
const APP_DESIGN_REFS_REL = join("skills", "dp-app-design", "references");
const APP_DESIGN_COMPONENTS_REL = join("skills", "dp-app-design", "components");
const WEB_ENGINEERING_FLOOR_FILE = "web-engineering-floor.md";
const APP_CRAFT_CORE_FILE = "app-craft-core.md";
export const MOTION_CRAFT_FILE = "motion-and-scroll-narrative.md";
export const SVG_CRAFT_FILE = "svg-craft.md";
export const LAYOUT_MEDIA_CRAFT_FILE = "layout-and-media-craft.md";

export type MotionDirectorRefId = "01" | "02" | "03" | "04";
export type SpecialistMediumLens = "web" | "slides" | "app" | "video";

export const MOTION_DIRECTOR_REF_FILES: Readonly<Record<MotionDirectorRefId, string>> = {
  "01": "01-physics-and-rhythm.md",
  "02": "02-scroll-and-layering.md",
  "03": "03-optics-fx-and-3d.md",
  "04": "04-tech-stack-map.md",
};

const MOTION_MEDIUM_LENS_FILES: Readonly<Record<"slides" | "app", string>> = {
  slides: "slides.md",
  app: "app.md",
};

const PLAY_TACTILE_INTENT_RE =
  /(?:小游戏|抽奖|扭蛋|转盘|盲盒|开箱|刮刮乐|打卡养成|养成游戏|旋钮|拉杆|摇杆|合成器|鼓机|交互玩具|街机|mini-?game|gacha|slot\s*machine|lottery\s*wheel|tactile\s*(?:knob|lever|toy|synth)|arcade|playable\s*game)/i;

interface CachedFileEntry {
  readonly mtimeMs: number;
  readonly content: string;
}

const fileCache = new Map<string, CachedFileEntry>();
let resolvedRefsDirCache: string | null | undefined;
let resolvedMotionRefsDirCache: string | null | undefined;
let resolvedSvgCraftDirCache: string | null | undefined;
let resolvedVisualDirectorDirCache: string | null | undefined;
let resolvedAppRefsDirCache: string | null | undefined;
let resolvedAppComponentsDirCache: string | null | undefined;

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "").trim();
}

/**
 * Trims both the top `> **分层加载铁律**` routing callout and the trailing `## 按媒介路由`
 * index table from a specialist `SKILL.md` kernel when a concrete single-medium lens is already
 * being loaded, keeping resolved prompts 100% free of sibling-medium filenames or terms.
 */
function stripSkillRoutingSection(md: string): string {
  return md
    .replace(/^>\s*\*\*分层加载铁律\*\*[^\n]*\r?\n?/gim, "")
    .replace(/\r?\n##\s+按媒介路由[\s\S]*$/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readCachedMarkdownFile(absPath: string, stripFm = false): string | undefined {
  try {
    const stat = statSync(absPath);
    if (!stat.isFile()) return undefined;
    const cacheKey = stripFm ? `${absPath}#nofm` : absPath;
    const cached = fileCache.get(cacheKey);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.content;
    }
    const raw = readFileSync(absPath, "utf8").trim();
    const content = stripFm ? stripFrontmatter(raw) : raw;
    if (!content) return undefined;
    fileCache.set(cacheKey, { mtimeMs: stat.mtimeMs, content });
    return content;
  } catch {
    return undefined;
  }
}

/**
 * Resolves a skill's `references/` directory across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
function resolveSkillReferencesDir(relPath: string, explicitStartDir?: string): string | undefined {
  const startDirs = explicitStartDir
    ? [explicitStartDir]
    : [dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of startDirs) {
    let cur = resolve(start);
    for (let i = 0; i < 8; i += 1) {
      const candidate = join(cur, relPath);
      if (existsSync(candidate)) {
        return candidate;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return undefined;
}

/**
 * Resolves `skills/dp-web-design/references` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveWebDesignReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedRefsDirCache !== undefined) {
    return resolvedRefsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(WEB_DESIGN_REFS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedRefsDirCache = found ?? null;
  return found;
}

/**
 * Resolves `skills/dp-motion-director/references` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveMotionDirectorReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedMotionRefsDirCache !== undefined) {
    return resolvedMotionRefsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(MOTION_DIRECTOR_REFS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedMotionRefsDirCache = found ?? null;
  return found;
}

/**
 * Loads one targeted specialist handbook (`01`..`04`) from `skills/dp-motion-director/references/`
 * with the same `mtimeMs`-keyed hot-reload cache so L3 mounts only the 1–2 handbooks needed.
 */
export function loadMotionDirectorReferenceMarkdown(
  refId: MotionDirectorRefId,
  motionRefsDirOverride?: string,
): string | undefined {
  const refsDir = motionRefsDirOverride ?? resolveMotionDirectorReferencesDir();
  if (!refsDir) return undefined;
  return loadWebCraftReferenceMarkdown(MOTION_DIRECTOR_REF_FILES[refId], refsDir);
}

/**
 * Loads the dedicated medium-specific motion lens (`slides` or `app`) from
 * `skills/dp-motion-director/references/` so slides and App UI never ingest webpage scroll/WebGL bloat.
 */
export function loadMotionDirectorMediumLens(
  medium: "slides" | "app",
  motionRefsDirOverride?: string,
): string | undefined {
  const refsDir = motionRefsDirOverride ?? resolveMotionDirectorReferencesDir();
  if (!refsDir) return undefined;
  return loadWebCraftReferenceMarkdown(MOTION_MEDIUM_LENS_FILES[medium], refsDir);
}

export function resolveSvgCraftDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedSvgCraftDirCache !== undefined) {
    return resolvedSvgCraftDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(SVG_CRAFT_DIR_REL, explicitStartDir);
  if (!explicitStartDir) resolvedSvgCraftDirCache = found ?? null;
  return found;
}

export function resolveVisualDirectorDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedVisualDirectorDirCache !== undefined) {
    return resolvedVisualDirectorDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(VISUAL_DIRECTOR_DIR_REL, explicitStartDir);
  if (!explicitStartDir) resolvedVisualDirectorDirCache = found ?? null;
  return found;
}

/**
 * Loads the layered cross-medium SVG Craft directive (`skills/dp-svg-craft/SKILL.md` kernel +
 * the single matching medium lens `references/web.md` or `references/slides.md`).
 * Falls back cleanly to a legacy `svg-craft.md` inside an isolated test `refsDirOverride`.
 */
export function loadSvgCraftDirective(
  medium: "web" | "slides",
  overrideDir?: string,
): string | undefined {
  const svgDir = resolveSvgCraftDir(overrideDir);
  if (svgDir) {
    const rawKernel = readCachedMarkdownFile(join(svgDir, "SKILL.md"), true);
    const kernel = rawKernel ? stripSkillRoutingSection(rawKernel) : undefined;
    const lens = readCachedMarkdownFile(join(svgDir, "references", `${medium}.md`));
    const parts = [kernel, lens].filter((p): p is string => Boolean(p?.trim()));
    if (parts.length > 0) return parts.join("\n\n");
  }
  if (overrideDir) {
    return loadWebCraftReferenceMarkdown(SVG_CRAFT_FILE, overrideDir);
  }
  return undefined;
}

/**
 * Loads the layered cross-medium Motion Director directive (`skills/dp-motion-director/SKILL.md`
 * kernel, plus full on-demand web handbooks `01`..`04` when targeting `"web"`, or dedicated
 * medium lens `app.md` / `slides.md` when targeting `"app"` / `"slides"`). Uses the shared
 * `mtimeMs` hot-reload cache with ZERO text truncation so edits take effect immediately.
 */
export function loadMotionDirectorDirective(
  medium: "web" | "slides" | "app" = "web",
  motionRefsDirOverride?: string,
  options?: {
    readonly webRefs?: readonly MotionDirectorRefId[] | undefined;
  },
): string | undefined {
  const refsDir = motionRefsDirOverride ?? resolveMotionDirectorReferencesDir();
  if (!refsDir) return undefined;
  const skillRoot = dirname(refsDir);
  const rawKernel = readCachedMarkdownFile(join(skillRoot, "SKILL.md"), true);
  const kernel = rawKernel ? stripSkillRoutingSection(rawKernel) : undefined;
  const parts: string[] = [];
  if (kernel?.trim()) parts.push(kernel.trim());

  if (medium === "slides" || medium === "app") {
    const lens = loadMotionDirectorMediumLens(medium, refsDir);
    if (lens?.trim()) parts.push(lens.trim());
  } else {
    const requestedRefs: readonly MotionDirectorRefId[] =
      options?.webRefs && options.webRefs.length > 0 ? options.webRefs : ["01"];
    const seen = new Set<MotionDirectorRefId>();
    for (const refId of requestedRefs) {
      if (seen.has(refId)) continue;
      seen.add(refId);
      const doc = loadMotionDirectorReferenceMarkdown(refId, refsDir);
      if (doc?.trim()) parts.push(doc.trim());
    }
  }
  return parts.length > 0 ? parts.join("\n\n---\n\n") : undefined;
}

/**
 * Loads the layered cross-medium Visual & Media Director directive (`skills/dp-visual-director/SKILL.md`
 * kernel + the single matching medium lens `web` | `slides` | `video`).
 */
export function loadVisualDirectorDirective(
  medium: "web" | "slides" | "video",
  overrideDir?: string,
): string | undefined {
  const dir = resolveVisualDirectorDir(overrideDir);
  if (!dir) return undefined;
  const rawKernel = readCachedMarkdownFile(join(dir, "SKILL.md"), true);
  const kernel = rawKernel ? stripSkillRoutingSection(rawKernel) : undefined;
  const lens = readCachedMarkdownFile(join(dir, "references", `${medium}.md`));
  const parts = [kernel, lens].filter((p): p is string => Boolean(p?.trim()));
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/**
 * Resolves `skills/dp-app-design/references` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveAppDesignReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedAppRefsDirCache !== undefined) {
    return resolvedAppRefsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(APP_DESIGN_REFS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedAppRefsDirCache = found ?? null;
  return found;
}

/**
 * Resolves `skills/dp-app-design/components` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveAppDesignComponentsDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedAppComponentsDirCache !== undefined) {
    return resolvedAppComponentsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(APP_DESIGN_COMPONENTS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedAppComponentsDirCache = found ?? null;
  return found;
}

/**
 * Loads a Markdown handbook from `skills/dp-web-design/references/` with an `mtimeMs`-keyed
 * cache so runtime reads are instant while live edits to the Skill take effect immediately
 * without restarting the server.
 */
export function loadWebCraftReferenceMarkdown(
  filename: string,
  refsDirOverride?: string,
): string | undefined {
  const refsDir = refsDirOverride ?? resolveWebDesignReferencesDir();
  if (!refsDir) return undefined;
  const absPath = join(refsDir, filename);
  try {
    const stat = statSync(absPath);
    if (!stat.isFile()) return undefined;
    const cached = fileCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.content;
    }
    const content = readFileSync(absPath, "utf8").trim();
    if (!content) return undefined;
    fileCache.set(absPath, { mtimeMs: stat.mtimeMs, content });
    return content;
  } catch {
    return undefined;
  }
}

/**
 * Extracts a single `## <prefix>` section from a shared reference handbook in
 * `skills/dp-web-design/references/` so multiple skills can live in one single-source file
 * while L3 mounts only the exact slice needed for a task.
 */
export function loadWebCraftMarkdownSection(
  filename: string,
  headingPrefix: string,
  refsDirOverride?: string,
): string | undefined {
  const full = loadWebCraftReferenceMarkdown(filename, refsDirOverride);
  if (!full) return undefined;
  const lines = full.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line.trim().startsWith(headingPrefix));
  if (startIdx < 0) return full;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i]?.trim() ?? "")) {
      endIdx = i;
      break;
    }
  }
  const slice = lines
    .slice(startIdx, endIdx)
    .join("\n")
    .replace(/\n---\s*$/, "")
    .trim();
  return slice || full;
}

/**
 * Loads the single shared webpage master handbook (`skills/dp-web-design/references/web-engineering-floor.md`)
 * covering style-agnostic aesthetics, CJK typography legibility, Anti-AI-Slop redlines, and 60fps
 * engineering across both Route A (full v6 DESIGN.md) and Route B without overriding layout or style.
 */
export function loadWebEngineeringFloorDirective(refsDirOverride?: string): string | undefined {
  return loadWebCraftReferenceMarkdown(WEB_ENGINEERING_FLOOR_FILE, refsDirOverride);
}

/**
 * Loads the software/App UI craft core (`skills/dp-app-design/references/app-craft-core.md`).
 */
export function loadAppCraftCoreDirective(refsDirOverride?: string): string | undefined {
  const refsDir = refsDirOverride ?? resolveAppDesignReferencesDir();
  if (!refsDir) return undefined;
  return loadWebCraftReferenceMarkdown(APP_CRAFT_CORE_FILE, refsDir);
}

/**
 * Returns true when the prompt targets a software/App/dashboard/mobile workbench UI
 * rather than a marketing landing page or brand website.
 */
export function shouldAttachAppUiCraft(prompt: string, title?: string): boolean {
  return classifyWebEntryChannel(prompt, title).isAppUi;
}

/**
 * Returns true when the prompt requests a tactile playable experience (mini-game, gacha,
 * lottery wheel, knob/lever/synth toy) that benefits from the specialized play handbook.
 */
export function shouldAttachPlayTactileCraft(prompt: string, title?: string): boolean {
  return PLAY_TACTILE_INTENT_RE.test(`${title ?? ""}\n${prompt}`);
}

/**
 * Loads optional specialized craft handbooks on demand (e.g. App UI craft or tactile play) so normal
 * brand/landing pages pay zero extra context tokens while App or game requests get full craft rules.
 */
export function loadOptionalWebCraftAddons(
  prompt: string,
  title?: string,
  refsDirOverride?: string,
  options?: { readonly skipAppCraft?: boolean },
): string | undefined {
  const addons: string[] = [];
  if (!options?.skipAppCraft && shouldAttachAppUiCraft(prompt, title)) {
    const appDoc = loadAppCraftCoreDirective(refsDirOverride);
    if (appDoc) {
      addons.push(
        `[软件与 App UI 专项工艺核心（自动按需挂载自 skills/dp-app-design/references/${APP_CRAFT_CORE_FILE}）]\n${appDoc}`,
      );
    }
  }
  if (shouldAttachPlayTactileCraft(prompt, title)) {
    const playDoc = loadWebCraftMarkdownSection(LAYOUT_MEDIA_CRAFT_FILE, "## 3.", refsDirOverride);
    if (playDoc) {
      addons.push(
        `[专项玩法与强手感操控手册（自动按需挂载自 skills/dp-web-design/references/${LAYOUT_MEDIA_CRAFT_FILE}）]\n${playDoc}`,
      );
    }
  }
  return addons.length > 0 ? addons.join("\n\n") : undefined;
}

/**
 * Composes static system instructions for dedicated HTML webpage generator sub-models.
 * Mounts the slim, conflict-free `web-engineering-floor.md` (~1.5KB) in the static prefix so
 * Prompt Cache stays hot while Route A (full v6 DESIGN.md) and Route B (visual/image fallback)
 * orchestrate layout skeletons and motion dynamically in L3 without clashing.
 */
export function buildWebpageGeneratorInstructions(
  baseInstructions: string,
  refsDirOverride?: string,
): string {
  const floor = loadWebEngineeringFloorDirective(refsDirOverride);
  const fontMenu = buildCompactFontMenuPrompt("webpage");
  if (!floor) return `${baseInstructions}\n\n${fontMenu}`;
  return `${baseInstructions}\n\n${floor}\n\n${fontMenu}`;
}

/**
 * Composes static system instructions for dedicated Software / App UI generator sub-models.
 * Mounts ONLY the slim, conflict-free `app-craft-core.md` (zero legacy 8-style presets dump);
 * skin tokens come exclusively from the unified `DESIGN.md` or the selected reference image,
 * bridged dynamically in L3 into on-demand sliced `primitives.css` components.
 */
export function buildAppGeneratorInstructions(
  baseInstructions: string,
  refsDirOverride?: string,
): string {
  const appCore = loadAppCraftCoreDirective(refsDirOverride);
  const fontMenu = buildCompactFontMenuPrompt("webpage");
  if (!appCore) return `${baseInstructions}\n\n${fontMenu}`;
  return `${baseInstructions}\n\n${appCore}\n\n${fontMenu}`;
}
