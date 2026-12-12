import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { sanitizeLoomSegment } from "./atomic-fs.js";

/** Exact markers written by `apps/api/src/loom/loom-workspace-settings.ts` into legacy bot instructions. */
export const WORKSPACE_PERSONALITY_START_MARKER = "<!-- loom-workspace-personality:start -->";
export const WORKSPACE_PERSONALITY_END_MARKER = "<!-- loom-workspace-personality:end -->";
const LEGACY_UPPERCASE_START_MARKER = "<!-- DESIGNPOD_WORKSPACE_PERSONALITY:START -->";
const LEGACY_UPPERCASE_END_MARKER = "<!-- DESIGNPOD_WORKSPACE_PERSONALITY:END -->";

export interface LoomWorkspaceMediaOverridesView {
  readonly enabled: boolean;
  readonly defaultImageModel?: string | null;
  readonly defaultVideoModel?: string | null;
  readonly defaultMusicModel?: string | null;
  readonly fallbackImageModels?: readonly string[];
  readonly fallbackVideoModels?: readonly string[];
  readonly fallbackMusicModels?: readonly string[];
}

export interface LoomWorkspaceBrowserProfilesView {
  readonly defaultBrowser: "builtin" | "user_chrome" | "auto";
  readonly userChromeCdp: string;
  readonly isolationMode: "shared" | "per_bot";
  readonly persistCookies: boolean;
  readonly blockPopups: boolean;
}

export interface LoomWorkspaceBotDefaultsView {
  readonly replyMode: "chat" | "messages";
  readonly computerMode: "team" | "dedicated";
  readonly notifyOnFinish: boolean;
  readonly dailyCheckIns: boolean;
  readonly defaultInstructions: string;
}

function sanitizeModelId(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function sanitizeModelList(raw: unknown, exclude?: string | null): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed === exclude || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 8) break;
  }
  return out;
}

function readWorkspaceSettingsJson(
  dataDir: string | undefined,
  spaceId: string | undefined,
): Record<string, unknown> | null {
  if (!dataDir?.trim() || !spaceId?.trim()) return null;
  const filePath = join(
    resolve(dataDir),
    "loom",
    "workspace-settings",
    `${sanitizeLoomSegment(spaceId)}.json`,
  );
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Strips any previously baked-in static workspace personality block (`<!-- loom-workspace-personality:start --> ...`)
 * from a bot's stored `instructions` so runtime turn assembly can inject the single live truth source
 * without double-injection or stale conflicts.
 */
export function stripLegacyWorkspacePersonalityBlock(
  instructions: string | null | undefined,
): string {
  if (!instructions) return "";
  let text = instructions;
  for (const [start, end] of [
    [WORKSPACE_PERSONALITY_START_MARKER, WORKSPACE_PERSONALITY_END_MARKER],
    [LEGACY_UPPERCASE_START_MARKER, LEGACY_UPPERCASE_END_MARKER],
  ] as const) {
    const startIdx = text.indexOf(start);
    const endIdx = text.indexOf(end);
    if (startIdx >= 0 && endIdx > startIdx) {
      const before = text.slice(0, startIdx).trimEnd();
      const after = text.slice(endIdx + end.length).trimStart();
      text = [before, after].filter(Boolean).join("\n\n");
    }
  }
  return text.trim();
}

/**
 * Single read-only truth source for per-space media model overrides (`workspace-settings/<spaceId>.json`).
 * Used consistently by `apps/api` (canvas buttons, workflows) and `apps/worker` (`loom_generate_media`, `loom_generate_artifact`).
 */
export function readWorkspaceMediaOverrides(
  dataDir: string | undefined,
  spaceId: string | undefined,
): LoomWorkspaceMediaOverridesView | null {
  const parsed = readWorkspaceSettingsJson(dataDir, spaceId);
  const raw = parsed?.mediaOverrides;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const defaultImageModel = sanitizeModelId(obj.defaultImageModel);
  const defaultVideoModel = sanitizeModelId(obj.defaultVideoModel);
  const defaultMusicModel = sanitizeModelId(obj.defaultMusicModel);
  return {
    enabled,
    defaultImageModel,
    defaultVideoModel,
    defaultMusicModel,
    fallbackImageModels: sanitizeModelList(obj.fallbackImageModels, defaultImageModel),
    fallbackVideoModels: sanitizeModelList(obj.fallbackVideoModels, defaultVideoModel),
    fallbackMusicModels: sanitizeModelList(obj.fallbackMusicModels, defaultMusicModel),
  };
}

/**
 * Single read-only truth source for per-space browser profile policy (`workspace-settings/<spaceId>.json`),
 * shared across both `apps/api` and `apps/worker` so Worker AI browser runs honor Settings toggles.
 */
export function readWorkspaceBrowserProfiles(
  dataDir: string | undefined,
  spaceId: string | undefined,
): LoomWorkspaceBrowserProfilesView {
  const parsed = readWorkspaceSettingsJson(dataDir, spaceId);
  const raw = parsed?.browserProfiles;
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const defaultBrowser =
    obj.defaultBrowser === "user_chrome" || obj.defaultBrowser === "auto"
      ? obj.defaultBrowser
      : "builtin";
  return {
    defaultBrowser,
    userChromeCdp: typeof obj.userChromeCdp === "string" ? obj.userChromeCdp.trim() : "",
    isolationMode: obj.isolationMode === "shared" ? "shared" : "per_bot",
    persistCookies: typeof obj.persistCookies === "boolean" ? obj.persistCookies : true,
    blockPopups: typeof obj.blockPopups === "boolean" ? obj.blockPopups : true,
  };
}

/**
 * Single read-only truth source for per-space default bot settings (`workspace-settings/<spaceId>.json`),
 * used by `bots.create`, `spawnBot`, and template/import bot creation.
 */
export function readWorkspaceBotDefaults(
  dataDir: string | undefined,
  spaceId: string | undefined,
): LoomWorkspaceBotDefaultsView {
  const parsed = readWorkspaceSettingsJson(dataDir, spaceId);
  const raw = parsed?.botDefaults;
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    replyMode: obj.replyMode === "messages" ? "messages" : "chat",
    computerMode: obj.computerMode === "dedicated" ? "dedicated" : "team",
    notifyOnFinish: typeof obj.notifyOnFinish === "boolean" ? obj.notifyOnFinish : true,
    dailyCheckIns: typeof obj.dailyCheckIns === "boolean" ? obj.dailyCheckIns : false,
    defaultInstructions:
      typeof obj.defaultInstructions === "string" ? obj.defaultInstructions.trim() : "",
  };
}

/**
 * Dynamically formats the space's global personality settings into a system prompt block.
 * Injected live at turn assembly so editing global personality immediately takes effect for all bots.
 */
export function readWorkspacePersonalityPrompt(
  dataDir: string | undefined,
  spaceId: string | undefined,
): string {
  const parsed = readWorkspaceSettingsJson(dataDir, spaceId);
  const raw = parsed?.personality;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "";
  const p = raw as Record<string, unknown>;
  const lines: string[] = [];

  if (p.tone === "concise") {
    lines.push("- 回复保持简明扼要、直接给结论，不赘述寒暄。");
  } else if (p.tone === "warm") {
    lines.push("- 语气友好温和、有协作感，适度解释推理过程。");
  } else if (p.tone === "direct") {
    lines.push("- 专业客观、结构化输出要点、明确指出风险与可行性。");
  } else if (p.tone === "creative") {
    lines.push("- 善用类比、创意视角和生动例子来表达方案。");
  }

  if (p.verbosity === "short") {
    lines.push("- 篇幅控制紧凑，优先用短段落和 3~5 条以内的重点列表。");
  } else if (p.verbosity === "detailed") {
    lines.push("- 给出完整上下文、推导依据与可执行细节。");
  }

  if (p.language === "zh-CN") {
    lines.push("- 默认使用自然流畅的简体中文回复（代码与专有名词除外）。");
  } else if (p.language === "en") {
    lines.push("- Reply in clear English unless explicitly asked otherwise.");
  }

  const custom = typeof p.customInstructions === "string" ? p.customInstructions.trim() : "";
  if (custom) {
    lines.push(custom);
  }
  return lines.join("\n");
}

interface CliConfigSnapshotCache {
  mtimeMs: number | null;
  disabledCredentialIds: ReadonlySet<string>;
  disabledCliProviders: ReadonlySet<string>;
}

const cliConfigCache = new Map<string, CliConfigSnapshotCache>();

function cliConfigPath(dataDir: string): string {
  return join(resolve(dataDir), "loom-engine", "loom-cli-config.json");
}

function loadCliConfigCached(dataDir: string | undefined): CliConfigSnapshotCache {
  const empty: CliConfigSnapshotCache = {
    mtimeMs: null,
    disabledCredentialIds: new Set(),
    disabledCliProviders: new Set(),
  };
  if (!dataDir?.trim()) return empty;
  const filePath = cliConfigPath(dataDir);
  let mtimeMs: number | null = null;
  try {
    mtimeMs = statSync(filePath).mtimeMs;
  } catch {
    cliConfigCache.delete(filePath);
    return empty;
  }
  const cached = cliConfigCache.get(filePath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return cached;
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as {
      disabledCredentialIds?: unknown;
      providers?: Record<string, { enabled?: unknown }>;
    };
    const disabledCredentialIds = new Set<string>(
      Array.isArray(parsed?.disabledCredentialIds)
        ? parsed.disabledCredentialIds
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        : [],
    );
    const disabledCliProviders = new Set<string>();
    if (parsed?.providers && typeof parsed.providers === "object") {
      for (const [providerId, entry] of Object.entries(parsed.providers)) {
        if (entry && typeof entry === "object" && entry.enabled === false) {
          disabledCliProviders.add(providerId.trim().toLowerCase());
        }
      }
    }
    const next: CliConfigSnapshotCache = {
      mtimeMs,
      disabledCredentialIds,
      disabledCliProviders,
    };
    cliConfigCache.set(filePath, next);
    return next;
  } catch {
    return empty;
  }
}

/**
 * Returns the `mtimeMs` of `loom-cli-config.json` (or null if absent) for cheap cross-process
 * invalidation of warmed ACP CLI pools and CLI readiness caches when configs change.
 */
export function readCliConfigMtimeMs(dataDir: string | undefined): number | null {
  if (!dataDir?.trim()) return null;
  try {
    return statSync(cliConfigPath(dataDir)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Fast, mtime-cached reader of `disabledCredentialIds` from `loom-cli-config.json`.
 */
export function readDisabledCredentialIdsFromDisk(
  dataDir: string | undefined,
): ReadonlySet<string> {
  return loadCliConfigCached(dataDir).disabledCredentialIds;
}

/**
 * Fast, mtime-cached reader of disabled local CLI provider IDs (`providers[id].enabled === false`)
 * from `loom-cli-config.json`, enforced consistently across API, Worker chat, and Media engine.
 */
export function readDisabledCliProvidersFromDisk(dataDir: string | undefined): ReadonlySet<string> {
  return loadCliConfigCached(dataDir).disabledCliProviders;
}
