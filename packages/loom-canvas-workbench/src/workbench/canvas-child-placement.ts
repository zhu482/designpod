import {
  resolveCanvasCardDefaultSize,
  UPSTREAM_CHILD_GAP_X,
} from "@designpod/canvas-contracts/canvas-layout";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import { getImageDisplaySize, type WorkbenchImage } from "./ImageAssetNode";
import type { CanvasInstance, TaskDraft } from "./model/canvas-domain";
import type { CanvasRect } from "./viewport-card-placement";
import { getVisualImageNodeSize, VISUAL_NODE_SIZE } from "./visual-node-size";

export const CHILD_CARD_GAP_X = UPSTREAM_CHILD_GAP_X; // 96px beside parent
export const CHILD_CARD_GAP_Y = 48;
export const CHILD_CARD_CLEARANCE_X = 32;
export const CHILD_CARD_CLEARANCE_Y = 36;
export const CHILD_CARD_MAX_ROWS = 4;

export interface CanvasGroupBoundsLike {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly memberIds?: readonly string[];
  readonly members?: ReadonlyArray<{ readonly id: string }>;
}

export interface CanvasChildPlacementScene {
  readonly instances: readonly CanvasInstance[];
  readonly images: readonly WorkbenchImage[];
  readonly basicNodes: readonly CanvasBasicNode[];
  readonly organizationGroups?: readonly CanvasGroupBoundsLike[];
  readonly imageGroups?: readonly CanvasGroupBoundsLike[];
  readonly storyboardGalleries?: readonly CanvasGroupBoundsLike[];
  readonly drafts?: Readonly<Record<string, Pick<TaskDraft, "imageRatio" | "imageRatios"> | undefined>>;
  readonly videoSize?: { readonly width: number; readonly height: number };
  /** Real DOM-measured node dimensions from ReactFlow, when available. */
  readonly measuredSizes?: ReadonlyMap<string, { readonly width: number; readonly height: number }>;
}

function isVisualRatioKey(value: unknown): value is keyof typeof VISUAL_NODE_SIZE {
  return typeof value === "string" && value in VISUAL_NODE_SIZE;
}

export function resolveVisualInstanceSize(
  instance: Pick<CanvasInstance, "id" | "kind">,
  images: readonly WorkbenchImage[],
  drafts?: CanvasChildPlacementScene["drafts"],
): { width: number; height: number } {
  const embedded = images.find(
    (img) => img.sourceInstanceId === instance.id && img.embeddedInSource,
  );
  const draft = drafts?.[instance.id];
  const rawRatio = draft?.imageRatios?.[0] || draft?.imageRatio || embedded?.ratio || "1:1";
  const ratio: keyof typeof VISUAL_NODE_SIZE = isVisualRatioKey(rawRatio) ? rawRatio : "1:1";
  if (embedded && (embedded.path || embedded.src)) {
    return getVisualImageNodeSize(embedded.naturalWidth, embedded.naturalHeight, ratio);
  }
  return VISUAL_NODE_SIZE[ratio] ?? VISUAL_NODE_SIZE["1:1"];
}

function groupContainsId(group: CanvasGroupBoundsLike, id: string): boolean {
  if (group.id === id) return true;
  if (group.memberIds?.includes(id)) return true;
  if (group.members?.some((member) => member.id === id)) return true;
  return false;
}

function findOwningGroup(
  scene: CanvasChildPlacementScene,
  ids: readonly string[],
): CanvasGroupBoundsLike | undefined {
  const allGroups: CanvasGroupBoundsLike[] = [
    ...(scene.organizationGroups ?? []),
    ...(scene.imageGroups ?? []),
    ...(scene.storyboardGalleries ?? []),
  ];
  for (const id of ids) {
    if (!id) continue;
    const match = allGroups.find((group) => groupContainsId(group, id));
    if (match) return match;
  }
  return undefined;
}

/**
 * Resolve any parent entity (visual card, embedded primary image, standalone image,
 * basic card, or group / group member) to its true visible bounding box on canvas.
 * Never returns stale ghost coordinates of an `embeddedInSource` image.
 */
export function resolveVisibleParentAnchor(
  scene: CanvasChildPlacementScene,
  sourceId: string,
  fallback?: CanvasRect,
): CanvasRect | null {
  const image = scene.images.find((item) => item.id === sourceId);
  const owningInstanceId =
    image?.embeddedInSource && image.sourceInstanceId ? image.sourceInstanceId : undefined;
  const group = findOwningGroup(
    scene,
    owningInstanceId ? [sourceId, owningInstanceId] : [sourceId],
  );
  if (group) {
    return {
      x: group.x,
      y: group.y,
      width: Math.max(120, group.width),
      height: Math.max(80, group.height),
    };
  }

  if (image) {
    if (image.embeddedInSource && image.sourceInstanceId) {
      const ownerInstance = scene.instances.find((inst) => inst.id === image.sourceInstanceId);
      if (ownerInstance) {
        const size = resolveVisualInstanceSize(ownerInstance, scene.images, scene.drafts);
        return {
          x: ownerInstance.x,
          y: ownerInstance.y,
          width: size.width,
          height: size.height,
        };
      }
    }
    const size = getImageDisplaySize(image.naturalWidth, image.naturalHeight);
    return {
      x: image.x,
      y: image.y,
      width: size.width,
      height: size.height,
    };
  }

  const instance = scene.instances.find((inst) => inst.id === sourceId);
  if (instance) {
    const size = resolveVisualInstanceSize(instance, scene.images, scene.drafts);
    return {
      x: instance.x,
      y: instance.y,
      width: size.width,
      height: size.height,
    };
  }

  const basic = scene.basicNodes.find((node) => node.id === sourceId);
  if (basic) {
    const defaultSize = resolveCanvasCardDefaultSize(basic.kind, {
      videoSize: scene.videoSize
        ? { width: scene.videoSize.width, height: scene.videoSize.height }
        : undefined,
    });
    return {
      x: basic.x,
      y: basic.y,
      width: Math.max(120, basic.width || defaultSize.width),
      height: Math.max(80, basic.height || defaultSize.height),
    };
  }

  return fallback ?? null;
}

/**
 * Collect all visible bounding boxes on canvas across every card & group type,
 * skipping hidden `embeddedInSource` images and grouped members whose parent group
 * already occupies their bounding box.
 */
export function collectVisibleCanvasObstacles(
  scene: CanvasChildPlacementScene,
  options?: { readonly ignoreIds?: ReadonlySet<string> },
): CanvasRect[] {
  const ignoreIds = options?.ignoreIds;
  const rects: CanvasRect[] = [];

  const resolveMeasured = (id: string, fallbackW: number, fallbackH: number) => {
    const m = scene.measuredSizes?.get(id);
    const w = m && Number.isFinite(m.width) && m.width > 0 ? Math.max(fallbackW, Math.round(m.width)) : fallbackW;
    const h = m && Number.isFinite(m.height) && m.height > 0 ? Math.max(fallbackH, Math.round(m.height)) : fallbackH;
    return { width: w, height: h };
  };

  for (const instance of scene.instances) {
    if (instance.kind === "plan") continue;
    if (ignoreIds?.has(instance.id)) continue;
    const base = resolveVisualInstanceSize(instance, scene.images, scene.drafts);
    const size = resolveMeasured(instance.id, base.width, base.height);
    rects.push({
      x: instance.x,
      y: instance.y,
      width: size.width,
      height: size.height,
    });
  }

  for (const image of scene.images) {
    if (image.embeddedInSource || image.groupId) continue;
    if (ignoreIds?.has(image.id)) continue;
    const base = getImageDisplaySize(image.naturalWidth, image.naturalHeight);
    const size = resolveMeasured(image.id, base.width, base.height);
    rects.push({
      x: image.x,
      y: image.y,
      width: size.width,
      height: size.height,
    });
  }

  for (const node of scene.basicNodes) {
    if (ignoreIds?.has(node.id)) continue;
    const fallback = resolveCanvasCardDefaultSize(node.kind, {
      videoSize: scene.videoSize
        ? { width: scene.videoSize.width, height: scene.videoSize.height }
        : undefined,
    });
    const baseW = Math.max(120, node.width || fallback.width);
    const baseH = Math.max(80, node.height || fallback.height);
    const size = resolveMeasured(node.id, baseW, baseH);
    rects.push({
      x: node.x,
      y: node.y,
      width: size.width,
      height: size.height,
    });
  }

  for (const group of [
    ...(scene.organizationGroups ?? []),
    ...(scene.imageGroups ?? []),
    ...(scene.storyboardGalleries ?? []),
  ]) {
    if (ignoreIds?.has(group.id)) continue;
    rects.push({
      x: group.x,
      y: group.y,
      width: Math.max(120, group.width),
      height: Math.max(80, group.height),
    });
  }

  return rects;
}

function findOverlapBlocker(
  candidate: CanvasRect,
  obstacles: readonly CanvasRect[],
  clearanceX: number,
  clearanceY: number,
): CanvasRect | undefined {
  for (const obs of obstacles) {
    const overlapX =
      candidate.x < obs.x + obs.width + clearanceX &&
      candidate.x + candidate.width + clearanceX > obs.x;
    const overlapY =
      candidate.y < obs.y + obs.height + clearanceY &&
      candidate.y + candidate.height + clearanceY > obs.y;
    if (overlapX && overlapY) {
      return obs;
    }
  }
  return undefined;
}

/**
 * Unified child/derived card placement algorithm:
 * 1. Anchors directly beside the parent's true visible frame (`gapX = 96px`, top-aligned).
 * 2. When occupied, stacks cleanly downward in the same adjacent column (`gapY = 48px`)
 *    instead of kicking cards far to the right.
 * 3. Wraps to the next adjacent column only after `maxRowsPerColumn` vertical slots are full.
 * 4. Checks every visible obstacle type across the canvas (images, visual cards, basic cards, groups).
 */
export function placeChildCardBesideParent(input: {
  readonly parent: CanvasRect;
  readonly size: { readonly width: number; readonly height: number };
  readonly obstacles: readonly CanvasRect[];
  readonly gapX?: number;
  readonly gapY?: number;
  readonly clearanceX?: number;
  readonly clearanceY?: number;
  readonly maxRowsPerColumn?: number;
  readonly maxColumns?: number;
  readonly direction?: "right" | "left";
}): { x: number; y: number } {
  const gapX = input.gapX ?? CHILD_CARD_GAP_X;
  const gapY = input.gapY ?? CHILD_CARD_GAP_Y;
  const clearanceX = input.clearanceX ?? CHILD_CARD_CLEARANCE_X;
  const clearanceY = input.clearanceY ?? CHILD_CARD_CLEARANCE_Y;
  const maxRowsPerColumn = Math.max(1, input.maxRowsPerColumn ?? CHILD_CARD_MAX_ROWS);
  const maxColumns = Math.max(1, input.maxColumns ?? 12);
  const direction = input.direction ?? "right";
  const width = Math.max(80, Math.round(input.size.width));
  const height = Math.max(60, Math.round(input.size.height));
  const colStep = Math.max(width, 280) + Math.max(gapX * 0.5, 48);
  const dirSign = direction === "left" ? -1 : 1;
  const baseX =
    direction === "left"
      ? Math.round(input.parent.x - width - gapX)
      : Math.round(input.parent.x + input.parent.width + gapX);
  const baseY = Math.round(input.parent.y);

  let fallbackPos = { x: baseX, y: baseY };
  for (let col = 0; col < maxColumns; col += 1) {
    const colX = Math.round(baseX + col * colStep * dirSign);
    let y = baseY;
    for (let row = 0; row < maxRowsPerColumn; row += 1) {
      const candidate: CanvasRect = { x: colX, y, width, height };
      const blocker = findOverlapBlocker(candidate, input.obstacles, clearanceX, clearanceY);
      if (!blocker) {
        return { x: colX, y };
      }
      y = Math.max(y + height + gapY, Math.round(blocker.y + blocker.height + gapY));
    }
    fallbackPos = { x: colX, y };
  }
  return fallbackPos;
}
