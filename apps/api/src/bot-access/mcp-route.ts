import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createLoomMcpServer } from "@designpod/studio-engine/mcp-server";
import { type LoomLocale, pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import { API_KEY_PREFIX } from "@designpod/auth";
import type { McpOAuthAccess } from "@designpod/auth/mcp-oauth";
import type { PublicTask } from "@designpod/contracts";
import {
  BOT_MCP_ISSUER_METADATA_PATH,
  BOT_MCP_PATH,
  BOT_MCP_RESOURCE_METADATA_PATH,
} from "@designpod/contracts";
import { runAsSystem } from "@designpod/db";
import type { Hono } from "hono";
import * as z from "zod";
import { withAuthLibraryFailures } from "../auth/auth-library-failures.js";
import { requestBodyLimit } from "../http/request-body-limit.js";
import type { BotAccess, BotCaller } from "./bot-access.js";
import { presentedApiKey, publicApiFailure } from "./bot-access.js";
import { BOT_ACCESS_TOOLS, DEFAULT_TOOL_WAIT_SECONDS } from "./bot-access.tool-definition.js";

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

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

function result(value: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

/** A refusal the agent can act on is a tool error; anything else propagates as a server error. */
async function answer(run: () => Promise<Record<string, unknown>>): Promise<ToolResult> {
  try {
    return result(await run());
  } catch (error) {
    const failure = publicApiFailure(error);
    if (!failure) throw error;
    return { content: [{ type: "text", text: failure.message }], isError: true };
  }
}

type JsonSchemaProp = {
  type?: string;
  enum?: readonly unknown[];
  description?: string;
  minimum?: number;
  maximum?: number;
  items?: JsonSchemaProp;
};

function jsonSchemaPropToZod(prop: JsonSchemaProp, isRequired: boolean): z.ZodTypeAny {
  let schema: z.ZodTypeAny;
  if (Array.isArray(prop.enum) && prop.enum.every((v): v is string => typeof v === "string") && prop.enum.length > 0) {
    schema = z.enum(prop.enum as [string, ...string[]]);
  } else if (prop.type === "integer" || prop.type === "number") {
    let num = prop.type === "integer" ? z.number().int() : z.number();
    if (typeof prop.minimum === "number") num = num.min(prop.minimum);
    if (typeof prop.maximum === "number") num = num.max(prop.maximum);
    schema = num;
  } else if (prop.type === "boolean") {
    schema = z.boolean();
  } else if (prop.type === "array") {
    const itemSchema = prop.items ? jsonSchemaPropToZod(prop.items, true) : z.unknown();
    schema = z.array(itemSchema);
  } else if (prop.type === "object") {
    schema = z.record(z.string(), z.unknown());
  } else {
    schema = z.string();
  }
  if (prop.description) {
    schema = schema.describe(prop.description);
  }
  return isRequired ? schema : schema.optional();
}

function jsonSchemaToZodShape(inputSchema: Record<string, unknown>): Record<string, z.ZodTypeAny> {
  const properties =
    inputSchema.properties && typeof inputSchema.properties === "object"
      ? (inputSchema.properties as Record<string, JsonSchemaProp>)
      : {};
  const required = new Set(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter((k): k is string => typeof k === "string")
      : [],
  );
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, prop] of Object.entries(properties)) {
    if (!prop || typeof prop !== "object") continue;
    shape[key] = jsonSchemaPropToZod(prop, required.has(key));
  }
  return shape;
}

/** Builds a server for one request: the protocol keeps no session, so any instance answers. */
async function mcpServer(
  access: BotAccess,
  caller: BotCaller,
  signal: AbortSignal,
  options?: { readonly dataDir?: string | undefined; readonly locale?: LoomLocale },
) {
  const server = new McpServer({ name: "loom", version: "1.0.0" });
  const wait = (
    started: Parameters<BotAccess["waitForTask"]>[1],
    seconds = DEFAULT_TOOL_WAIT_SECONDS,
  ): Promise<PublicTask> => access.waitForTask(caller, started, seconds * 1000, signal);
  server.registerTool("list_bots", BOT_ACCESS_TOOLS.list_bots, () =>
    answer(async () => ({
      bots: (await access.listBots(caller)).map(({ id, name, space }) => ({ id, name, space })),
    })),
  );
  server.registerTool("create_task", BOT_ACCESS_TOOLS.create_task, (input) =>
    answer(async () => {
      if (input.wait_seconds !== 0) access.assertCanFollow(caller);
      const started = await access.createTask(caller, { bot: input.bot, text: input.message });
      return await wait(started, input.wait_seconds);
    }),
  );
  server.registerTool("get_task", BOT_ACCESS_TOOLS.get_task, (input) =>
    answer(async () => await wait(await access.getTask(caller, input.task_id), input.wait_seconds)),
  );
  server.registerTool("send_task_message", BOT_ACCESS_TOOLS.send_task_message, (input) =>
    answer(async () => {
      if (input.wait_seconds !== 0) access.assertCanFollow(caller);
      return wait(
        await access.sendToTask(caller, input.task_id, input.message),
        input.wait_seconds,
      );
    }),
  );

  if (options?.dataDir) {
    let spaceId = "default";
    let agentId = "default";
    try {
      const bots = await access.listBots(caller);
      const firstBot = bots[0];
      if (firstBot) {
        if (firstBot.space?.id) spaceId = firstBot.space.id;
        if (firstBot.id) agentId = firstBot.id;
      }
    } catch {
      // Fall back to default workspace if bot list cannot be resolved.
    }
    const loomMcp = createLoomMcpServer({
      dataDir: options.dataDir,
      spaceId,
      agentId,
    });
    for (const def of loomMcp.listTools()) {
      const inputSchema = jsonSchemaToZodShape(def.inputSchema);
      server.registerTool(
        def.name,
        {
          description: def.description,
          inputSchema,
        },
        async (input: Record<string, unknown>) => {
          const res = await loomMcp.callTool(def.name, input);
          return {
            content: res.content.map((c) => ({ type: "text" as const, text: c.text })),
            ...(res.structuredContent ? { structuredContent: res.structuredContent } : {}),
            ...(res.isError ? { isError: true } : {}),
          };
        },
      );
    }

    const locale = options.locale;
    for (const resourceUri of [
      {
        uri: "loom://canvas/state",
        name: pickLoomText(locale, "当前画布状态", "Current canvas state"),
        mimeType: "application/json",
      },
      {
        uri: "loom://design-systems/index",
        name: pickLoomText(locale, "设计规范目录", "Design systems catalog"),
        mimeType: "application/json",
      },
      {
        uri: "loom://workflows/index",
        name: pickLoomText(locale, "工作流目录", "Workflows catalog"),
        mimeType: "application/json",
      },
      {
        uri: "loom://diagnostics",
        name: pickLoomText(locale, "工作区诊断快照", "Workspace diagnostics snapshot"),
        mimeType: "application/json",
      },
    ]) {
      server.registerResource(
        resourceUri.name,
        resourceUri.uri,
        { mimeType: resourceUri.mimeType },
        async (uri) => {
          const read = await loomMcp.readResource(uri.toString());
          return {
            contents: read.contents.map((c) => ({
              uri: c.uri,
              mimeType: c.mimeType,
              text: c.text,
            })),
          };
        },
      );
    }

    server.registerResource(
      pickLoomText(locale, "设计规范详情", "Design system detail"),
      new ResourceTemplate("loom://design-systems/{id}", { list: undefined }),
      {
        mimeType: "text/markdown",
        description: pickLoomText(
          locale,
          "读取指定设计规范的完整 DESIGN.md",
          "Read the full DESIGN.md of a specific design system",
        ),
      },
      async (uri) => {
        const read = await loomMcp.readResource(uri.toString());
        return {
          contents: read.contents.map((c) => ({
            uri: c.uri,
            mimeType: c.mimeType,
            text: c.text,
          })),
        };
      },
    );

    for (const prompt of loomMcp.listPrompts()) {
      const argsSchema: Record<string, z.ZodTypeAny> = {};
      for (const arg of prompt.arguments ?? []) {
        let s: z.ZodTypeAny = z.string().describe(arg.description);
        if (!arg.required) s = s.optional();
        argsSchema[arg.name] = s;
      }
      server.registerPrompt(
        prompt.name,
        {
          description: prompt.description,
          argsSchema: Object.keys(argsSchema).length > 0 ? argsSchema : undefined,
        },
        async (rawArgs: Record<string, unknown>) => {
          const strArgs: Record<string, string> = {};
          for (const [k, v] of Object.entries(rawArgs ?? {})) {
            if (typeof v === "string") strArgs[k] = v;
          }
          const promptRes = loomMcp.getPrompt(prompt.name, strArgs);
          return {
            ...(promptRes.description ? { description: promptRes.description } : {}),
            messages: promptRes.messages.map((m) => ({
              role: m.role,
              content: { type: "text" as const, text: m.content.text },
            })),
          };
        },
      );
    }
  }

  return server;
}

/**
 * A Streamable HTTP MCP server for signed-in clients and clients using a person's API key.
 * Every request stands alone, answered with JSON.
 */
export function mountMcpRoute(
  app: Hono,
  access: BotAccess,
  oauth?: McpOAuthAccess,
  options?: { readonly dataDir?: string | undefined },
) {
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
    if (c.req.method !== "POST")
      return c.json(
        { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null },
        405,
        { allow: "POST" },
      );
    if (oauth && "clientId" in caller) {
      const retryAfter = await oauth.requestRetryAfter(caller);
      if (retryAfter)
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
    const locale = resolveRequestLocale(headers);
    const server = await mcpServer(access, caller, c.req.raw.signal, {
      ...options,
      locale,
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
}
