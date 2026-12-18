import { isExecutableBrowserCliId, listConnectedAppCliIds } from "@designpod/studio-engine/app-cli-manager";
import {
  findCuratedApp,
  getActiveCuratedAppCatalog,
  isPublicMarketingAppUrl,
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
 * Emits a neutral per-turn capability note when the user's OWN message includes private workspace
 * deep links or brand mentions belonging to unconnected catalog apps. Never coerces `connect_app`
 * for public website design references or casual mentions.
 */
function stripPublicMarketingUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"'`)\]}]+/gi, (raw) => {
    try {
      return isPublicMarketingAppUrl(new URL(raw)) ? " " : raw;
    } catch {
      return raw;
    }
  });
}

export function buildUnconnectedAppHint(
  userPromptText: string,
  connected: ConnectedCuratedAppsState,
): string | undefined {
  const urlMatches = matchCuratedAppsByUrls(userPromptText, undefined, { deepLinksOnly: true });
  const mentionMatches = matchCuratedAppsByMentions(stripPublicMarketingUrls(userPromptText));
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
      `The user shared private workspace link(s) for supported app(s) not yet connected: ${summary}.`,
      `If the task requires reading or modifying data inside that workspace, call connect_app with app="${first.id}" instead of scraping it with web_fetch. Do NOT call connect_app if the user only wants to inspect a public webpage design.`,
      "</unconnected_app_hint>",
    ].join("\n");
  }

  return [
    "<unconnected_app_hint>",
    `DesignPod supports these catalog app(s) (currently unconnected in this workspace): ${summary}.`,
    `Call connect_app with app="${first.id}" ONLY when the user explicitly asks to connect/set it up, asks whether DesignPod supports connecting it, or asks you to read/write their private data, issues, or documents inside it.`,
    `Do NOT call connect_app when the user is merely referencing that brand/website for visual design inspiration, extracting/editing a DESIGN.md, or discussing the product generally.`,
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
