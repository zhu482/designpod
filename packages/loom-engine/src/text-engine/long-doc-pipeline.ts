import type { LoomLocale } from "../locale-utils.js";
import type { TextGenerationAttachment } from "./context-assembler.js";

export interface LongDocOutlineSection {
  readonly heading: string;
  readonly keyPoints: readonly string[];
}

export interface LongDocOutline {
  readonly title: string;
  readonly summary?: string;
  readonly sections: readonly LongDocOutlineSection[];
}

export interface LongDocOutlinePromptInput {
  readonly locale?: LoomLocale | undefined;
  readonly instruction: string;
  readonly currentText?: string | undefined;
  readonly attachments?: readonly TextGenerationAttachment[] | undefined;
  readonly projectContext?: string | undefined;
  readonly botHabitsPrompt?: string | undefined;
}

export interface LongDocSectionPromptInput {
  readonly locale?: LoomLocale | undefined;
  readonly instruction: string;
  readonly outline: LongDocOutline;
  readonly sectionIndex: number;
  readonly previousTail?: string | undefined;
  readonly attachments?: readonly TextGenerationAttachment[] | undefined;
  readonly projectContext?: string | undefined;
  readonly botHabitsPrompt?: string | undefined;
}

export interface TextPromptPair {
  readonly instructions: string;
  readonly prompt: string;
}

const MAX_OUTLINE_SECTIONS = 6;
const MIN_OUTLINE_SECTIONS = 2;

const OUTLINE_INSTRUCTIONS_ZH = [
  "你是 DesignPod 深度长文结构规划师。",
  "请根据用户需求与参考上下文，先规划一份清晰、无重复、可直接落笔的文档大纲。",
  "严格仅输出一个 JSON 对象，不要输出任何额外说明或多余文本，格式如下：",
  '{"title":"文档主标题","summary":"一句话核心主旨","sections":[{"heading":"章节标题（不含序号和#号）","keyPoints":["要点1","要点2","要点3"]}]}',
  "要求：规划 3 到 5 个逻辑递进的章节（最多 6 章），每章 2 到 4 个具体要点，杜绝空泛套话。",
].join("\n");

const OUTLINE_INSTRUCTIONS_EN = [
  "You are the DesignPod long-form document architect.",
  "Plan a crisp, non-overlapping outline tailored to the user's request and references.",
  "Respond ONLY with a single JSON object (no commentary):",
  '{"title":"Document Title","summary":"One-sentence thesis","sections":[{"heading":"Section Heading (no leading #)","keyPoints":["Point 1","Point 2","Point 3"]}]}',
  "Plan 3 to 5 progressive sections (max 6), each with 2 to 4 concrete key points. Avoid filler.",
].join("\n");

const SECTION_INSTRUCTIONS_ZH = [
  "你是 DesignPod 深度文档撰写专家，正在按既定大纲逐章撰写高质量中文长文。",
  "请严格只撰写当前指定的这一个章节正文，不要重复前文已讲过的内容，也不要抢写后续章节。",
  "直接以二级标题 `## 章节标题` 开头输出干净的 Markdown，内容扎实具体，可以使用小标题、列表或表格，禁止出现「待补充」「TODO」等占位符。",
].join("\n");

const SECTION_INSTRUCTIONS_EN = [
  "You are the DesignPod long-form document writer drafting one section of a planned document.",
  "Write ONLY the requested section. Do not repeat earlier sections or jump ahead to later sections.",
  "Start directly with `## Section Heading` in clean Markdown. Be concrete and substantive; never leave TODO or placeholder text.",
].join("\n");

function formatBudgetedAttachments(
  attachments: readonly TextGenerationAttachment[] | undefined,
  maxTotalChars: number,
  isZh: boolean,
): string[] {
  if (!attachments?.length) return [];
  const blocks: string[] = [];
  let remaining = maxTotalChars;
  for (const att of attachments) {
    if (!att.content.trim() || remaining < 300) continue;
    const snippet = att.content.trim().slice(0, Math.min(2_400, remaining));
    remaining -= snippet.length;
    blocks.push(
      isZh ? `[参考资料：${att.name}]\n${snippet}` : `[Reference: ${att.name}]\n${snippet}`,
    );
  }
  return blocks;
}

/** Builds Stage 1 prompt to plan a structured outline before section-by-section drafting. */
export function buildLongDocOutlinePrompt(input: LongDocOutlinePromptInput): TextPromptPair {
  const isZh = input.locale !== "en";
  const parts: string[] = [];

  if (input.botHabitsPrompt?.trim()) {
    parts.push(input.botHabitsPrompt.trim().slice(0, 1_600));
  }
  if (input.projectContext?.trim()) {
    parts.push(input.projectContext.trim().slice(0, 1_200));
  }
  parts.push(...formatBudgetedAttachments(input.attachments, 6_000, isZh));

  if (input.currentText?.trim()) {
    const excerpt = input.currentText.trim().slice(0, 3_000);
    parts.push(
      isZh
        ? `已有草稿参考（可继承其核心信息并重构为完整长文）：\n${excerpt}`
        : `Existing draft reference (retain key facts while structuring the full document):\n${excerpt}`,
    );
  }

  parts.push(
    isZh
      ? `深度文档需求：\n${input.instruction.trim()}`
      : `Long-form document request:\n${input.instruction.trim()}`,
  );

  return {
    instructions: isZh ? OUTLINE_INSTRUCTIONS_ZH : OUTLINE_INSTRUCTIONS_EN,
    prompt: parts.join("\n\n"),
  };
}

function stripHeadingDecoration(raw: string): string {
  return raw
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .trim();
}

/** Parses model JSON output into a validated outline, returning `null` if unusable. */
export function parseLongDocOutline(rawOutput: string): LongDocOutline | null {
  const trimmed = rawOutput.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const obj = parsed as Record<string, unknown>;
  const title = typeof obj.title === "string" ? stripHeadingDecoration(obj.title) : "";
  if (!title) return null;

  const rawSections = Array.isArray(obj.sections) ? obj.sections : [];
  const sections: LongDocOutlineSection[] = [];
  for (const item of rawSections) {
    if (sections.length >= MAX_OUTLINE_SECTIONS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const heading = typeof rec.heading === "string" ? stripHeadingDecoration(rec.heading) : "";
    if (!heading) continue;
    const keyPoints = Array.isArray(rec.keyPoints)
      ? rec.keyPoints
          .filter((kp): kp is string => typeof kp === "string" && kp.trim().length > 0)
          .map((kp) => kp.trim())
          .slice(0, 5)
      : [];
    sections.push({ heading, keyPoints });
  }

  if (sections.length < MIN_OUTLINE_SECTIONS) return null;

  const summary =
    typeof obj.summary === "string" && obj.summary.trim() ? obj.summary.trim() : undefined;
  return {
    title,
    ...(summary ? { summary } : {}),
    sections,
  };
}

/** Builds Stage 2 prompt for drafting one section with full outline awareness and transition continuity. */
export function buildLongDocSectionPrompt(input: LongDocSectionPromptInput): TextPromptPair {
  const isZh = input.locale !== "en";
  const target = input.outline.sections[input.sectionIndex];
  if (!target) {
    throw new Error(`Invalid outline section index: ${input.sectionIndex}`);
  }

  const parts: string[] = [];
  if (input.botHabitsPrompt?.trim()) {
    parts.push(input.botHabitsPrompt.trim().slice(0, 1_400));
  }
  if (input.projectContext?.trim()) {
    parts.push(input.projectContext.trim().slice(0, 1_000));
  }
  parts.push(...formatBudgetedAttachments(input.attachments, 4_500, isZh));

  const roadmap = input.outline.sections
    .map((sec, idx) => {
      const marker = idx === input.sectionIndex ? (isZh ? "👉 [当前撰写]" : "-> [WRITE NOW]") : "";
      return `${idx + 1}. ${sec.heading}${marker ? ` ${marker}` : ""}`;
    })
    .join("\n");

  parts.push(
    isZh
      ? `文档主标题：${input.outline.title}${input.outline.summary ? `\n核心主旨：${input.outline.summary}` : ""}\n全篇大纲：\n${roadmap}`
      : `Document title: ${input.outline.title}${input.outline.summary ? `\nThesis: ${input.outline.summary}` : ""}\nFull outline:\n${roadmap}`,
  );

  if (input.previousTail?.trim()) {
    const tail = input.previousTail.trim().slice(-450);
    parts.push(
      isZh
        ? `上一章节结尾（用于自然衔接，勿重复）：\n${tail}`
        : `End of previous section (for smooth transition, do not repeat):\n${tail}`,
    );
  }

  const pointsText =
    target.keyPoints.length > 0
      ? target.keyPoints.map((kp) => `- ${kp}`).join("\n")
      : isZh
        ? "- 围绕章节主题展开具体论述"
        : "- Cover the section topic thoroughly";

  parts.push(
    isZh
      ? `原始需求：${input.instruction.trim()}\n\n现在请撰写第 ${input.sectionIndex + 1}/${input.outline.sections.length} 章「${target.heading}」，必须覆盖以下要点：\n${pointsText}`
      : `Original request: ${input.instruction.trim()}\n\nWrite section ${input.sectionIndex + 1}/${input.outline.sections.length} "${target.heading}", covering:\n${pointsText}`,
  );

  return {
    instructions: isZh ? SECTION_INSTRUCTIONS_ZH : SECTION_INSTRUCTIONS_EN,
    prompt: parts.join("\n\n"),
  };
}

/** Normalizes a drafted section so it always opens with its `## <heading>` line cleanly. */
export function normalizeDraftedSectionMarkdown(heading: string, rawSection: string): string {
  const cleaned = rawSection.trim();
  if (!cleaned) return "";
  if (/^##\s+/m.test(cleaned.split("\n")[0] ?? "")) {
    return cleaned;
  }
  return `## ${stripHeadingDecoration(heading)}\n\n${cleaned}`;
}

/** Assembles progressive Markdown across completed sections + optional live streaming section. */
export function assembleLongDocProgressiveMarkdown(params: {
  readonly title: string;
  readonly completedSections: readonly string[];
  readonly activeSectionHeading?: string | undefined;
  readonly activeSectionPartial?: string | undefined;
}): string {
  const chunks: string[] = [`# ${stripHeadingDecoration(params.title)}`];
  for (const sec of params.completedSections) {
    if (sec.trim()) chunks.push(sec.trim());
  }
  if (params.activeSectionPartial?.trim()) {
    const live = params.activeSectionHeading
      ? normalizeDraftedSectionMarkdown(params.activeSectionHeading, params.activeSectionPartial)
      : params.activeSectionPartial.trim();
    chunks.push(live);
  }
  return chunks.join("\n\n");
}
