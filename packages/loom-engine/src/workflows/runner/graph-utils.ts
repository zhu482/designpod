import type { LibraryGraphWorkflowLineage } from "@designpod/canvas-contracts/library";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import type { LoomWorkflowStore } from "../workflow-store.js";
import type { WorkflowUpstreamContext, WorkflowUpstreamMediaItem } from "./types.js";

export function isConditionEdgeMatched(
  edge: LoomWorkflowEdge,
  srcNode: LoomWorkflowNode | undefined,
  srcStep: LoomWorkflowStepRun,
  allEdges: readonly LoomWorkflowEdge[],
  backEdgeIds: ReadonlySet<string>,
): boolean {
  if (srcNode?.kind !== "condition" || !srcStep.branchTaken) {
    return true;
  }
  const outgoingForward = allEdges.filter(
    (e) => e.source === edge.source && !backEdgeIds.has(e.id),
  );
  const hasAnyBranchLabel = outgoingForward.some(
    (e) => typeof e.branch === "string" && e.branch.trim().length > 0,
  );
  if (!hasAnyBranchLabel) {
    return true;
  }
  const hasExplicitMatch = outgoingForward.some((e) => e.branch === srcStep.branchTaken);
  if (hasExplicitMatch) {
    return edge.branch === srcStep.branchTaken;
  }
  return edge.branch === "default";
}

export function resolveWorkflowTemplate(
  tpl: string,
  workflow: LoomWorkflowDefinition,
  stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>,
  fallbackInput: string,
): string {
  let resolved = tpl;
  for (const otherNode of workflow.nodes) {
    const otherStep = stepRuns[otherNode.id];
    if (otherStep?.status !== "succeeded") continue;
    const otherOut = otherStep.outputText?.trim() || "";
    if (resolved.includes(`{{${otherNode.id}.output}}`)) {
      resolved = resolved.replaceAll(`{{${otherNode.id}.output}}`, otherOut);
    }
    if (otherNode.title && resolved.includes(`@${otherNode.title}`)) {
      resolved = resolved.replaceAll(
        `@${otherNode.title}`,
        otherOut
          ? `「${otherNode.title}」产出（${otherOut.slice(0, 600)}）`
          : `「${otherNode.title}」`,
      );
    }
  }
  if (resolved.includes("{{trigger.input}}")) {
    const triggerNode = workflow.nodes.find((n) => n.kind === "trigger");
    const triggerOut =
      (triggerNode ? stepRuns[triggerNode.id]?.outputText?.trim() : "") || fallbackInput;
    resolved = resolved.replaceAll("{{trigger.input}}", triggerOut);
  }
  if (resolved.includes("{{prev}}")) {
    resolved = resolved.replaceAll("{{prev}}", fallbackInput);
  }
  if (resolved.includes("{{input}}")) {
    resolved = resolved.replaceAll("{{input}}", fallbackInput);
  }
  return resolved;
}

export function interpolateRecordStrings(
  rawArgs: unknown,
  workflow: LoomWorkflowDefinition,
  stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>,
  fallbackInput: string,
): Record<string, unknown> {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs as Record<string, unknown>)) {
    if (typeof v === "string") {
      out[k] = resolveWorkflowTemplate(v, workflow, stepRuns, fallbackInput);
    } else if (Array.isArray(v)) {
      out[k] = v.map((item) =>
        typeof item === "string"
          ? resolveWorkflowTemplate(item, workflow, stepRuns, fallbackInput)
          : item,
      );
    } else if (v && typeof v === "object") {
      out[k] = interpolateRecordStrings(v, workflow, stepRuns, fallbackInput);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/);
  return match ? match[1]!.trim() : trimmed;
}

export function parseJsonObject<T>(raw: string): T | null {
  try {
    const cleaned = stripCodeFences(raw);
    const startObj = cleaned.indexOf("{");
    const startArr = cleaned.indexOf("[");
    const start =
      startObj >= 0 && startArr >= 0 ? Math.min(startObj, startArr) : Math.max(startObj, startArr);
    const endObj = cleaned.lastIndexOf("}");
    const endArr = cleaned.lastIndexOf("]");
    const end = Math.max(endObj, endArr);
    if (start < 0 || end <= start) return null;
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export function collectDownstreamIds(
  startIds: readonly string[],
  edges: readonly LoomWorkflowEdge[],
  ignoredEdgeIds?: ReadonlySet<string>,
): Set<string> {
  const visited = new Set<string>();
  const queue = [...startIds];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const edge of edges) {
      if (ignoredEdgeIds?.has(edge.id)) continue;
      if (edge.source === current && !visited.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }
  return visited;
}

/** Identifies cycle back-edges via DFS so loops never deadlock forward topological scheduling. */
export function findBackEdgeIds(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): Set<string> {
  const backEdges = new Set<string>();
  const state = new Map<string, 0 | 1 | 2>();
  const incomingCount = new Map<string, number>();
  for (const n of nodes) incomingCount.set(n.id, 0);
  for (const e of edges) {
    incomingCount.set(e.target, (incomingCount.get(e.target) ?? 0) + 1);
  }
  const ordered = [...nodes].sort(
    (a, b) => (incomingCount.get(a.id) ?? 0) - (incomingCount.get(b.id) ?? 0),
  );

  const dfs = (nodeId: string) => {
    state.set(nodeId, 1);
    for (const edge of edges) {
      if (edge.source !== nodeId) continue;
      const targetState = state.get(edge.target) ?? 0;
      if (targetState === 1) {
        backEdges.add(edge.id);
      } else if (targetState === 0) {
        dfs(edge.target);
      }
    }
    state.set(nodeId, 2);
  };

  for (const node of ordered) {
    if ((state.get(node.id) ?? 0) === 0) dfs(node.id);
  }
  return backEdges;
}

export function formatUpstreamContext(
  node: LoomWorkflowNode,
  workflow: LoomWorkflowDefinition,
  stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>,
  backEdgeIds?: ReadonlySet<string>,
): WorkflowUpstreamContext {
  const effectiveBackEdges = backEdgeIds ?? findBackEdgeIds(workflow.nodes, workflow.edges);
  const incomingEdges = workflow.edges.filter(
    (e) => e.target === node.id && !effectiveBackEdges.has(e.id),
  );
  const parts: string[] = [];
  const rawParts: string[] = [];
  const imagePaths: string[] = [];
  const generatedMedia: WorkflowUpstreamMediaItem[] = [];
  const seenMediaPaths = new Set<string>();
  const assetIds: string[] = [];
  let lastImageUrl: string | undefined;

  const recordMedia = (entry: WorkflowUpstreamMediaItem) => {
    const cleanPath = entry.path.trim();
    if (!cleanPath || seenMediaPaths.has(cleanPath)) return;
    seenMediaPaths.add(cleanPath);
    generatedMedia.push({ ...entry, path: cleanPath });
    if (entry.kind === "image" && !imagePaths.includes(cleanPath)) {
      imagePaths.push(cleanPath);
    }
  };

  for (const edge of incomingEdges) {
    const srcNode = workflow.nodes.find((n) => n.id === edge.source);
    const srcRun = stepRuns[edge.source];
    if (!srcNode || !srcRun || srcRun.status !== "succeeded") continue;
    if (!isConditionEdgeMatched(edge, srcNode, srcRun, workflow.edges, effectiveBackEdges)) {
      continue;
    }

    if (srcRun.outputText?.trim()) {
      const trimmed = srcRun.outputText.trim();
      parts.push(`【来自「${srcNode.title}」】\n${trimmed}`);
      rawParts.push(trimmed);
    }
    if (srcRun.outputItems?.length) {
      for (const item of srcRun.outputItems) {
        const itemPath = item.outputPath?.trim();
        if (!itemPath) continue;
        const isImg = item.kind === "image" || /\.(png|jpe?g|webp|gif|avif)$/i.test(itemPath);
        const isVid = item.kind === "video" || /\.(mp4|webm|mov)$/i.test(itemPath);
        if (isImg || isVid) {
          recordMedia({
            sourceNodeTitle: srcNode.title,
            title: item.title || srcNode.title,
            kind: isVid && !isImg ? "video" : "image",
            path: itemPath,
            ...(item.outputImageUrl ? { url: item.outputImageUrl } : {}),
            ...(item.placement ? { placement: item.placement } : {}),
            ...(item.caption ? { caption: item.caption } : {}),
          });
        }
      }
    }
    if (srcRun.outputImagePaths?.length) {
      srcRun.outputImagePaths.forEach((imgPath, idx) => {
        if (!imgPath) return;
        if (!imagePaths.includes(imgPath)) {
          imagePaths.push(imgPath);
        }
        const url =
          srcRun.outputImageUrls?.[idx] ?? (idx === 0 ? srcRun.outputImageUrl : undefined);
        recordMedia({
          sourceNodeTitle: srcNode.title,
          title:
            srcRun.outputImagePaths!.length > 1 ? `${srcNode.title} #${idx + 1}` : srcNode.title,
          kind: "image",
          path: imgPath,
          ...(url ? { url } : {}),
        });
      });
    }
    if (srcRun.outputPath) {
      if (/\.(png|jpe?g|webp|gif|avif)$/i.test(srcRun.outputPath)) {
        if (!imagePaths.includes(srcRun.outputPath)) {
          imagePaths.push(srcRun.outputPath);
        }
        recordMedia({
          sourceNodeTitle: srcNode.title,
          title: srcNode.title,
          kind: "image",
          path: srcRun.outputPath,
          ...(srcRun.outputImageUrl ? { url: srcRun.outputImageUrl } : {}),
        });
      } else if (/\.(mp4|webm|mov)$/i.test(srcRun.outputPath)) {
        recordMedia({
          sourceNodeTitle: srcNode.title,
          title: srcNode.title,
          kind: "video",
          path: srcRun.outputPath,
          ...(srcRun.outputImageUrl ? { url: srcRun.outputImageUrl } : {}),
        });
      } else {
        parts.push(`【产出于「${srcNode.title}」文件路径】${srcRun.outputPath}`);
      }
    }
    if (srcRun.outputImageUrl) {
      lastImageUrl = srcRun.outputImageUrl;
    }
    if (srcRun.outputAssetIds?.length) {
      assetIds.push(...srcRun.outputAssetIds);
    }
  }

  return {
    text: parts.join("\n\n"),
    rawText: rawParts.join("\n\n"),
    imagePaths,
    generatedMedia,
    assetIds,
    ...(lastImageUrl ? { lastImageUrl } : {}),
  };
}

export function parseCanvasFormPayload(
  raw: string | undefined,
): { brief: string; fields: Record<string, string> } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as {
      __canvasForm?: unknown;
      brief?: unknown;
      fields?: unknown;
    };
    if (parsed.__canvasForm !== true) return null;
    const fields: Record<string, string> = {};
    if (parsed.fields && typeof parsed.fields === "object" && !Array.isArray(parsed.fields)) {
      for (const [k, v] of Object.entries(parsed.fields as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) fields[k] = v.trim();
      }
    }
    return {
      brief: typeof parsed.brief === "string" ? parsed.brief.trim() : "",
      fields,
    };
  } catch {
    return null;
  }
}

/** Collects verified asset-to-asset derivations produced by workflow runs for the Library Knowledge Graph. */
export function collectWorkflowLineageFromStore(
  store: LoomWorkflowStore,
): LibraryGraphWorkflowLineage[] {
  const out: LibraryGraphWorkflowLineage[] = [];
  for (const wf of store.list()) {
    const runs = store.listRuns(wf.id, 10);
    const fileIds = new Set<string>();
    const derivations: Array<{ fromFileId: string; toFileId: string; label: string }> = [];

    for (const run of runs) {
      for (const edge of wf.edges) {
        const srcAssets = run.stepRuns[edge.source]?.outputAssetIds ?? [];
        const dstAssets = run.stepRuns[edge.target]?.outputAssetIds ?? [];
        for (const a of srcAssets) fileIds.add(a);
        for (const b of dstAssets) fileIds.add(b);
        for (const srcId of srcAssets) {
          for (const dstId of dstAssets) {
            if (srcId !== dstId) {
              derivations.push({
                fromFileId: srcId,
                toFileId: dstId,
                label: edge.label || wf.name,
              });
            }
          }
        }
      }
      for (const step of Object.values(run.stepRuns)) {
        for (const a of step.outputAssetIds ?? []) {
          fileIds.add(a);
        }
      }
    }

    if (fileIds.size > 0) {
      out.push({
        workflowId: wf.id,
        workflowTitle: wf.name,
        fileIds: [...fileIds],
        derivations,
      });
    }
  }
  return out;
}
