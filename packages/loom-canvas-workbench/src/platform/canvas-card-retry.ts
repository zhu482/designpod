import { submitAgentTask } from "./agent-bridge";

export interface SavedCardPromptSources {
  readonly draft?: string | null | undefined;
  readonly lastSubmitted?: string | null | undefined;
  readonly text?: string | null | undefined;
  readonly textInstruction?: string | null | undefined;
  readonly generationPrompt?: string | null | undefined;
  readonly title?: string | null | undefined;
}

const GENERIC_PLACEHOLDER_TITLES = new Set([
  "演示文稿",
  "presentation",
  "网页成果",
  "webpage",
  "未命名",
  "untitled",
  "空白文本",
  "blank text",
  "文本",
  "text",
  "表格",
  "table",
  "图表",
  "chart",
  "白板",
  "whiteboard",
  "视觉简报",
  "visual brief",
  "时间轴",
  "timeline",
]);

function normalizeCandidate(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function isGenericPlaceholderTitle(value: string): boolean {
  return GENERIC_PLACEHOLDER_TITLES.has(value.trim().toLowerCase());
}

/**
 * Resolves the best available prompt for retrying a failed canvas card.
 * Checks live draft and persisted fields (`text`, `textInstruction`, `generation.prompt`)
 * before falling back to a meaningful card title so chat-spawned cards never silently drop retries.
 */
export function resolveSavedCardPrompt(sources: SavedCardPromptSources): string {
  const ordered = [
    normalizeCandidate(sources.draft),
    normalizeCandidate(sources.lastSubmitted),
    normalizeCandidate(sources.text),
    normalizeCandidate(sources.textInstruction),
    normalizeCandidate(sources.generationPrompt),
  ];
  for (const candidate of ordered) {
    if (candidate) return candidate;
  }
  const title = normalizeCandidate(sources.title);
  if (title && !isGenericPlaceholderTitle(title)) {
    return title;
  }
  return "";
}

export interface RetryCanvasCardGenerationPatch {
  generation: {
    requestId: string;
    status: "running" | "failed";
    prompt?: string;
    detail?: string;
    error?: string;
  };
}

export interface RetryCanvasCardViaAgentOptions {
  readonly nodeId: string;
  readonly kindLabel: string;
  readonly title?: string | null | undefined;
  readonly savedPrompt?: string | null | undefined;
  readonly isZh: boolean;
  readonly onPatch: (patch: RetryCanvasCardGenerationPatch) => void;
}

/**
 * Triggers regeneration for canvas cards that are produced via the chat agent
 * (table, chart, visual brief, timeline, whiteboard) with immediate optimistic running state.
 */
export async function retryCanvasCardViaAgent(
  options: RetryCanvasCardViaAgentOptions,
): Promise<void> {
  const displayTitle = normalizeCandidate(options.title) || options.kindLabel;
  const savedPrompt = normalizeCandidate(options.savedPrompt);
  const requestId = globalThis.crypto.randomUUID();
  const promptNote = savedPrompt ? savedPrompt : displayTitle;

  options.onPatch({
    generation: {
      requestId,
      status: "running",
      ...(promptNote ? { prompt: promptNote } : {}),
      detail: options.isZh ? "正在重新生成…" : "Regenerating…",
    },
  });

  const agentPrompt = options.isZh
    ? [
        `请重新生成画布上的${options.kindLabel}卡片「${displayTitle}」（node_id: ${options.nodeId}），原地更新该卡片并保持其原有意图。`,
        savedPrompt && savedPrompt !== displayTitle ? `原始需求：\n${savedPrompt}` : "",
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        `Regenerate the ${options.kindLabel} canvas card "${displayTitle}" (node_id: ${options.nodeId}) in place while preserving its original intent.`,
        savedPrompt && savedPrompt !== displayTitle ? `Original request:\n${savedPrompt}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

  const visiblePrompt = options.isZh
    ? `重新生成「${displayTitle}」`
    : `Regenerate "${displayTitle}"`;

  try {
    await submitAgentTask(agentPrompt, {
      kind: "instruction-card",
      title: displayTitle,
      visiblePrompt,
    });
  } catch (error) {
    const fallbackError = options.isZh
      ? "重新生成启动失败，请重试"
      : "Failed to start regeneration. Please try again.";
    options.onPatch({
      generation: {
        requestId,
        status: "failed",
        ...(promptNote ? { prompt: promptNote } : {}),
        error: error instanceof Error && error.message ? error.message : fallbackError,
      },
    });
  }
}
