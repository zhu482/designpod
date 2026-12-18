import { pickLocaleText } from "../locale-utils";

export interface LoomReasoningStats {
  notes: number;
  mindmaps: number;
  shapes: number;
  connectors: number;
  frames: number;
  links: number;
  attachments: number;
  drawings: number;
}

export const REASONING_PREVIEW_VERSION = 2;

export const DESIGNPOD_REASONING_SAVED_EVENT = "loom:reasoning-saved";

export interface LoomReasoningSavedDetail {
  agentId: string;
  path: string;
  previewPngPath: string;
  previewUpdated?: boolean;
  previewCleared?: boolean;
  isEmpty?: boolean;
  aiContextPath: string;
  updatedAt: string;
  stats: LoomReasoningStats;
}

export function dispatchReasoningSaved(detail: LoomReasoningSavedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<LoomReasoningSavedDetail>(DESIGNPOD_REASONING_SAVED_EVENT, { detail }),
  );
}

export function isReasoningFilePath(filePath: string): boolean {
  return /\.(reasoning|sketch)\.json$/i.test(filePath.trim());
}

export function isMarkdownFilePath(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath.trim());
}

export function reasoningDisplayName(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  const stem = leaf.replace(/\.(reasoning|sketch)\.json$/i, "");
  if (!stem || /^canvas-(basic-)?(sketch|reasoning)-[a-z0-9-]+$/i.test(stem)) {
    return pickLocaleText(locale, "白板", "Whiteboard");
  }
  return stem;
}

function cacheKeyForPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const safe = normalized.replace(/[^a-zA-Z0-9._\u4e00-\u9fff-]/g, "_").slice(-100);
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${safe}-${(hash >>> 0).toString(36)}`;
}

export function reasoningPreviewPngPath(filePath: string): string {
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}.png`;
}

export function reasoningAiContextPath(filePath: string): string {
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}.md`;
}

export function reasoningSelectionPreviewPngPath(filePath: string, selectionKey: string): string {
  const safeKey = selectionKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "sel";
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}-sel-${safeKey}.png`;
}

export function reasoningSelectionAiContextPath(filePath: string, selectionKey: string): string {
  const safeKey = selectionKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "sel";
  return `.loom/reasoning-cache/${cacheKeyForPath(filePath)}-sel-${safeKey}.md`;
}
