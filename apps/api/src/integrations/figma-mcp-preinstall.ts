import type { Actor } from "@opendesignbot/contracts";
import type { PrismaClient } from "@opendesignbot/db";
import { isUniqueViolation, personalOrOrganizationItemIn } from "@opendesignbot/db";
import { type LoomLocale, pickLoomText } from "@loom/engine";
import { MCP_OAUTH_PENDING_MESSAGE } from "./mcp-servers.js";

export const PREINSTALLED_FIGMA_MCP_SLUG = "figma";
export const PREINSTALLED_FIGMA_MCP_NAME = "Figma";
export const PREINSTALLED_FIGMA_MCP_ENDPOINT = "https://mcp.figma.com/mcp";
export const PREINSTALLED_FIGMA_MCP_DESCRIPTION =
  "Figma 官方远程 MCP 服务（读取画板图层、设计 Token 与组件变量；授权 Figma 账号后即可在对话与导入中直连）";
export const PREINSTALLED_FIGMA_MCP_DESCRIPTION_EN =
  "Official remote Figma MCP service (read frame layers, design tokens, and component variables; authorize your Figma account to connect directly in chat and import)";

const FIGMA_SERVER_NEEDLES = [
  "mcp.figma.com",
  "127.0.0.1:3845",
  "figma-desktop",
  "figma-context",
  "figma-developer-mcp",
  "figma-console",
] as const;

export function isFigmaMcpServer(row: {
  slug?: string | null;
  name?: string | null;
  endpoint?: string | null;
  command?: string | null;
}): boolean {
  const haystack = `${row.slug ?? ""} ${row.name ?? ""} ${row.endpoint ?? ""} ${row.command ?? ""}`.toLowerCase();
  if (FIGMA_SERVER_NEEDLES.some((needle) => haystack.includes(needle))) return true;
  const normalizedSlug = (row.slug ?? "").trim().toLowerCase();
  const normalizedName = (row.name ?? "").trim().toLowerCase();
  return normalizedSlug.includes("figma") || normalizedName.includes("figma");
}

export async function ensurePreinstalledFigmaMcp(
  prisma: PrismaClient | undefined,
  actor: Actor,
  locale?: LoomLocale,
): Promise<{ created: boolean; serverId: string | null; endpoint: string }> {
  if (!prisma?.mcpServer?.findMany || !prisma?.mcpServer?.create) {
    return { created: false, serverId: null, endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT };
  }
  const existingRows = await prisma.mcpServer.findMany({
    where: personalOrOrganizationItemIn(actor),
    select: { id: true, slug: true, name: true, endpoint: true, command: true },
  });
  const existing = existingRows.find((row) => isFigmaMcpServer(row));
  if (existing) {
    return {
      created: false,
      serverId: existing.id,
      endpoint: existing.endpoint ?? PREINSTALLED_FIGMA_MCP_ENDPOINT,
    };
  }
  try {
    const created = await prisma.mcpServer.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        allSpaces: true,
        allBots: true,
        slug: PREINSTALLED_FIGMA_MCP_SLUG,
        name: PREINSTALLED_FIGMA_MCP_NAME,
        description: pickLoomText(
          locale,
          PREINSTALLED_FIGMA_MCP_DESCRIPTION,
          PREINSTALLED_FIGMA_MCP_DESCRIPTION_EN,
        ),
        transport: "streamable_http",
        endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
        env: {},
        files: {},
        headers: {},
        enabled: true,
        verbatimResults: false,
        healthStatus: "unknown",
        healthMessage: MCP_OAUTH_PENDING_MESSAGE,
      },
      select: { id: true, endpoint: true },
    });
    return {
      created: true,
      serverId: created.id,
      endpoint: created.endpoint ?? PREINSTALLED_FIGMA_MCP_ENDPOINT,
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      const retryRows = await prisma.mcpServer.findMany({
        where: personalOrOrganizationItemIn(actor),
        select: { id: true, slug: true, name: true, endpoint: true, command: true },
      });
      const found = retryRows.find((row) => isFigmaMcpServer(row));
      return {
        created: false,
        serverId: found?.id ?? null,
        endpoint: found?.endpoint ?? PREINSTALLED_FIGMA_MCP_ENDPOINT,
      };
    }
    throw error;
  }
}
