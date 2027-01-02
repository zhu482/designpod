import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";
import type {
  LoomCliActionKind,
  LoomCliAdvancedSettings,
  LoomCliCatalogSnapshot,
  LoomCliConfigSaveInput,
  LoomCliEnvVarView,
  LoomCliJobRecord,
  LoomCliModelOption,
  LoomCliPromptCacheTtl,
  LoomCliProviderCategory,
  LoomCliProviderId,
  LoomCliProviderStatus,
} from "@designpod/canvas-contracts/ipc";
import { discoverVersionManagerBinDirs } from "./cli-path.js";
import { isMissingFileError, writeFileAtomically } from "./fs-utils.js";
import { isLoomZhLocale, pickLoomText } from "./locale-utils.js";
import type { LoomMediaSecretCipher } from "./media/config-store.js";
import type { ExtraMediaCliProviderId } from "./media/media-cli-drivers.js";
import { EXTRA_MEDIA_CLI_PROVIDER_IDS, probeExtraMediaCli } from "./media/media-cli-drivers.js";

const execFileAsync = promisify(execFile);

export const DESIGNPOD_CLI_PROVIDER_IDS: readonly LoomCliProviderId[] = [
  "claude-code",
  "codex",
  "cursor-agent",
  "grok",
  "dreamina-cli",
  "kling-cli",
  "pixverse-cli",
  "minimax-cli",
  "ark-cli",
  "gemini-cli",
  "opencode",
  "antigravity",
  "kimi",
  "hermes",
  "deepseek-cli",
  "devin",
  "pi",
  "trae-cli",
];

const PROVIDER_ID_SET = new Set<string>(DESIGNPOD_CLI_PROVIDER_IDS);

/** Hidden from UI/catalog (e.g. legacy/deprecated CLI or redundant with built-in Pi runtime). */
export const HIDDEN_CLI_PROVIDER_IDS: ReadonlySet<LoomCliProviderId> = new Set([
  "gemini-cli",
  "pi",
]);

export function isLoomCliProviderId(value: string): value is LoomCliProviderId {
  return PROVIDER_ID_SET.has(value);
}

interface CliDescriptor {
  readonly id: LoomCliProviderId;
  readonly name: string;
  readonly binary: string;
  readonly npmPackage?: string;
  readonly installScript?: string;
  readonly category: LoomCliProviderCategory;
  readonly description: string;
  readonly descriptionEn: string;
  readonly managedInstallSupported: boolean;
  readonly runtimeSupported: boolean;
  readonly authOptional?: boolean;
  readonly loginSupported?: boolean;
  readonly adapterProviderId?: string;
  readonly models: readonly LoomCliModelOption[];
  readonly supportsPromptCache?: boolean;
  readonly supportsCompactWindow?: boolean;
  readonly loginArgs: readonly string[];
  readonly installCommand: string;
  readonly installCommandEn?: string;
  readonly updateCommand?: string;
  readonly uninstallCommand?: string;
  readonly loginCommand: string;
  readonly loginCommandEn?: string;
  readonly docsUrl: string;
}

const CLI_DESCRIPTORS: readonly CliDescriptor[] = [
  {
    id: "claude-code",
    name: "Claude Code CLI",
    binary: "claude",
    npmPackage: "@anthropic-ai/claude-code",
    category: "chat",
    description: "Anthropic 官方终端编码与深度推理助手 CLI，支持订阅账号与自定义端点。",
    descriptionEn:
      "Anthropic's official terminal coding and reasoning CLI, supporting subscription login and custom endpoints.",
    managedInstallSupported: true,
    runtimeSupported: true,
    adapterProviderId: "claude-code",
    models: [
      { id: "sonnet", label: "Claude Sonnet (Latest)", images: true },
      { id: "opus", label: "Claude Opus (Latest)", images: true },
      { id: "haiku", label: "Claude Haiku (Latest)", images: true },
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true },
      { id: "claude-opus-4-6", label: "Claude Opus 4.6", images: true },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", images: true },
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", images: true },
    ],
    loginArgs: ["auth", "login"],
    installCommand: "npm install -g @anthropic-ai/claude-code@latest",
    updateCommand: "npm install -g @anthropic-ai/claude-code@latest",
    uninstallCommand: "npm uninstall -g @anthropic-ai/claude-code",
    loginCommand: "claude auth login",
    docsUrl: "https://docs.anthropic.com/en/docs/claude-code",
  },
  {
    id: "codex",
    name: "Codex CLI",
    binary: "codex",
    npmPackage: "@openai/codex",
    category: "both",
    description: "OpenAI Codex CLI，支持对话及本机 ChatGPT 订阅免密钥生图与透明抠图。",
    descriptionEn:
      "OpenAI Codex CLI, supporting chat and local ChatGPT subscription image generation and transparent cutouts without an API key.",
    managedInstallSupported: true,
    runtimeSupported: true,
    adapterProviderId: "codex-cli",
    models: [
      { id: "default", label: "Codex 默认模型", images: true },
      { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", images: true },
      { id: "gpt-5.2-codex", label: "GPT-5.2 Codex", images: true },
      { id: "gpt-5.1-codex-mini", label: "GPT-5.1 Codex Mini", images: true },
    ],
    loginArgs: ["login"],
    installCommand: "npm install -g @openai/codex@latest",
    updateCommand: "npm install -g @openai/codex@latest",
    uninstallCommand: "npm uninstall -g @openai/codex",
    loginCommand: "codex login",
    docsUrl: "https://github.com/openai/codex",
  },
  {
    id: "cursor-agent",
    name: "Cursor Agent CLI",
    binary: "cursor-agent",
    installScript: "curl https://cursor.com/install -fsS | bash",
    category: "chat",
    description: "Cursor 终端智能编程代理 CLI，支持 Composer / Claude / Codex 多模型。",
    descriptionEn:
      "Cursor terminal coding agent CLI supporting Composer, Claude, and Codex models.",
    managedInstallSupported: true,
    runtimeSupported: true,
    adapterProviderId: "cursor-agent-cli",
    models: [
      { id: "auto", label: "Auto (默认)", images: false },
      { id: "grok-4.7-medium", label: "Grok 4.7 Medium", images: false },
      { id: "composer-2.5", label: "Composer 2.5", images: false },
      { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", images: false },
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: false },
    ],
    loginArgs: ["login"],
    installCommand: "curl https://cursor.com/install -fsS | bash",
    loginCommand: "cursor-agent login",
    docsUrl: "https://docs.cursor.com/cli/overview",
  },
  {
    id: "grok",
    name: "Grok CLI",
    binary: "grok",
    category: "both",
    description: "xAI Grok Build CLI，支持终端对话、ACP 编排及免密钥生图与视频生成。",
    descriptionEn:
      "xAI Grok Build CLI supporting terminal chat, ACP orchestration, and keyless image/video generation.",
    managedInstallSupported: false,
    runtimeSupported: true,
    adapterProviderId: "grok-cli",
    models: [
      { id: "grok-4.7", label: "Grok 4.7", images: false },
      { id: "grok-4.7-build-fast", label: "Grok 4.7 Build Fast", images: false },
      { id: "grok-4.6", label: "Grok 4.6", images: false },
      { id: "grok-4.5", label: "Grok 4.5", images: false },
    ],
    loginArgs: ["login"],
    installCommand: "前往 https://x.ai/cli 安装 Grok CLI",
    installCommandEn: "Visit https://x.ai/cli to install Grok CLI",
    loginCommand: "grok login",
    docsUrl: "https://docs.x.ai/build/overview",
  },
  {
    id: "dreamina-cli",
    name: "即梦 Dreamina CLI",
    binary: "dreamina",
    installScript: "curl -fsSL https://jimeng.jianying.com/cli | bash",
    category: "media",
    description:
      "字节跳动即梦官方 CLI，浏览器或抖音扫码登录后直接复用网页积分与会员生图与 Seedance 生视频。",
    descriptionEn:
      "Official ByteDance Dreamina CLI for keyless image and Seedance video generation using your web credits.",
    managedInstallSupported: true,
    runtimeSupported: false,
    models: [],
    loginArgs: ["login"],
    installCommand: "curl -fsSL https://jimeng.jianying.com/cli | bash",
    loginCommand: "dreamina login",
    docsUrl: "https://jimeng.jianying.com",
  },
  {
    id: "kling-cli",
    name: "可灵 Kling CLI",
    binary: "kling",
    npmPackage: "@klingai/cli-cn",
    category: "media",
    description: "快手可灵官方 CLI，浏览器 OAuth 登录后直接共享网页积分与会员生图、生视频。",
    descriptionEn:
      "Official Kling AI CLI with browser OAuth sign-in sharing web credits and membership for image and video generation.",
    managedInstallSupported: true,
    runtimeSupported: false,
    models: [],
    loginArgs: ["login"],
    installCommand: "npm i -g @klingai/cli-cn --registry=https://registry.npmjs.org",
    installCommandEn: "npm i -g @klingai/cli-global --registry=https://registry.npmjs.org",
    updateCommand: "npm i -g @klingai/cli-cn@latest --registry=https://registry.npmjs.org",
    uninstallCommand: "npm uninstall -g @klingai/cli-cn",
    loginCommand: "kling login",
    docsUrl: "https://klingai.com",
  },
  {
    id: "pixverse-cli",
    name: "PixVerse CLI",
    binary: "pixverse",
    npmPackage: "pixverse",
    category: "media",
    description: "PixVerse 官方 CLI，通过 OAuth 设备码授权直连订阅积分，支持多模型视频与图片生成。",
    descriptionEn:
      "Official PixVerse CLI with OAuth device login using subscription credits for multi-model video and image generation.",
    managedInstallSupported: true,
    runtimeSupported: false,
    models: [],
    loginArgs: ["auth", "login"],
    installCommand: "npm install -g pixverse",
    updateCommand: "npm install -g pixverse@latest",
    uninstallCommand: "npm uninstall -g pixverse",
    loginCommand: "pixverse auth login",
    docsUrl: "https://github.com/PixVerseAI/cli",
  },
  {
    id: "minimax-cli",
    name: "MiniMax 海螺 CLI",
    binary: "mmx",
    npmPackage: "mmx-cli",
    category: "media",
    description:
      "MiniMax 官方 mmx CLI，支持 OAuth 绑定 Token/Coding 订阅套餐进行 H3 生图与海螺生视频。",
    descriptionEn:
      "Official MiniMax mmx CLI supporting OAuth login for Token/Coding plans for H3 image and Hailuo video generation.",
    managedInstallSupported: true,
    runtimeSupported: false,
    models: [],
    loginArgs: ["auth", "login"],
    installCommand: "npm install -g mmx-cli",
    updateCommand: "npm install -g mmx-cli@latest",
    uninstallCommand: "npm uninstall -g mmx-cli",
    loginCommand: "mmx auth login",
    docsUrl: "https://github.com/MiniMax-AI/cli",
  },
  {
    id: "ark-cli",
    name: "火山方舟 Ark CLI",
    binary: "arkcli",
    npmPackage: "@volcengine/ark-cli",
    category: "media",
    description:
      "火山方舟官方 arkcli，SSO 登录复用本地 profile 执行 Seedream 生图与 Seedance 生视频。",
    descriptionEn:
      "Official Volcengine arkcli reusing local SSO profile for Seedream image and Seedance video generation.",
    managedInstallSupported: true,
    runtimeSupported: false,
    models: [],
    loginArgs: ["auth", "login"],
    installCommand: "npm i -g @volcengine/ark-cli@latest --registry=https://registry.npmjs.org",
    updateCommand: "npm i -g @volcengine/ark-cli@latest --registry=https://registry.npmjs.org",
    uninstallCommand: "npm uninstall -g @volcengine/ark-cli",
    loginCommand: "arkcli auth login",
    docsUrl: "https://www.npmjs.com/package/@volcengine/ark-cli",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    binary: "gemini",
    npmPackage: "@google/gemini-cli",
    category: "chat",
    description: "Google 官方 Gemini 命令行与代码助手，支持 Google 账号或 Gemini API Key。",
    descriptionEn:
      "Google's official Gemini CLI and coding assistant, supporting Google accounts or a Gemini API Key.",
    managedInstallSupported: true,
    runtimeSupported: true,
    adapterProviderId: "gemini-cli",
    models: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", images: true },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", images: true },
      { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro Preview", images: true },
      { id: "gemini-3-flash-preview", label: "Gemini 3 Flash Preview", images: true },
    ],
    loginArgs: [],
    installCommand: "npm install -g @google/gemini-cli@latest",
    updateCommand: "npm install -g @google/gemini-cli@latest",
    uninstallCommand: "npm uninstall -g @google/gemini-cli",
    loginCommand: "gemini",
    docsUrl: "https://github.com/google-gemini/gemini-cli",
  },
  {
    id: "opencode",
    name: "OpenCode CLI",
    binary: "opencode",
    npmPackage: "opencode-ai",
    category: "chat",
    description: "开源多模型终端与 ACP 协作代理 CLI。",
    descriptionEn: "Open-source multi-model terminal and ACP collaborative coding agent CLI.",
    managedInstallSupported: true,
    runtimeSupported: true,
    authOptional: true,
    adapterProviderId: "opencode-cli",
    models: [
      { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true },
      { id: "openai/gpt-5.4", label: "GPT-5.4", images: true },
      { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", images: true },
      { id: "default", label: "OpenCode 默认模型", images: true },
    ],
    loginArgs: ["auth", "login"],
    installCommand: "npm install -g opencode-ai@latest",
    updateCommand: "npm install -g opencode-ai@latest",
    uninstallCommand: "npm uninstall -g opencode-ai",
    loginCommand: "opencode auth login",
    docsUrl: "https://opencode.ai/docs",
  },
  {
    id: "antigravity",
    name: "Antigravity CLI",
    binary: "agy",
    category: "chat",
    description: "Antigravity 本地 ACP 运行时（随桌面端安装，支持应用内登录引导）。",
    descriptionEn:
      "Antigravity local ACP runtime (bundled with the desktop app, with guided in-app sign-in).",
    managedInstallSupported: false,
    runtimeSupported: true,
    adapterProviderId: "antigravity-cli",
    models: [{ id: "default", label: "Antigravity 默认模型", images: true }],
    loginArgs: ["acp", "--login"],
    installCommand: "安装 Antigravity 桌面端并启用 agy CLI",
    installCommandEn: "Install the Antigravity desktop app and enable the agy CLI",
    loginCommand: "agy acp --login",
    docsUrl: "https://antigravity.google/",
  },
  {
    id: "kimi",
    name: "Kimi CLI",
    binary: "kimi",
    installScript: "curl -fsSL https://code.kimi.com/install.sh | bash",
    category: "chat",
    description: "月之暗面 Kimi Code CLI，支持 Kimi K2 与 ACP 协作对话。",
    descriptionEn: "Moonshot Kimi Code CLI supporting Kimi K2 and ACP collaborative chat.",
    managedInstallSupported: true,
    runtimeSupported: true,
    adapterProviderId: "kimi-cli",
    models: [
      { id: "kimi-code/k3", label: "K3", images: true },
      { id: "kimi-code/k3-256k", label: "K3-256k", images: true },
      { id: "kimi-code/kimi-for-coding", label: "K2.8 Preview", images: true },
      { id: "kimi-code/kimi-for-coding-highspeed", label: "K2.7 Code Highspeed", images: true },
    ],
    loginArgs: ["login"],
    installCommand: "curl -fsSL https://code.kimi.com/install.sh | bash",
    loginCommand: "kimi login",
    docsUrl: "https://code.kimi.com",
  },
  {
    id: "hermes",
    name: "Hermes CLI",
    binary: "hermes",
    category: "chat",
    description: "Nous Research Hermes Agent CLI，支持 Grok / Codex OAuth 与多模型 ACP。",
    descriptionEn:
      "Nous Research Hermes Agent CLI supporting Grok / Codex OAuth and multi-model ACP.",
    managedInstallSupported: false,
    runtimeSupported: true,
    adapterProviderId: "hermes-cli",
    models: [
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", images: true },
      { id: "grok-4.7", label: "Grok 4.7", images: true },
      { id: "default", label: "Hermes CLI 默认模型", images: true },
    ],
    loginArgs: ["login"],
    installCommand: "前往 https://hermes-agent.nousresearch.com 安装 Hermes CLI",
    installCommandEn: "Visit https://hermes-agent.nousresearch.com to install Hermes CLI",
    loginCommand: "hermes auth / hermes setup",
    docsUrl: "https://hermes-agent.nousresearch.com",
  },
  {
    id: "deepseek-cli",
    name: "DeepSeek Harness",
    binary: "dsh",
    npmPackage: "@deepseek-ai/dsh",
    category: "chat",
    description: "DeepSeek 官方终端 Harness (`dsh`)，支持深度推理与多步编码执行。",
    descriptionEn:
      "DeepSeek's official terminal Harness (`dsh`), supporting deep reasoning and multi-step coding.",
    managedInstallSupported: true,
    runtimeSupported: true,
    loginSupported: false,
    adapterProviderId: "deepseek-cli",
    models: [
      { id: "default", label: "DeepSeek Harness 默认模型", images: false },
      { id: "deepseek-chat", label: "DeepSeek Chat", images: false },
      { id: "deepseek-reasoner", label: "DeepSeek Reasoner", images: false },
    ],
    loginArgs: [],
    installCommand: "npm install -g @deepseek-ai/dsh@latest",
    updateCommand: "npm install -g @deepseek-ai/dsh@latest",
    uninstallCommand: "npm uninstall -g @deepseek-ai/dsh",
    loginCommand: "在下方环境变量配置 DEEPSEEK_API_KEY，或在终端运行 dsh tui",
    loginCommandEn:
      "Configure DEEPSEEK_API_KEY in environment variables below, or run `dsh tui` in terminal",
    docsUrl: "https://platform.deepseek.com",
  },
  {
    id: "devin",
    name: "Devin CLI",
    binary: "devin",
    category: "chat",
    description: "Cognition Devin 终端代理 CLI，支持自主任务规划与仓库级改造。",
    descriptionEn:
      "Cognition Devin terminal agent CLI supporting autonomous task planning and repo-scale edits.",
    managedInstallSupported: false,
    runtimeSupported: true,
    adapterProviderId: "devin-cli",
    models: [{ id: "default", label: "Devin CLI 默认模型", images: false }],
    loginArgs: ["auth", "login"],
    installCommand: "参考 https://docs.devin.ai/work-with-devin/devin-cli 安装 Devin CLI",
    installCommandEn: "Follow https://docs.devin.ai/work-with-devin/devin-cli to install Devin CLI",
    loginCommand: "devin auth login",
    docsUrl: "https://docs.devin.ai",
  },
  {
    id: "pi",
    name: "Pi Coding Agent",
    binary: "pi",
    npmPackage: "@earendil-works/pi-coding-agent",
    category: "chat",
    description: "轻量级多模型编码代理 CLI，兼容 Anthropic / OpenAI / Gemini 凭证。",
    descriptionEn:
      "Lightweight multi-model coding agent CLI compatible with Anthropic, OpenAI, and Gemini credentials.",
    managedInstallSupported: true,
    runtimeSupported: false,
    models: [],
    loginArgs: [],
    installCommand: "npm install -g @earendil-works/pi-coding-agent@latest",
    updateCommand: "npm install -g @earendil-works/pi-coding-agent@latest",
    uninstallCommand: "npm uninstall -g @earendil-works/pi-coding-agent",
    loginCommand: "pi",
    docsUrl: "https://github.com/badlogic/pi-mono",
  },
  {
    id: "trae-cli",
    name: "Trae CLI",
    binary: "traecli",
    category: "chat",
    description: "Trae 本地 ACP 编程代理 CLI。",
    descriptionEn: "Trae local ACP coding agent CLI.",
    managedInstallSupported: false,
    runtimeSupported: true,
    adapterProviderId: "trae-cli",
    models: [{ id: "default", label: "Trae CLI 默认模型", images: true }],
    loginArgs: ["login"],
    installCommand: "前往 https://www.trae.ai 安装 Trae CLI",
    installCommandEn: "Visit https://www.trae.ai to install Trae CLI",
    loginCommand: "traecli login",
    docsUrl: "https://www.trae.ai",
  },
];

const DEFAULT_MODEL_LABELS_EN: Readonly<Record<string, string>> = {
  "Codex 默认模型": "Codex Default Model",
  "Auto (默认)": "Auto (Default)",
  "OpenCode 默认模型": "OpenCode Default Model",
  "Antigravity 默认模型": "Antigravity Default Model",
  "Hermes CLI 默认模型": "Hermes CLI Default Model",
  "DeepSeek Harness 默认模型": "DeepSeek Harness Default Model",
  "Devin CLI 默认模型": "Devin CLI Default Model",
  "Trae CLI 默认模型": "Trae CLI Default Model",
};

const AUTH_SUMMARIES_EN: Readonly<Record<string, string>> = {
  "尚未安装 CLI": "CLI is not installed",
  "已通过 Claude OAuth Token 就绪": "Ready via Claude OAuth Token",
  "已检测到本地 Claude 登录凭证": "Local Claude login credentials detected",
  "已登录 Claude 订阅账号": "Signed in to Claude subscription",
  "未检测到官方登录凭证，请点击去登录（claude auth login）":
    "No official credentials detected; sign in via `claude auth login`",
  "已通过 OPENAI_API_KEY 就绪": "Ready via OPENAI_API_KEY",
  "已登录 Codex 订阅账号（~/.codex/auth.json）": "Signed in to Codex (~/.codex/auth.json)",
  "尚未登录 Codex（缺少 ~/.codex/auth.json）":
    "Not signed in to Codex (missing ~/.codex/auth.json)",
  已通过环境变量或接入密钥就绪: "Ready via environment variable or API key",
  "已检测到 OpenCode 本地登录配置": "Local OpenCode auth configuration detected",
  "已检测到 OpenCode 本地自定义模型配置": "Local OpenCode custom model configuration detected",
  "可直接使用免费模型或本机配置，也可运行 opencode auth login 绑定账号":
    "Ready for free models or local config; you can also run `opencode auth login`",
  "已通过 Gemini API Key 就绪": "Ready via Gemini API Key",
  "已登录 Google 账号（~/.gemini/oauth_creds.json）":
    "Signed in with Google (~/.gemini/oauth_creds.json)",
  "尚未登录 Google 账号或配置 GEMINI_API_KEY":
    "Not signed in with Google or missing GEMINI_API_KEY",
  "已通过 CURSOR_API_KEY 就绪": "Ready via CURSOR_API_KEY",
  "已检测到本地 Cursor CLI 登录配置": "Local Cursor CLI login configuration detected",
  "请运行 cursor-agent login 或配置 CURSOR_API_KEY":
    "Run `cursor-agent login` or configure CURSOR_API_KEY",
  "已通过 XAI_API_KEY 就绪": "Ready via XAI_API_KEY",
  "已登录 Grok 订阅账号（~/.grok/auth.json）": "Signed in to Grok (~/.grok/auth.json)",
  "尚未登录 Grok（可运行 grok login 或配置 XAI_API_KEY）":
    "Not signed in to Grok (run `grok login` or configure XAI_API_KEY)",
  "已通过 Kimi / Moonshot API Key 就绪": "Ready via Kimi / Moonshot API Key",
  "已登录 Kimi Code 账号": "Signed in to Kimi Code",
  "尚未登录 Kimi CLI（可运行 kimi login）": "Not signed in to Kimi CLI (run `kimi login`)",
  "已检测到 Hermes 本地认证配置": "Local Hermes auth configuration detected",
  "尚未配置 Hermes 认证（可运行 hermes auth 或配置 ~/.hermes/.env）":
    "Hermes auth not configured (run `hermes auth` or set ~/.hermes/.env)",
  "已通过 DEEPSEEK_API_KEY 就绪": "Ready via DEEPSEEK_API_KEY",
  "已检测到 DeepSeek Harness 本地凭证": "Local DeepSeek Harness credentials detected",
  "尚未登录 DeepSeek Harness（可运行 dsh login）":
    "Not signed in to DeepSeek Harness (run `dsh login`)",
  "已通过 DEVIN_API_KEY 就绪": "Ready via DEVIN_API_KEY",
  "已登录 Devin CLI 账号": "Signed in to Devin CLI",
  "已检测到 Devin CLI 本地登录配置": "Local Devin CLI login configuration detected",
  "尚未登录 Devin CLI（可运行 devin auth login）":
    "Not signed in to Devin CLI (run `devin auth login`)",
  "已通过模型 API Key 就绪": "Ready via model API Key",
  "已检测到 Pi Coding Agent 本地配置": "Local Pi Coding Agent configuration detected",
  "尚未检测到 Pi 模型凭证（请配置 API Key）":
    "No Pi model credentials detected (configure an API Key)",
  "已检测到 Trae CLI 本地登录凭证": "Local Trae CLI login credentials detected",
  "请使用一键登录或运行 traecli login 完成授权":
    "Use one-click sign-in or run `traecli login` to authorize",
  "已登录 Antigravity CLI": "Signed in to Antigravity CLI",
  "请使用一键登录或运行 agy acp --login 完成授权":
    "Use one-click sign-in or run `agy acp --login` to authorize",
};

const DESCRIPTOR_BY_ID: ReadonlyMap<LoomCliProviderId, CliDescriptor> = new Map(
  CLI_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor]),
);

export function localizeCliProviderStatus(
  status: LoomCliProviderStatus,
  locale?: string | null,
): LoomCliProviderStatus {
  if (isLoomZhLocale(locale)) return status;
  const descriptor = DESCRIPTOR_BY_ID.get(status.id);
  const localizedModels = status.models.map((m) => {
    const enLabel = DEFAULT_MODEL_LABELS_EN[m.label];
    return enLabel ? { ...m, label: enLabel } : m;
  });
  return {
    ...status,
    description: descriptor?.descriptionEn ?? status.description,
    authSummary: AUTH_SUMMARIES_EN[status.authSummary] ?? status.authSummary,
    installCommand: descriptor?.installCommandEn ?? status.installCommand,
    loginCommand: descriptor?.loginCommandEn ?? status.loginCommand,
    models: localizedModels,
  };
}

export function localizeCliCatalogSnapshot(
  snapshot: LoomCliCatalogSnapshot,
  locale?: string | null,
): LoomCliCatalogSnapshot {
  if (isLoomZhLocale(locale)) return snapshot;
  return {
    ...snapshot,
    providers: snapshot.providers.map((provider) => localizeCliProviderStatus(provider, locale)),
  };
}

const BLOCKED_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "NODE_OPTIONS",
  "ELECTRON_RUN_AS_NODE",
]);

const VALID_ENV_KEY_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const SENSITIVE_KEY_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|COOKIE|CREDENTIAL)/i;
const VALID_PROMPT_CACHE_TTLS = new Set<LoomCliPromptCacheTtl>(["default", "5m", "1h"]);
const MAX_JOB_LOG_LINES = 80;
const MIN_COMPACT_TOKENS = 16_000;
const MAX_COMPACT_TOKENS = 1_000_000;
const SNAPSHOT_CACHE_TTL_MS = 60_000;
const SNAPSHOT_STALE_TTL_MS = 5 * 60_000;
const DISCOVERED_MODELS_TTL_MS = 2 * 60 * 60_000;

interface StoredCliEnvRecord {
  key: string;
  sensitive: boolean;
  encryptedValue?: string;
  plainValue?: string;
}

interface StoredCliProviderConfig {
  enabled?: boolean;
  envVars: StoredCliEnvRecord[];
  advanced: LoomCliAdvancedSettings;
}

interface StoredCliConfigFile {
  version: 1;
  providers: Partial<Record<LoomCliProviderId, StoredCliProviderConfig>>;
  disabledCredentialIds?: string[];
}

export interface CliExecResult {
  readonly stdout: string;
  readonly stderr: string;
}

export interface CliSpawnedProcess {
  readonly stdin?: { write(chunk: string): unknown } | null;
  readonly stdout?: NodeJS.ReadableStream | null;
  readonly stderr?: NodeJS.ReadableStream | null;
  on(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export interface LoomCliRuntimeDeps {
  readonly execFileImpl: (
    file: string,
    args: readonly string[],
    options: { env: NodeJS.ProcessEnv; timeout: number },
  ) => Promise<CliExecResult>;
  readonly spawnImpl: (
    command: string,
    args: readonly string[],
    options: { env: NodeJS.ProcessEnv; shell: boolean },
  ) => CliSpawnedProcess;
  readonly fetchImpl: typeof fetch;
  readonly env: NodeJS.ProcessEnv;
  readonly homedir: () => string;
}

interface InternalJobState {
  record: LoomCliJobRecord;
  process?: CliSpawnedProcess;
}

function augmentedEnv(baseEnv: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const extraPaths = [
    path.join(home, ".local", "bin"),
    path.join(home, ".dreamina_cli"),
    path.join(home, ".kimi-code", "bin"),
    path.join(home, ".grok", "bin"),
    path.join(home, ".hermes", "bin"),
    path.join(home, ".npm-global", "bin"),
    ...discoverVersionManagerBinDirs(home),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const current = (baseEnv.PATH ?? "").split(path.delimiter).filter(Boolean);
  return {
    ...baseEnv,
    PATH: [...new Set([...extraPaths, ...current])].join(path.delimiter),
  };
}

function stripAnsi(input: string): string {
  return stripVTControlCharacters(input);
}

function parseSemver(raw: string): [number, number, number] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(raw);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewerSemver(installed: string | undefined, latest: string | undefined): boolean {
  if (!installed || !latest) return false;
  const cur = parseSemver(installed);
  const next = parseSemver(latest);
  if (!cur || !next) return false;
  for (let i = 0; i < 3; i += 1) {
    if (next[i]! > cur[i]!) return true;
    if (next[i]! < cur[i]!) return false;
  }
  return false;
}

function extractVersionLabel(stdout: string, stderr: string): string | undefined {
  const combined = stripAnsi(`${stdout}\n${stderr}`).trim();
  const semverMatch = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(combined);
  if (semverMatch?.[1]) return semverMatch[1];
  const firstLine = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine ? firstLine.slice(0, 64) : undefined;
}

async function fileHasNonEmptyJson(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return false;
    return Object.keys(parsed as Record<string, unknown>).length > 0;
  } catch {
    return false;
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

const CREDENTIAL_KEY_PATTERN =
  /(?:^|_|-)(?:access|refresh|id|auth|session|oauth|bearer)?_?token$|api_?key$|_key$|secret$|^jwt$|^cookie$/i;
const PLACEHOLDER_CREDENTIAL_VALUES = new Set(["none", "null", "undefined", "false"]);

function objectHasCredentialToken(value: unknown, depth = 0): boolean {
  if (depth > 4 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => objectHasCredentialToken(item, depth + 1));
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (
        trimmed.length > 0 &&
        !PLACEHOLDER_CREDENTIAL_VALUES.has(trimmed.toLowerCase()) &&
        CREDENTIAL_KEY_PATTERN.test(key)
      ) {
        return true;
      }
      continue;
    }
    if (entry && typeof entry === "object" && objectHasCredentialToken(entry, depth + 1)) {
      return true;
    }
  }
  return false;
}

async function jsonFileHasCredentialToken(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    const raw = await readFile(filePath, "utf8");
    return objectHasCredentialToken(JSON.parse(raw) as unknown);
  } catch {
    return false;
  }
}

async function envFileHasAssignedSecret(filePath: string): Promise<boolean> {
  try {
    const raw = await readFile(filePath, "utf8");
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line
        .slice(0, eqIdx)
        .replace(/^export\s+/, "")
        .trim();
      const val = line
        .slice(eqIdx + 1)
        .trim()
        .replace(/^(['"])(.*)\1$/, "$2")
        .trim();
      if (
        val.length > 0 &&
        !PLACEHOLDER_CREDENTIAL_VALUES.has(val.toLowerCase()) &&
        CREDENTIAL_KEY_PATTERN.test(key)
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function fileNonEmpty(filePath: string): Promise<boolean> {
  try {
    const raw = await readFile(filePath, "utf8");
    return raw.trim().length > 0;
  } catch {
    return false;
  }
}

async function hasKimiCredentialToken(filePath: string): Promise<boolean> {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as { access_token?: unknown; refresh_token?: unknown } | null;
    if (!parsed || typeof parsed !== "object") return false;
    return (
      (typeof parsed.access_token === "string" && parsed.access_token.trim().length > 0) ||
      (typeof parsed.refresh_token === "string" && parsed.refresh_token.trim().length > 0)
    );
  } catch {
    return false;
  }
}

async function hasOpenCodeCustomProviderConfig(filePath: string): Promise<boolean> {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const hasProviderObject = (val: unknown) =>
      Boolean(val && typeof val === "object" && !Array.isArray(val) && Object.keys(val).length > 0);
    if (hasProviderObject(parsed.provider) || hasProviderObject(parsed.providers)) return true;
    return typeof parsed.model === "string" && parsed.model.trim().length > 0;
  } catch {
    return false;
  }
}

function isCliUsable(installed: boolean, loggedIn: boolean, authOptional?: boolean): boolean {
  return installed && (loggedIn || authOptional === true);
}

const INTERACTIVE_AUTH_CODE_PROMPT_RE =
  /(?:paste\s+(?:the\s+)?(?:authorization|auth|verification)\s+code|enter\s+(?:the\s+)?(?:authorization|verification)\s+code|粘贴.*(?:授权码|代码|验证码))/i;

function extractAuthArtifacts(line: string): {
  verificationUrl?: string;
  deviceCode?: string;
  awaitingInput?: boolean;
  inputPrompt?: string;
} {
  const urlMatch = /https:\/\/[^\s"'<>()]+/i.exec(line);
  const verificationUrl = urlMatch?.[0]?.replace(/[.,;]+$/, "");
  // Exclude URL query parameters (such as OAuth code_challenge/state) from device-code matching.
  const lineWithoutUrl = urlMatch?.[0] ? line.replace(urlMatch[0], " ") : line;
  const codeMatch =
    /\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/.exec(lineWithoutUrl) ??
    /(?:code|验证码|授权码)[:\s]+([A-Z0-9-]{6,12})/i.exec(lineWithoutUrl);
  const awaitingInput = INTERACTIVE_AUTH_CODE_PROMPT_RE.test(lineWithoutUrl);
  return {
    ...(verificationUrl ? { verificationUrl } : {}),
    ...(codeMatch?.[1] ? { deviceCode: codeMatch[1] } : {}),
    ...(awaitingInput ? { awaitingInput: true, inputPrompt: line.trim() } : {}),
  };
}

async function binaryExistsOnPath(binary: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (path.isAbsolute(binary)) {
    try {
      await access(binary, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  const pathDirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const candidates =
    process.platform === "win32"
      ? [binary, `${binary}.exe`, `${binary}.cmd`, `${binary}.bat`]
      : [binary];
  for (const dir of pathDirs) {
    for (const candidate of candidates) {
      try {
        await access(path.join(dir, candidate), fsConstants.X_OK);
        return true;
      } catch {
        // Keep scanning PATH entries.
      }
    }
  }
  return false;
}

function formatReadableModelLabel(rawId: string): string {
  const short = rawId.includes("/") ? rawId.slice(rawId.indexOf("/") + 1) : rawId;
  const normalized = short.replace(/-(\d+)-(\d+)(?=-|$)/g, "-$1.$2");
  return normalized
    .split("-")
    .map((segment) => {
      if (!segment) return "";
      if (/^(?:gpt|xai)$/i.test(segment)) return segment.toUpperCase();
      if (/^\d/.test(segment)) return segment;
      return segment[0]!.toUpperCase() + segment.slice(1);
    })
    .filter(Boolean)
    .join(" ");
}

function unquoteTomlValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseKimiConfigTomlModels(tomlText: string): LoomCliModelOption[] {
  let defaultModel: string | undefined;
  let currentId: string | undefined;
  const entries = new Map<string, { label?: string; images: boolean; contextWindow?: number }>();

  for (const rawLine of tomlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    if (line.startsWith("[")) {
      const sectionMatch = /^\[models\.(?:"([^"]+)"|'([^']+)')\]$/.exec(line);
      if (sectionMatch) {
        currentId = (sectionMatch[1] ?? sectionMatch[2] ?? "").trim() || undefined;
        if (currentId && !entries.has(currentId)) {
          entries.set(currentId, { images: false });
        }
      } else {
        currentId = undefined;
      }
      continue;
    }

    if (!currentId) {
      const defaultMatch = /^default_model\s*=\s*(.+)$/.exec(line);
      if (defaultMatch?.[1]) {
        const parsed = unquoteTomlValue(defaultMatch[1]);
        if (parsed) defaultModel = parsed;
      }
      continue;
    }

    const current = entries.get(currentId);
    if (!current) continue;

    const displayMatch = /^display_name\s*=\s*(.+)$/.exec(line);
    if (displayMatch?.[1]) {
      const label = unquoteTomlValue(displayMatch[1]);
      if (label) current.label = label;
      continue;
    }

    const capsMatch = /^capabilities\s*=\s*\[(.*)\]$/.exec(line);
    if (capsMatch?.[1] && /\bimage_in\b/i.test(capsMatch[1])) {
      current.images = true;
      continue;
    }

    const ctxMatch = /^max_context_size\s*=\s*(\d+)/.exec(line);
    if (ctxMatch?.[1]) {
      const parsedCtx = Number.parseInt(ctxMatch[1], 10);
      if (Number.isInteger(parsedCtx) && parsedCtx > 0) {
        current.contextWindow = parsedCtx;
      }
    }
  }

  const orderedIds = [
    ...(defaultModel && entries.has(defaultModel) ? [defaultModel] : []),
    ...[...entries.keys()].filter((id) => id !== defaultModel),
  ];

  return orderedIds.map((id) => {
    const meta = entries.get(id)!;
    return {
      id,
      label: meta.label || formatReadableModelLabel(id),
      images: meta.images,
      ...(meta.contextWindow ? { contextWindow: meta.contextWindow } : {}),
    };
  });
}

export function parseGrokModelsOutput(output: string): LoomCliModelOption[] {
  const cleaned = stripAnsi(output);
  let defaultModel: string | undefined;
  const discovered: string[] = [];

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const defaultMatch = /^Default model:\s*(\S+)/i.exec(line);
    if (defaultMatch?.[1]) {
      defaultModel = defaultMatch[1].trim();
      continue;
    }
    const bulletMatch = /^[*-]\s+([A-Za-z0-9._:/-]+)(?:\s+\(default\))?$/i.exec(line);
    if (bulletMatch?.[1]) {
      const id = bulletMatch[1].trim();
      if (id && !discovered.includes(id)) {
        discovered.push(id);
      }
    }
  }

  if (defaultModel && !discovered.includes(defaultModel)) {
    discovered.unshift(defaultModel);
  } else if (defaultModel) {
    const rest = discovered.filter((id) => id !== defaultModel);
    discovered.splice(0, discovered.length, defaultModel, ...rest);
  }

  return discovered.map((id) => ({
    id,
    label: formatReadableModelLabel(id),
    images: true,
  }));
}

export function parseHermesModelsCache(jsonText: string): LoomCliModelOption[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const record = parsed as Record<string, unknown>;
  const providerPriority = [
    "anthropic",
    "gemini",
    "openai",
    "xai",
    "deepseek",
    "copilot",
    ...Object.keys(record),
  ];
  const seenProviders = new Set<string>();
  const seenModels = new Set<string>();
  const models: LoomCliModelOption[] = [];

  for (const providerKey of providerPriority) {
    if (seenProviders.has(providerKey)) continue;
    seenProviders.add(providerKey);
    const bucket = record[providerKey];
    if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
    const list = (bucket as { models?: unknown }).models;
    if (!Array.isArray(list)) continue;
    let addedForProvider = 0;
    for (const rawId of list) {
      if (typeof rawId !== "string") continue;
      const id = rawId.trim();
      if (!id || seenModels.has(id)) continue;
      if (/(?:embedding|whisper|tts|audio|image|imagen|moderation|rerank)/i.test(id)) continue;
      seenModels.add(id);
      models.push({
        id,
        label: formatReadableModelLabel(id),
        images: true,
      });
      addedForProvider += 1;
      if (addedForProvider >= 4 || models.length >= 12) break;
    }
    if (models.length >= 12) break;
  }

  return models;
}

export function parseOpenCodeModelsOutput(output: string): LoomCliModelOption[] {
  const cleaned = stripAnsi(output);
  const candidates: string[] = [];
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const token = rawLine.trim().split(/\s+/)[0] ?? "";
    if (!token.includes("/")) continue;
    if (/(?:embedding|whisper|tts|speech|imagen|image|rerank|moderation)/i.test(token)) continue;
    if (!candidates.includes(token)) candidates.push(token);
  }
  const priorityPrefixes = ["anthropic/", "openai/", "google/", "opencode/", "xai/", "deepseek/"];
  const prioritized = [
    ...priorityPrefixes.flatMap((prefix) =>
      candidates.filter((id) => id.startsWith(prefix)).slice(0, 4),
    ),
    ...candidates.filter((id) => !priorityPrefixes.some((prefix) => id.startsWith(prefix))),
  ];
  const seen = new Set<string>();
  const result: LoomCliModelOption[] = [];
  for (const id of prioritized) {
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      label: formatReadableModelLabel(id),
      images: true,
    });
    if (result.length >= 16) break;
  }
  return result;
}

type CliThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const CODEX_ALLOWED_THINKING_LEVELS: readonly CliThinkingLevel[] = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
];
const CODEX_ALLOWED_THINKING_LEVEL_SET = new Set<string>(CODEX_ALLOWED_THINKING_LEVELS);

/** CLIs whose flags or ACP transport do not expose a thinking-level parameter. */
const NO_THINKING_CLI_IDS: ReadonlySet<LoomCliProviderId> = new Set([
  "kimi",
  "hermes",
  "trae-cli",
  "gemini-cli",
  "cursor-agent",
  "deepseek-cli",
]);

function parseCodexSupportedReasoningLevels(raw: unknown): readonly CliThinkingLevel[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const levels = new Set<CliThinkingLevel>();
  for (const entry of raw) {
    const rawEffort =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object"
          ? (entry as { effort?: unknown }).effort
          : undefined;
    if (typeof rawEffort !== "string") continue;
    const normalized = rawEffort.trim().toLowerCase();
    if (CODEX_ALLOWED_THINKING_LEVEL_SET.has(normalized)) {
      levels.add(normalized as CliThinkingLevel);
    }
  }
  return CODEX_ALLOWED_THINKING_LEVELS.filter((level) => levels.has(level));
}

export function parseCodexModelsCache(jsonText: string): LoomCliModelOption[] {
  try {
    const parsed = JSON.parse(jsonText) as {
      models?: Array<{
        slug?: unknown;
        display_name?: unknown;
        visibility?: unknown;
        supported_in_api?: unknown;
        context_window?: unknown;
        supported_reasoning_levels?: unknown;
      }>;
    } | null;
    const rawModels = Array.isArray(parsed?.models) ? parsed.models : [];
    const seen = new Set<string>();
    const result: LoomCliModelOption[] = [];
    for (const item of rawModels) {
      if (!item || typeof item !== "object") continue;
      if (item.visibility === "hide" || item.supported_in_api === false) continue;
      const slug = typeof item.slug === "string" ? item.slug.trim() : "";
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const displayName =
        typeof item.display_name === "string" && item.display_name.trim()
          ? item.display_name.trim()
          : formatReadableModelLabel(slug);
      const modelOption: LoomCliModelOption = { id: slug, label: displayName, images: true };
      if (
        typeof item.context_window === "number" &&
        Number.isFinite(item.context_window) &&
        item.context_window > 0
      ) {
        (modelOption as { contextWindow?: number }).contextWindow = Math.round(item.context_window);
      }
      const parsedLevels = parseCodexSupportedReasoningLevels(item.supported_reasoning_levels);
      if (parsedLevels !== undefined) {
        (modelOption as { thinkingLevels?: readonly CliThinkingLevel[] }).thinkingLevels =
          parsedLevels;
      }
      result.push(modelOption);
      if (result.length >= 16) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function parseCursorModelsOutput(output: string): LoomCliModelOption[] {
  const cleaned = stripAnsi(output);
  const result: LoomCliModelOption[] = [];
  const seen = new Set<string>();
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const match = /^([A-Za-z0-9._-]+)\s+-\s+(.+)$/.exec(trimmed);
    if (!match) continue;
    const id = match[1]?.trim();
    const label = match[2]?.trim();
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, label, images: false });
    if (result.length >= 40) break;
  }
  return result;
}

export function parseGeminiSettingsDefaultModel(jsonText: string): string | undefined {
  try {
    const parsed = JSON.parse(jsonText) as { model?: unknown } | null;
    if (!parsed || typeof parsed !== "object") return undefined;
    if (typeof parsed.model === "string" && parsed.model.trim()) {
      return parsed.model.trim();
    }
    if (parsed.model && typeof parsed.model === "object") {
      const name = (parsed.model as { name?: unknown }).name;
      if (typeof name === "string" && name.trim()) return name.trim();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function inferContextWindow(normalized: string): number {
  if (normalized.includes("gemini")) return 1_048_576;
  if (normalized.includes("grok")) return 500_000;
  if (/(?:gpt-[56]|codex|\bo3\b|\bo4\b)/i.test(normalized)) return 400_000;
  if (normalized.includes("kimi")) return 262_144;
  if (normalized.includes("deepseek")) return 128_000;
  return 200_000;
}

export function inferCliModelMeta(
  cliId: LoomCliProviderId,
  modelId: string,
): {
  contextWindow: number;
  thinkingLevels: readonly CliThinkingLevel[];
} {
  const normalized = modelId.toLowerCase();
  const contextWindow = inferContextWindow(normalized);
  // CLIs that do not accept thinking parameters (ACP or JSON-CLI flags) must not show switches.
  if (NO_THINKING_CLI_IDS.has(cliId)) {
    return {
      contextWindow: cliId === "kimi" && contextWindow === 200_000 ? 262_144 : contextWindow,
      thinkingLevels: [],
    };
  }
  if (cliId === "claude-code") {
    return {
      contextWindow,
      thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
    };
  }
  if (cliId === "codex") {
    if (
      normalized.includes("non-reasoning") ||
      /(?:^|[^a-z0-9])gpt-?4(?:\.\d+|o)?(?:$|[^a-z0-9])/.test(normalized)
    ) {
      return { contextWindow, thinkingLevels: [] };
    }
    if (/\bo3\b|\bo4\b/.test(normalized)) {
      return { contextWindow, thinkingLevels: ["low", "medium", "high"] };
    }
    return {
      contextWindow,
      thinkingLevels: ["low", "medium", "high", "xhigh"],
    };
  }
  if (cliId === "grok") {
    return {
      contextWindow: normalized.includes("grok") ? 500_000 : contextWindow,
      thinkingLevels: normalized.includes("non-reasoning")
        ? []
        : ["low", "medium", "high", "xhigh"],
    };
  }
  if (cliId === "opencode") {
    return {
      contextWindow,
      thinkingLevels: ["minimal", "low", "medium", "high", "xhigh", "max"],
    };
  }
  if (normalized.includes("claude")) {
    return {
      contextWindow,
      thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
    };
  }
  if (normalized.includes("grok")) {
    return {
      contextWindow: 500_000,
      thinkingLevels: normalized.includes("non-reasoning")
        ? []
        : ["low", "medium", "high", "xhigh"],
    };
  }
  if (/(?:gpt-[56]|codex)/i.test(normalized)) {
    return {
      contextWindow,
      thinkingLevels: ["minimal", "low", "medium", "high", "xhigh"],
    };
  }
  if (/\bo3\b|\bo4\b/i.test(normalized)) {
    return {
      contextWindow,
      thinkingLevels: ["low", "medium", "high"],
    };
  }
  if (normalized.includes("deepseek")) {
    return {
      contextWindow: 128_000,
      thinkingLevels: [],
    };
  }
  return { contextWindow: 200_000, thinkingLevels: [] };
}

export function withCliModelMeta(
  cliId: LoomCliProviderId,
  models: readonly LoomCliModelOption[],
): readonly LoomCliModelOption[] {
  return models.map((model) => {
    const inferred = inferCliModelMeta(cliId, model.id);
    const rawLevels = NO_THINKING_CLI_IDS.has(cliId)
      ? []
      : (model.thinkingLevels ?? inferred.thinkingLevels);
    const thinkingLevels =
      cliId === "codex"
        ? rawLevels.filter((level) => CODEX_ALLOWED_THINKING_LEVEL_SET.has(level))
        : rawLevels;
    return {
      ...model,
      contextWindow: model.contextWindow ?? inferred.contextWindow,
      thinkingLevels,
    };
  });
}

export class LoomCliRuntimeManager {
  readonly #configFilePath: string;
  readonly #cipher: LoomMediaSecretCipher;
  readonly #managementEnabled: boolean;
  readonly #hasCustomExecFile: boolean;
  readonly #deps: LoomCliRuntimeDeps;
  #loaded = false;
  #loadedMtimeMs: number | null = null;
  #config: StoredCliConfigFile = { version: 1, providers: {}, disabledCredentialIds: [] };
  #lockQueue: Promise<void> = Promise.resolve();
  #jobs = new Map<string, InternalJobState>();
  #latestVersionCache = new Map<string, { version: string; fetchedAt: number }>();
  #snapshotCache: { fetchedAt: number; providers: readonly LoomCliProviderStatus[] } | null = null;
  #inFlightProbe: Promise<readonly LoomCliProviderStatus[]> | null = null;
  #discoveredModelsCache = new Map<
    LoomCliProviderId,
    { fetchedAt: number; models: readonly LoomCliModelOption[] }
  >();
  #inFlightModelRefresh = new Map<LoomCliProviderId, Promise<void>>();

  constructor(options: {
    configFilePath: string;
    cipher: LoomMediaSecretCipher;
    managementEnabled?: boolean;
    deps?: Partial<LoomCliRuntimeDeps>;
  }) {
    this.#configFilePath = options.configFilePath;
    this.#cipher = options.cipher;
    this.#hasCustomExecFile = Boolean(options.deps?.execFileImpl);
    const envFlag =
      options.deps?.env?.DESIGNPOD_CLI_MANAGEMENT_ENABLED ??
      process.env.DESIGNPOD_CLI_MANAGEMENT_ENABLED;
    this.#managementEnabled =
      options.managementEnabled ?? (envFlag !== "0" && envFlag?.toLowerCase() !== "false");
    this.#deps = {
      execFileImpl:
        options.deps?.execFileImpl ?? ((file, args, opts) => execFileAsync(file, [...args], opts)),
      spawnImpl:
        options.deps?.spawnImpl ??
        ((command, args, opts) => spawn(command, [...args], { ...opts, stdio: "pipe" })),
      fetchImpl: options.deps?.fetchImpl ?? fetch,
      env: options.deps?.env ?? process.env,
      homedir: options.deps?.homedir ?? os.homedir,
    };
  }

  #withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#lockQueue.then(fn, fn);
    this.#lockQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async #readConfigFromDiskLocked(): Promise<void> {
    try {
      const [raw, st] = await Promise.all([
        readFile(this.#configFilePath, "utf8"),
        stat(this.#configFilePath).catch(() => null),
      ]);
      const parsed = JSON.parse(raw) as Partial<StoredCliConfigFile>;
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.providers &&
        typeof parsed.providers === "object"
      ) {
        const disabledCredentialIds = Array.isArray(parsed.disabledCredentialIds)
          ? [
              ...new Set(
                parsed.disabledCredentialIds
                  .filter((item): item is string => typeof item === "string")
                  .map((item) => item.trim())
                  .filter(Boolean),
              ),
            ]
          : [];
        this.#config = {
          version: 1,
          providers: parsed.providers,
          disabledCredentialIds,
        };
      }
      this.#loadedMtimeMs = st?.mtimeMs ?? null;
    } catch (error) {
      if (isMissingFileError(error)) {
        this.#config = { version: 1, providers: {}, disabledCredentialIds: [] };
        this.#loadedMtimeMs = null;
      } else {
        this.#config = { version: 1, providers: {}, disabledCredentialIds: [] };
      }
    }
    this.#loaded = true;
  }

  async #ensureLoaded(): Promise<void> {
    if (!this.#loaded) {
      await this.#withLock(async () => {
        if (this.#loaded) return;
        await this.#readConfigFromDiskLocked();
      });
      return;
    }
    const st = await stat(this.#configFilePath).catch(() => null);
    const currentMtime = st?.mtimeMs ?? null;
    if (currentMtime !== this.#loadedMtimeMs) {
      await this.#withLock(async () => {
        await this.#readConfigFromDiskLocked();
        this.#snapshotCache = null;
      });
    }
  }

  #getProviderConfig(providerId: LoomCliProviderId): StoredCliProviderConfig {
    return (
      this.#config.providers[providerId] ?? {
        envVars: [],
        advanced: {},
      }
    );
  }

  #envViewsFor(providerId: LoomCliProviderId): LoomCliEnvVarView[] {
    const record = this.#getProviderConfig(providerId);
    return record.envVars.map((item) => ({
      key: item.key,
      value: item.sensitive ? "" : (item.plainValue ?? ""),
      sensitive: item.sensitive,
      stored: item.sensitive ? Boolean(item.encryptedValue) : true,
    }));
  }

  resolveEnvForProvider(providerId: LoomCliProviderId): Record<string, string> {
    const record = this.#getProviderConfig(providerId);
    const out: Record<string, string> = {};
    for (const item of record.envVars) {
      if (item.sensitive) {
        if (!item.encryptedValue) continue;
        try {
          const decrypted = this.#cipher.decrypt(Buffer.from(item.encryptedValue, "base64"));
          if (decrypted) out[item.key] = decrypted;
        } catch {
          // Ignore undecryptable legacy entry cleanly.
        }
      } else if (item.plainValue !== undefined) {
        out[item.key] = item.plainValue;
      }
    }
    return out;
  }

  async getResolvedEnvForProvider(providerId: LoomCliProviderId): Promise<Record<string, string>> {
    await this.#ensureLoaded();
    return this.resolveEnvForProvider(providerId);
  }

  async getResolvedEnvForAdapterProvider(
    adapterProviderId: string,
  ): Promise<Record<string, string>> {
    const clean = adapterProviderId.trim();
    if (!clean) return {};
    const descriptor = CLI_DESCRIPTORS.find(
      (item) => item.adapterProviderId === clean || item.id === clean,
    );
    if (!descriptor) return {};
    return this.getResolvedEnvForProvider(descriptor.id);
  }

  async #fetchLatestNpmVersion(npmPackage: string): Promise<string | undefined> {
    const cached = this.#latestVersionCache.get(npmPackage);
    if (cached && Date.now() - cached.fetchedAt < 60_000) {
      return cached.version;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const response = await this.#deps.fetchImpl(
        `https://registry.npmjs.org/${encodeURIComponent(npmPackage)}/latest`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        },
      );
      if (!response.ok) return undefined;
      const payload = (await response.json().catch(() => null)) as { version?: unknown } | null;
      const version = typeof payload?.version === "string" ? payload.version.trim() : "";
      if (version) {
        this.#latestVersionCache.set(npmPackage, { version, fetchedAt: Date.now() });
        return version;
      }
      return undefined;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  async #probeAuth(
    descriptor: CliDescriptor,
    installed: boolean,
    env: NodeJS.ProcessEnv,
    home: string,
  ): Promise<{ loggedIn: boolean; authSummary: string }> {
    if (!installed) {
      return { loggedIn: false, authSummary: "尚未安装 CLI" };
    }

    const customEnv = this.resolveEnvForProvider(descriptor.id);
    const mergedEnv = { ...env, ...customEnv };

    if (descriptor.id === "claude-code") {
      if (
        mergedEnv.DESIGNPOD_CLAUDE_CODE_SETUP_TOKEN === "1" &&
        mergedEnv.CLAUDE_CODE_OAUTH_TOKEN?.trim()
      ) {
        return { loggedIn: true, authSummary: "已通过 Claude OAuth Token 就绪" };
      }
      if (await fileHasNonEmptyJson(path.join(home, ".claude", ".credentials.json"))) {
        return { loggedIn: true, authSummary: "已检测到本地 Claude 登录凭证" };
      }
      try {
        const cleanEnv = { ...mergedEnv };
        delete cleanEnv.ANTHROPIC_API_KEY;
        delete cleanEnv.ANTHROPIC_AUTH_TOKEN;
        delete cleanEnv.ANTHROPIC_BASE_URL;
        const res = await this.#deps.execFileImpl(descriptor.binary, ["auth", "status"], {
          env: cleanEnv,
          timeout: 3000,
        });
        const text = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
        if (
          /"loggedIn"\s*:\s*true|logged\s*in/i.test(text) &&
          !/"loggedIn"\s*:\s*false/i.test(text)
        ) {
          return { loggedIn: true, authSummary: "已登录 Claude 订阅账号" };
        }
      } catch {
        // Not logged in or auth status command unsupported.
      }
      return {
        loggedIn: false,
        authSummary: "未检测到官方登录凭证，请点击去登录（claude auth login）",
      };
    }

    if (descriptor.id === "codex") {
      if (mergedEnv.OPENAI_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 OPENAI_API_KEY 就绪" };
      }
      const codexHome = mergedEnv.CODEX_HOME?.trim() || path.join(home, ".codex");
      if (await jsonFileHasCredentialToken(path.join(codexHome, "auth.json"))) {
        return { loggedIn: true, authSummary: "已登录 Codex 订阅账号（~/.codex/auth.json）" };
      }
      return { loggedIn: false, authSummary: "尚未登录 Codex（缺少有效 ~/.codex/auth.json 凭证）" };
    }

    if (descriptor.id === "opencode") {
      if (
        mergedEnv.OPENAI_API_KEY?.trim() ||
        mergedEnv.ANTHROPIC_API_KEY?.trim() ||
        mergedEnv.OPENROUTER_API_KEY?.trim()
      ) {
        return { loggedIn: true, authSummary: "已通过环境变量或接入密钥就绪" };
      }
      const candidates = [
        path.join(home, ".local", "share", "opencode", "auth.json"),
        path.join(home, ".config", "opencode", "auth.json"),
      ];
      for (const candidate of candidates) {
        if (await fileHasNonEmptyJson(candidate)) {
          return { loggedIn: true, authSummary: "已检测到 OpenCode 本地登录配置" };
        }
      }
      const configCandidates = [
        path.join(home, ".config", "opencode", "opencode.json"),
        path.join(home, ".config", "opencode", "config.json"),
      ];
      for (const configPath of configCandidates) {
        if (await hasOpenCodeCustomProviderConfig(configPath)) {
          return { loggedIn: true, authSummary: "已检测到 OpenCode 本地自定义模型配置" };
        }
      }
      return {
        loggedIn: false,
        authSummary: "可直接使用免费模型或本机配置，也可运行 opencode auth login 绑定账号",
      };
    }

    if (descriptor.id === "gemini-cli") {
      if (mergedEnv.GEMINI_API_KEY?.trim() || mergedEnv.GOOGLE_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 Gemini API Key 就绪" };
      }
      if (await fileHasNonEmptyJson(path.join(home, ".gemini", "oauth_creds.json"))) {
        return { loggedIn: true, authSummary: "已登录 Google 账号（~/.gemini/oauth_creds.json）" };
      }
      return { loggedIn: false, authSummary: "尚未登录 Google 账号或配置 GEMINI_API_KEY" };
    }

    if (descriptor.id === "cursor-agent") {
      if (mergedEnv.CURSOR_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 CURSOR_API_KEY 就绪" };
      }
      const cursorCandidates = [
        path.join(home, ".cursor", "auth.json"),
        path.join(home, ".cursor", "agent-cli-state.json"),
      ];
      for (const candidate of cursorCandidates) {
        if (await jsonFileHasCredentialToken(candidate)) {
          return { loggedIn: true, authSummary: "已检测到本地 Cursor CLI 登录配置" };
        }
      }
      try {
        const res = await this.#deps.execFileImpl(descriptor.binary, ["status"], {
          env: mergedEnv,
          timeout: 3000,
        });
        const text = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
        if (/logged\s*in/i.test(text) && !/not\s+logged\s*in/i.test(text)) {
          return { loggedIn: true, authSummary: "已登录 Cursor 账号" };
        }
      } catch {
        // Not logged in or status subcommand unavailable.
      }
      return { loggedIn: false, authSummary: "请运行 cursor-agent login 或配置 CURSOR_API_KEY" };
    }

    if (descriptor.id === "grok") {
      if (mergedEnv.XAI_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 XAI_API_KEY 就绪" };
      }
      const grokHome = mergedEnv.GROK_HOME?.trim() || path.join(home, ".grok");
      if (await jsonFileHasCredentialToken(path.join(grokHome, "auth.json"))) {
        return { loggedIn: true, authSummary: "已登录 Grok 订阅账号（~/.grok/auth.json）" };
      }
      return {
        loggedIn: false,
        authSummary: "尚未登录 Grok（可运行 grok login 或配置 XAI_API_KEY）",
      };
    }

    if (descriptor.id === "kimi") {
      if (mergedEnv.KIMI_API_KEY?.trim() || mergedEnv.MOONSHOT_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 Kimi / Moonshot API Key 就绪" };
      }
      if (
        (await hasKimiCredentialToken(
          path.join(home, ".kimi-code", "credentials", "kimi-code.json"),
        )) ||
        (await fileNonEmpty(path.join(home, ".kimi-code", "oauth", "kimi-code")))
      ) {
        return { loggedIn: true, authSummary: "已登录 Kimi Code 账号" };
      }
      return { loggedIn: false, authSummary: "尚未登录 Kimi CLI（可运行 kimi login）" };
    }

    if (descriptor.id === "hermes") {
      const hermesHome = mergedEnv.HERMES_HOME?.trim() || path.join(home, ".hermes");
      if (
        (await jsonFileHasCredentialToken(path.join(hermesHome, "auth.json"))) ||
        (await envFileHasAssignedSecret(path.join(hermesHome, ".env")))
      ) {
        return { loggedIn: true, authSummary: "已检测到 Hermes 本地认证配置" };
      }
      return {
        loggedIn: false,
        authSummary: "尚未配置 Hermes 认证（可运行 hermes auth 或配置 ~/.hermes/.env）",
      };
    }

    if (descriptor.id === "deepseek-cli") {
      if (mergedEnv.DEEPSEEK_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 DEEPSEEK_API_KEY 就绪" };
      }
      const dshHome = mergedEnv.DSH_HOME?.trim() || path.join(home, ".dsh");
      if (
        (await fileNonEmpty(path.join(dshHome, ".credentials.yaml"))) ||
        (await fileNonEmpty(path.join(dshHome, ".env")))
      ) {
        return { loggedIn: true, authSummary: "已检测到 DeepSeek Harness 本地凭证" };
      }
      return { loggedIn: false, authSummary: "尚未登录 DeepSeek Harness（可运行 dsh login）" };
    }

    if (descriptor.id === "devin") {
      if (mergedEnv.DEVIN_API_KEY?.trim()) {
        return { loggedIn: true, authSummary: "已通过 DEVIN_API_KEY 就绪" };
      }
      if (await fileNonEmpty(path.join(home, ".local", "share", "devin", "credentials.toml"))) {
        return { loggedIn: true, authSummary: "已登录 Devin CLI 账号" };
      }
      const devinCandidates = [
        path.join(home, ".devin", "auth.json"),
        path.join(home, ".devin", "config.json"),
        path.join(home, ".config", "devin", "config.json"),
      ];
      for (const candidate of devinCandidates) {
        if (await fileHasNonEmptyJson(candidate)) {
          return { loggedIn: true, authSummary: "已检测到 Devin CLI 本地登录配置" };
        }
      }
      return { loggedIn: false, authSummary: "尚未登录 Devin CLI（可运行 devin auth login）" };
    }

    if (descriptor.id === "pi") {
      if (
        mergedEnv.ANTHROPIC_API_KEY?.trim() ||
        mergedEnv.OPENAI_API_KEY?.trim() ||
        mergedEnv.GEMINI_API_KEY?.trim()
      ) {
        return { loggedIn: true, authSummary: "已通过模型 API Key 就绪" };
      }
      const piCandidates = [
        path.join(home, ".pi", "agent", "auth.json"),
        path.join(home, ".pi", "agent", "settings.json"),
      ];
      for (const candidate of piCandidates) {
        if (await fileHasNonEmptyJson(candidate)) {
          return { loggedIn: true, authSummary: "已检测到 Pi Coding Agent 本地配置" };
        }
      }
      return { loggedIn: false, authSummary: "尚未检测到 Pi 模型凭证（请配置 API Key）" };
    }

    if (descriptor.id === "trae-cli") {
      const traeCandidates = [
        path.join(home, ".trae", "auth.json"),
        path.join(home, ".trae-cli", "auth.json"),
      ];
      for (const candidate of traeCandidates) {
        if (await fileHasNonEmptyJson(candidate)) {
          return { loggedIn: true, authSummary: "已检测到 Trae CLI 本地登录凭证" };
        }
      }
      return { loggedIn: false, authSummary: "请使用一键登录或运行 traecli login 完成授权" };
    }

    if ((EXTRA_MEDIA_CLI_PROVIDER_IDS as readonly string[]).includes(descriptor.id)) {
      const probe = await probeExtraMediaCli(descriptor.id as ExtraMediaCliProviderId, mergedEnv, {
        execFileImpl: (file, args, opts) => this.#deps.execFileImpl(file, args, opts),
        homedir: this.#deps.homedir,
      });
      return {
        loggedIn: probe.available,
        authSummary:
          probe.message || (probe.available ? "已登录就绪" : `请运行 ${descriptor.loginCommand}`),
      };
    }

    // antigravity
    const antigravityDirs = [
      path.join(home, ".gemini", "antigravity-acp"),
      path.join(home, ".gemini", "antigravity-cli"),
    ];
    for (const dir of antigravityDirs) {
      if (
        (await fileExists(path.join(dir, "acp_token.json"))) ||
        (await fileExists(path.join(dir, "acp_business_token.json"))) ||
        (await fileNonEmpty(path.join(dir, "antigravity-oauth-token")))
      ) {
        return { loggedIn: true, authSummary: "已登录 Antigravity CLI" };
      }
    }
    if (mergedEnv.GEMINI_API_KEY?.trim()) {
      return { loggedIn: true, authSummary: "已通过 Gemini API Key 就绪" };
    }
    return {
      loggedIn: false,
      authSummary: "请使用一键登录或运行 agy acp --login 完成授权",
    };
  }

  #probeAcpLiveCatalog(
    descriptor: CliDescriptor,
    env: NodeJS.ProcessEnv,
  ): Promise<{
    models: LoomCliModelOption[];
    thinkingLevels?: readonly ("minimal" | "low" | "medium" | "high" | "xhigh" | "max")[];
  } | null> {
    const acpArgs: readonly string[] | undefined =
      descriptor.id === "grok"
        ? ["agent", "--always-approve", "stdio"]
        : descriptor.id === "opencode" ||
            descriptor.id === "kimi" ||
            descriptor.id === "devin" ||
            descriptor.id === "antigravity"
          ? ["acp"]
          : undefined;
    if (!acpArgs) return Promise.resolve(null);
    return new Promise((resolve) => {
      const child = this.#deps.spawnImpl(descriptor.binary, acpArgs, { env, shell: false });
      let buffer = "";
      let settled = false;
      let supportsImagePrompt = false;
      const done = (
        value: {
          models: LoomCliModelOption[];
          thinkingLevels?: readonly ("minimal" | "low" | "medium" | "high" | "xhigh" | "max")[];
        } | null,
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve(value);
      };
      const timer = setTimeout(() => done(null), descriptor.id === "antigravity" ? 15_000 : 6_000);
      timer.unref?.();
      const safeWriteStdin = (payload: string) => {
        if (settled || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return;
        try {
          child.stdin.write(payload);
        } catch {
          done(null);
        }
      };
      // Prevent unhandled `write EPIPE` on child.stdin from crashing the host API server
      // when a CLI binary closes its pipe or exits before `initialize` / `session/new` flushes.
      child.stdin?.on("error", () => done(null));
      child.stdout?.on("error", () => done(null));
      child.stderr?.on("error", () => undefined);
      child.on("error", () => done(null));
      child.on("close", () => done(null));
      child.stdout?.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        let idx = buffer.indexOf("\n");
        while (idx >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          idx = buffer.indexOf("\n");
          if (!line.startsWith("{")) continue;
          try {
            const msg = JSON.parse(line) as {
              id?: number;
              result?: {
                configOptions?: Array<Record<string, unknown>>;
                agentCapabilities?: { promptCapabilities?: { image?: unknown } };
              };
            };
            if (msg.id === 1) {
              supportsImagePrompt =
                msg.result?.agentCapabilities?.promptCapabilities?.image === true;
              safeWriteStdin(
                `${JSON.stringify({
                  jsonrpc: "2.0",
                  id: 2,
                  method: "session/new",
                  params: { cwd: os.tmpdir(), mcpServers: [] },
                })}\n`,
              );
            } else if (msg.id === 2) {
              const configOptions = Array.isArray(msg.result?.configOptions)
                ? msg.result.configOptions
                : [];
              const modelOpt = configOptions.find(
                (opt) => opt.category === "model" || opt.id === "model",
              );
              const thoughtOpt = configOptions.find(
                (opt) =>
                  opt.category === "thought_level" ||
                  opt.id === "reasoning_effort" ||
                  opt.id === "effort" ||
                  opt.id === "thinking_level",
              );
              const extractOpts = (raw: unknown): Array<{ value: string; name?: string }> => {
                if (!Array.isArray(raw)) return [];
                const out: Array<{ value: string; name?: string }> = [];
                for (const item of raw) {
                  if (!item || typeof item !== "object") continue;
                  const rec = item as { value?: unknown; name?: unknown; options?: unknown };
                  if (Array.isArray(rec.options)) {
                    out.push(...extractOpts(rec.options));
                  } else if (typeof rec.value === "string" && rec.value.trim()) {
                    out.push({
                      value: rec.value.trim(),
                      ...(typeof rec.name === "string" && rec.name.trim()
                        ? { name: rec.name.trim() }
                        : {}),
                    });
                  }
                }
                return out;
              };
              const validThinking = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);
              const order = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
              const liveThinking: ("minimal" | "low" | "medium" | "high" | "xhigh" | "max")[] =
                thoughtOpt
                  ? order.filter(
                      (lvl) =>
                        extractOpts(thoughtOpt.options).some(
                          (opt) => opt.value.toLowerCase() === lvl,
                        ) && validThinking.has(lvl),
                    )
                  : [];
              const liveModels: LoomCliModelOption[] = modelOpt
                ? extractOpts(modelOpt.options).map((opt) => ({
                    id: opt.value,
                    label: opt.name || formatReadableModelLabel(opt.value),
                    images: supportsImagePrompt,
                    thinkingLevels: liveThinking,
                  }))
                : [];
              done({
                models: liveModels,
                thinkingLevels: liveThinking,
              });
              return;
            }
          } catch {
            // ignore non-JSON stdout lines
          }
        }
      });
      safeWriteStdin(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: 1, clientCapabilities: {} },
        })}\n`,
      );
    });
  }

  #scheduleBackgroundModelRefresh(descriptor: CliDescriptor, env: NodeJS.ProcessEnv): void {
    if (this.#hasCustomExecFile || process.env.VITEST) return;
    const cached = this.#discoveredModelsCache.get(descriptor.id);
    if (cached && Date.now() - cached.fetchedAt < DISCOVERED_MODELS_TTL_MS) return;
    if (this.#inFlightModelRefresh.has(descriptor.id)) return;

    const refresh = (async () => {
      try {
        const acpLive = await this.#probeAcpLiveCatalog(descriptor, env);
        let rawParsed: readonly LoomCliModelOption[] = acpLive?.models ?? [];
        if (
          rawParsed.length === 0 &&
          (descriptor.id === "grok" ||
            descriptor.id === "opencode" ||
            descriptor.id === "cursor-agent")
        ) {
          const res = await this.#deps.execFileImpl(descriptor.binary, ["models"], {
            env,
            timeout: 12_000,
          });
          const combined = `${res.stdout}\n${res.stderr}`;
          const parsedFromCmd =
            descriptor.id === "grok"
              ? parseGrokModelsOutput(combined)
              : descriptor.id === "opencode"
                ? parseOpenCodeModelsOutput(combined)
                : parseCursorModelsOutput(combined);
          rawParsed =
            acpLive?.thinkingLevels !== undefined
              ? parsedFromCmd.map((m) => ({ ...m, thinkingLevels: acpLive.thinkingLevels }))
              : parsedFromCmd;
        } else if (rawParsed.length === 0 && acpLive?.thinkingLevels !== undefined) {
          rawParsed = descriptor.models.map((m) => ({
            ...m,
            thinkingLevels: acpLive.thinkingLevels,
          }));
        }
        if (rawParsed.length > 0) {
          const parsed = withCliModelMeta(descriptor.id, rawParsed);
          this.#discoveredModelsCache.set(descriptor.id, {
            fetchedAt: Date.now(),
            models: parsed,
          });
          if (this.#snapshotCache) {
            this.#snapshotCache = {
              fetchedAt: this.#snapshotCache.fetchedAt,
              providers: this.#snapshotCache.providers.map((entry) =>
                entry.id === descriptor.id ? { ...entry, models: parsed } : entry,
              ),
            };
          }
        }
      } catch {
        // Keep curated fallback models silently if subprocess fails or times out.
      } finally {
        this.#inFlightModelRefresh.delete(descriptor.id);
      }
    })();
    this.#inFlightModelRefresh.set(descriptor.id, refresh);
  }

  async #resolveModelsForDescriptor(
    descriptor: CliDescriptor,
    installed: boolean,
    usable: boolean,
    env: NodeJS.ProcessEnv,
    home: string,
  ): Promise<readonly LoomCliModelOption[]> {
    if (!descriptor.runtimeSupported || !installed || !usable) {
      return descriptor.models;
    }

    if (descriptor.id === "codex") {
      try {
        const codexHome = env.CODEX_HOME?.trim() || path.join(home, ".codex");
        const jsonText = await readFile(path.join(codexHome, "models_cache.json"), "utf8");
        const parsed = parseCodexModelsCache(jsonText);
        if (parsed.length > 0) {
          return [...parsed, { id: "default", label: "Codex 默认模型", images: true }];
        }
      } catch {
        // Fallback to descriptor defaults when models_cache.json is absent.
      }
      return descriptor.models;
    }

    if (descriptor.id === "kimi") {
      try {
        const tomlText = await readFile(path.join(home, ".kimi-code", "config.toml"), "utf8");
        const parsed = parseKimiConfigTomlModels(tomlText);
        if (parsed.length > 0) return parsed;
      } catch {
        // Fallback to descriptor defaults when config.toml is absent.
      }
      return descriptor.models;
    }

    if (descriptor.id === "hermes") {
      try {
        const hermesHome = env.HERMES_HOME?.trim() || path.join(home, ".hermes");
        const jsonText = await readFile(
          path.join(hermesHome, "provider_models_cache.json"),
          "utf8",
        );
        const parsed = parseHermesModelsCache(jsonText);
        if (parsed.length > 0) return parsed;
      } catch {
        // Fallback to descriptor defaults when cache JSON is absent.
      }
      return descriptor.models;
    }

    if (descriptor.id === "gemini-cli") {
      try {
        const jsonText = await readFile(path.join(home, ".gemini", "settings.json"), "utf8");
        const defaultModelId = parseGeminiSettingsDefaultModel(jsonText);
        if (defaultModelId) {
          const existing = descriptor.models.find((item) => item.id === defaultModelId);
          const promoted: LoomCliModelOption = existing ?? {
            id: defaultModelId,
            label: formatReadableModelLabel(defaultModelId),
            images: true,
          };
          return [promoted, ...descriptor.models.filter((item) => item.id !== defaultModelId)];
        }
      } catch {
        // Fallback to descriptor defaults.
      }
      return descriptor.models;
    }

    if (
      descriptor.id === "grok" ||
      descriptor.id === "opencode" ||
      descriptor.id === "cursor-agent" ||
      descriptor.id === "antigravity"
    ) {
      const cached = this.#discoveredModelsCache.get(descriptor.id);
      this.#scheduleBackgroundModelRefresh(descriptor, {
        ...env,
        ...this.resolveEnvForProvider(descriptor.id),
      });
      if (cached && cached.models.length > 0) {
        return cached.models;
      }
      return descriptor.models;
    }

    return descriptor.models;
  }

  async #inspectDescriptor(
    descriptor: CliDescriptor,
    options: { checkUpdates: boolean },
  ): Promise<LoomCliProviderStatus> {
    const home = this.#deps.homedir();
    const env = augmentedEnv(this.#deps.env, home);
    let installed = false;
    let version: string | undefined;

    const binaryOnPath = this.#hasCustomExecFile
      ? false
      : await binaryExistsOnPath(descriptor.binary, env);
    const shouldProbeVersion = this.#hasCustomExecFile || binaryOnPath;
    if (shouldProbeVersion) {
      try {
        const res = await this.#deps.execFileImpl(descriptor.binary, ["--version"], {
          env,
          timeout: 8000,
        });
        installed = true;
        version = extractVersionLabel(res.stdout, res.stderr);
      } catch (err) {
        // If the binary was verified executable on PATH and `--version` merely timed out
        // (e.g. Hermes doing a slow network update check), it is still installed.
        const timedOut =
          binaryOnPath &&
          typeof err === "object" &&
          err !== null &&
          ((err as { killed?: boolean }).killed === true ||
            (err as { code?: unknown }).code === "ETIMEDOUT");
        installed = timedOut;
      }
    }

    const [auth, latestVersion] = await Promise.all([
      this.#probeAuth(descriptor, installed, env, home),
      options.checkUpdates && descriptor.npmPackage
        ? this.#fetchLatestNpmVersion(descriptor.npmPackage)
        : Promise.resolve(undefined),
    ]);
    const usable = isCliUsable(installed, auth.loggedIn, descriptor.authOptional);
    const models = withCliModelMeta(
      descriptor.id,
      await this.#resolveModelsForDescriptor(descriptor, installed, usable, env, home),
    );

    const updateAvailable =
      installed && latestVersion ? isNewerSemver(version, latestVersion) : false;
    const saved = this.#getProviderConfig(descriptor.id);

    return {
      id: descriptor.id,
      name: descriptor.name,
      binary: descriptor.binary,
      category: descriptor.category,
      description: descriptor.description,
      installed,
      enabled: usable ? saved.enabled !== false : false,
      runtimeSupported: descriptor.runtimeSupported,
      ...(descriptor.authOptional ? { authOptional: true } : {}),
      ...(descriptor.loginSupported === false ? { loginSupported: false } : {}),
      ...(descriptor.adapterProviderId ? { adapterProviderId: descriptor.adapterProviderId } : {}),
      models,
      ...(version ? { version } : {}),
      ...(latestVersion ? { latestVersion } : {}),
      ...(latestVersion !== undefined ? { updateAvailable } : {}),
      loggedIn: auth.loggedIn,
      authSummary: auth.authSummary,
      installCommand: descriptor.installCommand,
      ...(descriptor.updateCommand ? { updateCommand: descriptor.updateCommand } : {}),
      ...(descriptor.uninstallCommand ? { uninstallCommand: descriptor.uninstallCommand } : {}),
      loginCommand: descriptor.loginCommand,
      docsUrl: descriptor.docsUrl,
      managedInstallSupported: descriptor.managedInstallSupported,
      ...(descriptor.supportsPromptCache ? { supportsPromptCache: true } : {}),
      ...(descriptor.supportsCompactWindow ? { supportsCompactWindow: true } : {}),
      envVars: this.#envViewsFor(descriptor.id),
      advanced: saved.advanced,
    };
  }

  #startSnapshotProbe(checkUpdates: boolean): Promise<readonly LoomCliProviderStatus[]> {
    if (!checkUpdates && this.#inFlightProbe) {
      return this.#inFlightProbe;
    }
    const visibleDescriptors = CLI_DESCRIPTORS.filter(
      (descriptor) => !HIDDEN_CLI_PROVIDER_IDS.has(descriptor.id),
    );
    const probePromise = Promise.all(
      visibleDescriptors.map((descriptor) => this.#inspectDescriptor(descriptor, { checkUpdates })),
    ).then((providers) => {
      this.#snapshotCache = { fetchedAt: Date.now(), providers };
      return providers;
    });
    if (!checkUpdates) {
      const tracked = probePromise.finally(() => {
        if (this.#inFlightProbe === tracked) {
          this.#inFlightProbe = null;
        }
      });
      this.#inFlightProbe = tracked;
      return tracked;
    }
    return probePromise;
  }

  warmUp(): void {
    void this.listSnapshot({ checkUpdates: false }).catch(() => undefined);
  }

  /** Clear cached CLI model discovery snapshots so the next read re-probes immediately. */
  invalidateModelCaches(): void {
    this.#discoveredModelsCache.clear();
    this.#inFlightModelRefresh.clear();
    this.#snapshotCache = null;
    this.#inFlightProbe = null;
  }

  async listSnapshot(options?: {
    checkUpdates?: boolean;
    locale?: string | null;
  }): Promise<LoomCliCatalogSnapshot> {
    await this.#ensureLoaded();
    const checkUpdates = options?.checkUpdates === true;
    let providers: readonly LoomCliProviderStatus[];
    if (checkUpdates) {
      this.#discoveredModelsCache.clear();
      providers = await this.#startSnapshotProbe(true);
    } else if (this.#snapshotCache) {
      const age = Date.now() - this.#snapshotCache.fetchedAt;
      providers = this.#snapshotCache.providers;
      if (age >= SNAPSHOT_CACHE_TTL_MS && age < SNAPSHOT_STALE_TTL_MS) {
        void this.#startSnapshotProbe(false).catch(() => undefined);
      } else if (age >= SNAPSHOT_STALE_TTL_MS) {
        providers = await this.#startSnapshotProbe(false);
      }
    } else {
      providers = await this.#startSnapshotProbe(false);
    }
    const activeJobs = [...this.#jobs.values()]
      .filter((entry) => entry.record.status === "running")
      .map((entry) => entry.record);
    return localizeCliCatalogSnapshot(
      {
        managementEnabled: this.#managementEnabled,
        providers,
        activeJobs,
        disabledCredentialIds: [...(this.#config.disabledCredentialIds ?? [])],
      },
      options?.locale,
    );
  }

  async getDisabledCredentialIds(): Promise<ReadonlySet<string>> {
    await this.#ensureLoaded();
    return new Set(this.#config.disabledCredentialIds ?? []);
  }

  async setCredentialEnabled(
    credentialId: string,
    enabled: boolean,
  ): Promise<{
    credentialId: string;
    enabled: boolean;
    disabledCredentialIds: readonly string[];
  }> {
    const cleanId = credentialId.trim();
    if (!cleanId) {
      throw new Error("Invalid credentialId");
    }
    await this.#ensureLoaded();
    let nextDisabled: string[] = [];
    await this.#withLock(async () => {
      const current = new Set(this.#config.disabledCredentialIds ?? []);
      if (enabled) {
        current.delete(cleanId);
      } else {
        current.add(cleanId);
      }
      nextDisabled = [...current];
      this.#config = {
        ...this.#config,
        disabledCredentialIds: nextDisabled,
      };
      await writeFileAtomically(this.#configFilePath, `${JSON.stringify(this.#config, null, 2)}\n`);
      const st = await stat(this.#configFilePath).catch(() => null);
      this.#loadedMtimeMs = st?.mtimeMs ?? null;
    });
    return {
      credentialId: cleanId,
      enabled,
      disabledCredentialIds: nextDisabled,
    };
  }

  async listActiveChatProviders(locale?: string | null): Promise<readonly LoomCliProviderStatus[]> {
    const snapshot = await this.listSnapshot({ checkUpdates: false, locale });
    return snapshot.providers.filter(
      (provider) =>
        isCliUsable(provider.installed, provider.loggedIn, provider.authOptional) &&
        provider.enabled &&
        provider.runtimeSupported &&
        Boolean(provider.adapterProviderId) &&
        provider.models.length > 0,
    );
  }

  async saveConfig(
    providerId: LoomCliProviderId,
    input: LoomCliConfigSaveInput,
    locale?: string | null,
  ): Promise<LoomCliProviderStatus> {
    if (!isLoomCliProviderId(providerId)) {
      throw new Error(`Unsupported CLI provider: ${providerId}`);
    }
    await this.#ensureLoaded();
    const descriptor = CLI_DESCRIPTORS.find((item) => item.id === providerId)!;
    if (input.enabled === true) {
      const currentStatus =
        this.#snapshotCache?.providers.find((item) => item.id === providerId) ??
        (await this.#inspectDescriptor(descriptor, { checkUpdates: false }));
      if (!isCliUsable(currentStatus.installed, currentStatus.loggedIn, descriptor.authOptional)) {
        throw new Error(
          pickLoomText(
            locale,
            "请先完成本机安装和登录后再启用该 CLI",
            "Please install and sign in to this CLI locally before enabling it",
          ),
        );
      }
    }

    await this.#withLock(async () => {
      const current = this.#getProviderConfig(providerId);
      let nextEnvVars = [...current.envVars];
      let nextAdvanced: LoomCliAdvancedSettings = { ...current.advanced };

      if (input.envVars !== undefined) {
        const previousByKey = new Map(current.envVars.map((item) => [item.key, item]));
        const seen = new Set<string>();
        const rebuilt: StoredCliEnvRecord[] = [];
        for (const item of input.envVars) {
          const key = item.key.trim().toUpperCase();
          if (!VALID_ENV_KEY_RE.test(key)) {
            throw new Error(
              pickLoomText(
                locale,
                `环境变量名无效：${item.key}`,
                `Invalid environment variable name: ${item.key}`,
              ),
            );
          }
          if (BLOCKED_ENV_KEYS.has(key)) {
            throw new Error(
              pickLoomText(
                locale,
                `出于安全限制，不允许覆写系统环境变量 ${key}`,
                `Overriding system environment variable ${key} is not allowed for security reasons`,
              ),
            );
          }
          if (seen.has(key)) {
            throw new Error(
              pickLoomText(
                locale,
                `重复的环境变量名：${key}`,
                `Duplicate environment variable name: ${key}`,
              ),
            );
          }
          seen.add(key);

          const prev = previousByKey.get(key);
          const sensitive =
            item.sensitive === true || Boolean(prev?.sensitive) || SENSITIVE_KEY_RE.test(key);

          if (item.value === null) {
            if (!prev) {
              throw new Error(
                pickLoomText(
                  locale,
                  `新增环境变量 ${key} 需要提供初始值`,
                  `New environment variable ${key} requires an initial value`,
                ),
              );
            }
            rebuilt.push(prev);
            continue;
          }

          if (sensitive) {
            if (!this.#cipher.canPersist()) {
              throw new Error(
                pickLoomText(
                  locale,
                  "当前环境未启用加密持久化能力",
                  "Encrypted secret persistence is not enabled in this environment",
                ),
              );
            }
            const trimmed = item.value;
            if (!trimmed.trim()) {
              throw new Error(
                pickLoomText(
                  locale,
                  `敏感变量 ${key} 不能为空`,
                  `Sensitive variable ${key} cannot be empty`,
                ),
              );
            }
            rebuilt.push({
              key,
              sensitive: true,
              encryptedValue: this.#cipher.encrypt(trimmed).toString("base64"),
            });
          } else {
            rebuilt.push({
              key,
              sensitive: false,
              plainValue: item.value,
            });
          }
        }
        nextEnvVars = rebuilt;
      }

      if (input.advanced !== undefined) {
        if (input.advanced.promptCacheTtl !== undefined) {
          if (!VALID_PROMPT_CACHE_TTLS.has(input.advanced.promptCacheTtl)) {
            throw new Error(
              pickLoomText(
                locale,
                "无效的 Prompt Cache TTL 选项",
                "Invalid Prompt Cache TTL option",
              ),
            );
          }
          nextAdvanced = {
            ...nextAdvanced,
            promptCacheTtl: input.advanced.promptCacheTtl,
          };
        }
        if (input.advanced.compactWindowTokens !== undefined) {
          const rawTokens = input.advanced.compactWindowTokens;
          if (rawTokens === null) {
            nextAdvanced = { ...nextAdvanced, compactWindowTokens: null };
          } else if (
            typeof rawTokens !== "number" ||
            !Number.isInteger(rawTokens) ||
            rawTokens < MIN_COMPACT_TOKENS ||
            rawTokens > MAX_COMPACT_TOKENS
          ) {
            throw new Error(
              pickLoomText(
                locale,
                `上下文压缩阈值需为 ${MIN_COMPACT_TOKENS} 到 ${MAX_COMPACT_TOKENS} 之间的整数`,
                `Context compaction threshold must be an integer between ${MIN_COMPACT_TOKENS} and ${MAX_COMPACT_TOKENS}`,
              ),
            );
          } else {
            nextAdvanced = { ...nextAdvanced, compactWindowTokens: rawTokens };
          }
        }
      }

      this.#config = {
        ...this.#config,
        version: 1,
        providers: {
          ...this.#config.providers,
          [providerId]: {
            enabled: typeof input.enabled === "boolean" ? input.enabled : current.enabled,
            envVars: nextEnvVars,
            advanced: nextAdvanced,
          },
        },
      };
      await writeFileAtomically(this.#configFilePath, `${JSON.stringify(this.#config, null, 2)}\n`);
      const st = await stat(this.#configFilePath).catch(() => null);
      this.#loadedMtimeMs = st?.mtimeMs ?? null;
    });

    const toggleOnly =
      input.envVars === undefined &&
      input.advanced === undefined &&
      typeof input.enabled === "boolean";
    const cachedEntry = this.#snapshotCache?.providers.find((item) => item.id === providerId);
    if (toggleOnly && cachedEntry && this.#snapshotCache) {
      const updatedEntry: LoomCliProviderStatus = { ...cachedEntry, enabled: input.enabled! };
      this.#snapshotCache = {
        fetchedAt: this.#snapshotCache.fetchedAt,
        providers: this.#snapshotCache.providers.map((item) =>
          item.id === providerId ? updatedEntry : item,
        ),
      };
      return localizeCliProviderStatus(updatedEntry, locale);
    }

    const inspected = await this.#inspectDescriptor(descriptor, { checkUpdates: false });
    if (this.#snapshotCache) {
      this.#snapshotCache = {
        fetchedAt: Date.now(),
        providers: this.#snapshotCache.providers.map((item) =>
          item.id === providerId ? inspected : item,
        ),
      };
    }
    return localizeCliProviderStatus(inspected, locale);
  }

  async startAction(
    providerId: LoomCliProviderId,
    action: LoomCliActionKind,
    locale?: string | null,
  ): Promise<LoomCliJobRecord> {
    if (!this.#managementEnabled) {
      throw new Error(
        pickLoomText(
          locale,
          "当前部署已关闭应用内 CLI 管理（DESIGNPOD_CLI_MANAGEMENT_ENABLED=0）",
          "In-app CLI management is disabled in this deployment (DESIGNPOD_CLI_MANAGEMENT_ENABLED=0)",
        ),
      );
    }
    if (!isLoomCliProviderId(providerId)) {
      throw new Error(`Unsupported CLI provider: ${providerId}`);
    }
    const descriptor = CLI_DESCRIPTORS.find((item) => item.id === providerId)!;
    if ((action === "install" || action === "update") && !descriptor.managedInstallSupported) {
      throw new Error(
        pickLoomText(
          locale,
          `${descriptor.name} 随桌面端分发，不支持应用内一键下载安装`,
          `${descriptor.name} is bundled with the desktop app and does not support one-click in-app install`,
        ),
      );
    }
    if (action === "uninstall" && !descriptor.npmPackage) {
      throw new Error(
        pickLoomText(
          locale,
          `${descriptor.name} 不支持通过 npm 自动卸载`,
          `${descriptor.name} does not support automatic uninstall via npm`,
        ),
      );
    }

    for (const entry of this.#jobs.values()) {
      if (entry.record.providerId === providerId && entry.record.status === "running") {
        throw new Error(
          pickLoomText(
            locale,
            `${descriptor.name} 已有正在进行的任务，请等待完成或先取消`,
            `${descriptor.name} already has a running job. Please wait for it to finish or cancel it first`,
          ),
        );
      }
    }

    await this.#ensureLoaded();
    const home = this.#deps.homedir();
    const baseEnv = augmentedEnv(this.#deps.env, home);
    const providerEnv = this.resolveEnvForProvider(providerId);
    const mergedEnv = action === "login" ? { ...baseEnv, ...providerEnv } : baseEnv;

    let command: string;
    let args: readonly string[];
    let commandLabel: string;
    if (action === "install" || action === "update") {
      if (descriptor.npmPackage) {
        command = "npm";
        args = ["install", "-g", `${descriptor.npmPackage}@latest`];
      } else if (descriptor.installScript) {
        command = "/bin/bash";
        args = ["-lc", descriptor.installScript];
      } else {
        throw new Error(
          pickLoomText(
            locale,
            `${descriptor.name} 暂不支持应用内自动安装`,
            `${descriptor.name} does not currently support automatic in-app installation`,
          ),
        );
      }
      commandLabel = pickLoomText(
        locale,
        descriptor.installCommand,
        descriptor.installCommandEn ?? descriptor.installCommand,
      );
    } else if (action === "uninstall") {
      command = "npm";
      args = ["uninstall", "-g", descriptor.npmPackage!];
      commandLabel = descriptor.uninstallCommand ?? `npm uninstall -g ${descriptor.npmPackage!}`;
    } else {
      if (descriptor.loginSupported === false || descriptor.loginArgs.length === 0) {
        throw new Error(
          pickLoomText(
            locale,
            `${descriptor.name} 不支持非交互一键登录，请配置 API Key 环境变量或在终端完成初始化`,
            `${descriptor.name} does not support non-interactive login. Please set an API Key environment variable or initialize it in a terminal`,
          ),
        );
      }
      command = descriptor.binary;
      args = descriptor.loginArgs;
      commandLabel = pickLoomText(
        locale,
        descriptor.loginCommand,
        descriptor.loginCommandEn ?? descriptor.loginCommand,
      );
    }

    const jobId = `clijob_${randomUUID().slice(0, 12)}`;
    const startedAt = new Date().toISOString();
    const state: InternalJobState = {
      record: {
        jobId,
        providerId,
        action,
        status: "running",
        commandLabel,
        logs: [],
        startedAt,
      },
    };
    this.#jobs.set(jobId, state);
    this.#snapshotCache = null;

    const appendLines = (chunk: string) => {
      const cleaned = stripAnsi(chunk);
      const lines = cleaned
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter((line) => line.trim().length > 0);
      if (lines.length === 0) return;

      let verificationUrl = state.record.verificationUrl;
      let deviceCode = state.record.deviceCode;
      let awaitingInput = state.record.awaitingInput;
      let inputPrompt = state.record.inputPrompt;
      if (action === "login") {
        for (const line of lines) {
          const found = extractAuthArtifacts(line);
          if (!verificationUrl && found.verificationUrl) {
            verificationUrl = found.verificationUrl;
          }
          if (!deviceCode && found.deviceCode) {
            deviceCode = found.deviceCode;
          }
          if (found.awaitingInput) {
            awaitingInput = true;
            inputPrompt = found.inputPrompt;
          }
        }
      }
      const nextLogs = [...state.record.logs, ...lines].slice(-MAX_JOB_LOG_LINES);
      state.record = {
        ...state.record,
        logs: nextLogs,
        ...(verificationUrl ? { verificationUrl } : {}),
        ...(deviceCode ? { deviceCode } : {}),
        ...(awaitingInput ? { awaitingInput: true } : {}),
        ...(inputPrompt ? { inputPrompt } : {}),
      };
    };

    try {
      const child = this.#deps.spawnImpl(command, args, {
        env: mergedEnv,
        shell: false,
      });
      state.process = child;

      child.stdout?.on("data", (chunk: Buffer | string) => appendLines(String(chunk)));
      child.stderr?.on("data", (chunk: Buffer | string) => appendLines(String(chunk)));
      child.on("error", (err) => {
        if (state.record.status !== "running") return;
        state.record = {
          ...state.record,
          status: "failed",
          error: err.message,
          finishedAt: new Date().toISOString(),
        };
        state.process = undefined;
      });
      child.on("close", (code, signal) => {
        this.#snapshotCache = null;
        if (action === "login" && code === 0) {
          this.#discoveredModelsCache.delete(providerId);
        }
        state.process = undefined;
        if (state.record.status !== "running") return;
        const ok = code === 0;
        state.record = {
          ...state.record,
          awaitingInput: false,
          inputPrompt: undefined,
          status: ok ? "succeeded" : "failed",
          ...(ok
            ? {}
            : {
                error: signal
                  ? pickLoomText(
                      locale,
                      `进程已退出（信号 ${signal}）`,
                      `Process exited (signal ${signal})`,
                    )
                  : pickLoomText(
                      locale,
                      `命令退出码 ${code ?? "unknown"}`,
                      `Command exited with code ${code ?? "unknown"}`,
                    ),
              }),
          finishedAt: new Date().toISOString(),
        };
      });
    } catch (error) {
      state.record = {
        ...state.record,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date().toISOString(),
      };
      state.process = undefined;
    }

    return state.record;
  }

  getJob(jobId: string): LoomCliJobRecord | null {
    return this.#jobs.get(jobId)?.record ?? null;
  }

  submitJobInput(jobId: string, rawInput: string, locale?: string | null): LoomCliJobRecord | null {
    const state = this.#jobs.get(jobId);
    if (!state) return null;
    if (state.record.status !== "running") {
      throw new Error(
        pickLoomText(
          locale,
          "当前登录任务已结束，请重新点击登录",
          "This sign-in task is no longer running. Please start sign-in again",
        ),
      );
    }
    const stdin = state.process?.stdin;
    if (!stdin) {
      throw new Error(
        pickLoomText(
          locale,
          "当前任务不支持交互式输入",
          "This task does not accept interactive input",
        ),
      );
    }
    const sanitized = rawInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    if (!sanitized) {
      throw new Error(
        pickLoomText(
          locale,
          "请粘贴浏览器页面显示的授权码或完整回调链接",
          "Please paste the authorization code or full callback URL from your browser",
        ),
      );
    }
    if (stdin.destroyed === true || stdin.writable === false) {
      throw new Error(
        pickLoomText(
          locale,
          "登录进程已关闭输入通道，请重新发起登录",
          "Sign-in input stream is closed, please restart sign-in",
        ),
      );
    }
    if (
      typeof stdin.on === "function" &&
      typeof stdin.listenerCount === "function" &&
      stdin.listenerCount("error") === 0
    ) {
      stdin.on("error", () => undefined);
    }
    stdin.write(`${sanitized}\n`);
    const note = pickLoomText(
      locale,
      "已提交授权码，正在完成身份验证…",
      "Authorization code submitted, completing sign-in…",
    );
    state.record = {
      ...state.record,
      awaitingInput: false,
      inputPrompt: undefined,
      logs: [...state.record.logs, note].slice(-MAX_JOB_LOG_LINES),
    };
    return state.record;
  }

  cancelJob(jobId: string): LoomCliJobRecord | null {
    const state = this.#jobs.get(jobId);
    if (!state) return null;
    if (state.record.status === "running") {
      try {
        state.process?.kill("SIGTERM");
      } catch {
        // Ignore already-exited child error.
      }
      state.process = undefined;
      state.record = {
        ...state.record,
        status: "cancelled",
        finishedAt: new Date().toISOString(),
      };
    }
    return state.record;
  }

  dispose(): void {
    for (const state of this.#jobs.values()) {
      if (state.record.status === "running") {
        try {
          state.process?.kill("SIGTERM");
        } catch {
          // Ignore shutdown cleanup error.
        }
        state.process = undefined;
        state.record = {
          ...state.record,
          status: "cancelled",
          finishedAt: new Date().toISOString(),
        };
      }
    }
  }
}
