import type { Node } from "@xyflow/react";
import type { BasicCanvasNodeData, CanvasBasicNode } from "./BasicCanvasNode";
import type { ImageAssetData, WorkbenchImage } from "./ImageAssetNode";
import type { ImageGroup, ImageGroupData } from "./ImageGroupNode";
import type { CanvasInstance, TaskDraft, TaskDrafts } from "./model/canvas-domain";
import { cloneStoryboardPlan } from "./storyboard-card";

export const CANVAS_CLIPBOARD_MARKER = "__LOOM_CANVAS_COPY__";

export type CanvasClipboardMode = "copy" | "cut";

export type CanvasClipboardEntry =
  | {
      kind: "basic";
      sourceId: string;
      node: CanvasBasicNode;
    }
  | {
      kind: "image";
      sourceId: string;
      image: WorkbenchImage;
    }
  | {
      kind: "instance";
      sourceId: string;
      instance: CanvasInstance;
      draft?: TaskDraft;
    }
  | {
      kind: "imageGroup";
      sourceId: string;
      group: ImageGroup;
      members: WorkbenchImage[];
    };

export interface CanvasClipboardSnapshot {
  mode: CanvasClipboardMode;
  sourceIds: string[];
  entries: CanvasClipboardEntry[];
  pasteCount: number;
}

export interface MaterializedCanvasPaste {
  basicNodes: CanvasBasicNode[];
  images: WorkbenchImage[];
  instances: CanvasInstance[];
  taskDrafts: TaskDrafts;
  imageGroups: ImageGroup[];
  createdIds: string[];
  nextSnapshot: CanvasClipboardSnapshot;
}

function clonePlain<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch {
      // Fallback for proxy / non-cloneable runtime references
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function sanitizeImageSnapshot(
  source: WorkbenchImage,
  options: { preserveGroupId?: boolean } = {},
): WorkbenchImage {
  const {
    taskId: _taskId,
    cutoutTaskId: _cutoutTaskId,
    cutoutSourceImageId: _cutoutSourceImageId,
    groupId,
    sourceInstanceId: _sourceInstanceId,
    embeddedInSource: _embeddedInSource,
    slotId: _slotId,
    outputIndex: _outputIndex,
    error: _error,
    ...rest
  } = clonePlain(source);
  return {
    ...rest,
    ...(options.preserveGroupId && groupId ? { groupId } : {}),
    status: "ready",
  };
}

function sanitizeTaskDraftSnapshot(draft: TaskDraft | undefined): TaskDraft | undefined {
  if (!draft) return undefined;
  const {
    imageTaskId: _imageTaskId,
    activeImageTasks: _activeImageTasks,
    visualRequestId: _visualRequestId,
    visualPhase: _visualPhase,
    ...rest
  } = clonePlain(draft);
  return rest;
}

function defaultIdFactory(prefix: string, index: number): string {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${stamp}-${index}-${rand}`;
}

export function captureCanvasClipboardSnapshot(
  targetNodes: readonly Node[],
  mode: CanvasClipboardMode,
  options?: {
    allNodes?: readonly Node[];
    getTaskDraft?: (instanceId: string) => TaskDraft | undefined;
  },
): CanvasClipboardSnapshot | null {
  if (targetNodes.length === 0) return null;
  const allNodes = options?.allNodes ?? targetNodes;
  const selectedGroupIds = new Set(
    targetNodes
      .filter((node) => node.type === "imageGroup")
      .map((node) => (node.data as ImageGroupData | undefined)?.group?.id ?? node.id),
  );

  const entries: CanvasClipboardEntry[] = [];
  const sourceIds: string[] = [];

  for (const node of targetNodes) {
    if (node.type === "basicCanvas") {
      const data = node.data as BasicCanvasNodeData | undefined;
      if (!data?.node) continue;
      const cloned = clonePlain(data.node);
      if (data.node.storyboard) {
        cloned.storyboard = cloneStoryboardPlan(data.node.storyboard);
      }
      if (
        !node.parentId &&
        Number.isFinite(node.position?.x) &&
        Number.isFinite(node.position?.y)
      ) {
        cloned.x = node.position.x;
        cloned.y = node.position.y;
      }
      entries.push({ kind: "basic", sourceId: data.node.id, node: cloned });
      sourceIds.push(node.id);
      continue;
    }

    if (node.type === "imageAsset") {
      const data = node.data as ImageAssetData | undefined;
      if (!data?.image) continue;
      // Skip member images when their owning imageGroup is already captured.
      if (data.image.groupId && selectedGroupIds.has(data.image.groupId)) continue;
      const cloned = sanitizeImageSnapshot(data.image);
      if (
        !node.parentId &&
        Number.isFinite(node.position?.x) &&
        Number.isFinite(node.position?.y)
      ) {
        cloned.x = node.position.x;
        cloned.y = node.position.y;
      }
      entries.push({ kind: "image", sourceId: data.image.id, image: cloned });
      sourceIds.push(node.id);
      continue;
    }

    if (node.type === "workbenchCard") {
      const data = node.data as { instance?: CanvasInstance } | undefined;
      if (!data?.instance) continue;
      const cloned = clonePlain(data.instance);
      if (
        !node.parentId &&
        Number.isFinite(node.position?.x) &&
        Number.isFinite(node.position?.y)
      ) {
        cloned.x = node.position.x;
        cloned.y = node.position.y;
      }
      const draft = sanitizeTaskDraftSnapshot(options?.getTaskDraft?.(data.instance.id));
      entries.push({
        kind: "instance",
        sourceId: data.instance.id,
        instance: cloned,
        ...(draft ? { draft } : {}),
      });
      sourceIds.push(node.id);
      continue;
    }

    if (node.type === "imageGroup") {
      const data = node.data as ImageGroupData | undefined;
      if (!data?.group) continue;
      const clonedGroup = clonePlain(data.group);
      if (Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y)) {
        clonedGroup.x = node.position.x;
        clonedGroup.y = node.position.y;
      }
      const memberIdSet = new Set(clonedGroup.memberIds);
      const members: WorkbenchImage[] = [];
      for (const candidate of allNodes) {
        if (candidate.type !== "imageAsset") continue;
        const img = (candidate.data as ImageAssetData | undefined)?.image;
        if (!img) continue;
        if (img.groupId === clonedGroup.id || memberIdSet.has(img.id)) {
          members.push(sanitizeImageSnapshot(img, { preserveGroupId: true }));
        }
      }
      if (members.length === 0) continue;
      entries.push({
        kind: "imageGroup",
        sourceId: clonedGroup.id,
        group: clonedGroup,
        members,
      });
      sourceIds.push(node.id);
    }
  }

  if (entries.length === 0) return null;
  return {
    mode,
    sourceIds,
    entries,
    pasteCount: 0,
  };
}

function getEntryOrigin(entry: CanvasClipboardEntry): { x: number; y: number } {
  switch (entry.kind) {
    case "basic":
      return { x: entry.node.x, y: entry.node.y };
    case "image":
      return { x: entry.image.x, y: entry.image.y };
    case "instance":
      return { x: entry.instance.x, y: entry.instance.y };
    case "imageGroup":
      return { x: entry.group.x, y: entry.group.y };
  }
}

export function materializeCanvasClipboardPaste(
  snapshot: CanvasClipboardSnapshot,
  options?: {
    anchor?: { x: number; y: number };
    cascadeStep?: number;
    idFactory?: (prefix: string, index: number) => string;
  },
): MaterializedCanvasPaste {
  const step = options?.cascadeStep ?? 36;
  const makeId = options?.idFactory ?? defaultIdFactory;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (const entry of snapshot.entries) {
    const origin = getEntryOrigin(entry);
    if (origin.x < minX) minX = origin.x;
    if (origin.y < minY) minY = origin.y;
  }
  if (!Number.isFinite(minX)) minX = 0;
  if (!Number.isFinite(minY)) minY = 0;

  let dx: number;
  let dy: number;
  if (options?.anchor) {
    const anchorCascade = snapshot.pasteCount * step;
    dx = Math.round(options.anchor.x - minX + anchorCascade);
    dy = Math.round(options.anchor.y - minY + anchorCascade);
  } else if (snapshot.mode === "cut" && snapshot.pasteCount === 0) {
    dx = 0;
    dy = 0;
  } else {
    const multiplier = snapshot.mode === "cut" ? snapshot.pasteCount : snapshot.pasteCount + 1;
    dx = step * multiplier;
    dy = step * multiplier;
  }

  const basicNodes: CanvasBasicNode[] = [];
  const images: WorkbenchImage[] = [];
  const instances: CanvasInstance[] = [];
  const taskDrafts: TaskDrafts = {};
  const imageGroups: ImageGroup[] = [];
  const createdIds: string[] = [];

  snapshot.entries.forEach((entry, index) => {
    if (entry.kind === "basic") {
      const cloned = clonePlain(entry.node);
      if (entry.node.storyboard) {
        cloned.storyboard = cloneStoryboardPlan(entry.node.storyboard);
      }
      const nextId = makeId(`basic-${cloned.kind}`, index);
      const materialized: CanvasBasicNode = {
        ...cloned,
        id: nextId,
        x: Math.round(cloned.x + dx),
        y: Math.round(cloned.y + dy),
      };
      basicNodes.push(materialized);
      createdIds.push(nextId);
      return;
    }

    if (entry.kind === "image") {
      const cloned = sanitizeImageSnapshot(entry.image);
      const nextId = makeId("image", index);
      const materialized: WorkbenchImage = {
        ...cloned,
        id: nextId,
        x: Math.round(cloned.x + dx),
        y: Math.round(cloned.y + dy),
        parentImageId: entry.sourceId,
      };
      images.push(materialized);
      createdIds.push(nextId);
      return;
    }

    if (entry.kind === "instance") {
      const cloned = clonePlain(entry.instance);
      const nextId = makeId(cloned.kind, index);
      const materialized: CanvasInstance = {
        ...cloned,
        id: nextId,
        x: Math.round(cloned.x + dx),
        y: Math.round(cloned.y + dy),
      };
      instances.push(materialized);
      if (entry.draft) {
        const cleanDraft = sanitizeTaskDraftSnapshot(entry.draft);
        if (cleanDraft) taskDrafts[nextId] = cleanDraft;
      }
      createdIds.push(nextId);
      return;
    }

    if (entry.kind === "imageGroup") {
      const nextGroupId = makeId("group", index);
      const memberCopies = entry.members.map((member, memberIndex) => {
        const cleanMember = sanitizeImageSnapshot(member, { preserveGroupId: true });
        return {
          ...cleanMember,
          id: makeId(`image-g${index}`, memberIndex),
          groupId: nextGroupId,
          parentImageId: member.id,
        };
      });
      const materializedGroup: ImageGroup = {
        ...clonePlain(entry.group),
        id: nextGroupId,
        memberIds: memberCopies.map((item) => item.id),
        x: Math.round(entry.group.x + dx),
        y: Math.round(entry.group.y + dy),
      };
      images.push(...memberCopies);
      imageGroups.push(materializedGroup);
      createdIds.push(nextGroupId);
    }
  });

  return {
    basicNodes,
    images,
    instances,
    taskDrafts,
    imageGroups,
    createdIds,
    nextSnapshot: {
      ...snapshot,
      pasteCount: snapshot.pasteCount + 1,
    },
  };
}
