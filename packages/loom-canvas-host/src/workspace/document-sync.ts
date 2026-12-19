import { emitLoomCanvasEvent, onLoomCanvasEvent } from "@designpod/canvas-workbench/events";

export type DocumentSyncOrigin = "detail" | "raw" | "card" | "external";

export interface DocumentSavedEventDetail {
  readonly agentId?: string | undefined;
  readonly path: string;
  readonly markdown: string;
  readonly savedAt: number;
  readonly origin: DocumentSyncOrigin;
}

const lastSelfWriteAtByKey = new Map<string, number>();

export function normalizeDocumentSyncPath(path: string | undefined): string {
  return String(path ?? "")
    .replace(/^\.\//u, "")
    .replace(/^\/+/, "")
    .replace(/\\/gu, "/");
}

function selfWriteKey(agentId: string | undefined, path: string): string {
  return `${agentId ?? "default"}::${normalizeDocumentSyncPath(path)}`;
}

export function isSelfDocumentSyncOrigin(origin: DocumentSyncOrigin | undefined): boolean {
  return origin === "detail" || origin === "raw" || origin === "card";
}

/** Records a local save (card, detail, or raw mode) so external file watchers ignore the echo. */
export function markDocumentSelfWritten(
  agentId: string | undefined,
  path: string,
  timestamp = Date.now(),
): void {
  const normalized = normalizeDocumentSyncPath(path);
  if (!normalized) return;
  lastSelfWriteAtByKey.set(selfWriteKey(agentId, normalized), timestamp);
  if (lastSelfWriteAtByKey.size > 200) {
    const oldest = lastSelfWriteAtByKey.keys().next();
    if (!oldest.done) lastSelfWriteAtByKey.delete(oldest.value);
  }
}

export function getDocumentLastSelfWriteAt(agentId: string | undefined, path: string): number {
  const normalized = normalizeDocumentSyncPath(path);
  if (!normalized) return 0;
  return lastSelfWriteAtByKey.get(selfWriteKey(agentId, normalized)) ?? 0;
}

/** Broadcasts a saved document snapshot across canvas cards and detail tabs with explicit origin. */
export function emitDocumentSavedEvent(input: {
  readonly agentId?: string | undefined;
  readonly path: string;
  readonly markdown: string;
  readonly origin: DocumentSyncOrigin;
  readonly savedAt?: number | undefined;
}): void {
  const normalized = normalizeDocumentSyncPath(input.path);
  if (!normalized) return;
  const savedAt = input.savedAt ?? Date.now();
  if (isSelfDocumentSyncOrigin(input.origin)) {
    markDocumentSelfWritten(input.agentId, normalized, savedAt);
  }
  emitLoomCanvasEvent("loom:document-saved", {
    ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
    path: normalized,
    markdown: input.markdown,
    savedAt,
    origin: input.origin,
  });
}

export function subscribeDocumentSavedEvent(
  handler: (detail: DocumentSavedEventDetail) => void,
): () => void {
  return onLoomCanvasEvent("loom:document-saved", (raw) => {
    const normalized = normalizeDocumentSyncPath(raw?.path);
    if (!normalized || typeof raw?.markdown !== "string") return;
    handler({
      agentId: typeof raw.agentId === "string" ? raw.agentId : undefined,
      path: normalized,
      markdown: raw.markdown,
      savedAt: typeof raw.savedAt === "number" ? raw.savedAt : Date.now(),
      origin:
        raw.origin === "detail" ||
        raw.origin === "raw" ||
        raw.origin === "card" ||
        raw.origin === "external"
          ? raw.origin
          : "external",
    });
  });
}
