import type { SpaceChangeKind } from "@designpod/contracts";
import { CAPABILITY_READ_PATHS } from "@designpod/contracts";
import { refreshQueriesAfterSignal } from "@designpod/core";
import type { QueryFilters } from "@tanstack/react-query";
import { queryClient } from "./query";
import type { RpcClient } from "./rpc";

type ReadChangeKind = Exclude<SpaceChangeKind, "computerUpdates">;
/** A procedure as its query key ends, typed so a renamed procedure fails to compile here. */
type Procedure = {
  [Router in keyof RpcClient & string]: readonly [Router, keyof RpcClient[Router] & string];
}[keyof RpcClient & string];

const READS: Record<ReadChangeKind, readonly Procedure[]> = {
  deploymentModel: [],
  capabilities: [],
  integrations: [
    ["connections", "catalog"],
    ["connections", "list"],
    ["connections", "tools"],
  ],
  preferences: [
    ["mcpClients", "list"],
    ["approvalRules", "list"],
    ["approvalRules", "effective"],
    ["autoReview", "get"],
    ["spaceSettings", "overrides"],
  ],
  runs: [
    ["runs", "list"],
    ["routines", "history"],
    ["usage", "breakdown"],
  ],
  routines: [["routines", "list"]],
  nativeCalendar: [],
  meetingCalendar: [["meetingCalendar", "upcoming"]],
  meetings: [
    ["meetings", "list"],
    ["meetings", "transcript"],
  ],
  artifacts: [["artifacts", "listSpace"]],
  pages: [
    ["pages", "get"],
    ["pages", "list"],
    ["pageReviews", "get"],
    ["pageReviews", "list"],
    ["pageReviews", "grants"],
    ["pageReviews", "comments"],
    ["pageReviews", "draft"],
  ],
  loomProjects: [],
  loomWorkflows: [],
  personalAssets: [],
  composerQueue: [],
};

const loomProjectListeners = new Set<() => void>();
const loomWorkflowListeners = new Set<() => void>();
const personalAssetsListeners = new Set<() => void>();
const composerQueueListeners = new Set<() => void>();

/** Subscribes active Canvas views to remote project list changes pushed over `notifications.subscribe`. */
export function subscribeLoomProjectsChanged(listener: () => void): () => void {
  loomProjectListeners.add(listener);
  return () => {
    loomProjectListeners.delete(listener);
  };
}

/** Subscribes active Workflow & Canvas views to remote workflow/run changes pushed over `notifications.subscribe`. */
export function subscribeLoomWorkflowsChanged(listener: () => void): () => void {
  loomWorkflowListeners.add(listener);
  return () => {
    loomWorkflowListeners.delete(listener);
  };
}

/** Subscribes active Library views to personal asset and analysis changes pushed over `notifications.subscribe`. */
export function subscribePersonalAssetsChanged(listener: () => void): () => void {
  personalAssetsListeners.add(listener);
  return () => {
    personalAssetsListeners.delete(listener);
  };
}

/** Subscribes open chat composers to remote shared queue changes pushed over `notifications.subscribe`. */
export function subscribeComposerQueueChanged(listener: () => void): () => void {
  composerQueueListeners.add(listener);
  return () => {
    composerQueueListeners.delete(listener);
  };
}

export const isReadChangeKind = (kind: string): kind is ReadChangeKind =>
  Object.hasOwn(READS, kind);

/** Reads again what the server says may have changed; only screens showing it refetch. */
export function spaceChanged(kind: ReadChangeKind, client = queryClient): Promise<void> {
  if (kind === "loomProjects") {
    for (const listener of loomProjectListeners) listener();
    return Promise.resolve();
  }
  if (kind === "loomWorkflows") {
    for (const listener of loomWorkflowListeners) listener();
    return Promise.resolve();
  }
  if (kind === "personalAssets") {
    for (const listener of personalAssetsListeners) listener();
    return Promise.resolve();
  }
  if (kind === "composerQueue") {
    for (const listener of composerQueueListeners) listener();
    return Promise.resolve();
  }
  const procedures = READS[kind].map((procedure) => procedure.join("."));
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path] }) => {
      if (!Array.isArray(path)) return false;
      if (kind === "deploymentModel") return path[2] === "me" || path[2] === "models";
      if (
        kind === "preferences" &&
        (path[2] === "me" ||
          path.slice(-3).join(".") === "models.organizationConnections.available")
      )
        return true;
      if (kind === "capabilities") {
        return CAPABILITY_READ_PATHS.some(
          (procedure) => path.slice(-procedure.split("/").length).join("/") === procedure,
        );
      }
      return procedures.includes(path.slice(-2).join("."));
    },
  };
  return refreshQueriesAfterSignal(client, filters);
}
