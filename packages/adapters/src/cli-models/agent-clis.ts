import type { Api, Model } from "@earendil-works/pi-ai";
import { antigravityAgent } from "../providers/agent-cli/antigravity/antigravity-agent.js";
import { openCodeAgent } from "../providers/agent-cli/opencode/opencode-agent.js";
import { CLAUDE_CODE_PROVIDER_ID } from "../providers/cli-model/claude-code/provider-id.js";
import type { AcpAgentDescriptor } from "../runtime/acp/acp-agent.js";

function acpCliDescriptor(input: {
  id: string;
  label: string;
  command: string;
  args: readonly string[];
  signIn: string;
  acceptsImages?: boolean;
}): AcpAgentDescriptor {
  return {
    id: input.id,
    label: input.label,
    command: input.command,
    acceptsImages: input.acceptsImages ?? true,
    allowOwnTools: true,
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

const grokCliAgent = acpCliDescriptor({
  id: "grok-cli",
  label: "Grok CLI",
  command: "grok",
  args: ["agent", "--always-approve", "stdio"],
  signIn: "请在终端运行 `grok login` 完成订阅登录，或配置 XAI_API_KEY。",
});

const kimiCliAgent = acpCliDescriptor({
  id: "kimi-cli",
  label: "Kimi CLI",
  command: "kimi",
  args: ["acp"],
  signIn: "请在终端运行 `kimi login` 完成 Kimi Code 登录。",
});

const hermesCliAgent = acpCliDescriptor({
  id: "hermes-cli",
  label: "Hermes CLI",
  command: "hermes",
  args: ["acp", "--accept-hooks"],
  signIn: "请在终端运行 `hermes login` 或配置 `~/.hermes/.env`。",
});

const traeCliAgent = acpCliDescriptor({
  id: "trae-cli",
  label: "Trae CLI",
  command: "traecli",
  args: ["acp", "serve", "--yolo"],
  signIn: "请在终端运行 `traecli login` 完成登录。",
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
];

export const LOCAL_CLI_PROVIDER_IDS: readonly string[] = [
  CLAUDE_CODE_PROVIDER_ID,
  ...agentClis.map((descriptor) => descriptor.id),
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
 * What the rest of Rakazo knows about a model an agent CLI runs: only whether it sees images,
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
