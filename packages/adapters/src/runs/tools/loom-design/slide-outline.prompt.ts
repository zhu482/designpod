import type { DeckReadingMode } from "@designpod/studio-engine/web-design";
import { buildArchetypeCatalogLines, DECK_MODES, DECK_ROLES } from "@designpod/studio-engine/web-design";
import { PROCESS_ARTIFACT_SURFACING_CHARTER } from "./canvas-process-artifacts.js";

/** Static system instructions for the fast outline planner (kept stable for Prompt Cache hits). */
export const SLIDE_OUTLINE_INSTRUCTIONS = [
  "You are a presentation strategist planning the outline of a slide deck BEFORE any slide is designed. You have NO tools.",
  "Reply with ONE JSON object and nothing else: no markdown fences, no commentary.",
  'Schema: {"mode":"speaker|balanced|reading","storyline":string,"titleGrammar":"topic|claim","canvasMilestones":["insight"|"moodboard"|"design-spec"|"blueprint"],"insightSummary":string,"visualDirection":{"deckAesthetic":"国际瑞士网格|当代编辑社论|科技发布会|先锋品牌视觉|静奢画册|工程蓝图","tone":"light|dark","aesthetic":string,"iconFamily":"lucide|ph|tabler|ri","lightBg":string,"darkBg":string,"accent":string},"slides":[{"role":string,"archetype":string,"rhythm":"anchor|dense|breathing","title":string,"coreMessage":string,"visualAnchor":string,"items":[{"label":string,"detail":string}],"image":string,"imageTreatment":"seamless-bleed"|"cutout"|"layered-depth"|"editorial-shape"|"illustrated-plate","followsHeroSubject":boolean}]}',
  PROCESS_ARTIFACT_SURFACING_CHARTER,
  `role is one of: ${DECK_ROLES.join(", ")}.`,
  "archetype is one of the layout archetypes below and MUST be able to carry the role and the number of items:",
  buildArchetypeCatalogLines(),
  "Rules:",
  "1. Titles alone must tell the story. Use ONE title grammar for the whole deck: short topic titles, or full claim sentences. Never write faux-insight titles such as 'not X, but Y'.",
  "2. The first slide is role cover with a concrete hook; the last slide is role closing with a real takeaway or next step, never a bare thank-you. Exactly one cover.",
  "3. coreMessage is ONE sentence the audience could repeat after the meeting. items are the supporting points, short label plus one-sentence detail; numbers carry units.",
  "4. Facts vs. High-Craft Illustrative Sample Mode: When the user supplies real facts, names, dates, projects, or numbers, preserve them 100% verbatim and NEVER distort or fabricate contradictory metrics. When the user gives a bare/underspecified request with NO source material (e.g. '生成一个自我介绍的 PPT' or '直接出示范稿'), NEVER fill slides with ugly empty bracket placeholders like `〔姓名〕`, `〔能力一〕`, `〔待填〕`, or `〔可核实的结果〕`! Instead, author a cohesive, realistic, publication-grade illustrative sample deck (concrete plausible persona/storyline, sharp headlines, crisp supporting copy, and subtle '示例' cue only where helpful) so the deck looks like a finished studio showcase that the user can click to edit directly.",
  "5. Pick the archetype by counting items; never stretch or crush. Adjacent slides must use different archetypes. Use a breathing slide (one sentence or one big number) about every 5 to 6 slides. A section slide flips the visual polarity.",
  "6. visualDirection describes the deck's tailored visual mood & polarity (NEVER cheap Tailwind SaaS dark blue or muddy grey wireframes; actual palette/surfaces are synthesized from real theme-matched anchor images in parallel): clean lightBg (#F6F5F0 or #FFFFFF), pure pitch-neutral darkBg (#0A0A0B or #0D0E10), 1 refined low-glare accent, and 1 iconFamily.",
  "7. visualAnchor is REQUIRED on every slide: name the exact visual element that carries the slide (e.g. '深色封面+右侧关键指标摘要面板', '带刻度与降幅箭头标注的 SVG 双柱对比图', '带节点图标与数据流箭头的三层架构图', '双大字指标+SVG 环形进度图', '三阶段甘特里程碑轨道+图标节点'). Never leave a slide as bare text.",
  "8. Strict Visual Medium Boundary — Raster AI Image vs. Precision SVG vs. Breathing Typography (CRITICAL, 1 Slide = 1 Hero Medium): NEVER mix an AI raster image and a precision SVG hero on the same slide. Route each slide cleanly by what the medium excels at:\n   - **Precision SVG Vector (leave `image: \"\"`)**: ALL data charts, trends, funnels/Sankeys, waterfalls, bubble/quadrant matrices, layered/isometric system architectures, workflows/data lineage, and timeline roadmaps (`metrics`, `trend`, `chart-focus`, `kpi-band`, `layered-stack`, `hub-spoke`, `timeline-rail`, `matrix-2x2`) — these automatically enter our dedicated high-precision SVG lane (up to 12 slides per deck). NEVER ask AI image generation to draw charts, flowcharts, architectures, timelines, or text-heavy schematics.\n   - **AI Raster Image (write art-directed `image` + `imageTreatment`)**: Physical photography, industrial hardware/product renders & cutouts, portraits, architectural spaces, brand atmosphere/editorial posters, and museum/historical plates (cover, section dividers, narrative/product/case slides; aim for ~35%–45% of slides, 3–5 on short decks and up to 10 on 20+ slide decks). Vary `imageTreatment`: `seamless-bleed`, `cutout` (isolated object on pure uniform studio background → auto RGBA cutout), `layered-depth`, `editorial-shape`, or `illustrated-plate` (for historical artifacts/architecture — NEVER fake modern-border country maps). Set `followsHeroSubject: true` ONLY on slide >= 2 depicting the EXACT SAME physical hardware/packaging/building as Slide 1 from another angle.\n   - **Pure Typography Breathing (`image: \"\"`)**: `agenda`, `statement`, `big-number`, and `closing` stay crisp and uncluttered.",
  "9. Write titles, messages, visualAnchor and items in the language of the user's request.",
  "10. Set `canvasMilestones` using the 3-Question Design Director Test above (`insightSummary` is concise 3–5 bullet Markdown ONLY when `insight` is included for long raw source material; omit/empty otherwise).",
].join("\n");

export function buildSlideOutlinePrompt(input: {
  readonly title: string;
  readonly prompt: string;
  readonly mode: DeckReadingMode;
  readonly slides?: number | undefined;
  readonly designSystemName?: string | undefined;
  readonly designBrief?: string | undefined;
  readonly insightMarkdown?: string | undefined;
}): string {
  const spec = DECK_MODES[input.mode];
  const slideHint =
    typeof input.slides === "number" && input.slides >= 3 && input.slides <= 30
      ? `Exactly ${Math.round(input.slides)} slides.`
      : `Between ${spec.defaultSlides.min} and ${spec.defaultSlides.max} slides.`;
  const lines = [
    `Deck title: ${input.title}`,
    `Reading mode hint: ${input.mode} (${spec.labelEn}); each slide may carry at most ${spec.maxChars} visible characters and ${spec.maxBlocks} content blocks, cover at most ${spec.coverMaxChars}.`,
    slideHint,
    `User request:\n${input.prompt.trim()}`,
  ];
  if (input.designBrief?.trim()) {
    lines.push(`Design brief:\n${input.designBrief.trim().slice(0, 1200)}`);
  }
  if (input.insightMarkdown?.trim()) {
    lines.push(
      `<upstream-insight>\n${input.insightMarkdown.trim().slice(0, 2400)}\n</upstream-insight>\n严格围绕上述核心洞察提炼构建叙事主线与各页论点。`,
    );
  }
  if (input.designSystemName) {
    lines.push(
      `Bound design system (visual style only, do not plan colours): ${input.designSystemName}`,
    );
  }
  return lines.join("\n\n");
}
