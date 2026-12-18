import { browserSessionIdForNode } from "@designpod/canvas-contracts/browser-protocol";
import type { Node } from "@xyflow/react";
import { projectFileUrl, projectScopedUrl } from "../platform/api-base";
import type { LoomCanvasNodeSummary } from "../platform/canvas-event-bus";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import type { CanvasFormCardData } from "./CanvasFormCard";
import type { CanvasWorkflowFlowFrameData } from "./CanvasWorkflowFlowFrame";
import type { CanvasFigmaSource } from "./figma-canvas-card";
import { resolveNodeFigmaSource } from "./figma-canvas-card";
import type { ImageAssetData } from "./ImageAssetNode";
import type { ImageGroupData } from "./ImageGroupNode";
import type { WorkbenchCardData } from "./model/canvas-domain";
import type { OrganizationGroupData } from "./OrganizationGroupNode";
import type { WorkflowRunGroupData } from "./WorkflowRunGroupNode";

const GROUP_NODE_TYPES = new Set(["imageGroup", "organizationGroup", "workflowRunGroup"]);
const USER_GROUP_NODE_TYPES = new Set(["imageGroup", "organizationGroup"]);
const DELETABLE_NODE_TYPES = new Set([
  "workbenchCard",
  "basicCanvas",
  "imageAsset",
  "imageGroup",
  "workflowRunGroup",
  "canvasForm",
  "workflowFlowFrame",
  "organizationGroup",
]);
const DUPLICATABLE_NODE_TYPES = new Set([
  "workbenchCard",
  "basicCanvas",
  "imageAsset",
  "imageGroup",
]);
const WORKFLOW_SAVEABLE_NODE_TYPES = new Set([
  "basicCanvas",
  "imageAsset",
  "promptCard",
  "workbenchCard",
  "canvasForm",
]);

/** Whether a React Flow node is any group container (image, organization, or workflow run). */
export function isCanvasGroupNode(node: Pick<Node, "type">): boolean {
  return Boolean(node.type && GROUP_NODE_TYPES.has(node.type));
}

/** Whether a React Flow node is a user-managed group (imageGroup or organizationGroup). */
export function isCanvasUserGroupNode(node: Pick<Node, "type">): boolean {
  return Boolean(node.type && USER_GROUP_NODE_TYPES.has(node.type));
}

/**
 * Single source of truth for whether a canvas node can be deleted via keyboard,
 * toolbar, context menu, or cut.
 */
export function isCanvasDeletableNode(node: Pick<Node, "type" | "deletable">): boolean {
  if (node.deletable === false || node.type === "storyboardAssetGroup") return false;
  return Boolean(node.type && DELETABLE_NODE_TYPES.has(node.type));
}

/** Whether a canvas node supports direct duplication (`⌘D`). */
export function isCanvasDuplicatableNode(node: Pick<Node, "type">): boolean {
  return Boolean(node.type && DUPLICATABLE_NODE_TYPES.has(node.type));
}

/** Whether a canvas node can be included when saving a selection as a reusable workflow. */
export function isCanvasWorkflowSaveableNode(node: Pick<Node, "type">): boolean {
  return Boolean(node.type && WORKFLOW_SAVEABLE_NODE_TYPES.has(node.type));
}

/**
 * Whether a canvas node is media that can be merged into a clip timeline
 * (standalone image assets, or basicCanvas video/image cards).
 */
export function isCanvasTimelineMergeableNode(node: Pick<Node, "type" | "data">): boolean {
  if (node.type === "imageAsset") return true;
  if (node.type === "basicCanvas") {
    const kind = (node.data as BasicCanvasNodeData | undefined)?.node?.kind || "";
    return kind === "video" || kind === "image";
  }
  return false;
}

/** Extract normalized node summary metadata for chat mentions, selection sync, and deliverables. */
export function resolveCanvasNodeSummary(
  node: Node,
  fallbackLabels: { image: string; card: string },
): LoomCanvasNodeSummary {
  const data = (node.data ?? {}) as {
    node?: {
      title?: string;
      kind?: string;
      format?: string;
      artifactFormat?: string;
      browserUrl?: string;
      browserTitle?: string;
      projectFilePath?: string;
      figmaSource?: CanvasFigmaSource;
      imageUrl?: string;
      previewUrl?: string;
      src?: string;
      text?: string;
    };
    image?: { name?: string; path?: string; url?: string; src?: string; prompt?: string };
    artifact?: { title?: string; format?: string; path?: string };
    group?: { name?: string; title?: string };
    members?: ReadonlyArray<{ path?: string; url?: string; src?: string }>;
    instance?: { title?: string; kind?: string };
    meta?: { title?: string; label?: string };
    previewUrl?: string;
    imageUrl?: string;
    title?: string;
    label?: string;
    caption?: string;
  };
  const title = (
    data.node?.browserTitle ||
    data.node?.title ||
    data.image?.name ||
    data.artifact?.title ||
    data.group?.name ||
    data.group?.title ||
    data.instance?.title ||
    data.meta?.title ||
    data.meta?.label ||
    data.title ||
    data.label ||
    data.caption ||
    (node.type === "imageAsset" ? fallbackLabels.image : fallbackLabels.card)
  ).trim();
  const kind =
    data.node?.artifactFormat === "presentation" ||
    data.node?.format === "presentation" ||
    data.artifact?.format === "presentation"
      ? "presentation"
      : data.node?.kind ||
        data.instance?.kind ||
        (node.type === "imageAsset" ? "image" : node.type || "card");
  const browserUrl =
    typeof data.node?.browserUrl === "string" && data.node.browserUrl.trim()
      ? data.node.browserUrl.trim()
      : undefined;
  const browserSessionId = kind === "browser" ? browserSessionIdForNode(node.id) : undefined;
  const firstMember = data.members?.[0];
  const filePath =
    data.node?.projectFilePath ||
    data.image?.path ||
    data.artifact?.path ||
    firstMember?.path ||
    undefined;
  const rawPreviewUrl =
    data.image?.url ||
    data.image?.src ||
    data.node?.imageUrl ||
    data.node?.previewUrl ||
    data.node?.src ||
    data.previewUrl ||
    data.imageUrl ||
    firstMember?.url ||
    firstMember?.src ||
    undefined;
  let previewUrl: string | undefined;
  const trimmedRawPreview =
    typeof rawPreviewUrl === "string" && rawPreviewUrl.trim() ? rawPreviewUrl.trim() : undefined;
  if ((kind === "image" || kind === "imageGroup") && filePath) {
    try {
      const resolvedFromPath = projectFileUrl(filePath);
      if (resolvedFromPath) previewUrl = resolvedFromPath;
    } catch {
      // Fall through when canvas host context is not initialized (e.g. unit tests).
    }
  }
  if (!previewUrl && trimmedRawPreview) {
    if (/^(?:https?:|data:|blob:)/i.test(trimmedRawPreview)) {
      previewUrl = trimmedRawPreview;
    } else {
      try {
        previewUrl = projectScopedUrl(trimmedRawPreview) || trimmedRawPreview;
      } catch {
        previewUrl = trimmedRawPreview;
      }
    }
  }
  const rawExcerpt = data.node?.text || data.image?.prompt || "";
  const textExcerpt = rawExcerpt.replace(/\s+/g, " ").trim().slice(0, 220) || undefined;
  const figmaSource = data.node ? resolveNodeFigmaSource(data.node) : undefined;
  return {
    id: node.id,
    title,
    kind,
    ...(browserUrl ? { browserUrl } : {}),
    ...(browserSessionId ? { browserSessionId } : {}),
    ...(filePath ? { filePath } : {}),
    ...(previewUrl ? { previewUrl } : {}),
    ...(textExcerpt ? { textExcerpt } : {}),
    ...(figmaSource
      ? {
          figmaSnapshotDir: figmaSource.snapshotDir,
          figmaDesignSystemPath:
            figmaSource.designSystemPath || `${figmaSource.snapshotDir}/DESIGN.md`,
          figmaContextPath:
            figmaSource.contextPath || `${figmaSource.snapshotDir}/DESIGN-context.md`,
          ...(figmaSource.thumbnailPath ? { figmaThumbnailPath: figmaSource.thumbnailPath } : {}),
        }
      : {}),
  };
}

/**
 * Execute persisted deletion callbacks across all canvas node types.
 * Returns the number of nodes dispatched for deletion.
 */
export function executeCanvasNodeDeletion(deletedNodes: readonly Node[]): number {
  const removedContainerIds = new Set(
    deletedNodes
      .filter(
        (node) =>
          node.type === "workflowRunGroup" ||
          node.type === "organizationGroup" ||
          node.type === "imageGroup",
      )
      .map((node) => node.id),
  );
  let deletedCount = 0;
  for (const node of deletedNodes) {
    if (node.parentId && removedContainerIds.has(node.parentId)) continue;
    if (!isCanvasDeletableNode(node)) continue;
    switch (node.type) {
      case "workbenchCard": {
        const data = node.data as WorkbenchCardData;
        data.onRemove(data.instance);
        deletedCount += 1;
        break;
      }
      case "basicCanvas": {
        const data = node.data as BasicCanvasNodeData;
        data.onRemove(data.node.id);
        deletedCount += 1;
        break;
      }
      case "imageAsset": {
        const data = node.data as ImageAssetData;
        data.onRemove(data.image.id);
        deletedCount += 1;
        break;
      }
      case "imageGroup": {
        const data = node.data as ImageGroupData;
        if (data.onRemove) {
          data.onRemove(data.group.id);
        } else {
          data.onUngroup(data.group.id);
        }
        deletedCount += 1;
        break;
      }
      case "workflowRunGroup": {
        (node.data as WorkflowRunGroupData).onRemove();
        deletedCount += 1;
        break;
      }
      case "canvasForm": {
        const data = node.data as CanvasFormCardData;
        data.onRemove(data.node.id);
        deletedCount += 1;
        break;
      }
      case "workflowFlowFrame": {
        (node.data as CanvasWorkflowFlowFrameData).onRemove();
        deletedCount += 1;
        break;
      }
      case "organizationGroup": {
        const data = node.data as OrganizationGroupData;
        if (data.onRemove) {
          data.onRemove();
        } else {
          data.onDissolve();
        }
        deletedCount += 1;
        break;
      }
    }
  }
  return deletedCount;
}

/**
 * Execute duplication callbacks across all duplicatable canvas node types.
 * Returns the number of nodes dispatched for duplication.
 */
export function executeCanvasNodeDuplication(targetNodes: readonly Node[]): number {
  let duplicated = 0;
  for (const node of targetNodes) {
    if (!isCanvasDuplicatableNode(node)) continue;
    switch (node.type) {
      case "workbenchCard": {
        const data = node.data as WorkbenchCardData;
        data.onDuplicate(data.instance);
        duplicated += 1;
        break;
      }
      case "basicCanvas": {
        const data = node.data as BasicCanvasNodeData;
        void data.onDuplicate(data.node.id);
        duplicated += 1;
        break;
      }
      case "imageAsset": {
        const data = node.data as ImageAssetData;
        data.onDuplicate(data.image.id);
        duplicated += 1;
        break;
      }
      case "imageGroup": {
        const data = node.data as ImageGroupData;
        if (data.onDuplicate) {
          data.onDuplicate(data.group.id);
          duplicated += 1;
        }
        break;
      }
    }
  }
  return duplicated;
}

/**
 * Dissolve or ungroup any user-managed group nodes in `targetNodes`.
 * Returns the number of groups ungrouped.
 */
export function executeCanvasNodeUngroup(targetNodes: readonly Node[]): number {
  let ungrouped = 0;
  for (const node of targetNodes) {
    if (node.type === "imageGroup") {
      const data = node.data as ImageGroupData;
      data.onUngroup(data.group.id);
      ungrouped += 1;
    } else if (node.type === "organizationGroup") {
      (node.data as OrganizationGroupData).onDissolve();
      ungrouped += 1;
    }
  }
  return ungrouped;
}
