import { isExecutableBrowserCliId, listConnectedAppCliIds } from "@designpod/studio-engine/app-cli-manager";
import {
  findCuratedApp,
  getActiveCuratedAppCatalog,
  matchCuratedAppsByMentions,
  matchCuratedAppsByUrls,
  normalizeCuratedEndpoint,
} from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import { availableInSpace } from "@designpod/db";
import { bestEffort } from "@designpod/logging";
import type { ConnectedCuratedAppsState } from "../../tools/tool-search/curated-app-source.js";
import { isCuratedAppConnected } from "../../tools/tool-search/curated-app-source.js";

/**
 * Loads connected MCP endpoints/slugs and local CLI IDs for the current bot and space.
 */
export async function loadConnectedCuratedApps(
  prisma: PrismaClient | undefined,
  run: { spaceId: string; userId: string; botId: string },
  dataDir: string | undefined,
): Promise<ConnectedCuratedAppsState> {
  const mcpEndpoints = new Set<string>();
  const mcpSlugs = new Set<string>();
  const cliIds = new Set<string>(listConnectedAppCliIds(dataDir));

  if (prisma?.mcpServer?.findMany) {
    const rows = await bestEffort(
      "load space mcp servers for curated app check",
      prisma.mcpServer.findMany({
        where: { ...availableInSpace(run), enabled: true },
        select: {
          slug: true,
          endpoint: true,
          secretId: true,
          healthStatus: true,
          allBots: true,
          assignments: {
            where: { botId: run.botId },
            select: { id: true },
          },
        },
      }),
    );

    if (rows) {
      for (const row of rows) {
        const assigned = row.allBots || (row.assignments?.length ?? 0) > 0;
        if (!assigned) continue;
        const normalizedEndpoint = normalizeCuratedEndpoint(row.endpoint);
        const curated =
          findCuratedApp(row.slug) ??
          getActiveCuratedAppCatalog().find(
            (entry) =>
              entry.endpoint && normalizeCuratedEndpoint(entry.endpoint) === normalizedEndpoint,
          );
        const requiresCredential =
          curated?.connectMode === "remote_mcp_oauth" ||
          curated?.connectMode === "remote_mcp_token" ||
          curated?.connectMode === "local_cli";
        const usable = requiresCredential
          ? Boolean(row.secretId) || row.healthStatus === "ok"
          : row.healthStatus !== "error";
        if (!usable) continue;

        if (normalizedEndpoint) mcpEndpoints.add(normalizedEndpoint);
        mcpSlugs.add(row.slug.toLowerCase());
        if (curated) mcpSlugs.add(curated.id.toLowerCase());
      }
    }
  }

  return { mcpEndpoints, mcpSlugs, cliIds };
}

/**
 * Emits a per-turn hint when the user's message includes URLs OR explicit brand mentions belonging
 * to catalog apps that are not yet connected, so the model pops `connect_app` inline right away.
 */
export function buildUnconnectedAppHint(
  promptText: string,
  connected: ConnectedCuratedAppsState,
): string | undefined {
  const urlMatches = matchCuratedAppsByUrls(promptText);
  const mentionMatches = matchCuratedAppsByMentions(promptText);
  const urlMatchIds = new Set(urlMatches.map((entry) => entry.id));

  const seen = new Set<string>();
  const merged = [...urlMatches, ...mentionMatches].filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return !isCuratedAppConnected(entry, connected);
  });
  if (merged.length === 0) return undefined;

  const summary = merged.map((entry) => `${entry.name} (app="${entry.id}")`).join(", ");
  const first = merged[0]!;
  const hasUrl = merged.some((entry) => urlMatchIds.has(entry.id));

  if (hasUrl) {
    return [
      "<unconnected_app_hint>",
      `The user shared link(s) for curated catalog app(s) not yet connected: ${summary}.`,
      `Call connect_app with app="${first.id}" right away so the user can install or sign in directly in chat, then wait for them to finish instead of scraping the link with web_fetch.`,
      "</unconnected_app_hint>",
    ].join("\n");
  }

  return [
    "<unconnected_app_hint>",
    `The user asked about or mentioned curated catalog app(s) supported by DesignPod that are NOT yet connected in this workspace: ${summary}.`,
    `Confirm support briefly AND call connect_app with app="${first.id}" right now in this same turn so an interactive setup/connection card appears inline in chat for the user to configure immediately (do not only tell them in text that it is unconnected).`,
    "</unconnected_app_hint>",
  ].join("\n");
}

function cliStarterRecipes(cliAppId: string): string {
  if (cliAppId === "feishu") {
    return [
      'inspect URL: args=["drive","+inspect","--url","<feishu-url>"]',
      'read doc: args=["docs","+fetch","--doc","<url-or-token>","--doc-format","markdown"]',
      'search docs: args=["drive","+search","--query","<keyword>","--page-size","10"]',
      'list/search chats: args=["im","+chat-list"] or args=["im","+messages-search","--query","<keyword>"]',
    ].join("; ");
  }
  if (cliAppId === "dingtalk") {
    return 'discover & read: args=["--help"] then read-only dws doc/chat subcommands';
  }
  return 'discover & read: args=["--help"] then read-only gws drive/docs/sheets/slides/gmail/calendar subcommands';
}

/**
 * Emits a per-turn hint when the user's message links or names a connected local app CLI
 * (Feishu / DingTalk / Google Workspace), guiding the model to invoke `loom_app_cli` directly.
 */
export function buildConnectedAppCliHint(
  promptText: string,
  connected: ConnectedCuratedAppsState,
): string | undefined {
  const seen = new Set<string>();
  const matched = [
    ...matchCuratedAppsByUrls(promptText),
    ...matchCuratedAppsByMentions(promptText),
  ].filter((entry) => {
    if (entry.connectMode !== "local_cli" || !entry.cliAppId) return false;
    if (!isExecutableBrowserCliId(entry.cliAppId)) return false;
    if (seen.has(entry.cliAppId)) return false;
    seen.add(entry.cliAppId);
    return isCuratedAppConnected(entry, connected);
  });
  if (matched.length === 0) return undefined;

  const lines = matched.map(
    (entry) =>
      `- ${entry.name} (app="${entry.cliAppId}"): call use_tool(name="loom_app_cli", arguments={ app: "${entry.cliAppId}", args: [...] }); ${cliStarterRecipes(entry.cliAppId!)}`,
  );

  return [
    "<connected_app_cli_hint>",
    "The workspace ALREADY has these local app CLI(s) authenticated on the host:",
    ...lines,
    "Call loom_app_cli directly instead of using web_fetch on private app URLs. For any write or outbound send command, preview first (for example --dry-run) and ask the user for explicit confirmation before passing confirm_write: true.",
    "</connected_app_cli_hint>",
  ].join("\n");
}
