import { API_KEY_PREFIX } from "@designpod/auth";
import type { McpOAuthAccess } from "@designpod/auth/mcp-oauth";
import {
  BOT_MCP_ISSUER_METADATA_PATH,
  BOT_MCP_PATH,
  BOT_MCP_RESOURCE_METADATA_PATH,
} from "@designpod/contracts";
import { runAsSystem } from "@designpod/db";
import { getLogger } from "@designpod/logging";
import type { LoomLocale } from "@designpod/studio-engine";
import { resolveRequestLocale } from "@designpod/studio-engine";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Hono } from "hono";
import { withAuthLibraryFailures } from "../auth/auth-library-failures.js";
import { requestBodyLimit } from "../http/request-body-limit.js";
import type { MountedLoomHandles } from "../loom/loom-routes.js";
import type { BotAccess, BotCaller } from "./bot-access.js";
import { presentedApiKey, publicApiFailure } from "./bot-access.js";
import {
  handleCanvasReadTool,
  handleCanvasWriteTool,
  handleWorkspaceTool,
} from "./mcp/mcp-canvas-handlers.js";
import {
  handleDesignSystemTool,
  handleInspirationTool,
  handleLibraryTool,
} from "./mcp/mcp-design-handlers.js";
import type { McpToolResult } from "./mcp/mcp-helpers.js";
import { answerMcp } from "./mcp/mcp-helpers.js";
import { registerDesignPodResourcesAndPrompts } from "./mcp/mcp-resources-prompts.js";
import type { DesignPodMcpRuntime } from "./mcp/mcp-runtime.js";
import { createFallbackMcpRuntime, createMcpRuntimeFromHandles } from "./mcp/mcp-runtime.js";
import {
  handleDelegateTaskTool,
  handleGetTaskTool,
  handleMediaTool,
  handleReplyTaskTool,
  handleWorkflowReadTool,
  handleWorkflowRunTool,
} from "./mcp/mcp-studio-handlers.js";
import type { DesignPodMcpToolName } from "./mcp/mcp-tools.tool-definition.js";
import { DESIGNPOD_MCP_TOOLS, READONLY_MCP_TOOL_NAMES } from "./mcp/mcp-tools.tool-definition.js";

const MAX_MCP_BODY_BYTES = 1024 * 1024;

export function mountMcpOAuthMetadata(app: Hono, handler?: (req: Request) => Promise<Response>) {
  for (const path of [
    BOT_MCP_ISSUER_METADATA_PATH,
    BOT_MCP_RESOURCE_METADATA_PATH,
    `${BOT_MCP_RESOURCE_METADATA_PATH}${BOT_MCP_PATH}`,
  ]) {
    app.get(path, (c) =>
      handler
        ? runAsSystem("MCP authorization discovery", () =>
            withAuthLibraryFailures(() => handler(c.req.raw)),
          )
        : c.notFound(),
    );
  }
}

export interface MountMcpRouteOptions {
  readonly dataDir?: string | undefined;
  readonly loomHandles?: MountedLoomHandles | undefined;
}

function buildMcpServer(deps: {
  readonly access: BotAccess;
  readonly caller: BotCaller;
  readonly signal: AbortSignal;
  readonly runtime?: DesignPodMcpRuntime | undefined;
  readonly locale: LoomLocale;
  readonly readonlyMode: boolean;
}): McpServer {
  const { access, caller, signal, runtime, locale, readonlyMode } = deps;
  const server = new McpServer({ name: "designpod", version: "2.0.0" });
  const logger = getLogger();

  const shouldRegister = (name: DesignPodMcpToolName): boolean =>
    !readonlyMode || READONLY_MCP_TOOL_NAMES.has(name);

  const audited = (
    toolName: DesignPodMcpToolName,
    run: () => Promise<McpToolResult>,
  ): Promise<McpToolResult> => {
    const startedAt = Date.now();
    return answerMcp(run).then((res) => {
      logger.info("mcp tool call", {
        tool: toolName,
        userId: caller.userId,
        clientId: "clientId" in caller ? caller.clientId : "api_key",
        readonlyMode,
        ok: !res.isError,
        durationMs: Date.now() - startedAt,
      });
      return res;
    });
  };

  if (runtime) {
    const designCtx = { access, caller, runtime, locale };
    const studioCtx = { access, caller, runtime, locale, signal };

    if (shouldRegister("designpod_workspace")) {
      server.registerTool("designpod_workspace", DESIGNPOD_MCP_TOOLS.designpod_workspace, (input) =>
        audited("designpod_workspace", () => handleWorkspaceTool(designCtx, input)),
      );
    }
    if (shouldRegister("designpod_canvas_read")) {
      server.registerTool(
        "designpod_canvas_read",
        DESIGNPOD_MCP_TOOLS.designpod_canvas_read,
        (input) => audited("designpod_canvas_read", () => handleCanvasReadTool(designCtx, input)),
      );
    }
    if (shouldRegister("designpod_canvas_write")) {
      server.registerTool(
        "designpod_canvas_write",
        DESIGNPOD_MCP_TOOLS.designpod_canvas_write,
        (input) => audited("designpod_canvas_write", () => handleCanvasWriteTool(designCtx, input)),
      );
    }
    if (shouldRegister("designpod_inspiration")) {
      server.registerTool(
        "designpod_inspiration",
        DESIGNPOD_MCP_TOOLS.designpod_inspiration,
        (input) => audited("designpod_inspiration", () => handleInspirationTool(designCtx, input)),
      );
    }
    if (shouldRegister("designpod_design_system")) {
      server.registerTool(
        "designpod_design_system",
        DESIGNPOD_MCP_TOOLS.designpod_design_system,
        (input) =>
          audited("designpod_design_system", () => handleDesignSystemTool(designCtx, input)),
      );
    }
    if (shouldRegister("designpod_library")) {
      server.registerTool("designpod_library", DESIGNPOD_MCP_TOOLS.designpod_library, (input) =>
        audited("designpod_library", () => handleLibraryTool(designCtx, input)),
      );
    }
    if (shouldRegister("designpod_media")) {
      server.registerTool("designpod_media", DESIGNPOD_MCP_TOOLS.designpod_media, (input) =>
        audited("designpod_media", () => handleMediaTool(studioCtx, input)),
      );
    }
    if (shouldRegister("designpod_workflow_read")) {
      server.registerTool(
        "designpod_workflow_read",
        DESIGNPOD_MCP_TOOLS.designpod_workflow_read,
        (input) =>
          audited("designpod_workflow_read", () => handleWorkflowReadTool(studioCtx, input)),
      );
    }
    if (shouldRegister("designpod_workflow_run")) {
      server.registerTool(
        "designpod_workflow_run",
        DESIGNPOD_MCP_TOOLS.designpod_workflow_run,
        (input) => audited("designpod_workflow_run", () => handleWorkflowRunTool(studioCtx, input)),
      );
    }

    registerDesignPodResourcesAndPrompts(server, { access, caller, runtime, locale });
  }

  const botCtx = { access, caller, runtime: runtime as DesignPodMcpRuntime, locale, signal };

  if (shouldRegister("designpod_delegate_task")) {
    server.registerTool(
      "designpod_delegate_task",
      DESIGNPOD_MCP_TOOLS.designpod_delegate_task,
      (input) => audited("designpod_delegate_task", () => handleDelegateTaskTool(botCtx, input)),
    );
  }
  if (shouldRegister("designpod_get_task")) {
    server.registerTool("designpod_get_task", DESIGNPOD_MCP_TOOLS.designpod_get_task, (input) =>
      audited("designpod_get_task", () => handleGetTaskTool(botCtx, input)),
    );
  }
  if (shouldRegister("designpod_reply_task")) {
    server.registerTool("designpod_reply_task", DESIGNPOD_MCP_TOOLS.designpod_reply_task, (input) =>
      audited("designpod_reply_task", () => handleReplyTaskTool(botCtx, input)),
    );
  }

  return server;
}

/**
 * Stateless Streamable HTTP MCP server for DesignPod (`/api/mcp` and `/api/mcp?mode=readonly`).
 * Reuses the API server's shared Loom runtime so canvas writes push live WebSocket updates,
 * media generation inherits configured credentials, and SQLite handles are never leaked per request.
 */
export function mountMcpRoute(
  app: Hono,
  access: BotAccess,
  oauth?: McpOAuthAccess,
  options?: MountMcpRouteOptions,
): { readonly dispose: () => void } {
  const sharedRuntime: DesignPodMcpRuntime | undefined =
    options?.loomHandles && options.dataDir
      ? createMcpRuntimeFromHandles(options.dataDir, options.loomHandles)
      : options?.dataDir
        ? createFallbackMcpRuntime(options.dataDir)
        : undefined;

  app.use(BOT_MCP_PATH, requestBodyLimit(MAX_MCP_BODY_BYTES));
  app.all(BOT_MCP_PATH, async (c) => {
    let caller: BotCaller;
    const headers = c.req.raw.headers;
    const key = presentedApiKey(headers);
    const useOAuth =
      oauth &&
      !key?.startsWith(API_KEY_PREFIX) &&
      (headers.has("authorization") || !headers.has("x-api-key"));
    try {
      caller = useOAuth ? await oauth.authenticate(c.req.raw) : await access.authenticate(headers);
    } catch (error) {
      const challenge = useOAuth ? oauth.challenge(c.req.raw, error) : undefined;
      if (challenge) {
        return c.json(
          { jsonrpc: "2.0", error: { code: -32001, message: challenge.message }, id: null },
          challenge.statusCode as 401 | 403,
          Object.fromEntries(new Headers(challenge.headers)),
        );
      }
      const failure = publicApiFailure(error);
      if (!failure) throw error;
      return c.json(
        { jsonrpc: "2.0", error: { code: -32001, message: failure.message }, id: null },
        failure.status as 401,
        {
          ...(failure.status === 401 ? { "www-authenticate": 'Bearer realm="odb"' } : {}),
          ...(failure.retryAfterSeconds
            ? { "retry-after": String(failure.retryAfterSeconds) }
            : {}),
        },
      );
    }
    if (c.req.method !== "POST") {
      return c.json(
        { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null },
        405,
        { allow: "POST" },
      );
    }
    if (oauth && "clientId" in caller) {
      const retryAfter = await oauth.requestRetryAfter(caller);
      if (retryAfter) {
        return c.json(
          {
            jsonrpc: "2.0",
            error: { code: -32001, message: "Too many requests for this MCP client" },
            id: null,
          },
          429,
          { "retry-after": String(retryAfter) },
        );
      }
    }

    const locale = resolveRequestLocale(headers);
    const readonlyMode = c.req.query("mode") === "readonly";
    const server = buildMcpServer({
      access,
      caller,
      signal: c.req.raw.signal,
      runtime: sharedRuntime,
      locale,
      readonlyMode,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });

  return {
    dispose: () => {
      sharedRuntime?.dispose?.();
    },
  };
}
