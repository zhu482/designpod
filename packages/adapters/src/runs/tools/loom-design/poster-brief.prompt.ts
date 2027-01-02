import type { PosterProduct, PosterStyleRole } from "./poster-inputs.js";
import type { PosterReference } from "./poster-references.js";

const scope: Record<PosterStyleRole, string> = {
  style: "提取适合本次创意的风格特征，自主设计构图和主体",
  layout: "只借构图、空间比例与留白",
  lighting: "只借光向、明暗和材质受光",
  typography: "只借字形气质、字号层级和文字节奏",
  palette: "只借色彩关系与面积比例",
  replicate: "按明确要求沿用整体构图和视觉风格",
};

export interface PosterBrief {
  readonly idea?: string | undefined;
  readonly avoid?: string | undefined;
  readonly products?: readonly PosterProduct[] | undefined;
  readonly references?: readonly PosterReference[] | undefined;
}

export function creativeIntent(brief: PosterBrief): string {
  return [
    brief.idea ? `创意主线（用画面表达）：${brief.idea}` : "",
    brief.avoid ? `创作禁区：${brief.avoid}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function attachmentRoles(brief: PosterBrief): string {
  const products = brief.products ?? [];
  const notes = products.map(
    ({ position }) => `图${position}：用户真实产品/品牌素材，忠实保留外观、比例与品牌标识。`,
  );
  for (const [index, ref] of (brief.references ?? []).entries()) {
    const position = ref.position ?? products.length + index + 1;
    notes.push(`图${position}：${scope[ref.role ?? "style"]}。`);
  }
  if (brief.references?.length)
    notes.push(
      "参考图只用于所列特征，排除原商品、人物身份、商标、文字及水印。以用户需求和创意主线为准。",
    );
  return notes.join("\n");
}

export function referenceInputs(brief: PosterBrief) {
  return [...(brief.products ?? []), ...(brief.references ?? [])]
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))
    .map((r) => r.image);
}

export const judgeDirectionInstructions =
  "按每个候选对应的创意主线检查图中构图能否容纳真实产品、体现卖点。用 howToUse 说明最值得借鉴的单项特征及用法。仅当不同候选可在同一方案互补时，分别标明 feature（layout、lighting、typography、palette）。不要求复用整个版式。";

export const selectiveDesignInstructions =
  "根据创意主线和实物独立设计画面。逐图遵守指定用途，提炼可以迁移的特征，只把兼容的特征融入同一场景。创意与参考冲突时保留创意。不得照搬整张参考或换商品套版。changes 写新场景的可见物、动作、空间和光影，textSlots 规划新的文案位置，禁止继承参考图原文字、商标、人物身份与商品。把泄漏风险写入 qaBanWords，不得出现在新画面描述中。";

export const selectiveDesignSchema =
  '{"designNote":"创意主线如何落地","changes":["新画面的具体视觉设计"],"toneAdjust":"光色与材质","typographyLayout":"排版层级","textSlots":[{"slot":"新位置","text":"用户文案"}],"qaBanWords":["原参考中不应带入的实体名称"]}';

export function selectiveImagePrompt(
  brief: PosterBrief,
  aspect: string,
  noText: boolean,
  brand?: string,
): string {
  return [
    `独立创作一张${aspect}${noText ? "的纯视觉作品（无任何文字）" : "的成品视觉海报"}。`,
    creativeIntent(brief),
    attachmentRoles(brief),
    brand ? `品牌色约束：${brand}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
