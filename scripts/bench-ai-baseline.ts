import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import type { AgentRunRequest, AgentRuntime, ConnectorTool } from "@designpod/adapter-kit";
import { buildLoomCanvasMapForPrompt } from "../packages/loom-engine/src/canvas-context.js";
import { streamSimple as streamOpenAiCompletions } from "../packages/adapters/node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js";
import type { Api, Context, Model } from "../packages/adapters/node_modules/@earendil-works/pi-ai/dist/types.js";
import { agentCli } from "../packages/adapters/src/cli-models/agent-clis.js";
import { checkClaudeCode } from "../packages/adapters/src/providers/cli-model/claude-code/cli.js";
import {
  formatSkillsCatalogInstruction,
} from "../packages/core/src/skills/agent-skill.prompt.js";
import {
  DESIGNPOD_PLATFORM_INSTRUCTION,
  userTurnInstructions,
} from "../packages/adapters/src/runs/assembly/run-instructions.prompt.js";
import { selectBuiltinToolsForRun } from "../packages/adapters/src/runs/tools/run-tool-selection.js";
import { acpAgentRuntime, clearWarmAcpPool } from "../packages/adapters/src/runtime/acp/acp-runtime.js";
import { PiAgentRuntime } from "../packages/adapters/src/runtime/pi/pi-runtime.js";
import { createRuntimeModels } from "../packages/adapters/src/runtime/pi/pi-runtime-models.js";
import { loomTools } from "../packages/adapters/src/tools/builtin-loom.tool-definition.js";
import { partitionTools } from "../packages/adapters/src/tools/builtin-tool-bridge.js";
import { BUILTIN_AGENT_SKILLS } from "../packages/adapters/src/tools/builtin-skills.prompt.js";

interface ScenarioResult {
  scenario: string;
  arm: string;
  ok: boolean;
  ttftMs: number | null;
  totalMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  toolCalled: string | null;
  outputPreview: string;
  error?: string;
}

const args = process.argv.slice(2);
function argValue(flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const outPath = argValue("--out");
const onlyFilter = argValue("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
const wantModule = (name: "payload" | "pi" | "cli") => !onlyFilter || onlyFilter.includes(name);

function estTokensFromBytes(bytes: number): number {
  return Math.ceil(bytes / 3.5);
}

function readDeepSeekKey(): string | undefined {
  const fromEnv = process.env.DEEPSEEK_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const hermesEnvPath = join(process.env.HOME || "", ".hermes", ".env");
  if (!existsSync(hermesEnvPath)) return undefined;
  const raw = readFileSync(hermesEnvPath, "utf8");
  const line = raw
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("DEEPSEEK_API_KEY="));
  if (!line) return undefined;
  return line
    .slice("DEEPSEEK_API_KEY=".length)
    .trim()
    .replace(/^['"]|['"]$/g, "");
}

function buildRealisticFullInstructions(tools: readonly ConnectorTool[]): string {
  const skillsLine = formatSkillsCatalogInstruction(
    BUILTIN_AGENT_SKILLS.map((skill) => ({
      name: skill.name,
      description: skill.description,
    })),
  );
  const disabled = new Set<string>();
  const offered = new Set(tools.map((t) => t.name));
  // Mark absent tools disabled just like Loom assembly does for clause pruning
  const clauses = userTurnInstructions({
    botInstructions: "你是 Loom 设计工作室助手，擅长结合画布卡片完成策划、文案、表格、网页与视觉设计交付。",
    groupContext: undefined,
    messagingContext: undefined,
    redactedMemoryContext: undefined,
    redactedScratchpadContext: undefined,
    hasHistoricalContext: false,
    historyRetrievalEnabled: true,
    historyMyChats: false,
    computerInstruction:
      "You have a persistent workspace directory with shell, read_file, write_file, edit_file, list_dir, and grep.",
    pageBrowserAllowed: true,
    workspaceInstruction: "Use Loom canvas tools to read and create structured cards in the active project.",
    agentEnvironmentInstruction: "Workspace ready.",
    botDirectory: undefined,
    pluginLine: undefined,
    agentSkillsLine: skillsLine,
    taughtSkillsLine: undefined,
    replyGuidance: "Reply concisely in the user's language with concrete results.",
    disabledBuiltinTools: disabled,
    offeredFleetTools: offered.has("spawn_bot") ? ["spawn_bot"] : [],
    followUpsOffered: true,
    backgroundHelpersAllowed: true,
  });
  return [
    `[Platform base] ${DESIGNPOD_PLATFORM_INSTRUCTION.slice(0, 600)}`,
    ...clauses,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function selectLoomFullTools(): ConnectorTool[] {
  return selectBuiltinToolsForRun({
    trigger: "chat",
    groupId: null,
    graphicalToolsAllowed: true,
    pageBrowserAllowed: true,
    semanticMemoryEnabled: true,
    semanticMemoryForgets: true,
    semanticMemoryReflects: true,
    historyRetrievalEnabled: true,
    historyMyChats: false,
    mediaImagesEnabled: true,
    mediaVideoEnabled: true,
    fleetManagement: true,
    hasTeammates: true,
    hasGroups: false,
    followUpFromUser: true,
    messagingChannelRun: false,
    ticketBoardEnabled: false,
    paidServicesEnabled: false,
    paymentWalletEnabled: false,
    phoneCallsEnabled: false,
    cloudAgentEnabled: false,
  });
}

function selectNonLoomTools(): ConnectorTool[] {
  const loomSet = new Set(loomTools.map((t) => t.name));
  return selectLoomFullTools().filter((t) => !loomSet.has(t.name));
}

function selectLeanCanvasTools(): ConnectorTool[] {
  const leanNames = new Set(["loom_read_canvas", "loom_upsert_canvas_card", "loom_edit_canvas"]);
  return loomTools.filter((t) => leanNames.has(t.name));
}

function loadSampleCanvasMap(): { mapText: string; source: string } {
  const candidate = resolve(
    process.cwd(),
    "data/loom-workspaces/f9fdc5523575b91995814a0e6dff5543/cmx477cd1lu5gws41xbsbeiot",
  );
  if (existsSync(candidate)) {
    const mapText = buildLoomCanvasMapForPrompt(candidate);
    if (mapText) {
      return { mapText, source: "real-workspace:cmx477cd1lu5gws41xbsbeiot" };
    }
  }
  const fallback = [
    "<loom_canvas_map>",
    "project: 基准测试项目",
    "cards: 12 (text=3, webpage=3, ppt=2, image=2, table=1, video=1)",
    "- card_01 [text] 需求背景与目标",
    "- card_02 [webpage] 首页改版方案 v2",
    "- card_03 [ppt] Q3 产品规划汇报",
    "</loom_canvas_map>",
  ].join("\n");
  return { mapText: fallback, source: "synthetic-fallback" };
}

function runPayloadAudit() {
  const nonLoomTools = selectNonLoomTools();
  const fullTools = selectLoomFullTools();
  const { listed: productionListedTools, deferred: productionDeferredTools } = partitionTools(fullTools);
  const leanCanvasTools = selectLeanCanvasTools();
  const fullInstructions = buildRealisticFullInstructions(fullTools);
  const leanInstructions = "你是 Loom 设计工作室助手。需要操作画布时再调用对应工具，普通问答直接给出简洁回答。";
  const { mapText, source: canvasSource } = loadSampleCanvasMap();

  const nonLoomToolsJson = JSON.stringify(nonLoomTools);
  const loomOnlyJson = JSON.stringify(loomTools);
  const fullToolsJson = JSON.stringify(fullTools);
  const productionListedJson = JSON.stringify(productionListedTools);
  const leanToolsJson = JSON.stringify(leanCanvasTools);

  // Measure CPU overhead of per-turn selection + serialization over 50 iterations
  const tSelect0 = performance.now();
  for (let i = 0; i < 50; i += 1) {
    const selected = selectLoomFullTools();
    JSON.stringify(selected);
  }
  const selectAndSerializeMs = Number(((performance.now() - tSelect0) / 50).toFixed(2));

  const tMap0 = performance.now();
  const candidate = resolve(
    process.cwd(),
    "data/loom-workspaces/f9fdc5523575b91995814a0e6dff5543/cmx477cd1lu5gws41xbsbeiot",
  );
  let canvasMapCpuMs = 0;
  if (existsSync(candidate)) {
    for (let i = 0; i < 20; i += 1) {
      buildLoomCanvasMapForPrompt(candidate);
    }
    canvasMapCpuMs = Number(((performance.now() - tMap0) / 20).toFixed(2));
  }

  return {
    toolCounts: {
      nonLoomSelected: nonLoomTools.length,
      loomToolsTotal: loomTools.length,
      fullLoomSelected: fullTools.length,
      productionListed: productionListedTools.length,
      productionDeferred: productionDeferredTools.length,
      leanCanvasTools: leanCanvasTools.length,
    },
    byteSizes: {
      nonLoomToolsJson: Buffer.byteLength(nonLoomToolsJson),
      loomToolsOnlyJson: Buffer.byteLength(loomOnlyJson),
      fullLoomToolsJson: Buffer.byteLength(fullToolsJson),
      productionListedJson: Buffer.byteLength(productionListedJson),
      leanCanvasToolsJson: Buffer.byteLength(leanToolsJson),
      fullInstructions: Buffer.byteLength(fullInstructions),
      leanInstructions: Buffer.byteLength(leanInstructions),
      canvasMap: Buffer.byteLength(mapText),
      canvasMapSource: canvasSource,
    },
    estimatedTokens: {
      nonLoomTools: estTokensFromBytes(Buffer.byteLength(nonLoomToolsJson)),
      loomToolsOnly: estTokensFromBytes(Buffer.byteLength(loomOnlyJson)),
      fullLoomTools: estTokensFromBytes(Buffer.byteLength(fullToolsJson)),
      productionListed: estTokensFromBytes(Buffer.byteLength(productionListedJson)),
      leanCanvasTools: estTokensFromBytes(Buffer.byteLength(leanToolsJson)),
      fullInstructions: estTokensFromBytes(Buffer.byteLength(fullInstructions)),
      leanInstructions: estTokensFromBytes(Buffer.byteLength(leanInstructions)),
      canvasMap: estTokensFromBytes(Buffer.byteLength(mapText)),
      totalCurrentFullFixedOverhead: estTokensFromBytes(
        Buffer.byteLength(productionListedJson) + Buffer.byteLength(fullInstructions) + Buffer.byteLength(mapText),
      ),
      totalLeanTargetOverhead: estTokensFromBytes(
        Buffer.byteLength(leanToolsJson) + Buffer.byteLength(leanInstructions),
      ),
    },
    cpuMs: {
      selectAndSerialize50Avg: selectAndSerializeMs,
      buildCanvasMap20Avg: canvasMapCpuMs,
    },
    fullInstructions,
    leanInstructions,
    fullTools,
    leanCanvasTools,
    canvasMapText: mapText,
  };
}

function toPiTools(tools: readonly ConnectorTool[]): Context["tools"] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description || tool.label || tool.name,
    parameters: (tool.inputSchema || { type: "object", properties: {} }) as Record<string, unknown>,
  })) as unknown as Context["tools"];
}

function resolveDeepSeekPiModel(): { model: Model<"openai-completions">; apiKey: string } | null {
  const apiKey = readDeepSeekKey();
  if (!apiKey) return null;
  const catalog = createRuntimeModels();
  const card = catalog.getModel("deepseek", "deepseek-chat");
  const model: Model<"openai-completions"> =
    card && card.api === "openai-completions"
      ? (card as Model<"openai-completions">)
      : {
          id: "deepseek-chat",
          name: "DeepSeek Chat",
          api: "openai-completions",
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com",
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 65536,
          maxTokens: 4096,
        };
  return { model, apiKey };
}

async function runNativePiCase(input: {
  scenario: string;
  arm: string;
  model: Model<"openai-completions">;
  apiKey: string;
  systemPrompt: string;
  messages: Context["messages"];
  tools?: readonly ConnectorTool[];
}): Promise<{ result: ScenarioResult; assistantText: string }> {
  const t0 = performance.now();
  let ttftMs: number | null = null;
  let toolCalled: string | null = null;
  let text = "";
  try {
    const context: Context = {
      systemPrompt: input.systemPrompt,
      messages: input.messages,
      ...(input.tools && input.tools.length > 0 ? { tools: toPiTools(input.tools) } : {}),
    };
    const s = streamOpenAiCompletions(input.model, context, {
      apiKey: input.apiKey,
      maxTokens: 512,
      temperature: 0,
    });
    for await (const ev of s) {
      if (
        ttftMs === null &&
        (ev.type === "text_delta" || ev.type === "thinking_delta" || ev.type === "toolcall_start")
      ) {
        ttftMs = Math.round(performance.now() - t0);
      }
      if (ev.type === "text_delta") text += ev.delta;
      if (ev.type === "toolcall_end") {
        toolCalled = ev.toolCall.name;
      }
      if (ev.type === "done") {
        const usage = ev.message.usage;
        if (!text && ev.message.content) {
          text = ev.message.content
            .filter((b): b is { type: "text"; text: string } => b.type === "text")
            .map((b) => b.text)
            .join("");
        }
        return {
          assistantText: text,
          result: {
            scenario: input.scenario,
            arm: input.arm,
            ok: true,
            ttftMs,
            totalMs: Math.round(performance.now() - t0),
            inputTokens: usage.input ?? null,
            outputTokens: usage.output ?? null,
            cacheReadTokens: usage.cacheRead ?? null,
            cacheWriteTokens: usage.cacheWrite ?? null,
            reasoningTokens: null,
            toolCalled,
            outputPreview: (toolCalled ? `[tool:${toolCalled}] ` : "") + text.replace(/\s+/g, " ").slice(0, 80),
          },
        };
      }
      if (ev.type === "error") {
        return {
          assistantText: "",
          result: {
            scenario: input.scenario,
            arm: input.arm,
            ok: false,
            ttftMs,
            totalMs: Math.round(performance.now() - t0),
            inputTokens: null,
            outputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            reasoningTokens: null,
            toolCalled,
            outputPreview: "",
            error: ev.error.errorMessage || "Pi stream error",
          },
        };
      }
    }
    throw new Error("Stream ended without done/error");
  } catch (error) {
    return {
      assistantText: text,
      result: {
        scenario: input.scenario,
        arm: input.arm,
        ok: false,
        ttftMs,
        totalMs: Math.round(performance.now() - t0),
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        reasoningTokens: null,
        toolCalled,
        outputPreview: "",
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

async function runRuntimeCase(input: {
  runtime: AgentRuntime;
  scenario: string;
  arm: string;
  runId: string;
  provider: string;
  modelId: string;
  apiKey?: string;
  instructions: string;
  prompt: string;
  history: AgentRunRequest["history"];
  tools: ConnectorTool[];
  timeoutMs?: number;
}): Promise<{ result: ScenarioResult; assistantText: string }> {
  const t0 = performance.now();
  let ttftMs: number | null = null;
  let text = "";
  let toolCalled: string | null = null;
  let usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
    reasoningTokens: number | null;
  } = {
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningTokens: null,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Benchmark case timeout")), input.timeoutMs ?? 45_000);

  const request: AgentRunRequest = {
    botId: "bench-bot",
    threadId: `bench-thread-${input.arm}`,
    runId: input.runId,
    prompt: input.prompt,
    instructions: input.instructions,
    history: input.history,
    tools: input.tools,
    model: {
      provider: input.provider,
      id: input.modelId,
      ...(input.apiKey ? { apiKey: input.apiKey } : {}),
      thinkingLevel: "off",
      maxTokens: 512,
    },
    executeTool: async (name) => {
      toolCalled = toolCalled ?? name;
      if (name === "loom_read_canvas") {
        return { revision: 1, state: { nodes: [], edges: [] } };
      }
      return { ok: true, id: "card_bench_1", message: "created in benchmark stub" };
    },
  };

  try {
    const events = input.runtime.run(request, {
      operationId: `op-${input.runId}`,
      traceId: `trace-${input.runId}`,
      spaceId: "bench-space",
      userId: "bench-user",
      botId: "bench-bot",
      runId: input.runId,
      signal: controller.signal,
    });
    for await (const ev of events) {
      if (
        ttftMs === null &&
        ((ev.type === "text" && ev.text.length > 0) ||
          ev.type === "tool_call" ||
          ev.type === "tool_step_start")
      ) {
        ttftMs = Math.round(performance.now() - t0);
      }
      if (ev.type === "text") {
        text += ev.text;
      } else if (ev.type === "tool_call") {
        toolCalled = toolCalled ?? ev.name;
      } else if (ev.type === "tool_step_start") {
        toolCalled = toolCalled ?? ev.name;
      } else if (ev.type === "usage") {
        usage = {
          inputTokens: (usage.inputTokens ?? 0) + ev.inputTokens,
          outputTokens: (usage.outputTokens ?? 0) + ev.outputTokens,
          cacheReadTokens:
            ev.cacheReadTokens !== undefined
              ? (usage.cacheReadTokens ?? 0) + ev.cacheReadTokens
              : usage.cacheReadTokens,
          cacheWriteTokens:
            ev.cacheWriteTokens !== undefined
              ? (usage.cacheWriteTokens ?? 0) + ev.cacheWriteTokens
              : usage.cacheWriteTokens,
          reasoningTokens:
            ev.reasoningTokens !== undefined
              ? (usage.reasoningTokens ?? 0) + ev.reasoningTokens
              : usage.reasoningTokens,
        };
      }
    }
    return {
      assistantText: text,
      result: {
        scenario: input.scenario,
        arm: input.arm,
        ok: true,
        ttftMs,
        totalMs: Math.round(performance.now() - t0),
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        reasoningTokens: usage.reasoningTokens,
        toolCalled,
        outputPreview: (toolCalled ? `[tool:${toolCalled}] ` : "") + text.replace(/\s+/g, " ").slice(0, 80),
      },
    };
  } catch (error) {
    return {
      assistantText: text,
      result: {
        scenario: input.scenario,
        arm: input.arm,
        ok: false,
        ttftMs,
        totalMs: Math.round(performance.now() - t0),
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        reasoningTokens: usage.reasoningTokens,
        toolCalled,
        outputPreview: "",
        error: error instanceof Error ? error.message : String(error),
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function runNativeGrokOneShot(scenario: string, prompt: string, modelId = "grok-4.7-build-fast"): Promise<ScenarioResult> {
  const dir = mkdtempSync(join(tmpdir(), "loom-grok-native-"));
  const promptFile = join(dir, "prompt.txt");
  writeFileSync(promptFile, prompt, "utf8");
  const t0 = performance.now();
  let ttftMs: number | null = null;
  let thoughtMs: number | null = null;
  let text = "";
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let cacheReadTokens: number | null = null;
  let cacheWriteTokens: number | null = null;
  let reasoningTokens: number | null = null;

  try {
    return await new Promise<ScenarioResult>((resolvePromise) => {
      const child = spawn(
        "grok",
        [
          "--model",
          modelId,
          "--prompt-file",
          promptFile,
          "--tools",
          "",
          "--deny",
          "*",
          "--permission-mode",
          "dontAsk",
          "--disable-web-search",
          "--no-subagents",
          "--no-plan",
          "--max-turns",
          "2",
          "--output-format",
          "streaming-json",
        ],
        { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
      );
      let stdoutBuf = "";
      let stderrBuf = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
      }, 30_000);
      child.stderr.on("data", (d) => {
        stderrBuf += d.toString();
      });
      child.stdout.on("data", (chunk) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split("\n");
        stdoutBuf = lines.pop() ?? "";
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("{")) continue;
          try {
            const ev = JSON.parse(line) as Record<string, any>;
            if (ev.type === "thought" && thoughtMs === null) {
              thoughtMs = Math.round(performance.now() - t0);
            }
            if (ev.type === "text" && typeof ev.data === "string") {
              if (ttftMs === null) ttftMs = Math.round(performance.now() - t0);
              text += ev.data;
            }
            if ((ev.type === "usage" || ev.type === "end") && ev.usage) {
              inputTokens = ev.usage.input_tokens ?? inputTokens;
              outputTokens = ev.usage.output_tokens ?? outputTokens;
              cacheReadTokens = ev.usage.cache_read_input_tokens ?? cacheReadTokens;
              cacheWriteTokens = ev.usage.cache_creation_input_tokens ?? cacheWriteTokens;
              reasoningTokens = ev.usage.reasoning_tokens ?? reasoningTokens;
            }
          } catch {
            // ignore non-json line
          }
        }
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (stdoutBuf.trim().startsWith("{")) {
          try {
            const ev = JSON.parse(stdoutBuf.trim()) as Record<string, any>;
            if (ev.type === "text" && typeof ev.data === "string") {
              if (ttftMs === null) ttftMs = Math.round(performance.now() - t0);
              text += ev.data;
            }
            if ((ev.type === "usage" || ev.type === "end") && ev.usage) {
              inputTokens = ev.usage.input_tokens ?? inputTokens;
              outputTokens = ev.usage.output_tokens ?? outputTokens;
              cacheReadTokens = ev.usage.cache_read_input_tokens ?? cacheReadTokens;
              cacheWriteTokens = ev.usage.cache_creation_input_tokens ?? cacheWriteTokens;
              reasoningTokens = ev.usage.reasoning_tokens ?? reasoningTokens;
            }
          } catch {
            // ignore
          }
        }
        resolvePromise({
          scenario,
          arm: "Native CLI (grok)",
          ok: code === 0 && Boolean(text.trim()),
          ttftMs: ttftMs ?? thoughtMs,
          totalMs: Math.round(performance.now() - t0),
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          reasoningTokens,
          toolCalled: null,
          outputPreview:
            (thoughtMs ? `[thought@${thoughtMs}ms] ` : "") + text.replace(/\s+/g, " ").slice(0, 80),
          ...(code !== 0 || !text.trim() ? { error: stderrBuf.slice(0, 240) || `exit ${code}` } : {}),
        });
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const payload = runPayloadAudit();
  const piResults: ScenarioResult[] = [];
  const cliResults: ScenarioResult[] = [];
  const diagnostics: Record<string, unknown> = {};

  if (wantModule("pi")) {
    const deepseek = resolveDeepSeekPiModel();
    if (!deepseek) {
      diagnostics.pi = "No DEEPSEEK_API_KEY found; skipped live Pi benchmark";
    } else {
      diagnostics.pi = { provider: deepseek.model.provider, modelId: deepseek.model.id, baseUrl: deepseek.model.baseUrl };
      const piRuntime = new PiAgentRuntime();
      const bareSys = "你是简洁准确的中文助手。";
      const s1Prompt = "用一句话解释什么是首字延迟（TTFT），不超过30字。";
      const s2Prompt = "列出 5 条首页设计自查要点，每条不超过 15 字，用编号列表。";
      const s3Prompt = "在画布上新建一张文字卡片，标题「Q3目标」，内容「核心转化率提升20%」。";
      const s4Prompt = "把它再缩短成 10 个字以内。";

      // S1: Simple Q&A
      const nativeS1 = await runNativePiCase({
        scenario: "S1_simple_qa",
        arm: "Native Pi (Bare)",
        model: deepseek.model,
        apiKey: deepseek.apiKey,
        systemPrompt: bareSys,
        messages: [{ role: "user", content: [{ type: "text", text: s1Prompt }], timestamp: Date.now() }],
      });
      piResults.push(nativeS1.result);

      const leanS1 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S1_simple_qa",
        arm: "Loom Pi (Lean Target)",
        runId: `bench-pi-lean-s1-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.leanInstructions,
        prompt: s1Prompt,
        history: [],
        tools: [],
      });
      piResults.push(leanS1.result);

      const fullS1 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S1_simple_qa",
        arm: "Loom Pi (Current Full)",
        runId: `bench-pi-full-s1-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.fullInstructions,
        prompt: `${s1Prompt}\n\n${payload.canvasMapText}`,
        history: [],
        tools: payload.fullTools,
      });
      piResults.push(fullS1.result);

      // S2: Structured short list
      const nativeS2 = await runNativePiCase({
        scenario: "S2_structured_list",
        arm: "Native Pi (Bare)",
        model: deepseek.model,
        apiKey: deepseek.apiKey,
        systemPrompt: bareSys,
        messages: [{ role: "user", content: [{ type: "text", text: s2Prompt }], timestamp: Date.now() }],
      });
      piResults.push(nativeS2.result);

      const leanS2 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S2_structured_list",
        arm: "Loom Pi (Lean Target)",
        runId: `bench-pi-lean-s2-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.leanInstructions,
        prompt: s2Prompt,
        history: [],
        tools: [],
      });
      piResults.push(leanS2.result);

      const fullS2 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S2_structured_list",
        arm: "Loom Pi (Current Full)",
        runId: `bench-pi-full-s2-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.fullInstructions,
        prompt: `${s2Prompt}\n\n${payload.canvasMapText}`,
        history: [],
        tools: payload.fullTools,
      });
      piResults.push(fullS2.result);

      // S3: Single-step canvas tool call
      const nativeCreateTool = payload.leanCanvasTools.filter((t) => t.name === "loom_upsert_canvas_card");
      const nativeS3 = await runNativePiCase({
        scenario: "S3_canvas_tool_call",
        arm: "Native Pi (Bare)",
        model: deepseek.model,
        apiKey: deepseek.apiKey,
        systemPrompt: bareSys,
        messages: [{ role: "user", content: [{ type: "text", text: s3Prompt }], timestamp: Date.now() }],
        tools: nativeCreateTool,
      });
      piResults.push(nativeS3.result);

      const leanS3 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S3_canvas_tool_call",
        arm: "Loom Pi (Lean Target)",
        runId: `bench-pi-lean-s3-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.leanInstructions,
        prompt: s3Prompt,
        history: [],
        tools: payload.leanCanvasTools,
      });
      piResults.push(leanS3.result);

      const fullS3 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S3_canvas_tool_call",
        arm: "Loom Pi (Current Full)",
        runId: `bench-pi-full-s3-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.fullInstructions,
        prompt: `${s3Prompt}\n\n${payload.canvasMapText}`,
        history: [],
        tools: payload.fullTools,
      });
      piResults.push(fullS3.result);

      // S4: Follow-up turn (prefix cache hit test)
      const nativeS4 = await runNativePiCase({
        scenario: "S4_followup_cache",
        arm: "Native Pi (Bare)",
        model: deepseek.model,
        apiKey: deepseek.apiKey,
        systemPrompt: bareSys,
        messages: [
          { role: "user", content: [{ type: "text", text: s1Prompt }], timestamp: Date.now() - 2000 },
          {
            role: "assistant",
            content: [{ type: "text", text: nativeS1.assistantText || "首字延迟是发出请求到收到第一个字的时间。" }],
            api: deepseek.model.api,
            provider: deepseek.model.provider,
            model: deepseek.model.id,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "stop",
            timestamp: Date.now() - 1000,
          } as any,
          { role: "user", content: [{ type: "text", text: s4Prompt }], timestamp: Date.now() },
        ],
      });
      piResults.push(nativeS4.result);

      const leanS4 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S4_followup_cache",
        arm: "Loom Pi (Lean Target)",
        runId: `bench-pi-lean-s4-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.leanInstructions,
        prompt: s4Prompt,
        history: [
          { role: "user", content: s1Prompt },
          { role: "assistant", content: leanS1.assistantText || "首字延迟是指发出请求到看到第一个字的时间。" },
        ],
        tools: [],
      });
      piResults.push(leanS4.result);

      const fullS4 = await runRuntimeCase({
        runtime: piRuntime,
        scenario: "S4_followup_cache",
        arm: "Loom Pi (Current Full)",
        runId: `bench-pi-full-s4-${Date.now()}`,
        provider: deepseek.model.provider,
        modelId: deepseek.model.id,
        apiKey: deepseek.apiKey,
        instructions: payload.fullInstructions,
        prompt: `${s4Prompt}\n\n${payload.canvasMapText}`,
        history: [
          { role: "user", content: `${s1Prompt}\n\n${payload.canvasMapText}` },
          { role: "assistant", content: fullS1.assistantText || "首字延迟是指从发送请求到屏幕出现第一个字的时间。" },
        ],
        tools: payload.fullTools,
      });
      piResults.push(fullS4.result);
    }
  }

  if (wantModule("cli")) {
    // Audit Claude Code version gate without crashing
    try {
      await checkClaudeCode(process.cwd());
      diagnostics.claudeCodeGate = { ok: true };
    } catch (error) {
      diagnostics.claudeCodeGate = {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    const grokDescriptor = agentCli("grok-cli");
    if (grokDescriptor) {
      try {
        const s1Prompt = "用一句话解释什么是首字延迟（TTFT），不超过30字。";
        const s3Prompt = "在画布上新建一张文字卡片，标题「Q3目标」，内容「核心转化率提升20%」。";
        const s4Prompt = "把它再缩短成 10 个字以内。";

        const grokModelId = "grok-4.7-build-fast";
        cliResults.push(await runNativeGrokOneShot("S1_simple_qa", s1Prompt, grokModelId));

        const stubFallback: AgentRuntime = {
          describe: () => ({ id: "stub", contractVersion: "1", adapterVersion: "0", capabilities: {} }),
          abort: async () => {},
          async *run() {
            throw new Error("Should not hit fallback");
          },
        };
        const grokAcp = acpAgentRuntime(stubFallback, grokDescriptor, {
          accessCheck: async () => undefined,
          keepAliveMs: 60_000,
        });

        // Cold ACP start with full Loom tools mounted over MCP
        const acpCold = await runRuntimeCase({
          runtime: grokAcp,
          scenario: "S1_simple_qa",
          arm: "Loom ACP (grok-cli Cold + Full Tools)",
          runId: `bench-acp-cold-${Date.now()}`,
          provider: "grok-cli",
          modelId: grokModelId,
          instructions: payload.leanInstructions,
          prompt: s1Prompt,
          history: [],
          tools: payload.fullTools,
          timeoutMs: 60_000,
        });
        cliResults.push(acpCold.result);

        // Warm ACP pool reuse immediately after cold run
        const acpWarm = await runRuntimeCase({
          runtime: grokAcp,
          scenario: "S4_followup_cache",
          arm: "Loom ACP (grok-cli Warm Pool Reuse)",
          runId: `bench-acp-warm-${Date.now()}`,
          provider: "grok-cli",
          modelId: grokModelId,
          instructions: payload.leanInstructions,
          prompt: s4Prompt,
          history: [
            { role: "user", content: s1Prompt },
            { role: "assistant", content: acpCold.assistantText || "首字延迟是从发请求到见首字的时间。" },
          ],
          tools: payload.fullTools,
          timeoutMs: 60_000,
        });
        cliResults.push(acpWarm.result);

        // Canvas tool call over ACP MCP bridge
        const acpTool = await runRuntimeCase({
          runtime: grokAcp,
          scenario: "S3_canvas_tool_call",
          arm: "Loom ACP (grok-cli Tool over MCP)",
          runId: `bench-acp-tool-${Date.now()}`,
          provider: "grok-cli",
          modelId: grokModelId,
          instructions: payload.leanInstructions,
          prompt: s3Prompt,
          history: [],
          tools: payload.leanCanvasTools,
          timeoutMs: 60_000,
        });
        cliResults.push(acpTool.result);
      } finally {
        clearWarmAcpPool();
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    diagnostics,
    payload: {
      toolCounts: payload.toolCounts,
      byteSizes: payload.byteSizes,
      estimatedTokens: payload.estimatedTokens,
      cpuMs: payload.cpuMs,
    },
    piResults,
    cliResults,
  };

  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  }

  console.log("=== PAYLOAD AUDIT ===");
  console.log(JSON.stringify(report.payload, null, 2));
  if (piResults.length > 0) {
    console.log("=== PI BENCHMARK RESULTS ===");
    console.table(
      piResults.map((r) => ({
        scenario: r.scenario,
        arm: r.arm,
        ok: r.ok,
        ttftMs: r.ttftMs,
        totalMs: r.totalMs,
        inTok: r.inputTokens,
        cacheHit: r.cacheReadTokens,
        outTok: r.outputTokens,
        tool: r.toolCalled,
      })),
    );
  }
  if (cliResults.length > 0) {
    console.log("=== CLI BENCHMARK RESULTS ===");
    console.table(
      cliResults.map((r) => ({
        scenario: r.scenario,
        arm: r.arm,
        ok: r.ok,
        ttftMs: r.ttftMs,
        totalMs: r.totalMs,
        inTok: r.inputTokens,
        cacheHit: r.cacheReadTokens,
        outTok: r.outputTokens,
        tool: r.toolCalled,
        err: r.error?.slice(0, 60),
      })),
    );
  }
  console.log("DIAGNOSTICS:", JSON.stringify(diagnostics, null, 2));
}

main().catch((error) => {
  console.error("BENCH_FATAL:", error);
  clearWarmAcpPool();
  process.exit(1);
});
