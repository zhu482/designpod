import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSvgCraftDirective } from "./craft-directives.js";
import type { DeckReadingMode } from "./deck-spec.js";
import { DECK_ARCHETYPE_IDS, DECK_ARCHETYPES, DECK_MODES, DECK_STAGE } from "./deck-spec.js";
import { buildCompactFontMenuPrompt } from "./font-catalog.js";

const SLIDES_REFS_REL = join("skills", "dp-slides-design", "references");
const SLIDES_CRAFT_CORE_FILE = "slides-craft-core.md";
const SLIDES_NARRATIVE_LAYOUTS_FILE = "slides-narrative-and-layouts.md";
const SLIDES_SVG_CRAFT_FILE = "slides-svg-craft.md";
const SLIDES_MEDIA_MOTION_EXPORT_FILE = "slides-media-motion-export.md";

interface CachedFileEntry {
  readonly mtimeMs: number;
  readonly content: string;
}

const fileCache = new Map<string, CachedFileEntry>();
let resolvedRefsDirCache: string | null | undefined;

/**
 * Resolves `skills/dp-slides-design/references` across local dev workspaces, Vitest runs
 * and packaged `odb-server/` bundles.
 */
export function resolveSlidesReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedRefsDirCache !== undefined) {
    return resolvedRefsDirCache ?? undefined;
  }
  const startDirs = explicitStartDir
    ? [explicitStartDir]
    : [dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of startDirs) {
    let cur = resolve(start);
    for (let i = 0; i < 8; i += 1) {
      const candidate = join(cur, SLIDES_REFS_REL);
      if (existsSync(candidate)) {
        if (!explicitStartDir) resolvedRefsDirCache = candidate;
        return candidate;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  if (!explicitStartDir) resolvedRefsDirCache = null;
  return undefined;
}

/** Reads a handbook from `skills/dp-slides-design/references/` with an mtime-keyed cache. */
export function loadSlidesReferenceMarkdown(
  filename: string,
  refsDirOverride?: string,
): string | undefined {
  const refsDir = refsDirOverride ?? resolveSlidesReferencesDir();
  if (!refsDir) return undefined;
  const absPath = join(refsDir, filename);
  try {
    const stat = statSync(absPath);
    if (!stat.isFile()) return undefined;
    const cached = fileCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.content;
    const content = readFileSync(absPath, "utf8").trim();
    if (!content) return undefined;
    fileCache.set(absPath, { mtimeMs: stat.mtimeMs, content });
    return content;
  } catch {
    return undefined;
  }
}

/** The single-source-of-truth deck craft core shared by chat and canvas-card generation. */
export function loadSlidesCraftCoreDirective(refsDirOverride?: string): string | undefined {
  return loadSlidesReferenceMarkdown(SLIDES_CRAFT_CORE_FILE, refsDirOverride);
}

/** High-craft inline SVG chart/diagram/isometric directive injected on visual-diagram slides. */
export function loadSlidesSvgCraftDirective(refsDirOverride?: string): string | undefined {
  if (refsDirOverride) {
    const overridden = loadSlidesReferenceMarkdown(SLIDES_SVG_CRAFT_FILE, refsDirOverride);
    if (overridden) return overridden;
  }
  return loadSvgCraftDirective("slides");
}

/** Unified narrative, brand-first & 16-archetype planning handbook. */
export function loadSlidesNarrativeLayoutsDirective(refsDirOverride?: string): string | undefined {
  return loadSlidesReferenceMarkdown(SLIDES_NARRATIVE_LAYOUTS_FILE, refsDirOverride);
}

/** Unified imagery, adaptive motion & full-fidelity PPTX/PDF export handbook. */
export function loadSlidesMediaMotionExportDirective(refsDirOverride?: string): string | undefined {
  return loadSlidesReferenceMarkdown(SLIDES_MEDIA_MOTION_EXPORT_FILE, refsDirOverride);
}

export const DECK_GENERATOR_INSTRUCTIONS = [
  "You are a dedicated high-speed, text-only presentation deck generator for Loom Canvas with NO tools.",
  "Output ONLY one complete, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>. Every slide is one fixed 1280×720 frame, never a responsive page.",
  'STREAMING RENDER ORDER (MANDATORY): emit `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="loom-presentation-ratio" content="16:9"><title>...</title><style>...</style></head><body>` FIRST (ALL CSS inside `<head><style>` BEFORE `<body>`), then each `<section class="loom-slide">` strictly in slide order, and put the deck runtime `<script>` ONLY at the very end right before `</body>`.',
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER include markdown prose or explanations outside the HTML.",
  'VISUAL MEDIUM RULE: Follow the active `Deck DESIGN.md` 100% for palette, typography, and surface craft. When image generation is enabled, place art-directed `<img data-loom-img-slot="..." />` or `<img data-loom-image-prompt="..." />` slots on cover and narrative/product/plate slides (3–5 on short decks, up to 10 on long decks). Use proportional inline `<svg data-loom-chart="1">` / `<svg data-loom-diagram="1">` for data/architecture/timelines and `<i data-loom-icon="lucide:..." data-size="20" data-stroke="1.75"></i>` for icons. NEVER hand-draw large decorative/portrait/map/scenery SVG doodles (>120px).',
  "Craft rules: one idea per slide, clear typographic hierarchy, crisp contrast, zero text overflow beyond 1280×720, zero broken external stock URLs or placeholder TODO/Lorem ipsum text.",
].join("\n");

/**
 * Composes static system instructions for the dedicated deck generator sub-model. Keeping the
 * craft core in the static prefix preserves Prompt Cache hits and removes drift between the
 * Skill handbook and code generation.
 */
export function buildSlidesGeneratorInstructions(
  baseInstructions: string = DECK_GENERATOR_INSTRUCTIONS,
  refsDirOverride?: string,
): string {
  const craftCore = loadSlidesCraftCoreDirective(refsDirOverride);
  const fontMenu = buildCompactFontMenuPrompt("presentation");
  if (!craftCore) return `${baseInstructions}\n\n${fontMenu}`;
  return `${baseInstructions}\n\n${craftCore}\n\n${fontMenu}`;
}

function range([lo, hi]: readonly [number, number]): string {
  return `${lo}–${hi}px`;
}

/** Compact per-mode design anchors injected next to the outline so the numbers are in context. */
export function buildDeckSpecBlock(mode: DeckReadingMode): string {
  const spec = DECK_MODES[mode];
  const { px } = spec;
  return [
    `<deck-spec mode="${mode}" label="${spec.label}">`,
    `舞台 ${DECK_STAGE.width}×${DECK_STAGE.height}，页边距左右 ${DECK_STAGE.marginX}px、上下 ${DECK_STAGE.marginTop}px；页脚带 ${DECK_STAGE.footerBandHeight}px。`,
    `字号：封面主标 ${range(px.coverTitle)}，章节标题 ${range(px.sectionTitle)}，页标题 ${range(px.pageTitle)}，导语 ${range(px.lead)}，正文 ${range(px.body)}，小字 ${range(px.small)}，页脚 ${range(px.footer)}，大数字 ${range(px.bigNumber)}。整套只用 4–5 档，至多 2 个临时展示字号。`,
    `密度：每页可见字符不超过 ${spec.maxChars}（封面 ${spec.coverMaxChars}），内容块不超过 ${spec.maxBlocks} 个；超出就拆页，不缩字。`,
    "</deck-spec>",
  ].join("\n");
}

/** One-line archetype catalog for outline prompts. */
export function buildArchetypeCatalogLines(): string {
  return DECK_ARCHETYPE_IDS.map((id) => {
    const spec = DECK_ARCHETYPES[id];
    const range =
      spec.minItems === spec.maxItems ? `${spec.minItems}` : `${spec.minItems}-${spec.maxItems}`;
    return `- ${id} (${spec.name}): items ${range}; roles ${spec.roles.join("/")}`;
  }).join("\n");
}
