import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PrismaClient } from "@designpod/db";
import { runAsTenant } from "@designpod/db";
import { pickLoomText, resolveLoomLocale } from "@designpod/studio-engine";

const execFileAsync = promisify(execFile);
const STORAGE_SNAPSHOT_TTL_MS = 60_000;
const STORAGE_SNAPSHOT_STALE_MS = 10 * 60_000;
const storageSnapshotCache = new Map<string, { at: number; data: LoomStorageSnapshot }>();
const storageSnapshotInflight = new Map<string, Promise<LoomStorageSnapshot>>();

export type LoomPersonalityTone = "balanced" | "concise" | "warm" | "direct" | "creative";
export type LoomPersonalityVerbosity = "short" | "balanced" | "detailed";
export type LoomPersonalityLanguage = "auto" | "zh-CN" | "en";

export interface LoomWorkspacePersonality {
  tone: LoomPersonalityTone;
  verbosity: LoomPersonalityVerbosity;
  language: LoomPersonalityLanguage;
  customInstructions: string;
}

export interface LoomWorkspaceBotDefaults {
  replyMode: "chat" | "messages";
  computerMode: "team" | "dedicated";
  notifyOnFinish: boolean;
  dailyCheckIns: boolean;
  defaultInstructions: string;
}

export type LoomDefaultBrowserMode = "builtin" | "user_chrome" | "auto";

export interface LoomWorkspaceBrowserProfiles {
  defaultBrowser: LoomDefaultBrowserMode;
  userChromeCdp: string;
  isolationMode: "shared" | "per_bot";
  persistCookies: boolean;
  blockPopups: boolean;
}

export interface LoomWorkspaceMediaOverrides {
  enabled: boolean;
  defaultImageModel?: string | null;
  defaultVideoModel?: string | null;
  defaultMusicModel?: string | null;
  fallbackImageModels?: string[];
  fallbackVideoModels?: string[];
  fallbackMusicModels?: string[];
}

export interface LoomWorkspaceSettings {
  personality: LoomWorkspacePersonality;
  botDefaults: LoomWorkspaceBotDefaults;
  browserProfiles: LoomWorkspaceBrowserProfiles;
  mediaOverrides?: LoomWorkspaceMediaOverrides;
  updatedAt: string;
}

export interface LoomStorageCategory {
  key: "workspaces" | "files" | "logs" | "appData";
  label: string;
  bytes: number;
  percent: number;
}

export interface LoomStorageActiveRun {
  runId: string;
  botId: string;
  botName: string;
  trigger: string;
  status: string;
  startedAt: string;
}

export interface LoomStorageBotUsage {
  botId: string;
  name: string;
  color: string;
  avatarSet: string | null;
  fileCount: number;
  threadCount: number;
  bytes: number;
  percent: number;
}

export interface LoomStorageThreadUsage {
  threadId: string;
  botId: string;
  botName: string;
  title: string;
  fileCount: number;
  messageCount: number;
  bytes: number;
}

export interface LoomStorageSnapshot {
  computedAt: string;
  diskFreeBytes: number | null;
  totalBytes: number;
  categories: LoomStorageCategory[];
  activeRuns: LoomStorageActiveRun[];
  bots: LoomStorageBotUsage[];
  largestThreads: LoomStorageThreadUsage[];
}

const DEFAULT_SETTINGS: LoomWorkspaceSettings = {
  personality: {
    tone: "balanced",
    verbosity: "balanced",
    language: "auto",
    customInstructions: "",
  },
  botDefaults: {
    replyMode: "chat",
    computerMode: "team",
    notifyOnFinish: true,
    dailyCheckIns: true,
    defaultInstructions: "",
  },
  browserProfiles: {
    defaultBrowser: "builtin",
    userChromeCdp: "",
    isolationMode: "per_bot",
    persistCookies: true,
    blockPopups: true,
  },
  mediaOverrides: {
    enabled: false,
    defaultImageModel: null,
    defaultVideoModel: null,
    defaultMusicModel: null,
    fallbackImageModels: [],
    fallbackVideoModels: [],
    fallbackMusicModels: [],
  },
  updatedAt: new Date(0).toISOString(),
};

function sanitizeOverrideModelId(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function sanitizeOverrideModelList(raw: unknown, exclude?: string | null): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed === exclude || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeMediaOverrides(raw: unknown): LoomWorkspaceMediaOverrides {
  const m =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Partial<LoomWorkspaceMediaOverrides>)
      : {};
  const defaultImageModel = sanitizeOverrideModelId(m.defaultImageModel);
  const defaultVideoModel = sanitizeOverrideModelId(m.defaultVideoModel);
  const defaultMusicModel = sanitizeOverrideModelId(m.defaultMusicModel);
  return {
    enabled: Boolean(m.enabled),
    defaultImageModel,
    defaultVideoModel,
    defaultMusicModel,
    fallbackImageModels: sanitizeOverrideModelList(m.fallbackImageModels, defaultImageModel),
    fallbackVideoModels: sanitizeOverrideModelList(m.fallbackVideoModels, defaultVideoModel),
    fallbackMusicModels: sanitizeOverrideModelList(m.fallbackMusicModels, defaultMusicModel),
  };
}

const PERSONALITY_START = "<!-- loom-workspace-personality:start -->";
const PERSONALITY_END = "<!-- loom-workspace-personality:end -->";

function sanitizeSpaceKey(spaceId: string): string {
  const cleaned = spaceId.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned || "default";
}

function normalizeSettings(raw: unknown): LoomWorkspaceSettings {
  const input =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Partial<LoomWorkspaceSettings>)
      : {};
  const p =
    input.personality && typeof input.personality === "object" ? input.personality : undefined;
  const b =
    input.botDefaults && typeof input.botDefaults === "object" ? input.botDefaults : undefined;
  const br =
    input.browserProfiles && typeof input.browserProfiles === "object"
      ? input.browserProfiles
      : undefined;

  const tone: LoomPersonalityTone =
    p?.tone === "concise" ||
    p?.tone === "warm" ||
    p?.tone === "direct" ||
    p?.tone === "creative" ||
    p?.tone === "balanced"
      ? p.tone
      : DEFAULT_SETTINGS.personality.tone;

  const verbosity: LoomPersonalityVerbosity =
    p?.verbosity === "short" || p?.verbosity === "detailed" || p?.verbosity === "balanced"
      ? p.verbosity
      : DEFAULT_SETTINGS.personality.verbosity;

  const language: LoomPersonalityLanguage =
    p?.language === "zh-CN" || p?.language === "en" || p?.language === "auto"
      ? p.language
      : DEFAULT_SETTINGS.personality.language;

  return {
    personality: {
      tone,
      verbosity,
      language,
      customInstructions:
        typeof p?.customInstructions === "string" ? p.customInstructions.slice(0, 4000) : "",
    },
    botDefaults: {
      replyMode: b?.replyMode === "messages" || b?.replyMode === "chat" ? b.replyMode : "chat",
      computerMode:
        b?.computerMode === "dedicated" || b?.computerMode === "team" ? b.computerMode : "team",
      notifyOnFinish:
        typeof b?.notifyOnFinish === "boolean"
          ? b.notifyOnFinish
          : DEFAULT_SETTINGS.botDefaults.notifyOnFinish,
      dailyCheckIns:
        typeof b?.dailyCheckIns === "boolean"
          ? b.dailyCheckIns
          : DEFAULT_SETTINGS.botDefaults.dailyCheckIns,
      defaultInstructions:
        typeof b?.defaultInstructions === "string" ? b.defaultInstructions.slice(0, 4000) : "",
    },
    browserProfiles: {
      defaultBrowser:
        br?.defaultBrowser === "builtin" ||
        br?.defaultBrowser === "user_chrome" ||
        br?.defaultBrowser === "auto"
          ? br.defaultBrowser
          : DEFAULT_SETTINGS.browserProfiles.defaultBrowser,
      userChromeCdp:
        typeof br?.userChromeCdp === "string" ? br.userChromeCdp.trim().slice(0, 128) : "",
      isolationMode:
        br?.isolationMode === "shared" || br?.isolationMode === "per_bot"
          ? br.isolationMode
          : "per_bot",
      persistCookies:
        typeof br?.persistCookies === "boolean"
          ? br.persistCookies
          : DEFAULT_SETTINGS.browserProfiles.persistCookies,
      blockPopups:
        typeof br?.blockPopups === "boolean"
          ? br.blockPopups
          : DEFAULT_SETTINGS.browserProfiles.blockPopups,
    },
    mediaOverrides: normalizeMediaOverrides(input.mediaOverrides),
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : new Date().toISOString(),
  };
}

export class LoomWorkspaceSettingsStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, "loom", "workspace-settings");
  }

  private filePath(spaceId: string): string {
    return join(this.dir, `${sanitizeSpaceKey(spaceId)}.json`);
  }

  get(spaceId: string): LoomWorkspaceSettings {
    const file = this.filePath(spaceId);
    if (!existsSync(file)) {
      return {
        ...DEFAULT_SETTINGS,
        personality: { ...DEFAULT_SETTINGS.personality },
        botDefaults: { ...DEFAULT_SETTINGS.botDefaults },
        browserProfiles: { ...DEFAULT_SETTINGS.browserProfiles },
        mediaOverrides: normalizeMediaOverrides(undefined),
        updatedAt: new Date().toISOString(),
      };
    }
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
      return normalizeSettings(parsed);
    } catch {
      return {
        ...DEFAULT_SETTINGS,
        personality: { ...DEFAULT_SETTINGS.personality },
        botDefaults: { ...DEFAULT_SETTINGS.botDefaults },
        browserProfiles: { ...DEFAULT_SETTINGS.browserProfiles },
        mediaOverrides: normalizeMediaOverrides(undefined),
        updatedAt: new Date().toISOString(),
      };
    }
  }

  update(
    spaceId: string,
    patch: {
      personality?: Partial<LoomWorkspacePersonality>;
      botDefaults?: Partial<LoomWorkspaceBotDefaults>;
      browserProfiles?: Partial<LoomWorkspaceBrowserProfiles>;
      mediaOverrides?: Partial<LoomWorkspaceMediaOverrides>;
    },
  ): LoomWorkspaceSettings {
    const current = this.get(spaceId);
    const merged = normalizeSettings({
      personality: { ...current.personality, ...patch.personality },
      botDefaults: { ...current.botDefaults, ...patch.botDefaults },
      browserProfiles: { ...current.browserProfiles, ...patch.browserProfiles },
      mediaOverrides: { ...current.mediaOverrides, ...patch.mediaOverrides },
      updatedAt: new Date().toISOString(),
    });
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.filePath(spaceId), JSON.stringify(merged, null, 2), "utf8");
    return merged;
  }
}

export function formatWorkspacePersonalityPrompt(personality: LoomWorkspacePersonality): string {
  const lines: string[] = [];
  if (personality.tone === "concise") {
    lines.push("- 回复保持简明扼要、直接给结论，不赘述寒暄。");
  } else if (personality.tone === "warm") {
    lines.push("- 语气友好温和、有协作感，适度解释推理过程。");
  } else if (personality.tone === "direct") {
    lines.push("- 专业客观、结构化输出要点、明确指出风险与可行性。");
  } else if (personality.tone === "creative") {
    lines.push("- 善用类比、创意视角和生动例子来表达方案。");
  }

  if (personality.verbosity === "short") {
    lines.push("- 篇幅控制紧凑，优先用短段落和 3~5 条以内的重点列表。");
  } else if (personality.verbosity === "detailed") {
    lines.push("- 给出完整上下文、推导依据与可执行细节。");
  }

  if (personality.language === "zh-CN") {
    lines.push("- 默认使用自然流畅的简体中文回复（代码与专有名词除外）。");
  } else if (personality.language === "en") {
    lines.push("- Reply in clear English unless explicitly asked otherwise.");
  }

  const custom = personality.customInstructions.trim();
  if (custom) {
    lines.push(custom);
  }
  return lines.join("\n");
}

export function mergePersonalityIntoInstructions(
  existingInstructions: string,
  personalityPrompt: string,
): string {
  const startIdx = existingInstructions.indexOf(PERSONALITY_START);
  const endIdx = existingInstructions.indexOf(PERSONALITY_END);
  let base = existingInstructions;
  if (startIdx >= 0 && endIdx > startIdx) {
    base = `${existingInstructions.slice(0, startIdx)}${existingInstructions.slice(
      endIdx + PERSONALITY_END.length,
    )}`.trim();
  }
  if (!personalityPrompt.trim()) {
    return base;
  }
  const block = `${PERSONALITY_START}\n${personalityPrompt.trim()}\n${PERSONALITY_END}`;
  return base ? `${block}\n\n${base}` : block;
}

async function measureDirectoryBytes(dirPath: string, maxDepth = 4): Promise<number> {
  if (maxDepth < 0 || !existsSync(dirPath)) return 0;
  // On POSIX outside unit tests, native `du -sk` avoids 100k+ sequential JS stat() round-trips.
  if (process.platform !== "win32" && process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    try {
      const { stdout } = await execFileAsync("du", ["-sk", dirPath], { timeout: 10_000 });
      const kb = Number.parseInt(stdout.trim().split(/\s+/)[0] ?? "", 10);
      if (Number.isFinite(kb) && kb >= 0) return kb * 1024;
    } catch {
      // fall back to JS walk
    }
  }
  let total = 0;
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        total += await measureDirectoryBytes(fullPath, maxDepth - 1);
      } else if (entry.isFile()) {
        const info = await stat(fullPath).catch(() => null);
        if (info) total += info.size;
      }
    }
  } catch {
    return total;
  }
  return total;
}

function extractThreadTitle(messages: ReadonlyArray<{ blocks: unknown }>): {
  title: string;
  estimatedBytes: number;
} {
  let estimatedBytes = 0;
  let title = "";
  for (const msg of messages) {
    const serialized = JSON.stringify(msg.blocks ?? []);
    estimatedBytes += Buffer.byteLength(serialized, "utf8");
    if (!title && Array.isArray(msg.blocks)) {
      for (const block of msg.blocks) {
        if (
          block &&
          typeof block === "object" &&
          (block as { kind?: unknown }).kind === "text" &&
          typeof (block as { text?: unknown }).text === "string"
        ) {
          const candidate = ((block as { text: string }).text || "").trim().replace(/\s+/g, " ");
          if (candidate) {
            title = candidate.length > 64 ? `${candidate.slice(0, 64)}…` : candidate;
            break;
          }
        }
      }
    }
  }
  return { title, estimatedBytes };
}

export function invalidateWorkspaceStorageCache(dataDir: string, spaceId?: string): void {
  if (spaceId) {
    const prefix = `${dataDir}::${spaceId}`;
    for (const key of storageSnapshotCache.keys()) {
      if (key === prefix || key.startsWith(`${prefix}::`)) storageSnapshotCache.delete(key);
    }
    return;
  }
  const prefix = `${dataDir}::`;
  for (const key of storageSnapshotCache.keys()) {
    if (key.startsWith(prefix)) storageSnapshotCache.delete(key);
  }
}

export async function collectWorkspaceStorageSnapshot(args: {
  dataDir: string;
  prisma?: PrismaClient;
  userId?: string;
  spaceId: string;
  forceRefresh?: boolean;
  locale?: string;
}): Promise<LoomStorageSnapshot> {
  const locale = resolveLoomLocale(args.locale);
  const cacheKey = `${args.dataDir}::${args.spaceId}::${locale}`;
  const isTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  if (isTest || args.forceRefresh) {
    const snap = await computeWorkspaceStorageSnapshot({ ...args, locale });
    if (!isTest) {
      storageSnapshotCache.set(cacheKey, {
        at: Date.now(),
        data: snap,
      });
    }
    return snap;
  }
  const now = Date.now();
  const cached = storageSnapshotCache.get(cacheKey);
  if (cached && now - cached.at < STORAGE_SNAPSHOT_TTL_MS) {
    return cached.data;
  }
  const runCompute = () => {
    const existing = storageSnapshotInflight.get(cacheKey);
    if (existing) return existing;
    const p = computeWorkspaceStorageSnapshot({ ...args, locale })
      .then((snap) => {
        storageSnapshotCache.set(cacheKey, { at: Date.now(), data: snap });
        return snap;
      })
      .finally(() => {
        storageSnapshotInflight.delete(cacheKey);
      });
    storageSnapshotInflight.set(cacheKey, p);
    return p;
  };
  if (cached && now - cached.at < STORAGE_SNAPSHOT_STALE_MS) {
    void runCompute().catch(() => undefined);
    return cached.data;
  }
  return runCompute();
}

async function computeWorkspaceStorageSnapshot({
  dataDir,
  prisma,
  userId,
  spaceId,
  locale,
}: {
  dataDir: string;
  prisma?: PrismaClient;
  userId?: string;
  spaceId: string;
  locale?: string;
}): Promise<LoomStorageSnapshot> {
  let diskFreeBytes: number | null = null;
  try {
    const fsStats = await statfs(dataDir);
    const bavail = Number(fsStats.bavail);
    const bsize = Number(fsStats.bsize);
    if (Number.isFinite(bavail) && Number.isFinite(bsize)) {
      diskFreeBytes = Math.max(0, Math.round(bavail * bsize));
    }
  } catch {
    diskFreeBytes = null;
  }

  const spaceKey = sanitizeSpaceKey(spaceId);
  const spaceWorkspaceDir = join(dataDir, "loom-workspaces", spaceKey);
  const [
    spaceWorkspacesBytes,
    workflowsBytes,
    personalAssetsBytes,
    personalThumbsBytes,
    designSystemsBytes,
    botHabitsBytes,
    webAuditsBytes,
    settingsFileBytes,
  ] = await Promise.all([
    measureDirectoryBytes(spaceWorkspaceDir, 5),
    measureDirectoryBytes(join(dataDir, "loom-engine", "workflows", spaceKey), 4),
    measureDirectoryBytes(join(dataDir, "loom-engine", "personal-assets", spaceKey), 4),
    measureDirectoryBytes(join(dataDir, "loom-engine", "personal-asset-thumbs", spaceKey), 4),
    measureDirectoryBytes(join(dataDir, "loom-engine", "design-systems", spaceKey), 4),
    measureDirectoryBytes(join(dataDir, "loom-engine", "bot-habits", spaceKey), 4),
    measureDirectoryBytes(join(dataDir, "loom-engine", "web-audits", spaceKey), 4),
    stat(join(dataDir, "loom", "workspace-settings", `${spaceKey}.json`))
      .then((s) => s.size)
      .catch(() => 0),
  ]);

  let workspacesBytes = spaceWorkspacesBytes;
  const appDataBytes =
    workflowsBytes +
    personalAssetsBytes +
    personalThumbsBytes +
    designSystemsBytes +
    botHabitsBytes +
    webAuditsBytes +
    settingsFileBytes;
  let filesBytes = 0;
  let logsBytes = 0;

  const activeRuns: LoomStorageActiveRun[] = [];
  const botUsageMap = new Map<string, LoomStorageBotUsage>();
  const largestThreads: LoomStorageThreadUsage[] = [];

  if (prisma) {
    const queryDb = () =>
      Promise.all([
        prisma.bot.findMany({
          where: { spaceId, archivedAt: null },
          select: { id: true, name: true, color: true, avatarSet: true },
          orderBy: { createdAt: "asc" },
        }),
        prisma.artifact.findMany({
          where: { spaceId },
          select: { id: true, botId: true, size: true },
        }),
        prisma.thread.findMany({
          where: { spaceId },
          select: {
            id: true,
            botId: true,
            bot: { select: { id: true, name: true } },
            _count: { select: { messages: true } },
            messages: {
              select: { blocks: true },
              orderBy: { seq: "desc" },
              take: 120,
            },
          },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.run.findMany({
          where: {
            spaceId,
            status: { in: ["queued", "leased", "running", "waiting_input", "waiting_takeover"] },
          },
          select: {
            id: true,
            botId: true,
            trigger: true,
            status: true,
            startedAt: true,
            createdAt: true,
            bot: { select: { name: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      ]);

    const [spaceBots, artifacts, threads, runs] = userId
      ? await runAsTenant({ userId, spaceId }, queryDb)
      : await queryDb();

    // Measure each active bot directory for per-bot breakdown, while keeping full spaceWorkspaceDir
    // total (which also accounts for archived bots and group-* workspaces).
    const perBotDiskBytes = await Promise.all(
      spaceBots.map(async (bot) => ({
        botId: bot.id,
        bytes: await measureDirectoryBytes(join(spaceWorkspaceDir, sanitizeSpaceKey(bot.id)), 5),
      })),
    );
    const botWorkspaceBytesById = new Map(perBotDiskBytes.map((item) => [item.botId, item.bytes]));
    const attributedWorkspaceBytes = perBotDiskBytes.reduce((sum, item) => sum + item.bytes, 0);
    workspacesBytes = Math.max(spaceWorkspacesBytes, attributedWorkspaceBytes);

    for (const bot of spaceBots) {
      botUsageMap.set(bot.id, {
        botId: bot.id,
        name: bot.name,
        color: bot.color,
        avatarSet: bot.avatarSet,
        fileCount: 0,
        threadCount: 0,
        bytes: botWorkspaceBytesById.get(bot.id) ?? 0,
        percent: 0,
      });
    }

    for (const run of runs) {
      activeRuns.push({
        runId: run.id,
        botId: run.botId,
        botName: run.bot?.name ?? pickLoomText(locale, "助手", "Assistant"),
        trigger: run.trigger,
        status: run.status,
        startedAt: (run.startedAt ?? run.createdAt).toISOString(),
      });
    }

    for (const art of artifacts) {
      const size = Math.max(0, art.size || 0);
      filesBytes += size;
      if (art.botId) {
        const entry = botUsageMap.get(art.botId);
        if (entry) {
          entry.fileCount += 1;
          entry.bytes += size;
        }
      }
    }

    for (const th of threads) {
      const msgCount = th._count.messages;
      const { title, estimatedBytes } = extractThreadTitle(th.messages);
      const threadBytes =
        th.messages.length > 0 && msgCount > th.messages.length
          ? Math.round((estimatedBytes / th.messages.length) * msgCount)
          : estimatedBytes;
      logsBytes += threadBytes;

      const botId = th.botId ?? "";
      const botEntry = botId ? botUsageMap.get(botId) : undefined;
      if (botEntry) {
        botEntry.threadCount += 1;
        botEntry.bytes += threadBytes;
      }

      if (msgCount > 0 || (botEntry && botEntry.fileCount > 0)) {
        largestThreads.push({
          threadId: th.id,
          botId,
          botName: th.bot?.name ?? pickLoomText(locale, "对话", "Chat"),
          title: title || th.bot?.name || pickLoomText(locale, "未命名对话", "Untitled chat"),
          fileCount: botEntry?.fileCount ?? 0,
          messageCount: msgCount,
          bytes: threadBytes,
        });
      }
    }
  }

  const totalBytes = workspacesBytes + filesBytes + logsBytes + appDataBytes;
  const rawCategories: Array<Omit<LoomStorageCategory, "percent">> = [
    {
      key: "workspaces",
      label: pickLoomText(locale, "助手工作区与资产", "Assistant workspaces & assets"),
      bytes: workspacesBytes,
    },
    {
      key: "files",
      label: pickLoomText(locale, "对话文件与产物", "Chat files & artifacts"),
      bytes: filesBytes,
    },
    { key: "logs", label: pickLoomText(locale, "对话记录", "Chat logs"), bytes: logsBytes },
    {
      key: "appData",
      label: pickLoomText(locale, "应用配置与工作流", "App config & workflows"),
      bytes: appDataBytes,
    },
  ];
  const categories: LoomStorageCategory[] = rawCategories.map((cat) => ({
    ...cat,
    percent: totalBytes > 0 ? Math.round((cat.bytes / totalBytes) * 1000) / 10 : 0,
  }));

  const botList = [...botUsageMap.values()];
  const totalBotBytes = botList.reduce((sum, item) => sum + item.bytes, 0);
  const bots = botList
    .map((item) => ({
      ...item,
      percent: totalBotBytes > 0 ? Math.round((item.bytes / totalBotBytes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  largestThreads.sort((a, b) => b.bytes - a.bytes);

  return {
    computedAt: new Date().toISOString(),
    diskFreeBytes,
    totalBytes,
    categories,
    activeRuns,
    bots,
    largestThreads: largestThreads.slice(0, 8),
  };
}
