import type { PrismaClient } from "@designpod/db";
import { runAsSystem, storedMessageBlocks } from "@designpod/db";
import type {
  ChatTraceMessage,
  ChatTraceStepSummary,
  ChatTraceToolCall,
} from "@designpod/studio-engine/workflows/workflow-distiller";

const DEFAULT_MESSAGE_LIMIT = 40;
const MAX_MESSAGE_LIMIT = 80;

interface ParsedToolHistory {
  steps?: Array<{
    tool?: unknown;
    calls?: Array<{
      arguments?: unknown;
      result?: unknown;
      error?: unknown;
      failed?: unknown;
    }>;
  } | null>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(raw: unknown): Record<string, unknown> | undefined {
  if (isRecord(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function parseToolCallsFromHistory(rawHistory: string | null | undefined): ChatTraceToolCall[] {
  if (typeof rawHistory !== "string" || !rawHistory.trim()) return [];
  let parsed: ParsedToolHistory;
  try {
    parsed = JSON.parse(rawHistory) as ParsedToolHistory;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed.steps)) return [];

  const out: ChatTraceToolCall[] = [];
  for (const step of parsed.steps) {
    if (!step || typeof step.tool !== "string" || !step.tool.trim()) continue;
    const tool = step.tool.trim();
    const calls = Array.isArray(step.calls) ? step.calls : [];
    for (const call of calls) {
      if (!call || typeof call !== "object") continue;
      const args = parseJsonObject(call.arguments);
      const rawResult =
        typeof call.result === "string"
          ? call.result
          : call.result !== undefined
            ? JSON.stringify(call.result)
            : "";
      const parsedResult = parseJsonObject(call.result);
      const failed =
        call.failed === true ||
        Boolean(call.error) ||
        (parsedResult !== undefined &&
          (parsedResult.ok === false || typeof parsedResult.error === "string"));
      out.push({
        tool,
        ...(args ? { args } : {}),
        ...(rawResult ? { resultPreview: rawResult.slice(0, 300) } : {}),
        ...(failed ? { failed: true } : {}),
      });
    }
  }
  return out;
}

/**
 * Loads a tenant-verified chat thread's recent messages (including decrypted toolHistory and
 * structured MessageBlocks) into normalized `ChatTraceMessage[]` for workflow distillation.
 */
export async function loadChatTraceForDistillation(
  prisma: PrismaClient,
  params: {
    readonly spaceId: string;
    readonly threadId: string;
    readonly limit?: number | undefined;
  },
): Promise<{ readonly found: boolean; readonly messages: ChatTraceMessage[] }> {
  const limit = Math.max(
    5,
    Math.min(MAX_MESSAGE_LIMIT, Math.trunc(params.limit ?? DEFAULT_MESSAGE_LIMIT)),
  );

  return runAsSystem("loom-workflow-chat-trace", async () => {
    const thread = await prisma.thread.findFirst({
      where: { id: params.threadId, spaceId: params.spaceId },
      select: { id: true },
    });
    if (!thread) return { found: false, messages: [] };

    const rows = await prisma.message.findMany({
      where: { threadId: thread.id },
      orderBy: { seq: "desc" },
      take: limit,
      select: {
        id: true,
        role: true,
        blocks: true,
        toolHistory: true,
      },
    });

    const chronological = rows.reverse();
    const messages: ChatTraceMessage[] = [];

    for (const row of chronological) {
      const blocks = storedMessageBlocks({ id: row.id, blocks: row.blocks });
      // Skip system delivery wrapper messages that contain internal routine prompts.
      if (blocks.some((b) => b.kind === "delivery")) continue;

      const textParts: string[] = [];
      let hasImages = false;
      let askQuestion: string | undefined;
      let askOptions: string[] | undefined;
      const stepSummaries: ChatTraceStepSummary[] = [];

      for (const block of blocks) {
        if (block.kind === "text" && block.text.trim()) {
          textParts.push(block.text.trim());
        } else if (block.kind === "image") {
          hasImages = true;
        } else if (block.kind === "ask" && block.text.trim()) {
          askQuestion = block.text.trim();
          if (Array.isArray(block.actions) && block.actions.length > 0) {
            askOptions = block.actions
              .map((a) => (typeof a.label === "string" ? a.label.trim() : ""))
              .filter(Boolean);
          }
        } else if (block.kind === "choice" && block.question.trim()) {
          askQuestion = block.question.trim();
          askOptions = block.options.map((o) => o.label.trim()).filter(Boolean);
        } else if (block.kind === "steps") {
          for (const st of block.steps) {
            stepSummaries.push({
              label: st.label,
              ...(st.category ? { category: st.category } : {}),
              ...(st.outcomes?.succeeded ? { succeeded: true } : {}),
              ...(st.outcomes?.failed ? { failed: true } : {}),
            });
          }
        }
      }

      const toolCalls = parseToolCallsFromHistory(row.toolHistory);
      const text = textParts.join("\n").trim();
      if (!text && !askQuestion && toolCalls.length === 0 && stepSummaries.length === 0) {
        continue;
      }

      messages.push({
        id: row.id,
        role: row.role,
        text: text.slice(0, 2000),
        ...(hasImages ? { hasImages: true } : {}),
        ...(askQuestion ? { askQuestion } : {}),
        ...(askOptions?.length ? { askOptions } : {}),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(stepSummaries.length > 0 ? { stepSummaries } : {}),
      });
    }

    return { found: true, messages };
  });
}
