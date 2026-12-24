import { queryClient } from "../query/query";

/**
 * Single source of truth for all Loom-owned React Query keys.
 * Every consumer and mutation invalidation goes through these keys so creating, editing,
 * or deleting a resource in one view immediately refreshes `@` mentions and dependent panels.
 */
export const DESIGNPOD_QUERY_KEYS = {
  personalAssetsMentions: ["loom-personal-assets-mentions"] as const,
  workflowsMentions: ["loom-workflows-mentions"] as const,
  designSystemsMentions: ["loom-design-systems-mentions"] as const,
  workspaceMediaCatalog: ["loom-workspace-media-catalog"] as const,
  notificationChannels: ["loom-notification-channels"] as const,
  botSkills: ["loom", "bot-skills"] as const,
  appClis: ["loom", "app-clis"] as const,
  figmaToken: ["loom", "figma", "token-status"] as const,
  curatedAppsCatalog: ["loom", "curated-apps", "catalog"] as const,
  botHabitsRoot: ["loom", "bot-habits"] as const,
  botHabits: (botId: string) => ["loom", "bot-habits", botId] as const,
  agentFiles: (botId: string) => ["loom", "agent-files", botId] as const,
  canvasState: (agentId: string, projectId = "active", spaceId?: string | null) =>
    ["loom-canvas-state", agentId, projectId, spaceId ?? ""] as const,
  canvasStateForAgent: (agentId: string) => ["loom-canvas-state", agentId] as const,
  scheduleRoutines: ["loom-schedule-routines"] as const,
  scheduleExtrasRoot: ["loom-schedule-extras"] as const,
} as const;

export type LoomCacheDomain =
  | "personalAssets"
  | "workflows"
  | "designSystems"
  | "mediaCatalog"
  | "notificationChannels"
  | "botSkills"
  | "appClis"
  | "figmaToken"
  | "curatedApps"
  | "botHabits"
  | "scheduleExtras";

const DOMAIN_QUERY_KEYS: Record<LoomCacheDomain, readonly (readonly unknown[])[]> = {
  personalAssets: [DESIGNPOD_QUERY_KEYS.personalAssetsMentions],
  workflows: [DESIGNPOD_QUERY_KEYS.workflowsMentions],
  designSystems: [DESIGNPOD_QUERY_KEYS.designSystemsMentions],
  mediaCatalog: [DESIGNPOD_QUERY_KEYS.workspaceMediaCatalog],
  notificationChannels: [DESIGNPOD_QUERY_KEYS.notificationChannels],
  botSkills: [DESIGNPOD_QUERY_KEYS.botSkills],
  appClis: [DESIGNPOD_QUERY_KEYS.appClis],
  figmaToken: [DESIGNPOD_QUERY_KEYS.figmaToken],
  curatedApps: [DESIGNPOD_QUERY_KEYS.curatedAppsCatalog],
  botHabits: [DESIGNPOD_QUERY_KEYS.botHabitsRoot],
  scheduleExtras: [DESIGNPOD_QUERY_KEYS.scheduleExtrasRoot],
};

/**
 * Synchronizes an authoritative canvas state snapshot (fetched or patched by the canvas workbench)
 * into the shared React Query cache used by inline chat card previews and composer `@` mentions.
 * Never overwrites a newer revision or writes null/malformed payloads into cache.
 */
export function syncCanvasStateCache(
  agentId: string,
  projectId: string | undefined,
  snapshot: { revision?: number; state?: unknown } | null | undefined,
  spaceId?: string | null,
): void {
  if (
    !agentId ||
    !snapshot?.state ||
    typeof snapshot.state !== "object" ||
    Array.isArray(snapshot.state)
  ) {
    return;
  }
  const normalizedSnapshot = {
    revision: typeof snapshot.revision === "number" ? snapshot.revision : 0,
    state: snapshot.state as Record<string, unknown>,
  };
  const key = DESIGNPOD_QUERY_KEYS.canvasState(agentId, projectId ?? "active", spaceId);
  try {
    queryClient.setQueryData<{ revision: number; state: Record<string, unknown> }>(
      key,
      (current) => {
        if (
          current?.state &&
          typeof current.state === "object" &&
          !Array.isArray(current.state) &&
          typeof current.revision === "number" &&
          current.revision > normalizedSnapshot.revision
        ) {
          return current;
        }
        return normalizedSnapshot;
      },
    );
  } catch {
    // Ignore cache sync errors in isolated test harnesses without a live query cache.
  }
}

/**
 * Invalidates all cached queries belonging to one or more Loom domains.
 * Safe to invoke from API client helpers in both browser and unit-test environments.
 */
export function invalidateLoomCache(...domains: LoomCacheDomain[]): void {
  for (const domain of domains) {
    const keys = DOMAIN_QUERY_KEYS[domain];
    if (!keys) continue;
    for (const queryKey of keys) {
      try {
        void queryClient.invalidateQueries({ queryKey });
      } catch {
        // Ignore invalidation errors in isolated test harnesses without a live query cache.
      }
    }
  }
}
