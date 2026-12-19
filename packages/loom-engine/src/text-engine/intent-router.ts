import type { TextGenerationLength } from "./context-assembler.js";

export type TextGenerationTrack = "fast" | "surgical" | "deep";

export interface TextIntentRouteInput {
  readonly outputKind: "text" | "storyboard";
  readonly instruction?: string | undefined;
  readonly prompt?: string | undefined;
  readonly currentText?: string | undefined;
  readonly selectedExcerpt?: string | undefined;
  readonly length?: TextGenerationLength | undefined;
  readonly forceTrack?: TextGenerationTrack | undefined;
}

export interface TextIntentRouteDecision {
  readonly track: TextGenerationTrack;
  readonly reason: string;
  readonly maxTokens: number;
}

const MIN_SURGICAL_DOC_CHARS = 80;

const FULL_REWRITE_RE =
  /(?:重写全文|全部重写|通篇重写|重新写一篇|从头重写|整篇改写|全文翻译|全部翻译|rewrite\s+(?:the\s+)?(?:whole|entire|full)\b|start\s+over|translate\s+(?:the\s+)?(?:whole|entire|full)\b)/i;

const LOCALIZED_EDIT_RE =
  /(?:第[一二三四五六七八九十\d]+[段节章条句点行]|(?:修改|改写|润色|精简|扩写|删掉|删除|去掉|替换|修正|补一句|补充|调整)(?:一下)?(?:这|该|上述|开头|结尾|标题|导语|小标题|总结|某|其中|里)?|错别字|标点|把[「“"'`]?.{1,40}[」”"'`]?改(?:成|为)|只改|仅改|局部|微调|only\s+(?:change|edit|update|fix|rewrite)|fix\s+(?:typo|typos|grammar)|replace\s+.+\s+with\b|update\s+(?:the\s+)?(?:intro|introduction|conclusion|title|heading|paragraph|section|bullet|first|second|third|last)\b|tweak\s+(?:the\s+)?(?:opening|ending|tone))/i;

const DEEP_LONGFORM_RE =
  /(?:PRD|产品需求文档|技术方案|架构设计|设计方案|研究报告|行业报告|竞品分析|商业计划书|白皮书|完整策划|项目复盘|规格说明|操作手册|深度长文|系统梳理|长篇|comprehensive\s+(?:report|guide|spec|plan|analysis)|whitepaper|product\s+requirements|technical\s+spec|architecture\s+doc|in-depth\s+article)/i;

/**
 * Layer 2 lightweight intent router for canvas text generation.
 * Routes each request to the narrowest sufficient execution track:
 * - `surgical`: targeted patch on an existing document (or selected excerpt) without rewriting untouched prose
 * - `deep`: long-form structured deliverables requiring outline-first or extended token budget
 * - `fast`: single-pass streaming for short/medium copy, quick rewrites, and storyboard output
 */
export function routeTextGenerationIntent(input: TextIntentRouteInput): TextIntentRouteDecision {
  if (input.outputKind === "storyboard") {
    return { track: "fast", reason: "storyboard-direct", maxTokens: 6_000 };
  }
  if (input.forceTrack) {
    return {
      track: input.forceTrack,
      reason: "explicit-override",
      maxTokens: input.forceTrack === "deep" ? 8_192 : 4_096,
    };
  }

  const ask = (input.instruction || input.prompt || "").trim();
  const current = (input.currentText || "").trim();
  const excerpt = (input.selectedExcerpt || "").trim();

  // Explicit selection excerpt on an existing document always routes to surgical patch.
  if (current.length > 0 && excerpt.length > 0 && !FULL_REWRITE_RE.test(ask)) {
    return { track: "surgical", reason: "selected-excerpt", maxTokens: 4_096 };
  }

  // Targeted modification on a substantial existing document -> surgical patch.
  if (
    current.length >= MIN_SURGICAL_DOC_CHARS &&
    LOCALIZED_EDIT_RE.test(ask) &&
    !FULL_REWRITE_RE.test(ask)
  ) {
    return { track: "surgical", reason: "localized-edit-on-existing-doc", maxTokens: 4_096 };
  }

  // Long-form deliverable -> deep track.
  if (input.length === "long") {
    return { track: "deep", reason: "explicit-long-length", maxTokens: 8_192 };
  }
  if (input.length !== "short" && !current && DEEP_LONGFORM_RE.test(ask)) {
    return { track: "deep", reason: "longform-deliverable-intent", maxTokens: 8_192 };
  }

  return { track: "fast", reason: "standard-fast-track", maxTokens: 4_096 };
}
