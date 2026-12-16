import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type { LoomWorkflowDefinition } from "@designpod/canvas-contracts/workflow-graph";
import {
  buildLoomCanvasMapForPrompt,
  extractProjectIdFromPromptText,
  resolveLoomFocusedVisualImages,
} from "@designpod/studio-engine/canvas-context";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import {
  DESIGNPOD_PROJECT_STAGE_LABELS,
  normalizeProjectMeta,
  projectMetaFilePath,
} from "@designpod/studio-engine/project-meta";
import { matchWorkflowsByIntent } from "@designpod/studio-engine/workflows/workflow-match";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { resolveLoomWorkspacePathForRun } from "../tools/run-tools-loom.js";
import { sanitizeSegment } from "../tools/run-tools-loom-shared.js";

const MAX_FOCUSED_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_FOCUSED_IMAGES = 3;
const LIBRARY_SUMMARY_CACHE_TTL_MS = 5_000;
const MAX_LIBRARY_SAMPLE_NAMES = 5;
const MAX_DESIGN_SYSTEM_SAMPLE_NAMES = 3;
const MAX_SAMPLE_NAME_CHARS = 18;

const IMAGE_MIME_BY_EXT: Readonly<Record<string, AgentInputImage["mimeType"]>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

interface LibrarySummaryCacheEntry {
  readonly expiresAt: number;
  readonly summary: string | undefined;
}

interface WorkflowCacheEntry {
  readonly expiresAt: number;
  readonly workflows: readonly LoomWorkflowDefinition[];
}

const librarySummaryCache = new Map<string, LibrarySummaryCacheEntry>();
const workflowSummaryCache = new Map<string, WorkflowCacheEntry>();

export function clearLoomLibrarySummaryCache(): void {
  librarySummaryCache.clear();
  workflowSummaryCache.clear();
}

export function clearLoomTurnContextCaches(): void {
  clearLoomLibrarySummaryCache();
}

function truncateSampleName(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_SAMPLE_NAME_CHARS) return clean;
  return `${clean.slice(0, MAX_SAMPLE_NAME_CHARS - 1)}…`;
}

/**
 * Builds an ultra-compact summary of available Personal Library assets and Design Systems so
 * the assistant reliably remembers existing creative assets without paying full catalog tokens.
 */
export function buildLoomLibrarySummary(
  dataDir: string | undefined,
  spaceId: string,
): string | undefined {
  if (!dataDir) return undefined;
  const spaceKey = sanitizeSegment(spaceId) ?? "default";
  const cacheKey = `${resolve(dataDir)}::${spaceKey}`;
  const now = Date.now();
  const cached = librarySummaryCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.summary;
  }

  let assetCount = 0;
  const sampleNames: string[] = [];
  const assetIndexRefs: string[] = [];
  const topFolderNames: string[] = [];
  const spaceNames: string[] = [];
  let customDsCount = 0;
  let officialDsCount = 0;
  const customDsNames: string[] = [];

  try {
    const engineRoot = join(resolve(dataDir), "loom-engine");
    const personalSqlite = join(
      engineRoot,
      "personal-assets",
      spaceKey,
      "loom-personal-assets.sqlite",
    );
    if (existsSync(personalSqlite)) {
      const store = new LoomPersonalAssetStore(join(engineRoot, "personal-assets", spaceKey));
      try {
        const allItems = store.list().filter((item) => !item.deletedAt);
        for (const sp of store.listSpaces()) {
          const shortSpace = truncateSampleName(sp.name);
          if (shortSpace && !spaceNames.includes(shortSpace) && spaceNames.length < 4) {
            spaceNames.push(shortSpace);
          }
        }
        for (const folder of allItems) {
          if (folder.kind !== "folder" || folder.parentId !== null) continue;
          const shortFolder = truncateSampleName(folder.name);
          if (shortFolder && !topFolderNames.includes(shortFolder) && topFolderNames.length < 6) {
            topFolderNames.push(shortFolder);
          }
        }
        const nonFolderAssets = allItems.filter((asset) => asset.kind !== "folder");
        assetCount = nonFolderAssets.length;
        if (assetCount > 0) {
          const ranked = [...nonFolderAssets].sort(
            (a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || b.createdAt - a.createdAt,
          );
          const seen = new Set<string>();
          for (const asset of ranked) {
            const shortName = truncateSampleName(asset.name);
            if (!shortName) continue;
            if (!seen.has(shortName)) {
              seen.add(shortName);
              if (sampleNames.length < MAX_LIBRARY_SAMPLE_NAMES) {
                sampleNames.push(shortName);
              }
            }
            if (assetIndexRefs.length < 8) {
              assetIndexRefs.push(`${shortName}[${asset.kind}:personal-asset:${asset.id}]`);
            }
            if (sampleNames.length >= MAX_LIBRARY_SAMPLE_NAMES && assetIndexRefs.length >= 8) break;
          }
        }
      } finally {
        store.close();
      }
    }

    const dsDir = join(engineRoot, "design-systems", spaceKey);
    if (existsSync(join(dsDir, "index.json")) || existsSync(join(dsDir, "items"))) {
      const dsStore = new LoomDesignSystemStore(dsDir);
      const { assets } = dsStore.list();
      const seenDs = new Set<string>();
      for (const item of assets) {
        const isOfficial = item.isPreset || item.source === "official" || item.source === "preset";
        if (isOfficial) {
          officialDsCount += 1;
        } else {
          customDsCount += 1;
          if (customDsNames.length < MAX_DESIGN_SYSTEM_SAMPLE_NAMES) {
            const shortName = truncateSampleName(item.name);
            if (shortName && !seenDs.has(shortName)) {
              seenDs.add(shortName);
              customDsNames.push(shortName);
            }
          }
        }
      }
    }
  } catch {
    return undefined;
  }

  const parts: string[] = [];
  if (assetCount > 0 || customDsCount > 0 || topFolderNames.length > 0) {
    const personalBits: string[] = [];
    if (assetCount > 0) {
      const sampleText =
        sampleNames.length > 0
          ? `（${sampleNames.join("、")}${assetCount > sampleNames.length ? "等" : ""}）`
          : "";
      personalBits.push(`${assetCount} 份资产${sampleText}`);
    }
    if (topFolderNames.length > 0) {
      personalBits.push(`目录：${topFolderNames.join(" / ")}`);
    }
    if (spaceNames.length > 1) {
      personalBits.push(`空间：${spaceNames.join(" / ")}`);
    }
    if (customDsCount > 0) {
      const customText =
        customDsNames.length > 0
          ? `（${customDsNames.join("、")}${customDsCount > customDsNames.length ? "等" : ""}）`
          : "";
      personalBits.push(`${customDsCount} 套自建设计规范${customText}`);
    }
    const indexHint =
      assetIndexRefs.length > 0 ? `；可直接预览/复用：${assetIndexRefs.join("、")}` : "";
    parts.push(`个人资产库（调 loom_library）：${personalBits.join("，")}${indexHint}`);
  }
  if (officialDsCount > 0) {
    parts.push(
      `公共灵感库（调 loom_inspiration）：含 ${officialDsCount} 套官方设计规范及视觉/网页/样页/图表与日报`,
    );
  }

  const summary =
    parts.length > 0
      ? `<loom-library-summary>\n${parts.join("；")}。\n</loom-library-summary>`
      : undefined;
  librarySummaryCache.set(cacheKey, {
    expiresAt: now + LIBRARY_SUMMARY_CACHE_TTL_MS,
    summary,
  });
  return summary;
}

export interface WorkspaceBrowserPreference {
  readonly defaultBrowser: "builtin" | "user_chrome" | "auto";
  readonly userChromeCdp?: string;
}

export function readWorkspaceBrowserPreference(
  dataDir: string | undefined,
  spaceId: string,
): WorkspaceBrowserPreference {
  if (!dataDir) return { defaultBrowser: "builtin" };
  const spaceKey = sanitizeSegment(spaceId) ?? "default";
  const settingsFile = join(resolve(dataDir), "loom", "workspace-settings", `${spaceKey}.json`);
  if (!existsSync(settingsFile)) return { defaultBrowser: "builtin" };
  try {
    const parsed = JSON.parse(readFileSync(settingsFile, "utf8")) as {
      browserProfiles?: { defaultBrowser?: unknown; userChromeCdp?: unknown };
    };
    const bp = parsed?.browserProfiles;
    const defaultBrowser =
      bp?.defaultBrowser === "user_chrome" ||
      bp?.defaultBrowser === "auto" ||
      bp?.defaultBrowser === "builtin"
        ? bp.defaultBrowser
        : "builtin";
    const userChromeCdp =
      typeof bp?.userChromeCdp === "string" && bp.userChromeCdp.trim()
        ? bp.userChromeCdp.trim()
        : undefined;
    return {
      defaultBrowser,
      ...(userChromeCdp ? { userChromeCdp } : {}),
    };
  } catch {
    return { defaultBrowser: "builtin" };
  }
}

function formatBrowserPreferenceNote(pref: WorkspaceBrowserPreference): string | undefined {
  if (pref.defaultBrowser === "user_chrome") {
    return "默认浏览器偏好：用户已设置默认使用「我的 Chrome（CDP）」。凡是网页浏览/搜索/操作任务，优先直接调用 `loom_user_chrome` 接管用户本机 Chrome（仅当用户在画布聚焦了内置浏览器卡片或明确要求放到画布预览时，才使用 `loom_browser_*`）。";
  }
  if (pref.defaultBrowser === "auto") {
    return "默认浏览器偏好：按场景自动选择——需要复用用户已登录站点或操作用户已开标签页时优先使用 `loom_user_chrome`；画布预览、灵感采集或网页 QA 时使用 `loom_browser_*`。";
  }
  return undefined;
}

function resolveActiveProjectIdSync(workspacePath: string, requestedProjectId?: string): string {
  const cleanRequested =
    requestedProjectId && /^[a-zA-Z0-9_-]{1,64}$/.test(requestedProjectId.trim())
      ? requestedProjectId.trim()
      : "";
  if (cleanRequested) return cleanRequested;
  const indexPath = join(workspacePath, ".loom", "projects.json");
  if (!existsSync(indexPath)) return "default";
  try {
    const parsed = JSON.parse(readFileSync(indexPath, "utf8")) as { activeProjectId?: unknown };
    if (
      typeof parsed?.activeProjectId === "string" &&
      /^[a-zA-Z0-9_-]{1,64}$/.test(parsed.activeProjectId.trim())
    ) {
      return parsed.activeProjectId.trim();
    }
  } catch {
    // Fallback to default project on parse error.
  }
  return "default";
}

export function buildLoomProjectMetaNote(
  workspacePath: string | undefined,
  requestedProjectId?: string,
): string | undefined {
  if (!workspacePath || !existsSync(workspacePath)) return undefined;
  const projectId = resolveActiveProjectIdSync(workspacePath, requestedProjectId);
  const metaPath = projectMetaFilePath(workspacePath, projectId);
  if (!existsSync(metaPath)) return undefined;
  try {
    const rawObj = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, unknown>;
    const meta = normalizeProjectMeta(rawObj, projectId);
    const stageLabel = DESIGNPOD_PROJECT_STAGE_LABELS[meta.stage] ?? meta.stage;
    const rawDsId =
      typeof rawObj?.designSystemId === "string" && rawObj.designSystemId.trim()
        ? rawObj.designSystemId.trim()
        : undefined;
    const rawDsName =
      typeof rawObj?.designSystemName === "string" && rawObj.designSystemName.trim()
        ? rawObj.designSystemName.trim()
        : undefined;
    const parts: string[] = [];
    if (meta.stage !== "brief" || meta.brief.goal || meta.brief.audience || meta.brief.styleNotes) {
      parts.push(`阶段：${stageLabel}`);
    }
    if (meta.brief.goal) parts.push(`目标：${meta.brief.goal}`);
    if (meta.brief.audience) parts.push(`受众：${meta.brief.audience}`);
    if (meta.brief.styleNotes) parts.push(`风格要求：${meta.brief.styleNotes}`);
    if (rawDsId || rawDsName) {
      parts.push(`默认设计规范：${rawDsName ?? rawDsId}${rawDsId ? ` (id: ${rawDsId})` : ""}`);
    }
    const activeDecisions = meta.decisions
      .filter((d) => d.status !== "deprecated")
      .slice(-3)
      .map((d) => d.summary);
    if (activeDecisions.length > 0) {
      parts.push(`近期决策：${activeDecisions.join("；")}`);
    }
    const openTodos = meta.todos
      .filter((t) => !t.done)
      .slice(0, 3)
      .map((t) => t.text);
    if (openTodos.length > 0) {
      parts.push(`待办：${openTodos.join("；")}`);
    }
    const recentDeliverables = meta.deliverables
      .slice(-4)
      .map((d) => `${d.title}(${d.kind}${d.filePath ? `:${d.filePath}` : ""})`);
    if (recentDeliverables.length > 0) {
      parts.push(`已定稿锚点产出：${recentDeliverables.join("、")}`);
    }
    if (parts.length === 0) return undefined;
    const body = parts.join("\n");
    const clipped = body.length > 640 ? `${body.slice(0, 637)}…` : body;
    return `<loom-project-meta project="${projectId}">\n${clipped}\n</loom-project-meta>`;
  } catch {
    return undefined;
  }
}

export function buildLoomWorkflowHint(
  dataDir: string | undefined,
  spaceId: string,
  promptText: string,
): string | undefined {
  if (!dataDir) return undefined;
  const spaceKey = sanitizeSegment(spaceId) ?? "default";
  const workflowDir = join(resolve(dataDir), "loom-engine", "workflows", spaceKey);
  const now = Date.now();
  const cacheKey = `${resolve(dataDir)}::${spaceKey}`;
  const cached = workflowSummaryCache.get(cacheKey);

  let workflows: readonly LoomWorkflowDefinition[];
  if (cached && cached.expiresAt > now) {
    workflows = cached.workflows;
  } else {
    if (!existsSync(workflowDir)) {
      workflowSummaryCache.set(cacheKey, {
        expiresAt: now + LIBRARY_SUMMARY_CACHE_TTL_MS,
        workflows: [],
      });
      return undefined;
    }
    try {
      const store = new LoomWorkflowStore(workflowDir);
      workflows = store.list();
      workflowSummaryCache.set(cacheKey, {
        expiresAt: now + LIBRARY_SUMMARY_CACHE_TTL_MS,
        workflows,
      });
    } catch {
      return undefined;
    }
  }

  if (workflows.length === 0) return undefined;
  const trimmedPrompt = promptText.trim();
  const matches = trimmedPrompt ? matchWorkflowsByIntent(workflows, trimmedPrompt) : [];
  if (matches.length > 0) {
    const topList = matches
      .slice(0, 2)
      .map((m) => `「${m.name}」(id: ${m.workflowId}, score=${m.score})`)
      .join("、");
    return `<loom-workflow-hint>\n命中已保存工作流：${topList}（如需直接执行或查看节点详情，可调用 loom_workflow）。\n</loom-workflow-hint>`;
  }

  const sampleNames = workflows
    .slice(0, 3)
    .map((item) => item.name)
    .join("、");
  return `<loom-workflow-hint>\n当前空间共有 ${workflows.length} 条已保存工作流（如：${sampleNames}${workflows.length > 3 ? "等" : ""}），需要复用自动化流程时可查 loom_workflow(action="list")。\n</loom-workflow-hint>`;
}

export function buildLoomDelegationContextNote(options: {
  dataDir?: string;
  spaceId: string;
  botId: string;
  groupId?: string | null;
  requestedProjectId?: string;
}): string | undefined {
  const workspacePath = resolveLoomWorkspacePathForRun(
    options.dataDir,
    options.spaceId,
    options.botId,
    options.groupId,
  );
  const parts: string[] = [];
  if (workspacePath && existsSync(workspacePath)) {
    const projectId = resolveActiveProjectIdSync(workspacePath, options.requestedProjectId);
    parts.push(`当前活跃项目：${projectId}`);
    const metaNote = buildLoomProjectMetaNote(workspacePath, projectId);
    if (metaNote) parts.push(metaNote);
    const canvasMap = buildLoomCanvasMapForPrompt(workspacePath, projectId);
    if (canvasMap) {
      parts.push(canvasMap.length > 600 ? `${canvasMap.slice(0, 597)}…` : canvasMap);
    }
  }
  const librarySummary = buildLoomLibrarySummary(options.dataDir, options.spaceId);
  if (librarySummary) parts.push(librarySummary);
  if (parts.length === 0) return undefined;
  return `[Loom 协作上下文]\n${parts.join("\n")}`;
}

export interface LoomTurnContext {
  canvasMap?: string;
  librarySummary?: string;
  browserPreference?: string;
  projectMetaNote?: string;
  workflowHint?: string;
  focusedImages: AgentInputImage[];
}

export function loadLoomTurnContext(options: {
  dataDir?: string;
  spaceId: string;
  botId: string;
  groupId?: string | null;
  promptText: string;
  includeVisualImages: boolean;
  maxVisualImages?: number;
}): LoomTurnContext {
  const librarySummary = buildLoomLibrarySummary(options.dataDir, options.spaceId);
  const browserPreference = formatBrowserPreferenceNote(
    readWorkspaceBrowserPreference(options.dataDir, options.spaceId),
  );
  const workflowHint = buildLoomWorkflowHint(options.dataDir, options.spaceId, options.promptText);
  const workspacePath = resolveLoomWorkspacePathForRun(
    options.dataDir,
    options.spaceId,
    options.botId,
    options.groupId,
  );
  if (!workspacePath || !existsSync(workspacePath)) {
    return {
      focusedImages: [],
      ...(librarySummary ? { librarySummary } : {}),
      ...(browserPreference ? { browserPreference } : {}),
      ...(workflowHint ? { workflowHint } : {}),
    };
  }

  try {
    const requestedProjectId = extractProjectIdFromPromptText(options.promptText);
    const canvasMap = buildLoomCanvasMapForPrompt(workspacePath, requestedProjectId) ?? undefined;
    const projectMetaNote = buildLoomProjectMetaNote(workspacePath, requestedProjectId);
    const budget = options.includeVisualImages
      ? Math.max(0, Math.min(MAX_FOCUSED_IMAGES, options.maxVisualImages ?? MAX_FOCUSED_IMAGES))
      : 0;
    const focusedImages: AgentInputImage[] = [];

    if (budget > 0) {
      const imagePaths = resolveLoomFocusedVisualImages(workspacePath, requestedProjectId);
      for (const filePath of imagePaths) {
        if (focusedImages.length >= budget) break;
        const mimeType = IMAGE_MIME_BY_EXT[extname(filePath).toLowerCase()];
        if (!mimeType) continue;
        try {
          const stat = statSync(filePath);
          if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_FOCUSED_IMAGE_BYTES) continue;
          const bytes = readFileSync(filePath);
          focusedImages.push({
            name: basename(filePath) || "canvas-focus.png",
            mimeType,
            data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          });
        } catch {
          // Best-effort per image: skip unreadable files without breaking the turn.
        }
      }
    }

    return {
      ...(canvasMap ? { canvasMap } : {}),
      ...(librarySummary ? { librarySummary } : {}),
      ...(browserPreference ? { browserPreference } : {}),
      ...(projectMetaNote ? { projectMetaNote } : {}),
      ...(workflowHint ? { workflowHint } : {}),
      focusedImages,
    };
  } catch {
    return {
      focusedImages: [],
      ...(librarySummary ? { librarySummary } : {}),
      ...(browserPreference ? { browserPreference } : {}),
      ...(workflowHint ? { workflowHint } : {}),
    };
  }
}
