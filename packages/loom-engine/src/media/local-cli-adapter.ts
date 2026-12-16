import type { ChildProcess } from "node:child_process";
import { execFile, spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LoomMediaCliProviderId, LoomMediaCliStatus } from "@designpod/canvas-contracts/ipc";
import {
  readCliConfigMtimeMs,
  readDisabledCliProvidersFromDisk,
} from "../workspace-settings-reader.js";
import type {
  LoomMediaCliAdapter,
  LoomMediaCliProbeResult,
  LoomMediaCliRenderInput,
  LoomMediaCliRenderResult,
  LoomMediaCliVideoRenderInput,
} from "./cli-adapter.js";
import type { ExtraMediaCliProviderId } from "./media-cli-drivers.js";
import {
  EXTRA_MEDIA_CLI_PROVIDER_IDS,
  probeExtraMediaCli,
  runExtraMediaCliImage,
  runExtraMediaCliVideo,
} from "./media-cli-drivers.js";

const execFileAsync = promisify(execFile);
const PROBE_CACHE_TTL_MS = 60_000;
const DEFAULT_CODEX_TIMEOUT_MS = 300_000;
const DEFAULT_GROK_IMAGE_TIMEOUT_MS = 300_000;
const DEFAULT_GROK_VIDEO_TIMEOUT_MS = 600_000;

export interface LocalCliMediaAdapterDeps {
  readonly execFileImpl: (
    file: string,
    args: readonly string[],
    opts: { env: NodeJS.ProcessEnv; timeout: number; cwd?: string },
  ) => Promise<{ stdout: string; stderr: string }>;
  readonly spawnImpl: (
    command: string,
    args: readonly string[],
    opts: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      shell: false;
      stdio: ["pipe", "pipe", "pipe"];
    },
  ) => ChildProcess;
  readonly fetchImpl?: typeof fetch;
  readonly env: NodeJS.ProcessEnv;
  readonly homedir: () => string;
}

export interface LocalCliMediaAdapterOptions {
  readonly dataDir?: string;
  readonly resolveProviderEnv?: (
    providerId: LoomMediaCliProviderId,
  ) => Promise<Record<string, string>> | Record<string, string>;
  readonly deps?: Partial<LocalCliMediaAdapterDeps>;
}

interface CodexAdapterState {
  readonly rejectedModels: Set<string>;
  cachedWorkingModel: string | null;
}

interface GrokAdapterState {
  readonly rejectedModels: Set<string>;
}

const DEFAULT_GROK_FAST_MODEL = "grok-4.7-build-fast";

function augmentedEnv(baseEnv: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const extraPaths = [
    path.join(home, ".local", "bin"),
    path.join(home, ".dreamina_cli"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const current = (baseEnv.PATH ?? "").split(path.delimiter).filter(Boolean);
  const merged = [...new Set([...extraPaths, ...current])].join(path.delimiter);
  return { ...baseEnv, PATH: merged };
}

function resolveCodexHome(env: NodeJS.ProcessEnv, home: string): string {
  return env.CODEX_HOME?.trim() || path.join(home, ".codex");
}

function resolveCodexBin(env: NodeJS.ProcessEnv): string {
  return env.CODEX_BIN?.trim() || "codex";
}

function isGrokCliDisabled(env: NodeJS.ProcessEnv): boolean {
  const raw = env.DESIGNPOD_GROK_CLI_ENABLED?.trim().toLowerCase();
  return raw === "0" || raw === "false";
}

function resolveGrokHome(env: NodeJS.ProcessEnv, home: string): string {
  return env.GROK_HOME?.trim() || path.join(home, ".grok");
}

function resolveGrokBin(env: NodeJS.ProcessEnv): string {
  return env.GROK_BIN?.trim() || "grok";
}

function sniffImageExt(bytes: Buffer): string {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return ".png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return ".jpg";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return ".webp";
  }
  return ".png";
}

function sniffVideoExt(bytes: Buffer): string {
  if (bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp") {
    return bytes.toString("ascii", 8, 12) === "qt  " ? ".mov" : ".mp4";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return ".webm";
  }
  return ".mp4";
}

function truncateText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
}

async function readJsonObject(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    await access(filePath);
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function hasCodexCredentials(env: NodeJS.ProcessEnv, home: string): Promise<boolean> {
  if (env.OPENAI_API_KEY?.trim()) return true;
  const parsed = await readJsonObject(path.join(resolveCodexHome(env, home), "auth.json"));
  if (!parsed) return false;
  return Boolean(
    parsed.OPENAI_API_KEY ||
      parsed.tokens ||
      parsed.access_token ||
      parsed.refresh_token ||
      Object.keys(parsed).length > 0,
  );
}

async function hasGrokCredentials(env: NodeJS.ProcessEnv, home: string): Promise<boolean> {
  if (env.XAI_API_KEY?.trim() || env.GROK_API_KEY?.trim()) return true;
  const grokHome = resolveGrokHome(env, home);
  const authCandidates = [
    path.join(grokHome, "auth.json"),
    path.join(home, ".config", "grok", "auth.json"),
    path.join(home, ".config", "grok-cli", "auth.json"),
  ];
  for (const candidate of authCandidates) {
    const parsed = await readJsonObject(candidate);
    if (parsed && Object.keys(parsed).length > 0) {
      return true;
    }
  }
  const settings = await readJsonObject(path.join(grokHome, "user-settings.json"));
  if (settings) {
    return Boolean(
      settings.apiKey || settings.token || settings.access_token || settings.xaiApiKey,
    );
  }
  return false;
}

async function probeCodexCli(
  env: NodeJS.ProcessEnv,
  deps: LocalCliMediaAdapterDeps,
): Promise<LoomMediaCliStatus> {
  const bin = resolveCodexBin(env);
  let version: string | undefined;
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["--version"], {
      env,
      timeout: 5_000,
    });
    const line = `${stdout}\n${stderr}`
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find(Boolean);
    version = line || undefined;
  } catch {
    return {
      available: false,
      message: "未在本机 PATH 中检测到 codex CLI，请先安装并登录 Codex。",
    };
  }

  const loggedIn = await hasCodexCredentials(env, deps.homedir());
  if (!loggedIn) {
    return {
      available: false,
      version,
      message:
        "已检测到 Codex CLI，但尚未登录（缺少 ~/.codex/auth.json），请先在终端运行 codex login。",
    };
  }

  return {
    available: true,
    version,
    message: "Codex CLI 已就绪（本机订阅免密钥生图与透明抠图）",
  };
}

async function probeGrokCli(
  env: NodeJS.ProcessEnv,
  deps: LocalCliMediaAdapterDeps,
): Promise<LoomMediaCliStatus> {
  if (isGrokCliDisabled(env)) {
    return {
      available: false,
      message: "当前工作区已通过环境变量禁用 Grok CLI（DESIGNPOD_GROK_CLI_ENABLED=0）。",
    };
  }

  const bin = resolveGrokBin(env);
  let version: string | undefined;
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["--version"], {
      env,
      timeout: 5_000,
    });
    const line = `${stdout}\n${stderr}`
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find(Boolean);
    version = line || undefined;
  } catch {
    return {
      available: false,
      message:
        "未在本机 PATH 中检测到 grok CLI，可安装并登录后免密钥生图与生视频，或改用 xAI Grok / 火山方舟 / OpenRouter API。",
    };
  }

  const loggedIn = await hasGrokCredentials(env, deps.homedir());
  if (!loggedIn) {
    return {
      available: false,
      version,
      message: "已检测到 Grok CLI，但尚未登录（缺少本地凭证或 XAI_API_KEY），请先在终端完成登录。",
    };
  }

  return {
    available: true,
    version,
    message: "Grok CLI 已就绪（本机订阅免密钥生图与文生/图生视频）",
  };
}

function buildCodexImagePrompt(input: LoomMediaCliRenderInput): string {
  const prompt = input.prompt.trim() || "A crisp, high-craft studio photograph.";
  const aspectLine = input.aspect ? `Aspect ratio: ${input.aspect}.` : "";
  const resolutionLine = input.resolution ? `Target quality/resolution: ${input.resolution}.` : "";
  const hasRefs = Boolean(input.referencePaths && input.referencePaths.length > 0);

  if (input.operation === "cutout") {
    return [
      "$imagegen",
      "Use the built-in Codex image generation tool directly. Do not fall back to shell scripts or external APIs.",
      "Edit the attached source image into a clean foreground cutout: keep only the primary subject and remove the entire background.",
      "Output a PNG with genuine transparent alpha background (alpha = 0). No white background, no checkerboard, no shadows or halos.",
      "Preserve natural edges, hair, and fine details without altering the subject or framing.",
      prompt,
      aspectLine,
      "Produce exactly one final transparent PNG and keep it in the default Codex generated_images directory.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    "$imagegen",
    "Use the built-in Codex image generation tool directly. Do not fall back to shell scripts or external APIs.",
    hasRefs
      ? "Edit or compose using ONLY the attached reference image(s) according to this request:"
      : "Generate an image from text alone without searching or opening local project files:",
    prompt,
    aspectLine,
    resolutionLine,
    "Generate exactly one final image and keep the output in the default Codex generated_images directory.",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildGrokImagePrompt(input: LoomMediaCliRenderInput): string {
  const prompt = input.prompt.trim() || "A crisp, high-craft studio photograph.";
  const aspectLine = input.aspect ? `Aspect ratio: ${input.aspect}.` : "";
  const resolutionLine = input.resolution ? `Target resolution: ${input.resolution}.` : "";
  const refPaths = (input.referencePaths ?? []).map((item) => item.trim()).filter(Boolean);
  const refsLine = refPaths.length > 0 ? `Reference image file(s):\n${refPaths.join("\n")}` : "";

  if (input.operation === "cutout") {
    return [
      "Use the built-in image_edit tool directly. Do not inspect unrelated files or retry in loops.",
      "Read the reference image first with read_file if needed, then call image_edit once to produce a clean foreground cutout with a true transparent alpha background.",
      prompt,
      aspectLine,
      resolutionLine,
      refsLine,
      "Produce exactly one final cutout image and finish immediately.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    refPaths.length > 0
      ? "Use read_file to inspect the reference image(s) (including any drawn annotations, boxes, arrows, or labels), then call image_edit ONCE with the absolute reference path(s) to produce the edited image and finish immediately. Do not search other directories or iterate in loops."
      : "Call image_gen ONCE to generate a single high-quality image matching the request below, and finish immediately.",
    prompt,
    aspectLine,
    resolutionLine,
    refsLine,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildGrokVideoPrompt(input: LoomMediaCliVideoRenderInput): string {
  const prompt = input.prompt.trim() || "Smooth cinematic motion scene with natural lighting.";
  const modeLine = input.videoMode ? `Video mode: ${input.videoMode}.` : "";
  const aspectLine = input.aspect ? `Aspect ratio: ${input.aspect}.` : "";
  const resolutionLine = input.resolution ? `Target resolution: ${input.resolution}.` : "";
  const lengthLine =
    typeof input.length === "number" && input.length > 0
      ? `Target duration: ${input.length} seconds.`
      : "";
  const refPaths = (input.referencePaths ?? []).map((item) => item.trim()).filter(Boolean);
  const refsLine =
    refPaths.length > 0 ? `Reference frame / media file(s):\n${refPaths.join("\n")}` : "";

  return [
    "Use the built-in video generation tool (reference_to_video / image_to_video) directly and finish immediately once one final video is produced.",
    prompt,
    modeLine,
    aspectLine,
    resolutionLine,
    lengthLine,
    refsLine,
  ]
    .filter(Boolean)
    .join("\n");
}

function extractCodexThreadId(stdout: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as { type?: unknown; thread_id?: unknown };
      if (
        parsed.type === "thread.started" &&
        typeof parsed.thread_id === "string" &&
        parsed.thread_id.trim()
      ) {
        return parsed.thread_id.trim();
      }
    } catch {
      // Ignore non-JSON lines emitted by CLI
    }
  }
  return null;
}

function extractCodexErrorMessage(stdout: string): string | null {
  const errors: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as {
        type?: unknown;
        message?: unknown;
        error?: { message?: unknown };
      };
      if (
        parsed.type === "turn.failed" &&
        typeof parsed.error?.message === "string" &&
        parsed.error.message.trim()
      ) {
        errors.push(parsed.error.message.trim());
      } else if (
        parsed.type === "error" &&
        typeof parsed.message === "string" &&
        parsed.message.trim()
      ) {
        errors.push(parsed.message.trim());
      }
    } catch {
      // Ignore non-JSON lines
    }
  }
  const latest = errors.at(-1);
  if (!latest) return null;
  try {
    const nested = JSON.parse(latest) as { error?: { message?: unknown }; message?: unknown };
    if (typeof nested.error?.message === "string" && nested.error.message.trim()) {
      return nested.error.message.trim();
    }
    if (typeof nested.message === "string" && nested.message.trim()) {
      return nested.message.trim();
    }
  } catch {
    // Plain string message
  }
  return latest;
}

async function readConfiguredCodexModel(codexHome: string): Promise<string | null> {
  try {
    const raw = await readFile(path.join(codexHome, "config.toml"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (trimmed.startsWith("[")) break;
      const match = /^model\s*=\s*["']([^"']+)["']/.exec(trimmed);
      if (match?.[1]?.trim()) return match[1].trim();
    }
  } catch {
    // Ignore missing/unreadable config.toml
  }
  return null;
}

function isModelNotFoundError(text: string): boolean {
  return /model_not_found|model_not_in_accessible_catalog|not supported when using Codex/i.test(
    text,
  );
}

async function resolveCodexCandidateModels(
  env: NodeJS.ProcessEnv,
  home: string,
  state: CodexAdapterState,
): Promise<Array<string | undefined>> {
  const override = env.DESIGNPOD_CODEX_IMAGEGEN_MODEL?.trim();
  if (override) return [override];

  const candidates: string[] = [];
  const push = (slug: string | null | undefined) => {
    const clean = slug?.trim();
    if (!clean || state.rejectedModels.has(clean) || candidates.includes(clean)) return;
    candidates.push(clean);
  };

  if (state.cachedWorkingModel) {
    push(state.cachedWorkingModel);
  }

  const codexHome = resolveCodexHome(env, home);
  const configured = await readConfiguredCodexModel(codexHome);
  const visibleSlugs: string[] = [];

  try {
    const raw = await readFile(path.join(codexHome, "models_cache.json"), "utf8");
    const parsed = JSON.parse(raw) as {
      models?: Array<{ slug?: unknown; visibility?: unknown; priority?: unknown }>;
    };
    const entries = Array.isArray(parsed.models) ? parsed.models : [];
    const visible = entries
      .filter(
        (item) => item.visibility === "list" && typeof item.slug === "string" && item.slug.trim(),
      )
      .sort((a, b) => {
        const pa = typeof a.priority === "number" ? a.priority : 999;
        const pb = typeof b.priority === "number" ? b.priority : 999;
        return pa - pb;
      });
    for (const item of visible) {
      if (typeof item.slug === "string" && item.slug.trim()) {
        visibleSlugs.push(item.slug.trim());
      }
    }
  } catch {
    // Ignore missing/unreadable models_cache.json
  }

  // Only prioritize config.toml's model ahead of cached account models when the
  // account catalog actually lists it (or no cache exists). Otherwise an
  // unsupported config model wastes a full CLI startup + failure round-trip on
  // every cold start.
  if (configured && (visibleSlugs.length === 0 || visibleSlugs.includes(configured))) {
    push(configured);
  }
  for (const slug of visibleSlugs) {
    push(slug);
  }
  if (configured) {
    push(configured);
  }

  return candidates.length > 0 ? candidates.slice(0, 5) : [undefined];
}

function summarizeCliOutput(stdout: string): string {
  const texts: string[] = [];
  let streamText = "";
  const flushStream = () => {
    if (streamText.trim()) texts.push(streamText.trim());
    streamText = "";
  };
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as {
        type?: unknown;
        data?: unknown;
        item?: { text?: unknown };
        text?: unknown;
        message?: unknown;
      };
      if (parsed.type === "text" && typeof parsed.data === "string") {
        streamText += parsed.data;
        continue;
      }
      if (
        parsed.type === "available_commands" ||
        parsed.type === "thought" ||
        parsed.type === "usage" ||
        parsed.type === "tool_call" ||
        parsed.type === "tool_call_update" ||
        parsed.type === "end"
      ) {
        flushStream();
        continue;
      }
      flushStream();
      const msg =
        (typeof parsed.item?.text === "string" && parsed.item.text.trim()) ||
        (typeof parsed.text === "string" && parsed.text.trim()) ||
        (typeof parsed.message === "string" && parsed.message.trim()) ||
        "";
      if (msg) texts.push(msg);
    } catch {
      flushStream();
      texts.push(trimmed);
    }
  }
  flushStream();
  return truncateText(texts.join("\n"), 480);
}

interface GrokStreamMediaHints {
  readonly paths: string[];
  readonly sessionId: string | null;
  readonly sessionCwd: string | null;
}

function parseGrokStreamMediaHints(
  stdout: string,
  filePattern: RegExp,
  excludedPaths: ReadonlySet<string>,
): GrokStreamMediaHints {
  const paths: string[] = [];
  let sessionId: string | null = null;
  let sessionCwd: string | null = null;

  const collectPath = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const candidate = raw.trim();
    if (!candidate || !filePattern.test(candidate)) return;
    if (excludedPaths.has(path.resolve(candidate))) return;
    if (!paths.includes(candidate)) paths.push(candidate);
  };

  const inspectJsonPayload = (text: string) => {
    try {
      const inner = JSON.parse(text) as {
        path?: unknown;
        file?: unknown;
        output_path?: unknown;
        files?: Array<{ path?: unknown }>;
      };
      collectPath(inner.path);
      collectPath(inner.file);
      collectPath(inner.output_path);
      if (Array.isArray(inner.files)) {
        for (const item of inner.files) collectPath(item?.path);
      }
    } catch {
      // Plain text tool output
    }
  };

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as {
        type?: unknown;
        status?: unknown;
        sessionId?: unknown;
        cwd?: unknown;
        content?: Array<{
          content?: { type?: unknown; text?: unknown };
          text?: unknown;
        }>;
      };
      if (parsed.type === "end") {
        if (typeof parsed.sessionId === "string" && parsed.sessionId.trim()) {
          sessionId = parsed.sessionId.trim();
        }
        if (typeof parsed.cwd === "string" && parsed.cwd.trim()) {
          sessionCwd = parsed.cwd.trim();
        }
      }
      if (parsed.type === "tool_call_update" && parsed.status === "completed") {
        if (Array.isArray(parsed.content)) {
          for (const entry of parsed.content) {
            const innerText =
              typeof entry?.content?.text === "string"
                ? entry.content.text
                : typeof entry?.text === "string"
                  ? entry.text
                  : "";
            if (innerText) inspectJsonPayload(innerText);
          }
        }
      }
    } catch {
      // Ignore non-JSON lines
    }
  }

  return { paths, sessionId, sessionCwd };
}

async function resolveGrokMediaOutputPath(
  workDir: string,
  stdout: string,
  filePattern: RegExp,
  preferPattern: RegExp | undefined,
  referencePaths: readonly string[] | undefined,
  env: NodeJS.ProcessEnv,
  home: string,
): Promise<string | null> {
  const excludedPaths = new Set(
    (referencePaths ?? [])
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => path.resolve(item)),
  );
  // 1. Prefer outputs written directly into workDir (preserves compatibility with custom scripts/tests).
  const direct = await findNewestMediaInDir(workDir, filePattern, preferPattern);
  if (direct && !excludedPaths.has(path.resolve(direct))) return direct;

  // 2. Check explicit file paths returned by Grok's built-in image_gen/image_edit/video tools in streaming-json.
  const hints = parseGrokStreamMediaHints(stdout, filePattern, excludedPaths);
  const existingPaths: string[] = [];
  for (const candidate of hints.paths) {
    try {
      const info = await stat(candidate);
      if (info.isFile() && info.size > 0) existingPaths.push(candidate);
    } catch {
      // Skip non-existent paths
    }
  }
  if (existingPaths.length > 0) {
    const preferred = preferPattern
      ? existingPaths.filter((item) => preferPattern.test(path.basename(item)))
      : [];
    const list = preferred.length > 0 ? preferred : existingPaths;
    return list.at(-1) ?? null;
  }

  // 3. Fallback: inspect the Grok session directory for this run if end event reported a sessionId.
  if (hints.sessionId) {
    const grokHome = resolveGrokHome(env, home);
    const cwdCandidates = [...new Set([hints.sessionCwd, workDir].filter(Boolean) as string[])];
    for (const cwdCandidate of cwdCandidates) {
      const sessionDir = path.join(
        grokHome,
        "sessions",
        encodeURIComponent(cwdCandidate),
        hints.sessionId,
      );
      const fromSession = await findNewestMediaInDir(sessionDir, filePattern, preferPattern);
      if (fromSession) return fromSession;
    }
  }

  return null;
}

async function findNewestMediaInDir(
  dirPath: string,
  filePattern: RegExp,
  preferPattern?: RegExp,
): Promise<string | null> {
  interface MediaFileCandidate {
    full: string;
    name: string;
    mtimeMs: number;
  }

  const collectFromDir = async (dir: string, depth: number): Promise<MediaFileCandidate[]> => {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return [];
    }
    const items = await Promise.all(
      entries.map(async (name) => {
        const full = path.join(dir, name);
        try {
          const info = await stat(full);
          if (info.isDirectory() && depth < 1) {
            return collectFromDir(full, depth + 1);
          }
          if (info.isFile() && filePattern.test(name)) {
            return [{ full, name, mtimeMs: info.mtimeMs }];
          }
        } catch {
          return [];
        }
        return [];
      }),
    );
    return items.flat();
  };

  const candidates = await collectFromDir(dirPath, 0);
  if (candidates.length === 0) return null;
  const preferred = preferPattern ? candidates.filter((item) => preferPattern.test(item.name)) : [];
  const list = preferred.length > 0 ? preferred : candidates;
  list.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
  return list[0]?.full ?? null;
}

async function runCodexImageGeneration(
  input: LoomMediaCliRenderInput,
  env: NodeJS.ProcessEnv,
  deps: LocalCliMediaAdapterDeps,
  state: CodexAdapterState,
): Promise<LoomMediaCliRenderResult> {
  const home = deps.homedir();
  const codexBin = resolveCodexBin(env);
  const generatedRoot = path.join(resolveCodexHome(env, home), "generated_images");
  await mkdir(generatedRoot, { recursive: true });

  const workDir = await mkdtemp(path.join(os.tmpdir(), "loom-codex-image-"));
  let threadDirToClean: string | null = null;

  try {
    const baseArgs: string[] = [
      "exec",
      "--json",
      "--skip-git-repo-check",
      "-c",
      "model_reasoning_effort=low",
      "-c",
      "mcp_servers={}",
      "--disable",
      "plugins",
      "--disable",
      "apps",
      "--disable",
      "browser_use",
      "--disable",
      "computer_use",
      "--sandbox",
      "workspace-write",
      "-c",
      "sandbox_workspace_write.network_access=true",
      "-C",
      workDir,
      "--add-dir",
      generatedRoot,
    ];
    for (const refPath of input.referencePaths ?? []) {
      if (refPath.trim()) {
        baseArgs.push("-i", refPath);
      }
    }

    const timeoutMs = (() => {
      const parsed = Number(env.DESIGNPOD_CODEX_IMAGEGEN_TIMEOUT_MS);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CODEX_TIMEOUT_MS;
    })();

    const promptText = buildCodexImagePrompt(input);
    const candidateModels = await resolveCodexCandidateModels(env, home, state);
    let stdout = "";
    let lastError: Error | null = null;

    for (const candidateModel of candidateModels) {
      const args = candidateModel ? [...baseArgs, "--model", candidateModel] : [...baseArgs];
      try {
        stdout = await new Promise<string>((resolvePromise, rejectPromise) => {
          const child = deps.spawnImpl(codexBin, args, {
            cwd: workDir,
            env,
            shell: false,
            stdio: ["pipe", "pipe", "pipe"],
          });
          const outChunks: Buffer[] = [];
          const errChunks: Buffer[] = [];
          const timer = setTimeout(() => {
            child.kill("SIGTERM");
            rejectPromise(
              new Error(`Codex CLI 生图超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`),
            );
          }, timeoutMs);

          child.stdout?.on("data", (chunk: Buffer | string) =>
            outChunks.push(
              Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(String(chunk)),
            ),
          );
          child.stderr?.on("data", (chunk: Buffer | string) =>
            errChunks.push(
              Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(String(chunk)),
            ),
          );
          child.on("error", (err) => {
            clearTimeout(timer);
            rejectPromise(err);
          });
          child.on("close", (code) => {
            clearTimeout(timer);
            const outText = Buffer.concat(outChunks).toString("utf8");
            const errText = Buffer.concat(errChunks).toString("utf8");
            if (code !== 0) {
              const jsonErr = extractCodexErrorMessage(outText);
              rejectPromise(
                new Error(
                  `Codex CLI 生图退出码 ${code}: ${truncateText(jsonErr || errText || outText, 600)}`,
                ),
              );
              return;
            }
            resolvePromise(outText);
          });
          child.stdin?.end(promptText);
        });
        if (candidateModel) {
          state.cachedWorkingModel = candidateModel;
        }
        lastError = null;
        break;
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        lastError = error;
        if (candidateModel && isModelNotFoundError(error.message)) {
          state.rejectedModels.add(candidateModel);
          continue;
        }
        throw error;
      }
    }

    if (lastError) {
      throw lastError;
    }

    const threadId = extractCodexThreadId(stdout);
    const imagePattern = /\.(?:png|jpe?g|webp)$/i;
    const preferCutout = input.operation === "cutout" ? /(?:transparent|cutout|alpha)/i : undefined;

    let imagePath: string | null = null;
    if (threadId) {
      threadDirToClean = path.join(generatedRoot, threadId);
      imagePath = await findNewestMediaInDir(threadDirToClean, imagePattern, preferCutout);
    }
    if (!imagePath) {
      imagePath = await findNewestMediaInDir(workDir, imagePattern, preferCutout);
    }
    if (!imagePath) {
      const summary = summarizeCliOutput(stdout);
      throw new Error(`Codex CLI 执行完成但未产出图片文件${summary ? `（输出：${summary}）` : ""}`);
    }

    const bytes = await readFile(imagePath);
    const suggestedExt = input.operation === "cutout" ? ".png" : sniffImageExt(bytes);
    const noteParts = [
      input.operation === "cutout" ? "codex/gpt-image-2 cutout" : "codex/gpt-image-2",
      input.aspect || "1:1",
      `${bytes.length} bytes`,
    ];
    return {
      bytes,
      suggestedExt,
      providerNote: noteParts.join(" · "),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    if (threadDirToClean) {
      await rm(threadDirToClean, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

function isGrokModelRejectedError(text: string): boolean {
  return /unknown\s+model|model.*not\s+found|invalid\s+model|unsupported\s+model|not\s+available/i.test(
    text,
  );
}

async function runGrokMediaGeneration(
  kind: "image" | "video",
  input: LoomMediaCliRenderInput | LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: LocalCliMediaAdapterDeps,
  grokState: GrokAdapterState,
): Promise<LoomMediaCliRenderResult> {
  if (isGrokCliDisabled(env)) {
    throw new Error(
      kind === "video"
        ? "当前工作区已禁用 Grok CLI，请改用火山方舟、xAI Grok API 或 OpenRouter 视频引擎。"
        : "当前工作区已禁用 Grok CLI，请改用 Codex CLI 或已配置密钥的生图模型。",
    );
  }

  const grokBin = resolveGrokBin(env);
  const workDir = await mkdtemp(
    path.join(os.tmpdir(), kind === "image" ? "loom-grok-image-" : "loom-grok-video-"),
  );
  const videoInput = kind === "video" ? (input as LoomMediaCliVideoRenderInput) : undefined;
  const imageInput = kind === "image" ? (input as LoomMediaCliRenderInput) : undefined;

  try {
    const promptText =
      kind === "video" ? buildGrokVideoPrompt(videoInput!) : buildGrokImagePrompt(imageInput!);
    const defaultTimeout =
      kind === "video" ? DEFAULT_GROK_VIDEO_TIMEOUT_MS : DEFAULT_GROK_IMAGE_TIMEOUT_MS;
    const timeoutMs = (() => {
      const parsed = Number(env.DESIGNPOD_GROK_MEDIA_TIMEOUT_MS);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultTimeout;
    })();

    videoInput?.onProgress?.("正在调用 Grok CLI 生成视频…");

    const hasRefs = Boolean(input.referencePaths?.some((item) => item.trim()));
    const grokTools =
      kind === "video"
        ? "read_file,image_gen,image_edit,image_to_video,reference_to_video"
        : hasRefs
          ? "read_file,image_edit"
          : "image_gen";
    const maxTurns = kind === "video" ? "6" : hasRefs ? "4" : "3";
    const reasoningEffort = env.DESIGNPOD_GROK_MEDIA_EFFORT?.trim() || "low";
    const preferredModel = env.DESIGNPOD_GROK_MEDIA_MODEL?.trim() || DEFAULT_GROK_FAST_MODEL;
    const modelCandidates: Array<string | undefined> =
      preferredModel && !grokState.rejectedModels.has(preferredModel)
        ? [preferredModel, undefined]
        : [undefined];

    let stdout = "";
    let lastError: Error | null = null;
    for (const candidateModel of modelCandidates) {
      const grokArgs = [
        ...(candidateModel ? ["-m", candidateModel] : []),
        "--reasoning-effort",
        reasoningEffort,
        "--tools",
        grokTools,
        "--max-turns",
        maxTurns,
        "--no-plan",
        "--no-subagents",
        "--disable-web-search",
        "--always-approve",
        "--output-format",
        "streaming-json",
        "-p",
        promptText,
      ];
      try {
        stdout = await new Promise<string>((resolvePromise, rejectPromise) => {
          const child = deps.spawnImpl(grokBin, grokArgs, {
            cwd: workDir,
            env,
            shell: false,
            stdio: ["pipe", "pipe", "pipe"],
          });
          const outChunks: Buffer[] = [];
          const errChunks: Buffer[] = [];
          const timer = setTimeout(() => {
            child.kill("SIGTERM");
            rejectPromise(
              new Error(
                `Grok CLI ${kind === "video" ? "视频" : "生图"}超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`,
              ),
            );
          }, timeoutMs);

          child.stdout?.on("data", (chunk: Buffer | string) =>
            outChunks.push(
              Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(String(chunk)),
            ),
          );
          child.stderr?.on("data", (chunk: Buffer | string) =>
            errChunks.push(
              Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(String(chunk)),
            ),
          );
          child.on("error", (err) => {
            clearTimeout(timer);
            rejectPromise(err);
          });
          child.on("close", (code) => {
            clearTimeout(timer);
            const outText = Buffer.concat(outChunks).toString("utf8");
            const errText = Buffer.concat(errChunks).toString("utf8");
            if (code !== 0) {
              rejectPromise(
                new Error(
                  `Grok CLI ${kind === "video" ? "视频生成" : "生图"}退出码 ${code}: ${truncateText(errText || outText, 600)}`,
                ),
              );
              return;
            }
            resolvePromise(outText);
          });
          child.stdin?.end();
        });
        lastError = null;
        break;
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        lastError = error;
        if (candidateModel && isGrokModelRejectedError(error.message)) {
          grokState.rejectedModels.add(candidateModel);
          continue;
        }
        throw error;
      }
    }
    if (lastError) {
      throw lastError;
    }

    videoInput?.onProgress?.("Grok CLI 生成完成，正在校验视频输出…");

    const filePattern = kind === "video" ? /\.(?:mp4|webm|mov)$/i : /\.(?:png|jpe?g|webp)$/i;
    const preferPattern =
      imageInput?.operation === "cutout" ? /(?:transparent|cutout|alpha)/i : undefined;
    const outputPath = await resolveGrokMediaOutputPath(
      workDir,
      stdout,
      filePattern,
      preferPattern,
      input.referencePaths,
      env,
      deps.homedir(),
    );
    if (!outputPath) {
      const summary = summarizeCliOutput(stdout);
      throw new Error(
        `Grok CLI 执行完成但未产出${kind === "video" ? "视频" : "图片"}文件${summary ? `（输出：${summary}）` : ""}`,
      );
    }

    const bytes = await readFile(outputPath);
    if (kind === "video") {
      const suggestedExt = sniffVideoExt(bytes);
      const noteParts = [
        "grok-cli/imagine-video",
        videoInput?.aspect || "16:9",
        videoInput?.length ? `${videoInput.length}s` : undefined,
        `${bytes.length} bytes`,
      ].filter(Boolean);
      return {
        bytes,
        suggestedExt,
        providerNote: noteParts.join(" · "),
      };
    }

    const suggestedExt = imageInput?.operation === "cutout" ? ".png" : sniffImageExt(bytes);
    const noteParts = [
      imageInput?.operation === "cutout" ? "grok-cli/imagine cutout" : "grok-cli/imagine",
      imageInput?.aspect || "1:1",
      imageInput?.resolution || undefined,
      `${bytes.length} bytes`,
    ].filter(Boolean);
    return {
      bytes,
      suggestedExt,
      providerNote: noteParts.join(" · "),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Local CLI media adapter backed by the user's installed Codex CLI and Grok CLI subscriptions.
 */
export function createLocalCliMediaAdapter(
  options: LocalCliMediaAdapterOptions = {},
): LoomMediaCliAdapter {
  const deps: LocalCliMediaAdapterDeps = {
    execFileImpl:
      options.deps?.execFileImpl ?? ((file, args, opts) => execFileAsync(file, [...args], opts)),
    spawnImpl:
      options.deps?.spawnImpl ?? ((command, args, opts) => spawn(command, [...args], opts)),
    ...(options.deps?.fetchImpl ? { fetchImpl: options.deps.fetchImpl } : {}),
    env: options.deps?.env ?? process.env,
    homedir: options.deps?.homedir ?? os.homedir,
  };

  const codexState: CodexAdapterState = {
    rejectedModels: new Set<string>(),
    cachedWorkingModel: null,
  };
  const grokState: GrokAdapterState = {
    rejectedModels: new Set<string>(),
  };

  let cached: {
    at: number;
    configMtimeMs: number | null;
    result: LoomMediaCliProbeResult;
  } | null = null;
  let inFlightProbe: Promise<LoomMediaCliProbeResult> | null = null;

  const isDisabledInSettings = (providerId: LoomMediaCliProviderId): boolean => {
    const disabled = readDisabledCliProvidersFromDisk(options.dataDir);
    if (providerId === "codex") return disabled.has("codex");
    if (providerId === "grok-cli") return disabled.has("grok") || disabled.has("grok-cli");
    return disabled.has(providerId);
  };

  const buildProviderEnv = async (
    providerId: LoomMediaCliProviderId,
  ): Promise<NodeJS.ProcessEnv> => {
    const extra = options.resolveProviderEnv ? await options.resolveProviderEnv(providerId) : {};
    return augmentedEnv({ ...deps.env, ...extra }, deps.homedir());
  };

  return {
    probe: async (force = false) => {
      const now = Date.now();
      const currentMtime = readCliConfigMtimeMs(options.dataDir);
      if (
        !force &&
        cached &&
        cached.configMtimeMs === currentMtime &&
        now - cached.at < PROBE_CACHE_TTL_MS
      ) {
        return cached.result;
      }
      if (!force && inFlightProbe) {
        return inFlightProbe;
      }
      const runProbe = (async () => {
        const [codexEnv, grokEnv, ...extraEnvs] = await Promise.all([
          buildProviderEnv("codex"),
          buildProviderEnv("grok-cli"),
          ...EXTRA_MEDIA_CLI_PROVIDER_IDS.map((id) => buildProviderEnv(id)),
        ]);
        const [rawCodex, rawGrok, ...extraStatuses] = await Promise.all([
          isDisabledInSettings("codex")
            ? Promise.resolve<LoomMediaCliStatus>({ available: false, message: "已在设置中停用" })
            : probeCodexCli(codexEnv, deps),
          isDisabledInSettings("grok-cli")
            ? Promise.resolve<LoomMediaCliStatus>({ available: false, message: "已在设置中停用" })
            : probeGrokCli(grokEnv, deps),
          ...EXTRA_MEDIA_CLI_PROVIDER_IDS.map((id, idx) =>
            isDisabledInSettings(id)
              ? Promise.resolve<LoomMediaCliStatus>({ available: false, message: "已在设置中停用" })
              : probeExtraMediaCli(id, extraEnvs[idx]!, deps),
          ),
        ]);
        const providers: Partial<Record<LoomMediaCliProviderId, LoomMediaCliStatus>> = {
          codex: rawCodex,
          "grok-cli": rawGrok,
        };
        EXTRA_MEDIA_CLI_PROVIDER_IDS.forEach((id, idx) => {
          providers[id] = extraStatuses[idx]!;
        });
        const result: LoomMediaCliProbeResult = { codex: rawCodex, grok: rawGrok, providers };
        cached = { at: Date.now(), configMtimeMs: currentMtime, result };
        return result;
      })();
      if (!force) {
        inFlightProbe = runProbe;
      }
      try {
        return await runProbe;
      } finally {
        if (inFlightProbe === runProbe) {
          inFlightProbe = null;
        }
      }
    },
    renderCodexImage: async (input) => {
      if (isDisabledInSettings("codex")) {
        throw new Error("Codex CLI 已在设置中停用，请重新启用或切换其他媒体引擎。");
      }
      return runCodexImageGeneration(input, await buildProviderEnv("codex"), deps, codexState);
    },
    renderGrokImage: async (input) => {
      if (isDisabledInSettings("grok-cli")) {
        throw new Error("Grok CLI 已在设置中停用，请重新启用或切换其他媒体引擎。");
      }
      return runGrokMediaGeneration(
        "image",
        input,
        await buildProviderEnv("grok-cli"),
        deps,
        grokState,
      );
    },
    renderGrokVideo: async (input) => {
      if (isDisabledInSettings("grok-cli")) {
        throw new Error("Grok CLI 已在设置中停用，请重新启用或切换其他媒体引擎。");
      }
      return runGrokMediaGeneration(
        "video",
        input,
        await buildProviderEnv("grok-cli"),
        deps,
        grokState,
      );
    },
    renderCliImage: async (providerId, input) => {
      if (providerId === "codex") {
        if (isDisabledInSettings("codex")) {
          throw new Error("Codex CLI 已在设置中停用，请重新启用或切换其他媒体引擎。");
        }
        return runCodexImageGeneration(input, await buildProviderEnv("codex"), deps, codexState);
      }
      if (providerId === "grok-cli") {
        if (isDisabledInSettings("grok-cli")) {
          throw new Error("Grok CLI 已在设置中停用，请重新启用或切换其他媒体引擎。");
        }
        return runGrokMediaGeneration(
          "image",
          input,
          await buildProviderEnv("grok-cli"),
          deps,
          grokState,
        );
      }
      if (isDisabledInSettings(providerId)) {
        throw new Error(`${providerId} 已在设置中停用，请重新启用或切换其他媒体引擎。`);
      }
      return runExtraMediaCliImage(
        providerId as ExtraMediaCliProviderId,
        input,
        await buildProviderEnv(providerId),
        deps,
      );
    },
    renderCliVideo: async (providerId, input) => {
      if (providerId === "codex") {
        throw new Error("Codex CLI 暂不支持视频生成。");
      }
      if (providerId === "grok-cli") {
        if (isDisabledInSettings("grok-cli")) {
          throw new Error("Grok CLI 已在设置中停用，请重新启用或切换其他媒体引擎。");
        }
        return runGrokMediaGeneration(
          "video",
          input,
          await buildProviderEnv("grok-cli"),
          deps,
          grokState,
        );
      }
      if (isDisabledInSettings(providerId)) {
        throw new Error(`${providerId} 已在设置中停用，请重新启用或切换其他媒体引擎。`);
      }
      return runExtraMediaCliVideo(
        providerId as ExtraMediaCliProviderId,
        input,
        await buildProviderEnv(providerId),
        deps,
      );
    },
  };
}
