import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LoomMediaCliProviderId, LoomMediaCliStatus } from "@designpod/canvas-contracts/ipc";
import type {
  LoomMediaCliRenderInput,
  LoomMediaCliRenderResult,
  LoomMediaCliVideoRenderInput,
} from "./cli-adapter.js";
import { resolveImageDimensions } from "./models.js";

export type ExtraMediaCliProviderId = Exclude<LoomMediaCliProviderId, "codex" | "grok-cli">;

export const EXTRA_MEDIA_CLI_PROVIDER_IDS: readonly ExtraMediaCliProviderId[] = [
  "dreamina-cli",
  "kling-cli",
  "pixverse-cli",
  "minimax-cli",
  "ark-cli",
];

export interface MediaCliExecDeps {
  readonly execFileImpl: (
    file: string,
    args: readonly string[],
    opts: { env: NodeJS.ProcessEnv; timeout: number; cwd?: string },
  ) => Promise<{ stdout: string; stderr: string }>;
  readonly fetchImpl?: typeof fetch;
  readonly homedir: () => string;
}

const IMAGE_TIMEOUT_MS = 300_000;
const VIDEO_TIMEOUT_MS = 600_000;
const PROBE_TIMEOUT_MS = 6_000;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov)$/i;

function firstNonEmptyLine(text: string): string | undefined {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) || undefined
  );
}

function truncateText(text: string, maxLen = 280): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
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

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to extracting embedded JSON object.
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed: unknown = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function extractFirstUrl(obj: unknown, preferredKeys: readonly string[]): string | null {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = extractFirstUrl(item, preferredKeys);
      if (found) return found;
    }
    return null;
  }
  const record = obj as Record<string, unknown>;
  for (const key of preferredKeys) {
    const val = record[key];
    if (typeof val === "string" && /^https?:\/\//i.test(val.trim())) {
      return val.trim();
    }
  }
  for (const val of Object.values(record)) {
    if (val && typeof val === "object") {
      const found = extractFirstUrl(val, preferredKeys);
      if (found) return found;
    }
  }
  return null;
}

function extractUrlFromText(text: string): string | null {
  const match = /https?:\/\/[^\s"'<>]+/i.exec(text);
  return match?.[0] ?? null;
}

async function downloadRemoteBytes(url: string, deps: MediaCliExecDeps): Promise<Buffer> {
  const fetchFn = deps.fetchImpl ?? fetch;
  const res = await fetchFn(url);
  if (!res.ok) {
    throw new Error(`下载 CLI 生成结果失败（HTTP ${res.status}）`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

async function findNewestFile(dir: string, pattern: RegExp): Promise<string | null> {
  let newest: { filePath: string; mtimeMs: number } | null = null;
  const walk = async (current: string, depth: number): Promise<void> => {
    if (depth > 3) return;
    let entries: string[];
    try {
      entries = await readdir(current);
    } catch {
      return;
    }
    for (const name of entries) {
      const full = path.join(current, name);
      let info: Awaited<ReturnType<typeof stat>>;
      try {
        info = await stat(full);
      } catch {
        continue;
      }
      if (info.isDirectory()) {
        await walk(full, depth + 1);
      } else if (info.isFile() && info.size > 0 && pattern.test(name)) {
        if (!newest || info.mtimeMs > newest.mtimeMs) {
          newest = { filePath: full, mtimeMs: info.mtimeMs };
        }
      }
    }
  };
  await walk(dir, 0);
  return newest ? (newest as { filePath: string }).filePath : null;
}

async function cleanupDir(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true });
  } catch {
    // Ignore temporary directory cleanup errors.
  }
}

function resolveBin(providerId: ExtraMediaCliProviderId, env: NodeJS.ProcessEnv): string {
  switch (providerId) {
    case "dreamina-cli":
      return env.DREAMINA_BIN?.trim() || "dreamina";
    case "kling-cli":
      return env.KLING_BIN?.trim() || "kling";
    case "pixverse-cli":
      return env.PIXVERSE_BIN?.trim() || "pixverse";
    case "minimax-cli":
      return env.MMX_BIN?.trim() || "mmx";
    case "ark-cli":
      return env.ARKCLI_BIN?.trim() || "arkcli";
  }
}

async function probeVersion(
  bin: string,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<{ installed: boolean; version?: string }> {
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["--version"], {
      env,
      timeout: PROBE_TIMEOUT_MS,
    });
    const combined = `${stdout}\n${stderr}`;
    const parsed = parseJsonLoose(combined);
    const jsonVersion = typeof parsed?.version === "string" ? parsed.version.trim() : undefined;
    const line = jsonVersion || firstNonEmptyLine(combined);
    return { installed: true, ...(line ? { version: line } : {}) };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") {
      return { installed: false };
    }
    // Some CLIs only support `-h` without `--version`.
    try {
      const { stdout, stderr } = await deps.execFileImpl(bin, ["-h"], {
        env,
        timeout: PROBE_TIMEOUT_MS,
      });
      const line = firstNonEmptyLine(`${stdout}\n${stderr}`);
      return { installed: true, ...(line ? { version: line.slice(0, 48) } : {}) };
    } catch {
      return { installed: false };
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Dreamina CLI (即梦)
// ---------------------------------------------------------------------------

const DREAMINA_IMAGE_RATIOS = new Set(["21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"]);
const DREAMINA_VIDEO_RATIOS = new Set(["1:1", "3:4", "16:9", "4:3", "9:16", "21:9"]);

function resolveDreaminaResolutionType(resolution?: string): "2k" | "4k" {
  return resolution?.trim().toUpperCase() === "4K" ? "4k" : "2k";
}

function clampDreaminaVideoDuration(length?: number): number | undefined {
  if (typeof length !== "number" || !Number.isFinite(length) || length <= 0) return undefined;
  return Math.max(4, Math.min(15, Math.round(length)));
}

async function probeDreaminaCli(
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliStatus> {
  const bin = resolveBin("dreamina-cli", env);
  const v = await probeVersion(bin, env, deps);
  if (!v.installed) {
    return {
      available: false,
      message: "未检测到即梦 dreamina CLI，请先运行官方安装脚本并执行 dreamina login。",
    };
  }
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["user_credit"], {
      env,
      timeout: PROBE_TIMEOUT_MS,
    });
    const combined = `${stdout}\n${stderr}`;
    if (/not\s+log|unauth|please\s+login|未登录|需要登录|未检测到有效登录态/i.test(combined)) {
      return {
        available: false,
        version: v.version,
        message: "已检测到即梦 dreamina CLI，但尚未登录，请先运行 dreamina login 完成扫码授权。",
      };
    }
    return {
      available: true,
      version: v.version,
      message: "即梦 Dreamina CLI 已就绪（本机账号免密钥生图与 Seedance 视频生成）",
    };
  } catch {
    return {
      available: false,
      version: v.version,
      message: "已检测到即梦 dreamina CLI，但尚未登录，请先在终端运行 dreamina login。",
    };
  }
}

function extractDreaminaSubmitId(
  stdout: string,
  parsed: Record<string, unknown> | null,
): string | null {
  if (parsed) {
    const direct = parsed.submit_id ?? parsed.submitId;
    if (typeof direct === "string" && direct.trim()) return direct.trim();
    const data = parsed.data;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const nested =
        (data as Record<string, unknown>).submit_id ?? (data as Record<string, unknown>).submitId;
      if (typeof nested === "string" && nested.trim()) return nested.trim();
    }
  }
  const match = /submit_id["'\s:=]+([a-zA-Z0-9_-]+)/i.exec(stdout);
  return match?.[1] ?? null;
}

async function runDreaminaMedia(
  kind: "image" | "video",
  input: LoomMediaCliRenderInput | LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  const bin = resolveBin("dreamina-cli", env);
  const workDir = await mkdtemp(path.join(os.tmpdir(), "designpod-dreamina-"));
  const refs = (input.referencePaths ?? []).map((p) => p.trim()).filter(Boolean);
  const videoInput = kind === "video" ? (input as LoomMediaCliVideoRenderInput) : undefined;
  const prompt =
    input.prompt.trim() ||
    (kind === "video" ? "Smooth cinematic motion scene." : "High-craft studio photograph.");

  try {
    let args: string[];
    if (kind === "image") {
      if (refs.length > 0) {
        args = ["image2image", "--prompt", prompt, "--poll=180"];
        for (const ref of refs) args.push("--images", ref);
      } else {
        args = ["text2image", "--prompt", prompt, "--poll=180"];
      }
      if (input.aspect && DREAMINA_IMAGE_RATIOS.has(input.aspect)) {
        args.push("--ratio", input.aspect);
      }
      args.push("--resolution_type", resolveDreaminaResolutionType(input.resolution));
    } else {
      const mode = videoInput?.videoMode;
      if (refs.length >= 2 && mode === "firstlast") {
        args = [
          "frames2video",
          "--first",
          refs[0]!,
          "--last",
          refs[1]!,
          "--prompt",
          prompt,
          "--video_resolution",
          "720p",
          "--poll=300",
        ];
      } else if (refs.length >= 2 || mode === "omni") {
        args = ["multimodal2video", "--prompt", prompt, "--video_resolution", "720p", "--poll=300"];
        for (const ref of refs) args.push("--image", ref);
        if (videoInput?.aspect && DREAMINA_VIDEO_RATIOS.has(videoInput.aspect)) {
          args.push("--ratio", videoInput.aspect);
        }
      } else if (refs.length === 1) {
        // Omit --ratio for image2video so Dreamina infers aspect from the first-frame image.
        args = [
          "image2video",
          "--image",
          refs[0]!,
          "--prompt",
          prompt,
          "--video_resolution",
          "720p",
          "--poll=300",
        ];
      } else {
        args = ["text2video", "--prompt", prompt, "--video_resolution", "720p", "--poll=300"];
        if (videoInput?.aspect && DREAMINA_VIDEO_RATIOS.has(videoInput.aspect)) {
          args.push("--ratio", videoInput.aspect);
        }
      }
      const duration = clampDreaminaVideoDuration(videoInput?.length);
      if (duration !== undefined) {
        args.push("--duration", String(duration));
      }
    }

    videoInput?.onProgress?.("正在通过即梦 Dreamina CLI 提交并等待生成…");
    const { stdout, stderr } = await deps.execFileImpl(bin, args, {
      env,
      cwd: workDir,
      timeout: kind === "video" ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS,
    });
    const combined = `${stdout}\n${stderr}`;
    if (/AigcComplianceConfirmationRequired/i.test(combined)) {
      throw new Error(
        "即梦该模型需要先在网页端（jimeng.jianying.com）完成一次合规授权确认后再重试。",
      );
    }
    const parsed = parseJsonLoose(stdout);
    const genStatus = typeof parsed?.gen_status === "string" ? parsed.gen_status : undefined;
    if (genStatus === "fail") {
      const reason =
        typeof parsed?.fail_reason === "string" ? parsed.fail_reason : truncateText(combined);
      throw new Error(`即梦 Dreamina 生成失败：${reason}`);
    }
    const submitId = extractDreaminaSubmitId(combined, parsed);
    if (genStatus === "querying" && submitId) {
      throw new Error(
        `即梦任务仍在云端队列中（submit_id: ${submitId}），请稍后通过 dreamina query_result --submit_id=${submitId} 查询，避免重复扣费。`,
      );
    }

    // Download via official `--download_dir` when submit_id is present.
    if (submitId) {
      videoInput?.onProgress?.("即梦生成完成，正在下载高清原文件…");
      await deps.execFileImpl(
        bin,
        ["query_result", `--submit_id=${submitId}`, `--download_dir=${workDir}`],
        {
          env,
          cwd: workDir,
          timeout: 120_000,
        },
      );
    }

    const pattern = kind === "video" ? VIDEO_EXT_RE : IMAGE_EXT_RE;
    const outputFile = await findNewestFile(workDir, pattern);
    let bytes: Buffer;
    if (outputFile) {
      bytes = await readFile(outputFile);
    } else {
      const url =
        extractFirstUrl(parsed, ["video_url", "image_url", "url", "download_url"]) ??
        extractUrlFromText(stdout);
      if (!url) {
        throw new Error(
          `即梦 CLI 执行完成但未产出${kind === "video" ? "视频" : "图片"}文件（${truncateText(combined)}）`,
        );
      }
      bytes = await downloadRemoteBytes(url, deps);
    }
    const suggestedExt = kind === "video" ? sniffVideoExt(bytes) : sniffImageExt(bytes);
    return {
      bytes,
      suggestedExt,
      providerNote: `dreamina-cli/${kind} · ${bytes.length} bytes`,
    };
  } finally {
    await cleanupDir(workDir);
  }
}

// ---------------------------------------------------------------------------
// 2. Kling CLI (可灵)
// ---------------------------------------------------------------------------

interface KlingCatalogModels {
  readonly imageModel?: string;
  readonly videoModel?: string;
}

function extractKlingDefaultModels(parsed: Record<string, unknown> | null): KlingCatalogModels {
  if (!parsed) return {};
  const text = JSON.stringify(parsed);
  const imageMatch = /"(kling-image-[a-zA-Z0-9_.-]+)"/.exec(text);
  const videoMatch = /"(kling-video-[a-zA-Z0-9_.-]+)"/.exec(text);
  return {
    ...(imageMatch?.[1] ? { imageModel: imageMatch[1] } : {}),
    ...(videoMatch?.[1] ? { videoModel: videoMatch[1] } : {}),
  };
}

async function probeKlingCli(
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliStatus> {
  const bin = resolveBin("kling-cli", env);
  const klingEnv = { ...env, KLING_NONINTERACTIVE: "1" };
  const v = await probeVersion(bin, klingEnv, deps);
  if (!v.installed) {
    return {
      available: false,
      message:
        "未检测到可灵 kling CLI，请运行 npm i -g @klingai/cli-cn（或海外 @klingai/cli-global）并执行 kling login。",
    };
  }
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["who_am_i", "--quiet"], {
      env: klingEnv,
      timeout: PROBE_TIMEOUT_MS,
    });
    const combined = `${stdout}\n${stderr}`;
    if (/not\s+log|unauth|please\s+login|未登录|需要登录|login\s+first/i.test(combined)) {
      return {
        available: false,
        version: v.version,
        message: "已检测到可灵 kling CLI，但尚未登录，请先运行 kling login 完成浏览器 OAuth 授权。",
      };
    }
    return {
      available: true,
      version: v.version,
      message: "可灵 Kling CLI 已就绪（本机账号免密钥生图与可灵视频生成）",
    };
  } catch {
    return {
      available: false,
      version: v.version,
      message: "已检测到可灵 kling CLI，但尚未登录，请先运行 kling login 完成授权。",
    };
  }
}

async function runKlingMedia(
  kind: "image" | "video",
  input: LoomMediaCliRenderInput | LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  const bin = resolveBin("kling-cli", env);
  const klingEnv = { ...env, KLING_NONINTERACTIVE: "1" };
  const refs = (input.referencePaths ?? []).map((p) => p.trim()).filter(Boolean);
  const videoInput = kind === "video" ? (input as LoomMediaCliVideoRenderInput) : undefined;
  const prompt =
    input.prompt.trim() ||
    (kind === "video" ? "Smooth cinematic camera movement." : "High-craft studio photograph.");

  // Discover live models from `kling who_am_i` per official Kling CLI contract.
  let discovered: KlingCatalogModels = {};
  try {
    const who = await deps.execFileImpl(bin, ["who_am_i", "--quiet"], {
      env: klingEnv,
      timeout: PROBE_TIMEOUT_MS,
    });
    discovered = extractKlingDefaultModels(parseJsonLoose(who.stdout));
  } catch {
    // Fall back to standard model names below.
  }

  let args: string[];
  if (kind === "image") {
    const model = discovered.imageModel ?? "kling-image-v3_0";
    if (refs.length > 0) {
      args = ["image_to_image", "--model", model];
      for (const ref of refs) args.push("--image", ref);
      args.push("--prompt", prompt, "--poll=180", "--quiet");
    } else {
      args = [
        "text_to_image",
        "--model",
        model,
        "--prompt",
        prompt,
        "--imageCount",
        "1",
        "--poll=180",
        "--quiet",
      ];
      if (input.aspect) args.push("--aspectRatio", input.aspect);
      if (input.resolution) args.push("--imgResolution", input.resolution.toLowerCase());
    }
  } else {
    const model = discovered.videoModel ?? "kling-video-v4_0";
    const mode = videoInput?.videoMode;
    if (refs.length >= 2 && mode === "omni") {
      args = ["omni_ref_video", "--model", model];
      for (const ref of refs) args.push("--image", ref);
      args.push("--prompt", prompt, "--poll=300", "--quiet");
      if (videoInput?.aspect) args.push("--aspectRatio", videoInput.aspect);
    } else if (refs.length >= 2) {
      args = [
        "image_to_video",
        "--model",
        model,
        "--image",
        refs[0]!,
        "--tailImage",
        refs[1]!,
        "--prompt",
        prompt,
        "--poll=300",
        "--quiet",
      ];
    } else if (refs.length === 1) {
      args = [
        "image_to_video",
        "--model",
        model,
        "--image",
        refs[0]!,
        "--prompt",
        prompt,
        "--poll=300",
        "--quiet",
      ];
    } else {
      args = ["text_to_video", "--model", model, "--prompt", prompt, "--poll=300", "--quiet"];
      if (videoInput?.aspect) args.push("--aspectRatio", videoInput.aspect);
    }
    if (typeof videoInput?.length === "number" && videoInput.length > 0) {
      args.push("--duration", String(videoInput.length));
    }
  }

  videoInput?.onProgress?.("正在通过可灵 Kling CLI 生成并轮询结果…");
  const { stdout, stderr } = await deps.execFileImpl(bin, args, {
    env: klingEnv,
    timeout: kind === "video" ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS,
  });
  const parsed = parseJsonLoose(stdout);
  const url =
    extractFirstUrl(parsed, ["urlWithoutWatermark", "url", "videoUrl", "imageUrl"]) ??
    extractUrlFromText(stdout);
  if (!url) {
    throw new Error(`可灵 CLI 未返回可用结果地址（${truncateText(`${stdout}\n${stderr}`)}）`);
  }
  const bytes = await downloadRemoteBytes(url, deps);
  const suggestedExt = kind === "video" ? sniffVideoExt(bytes) : sniffImageExt(bytes);
  return {
    bytes,
    suggestedExt,
    providerNote: `kling-cli/${kind} · ${bytes.length} bytes`,
  };
}

// ---------------------------------------------------------------------------
// 3. PixVerse CLI
// ---------------------------------------------------------------------------

async function probePixverseCli(
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliStatus> {
  const bin = resolveBin("pixverse-cli", env);
  const v = await probeVersion(bin, env, deps);
  if (!v.installed) {
    return {
      available: false,
      message: "未检测到 pixverse CLI，请运行 npm i -g pixverse 并执行 pixverse auth login。",
    };
  }
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["auth", "status", "--json"], {
      env,
      timeout: PROBE_TIMEOUT_MS,
    });
    const parsed = parseJsonLoose(stdout);
    const combined = `${stdout}\n${stderr}`;
    const explicitLoggedOut =
      parsed?.authenticated === false ||
      parsed?.loggedIn === false ||
      /not\s+authenticated|not\s+logged\s+in|expired|please\s+login/i.test(combined);
    if (explicitLoggedOut) {
      return {
        available: false,
        version: v.version,
        message: "已检测到 pixverse CLI，但尚未登录，请先运行 pixverse auth login 完成授权。",
      };
    }
    return {
      available: true,
      version: v.version,
      message: "PixVerse CLI 已就绪（本机订阅 OAuth 免密钥生图与生视频）",
    };
  } catch {
    return {
      available: false,
      version: v.version,
      message: "已检测到 pixverse CLI，但尚未登录，请先运行 pixverse auth login。",
    };
  }
}

async function runPixverseMedia(
  kind: "image" | "video",
  input: LoomMediaCliRenderInput | LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  const bin = resolveBin("pixverse-cli", env);
  const refs = (input.referencePaths ?? []).map((p) => p.trim()).filter(Boolean);
  const videoInput = kind === "video" ? (input as LoomMediaCliVideoRenderInput) : undefined;
  const prompt =
    input.prompt.trim() ||
    (kind === "video" ? "Cinematic motion sequence." : "High-craft visual artwork.");

  let args: string[];
  if (kind === "image") {
    // PixVerse create image/video/transition/reference do not accept --output; use --json and download the returned URL.
    args = ["create", "image", "--prompt", prompt, "--json"];
    if (input.aspect) args.push("--aspect-ratio", input.aspect);
    if (input.resolution) args.push("--quality", input.resolution);
    if (refs.length > 1) {
      args.push("--images", ...refs);
    } else if (refs[0]) {
      args.push("--image", refs[0]);
    }
  } else {
    const mode = videoInput?.videoMode;
    if (refs.length >= 2 && mode === "firstlast") {
      args = ["create", "transition", "--images", refs[0]!, refs[1]!, "--prompt", prompt, "--json"];
    } else if (refs.length >= 2 || mode === "omni") {
      args = ["create", "reference", "--images", ...refs, "--prompt", prompt, "--json"];
      if (videoInput?.aspect) args.push("--aspect-ratio", videoInput.aspect);
    } else {
      args = ["create", "video", "--prompt", prompt, "--json"];
      if (refs[0]) args.push("--image", refs[0]);
      if (videoInput?.aspect) args.push("--aspect-ratio", videoInput.aspect);
    }
    if (typeof videoInput?.length === "number" && videoInput.length > 0) {
      args.push("--duration", String(videoInput.length));
    }
  }

  videoInput?.onProgress?.("正在通过 PixVerse CLI 生成并等待输出…");
  const { stdout, stderr } = await deps.execFileImpl(bin, args, {
    env,
    timeout: kind === "video" ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS,
  });

  const parsed = parseJsonLoose(stdout);
  const url =
    extractFirstUrl(parsed, ["url", "video_url", "image_url", "output_url", "download_url"]) ??
    extractUrlFromText(stdout);
  if (!url) {
    throw new Error(`PixVerse CLI 未返回有效媒体地址（${truncateText(`${stdout}\n${stderr}`)}）`);
  }
  const bytes = await downloadRemoteBytes(url, deps);
  const suggestedExt = kind === "video" ? sniffVideoExt(bytes) : sniffImageExt(bytes);
  return {
    bytes,
    suggestedExt,
    providerNote: `pixverse-cli/${kind} · ${bytes.length} bytes`,
  };
}

// ---------------------------------------------------------------------------
// 4. MiniMax CLI (海螺 mmx-cli)
// ---------------------------------------------------------------------------

async function probeMinimaxCli(
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliStatus> {
  const bin = resolveBin("minimax-cli", env);
  const v = await probeVersion(bin, env, deps);
  if (!v.installed) {
    return {
      available: false,
      message: "未检测到 MiniMax mmx CLI，请运行 npm i -g mmx-cli 并执行 mmx auth login。",
    };
  }
  try {
    const { stdout, stderr } = await deps.execFileImpl(
      bin,
      ["auth", "status", "--output", "json"],
      {
        env,
        timeout: PROBE_TIMEOUT_MS,
      },
    );
    const parsed = parseJsonLoose(stdout);
    const combined = `${stdout}\n${stderr}`;
    const explicitLoggedOut =
      parsed?.authenticated === false ||
      parsed?.logged_in === false ||
      /not\s+authenticated|not\s+logged\s+in|no\s+credentials|please\s+run\s+mmx\s+auth\s+login/i.test(
        combined,
      );
    if (explicitLoggedOut) {
      return {
        available: false,
        version: v.version,
        message:
          "已检测到 MiniMax mmx CLI，但尚未登录，请先运行 mmx auth login 完成 OAuth 或密钥配置。",
      };
    }
    return {
      available: true,
      version: v.version,
      message: "MiniMax 海螺 CLI 已就绪（本机订阅免密钥生图与 Hailuo 视频生成）",
    };
  } catch {
    return {
      available: false,
      version: v.version,
      message: "已检测到 MiniMax mmx CLI，但尚未登录，请先运行 mmx auth login。",
    };
  }
}

async function runMinimaxMedia(
  kind: "image" | "video",
  input: LoomMediaCliRenderInput | LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  const bin = resolveBin("minimax-cli", env);
  const workDir = await mkdtemp(path.join(os.tmpdir(), "designpod-mmx-"));
  const refs = (input.referencePaths ?? []).map((p) => p.trim()).filter(Boolean);
  const videoInput = kind === "video" ? (input as LoomMediaCliVideoRenderInput) : undefined;
  const prompt =
    input.prompt.trim() ||
    (kind === "video" ? "Smooth cinematic motion scene." : "High-craft studio artwork.");

  try {
    let args: string[];
    if (kind === "image") {
      args = ["image", "generate", "--prompt", prompt, "--n", "1", "--out-dir", workDir];
      if (refs.length > 0) {
        args.push("--model", "MiniMax-H3-Image");
        for (const ref of refs) args.push("--image", ref);
      }
      if (input.aspect) args.push("--aspect-ratio", input.aspect);
      if (refs.length > 0 && input.resolution) args.push("--area", input.resolution);
    } else {
      const outPath = path.join(workDir, "output.mp4");
      args = ["video", "generate", "--prompt", prompt, "--download", outPath];
      if (refs.length >= 2 && videoInput?.videoMode === "firstlast") {
        args.push("--image", refs[0]!, "--last-frame", refs[1]!);
      } else if (refs.length === 1) {
        args.push("--image", refs[0]!);
      } else if (refs.length > 1) {
        args.push("--model", "MiniMax-H3");
        for (const ref of refs) args.push("--reference-image", ref);
      }
    }

    videoInput?.onProgress?.("正在通过 MiniMax 海螺 CLI 生成并下载输出…");
    const { stdout, stderr } = await deps.execFileImpl(bin, args, {
      env,
      cwd: workDir,
      timeout: kind === "video" ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS,
    });

    const pattern = kind === "video" ? VIDEO_EXT_RE : IMAGE_EXT_RE;
    const outputFile = await findNewestFile(workDir, pattern);
    let bytes: Buffer;
    if (outputFile) {
      bytes = await readFile(outputFile);
    } else {
      const parsed = parseJsonLoose(stdout);
      const url =
        extractFirstUrl(parsed, ["url", "video_url", "image_url", "download_url"]) ??
        extractUrlFromText(stdout);
      if (!url) {
        throw new Error(
          `MiniMax mmx CLI 未产出有效媒体文件（${truncateText(`${stdout}\n${stderr}`)}）`,
        );
      }
      bytes = await downloadRemoteBytes(url, deps);
    }
    const suggestedExt = kind === "video" ? sniffVideoExt(bytes) : sniffImageExt(bytes);
    return {
      bytes,
      suggestedExt,
      providerNote: `minimax-cli/${kind} · ${bytes.length} bytes`,
    };
  } finally {
    await cleanupDir(workDir);
  }
}

// ---------------------------------------------------------------------------
// 5. Volcengine Ark CLI (火山方舟 arkcli)
// ---------------------------------------------------------------------------

function hasArkDefaultMediaResource(
  profile: Record<string, unknown> | null,
  env: NodeJS.ProcessEnv,
): boolean {
  if (env.ARK_IMAGE_MODEL?.trim() || env.ARK_VIDEO_MODEL?.trim()) return true;
  if (!profile) return false;
  const profileType = typeof profile.type === "string" ? profile.type.trim().toLowerCase() : "";
  // Plan profiles (coding/agent plan) resolve foundation models directly without platform endpoint IDs.
  if (profileType && profileType !== "platform") return true;
  const resources = profile.resources as Record<string, unknown> | undefined;
  const img = resources?.image as Record<string, unknown> | undefined;
  const vid = resources?.video as Record<string, unknown> | undefined;
  const imgDefault = typeof img?.default === "string" ? img.default.trim() : "";
  const vidDefault = typeof vid?.default === "string" ? vid.default.trim() : "";
  return Boolean(imgDefault || vidDefault);
}

async function probeArkCli(
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliStatus> {
  const bin = resolveBin("ark-cli", env);
  const v = await probeVersion(bin, env, deps);
  if (!v.installed) {
    return {
      available: false,
      message:
        "未检测到火山方舟 arkcli，请运行 npm i -g @volcengine/ark-cli 并执行 arkcli auth login。",
    };
  }
  try {
    const { stdout, stderr } = await deps.execFileImpl(bin, ["auth", "status"], {
      env,
      timeout: PROBE_TIMEOUT_MS,
    });
    const parsed = parseJsonLoose(stdout);
    const arkApiKey = parsed?.ark_api_key as Record<string, unknown> | undefined;
    const controlPlane = parsed?.control_plane_auth as Record<string, unknown> | undefined;
    const hasKey = typeof arkApiKey?.key === "string" && arkApiKey.key.trim().length > 0;
    const cpStatus = typeof controlPlane?.status === "string" ? controlPlane.status : "";
    const isAuthenticated =
      hasKey ||
      cpStatus === "authenticated" ||
      cpStatus === "ok" ||
      Boolean(env.ARK_API_KEY?.trim());
    if (!isAuthenticated) {
      const combined = `${stdout}\n${stderr}`;
      if (/needs_login|not\s+logged|unauth/i.test(combined) || parsed) {
        return {
          available: false,
          version: v.version,
          message:
            "已检测到火山方舟 arkcli，但尚未完成登录或配置 profile，请先运行 arkcli auth login。",
        };
      }
    }
    const activeProfile = parsed?.active_profile as Record<string, unknown> | undefined;
    const profileNameText =
      typeof activeProfile?.name === "string" && activeProfile.name.trim()
        ? activeProfile.name.trim()
        : "";
    const profileType =
      typeof activeProfile?.type === "string" ? activeProfile.type.trim().toLowerCase() : "";

    // Platform profiles require a default image/video endpoint (or ARK_IMAGE_MODEL / ARK_VIDEO_MODEL).
    if (profileType === "platform") {
      let profileDetail: Record<string, unknown> | null = null;
      try {
        const showRes = await deps.execFileImpl(bin, ["profile", "show"], {
          env,
          timeout: PROBE_TIMEOUT_MS,
        });
        profileDetail = parseJsonLoose(showRes.stdout);
      } catch {
        profileDetail = activeProfile ?? null;
      }
      if (!hasArkDefaultMediaResource(profileDetail, env)) {
        return {
          available: false,
          version: v.version,
          message: `已检测到 arkcli（profile: ${profileNameText || "platform"}），但未设置默认生图/生视频接入点，请先运行 arkcli profile set-default --modality image/video <ep-id> 或在 CLI 环境变量中配置 ARK_IMAGE_MODEL / ARK_VIDEO_MODEL。`,
        };
      }
    }

    const profileSuffix = profileNameText ? ` · ${profileNameText}` : "";
    return {
      available: true,
      version: v.version,
      message: `火山方舟 Ark CLI 已就绪${profileSuffix}（本地 profile 免密钥 Seedream 生图与 Seedance 视频生成）`,
    };
  } catch {
    return {
      available: false,
      version: v.version,
      message: "已检测到火山方舟 arkcli，但尚未登录，请先运行 arkcli auth login。",
    };
  }
}

async function runArkMedia(
  kind: "image" | "video",
  input: LoomMediaCliRenderInput | LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  const bin = resolveBin("ark-cli", env);
  const workDir = await mkdtemp(path.join(os.tmpdir(), "designpod-arkcli-"));
  const refs = (input.referencePaths ?? []).map((p) => p.trim()).filter(Boolean);
  const videoInput = kind === "video" ? (input as LoomMediaCliVideoRenderInput) : undefined;
  const prompt =
    input.prompt.trim() ||
    (kind === "video" ? "Smooth cinematic video scene." : "High-craft studio artwork.");

  try {
    const args = ["+gen", prompt, "--modality", kind, "--no-open", "--save-to", workDir];
    const explicitModel =
      kind === "video" ? env.ARK_VIDEO_MODEL?.trim() : env.ARK_IMAGE_MODEL?.trim();
    if (explicitModel) {
      args.push("--model", explicitModel);
    }
    if (kind === "image") {
      if (input.aspect || input.resolution) {
        const dims = resolveImageDimensions(input.aspect, input.resolution);
        args.push("--size", `${dims.width}x${dims.height}`);
      }
      for (const ref of refs) {
        args.push("--input", `@${ref}`);
      }
    } else {
      args.push("--wait");
      if (videoInput?.aspect) args.push("--ratio", videoInput.aspect);
      if (typeof videoInput?.length === "number" && videoInput.length > 0) {
        args.push("--duration", String(videoInput.length));
      }
      if (refs.length >= 2 && videoInput?.videoMode === "firstlast") {
        args.push("--input", `first:@${refs[0]!}`, "--input", `last:@${refs[1]!}`);
      } else {
        for (const ref of refs) {
          args.push("--input", `@${ref}`);
        }
      }
    }

    videoInput?.onProgress?.("正在通过火山方舟 Ark CLI 生成并下载结果…");
    const { stdout, stderr } = await deps.execFileImpl(bin, args, {
      env,
      cwd: workDir,
      timeout: kind === "video" ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS,
    });

    const pattern = kind === "video" ? VIDEO_EXT_RE : IMAGE_EXT_RE;
    const outputFile = await findNewestFile(workDir, pattern);
    let bytes: Buffer;
    if (outputFile) {
      bytes = await readFile(outputFile);
    } else {
      const parsed = parseJsonLoose(stdout);
      const url =
        extractFirstUrl(parsed, ["url", "video_url", "image_url", "download_url"]) ??
        extractUrlFromText(stdout);
      if (!url) {
        throw new Error(
          `火山方舟 arkcli 执行完成但未产出${kind === "video" ? "视频" : "图片"}文件（${truncateText(`${stdout}\n${stderr}`)}）`,
        );
      }
      bytes = await downloadRemoteBytes(url, deps);
    }
    const suggestedExt = kind === "video" ? sniffVideoExt(bytes) : sniffImageExt(bytes);
    return {
      bytes,
      suggestedExt,
      providerNote: `ark-cli/${kind} · ${bytes.length} bytes`,
    };
  } finally {
    await cleanupDir(workDir);
  }
}

// ---------------------------------------------------------------------------
// Unified entrypoints
// ---------------------------------------------------------------------------

export async function probeExtraMediaCli(
  providerId: ExtraMediaCliProviderId,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliStatus> {
  switch (providerId) {
    case "dreamina-cli":
      return probeDreaminaCli(env, deps);
    case "kling-cli":
      return probeKlingCli(env, deps);
    case "pixverse-cli":
      return probePixverseCli(env, deps);
    case "minimax-cli":
      return probeMinimaxCli(env, deps);
    case "ark-cli":
      return probeArkCli(env, deps);
  }
}

export async function runExtraMediaCliImage(
  providerId: ExtraMediaCliProviderId,
  input: LoomMediaCliRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  switch (providerId) {
    case "dreamina-cli":
      return runDreaminaMedia("image", input, env, deps);
    case "kling-cli":
      return runKlingMedia("image", input, env, deps);
    case "pixverse-cli":
      return runPixverseMedia("image", input, env, deps);
    case "minimax-cli":
      return runMinimaxMedia("image", input, env, deps);
    case "ark-cli":
      return runArkMedia("image", input, env, deps);
  }
}

export async function runExtraMediaCliVideo(
  providerId: ExtraMediaCliProviderId,
  input: LoomMediaCliVideoRenderInput,
  env: NodeJS.ProcessEnv,
  deps: MediaCliExecDeps,
): Promise<LoomMediaCliRenderResult> {
  switch (providerId) {
    case "dreamina-cli":
      return runDreaminaMedia("video", input, env, deps);
    case "kling-cli":
      return runKlingMedia("video", input, env, deps);
    case "pixverse-cli":
      return runPixverseMedia("video", input, env, deps);
    case "minimax-cli":
      return runMinimaxMedia("video", input, env, deps);
    case "ark-cli":
      return runArkMedia("video", input, env, deps);
  }
}
