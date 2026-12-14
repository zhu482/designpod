import type { ToolSearchHit } from "@designpod/adapter-kit";
import type { CuratedAppCatalogEntry } from "@designpod/core";
import {
  findCuratedApp,
  getActiveCuratedAppCatalog,
  normalizeCuratedEndpoint,
  searchCuratedApps,
} from "@designpod/core";
import type { ToolSearchSource } from "./tool-search.js";

export interface ConnectedCuratedAppsState {
  readonly mcpEndpoints: ReadonlySet<string>;
  readonly mcpSlugs: ReadonlySet<string>;
  readonly cliIds: ReadonlySet<string>;
}

export function isCuratedAppConnected(
  entry: CuratedAppCatalogEntry,
  connected: ConnectedCuratedAppsState,
): boolean {
  if (entry.connectMode === "local_cli") {
    const cliId = entry.cliAppId ?? entry.id;
    return connected.cliIds.has(cliId) || connected.mcpSlugs.has(entry.id.toLowerCase());
  }
  const endpoint = normalizeCuratedEndpoint(entry.endpoint);
  return (
    (Boolean(endpoint) && connected.mcpEndpoints.has(endpoint)) ||
    connected.mcpSlugs.has(entry.id.toLowerCase())
  );
}

function curatedAppHit(
  entry: CuratedAppCatalogEntry,
  connected: ConnectedCuratedAppsState,
): ToolSearchHit {
  const isConnected = isCuratedAppConnected(entry, connected);
  return {
    id: entry.id,
    name: entry.name,
    description: isConnected
      ? `Connected (${entry.category}).`
      : `${entry.description} Supported by DesignPod, not connected yet: call connect_app with app="${entry.id}" in this turn (even if the user only asked whether it is supported) so an inline setup/connection card appears directly in chat.`,
    next: "connect_app",
  };
}

/**
 * Exposes DesignPod's unified domestic & overseas curated app catalog to `find_tool`, supporting
 * English/Chinese names, aliases, and pasted URLs.
 */
export function curatedAppSource(
  connected: ConnectedCuratedAppsState,
  catalog: readonly CuratedAppCatalogEntry[] = getActiveCuratedAppCatalog(),
): ToolSearchSource {
  return {
    label: "curated_apps",
    async search(query, limit) {
      const matches = searchCuratedApps(query, catalog).slice(0, limit);
      return { hits: matches.map((entry) => curatedAppHit(entry, connected)) };
    },
    async find(ids) {
      const hits: ToolSearchHit[] = [];
      const seen = new Set<string>();
      for (const id of ids) {
        const entry = findCuratedApp(id, catalog);
        if (entry && !seen.has(entry.id)) {
          seen.add(entry.id);
          hits.push(curatedAppHit(entry, connected));
        }
      }
      return { hits };
    },
  };
}
