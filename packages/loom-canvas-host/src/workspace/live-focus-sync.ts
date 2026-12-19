import type {
  LoomCanvasFileStatResult,
  LoomCanvasReadTextResult,
} from "@designpod/canvas-contracts/ipc";

export interface LiveFocusPatch {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId?: string | undefined;
  projectTitle?: string | undefined;
  activeView?: "canvas" | "file" | "none" | undefined;
  selectedNodeIds?: readonly string[] | undefined;
  activeFilePath?: string | undefined;
  activeFileKind?:
    | "document"
    | "reasoning"
    | "webpage"
    | "presentation"
    | "video"
    | "other"
    | undefined;
  activeSlideIndex?: number | undefined;
  activeSlideCount?: number | undefined;
  activeSlideTitle?: string | undefined;
  activeElementLabel?: string | undefined;
}

export interface LoomWorkspaceFileSyncPort {
  writeFile(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    text: string;
  }): Promise<unknown>;
  writeBase64File?:
    | ((input: {
        agentId: string;
        serverId?: string | undefined;
        path: string;
        base64: string;
      }) => Promise<unknown>)
    | undefined;
  statFile(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
  }): Promise<LoomCanvasFileStatResult>;
  readTextFile(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
  }): Promise<LoomCanvasReadTextResult>;
}

export interface ExternalFileWatcherOptions {
  agentId: () => string;
  serverId?: (() => string | undefined) | undefined;
  filePath: () => string;
  isLocallyBusy: () => boolean;
  getLastSelfWriteAt: () => number;
  getCurrentContent: () => string;
  onExternalContent: (nextContent: string) => void;
  isPaused?: (() => boolean) | undefined;
  intervalMs?: number | undefined;
}

interface StoredLiveFocusState {
  projectId?: string;
  projectTitle?: string;
  activeView?: "canvas" | "file" | "none";
  selectedNodeIds?: string[];
  activeFilePath?: string;
  activeFileKind?: "document" | "reasoning" | "webpage" | "presentation" | "video" | "other";
  activeSlideIndex?: number;
  activeSlideCount?: number;
  activeSlideTitle?: string;
  activeElementLabel?: string;
}

const stateByAgent = new Map<string, StoredLiveFocusState>();
const timersByAgent = new Map<string, ReturnType<typeof setTimeout>>();

export function publishLoomLiveFocusWith(
  port: Pick<LoomWorkspaceFileSyncPort, "writeFile">,
  patch: LiveFocusPatch,
): void {
  const { agentId, serverId, readOnly } = patch;
  if (!agentId || readOnly) return;
  const scopeKey = `${serverId ?? "local"}:${agentId}`;
  const current = stateByAgent.get(scopeKey) ?? {};
  const next: StoredLiveFocusState = { ...current };

  if (patch.projectId !== undefined) next.projectId = patch.projectId;
  if (patch.projectTitle !== undefined) next.projectTitle = patch.projectTitle;
  if (patch.activeView !== undefined) next.activeView = patch.activeView;
  if (patch.selectedNodeIds !== undefined) next.selectedNodeIds = [...patch.selectedNodeIds];
  if (patch.activeFilePath !== undefined) next.activeFilePath = patch.activeFilePath;
  if (patch.activeFileKind !== undefined) next.activeFileKind = patch.activeFileKind;
  if (patch.activeSlideIndex !== undefined) next.activeSlideIndex = patch.activeSlideIndex;
  if (patch.activeSlideCount !== undefined) next.activeSlideCount = patch.activeSlideCount;
  if (patch.activeSlideTitle !== undefined) next.activeSlideTitle = patch.activeSlideTitle;
  if (patch.activeElementLabel !== undefined) next.activeElementLabel = patch.activeElementLabel;

  if (patch.activeView === "canvas") {
    delete next.activeFilePath;
    delete next.activeFileKind;
    delete next.activeSlideIndex;
    delete next.activeSlideCount;
    delete next.activeSlideTitle;
    delete next.activeElementLabel;
  } else if (patch.activeView === "none") {
    delete next.projectId;
    delete next.projectTitle;
    delete next.selectedNodeIds;
    delete next.activeFilePath;
    delete next.activeFileKind;
    delete next.activeSlideIndex;
    delete next.activeSlideCount;
    delete next.activeSlideTitle;
    delete next.activeElementLabel;
  }

  stateByAgent.set(scopeKey, next);

  const existingTimer = timersByAgent.get(scopeKey);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    timersByAgent.delete(scopeKey);
    const snapshot = stateByAgent.get(scopeKey);
    if (!snapshot) return;
    const payload = JSON.stringify({ ...snapshot, updatedAt: Date.now() }, null, 2);
    void port
      .writeFile({
        agentId,
        ...(serverId !== undefined ? { serverId } : {}),
        path: ".loom/live-focus.json",
        text: `${payload}\n`,
      })
      .catch(() => undefined);
  }, 150);
  timersByAgent.set(scopeKey, timer);
}

/**
 * Watches a workspace file for external updates (e.g. written by the Agent in chat)
 * and calls `onExternalContent` without clobbering unsaved local edits.
 */
export function startExternalFileWatcherWith(
  port: Pick<LoomWorkspaceFileSyncPort, "statFile" | "readTextFile">,
  options: ExternalFileWatcherOptions,
): () => void {
  let disposed = false;
  let lastSeenMtime = 0;
  let baselineCaptured = false;
  let trackedKey = "";
  let inFlight = false;

  const tick = async () => {
    if (disposed || inFlight || options.isLocallyBusy() || options.isPaused?.()) return;
    const agentId = options.agentId();
    const serverId = options.serverId?.();
    const path = options.filePath();
    if (!agentId || !path) return;
    const key = `${serverId ?? "local"}::${agentId}::${path}`;
    if (key !== trackedKey) {
      trackedKey = key;
      lastSeenMtime = 0;
      baselineCaptured = false;
    }
    inFlight = true;
    try {
      const stat = await port.statFile({
        agentId,
        path,
        ...(serverId !== undefined ? { serverId } : {}),
      });
      if (disposed) return;
      if (!stat.exists) {
        baselineCaptured = true;
        return;
      }
      if (!baselineCaptured) {
        baselineCaptured = true;
        lastSeenMtime = stat.mtimeMs;
        return;
      }
      if (stat.mtimeMs <= lastSeenMtime + 20) return;
      if (Date.now() - options.getLastSelfWriteAt() < 1200) {
        lastSeenMtime = stat.mtimeMs;
        return;
      }
      lastSeenMtime = stat.mtimeMs;
      const read = await port.readTextFile({
        agentId,
        path,
        ...(serverId !== undefined ? { serverId } : {}),
      });
      if (disposed || options.isLocallyBusy()) return;
      if (read.content !== options.getCurrentContent()) {
        options.onExternalContent(read.content);
      }
    } catch {
      // Transient read/stat errors are safe to skip.
    } finally {
      inFlight = false;
    }
  };

  void tick();
  const handle = setInterval(() => {
    void tick();
  }, options.intervalMs ?? 1500);

  return () => {
    disposed = true;
    clearInterval(handle);
  };
}
