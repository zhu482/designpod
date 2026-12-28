import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  return out;
}

export function handleSearchMotion(
  inspirationService: LoomInspirationService,
  args: Record<string, unknown>,
) {
  const mergedQ = [optString(args.q) ?? optString(args.query), ...(stringList(args.queries) ?? [])]
    .filter(Boolean)
    .join(" ")
    .trim();

  const availableAssets = Array.isArray(args.available_assets)
    ? stringList(args.available_assets)
    : undefined;

  const res = inspirationService.searchMotion({
    ...(mergedQ ? { q: mergedQ } : {}),
    ...(optString(args.category) ? { category: optString(args.category) } : {}),
    ...(optString(args.content_shape) ? { contentShape: optString(args.content_shape) } : {}),
    ...(optString(args.narrative_job) ? { narrativeJob: optString(args.narrative_job) } : {}),
    ...(optString(args.energy_role) ? { energyRole: optString(args.energy_role) } : {}),
    ...(optString(args.footprint) ? { footprint: optString(args.footprint) } : {}),
    ...(optString(args.medium) ? { medium: optString(args.medium) } : {}),
    ...(optString(args.driver) ? { driver: optString(args.driver) } : {}),
    ...(optString(args.placement) ? { placement: optString(args.placement) } : {}),
    ...(optString(args.intent) ? { intent: optString(args.intent) } : {}),
    ...(optString(args.feel) ? { feel: optString(args.feel) } : {}),
    ...(optString(args.risk_tier) ? { riskTier: optString(args.risk_tier) } : {}),
    ...(availableAssets !== undefined ? { availableAssets } : {}),
    ...(typeof args.supports_progress_t === "boolean"
      ? { supportsProgressT: args.supports_progress_t }
      : {}),
    ...(optNumber(args.min_score) !== undefined ? { minScore: optNumber(args.min_score) } : {}),
    ...(typeof args.diversify === "boolean" ? { diversify: args.diversify } : {}),
    ...(optNumber(args.seed) !== undefined ? { seed: optNumber(args.seed) } : {}),
    limit: Math.max(1, Math.min(30, Math.round(optNumber(args.limit) ?? 8))),
  });

  return {
    ok: true,
    action: "search_motion",
    ...res,
    nextStepHint:
      res.items.length > 0
        ? "Call loom_inspiration(action='get_motion', item_id='<id>') for at most 1 signature (+ optional 1 choreographed/micro) block. Extract ONLY the physics/interaction kernel — NEVER paste the standalone 960x600 preview card shell or demo labels into a real page."
        : "No motion block matched all filters. Try broadening q, removing category/feel, or expanding available_assets.",
  };
}

export function handleGetMotion(
  inspirationService: LoomInspirationService,
  args: Record<string, unknown>,
) {
  const targetId = optString(args.item_id) ?? optString(args.asset_id);
  if (!targetId) {
    return { error: "item_id is required for action='get_motion'." };
  }
  const target = optString(args.target);
  const detail = inspirationService.getMotionItem(targetId, target ? { target } : undefined);
  if (!detail) {
    return { error: `Motion block '${targetId}' not found.` };
  }
  return {
    ok: true,
    action: "get_motion",
    id: detail.meta.id,
    origin: detail.origin,
    hasDemo: detail.hasDemo,
    requestedTarget: detail.requestedTarget,
    ...(detail.adapterHint ? { adapterHint: detail.adapterHint } : {}),
    meta: detail.meta,
    templateHtml: detail.templateHtml,
    integrationContract: detail.adaptationContract,
  };
}

export function handleGetMotionFacets(inspirationService: LoomInspirationService) {
  return {
    ok: true,
    action: "get_motion_facets",
    ...inspirationService.getMotionFacets(),
  };
}

export function handlePlanMotionCast(
  inspirationService: LoomInspirationService,
  args: Record<string, unknown>,
) {
  const rawSections = Array.isArray(args.sections) ? args.sections : [];
  if (rawSections.length === 0) {
    return { error: "sections (non-empty array) is required for action='plan_motion_cast'." };
  }
  const sections = rawSections
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .map((s, idx) => ({
      name: optString(s.name) ?? `Section ${idx + 1}`,
      ...(optString(s.content_shape) ? { contentShape: optString(s.content_shape) } : {}),
      ...(optString(s.narrative_job) ? { narrativeJob: optString(s.narrative_job) } : {}),
      ...(optString(s.q) ? { q: optString(s.q) } : {}),
      ...(Array.isArray(s.available_assets)
        ? { availableAssets: stringList(s.available_assets) }
        : {}),
      ...(optString(s.preferred_energy) ? { preferredEnergy: optString(s.preferred_energy) } : {}),
      ...(optString(s.footprint) ? { footprint: optString(s.footprint) } : {}),
    }));

  const plan = inspirationService.planMotionCast({
    sections,
    ...(optString(args.preferred_feel) ? { preferredFeel: optString(args.preferred_feel) } : {}),
    ...(optNumber(args.max_signatures) !== undefined
      ? { maxSignatures: optNumber(args.max_signatures) }
      : {}),
    ...(optNumber(args.max_choreographed) !== undefined
      ? { maxChoreographed: optNumber(args.max_choreographed) }
      : {}),
    ...(optNumber(args.max_micro) !== undefined ? { maxMicro: optNumber(args.max_micro) } : {}),
    ...(typeof args.supports_progress_t === "boolean"
      ? { supportsProgressT: args.supports_progress_t }
      : {}),
    ...(typeof args.diversify === "boolean" ? { diversify: args.diversify } : {}),
    ...(optNumber(args.seed) !== undefined ? { seed: optNumber(args.seed) } : {}),
  });

  return {
    ok: true,
    action: "plan_motion_cast",
    ...plan,
    nextStepHint:
      "Call loom_inspiration(action='get_motion', item_id='<id>') ONLY for sections marked decision='assigned'. Honor all keep-static sections as calm editorial breathing room, and DE-SHELL every assigned block (keep its physics kernel, strip its preview card box, demo eyebrows, parameter tags, and replay chrome).",
  };
}

export type AutoMotionCastService = Pick<
  LoomInspirationService,
  "planMotionCast" | "getMotionItem"
>;

export interface BuildAutoMotionCastPromptInput {
  readonly title: string;
  readonly prompt: string;
  readonly designBriefText?: string | undefined;
  readonly existingBuiltPrompt?: string | undefined;
  readonly hasImages?: boolean | undefined;
  readonly isAppUi?: boolean | undefined;
}

export interface AutoMotionCastPromptResult {
  readonly promptBlock: string;
  readonly assignedIds: readonly string[];
  readonly keepStaticSections: readonly string[];
}

const PURE_READING_OR_MICRO_ONLY_RE =
  /(?:micro-?only|仅微交互|纯文档|纯阅读|隐私政策|服务条款|简历|resume|documentation\s+page|privacy\s+policy|terms\s+of\s+service)/i;
const ALREADY_HAS_MOTION_CAST_RE =
  /\[引擎自动选角 · 动效积木内核|<motion-cast-kernel|plan_motion_cast|mb-[a-z0-9-]{4,}/i;
const MAX_KERNEL_CHARS_PER_BLOCK = 4_200;
const MAX_TOTAL_AUTO_MOTION_BLOCK_CHARS = 10_500;

function inferPreferredFeel(text: string): "crisp" | "heavy" | "smooth" | "fluid" | "light" {
  if (
    /(?:工业|硬件|精密|机械|音箱|腕表|徕卡|博朗|braun|rams|industrial|precision|hardware|cnc|developer|cli|terminal)/i.test(
      text,
    )
  ) {
    return "crisp";
  }
  if (
    /(?:奢侈|建筑|电影|博物馆|奢华|暗黑|luxury|editorial|architecture|cinema|gallery|monolith)/i.test(
      text,
    )
  ) {
    return "heavy";
  }
  if (/(?:流体|液态|玻璃|艺术|音频|音乐|fluid|liquid|glass|organic|ambient|creative)/i.test(text)) {
    return "fluid";
  }
  return "smooth";
}

const EXPLICIT_KERNEL_RE =
  /<!--\s*@dp-motion-kernel\s*-->([\s\S]*?)<!--\s*\/@dp-motion-kernel\s*-->/i;
const MOTION_CSS_PROP_RE =
  /(?:@keyframes|transition|animation|transform|clip-path|filter|perspective|backface-visibility|will-change|prefers-reduced-motion|cubic-bezier)/i;

function extractMotionCssSnippet(cssRaw: string, budget: number): string {
  const cleaned = cssRaw.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  if (cleaned.length <= budget) return cleaned;
  // Pull @keyframes blocks and motion-bearing rule blocks first so static preview layout CSS never starves JS physics.
  const kept: string[] = [];
  let i = 0;
  while (i < cleaned.length) {
    const open = cleaned.indexOf("{", i);
    if (open === -1) break;
    const header = cleaned.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < cleaned.length && depth > 0) {
      if (cleaned[j] === "{") depth++;
      else if (cleaned[j] === "}") depth--;
      j++;
    }
    const block = cleaned.slice(i, j).trim();
    i = j;
    if (
      /^@(?:keyframes|media\s*\(\s*prefers-reduced-motion)/i.test(header) ||
      MOTION_CSS_PROP_RE.test(block)
    ) {
      // Strip pure color/font/box-shadow declarations from long rules? Keep compact whitespace.
      const compact = block.replace(/\s+/g, " ");
      kept.push(compact);
    }
  }
  const merged = kept.join("\n").trim();
  if (!merged) return cleaned.slice(0, budget);
  return merged.length <= budget ? merged : `${merged.slice(0, budget)}\n/* ...css trimmed... */`;
}

function extractMotionScriptSnippet(scriptRaw: string, budget: number): string {
  // Strip preview-host lazy-mount boilerplate that real pages never need.
  const cleaned = scriptRaw
    .replace(/if\s*\(\s*!window\.__MOTION_DEMO__\s*\)\s*\{[\s\S]*?\}\s*\}\s*;?/g, "")
    .replace(/window\.DesignPodMotion\s*=[\s\S]*$/g, "")
    .trim();
  if (cleaned.length <= budget) return cleaned;
  return `${cleaned.slice(0, budget)}\n/* ...script kernel truncated... */`;
}

export function compactMotionKernelSource(templateHtml: string, maxChars: number): string {
  const trimmed = templateHtml.trim();
  const explicit = EXPLICIT_KERNEL_RE.exec(trimmed);
  if (explicit?.[1]?.trim()) {
    const core = explicit[1].trim();
    return core.length <= maxChars ? core : `${core.slice(0, maxChars)}\n/* ...kernel trimmed... */`;
  }
  if (trimmed.length <= maxChars) return trimmed;

  const styleBodies = [...trimmed.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) =>
    (m[1] ?? "").trim(),
  );
  const scriptBodies = [...trimmed.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) =>
    (m[1] ?? "").trim(),
  );
  const allCss = styleBodies.filter(Boolean).join("\n");
  const allJs = scriptBodies.filter(Boolean).join("\n");

  if (!allCss && !allJs) {
    return `${trimmed.slice(0, maxChars)}\n/* ...kernel truncated for brevity... */`;
  }

  // Reserve dedicated budgets so long preview <style> blocks NEVER starve <script> physics!
  const jsBudget = allJs
    ? allCss
      ? Math.floor(maxChars * 0.66)
      : maxChars - 32
    : 0;
  const cssBudget = allCss
    ? allJs
      ? Math.max(400, maxChars - jsBudget - 64)
      : maxChars - 32
    : 0;

  const parts: string[] = [];
  if (allCss && cssBudget > 0) {
    parts.push(`<style>\n${extractMotionCssSnippet(allCss, cssBudget)}\n</style>`);
  }
  if (allJs && jsBudget > 0) {
    parts.push(`<script>\n${extractMotionScriptSnippet(allJs, jsBudget)}\n</script>`);
  }
  return parts.join("\n").trim();
}

/**
 * Deterministic, 0ms-LLM engine-level Motion Library casting shared by Chat and Canvas-New
 * webpage runs. Picks at most 1 `signature` climax + 1 `choreographed` narrative kernel from
 * DesignPod's verified 152-block library, enforces `keep-static` breathing acts, and skips
 * cleanly for App UI, pure-reading pages, or prompts that already embed a manual motion cast.
 */
export function buildAutoMotionCastPromptBlock(
  inspirationService: AutoMotionCastService | undefined,
  input: BuildAutoMotionCastPromptInput,
): AutoMotionCastPromptResult | undefined {
  if (!inspirationService || input.isAppUi) return undefined;
  const combined = `${input.title}\n${input.prompt}\n${input.designBriefText ?? ""}`;
  if (PURE_READING_OR_MICRO_ONLY_RE.test(combined)) return undefined;
  if (input.existingBuiltPrompt && ALREADY_HAS_MOTION_CAST_RE.test(input.existingBuiltPrompt)) {
    return undefined;
  }

  const topicQuery = `${input.title} ${input.prompt.slice(0, 180)}`.trim();
  const availableAssets = input.hasImages ? ["none", "single-image", "multi-image"] : ["none"];
  const preferredFeel = inferPreferredFeel(combined);

  let plan: ReturnType<AutoMotionCastService["planMotionCast"]>;
  try {
    plan = inspirationService.planMotionCast({
      sections: [
        {
          name: "Hero 首屏定场",
          contentShape: "headline-only",
          narrativeJob: "establish-atmosphere",
          preferredEnergy: "choreographed",
          q: topicQuery,
          availableAssets,
        },
        {
          name: "呼吸与叙事过渡幕",
          contentShape: "multi-item-cards",
          narrativeJob: "organize-items",
          preferredEnergy: "micro",
          availableAssets,
        },
        {
          name: "招牌高潮幕（全页唯一视觉炸点）",
          contentShape: input.hasImages ? "single-hero-media" : "feature-to-metric-pair",
          narrativeJob: "reveal-payoff",
          preferredEnergy: "signature",
          q: `${topicQuery} ${input.designBriefText?.slice(0, 140) ?? ""}`.trim(),
          availableAssets,
        },
        {
          name: "收束与静默留白",
          contentShape: "feature-to-metric-pair",
          narrativeJob: "prove-contrast",
          preferredEnergy: "micro",
          availableAssets,
        },
      ],
      preferredFeel,
      maxSignatures: 1,
      maxChoreographed: 1,
      maxMicro: 0,
      diversify: true,
    });
  } catch {
    return undefined;
  }

  const assigned = plan.assignments
    .filter(
      (a): a is typeof a & { readonly block: NonNullable<typeof a.block> } =>
        a.decision === "assigned" && Boolean(a.block?.id),
    )
    .sort((a, b) => {
      const rank = (role?: string) => (role === "signature" ? 0 : role === "choreographed" ? 1 : 2);
      return rank(a.block.energy_role) - rank(b.block.energy_role);
    })
    .slice(0, 2);

  if (assigned.length === 0) return undefined;

  const keepStaticSections = plan.assignments
    .filter((a) => a.decision === "keep-static")
    .map((a) => a.section);

  const kernelBlocks: string[] = [];
  const assignedIds: string[] = [];

  for (const item of assigned) {
    let detail: ReturnType<AutoMotionCastService["getMotionItem"]>;
    try {
      detail = inspirationService.getMotionItem(item.block.id, { target: "html" });
    } catch {
      continue;
    }
    if (!detail?.templateHtml?.trim()) continue;
    assignedIds.push(detail.meta.id);
    const compactKernel = compactMotionKernelSource(
      detail.templateHtml,
      MAX_KERNEL_CHARS_PER_BLOCK,
    );
    const driverLabel =
      Array.isArray(detail.meta.drivers) && detail.meta.drivers.length > 0
        ? detail.meta.drivers.join("/")
        : "scroll";
    const engineLabel = detail.meta.runtime?.engine ?? "css";
    const titleLabel = detail.meta.name || detail.meta.name_en || detail.meta.id;
    kernelBlocks.push(
      [
        `<motion-cast-kernel id="${detail.meta.id}" section="${item.section}" energy="${detail.meta.energy_role ?? item.block.energy_role ?? "choreographed"}" feel="${detail.meta.feel}" driver="${driverLabel}">`,
        `- 适用幕次：${item.section}（${titleLabel} · 引擎=${engineLabel}）`,
        `- 融合指令：完整保留该积木经过验证的黄金空间比例、呼吸节奏与物理曲线（勿随意魔改结构破坏原版美感），只将其配色、字体、文案与图片 100% 替换为当前 DESIGN.md 与真实业务内容，并彻底剥离 960×600 预览外框、演示眉标、f/7.8 或 FPS/参数标签及重播按钮。`,
        "```html",
        compactKernel,
        "```",
        "</motion-cast-kernel>",
      ].join("\n"),
    );
  }

  if (kernelBlocks.length === 0) return undefined;

  const header = [
    `[引擎自动选角 · 动效积木内核（已从真机实测动效库按「${preferredFeel}」手感自动配角 · 聊天与画布统一生效）]`,
    `- 节奏铁律：全页只围绕以下 ${kernelBlocks.length} 处真实动效内核发力（100% 绑定当前 DESIGN.md 语义色板与字体），严禁相邻两屏堆砌重型舞台；${keepStaticSections.length > 0 ? `以下呼吸幕强制保持安静排版留白（keep-static）：${keepStaticSections.join("、")}。` : "其余区块保持克制安静排版留白。"}`,
    "- 跨导演联动：若本页含透明/融底产品前景，优先接入视差或推进演出；若含带 data-loom-svg-slot 的精密矢量剖面/曲线，配合滚入 stroke-dashoffset 描边与热区高亮切换。",
  ].join("\n");

  const fullBlock = `${header}\n\n${kernelBlocks.join("\n\n")}`;
  return {
    promptBlock:
      fullBlock.length > MAX_TOTAL_AUTO_MOTION_BLOCK_CHARS
        ? `${fullBlock.slice(0, MAX_TOTAL_AUTO_MOTION_BLOCK_CHARS)}\n<!-- truncated -->`
        : fullBlock,
    assignedIds,
    keepStaticSections,
  };
}
