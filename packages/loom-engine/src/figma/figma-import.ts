/**
 * Offline Figma `.fig` / `.jam` / `.deck` workspace importer.
 * Decodes local Figma archives into `<workspaceRoot>/figma/<slug>/` with:
 * - `source.fig` (raw archive or fig-kiwi binary for reproducible re-decoding)
 * - `tree.json` (flattened layout & component hierarchy)
 * - `tokens.json` (extracted color, typography, radius, and spacing tokens)
 * - `assets/*` (all embedded raster/vector blobs)
 * - `thumbnail.png` (embedded file preview, if shipped)
 * - `preview.html` (high-fidelity visual preview)
 * - `DESIGN.md` / `DESIGN-context.md`
 * - `meta.json`
 */

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalizeFigmaNodeId } from "@designpod/canvas-contracts/figma-clipboard";
import type { LoomFigmaImportResult, LoomFigmaInventory } from "@designpod/canvas-contracts/ipc";
import {
  evidenceFromWebPayload,
  renderDesignSystemV6VisualMarkdown,
  type WebEvalPayload,
} from "../design-system/preprocessors.js";
import type { FigDecodedNode, FigPaintColor } from "./fig-decode.js";
import { decodeFigFile } from "./fig-decode.js";
import type { FigDecodeResult } from "./fig-types.js";
import { buildFigmaPreviewHtml, downloadClipboardMetaImages } from "./figma-preview-html.js";
import type { FigmaFetch, OfficialFigmaSnapshot } from "./figma-rest-import.js";
import {
  buildOfficialSvgPreviewHtml,
  FigmaRestError,
  fetchOfficialFigmaSnapshot,
} from "./figma-rest-import.js";

type FigmaImportSource = NonNullable<LoomFigmaImportResult["source"]>;

const DEFAULT_ASSET_MAX_BYTES = 25 * 1024 * 1024;
const MAX_CONTEXT_COLORS = 24;
const MAX_CONTEXT_COMPONENTS = 30;
const MAX_CONTEXT_FRAMES = 24;
const COMPONENT_NAME_RE =
  /(button|card|modal|dialog|input|nav|tab|menu|toast|badge|avatar|table|list|toolbar|sidebar|header|footer|chip|tooltip|dropdown|accordion|banner|hero|form|field)/i;
const GENERIC_CANVAS_NAMES = new Set(["document", "internal only canvas", "page 1", "canvas"]);

function formatAutoLayoutSummary(node: FigDecodedNode): string {
  if (!node.autoLayout) return "";
  const al = node.autoLayout;
  const parts = [`AutoLayout ${al.mode}`];
  if (al.spacing !== undefined) parts.push(`gap ${al.spacing}px`);
  const pads = [al.paddingTop, al.paddingRight, al.paddingBottom, al.paddingLeft];
  if (pads.some((v) => v !== undefined && v > 0)) {
    parts.push(`pad [${pads.map((v) => v ?? 0).join(",")}]`);
  }
  if (al.primaryAxisAlign || al.counterAxisAlign) {
    parts.push(`align ${al.primaryAxisAlign ?? "MIN"}/${al.counterAxisAlign ?? "MIN"}`);
  }
  if (al.primarySizing || al.counterSizing) {
    parts.push(`sizing ${al.primarySizing ?? "AUTO"}/${al.counterSizing ?? "AUTO"}`);
  }
  return parts.join(" · ");
}

function resolveSmartFigmaLabel(
  filename: string,
  nodes: readonly FigDecodedNode[],
  source: FigmaImportSource,
): string {
  const stem = path.basename(filename, path.extname(filename)).trim();
  const isGeneric =
    source !== "offline-fig" ||
    !stem ||
    /^(?:design|figma-clipboard|figma-import|clipboard)$/i.test(stem);
  if (isGeneric) {
    const candidate = nodes.find((n) => {
      if (n.type === "DOCUMENT" || n.type === "CANVAS") return false;
      const clean = n.name.trim();
      if (!clean || GENERIC_CANVAS_NAMES.has(clean.toLowerCase())) return false;
      return Boolean(n.box && n.box.w > 0 && n.box.h > 0);
    });
    if (candidate) return candidate.name.trim().slice(0, 64);
  }
  return stem || "figma-import";
}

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
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "jpg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46)
    return "gif";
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
    if (
      c !== 0x20 &&
      c !== 0x09 &&
      c !== 0x0a &&
      c !== 0x0d &&
      c !== 0xef &&
      c !== 0xbb &&
      c !== 0xbf
    ) {
      break;
    }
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
  const base = rawFilename.trim().replace(/\.(?:fig|jam|deck)$/i, "");
  const clean = base
    .trim()
    .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
    .replace(/-+/g, "-")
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
  decoded: FigDecodeResult,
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

function normalizeHex6(raw: string | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return `#${clean.slice(0, 6).toUpperCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toUpperCase();
  }
  return null;
}

function buildFigmaDesignSystemMarkdown(args: {
  label: string;
  inventory: LoomFigmaInventory;
  nodes: readonly FigDecodedNode[];
  tokens: ReturnType<typeof extractTokens>;
}): string {
  const { label, inventory, nodes, tokens } = args;
  const autoLayoutFrames = nodes.filter((n) => n.autoLayout && n.box && n.box.w >= 40).slice(0, 12);
  const components = Array.from(
    new Set(
      nodes
        .filter(
          (n) => n.type === "COMPONENT" || n.type === "INSTANCE" || COMPONENT_NAME_RE.test(n.name),
        )
        .map((n) => n.name.trim())
        .filter(Boolean),
    ),
  ).slice(0, 20);

  const bgWeights = new Map<string, number>();
  const textWeights = new Map<string, number>();
  const ctaWeights = new Map<string, number>();
  const borderWeights = new Map<string, number>();
  const displayFonts = new Map<string, number>();
  const bodyFonts = new Map<string, number>();
  const monoFonts = new Map<string, number>();
  const bump = (m: Map<string, number>, key: string | null, w: number) => {
    if (!key) return;
    m.set(key, (m.get(key) ?? 0) + w);
  };

  let largestFrameBg: string | undefined;
  let largestFrameArea = 0;
  let measuredH1Size = 0;
  let measuredBodySize = 0;

  for (const node of nodes) {
    const area = node.box ? Math.max(1, node.box.w * node.box.h) : 100;
    const isText = node.type === "TEXT";
    const isButtonLike = /btn|button|cta|primary|action|submit/i.test(node.name);
    for (const fill of node.fills ?? []) {
      if (!fill.color) continue;
      const hex = normalizeHex6(toHexColor(fill.color, fill.opacity));
      if (!hex) continue;
      if (isText) {
        bump(textWeights, hex, Math.max(10, Math.min(80, (node.characters || "").length || 20)));
      } else {
        bump(bgWeights, hex, Math.round(Math.sqrt(area)));
        if (isButtonLike) bump(ctaWeights, hex, 40);
        if ((node.type === "FRAME" || node.type === "CANVAS") && area > largestFrameArea) {
          largestFrameArea = area;
          largestFrameBg = hex;
        }
      }
    }
    for (const stroke of node.strokes ?? []) {
      if (!stroke.color) continue;
      const hex = normalizeHex6(toHexColor(stroke.color, stroke.opacity));
      bump(borderWeights, hex, 5);
    }
    if (isText && node.fontName?.family) {
      const fam = node.fontName.family.trim();
      const fs = node.fontSize || 16;
      if (/mono|code/i.test(fam)) {
        bump(monoFonts, fam, 5);
      } else if (fs >= 24) {
        bump(displayFonts, fam, 10);
        if (fs > measuredH1Size) measuredH1Size = Math.round(fs);
      } else {
        bump(bodyFonts, fam, 4);
        if (!measuredBodySize && fs >= 12 && fs <= 20) measuredBodySize = Math.round(fs);
      }
    }
  }

  const toRanked = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([key, weight]) => ({ key, weight }));

  const fallbackColors = tokens.colors
    .map((c) => ({ key: normalizeHex6(c.value), weight: c.count * 15 }))
    .filter((c): c is { key: string; weight: number } => Boolean(c.key));
  const backgrounds = bgWeights.size > 0 ? toRanked(bgWeights) : fallbackColors.slice(0, 4);
  const texts = textWeights.size > 0 ? toRanked(textWeights) : fallbackColors.slice(0, 3);
  const ctas = ctaWeights.size > 0 ? toRanked(ctaWeights) : fallbackColors.slice(0, 4);
  const topRadius = tokens.radii[0]?.value;
  const radiusPx = topRadius !== undefined ? `${Math.round(topRadius)}px` : "12px";

  const payload: WebEvalPayload = {
    title: label,
    url: `figma://${sanitizeSlug(label)}`,
    bodyBg: largestFrameBg || backgrounds[0]?.key || "#FFFFFF",
    backgrounds,
    texts,
    ctas,
    borders: toRanked(borderWeights),
    displayFonts:
      displayFonts.size > 0
        ? toRanked(displayFonts)
        : inventory.fonts.slice(0, 1).map((f) => ({ key: f.family, weight: 15 })),
    bodyFonts:
      bodyFonts.size > 0
        ? toRanked(bodyFonts)
        : inventory.fonts.slice(0, 2).map((f) => ({ key: f.family, weight: 15 })),
    monoFonts: toRanked(monoFonts),
    ...(measuredH1Size || measuredBodySize
      ? {
          measuredTypography: {
            ...(measuredH1Size ? { h1Size: `${measuredH1Size}px`, h1Weight: 600 } : {}),
            ...(measuredBodySize ? { bodySize: `${measuredBodySize}px` } : {}),
          },
        }
      : {}),
    radii: {
      card: radiusPx,
      button: radiusPx,
      input: radiusPx,
      image: radiusPx,
    },
    shadows: [],
    hasBackdropBlur: false,
    motionMs: 180,
    motionCurve: "cubic-bezier(0.22, 1, 0.36, 1)",
  };

  const evidence = evidenceFromWebPayload(payload, 10, { captureMode: "quick" });
  const baseV6 = renderDesignSystemV6VisualMarkdown(
    {
      ...evidence,
      source: `figma:${label}`,
      provenanceNote: `Imported from Figma (${inventory.format}, ${inventory.nodeCount} nodes, ${inventory.frameCount} frames, ${inventory.componentCount} components).`,
    },
    {
      name: `${label} Design System`,
      tags: ["Figma", "设计稿提取"],
    },
  );

  const figmaAppendix = [
    "",
    "## 12. Figma AutoLayout & Component Inventory",
    "",
    `- **Source**: Imported from Figma (${inventory.format}, ${inventory.nodeCount} nodes, ${inventory.frameCount} frames, ${inventory.componentCount} components).`,
    ...(tokens.typography.length
      ? [
          `- **Measured Text Styles**: ${tokens.typography
            .slice(0, 8)
            .map((t) => `\`${t.value}\` (${t.count}×)`)
            .join(", ")}`,
        ]
      : []),
    ...(tokens.spacing.length
      ? [
          `- **Primary AutoLayout Gaps**: ${tokens.spacing
            .slice(0, 8)
            .map((s) => `${s.value}px`)
            .join(", ")}`,
        ]
      : []),
    ...(tokens.radii.length
      ? [
          `- **Measured Corner Radii**: ${tokens.radii
            .slice(0, 8)
            .map((r) => `${r.value}px`)
            .join(", ")}`,
        ]
      : []),
    ...(autoLayoutFrames.length
      ? autoLayoutFrames.map((n) => `- **Frame \`${n.name}\`**: ${formatAutoLayoutSummary(n)}`)
      : []),
    ...(components.length
      ? [`- **Components (${components.length})**: ${components.join(", ")}`]
      : []),
    "",
  ].join("\n");

  const fmEnd = baseV6.indexOf("\n---\n");
  if (fmEnd !== -1) {
    const fmPart = baseV6.slice(0, fmEnd + 5);
    const bodyPart = baseV6.slice(fmEnd + 5);
    return `${fmPart}\n# ${label} Design System\n${bodyPart}${figmaAppendix}`;
  }
  return `# ${label} Design System\n\n${baseV6}${figmaAppendix}`;
}

function renderDesignContext(args: {
  label: string;
  relDir: string;
  inventory: LoomFigmaInventory;
  nodes: readonly FigDecodedNode[];
  tokens: ReturnType<typeof extractTokens>;
  thumbnailPath?: string | undefined;
  notes?: string | undefined;
  renderMode?: LoomFigmaImportResult["renderMode"];
}): string {
  const { label, relDir, inventory, nodes, tokens, thumbnailPath, notes } = args;
  const topFrames = nodes
    .filter((n) => n.type === "FRAME" && n.box && n.box.w >= 200)
    .slice(0, MAX_CONTEXT_FRAMES)
    .map(
      (n) =>
        `- ${n.name} (${n.box!.w}×${n.box!.h}${n.autoLayout ? `, ${formatAutoLayoutSummary(n)}` : ""})`,
    );
  const componentNames = Array.from(
    new Set(
      nodes
        .filter(
          (n) => n.type === "COMPONENT" || n.type === "INSTANCE" || COMPONENT_NAME_RE.test(n.name),
        )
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
      ? args.renderMode === "official-rest-svg"
        ? `Rendered by Figma's official REST API (${inventory.nodeCount} nodes). \`preview.html\` / \`official.svg\` are pixel-exact; treat the tokens, typography and frames below as the visual specification.`
        : `Decoded offline from \`${inventory.format}\` archive (${inventory.nodeCount} nodes). Treat the extracted tokens, typography, frames, and embedded assets below as the visual specification.`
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
    componentNames.length
      ? componentNames.map((n) => `- ${n}`).join("\n")
      : "_No named components detected._",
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
      (thumbnailPath
        ? `，并对照 \`${thumbnailPath}\`（以及附上来的预览图）还原整体布局与质感。`
        : "。"),
    `概括：${inventory.pageCount} 个页面 / ${inventory.frameCount} 个画板 / ${inventory.componentCount} 个组件 / ${inventory.nodeCount} 个节点。`,
  ];
  if (notes?.trim()) {
    parts.push(`我的补充要求：${notes.trim()}`);
  } else {
    parts.push(
      "请先帮我确认：需要还原成响应式网页/应用，还是提炼成可复用的设计规范？（可以直接告诉我你要调整的重点）",
    );
  }
  return parts.join("\n");
}

interface FigmaSnapshotOptions {
  workspaceRoot: string;
  filename: string;
  source: FigmaImportSource;
  notes?: string | undefined;
  assetMaxBytes?: number | undefined;
  clipboardMeta?: Record<string, unknown> | undefined;
  fallbackThumbnailBytes?: Uint8Array | undefined;
  /** Raw archive / fig-kiwi stream kept as `source.fig` for reproducible re-decoding. */
  sourceBytes?: Uint8Array | undefined;
  /** Figma's own render; when present it backs `preview.html` instead of the local renderer. */
  official?: OfficialFigmaSnapshot | undefined;
  fallbackReason?: string | undefined;
  labelHint?: string | undefined;
  figmaUrl?: string | undefined;
}

async function writeFigmaSnapshot(
  decoded: FigDecodeResult,
  opts: FigmaSnapshotOptions,
): Promise<LoomFigmaImportResult> {
  const workspaceRoot = path.resolve(opts.workspaceRoot);
  const sourceKind = opts.source;
  const assetMaxBytes = opts.assetMaxBytes ?? DEFAULT_ASSET_MAX_BYTES;
  const official = opts.official;
  const renderMode = official ? ("official-rest-svg" as const) : ("offline-kiwi" as const);

  const label =
    opts.labelHint?.trim().slice(0, 64) ||
    resolveSmartFigmaLabel(opts.filename, decoded.nodes, sourceKind);
  const tokens = extractTokens(decoded.nodes);

  const figmaDir = chooseSnapshotDir(
    workspaceRoot,
    label === "figma-import" ? opts.filename : label,
  );
  const assetsDir = path.join(figmaDir, "assets");
  await mkdir(assetsDir, { recursive: true });

  const rel = (abs: string) => path.relative(workspaceRoot, abs).split(path.sep).join("/");
  const relDir = rel(figmaDir);
  const written: string[] = [];

  if (opts.sourceBytes && opts.sourceBytes.byteLength > 0) {
    await writeFile(path.join(figmaDir, "source.fig"), opts.sourceBytes);
    written.push(rel(path.join(figmaDir, "source.fig")));
  }
  await writeFile(
    path.join(figmaDir, "tree.json"),
    `${JSON.stringify(decoded.nodes, null, 2)}\n`,
    "utf8",
  );
  written.push(rel(path.join(figmaDir, "tree.json")));
  await writeFile(
    path.join(figmaDir, "tokens.json"),
    `${JSON.stringify(tokens, null, 2)}\n`,
    "utf8",
  );
  written.push(rel(path.join(figmaDir, "tokens.json")));

  // Official SVG already embeds its raster fills; only the local renderer needs image downloads.
  let assetCount = 0;
  const assetFileByHash = new Map<string, string>();
  const runtimeWarnings: string[] = [...decoded.warnings];
  if (!official) {
    const usedImageHashes = new Set<string>();
    for (const node of decoded.nodes) {
      for (const p of [...(node.fills ?? []), ...(node.strokes ?? [])]) {
        if (p.type === "IMAGE" && p.imageHash) usedImageHashes.add(p.imageHash.toLowerCase());
      }
    }
    const resolvedImages = await downloadClipboardMetaImages(
      opts.clipboardMeta,
      decoded.images,
      assetMaxBytes,
      usedImageHashes,
    );
    for (const [hash, data] of resolvedImages) {
      if (data.byteLength > assetMaxBytes) continue;
      const ext = detectImageExt(data);
      const safe = hash.replace(/[^a-z0-9]+/gi, "").slice(0, 64) || `asset-${assetCount}`;
      const filename = `${safe}.${ext}`;
      const file = path.join(assetsDir, filename);
      await writeFile(file, data);
      written.push(rel(file));
      assetFileByHash.set(hash.toLowerCase(), `assets/${filename}`);
      assetCount += 1;
    }
    const missingImages = [...usedImageHashes].filter((h) => !assetFileByHash.has(h));
    if (missingImages.length > 0) {
      runtimeWarnings.push(
        `${missingImages.length} referenced Figma image(s) could not be downloaded.`,
      );
    }
  }

  let thumbnailPath: string | undefined;
  let thumbnailBase64: string | undefined;
  const effectiveThumbnail =
    decoded.thumbnail && decoded.thumbnail.byteLength > 0
      ? decoded.thumbnail
      : opts.fallbackThumbnailBytes && opts.fallbackThumbnailBytes.byteLength > 0
        ? opts.fallbackThumbnailBytes
        : null;
  if (effectiveThumbnail) {
    const file = path.join(figmaDir, "thumbnail.png");
    await writeFile(file, effectiveThumbnail);
    thumbnailPath = rel(file);
    thumbnailBase64 = Buffer.from(effectiveThumbnail).toString("base64");
    written.push(thumbnailPath);
  }

  const inventory = buildInventory(decoded, tokens, assetCount);

  let previewHtmlPath: string | undefined;
  let frameSize: { width: number; height: number } | undefined;
  if (official) {
    const svgFile = path.join(figmaDir, "official.svg");
    await writeFile(svgFile, official.svg, "utf8");
    written.push(rel(svgFile));
    const previewFile = path.join(figmaDir, "preview.html");
    await writeFile(
      previewFile,
      buildOfficialSvgPreviewHtml({
        label,
        svg: official.svg,
        width: official.width,
        height: official.height,
      }),
      "utf8",
    );
    previewHtmlPath = rel(previewFile);
    frameSize = { width: Math.round(official.width), height: Math.round(official.height) };
    written.push(previewHtmlPath);
  } else if (decoded.decoded && decoded.nodes.length > 0) {
    const preview = buildFigmaPreviewHtml({ label, nodes: decoded.nodes, assetFileByHash });
    if (preview) {
      const previewFile = path.join(figmaDir, "preview.html");
      await writeFile(previewFile, preview.html, "utf8");
      previewHtmlPath = rel(previewFile);
      frameSize = preview.frameSize;
      written.push(previewHtmlPath);
    }
  }

  const designSystemMarkdown = buildFigmaDesignSystemMarkdown({
    label,
    inventory,
    nodes: decoded.nodes,
    tokens,
  });
  const designMdFile = path.join(figmaDir, "DESIGN.md");
  await writeFile(designMdFile, designSystemMarkdown, "utf8");
  const designSystemPath = rel(designMdFile);
  written.push(designSystemPath);

  const contextFile = path.join(figmaDir, "DESIGN-context.md");
  const contextMd = renderDesignContext({
    label,
    relDir,
    inventory,
    nodes: decoded.nodes,
    tokens,
    thumbnailPath,
    notes: opts.notes,
    renderMode,
  });
  await writeFile(contextFile, contextMd, "utf8");
  const contextPath = rel(contextFile);
  written.push(contextPath);

  const meta = {
    source: sourceKind,
    renderMode,
    ...(opts.fallbackReason ? { fallbackReason: opts.fallbackReason } : {}),
    ...(official
      ? {
          figma: {
            fileKey: official.fileKey,
            nodeId: official.nodeId,
            fileName: official.fileName,
            lastModified: official.lastModified ?? null,
            fromCache: official.fromCache,
          },
        }
      : {}),
    format: decoded.format,
    label,
    decoded: decoded.decoded,
    container: decoded.source,
    nodeCount: decoded.nodeCount,
    assetCount,
    hasThumbnail: Boolean(thumbnailPath),
    hasPreviewHtml: Boolean(previewHtmlPath),
    ...(frameSize ? { frameSize } : {}),
    ...(opts.clipboardMeta ? { clipboardMeta: opts.clipboardMeta } : {}),
    fonts: decoded.fonts,
    warnings: runtimeWarnings,
    figMeta: decoded.meta ?? null,
    exportedAt: new Date().toISOString(),
  };
  await writeFile(path.join(figmaDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  written.push(rel(path.join(figmaDir, "meta.json")));

  const metaFileKey =
    official?.fileKey ||
    (typeof opts.clipboardMeta?.fileKey === "string" && opts.clipboardMeta.fileKey.trim()
      ? opts.clipboardMeta.fileKey.trim()
      : undefined);
  const metaNodeId = official?.nodeId || normalizeFigmaNodeId(opts.clipboardMeta?.selectedNodeData);
  const resolvedFigmaUrl =
    opts.figmaUrl ||
    (metaFileKey
      ? `https://www.figma.com/design/${encodeURIComponent(metaFileKey)}/design${
          metaNodeId ? `?node-id=${encodeURIComponent(metaNodeId.replace(":", "-"))}` : ""
        }`
      : undefined);

  return {
    snapshotDir: relDir,
    contextPath,
    designSystemPath,
    ...(previewHtmlPath ? { previewHtmlPath } : {}),
    ...(frameSize ? { frameSize } : {}),
    designSystemMarkdown,
    source: sourceKind,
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
    renderMode,
    ...(opts.fallbackReason ? { fallbackReason: opts.fallbackReason } : {}),
    ...(metaFileKey ? { figmaFileKey: metaFileKey } : {}),
    ...(metaNodeId ? { figmaNodeId: metaNodeId } : {}),
    ...(official?.lastModified ? { figmaLastModified: official.lastModified } : {}),
    ...(resolvedFigmaUrl ? { figmaUrl: resolvedFigmaUrl } : {}),
  };
}

function describeOfficialFailure(error: unknown): string {
  if (error instanceof FigmaRestError) return `${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

export interface FigmaOfficialRenderOptions {
  /** User's Personal Access Token. When absent the offline decoder is used directly. */
  figmaToken?: string | undefined;
  /** Disk cache for official renders, keyed by file + node + Figma `lastModified`. */
  restCacheDir?: string | undefined;
  /** When true, skips the local render cache and fetches a fresh render from Figma. */
  bypassCache?: boolean | undefined;
  fetchImpl?: FigmaFetch | undefined;
}

/**
 * Imports a `.fig` archive or Figma clipboard stream. With a Figma token and a clipboard that
 * names its file + node, Figma's official render is used (pixel-exact); any REST failure (bad
 * token, view-only rate limit, offline) falls back to the local decoder so paste never fails.
 */
export async function importFigmaFromBytes(
  bytes: Uint8Array,
  opts: {
    workspaceRoot: string;
    filename: string;
    notes?: string | undefined;
    assetMaxBytes?: number | undefined;
    source?: "offline-fig" | "clipboard" | undefined;
    clipboardMeta?: Record<string, unknown> | undefined;
    fallbackThumbnailBytes?: Uint8Array | undefined;
  } & FigmaOfficialRenderOptions,
): Promise<LoomFigmaImportResult> {
  const source = opts.source ?? "offline-fig";
  const base: FigmaSnapshotOptions = {
    workspaceRoot: opts.workspaceRoot,
    filename: opts.filename,
    source,
    notes: opts.notes,
    assetMaxBytes: opts.assetMaxBytes,
    clipboardMeta: opts.clipboardMeta,
    fallbackThumbnailBytes: opts.fallbackThumbnailBytes,
    sourceBytes: bytes,
  };

  const meta = opts.clipboardMeta;
  const fileKey = typeof meta?.fileKey === "string" ? meta.fileKey.trim() : "";
  const nodeId = normalizeFigmaNodeId(meta?.selectedNodeData);
  let fallbackReason: string | undefined;
  if (opts.figmaToken?.trim() && fileKey && nodeId) {
    try {
      const official = await fetchOfficialFigmaSnapshot({
        token: opts.figmaToken,
        fileKey,
        nodeId,
        cacheDir: opts.restCacheDir,
        fetchImpl: opts.fetchImpl,
      });
      return await writeFigmaSnapshot(official.decoded, {
        ...base,
        official,
        labelHint: official.nodeName,
      });
    } catch (error) {
      fallbackReason = describeOfficialFailure(error);
    }
  } else if (opts.figmaToken?.trim() && source === "clipboard") {
    fallbackReason = "Clipboard did not include a Figma file key and node id.";
  }

  const decoded = await decodeFigFile(bytes);
  return writeFigmaSnapshot(decoded, { ...base, ...(fallbackReason ? { fallbackReason } : {}) });
}

/**
 * Imports a Figma share link through the official REST API. Requires a token; the caller is
 * responsible for prompting the user to connect Figma when none is configured.
 */
export async function importFigmaFromUrl(
  opts: {
    workspaceRoot: string;
    fileKey: string;
    nodeId?: string | undefined;
    figmaToken: string;
    notes?: string | undefined;
    sourceUrl?: string | undefined;
  } & Omit<FigmaOfficialRenderOptions, "figmaToken">,
): Promise<LoomFigmaImportResult> {
  const official = await fetchOfficialFigmaSnapshot({
    token: opts.figmaToken,
    fileKey: opts.fileKey,
    nodeId: opts.nodeId,
    cacheDir: opts.restCacheDir,
    bypassCache: opts.bypassCache,
    fetchImpl: opts.fetchImpl,
  });
  return writeFigmaSnapshot(official.decoded, {
    workspaceRoot: opts.workspaceRoot,
    filename: `${official.nodeName || official.fileName}.fig`,
    source: "figma-url",
    notes: opts.notes,
    official,
    labelHint: official.nodeName,
    figmaUrl: opts.sourceUrl,
  });
}
