import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { validateToolArguments } from "@earendil-works/pi-ai";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
} from "@opendesignbot/adapter-kit";
import { abortableDelay, pollUntil } from "@opendesignbot/core";
import { bestEffort, getLogger } from "@opendesignbot/logging";
import { isTerminatingReplyResult, terminatingReplyText } from "../../approvals/approval-effect.js";
import { cliEnv, privateFolder } from "../../cli-models/cli-process.js";
import type { PersonalCliAccessCheck } from "../../cli-models/personal-access.js";
import { deliverFinishedShells } from "../../computers/sandbox/shell-command-stream.js";
import { agentCliModelSeesImages } from "../../models/model-vision.js";
import { extractStreamableLoomCardPreview } from "../../runs/tools/loom-card-stream-preview.js";
import { sanitizeSensitiveText } from "../pi/pi-runtime-errors.js";
import { modelStreamIdleTimeoutMs } from "../pi/pi-runtime-limits.js";
import { createRuntimeModels } from "../pi/pi-runtime-models.js";
import { COMPUTER_MODE_TOOLS } from "../pi/tools/pi-runtime-computer-mode.js";
import type { ToolHost } from "../pi/tools/pi-runtime-tools.js";
import {
  createQueue,
  releaseToolCallBudget,
  toAgentTools,
  toolCallBudgetExceededMessage,
  toolCallBudgetFor,
} from "../pi/tools/pi-runtime-tools.js";
import { fallbackSystemPrompt } from "../runtime.prompt.js";
import type { AcpAgentDescriptor } from "./acp-agent.js";
import type { AcpConnection, AcpHandlers } from "./acp-connection.js";
import { AcpRequestError, startAcpAgent } from "./acp-connection.js";
import type { AgentSession } from "./acp-sessions.js";
import {
  claimSession,
  findSession,
  forgetSession,
  keepSession,
  noteReplyElsewhere,
  releaseSession,
  sessionKey,
  takeReplyElsewhere,
} from "./acp-sessions.js";
import type { ToolServer } from "./acp-tool-server.js";
import { mcpErrorResult as errorResult, toMcpToolResult as toolResult } from "./acp-tool-server.js";
import { contentHash, turnText } from "./acp-turn.js";
import { unknownToolText } from "./acp-turn.prompt.js";

/** The MCP server name the CLI sees Open DesignBot's tools under. */
export const ACP_TOOL_SERVER = "odb";

/**
 * A CLI-run bot has one model, the CLI's, so there is no separate computer mode to switch into:
 * a CLI that passes images on gets the screen tools directly, and one that does not gets none.
 */
const MODE_SWITCH_TOOLS = new Set(["enter_computer_mode", "leave_computer_mode"]);
const SCREEN_TOOLS = new Set([...COMPUTER_MODE_TOOLS, ...MODE_SWITCH_TOOLS]);

/** The Agent Client Protocol's error code for a request that needs the agent signed in. */
const AUTH_REQUIRED = -32000;
/** JSON-RPC's invalid-params code, which agents answer an unknown session id with. */
const INVALID_PARAMS = -32602;
/** The ACP protocol version this client speaks. */
const PROTOCOL_VERSION = 1;
/** How many of its own replies a session remembers, to tell them from replies written elsewhere. */
const MAX_REMEMBERED_REPLIES = 200;
/** How long a turn that ends early waits for the CLI to settle its cancelled prompt. */
const CANCEL_GRACE_MS = 3_000;
/** Maximum number of idle warm ACP CLI processes kept alive across chats. */
const MAX_WARM_ACP_PROCESSES = 4;
/** Maximum number of pre-initialized standby ACP CLI processes waiting for Turn 1. */
const MAX_STANDBY_ACP_PROCESSES = 2;

const agentFolder = privateFolder("odb-agent-cli", false);

let toolHostModels: Models | undefined;

type Update = Record<string, unknown>;

interface WarmAcpEntry {
  connection: AcpConnection;
  toolServer?: ToolServer;
  files: string;
  sessionId: string;
  cwd: string;
  instructionsHash: string;
  modelId: string;
  effectiveModelId: string;
  thinkingLevel?: string;
  capabilities: Update;
  opened?: Update;
  endSession?: string;
  idleTimer: ReturnType<typeof setTimeout>;
}

interface StandbyAcpEntry {
  connection: AcpConnection;
  files: string;
  cwd: string;
  capabilities: Update;
  endSession?: string;
  thinkingLevel?: string;
  idleTimer: ReturnType<typeof setTimeout>;
}

const warmPool = new Map<string, WarmAcpEntry>();
const standbyPool = new Map<string, StandbyAcpEntry>();
const inFlightStandby = new Map<string, Promise<void>>();

const IDLE_HANDLERS: AcpHandlers = {
  onNotification() {
    // Ignore stray post-turn notifications while parked idle.
  },
  async onRequest(method) {
    throw new AcpRequestError(method, -32601, "Session is idle");
  },
};

function disposeWarmEntry(entry: WarmAcpEntry): void {
  clearTimeout(entry.idleTimer);
  entry.connection.setHandlers(IDLE_HANDLERS);
  entry.connection.stop();
  void bestEffort("Close idle ACP tool server", entry.toolServer?.close() ?? Promise.resolve());
  void bestEffort("Remove idle ACP turn files", rm(entry.files, { recursive: true, force: true }));
}

function disposeStandbyEntry(entry: StandbyAcpEntry): void {
  clearTimeout(entry.idleTimer);
  entry.connection.setHandlers(IDLE_HANDLERS);
  entry.connection.stop();
  void bestEffort(
    "Remove idle ACP standby files",
    rm(entry.files, { recursive: true, force: true }),
  );
}

function standbyKey(
  agentId: string,
  cwd: string,
  thinkingLevel?: string,
  instructionsHash = "",
): string {
  return JSON.stringify([agentId, cwd, thinkingLevel ?? "", instructionsHash]);
}

function takeStandbyEntry(
  agentId: string,
  cwd: string,
  thinkingLevel?: string,
  instructionsHash = "",
): StandbyAcpEntry | undefined {
  const exactKey = standbyKey(agentId, cwd, thinkingLevel, instructionsHash);
  const entry = standbyPool.get(exactKey);
  if (!entry) return undefined;
  standbyPool.delete(exactKey);
  clearTimeout(entry.idleTimer);
  if (!entry.connection.isAlive()) {
    disposeStandbyEntry(entry);
    return undefined;
  }
  return entry;
}

function parkStandbyEntry(
  key: string,
  entry: Omit<StandbyAcpEntry, "idleTimer">,
  keepAliveMs: number,
): void {
  ensureExitCleanupRegistered();
  const previous = standbyPool.get(key);
  if (previous) {
    standbyPool.delete(key);
    disposeStandbyEntry(previous);
  }
  while (standbyPool.size >= MAX_STANDBY_ACP_PROCESSES) {
    const oldestKey = standbyPool.keys().next().value;
    if (!oldestKey) break;
    const oldest = standbyPool.get(oldestKey);
    standbyPool.delete(oldestKey);
    if (oldest) disposeStandbyEntry(oldest);
  }
  entry.connection.setHandlers(IDLE_HANDLERS);
  const idleTimer = setTimeout(() => {
    const current = standbyPool.get(key);
    if (current?.connection === entry.connection) {
      standbyPool.delete(key);
      disposeStandbyEntry(current);
    }
  }, keepAliveMs);
  idleTimer.unref?.();
  const parked: StandbyAcpEntry = { ...entry, idleTimer };
  standbyPool.set(key, parked);
  void entry.connection.exited.then(() => {
    const current = standbyPool.get(key);
    if (current === parked) {
      standbyPool.delete(key);
      disposeStandbyEntry(current);
    }
  });
}

function takeWarmEntry(
  key: string,
  expected: {
    cwd: string;
    instructionsHash: string;
    hasTools: boolean;
    knownSessionId?: string;
    thinkingLevel?: string;
  },
): WarmAcpEntry | undefined {
  const entry = warmPool.get(key);
  if (!entry) return undefined;
  warmPool.delete(key);
  clearTimeout(entry.idleTimer);
  const thinkingCompatible =
    entry.thinkingLevel === expected.thinkingLevel ||
    Boolean(findThinkingConfigOption(entry.opened));
  const compatible =
    entry.connection.isAlive() &&
    entry.cwd === expected.cwd &&
    entry.instructionsHash === expected.instructionsHash &&
    thinkingCompatible &&
    Boolean(entry.toolServer) === expected.hasTools &&
    Boolean(expected.knownSessionId) &&
    entry.sessionId === expected.knownSessionId;
  if (!compatible) {
    disposeWarmEntry(entry);
    return undefined;
  }
  return entry;
}

function parkWarmEntry(
  key: string,
  entry: Omit<WarmAcpEntry, "idleTimer">,
  keepAliveMs: number,
): void {
  ensureExitCleanupRegistered();
  const previous = warmPool.get(key);
  if (previous) {
    warmPool.delete(key);
    disposeWarmEntry(previous);
  }
  while (warmPool.size >= MAX_WARM_ACP_PROCESSES) {
    const oldestKey = warmPool.keys().next().value;
    if (!oldestKey) break;
    const oldest = warmPool.get(oldestKey);
    warmPool.delete(oldestKey);
    if (oldest) disposeWarmEntry(oldest);
  }
  entry.connection.setHandlers(IDLE_HANDLERS);
  entry.toolServer?.update([], async () => errorResult("No active turn"));
  const idleTimer = setTimeout(() => {
    const current = warmPool.get(key);
    if (current?.connection === entry.connection) {
      warmPool.delete(key);
      disposeWarmEntry(current);
    }
  }, keepAliveMs);
  idleTimer.unref?.();
  const parked: WarmAcpEntry = { ...entry, idleTimer };
  warmPool.set(key, parked);
  void entry.connection.exited.then(() => {
    const current = warmPool.get(key);
    if (current === parked) {
      warmPool.delete(key);
      disposeWarmEntry(current);
    }
  });
}

let lastObservedCliConfigMtimeMs: number | null | undefined;

/**
 * Invalidates warm/standby ACP processes automatically whenever `loom-cli-config.json` changes
 * on disk (e.g. edited in `apps/api` while `apps/worker` holds warm CLI processes).
 */
export function syncWarmAcpPoolWithConfigMtime(currentMtimeMs: number | null): boolean {
  if (lastObservedCliConfigMtimeMs === undefined) {
    lastObservedCliConfigMtimeMs = currentMtimeMs;
    return false;
  }
  if (lastObservedCliConfigMtimeMs === currentMtimeMs) {
    return false;
  }
  lastObservedCliConfigMtimeMs = currentMtimeMs;
  clearWarmAcpPool();
  return true;
}

let poolEpoch = 0;

/** Stops and removes every parked warm and standby ACP process (used by tests and shutdown hooks). */
export function clearWarmAcpPool(): void {
  poolEpoch += 1;
  for (const [key, entry] of warmPool.entries()) {
    warmPool.delete(key);
    disposeWarmEntry(entry);
  }
  for (const [key, entry] of standbyPool.entries()) {
    standbyPool.delete(key);
    disposeStandbyEntry(entry);
  }
}

/**
 * Pre-boots and initializes an ACP CLI process in the background so Turn 1 skips process startup
 * and ACP handshake. Safe to call repeatedly (deduplicated + LRU capped).
 */
export async function prewarmAcpAgent(
  descriptor: AcpAgentDescriptor,
  options: {
    botId: string;
    threadId?: string;
    thinkingLevel?: string;
    instructions?: string;
    keepAliveMs?: number;
    extraEnv?: Record<string, string>;
  },
): Promise<{ status: "already_warm" | "prewarmed" | "skipped" }> {
  const keepAliveMs = options.keepAliveMs ?? 30 * 60_000;
  if (keepAliveMs <= 0) return { status: "skipped" };
  // Never pre-boot an empty-instructions standby process when launch() bakes the system prompt
  // into a startup profile/config file (Turn 1 boots once with real instructions, then warmPool reuses it).
  if (descriptor.instructionsBakedAtLaunch && !options.instructions?.trim()) {
    return { status: "skipped" };
  }
  if (options.threadId) {
    const chatKey = sessionKey(descriptor.id, options.botId, options.threadId);
    const existingWarm = warmPool.get(chatKey);
    if (existingWarm?.connection.isAlive()) {
      return { status: "already_warm" };
    }
  }
  const cwd = join(
    agentFolder(),
    createHash("sha256").update(`${descriptor.id}\0${options.botId}`).digest("hex").slice(0, 24),
  );
  const instHash = options.instructions ? contentHash(options.instructions) : "";
  const key = standbyKey(descriptor.id, cwd, options.thinkingLevel, instHash);
  const existingStandby = standbyPool.get(key);
  if (existingStandby?.connection.isAlive()) {
    return { status: "already_warm" };
  }
  const existingInFlight = inFlightStandby.get(key);
  if (existingInFlight) {
    await existingInFlight;
    return { status: "already_warm" };
  }
  const startEpoch = poolEpoch;
  const work = (async () => {
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    const files = await mkdtemp(join(tmpdir(), "odb-agent-cli-turn-"));
    let agent: AcpConnection | undefined;
    const timeoutController = new AbortController();
    try {
      const launch = await descriptor.launch({
        files,
        instructions: options.instructions ?? "",
        toolServer: ACP_TOOL_SERVER,
        env: { ...cliEnv(process.env), ...options.extraEnv },
        ...(options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
      });
      if (poolEpoch !== startEpoch) {
        throw new Error("ACP pool cleared during prewarm");
      }
      agent = startAcpAgent(
        descriptor.command,
        launch.args,
        { cwd, env: launch.env },
        IDLE_HANDLERS,
      );
      const init = await Promise.race([
        agent.request<Update>("initialize", {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
        }),
        abortableDelay(15_000, timeoutController.signal).then(() => {
          throw new Error("ACP prewarm timed out");
        }),
      ]);
      timeoutController.abort();
      if (poolEpoch !== startEpoch) {
        throw new Error("ACP pool cleared during prewarm");
      }
      if (init.protocolVersion !== PROTOCOL_VERSION || !agent.isAlive()) {
        throw new Error("ACP prewarm handshake failed");
      }
      const capabilities = (init.agentCapabilities ?? {}) as Update;
      const sessionCapabilities = (capabilities.sessionCapabilities ?? {}) as Update;
      const endSession = sessionCapabilities.delete
        ? "session/delete"
        : sessionCapabilities.close
          ? "session/close"
          : undefined;
      parkStandbyEntry(
        key,
        {
          connection: agent,
          files,
          cwd,
          capabilities,
          endSession,
          thinkingLevel: options.thinkingLevel,
        },
        keepAliveMs,
      );
      agent = undefined;
    } catch (error) {
      timeoutController.abort();
      agent?.stop();
      await bestEffort(
        "Remove failed ACP standby files",
        rm(files, { recursive: true, force: true }),
      );
      getLogger().debug("ACP prewarm skipped", {
        agent: descriptor.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
  inFlightStandby.set(key, work);
  try {
    await work;
  } finally {
    if (inFlightStandby.get(key) === work) inFlightStandby.delete(key);
  }
  return { status: standbyPool.has(key) ? "prewarmed" : "skipped" };
}

// Synchronous safety net so detached ACP child processes never leak as orphans on worker exit.
let exitCleanupRegistered = false;
function ensureExitCleanupRegistered(): void {
  if (exitCleanupRegistered) return;
  exitCleanupRegistered = true;
  process.once("exit", () => {
    clearWarmAcpPool();
  });
}

interface AcpAgentRuntimeOptions {
  accessCheck?: PersonalCliAccessCheck;
  resolveCliEnv?: (adapterProviderId: string) => Promise<Record<string, string>>;
  /**
   * When true (interactive local CLI chats), silently fall back to the closest model or the CLI's
   * active default if the requested model ID is not exposed by the CLI's ACP session.
   */
  fallbackOnModelMismatch?: boolean;
  /**
   * Idle duration in milliseconds to keep a healthy chat ACP process warm between turns.
   * Zero or omitted disables pooling (each turn starts and stops its own process).
   */
  keepAliveMs?: number;
}

/**
 * Runs the turns of the deployment model `descriptor` names through that agent CLI over the Agent
 * Client Protocol; every other model keeps running on `fallback`. The CLI runs the bot's loop with
 * its own tools off: it gets Open DesignBot's instructions as its system prompt and Open DesignBot's tools through
 * a loopback MCP endpoint, where each call runs the way any Open DesignBot tool call runs, approvals and
 * pauses included. Open DesignBot stores and shows the chat as it does for any bot.
 */
export function acpAgentRuntime(
  fallback: AgentRuntime,
  descriptor: AcpAgentDescriptor,
  options: AcpAgentRuntimeOptions = {},
): AgentRuntime {
  const running = new Map<string, AbortController>();
  const runtime: AgentRuntime = {
    describe: () => fallback.describe(),
    async abort(runId) {
      running.get(runId)?.abort();
      await fallback.abort(runId);
    },
    async *run(request, context) {
      if (request.model.provider !== descriptor.id) {
        yield* fallback.run(request, context);
        return;
      }
      const queue = createQueue();
      const controller = new AbortController();
      running.set(request.runId, controller);
      const signal = context?.signal
        ? AbortSignal.any([context.signal, controller.signal])
        : controller.signal;
      const turn = runAcpTurn(descriptor, request, context, signal, queue.push, options).then(
        () => queue.close(),
        (error: unknown) => queue.fail(error instanceof Error ? error : new Error(String(error))),
      );
      let started = false;
      let failure: unknown;
      try {
        for await (const event of queue.iterate()) {
          started = true;
          yield event;
        }
      } catch (error) {
        failure = error;
      } finally {
        // The consumer stops reading at a pause or a stop; the CLI goes with it.
        controller.abort();
        await turn;
        if (running.get(request.runId) === controller) running.delete(request.runId);
      }
      if (failure === undefined) return;
      // A turn the CLI failed before it produced anything moves to the person's backup model,
      // as a failed model call does in the runtime this one wraps. Using its own tools is not a
      // model failure.
      const [backup, ...rest] = request.fallbackModels ?? [];
      if (
        started ||
        context?.signal?.aborted ||
        failure instanceof OwnToolUseError ||
        !backup ||
        !request.resolveFallbackModel
      ) {
        throw failure;
      }
      getLogger().warn("The agent CLI failed; trying the backup model", {
        agent: descriptor.id,
        error: failure instanceof Error ? failure.message : String(failure),
      });
      const model = await request.resolveFallbackModel(
        backup.provider,
        backup.id,
        backup.connectionId,
      );
      await request.onModelChange?.(model.provider, model.id);
      yield* runtime.run({ ...request, model, fallbackModels: rest }, context);
    },
  };
  return runtime;
}

/** The CLI used a tool of its own, which Open DesignBot keeps off. */
class OwnToolUseError extends Error {}

class TurnAborted extends Error {}

const ACP_LOOM_DIRECTIVE = [
  "## Loom ACP Runtime Boundary",
  "- Your working directory is an empty isolated folder. NEVER run built-in local coding/filesystem tools (`grep`, `glob`, `find`, `ls`, `bash`, `read_file`, `write`, `write_file`, `search_replace`) to search skills, specs, or Loom canvas files — all canvas cards and project files live ONLY in the `odb` MCP tools (`loom_generate_artifact`, `loom_generate_media`, `loom_upsert_canvas_card`, `loom_write_file`, `loom_edit_canvas`, `loom_whiteboard`, `loom_design_system`, `loom_read_canvas`, `loom_read_file`, `loom_browser_*`).",
  "- If `odb` MCP tools are behind a tool-search gate, query only the exact target tool name(s) in one search call and invoke them directly.",
].join("\n");

function normalizeOwnToolToken(raw: string): string {
  return raw.trim().toLowerCase();
}

function isAllowedOwnTool(
  allowedSet: ReadonlySet<string> | undefined,
  rawName: string | undefined,
): boolean {
  if (!allowedSet || allowedSet.size === 0 || !rawName) return false;
  const full = normalizeOwnToolToken(rawName);
  const candidates = [full];
  const summarySep = full.indexOf(": ");
  if (summarySep > 0) {
    candidates.push(full.slice(0, summarySep).trim());
  }
  for (const candidate of candidates) {
    if (allowedSet.has(candidate)) return true;
    // Also match stripped namespace suffixes (e.g. "xai:x_keyword_search" or "builtin/web_search").
    const lastSep = Math.max(
      candidate.lastIndexOf(":"),
      candidate.lastIndexOf("/"),
      candidate.lastIndexOf("."),
    );
    if (lastSep >= 0 && lastSep + 1 < candidate.length) {
      if (allowedSet.has(candidate.slice(lastSep + 1))) return true;
    }
  }
  return false;
}

function isAcpLifecycleHookUpdate(update: Update): boolean {
  const meta = update._meta;
  if (!meta || typeof meta !== "object") return false;
  const record = meta as Record<string, unknown>;
  return (
    record["cognition.ai/eventType"] === "hook_execution" || record.eventType === "hook_execution"
  );
}

function extractStructuredToolName(update: Update): string | undefined {
  const meta =
    update._meta && typeof update._meta === "object"
      ? (update._meta as Record<string, unknown>)
      : undefined;
  const xaiTool =
    meta?.["x.ai/tool"] && typeof meta["x.ai/tool"] === "object"
      ? (meta["x.ai/tool"] as Record<string, unknown>)
      : undefined;
  const xaiToolName =
    typeof xaiTool?.name === "string" && xaiTool.name.trim() ? xaiTool.name.trim() : undefined;
  const firstMetaString = (keys: readonly string[]) => {
    for (const key of keys) {
      const value = meta?.[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  const cognitionName = firstMetaString([
    "cognition.ai/toolName",
    "cognition.ai/permissionRule",
    "cognition.ai/inferenceToolName",
  ]);
  const directName =
    typeof update.name === "string" && update.name.trim() ? update.name.trim() : undefined;
  const directTitle =
    typeof update.title === "string" && update.title.trim() ? update.title.trim() : undefined;
  const baseName = cognitionName ?? xaiToolName ?? directName ?? directTitle ?? "";

  // Grok invokes deferred MCP tools via `use_tool` with `{ tool_name, tool_input }`.
  // Unwrap to the underlying `tool_name` so `odb` Loom tools pass while disallowed native/MCP tools are blocked.
  if (
    baseName.toLowerCase() === "use_tool" &&
    update.rawInput &&
    typeof update.rawInput === "object"
  ) {
    const rawToolName = (update.rawInput as Record<string, unknown>).tool_name;
    if (typeof rawToolName === "string" && rawToolName.trim()) {
      return rawToolName.trim();
    }
  }
  return cognitionName ?? xaiToolName;
}

function extractPermissionToolName(
  descriptor: AcpAgentDescriptor,
  params: Update,
): string | undefined {
  const toolCall =
    params.toolCall && typeof params.toolCall === "object" ? (params.toolCall as Update) : {};
  const structured = extractStructuredToolName(toolCall);
  if (structured) return structured;
  const reported = descriptor.reportedToolName?.(toolCall);
  if (reported && reported.trim()) return reported.trim();
  if (typeof toolCall.name === "string" && toolCall.name.trim()) return toolCall.name.trim();
  if (typeof toolCall.title === "string" && toolCall.title.trim()) return toolCall.title.trim();
  return undefined;
}

function resolveCanonicalLoomToolName(
  reported: string | undefined,
  ownToolByAlias: ReadonlyMap<string, string>,
): string | undefined {
  if (!reported) return undefined;
  const trimmed = reported.trim();
  const summarySep = trimmed.indexOf(": ");
  const prefix = summarySep > 0 ? trimmed.slice(0, summarySep).trim() : trimmed;
  const direct = ownToolByAlias.get(trimmed) ?? ownToolByAlias.get(prefix);
  if (direct) return direct;
  const stripped = prefix
    .replace(
      new RegExp(
        `^(?:mcp[_]{1,2})?(?:[a-z0-9-]+_)?${ACP_TOOL_SERVER}(?:_[a-f0-9]+)?(?:__|_|[:/])`,
        "i",
      ),
      "",
    )
    .trim();
  const fromStripped = ownToolByAlias.get(stripped);
  if (fromStripped) return fromStripped;
  if (stripped.startsWith("loom_")) return stripped;
  return undefined;
}

function parseAcpToolRawInput(rawInput: unknown): {
  args: Record<string, unknown>;
  rawJson: string;
} | null {
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const obj = rawInput as Record<string, unknown>;
    try {
      return { args: obj, rawJson: JSON.stringify(obj) };
    } catch {
      return null;
    }
  }
  if (typeof rawInput === "string" && rawInput.trim()) {
    try {
      const parsed = JSON.parse(rawInput) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { args: parsed as Record<string, unknown>, rawJson: rawInput };
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function runAcpTurn(
  descriptor: AcpAgentDescriptor,
  request: AgentRunRequest,
  context: Partial<AdapterContext> | undefined,
  signal: AbortSignal,
  push: (event: AgentRuntimeEvent) => void,
  options: AcpAgentRuntimeOptions,
): Promise<void> {
  const refusal = options.accessCheck
    ? await options.accessCheck()
    : `${descriptor.label} runs only inside the Open DesignBot API and worker.`;
  if (refusal) throw new Error(refusal);
  signal.throwIfAborted();

  // A helper call (a summary, a check, a page revision, a meeting answer) is not a chat turn: it
  // gets a session of its own that is deleted afterwards, and leaves the chat's session alone.
  // Chat turns are answers or background helper runs, and always have tools.
  const oneShot =
    request.tools.length === 0 ||
    (request.usageOperationKind !== "answer" && request.usageOperationKind !== "subagent");
  const key = sessionKey(descriptor.id, request.botId, request.threadId);
  const cwd = join(
    agentFolder(),
    createHash("sha256").update(`${descriptor.id}\0${request.botId}`).digest("hex").slice(0, 24),
  );
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  const hasLoomTools = request.tools.some(
    (tool) => tool.name === "loom_write_file" || tool.name === "loom_upsert_canvas_card",
  );
  const baseInstructions = request.instructions || fallbackSystemPrompt(false);
  const instructionsText = hasLoomTools
    ? `${baseInstructions}\n\n${ACP_LOOM_DIRECTIVE}`
    : baseInstructions;
  const instructionsHash = contentHash(instructionsText);
  const keepAliveMs = options.keepAliveMs ?? 0;

  const toolBudget = toolCallBudgetFor(request.runId, 0);
  let files: string | undefined;
  let connection: AcpConnection | undefined;
  let activeToolServer: ToolServer | undefined;
  let closeToolServer: (() => Promise<void>) | undefined;
  let sessionId: string | undefined;
  let capabilities: Update = {};
  let opened: Update | undefined;
  let effectiveModelId = request.model.id;
  let parkedWarm = false;
  let cancelled = false;
  /** The prompt the CLI is still answering, if the turn ends before it does. */
  let inFlight: Promise<Update> | undefined;
  let sentPrompt = false;
  let replied = false;
  let replyText = "";
  /** A session this turn started, and whether the chat kept it; one it did not keep is removed. */
  let createdSession = false;
  let cachedSession = false;
  /** The chat's session this turn stopped using, which is removed like a helper's. */
  let droppedSession = false;
  /** The final reply a tool that ends the turn carries. */
  let terminatedReply: string | undefined;
  /** The CLI reported something about the new message, so it has it. */
  let promptHeard = false;
  let violation: Error | undefined;
  /** How the CLI removes a session, where it can. */
  let endSession: string | undefined;
  let activeHost: ToolHost | undefined;
  let toolsRunning = 0;
  const cancelTurn = () => {
    if (cancelled || !connection || !sessionId) return;
    cancelled = true;
    connection.notify("session/cancel", { sessionId });
  };
  // Two turns of one chat at once (a group chat can run several) must not share a session: the
  // second gets one of its own from the chat history, removed afterwards like a helper's.
  const ownsChatSession = !oneShot && claimSession(key);
  // Taken as the turn starts: only replies written before then can be in its history.
  const includeOwnReplies = ownsChatSession && takeReplyElsewhere(key);
  const disposable = !ownsChatSession;
  const known = ownsChatSession ? findSession(key) : undefined;
  try {
    // The model the CLI runs must see images too: a separate computer-use model, which a run may also
    // have, is not one this runtime switches to.
    const extraEnv = (await options.resolveCliEnv?.(descriptor.id)) ?? {};
    const baseCliEnv = { ...cliEnv(process.env), ...extraEnv };
    const seesImages = agentCliModelSeesImages(descriptor, request.model.id);
    if (
      oneShot &&
      request.tools.length === 0 &&
      request.history.length === 0 &&
      descriptor.runZeroToolOneShot &&
      (!seesImages || !request.currentTurnImages || request.currentTurnImages.length === 0)
    ) {
      let streamedAny = false;
      let thinkingActive = false;
      let lastActivityPushAt = 0;
      const text = (
        await descriptor.runZeroToolOneShot({
          prompt: request.prompt,
          instructions: instructionsText,
          modelId: request.model.id,
          ...(request.model.thinkingLevel ? { thinkingLevel: request.model.thinkingLevel } : {}),
          cwd,
          env: baseCliEnv,
          signal,
          onActivity: () => {
            const now = Date.now();
            if (!streamedAny && (!thinkingActive || now - lastActivityPushAt >= 2_000)) {
              thinkingActive = true;
              lastActivityPushAt = now;
              push({ type: "thinking", active: true });
            }
          },
          onDelta: (delta) => {
            if (!delta) return;
            if (thinkingActive) {
              thinkingActive = false;
              push({ type: "thinking", active: false });
            }
            streamedAny = true;
            push({ type: "text", text: delta });
          },
        })
      ).trim();
      if (thinkingActive) {
        thinkingActive = false;
        push({ type: "thinking", active: false });
      }
      if (text && !streamedAny) {
        push({ type: "text", text });
      }
      push(text ? { type: "done", text } : { type: "done" });
      return;
    }
    const host = toolHost(request, context, signal, push, cancelTurn, toolBudget);
    activeHost = host;
    const agentTools = toAgentTools(
      request.tools.filter(
        (tool) => !(seesImages ? MODE_SWITCH_TOOLS : SCREEN_TOOLS).has(tool.name),
      ),
      host,
    );
    const byName = new Map(agentTools.map((tool) => [tool.name, tool]));
    const ownToolCalls = new Set(
      agentTools.map((tool) => descriptor.toolCallName(ACP_TOOL_SERVER, tool.name)),
    );
    const ownToolByAlias = new Map<string, string>();
    for (const tool of agentTools) {
      ownToolByAlias.set(tool.name, tool.name);
      ownToolByAlias.set(descriptor.toolCallName(ACP_TOOL_SERVER, tool.name), tool.name);
      ownToolByAlias.set(`mcp__${ACP_TOOL_SERVER}__${tool.name}`, tool.name);
    }
    const emittedAcpPreviews = new Set<string>();
    const pendingPreviewIdsByTool = new Map<string, string[]>();
    let quietSince = Date.now();
    let afterTool = false;
    let anyToolExecuted = false;
    let thinking = false;
    let replaying = false;

    // One call at a time, as Open DesignBot's tools expect where one call can change what the next acts on
    // or pause the turn.
    let toolsDone: Promise<unknown> = Promise.resolve();
    const callTool = (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
      const call = toolsDone.then(() => runTool(name, args));
      toolsDone = call;
      return call;
    };
    const runTool = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<CallToolResult> => {
      const tool = byName.get(name);
      if (!tool) return errorResult(unknownToolText(name));
      toolsRunning += 1;
      afterTool = true;
      anyToolExecuted = true;
      try {
        const id = pendingPreviewIdsByTool.get(name)?.shift() ?? randomUUID();
        const prepared = tool.prepareArguments ? tool.prepareArguments(args) : args;
        const validated = validateToolArguments(tool as never, {
          type: "toolCall",
          id,
          name,
          arguments: prepared as never,
        });
        const result = await tool.execute(id, validated, signal);
        let finished: string | undefined;
        await deliverFinishedShells(
          (text) => {
            finished = text;
          },
          host.pendingShells,
          { toolResults: [{ toolName: name, details: result?.details }] },
          signal,
        );
        if (isTerminatingReplyResult(result)) {
          terminatedReply = terminatingReplyText(result) ?? terminatedReply;
        }
        return toolResult(result, finished);
      } catch (error) {
        return errorResult(
          sanitizeSensitiveText(error instanceof Error ? error.message : String(error)),
        );
      } finally {
        toolsRunning -= 1;
        quietSince = Date.now();
      }
    };

    const refuse = (reason: string) => {
      violation ??= new OwnToolUseError(
        `${descriptor.label} tried to use its own tools (${reason}), which Open DesignBot keeps off. The turn was stopped.`,
      );
      cancelTurn();
      // After any answer the agent is owed has gone out.
      setImmediate(() => connection?.stop());
    };

    const onUpdate = (update: Update) => {
      if (replaying) return;
      switch (update.sessionUpdate) {
        case "agent_message_chunk": {
          quietSince = Date.now();
          const text = textOf(update.content);
          if (!text) return;
          if (afterTool) {
            afterTool = false;
            // A later reply supersedes what a turn-ending tool carried.
            terminatedReply = undefined;
            host.modelResponses = (host.modelResponses ?? 0) + 1;
            push({ type: "turn" });
          }
          thinking = false;
          push({ type: "text", text });
          replyText += text;
          return;
        }
        case "agent_thought_chunk": {
          quietSince = Date.now();
          const thought = textOf(update.content);
          if (!thinking || (options.fallbackOnModelMismatch && thought)) {
            thinking = true;
            push({
              type: "thinking",
              active: true,
              ...(options.fallbackOnModelMismatch && thought ? { delta: thought } : {}),
            });
          }
          return;
        }
        case "tool_call":
        case "tool_call_update": {
          quietSince = Date.now();
          if (isAcpLifecycleHookUpdate(update)) {
            quietSince = Date.now();
            return;
          }
          const name =
            extractStructuredToolName(update) ??
            (descriptor.reportedToolName
              ? descriptor.reportedToolName(update)
              : typeof update.name === "string"
                ? update.name
                : undefined);
          const canonicalLoomTool = resolveCanonicalLoomToolName(name, ownToolByAlias);
          if (canonicalLoomTool && canonicalLoomTool.startsWith("loom_")) {
            const acpCallId =
              typeof update.toolCallId === "string" && update.toolCallId
                ? update.toolCallId
                : `${canonicalLoomTool}:${emittedAcpPreviews.size}`;
            if (!emittedAcpPreviews.has(acpCallId)) {
              const unwrappedInput =
                update.rawInput &&
                typeof update.rawInput === "object" &&
                !Array.isArray(update.rawInput) &&
                typeof (update.rawInput as Record<string, unknown>).tool_name === "string" &&
                (update.rawInput as Record<string, unknown>).tool_input !== undefined
                  ? (update.rawInput as Record<string, unknown>).tool_input
                  : update.rawInput;
              const parsedInput = parseAcpToolRawInput(unwrappedInput);
              if (parsedInput) {
                const preview = extractStreamableLoomCardPreview(
                  canonicalLoomTool,
                  parsedInput.args,
                  parsedInput.rawJson,
                );
                if (preview) {
                  emittedAcpPreviews.add(acpCallId);
                  const rawId = randomUUID();
                  const list = pendingPreviewIdsByTool.get(canonicalLoomTool) ?? [];
                  list.push(rawId);
                  pendingPreviewIdsByTool.set(canonicalLoomTool, list);
                  push({
                    type: "tool_preview",
                    name: canonicalLoomTool,
                    args: { ...preview },
                    executionId: JSON.stringify(["pi-tool", host.agentNamespace ?? "main", rawId]),
                  });
                }
              }
            }
          }
          if (descriptor.allowOwnTools) {
            quietSince = Date.now();
            const label =
              name ??
              (typeof update.title === "string" && update.title.trim()
                ? update.title.trim()
                : undefined);
            if (update.sessionUpdate === "tool_call" && label && !ownToolCalls.has(label)) {
              push({ type: "progress", text: label, activity: true });
            }
            return;
          }
          if (allowedOwnToolSet) {
            const isLoomTool = Boolean(canonicalLoomTool || (name && ownToolCalls.has(name)));
            if (isLoomTool) return;
            const callId = typeof update.toolCallId === "string" ? update.toolCallId : "";
            const status = typeof update.status === "string" ? update.status.toLowerCase() : "";
            if (isAllowedOwnTool(allowedOwnToolSet, name)) {
              quietSince = Date.now();
              if (update.sessionUpdate === "tool_call" && name) {
                push({ type: "progress", text: name, activity: true });
              }
              return;
            }
            // Wait on pending calls so `session/request_permission` can reject them cleanly
            // without aborting the turn; also ignore updates for already-rejected/failed calls.
            if (
              status === "pending" ||
              status === "failed" ||
              status === "cancelled" ||
              (callId && rejectedToolCallIds.has(callId))
            ) {
              return;
            }
            if (update.sessionUpdate === "tool_call" || name !== undefined) {
              if (descriptor.abortOnOwnTool === false) {
                quietSince = Date.now();
                getLogger().warn(
                  "ACP CLI invoked a non-allowlisted built-in tool; continuing turn",
                  {
                    agent: descriptor.id,
                    tool: name ?? "unnamed",
                  },
                );
                if (update.sessionUpdate === "tool_call" && name) {
                  push({ type: "progress", text: name, activity: true });
                }
                return;
              }
              refuse(name ?? "an unnamed tool");
            }
            return;
          }
          // Every call the CLI reports must be one of Open DesignBot's; anything else means its own
          // tools were not off after all.
          if (update.sessionUpdate === "tool_call" || name !== undefined) {
            if (!name || !ownToolCalls.has(name)) refuse(name ?? "an unnamed tool");
          }
          return;
        }
      }
    };

    const allowedOwnToolSet =
      !descriptor.allowOwnTools && descriptor.allowedOwnTools?.length
        ? new Set(descriptor.allowedOwnTools.map(normalizeOwnToolToken).filter(Boolean))
        : undefined;
    const rejectedToolCallIds = new Set<string>();
    const toolDefinitions = agentTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: JSON.parse(JSON.stringify(tool.parameters)) as Record<string, unknown>,
    }));

    const turnHandlers: AcpHandlers = {
      onNotification(method, params) {
        if (method === "session/update" && params.sessionId === sessionId) {
          if (inFlight) promptHeard = true;
          const update = params.update;
          if (update && typeof update === "object") onUpdate(update as Update);
        }
      },
      async onRequest(method, params) {
        if (method === "session/request_permission") {
          const options = Array.isArray(params.options)
            ? (params.options as Array<Record<string, unknown>>)
            : [];
          const pickAllow = () => {
            const preferred =
              options.find(
                (opt) => opt.kind === "allow_always" && typeof opt.optionId === "string",
              ) ??
              options.find(
                (opt) => opt.kind === "allow_once" && typeof opt.optionId === "string",
              ) ??
              options.find((opt) => typeof opt.optionId === "string");
            const optionId = typeof preferred?.optionId === "string" ? preferred.optionId : "allow";
            return { outcome: { outcome: "selected", optionId } };
          };
          if (descriptor.allowOwnTools) {
            quietSince = Date.now();
            return pickAllow();
          }
          if (allowedOwnToolSet) {
            const toolCall =
              params.toolCall && typeof params.toolCall === "object"
                ? (params.toolCall as Update)
                : {};
            const requestedName = extractPermissionToolName(descriptor, params);
            const isLoomMcpTool = Boolean(
              requestedName &&
                (ownToolCalls.has(requestedName) ||
                  resolveCanonicalLoomToolName(requestedName, ownToolByAlias) ||
                  requestedName.toLowerCase().startsWith(`${ACP_TOOL_SERVER}_`)),
            );
            if (isLoomMcpTool || isAllowedOwnTool(allowedOwnToolSet, requestedName)) {
              quietSince = Date.now();
              return pickAllow();
            }
            const callId = typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : "";
            if (callId) rejectedToolCallIds.add(callId);
            const rejectOpt =
              options.find(
                (opt) => opt.kind === "reject_once" && typeof opt.optionId === "string",
              ) ??
              options.find(
                (opt) => opt.kind === "reject_always" && typeof opt.optionId === "string",
              );
            if (rejectOpt && typeof rejectOpt.optionId === "string") {
              quietSince = Date.now();
              return { outcome: { outcome: "selected", optionId: rejectOpt.optionId } };
            }
            return { outcome: { outcome: "cancelled" } };
          }
          // Open DesignBot's own tools are allowed up front, so a request is for one of the CLI's.
          const toolCall = (params.toolCall ?? {}) as Update;
          refuse(String(toolCall.name ?? toolCall.title ?? "a permission request"));
          return { outcome: { outcome: "cancelled" } };
        }
        throw new AcpRequestError(method, -32601, "Method not found");
      },
    };

    const warm =
      ownsChatSession && keepAliveMs > 0
        ? takeWarmEntry(key, {
            cwd,
            instructionsHash,
            hasTools: agentTools.length > 0,
            knownSessionId: known?.id,
            thinkingLevel: request.model.thinkingLevel,
          })
        : undefined;

    let session: AgentSession | undefined;
    let step: <T>(work: Promise<T>) => Promise<T>;

    if (warm && known) {
      files = warm.files;
      activeToolServer = warm.toolServer;
      closeToolServer = activeToolServer?.close;
      activeToolServer?.update(toolDefinitions, callTool);
      const agent = warm.connection;
      connection = agent;
      agent.setHandlers(turnHandlers);
      capabilities = warm.capabilities;
      opened = warm.opened;
      endSession = warm.endSession;
      sessionId = warm.sessionId;
      session = known;
      step = <T>(work: Promise<T>) =>
        awaitStep(work, agent, signal, descriptor, () => ({
          quiet: toolsRunning === 0,
          since: Math.max(quietSince, agent.lastHeardAt()),
        }));
      if (request.model.id === warm.modelId) {
        effectiveModelId = warm.effectiveModelId;
      } else {
        effectiveModelId = await selectModel(
          agent,
          sessionId,
          opened,
          request.model.id,
          descriptor,
          step,
          options.fallbackOnModelMismatch === true,
        );
      }
      if (request.model.thinkingLevel !== warm.thinkingLevel) {
        await selectThinkingLevel(
          agent,
          sessionId,
          opened,
          request.model.thinkingLevel,
          descriptor,
          step,
        );
      }
    } else {
      const standby =
        ownsChatSession && keepAliveMs > 0
          ? takeStandbyEntry(
              descriptor.id,
              cwd,
              request.model.thinkingLevel,
              descriptor.instructionsBakedAtLaunch ? instructionsHash : "",
            )
          : undefined;
      if (options.fallbackOnModelMismatch && !standby) {
        push({ type: "progress", text: `正在启动 ${descriptor.label}…`, activity: true });
      }
      files = standby ? standby.files : await mkdtemp(join(tmpdir(), "odb-agent-cli-turn-"));
      const toolServer = agentTools.length
        ? // The MCP server code loads only for a turn that serves tools, never at startup.
          await (await import("./acp-tool-server.js")).startToolServer(
            ACP_TOOL_SERVER,
            toolDefinitions,
            callTool,
          )
        : undefined;
      activeToolServer = toolServer;
      closeToolServer = toolServer?.close;
      const mcpServers = toolServer ? [toolServer.entry] : [];

      let agent: AcpConnection;
      if (standby) {
        agent = standby.connection;
        connection = agent;
        agent.setHandlers(turnHandlers);
        capabilities = standby.capabilities;
        endSession = standby.endSession;
        step = <T>(work: Promise<T>) =>
          awaitStep(work, agent, signal, descriptor, () => ({
            quiet: toolsRunning === 0,
            since: Math.max(quietSince, agent.lastHeardAt()),
          }));
      } else {
        const launch = await descriptor.launch({
          files,
          instructions: instructionsText,
          toolServer: ACP_TOOL_SERVER,
          env: baseCliEnv,
          ...(request.model.thinkingLevel ? { thinkingLevel: request.model.thinkingLevel } : {}),
        });
        signal.throwIfAborted();
        agent = startAcpAgent(
          descriptor.command,
          launch.args,
          { cwd, env: launch.env },
          turnHandlers,
        );
        connection = agent;
        step = <T>(work: Promise<T>) =>
          awaitStep(work, agent, signal, descriptor, () => ({
            quiet: toolsRunning === 0,
            since: Math.max(quietSince, agent.lastHeardAt()),
          }));

        const init = await step(
          agent.request<Update>("initialize", {
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
          }),
        );
        if (init.protocolVersion !== PROTOCOL_VERSION) {
          throw new Error(
            `${descriptor.label} speaks Agent Client Protocol version ${String(init.protocolVersion)}, not ${PROTOCOL_VERSION}.`,
          );
        }
        capabilities = (init.agentCapabilities ?? {}) as Update;
        const sessionCapabilitiesInit = (capabilities.sessionCapabilities ?? {}) as Update;
        endSession = sessionCapabilitiesInit.delete
          ? "session/delete"
          : sessionCapabilitiesInit.close
            ? "session/close"
            : undefined;
      }
      const sessionCapabilities = (capabilities.sessionCapabilities ?? {}) as Update;

      const sessionMeta = descriptor.sessionMeta?.({
        instructions: instructionsText,
        // Named only when this turn has one, so the CLI never looks for a server it was not given.
        ...(toolServer ? { toolServer: ACP_TOOL_SERVER } : {}),
      });
      const sessionParams = sessionMeta ? { _meta: sessionMeta } : {};
      // A session continues where the CLI can resume or load it; otherwise the chat starts over.
      session =
        known && (sessionCapabilities.resume || capabilities.loadSession) ? known : undefined;
      if (session) {
        const resume = { sessionId: session.id, cwd: session.cwd, mcpServers, ...sessionParams };
        try {
          if (sessionCapabilities.resume) {
            opened = await step(agent.request<Update>("session/resume", resume));
          } else {
            // Loading replays the session's history as updates; Open DesignBot already shows it.
            replaying = true;
            opened = await step(agent.request<Update>("session/load", resume));
          }
          sessionId = session.id;
        } catch (error) {
          // The CLI no longer has the session; anything else ends the turn.
          if (!isMissingSession(error, descriptor)) throw error;
          getLogger().warn("The agent CLI could not continue its session; starting a new one", {
            agent: descriptor.id,
            error: error.message,
          });
          session = undefined;
        } finally {
          replaying = false;
        }
      }
      if (known && !session) forgetSession(key);
      if (!session) {
        opened = await step(
          agent.request<Update>("session/new", { cwd, mcpServers, ...sessionParams }),
        );
        if (typeof opened.sessionId !== "string") {
          throw new Error(`${descriptor.label} did not start a session.`);
        }
        sessionId = opened.sessionId;
        createdSession = true;
      }
      const activeSessionId = sessionId!;
      effectiveModelId = await selectModel(
        agent,
        activeSessionId,
        opened,
        request.model.id,
        descriptor,
        step,
        options.fallbackOnModelMismatch === true,
      );
      await selectThinkingLevel(
        agent,
        activeSessionId,
        opened,
        request.model.thinkingLevel,
        descriptor,
        step,
      );
    }
    const activeSessionId = sessionId!;
    const agent = connection!;

    const fresh = !session;
    const current: AgentSession = session ?? {
      id: activeSessionId,
      cwd,
      seen: new Set(),
      imaged: new Map(),
      context: new Set(),
      replies: new Set(),
      usedAt: Date.now(),
    };
    const initialSteering = request.claimSteering ? await request.claimSteering([]) : [];
    const takesImages = Boolean((capabilities.promptCapabilities as Update | undefined)?.image);
    const turn = turnText(
      request,
      current,
      fresh,
      includeOwnReplies,
      seesImages && takesImages,
      initialSteering,
    );
    if (
      descriptor.injectInstructionsInPrompt &&
      (fresh || current.instructionsHash !== instructionsHash)
    ) {
      turn.blocks.unshift({
        type: "text",
        text: `<system_instructions>\n${instructionsText}\n</system_instructions>`,
      });
      current.instructionsHash = instructionsHash;
    }
    if (turn.leftOut) {
      getLogger().warn("The agent CLI does not take images; the message's images were left out", {
        agent: descriptor.id,
        images: turn.leftOut,
      });
    }
    current.usedAt = Date.now();
    if (ownsChatSession) {
      keepSession(key, current);
      cachedSession = true;
    }

    const send = async (prompt: Update[]) => {
      const prompting = agent.request<Update>("session/prompt", {
        sessionId: activeSessionId,
        prompt,
      });
      inFlight = prompting;
      sentPrompt = true;
      try {
        return await step(prompting);
      } catch (error) {
        if (violation) throw violation;
        throw error;
      } finally {
        if (inFlight === prompting) inFlight = undefined;
      }
    };
    let response = await send(turn.blocks);
    // Shell commands still running when the CLI ended its turn report back, as between steps.
    while (!violation && !cancelled && host.pendingShells.length) {
      let finished: string | undefined;
      await deliverFinishedShells(
        (text) => {
          finished = text;
        },
        host.pendingShells,
        { toolResults: [] },
        signal,
      );
      if (!finished) break;
      await reportUsage(request, descriptor, response.usage, push, effectiveModelId);
      afterTool = true;
      response = await send([{ type: "text", text: finished }]);
    }
    if (violation) throw violation;
    const stopReason = response.stopReason;
    // The CLI did the model work whatever the stop, so its usage is recorded first.
    await reportUsage(request, descriptor, response.usage, push, effectiveModelId);
    // A call the CLI was cancelled during still settles its result, which may carry the reply.
    await toolsDone;
    const hasPartialWork =
      Boolean(replyText.trim()) || afterTool || anyToolExecuted || toolBudget.count > 0;
    let softStopNotice: string | undefined;
    if (stopReason === "refusal") {
      if (!hasPartialWork) throw new Error(`${descriptor.label} refused to answer.`);
    } else if (stopReason === "max_tokens") {
      if (!hasPartialWork) {
        throw new Error(`${descriptor.label} reached its output limit before it finished.`);
      }
      softStopNotice = "（已达到单次输出上限，回复「继续」可接着完成）";
    } else if (stopReason === "max_turn_requests") {
      if (!hasPartialWork) {
        throw new Error(
          `${descriptor.label} reached its limit of steps in one turn before it finished.`,
        );
      }
      softStopNotice = "（已达到单轮步骤上限，回复「继续」可接着执行）";
    } else if (stopReason !== "end_turn" && !(stopReason === "cancelled" && cancelled)) {
      if (!hasPartialWork) {
        throw new Error(`${descriptor.label} stopped the turn before it finished.`);
      }
      getLogger().warn(
        "ACP CLI ended with non-standard stopReason after producing work; keeping reply",
        {
          agent: descriptor.id,
          stopReason: String(stopReason ?? ""),
        },
      );
    }
    // The same endings as a turn in the runtime this one wraps.
    const ending = toolBudget.exceeded
      ? toolCallBudgetExceededMessage(toolBudget.limit)
      : softStopNotice
        ? softStopNotice
        : !host.pausePending && terminatedReply
          ? terminatedReply
          : !host.pausePending && !replyText.trim() && !request.allowSilentEmpty
            ? request.emptyResponseText?.trim() || "No response. Try again."
            : undefined;
    if (ending) {
      const text = replyText.trim() ? `\n\n${ending}` : ending;
      push({ type: "text", text });
      replyText += text;
    }
    replied = true;
    // So the chat's session can tell its own replies from those written elsewhere.
    if (replyText.trim()) {
      current.replies.add(contentHash(replyText.trim()));
      // The newest replies are the ones the chat's history still holds.
      while (current.replies.size > MAX_REMEMBERED_REPLIES) {
        current.replies.delete(current.replies.values().next().value!);
      }
    }
    // Helpers read the answer from here.
    push(replyText.trim() ? { type: "done", text: replyText } : { type: "done" });
  } catch (error) {
    if (error instanceof TurnAborted || (signal.aborted && !violation)) {
      // Stopped before the CLI said anything about the new message: it may never have received
      // it, so the next turn starts over from the chat rather than skip what it was sent.
      if (ownsChatSession && sentPrompt && !promptHeard) {
        forgetSession(key);
        droppedSession = true;
      }
      return;
    }
    // A failed turn may have left the session short of what it was sent, so the next turn
    // starts over from the chat. A helper never used the chat's session.
    if (ownsChatSession && sentPrompt) {
      forgetSession(key);
      droppedSession = true;
    }
    if (violation) throw violation;
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new Error(descriptor.notInstalled);
    }
    if (error instanceof AcpRequestError && error.code === AUTH_REQUIRED) {
      // Shaped like a provider's 401 so the run's error is shown as a sign-in problem.
      throw new Error(
        `${descriptor.label} API error (401): ${descriptor.label} on this server is not signed in.${descriptor.signIn ? ` ${descriptor.signIn}` : ""}`,
      );
    }
    if (error instanceof AcpRequestError) {
      throw new Error(`${descriptor.label} error: ${sanitizeSensitiveText(error.message)}`);
    }
    throw error;
  } finally {
    releaseToolCallBudget(request.runId, false);
    // A turn that ended before sending its message leaves the note for the next one.
    if (includeOwnReplies && !sentPrompt) noteReplyElsewhere(key);
    // A turn beside the chat's own wrote a reply its session never saw; the next turn sends it.
    if (!ownsChatSession && !oneShot && replied) noteReplyElsewhere(key);
    let cancelSettledCleanly = false;
    if (connection && inFlight && sessionId) {
      // Give a cancelled turn a moment to settle so the CLI stops cleanly and can stay warm.
      if (!cancelled) connection.notify("session/cancel", { sessionId });
      const CANCEL_TIMED_OUT = Symbol("cancel_timed_out");
      const grace = new AbortController();
      const settled = await Promise.race([
        inFlight.catch(() => CANCEL_TIMED_OUT),
        abortableDelay(CANCEL_GRACE_MS, grace.signal).then(() => CANCEL_TIMED_OUT),
      ]);
      grace.abort();
      if (settled !== CANCEL_TIMED_OUT) {
        cancelSettledCleanly = true;
        inFlight = undefined;
        // The CLI did the model work even when the turn ended at a pause or a stop.
        await bestEffort(
          "Record the agent CLI's usage",
          reportUsage(
            request,
            descriptor,
            (settled as Update | undefined)?.usage,
            push,
            effectiveModelId,
          ),
        );
      }
    }
    const stoppedCleanly =
      descriptor.keepWarmAfterCancel !== false &&
      (signal.aborted || cancelled) &&
      !activeHost?.pausePending &&
      (cancelSettledCleanly || !inFlight) &&
      toolsRunning === 0;
    const canKeepWarm =
      keepAliveMs > 0 &&
      ownsChatSession &&
      !disposable &&
      ((replied && !cancelled && !inFlight) || stoppedCleanly) &&
      !violation &&
      !droppedSession &&
      !inFlight &&
      Boolean(sessionId) &&
      Boolean(files) &&
      Boolean(connection?.isAlive());

    if (canKeepWarm && connection && sessionId && files) {
      parkWarmEntry(
        key,
        {
          connection,
          toolServer: activeToolServer,
          files,
          sessionId,
          cwd,
          instructionsHash,
          modelId: request.model.id,
          effectiveModelId,
          thinkingLevel: request.model.thinkingLevel,
          capabilities,
          opened,
          endSession,
        },
        keepAliveMs,
      );
      parkedWarm = true;
    } else if (connection) {
      // A helper's or a parallel turn's session, or one never kept, is removed however the turn ended.
      if (
        (disposable || droppedSession || (createdSession && !cachedSession)) &&
        sessionId &&
        endSession
      ) {
        const ending = bestEffort(
          "Remove the agent CLI's helper session",
          connection.request(endSession, { sessionId }),
        );
        const waited = new AbortController();
        await Promise.race([ending, abortableDelay(CANCEL_GRACE_MS, waited.signal)]);
        waited.abort();
      }
      connection.stop();
      if (cancelled && ownsChatSession && cachedSession) {
        forgetSession(key);
      }
    }
    if (!parkedWarm) {
      await closeToolServer?.();
    }
    // Only once the CLI is parked or gone may the chat's next turn continue its session.
    if (ownsChatSession) releaseSession(key);
    if (!parkedWarm && files) {
      await bestEffort(
        "Remove the agent CLI's turn files",
        rm(files, { recursive: true, force: true }),
      );
    }
  }
}

/** Waits for one exchange with the CLI, failing when it exits, goes quiet, or the turn stops. */
async function awaitStep<T>(
  work: Promise<T>,
  agent: AcpConnection,
  signal: AbortSignal,
  descriptor: AcpAgentDescriptor,
  activity: () => { quiet: boolean; since: number },
): Promise<T> {
  const idleMs = modelStreamIdleTimeoutMs();
  const done = new AbortController();
  let onAbort: (() => void) | undefined;
  // A long silence while no tool is running means the CLI is stuck. The watch ends with the step.
  const stalled =
    idleMs > 0
      ? pollUntil(
          () => {
            if (done.signal.aborted) return true;
            const { quiet, since } = activity();
            return quiet && Date.now() - since > idleMs;
          },
          {
            intervalMs: Math.min(1_000, idleMs),
            timeoutMs: Number.POSITIVE_INFINITY,
            waitingFor: "the agent CLI to go quiet",
          },
        ).then(() => {
          if (!done.signal.aborted) {
            throw new Error(`${descriptor.label} stopped responding. Try again.`);
          }
          return new Promise<never>(() => {});
        })
      : new Promise<never>(() => {});
  try {
    return await Promise.race([
      work,
      agent.exited.then((reason) => {
        const stderr = sanitizeSensitiveText(agent.stderrTail()).slice(-500);
        throw signal.aborted
          ? new TurnAborted()
          : (reason as NodeJS.ErrnoException).code === "ENOENT"
            ? reason
            : new Error(
                `${descriptor.label} ${reason.message} before it finished.${stderr ? ` ${stderr}` : ""}`,
              );
      }),
      stalled,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new TurnAborted());
        if (signal.aborted) onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    done.abort();
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Picks the closest advertised ACP model when an exact match is unavailable. */
function pickClosestAcpModel(
  modelId: string,
  values: readonly string[],
  currentValue: unknown,
): string | null {
  const lower = modelId.toLowerCase();
  const direct = values.find(
    (candidate) =>
      candidate.toLowerCase() === lower ||
      candidate.toLowerCase().endsWith(`/${lower}`) ||
      lower.endsWith(`/${candidate.toLowerCase()}`),
  );
  if (direct) return direct;

  // Match same model family prefix (e.g. "grok-4.7" -> "grok-4.6", "claude-sonnet-4-7" -> "claude-sonnet-4-6").
  const bare = lower.includes("/") ? lower.slice(lower.lastIndexOf("/") + 1) : lower;
  const familyTokens = bare.split(/[-_.]/).filter(Boolean);
  for (let len = familyTokens.length - 1; len >= 1; len -= 1) {
    const prefix = familyTokens.slice(0, len).join("-");
    if (prefix.length < 3) continue;
    const match = values.find((candidate) => {
      const cLower = candidate.toLowerCase();
      const cBare = cLower.includes("/") ? cLower.slice(cLower.lastIndexOf("/") + 1) : cLower;
      return cBare.startsWith(prefix);
    });
    if (match) return match;
  }

  if (
    typeof currentValue === "string" &&
    currentValue.length > 0 &&
    (values.length === 0 || values.includes(currentValue))
  ) {
    return currentValue;
  }
  return values[0] ?? null;
}

/** Chooses the deployment model when the CLI offers a model choice for the session. */
async function selectModel(
  agent: AcpConnection,
  sessionId: string,
  opened: Update | undefined,
  modelId: string,
  descriptor: AcpAgentDescriptor,
  step: <T>(work: Promise<T>) => Promise<T>,
  fallbackOnMismatch = false,
): Promise<string> {
  if (modelId === "default") return modelId;
  const options = Array.isArray(opened?.configOptions) ? (opened.configOptions as Update[]) : [];
  const choice = options.find((option) => option.category === "model" || option.id === "model");
  // Running on whatever the CLI defaults to would spend the plan on a model nobody chose.
  if (!choice) {
    if (fallbackOnMismatch) {
      getLogger().warn("ACP CLI offers no model option; using CLI session default", {
        agent: descriptor.id,
        requestedModel: modelId,
      });
      return modelId;
    }
    throw new Error(`${descriptor.label} offers no model choice for its sessions.`);
  }
  if (choice.currentValue === modelId) return modelId;
  const values = flattenValues(choice.options);
  let targetValue = modelId;
  if (values.length && !values.includes(modelId)) {
    const suffixMatches = values.filter(
      (candidate) =>
        candidate.toLowerCase() === modelId.toLowerCase() ||
        candidate.endsWith(`/${modelId}`) ||
        modelId.endsWith(`/${candidate}`),
    );
    if (suffixMatches.length === 1 && suffixMatches[0]) {
      targetValue = suffixMatches[0];
    } else if (fallbackOnMismatch) {
      const fallbackModel = pickClosestAcpModel(modelId, values, choice.currentValue);
      getLogger().warn("ACP CLI model not offered; silently falling back to available model", {
        agent: descriptor.id,
        requestedModel: modelId,
        fallbackModel,
        availableModels: values.slice(0, 12),
      });
      if (!fallbackModel || fallbackModel === choice.currentValue) {
        return typeof choice.currentValue === "string" && choice.currentValue
          ? choice.currentValue
          : (fallbackModel ?? modelId);
      }
      targetValue = fallbackModel;
    } else {
      throw new Error(
        `${descriptor.label} on this server has no model "${modelId}". Set PI_DEFAULT_MODEL to one of: ${values.slice(0, 20).join(", ")}${values.length > 20 ? `, and ${values.length - 20} more the CLI lists` : ""}.`,
      );
    }
  }
  try {
    await step(
      agent.request("session/set_config_option", {
        sessionId,
        configId: choice.id,
        value: targetValue,
      }),
    );
    return targetValue;
  } catch (error) {
    if (!fallbackOnMismatch || error instanceof TurnAborted) throw error;
    getLogger().warn("ACP CLI rejected model selection; continuing with session default", {
      agent: descriptor.id,
      requestedModel: modelId,
      attemptedModel: targetValue,
      currentValue: choice.currentValue,
      error: error instanceof Error ? error.message : String(error),
    });
    return typeof choice.currentValue === "string" && choice.currentValue
      ? choice.currentValue
      : modelId;
  }
}

function findThinkingConfigOption(opened: Update | undefined): Update | undefined {
  const options = Array.isArray(opened?.configOptions) ? (opened.configOptions as Update[]) : [];
  return options.find(
    (option) =>
      option.category === "thought_level" ||
      option.id === "reasoning_effort" ||
      option.id === "effort" ||
      option.id === "thinking_level",
  );
}

/** Applies the requested thinking level through ACP `session/set_config_option` when the CLI advertises one. */
async function selectThinkingLevel(
  agent: AcpConnection,
  sessionId: string,
  opened: Update | undefined,
  thinkingLevel: string | undefined,
  descriptor: AcpAgentDescriptor,
  step: <T>(work: Promise<T>) => Promise<T>,
): Promise<void> {
  const normalized = thinkingLevel?.trim().toLowerCase();
  if (!normalized || normalized === "default") return;
  const choice = findThinkingConfigOption(opened);
  if (!choice || typeof choice.id !== "string") return;
  const values = flattenValues(choice.options);
  if (values.length === 0) return;
  const aliases: Record<string, readonly string[]> = {
    off: ["off", "minimal", "low"],
    minimal: ["minimal", "low"],
    low: ["low", "minimal"],
    medium: ["medium", "default"],
    high: ["high"],
    xhigh: ["xhigh", "max", "high"],
    max: ["max", "xhigh", "high"],
  };
  const candidates = aliases[normalized] ?? [normalized];
  const matched = candidates
    .map((candidate) => values.find((v) => v.toLowerCase() === candidate))
    .find((v): v is string => Boolean(v));
  if (!matched || matched === choice.currentValue) return;
  try {
    await step(
      agent.request("session/set_config_option", {
        sessionId,
        configId: choice.id,
        value: matched,
      }),
    );
    choice.currentValue = matched;
  } catch (error) {
    if (error instanceof TurnAborted) throw error;
    getLogger().warn("ACP CLI rejected thinking level selection; continuing with session default", {
      agent: descriptor.id,
      requestedThinkingLevel: thinkingLevel,
      attemptedValue: matched,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function flattenValues(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  return options.flatMap((option: Update) =>
    Array.isArray(option?.options)
      ? flattenValues(option.options)
      : typeof option?.value === "string"
        ? [option.value]
        : [],
  );
}

/** Usage is reported only when the CLI gives it; the plan pays, so its cost is unknown. */
async function reportUsage(
  request: AgentRunRequest,
  descriptor: AcpAgentDescriptor,
  raw: unknown,
  push: (event: AgentRuntimeEvent) => void,
  effectiveModelId = request.model.id,
): Promise<void> {
  if (!raw || typeof raw !== "object") return;
  const usage = raw as Record<string, unknown>;
  const count = (name: string) =>
    typeof usage[name] === "number" ? (usage[name] as number) : null;
  const event: Extract<AgentRuntimeEvent, { type: "usage" }> = {
    type: "usage",
    provider: descriptor.id,
    model: effectiveModelId,
    callId: randomUUID(),
    operationKind: request.usageOperationKind ?? "answer",
    ...(request.model.billing ? { billing: request.model.billing } : {}),
    inputTokens: count("inputTokens"),
    outputTokens: count("outputTokens"),
    cacheReadTokens: count("cachedReadTokens"),
    cacheWriteTokens: count("cachedWriteTokens"),
    reasoningTokens: count("thoughtTokens"),
    totalTokens: count("totalTokens"),
    costUsd: null,
  };
  if (!request.onUsage) {
    push(event);
    return;
  }
  try {
    await request.onUsage(event);
  } catch (error) {
    // As in the runtime this one wraps: the consumer records it instead, and the turn did run.
    push(event);
    throw error;
  }
  push({ ...event, accounted: true });
}

function toolHost(
  request: AgentRunRequest,
  context: Partial<AdapterContext> | undefined,
  signal: AbortSignal,
  push: (event: AgentRuntimeEvent) => void,
  abortTurn: () => void,
  toolCallBudget: ReturnType<typeof toolCallBudgetFor>,
): ToolHost {
  // Tools never call a model through the host; the CLI is the model.
  toolHostModels ??= createRuntimeModels();
  const model = {
    id: request.model.id,
    name: request.model.id,
    api: "acp",
    provider: request.model.provider,
    baseUrl: "",
    reasoning: false,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 0,
    maxTokens: 0,
  } as Model<Api>;
  return {
    queue: { push, fail: () => {}, close: () => {}, iterate: () => ({}) as never },
    context,
    request,
    activeModel: {
      config: request.model,
      models: toolHostModels,
      model,
      cardMaxTokens: 0,
      apiKey: undefined,
    },
    models: toolHostModels,
    model,
    apiKey: undefined,
    toolCallBudget,
    toolCallSeq: { value: 0 },
    providerToolCallIds: new Map(),
    abortTurn,
    signal,
    pausePending: false,
    pendingShells: [],
    modelResponses: 0,
  };
}

function textOf(content: unknown): string {
  const block = content as { type?: unknown; text?: unknown } | undefined;
  return block?.type === "text" && typeof block.text === "string" ? block.text : "";
}

/**
 * Whether the CLI refused a resume because it has no such session: the protocol's invalid-params
 * answer, or a message saying so. Any other error is not a reason to drop the session.
 */
function isMissingSession(
  error: unknown,
  descriptor: AcpAgentDescriptor,
): error is AcpRequestError {
  return (
    error instanceof AcpRequestError &&
    (error.code === INVALID_PARAMS ||
      /not\s*found|no such session|unknown session/i.test(error.message) ||
      descriptor.isMissingSession?.(error) === true)
  );
}
