import type { Api, Model } from "@earendil-works/pi-ai";
import type {
  JsonCliAction,
  JsonCliDescriptor,
  JsonCliLineParser,
} from "../runtime/json-cli/json-cli-agent.js";

function parseJsonLine(raw: string): Record<string, unknown> | null {
  if (!raw.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function createCodexParser(): JsonCliLineParser {
  const itemTextOffsets = new Map<string, string>();
  const itemThinkingOffsets = new Map<string, string>();

  return {
    consumeLine(line) {
      const msg = parseJsonLine(line);
      if (!msg) return [];
      const type = typeof msg.type === "string" ? msg.type : "";
      const actions: JsonCliAction[] = [];

      if (type === "thread.started" && typeof msg.thread_id === "string" && msg.thread_id) {
        actions.push({ kind: "session", sessionId: msg.thread_id });
        return actions;
      }

      if (
        (type === "item.started" || type === "item.updated" || type === "item.completed") &&
        msg.item &&
        typeof msg.item === "object"
      ) {
        const item = msg.item as Record<string, unknown>;
        const itemId = typeof item.id === "string" ? item.id : "default";
        const itemType = typeof item.type === "string" ? item.type : "";

        if (itemType === "agent_message" && typeof item.text === "string") {
          const prev = itemTextOffsets.get(itemId) ?? "";
          const delta = item.text.startsWith(prev) ? item.text.slice(prev.length) : item.text;
          itemTextOffsets.set(itemId, item.text);
          if (delta) actions.push({ kind: "text", text: delta });
          return actions;
        }

        if (itemType === "reasoning" && typeof item.text === "string") {
          const prev = itemThinkingOffsets.get(itemId) ?? "";
          const delta = item.text.startsWith(prev) ? item.text.slice(prev.length) : item.text;
          itemThinkingOffsets.set(itemId, item.text);
          actions.push({
            kind: "thinking",
            active: type !== "item.completed",
            ...(delta ? { delta } : {}),
          });
          return actions;
        }

        if (type === "item.started" && itemType === "command_execution") {
          const cmd = typeof item.command === "string" ? item.command : "shell";
          actions.push({ kind: "progress", text: `Running ${cmd}` });
          return actions;
        }

        if (type === "item.started" && itemType === "mcp_tool_call") {
          const tool = typeof item.tool === "string" ? item.tool : "tool";
          actions.push({ kind: "progress", text: `Using ${tool}` });
          return actions;
        }

        return actions;
      }

      if (type === "turn.completed") {
        if (msg.usage && typeof msg.usage === "object") {
          const usage = msg.usage as Record<string, unknown>;
          actions.push({
            kind: "usage",
            inputTokens: typeof usage.input_tokens === "number" ? usage.input_tokens : null,
            outputTokens: typeof usage.output_tokens === "number" ? usage.output_tokens : null,
            cacheReadTokens:
              typeof usage.cached_input_tokens === "number" ? usage.cached_input_tokens : null,
          });
        }
        actions.push({ kind: "final" });
        return actions;
      }

      if (type === "turn.failed") {
        const err =
          msg.error && typeof msg.error === "object"
            ? (msg.error as Record<string, unknown>)
            : undefined;
        const message =
          typeof err?.message === "string"
            ? err.message
            : typeof msg.message === "string"
              ? msg.message
              : "Codex CLI turn failed.";
        actions.push({ kind: "error", message });
        return actions;
      }

      if (type === "error" && typeof msg.message === "string") {
        actions.push({ kind: "error", message: msg.message });
      }

      return actions;
    },
  };
}

function extractCursorText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const part of content) {
    if (part && typeof part === "object" && (part as { type?: unknown }).type === "text") {
      const text = (part as { text?: unknown }).text;
      if (typeof text === "string") out += text;
    }
  }
  return out;
}

function createCursorParser(): JsonCliLineParser {
  let streamedSegment = "";
  let sawPartialChunk = false;
  let lastFullAssistantText = "";

  return {
    consumeLine(line) {
      const msg = parseJsonLine(line);
      if (!msg) return [];
      const type = typeof msg.type === "string" ? msg.type : "";
      const actions: JsonCliAction[] = [];

      if (typeof msg.session_id === "string" && msg.session_id && type === "system") {
        actions.push({ kind: "session", sessionId: msg.session_id });
        return actions;
      }

      if (type === "thinking") {
        const subtype = typeof msg.subtype === "string" ? msg.subtype : "";
        const text = typeof msg.text === "string" ? msg.text : undefined;
        actions.push({
          kind: "thinking",
          active: subtype !== "completed",
          ...(text ? { delta: text } : {}),
        });
        return actions;
      }

      if (type === "assistant") {
        const text = extractCursorText(msg.message);
        if (!text) return actions;
        const isPartial = typeof msg.timestamp_ms === "number";
        if (isPartial) {
          sawPartialChunk = true;
          streamedSegment += text;
          lastFullAssistantText = "";
          actions.push({ kind: "text", text });
        } else if (sawPartialChunk) {
          const remaining = text.startsWith(streamedSegment)
            ? text.slice(streamedSegment.length)
            : "";
          sawPartialChunk = false;
          streamedSegment = "";
          lastFullAssistantText = text;
          if (remaining) actions.push({ kind: "text", text: remaining });
        } else if (text === lastFullAssistantText) {
          return actions;
        } else if (lastFullAssistantText && text.startsWith(lastFullAssistantText)) {
          const delta = text.slice(lastFullAssistantText.length);
          lastFullAssistantText = text;
          if (delta) actions.push({ kind: "text", text: delta });
        } else {
          lastFullAssistantText = text;
          actions.push({ kind: "text", text });
        }
        return actions;
      }

      if (type === "tool_call") {
        sawPartialChunk = false;
        streamedSegment = "";
        lastFullAssistantText = "";
        if (msg.subtype === "started") {
          const callName =
            typeof msg.call_id === "string"
              ? msg.call_id
              : msg.tool_call && typeof msg.tool_call === "object"
                ? Object.keys(msg.tool_call as Record<string, unknown>)[0] ?? "tool"
                : "tool";
          actions.push({ kind: "progress", text: `Running ${callName}` });
        }
        return actions;
      }

      if (type === "result") {
        if (msg.is_error === true) {
          const message =
            typeof msg.result === "string"
              ? msg.result
              : typeof msg.error === "string"
                ? msg.error
                : "Cursor Agent CLI run failed.";
          actions.push({ kind: "error", message });
          return actions;
        }
        if (msg.usage && typeof msg.usage === "object") {
          const usage = msg.usage as Record<string, unknown>;
          actions.push({
            kind: "usage",
            inputTokens: typeof usage.inputTokens === "number" ? usage.inputTokens : null,
            outputTokens: typeof usage.outputTokens === "number" ? usage.outputTokens : null,
            cacheReadTokens:
              typeof usage.cacheReadTokens === "number" ? usage.cacheReadTokens : null,
            cacheWriteTokens:
              typeof usage.cacheWriteTokens === "number" ? usage.cacheWriteTokens : null,
          });
        }
        if (typeof msg.result === "string" && msg.result) {
          actions.push({ kind: "final", text: msg.result });
        }
        return actions;
      }

      return actions;
    },
  };
}

function createDeepSeekHarnessParser(): JsonCliLineParser {
  return {
    consumeLine(line) {
      const msg = parseJsonLine(line);
      if (!msg) return [];
      const type = typeof msg.type === "string" ? msg.type : "";
      const actions: JsonCliAction[] = [];

      if (type === "session" && typeof msg.sessionId === "string" && msg.sessionId) {
        actions.push({ kind: "session", sessionId: msg.sessionId });
        return actions;
      }

      if (type === "thinking" && typeof msg.text === "string") {
        actions.push({ kind: "thinking", active: true, delta: msg.text });
        return actions;
      }

      if (type === "text" && typeof msg.text === "string") {
        actions.push({ kind: "thinking", active: false });
        actions.push({ kind: "text", text: msg.text });
        return actions;
      }

      if (type === "status") {
        const phase = typeof msg.phase === "string" ? msg.phase : "";
        if (phase === "step_end" && msg.usage && typeof msg.usage === "object") {
          const usage = msg.usage as Record<string, unknown>;
          actions.push({
            kind: "usage",
            inputTokens: typeof usage.inputTokens === "number" ? usage.inputTokens : null,
            outputTokens: typeof usage.outputTokens === "number" ? usage.outputTokens : null,
            cacheReadTokens:
              typeof usage.cacheReadTokens === "number" ? usage.cacheReadTokens : null,
            cacheWriteTokens:
              typeof usage.cacheWriteTokens === "number" ? usage.cacheWriteTokens : null,
          });
          return actions;
        }
        if (phase === "turn_end" && msg.reason && typeof msg.reason === "object") {
          const reason = msg.reason as { kind?: unknown; error?: { message?: unknown } };
          if (reason.kind === "error") {
            const message =
              typeof reason.error?.message === "string"
                ? reason.error.message
                : "DeepSeek Harness turn failed.";
            actions.push({ kind: "error", message });
          }
          return actions;
        }
      }

      if (type === "final" && typeof msg.text === "string" && msg.text) {
        actions.push({ kind: "final", text: msg.text });
      }

      return actions;
    },
  };
}

function mapCodexReasoningEffort(thinkingLevel?: string): string | undefined {
  const normalized = thinkingLevel?.trim().toLowerCase();
  if (!normalized || normalized === "default" || normalized === "off") return undefined;
  if (normalized === "minimal") return "low";
  if (normalized === "max") return "xhigh";
  if (
    normalized === "low" ||
    normalized === "medium" ||
    normalized === "high" ||
    normalized === "xhigh"
  ) {
    return normalized;
  }
  return undefined;
}

export const codexCliAgent: JsonCliDescriptor = {
  id: "codex-cli",
  label: "Codex CLI",
  command: "codex",
  acceptsImages: true,
  supportsMcpTools: true,
  ownEnvNames: ["CODEX_HOME", "OPENAI_API_KEY", "OPENAI_BASE_URL"],
  notInstalled: "Codex CLI (`codex`) 未在本机安装或未加入 PATH。",
  signIn: "请在终端运行 `codex login` 完成账号授权。",
  buildInvocation({ prompt, modelId, thinkingLevel, sessionId, env, imagePaths, mcpServer }) {
    const modelArgs = modelId && modelId !== "default" ? ["-m", modelId] : [];
    const imageArgs = imagePaths.flatMap((filePath) => ["-i", filePath]);
    const configArgs: string[] = [
      ...(mcpServer
        ? ["--dangerously-bypass-approvals-and-sandbox"]
        : ["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="never"']),
      "-c",
      "features.shell_tool=false",
    ];
    const effort = mapCodexReasoningEffort(thinkingLevel);
    if (effort) {
      configArgs.push("-c", `model_reasoning_effort=${JSON.stringify(effort)}`);
    }
    let nextEnv: Record<string, string> | undefined;
    if (mcpServer) {
      configArgs.push(
        "-c",
        `mcp_servers.${mcpServer.name}.url=${JSON.stringify(mcpServer.url)}`,
        "-c",
        `mcp_servers.${mcpServer.name}.env_http_headers.Authorization="DESIGNPOD_MCP_AUTH"`,
      );
      nextEnv = { ...env, DESIGNPOD_MCP_AUTH: mcpServer.authHeader };
    }
    if (sessionId) {
      return {
        args: [
          "exec",
          "resume",
          "--json",
          "--skip-git-repo-check",
          ...configArgs,
          ...modelArgs,
          ...imageArgs,
          sessionId,
          "-",
        ],
        stdin: prompt,
        ...(nextEnv ? { env: nextEnv } : {}),
      };
    }
    return {
      args: [
        "exec",
        "--json",
        "--skip-git-repo-check",
        ...configArgs,
        ...modelArgs,
        ...imageArgs,
        "-",
      ],
      stdin: prompt,
      ...(nextEnv ? { env: nextEnv } : {}),
    };
  },
  createLineParser: createCodexParser,
};

const CURSOR_AGENT_MAX_ARGV_PROMPT_CHARS = process.platform === "win32" ? 20_000 : 96_000;
const CURSOR_AGENT_TRIM_MARKER =
  "\n\n[... middle conversation history trimmed to fit CLI argument limit ...]\n\n";

/**
 * `cursor-agent -p` only accepts its prompt as a positional CLI argument (stdin is not read).
 * Bound the prompt length below OS argv limits (32KB on Windows, 128KB per-arg on Linux) while
 * preserving the leading assistant instructions and the trailing user request.
 */
export function boundCursorAgentArgvPrompt(
  prompt: string,
  maxChars = CURSOR_AGENT_MAX_ARGV_PROMPT_CHARS,
): string {
  if (prompt.length <= maxChars) return prompt;
  const available = Math.max(0, maxChars - CURSOR_AGENT_TRIM_MARKER.length);
  if (available <= 0) return prompt.slice(-maxChars);
  const headBudget = Math.floor(available * 0.4);
  const tailBudget = available - headBudget;
  return `${prompt.slice(0, headBudget)}${CURSOR_AGENT_TRIM_MARKER}${prompt.slice(prompt.length - tailBudget)}`;
}

export const cursorAgentCliAgent: JsonCliDescriptor = {
  id: "cursor-agent-cli",
  label: "Cursor Agent CLI",
  command: "cursor-agent",
  acceptsImages: false,
  ownEnvNames: ["CURSOR_API_KEY", "CURSOR_API_ENDPOINT"],
  notInstalled: "Cursor Agent CLI (`cursor-agent`) 未在本机安装或未加入 PATH。",
  signIn: "请在终端运行 `cursor-agent login` 或配置 `CURSOR_API_KEY`。",
  buildInvocation({ prompt, modelId, sessionId }) {
    const modelArgs =
      modelId && modelId !== "auto" && modelId !== "default" ? ["--model", modelId] : [];
    const resumeArgs = sessionId ? ["--resume", sessionId] : [];
    return {
      args: [
        "-p",
        "--trust",
        "--output-format",
        "stream-json",
        "--stream-partial-output",
        ...modelArgs,
        ...resumeArgs,
        boundCursorAgentArgvPrompt(prompt),
      ],
    };
  },
  createLineParser: createCursorParser,
};

export const deepseekCliAgent: JsonCliDescriptor = {
  id: "deepseek-cli",
  label: "DeepSeek Harness",
  command: "dsh",
  acceptsImages: false,
  ownEnvNames: ["DSH_HOME", "DEEPSEEK_API_KEY"],
  notInstalled: "DeepSeek Harness (`dsh`) 未在本机安装或未加入 PATH。",
  signIn: "请在终端运行 `dsh login` 完成账号授权。",
  buildInvocation({ prompt, sessionId }) {
    return {
      args: ["headless", "--json", ...(sessionId ? ["--session-id", sessionId] : []), "-"],
      stdin: prompt,
    };
  },
  createLineParser: createDeepSeekHarnessParser,
};

const jsonClis: readonly JsonCliDescriptor[] = [
  codexCliAgent,
  cursorAgentCliAgent,
  deepseekCliAgent,
];

export function allJsonClis(): readonly JsonCliDescriptor[] {
  return jsonClis;
}

export function jsonCli(provider: string): JsonCliDescriptor | undefined {
  return jsonClis.find((descriptor) => descriptor.id === provider);
}

export function jsonCliModel(descriptor: JsonCliDescriptor, id: string): Model<Api> {
  return {
    id,
    name: id,
    api: "json-cli",
    provider: descriptor.id,
    baseUrl: "",
    reasoning: false,
    input: descriptor.acceptsImages ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 0,
    maxTokens: 0,
  } as Model<Api>;
}
