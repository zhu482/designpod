import type { LoomCanvasFileInfo } from "./types";

export interface DedupedProjectFile {
  readonly file: LoomCanvasFileInfo;
  readonly duplicatePaths: readonly string[];
  readonly duplicateCount: number;
  readonly totalRefsCount: number;
}

const HASH_ONLY_NAME_RE = /^(?:[0-9a-f]{12,}|[a-z0-9]{18,})(?:\.[a-z0-9]{1,8})?$/i;
const AUTO_GENERATED_NAME_RE =
  /^(?:inspiration(?:-[a-z]+)?-\d+|canvas-(?:copy|web|ppt|page|basic-[a-z]+)-|ppt-img-|basic-(?:text|sketch|page)-)/i;

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function fileLeaf(filePath: string): string {
  return normalizePath(filePath).split("/").filter(Boolean).at(-1) ?? filePath;
}

function directoryRank(filePath: string): number {
  const norm = normalizePath(filePath).toLowerCase();
  if (norm.startsWith("outputs/")) return 0;
  if (norm.startsWith("sources/")) return 1;
  if (norm.startsWith("inputs/uploads/")) return 2;
  if (norm.startsWith("inputs/assets/")) return 3;
  if (norm.startsWith("inputs/collected/")) return 4;
  if (norm.startsWith("inputs/attachments/")) return 5;
  if (norm.startsWith("inputs/")) return 6;
  if (norm.startsWith("assets/")) return 7;
  if (norm.startsWith("chat-sync/outputs/")) return 8;
  if (norm.startsWith("chat-sync/")) return 9;
  return 10;
}

function isReadableTitle(file: LoomCanvasFileInfo): boolean {
  const candidate = (file.title?.trim() || fileLeaf(file.path)).replace(/^\d{10,14}[-_]+/, "");
  if (!candidate) return false;
  if (HASH_ONLY_NAME_RE.test(candidate)) return false;
  if (AUTO_GENERATED_NAME_RE.test(candidate)) return false;
  return true;
}

function dedupKindBucket(file: LoomCanvasFileInfo): string {
  const lower = file.path.toLowerCase();
  const mime = (file.mimeType || "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lower)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(lower)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower)) return "audio";
  if (file.isPresentation || /\.(pptx?|key|odp)$/i.test(lower)) return "presentation";
  if (/\.html?$/i.test(lower)) return "html";
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return "sketch";
  if (/\.(?:timeline|video-edit)\.json$/i.test(lower)) return "timeline";
  if (/\.(?:md|markdown|txt)$/i.test(lower)) return "text";
  if (/\.pdf$/i.test(lower)) return "pdf";
  return "other";
}

function buildDedupGroupKey(file: LoomCanvasFileInfo): string {
  const explicitKey = file.dedupKey?.trim();
  if (explicitKey) return `dedup:${explicitKey}`;
  const hash = file.contentHash?.trim().toLowerCase();
  if (hash) return `hash:${dedupKindBucket(file)}:${hash}`;
  return `path:${normalizePath(file.path)}`;
}

function compareRepresentativePriority(
  a: LoomCanvasFileInfo,
  b: LoomCanvasFileInfo,
  fileReferences: Readonly<Record<string, readonly string[]>>,
): number {
  const refsA = fileReferences[a.path]?.length ?? 0;
  const refsB = fileReferences[b.path]?.length ?? 0;
  if (refsA !== refsB) return refsB - refsA;

  const readableA = isReadableTitle(a) ? 0 : 1;
  const readableB = isReadableTitle(b) ? 0 : 1;
  if (readableA !== readableB) return readableA - readableB;

  const dirDiff = directoryRank(a.path) - directoryRank(b.path);
  if (dirDiff !== 0) return dirDiff;

  if (a.size !== b.size) return b.size - a.size;
  if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
  return a.path.localeCompare(b.path);
}

/**
 * Deduplicates workspace files by semantic starter key (`dedupKey`) or exact
 * byte hash (`contentHash`) within the same file kind.
 *
 * Preserves the input ordering of winning representatives while tracking all
 * collapsed `duplicatePaths` and aggregated canvas `totalRefsCount` so locate
 * and delete operations stay consistent without resurrecting duplicate copies.
 */
export function dedupeProjectFiles(
  files: readonly LoomCanvasFileInfo[],
  fileReferences: Readonly<Record<string, readonly string[]>> = {},
): DedupedProjectFile[] {
  if (files.length === 0) return [];

  const groups = new Map<string, LoomCanvasFileInfo[]>();
  const keyOrder: string[] = [];

  for (const file of files) {
    const key = buildDedupGroupKey(file);
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
      keyOrder.push(key);
    }
    bucket.push(file);
  }

  const deduped: DedupedProjectFile[] = [];
  for (const key of keyOrder) {
    const members = groups.get(key)!;
    if (members.length === 1) {
      const only = members[0]!;
      deduped.push({
        file: only,
        duplicatePaths: [only.path],
        duplicateCount: 1,
        totalRefsCount: fileReferences[only.path]?.length ?? 0,
      });
      continue;
    }

    const sortedMembers = [...members].sort((a, b) =>
      compareRepresentativePriority(a, b, fileReferences),
    );
    const primary = sortedMembers[0]!;
    const duplicatePaths = sortedMembers.map((item) => item.path);
    const seenNodeIds = new Set<string>();
    let totalRefsCount = 0;
    for (const member of sortedMembers) {
      const refs = fileReferences[member.path];
      if (!refs || refs.length === 0) continue;
      for (const nodeId of refs) {
        if (!seenNodeIds.has(nodeId)) {
          seenNodeIds.add(nodeId);
          totalRefsCount += 1;
        }
      }
    }

    deduped.push({
      file: primary,
      duplicatePaths,
      duplicateCount: duplicatePaths.length,
      totalRefsCount,
    });
  }

  return deduped;
}

export function expandDedupedDeletePaths(
  primaryPaths: readonly string[],
  dedupedEntries: readonly DedupedProjectFile[],
): string[] {
  const byPrimary = new Map<string, readonly string[]>();
  for (const entry of dedupedEntries) {
    byPrimary.set(entry.file.path, entry.duplicatePaths);
  }
  const expanded: string[] = [];
  const seen = new Set<string>();
  for (const path of primaryPaths) {
    const groupPaths = byPrimary.get(path) ?? [path];
    for (const candidate of groupPaths) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        expanded.push(candidate);
      }
    }
  }
  return expanded;
}
