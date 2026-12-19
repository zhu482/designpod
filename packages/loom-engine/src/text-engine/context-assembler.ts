import type { LoomLocale } from "../locale-utils.js";

export type TextGenerationLength = "auto" | "short" | "medium" | "long";

export type TextAttachmentRole = "design-spec" | "upstream" | "reference";

export interface TextGenerationAttachment {
  readonly name: string;
  readonly content: string;
  readonly role?: TextAttachmentRole | undefined;
}

export interface TextContextAssemblyInput {
  readonly locale?: LoomLocale | undefined;
  readonly outputKind: "text" | "storyboard";
  /** Structured user instruction (preferred over raw legacy `prompt`). */
  readonly instruction?: string | undefined;
  /** Legacy pre-formatted prompt string, preserved for backwards compatibility. */
  readonly prompt?: string | undefined;
  /** Existing document body when revising/extending an existing card. */
  readonly currentText?: string | undefined;
  readonly length?: TextGenerationLength | undefined;
  readonly attachments?: readonly TextGenerationAttachment[] | undefined;
  readonly projectContext?: string | undefined;
  readonly botHabitsPrompt?: string | undefined;
  /** Total character budget for the assembled dynamic prompt (default: 36k text / 48k storyboard). */
  readonly totalCharBudget?: number | undefined;
}

export interface TextContextAssemblyStats {
  readonly attachmentCount: number;
  readonly truncatedAttachments: number;
  readonly currentTextTruncated: boolean;
  readonly totalChars: number;
}

export interface AssembledTextGenerationContext {
  /** Stable system instructions (no per-request dynamic fields) to keep prompt-cache prefix warm. */
  readonly instructions: string;
  /** Budgeted dynamic user prompt combining project brief, current text, references, and request. */
  readonly prompt: string;
  readonly stats: TextContextAssemblyStats;
}

const DEFAULT_TEXT_CHAR_BUDGET = 36_000;
const DEFAULT_STORYBOARD_CHAR_BUDGET = 48_000;
const MAX_HABITS_CHARS = 2_400;
const MAX_PROJECT_META_CHARS = 1_600;
const MIN_ATTACHMENT_SLICE = 600;

const STABLE_TEXT_INSTRUCTIONS_ZH = [
  "你是 DesignPod 画布的文档写作助手。",
  "请严格按用户要求撰写或改写文本，只输出最终正文内容（可使用清晰的纯文本或 Markdown 排版），不要附加开场白、过程解释或元评论，不要调用外部工具。",
  "如果提供了项目上下文、写作习惯或上游参考资料，先吸收其中的关键信息、语气和约束，再完成本次输出。",
].join("\n");

const STABLE_TEXT_INSTRUCTIONS_EN = [
  "You are the DesignPod canvas writing assistant.",
  "Write or revise the requested text strictly following the user's request. Return only the final body in clean plain text or Markdown, without preambles, explanations, meta-commentary, or tool calls.",
  "When project context, writing habits, or upstream references are provided, absorb their facts, tone, and constraints before writing.",
].join("\n");

const STABLE_STORYBOARD_INSTRUCTIONS_ZH = [
  "你是 DesignPod 画布的影视分镜编排助手。",
  "严格按请求格式输出结构化分镜结果，不要附加多余解释或调用外部工具。",
].join("\n");

const STABLE_STORYBOARD_INSTRUCTIONS_EN = [
  "You are the DesignPod canvas storyboard planner.",
  "Return the structured storyboard strictly matching the requested format, without extra explanations or tool calls.",
].join("\n");

function truncateWithNotice(
  raw: string,
  maxChars: number,
  isZh: boolean,
): { text: string; truncated: boolean } {
  const trimmed = raw.trim();
  if (trimmed.length <= maxChars) {
    return { text: trimmed, truncated: false };
  }
  const notice = isZh ? "\n…（已按上下文预算截断）" : "\n…(truncated to fit context budget)";
  const keep = Math.max(120, maxChars - notice.length);
  return { text: `${trimmed.slice(0, keep).trimEnd()}${notice}`, truncated: true };
}

function formatLengthDirective(length: TextGenerationLength | undefined, isZh: boolean): string {
  if (isZh) {
    switch (length) {
      case "short":
        return "篇幅要求：精简（约 300 字，突出重点）。";
      case "medium":
        return "篇幅要求：适中（约 800 字，结构完整）。";
      case "long":
        return "篇幅要求：详细（约 1500 字以上，展开论述与细节）。";
      default:
        return "篇幅要求：根据用户需求自动判断最合适的长度。";
    }
  }
  switch (length) {
    case "short":
      return "Length: concise (~300 words, highlight key points).";
    case "medium":
      return "Length: medium (~800 words, well-structured).";
    case "long":
      return "Length: detailed (1,500+ words, thorough coverage).";
    default:
      return "Length: match the scope of the request.";
  }
}

function resolveAttachmentRole(att: TextGenerationAttachment): TextAttachmentRole {
  if (att.role) return att.role;
  if (/-DESIGN\.md$/i.test(att.name)) return "design-spec";
  return "upstream";
}

function rolePriority(role: TextAttachmentRole): number {
  if (role === "design-spec") return 0;
  if (role === "upstream") return 1;
  return 2;
}

/**
 * Layer 1 unified context assembler for canvas text & storyboard generation.
 * Keeps system instructions cache-stable and allocates dynamic context budget by priority:
 * 1. User instruction (never truncated)
 * 2. Project context & confirmed writing habits
 * 3. Current text being revised
 * 4. Upstream / attached references (design specs first, fair-share trimmed)
 */
export function assembleTextGenerationContext(
  input: TextContextAssemblyInput,
): AssembledTextGenerationContext {
  const isZh = input.locale !== "en";
  const instructions =
    input.outputKind === "storyboard"
      ? isZh
        ? STABLE_STORYBOARD_INSTRUCTIONS_ZH
        : STABLE_STORYBOARD_INSTRUCTIONS_EN
      : isZh
        ? STABLE_TEXT_INSTRUCTIONS_ZH
        : STABLE_TEXT_INSTRUCTIONS_EN;

  const totalBudget =
    input.totalCharBudget ??
    (input.outputKind === "storyboard" ? DEFAULT_STORYBOARD_CHAR_BUDGET : DEFAULT_TEXT_CHAR_BUDGET);

  const sections: string[] = [];
  let usedChars = 0;

  // 1. Writing habits & project context (compact, high-signal)
  if (input.botHabitsPrompt?.trim()) {
    const { text } = truncateWithNotice(input.botHabitsPrompt, MAX_HABITS_CHARS, isZh);
    sections.push(text);
    usedChars += text.length;
  }
  if (input.projectContext?.trim()) {
    const { text } = truncateWithNotice(input.projectContext, MAX_PROJECT_META_CHARS, isZh);
    sections.push(text);
    usedChars += text.length;
  }

  // Determine core request body (structured mode vs legacy raw prompt)
  const structuredInstruction = input.instruction?.trim() ?? "";
  const legacyPrompt = input.prompt?.trim() ?? "";
  const isStructured = structuredInstruction.length > 0;

  const coreBlock = isStructured
    ? [
        formatLengthDirective(input.length, isZh),
        isZh ? `用户要求：\n${structuredInstruction}` : `User request:\n${structuredInstruction}`,
      ].join("\n\n")
    : legacyPrompt;

  usedChars += coreBlock.length;
  let remainingBudget = Math.max(0, totalBudget - usedChars);

  // 2. Existing document body (up to 45% of remaining budget when attachments also exist)
  let currentTextTruncated = false;
  const rawCurrent = input.currentText?.trim() ?? "";
  const validAttachments = (input.attachments ?? [])
    .filter((att) => att.content.trim().length > 0)
    .map((att) => ({
      name: att.name.trim() || "reference.md",
      content: att.content.trim(),
      role: resolveAttachmentRole(att),
    }))
    .sort((a, b) => rolePriority(a.role) - rolePriority(b.role));

  if (isStructured && rawCurrent) {
    const currentCap =
      validAttachments.length > 0
        ? Math.max(2_000, Math.floor(remainingBudget * 0.45))
        : Math.max(2_000, remainingBudget);
    const { text: slicedCurrent, truncated } = truncateWithNotice(rawCurrent, currentCap, isZh);
    currentTextTruncated = truncated;
    const block = isZh
      ? `待修改或延续的现有正文：\n${slicedCurrent}`
      : `Current text to revise or continue:\n${slicedCurrent}`;
    sections.push(block);
    remainingBudget = Math.max(0, remainingBudget - block.length);
  }

  // 3. References / upstream attachments (fair-share budget with design-spec priority)
  let truncatedAttachments = 0;
  if (validAttachments.length > 0 && remainingBudget >= MIN_ATTACHMENT_SLICE) {
    let slotsLeft = validAttachments.length;
    for (const att of validAttachments) {
      if (remainingBudget < MIN_ATTACHMENT_SLICE) {
        truncatedAttachments += slotsLeft;
        break;
      }
      const perAttBudget = Math.max(MIN_ATTACHMENT_SLICE, Math.floor(remainingBudget / slotsLeft));
      const { text: body, truncated } = truncateWithNotice(att.content, perAttBudget, isZh);
      if (truncated) truncatedAttachments += 1;
      const header =
        att.role === "design-spec"
          ? isZh
            ? `[关联设计规范 DESIGN.md（遵循其风格与视觉约束）：${att.name}]`
            : `[Linked design spec DESIGN.md (follow its tone and tokens): ${att.name}]`
          : isZh
            ? `[上游参考资料：${att.name}]`
            : `[Upstream reference: ${att.name}]`;
      const block = `${header}\n${body}`;
      sections.push(block);
      remainingBudget = Math.max(0, remainingBudget - block.length);
      slotsLeft -= 1;
    }
  } else if (validAttachments.length > 0) {
    truncatedAttachments = validAttachments.length;
  }

  // 4. Core user request placed last so the model focuses directly on the ask
  if (coreBlock) {
    sections.push(coreBlock);
  }

  const prompt = sections.join("\n\n");
  return {
    instructions,
    prompt,
    stats: {
      attachmentCount: validAttachments.length,
      truncatedAttachments,
      currentTextTruncated,
      totalChars: prompt.length,
    },
  };
}
