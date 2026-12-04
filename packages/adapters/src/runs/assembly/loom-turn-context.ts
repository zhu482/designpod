import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import {
  buildLoomCanvasMapForPrompt,
  extractProjectIdFromPromptText,
  resolveLoomFocusedVisualImages,
} from "@loom/engine/canvas-context";
import { LoomDesignSystemStore } from "@loom/engine/design-system";
import { LoomPersonalAssetStore } from "@loom/engine/personal-assets-store";
import type { AgentInputImage } from "@opendesignbot/adapter-kit";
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

const librarySummaryCache = new Map<string, LibrarySummaryCacheEntry>();

export function clearLoomLibrarySummaryCache(): void {
  librarySummaryCache.clear();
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
      const nonFolderAssets = store.list().filter((asset) => asset.kind !== "folder");
      assetCount = nonFolderAssets.length;
      if (assetCount > 0) {
        const ranked = [...nonFolderAssets].sort(
          (a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || b.createdAt - a.createdAt,
        );
        const seen = new Set<string>();
        for (const asset of ranked) {
          const shortName = truncateSampleName(asset.name);
          if (!shortName || seen.has(shortName)) continue;
          seen.add(shortName);
          sampleNames.push(shortName);
          if (sampleNames.length >= MAX_LIBRARY_SAMPLE_NAMES) break;
        }
      }
    }

    const dsDir = join(engineRoot, "design-systems", spaceKey);
    if (existsSync(join(dsDir, "index.json")) || existsSync(join(dsDir, "items"))) {
      const dsStore = new LoomDesignSystemStore(dsDir);
      const { assets } = dsStore.list();
      const seenDs = new Set<string>();
      for (const item of assets) {
        const isOfficial =
          item.isPreset || item.source === "official" || item.source === "preset";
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
  if (assetCount > 0) {
    const sampleText =
      sampleNames.length > 0
        ? `（${sampleNames.join("、")}${assetCount > sampleNames.length ? "等" : ""}）`
        : "";
    parts.push(`个人素材库：${assetCount} 份资产${sampleText}，需要复用时调 loom_search_library_assets`);
  }
  if (customDsCount > 0 || officialDsCount > 0) {
    if (customDsCount > 0 && officialDsCount > 0) {
      const customText =
        customDsNames.length > 0
          ? `（${customDsNames.join("、")}${customDsCount > customDsNames.length ? "等" : ""}）`
          : "";
      parts.push(
        `设计规范：${customDsCount} 套自建${customText} + ${officialDsCount} 套官方库，需要风格规范时调 loom_design_system`,
      );
    } else if (customDsCount > 0) {
      const customText =
        customDsNames.length > 0
          ? `（${customDsNames.join("、")}${customDsCount > customDsNames.length ? "等" : ""}）`
          : "";
      parts.push(`设计规范：${customDsCount} 套自建${customText}，需要风格规范时调 loom_design_system`);
    } else {
      parts.push(`设计规范：${officialDsCount} 套官方库，需要风格规范时调 loom_design_system`);
    }
  }

  const summary =
    parts.length > 0 ? `<loom-library-summary>\n${parts.join("；")}。\n</loom-library-summary>` : undefined;
  librarySummaryCache.set(cacheKey, {
    expiresAt: now + LIBRARY_SUMMARY_CACHE_TTL_MS,
    summary,
  });
  return summary;
}

export interface LoomTurnContext {
  canvasMap?: string;
  librarySummary?: string;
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
    };
  }

  try {
    const requestedProjectId = extractProjectIdFromPromptText(options.promptText);
    const canvasMap = buildLoomCanvasMapForPrompt(workspacePath, requestedProjectId) ?? undefined;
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
      focusedImages,
    };
  } catch {
    return {
      focusedImages: [],
      ...(librarySummary ? { librarySummary } : {}),
    };
  }
}
