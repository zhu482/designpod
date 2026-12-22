/**
 * Strongly-typed event bus for Loom canvas cross-surface communication.
 *
 * Wraps standard `window` `CustomEvent`s with exact wire-compatible `loom:*`
 * event names so external listeners, host shells, and existing tests continue
 * to interoperate without any breaking changes.
 */

export interface LoomCanvasHistoryStateDetail {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
}

export interface LoomCanvasHistoryAppliedDetail {
  kind: "undo" | "redo";
  status: "applied" | "skipped-conflict";
  undoCount: number;
  redoCount: number;
}

export interface LoomCanvasHistoryActionDetail {
  action: "undo" | "redo";
}

export interface LoomCanvasAiTouchedNodesDetail {
  nodeIds: string[];
  at: number;
  phase?: "creating" | "updated" | "failed";
}

export interface LoomCanvasAiTouchedSummaryDetail {
  nodeIds: string[];
  titles: string[];
  offscreen: boolean;
  phase?: "creating" | "updated" | "failed";
  at: number;
}

export interface LoomCanvasAiActionDetail {
  id: string;
  type: "refresh-downstream" | "run-node";
  nodeId: string;
  onlyStale?: boolean;
  at: number;
}

export interface LoomCanvasNodeSummary {
  id: string;
  title: string;
  kind: string;
  browserUrl?: string;
  browserSessionId?: string;
  filePath?: string;
  previewUrl?: string;
  textExcerpt?: string;
  figmaSnapshotDir?: string;
  figmaDesignSystemPath?: string;
  figmaContextPath?: string;
  figmaThumbnailPath?: string;
}

export interface LoomCanvasSelectionChangedDetail {
  selectedIds: string[];
  selectedNodes: LoomCanvasNodeSummary[];
}

export interface LoomCanvasSendSelectionToChatDetail {
  nodes: LoomCanvasNodeSummary[];
}

export interface LoomCanvasViewStateDetail {
  zoom: number;
  background: "dots" | "grid" | "none";
  tone:
    | "default"
    | "warm-gray"
    | "cool-gray"
    | "paper"
    | "sage"
    | "mist-blue"
    | "lavender"
    | "blush"
    | "sand";
  connectionsVisible: boolean;
}

export interface LoomCanvasViewActionDetail {
  action:
    | "zoom-in"
    | "zoom-out"
    | "fit-view"
    | "zoom-to"
    | "tidy-connections"
    | "tidy-task-type"
    | "revert-layout"
    | "set-background"
    | "set-tone"
    | "toggle-connections";
  zoom?: number;
  background?: "dots" | "grid" | "none";
  tone?: "default" | "warm-gray" | "cool-gray";
  connectionsVisible?: boolean;
}

export interface LoomCanvasToolStateDetail {
  tool: "pointer" | "hand";
}

export interface LoomCanvasToolActionDetail {
  action: "set-tool" | "add-node" | "add-linked-file-node";
  tool?: "pointer" | "hand";
  kind?: string;
  filePath?: string;
  title?: string;
  initialText?: string;
}

export interface LoomCanvasCollabPeer {
  readonly clientId: string;
  readonly userId: string;
  readonly name: string;
  readonly email?: string;
  readonly image?: string | null;
  readonly color: string;
  readonly selectedNodeIds: readonly string[];
  readonly editingNodeId: string | null;
}

export interface LoomCanvasCollabDragNodePosition {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface LoomCanvasCollabLocalCursorDetail {
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

export interface LoomCanvasCollabLocalDragDetail {
  readonly active: boolean;
  readonly nodes: readonly LoomCanvasCollabDragNodePosition[];
}

export interface LoomCanvasCollabRemoteCursorDetail {
  readonly clientId: string;
  readonly name: string;
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
  readonly at: number;
}

export interface LoomCanvasCollabRemoteDragDetail {
  readonly clientId: string;
  readonly name: string;
  readonly color: string;
  readonly active: boolean;
  readonly nodes: readonly LoomCanvasCollabDragNodePosition[];
  readonly at: number;
}

export interface LoomCanvasEventMap {
  "loom:canvas-refresh-now": Record<string, unknown> | undefined;
  "loom:canvas-text-delivery-changed": { projectId?: string };
  "loom:canvas-history-state": LoomCanvasHistoryStateDetail;
  "loom:canvas-history-action": LoomCanvasHistoryActionDetail;
  "loom:canvas-history-applied": LoomCanvasHistoryAppliedDetail;
  "loom:ai-touched-nodes": LoomCanvasAiTouchedNodesDetail;
  "loom:ai-touched-summary": LoomCanvasAiTouchedSummaryDetail;
  "loom:ai-canvas-action": LoomCanvasAiActionDetail;
  "loom:locate-canvas-node": {
    nodeId?: string;
    nodeIds?: string[];
    cardId?: string;
    select?: boolean;
    zoom?: number;
  };
  "loom:locate-canvas-card": { cardId: string };
  "loom:canvas-selection-changed": LoomCanvasSelectionChangedDetail;
  "loom:canvas-collab-presence": { peers: readonly LoomCanvasCollabPeer[] };
  "loom:canvas-collab-local-cursor": LoomCanvasCollabLocalCursorDetail;
  "loom:canvas-collab-local-drag": LoomCanvasCollabLocalDragDetail;
  "loom:canvas-collab-remote-cursor": LoomCanvasCollabRemoteCursorDetail;
  "loom:canvas-collab-remote-drag": LoomCanvasCollabRemoteDragDetail;
  "loom:canvas-collab-focus-peer": { clientId: string; nodeId?: string };
  "loom:canvas-send-selection-to-chat": LoomCanvasSendSelectionToChatDetail;
  "loom:canvas-view-state": LoomCanvasViewStateDetail;
  "loom:canvas-view-action": LoomCanvasViewActionDetail;
  "loom:canvas-tool-state": LoomCanvasToolStateDetail;
  "loom:canvas-tool-action": LoomCanvasToolActionDetail;
  "loom:canvas-minimap-state": { open: boolean };
  "loom:canvas-toggle-minimap": undefined;
  "loom:canvas-focus-main": undefined;
  "loom:canvas-retry-card": {
    nodeId?: string;
    cardId?: string;
    title?: string;
    kind?: string;
    handled?: boolean;
  };
  "loom:canvas-text-card-edited": { path: string; text: string };
  "loom:toggle-project-assets": { open?: boolean; focusSearch?: boolean } | undefined;
  "loom:project-assets-state": { open?: boolean };
  "loom:project-file-references": { projectId?: string; references: unknown };
  "loom:request-project-file-references": { projectId?: string } | undefined;
  "loom:locate-project-file": { projectId?: string; fileName?: string };
  "loom:project-file-location-result": { fileName?: string; found: boolean };
  "loom:project-deliverables-changed": { projectId?: string; cardIds?: unknown };
  "loom:request-project-deliverables": undefined;
  "loom:toggle-project-deliverable": {
    nodeId: string;
    title: string;
    kind: string;
    isDeliverable: boolean;
  };
  "loom:media-config-saved": undefined;
  "loom:stage-composer-context": Record<string, unknown>;
  "loom:select-composer-skill": {
    skillName: string;
    description?: string;
  };
  "loom:open-table-detail": Record<string, unknown>;
  "loom:open-browser-tab": Record<string, unknown>;
  "loom:browser-sync": Record<string, unknown>;
  "loom:browser-spawn-image": Record<string, unknown>;
  "loom:browser-spawn-text": Record<string, unknown>;
  "loom:browser-spawn-design-system": Record<string, unknown>;
  "loom:create-browser-node": Record<string, unknown>;
  "loom:focus-design-system-card": {
    nodeId?: string;
    cardId?: string;
    designSystemId?: string;
    sourceNodeId?: string;
  };
  "loom:document-saved": {
    agentId?: string;
    path?: string;
    markdown?: string;
    savedAt?: number;
    origin?: "detail" | "raw" | "card" | "external";
    [key: string]: unknown;
  };
  "loom:presentation-saved": { path?: string; [key: string]: unknown };
  "loom:webpage-saved": { path?: string; [key: string]: unknown };
  "loom:timeline-saved": {
    agentId?: string;
    filePath?: string;
    nodeId?: string;
    title?: string;
    width?: number;
    height?: number;
    clips?: Array<Record<string, unknown>>;
    trackStates?: Array<Record<string, unknown>>;
    scriptNodeId?: string;
    scriptMarkdown?: string;
    savedAt?: number;
  };
  "loom:video-exported-to-canvas": Record<string, unknown>;
  "loom:open-routine": { routineId: string };
  "loom:trigger-screenshot": Record<string, unknown> | undefined;
  "loom:design-systems-updated": Record<string, unknown> | undefined;
  /** Asks the shell to open Settings > Figma with the token setup dialog on top. */
  "loom:figma-setup-requested": { reason?: "missing" | "rejected" } | undefined;
  /** A Figma token was saved; canvases resume any link paste that was waiting for it. */
  "loom:figma-token-connected": { accountLabel?: string } | undefined;
}

export type LoomCanvasEventName = keyof LoomCanvasEventMap;

type OptionalDetailEventNames = {
  [K in LoomCanvasEventName]: undefined extends LoomCanvasEventMap[K] ? K : never;
}[LoomCanvasEventName];

type RequiredDetailEventNames = Exclude<LoomCanvasEventName, OptionalDetailEventNames>;

export function emitLoomCanvasEvent<K extends OptionalDetailEventNames>(
  name: K,
  detail?: LoomCanvasEventMap[K],
): void;
export function emitLoomCanvasEvent<K extends RequiredDetailEventNames>(
  name: K,
  detail: LoomCanvasEventMap[K],
): void;
export function emitLoomCanvasEvent<K extends LoomCanvasEventName>(
  name: K,
  detail?: LoomCanvasEventMap[K],
): void {
  if (typeof window === "undefined") return;
  const event =
    detail === undefined
      ? new CustomEvent(name)
      : new CustomEvent<LoomCanvasEventMap[K]>(name, { detail });
  window.dispatchEvent(event);
}

export function onLoomCanvasEvent<K extends LoomCanvasEventName>(
  name: K,
  handler: (detail: LoomCanvasEventMap[K], event: CustomEvent<LoomCanvasEventMap[K]>) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener: EventListener = (rawEvent) => {
    const customEvent = rawEvent as CustomEvent<LoomCanvasEventMap[K]>;
    handler(customEvent.detail, customEvent);
  };
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}

export const loomCanvasBus = {
  emit: emitLoomCanvasEvent,
  on: onLoomCanvasEvent,
} as const;

export interface LoomBrowserSyncPayload {
  sessionId: string;
  nodeId?: string;
  url: string;
  title?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  frameDataUrl?: string;
  source: "card" | "detail";
  updatedAt: number;
}

function getBrowserSyncStore(): Record<string, LoomBrowserSyncPayload> | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    __loomBrowserSyncCache?: Record<string, LoomBrowserSyncPayload>;
  };
  if (!w.__loomBrowserSyncCache) w.__loomBrowserSyncCache = {};
  return w.__loomBrowserSyncCache;
}

export function getLoomBrowserSyncEntry(sessionId: string): LoomBrowserSyncPayload | undefined {
  return getBrowserSyncStore()?.[sessionId];
}

export function setLoomBrowserSyncEntry(payload: LoomBrowserSyncPayload): void {
  const store = getBrowserSyncStore();
  if (store) {
    store[payload.sessionId] = payload;
  }
  emitLoomCanvasEvent("loom:browser-sync", payload as unknown as Record<string, unknown>);
}
