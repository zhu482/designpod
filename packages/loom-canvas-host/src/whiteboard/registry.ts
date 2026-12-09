import type { LoomReasoningStats } from "./paths";

export interface ReasoningAiExportPayload {
  title: string;
  markdown: string;
  stats: LoomReasoningStats;
  pngFile: File | null;
  previewPngPath: string;
  aiContextPath: string;
  tagRefId: string;
  selectedOnly: boolean;
  selectedCount: number;
}

export interface WhiteboardHandle {
  flushSave: () => Promise<void>;
  exportForAi: (scope?: "all" | "selection") => Promise<ReasoningAiExportPayload>;
  getAiMarkdown: () => string;
  exportPng: () => Promise<void>;
  exportSvg: () => Promise<void>;
  unmount: () => void;
}

const activeReasoningHandles = new Map<string, WhiteboardHandle>();

function handleKey(agentId: string, filePath: string): string {
  return `${agentId}::${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

export function registerActiveReasoningHandle(
  agentId: string,
  filePath: string,
  handle: WhiteboardHandle,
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
