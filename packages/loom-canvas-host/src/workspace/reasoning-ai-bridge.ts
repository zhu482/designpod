import type { LoomCanvasReadTextResult } from "@designpod/canvas-contracts/ipc";
import { buildLoomFileUrl } from "../ipc-transport";
import { pickLocaleText } from "../locale-utils";
import {
  exportActiveReasoningForAi,
  parseReasoningFileEnvelope,
  reasoningDisplayName,
} from "../whiteboard";
import { formatReasoningChatTag, parseReasoningTagFilePath } from "./chat-tags";

export { formatReasoningChatTag, parseReasoningTagFilePath };

export interface ResolvedReasoningAiContext {
  title: string;
  filePath: string;
  tagRefId: string;
  markdown: string;
  pngFile: File | null;
  selectedOnly: boolean;
}

export interface ReasoningAiReadPort {
  readTextFile(input: {
    agentId: string;
    path: string;
    serverId?: string | undefined;
  }): Promise<LoomCanvasReadTextResult>;
  fetchFn?: typeof fetch | undefined;
}

export async function resolveReasoningForAiWith(
  port: ReasoningAiReadPort,
  agentId: string,
  filePath: string,
  scope: "all" | "selection" = "all",
  serverId?: string,
  locale?: string | null,
): Promise<ResolvedReasoningAiContext | null> {
  const live = await exportActiveReasoningForAi(agentId, filePath, scope).catch(() => null);
  if (live) {
    return {
      title: live.title,
      filePath,
      tagRefId: live.tagRefId,
      markdown: live.markdown,
      pngFile: live.pngFile,
      selectedOnly: live.selectedOnly,
    };
  }

  try {
    const raw = await port.readTextFile({
      agentId,
      path: filePath,
      ...(serverId !== undefined ? { serverId } : {}),
    });
    const envelope = parseReasoningFileEnvelope(raw.content, filePath, locale);
    if (!envelope) return null;

    let pngFile: File | null = null;
    if (envelope.previewPngPath) {
      try {
        const fetchImpl = port.fetchFn ?? fetch;
        const res = await fetchImpl(buildLoomFileUrl(agentId, envelope.previewPngPath, serverId));
        if (res.ok) {
          const blob = await res.blob();
          const safeName = `${envelope.title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "reasoning"}.png`;
          pngFile = new File([blob], safeName, { type: "image/png" });
        }
      } catch {
        // Preview image is optional if the board has no visual snapshot yet.
      }
    }

    return {
      title: envelope.title || reasoningDisplayName(filePath, locale),
      filePath,
      tagRefId: filePath,
      markdown:
        envelope.aiContextMarkdown ||
        pickLocaleText(
          locale,
          `# 白板：${envelope.title}\n\n（当前白板暂无内容）`,
          `# Whiteboard: ${envelope.title}\n\n(No content on this whiteboard yet)`,
        ),
      pngFile,
      selectedOnly: false,
    };
  } catch {
    return null;
  }
}
