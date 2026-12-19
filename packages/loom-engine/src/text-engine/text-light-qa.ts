import type { LoomLocale } from "../locale-utils.js";

export type TextQualityIssueCode =
  | "leaked-patch-marker"
  | "unclosed-code-fence"
  | "unfilled-placeholder"
  | "abrupt-truncation";

export interface TextQualityIssue {
  readonly code: TextQualityIssueCode;
  readonly severity: "error" | "warn";
  readonly message: string;
}

export interface TextQualityInspection {
  readonly passed: boolean;
  readonly needsRepair: boolean;
  readonly issues: readonly TextQualityIssue[];
}

export interface TextLightQaRepairPrompt {
  readonly instructions: string;
  readonly prompt: string;
}

const PATCH_MARKER_RE = /<{5,}\s*SEARCH|>{5,}\s*REPLACE/;
const PLACEHOLDER_RE =
  /(?:\[(?:TODO|TBD|FIXME|INSERT[^\]]*|待补充|待完善|占位符?)\]|(?:^|\s)(?:TODO|TBD):|\{\{[^{}\n]{1,40}\}\}|lorem\s+ipsum)/im;
const ABRUPT_END_RE = /(?:[,，、:：;；([（【]|\[[^\]]+\]\([^)\n]*)$/;

/**
 * Deterministic, sub-millisecond light QA inspector run after text generation.
 * Clean drafts pass with zero extra LLM calls; only concrete structural defects trigger async repair.
 */
export function inspectTextDocumentQuality(markdown: string): TextQualityInspection {
  const trimmed = markdown.trim();
  const issues: TextQualityIssue[] = [];

  if (!trimmed) {
    return { passed: false, needsRepair: false, issues };
  }

  if (PATCH_MARKER_RE.test(trimmed)) {
    issues.push({
      code: "leaked-patch-marker",
      severity: "error",
      message: "Output contains raw patch markers.",
    });
  }

  // Count markdown code fence lines (``` or ~~~) to catch unclosed blocks.
  const fenceLines = trimmed.match(/^(?:`{3,}|~{3,})/gm);
  if (fenceLines && fenceLines.length % 2 === 1) {
    issues.push({
      code: "unclosed-code-fence",
      severity: "error",
      message: "Output has an unclosed Markdown code fence.",
    });
  }

  if (PLACEHOLDER_RE.test(trimmed)) {
    issues.push({
      code: "unfilled-placeholder",
      severity: "error",
      message: "Output contains unfilled placeholder or TODO markers.",
    });
  }

  // Only flag abrupt truncation on substantial documents to avoid false positives on short labels/lists.
  if (trimmed.length >= 260) {
    const lastNonEmptyLine =
      trimmed
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1) ?? "";
    if (
      lastNonEmptyLine &&
      !lastNonEmptyLine.startsWith("#") &&
      ABRUPT_END_RE.test(lastNonEmptyLine)
    ) {
      issues.push({
        code: "abrupt-truncation",
        severity: "error",
        message: "Document ends abruptly mid-sentence or with an incomplete link.",
      });
    }
  }

  const hasError = issues.some((item) => item.severity === "error");
  return {
    passed: issues.length === 0,
    needsRepair: hasError,
    issues,
  };
}

const QA_REPAIR_INSTRUCTIONS_ZH = [
  "你是 DesignPod 文档质检修复助手。",
  "请在尽量保留原文全部内容、语气与结构的前提下，仅修复以下明确检出的缺陷（补全未闭合代码块、替换占位符、补齐断尾句子或清除异常标记）。",
  "直接输出修复后的完整干净 Markdown，不要输出任何解释或前后缀。",
].join("\n");

const QA_REPAIR_INSTRUCTIONS_EN = [
  "You are the DesignPod document QA fixer.",
  "Preserve the document's existing structure, facts, and voice while fixing ONLY the listed defects (close unclosed code fences, replace placeholders with concrete content, complete truncated endings, or remove stray markers).",
  "Output ONLY the repaired clean Markdown with no commentary.",
].join("\n");

export function buildTextLightQaRepairPrompt(params: {
  readonly locale?: LoomLocale | undefined;
  readonly markdown: string;
  readonly issues: readonly TextQualityIssue[];
  readonly instruction?: string | undefined;
}): TextLightQaRepairPrompt {
  const isZh = params.locale !== "en";
  const issueList = params.issues.map((item) => `- [${item.code}] ${item.message}`).join("\n");
  const askLine = params.instruction?.trim()
    ? isZh
      ? `原始写作需求：${params.instruction.trim()}\n\n`
      : `Original writing request: ${params.instruction.trim()}\n\n`
    : "";

  return {
    instructions: isZh ? QA_REPAIR_INSTRUCTIONS_ZH : QA_REPAIR_INSTRUCTIONS_EN,
    prompt: isZh
      ? `${askLine}检出的问题：\n${issueList}\n\n待修复文档：\n\`\`\`markdown\n${params.markdown}\n\`\`\``
      : `${askLine}Detected issues:\n${issueList}\n\nDocument to repair:\n\`\`\`markdown\n${params.markdown}\n\`\`\``,
  };
}

/** Accepts a QA repair only if it eliminates/reduces errors without truncating the original draft. */
export function isAcceptableQaRepair(
  originalMarkdown: string,
  repairedMarkdown: string,
  originalInspection: TextQualityInspection,
): boolean {
  const orig = originalMarkdown.trim();
  const next = repairedMarkdown.trim();
  if (!next || next === orig) return false;
  if (orig.length >= 40 && next.length < Math.floor(orig.length * 0.7)) {
    return false;
  }
  const nextInspection = inspectTextDocumentQuality(next);
  const origErrors = originalInspection.issues.filter((i) => i.severity === "error").length;
  const nextErrors = nextInspection.issues.filter((i) => i.severity === "error").length;
  return nextErrors < origErrors;
}
