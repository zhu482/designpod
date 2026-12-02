import type { LoomPersonalAsset } from "../ipc.js";

const ASSET_ID_PATTERN = /pa_[a-zA-Z0-9_-]{6,}/g;
const STEP_HINT_PATTERN = /search_library_assets|use_library_asset|pa_[a-zA-Z0-9_-]{6,}/;
const GENERIC_ASSET_NAME = /^(generated[-_]?image|visual-[a-z0-9-]+|image[-_]?\d*)(\.[a-z0-9]+)?$/i;
const MAX_RECALLED_ASSET_IDS = 12;
const MAX_WALK_DEPTH = 8;
const MAX_WALK_CHARS = 24_000;
const MAX_WALK_KEYS = 60;
const MAX_WALK_ITEMS = 60;

/** Filler tags the knowledge graph refuses to use as a display name. */
const GENERIC_TAGS = new Set([
  "图片",
  "图像",
  "文档",
  "文件",
  "表格",
  "素材",
  "资料",
  "数据",
  "内容",
  "视觉",
  "设计",
  "image",
  "file",
  "document",
  "asset",
  "data",
  "photo",
  "picture",
]);

function rememberAssetId(id: string, ids: string[], seen: Set<string>): void {
  if (ids.length >= MAX_RECALLED_ASSET_IDS || seen.has(id)) return;
  seen.add(id);
  ids.push(id);
}

function collectAssetIds(source: string, ids: string[], seen: Set<string>): void {
  if (ids.length >= MAX_RECALLED_ASSET_IDS || source.length === 0) return;
  const pattern = new RegExp(ASSET_ID_PATTERN.source, "g");
  for (const match of source.matchAll(pattern)) {
    const id = match[0];
    if (!id) continue;
    rememberAssetId(id, ids, seen);
    if (ids.length >= MAX_RECALLED_ASSET_IDS) return;
  }
}

/**
 * Reads tool and step payloads without `JSON.stringify`, which throws on cycles.
 * Depth, key count, and total characters stay bounded so a huge tool result cannot stall the chat.
 */
function boundedStepText(value: unknown): string {
  const seen = new WeakSet<object>();
  const parts: string[] = [];
  let chars = 0;

  const write = (chunk: string) => {
    if (chars >= MAX_WALK_CHARS || chunk.length === 0) return;
    const room = MAX_WALK_CHARS - chars;
    parts.push(chunk.length > room ? chunk.slice(0, room) : chunk);
    chars += Math.min(chunk.length, room);
  };

  const walk = (node: unknown, depth: number) => {
    if (chars >= MAX_WALK_CHARS || depth > MAX_WALK_DEPTH || node == null) return;
    const kind = typeof node;
    if (kind === "string" || kind === "number" || kind === "boolean") {
      write(String(node));
      write("\n");
      return;
    }
    if (kind !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      const limit = Math.min(node.length, MAX_WALK_ITEMS);
      for (let index = 0; index < limit; index += 1) walk(node[index], depth + 1);
      return;
    }
    let count = 0;
    for (const key of Object.keys(node)) {
      if (count >= MAX_WALK_KEYS) break;
      count += 1;
      write(key);
      write("\n");
      try {
        walk((node as { [key: string]: unknown })[key], depth + 1);
      } catch {
        // A throwing getter must not hide the ids already found beside it.
      }
    }
  };

  try {
    walk(value, 0);
  } catch {
    return parts.join("");
  }
  return parts.join("");
}

function graphTag(raw: string): string | undefined {
  const clean = raw.replace(/^#+/, "").trim();
  if (clean.length < 2 || clean.length > 12) return undefined;
  if (GENERIC_TAGS.has(clean.toLowerCase())) return undefined;
  return clean;
}

function graphTags(asset: LoomPersonalAsset): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...asset.tags, ...(asset.aiTags ?? [])]) {
    const tag = graphTag(raw);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

/**
 * Asset ids the assistant cited, reply text first, then library tool steps.
 * Duplicates collapse and the list stops at 12.
 */
export function extractRecalledAssetIds(text: string | undefined, steps?: readonly unknown[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  if (text) collectAssetIds(text, ids, seen);
  for (const step of steps ?? []) {
    if (ids.length >= MAX_RECALLED_ASSET_IDS) break;
    const blob = boundedStepText(step);
    if (!STEP_HINT_PATTERN.test(blob)) continue;
    collectAssetIds(blob, ids, seen);
  }
  return ids;
}

/**
 * Generic generated filenames become the same `tag·tag` label the knowledge graph uses.
 * A name the person set stays as written.
 */
export function resolveChatAssetDisplayName(asset: LoomPersonalAsset): string {
  const raw = asset.name ?? "";
  if (!GENERIC_ASSET_NAME.test(raw.trim())) return raw;
  const tags = graphTags(asset);
  if (tags.length >= 2) return `${tags[0]}·${tags[1]}`;
  if (tags.length === 1) return tags[0] ?? raw;
  return raw;
}
