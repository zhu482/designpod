/**
 * L3 Presentation (PPT) Orthogonal Skill Orchestrator.
 *
 * Mirrors `l3-director.ts` for fixed 1280×720 slide decks:
 * - Single source of truth for BOTH Slide 1 shell instructions AND Slides 2..N parallel worker
 *   instructions.
 * - Explicit 3-tier Authority Hierarchy so `Deck DESIGN.md`, slide content structure, and optional
 *   per-slide reference images NEVER fight each other:
 *     1. `Deck DESIGN.md` owns visual skin (palette, polarity, typography, surface craft, weights).
 *     2. Slide outline & content structure owns zones & layout skeleton.
 *     3. Per-slide reference image is strictly optional detail/chart craft inspiration (100% re-skinned).
 * - Co-mounts shared specialist craft skills orthogonally (NEVER skipped just because `DESIGN.md`
 *   is bound):
 *     - Shared SVG Craft base (`skills/dp-web-design/references/svg-craft.md`) + PPT 1280×720 delta
 *       (`skills/dp-slides-design/references/slides-svg-craft.md`)
 *     - Shared Motion Director (`skills/dp-motion-director/SKILL.md`, fallback to
 *       `skills/dp-web-design/references/motion-and-scroll-narrative.md`) + PPT export-safe motion rules
 *     - Slide Media Craft (`skills/dp-slides-design/references/slides-media-motion-export.md` §1–§2)
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadWebCraftReferenceMarkdown,
  MOTION_CRAFT_FILE,
  SVG_CRAFT_FILE,
} from "./craft-directives.js";
import { buildCompactFontMenuPrompt } from "./font-catalog.js";
import {
  DECK_GENERATOR_INSTRUCTIONS,
  loadSlidesCraftCoreDirective,
  loadSlidesMediaMotionExportDirective,
  loadSlidesSvgCraftDirective,
} from "./slides-craft.js";

const SINGLE_SLIDE_SHELL_HEADER = [
  "You are a Principal Presentation Designer authoring ONE single 1280×720 HTML5 slide with NO tools.",
  'Output ONLY `<style data-loom-slide-css="N">...</style>` (all classes prefixed `.sN-` or scoped to `[data-loom-slide="N"]`) followed immediately by ONE `<section class="loom-slide" data-loom-slide="N" data-slide="N" ...>...</section>`. No document wrapper, HUD, `<script>`, or prose.',
  "AUTHORITY ORDER: (1) Locked `Deck DESIGN.md` & shared `<head>` `:root` tokens own 100% of palette, polarity, font families, surface materiality, border radius, and headline weight; (2) `<target-slide>` content & role own information hierarchy and zone split (1 clear focal point, <=2 zones); (3) any attached per-slide reference image is optional geometry/diagram detail craft only — strip its original colors/text and never force empty columns.",
].join("\n");

const PPT_MOTION_GUARDRAIL_BLOCK = [
  "[协同工艺 · 演示文稿翻页动效与导出安全红线（严禁覆盖 Deck DESIGN.md 配色与材质）]",
  "- 用 `.loom-slide.is-active` 触发本页专属入场与微动效（速度感与节奏按题材与 `Deck DESIGN.md` 材质定制，优先用位移、裁切揭示、景深分层、SVG 路径描绘与聚焦强调，拒绝全员机械淡入淡出）。",
  "- 每页动效严格用 GPU 合成属性（`transform` / `opacity` / `clip-path` / `stroke-dashoffset`），严禁阻塞翻页或留下 `opacity: 0` 死坑。",
  '- 必须保证导出与审计安全：在 `@media (prefers-reduced-motion: reduce), print` 与 `html[data-loom-audit="1"]` 下全部元素立刻锁定为最终清晰态（`animation: none !important; opacity: 1 !important; transform: none !important;`）。',
].join("\n");

interface CachedMarkdown {
  readonly mtimeMs: number;
  readonly content: string;
}

const motionDirectorCache = new Map<string, CachedMarkdown>();
let motionDirectorPathCache: string | null | undefined;

function resolveMotionDirectorSkillPath(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && motionDirectorPathCache !== undefined) {
    return motionDirectorPathCache ?? undefined;
  }
  const startDirs = explicitStartDir
    ? [explicitStartDir]
    : [dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of startDirs) {
    let cur = resolve(start);
    for (let i = 0; i < 8; i += 1) {
      const candidate = join(cur, "skills", "dp-motion-director", "SKILL.md");
      if (existsSync(candidate)) {
        if (!explicitStartDir) motionDirectorPathCache = candidate;
        return candidate;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  if (!explicitStartDir) motionDirectorPathCache = null;
  return undefined;
}

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "").trim();
}

/**
 * Loads the shared Motion Director brain (`skills/dp-motion-director/SKILL.md`, with fallback to
 * `skills/dp-web-design/references/motion-and-scroll-narrative.md`) combined with PPT-specific
 * slide-transition & export-safety rules. Bounded cleanly for prompt-cache friendliness.
 */
export function loadSlidesMotionCraftDirective(options?: {
  readonly refsDirOverride?: string | undefined;
  readonly webRefsDirOverride?: string | undefined;
}): string | undefined {
  let sharedMotion = "";
  const directorPath = resolveMotionDirectorSkillPath(options?.webRefsDirOverride);
  if (directorPath) {
    try {
      const stat = statSync(directorPath);
      if (stat.isFile()) {
        const cached = motionDirectorCache.get(directorPath);
        if (cached && cached.mtimeMs === stat.mtimeMs) {
          sharedMotion = cached.content;
        } else {
          const raw = stripFrontmatter(readFileSync(directorPath, "utf8"));
          const bounded = raw.slice(0, 3_600).trim();
          if (bounded) {
            motionDirectorCache.set(directorPath, { mtimeMs: stat.mtimeMs, content: bounded });
            sharedMotion = bounded;
          }
        }
      }
    } catch {
      // Fall back cleanly to web motion handbook below
    }
  }
  if (!sharedMotion) {
    sharedMotion =
      loadWebCraftReferenceMarkdown(MOTION_CRAFT_FILE, options?.webRefsDirOverride)?.slice(
        0,
        3_200,
      ) ?? "";
  }
  const mediaExportDoc = loadSlidesMediaMotionExportDirective(options?.refsDirOverride);
  const pptMotionSection = (() => {
    if (!mediaExportDoc) return "";
    const startIdx = mediaExportDoc.indexOf("## 3.");
    const endIdx = mediaExportDoc.indexOf("## 4.");
    if (startIdx < 0) return "";
    return (
      endIdx > startIdx ? mediaExportDoc.slice(startIdx, endIdx) : mediaExportDoc.slice(startIdx)
    ).trim();
  })();

  const parts = [
    PPT_MOTION_GUARDRAIL_BLOCK,
    pptMotionSection,
    sharedMotion
      ? `[共享动效导演核心 · 按演示文稿 1280×720 翻页场景择要执行，仅借节奏、曲线与层次设计，忽略网页滚轮/WebGL 大场景规则]\n${sharedMotion}`
      : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/**
 * Loads the unified SVG Craft directive for PPT: shared cross-product base
 * (`skills/dp-web-design/references/svg-craft.md`) + PPT 1280×720 specialized delta
 * (`skills/dp-slides-design/references/slides-svg-craft.md`).
 */
export function loadCombinedSlidesSvgCraftDirective(options?: {
  readonly refsDirOverride?: string | undefined;
  readonly webRefsDirOverride?: string | undefined;
}): string | undefined {
  const sharedBase = loadWebCraftReferenceMarkdown(SVG_CRAFT_FILE, options?.webRefsDirOverride);
  const pptDelta = loadSlidesSvgCraftDirective(options?.refsDirOverride);
  const parts = [
    sharedBase ? `[共享矢量工艺底座 · DesignPod SVG Craft]\n${sharedBase}` : "",
    pptDelta ? `[演示文稿 1280×720 专属 SVG 增量规范]\n${pptDelta}` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/**
 * Extracts sections 1–4 of `slides-craft-core.md` (everything except the Slide 1 runtime shell
 * snippet in section 5) so parallel Slides 2..N share the exact same craft core as Slide 1 without
 * repeating the stage `<script>` boilerplate.
 */
function stripSlide1ShellSection(craftCore: string): string {
  const shellIdx = craftCore.search(/^##\s+5\.\s*舞台外壳/m);
  return (shellIdx > 0 ? craftCore.slice(0, shellIdx) : craftCore).trim();
}

export interface DeckOrchestrationOptions {
  readonly refsDirOverride?: string | undefined;
  readonly webRefsDirOverride?: string | undefined;
  /** Set false when user explicitly requests static/no-motion slides. Defaults to true. */
  readonly enableMotionCraft?: boolean | undefined;
}

/**
 * Builds the static, cache-friendly system instructions for Slide 1 + shared HTML5 deck shell,
 * always co-mounting `slides-craft-core.md`, font catalog, and (unless static) shared motion craft.
 */
export function buildDeckShellOrchestratedInstructions(
  optionsOrRefsDir?: string | DeckOrchestrationOptions,
): string {
  const opts: DeckOrchestrationOptions =
    typeof optionsOrRefsDir === "string"
      ? { refsDirOverride: optionsOrRefsDir }
      : (optionsOrRefsDir ?? {});
  const craftCore = loadSlidesCraftCoreDirective(opts.refsDirOverride);
  const motionCraft =
    opts.enableMotionCraft === false
      ? undefined
      : loadSlidesMotionCraftDirective({
          refsDirOverride: opts.refsDirOverride,
          webRefsDirOverride: opts.webRefsDirOverride,
        });
  const fontMenu = buildCompactFontMenuPrompt("presentation");
  return [DECK_GENERATOR_INSTRUCTIONS, craftCore, motionCraft, fontMenu]
    .filter((part): part is string => Boolean(part?.trim()))
    .join("\n\n");
}

/**
 * Builds the static, cache-friendly system instructions for parallel Slides 2..N workers,
 * mounting the exact same single-source `slides-craft-core.md` (minus Slide 1 shell script) +
 * shared motion craft so inner slides never drift from Slide 1's quality bar.
 */
export function buildSingleSlideOrchestratedInstructions(
  optionsOrRefsDir?: string | DeckOrchestrationOptions,
): string {
  const opts: DeckOrchestrationOptions =
    typeof optionsOrRefsDir === "string"
      ? { refsDirOverride: optionsOrRefsDir }
      : (optionsOrRefsDir ?? {});
  const craftCore = loadSlidesCraftCoreDirective(opts.refsDirOverride);
  const motionCraft =
    opts.enableMotionCraft === false
      ? undefined
      : loadSlidesMotionCraftDirective({
          refsDirOverride: opts.refsDirOverride,
          webRefsDirOverride: opts.webRefsDirOverride,
        });
  return [
    SINGLE_SLIDE_SHELL_HEADER,
    craftCore ? stripSlide1ShellSection(craftCore) : undefined,
    motionCraft,
  ]
    .filter((part): part is string => Boolean(part?.trim()))
    .join("\n\n");
}

/**
 * Returns on-demand specialist directives (shared+PPT SVG craft & media/export craft) loaded
 * cleanly from the single-source handbooks without duplicating rules in TypeScript strings.
 */
export function loadDeckSpecialistDirectives(
  optionsOrRefsDir?: string | DeckOrchestrationOptions,
): {
  readonly svgCraft?: string | undefined;
  readonly mediaSlotCraft?: string | undefined;
  readonly motionCraft?: string | undefined;
} {
  const opts: DeckOrchestrationOptions =
    typeof optionsOrRefsDir === "string"
      ? { refsDirOverride: optionsOrRefsDir }
      : (optionsOrRefsDir ?? {});
  const mediaExportDoc = loadSlidesMediaMotionExportDirective(opts.refsDirOverride);
  const mediaSlotCraft = (() => {
    if (!mediaExportDoc) return undefined;
    const startIdx = mediaExportDoc.indexOf("## 1.");
    const endIdx = mediaExportDoc.indexOf("## 3.");
    if (startIdx < 0) return undefined;
    return (
      endIdx > startIdx ? mediaExportDoc.slice(startIdx, endIdx) : mediaExportDoc.slice(startIdx)
    ).trim();
  })();
  return {
    svgCraft: loadCombinedSlidesSvgCraftDirective(opts),
    mediaSlotCraft,
    motionCraft:
      opts.enableMotionCraft === false ? undefined : loadSlidesMotionCraftDirective(opts),
  };
}
