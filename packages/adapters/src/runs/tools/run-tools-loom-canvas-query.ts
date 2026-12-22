import { existsSync, readFileSync } from "node:fs";
import type { DesignSystemAsset } from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import {
  collectCanvasReferencedFilePaths,
  normalizeCanvasRelPath,
} from "@designpod/studio-engine/canvas-context";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { auditDesignSystemMarkdown } from "@designpod/studio-engine/design-system";
import { multiImageToolResult } from "../../media/tool-result-image.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveTargetProjectId,
  scopedKeyForRun,
} from "./run-tools-loom-shared.js";

const DEFAULT_MAX_CONTENT_CHARS = 40_000;
const MAX_ALLOWED_CONTENT_CHARS = 200_000;
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const MAX_PREVIEW_IMAGE_BYTES = 12 * 1024 * 1024;

type RawRecord = Record<string, unknown>;

function asRecord(val: unknown): RawRecord | null {
  return val && typeof val === "object" && !Array.isArray(val) ? (val as RawRecord) : null;
}

function asRecordArray(val: unknown): RawRecord[] {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is RawRecord => Boolean(asRecord(item)));
}

function optStr(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function readNodeDesignSystemId(node: RawRecord): string | undefined {
  const direct = optStr(node.designSystemId);
  if (direct) return direct;
  const snap = asRecord(node.designSystemSnapshot);
  return optStr(snap?.id);
}

function readNodeFilePath(node: RawRecord): string | undefined {
  return (
    optStr(node.projectFilePath) ??
    optStr(node.filePath) ??
    optStr(node.imageFilePath) ??
    optStr(node.path) ??
    optStr(node.src)
  );
}

function clampMaxChars(val: unknown): number {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return Math.min(Math.floor(val), MAX_ALLOWED_CONTENT_CHARS);
  }
  return DEFAULT_MAX_CONTENT_CHARS;
}

function sliceContent(text: string, maxChars: number): { content: string; truncated: boolean } {
  if (text.length <= maxChars) return { content: text, truncated: false };
  return { content: text.slice(0, maxChars), truncated: true };
}

function normalizeWorkspaceImagePath(rawPath: string | undefined): string | undefined {
  if (!rawPath) return undefined;
  const clean = rawPath.split(/[?#]/)[0]?.trim() ?? "";
  if (!clean) return undefined;
  const apiMatch = /^\/api\/loom\/files\/[^/]+\/(.+)$/.exec(clean);
  const rel = apiMatch?.[1] ? decodeURIComponent(apiMatch[1]) : clean;
  if (/^https?:\/\//i.test(rel) || rel.startsWith("data:") || rel.startsWith("/api/")) {
    return undefined;
  }
  return IMAGE_FILE_EXT_RE.test(rel) ? rel : undefined;
}

async function readCanvasImagePreviewBytes(
  canvasStore: LoomCanvasStore,
  agentKey: string,
  rawPath: string | undefined,
): Promise<Buffer | undefined> {
  const rel = normalizeWorkspaceImagePath(rawPath);
  if (!rel) return undefined;
  try {
    const absPath = await canvasStore.resolveSafeFilePath(agentKey, rel);
    if (!existsSync(absPath)) return undefined;
    const bytes = readFileSync(absPath);
    return bytes.byteLength > 0 && bytes.byteLength <= MAX_PREVIEW_IMAGE_BYTES ? bytes : undefined;
  } catch {
    return undefined;
  }
}

function buildEdgeMaps(edges: readonly RawRecord[]): {
  incoming: Map<string, string[]>;
  outgoing: Map<string, string[]>;
} {
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const source = optStr(edge.source);
    const target = optStr(edge.target);
    if (!source || !target) continue;
    const edgeData = asRecord(edge.data);
    if (edgeData?.paused || edge.paused === true) continue;
    const inList = incoming.get(target) ?? [];
    if (!inList.includes(source)) inList.push(source);
    incoming.set(target, inList);
    const outList = outgoing.get(source) ?? [];
    if (!outList.includes(target)) outList.push(target);
    outgoing.set(source, outList);
  }
  return { incoming, outgoing };
}

function normalizeCardKind(node: RawRecord): string {
  const rawKind = optStr(node.kind) ?? "card";
  const filePath = readNodeFilePath(node) ?? "";
  if (rawKind === "page" && /(?:^|\/)outputs\/presentations\//i.test(filePath)) {
    return "presentation";
  }
  return rawKind;
}

function summarizeBasicNode(
  node: RawRecord,
  incoming: Map<string, string[]>,
  outgoing: Map<string, string[]>,
) {
  const id = optStr(node.id) ?? "";
  const rawKind = optStr(node.kind) ?? "card";
  const normalizedKind = normalizeCardKind(node);
  const designSystemId = rawKind === "design-system" ? readNodeDesignSystemId(node) : undefined;
  const filePath = readNodeFilePath(node);
  const snap = asRecord(node.designSystemSnapshot);
  const title =
    optStr(node.title) ??
    (rawKind === "design-system" ? optStr(snap?.name) : undefined) ??
    designSystemId ??
    id;
  const status = optStr(node.status);
  const processRole = optStr(node.processRole);
  const processForCardId = optStr(node.processForCardId);
  const upstream = incoming.get(id) ?? [];
  const downstream = outgoing.get(id) ?? [];
  return {
    id,
    kind: normalizedKind,
    ...(normalizedKind !== rawKind ? { rawKind } : {}),
    title,
    ...(status ? { status } : {}),
    ...(designSystemId ? { designSystemId } : {}),
    ...(processRole ? { processRole } : {}),
    ...(processForCardId ? { processForCardId } : {}),
    ...(filePath ? { filePath } : {}),
    ...(upstream.length > 0 ? { upstream } : {}),
    ...(downstream.length > 0 ? { downstream } : {}),
  };
}

function summarizeImageNode(
  img: RawRecord,
  incoming: Map<string, string[]>,
  outgoing: Map<string, string[]>,
) {
  const id = optStr(img.id) ?? "";
  const title =
    optStr(img.title) ??
    optStr(img.name) ??
    optStr(img.caption) ??
    optStr(img.prompt)?.slice(0, 60) ??
    id;
  const filePath = readNodeFilePath(img);
  const status = optStr(img.status);
  const upstream = incoming.get(id) ?? [];
  const downstream = outgoing.get(id) ?? [];
  return {
    id,
    kind: "image" as const,
    title,
    ...(status ? { status } : {}),
    ...(filePath ? { filePath } : {}),
    ...(upstream.length > 0 ? { upstream } : {}),
    ...(downstream.length > 0 ? { downstream } : {}),
  };
}

function matchesKindFilter(cardKind: string, rawKind: string | undefined, filter: string): boolean {
  if (!filter || filter === "all") return true;
  if (cardKind === filter || rawKind === filter) return true;
  if (filter === "page" && cardKind === "presentation") return true;
  return false;
}

function matchesQuery(
  card: {
    readonly id: string;
    readonly title: string;
    readonly designSystemId?: string;
    readonly filePath?: string;
  },
  needle: string,
): boolean {
  if (!needle) return true;
  const hay =
    `${card.id} ${card.title} ${card.designSystemId ?? ""} ${card.filePath ?? ""}`.toLowerCase();
  return hay.includes(needle);
}

/**
 * Resolves a Design System directly from an existing card on the active project canvas
 * (covering both PPT/webpage-generated `proc-design-spec-*` cards and user-edited canvas cards).
 */
export async function resolveDesignSystemFromCanvasState(input: {
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly canvasState: RawRecord | null | undefined;
  readonly designSystemId: string;
}): Promise<{
  readonly asset: DesignSystemAsset;
  readonly nodeId: string;
  readonly existingSnapshot?: LoomCanvasRecord;
} | null> {
  const targetId = input.designSystemId.trim();
  if (!targetId || !input.canvasState) return null;

  const basicNodes = asRecordArray(input.canvasState.workbenchBasicNodes);
  const matched = basicNodes.find((node) => {
    if (optStr(node.kind) !== "design-system") return false;
    const nodeId = optStr(node.id);
    const dsId = readNodeDesignSystemId(node);
    return dsId === targetId || nodeId === targetId;
  });
  if (!matched) return null;

  const nodeId = optStr(matched.id) ?? targetId;
  const resolvedId = readNodeDesignSystemId(matched) ?? nodeId;
  const snap = asRecord(matched.designSystemSnapshot);
  const title = optStr(matched.title) ?? optStr(snap?.name) ?? resolvedId;

  let markdown = typeof matched.text === "string" && matched.text.trim() ? matched.text.trim() : "";
  const filePath = readNodeFilePath(matched);
  if (!markdown && filePath) {
    try {
      const file = await input.canvasStore.readTextFile(input.agentKey, filePath);
      if (file.content.trim()) {
        markdown = file.content.trim();
      }
    } catch {
      // Fallback if file cannot be read.
    }
  }
  if (!markdown) return null;

  const { parsed, audit } = auditDesignSystemMarkdown(markdown);
  const now = new Date().toISOString();
  const polarityRaw = parsed.frontmatter.polarity;
  const isDarkPolarity =
    polarityRaw === "dark" ||
    /dark|obsidian|blueprint|暗黑|深色/i.test(
      `${String(parsed.materials.archetype || "")} ${title}`,
    );
  const displayName =
    optStr(matched.title) ?? optStr(parsed.frontmatter.name) ?? optStr(snap?.name) ?? resolvedId;
  const description =
    optStr(parsed.frontmatter.description) ??
    optStr(parsed.overview) ??
    optStr(snap?.description) ??
    `${displayName} 设计规范`;

  const asset: DesignSystemAsset = {
    id: resolvedId,
    name: displayName,
    description,
    source: optStr(parsed.frontmatter.source) ?? optStr(snap?.source) ?? "loom-canvas-card",
    modality: "web",
    density: "comfortable",
    confidence: 0.95,
    tags: isDarkPolarity ? ["画布规范", "暗黑风格"] : ["画布规范", "浅色风格"],
    isPreset: false,
    currentVersionId: optStr(snap?.currentVersionId) ?? "v1",
    versionCount: typeof snap?.versionCount === "number" ? snap.versionCount : 1,
    markdown,
    tokensCss: "",
    parsed,
    audit,
    versions: [],
    createdAt: now,
    updatedAt: now,
  };

  return {
    asset,
    nodeId,
    ...(snap ? { existingSnapshot: snap as LoomCanvasRecord } : {}),
  };
}

async function loomCanvasQuery(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }

  const action = optStr(call.args.action);
  if (!action) {
    return call.finish({
      error: "action is required. Use one of: overview, get_card, read_file.",
    });
  }

  const { canvasStore, mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);

  try {
    if (action === "list_projects") {
      return call.finish({
        error:
          "loom_canvas_query is strictly scoped to the active project canvas. Use loom_canvas(action='list_projects') to list or switch projects.",
      });
    }

    if (action === "read_file") {
      const relPath = optStr(call.args.path);
      if (!relPath) return call.finish({ error: "path is required for action='read_file'." });
      const file = await canvasStore.readTextFile(scoped.key, relPath);
      const maxChars = clampMaxChars(call.args.max_chars);
      const sliced = sliceContent(file.content, maxChars);
      return call.finish({
        path: relPath,
        content: sliced.content,
        size: file.size,
        ...(sliced.truncated ? { truncated: true, totalChars: file.content.length } : {}),
      });
    }

    if (action === "overview") {
      // Strictly scoped to the active project canvas (never scan other projects).
      const resolvedProjectId = await resolveTargetProjectId(canvasStore, scoped.key);
      const activeCardIds = new Set(
        [...(ctx.state?.precreatedCanvasCards?.values() ?? [])].map((entry) => entry.cardId),
      );
      await mediaReady;
      await mediaService
        .reconcileCanvasGeneratingCards(scoped.key, resolvedProjectId, { activeCardIds })
        .catch(() => false);
      const [snapshot, meta, files] = await Promise.all([
        canvasStore.getCanvasState(scoped.key, resolvedProjectId),
        canvasStore.getProjectMeta(scoped.key, resolvedProjectId).catch(() => null),
        canvasStore.listFiles(scoped.key).catch(() => []),
      ]);
      const state = asRecord(snapshot.state) ?? {};
      const basicNodes = asRecordArray(state.workbenchBasicNodes);
      const imageNodes = asRecordArray(state.workbenchImages);
      const orgGroups = asRecordArray(state.workbenchOrganizationGroups);
      const edges = asRecordArray(state.workbenchEdges);
      const { incoming, outgoing } = buildEdgeMaps(edges);

      const kindFilter = (optStr(call.args.kind) ?? "all").toLowerCase();
      const queryNeedle = (optStr(call.args.query) ?? "").toLowerCase();
      const includeRawState = call.args.include_raw_state === true;

      const allBasicSummaries = basicNodes
        .map((n) => summarizeBasicNode(n, incoming, outgoing))
        .filter((c) => Boolean(c.id));
      const allImageSummaries = imageNodes
        .map((img) => summarizeImageNode(img, incoming, outgoing))
        .filter((c) => Boolean(c.id));

      const cards = [
        ...allBasicSummaries.filter(
          (c) => matchesKindFilter(c.kind, c.rawKind, kindFilter) && matchesQuery(c, queryNeedle),
        ),
        ...allImageSummaries.filter(
          (c) => matchesKindFilter(c.kind, undefined, kindFilter) && matchesQuery(c, queryNeedle),
        ),
      ];

      const designSystems = allBasicSummaries
        .filter((c) => c.kind === "design-system")
        .map((c) => ({
          id: c.id,
          designSystemId: c.designSystemId ?? c.id,
          title: c.title,
          ...(c.processRole ? { processRole: c.processRole } : {}),
          ...(c.filePath ? { filePath: c.filePath } : {}),
          linkedCardIds: c.downstream ?? [],
        }));

      const groups = orgGroups
        .map((g) => {
          const id = optStr(g.id) ?? "";
          const name = optStr(g.name) ?? "";
          const layoutMode = optStr(g.layoutMode) === "table" ? "table" : "free";
          const memberIds = Array.isArray(g.memberIds)
            ? g.memberIds.filter(
                (item): item is string => typeof item === "string" && Boolean(item),
              )
            : [];
          const rows = Array.isArray(g.rows)
            ? g.rows
                .map((row, idx) => {
                  const rec = asRecord(row);
                  if (!rec) return null;
                  const ids = Array.isArray(rec.memberIds)
                    ? rec.memberIds.filter(
                        (item): item is string => typeof item === "string" && Boolean(item),
                      )
                    : [];
                  return {
                    id: optStr(rec.id) ?? `row-${idx + 1}`,
                    memberIds: ids,
                  };
                })
                .filter((row): row is { id: string; memberIds: string[] } => Boolean(row))
            : undefined;
          return {
            id,
            name,
            layoutMode,
            memberIds,
            ...(rows && rows.length > 0 ? { rows } : {}),
          };
        })
        .filter((g) => Boolean(g.id));

      const referencedPaths = collectCanvasReferencedFilePaths(state);
      const projectFiles = files.filter((entry) =>
        referencedPaths.has(normalizeCanvasRelPath(entry.path)),
      );

      return call.finish({
        projectId: resolvedProjectId,
        revision: snapshot.revision,
        meta,
        designSystems,
        cards,
        groups,
        files: projectFiles.slice(0, 100),
        ...(includeRawState ? { state: snapshot.state } : {}),
        ...(activeCardIds.size > 0 ? { activeTurnPrecreatedCardIds: [...activeCardIds] } : {}),
      });
    }

    if (action === "get_card") {
      const cardId = optStr(call.args.card_id);
      const designSystemId = optStr(call.args.design_system_id);
      if (!cardId && !designSystemId) {
        return call.finish({
          error: "card_id or design_system_id is required for action='get_card'.",
        });
      }
      const includeContent = call.args.include_content !== false;
      const maxChars = clampMaxChars(call.args.max_chars);
      // Strictly scoped to the active project canvas (never scan other projects).
      const resolvedProjectId = await resolveTargetProjectId(canvasStore, scoped.key);

      const snapshot = await canvasStore.getCanvasState(scoped.key, resolvedProjectId);
      const state = asRecord(snapshot.state) ?? {};
      const basicNodes = asRecordArray(state.workbenchBasicNodes);
      const imageNodes = asRecordArray(state.workbenchImages);
      const edges = asRecordArray(state.workbenchEdges);
      const { incoming, outgoing } = buildEdgeMaps(edges);

      const matchedBasic = basicNodes.find((n) => {
        const nid = optStr(n.id);
        const dsId = readNodeDesignSystemId(n);
        if (cardId && nid === cardId) return true;
        if (designSystemId && (dsId === designSystemId || nid === designSystemId)) return true;
        return false;
      });

      if (matchedBasic) {
        const summary = summarizeBasicNode(matchedBasic, incoming, outgoing);
        const snap = asRecord(matchedBasic.designSystemSnapshot);
        const storyboardRaw = asRecord(matchedBasic.storyboard);
        const timelineFilePath = optStr(matchedBasic.timelineFilePath);
        let clipTimelineRaw = asRecord(matchedBasic.clipTimeline);
        if (!clipTimelineRaw && summary.kind === "clip") {
          const fallbackTimelinePath =
            timelineFilePath ??
            (summary.filePath && /\.json$/i.test(summary.filePath) ? summary.filePath : undefined);
          if (fallbackTimelinePath) {
            try {
              const file = await canvasStore.readTextFile(scoped.key, fallbackTimelinePath);
              const parsed = JSON.parse(file.content) as unknown;
              clipTimelineRaw = asRecord(parsed);
            } catch {
              // Fall back to empty when timeline file cannot be parsed.
            }
          }
        }
        const storyboardSummary = storyboardRaw
          ? (() => {
              const localAssets = asRecordArray(storyboardRaw.assets);
              const localIds = new Set(
                localAssets.map((a) => optStr(a.id)).filter((v): v is string => Boolean(v)),
              );
              const globalAssets = asRecordArray(state.workbenchStoryboardAssets).filter(
                (a) =>
                  optStr(a.ownerStoryboardId) === cardId ||
                  (optStr(a.id) ? localIds.has(optStr(a.id)!) : false),
              );
              const mergedAssetMap = new Map<string, Record<string, unknown>>();
              for (const asset of [...localAssets, ...globalAssets]) {
                const id = optStr(asset.id);
                if (id) mergedAssetMap.set(id, asset);
              }
              const extractAssetRef = (asset: Record<string, unknown>): string | undefined => {
                const variants = asRecordArray(asset.variants);
                const activeId = optStr(asset.activeVariantId);
                const active = variants.find((v) => optStr(v.id) === activeId) ?? variants[0];
                return (
                  optStr(active?.referencePath) ??
                  optStr(active?.imagePath) ??
                  optStr(asset.referencePath) ??
                  optStr(asset.imagePath)
                );
              };
              return {
                ...(optStr(storyboardRaw.aspectRatio)
                  ? { aspectRatio: optStr(storyboardRaw.aspectRatio) }
                  : {}),
                ...(optStr(storyboardRaw.visualStyle)
                  ? { visualStyle: optStr(storyboardRaw.visualStyle) }
                  : {}),
                assets: [...mergedAssetMap.values()].map((asset) => {
                  const referencePath = extractAssetRef(asset);
                  return {
                    id: optStr(asset.id) ?? "",
                    kind: optStr(asset.kind) ?? "character",
                    name: optStr(asset.name) ?? "",
                    ...(optStr(asset.description)
                      ? { description: optStr(asset.description) }
                      : {}),
                    ...(optStr(asset.activeVariantId)
                      ? { activeVariantId: optStr(asset.activeVariantId) }
                      : {}),
                    ...(referencePath ? { referencePath } : {}),
                  };
                }),
                shots: asRecordArray(storyboardRaw.shots).map((shot, idx) => {
                  const tailFrame = asRecord(shot.tailFrame);
                  const tailPath =
                    optStr(tailFrame?.selectedImagePath) ?? optStr(tailFrame?.imagePath);
                  const tailNodeId = optStr(tailFrame?.imageNodeId);
                  const chars = asRecordArray(shot.characters)
                    .map((ref) => ({
                      assetId: optStr(ref.assetId) ?? "",
                      ...(optStr(ref.variantId) ? { variantId: optStr(ref.variantId) } : {}),
                    }))
                    .filter((ref) => ref.assetId.length > 0);
                  const sceneRef = asRecord(shot.scene);
                  const sceneAssetId = optStr(sceneRef?.assetId);
                  return {
                    index: idx + 1,
                    shotIndex0: idx,
                    id: optStr(shot.id) ?? `shot-${idx + 1}`,
                    ...(optStr(shot.title) ? { title: optStr(shot.title) } : {}),
                    ...(optStr(shot.description) ? { description: optStr(shot.description) } : {}),
                    ...(optStr(shot.finalPrompt) ? { finalPrompt: optStr(shot.finalPrompt) } : {}),
                    ...(optStr(shot.shotSize) ? { shotSize: optStr(shot.shotSize) } : {}),
                    ...(optStr(shot.cameraMovement)
                      ? { cameraMovement: optStr(shot.cameraMovement) }
                      : {}),
                    ...(optStr(shot.lighting) ? { lighting: optStr(shot.lighting) } : {}),
                    ...(optStr(shot.dialogue) ? { dialogue: optStr(shot.dialogue) } : {}),
                    ...(optStr(shot.sound) ? { sound: optStr(shot.sound) } : {}),
                    ...(typeof shot.durationSec === "number"
                      ? { durationSec: shot.durationSec }
                      : {}),
                    ...(chars.length > 0 ? { characters: chars } : {}),
                    ...(sceneAssetId
                      ? {
                          scene: {
                            assetId: sceneAssetId,
                            ...(optStr(sceneRef?.variantId)
                              ? { variantId: optStr(sceneRef?.variantId) }
                              : {}),
                          },
                        }
                      : {}),
                    ...(optStr(shot.selectedImagePath)
                      ? { selectedImagePath: optStr(shot.selectedImagePath) }
                      : {}),
                    ...(optStr(shot.imageNodeId) ? { imageNodeId: optStr(shot.imageNodeId) } : {}),
                    ...(tailPath || tailNodeId
                      ? {
                          tailFrame: {
                            ...(tailPath ? { selectedImagePath: tailPath } : {}),
                            ...(tailNodeId ? { imageNodeId: tailNodeId } : {}),
                          },
                        }
                      : {}),
                    ...(optStr(shot.videoNodeId) ? { videoNodeId: optStr(shot.videoNodeId) } : {}),
                  };
                }),
              };
            })()
          : undefined;
        let content: string | undefined;
        let truncated = false;
        let totalChars: number | undefined;
        if (includeContent) {
          let rawText: string | undefined;
          if (summary.filePath) {
            try {
              const file = await canvasStore.readTextFile(scoped.key, summary.filePath);
              rawText = file.content;
            } catch {
              // Fall back to inline text if file read fails.
            }
          }
          if (rawText === undefined && typeof matchedBasic.text === "string") {
            rawText = matchedBasic.text;
          }
          if (rawText !== undefined) {
            const sliced = sliceContent(rawText, maxChars);
            content = sliced.content;
            truncated = sliced.truncated;
            totalChars = rawText.length;
          }
        }
        return call.finish({
          projectId: resolvedProjectId,
          revision: snapshot.revision,
          card: {
            ...summary,
            ...(snap ? { designSystemSnapshot: snap } : {}),
            ...(storyboardSummary ? { storyboard: storyboardSummary } : {}),
            ...(timelineFilePath ? { timelineFilePath } : {}),
            ...(clipTimelineRaw ? { clipTimeline: clipTimelineRaw } : {}),
            ...(content !== undefined ? { content } : {}),
            ...(truncated ? { truncated: true, totalChars } : {}),
          },
        });
      }

      if (cardId) {
        const matchedImg = imageNodes.find((img) => optStr(img.id) === cardId);
        if (matchedImg) {
          const summary = summarizeImageNode(matchedImg, incoming, outgoing);
          const imageDetails = {
            projectId: resolvedProjectId,
            revision: snapshot.revision,
            card: {
              ...summary,
              ...(optStr(matchedImg.prompt) ? { prompt: optStr(matchedImg.prompt) } : {}),
              ...(typeof matchedImg.width === "number" ? { width: matchedImg.width } : {}),
              ...(typeof matchedImg.height === "number" ? { height: matchedImg.height } : {}),
            },
          };
          const previewBytes = await readCanvasImagePreviewBytes(
            canvasStore,
            scoped.key,
            summary.filePath ?? optStr(matchedImg.src),
          );
          if (previewBytes) {
            return call.finish(
              await multiImageToolResult(
                [
                  {
                    label: `${summary.title} (canvas:${resolvedProjectId}/${summary.id})`,
                    bytes: previewBytes,
                  },
                ],
                imageDetails,
                Boolean(ctx.computer?.modelSeesImages),
                { maxImages: 1, maxEdge: 1280 },
              ),
            );
          }
          return call.finish(imageDetails);
        }
      }

      return call.finish({
        error: `Canvas card not found (${cardId ?? designSystemId}) in active project.`,
      });
    }

    return call.finish({
      error: `Unsupported loom_canvas_query action: "${action}". Use one of: overview, get_card, read_file.`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomCanvasQueryToolHandlers: ToolHandlers = {
  loom_canvas_query: loomCanvasQuery,
};
