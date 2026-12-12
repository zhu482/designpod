import { existsSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isPathInside } from "@designpod/studio-engine/fs-utils";
import { renderHtmlThumbnailsToBuffers } from "@designpod/studio-engine/web-design/render-html-thumbnail";

const FIGMA_SNAPSHOT_HTML_RE = /^figma\/([^/]+)\/preview\.html$/i;
const OFFICIAL_FIGMA_SVG_MARKER = 'data-figma-render="official-rest-svg"';
const MAX_TREE_OUTLINE_LINES = 90;
const MAX_PROMPT_BLOCK_CHARS = 9_000;
const MAX_CONTEXT_MD_CHARS = 3_200;

const inFlightThumbnails = new Map<string, Promise<string | null>>();

function normalizeRelPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asRecordArray(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => asRecord(item) !== null);
}

/** True when a workspace-relative path points at an imported Figma snapshot preview. */
export function isFigmaSnapshotHtmlPath(relPath: string | undefined | null): boolean {
  if (!relPath) return false;
  return FIGMA_SNAPSHOT_HTML_RE.test(normalizeRelPath(relPath));
}

/** Extracts `figma/<slug>` from a Figma snapshot file path (preview.html, DESIGN.md, etc.). */
export function extractFigmaSnapshotDir(relPath: string | undefined | null): string | null {
  if (!relPath) return null;
  const clean = normalizeRelPath(relPath);
  const match = /^figma\/([^/]+)(?:\/|$)/i.exec(clean);
  return match?.[1] ? `figma/${match[1]}` : null;
}

/** True when an HTML document is an official Figma SVG wrapper (not editable semantic HTML). */
export function isOfficialFigmaSvgHtml(html: string | undefined | null): boolean {
  if (!html) return false;
  return html.slice(0, 1200).includes(OFFICIAL_FIGMA_SVG_MARKER);
}

function resolveExistingSnapshotThumbnail(
  workspaceRoot: string,
  snapshotDir: string,
): { absPath: string; relPath: string } | null {
  for (const filename of ["thumbnail.png", "thumbnail.jpg"]) {
    const relPath = `${snapshotDir}/${filename}`;
    const absPath = resolve(workspaceRoot, relPath);
    if (!isPathInside(workspaceRoot, absPath)) continue;
    try {
      if (existsSync(absPath) && statSync(absPath).size > 256) {
        return { absPath, relPath };
      }
    } catch {
      // Ignore unreadable thumbnail file and check the next candidate.
    }
  }
  return null;
}

/**
 * Ensures a Figma snapshot has a local raster reference image (`thumbnail.png` or `thumbnail.jpg`)
 * by rendering its local `preview.html` once via ODB's built-in thumbnail renderer. Zero extra
 * Figma REST API quota is spent. Deduplicates concurrent requests per snapshot.
 */
export async function ensureFigmaSnapshotThumbnail(args: {
  workspaceRoot: string;
  snapshotDir: string;
  previewHtmlPath?: string | undefined;
  viewportWidth?: number | undefined;
}): Promise<string | null> {
  const workspaceRoot = resolve(args.workspaceRoot);
  const snapshotDir = normalizeRelPath(args.snapshotDir).replace(/\/+$/, "");
  if (!snapshotDir) return null;
  const existing = resolveExistingSnapshotThumbnail(workspaceRoot, snapshotDir);
  if (existing) return existing.absPath;
  if (process.env.VITEST) return null;

  const previewRel = args.previewHtmlPath
    ? normalizeRelPath(args.previewHtmlPath)
    : `${snapshotDir}/preview.html`;
  const previewAbs = resolve(workspaceRoot, previewRel);
  if (!isPathInside(workspaceRoot, previewAbs) || !existsSync(previewAbs)) return null;

  const lockKey = `${workspaceRoot}::${snapshotDir}`;
  const inFlight = inFlightThumbnails.get(lockKey);
  if (inFlight) return inFlight;

  const task = (async (): Promise<string | null> => {
    try {
      const html = await readFile(previewAbs, "utf8");
      if (!html.trim()) return null;
      const rendered = await renderHtmlThumbnailsToBuffers(html, {
        absPath: previewAbs,
        workspaceDir: workspaceRoot,
        viewportWidth: args.viewportWidth ?? 1440,
        fullPage: true,
        alsoFullPage: false,
        isPresentation: false,
        priority: "low",
      });
      const buf = rendered.canvas ?? rendered.hero;
      if (!buf || buf.byteLength < 256) return null;
      const outAbs = join(dirname(previewAbs), "thumbnail.jpg");
      if (!isPathInside(workspaceRoot, outAbs)) return null;
      await writeFile(outAbs, buf);
      return outAbs;
    } catch {
      return null;
    } finally {
      inFlightThumbnails.delete(lockKey);
    }
  })();

  inFlightThumbnails.set(lockKey, task);
  return task;
}

/** Fire-and-forget wrapper called right after Figma import so visual previews are warm for AI. */
export function scheduleFigmaSnapshotThumbnail(args: {
  workspaceRoot: string;
  snapshotDir: string;
  previewHtmlPath?: string | undefined;
  viewportWidth?: number | undefined;
}): void {
  if (process.env.VITEST) return;
  void ensureFigmaSnapshotThumbnail(args).catch(() => undefined);
}

interface TreeNodeLike {
  id?: string;
  name?: string;
  type?: string;
  parentId?: string;
  box?: { w?: number; h?: number };
  characters?: string;
  autoLayout?: { mode?: string; spacing?: number };
}

/** Distills a Figma `tree.json` into a compact semantic outline (hierarchy + real copy + layout). */
function summarizeFigmaTreeJson(rawJson: string): string {
  let nodes: TreeNodeLike[];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return "";
    nodes = parsed as TreeNodeLike[];
  } catch {
    return "";
  }
  if (nodes.length === 0) return "";

  const depthById = new Map<string, number>();
  const lines: string[] = [];
  for (const node of nodes) {
    if (lines.length >= MAX_TREE_OUTLINE_LINES) break;
    if (!node || typeof node !== "object") continue;
    const type = typeof node.type === "string" ? node.type : "";
    const id = typeof node.id === "string" ? node.id : "";
    const parentDepth = node.parentId ? (depthById.get(node.parentId) ?? 0) : -1;
    const depth = Math.min(5, parentDepth + 1);
    if (id) depthById.set(id, depth);

    const text =
      typeof node.characters === "string" ? node.characters.replace(/\s+/g, " ").trim() : "";
    const isStructural =
      type === "FRAME" ||
      type === "SECTION" ||
      type === "COMPONENT" ||
      type === "INSTANCE" ||
      type === "GROUP";
    if (!text && (!isStructural || depth > 3)) continue;
    if (!text && node.box && (node.box.w ?? 0) < 40 && (node.box.h ?? 0) < 24) continue;

    const indent = "  ".repeat(Math.max(0, depth));
    const name = typeof node.name === "string" ? node.name.trim().slice(0, 48) : "";
    const size =
      node.box && (node.box.w ?? 0) > 0 && (node.box.h ?? 0) > 0
        ? ` ${Math.round(node.box.w ?? 0)}×${Math.round(node.box.h ?? 0)}`
        : "";
    const layout = node.autoLayout?.mode
      ? ` [${node.autoLayout.mode}${node.autoLayout.spacing !== undefined ? ` gap=${node.autoLayout.spacing}` : ""}]`
      : "";
    if (text) {
      lines.push(`${indent}- TEXT "${text.slice(0, 120)}"`);
    } else if (name) {
      lines.push(`${indent}- ${type} "${name}"${size}${layout}`);
    }
  }
  return lines.join("\n");
}

export interface ResolvedUpstreamFigmaContext {
  readonly snapshots: ReadonlyArray<{
    readonly label: string;
    readonly snapshotDir: string;
    readonly designSystemMarkdown?: string | undefined;
    readonly thumbnailAbsPath?: string | undefined;
  }>;
  /** Ready-to-use Design System extracted from the primary upstream Figma card. */
  readonly primaryDesignSystem?: {
    readonly name: string;
    readonly markdown: string;
    readonly hasCoverReference: boolean;
  };
  /** High-signal semantic blueprint & copy digest from `DESIGN-context.md` + `tree.json`. */
  readonly promptBlock: string;
  /** Local raster reference images for vision models (`thumbnail.png` / `thumbnail.jpg`). */
  readonly thumbnailPaths: readonly string[];
  /** True when `sourcePath` itself was an official Figma SVG snapshot rather than semantic HTML. */
  readonly sourceIsFigmaSnapshot: boolean;
}

function readSnapshotDirFromNode(node: Record<string, unknown>): {
  snapshotDir: string;
  label: string;
  previewHtmlPath?: string;
  viewportWidth?: number;
} | null {
  const figmaSource = asRecord(node.figmaSource);
  const rawDir =
    (typeof figmaSource?.snapshotDir === "string" && figmaSource.snapshotDir.trim()) ||
    extractFigmaSnapshotDir(
      typeof node.projectFilePath === "string" ? node.projectFilePath : undefined,
    );
  if (!rawDir) return null;
  const snapshotDir = normalizeRelPath(rawDir).replace(/\/+$/, "");
  const title = typeof node.title === "string" && node.title.trim() ? node.title.trim() : "Figma";
  const previewHtmlPath =
    typeof node.projectFilePath === "string" && isFigmaSnapshotHtmlPath(node.projectFilePath)
      ? normalizeRelPath(node.projectFilePath)
      : `${snapshotDir}/preview.html`;
  const width =
    typeof node.width === "number" && Number.isFinite(node.width) ? node.width : undefined;
  return {
    snapshotDir,
    label: title,
    previewHtmlPath,
    ...(width && width >= 360 ? { viewportWidth: Math.max(1280, Math.round(width * 2)) } : {}),
  };
}

/**
 * Inspects a target card's incoming canvas edges, explicit `upstreamCardIds`, and `sourcePath`
 * to gather authoritative Figma `DESIGN.md`, semantic layer/copy outlines, and raster reference
 * screenshots for downstream webpage or presentation generation.
 */
export async function resolveUpstreamFigmaContext(args: {
  workspaceRoot: string;
  canvasState: unknown;
  targetCardId?: string | undefined;
  upstreamCardIds?: readonly string[] | undefined;
  sourcePath?: string | undefined;
  ensureThumbnails?: boolean | undefined;
}): Promise<ResolvedUpstreamFigmaContext | null> {
  const workspaceRoot = resolve(args.workspaceRoot);
  const state = asRecord(args.canvasState);
  const basicNodes = asRecordArray(state?.workbenchBasicNodes);
  const edges = asRecordArray(state?.workbenchEdges);

  const candidateIds = new Set<string>();
  for (const id of args.upstreamCardIds ?? []) {
    if (typeof id === "string" && id.trim()) candidateIds.add(id.trim());
  }
  const targetId = args.targetCardId?.trim();
  if (targetId) {
    for (const edge of edges) {
      if (edge.target !== targetId) continue;
      const edgeData = asRecord(edge.data);
      if (edgeData?.paused === true) continue;
      if (typeof edge.source === "string" && edge.source.trim()) {
        candidateIds.add(edge.source.trim());
      }
    }
  }

  const byDir = new Map<
    string,
    { label: string; snapshotDir: string; previewHtmlPath?: string; viewportWidth?: number }
  >();
  for (const node of basicNodes) {
    const id = typeof node.id === "string" ? node.id : "";
    if (!id || !candidateIds.has(id)) continue;
    const info = readSnapshotDirFromNode(node);
    if (info && !byDir.has(info.snapshotDir)) {
      byDir.set(info.snapshotDir, info);
    }
  }

  const sourceDir = extractFigmaSnapshotDir(args.sourcePath);
  const sourceIsFigmaSnapshot = Boolean(sourceDir && isFigmaSnapshotHtmlPath(args.sourcePath));
  if (sourceDir && !byDir.has(sourceDir)) {
    const label = sourceDir.replace(/^figma\//i, "") || "Figma";
    byDir.set(sourceDir, {
      label,
      snapshotDir: sourceDir,
      previewHtmlPath: args.sourcePath
        ? normalizeRelPath(args.sourcePath)
        : `${sourceDir}/preview.html`,
    });
  }

  if (byDir.size === 0) return null;

  const snapshots: Array<{
    label: string;
    snapshotDir: string;
    designSystemMarkdown?: string;
    thumbnailAbsPath?: string;
  }> = [];
  const sections: string[] = [];
  const thumbnailPaths: string[] = [];

  for (const item of [...byDir.values()].slice(0, 3)) {
    const dirAbs = resolve(workspaceRoot, item.snapshotDir);
    if (!isPathInside(workspaceRoot, dirAbs)) continue;

    const readTextIfPresent = async (file: string): Promise<string> => {
      const abs = join(dirAbs, file);
      if (!isPathInside(workspaceRoot, abs) || !existsSync(abs)) return "";
      try {
        return (await readFile(abs, "utf8")).trim();
      } catch {
        return "";
      }
    };

    const [designMd, contextMd, treeRaw] = await Promise.all([
      readTextIfPresent("DESIGN.md"),
      readTextIfPresent("DESIGN-context.md"),
      readTextIfPresent("tree.json"),
    ]);

    let thumbAbs = resolveExistingSnapshotThumbnail(workspaceRoot, item.snapshotDir)?.absPath;
    if (!thumbAbs && args.ensureThumbnails !== false) {
      thumbAbs =
        (await ensureFigmaSnapshotThumbnail({
          workspaceRoot,
          snapshotDir: item.snapshotDir,
          previewHtmlPath: item.previewHtmlPath,
          viewportWidth: item.viewportWidth,
        })) ?? undefined;
    }
    if (thumbAbs && !thumbnailPaths.includes(thumbAbs)) {
      thumbnailPaths.push(thumbAbs);
    }

    snapshots.push({
      label: item.label,
      snapshotDir: item.snapshotDir,
      ...(designMd ? { designSystemMarkdown: designMd } : {}),
      ...(thumbAbs ? { thumbnailAbsPath: thumbAbs } : {}),
    });

    const treeOutline = treeRaw ? summarizeFigmaTreeJson(treeRaw) : "";
    const blockLines = [
      `### Upstream Figma Design Reference: ${item.label}`,
      `- Snapshot folder: \`${item.snapshotDir}/\``,
      ...(thumbAbs
        ? [
            "- Visual screenshot attached to this turn — match its real visual hierarchy, palette, density, typography, borders, and surface contrast verbatim.",
          ]
        : []),
      ...(sourceIsFigmaSnapshot
        ? [
            "- The source card is a pixel-exact Figma snapshot (SVG render), NOT hand-written HTML. Author clean, modern, responsive semantic HTML+CSS (do NOT copy raw `<svg>` bitmap dumps) that faithfully continues or modifies this Figma design.",
          ]
        : [
            "- Treat this Figma design as the authoritative visual & structural reference when creating or extending the requested page.",
          ]),
      ...(contextMd ? ["", contextMd.slice(0, MAX_CONTEXT_MD_CHARS)] : []),
      ...(treeOutline ? ["", "#### Layer & Copy Outline (from Figma tree.json)", treeOutline] : []),
    ];
    sections.push(blockLines.join("\n"));
  }

  if (snapshots.length === 0) return null;

  const primary = snapshots.find((s) => s.designSystemMarkdown?.trim());
  const promptBlock = ["## Figma Source Design Context (Authoritative)", ...sections]
    .join("\n\n")
    .slice(0, MAX_PROMPT_BLOCK_CHARS);

  return {
    snapshots,
    ...(primary?.designSystemMarkdown
      ? {
          primaryDesignSystem: {
            name: `${primary.label} (Figma)`,
            markdown: primary.designSystemMarkdown,
            hasCoverReference: Boolean(primary.thumbnailAbsPath),
          },
        }
      : {}),
    promptBlock,
    thumbnailPaths,
    sourceIsFigmaSnapshot,
  };
}
