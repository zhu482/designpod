import type { ChildProcess } from "node:child_process";
import { execFile as nodeExecFile, spawn as nodeSpawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { discoverVersionManagerBinDirs } from "./cli-path.js";
import { isMissingFileError, writeFileAtomically } from "./fs-utils.js";

const execFileAsync = promisify(nodeExecFile);

export const APP_CLI_IDS = [
  "feishu",
  "dingtalk",
  "wecom",
  "google-workspace",
  "github",
  "figma",
  "mastergo",
  "pixso",
  "lanhu",
  "yuque",
  "21st-dev",
  "storybook",
  "blender",
  "unsplash",
  "youtube",
  "discord",
  "playwright",
] as const;

export type AppCliId = (typeof APP_CLI_IDS)[number];
export type AppCliAuthMode = "browser_login" | "token" | "none";

export const EXECUTABLE_BROWSER_CLI_IDS = [
  "feishu",
  "dingtalk",
  "google-workspace",
  "github",
] as const;
export type ExecutableBrowserCliId = (typeof EXECUTABLE_BROWSER_CLI_IDS)[number];

export interface AppCliCommandResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly binary?: string;
  readonly error?: string;
  readonly needsConnect?: boolean;
  readonly needsConfirmation?: boolean;
}

const APP_CLI_OUTPUT_MAX_CHARS = 32_000;
const APP_CLI_MAX_ARGS = 64;

const SAFE_META_COMMANDS = new Set(["whoami", "skills", "schema", "help"]);
const WRITE_SHORTCUT_PATTERN =
  /^\+(?:.*(?:send|create|delete|remove|update|edit|patch|upload|push|sync|move|copy|revert|insert|add|cancel|resolve|restore|enable|disable|arrange|bind|unbind|import|react|reply|transfer))/i;
const WRITE_VERB_PATTERN =
  /^(?:send|create|delete|remove|update|edit|patch|upload|push|sync|move|copy|revert|post|put|write|reply|import|logout)$/i;

export function isExecutableBrowserCliId(value: string): value is ExecutableBrowserCliId {
  return (EXECUTABLE_BROWSER_CLI_IDS as readonly string[]).includes(value);
}

/**
 * Checks whether a local CLI argv invocation would mutate remote state or send a message.
 * `--dry-run`, help/version flags, and CLI metadata commands (`whoami`/`skills`/`schema`) stay safe.
 */
export function isWriteAppCliArgs(_appId: AppCliId, args: readonly string[]): boolean {
  if (args.length === 0) return false;
  if (
    args.some(
      (arg) =>
        arg === "--dry-run" ||
        arg === "--help" ||
        arg === "-h" ||
        arg === "--version" ||
        arg === "-v",
    )
  ) {
    return false;
  }
  const first = args[0]?.trim().toLowerCase() ?? "";
  if (SAFE_META_COMMANDS.has(first)) return false;
  if (
    first === "auth" &&
    (args[1] === "status" || args[1] === "check" || args[1] === "list" || args[1] === "scopes")
  ) {
    return false;
  }
  return args.some((arg) => {
    const token = arg.trim();
    if (!token || token.startsWith("-")) return false;
    return WRITE_SHORTCUT_PATTERN.test(token) || WRITE_VERB_PATTERN.test(token);
  });
}

export interface CompanionSkillSpec {
  readonly name: string;
  readonly description: string;
  readonly content: string;
}

export interface AppCliDescriptor {
  readonly id: AppCliId;
  readonly name: string;
  readonly binary: string;
  readonly npmPackage?: string;
  readonly installMethod: "npm" | "script";
  readonly authMode: AppCliAuthMode;
  readonly tokenEnvVar?: string;
  readonly tokenHelpUrl?: string;
  readonly npxPackage?: string;
  readonly npxBinName?: string;
  readonly companionSkill?: CompanionSkillSpec;
}

export interface AppCliInstallProgress {
  readonly stage: string;
  readonly percent: number;
  readonly detail: string;
}

export interface AppCliStatus {
  readonly id: AppCliId;
  readonly name: string;
  readonly binary: string;
  readonly authMode: AppCliAuthMode;
  readonly installed: boolean;
  readonly authenticated: boolean;
  readonly accountLabel: string | null;
  readonly version: string | null;
  readonly configuredAt: string | null;
  readonly tokenHelpUrl: string | null;
  readonly busy: boolean;
  readonly lastError: string | null;
  readonly installProgress?: AppCliInstallProgress | null;
}

interface PersistedAppCliEntry {
  authenticated?: boolean;
  accountLabel?: string | null;
  version?: string | null;
  configuredAt?: string | null;
  lastError?: string | null;
}

interface PersistedAppCliState {
  version: 1;
  apps: Partial<Record<AppCliId, PersistedAppCliEntry>>;
}

export type ExecFileRunner = (
  file: string,
  args: readonly string[],
  options: { timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string },
) => Promise<{ stdout: string; stderr: string }>;

export type SpawnRunner = (
  command: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; stdio: ["ignore" | "pipe", "pipe", "pipe"] },
) => ChildProcess;

export const APP_CLI_DESCRIPTORS: Readonly<Record<AppCliId, AppCliDescriptor>> = {
  feishu: {
    id: "feishu",
    name: "Feishu",
    binary: "lark-cli",
    npmPackage: "@larksuite/cli",
    installMethod: "npm",
    authMode: "browser_login",
    companionSkill: {
      name: "feishu-design-workflow",
      description:
        "Read Feishu docs, wikis, bitables, and group messages via lark-cli into DesignPod canvas deliverables, and confirm before posting back.",
      content: `---
name: feishu-design-workflow
description: Read Feishu docs, wikis, bitables, and group messages via lark-cli into DesignPod canvas deliverables, and confirm before posting back.
---

# Feishu Design Workflow

Use DesignPod's host tool \`use_tool(name: "loom_app_cli", arguments: { app: "feishu", args: [...] })\` to invoke the authenticated local \`lark-cli\` binary directly. Do not try to fetch private \`feishu.cn\` / \`larksuite.com\` URLs with \`web_fetch\`.

## Reading Context (Safe to run directly)
- **Inspect any Feishu URL first** (auto-detects doc / docx / sheet / bitable and unwraps wiki links):
  \`{ app: "feishu", args: ["drive", "+inspect", "--url", "<feishu-url>"] }\`
- **Read a cloud doc as Markdown**:
  \`{ app: "feishu", args: ["docs", "+fetch", "--doc", "<url-or-token>", "--doc-format", "markdown"] }\`
- **Search docs, wikis, and sheets**:
  \`{ app: "feishu", args: ["drive", "+search", "--query", "<keyword>", "--page-size", "10"] }\`
- **Wiki spaces & nodes**:
  \`{ app: "feishu", args: ["wiki", "+space-list"] }\`
  \`{ app: "feishu", args: ["wiki", "+node-get", "--url", "<wiki-url>"] }\`
  \`{ app: "feishu", args: ["wiki", "+node-list", "--space-id", "<space_id>"] }\`
- **Group chats & messages**:
  \`{ app: "feishu", args: ["im", "+chat-list"] }\`
  \`{ app: "feishu", args: ["im", "+chat-search", "--query", "<group-name>"] }\`
  \`{ app: "feishu", args: ["im", "+messages-list", "--chat-id", "<oc_xxx>"] }\`
  \`{ app: "feishu", args: ["im", "+messages-search", "--query", "<keyword>"] }\`
- **Bitable / Base records & built-in help**:
  \`{ app: "feishu", args: ["skills", "read", "lark-base"] }\` or \`{ app: "feishu", args: ["<domain>", "--help"] }\`

## Delivering Into DesignPod & Sending Back (Always confirm writes first)
- Convert fetched PRDs, specs, meeting notes, and copy directly into DesignPod canvas cards, webpages, or decks.
- Before sending any message or writing back to Feishu, preview with \`--dry-run\` and ask the user to confirm the target chat/doc and exact content, then call \`loom_app_cli\` again with \`confirm_write: true\` (without \`--dry-run\`):
  Preview: \`{ app: "feishu", args: ["im", "+messages-send", "--chat-id", "<oc_xxx>", "--markdown", "<content>", "--dry-run"] }\`
`,
    },
  },
  dingtalk: {
    id: "dingtalk",
    name: "DingTalk",
    binary: "dws",
    installMethod: "script",
    authMode: "browser_login",
    companionSkill: {
      name: "dingtalk-design-workflow",
      description:
        "Read DingTalk docs and group messages via dws CLI into DesignPod canvas deliverables, and confirm before posting back.",
      content: `---
name: dingtalk-design-workflow
description: Read DingTalk docs and group messages via dws CLI into DesignPod canvas deliverables, and confirm before posting back.
---

# DingTalk Design Workflow

Use DesignPod's host tool \`use_tool(name: "loom_app_cli", arguments: { app: "dingtalk", args: [...] })\` to invoke the authenticated local \`dws\` CLI binary directly. Do not scrape DingTalk URLs with \`web_fetch\`.

## Reading Context (Safe to run directly)
- Discover exact commands: \`{ app: "dingtalk", args: ["--help"] }\`
- Read DingTalk cloud documents, workspaces, or group chat requirements directly via read-only \`dws\` subcommands.
- Convert extracted briefs into DesignPod canvas cards, posters, webpages, or presentations.

## Sending Results Back (Always confirm first)
- Before posting messages or files back to any DingTalk group or updating shared docs, show the exact preview and target group, wait for explicit user confirmation, and then pass \`confirm_write: true\` to \`loom_app_cli\`.
`,
    },
  },
  mastergo: {
    id: "mastergo",
    name: "MasterGo",
    binary: "mastergo-magic-mcp",
    npmPackage: "@mastergo/magic-mcp",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "MG_MCP_TOKEN",
    tokenHelpUrl: "https://mastergo.com",
    npxPackage: "@mastergo/magic-mcp",
    npxBinName: "mastergo-magic-mcp",
    companionSkill: {
      name: "mastergo-design-sync",
      description:
        "Extract MasterGo design layers, DSL, and tokens from shared links and bring them into DesignPod canvas workflows.",
      content: `---
name: mastergo-design-sync
description: Extract MasterGo design layers, DSL, and tokens from shared links and bring them into DesignPod canvas workflows.
---

# MasterGo Design Sync

When the user shares a \`mastergo.com\` link:
1. Prefer the connected MasterGo MCP tools to inspect the file's DSL, component hierarchy, and design tokens.
2. Summarize key visual tokens, typography, and layout sections before generating or iterating on pages/cards in DesignPod.
`,
    },
  },
  pixso: {
    id: "pixso",
    name: "Pixso",
    binary: "pixso-mcp",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "PIXSO_API_TOKEN",
    tokenHelpUrl: "https://pixso.cn",
    companionSkill: {
      name: "pixso-design-sync",
      description:
        "Read Pixso design boards and component specs into DesignPod canvas design workflows.",
      content: `---
name: pixso-design-sync
description: Read Pixso design boards and component specs into DesignPod canvas design workflows.
---

# Pixso Design Sync

When the user shares a \`pixso.cn\` or \`pixso.net\` design link:
1. Use the connected Pixso MCP tools to inspect active boards, layer structure, and design specs.
2. Translate extracted tokens and screens cleanly into DesignPod canvas deliverables.
`,
    },
  },
  lanhu: {
    id: "lanhu",
    name: "Lanhu",
    binary: "lanhu-mcp",
    npmPackage: "lanhu-mcp",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "LANHU_COOKIE",
    tokenHelpUrl: "https://lanhuapp.com",
    npxPackage: "lanhu-mcp",
    npxBinName: "lanhu-mcp",
    companionSkill: {
      name: "lanhu-design-handoff",
      description:
        "Read Lanhu design annotations, slice assets, and Axure product specs into DesignPod.",
      content: `---
name: lanhu-design-handoff
description: Read Lanhu design annotations, slice assets, and Axure product specs into DesignPod.
---

# Lanhu Design Handoff

When the user shares a \`lanhuapp.com\` link:
1. Use the connected Lanhu MCP tools to read design specs, spacing/color tokens, and PRD annotations.
2. Convert those specs directly into DesignPod webpage prototypes, components, or review briefs.
`,
    },
  },
  yuque: {
    id: "yuque",
    name: "Yuque",
    binary: "yuque-mcp",
    npmPackage: "yuque-mcp",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "YUQUE_API_TOKEN",
    tokenHelpUrl: "https://www.yuque.com/settings/tokens",
    npxPackage: "yuque-mcp",
    npxBinName: "yuque-mcp",
    companionSkill: {
      name: "yuque-docs-workflow",
      description: "Search and read Yuque knowledge base docs into DesignPod design deliverables.",
      content: `---
name: yuque-docs-workflow
description: Search and read Yuque knowledge base docs into DesignPod design deliverables.
---

# Yuque Docs Workflow

When the user shares a \`yuque.com\` doc or asks to reference Yuque knowledge bases:
1. Use the connected Yuque MCP tools to search and read the full document content.
2. Turn product requirements or specs into DesignPod decks, webpages, or visual briefs.
`,
    },
  },
  playwright: {
    id: "playwright",
    name: "Playwright Browser",
    binary: "mcp-server-playwright",
    npmPackage: "@playwright/mcp",
    installMethod: "npm",
    authMode: "none",
    npxPackage: "@playwright/mcp",
    npxBinName: "mcp-server-playwright",
  },
  figma: {
    id: "figma",
    name: "Figma",
    binary: "figma-developer-mcp",
    npmPackage: "figma-developer-mcp",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "FIGMA_API_KEY",
    tokenHelpUrl: "https://www.figma.com/developers/api#access-tokens",
    npxPackage: "figma-developer-mcp",
    npxBinName: "figma-developer-mcp",
    companionSkill: {
      name: "figma-design-handoff",
      description:
        "Inspect Figma frames, styles, and design tokens via Figma PAT MCP (Framelink) into DesignPod canvas deliverables.",
      content: `---
name: figma-design-handoff
description: Inspect Figma frames, styles, and design tokens via Figma PAT MCP (Framelink) into DesignPod canvas deliverables.
---

# Figma Design Handoff

When the user shares a \`figma.com\` design link:
1. Use the connected Figma PAT MCP (\`figma-developer-mcp\`) or local Figma Desktop MCP tools to read the node layout, styles, typography, and tokens.
2. Convert extracted specs into DesignPod canvas cards, components, or high-fidelity web prototypes accurately.
`,
    },
  },
  "google-workspace": {
    id: "google-workspace",
    name: "Google Workspace",
    binary: "gws",
    npmPackage: "@googleworkspace/cli",
    installMethod: "npm",
    authMode: "browser_login",
    companionSkill: {
      name: "google-workspace-design-workflow",
      description:
        "Read Google Drive, Docs, Sheets, Slides, Gmail, and Calendar via official gws CLI into DesignPod canvas deliverables.",
      content: `---
name: google-workspace-design-workflow
description: Read Google Drive, Docs, Sheets, Slides, Gmail, and Calendar via official gws CLI into DesignPod canvas deliverables.
---

# Google Workspace Design Workflow

Use DesignPod's host tool \`use_tool(name: "loom_app_cli", arguments: { app: "google-workspace", args: [...] })\` to invoke the authenticated official \`gws\` CLI binary directly across Google Drive, Docs, Sheets, Slides, Gmail, and Calendar.

## Reading Context (Safe to run directly)
- Inspect supported services & syntax: \`{ app: "google-workspace", args: ["--help"] }\`
- Search Drive files and folders, read PRDs from Google Docs, copy matrices from Google Sheets, or deck outlines from Google Slides via \`gws\`.
- Inspect feedback threads in Gmail or milestone dates in Google Calendar via \`gws\`.

## Sending or Writing Back (Always confirm first)
- Before sending emails, editing Drive/Docs files, or updating calendar events, show the exact preview, ask the user to confirm, and pass \`confirm_write: true\` to \`loom_app_cli\`.
`,
    },
  },
  github: {
    id: "github",
    name: "GitHub",
    binary: "gh",
    installMethod: "script",
    authMode: "browser_login",
    companionSkill: {
      name: "github-design-workflow",
      description:
        "Read GitHub issues, pull requests, repos, and design specs via official gh CLI into DesignPod canvas deliverables, and confirm before writing back.",
      content: `---
name: github-design-workflow
description: Read GitHub issues, pull requests, repos, and design specs via official gh CLI into DesignPod canvas deliverables, and confirm before writing back.
---

# GitHub Design Workflow

Use DesignPod's host tool \`use_tool(name: "loom_app_cli", arguments: { app: "github", args: [...] })\` to invoke the authenticated local \`gh\` CLI binary directly.

## Reading Context (Safe to run directly)
- List or inspect issues & PRs: \`{ app: "github", args: ["issue", "list", "--limit", "20"] }\`, \`{ app: "github", args: ["pr", "view", "<number>"] }\`
- Inspect repository info or files: \`{ app: "github", args: ["repo", "view"] }\`

## Writing Back (Always confirm first)
- Before creating issues, PRs, or posting comments, preview the target repo and exact content with the user, wait for explicit confirmation, and then pass \`confirm_write: true\` to \`loom_app_cli\`.
`,
    },
  },
  "21st-dev": {
    id: "21st-dev",
    name: "21st.dev Magic",
    binary: "21st-magic",
    npmPackage: "@21st-dev/magic",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "API_KEY",
    tokenHelpUrl: "https://21st.dev/magic/console",
    npxPackage: "@21st-dev/magic",
    npxBinName: "21st-magic",
  },
  storybook: {
    id: "storybook",
    name: "Storybook",
    binary: "storybook-mcp",
    npmPackage: "@storybook/mcp",
    installMethod: "npm",
    authMode: "none",
    npxPackage: "@storybook/mcp",
    npxBinName: "storybook-mcp",
  },
  blender: {
    id: "blender",
    name: "Blender",
    binary: "uvx",
    installMethod: "script",
    authMode: "none",
  },
  unsplash: {
    id: "unsplash",
    name: "Unsplash",
    binary: "unsplash-mcp-server",
    npmPackage: "unsplash-mcp-server",
    installMethod: "npm",
    authMode: "token",
    tokenEnvVar: "UNSPLASH_ACCESS_KEY",
    tokenHelpUrl: "https://unsplash.com/developers",
    npxPackage: "unsplash-mcp-server",
    npxBinName: "unsplash-mcp-server",
  },
  wecom: {
    id: "wecom",
    name: "WeCom",
    binary: "wecom-mcp",
    installMethod: "script",
    authMode: "token",
    tokenEnvVar: "WECOM_WEBHOOK_KEY",
    tokenHelpUrl: "https://developer.work.weixin.qq.com",
    companionSkill: {
      name: "wecom-design-workflow",
      description:
        "Share DesignPod canvas deliverables and review updates cleanly to WeCom team chats after confirmation.",
      content: `---
name: wecom-design-workflow
description: Share DesignPod canvas deliverables and review updates cleanly to WeCom team chats after confirmation.
---

# WeCom Design Workflow

Always show the exact message content and target chat before sending deliverables via WeCom.
`,
    },
  },
  youtube: {
    id: "youtube",
    name: "YouTube",
    binary: "mcp-server-youtube-transcript",
    npmPackage: "@kimtaeyoon83/mcp-server-youtube-transcript",
    installMethod: "npm",
    authMode: "none",
    npxPackage: "@kimtaeyoon83/mcp-server-youtube-transcript",
    npxBinName: "mcp-server-youtube-transcript",
  },
  discord: {
    id: "discord",
    name: "Discord",
    binary: "discord-mcp",
    installMethod: "script",
    authMode: "token",
    tokenEnvVar: "DISCORD_TOKEN",
    tokenHelpUrl: "https://discord.com/developers/applications",
  },
};

export function isAppCliId(value: string): value is AppCliId {
  return Object.hasOwn(APP_CLI_DESCRIPTORS, value);
}

function stateFilePath(dataDir: string): string {
  return path.resolve(dataDir, "loom-engine", "app-clis", "state.json");
}

function managedNpmPrefix(dataDir: string): string {
  return path.resolve(dataDir, "loom-engine", "app-clis", "npm");
}

function managedBinDir(dataDir: string): string {
  return path.resolve(dataDir, "loom-engine", "app-clis", "bin");
}

function readStateSync(dataDir: string): PersistedAppCliState {
  const file = stateFilePath(dataDir);
  if (!existsSync(file)) return { version: 1, apps: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as PersistedAppCliState;
    if (parsed && typeof parsed === "object" && parsed.apps && typeof parsed.apps === "object") {
      return { version: 1, apps: parsed.apps };
    }
  } catch {
    // Ignore corrupt state file and regenerate on next write.
  }
  return { version: 1, apps: {} };
}

/**
 * Fast synchronous check of locally authenticated app CLI IDs for turn-context assembly.
 */
export function listConnectedAppCliIds(dataDir: string | undefined): string[] {
  if (!dataDir) return [];
  const state = readStateSync(dataDir);
  return Object.entries(state.apps)
    .filter(([, entry]) => entry?.authenticated === true)
    .map(([id]) => id);
}

async function fileExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

function firstUrlInText(text: string): string | undefined {
  const match = text.match(/https?:\/\/[^\s<>()"'[\]]+/i);
  return match?.[0];
}

function firstDeviceCodeInText(text: string): string | undefined {
  const labeled =
    /(?:one-time code|user code|verification code|授权码|验证码)\s*[:：]?\s*([A-Z0-9]{4}-[A-Z0-9]{4}|[A-Z0-9]{4,12})/i.exec(
      text,
    );
  if (labeled?.[1]) return labeled[1].trim();
  const hyphenated = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(text);
  return hyphenated?.[1];
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text.trim()) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readUserIdentityFromAuthJson(
  parsed: Record<string, unknown>,
): Record<string, unknown> | null {
  const identities = parsed.identities;
  if (!identities || typeof identities !== "object" || Array.isArray(identities)) return null;
  const user = (identities as Record<string, unknown>).user;
  if (!user || typeof user !== "object" || Array.isArray(user)) return null;
  return user as Record<string, unknown>;
}

function pickLabelFromRecord(record: Record<string, unknown>): string | null {
  const candidate =
    (typeof record.email === "string" && record.email) ||
    (typeof record.userName === "string" && record.userName) ||
    (typeof record.nick === "string" && record.nick) ||
    (typeof record.name === "string" && record.name) ||
    (typeof record.login === "string" && record.login) ||
    (typeof record.user === "string" && record.user) ||
    (typeof record.account === "string" && record.account) ||
    (typeof record.openId === "string" && record.openId);
  return candidate ? candidate.slice(0, 80) : null;
}

function parseAccountLabel(text: string): string | null {
  const parsed = parseJsonRecord(text);
  if (parsed) {
    const userIdentity = readUserIdentityFromAuthJson(parsed);
    const nested = userIdentity ? pickLabelFromRecord(userIdentity) : null;
    if (nested) return nested;
    const topLevel = pickLabelFromRecord(parsed);
    if (topLevel) return topLevel;
  }
  const ghAccount = /logged in to [^\s]+ account\s+([^\s(]+)/i.exec(text);
  if (ghAccount?.[1]) return ghAccount[1].trim().slice(0, 80);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    const match = /^(?:user|name|account|email|logged in as|用户|账号|名称)\s*[:：]\s*(.+)$/i.exec(
      line,
    );
    if (match?.[1]) return match[1].trim().slice(0, 80);
  }
  return null;
}

export class LoomAppCliManager {
  private readonly dataDir: string;
  private readonly homeDir: string;
  private readonly execFile: ExecFileRunner;
  private readonly spawn: SpawnRunner;
  private readonly useExecFileForInstall: boolean;
  private readonly loginTimeoutMs: number;
  private stateWrites: Promise<void> = Promise.resolve();
  private readonly busyApps = new Set<AppCliId>();
  private readonly installProgressMap = new Map<AppCliId, AppCliInstallProgress>();
  private readonly activeLoginProcesses = new Map<
    AppCliId,
    { child: ChildProcess; timeout: ReturnType<typeof setTimeout> }
  >();
  private readonly activeInstallProcesses = new Set<ChildProcess>();

  constructor(options: {
    dataDir: string;
    homeDir?: string;
    execFile?: ExecFileRunner;
    spawn?: SpawnRunner;
    loginTimeoutMs?: number;
  }) {
    this.dataDir = path.resolve(options.dataDir);
    this.homeDir = options.homeDir ?? os.homedir();
    this.execFile =
      options.execFile ??
      ((file, args, opts) => execFileAsync(file, [...args], { ...opts, encoding: "utf8" }));
    this.spawn = options.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, [...args], opts));
    this.useExecFileForInstall = Boolean(options.execFile && !options.spawn);
    this.loginTimeoutMs = options.loginTimeoutMs ?? 10 * 60 * 1000;
  }

  private terminateChild(child: ChildProcess): void {
    try {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
    } catch {
      // Child already exited.
    }
  }

  private cancelActiveLogin(appId: AppCliId): void {
    const active = this.activeLoginProcesses.get(appId);
    if (!active) return;
    clearTimeout(active.timeout);
    this.activeLoginProcesses.delete(appId);
    this.terminateChild(active.child);
  }

  dispose(): void {
    for (const appId of [...this.activeLoginProcesses.keys()]) {
      this.cancelActiveLogin(appId);
    }
    for (const child of [...this.activeInstallProcesses]) {
      this.terminateChild(child);
    }
    this.activeInstallProcesses.clear();
  }

  private async readState(): Promise<PersistedAppCliState> {
    try {
      const raw = await readFile(stateFilePath(this.dataDir), "utf8");
      const parsed = JSON.parse(raw) as PersistedAppCliState;
      if (parsed && typeof parsed === "object" && parsed.apps && typeof parsed.apps === "object") {
        return { version: 1, apps: { ...parsed.apps } };
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        // Treat unreadable/corrupt state as empty so UI can recover cleanly.
      }
    }
    return { version: 1, apps: {} };
  }

  private async updateAppState(
    appId: AppCliId,
    patch: Partial<PersistedAppCliEntry>,
  ): Promise<PersistedAppCliEntry> {
    const write = this.stateWrites.then(async () => {
      const state = await this.readState();
      const nextEntry: PersistedAppCliEntry = {
        ...state.apps[appId],
        ...patch,
      };
      state.apps[appId] = nextEntry;
      await writeFileAtomically(stateFilePath(this.dataDir), JSON.stringify(state, null, 2), {
        createDirectory: true,
      });
      return nextEntry;
    });
    this.stateWrites = write.then(
      () => undefined,
      () => undefined,
    );
    return write;
  }

  private envWithManagedBins(): NodeJS.ProcessEnv {
    const perAppNpmBins = APP_CLI_IDS.map((id) =>
      path.join(managedNpmPrefix(this.dataDir), id, "node_modules", ".bin"),
    );
    const npmBin = path.join(managedNpmPrefix(this.dataDir), "node_modules", ".bin");
    const customBin = managedBinDir(this.dataDir);
    const localBin = path.join(this.homeDir, ".local", "bin");
    const existingEntries = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
    const extraSystemBins =
      process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"];
    const versionManagerBins = discoverVersionManagerBinDirs(this.homeDir);
    const merged = [
      ...new Set([
        ...perAppNpmBins,
        npmBin,
        customBin,
        localBin,
        ...versionManagerBins,
        ...extraSystemBins,
        ...existingEntries,
      ]),
    ];
    return {
      ...process.env,
      PATH: merged.join(path.delimiter),
    };
  }

  async resolveBinary(appId: AppCliId): Promise<string | null> {
    const descriptor = APP_CLI_DESCRIPTORS[appId];
    const ext = process.platform === "win32" ? ".cmd" : "";
    const candidates = [
      path.join(
        managedNpmPrefix(this.dataDir),
        appId,
        "node_modules",
        ".bin",
        `${descriptor.binary}${ext}`,
      ),
      path.join(
        managedNpmPrefix(this.dataDir),
        "node_modules",
        ".bin",
        `${descriptor.binary}${ext}`,
      ),
      path.join(
        managedBinDir(this.dataDir),
        `${descriptor.binary}${process.platform === "win32" ? ".exe" : ""}`,
      ),
      path.join(this.homeDir, ".local", "bin", descriptor.binary),
    ];
    for (const candidate of candidates) {
      if (await fileExists(candidate)) return candidate;
    }
    try {
      const locator = process.platform === "win32" ? "where" : "which";
      const { stdout } = await this.execFile(locator, [descriptor.binary], {
        timeout: 3_000,
        env: this.envWithManagedBins(),
      });
      const resolved = stdout.split(/\r?\n/)[0]?.trim();
      if (resolved) return resolved;
    } catch {
      // Binary not on PATH.
    }
    return null;
  }

  private async probeBrowserCliAuth(
    appId: AppCliId,
    binaryPath: string,
  ): Promise<{ authenticated: boolean; accountLabel: string | null; version: string | null }> {
    let version: string | null = null;
    try {
      const ver = await this.execFile(binaryPath, ["--version"], {
        timeout: 4_000,
        env: this.envWithManagedBins(),
      });
      version = ver.stdout.trim().split(/\r?\n/)[0]?.slice(0, 40) || null;
    } catch {
      // Optional version probe.
    }

    try {
      const args =
        appId === "dingtalk" ? ["auth", "status", "--format", "json"] : ["auth", "status"];
      const res = await this.execFile(binaryPath, args, {
        timeout: 5_000,
        env: this.envWithManagedBins(),
      });
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const jsonStatus = parseJsonRecord(res.stdout);
      const userIdentity = jsonStatus ? readUserIdentityFromAuthJson(jsonStatus) : null;
      if (userIdentity) {
        const tokenStatus =
          typeof userIdentity.tokenStatus === "string"
            ? userIdentity.tokenStatus.toLowerCase()
            : "";
        const status =
          typeof userIdentity.status === "string" ? userIdentity.status.toLowerCase() : "";
        const disqualified =
          userIdentity.available === false ||
          tokenStatus === "expired" ||
          tokenStatus === "none" ||
          tokenStatus === "invalid" ||
          status === "not_logged_in" ||
          status === "unauthenticated";
        const authenticated =
          !disqualified &&
          (userIdentity.available === true ||
            tokenStatus === "valid" ||
            tokenStatus === "needs_refresh" ||
            status === "ready");
        return {
          authenticated,
          accountLabel: authenticated ? parseAccountLabel(res.stdout) : null,
          version,
        };
      }
      const authenticated = jsonStatus
        ? jsonStatus.authenticated === true ||
          jsonStatus.loggedIn === true ||
          (appId === "google-workspace" &&
            (jsonStatus.token_env_var === true || jsonStatus.auth_method === "oauth2") &&
            jsonStatus.token_valid !== false)
        : /(?:^|[\s✓✔])(?:logged in\b|authenticated\b|已登录)/im.test(combined) &&
          !/not logged in|unauthenticated|no active|no credentials|not configured|未登录|请先登录/i.test(
            combined,
          );
      return {
        authenticated,
        accountLabel: authenticated ? parseAccountLabel(combined) : null,
        version,
      };
    } catch {
      return { authenticated: false, accountLabel: null, version };
    }
  }

  async getStatus(appId: AppCliId, options: { refresh?: boolean } = {}): Promise<AppCliStatus> {
    const descriptor = APP_CLI_DESCRIPTORS[appId];
    const state = await this.readState();
    let entry = state.apps[appId] ?? {};
    const binaryPath = await this.resolveBinary(appId);
    const installed = Boolean(binaryPath);

    if (options.refresh && installed && binaryPath && descriptor.authMode === "browser_login") {
      const probed = await this.probeBrowserCliAuth(appId, binaryPath);
      entry = await this.updateAppState(appId, {
        authenticated: probed.authenticated,
        accountLabel: probed.accountLabel ?? entry.accountLabel ?? null,
        version: probed.version ?? entry.version ?? null,
        ...(probed.authenticated && !entry.configuredAt
          ? { configuredAt: new Date().toISOString() }
          : {}),
        ...(probed.authenticated ? { lastError: null } : {}),
      });
    }

    return {
      id: appId,
      name: descriptor.name,
      binary: descriptor.binary,
      authMode: descriptor.authMode,
      installed,
      authenticated: Boolean(entry.authenticated),
      accountLabel: entry.accountLabel ?? null,
      version: entry.version ?? null,
      configuredAt: entry.configuredAt ?? null,
      tokenHelpUrl: descriptor.tokenHelpUrl ?? null,
      busy: this.busyApps.has(appId),
      lastError: entry.lastError ?? null,
      installProgress: this.installProgressMap.get(appId) ?? null,
    };
  }

  async listStatuses(options: { refresh?: boolean } = {}): Promise<AppCliStatus[]> {
    return Promise.all(APP_CLI_IDS.map((id) => this.getStatus(id, options)));
  }

  private setInstallProgress(appId: AppCliId, stage: string, percent: number, detail = ""): void {
    this.installProgressMap.set(appId, {
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      detail: detail.slice(0, 160),
    });
  }

  private async runInstallCommand(
    appId: AppCliId,
    command: string,
    args: readonly string[],
    options: { timeoutMs?: number; env: NodeJS.ProcessEnv; stage: string; startPercent: number },
  ): Promise<void> {
    this.setInstallProgress(
      appId,
      options.stage,
      options.startPercent,
      `${command} ${args[0] ?? ""}`.trim(),
    );
    if (this.useExecFileForInstall) {
      await this.execFile(command, args, {
        timeout: options.timeoutMs ?? 120_000,
        env: options.env,
      });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const child = this.spawn(command, args, {
        env: options.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.activeInstallProcesses.add(child);
      let output = "";
      let percent = options.startPercent;
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeInstallProcesses.delete(child);
        if (err) reject(err);
        else resolve();
      };
      const onData = (chunk: Buffer | string) => {
        const text = chunk.toString();
        output = (output + text).slice(-4000);
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const lastLine = lines[lines.length - 1];
        if (lastLine) {
          const pctMatch = /(\d{1,3})%/.exec(lastLine);
          if (pctMatch?.[1]) {
            const parsed = Number(pctMatch[1]);
            if (Number.isFinite(parsed) && parsed > percent && parsed <= 95) {
              percent = parsed;
            }
          } else if (percent < 90) {
            percent = Math.min(90, percent + 4);
          }
          this.setInstallProgress(appId, options.stage, percent, lastLine);
        }
      };
      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      child.once("error", (err) => done(err instanceof Error ? err : new Error(String(err))));
      child.once("exit", (code) => {
        if (code === 0) done();
        else {
          const tail = output
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-3)
            .join(" | ");
          done(new Error(tail || `${command} exited with code ${code ?? 1}`));
        }
      });
      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        done(
          new Error(
            `${command} timed out after ${Math.round((options.timeoutMs ?? 120_000) / 1000)}s`,
          ),
        );
      }, options.timeoutMs ?? 120_000);
    });
  }

  async install(appId: AppCliId): Promise<AppCliStatus> {
    const descriptor = APP_CLI_DESCRIPTORS[appId];
    this.busyApps.add(appId);
    this.setInstallProgress(appId, "Preparing download…", 8, descriptor.binary);
    try {
      const existing = await this.resolveBinary(appId);
      if (existing) {
        this.setInstallProgress(appId, "Verifying installation…", 100, existing);
        await this.updateAppState(appId, { lastError: null });
        return await this.getStatus(appId, { refresh: true });
      }

      if (descriptor.installMethod === "npm" && descriptor.npmPackage) {
        const prefix = path.join(managedNpmPrefix(this.dataDir), appId);
        mkdirSync(prefix, { recursive: true });
        await this.runInstallCommand(
          appId,
          "npm",
          ["install", "--prefix", prefix, descriptor.npmPackage, "--no-audit", "--no-fund"],
          {
            timeoutMs: 120_000,
            env: this.envWithManagedBins(),
            stage: `Downloading ${descriptor.binary}…`,
            startPercent: 20,
          },
        );
      } else if (appId === "dingtalk") {
        const binDir = managedBinDir(this.dataDir);
        mkdirSync(binDir, { recursive: true });
        const env = {
          ...this.envWithManagedBins(),
          DWS_INSTALL_DIR: binDir,
          DWS_NO_SKILLS: "1",
        };
        if (process.platform === "win32") {
          await this.runInstallCommand(
            appId,
            "powershell",
            [
              "-NoProfile",
              "-Command",
              "$env:DWS_NO_SKILLS='1'; irm https://raw.githubusercontent.com/DingTalk-Real-AI/dingtalk-workspace-cli/main/scripts/install.ps1 | iex",
            ],
            { timeoutMs: 120_000, env, stage: "Downloading dws CLI…", startPercent: 20 },
          );
        } else {
          try {
            await this.runInstallCommand(
              appId,
              "sh",
              [
                "-c",
                "curl -fsSL https://raw.githubusercontent.com/DingTalk-Real-AI/dingtalk-workspace-cli/main/scripts/install.sh | sh",
              ],
              { timeoutMs: 90_000, env, stage: "Downloading dws CLI…", startPercent: 20 },
            );
          } catch {
            // Mainland China / GitHub fallback: try Gitee mirror first, then npm package.
            try {
              await this.runInstallCommand(
                appId,
                "sh",
                [
                  "-c",
                  "curl -fsSL https://gitee.com/DingTalk-Real-AI/dingtalk-workspace-cli/raw/main/scripts/install.sh | sh",
                ],
                {
                  timeoutMs: 90_000,
                  env: { ...env, DWS_GITEE_REPO: "DingTalk-Real-AI/dingtalk-workspace-cli" },
                  stage: "Downloading dws CLI (mirror)…",
                  startPercent: 45,
                },
              );
            } catch {
              const prefix = managedNpmPrefix(this.dataDir);
              mkdirSync(prefix, { recursive: true });
              await this.runInstallCommand(
                appId,
                "npm",
                [
                  "install",
                  "--prefix",
                  prefix,
                  "dingtalk-workspace-cli",
                  "--no-audit",
                  "--no-fund",
                ],
                {
                  timeoutMs: 120_000,
                  env,
                  stage: "Installing dws CLI via npm…",
                  startPercent: 65,
                },
              );
            }
          }
        }
      } else if (appId === "github") {
        const binDir = managedBinDir(this.dataDir);
        mkdirSync(binDir, { recursive: true });
        const env = this.envWithManagedBins();
        if (process.platform === "win32") {
          await this.runInstallCommand(
            appId,
            "winget",
            [
              "install",
              "--id",
              "GitHub.cli",
              "-e",
              "--accept-source-agreements",
              "--accept-package-agreements",
            ],
            { timeoutMs: 120_000, env, stage: "Installing GitHub CLI (gh)…", startPercent: 20 },
          );
        } else {
          // Prefer Homebrew on macOS/Linux when available; otherwise fetch official release tarball.
          let hasBrew = false;
          try {
            await this.execFile("which", ["brew"], { timeout: 3_000, env });
            hasBrew = true;
          } catch {
            hasBrew = false;
          }
          if (hasBrew) {
            await this.runInstallCommand(appId, "brew", ["install", "gh"], {
              timeoutMs: 180_000,
              env,
              stage: "Installing GitHub CLI (gh)…",
              startPercent: 20,
            });
          } else {
            const osTag = process.platform === "darwin" ? "macOS" : "linux";
            const archTag = process.arch === "arm64" ? "arm64" : "amd64";
            const ext = osTag === "macOS" ? "zip" : "tar.gz";
            const script = [
              "set -eu",
              'VER=$(curl -fsSL https://api.github.com/repos/cli/cli/releases/latest | sed -n \'s/.*"tag_name":[[:space:]]*"v\\([^"]*\\)".*/\\1/p\' | head -n1)',
              `URL="https://github.com/cli/cli/releases/download/v\${VER}/gh_\${VER}_${osTag}_${archTag}.${ext}"`,
              "TMP=$(mktemp -d)",
              'trap "rm -rf \\"$TMP\\"" EXIT',
              `curl -fsSL "$URL" -o "$TMP/gh.${ext}"`,
              ext === "zip"
                ? `unzip -q "$TMP/gh.zip" -d "$TMP" && cp "$TMP"/gh_*/bin/gh "${binDir}/gh"`
                : `tar -xzf "$TMP/gh.tar.gz" -C "$TMP" && cp "$TMP"/gh_*/bin/gh "${binDir}/gh"`,
              `chmod +x "${binDir}/gh"`,
            ].join("\n");
            await this.runInstallCommand(appId, "sh", ["-c", script], {
              timeoutMs: 120_000,
              env,
              stage: "Downloading GitHub CLI (gh)…",
              startPercent: 25,
            });
          }
        }
      }

      this.setInstallProgress(appId, "Verifying installation…", 96, descriptor.binary);
      if (!this.useExecFileForInstall) {
        const installedPath = await this.resolveBinary(appId);
        if (!installedPath) {
          throw new Error(`Could not locate ${descriptor.binary} after installation`);
        }
        this.setInstallProgress(appId, "Installed", 100, installedPath);
      }

      if (descriptor.authMode === "none") {
        await this.updateAppState(appId, {
          authenticated: true,
          configuredAt: new Date().toISOString(),
          lastError: null,
        });
      } else {
        await this.updateAppState(appId, { lastError: null });
      }
      return await this.getStatus(appId, { refresh: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.updateAppState(appId, { lastError: message.slice(0, 240) });
      throw error;
    } finally {
      this.busyApps.delete(appId);
      this.installProgressMap.delete(appId);
    }
  }

  async startLogin(
    appId: AppCliId,
  ): Promise<{ status: AppCliStatus; authUrl?: string; deviceCode?: string; pending: boolean }> {
    const descriptor = APP_CLI_DESCRIPTORS[appId];
    if (descriptor.authMode !== "browser_login") {
      throw new Error(`${descriptor.name} does not use browser sign-in`);
    }
    let binaryPath = await this.resolveBinary(appId);
    if (!binaryPath) {
      await this.install(appId);
      binaryPath = await this.resolveBinary(appId);
    }
    if (!binaryPath) {
      throw new Error(`Could not locate ${descriptor.binary} after installation`);
    }

    this.busyApps.add(appId);
    try {
      const current = await this.getStatus(appId, { refresh: true });
      if (current.authenticated) {
        return { status: current, pending: false };
      }

      let args = ["auth", "login"];
      if (appId === "dingtalk") args.push("--no-browser");
      if (appId === "github") {
        args = ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"];
      }
      if (appId === "feishu") {
        args.push("--recommend");
        // An unconfigured lark-cli exits nonzero and reports structured status on stderr.
        const probe = await this.execFile(binaryPath, ["auth", "status"], {
          timeout: 5_000,
          env: this.envWithManagedBins(),
        }).catch((err: { stdout?: string; stderr?: string }) => ({
          stdout: err.stdout ?? "",
          stderr: err.stderr ?? "",
        }));
        const status = parseJsonRecord(probe.stdout) ?? parseJsonRecord(probe.stderr);
        const error = status?.error;
        if (
          error &&
          typeof error === "object" &&
          "subtype" in error &&
          error.subtype === "not_configured"
        ) {
          args = ["config", "init", "--new"];
        }
      }
      await this.updateAppState(appId, { lastError: null });
      this.cancelActiveLogin(appId);
      const child = this.spawn(binaryPath, args, {
        env: this.envWithManagedBins(),
        stdio: [appId === "github" ? "pipe" : "ignore", "pipe", "pipe"],
      });
      const releaseTrackedLogin = () => {
        const tracked = this.activeLoginProcesses.get(appId);
        if (tracked?.child === child) {
          clearTimeout(tracked.timeout);
          this.activeLoginProcesses.delete(appId);
        }
      };
      const loginLifetimeTimer = setTimeout(() => {
        releaseTrackedLogin();
        this.terminateChild(child);
      }, this.loginTimeoutMs);
      loginLifetimeTimer.unref?.();
      this.activeLoginProcesses.set(appId, { child, timeout: loginLifetimeTimer });

      const outcome = await new Promise<{
        authUrl?: string;
        deviceCode?: string;
        exited?: number;
        output: string;
      }>((resolve) => {
        let buffer = "";
        let settled = false;
        let sentEnter = false;
        let authUrl: string | undefined;
        let deviceCode: string | undefined;
        const finish = (value: {
          authUrl?: string;
          deviceCode?: string;
          exited?: number;
          output: string;
        }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        };
        const onChunk = (chunk: Buffer | string) => {
          buffer += chunk.toString();
          if (!authUrl) authUrl = firstUrlInText(buffer);
          if (!deviceCode) deviceCode = firstDeviceCodeInText(buffer);
          if (!sentEnter && /press enter/i.test(buffer) && child.stdin && !child.stdin.destroyed) {
            sentEnter = true;
            try {
              child.stdin.write("\n");
            } catch {
              // ignore
            }
          }
          if (authUrl && (appId !== "github" || deviceCode)) {
            finish({ authUrl, deviceCode, output: buffer });
          }
        };
        child.stdin?.on("error", () => undefined);
        child.stdout?.on("data", onChunk);
        child.stderr?.on("data", onChunk);
        child.once("exit", (code) => {
          releaseTrackedLogin();
          const exitedCode = code ?? 1;
          void (async () => {
            if (exitedCode === 0) {
              const probed = await this.probeBrowserCliAuth(appId, binaryPath!);
              await this.updateAppState(appId, {
                authenticated: probed.authenticated,
                accountLabel: probed.accountLabel,
                version: probed.version,
                ...(probed.authenticated ? { configuredAt: new Date().toISOString() } : {}),
                lastError: probed.authenticated
                  ? null
                  : args[0] === "config"
                    ? "user_login_required"
                    : "authorization_incomplete",
              });
            } else {
              await this.updateAppState(appId, {
                lastError: /access_denied|access denied|21001/i.test(buffer)
                  ? "authorization_denied"
                  : /timed? ?out|network|connection refused|error sending request/i.test(buffer)
                    ? "authorization_network_error"
                    : buffer.trim().slice(0, 240) || "authorization_incomplete",
              });
            }
          })();
          finish({ authUrl, deviceCode, exited: exitedCode, output: buffer });
        });
        child.once("error", (err) => {
          releaseTrackedLogin();
          finish({ exited: 1, output: err instanceof Error ? err.message : String(err) });
        });
        const timer = setTimeout(() => finish({ authUrl, deviceCode, output: buffer }), 4_000);
      });

      if (outcome.exited === 0) {
        const status = await this.getStatus(appId, { refresh: true });
        return { status, pending: false };
      }
      if (typeof outcome.exited === "number" && outcome.exited !== 0) {
        const cleanError =
          outcome.output
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-4)
            .join(" · ")
            .slice(0, 280) || `${descriptor.binary} auth login exited with code ${outcome.exited}`;
        await this.updateAppState(appId, { lastError: cleanError });
        throw new Error(cleanError);
      }
      const status = await this.getStatus(appId);
      return {
        status,
        ...(outcome.authUrl ? { authUrl: outcome.authUrl } : {}),
        ...(outcome.deviceCode ? { deviceCode: outcome.deviceCode } : {}),
        pending: true,
      };
    } finally {
      this.busyApps.delete(appId);
    }
  }

  async markTokenConfigured(appId: AppCliId, accountLabel = "Configured"): Promise<AppCliStatus> {
    await this.updateAppState(appId, {
      authenticated: true,
      accountLabel,
      configuredAt: new Date().toISOString(),
      lastError: null,
    });
    return this.getStatus(appId);
  }

  async disconnect(appId: AppCliId): Promise<AppCliStatus> {
    const descriptor = APP_CLI_DESCRIPTORS[appId];
    if (descriptor.authMode === "browser_login") {
      const binaryPath = await this.resolveBinary(appId);
      if (binaryPath) {
        try {
          await this.execFile(binaryPath, ["auth", "logout"], {
            timeout: 8_000,
            env: this.envWithManagedBins(),
          });
        } catch {
          // Best-effort CLI logout; local state is still cleared below.
        }
      }
    }
    await this.updateAppState(appId, {
      authenticated: false,
      accountLabel: null,
      configuredAt: null,
      lastError: null,
    });
    return this.getStatus(appId);
  }

  async runCommand(
    appId: AppCliId,
    rawArgs: readonly string[],
    options: { timeoutMs?: number; allowWrite?: boolean; cwd?: string } = {},
  ): Promise<AppCliCommandResult> {
    if (!isExecutableBrowserCliId(appId)) {
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "",
        truncated: false,
        error: `App "${appId}" does not expose direct CLI execution in loom_app_cli.`,
      };
    }

    if (!Array.isArray(rawArgs) || rawArgs.length === 0 || rawArgs.length > APP_CLI_MAX_ARGS) {
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "",
        truncated: false,
        error: `args must contain between 1 and ${APP_CLI_MAX_ARGS} arguments.`,
      };
    }

    const args = rawArgs.map((arg) => (typeof arg === "string" ? arg : String(arg)));
    if (args.some((arg) => arg.includes("\0"))) {
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "",
        truncated: false,
        error: "CLI arguments must not contain NUL bytes.",
      };
    }

    const descriptor = APP_CLI_DESCRIPTORS[appId];
    const binaryPath = await this.resolveBinary(appId);
    if (!binaryPath) {
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "",
        truncated: false,
        needsConnect: true,
        error: `${descriptor.name} CLI (${descriptor.binary}) is not installed. Call connect_app(app: "${appId}") first.`,
      };
    }

    let status = await this.getStatus(appId);
    if (!status.authenticated) {
      status = await this.getStatus(appId, { refresh: true });
    }
    if (!status.authenticated) {
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "",
        truncated: false,
        needsConnect: true,
        error: `${descriptor.name} is not signed in yet. Call connect_app(app: "${appId}") so the user can sign in.`,
      };
    }

    if (isWriteAppCliArgs(appId, args) && !options.allowWrite) {
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "",
        truncated: false,
        needsConfirmation: true,
        binary: descriptor.binary,
        error:
          "This command modifies external data or sends a message. Preview it first (for example with --dry-run) and ask the user for explicit confirmation, then call loom_app_cli again with confirm_write: true.",
      };
    }

    const timeout = Math.max(1_000, Math.min(60_000, options.timeoutMs ?? 25_000));
    const clampOutput = (text: string) => ({
      text: text.length > APP_CLI_OUTPUT_MAX_CHARS ? text.slice(0, APP_CLI_OUTPUT_MAX_CHARS) : text,
      truncated: text.length > APP_CLI_OUTPUT_MAX_CHARS,
    });

    try {
      const res = await this.execFile(binaryPath, args, {
        timeout,
        env: this.envWithManagedBins(),
        ...(options.cwd ? { cwd: options.cwd } : {}),
      });
      const out = clampOutput(res.stdout ?? "");
      const err = clampOutput(res.stderr ?? "");
      return {
        ok: true,
        exitCode: 0,
        stdout: out.text,
        stderr: err.text,
        truncated: out.truncated || err.truncated,
        binary: descriptor.binary,
      };
    } catch (error) {
      const execErr = error as {
        code?: number | string;
        stdout?: string | Buffer;
        stderr?: string | Buffer;
        message?: string;
      };
      const rawOut =
        typeof execErr.stdout === "string"
          ? execErr.stdout
          : Buffer.isBuffer(execErr.stdout)
            ? execErr.stdout.toString("utf8")
            : "";
      const rawErr =
        typeof execErr.stderr === "string"
          ? execErr.stderr
          : Buffer.isBuffer(execErr.stderr)
            ? execErr.stderr.toString("utf8")
            : "";
      const out = clampOutput(rawOut);
      const err = clampOutput(rawErr);
      const exitCode = typeof execErr.code === "number" ? execErr.code : 1;
      const errorMessage =
        err.text.trim() || execErr.message || `${descriptor.binary} exited with code ${exitCode}`;
      return {
        ok: false,
        exitCode,
        stdout: out.text,
        stderr: err.text,
        truncated: out.truncated || err.truncated,
        binary: descriptor.binary,
        error: errorMessage,
      };
    }
  }

  companionSkillFor(appId: string): CompanionSkillSpec | undefined {
    if (!isAppCliId(appId)) return undefined;
    return APP_CLI_DESCRIPTORS[appId].companionSkill;
  }
}
