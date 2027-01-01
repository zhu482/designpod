/**
 * DesignPod V7.7 Visual-First + Motion/Video/Multiplane Distillation Prompt Builders.
 *
 * Pure prompt builders (zero side effects, zero artificial truncation) shared across EVERY
 * product extraction entry point (Built-in Browser card, Browser Detail Workspace, Design System
 * Studio, Inspiration Gallery, Chat `extract_design_system` tool, MCP server, and Workflows).
 */

import type { WebDeepStructureBundle } from "./preprocessors.js";

export const V7_DISTILL_SYSTEM_INSTRUCTIONS = [
  "You are a principal Awwwards / Apple-grade Web Design Systems Architect.",
  'Compile a 100% business-stripped, CODE-FIRST, visual-first, pixel-faithful, motion-and-video-faithful, zero-hallucination `loom.design-system/v7` (`schema_version: "7.0"`, `depth: "full"`) Web Template Capsule.',
  "Return ONLY the raw Markdown document starting on line 1 with `---` YAML frontmatter. No wrapper fences, no preamble, no commentary.",
].join("\n");

export interface BuildV7FullDistillationPromptInput {
  readonly baselineVisualMarkdown: string;
  readonly structure?: WebDeepStructureBundle;
  readonly rawHtmlSnippet?: string;
  readonly sourceUrl?: string;
  readonly frameSummary?: ReadonlyArray<{
    readonly file: string;
    readonly yVh: number;
    readonly label: string;
  }>;
  readonly frameCount: number;
}

function extractCleanDomain(rawUrl: string | undefined): string {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return "";
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Builds the full V7.7 distillation prompt from live measured DOM/motion/media probe data and
 * attached multi-screen keyframes. Deliberately applies ZERO arbitrary char truncation so rich
 * multi-act websites retain every visual module, gradient stop, video stage, and ScrollTrigger.
 */
export function buildV7FullDistillationPrompt(input: BuildV7FullDistillationPromptInput): string {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(input.baselineVisualMarkdown);
  const baselineFm = (fmMatch?.[1] ?? "").trim();
  const domainHint = extractCleanDomain(input.sourceUrl);
  const structureJson = input.structure ? JSON.stringify(input.structure, null, 2) : undefined;
  const keyframesHint =
    input.frameSummary && input.frameSummary.length > 0
      ? input.frameSummary
          .map((f) => `  - { file: "${f.file}", y_vh: ${f.yVh}, role: "${f.label}" }`)
          .join("\n")
      : '  - { file: "kf_00.webp", y_vh: 0.0, role: "hero" }';

  return [
    V7_DISTILL_SYSTEM_INSTRUCTIONS,
    "",
    "# DesignPod V7.7 Visual-First + Motion/Video/Multiplane Distillation Standard",
    "",
    'Compile a **100% business-stripped, CODE-FIRST, visual-first, pixel-faithful, motion-and-video-faithful, zero-hallucination `loom.design-system/v7` Full Web Template Capsule (`depth: "full"`)**.',
    "Output MUST be **~65%+ concrete runnable CSS recipes, exact untruncated gradients/textures, exact per-module heading tiers & border topology, height-locked stages, and runnable GSAP/Lenis/Canvas/Video/CSS motion kernels**, with only crisp 1–2 line structural notes.",
    "**Target density**: **~20,000–32,000 chars total** — NEVER repeat rules across Section 1, 2, and 3; keep each Act concise and recipe-focused rather than pasting redundant full-page HTML boilerplate.",
    "",
    "## NON-NEGOTIABLE V7.7 LAWS",
    "1. **FRONTMATTER & CANVAS COMPATIBILITY**:",
    '   - Line 1 MUST start with `---` declaring `schema: "loom.design-system/v7"`, `schema_version: "7.0"`, `depth: "full"`, `granularity: "site"`, `name`, `description`, `template_id`, `page_archetype`, `tone`, `color_hue`, `style`, `density`, `surface_craft`, `font_style`, `hero_medium`, `aesthetic_score`, `page_length_vh`, `acts_total`, `section_blocks`, `has_pricing`, `has_comparison`, `has_faq`, `has_testimonials`, `has_video`, `motion_tier`, `motion_feel`, `motion_primitives`, `interaction_patterns`, `keyframes`, `search_tags` (EN + ZH), `aesthetic_summary`, and `aesthetic_summary_zh` (pure visual sentences — ZERO CSS/code tokens in summaries).',
    "   - Preserve exact measured `colors`, `typography`, `rounded`, `spacing`, `motion`, and `components` YAML tokens from the measured baseline below so Canvas 6-Tab preview cards and compilers audit at >=90/100. Replace any framework-hashed font names (e.g. `__Inter_7c7bf3`) with clean canonical font family names (`Inter`), and write a fresh, concise visual `description` (never copy raw `#hex` lists from the baseline `description`).",
    `2. **STRICT BUSINESS STRIPPING**: ZERO mentions of the source domain${domainHint ? ` (\`${domainHint}\`)` : ""}, brand names, customer/person names, or original marketing copy anywhere outside \`liveUrl:\`.`,
    "3. **100% VISUAL MODULE & HEADING COVERAGE**:",
    "   - EVERY entry in `visualModules[]` MUST appear as an Act or sub-stage in Section 2 — NEVER drop a section heading or flatten distinct heading tiers (`--text-h1`, `--text-h2-xl`, `--text-h2-lg`, `--text-h2-md`, `--text-h2-sm`). Preserve two-tone split headings (`twoToneParts`) and `companionRightDesc` two-column headers.",
    "4. **ZERO-HALLUCINATION ('零加戏') & DUAL-STATE NAV LOCK**:",
    "   - Check `navAtTop.visibleAtTop`: if `false`, the floating navbar MUST start hidden at `scrollY = 0` (`opacity: 0; pointer-events: none;`) and reveal ONLY after scrolling past the Hero.",
    "   - Check `hasSubtitle` per module: if `false`, lock `no_subtitle: true` and NEVER invent filler paragraphs or uninvited window titlebars / section counters / boxes around borderless lists.",
    "5. **UNTRUNCATED GRADIENTS, TEXTURES & CONTINUOUS BENTO BORDERS**:",
    "   - Copy full multi-stop `linear-gradient` / `radial-gradient` strings from `gradients[]` verbatim; preserve shared continuous `1px` Bento frame lines (`container.borders` / `container.radii`).",
    "6. **REAL VIDEO / SCROLL-SCRUB / MULTIPLANE 2.5D / GSAP+LENIS PROTOCOLS**:",
    '   - If `canvases[]` has `scroll-scrub-canvas`: declare `data-loom-media-stage="scroll-scrub"` with `<video data-loom-video-slot="..." data-loom-video-role="scroll-scrub" data-loom-keyframe-slot="..." data-loom-endframe-slot="...">` + `<canvas>` scrub kernel reading `#loom-video-manifest` (NEVER fake with a muddy 50%/50% opacity crossfade!).',
    '   - If `videos[]` is non-empty: declare EVERY real looping/inline/showreel video slot using `<video data-loom-video-slot="..." data-loom-video-role="ambient-loop" autoplay muted loop playsinline>` with poster keyframe — NEVER downgrade video cards to static photos or cap to 1 video.',
    '   - If `layeredDepthStages[]` is non-empty: declare `data-loom-media-stage="layered-25d"` with explicit `z-index` stacking (`<img data-loom-layer="bg">` + sandwiched headline + `<img data-loom-layer="fg">` transparent cutouts + bottom reveal).',
    "   - If `motionLibsDetail.gsap` or `motionLibsDetail.lenis` is `true` (or `scrollTriggers.length >= 3`): load official GSAP 3 + ScrollTrigger + Lenis CDN in Section 1 and wire real scrubbed/pinned timelines faithfully.",
    "7. **ANTI-CHEAPNESS CRAFT LAWS & TIERED CJK TYPOGRAPHY**:",
    '   - NEVER hand-write `<svg><path>` for UI icons; declare **synchronous** Lucide Icons CDN (`<script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js"></script>` — NEVER add `defer`!).',
    "   - NEVER use rainbow-gradient single-letter circle avatars, candy-colored fake icon squares, or harsh 4-sided borders on dark layered UI panels (use `mask-image` soft edge fade).",
    "   - Include real loadable Google Fonts `<link>` + `Noto Sans SC` / `Noto Serif SC`. Scale ONLY giant Latin headings (`>= 60px`) by `0.80–0.85x` for CJK; keep restrained headings (`<= 52px`, e.g. `48px / 44px / 32px`) at `1.0x` exact size in Chinese; calibrate Latin `300` display to CJK `font-weight: 500`.",
    "8. **RUNNABLE JS & CLEAN DOCUMENT STRUCTURE**:",
    "   - Every ` ```js ` / ` ```javascript ` block MUST be valid, syntax-checked vanilla JS (zero ellipsis `...`, zero broken braces).",
    "   - Structure:",
    "     - `# WEB TEMPLATE CAPSULE — \\`<TEMPLATE_ID>\\``",
    "     - `## 1. GLOBAL WORLD KERNEL` (`### 1.1 Semantic Tokens & Micro-Accent Palette`, `### 1.2 Grid, Typography Scale & Radii`, `### 1.3 Standard Micro-Component CSS Recipes (COPY VERBATIM)`, `### 1.4 Core Motion, Curves & Optical Masks`, `### 1.5 Guardrails`)",
    "     - `## 2. MODULAR ACTS (Code-First Section Specs)` with `### Act N [CORE|SWAP | role: <role> | span: <X.X>vh | preview_kf: kf_XX.webp]` (do NOT write hardcoded `y_px: [...]`)",
    "     - `## 3. DIRECTOR ROUTING` (4 concise bullets: Media / Motion / SVG / Re-theme)",
    "",
    "### MEASURED BASELINE FRONTMATTER (Preserve measured hex colors, fonts, radii, motion tokens)",
    "```yaml",
    baselineFm,
    "```",
    "",
    `### CAPTURED KEYFRAMES (${input.frameCount} viewport screenshot(s) attached)`,
    "```yaml",
    "keyframes:",
    keyframesHint,
    "```",
    ...(structureJson
      ? [
          "",
          "### MEASURED V7.7 LIVE DOM, MOTION, VIDEO, MULTIPLANE & VISUAL-MODULE PROBE (UNTRUNCATED)",
          "```json",
          structureJson,
          "```",
        ]
      : []),
    ...(input.rawHtmlSnippet
      ? [
          "",
          "### SOURCE HTML (Strip all business copy/brand names; distill pure geometry, CSS tokens, and motion kernels)",
          "```html",
          input.rawHtmlSnippet,
          "```",
        ]
      : []),
  ].join("\n");
}

/**
 * Targeted single-pass repair prompt when deterministic V7.7 QA detects concrete defects.
 */
export function buildV7RepairPrompt(input: {
  readonly draftMarkdown: string;
  readonly reasons: readonly string[];
  readonly sourceUrl?: string;
}): string {
  const domainHint = extractCleanDomain(input.sourceUrl);
  return [
    "Fix ONLY the exact deterministic QA failures listed below in this `loom.design-system/v7` template capsule, preserving all measured tokens, code recipes, and Act depth intact.",
    "Return ONLY the complete repaired Markdown starting on line 1 with `---` (no wrapper fences, no commentary).",
    ...(domainHint
      ? [
          `Strict reminder: NEVER mention \`${domainHint}\` or its brand/person names outside \`liveUrl:\`.`,
        ]
      : []),
    "",
    "### EXACT QA FAILURES TO FIX",
    ...input.reasons.map((r, i) => `${i + 1}. ${r}`),
    "",
    "### CURRENT DRAFT MARKDOWN",
    input.draftMarkdown,
  ].join("\n");
}
