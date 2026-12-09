import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import { validateToolArguments } from "@earendil-works/pi-ai";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
} from "@opendesignbot/adapter-kit";
import { bestEffort, getLogger } from "@opendesignbot/logging";
import { cliEnv, privateFolder, stopProcessTree } from "../../cli-models/cli-process.js";
import type { PersonalCliAccessCheck } from "../../cli-models/personal-access.js";
import {
  mcpErrorResult,
  startToolServer,
  type ToolServer,
  type ToolServerTool,
  toMcpToolResult,
} from "../acp/acp-tool-server.js";
import { sanitizeSensitiveText } from "../pi/pi-runtime-errors.js";
import { modelStreamIdleTimeoutMs } from "../pi/pi-runtime-limits.js";
import { createRuntimeModels } from "../pi/pi-runtime-models.js";
import type { ToolHost } from "../pi/tools/pi-runtime-tools.js";
import {
  createQueue,
  releaseToolCallBudget,
  toAgentTools,
  toolCallBudgetFor,
} from "../pi/tools/pi-runtime-tools.js";
import { fallbackSystemPrompt } from "../runtime.prompt.js";
import type { JsonCliAction, JsonCliDescriptor } from "./json-cli-agent.js";

const SEED_CHARS = 32_000;
const KILL_GRACE_MS = 3_000;
const MAX_JSON_CLI_SESSIONS = 256;

const sessionStore = new Map<string, string>();
const activeRuns = new Map<string, AbortController>();
const workspaceFolder = privateFolder("odb-json-cli-workspaces", false);

function setBoundedSession(key: string, sessionId: string): void {
  sessionStore.delete(key);
  sessionStore.set(key, sessionId);
  while (sessionStore.size > MAX_JSON_CLI_SESSIONS) {
    const oldest = sessionStore.keys().next().value;
    if (!oldest) break;
    sessionStore.delete(oldest);
  }
}

export function resetJsonCliSessionsForTests(): void {
  sessionStore.clear();
  for (const controller of activeRuns.values()) {
    controller.abort();
  }
  activeRuns.clear();
}

function sessionKey(descriptor: JsonCliDescriptor, request: AgentRunRequest): string {
  return `${descriptor.id}:${request.botId}:${request.threadId}:${request.model.id}`;
}

function imageExtension(mimeType: string): string {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("gif")) return "gif";
  return "jpg";
}

function speakerLabel(item: AgentRunRequest["history"][number]): string {
  if (item.speaker) return item.speaker;
  if (item.role === "assistant") return "Assistant";
  if (item.role === "system") return "Note";
  return "User";
}

function buildFreshPrompt(request: AgentRunRequest, instructions: string): string {
  const sections: string[] = [];
  if (instructions.trim()) {
    sections.push(`[Assistant context]\n${instructions.trim()}\n[/Assistant context]`);
  }
  const recentHistory: string[] = [];
  let charBudget = SEED_CHARS;
  for (let index = request.history.length - 1; index >= 0; index -= 1) {
    const item = request.history[index];
    if (!item?.content.trim()) continue;
    const line = `[${speakerLabel(item)}]: ${item.content.trim()}`;
    if (line.length > charBudget && recentHistory.length > 0) break;
    recentHistory.unshift(line);
    charBudget -= line.length;
  }
  if (recentHistory.length > 0) {
    sections.push(`[Recent conversation]\n${recentHistory.join("\n\n")}\n[/Recent conversation]`);
  }
  const userPrefix = request.promptSpeaker ? `[${request.promptSpeaker}]: ` : "";
  sections.push(`${userPrefix}${request.prompt}`);
  return sections.join("\n\n");
}

function linkAbortSignals(
  external: AbortSignal | undefined,
  internal: AbortController,
): () => void {
  if (!external) return () => undefined;
  const onAbort = () => internal.abort(external.reason);
  if (external.aborted) {
    onAbort();
    return () => undefined;
  }
  external.addEventListener("abort", onAbort, { once: true });
  return () => external.removeEventListener("abort", onAbort);
}

function terminateChild(child: ChildProcess): void {
  if (child.killed || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGTERM");
    else child.kill("SIGTERM");
  } catch {
    stopProcessTree(child);
    return;
  }
  const timer = setTimeout(() => {
    stopProcessTree(child);
  }, KILL_GRACE_MS);
  timer.unref?.();
}

let sharedToolHostModels: ReturnType<typeof createRuntimeModels> | undefined;

function createJsonCliToolHost(
  descriptor: JsonCliDescriptor,
  request: AgentRunRequest,
  context: Partial<AdapterContext> | undefined,
  signal: AbortSignal,
  push: (event: AgentRuntimeEvent) => void,
  abortTurn: () => void,
  toolCallBudget: ReturnType<typeof toolCallBudgetFor>,
): ToolHost {
  sharedToolHostModels ??= createRuntimeModels();
  const model = {
    id: request.model.id,
    name: request.model.id,
    api: "json-cli",
    provider: descriptor.id,
    baseUrl: "",
    reasoning: false,
    input: descriptor.acceptsImages ? ["text", "image"] : ["text"],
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
      models: sharedToolHostModels,
      model,
      cardMaxTokens: 0,
      apiKey: undefined,
    },
    models: sharedToolHostModels,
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

export function jsonCliAgentRuntime(
  fallback: AgentRuntime,
  descriptor: JsonCliDescriptor,
  options: {
    accessCheck?: PersonalCliAccessCheck;
    fallbackOnModelMismatch?: boolean;
    resolveCliEnv?: (adapterProviderId: string) => Promise<Record<string, string>>;
  } = {},
): AgentRuntime {
  const describe = () => fallback.describe();

  const abort = async (runId: string) => {
    const active = activeRuns.get(runId);
    if (active) {
      active.abort(new Error("Turn aborted"));
      return;
    }
    await fallback.abort(runId);
  };

  async function* executeAttempt(
    request: AgentRunRequest,
    context: Partial<AdapterContext> | undefined,
    existingSessionId: string | undefined,
    imagePaths: readonly string[],
    turnAbort: AbortController,
    onEmit: () => void,
  ): AsyncGenerator<AgentRuntimeEvent, { hadText: boolean; sessionErrorBeforeText: boolean }> {
    const instructions = request.instructions.trim() || fallbackSystemPrompt(false);
    const cwd = join(
      workspaceFolder(),
      createHash("sha256").update(`${descriptor.id}\0${request.botId}`).digest("hex").slice(0, 24),
    );
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    const extraEnv = (await options.resolveCliEnv?.(descriptor.id)) ?? {};
    const baseEnv = { ...cliEnv(process.env, descriptor.ownEnvNames), ...extraEnv };
    const promptText = existingSessionId
      ? request.promptSpeaker
        ? `[${request.promptSpeaker}]: ${request.prompt}`
        : request.prompt
      : buildFreshPrompt(request, instructions);

    const queue = createQueue();
    const toolBudget = toolCallBudgetFor(request.runId, 0);
    let toolServer: ToolServer | undefined;
    let abortedByTool = false;
    let spawnError: Error | undefined;
    let toolsRunning = 0;
    let lastActivityAt = Date.now();
    const warnIfMcpNeverConnected = (activeServer: ToolServer) => {
      if (abortedByTool || turnAbort.signal.aborted || spawnError) return;
      const mcpStats = activeServer.stats();
      if (mcpStats.requestCount === 0) {
        getLogger().warn("JSON CLI completed without connecting to local ODB MCP tool server", {
          agent: descriptor.id,
          url: activeServer.entry.url,
          hasProxy: Boolean(
            baseEnv.HTTP_PROXY ||
              baseEnv.HTTPS_PROXY ||
              baseEnv.ALL_PROXY ||
              baseEnv.http_proxy ||
              baseEnv.https_proxy ||
              baseEnv.all_proxy,
          ),
        });
      }
    };
    try {
      if (descriptor.supportsMcpTools && request.tools.length > 0 && request.executeTool) {
        const host = createJsonCliToolHost(
          descriptor,
          request,
          context,
          turnAbort.signal,
          (ev) => queue.push(ev),
          () => {
            abortedByTool = true;
            turnAbort.abort(new Error("Turn aborted by tool"));
          },
          toolBudget,
        );
        const agentTools = toAgentTools(request.tools, host);
        const byName = new Map(agentTools.map((tool) => [tool.name, tool]));
        const defs: ToolServerTool[] = agentTools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.parameters as Record<string, unknown>,
        }));
        let toolsDone: Promise<unknown> = Promise.resolve();
        const runTool = async (
          name: string,
          args: Record<string, unknown>,
        ): Promise<CallToolResult> => {
          const tool = byName.get(name);
          if (!tool) return mcpErrorResult(`Unknown tool: ${name}`);
          toolsRunning += 1;
          lastActivityAt = Date.now();
          try {
            const id = randomUUID();
            const prepared = tool.prepareArguments ? tool.prepareArguments(args) : args;
            const validated = validateToolArguments(tool as never, {
              type: "toolCall",
              id,
              name,
              arguments: prepared as never,
            });
            const result = await tool.execute(id, validated, turnAbort.signal);
            return toMcpToolResult(result);
          } catch (error) {
            return mcpErrorResult(
              sanitizeSensitiveText(error instanceof Error ? error.message : String(error)),
            );
          } finally {
            toolsRunning = Math.max(0, toolsRunning - 1);
            lastActivityAt = Date.now();
          }
        };
        toolServer = await startToolServer("odb", defs, (name, args) => {
          const call = toolsDone.then(() => runTool(name, args));
          toolsDone = call;
          return call;
        });
      }

      const invocation = descriptor.buildInvocation({
        prompt: promptText,
        instructions,
        modelId: request.model.id,
        thinkingLevel: request.model.thinkingLevel ?? undefined,
        sessionId: existingSessionId,
        cwd,
        env: baseEnv,
        imagePaths,
        ...(toolServer
          ? {
              mcpServer: {
                name: toolServer.entry.name,
                url: toolServer.entry.url,
                authHeader: toolServer.entry.headers[0]!.value,
              },
            }
          : {}),
      });

      const child = spawn(descriptor.command, invocation.args, {
        cwd,
        env: invocation.env ?? baseEnv,
        stdio: [invocation.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      });

      if (invocation.stdin !== undefined && child.stdin) {
        // Prevent unhandled EPIPE / ERR_STREAM_DESTROYED from crashing the Worker/API process
        // if the CLI binary is missing or exits before reading stdin.
        child.stdin.on("error", () => {});
        child.stdin.write(invocation.stdin, "utf8");
        child.stdin.end();
      }

      const parser = descriptor.createLineParser();
      const key = sessionKey(descriptor, request);
      const MAX_STDERR_BYTES = 16 * 1024;
      let stderrTail = "";
      let lineBuf = "";
      let emittedText = "";
      let cumulativePrefix = "";
      let parsedError: string | undefined;
      let exitedWithError: Error | undefined;
      let idleTimedOut = false;
      let sawFinal = false;
      let postFinalTimer: ReturnType<typeof setTimeout> | undefined;
      lastActivityAt = Date.now();
      let closed = false;

      const pushUsage = async (action: Extract<JsonCliAction, { kind: "usage" }>) => {
        const usageEvent: Extract<AgentRuntimeEvent, { type: "usage" }> = {
          type: "usage",
          provider: descriptor.id,
          model: request.model.id,
          inputTokens: action.inputTokens,
          outputTokens: action.outputTokens,
          ...(action.cacheReadTokens !== undefined
            ? { cacheReadTokens: action.cacheReadTokens }
            : {}),
          ...(action.cacheWriteTokens !== undefined
            ? { cacheWriteTokens: action.cacheWriteTokens }
            : {}),
          costUsd: null,
          ...(request.onUsage ? { accounted: true } : {}),
        };
        if (request.onUsage) {
          await request.onUsage(usageEvent);
        }
        queue.push(usageEvent);
      };

      const emitActions = async (actions: readonly JsonCliAction[]) => {
        for (const action of actions) {
          if (action.kind === "session" && action.sessionId) {
            setBoundedSession(key, action.sessionId);
            continue;
          }
          if (action.kind === "text") {
            if (!action.text) continue;
            if (action.cumulative) {
              if (action.text.startsWith(cumulativePrefix)) {
                const delta = action.text.slice(cumulativePrefix.length);
                cumulativePrefix = action.text;
                if (delta) {
                  emittedText += delta;
                  queue.push({ type: "text", text: delta });
                }
              } else {
                cumulativePrefix = action.text;
                emittedText += action.text;
                queue.push({ type: "text", text: action.text });
              }
            } else {
              emittedText += action.text;
              cumulativePrefix = emittedText;
              queue.push({ type: "text", text: action.text });
            }
            continue;
          }
          if (action.kind === "thinking") {
            queue.push({
              type: "thinking",
              active: action.active,
              ...(action.delta ? { delta: action.delta } : {}),
            });
            continue;
          }
          if (action.kind === "progress" && action.text.trim()) {
            queue.push({ type: "progress", text: action.text.trim(), activity: true });
            continue;
          }
          if (action.kind === "usage") {
            await pushUsage(action);
            continue;
          }
          if (action.kind === "error") {
            parsedError = action.message;
            continue;
          }
          if (action.kind === "final") {
            sawFinal = true;
            if (action.text && !emittedText) {
              emittedText = action.text;
              cumulativePrefix = action.text;
              queue.push({ type: "text", text: action.text });
            }
            if (toolServer) {
              const activeServer = toolServer;
              toolServer = undefined;
              warnIfMcpNeverConnected(activeServer);
              void bestEffort("Close JSON CLI tool server after final event", activeServer.close());
            }
            if (!postFinalTimer && !closed) {
              postFinalTimer = setTimeout(() => {
                if (!closed) terminateChild(child);
              }, 1_500);
              postFinalTimer.unref?.();
            }
            continue;
          }
        }
      };

      let processingChain = Promise.resolve();
      const enqueueLines = (lines: string[]) => {
        processingChain = processingChain
          .then(async () => {
            for (const raw of lines) {
              const trimmed = raw.trim();
              if (!trimmed) continue;
              await emitActions(parser.consumeLine(trimmed));
            }
          })
          .catch((err) => {
            if (!exitedWithError) {
              exitedWithError = err instanceof Error ? err : new Error(String(err));
            }
            terminateChild(child);
          });
      };

      const idleMs = modelStreamIdleTimeoutMs();
      const idleInterval =
        idleMs > 0
          ? setInterval(
              () => {
                if (toolsRunning === 0 && Date.now() - lastActivityAt > idleMs) {
                  idleTimedOut = true;
                  terminateChild(child);
                }
              },
              Math.min(2_000, idleMs),
            )
          : undefined;
      idleInterval?.unref?.();

      const onAbortSignal = () => {
        terminateChild(child);
      };
      if (turnAbort.signal.aborted) {
        terminateChild(child);
      } else {
        turnAbort.signal.addEventListener("abort", onAbortSignal, { once: true });
      }

      child.stdout?.on("data", (chunk: Buffer) => {
        lastActivityAt = Date.now();
        lineBuf += chunk.toString("utf8");
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? "";
        if (lines.length > 0) enqueueLines(lines);
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        lastActivityAt = Date.now();
        stderrTail = (stderrTail + chunk.toString("utf8")).slice(-MAX_STDERR_BYTES);
      });

      child.once("error", (err: NodeJS.ErrnoException) => {
        spawnError = err.code === "ENOENT" ? new Error(descriptor.notInstalled) : err;
        exitedWithError = spawnError;
        closed = true;
        queue.close();
      });

      child.once("close", (code, signal) => {
        const remaining = lineBuf.trim();
        lineBuf = "";
        processingChain = processingChain
          .then(async () => {
            if (remaining) {
              await emitActions(parser.consumeLine(remaining));
            }
            if (parser.finish) {
              await emitActions(parser.finish());
            }
            if (exitedWithError) {
              // Preserve earlier stream/processing error.
            } else if (spawnError) {
              exitedWithError = spawnError;
            } else if (abortedByTool && !context?.signal?.aborted) {
              // Clean pause triggered by a tool (e.g., approval card) — do not mark as run error.
            } else if (turnAbort.signal.aborted) {
              exitedWithError = new Error(`${descriptor.label} run aborted.`);
            } else if (idleTimedOut) {
              exitedWithError = new Error(`${descriptor.label} stopped responding. Try again.`);
            } else if (parsedError && !emittedText) {
              exitedWithError = new Error(sanitizeSensitiveText(parsedError));
            } else if (code !== 0 && code !== null && !sawFinal) {
              const stderr = sanitizeSensitiveText(stderrTail).slice(-600);
              const detail = parsedError ? sanitizeSensitiveText(parsedError) : stderr;
              exitedWithError = new Error(
                detail ||
                  `${descriptor.label} exited with code ${code}${signal ? ` (${signal})` : ""}.`,
              );
            } else if (parsedError) {
              exitedWithError = new Error(sanitizeSensitiveText(parsedError));
            }
          })
          .catch((err) => {
            exitedWithError = err instanceof Error ? err : new Error(String(err));
          })
          .finally(() => {
            closed = true;
            queue.close();
          });
      });

      try {
        for await (const event of queue.iterate()) {
          onEmit();
          yield event;
        }
        await processingChain;
      } finally {
        if (idleInterval) clearInterval(idleInterval);
        if (postFinalTimer) clearTimeout(postFinalTimer);
        turnAbort.signal.removeEventListener("abort", onAbortSignal);
        if (!closed) {
          terminateChild(child);
        }
      }

      if (exitedWithError) {
        if (existingSessionId && !emittedText && !turnAbort.signal.aborted && !spawnError) {
          return { hadText: false, sessionErrorBeforeText: true };
        }
        throw exitedWithError;
      }

      yield { type: "done", text: emittedText };
      return { hadText: emittedText.length > 0, sessionErrorBeforeText: false };
    } finally {
      releaseToolCallBudget(request.runId, false);
      if (toolServer) {
        warnIfMcpNeverConnected(toolServer);
        await bestEffort("Close JSON CLI tool server", toolServer.close());
      }
    }
  }

  return {
    describe,
    abort,
    async *run(request, context) {
      if (request.model.provider !== descriptor.id) {
        yield* fallback.run(request, context);
        return;
      }

      if (options.accessCheck) {
        const refusal = await options.accessCheck();
        if (refusal) {
          throw new Error(refusal);
        }
      }

      const turnAbort = new AbortController();
      const unlinkAbort = linkAbortSignals(context?.signal, turnAbort);
      activeRuns.set(request.runId, turnAbort);

      let tempDir: string | undefined;
      const imagePaths: string[] = [];
      let emittedAny = false;
      let failure: unknown;
      try {
        if (descriptor.acceptsImages && request.currentTurnImages?.length) {
          tempDir = await mkdtemp(join(tmpdir(), `odb-${descriptor.id}-`));
          for (let index = 0; index < request.currentTurnImages.length; index += 1) {
            const img = request.currentTurnImages[index];
            if (!img) continue;
            const filePath = join(tempDir, `image-${index}.${imageExtension(img.mimeType)}`);
            await writeFile(filePath, img.data);
            imagePaths.push(filePath);
          }
        }

        const key = sessionKey(descriptor, request);
        const existingSessionId = sessionStore.get(key);
        const markEmitted = () => {
          emittedAny = true;
        };
        try {
          const firstAttempt = yield* executeAttempt(
            request,
            context,
            existingSessionId,
            imagePaths,
            turnAbort,
            markEmitted,
          );

          if (firstAttempt.sessionErrorBeforeText && existingSessionId) {
            sessionStore.delete(key);
            yield* executeAttempt(request, context, undefined, imagePaths, turnAbort, markEmitted);
          }
        } catch (err) {
          failure = err;
        }
      } finally {
        activeRuns.delete(request.runId);
        unlinkAbort();
        if (tempDir) {
          await bestEffort(
            "Clean up JSON CLI temporary image files",
            rm(tempDir, { recursive: true, force: true }),
          );
        }
      }
      if (failure === undefined) return;
      const [backup, ...rest] = request.fallbackModels ?? [];
      if (emittedAny || context?.signal?.aborted || !backup || !request.resolveFallbackModel) {
        throw failure;
      }
      getLogger().warn("The JSON CLI failed; trying the backup model", {
        agent: descriptor.id,
        error: failure instanceof Error ? failure.message : String(failure),
      });
      const resolved = await request.resolveFallbackModel(
        backup.provider,
        backup.id,
        backup.connectionId,
      );
      await request.onModelChange?.(resolved.provider, resolved.id);
      yield* fallback.run(
        {
          ...request,
          model: resolved,
          fallbackModels: rest,
        },
        context,
      );
    },
  };
}
