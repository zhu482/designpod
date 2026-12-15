import type { PosterConceptCard } from "./poster-ideation.js";
import type { PosterReference } from "./poster-references.js";

/**
 * Clean deterministic prompt assembly for visual image generation:
 * - `composeReferenceAdaptationPrompt`: explicit Figure-N-anchored instructions telling the
 *   image model exactly WHAT to borrow from the chosen reference, WHAT to ban (augmented with
 *   cloud pre-extracted `rawObject`), and HOW to render the user's new creative subject & copy.
 * - `composeCreativeVisualPrompt`: standalone prompt when 0 external references are used.
 * - `composePosterEditPrompt`: surgical refine / aspect-extension against an approved anchor.
 */

export interface PosterPromptContext {
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly wantsCutout: boolean;
  readonly brandPaletteHint?: string | undefined;
  /** Count of user-supplied real assets passed first in the image list. */
  readonly userAssetCount: number;
  /** Count of searched reference images passed after user assets (0 or 1). */
  readonly referenceCount: number;
  /** Hydrated winner reference (carries cloud `rawObject`, `dnaZh`, `paletteSummary`). */
  readonly chosenRef?: PosterReference | undefined;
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

export function collectPosterCopy(card: PosterConceptCard): {
  readonly headline: string;
  readonly subhead: string;
  readonly micro: readonly string[];
  readonly all: readonly string[];
} {
  const all = [card.headline, card.subhead, ...card.microText].filter(Boolean);
  return { headline: card.headline, subhead: card.subhead, micro: card.microText, all };
}

function sentence(text: string): string {
  return `${text.trim().replace(/[。.；;，,！!\s]+$/u, "")}。`;
}

function cleanClause(text: string): string {
  return text.trim().replace(/[。.；;，,！!\s]+$/u, "");
}

function buildCopyLines(card: PosterConceptCard): string[] {
  const copy = collectPosterCopy(card);
  return [
    copy.headline ? `主标题「${copy.headline}」` : "",
    copy.subhead ? `副标题「${copy.subhead}」` : "",
    ...copy.micro.map((m) => `小字「${m}」`),
  ].filter(Boolean);
}

/**
 * Builds the concrete-object ban list for reference adaptation and QA anti-copy checks.
 *
 * IMPORTANT: Only uses concise concrete object/brand/text nouns extracted by the multimodal
 * director in `forbiddenFromRef`. We intentionally DO NOT split and dump cloud `rawObject`
 * sentences here because `rawObject` often embeds lighting, camera angle, shadows, and layout
 * clauses (e.g. "两侧上方射下两道冷青白聚光灯束"), which previously caused the image model to
 * ban the very lighting and composition we wanted to inherit.
 */
const VISUAL_CRAFT_TERM_RE =
  /(?:聚光灯|光束|光锥|投影|阴影|逆光|侧光|硬光|柔光|俯拍|仰拍|平视|微距|广角|构图|留白|排版|字阶|负空间)/;

export function buildMergedBanList(
  card: PosterConceptCard,
  _chosenRef?: PosterReference,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of card.referenceEssence?.forbiddenFromRef ?? []) {
    const clean = raw.trim();
    if (!clean || clean.length > 24 || VISUAL_CRAFT_TERM_RE.test(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Targeted Figure-N reference adaptation prompt (`track === "adapt_reference"`).
 */
export function composeReferenceAdaptationPrompt(
  card: PosterConceptCard,
  ctx: PosterPromptContext,
): string {
  const refNum = ctx.userAssetCount + Math.max(1, ctx.referenceCount);
  const noText = ctx.pureNoText || !card.wantsText;
  const parts: string[] = [];

  parts.push(
    noText
      ? `生成一张${describeAspect(ctx.aspectRatio)}国际顶级视觉工作室水准的纯视觉作品（无任何文字）。`
      : `生成一张${describeAspect(ctx.aspectRatio)}国际顶级视觉工作室水准的成品视觉海报，图字一体直出。`,
  );

  // 1. Explicit Figure-N role assignment
  const roleLines: string[] = [];
  for (let i = 1; i <= ctx.userAssetCount; i += 1) {
    roleLines.push(
      `图${i}：用户提供的真实产品/品牌资产——外观、比例、Logo 必须忠实保留，并自然融入下方新画面的光影与材质，不得另画替代品。`,
    );
  }
  roleLines.push(
    `图${refNum}：选定的视觉与构图母本（忠实保骨、彻底换血）——必须忠实继承图${refNum}的构图骨架、机位视角、光影打法、色彩张力、留白节奏与字图穿插关系；只把原图的主体物体、人物、原有文字和商标 100% 替换为下方全新主角与文案。`,
  );
  parts.push(`附图分工：\n${roleLines.join("\n")}`);

  // 1b. Explicit concrete subjects lock FIRST so the image model never loses the user's real subjects
  if (card.subjects.length > 0) {
    parts.push(
      `画面核心主角（必须以真实、清晰、一眼可辨的形态呈现在画面中）：${card.subjects.join("、")}。`,
    );
  }

  // 2. What to borrow (note: cloud `dnaZh` is de-objectified; only borrow its layout/lighting skeleton!)
  const borrowLines: string[] = [];
  if (card.referenceEssence?.borrowFromRef) {
    borrowLines.push(`- 必须还原的视觉精髓：${cleanClause(card.referenceEssence.borrowFromRef)}。`);
  } else if (card.selectedRefReason) {
    borrowLines.push(`- 必须还原的视觉精髓：${cleanClause(card.selectedRefReason)}。`);
  }
  if (ctx.chosenRef?.dnaZh) {
    borrowLines.push(
      `- 母本构图与光影骨架（严格按此布局/机位/光影关系执行，只把主体换成上方核心主角）：${cleanClause(ctx.chosenRef.dnaZh)}。`,
    );
  }
  if (borrowLines.length > 0) {
    parts.push(`参考图${refNum}的这些精髓（必须高度继承，严禁改回平庸摆拍）：\n${borrowLines.join("\n")}`);
  }

  // 3. What NOT to borrow (ONLY concrete objects/people/brands/text — NEVER lighting or composition!)
  const banItems = buildMergedBanList(card, ctx.chosenRef);
  const banLines: string[] = [];
  if (card.referenceEssence?.banFromRef) {
    banLines.push(`- 主体换血说明：${cleanClause(card.referenceEssence.banFromRef)}。`);
  }
  if (banItems.length > 0) {
    banLines.push(
      `- 仅清除以下原图物体/原文：${banItems.join("、")}，以及图${refNum}上的任何原有文字、人物肖像、Logo 或商标（清除上述原物体时，完整保留图${refNum}的构图骨架、光影与视觉张力）。`,
    );
  } else {
    banLines.push(
      `- 严禁保留图${refNum}上的任何原有物体、人物肖像、原有文字、Logo 或商标（同时完整保留图${refNum}的构图骨架、光影与视觉张力）。`,
    );
  }
  if (ctx.brandPaletteHint?.trim()) {
    banLines.push(`- 品牌配色硬约束：${cleanClause(ctx.brandPaletteHint)}。`);
  }
  parts.push(`绝不参考图${refNum}的原主体（只换主体，不毁构图与光影）：\n${banLines.join("\n")}`);

  // 4. New creative subject, material, and palette
  if (card.idea) {
    parts.push(`创意核心：${sentence(card.idea)}`);
  }
  if (card.subjectScene) {
    parts.push(`全新原创画面：${sentence(card.subjectScene)}`);
  }
  if (card.materialAndLight) {
    parts.push(`镜头、光影与材质：${sentence(card.materialAndLight)}`);
  }
  if (card.palette) {
    parts.push(`配色执行：${sentence(card.palette)}`);
  }

  // 5. Typography lock or pure no-text guard
  if (noText) {
    if (ctx.wantsCutout) {
      parts.push("主体完整居中置于纯净均匀单色影棚背景中，轮廓边缘利落清晰，便于透明抠图。");
    } else if (ctx.pureNoText) {
      parts.push("在构图负空间处自然留出至少 35% 干净低纹理标题安全区供后续排字。");
    }
    parts.push(`严格清除图${refNum}所有原有文字与标识，画面内严禁出现任何文字、字母、数字或水印。`);
  } else {
    if (card.copyPlacement) {
      parts.push(`文字排版落位：${sentence(card.copyPlacement)}`);
    }
    const copyLines = buildCopyLines(card);
    if (copyLines.length > 0) {
      parts.push(
        `文字逐字锁定（画面中只允许出现以下简体中文/数字/英文，笔画完整清晰，网格或色块边不得劈开汉字笔画，不得增删改）：\n${copyLines.join("\n")}`,
      );
    }
  }

  return parts.filter(Boolean).join("\n\n");
}

/**
 * Standalone creative visual prompt (`track === "original_concept"`, 0 external references).
 */
export function composePosterImagePrompt(
  card: PosterConceptCard,
  ctx: PosterPromptContext,
): string {
  const noText = ctx.pureNoText || !card.wantsText;
  const parts: string[] = [];

  parts.push(
    noText
      ? `生成一张${describeAspect(ctx.aspectRatio)}国际顶级视觉工作室水准的纯视觉作品（无任何文字）。`
      : `生成一张${describeAspect(ctx.aspectRatio)}国际顶级视觉工作室水准的成品视觉海报，图字一体直出，具有鲜明视觉张力。`,
  );

  if (ctx.userAssetCount > 0) {
    const assetRoles: string[] = [];
    for (let i = 1; i <= ctx.userAssetCount; i += 1) {
      assetRoles.push(
        `图${i}：用户真实产品/品牌资产——外观、比例、Logo 必须忠实保留，并自然成为画面主角，不得另画替代品。`,
      );
    }
    parts.push(`附图分工：\n${assetRoles.join("\n")}`);
  }

  if (card.subjects.length > 0) {
    parts.push(`画面核心主角（必须真实清晰可辨）：${card.subjects.join("、")}。`);
  }
  if (card.idea) parts.push(`创意核心：${sentence(card.idea)}`);
  if (card.subjectScene) parts.push(`具体画面：${sentence(card.subjectScene)}`);
  if (card.materialAndLight) parts.push(`镜头、光影与材质：${sentence(card.materialAndLight)}`);

  const colour = [
    card.palette ? cleanClause(card.palette) : "",
    ctx.brandPaletteHint ? cleanClause(ctx.brandPaletteHint) : "",
  ]
    .filter(Boolean)
    .join("；");
  if (colour) parts.push(`配色：${colour}。`);

  if (noText) {
    if (ctx.wantsCutout) {
      parts.push("主体完整居中置于纯净均匀单色影棚背景中，轮廓边缘清晰利落，便于透明抠图。");
    } else if (ctx.pureNoText) {
      parts.push("画面自然保留至少 35% 干净低纹理负空间作为标题安全区。");
    }
    parts.push("画面内严格零文字、零字母、零数字、零水印、零无关 Logo。");
  } else {
    if (card.copyPlacement) parts.push(`文字排版落位：${sentence(card.copyPlacement)}`);
    const copyLines = buildCopyLines(card);
    if (copyLines.length > 0) {
      parts.push(
        `文字逐字锁定（只允许出现以下简体中文/数字/英文，笔画完整清晰，四边留安全边距，不得增删改）：\n${copyLines.join("\n")}`,
      );
    }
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
