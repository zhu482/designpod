import type { Actor } from "@opendesignbot/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  ensurePreinstalledFigmaMcp,
  PREINSTALLED_FIGMA_MCP_ENDPOINT,
} from "./figma-mcp-preinstall.js";
import { MCP_OAUTH_PENDING_MESSAGE } from "./mcp-servers.js";

const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@odb.test",
  isDeploymentOwner: false,
};

describe("ensurePreinstalledFigmaMcp", () => {
  it("creates the pre-installed Figma remote MCP server when missing", async () => {
    const create = vi.fn(async () => ({
      id: "mcp-figma-1",
      endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
    }));
    const prisma = {
      mcpServer: {
        findMany: vi.fn(async () => []),
        create,
      },
    };

    const result = await ensurePreinstalledFigmaMcp(prisma as never, actor);
    expect(result).toEqual({
      created: true,
      serverId: "mcp-figma-1",
      endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        spaceId: "space-1",
        userId: "user-1",
        allSpaces: true,
        allBots: true,
        slug: "figma",
        name: "Figma",
        transport: "streamable_http",
        endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
        enabled: true,
        healthStatus: "unknown",
        healthMessage: MCP_OAUTH_PENDING_MESSAGE,
      }),
      select: { id: true, endpoint: true },
    });
  });

  it.each([
    { id: "srv-1", slug: "figma", name: "Figma", endpoint: "https://mcp.figma.com/mcp", command: null },
    {
      id: "srv-2",
      slug: "figma-context",
      name: "Framelink Figma Context",
      endpoint: null,
      command: "npx",
    },
    {
      id: "srv-3",
      slug: "local-figma",
      name: "Desktop",
      endpoint: "http://127.0.0.1:3845/mcp",
      command: null,
    },
  ])("skips creation when an existing Figma MCP server is present ($slug)", async (existing) => {
    const create = vi.fn();
    const prisma = {
      mcpServer: {
        findMany: vi.fn(async () => [existing]),
        create,
      },
    };

    const result = await ensurePreinstalledFigmaMcp(prisma as never, actor);
    expect(result).toEqual({
      created: false,
      serverId: existing.id,
      endpoint: existing.endpoint ?? PREINSTALLED_FIGMA_MCP_ENDPOINT,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("handles unique-constraint races idempotently", async () => {
    const uniqueErr = Object.assign(new Error("Unique violation"), { code: "P2002" });
    const prisma = {
      mcpServer: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: "mcp-figma-existing",
              slug: "figma",
              name: "Figma",
              endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
              command: null,
            },
          ]),
        create: vi.fn(async () => {
          throw uniqueErr;
        }),
      },
    };

    const result = await ensurePreinstalledFigmaMcp(prisma as never, actor);
    expect(result).toEqual({
      created: false,
      serverId: "mcp-figma-existing",
      endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
    });
  });
});
