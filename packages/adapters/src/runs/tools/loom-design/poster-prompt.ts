import type { PosterConceptCard, PosterLanguage } from "./poster-ideation.js";

/**
 * Deterministic prompt assembly for both tracks:
 * - `composeReferenceAdaptationPrompt` (adapt_reference): tight Figure-N-anchored replacement
 *   locking the reference's 5 visual essences with zero conflicting boilerplate.
 * - `composePosterImagePrompt` (original_concept): standalone visual-metaphor prompt with 0 refs.
 */

const LANGUAGE_TYPE_DIRECTION: Readonly<Record<PosterLanguage, string>> = {
  A: "巨字主导：主标题就是画面主角，超大字号占画幅四成以上，可被主体物象遮挡穿插；每个字必须完整可辨，四边留出安全边距，不得被画框切掉任何笔画（出血的是图形，不是字）",
  B: "拼贴构成：撕纸与剪切的碎片、不同字体的字块错位叠压，粗糙边缘与胶带，层次丰富但主体一眼可辨",
  C: "瑞士网格：非对称网格，一个超大字或数字做视觉锚点，其余文字极小并对齐同一基线，大色块与大面积留白",
  D: "摄影封面：整幅摄影为底，标题像杂志刊头一样的大字，与画面主体前后穿插，小字沿边缘排布",
  E: "插画图形：扁平或半调的几何图形与大色块构成主图，标题嵌入图形之中，印刷套色质感",
  F: "版画媒介：丝网版画或木刻套色，2–4 种专色，纸纹与轻微错版，手工字形",
};

export interface PosterPromptContext {
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly wantsCutout: boolean;
  readonly brandPaletteHint?: string | undefined;
  /** Count of user-supplied real assets passed first in the image list. */
  readonly userAssetCount: number;
  /** Count of searched reference posters passed after the user assets. */
  readonly referenceCount: number;
}

export function describeAspect(aspectRatio: string): string {
  switch (aspectRatio) {
    case "16:9":
    case "21:9":
    case "4:3":
    case "3:2":
      return `横幅 ${aspectRatio}`;
    case "1:1":
      return "方形 1:1";
    default:
      return `竖幅 ${aspectRatio}`;
  }
}

function imageRoleLines(ctx: PosterPromptContext, card: PosterConceptCard): string[] {
  const lines: string[] = [];
  let n = 0;
  for (let i = 0; i < ctx.userAssetCount; i += 1) {
    n += 1;
    lines.push(
      `图${n}：用户提供的真实产品/品牌资产——外观、比例、Logo 必须忠实保留，并成为画面主体的一部分，不得另画替代品。`,
    );
  }
  for (let i = 0; i < ctx.referenceCount; i += 1) {
    n += 1;
    if (ctx.referenceCount === 1) {
      const focus = card.selectedRefReason
        ? `（重点借鉴：${card.selectedRefReason.trim().replace(/[。.；;，,！!\s]+$/u, "")}）`
        : "";
      lines.push(
        `图${n}：唯一选定的版式与平面设计参考海报——借鉴它的版面骨架、字号反差、信息层级、平面构成细节与印刷质感${focus}；但画面主体、场景、文字、人物与品牌 100% 换成下方新主题，参考图上的任何原有文字、人物、品牌一律不得出现。`,
      );
    } else {
      lines.push(
        i === 0
          ? `图${n}：版式参考海报——只借用它的版面骨架、字号反差、留白比例与印刷质感；其上的文字、人物、品牌、产品一律不得出现在成品里。`
          : `图${n}：风格参考——只借用色彩气质与材质肌理，不借用版面与内容；其上的文字、人物、品牌一律不得出现。`,
      );
    }
  }
  return lines;
}

export function collectPosterCopy(card: PosterConceptCard): {
  readonly headline: string;
  readonly subhead: string;
  readonly micro: readonly string[];
  readonly all: readonly string[];
} {
  const all = [card.headline, card.subhead, ...card.microText].filter(Boolean);
  return { headline: card.headline, subhead: card.subhead, micro: card.microText, all };
}

/** Ends a clause with exactly one full stop (model fields often already end with 。). */
function sentence(text: string): string {
  return `${text.trim().replace(/[。.；;，,！!\s]+$/u, "")}。`;
}

function cleanClause(text: string): string {
  return text.trim().replace(/[。.；;，,！!\s]+$/u, "");
}

function buildCopyLines(card: PosterConceptCard): string[] {
  const copy = collectPosterCopy(card);
  return [
    `主标题「${copy.headline}」`,
    copy.subhead ? `副标题「${copy.subhead}」` : "",
    ...copy.micro.map((m) => `小字「${m}」`),
  ].filter(Boolean);
}

/**
 * Tight Figure-N-anchored adaptation prompt for `track === "adapt_reference"`.
 * Locks the chosen reference's 5 visual essences and avoids injecting conflicting boilerplate.
 */
export function composeReferenceAdaptationPrompt(
  card: PosterConceptCard,
  ctx: PosterPromptContext,
): string {
  const refNum = ctx.userAssetCount + Math.max(1, ctx.referenceCount);
  const parts: string[] = [];

  parts.push(
    ctx.pureNoText
      ? `生成一张${describeAspect(ctx.aspectRatio)}无字海报底版。`
      : `生成一张${describeAspect(ctx.aspectRatio)}成品商业平面海报。`,
  );

  const roleLines: string[] = [];
  for (let i = 1; i <= ctx.userAssetCount; i += 1) {
    roleLines.push(
      `图${i}：用户真实产品/品牌资产——外观、比例、Logo 必须忠实保留，但需自然融入图${refNum}的媒介与光影，不得另画替代品。`,
    );
  }
  roleLines.push(
    `图${refNum}：唯一审美与版式母版——严格吃透并继承它的高级平面设计精髓，绝不做成表面套壳或廉价淘宝/传单风。`,
  );
  parts.push(`附图分工：\n${roleLines.join("\n")}`);

  const e = card.referenceEssence;
  const essenceLines = e
    ? [
        e.cameraAndScale ? `- 机位与占比：${cleanClause(e.cameraAndScale)}。` : "",
        e.mediumAndTexture
          ? `- 统一媒介与质感：${cleanClause(e.mediumAndTexture)}（新主体必须用完全相同的媒介与印刷/摄影质感呈现，绝不混搭廉价3D或违和夜景）。`
          : "",
        e.colorDiscipline
          ? `- 色彩纪律：${cleanClause(e.colorDiscipline)}（严守原图色数与纯平/影调关系，禁止添加廉价发光、渐变或金属立体字）。`
          : "",
        e.typeSystem
          ? `- 字体与微排版：${cleanClause(e.typeSystem)}（严格保持原图的字号克制度与排布节奏，不擅自拉大成促销巨字）。`
          : "",
        e.tensionHook ? `- 核心张力点：${cleanClause(e.tensionHook)}。` : "",
      ].filter(Boolean)
    : [];

  if (essenceLines.length > 0) {
    parts.push(`5 项必须锁死的精髓：\n${essenceLines.join("\n")}`);
  } else if (card.selectedRefReason) {
    parts.push(`必须锁死的精髓：${sentence(card.selectedRefReason)}`);
  }

  const translation = card.subjectTranslation || card.scene;
  if (translation) {
    parts.push(`主体替换：把图${refNum}的原有主体与场景替换为：${sentence(translation)}`);
  }

  if (ctx.brandPaletteHint?.trim()) {
    parts.push(`品牌色彩约束：${sentence(ctx.brandPaletteHint)}`);
  }

  if (ctx.pureNoText) {
    parts.push(
      `留白：严格清除图${refNum}所有原有文字、人像与品牌标识，并在图${refNum}原标题区自然留出干净负空间供后续排字；画面内严禁出现任何文字、字母、数字或水印。`,
    );
  } else {
    if (card.copyPlacement) {
      parts.push(`排版映射：${sentence(card.copyPlacement)}`);
    }
    const copyLines = buildCopyLines(card);
    parts.push(
      `文字逐字锁定（清空图${refNum}所有原有文字、人物与品牌商标，画面中只允许出现以下简体中文/数字/英文，笔画完整清晰、不得增删改）：\n${copyLines.join("\n")}`,
    );
  }

  parts.push(
    `严禁保留图${refNum}的任何原有文字、人像、Logo 或品牌标识（含衣物/鞋履上的小商标），不要加水印或破坏原图克制感的廉价装饰。`,
  );

  return parts.filter(Boolean).join("\n\n");
}

/** Standalone creative prompt for `track === "original_concept"` (zero external references). */
export function composePosterImagePrompt(card: PosterConceptCard, ctx: PosterPromptContext): string {
  const roles = imageRoleLines(ctx, card);
  const parts: string[] = [];

  parts.push(
    ctx.pureNoText
      ? `生成一张${describeAspect(ctx.aspectRatio)}海报的无字底图（后续由设计师叠加文字）。`
      : `生成一张${describeAspect(ctx.aspectRatio)}成品海报，图字一体直出，要有真正的海报张力，不是配图加字。`,
  );

  if (roles.length > 0) parts.push(`参考图分工：\n${roles.join("\n")}`);

  parts.push(`立意：${sentence(card.idea)}`);
  parts.push(`画面：${sentence(card.scene)}`);
  if (card.objects.length > 0) parts.push(`画面中的物体：${card.objects.join("、")}。`);

  if (ctx.pureNoText) {
    parts.push(
      `留白：为标题「${card.headline}」预留至少 35% 干净、低纹理的负空间，位置顺着构图自然落下，不得被物体遮挡。`,
    );
  } else {
    parts.push(`版面语言：${LANGUAGE_TYPE_DIRECTION[card.language]}。`);
    if (card.titleInterlock) parts.push(`标题与画面的咬合：${sentence(card.titleInterlock)}`);
    if (card.graphicDevices.length > 0) {
      parts.push(
        `平面构成细节：${card.graphicDevices.join("、")}（服务信息层级，排布克制整齐，提升平面设计感）。`,
      );
    }
  }

  const colour = [
    card.palette ? `配色：${cleanClause(card.palette)}` : "",
    ctx.brandPaletteHint ? cleanClause(ctx.brandPaletteHint) : "",
  ]
    .filter(Boolean)
    .join("；");
  if (colour) parts.push(`${colour}。`);
  if (card.material) parts.push(`材质与光线：${sentence(card.material)}`);

  if (ctx.pureNoText) {
    parts.push(
      ctx.wantsCutout
        ? "主体完整居中，置于纯净均匀的单色背景中，轮廓边缘清晰，无地面杂乱投影，便于抠图。"
        : "",
    );
    parts.push("画面内严格零文字、零字母、零数字、零水印、零 Logo。");
  } else {
    const copyLines = buildCopyLines(card);
    parts.push(
      `画面中只允许出现以下文字，必须逐字一致、简体中文、每个字笔画完整清晰，不得增删改，不得出现任何其他文字：\n${copyLines.join("\n")}`,
    );
    parts.push(
      "副标题与小字水平直排，字号清晰可读（不小于画面宽度的 3%），不要沿曲线或斜线排布，也不要缩成难辨的小点。",
    );
    parts.push(
      "不要出现水印、无关 Logo，以及参考图里的任何原有文字、人物或品牌。",
    );
  }

  return parts.filter(Boolean).join("\n\n");
}

/** Refine / extend are plain instructions against an approved anchor image: no ideation needed. */
export function composePosterEditPrompt(input: {
  readonly mode: "refine" | "extend";
  readonly userPrompt: string;
  readonly aspectRatio: string;
  readonly brandPaletteHint?: string | undefined;
}): string {
  const brand = input.brandPaletteHint?.trim();
  if (input.mode === "refine") {
    return [
      "基于附带的上一版成图做定点精修。严格保持原有的构图、光影、材质、配色与所有未提及的元素不变，只修改下面点名的内容：",
      input.userPrompt.trim(),
      "凡是要修改的文字，必须逐字按用户给出的写法，简体中文，笔画完整；不得新增其他文字。",
      brand ?? "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  return [
    `把附带的已定稿主视觉延展为${describeAspect(input.aspectRatio)}版本：按新画幅重新构图，但 100% 保持同一主体、色盘、材质、字体气质与文字内容，不增删文字。`,
    input.userPrompt.trim(),
    brand ?? "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
