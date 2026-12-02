/**
 * Offline Figma `.fig` / `.jam` / `.deck` workspace importer.
 * Decodes local Figma archives into `<workspaceRoot>/figma/<slug>/` with:
 * - `tree.json` (flattened layout & component hierarchy)
 * - `tokens.json` (extracted color, typography, radius, and spacing tokens)
 * - `assets/*` (all embedded raster/vector blobs)
 * - `thumbnail.png` (embedded file preview, if shipped)
 * - `DESIGN-context.md` (concise visual contract for the AI agent)
 * - `meta.json`
 */

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LoomFigmaImportResult, LoomFigmaInventory } from "@loom/contracts/ipc";
import { decodeFigFile, type FigDecodedNode, type FigPaintColor } from "./fig-decode.js";

const DEFAULT_ASSET_MAX_BYTES = 12 * 1024 * 1024;
const MAX_CONTEXT_COLORS = 24;
const MAX_CONTEXT_COMPONENTS = 30;
const MAX_CONTEXT_FRAMES = 24;
const COMPONENT_NAME_RE =
  /(button|card|modal|dialog|input|nav|tab|menu|toast|badge|avatar|table|list|toolbar|sidebar|header|footer|chip|tooltip|dropdown|accordion|banner|hero|form|field)/i;

interface TokenEntry {
  value: string;
  count: number;
  sampleNode?: string;
}

function toHexColor(c: FigPaintColor, opacityOverride?: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const r = clamp(c.r).toString(16).padStart(2, "0");
  const g = clamp(c.g).toString(16).padStart(2, "0");
  const b = clamp(c.b).toString(16).padStart(2, "0");
  const alpha = opacityOverride !== undefined ? c.a * opacityOverride : c.a;
  if (alpha < 0.995) {
    const a = clamp(alpha).toString(16).padStart(2, "0");
    return `#${r}${g}${b}${a}`.toUpperCase();
  }
  return `#${r}${g}${b}`.toUpperCase();
}

function detectImageExt(bytes: Uint8Array): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "gif";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  for (let i = 0; i < Math.min(bytes.length, 16); i += 1) {
    const c = bytes[i];
    if (c === 0x3c) return "svg";
    if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d && c !== 0xef && c !== 0xbb && c !== 0xbf) break;
  }
  return "bin";
}

function extractTokens(nodes: readonly FigDecodedNode[]) {
  const colors = new Map<string, TokenEntry>();
  const typography = new Map<string, TokenEntry>();
  const radii = new Map<number, number>();
  const spacing = new Map<number, number>();

  const bumpColor = (hex: string, nodeName: string) => {
    const cur = colors.get(hex);
    if (cur) {
      cur.count += 1;
    } else {
      colors.set(hex, { value: hex, count: 1, sampleNode: nodeName });
    }
  };

  for (const node of nodes) {
    for (const paint of [...(node.fills ?? []), ...(node.strokes ?? [])]) {
      if (paint.color) {
        bumpColor(toHexColor(paint.color, paint.opacity), node.name);
      }
    }
    if (node.type === "TEXT" && node.fontName) {
      const sizePart = node.fontSize ? `${node.fontSize}px` : "auto";
      const key = `${node.fontName.family} / ${node.fontName.style} / ${sizePart}`;
      const cur = typography.get(key);
      if (cur) cur.count += 1;
      else typography.set(key, { value: key, count: 1, sampleNode: node.name });
    }
    if (typeof node.cornerRadius === "number" && node.cornerRadius > 0) {
      radii.set(node.cornerRadius, (radii.get(node.cornerRadius) ?? 0) + 1);
    }
    if (node.autoLayout?.spacing !== undefined && node.autoLayout.spacing > 0) {
      spacing.set(node.autoLayout.spacing, (spacing.get(node.autoLayout.spacing) ?? 0) + 1);
    }
  }

  const byCountDesc = <T extends { count: number }>(list: Iterable<T>) =>
    [...list].sort((a, b) => b.count - a.count);

  return {
    colors: byCountDesc(colors.values()),
    typography: byCountDesc(typography.values()),
    radii: [...radii.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, count })),
    spacing: [...spacing.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, count })),
  };
}

function sanitizeSlug(rawFilename: string): string {
  const base = path.basename(rawFilename, path.extname(rawFilename));
  const clean = base
    .trim()
    .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || "figma-import";
}

function chooseSnapshotDir(workspaceRoot: string, rawFilename: string): string {
  const parent = path.join(workspaceRoot, "figma");
  const slug = sanitizeSlug(rawFilename);
  const direct = path.join(parent, slug);
  if (!existsSync(direct)) return direct;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return path.join(parent, `${slug}-${stamp}`);
}

function buildInventory(
  decoded: Awaited<ReturnType<typeof decodeFigFile>>,
  tokens: ReturnType<typeof extractTokens>,
  assetCount: number,
): LoomFigmaInventory {
  let pageCount = 0;
  let frameCount = 0;
  let componentCount = 0;
  for (const node of decoded.nodes) {
    if (node.type === "CANVAS") pageCount += 1;
    else if (node.type === "FRAME") frameCount += 1;
    else if (node.type === "COMPONENT" || node.type === "INSTANCE") componentCount += 1;
  }
  return {
    decoded: decoded.decoded,
    format: decoded.format,
    nodeCount: decoded.nodeCount,
    pageCount,
    frameCount,
    componentCount,
    colors: tokens.colors.map((c) => c.value).slice(0, MAX_CONTEXT_COLORS),
    fonts: decoded.fonts,
    assetCount,
    hasThumbnail: Boolean(decoded.thumbnail),
    warnings: decoded.warnings,
  };
}

function renderDesignContext(args: {
  label: string;
  relDir: string;
  inventory: LoomFigmaInventory;
  nodes: readonly FigDecodedNode[];
  tokens: ReturnType<typeof extractTokens>;
  thumbnailPath?: string | undefined;
  notes?: string | undefined;
}): string {
  const { label, relDir, inventory, nodes, tokens, thumbnailPath, notes } = args;
  const topFrames = nodes
    .filter((n) => n.type === "FRAME" && n.box && n.box.w >= 200)
    .slice(0, MAX_CONTEXT_FRAMES)
    .map(
      (n) =>
        `- ${n.name} (${n.box!.w}×${n.box!.h}${n.autoLayout ? `, AutoLayout ${n.autoLayout.mode}` : ""})`,
    );
  const componentNames = Array.from(
    new Set(
      nodes
        .filter((n) => n.type === "COMPONENT" || n.type === "INSTANCE" || COMPONENT_NAME_RE.test(n.name))
        .map((n) => n.name.trim())
        .filter(Boolean),
    ),
  ).slice(0, MAX_CONTEXT_COMPONENTS);
  const fonts = inventory.fonts.map((f) => `- ${f.family} (${f.styles.join(", ")})`);
  const colors = tokens.colors
    .slice(0, MAX_CONTEXT_COLORS)
    .map((c) => `- \`${c.value}\` ×${c.count}${c.sampleNode ? ` (${c.sampleNode})` : ""}`);

  const lines: string[] = [
    `# Figma Import: ${label}`,
    "",
    inventory.decoded
      ? `Decoded offline from \`${inventory.format}\` archive (${inventory.nodeCount} nodes). Treat the extracted tokens, typography, frames, and embedded assets below as the visual specification.`
      : "Only the embedded preview and assets could be recovered from this file (node tree did not decode). Reference the preview thumbnail and extracted assets below.",
    "",
    "## Snapshot Files",
    "",
    `- Tree: \`${relDir}/tree.json\` (${inventory.nodeCount} nodes)`,
    `- Tokens: \`${relDir}/tokens.json\``,
    `- Assets: \`${relDir}/assets/\` (${inventory.assetCount} files)`,
    thumbnailPath ? `- Preview: \`${thumbnailPath}\`` : "- Preview: none",
    "",
    "## Inventory",
    "",
    `- Pages: ${inventory.pageCount}`,
    `- Frames: ${inventory.frameCount}`,
    `- Components / Instances: ${inventory.componentCount}`,
    "",
    "## Key Frames",
    "",
    topFrames.length ? topFrames.join("\n") : "_No top-level frames detected._",
    "",
    "## Components",
    "",
    componentNames.length ? componentNames.map((n) => `- ${n}`).join("\n") : "_No named components detected._",
    "",
    "## Color Palette",
    "",
    colors.length ? colors.join("\n") : "_No solid colors extracted._",
    "",
    "## Typography",
    "",
    fonts.length ? fonts.join("\n") : "_No font references extracted._",
    "",
  ];
  if (tokens.spacing.length) {
    lines.push(
      "## Spacing",
      "",
      tokens.spacing
        .slice(0, 12)
        .map((s) => `- ${s.value}px (×${s.count})`)
        .join("\n"),
      "",
    );
  }
  if (tokens.radii.length) {
    lines.push(
      "## Corner Radii",
      "",
      tokens.radii
        .slice(0, 10)
        .map((r) => `- ${r.value}px (×${r.count})`)
        .join("\n"),
      "",
    );
  }
  if (inventory.warnings.length) {
    lines.push("## Notes", "", ...inventory.warnings.map((w) => `- ${w}`), "");
  }
  if (notes?.trim()) {
    lines.push("## Author Requirements", "", notes.trim(), "");
  }
  return lines.join("\n");
}

function buildSuggestedPrompt(args: {
  label: string;
  relDir: string;
  contextPath: string;
  thumbnailPath?: string | undefined;
  inventory: LoomFigmaInventory;
  notes?: string | undefined;
}): string {
  const { label, relDir, contextPath, thumbnailPath, inventory, notes } = args;
  const parts = [
    `我导入了本地 Figma 设计稿「${label}」（已离线解析到 \`${relDir}/\`）：`,
    `请先读取 \`${contextPath}\`、` +
      `\`${relDir}/tokens.json\` 和 \`${relDir}/tree.json\` 了解页面结构、组件与视觉 Token` +
      (inventory.assetCount > 0 ? `，图标与切图直接复用 \`${relDir}/assets/\` 里的原文件` : "") +
      (thumbnailPath ? `，并对照 \`${thumbnailPath}\`（以及附上来的预览图）还原整体布局与质感。` : "。"),
    `概括：${inventory.pageCount} 个页面 / ${inventory.frameCount} 个画板 / ${inventory.componentCount} 个组件 / ${inventory.nodeCount} 个节点。`,
  ];
  if (notes?.trim()) {
    parts.push(`我的补充要求：${notes.trim()}`);
  } else {
    parts.push("请先帮我确认：需要还原成响应式网页/应用，还是提炼成可复用的设计规范？（可以直接告诉我你要调整的重点）");
  }
  return parts.join("\n");
}

export async function importFigmaFromBytes(
  bytes: Uint8Array,
  opts: {
    workspaceRoot: string;
    filename: string;
    notes?: string | undefined;
    assetMaxBytes?: number | undefined;
  },
): Promise<LoomFigmaImportResult> {
  const workspaceRoot = path.resolve(opts.workspaceRoot);
  const label = path.basename(opts.filename, path.extname(opts.filename)) || "figma-import";
  const assetMaxBytes = opts.assetMaxBytes ?? DEFAULT_ASSET_MAX_BYTES;

  const decoded = await decodeFigFile(bytes);
  const tokens = extractTokens(decoded.nodes);

  const figmaDir = chooseSnapshotDir(workspaceRoot, opts.filename);
  const assetsDir = path.join(figmaDir, "assets");
  await mkdir(assetsDir, { recursive: true });

  const rel = (abs: string) => path.relative(workspaceRoot, abs).split(path.sep).join("/");
  const relDir = rel(figmaDir);
  const written: string[] = [];

  await writeFile(path.join(figmaDir, "tree.json"), `${JSON.stringify(decoded.nodes, null, 2)}\n`, "utf8");
  written.push(rel(path.join(figmaDir, "tree.json")));
  await writeFile(path.join(figmaDir, "tokens.json"), `${JSON.stringify(tokens, null, 2)}\n`, "utf8");
  written.push(rel(path.join(figmaDir, "tokens.json")));

  let assetCount = 0;
  for (const [hash, data] of decoded.images) {
    if (data.byteLength > assetMaxBytes) continue;
    const ext = detectImageExt(data);
    const safe = hash.replace(/[^a-z0-9]+/gi, "").slice(0, 64) || `asset-${assetCount}`;
    const file = path.join(assetsDir, `${safe}.${ext}`);
    await writeFile(file, data);
    written.push(rel(file));
    assetCount += 1;
  }

  let thumbnailPath: string | undefined;
  let thumbnailBase64: string | undefined;
  if (decoded.thumbnail && decoded.thumbnail.byteLength > 0) {
    const file = path.join(figmaDir, "thumbnail.png");
    await writeFile(file, decoded.thumbnail);
    thumbnailPath = rel(file);
    thumbnailBase64 = Buffer.from(decoded.thumbnail).toString("base64");
    written.push(thumbnailPath);
  }

  const inventory = buildInventory(decoded, tokens, assetCount);
  const contextFile = path.join(figmaDir, "DESIGN-context.md");
  const contextMd = renderDesignContext({
    label,
    relDir,
    inventory,
    nodes: decoded.nodes,
    tokens,
    thumbnailPath,
    notes: opts.notes,
  });
  await writeFile(contextFile, contextMd, "utf8");
  const contextPath = rel(contextFile);
  written.push(contextPath);

  const meta = {
    source: "offline-fig" as const,
    format: decoded.format,
    label,
    decoded: decoded.decoded,
    container: decoded.source,
    nodeCount: decoded.nodeCount,
    assetCount,
    hasThumbnail: Boolean(thumbnailPath),
    fonts: decoded.fonts,
    warnings: decoded.warnings,
    figMeta: decoded.meta ?? null,
    exportedAt: new Date().toISOString(),
  };
  await writeFile(path.join(figmaDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  written.push(rel(path.join(figmaDir, "meta.json")));

  return {
    snapshotDir: relDir,
    contextPath,
    ...(thumbnailPath ? { thumbnailPath } : {}),
    ...(thumbnailBase64 ? { thumbnailBase64 } : {}),
    label,
    files: written,
    inventory,
    suggestedPrompt: buildSuggestedPrompt({
      label,
      relDir,
      contextPath,
      thumbnailPath,
      inventory,
      notes: opts.notes,
    }),
  };
}
