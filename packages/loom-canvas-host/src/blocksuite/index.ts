import type { BlocksuiteReasoningHandle, ReasoningAiExportPayload } from "./reasoning-editor";

export {
  normalizeBlocksuiteLocale,
  setBlocksuiteLocale,
  translateBlocksuiteLabel,
} from "./blocksuite-i18n";
export {
  type BlocksuiteDocHandle,
  type MountBlocksuiteDocOptions,
  mountBlocksuiteDocEditor,
} from "./doc-editor";
export {
  type BlocksuiteReasoningHandle,
  type MountBlocksuiteReasoningOptions,
  mountBlocksuiteReasoningEditor,
  type ReasoningAiExportPayload,
} from "./reasoning-editor";
export {
  base64ToBlob,
  blobToBase64,
  captureReasoningSnapshotPng,
  type ExtractedReasoningContext,
  extractReasoningAiContext,
  formatReasoningStatsBadge,
  type LoomReasoningFileEnvelope,
  type LoomReasoningStats,
  parseReasoningFileEnvelope,
  REASONING_PREVIEW_VERSION,
  renderReasoningSnapshotFallbackDataUrl,
} from "./reasoning-translator";
export {
  dispatchReasoningSaved,
  isMarkdownFilePath,
  isReasoningFilePath,
  LOOM_REASONING_SAVED_EVENT,
  type LoomReasoningSavedDetail,
  reasoningAiContextPath,
  reasoningDisplayName,
  reasoningPreviewPngPath,
} from "./runtime";

const activeReasoningHandles = new Map<string, BlocksuiteReasoningHandle>();

function handleKey(agentId: string, filePath: string): string {
  return `${agentId}::${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

export function registerActiveReasoningHandle(
  agentId: string,
  filePath: string,
  handle: BlocksuiteReasoningHandle,
): () => void {
  const key = handleKey(agentId, filePath);
  activeReasoningHandles.set(key, handle);
  return () => {
    if (activeReasoningHandles.get(key) === handle) {
      activeReasoningHandles.delete(key);
    }
  };
}

export async function exportActiveReasoningForAi(
  agentId: string,
  filePath: string,
  scope: "all" | "selection" = "all",
): Promise<ReasoningAiExportPayload | null> {
  const handle = activeReasoningHandles.get(handleKey(agentId, filePath));
  if (!handle) return null;
  return handle.exportForAi(scope);
}
