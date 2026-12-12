import { queryClient } from "../query/query";

/**
 * Single source of truth for all Loom-owned React Query keys.
 * Every consumer and mutation invalidation goes through these keys so creating, editing,
 * or deleting a resource in one view immediately refreshes `@` mentions and dependent panels.
 */
export const LOOM_QUERY_KEYS = {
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
  canvasState: (agentId: string, projectId = "active") =>
    ["loom-canvas-state", agentId, projectId] as const,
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
  personalAssets: [LOOM_QUERY_KEYS.personalAssetsMentions],
  workflows: [LOOM_QUERY_KEYS.workflowsMentions],
  designSystems: [LOOM_QUERY_KEYS.designSystemsMentions],
  mediaCatalog: [LOOM_QUERY_KEYS.workspaceMediaCatalog],
  notificationChannels: [LOOM_QUERY_KEYS.notificationChannels],
  botSkills: [LOOM_QUERY_KEYS.botSkills],
  appClis: [LOOM_QUERY_KEYS.appClis],
  figmaToken: [LOOM_QUERY_KEYS.figmaToken],
  curatedApps: [LOOM_QUERY_KEYS.curatedAppsCatalog],
  botHabits: [LOOM_QUERY_KEYS.botHabitsRoot],
  scheduleExtras: [LOOM_QUERY_KEYS.scheduleExtrasRoot],
};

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
