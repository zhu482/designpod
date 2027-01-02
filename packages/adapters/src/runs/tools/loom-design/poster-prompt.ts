import type { PosterBrief } from "./poster-brief.prompt.js";
import { creativeIntent, selectiveImagePrompt } from "./poster-brief.prompt.js";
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
  readonly brief?: PosterBrief | undefined;
  readonly replicate?: boolean | undefined;
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly wantsCutout: boolean;
  readonly brandPaletteHint?: string | undefined;
  /** Count of user-supplied real assets passed first in the image list. */
  readonly userAssetCount: number;
  /** Number of pinned or automatically selected style references. */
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
  return text
    .replace(/#[0-9a-fA-F]{3,8}\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/[。.；;，,！!\s]+$/u, "");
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
 * Only an explicit replicate request can inherit the full layout.
 * Specific QA ban words stay out of the image generation prompt.
 */
export function composeReferenceAdaptationPrompt(
  card: PosterConceptCard,
  ctx: PosterPromptContext,
): string {
  const refNum = ctx.chosenRef?.position ?? ctx.userAssetCount + Math.max(1, ctx.referenceCount);
  const noText = ctx.pureNoText || !card.wantsText;
  const parts: string[] = [];

  if (!ctx.replicate) {
    const brief = ctx.brief ?? {
      idea: card.idea,
      references: ctx.chosenRef ? [{ ...ctx.chosenRef, position: refNum }] : [],
    };
    parts.push(
      selectiveImagePrompt(brief, describeAspect(ctx.aspectRatio), noText, ctx.brandPaletteHint),
    );
    if (card.subjects.length) parts.push(`画面主体：${card.subjects.join("、")}`);
    if (card.visualProof?.length) parts.push(`卖点细节：${card.visualProof.join("、")}`);
    if (card.visualChanges?.length) parts.push(card.visualChanges.map(sentence).join("\n"));
    if (card.toneAdjust) parts.push(`光影色调：${card.toneAdjust}`);
    if (noText) {
      parts.push("画面内严禁出现任何文字、字母、数字或水印。");
      if (ctx.wantsCutout) parts.push("主体轮廓清晰，背景干净便于抠图。");
      else if (ctx.pureNoText) parts.push("留出低纹理的标题安全区。");
    } else {
      if (card.typographyLayout) parts.push(`文字排版：${card.typographyLayout}`);
      const lines =
        card.textSlots?.map((s) => `- ${cleanClause(s.slot)} → 「${s.text}」`) ??
        buildCopyLines(card);
      if (lines.length) parts.push(`只呈现以下文案：\n${lines.join("\n")}`);
    }
    return parts.filter(Boolean).join("\n\n");
  }

  parts.push(creativeIntent(ctx.brief ?? {}));
  parts.push(
    noText
      ? `基于图${refNum}进行创作，生成一张${describeAspect(ctx.aspectRatio)}的纯视觉作品（无任何文字）。`
      : `基于图${refNum}进行创作，生成一张${describeAspect(ctx.aspectRatio)}的成品视觉海报，图字一体直出。`,
  );

  // 1. Real user asset lock (only when user uploaded real product/brand assets)
  if (ctx.userAssetCount > 0) {
    const assetLines: string[] = [];
    for (let i = 1; i <= ctx.userAssetCount; i += 1) {
      const position = ctx.brief?.products?.[i - 1]?.position ?? i;
      assetLines.push(
        `图${position}：用户真实产品/品牌素材——外观、比例、Logo 必须忠实保留，替换图${refNum}主体时自然融入图${refNum}原有光影与色偏，不得另画替代品。`,
      );
    }
    parts.push(`实拍素材锁定：\n${assetLines.join("\n")}`);
  }

  // 2. Global pixel-accurate inheritance (zero conflicting tone/font over-description)
  const toneGuard = card.toneAdjust?.trim()
    ? `仅做以下克制影调微调：${cleanClause(card.toneAdjust)}。`
    : "不要自动提亮底色、拉高对比度或改变整体色偏。";
  const brandLine = ctx.brandPaletteHint?.trim()
    ? ` 品牌色硬约束：${cleanClause(ctx.brandPaletteHint)}。`
    : "";
  const globalInherit = noText
    ? `全局继承（严格对齐图${refNum}像素本身）：整张作品的大构图比例、画面分区、全局色调、白平衡、纸张/胶片底色、明暗反差与饱和度上限，全部直接沿用图${refNum}本身；${toneGuard}${brandLine}`
    : `全局继承（严格对齐图${refNum}像素本身）：整张海报的大构图比例、画面分区、全局色调、白平衡、纸张/胶片底色、明暗反差、饱和度上限，以及每处文字的字体气质、字号比例、色彩深浅和与画面的融合/蒙版衔接方式，全部直接沿用图${refNum}本身；${toneGuard}${brandLine}`;
  parts.push(globalInherit);

  // 3. Minimal entity replacements inside Figure N's lighting & tone
  const changes =
    card.visualChanges && card.visualChanges.length > 0
      ? card.visualChanges
      : card.subjectScene
        ? [card.subjectScene]
        : [];
  if (changes.length > 0) {
    parts.push(
      `画面实体替换（大构图与受光影调不变，完全清除图${refNum}原有被替换物体，新元素全部融入图${refNum}原有光影与色偏）：\n${changes
        .map((line, i) => `${i + 1}. ${sentence(cleanClause(line))}`)
        .join("\n")}`,
    );
  }

  // 4. 1-to-1 text-slot translation OR strict zero-text clearance
  if (noText) {
    if (ctx.wantsCutout) {
      parts.push("主体完整居中置于纯净均匀单色影棚背景中，轮廓边缘利落清晰，便于透明抠图。");
    } else if (ctx.pureNoText) {
      parts.push("在构图负空间处自然留出干净低纹理标题安全区供后续排字。");
    }
    parts.push(`完全清除图${refNum}所有原有文字与标识，画面内严禁出现任何文字、字母、数字或水印。`);
  } else if (card.textSlots && card.textSlots.length > 0) {
    const slotLines = card.textSlots.map((s) => `- ${cleanClause(s.slot)} → 「${s.text}」`);
    const layoutLine = card.typographyLayout?.trim()
      ? `\n整体字形与排版设计：${sentence(cleanClause(card.typographyLayout))}`
      : "";
    parts.push(
      `文字原位替换与排版设计（完全清除图${refNum}原有全部文字、标识及未列出的细碎装饰段落，留作干净呼吸空间；承接图${refNum}的版式秩序、色彩质感与字图融合关系，绝不退化为死板等大平铺黑体，仅在以下版位清晰准确呈现对应文字）：${layoutLine}\n${slotLines.join("\n")}`,
    );
  } else {
    const copyLines = buildCopyLines(card);
    if (copyLines.length > 0) {
      parts.push(
        `文字原位替换与排版设计（完全清除图${refNum}原有全部文字与标识，沿用图${refNum}原有版式秩序与字形美感，仅呈现以下文字，字符与笔画完整不增删）：\n${copyLines.join("\n")}`,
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

  if (card.subjects.length > 0 || (card.visualProof && card.visualProof.length > 0)) {
    const subjectLine =
      card.subjects.length > 0
        ? `画面核心主角（必须真实清晰可辨）：${card.subjects.join("、")}。`
        : "";
    const proofLine =
      card.visualProof && card.visualProof.length > 0
        ? `核心卖点感官细节（重点画透）：${card.visualProof.map(cleanClause).join("；")}。`
        : "";
    parts.push([subjectLine, proofLine].filter(Boolean).join("\n"));
  }
  if (ctx.brief) parts.push(creativeIntent(ctx.brief));
  if (card.idea && card.idea !== ctx.brief?.idea) parts.push(`创意核心：${sentence(card.idea)}`);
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
