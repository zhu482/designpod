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
 * - Co-mounts layered cross-medium specialist lenses orthogonally (NEVER skipped just because
 *   `DESIGN.md` is bound, and NEVER polluted with webpage scroll/WebGL rules):
 *     - `dp-svg-craft` Kernel + Slides Lens (`skills/dp-svg-craft/SKILL.md` + `references/slides.md`)
 *     - `dp-motion-director` Slides Lens (`skills/dp-motion-director/references/slides.md`)
 *     - Slide Media Craft (`skills/dp-slides-design/references/slides-media-motion-export.md` §1–§2)
 */

import {
  loadMotionDirectorMediumLens,
  loadSvgCraftDirective,
  loadVisualDirectorDirective,
  loadWebCraftReferenceMarkdown,
  MOTION_CRAFT_FILE,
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

/**
 * Loads the dedicated PPT motion lens (`skills/dp-motion-director/references/slides.md`) paired
 * with slide-specific export rules — zero webpage scroll/WebGL truncation hacks, bounded cleanly
 * for prompt-cache friendliness.
 */
export function loadSlidesMotionCraftDirective(options?: {
  readonly refsDirOverride?: string | undefined;
  readonly webRefsDirOverride?: string | undefined;
}): string | undefined {
  const slidesMotionLens =
    loadMotionDirectorMediumLens("slides", options?.webRefsDirOverride) ??
    loadWebCraftReferenceMarkdown(MOTION_CRAFT_FILE, options?.webRefsDirOverride)?.slice(0, 2_400);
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
    slidesMotionLens
      ? `[协同工艺 · 共享动效导演核心 · 演示文稿翻页动效与导出安全红线（绝不覆盖 Deck DESIGN.md 配色与材质）]\n${slidesMotionLens}`
      : "",
    pptMotionSection,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/**
 * Loads the unified layered SVG Craft directive for PPT (`skills/dp-svg-craft/SKILL.md` kernel +
 * `references/slides.md` lens). Supports isolated test `refsDirOverride` cleanly.
 */
export function loadCombinedSlidesSvgCraftDirective(options?: {
  readonly refsDirOverride?: string | undefined;
  readonly webRefsDirOverride?: string | undefined;
}): string | undefined {
  if (options?.refsDirOverride) {
    const overrideDelta = loadSlidesSvgCraftDirective(options.refsDirOverride);
    if (overrideDelta) {
      return `[演示文稿 1280×720 专属 SVG 工艺规范]\n${overrideDelta}`;
    }
  }
  const layered = loadSvgCraftDirective("slides", options?.webRefsDirOverride);
  if (layered) {
    return `[共享矢量工艺底座 · DesignPod SVG Craft · 演示文稿 1280×720 专属 SVG 增量规范]\n${layered}`;
  }
  const fallbackDelta = loadSlidesSvgCraftDirective(options?.refsDirOverride);
  return fallbackDelta ? `[演示文稿 1280×720 专属 SVG 工艺规范]\n${fallbackDelta}` : undefined;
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
  const slidesVisualLens = !opts.refsDirOverride
    ? loadVisualDirectorDirective("slides", opts.webRefsDirOverride)
    : undefined;
  const combinedMediaCraft = [slidesVisualLens, mediaSlotCraft].filter(Boolean).join("\n\n");
  return {
    svgCraft: loadCombinedSlidesSvgCraftDirective(opts),
    mediaSlotCraft: combinedMediaCraft || undefined,
    motionCraft:
      opts.enableMotionCraft === false ? undefined : loadSlidesMotionCraftDirective(opts),
  };
}
