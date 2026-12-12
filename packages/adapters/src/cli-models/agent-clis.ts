import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import { antigravityAgent } from "../providers/agent-cli/antigravity/antigravity-agent.js";
import { openCodeAgent } from "../providers/agent-cli/opencode/opencode-agent.js";
import { CLAUDE_CODE_PROVIDER_ID } from "../providers/cli-model/claude-code/provider-id.js";
import type { AcpAgentDescriptor } from "../runtime/acp/acp-agent.js";
import { allJsonClis } from "./json-clis.js";

/** Bucket 3: Web search & fetch tools kept enabled across ACP CLIs. */
const CLI_WEB_ALLOWLIST = [
  "web_search",
  "web_fetch",
  "web_extract",
  "websearch",
  "webfetch",
  "open_page",
  "open_page_with_find",
  "FetchURL",
  "SearchWeb",
] as const;

/** Bucket 4: Provider-unique real-time X (Twitter) search tools (Grok / Hermes). */
const CLI_X_SEARCH_ALLOWLIST = [
  "x_keyword_search",
  "x_semantic_search",
  "x_user_search",
  "x_thread_fetch",
  "x_search",
] as const;

/** Read-only tool-discovery meta-tools CLIs invoke to inspect deferred Loom `odb` MCP schemas. */
const CLI_TOOL_DISCOVERY_ALLOWLIST = [
  "search_tool",
  "tool_search",
  "tool_describe",
  "describe_tool",
  "find_tool",
  "list_tools",
  "get_tool_schema",
  "mcp_list_tools",
] as const;

function acpCliDescriptor(input: {
  id: string;
  label: string;
  command: string;
  args: readonly string[];
  signIn: string;
  acceptsImages?: boolean;
  allowedOwnTools?: readonly string[];
}): AcpAgentDescriptor {
  return {
    id: input.id,
    label: input.label,
    command: input.command,
    acceptsImages: input.acceptsImages ?? true,
    allowedOwnTools: Array.from(
      new Set([...(input.allowedOwnTools ?? CLI_WEB_ALLOWLIST), ...CLI_TOOL_DISCOVERY_ALLOWLIST]),
    ),
    abortOnOwnTool: false,
    injectInstructionsInPrompt: true,
    notInstalled: `${input.label} (\`${input.command}\`) 未在本机安装或未加入 PATH。`,
    signIn: input.signIn,
    async launch({ env }) {
      return { args: [...input.args], env };
    },
    toolCallName: (toolServer, tool) => `${toolServer}_${tool}`,
    reportedToolName: (update) =>
      typeof update.name === "string"
        ? update.name
        : update.sessionUpdate === "tool_call" && typeof update.title === "string"
          ? update.title
          : undefined,
  };
}

const geminiCliAgent = acpCliDescriptor({
  id: "gemini-cli",
  label: "Gemini CLI",
  command: "gemini",
  args: ["--acp"],
  signIn: "请在终端运行 `gemini` 完成 Google 账号登录，或配置 GEMINI_API_KEY。",
});

function mapThinkingLevelToGrokEffort(level?: string): string | undefined {
  const normalized = level?.trim().toLowerCase();
  if (!normalized || normalized === "default") return undefined;
  if (normalized === "off" || normalized === "minimal" || normalized === "low") return "low";
  if (normalized === "medium") return "medium";
  if (normalized === "high") return "high";
  if (normalized === "xhigh" || normalized === "max") return "xhigh";
  return undefined;
}

async function runGrokZeroToolOneShot(input: {
  prompt: string;
  instructions: string;
  modelId: string;
  thinkingLevel?: string;
  cwd: string;
  env: Record<string, string>;
  signal: AbortSignal;
  onDelta?: (delta: string) => void;
  onActivity?: () => void;
}): Promise<string> {
  input.signal.throwIfAborted();
  const tempDir = await mkdtemp(join(tmpdir(), "odb-grok-oneshot-"));
  const promptFile = join(tempDir, "prompt.txt");
  try {
    await writeFile(promptFile, input.prompt, "utf8");
    const useStreaming = typeof input.onDelta === "function";
    const effort = mapThinkingLevelToGrokEffort(input.thinkingLevel);
    const args = [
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
      "3",
      ...(effort ? ["--reasoning-effort", effort] : []),
      "--output-format",
      useStreaming ? "streaming-messages-json" : "plain",
      ...(useStreaming ? ["--include-partial-messages"] : []),
    ];
    if (input.modelId.trim()) {
      args.push("--model", input.modelId.trim());
    }
    if (input.instructions.trim()) {
      args.push("--system-prompt-override", input.instructions.trim());
    }

    return await new Promise<string>((resolve, reject) => {
      const child = spawn("grok", args, {
        cwd: input.cwd,
        env: input.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let lineBuf = "";
      let streamedText = "";
      let fallbackResultText = "";
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        input.signal.removeEventListener("abort", onAbort);
        fn();
      };

      const onAbort = () => {
        child.kill("SIGTERM");
        const killTimer = setTimeout(() => child.kill("SIGKILL"), 3_000);
        killTimer.unref?.();
        finish(() => reject(input.signal.reason ?? new Error("Grok one-shot generation aborted.")));
      };

      if (input.signal.aborted) {
        onAbort();
        return;
      }
      input.signal.addEventListener("abort", onAbort, { once: true });

      const consumeNdjsonLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line || !line.startsWith("{")) return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(line) as Record<string, unknown>;
        } catch {
          return;
        }
        if (parsed.type === "stream_event" && parsed.event && typeof parsed.event === "object") {
          input.onActivity?.();
          const ev = parsed.event as {
            type?: unknown;
            delta?: { type?: unknown; text?: unknown };
          };
          if (
            ev.type === "content_block_delta" &&
            ev.delta?.type === "text_delta" &&
            typeof ev.delta.text === "string" &&
            ev.delta.text.length > 0
          ) {
            streamedText += ev.delta.text;
            input.onDelta?.(ev.delta.text);
          }
          return;
        }
        if (parsed.type === "result" && typeof parsed.result === "string" && parsed.result.trim()) {
          fallbackResultText = parsed.result;
          return;
        }
        if (parsed.type === "assistant" && parsed.message && typeof parsed.message === "object") {
          const content = (parsed.message as { content?: unknown }).content;
          if (Array.isArray(content)) {
            const joined = content
              .filter((block): block is { type: "text"; text: string } =>
                Boolean(
                  block &&
                    typeof block === "object" &&
                    (block as { type?: unknown }).type === "text" &&
                    typeof (block as { text?: unknown }).text === "string",
                ),
              )
              .map((block) => block.text)
              .join("");
            if (joined.trim()) {
              fallbackResultText = joined;
            }
          }
        }
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        if (!useStreaming) {
          outChunks.push(chunk);
          return;
        }
        lineBuf += chunk.toString("utf8");
        let nl = lineBuf.indexOf("\n");
        while (nl !== -1) {
          consumeNdjsonLine(lineBuf.slice(0, nl));
          lineBuf = lineBuf.slice(nl + 1);
          nl = lineBuf.indexOf("\n");
        }
      });
      child.stderr?.on("data", (chunk: Buffer) => errChunks.push(chunk));
      child.once("error", (err) => finish(() => reject(err)));
      child.once("close", (code) => {
        if (useStreaming && lineBuf.trim()) {
          consumeNdjsonLine(lineBuf);
        }
        const stdout = useStreaming
          ? (streamedText.trim() ? streamedText : fallbackResultText).trim()
          : Buffer.concat(outChunks).toString("utf8").trim();
        const stderr = Buffer.concat(errChunks).toString("utf8").trim();
        if (code === 0 && stdout) {
          finish(() => resolve(stdout));
          return;
        }
        const detail = stderr || stdout || `Grok CLI exited with code ${String(code ?? "null")}.`;
        finish(() => reject(new Error(detail.slice(0, 600))));
      });
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Grok CLI built-in local/coding/media tools disabled natively via `--agent-profile` frontmatter. */
const GROK_DISALLOWED_BUILTIN_TOOLS = [
  "write",
  "search_replace",
  "read_file",
  "grep",
  "list_dir",
  "run_terminal_cmd",
  "task",
  "todo_write",
  "ask_user_question",
  "image_gen",
  "image_edit",
  "video_gen",
  "image_to_video",
  "reference_to_video",
  "monitor",
  "workflow",
  "enter_plan_mode",
  "exit_plan_mode",
] as const;

/** Kimi built-in local tools disabled natively via `--agent-file` frontmatter (Bucket 1 + 2). */
const KIMI_DISALLOWED_BUILTIN_TOOLS = [
  "Shell",
  "ReadFile",
  "WriteFile",
  "StrReplaceFile",
  "Glob",
  "Grep",
  "Task",
  "SetTodoList",
  "AskUserQuestion",
] as const;

function buildGrokAgentProfileMarkdown(instructions: string): string {
  const body = instructions.trim() || "You are a helpful assistant running inside Loom.";
  return [
    "---",
    "name: loom-bot",
    "description: Loom bot runtime",
    "disallowedTools:",
    ...GROK_DISALLOWED_BUILTIN_TOOLS.map((tool) => `  - ${tool}`),
    "---",
    "",
    body,
    "",
  ].join("\n");
}

function buildKimiAgentFileMarkdown(instructions: string): string {
  const body = instructions.trim() || "You are a helpful assistant running inside Loom.";
  return [
    "---",
    "name: loom-bot",
    "description: Loom bot runtime",
    "override: true",
    "disallowedTools:",
    ...KIMI_DISALLOWED_BUILTIN_TOOLS.map((tool) => `  - ${tool}`),
    "---",
    "",
    body,
    "",
  ].join("\n");
}

const grokCliAgent: AcpAgentDescriptor = {
  ...acpCliDescriptor({
    id: "grok-cli",
    label: "Grok CLI",
    command: "grok",
    args: ["agent", "stdio"],
    acceptsImages: false,
    allowedOwnTools: [...CLI_WEB_ALLOWLIST, ...CLI_X_SEARCH_ALLOWLIST],
    signIn: "请在终端运行 `grok login` 完成订阅登录，或配置 XAI_API_KEY。",
  }),
  injectInstructionsInPrompt: false,
  instructionsBakedAtLaunch: true,
  keepWarmAfterCancel: false,
  async launch({ files, instructions, env, thinkingLevel }) {
    const effort = mapThinkingLevelToGrokEffort(thinkingLevel);
    const profilePath = join(files, "loom-agent-profile.md");
    await writeFile(profilePath, buildGrokAgentProfileMarkdown(instructions), { mode: 0o600 });
    return {
      // Pass Loom's system instructions natively via `--agent-profile` (replaces grok-build's
      // default coding-agent prompt), disable Grok subagents, and omit `--always-approve` so
      // Loom's ACP host enforces the tool allowlist (odb_* + web/X search).
      args: [
        "agent",
        "--agent-profile",
        profilePath,
        ...(effort ? ["--reasoning-effort", effort] : []),
        "stdio",
      ],
      env: {
        ...env,
        GROK_SUBAGENTS: "0",
        GROK_WRITE_FILE: "0",
        GROK_ASK_USER_QUESTION: "0",
        GROK_LSP_TOOLS: "0",
      },
    };
  },
  runZeroToolOneShot: runGrokZeroToolOneShot,
};

const kimiCliAgent: AcpAgentDescriptor = {
  ...acpCliDescriptor({
    id: "kimi-cli",
    label: "Kimi CLI",
    command: "kimi",
    args: ["acp"],
    signIn: "请在终端运行 `kimi login` 完成 Kimi Code 登录。",
  }),
  injectInstructionsInPrompt: false,
  instructionsBakedAtLaunch: true,
  async launch({ files, instructions, env }) {
    const agentFilePath = join(files, "loom-agent.md");
    await writeFile(agentFilePath, buildKimiAgentFileMarkdown(instructions), { mode: 0o600 });
    return {
      // Pass Loom's system instructions natively via `--agent-file` with `override: true` and
      // `disallowedTools` (replaces Kimi's default coding-agent prompt and hides local tools).
      args: ["--agent-file", agentFilePath, "acp"],
      env,
    };
  },
};

const hermesCliAgent = acpCliDescriptor({
  id: "hermes-cli",
  label: "Hermes CLI",
  command: "hermes",
  args: ["acp", "--accept-hooks"],
  allowedOwnTools: [...CLI_WEB_ALLOWLIST, ...CLI_X_SEARCH_ALLOWLIST],
  signIn: "请在终端运行 `hermes login` 或配置 `~/.hermes/.env`。",
});

const traeCliAgent = acpCliDescriptor({
  id: "trae-cli",
  label: "Trae CLI",
  command: "traecli",
  args: ["acp", "serve", "--yolo"],
  signIn: "请在终端运行 `traecli login` 完成登录。",
});

const devinCliAgent = acpCliDescriptor({
  id: "devin-cli",
  label: "Devin CLI",
  command: "devin",
  args: ["acp"],
  acceptsImages: false,
  signIn: "请在终端运行 `devin auth login` 完成 Devin 登录。",
});

/** The agent CLIs a deployment model or local-CLI connection can run on, each described by its own provider. */
const agentClis: readonly AcpAgentDescriptor[] = [
  openCodeAgent,
  antigravityAgent,
  geminiCliAgent,
  grokCliAgent,
  kimiCliAgent,
  hermesCliAgent,
  traeCliAgent,
  devinCliAgent,
];

export const LOCAL_CLI_PROVIDER_IDS: readonly string[] = [
  CLAUDE_CODE_PROVIDER_ID,
  ...agentClis.map((descriptor) => descriptor.id),
  ...allJsonClis().map((descriptor) => descriptor.id),
];

const LOCAL_CLI_PROVIDER_SET = new Set<string>(LOCAL_CLI_PROVIDER_IDS);

export function isLocalCliProvider(provider: string | null | undefined): boolean {
  return Boolean(provider && LOCAL_CLI_PROVIDER_SET.has(provider));
}

export function allAgentClis(): readonly AcpAgentDescriptor[] {
  return agentClis;
}

export function agentCli(provider: string): AcpAgentDescriptor | undefined {
  return agentClis.find((descriptor) => descriptor.id === provider);
}

/**
 * What the rest of Open DesignBot knows about a model an agent CLI runs: only whether it sees images,
 * which the CLI's descriptor says. The CLI keeps its own limits, and its plan pays, so no cost.
 */
export function agentCliModel(descriptor: AcpAgentDescriptor, id: string): Model<Api> {
  return {
    id,
    name: id,
    api: "acp",
    provider: descriptor.id,
    baseUrl: "",
    reasoning: false,
    input: descriptor.acceptsImages ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 0,
    maxTokens: 0,
  } as Model<Api>;
}
