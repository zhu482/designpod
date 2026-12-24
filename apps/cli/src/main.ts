import { readFile } from "node:fs/promises";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import type { PublicTask } from "@designpod/contracts";
import type { Client } from "./client.js";
import { ApiError, createClient } from "./client.js";
import { loadConfig, saveConfig } from "./config.js";
import { waitFor } from "./wait.js";

const USAGE = `Usage: designpod <command>

  login [--url <server>] [--key <api key>]   Save the server and API key
  bots                                       List the bots you can use
  chat <bot> <message> [--prompt-file <p>]   Send a message and print the reply as it arrives
  task create <bot> <message> [--prompt-file <p>] [--wait] [--callback <https url>]
  task get <task id>
  task wait <task id>                        Wait until the task finishes or asks something
  task send <task id> <message> [--wait]

  mcp tools                                  List all MCP tools exposed on /api/mcp
  mcp call <tool> [--args <json>] [--args-file <path|->]
  mcp resources                              List readable DesignPod MCP resources
  mcp read <uri>                             Read a DesignPod MCP resource URI
  canvas read [--project <id>]               Read active DesignPod canvas project state
  library search <query> [--limit <n>]       Search Personal Library assets
  workflow list | get <id> | match <intent> | run <id> [input]
  ds list [--query <q>] | get <id>           Inspect Design Systems (DESIGN.md)
  media models                               List DesignPod media models and diagnostics
  inspiration search [--query <q>] [--limit <n>] | motion [--query <q>]

<bot> is a bot's id or exact name. DESIGNPOD_URL and DESIGNPOD_API_KEY override saved login.
`;

async function readTextSource(filePath: string): Promise<string> {
  if (filePath === "-") {
    const chunks: Buffer[] = [];
    for await (const chunk of stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  return readFile(filePath, "utf8");
}

/** Reads one line; with `hidden`, what is typed is not echoed, as for a password. */
async function ask(question: string, hidden = false): Promise<string> {
  const prompt = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
  if (hidden) {
    stdout.write(question);
    const echo = (prompt as unknown as { _writeToOutput: (text: string) => void })._writeToOutput;
    (prompt as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text) => {
      if (text.includes("\n")) echo.call(prompt, "\n");
    };
  }
  try {
    return (await prompt.question(hidden ? "" : question)).trim();
  } finally {
    prompt.close();
  }
}

function parseToolJsonOutput(result: {
  content?: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}): { parsed: unknown; rawText: string; isError: boolean } {
  const rawText = (result.content ?? []).map((c) => c.text).join("\n");
  if (result.structuredContent !== undefined) {
    return { parsed: result.structuredContent, rawText, isError: Boolean(result.isError) };
  }
  try {
    return { parsed: JSON.parse(rawText), rawText, isError: Boolean(result.isError) };
  } catch {
    return { parsed: { text: rawText }, rawText, isError: Boolean(result.isError) };
  }
}

export interface CliRuntimeDeps {
  readonly loadConfig?: typeof loadConfig;
  readonly saveConfig?: typeof saveConfig;
  readonly createClient?: typeof createClient;
  readonly out?: { write: (chunk: string) => unknown };
}

export async function main(argv: string[], deps: CliRuntimeDeps = {}): Promise<number> {
  const out = deps.out ?? stdout;
  const loadCfg = deps.loadConfig ?? loadConfig;
  const saveCfg = deps.saveConfig ?? saveConfig;
  const makeClient = deps.createClient ?? createClient;

  const printTask = (task: PublicTask & { callback_secret?: string }, json: boolean) => {
    if (json) {
      out.write(`${JSON.stringify(task, null, 2)}\n`);
      return;
    }
    out.write(`${task.id}  ${task.status}\n`);
    if (task.output) out.write(`\n${task.output}\n`);
    if (task.question) out.write(`\n${task.question}\n`);
  };

  /** A task that stopped without finishing, which a script should see as a failure. */
  const ended = (task: PublicTask) => task.status === "failed" || task.status === "cancelled";

  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      url: { type: "string" },
      key: { type: "string" },
      wait: { type: "boolean", default: false },
      callback: { type: "string" },
      "prompt-file": { type: "string" },
      args: { type: "string" },
      "args-file": { type: "string" },
      project: { type: "string" },
      query: { type: "string" },
      limit: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (!command || values.help) {
    out.write(USAGE);
    return command || values.help ? 0 : 1;
  }

  if (command === "login") {
    const url = values.url ?? (await ask("DesignPod URL: "));
    const key = values.key ?? (await ask("API key: ", true));
    if (!url || !key) throw new Error("Both a URL and an API key are needed");
    const config = { url: url.replace(/\/+$/, ""), key };
    const bots = await makeClient(config).bots();
    const file = await saveCfg(config);
    out.write(`Saved to ${file}. ${bots.length} bot${bots.length === 1 ? "" : "s"} available.\n`);
    return 0;
  }

  const config = await loadCfg();
  if (!config) throw new Error("Run `designpod login` or set DESIGNPOD_URL and DESIGNPOD_API_KEY");
  const client: Client = makeClient(config);
  const [sub, first, ...words] = rest;

  const callMcpTool = async (toolName: string, toolArgs: Record<string, unknown>) => {
    const res = await client.mcpRequest<{
      content?: Array<{ type: string; text: string }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    }>("tools/call", { name: toolName, arguments: toolArgs });
    const formatted = parseToolJsonOutput(res);
    if (values.json) {
      out.write(`${JSON.stringify(formatted.parsed, null, 2)}\n`);
    } else {
      out.write(
        `${
          typeof formatted.parsed === "string"
            ? formatted.parsed
            : JSON.stringify(formatted.parsed, null, 2)
        }\n`,
      );
    }
    return formatted.isError ? 1 : 0;
  };

  if (command === "bots") {
    const bots = await client.bots();
    if (values.json) out.write(`${JSON.stringify(bots, null, 2)}\n`);
    else for (const bot of bots) out.write(`${bot.name}  (${bot.owned_by})  ${bot.id}\n`);
    return 0;
  }

  if (command === "chat") {
    const [bot, ...message] = rest;
    const textFromFile = values["prompt-file"]
      ? (await readTextSource(values["prompt-file"])).trim()
      : "";
    const promptText = textFromFile || message.join(" ");
    if (!bot || !promptText)
      throw new Error("Usage: designpod chat <bot> <message> [--prompt-file <p>]");
    let reply = "";
    for await (const text of client.chat(bot, promptText)) {
      if (values.json) reply += text;
      else out.write(text);
    }
    out.write(values.json ? `${JSON.stringify({ reply })}\n` : "\n");
    return 0;
  }

  if (command === "task") {
    if (sub === "create" && first) {
      const textFromFile = values["prompt-file"]
        ? (await readTextSource(values["prompt-file"])).trim()
        : "";
      const input = textFromFile || words.join(" ");
      if (!input)
        throw new Error("Usage: designpod task create <bot> <message> [--prompt-file <p>]");
      const created = await client.createTask({
        bot: first,
        input,
        callback_url: values.callback,
      });
      const { callback_secret: secret } = created;
      if (secret && !values.json) out.write(`Callback secret: ${secret}\n`);
      const task = values.wait ? await waitFor(client, created) : created;
      printTask(secret ? { ...task, callback_secret: secret } : task, values.json);
      return ended(task) ? 1 : 0;
    }
    if (sub === "get" && first) {
      const task = await client.task(first);
      printTask(task, values.json);
      return ended(task) ? 1 : 0;
    }
    if (sub === "wait" && first) {
      const task = await waitFor(client, await client.task(first));
      printTask(task, values.json);
      return ended(task) ? 1 : 0;
    }
    if (sub === "send" && first && words.length) {
      let task = await client.sendToTask(first, words.join(" "));
      if (values.wait) task = await waitFor(client, task);
      printTask(task, values.json);
      return ended(task) ? 1 : 0;
    }
  }

  if (command === "mcp") {
    if (sub === "tools") {
      const res = await client.mcpRequest<{
        tools?: Array<{ name: string; description?: string }>;
      }>("tools/list");
      if (values.json) out.write(`${JSON.stringify(res, null, 2)}\n`);
      else {
        for (const t of res.tools ?? []) {
          out.write(`${t.name}${t.description ? `  - ${t.description}` : ""}\n`);
        }
      }
      return 0;
    }
    if (sub === "call" && first) {
      const rawJson = values["args-file"]
        ? await readTextSource(values["args-file"])
        : (values.args ?? "{}");
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      return callMcpTool(first, parsed);
    }
    if (sub === "resources") {
      const res = await client.mcpRequest<{
        resources?: Array<{ uri: string; name?: string; mimeType?: string }>;
      }>("resources/list");
      if (values.json) out.write(`${JSON.stringify(res, null, 2)}\n`);
      else {
        for (const r of res.resources ?? []) {
          out.write(`${r.uri}  ${r.name ?? ""}\n`);
        }
      }
      return 0;
    }
    if (sub === "read" && first) {
      const res = await client.mcpRequest<{
        contents?: Array<{ uri: string; text?: string }>;
      }>("resources/read", { uri: first });
      if (values.json) out.write(`${JSON.stringify(res, null, 2)}\n`);
      else out.write(`${(res.contents ?? []).map((c) => c.text ?? "").join("\n")}\n`);
      return 0;
    }
  }

  if (command === "canvas" && (sub === "read" || sub === "overview")) {
    return callMcpTool("designpod_canvas_read", {
      action: "overview",
      ...(values.project ? { project_id: values.project } : {}),
      ...(sub === "read" ? { include_raw_state: true } : {}),
    });
  }

  if (command === "library" && sub === "search") {
    const queryText = [first, ...words].filter(Boolean).join(" ").trim() || values.query || "";
    if (!queryText) throw new Error("Usage: designpod library search <query> [--limit <n>]");
    const limitNum = values.limit ? Number(values.limit) : undefined;
    return callMcpTool("designpod_library", {
      action: "search",
      query: queryText,
      ...(Number.isFinite(limitNum) ? { limit: limitNum } : {}),
    });
  }

  if (command === "library" && sub === "overview") {
    return callMcpTool("designpod_library", { action: "overview" });
  }

  if (command === "workflow") {
    if (sub === "list") return callMcpTool("designpod_workflow_read", { action: "list" });
    if (sub === "get" && first) {
      return callMcpTool("designpod_workflow_read", { action: "get", workflow_id: first });
    }
    if (sub === "match") {
      const intent = [first, ...words].filter(Boolean).join(" ").trim();
      if (!intent) throw new Error("Usage: designpod workflow match <intent>");
      return callMcpTool("designpod_workflow_read", { action: "match_intent", intent });
    }
    if (sub === "run" && first) {
      const triggerInput = words.join(" ").trim();
      return callMcpTool("designpod_workflow_run", {
        action: "run",
        workflow_id: first,
        ...(triggerInput ? { trigger_input: triggerInput } : {}),
        ...(values.wait ? { wait_seconds: 60 } : {}),
      });
    }
  }

  if (command === "ds") {
    if (sub === "list") {
      return callMcpTool("designpod_design_system", {
        action: "list",
        ...(values.query || first ? { query: values.query || first } : {}),
      });
    }
    if (sub === "get" && first) {
      return callMcpTool("designpod_design_system", { action: "get", asset_id: first });
    }
  }

  if (command === "media" && sub === "models") {
    return callMcpTool("designpod_media", { action: "list_models" });
  }

  if (command === "inspiration" && sub === "search") {
    const qText = values.query || [first, ...words].filter(Boolean).join(" ").trim();
    const limitNum = values.limit ? Number(values.limit) : undefined;
    return callMcpTool("designpod_inspiration", {
      action: "search_gallery",
      ...(qText ? { q: qText } : {}),
      ...(Number.isFinite(limitNum) ? { limit: limitNum } : {}),
    });
  }

  if (command === "inspiration" && sub === "motion") {
    const qText = values.query || [first, ...words].filter(Boolean).join(" ").trim();
    const limitNum = values.limit ? Number(values.limit) : undefined;
    return callMcpTool("designpod_inspiration", {
      action: "search_motion",
      ...(qText ? { q: qText } : {}),
      ...(Number.isFinite(limitNum) ? { limit: limitNum } : {}),
    });
  }

  out.write(USAGE);
  return 1;
}

if (!process.env.VITEST) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      const message =
        error instanceof ApiError
          ? `${error.message} (${error.status})`
          : error instanceof Error
            ? error.message
            : String(error);
      process.stderr.write(`designpod: ${message}\n`);
      process.exitCode = 1;
    },
  );
}
