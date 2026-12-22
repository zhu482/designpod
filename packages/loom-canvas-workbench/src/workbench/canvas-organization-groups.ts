import type { Node } from "@xyflow/react";
import { cr } from "../locales/canvas-remainder";
import { canvasConnectionError } from "./canvas-edge-rules";
import type { GroupGeometry } from "./canvas-group-operations";
import {
  fitGroupBounds,
  groupCandidateReason,
  planGroupGeometry,
  rebaseGroupPoint,
} from "./canvas-group-operations";

export type OrganizationGroupColor =
  | "neutral"
  | "lavender"
  | "apricot"
  | "mist"
  | "sage"
  | "obsidian";

export type OrganizationGroupLayoutMode = "free" | "table";

export type OrganizationGroupRow = {
  id: string;
  memberIds: string[];
};

export type OrganizationGroupRowBand = {
  id: string;
  index: number;
  y: number;
  height: number;
  memberIds: string[];
};

export type OrganizationGroup = GroupGeometry & {
  name: string;
  color?: OrganizationGroupColor;
  collapsed?: boolean;
  /** Persistent container layout mode: free-form frame (default) or ordered row table. */
  layoutMode?: OrganizationGroupLayoutMode;
  /** Explicit ordered rows when `layoutMode === "table"`; each row holds 0..N cards left-to-right. */
  rows?: OrganizationGroupRow[];
};

export const TABLE_GROUP_RAIL_WIDTH = 56;
export const TABLE_GROUP_PAD_RIGHT = 24;
/** Reserves 26px for floating `.basic-output-title` headers plus 20px breathing room below row dividers. */
export const TABLE_GROUP_PAD_TOP = 46;
export const TABLE_GROUP_PAD_BOTTOM = 24;
export const TABLE_GROUP_GAP_X = 24;
export const TABLE_GROUP_EMPTY_ROW_HEIGHT = 96;
export const TABLE_GROUP_FOOTER_HEIGHT = 40;
export const TABLE_GROUP_MIN_WIDTH = 380;

type Position = { id: string; x: number; y: number };
type MemberBox = { id: string; x: number; y: number; width: number; height: number };
type MemberSize = { width: number; height: number };

/** Legacy image groups store relative coordinates; share the same expansion
 * rules, then rebase every member so siblings keep their world position. */
export function moveRelativeGroupMembers<T extends GroupGeometry>(
  positions: Position[],
  groups: T[],
  nodes: Node[],
) {
  const named = groups.map((group) => ({ ...group, name: "" }));
  const owners = new Map(
    groups.flatMap((group) => group.memberIds.map((id) => [id, group] as const)),
  );
  const world = nodes.map((node) => {
    const owner = owners.get(node.id);
    return owner
      ? { ...node, position: { x: owner.x + node.position.x, y: owner.y + node.position.y } }
      : node;
  });
  const moved = organizationMove(positions, named, world);
  const changes = new Map(moved.positions.map((item) => [item.id, item]));
  const nextGroups = groups.map((group, index) => {
    const next = moved.groups[index]!;
    return next.x === group.x &&
      next.y === group.y &&
      next.width === group.width &&
      next.height === group.height
      ? group
      : { ...group, x: next.x, y: next.y, width: next.width, height: next.height };
  });
  for (const node of world) {
    const owner = owners.get(node.id);
    if (!owner) continue;
    const next = nextGroups.find((group) => group.id === owner.id)!;
    const position = changes.get(node.id) ?? node.position;
    if (changes.has(node.id) || next !== owner)
      changes.set(node.id, { id: node.id, ...rebaseGroupPoint(position, { x: 0, y: 0 }, next) });
  }
  return { groups: nextGroups, positions: [...changes.values()] };
}

function organizationCandidateReason(node: Node) {
  const data = node.data as {
    node?: { kind?: string };
    image?: { embeddedInSource?: boolean };
    instance?: { kind?: string };
  };
  // Only the independent image generator is supported, not arbitrary legacy workflows.
  if (node.type === "workbenchCard" && data.instance?.kind === "visual" && !node.parentId)
    return null;
  return groupCandidateReason({
    id: node.id,
    type: node.type,
    parentId: node.parentId,
    embedded: data.image?.embeddedInSource,
    kind: data.node?.kind,
  });
}

export function createOrganizationGroup(
  id: string,
  selected: Node[],
  groups: OrganizationGroup[],
): OrganizationGroup {
  for (const node of selected) {
    const reason = organizationCandidateReason(node);
    if (reason) throw new Error(reason);
    if (groups.some((group) => group.memberIds.includes(node.id)))
      throw new Error(cr().alreadyInGroup);
  }
  const { group } = planGroupGeometry(
    id,
    selected.map((node) => ({
      id: node.id,
      ...node.position,
      width: node.measured?.width ?? node.width ?? Number(node.style?.width),
      height: node.measured?.height ?? node.height ?? Number(node.style?.height),
    })),
  );
  return { ...group, name: cr().groupN(groups.length + 1) };
}

/** Validate the entire selection before changing membership; no card or edge is rewritten. */
export function addOrganizationMembers(
  groupId: string,
  selected: Node[],
  groups: OrganizationGroup[],
  edges: readonly { source: string; target: string }[] = [],
) {
  const group = groups.find((item) => item.id === groupId);
  if (!group) throw new Error(cr().groupGone);
  const incoming = selected.filter(
    (node) => node.id !== groupId && !group.memberIds.includes(node.id),
  );
  if (!incoming.length) throw new Error(cr().pickExternalCards);
  for (const node of incoming) {
    const reason = organizationCandidateReason(node);
    if (reason) throw new Error(reason);
    if (groups.some((item) => item.memberIds.includes(node.id))) throw new Error(cr().moveOutFirst);
  }
  const dependencies = [
    ...edges,
    ...groups.flatMap((item) => item.memberIds.map((source) => ({ source, target: item.id }))),
  ];
  for (const node of incoming) {
    const dependency = { source: node.id, target: groupId };
    const error = canvasConnectionError(dependency, dependencies);
    if (error) throw new Error(cr().cannotMoveIn(error));
    dependencies.push(dependency);
  }
  const { group: candidate } = planGroupGeometry(
    "bounds",
    [
      { id: group.id, x: group.x, y: group.y, width: group.width, height: group.height },
      ...incoming.map((node) => ({
        id: node.id,
        x: node.position.x - 16,
        y: node.position.y - 16,
        width: (node.measured?.width ?? node.width ?? Number(node.style?.width)) + 32,
        height: (node.measured?.height ?? node.height ?? Number(node.style?.height)) + 32,
      })),
    ],
    0,
  );
  const x = Math.min(group.x, candidate.x);
  const y = Math.min(group.y, candidate.y);
  return groups.map((item) => {
    if (item.id !== groupId) return item;
    const addedIds = incoming.map((node) => node.id);
    const nextRows =
      item.layoutMode === "table"
        ? [
            ...(item.rows ??
              item.memberIds.map((id, idx) => ({ id: `row-${idx + 1}`, memberIds: [id] }))),
            ...addedIds.map((id, idx) => ({
              id: `row-${Date.now().toString(36)}-${idx}`,
              memberIds: [id],
            })),
          ]
        : item.rows;
    return {
      ...item,
      x,
      y,
      width: Math.max(group.x + group.width, candidate.x + candidate.width) - x,
      height: Math.max(group.y + group.height, candidate.y + candidate.height) - y,
      memberIds: [...item.memberIds, ...addedIds],
      ...(nextRows ? { rows: nextRows } : {}),
    };
  });
}

/** Returns IDs of groups that become completely empty after removing `ids`. */
export function findEmptiedOrganizationGroupIds(
  ids: readonly string[],
  groups: readonly OrganizationGroup[],
): string[] {
  const removed = new Set(ids);
  return groups
    .filter((group) => group.memberIds.length > 0 && group.memberIds.every((id) => removed.has(id)))
    .map((group) => group.id);
}

/** Remove `ids` from group memberships and auto-prune any group left with zero members. */
export function removeOrganizationMembers(ids: string[], groups: OrganizationGroup[]) {
  const removed = new Set(ids);
  return groups
    .map((group) => {
      if (!group.memberIds.some((id) => removed.has(id))) return group;
      const nextMemberIds = group.memberIds.filter((id) => !removed.has(id));
      const nextRows = group.rows
        ? group.rows
            .map((row) => ({
              ...row,
              memberIds: row.memberIds.filter((id) => !removed.has(id)),
            }))
            .filter((row) => row.memberIds.length > 0)
        : undefined;
      return {
        ...group,
        memberIds: nextMemberIds,
        ...(nextRows ? { rows: nextRows } : {}),
      };
    })
    .filter((group) => group.memberIds.length > 0);
}

/** The group owns membership; existing card coordinates stay world-space for business consumers. */
export function organizationMembers(nodes: Node[], groups: OrganizationGroup[]): Node[] {
  const owners = new Map(
    groups.flatMap((group) => group.memberIds.map((id) => [id, group] as const)),
  );
  return nodes.map((node) => {
    const group = owners.get(node.id);
    if (!group || node.parentId) return node;
    return {
      ...node,
      parentId: group.id,
      position: { x: node.position.x - group.x, y: node.position.y - group.y },
    };
  });
}

/** Convert child drags back to world space; moving a group translates even unselected members once. */
export function organizationMove(
  positions: Position[],
  groups: OrganizationGroup[],
  nodes: Node[],
) {
  const moved = new Map(positions.map((position) => [position.id, position]));
  const result = new Map(moved);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const group of groups) {
    const origin = moved.get(group.id) ?? group;
    for (const id of group.memberIds) {
      const child = moved.get(id);
      const node = byId.get(id);
      if (child) result.set(id, { id, x: origin.x + child.x, y: origin.y + child.y });
      else if (moved.has(group.id) && node)
        result.set(id, {
          id,
          x: node.position.x + origin.x - group.x,
          y: node.position.y + origin.y - group.y,
        });
    }
    result.delete(group.id);
  }
  // Handle table-mode member drags by snapping members into target rows & re-laying out cleanly.
  const tableUpdatedGroups = new Map<string, OrganizationGroup>();
  for (const group of groups) {
    if (group.layoutMode !== "table" || group.collapsed) continue;
    const movedMemberIds = group.memberIds.filter((id) => moved.has(id));
    if (movedMemberIds.length === 0 || moved.has(group.id)) continue;
    const sizeMap = new Map<string, MemberSize>();
    for (const id of group.memberIds) {
      const node = byId.get(id);
      const width = node?.measured?.width ?? node?.width ?? Number(node?.style?.width);
      const height = node?.measured?.height ?? node?.height ?? Number(node?.style?.height);
      sizeMap.set(id, {
        width: Number.isFinite(width) && width > 0 ? width : 320,
        height: Number.isFinite(height) && height > 0 ? height : 200,
      });
    }
    let workingGroup = group;
    for (const memberId of movedMemberIds) {
      const worldPos = result.get(memberId);
      if (!worldPos) continue;
      const sz = sizeMap.get(memberId) ?? { width: 320, height: 200 };
      const localCenterX = worldPos.x - workingGroup.x + sz.width / 2;
      const localCenterY = worldPos.y - workingGroup.y + sz.height / 2;
      workingGroup = assignMemberToTableRowAtPoint(
        workingGroup,
        memberId,
        localCenterX,
        localCenterY,
        sizeMap,
      );
    }
    const laidOut = computeOrganizationTableLayout(workingGroup, sizeMap);
    tableUpdatedGroups.set(group.id, laidOut.group);
    for (const pos of laidOut.positions) {
      result.set(pos.id, pos);
    }
  }

  return {
    positions: [...result.values()],
    groups: groups.map((group) => {
      const tableNext = tableUpdatedGroups.get(group.id);
      if (tableNext) return tableNext;
      const position = moved.get(group.id);
      const origin = position ?? group;
      let left = origin.x,
        top = origin.y;
      let right = origin.x + group.width,
        bottom = origin.y + group.height;
      const bounds = group.memberIds.map((id) => {
        const node = byId.get(id);
        const child = result.get(id) ?? node?.position;
        const width = node?.measured?.width ?? node?.width ?? Number(node?.style?.width);
        const height = node?.measured?.height ?? node?.height ?? Number(node?.style?.height);
        return child &&
          [child.x, child.y, width, height].every(Number.isFinite) &&
          width > 0 &&
          height > 0
          ? { x: child.x, y: child.y, width, height }
          : null;
      });
      // Tighten only after a member move and only with complete measurements.
      // A parent-only move or temporarily unmeasured member must not collapse it.
      const fitted =
        !group.collapsed &&
        group.layoutMode !== "table" &&
        group.memberIds.some((id) => moved.has(id))
          ? fitGroupBounds(bounds)
          : null;
      if (fitted) {
        left = fitted.x;
        top = fitted.y;
        right = fitted.x + fitted.width;
        bottom = fitted.y + fitted.height;
      }
      // With incomplete measurements, retain safe expansion rather than clipping
      // unknown members. Membership and business world coordinates never change.
      if (group.layoutMode !== "table") {
        for (const id of group.memberIds) {
          if (!moved.has(id)) continue;
          const child = result.get(id);
          const node = byId.get(id);
          if (!child || !node) continue;
          const width = node.measured?.width ?? node.width ?? Number(node.style?.width);
          const height = node.measured?.height ?? node.height ?? Number(node.style?.height);
          if (
            ![child.x, child.y, width, height].every(Number.isFinite) ||
            width <= 0 ||
            height <= 0
          )
            continue;
          left = Math.min(left, child.x - 16);
          top = Math.min(top, child.y - 16);
          right = Math.max(right, child.x + width + 16);
          bottom = Math.max(bottom, child.y + height + 16);
        }
      }
      if (
        left === group.x &&
        top === group.y &&
        right - left === group.width &&
        bottom - top === group.height
      )
        return group;
      return { ...group, x: left, y: top, width: right - left, height: bottom - top };
    }),
  };
}

/**
 * Ensures an Ordered Table Group has canonical rows covering every member exactly once.
 * When converting a free group into table mode without prior rows, clusters horizontally
 * adjacent cards (overlapping vertical bands) into shared rows sorted top-to-bottom.
 */
export function normalizeOrganizationGroupRows(
  group: Pick<OrganizationGroup, "memberIds" | "rows">,
  memberBoxes?: ReadonlyMap<string, MemberBox>,
): OrganizationGroupRow[] {
  const validMembers = new Set(group.memberIds);
  if (group.rows && group.rows.length > 0) {
    const seen = new Set<string>();
    const normalized: OrganizationGroupRow[] = group.rows.map((row, idx) => {
      const ids: string[] = [];
      for (const id of row.memberIds) {
        if (validMembers.has(id) && !seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
      return { id: row.id || `row-${idx + 1}`, memberIds: ids };
    });
    for (const id of group.memberIds) {
      if (!seen.has(id)) {
        seen.add(id);
        normalized.push({ id: `row-extra-${normalized.length + 1}`, memberIds: [id] });
      }
    }
    return normalized;
  }

  // Cluster free-form members into horizontal rows by overlapping vertical centers/bands.
  const entries = group.memberIds.map((id, idx) => {
    const box = memberBoxes?.get(id);
    return {
      id,
      idx,
      x: box?.x ?? 0,
      y: box?.y ?? idx * 240,
      width: box?.width ?? 320,
      height: box?.height ?? 200,
    };
  });
  entries.sort((a, b) => a.y - b.y || a.x - b.x || a.idx - b.idx);

  const clusters: Array<{ top: number; bottom: number; items: typeof entries }> = [];
  for (const item of entries) {
    const itemTop = item.y;
    const itemBottom = item.y + item.height;
    const itemCenter = item.y + item.height / 2;
    let targetCluster = clusters.find((cluster) => {
      const overlap = Math.min(cluster.bottom, itemBottom) - Math.max(cluster.top, itemTop);
      const minHeight = Math.min(cluster.bottom - cluster.top, item.height);
      const clusterCenter = (cluster.top + cluster.bottom) / 2;
      return (
        (minHeight > 0 && overlap >= minHeight * 0.35) || Math.abs(itemCenter - clusterCenter) <= 64
      );
    });
    if (!targetCluster) {
      targetCluster = { top: itemTop, bottom: itemBottom, items: [] };
      clusters.push(targetCluster);
    } else {
      targetCluster.top = Math.min(targetCluster.top, itemTop);
      targetCluster.bottom = Math.max(targetCluster.bottom, itemBottom);
    }
    targetCluster.items.push(item);
  }

  return clusters.map((cluster, idx) => ({
    id: `row-${idx + 1}`,
    memberIds: cluster.items
      .slice()
      .sort((a, b) => a.x - b.x || a.idx - b.idx)
      .map((item) => item.id),
  }));
}

function flattenRowMemberIds(rows: readonly OrganizationGroupRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const id of row.memberIds) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

/**
 * Pure deterministic layout for an Ordered Table Group:
 * stacks rows vertically with hairline dividers, aligns cards left-to-right inside each row
 * after the 56px index rail, top-aligns cards so floating card titles share one clean baseline
 * well below row dividers, and tightens group bounds.
 */
export function computeOrganizationTableLayout(
  group: OrganizationGroup,
  memberSizes: ReadonlyMap<string, MemberSize>,
  memberBoxes?: ReadonlyMap<string, MemberBox>,
): {
  group: OrganizationGroup;
  positions: Position[];
  rowBands: OrganizationGroupRowBand[];
} {
  const rows = normalizeOrganizationGroupRows(group, memberBoxes);
  const positions: Position[] = [];
  const rowBands: OrganizationGroupRowBand[] = [];

  let cursorY = 0;
  let maxRowRight = TABLE_GROUP_MIN_WIDTH;

  rows.forEach((row, index) => {
    const sizes = row.memberIds.map((id) => {
      const sz = memberSizes.get(id);
      return {
        id,
        width: sz && Number.isFinite(sz.width) && sz.width > 0 ? sz.width : 320,
        height: sz && Number.isFinite(sz.height) && sz.height > 0 ? sz.height : 200,
      };
    });

    const contentHeight =
      sizes.length > 0
        ? Math.max(...sizes.map((s) => s.height))
        : TABLE_GROUP_EMPTY_ROW_HEIGHT - TABLE_GROUP_PAD_TOP - TABLE_GROUP_PAD_BOTTOM;
    const rowHeight =
      sizes.length > 0
        ? Math.round(contentHeight + TABLE_GROUP_PAD_TOP + TABLE_GROUP_PAD_BOTTOM)
        : TABLE_GROUP_EMPTY_ROW_HEIGHT;

    let cursorX = TABLE_GROUP_RAIL_WIDTH;
    for (const item of sizes) {
      positions.push({
        id: item.id,
        x: Math.round(group.x + cursorX),
        y: Math.round(group.y + cursorY + TABLE_GROUP_PAD_TOP),
      });
      cursorX += item.width + TABLE_GROUP_GAP_X;
    }

    const rowRight =
      sizes.length > 0
        ? cursorX - TABLE_GROUP_GAP_X + TABLE_GROUP_PAD_RIGHT
        : TABLE_GROUP_MIN_WIDTH;
    maxRowRight = Math.max(maxRowRight, rowRight);

    rowBands.push({
      id: row.id,
      index,
      y: cursorY,
      height: rowHeight,
      memberIds: row.memberIds,
    });
    cursorY += rowHeight;
  });

  const nextWidth = Math.max(TABLE_GROUP_MIN_WIDTH, Math.round(maxRowRight));
  const nextHeight = Math.max(120, Math.round(cursorY + TABLE_GROUP_FOOTER_HEIGHT));
  const nextMemberIds = flattenRowMemberIds(rows);

  return {
    group: {
      ...group,
      layoutMode: "table",
      rows,
      memberIds: nextMemberIds,
      width: nextWidth,
      height: nextHeight,
    },
    positions,
    rowBands,
  };
}

function sameRowBands(
  a: readonly OrganizationGroupRowBand[] | undefined,
  b: readonly OrganizationGroupRowBand[],
): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      !left ||
      !right ||
      left.id !== right.id ||
      left.index !== right.index ||
      left.y !== right.y ||
      left.height !== right.height ||
      left.memberIds.length !== right.memberIds.length
    ) {
      return false;
    }
    for (let j = 0; j < right.memberIds.length; j += 1) {
      if (left.memberIds[j] !== right.memberIds[j]) return false;
    }
  }
  return true;
}

/**
 * Keeps expanded Ordered Table Groups mathematically locked to live DOM-measured card sizes
 * (including auto-resizing text/webpage/video cards) without disturbing an active child drag.
 * Strictly idempotent: returns the original `nodes` reference when geometry already matches.
 */
export function reconcileOrganizationTableGroups(nodes: Node[]): Node[] {
  const changes = new Map<string, Node>();
  for (const groupNode of nodes) {
    if (groupNode.type !== "organizationGroup") continue;
    const data = groupNode.data as
      | { group?: OrganizationGroup; rowBands?: OrganizationGroupRowBand[] }
      | undefined;
    const orgGroup = data?.group;
    if (orgGroup?.layoutMode !== "table" || orgGroup.collapsed) continue;

    const children = nodes.filter((n) => n.parentId === groupNode.id && !n.hidden);
    if (children.length === 0) continue;
    // Allow free pointer movement while dragging a member card to another row; snap happens on drop.
    if (children.some((c) => c.dragging)) continue;

    const sizeMap = new Map<string, MemberSize>();
    for (const child of children) {
      const styleW =
        typeof child.style?.width === "number"
          ? child.style.width
          : Number(child.style?.width || 0);
      const styleH =
        typeof child.style?.height === "number"
          ? child.style.height
          : Number(child.style?.height || 0);
      const videoNode =
        child.type === "basicCanvas"
          ? (child.data as { node?: { kind?: string; videoResults?: unknown[] } } | undefined)?.node
          : undefined;
      const videoVersionExtraH =
        videoNode?.kind === "video" && (videoNode.videoResults?.length || 0) > 1 ? 54 : 0;
      const measuredW = child.measured?.width;
      const measuredH = child.measured?.height;
      const w =
        measuredW && Number.isFinite(measuredW) && measuredW > 0
          ? measuredW
          : Math.max(child.width ?? 0, styleW);
      const h =
        (measuredH && Number.isFinite(measuredH) && measuredH > 0
          ? measuredH
          : Math.max(child.height ?? 0, styleH)) + videoVersionExtraH;
      sizeMap.set(child.id, {
        width: Number.isFinite(w) && w > 0 ? w : 320,
        height: Number.isFinite(h) && h > 0 ? h : 200,
      });
    }

    const layout = computeOrganizationTableLayout(
      { ...orgGroup, x: groupNode.position.x, y: groupNode.position.y },
      sizeMap,
    );
    const nextW = layout.group.width;
    const nextH = layout.group.height;
    const curW =
      typeof groupNode.style?.width === "number"
        ? groupNode.style.width
        : Number(groupNode.style?.width || groupNode.width || 0);
    const curH =
      typeof groupNode.style?.height === "number"
        ? groupNode.style.height
        : Number(groupNode.style?.height || groupNode.height || 0);
    const bandsChanged = !sameRowBands(data?.rowBands, layout.rowBands);
    const groupChanged =
      curW !== nextW ||
      curH !== nextH ||
      groupNode.width !== nextW ||
      groupNode.height !== nextH ||
      bandsChanged;

    if (groupChanged) {
      changes.set(groupNode.id, {
        ...groupNode,
        style: { ...groupNode.style, width: nextW, height: nextH },
        width: nextW,
        height: nextH,
        measured: { width: nextW, height: nextH },
        data: {
          ...data,
          rowBands: layout.rowBands,
        },
      });
    }

    const posById = new Map(layout.positions.map((pos) => [pos.id, pos]));
    for (const child of children) {
      const worldPos = posById.get(child.id);
      if (!worldPos) continue;
      const relX = Math.round(worldPos.x - layout.group.x);
      const relY = Math.round(worldPos.y - layout.group.y);
      if (child.position.x !== relX || child.position.y !== relY) {
        changes.set(child.id, {
          ...child,
          position: { x: relX, y: relY },
        });
      }
    }
  }
  return changes.size ? nodes.map((n) => changes.get(n.id) || n) : nodes;
}

export function reorderOrganizationGroupRow(
  group: OrganizationGroup,
  fromIndex: number,
  toIndex: number,
): OrganizationGroup {
  const rows = normalizeOrganizationGroupRows(group);
  if (
    fromIndex < 0 ||
    fromIndex >= rows.length ||
    toIndex < 0 ||
    toIndex >= rows.length ||
    fromIndex === toIndex
  ) {
    return group;
  }
  const nextRows = rows.slice();
  const [moved] = nextRows.splice(fromIndex, 1);
  if (!moved) return group;
  nextRows.splice(toIndex, 0, moved);
  return {
    ...group,
    layoutMode: "table",
    rows: nextRows,
    memberIds: flattenRowMemberIds(nextRows),
  };
}

export function addOrganizationGroupRow(
  group: OrganizationGroup,
  rowId = `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
): OrganizationGroup {
  const rows = normalizeOrganizationGroupRows(group);
  const nextRows = [...rows, { id: rowId, memberIds: [] }];
  return {
    ...group,
    layoutMode: "table",
    rows: nextRows,
  };
}

export function removeOrganizationGroupRow(
  group: OrganizationGroup,
  rowId: string,
): OrganizationGroup {
  const rows = normalizeOrganizationGroupRows(group);
  const target = rows.find((r) => r.id === rowId);
  if (!target || target.memberIds.length > 0 || rows.length <= 1) return group;
  return {
    ...group,
    layoutMode: "table",
    rows: rows.filter((r) => r.id !== rowId),
  };
}

/**
 * Reassigns a dragged member inside a table group to the row matching `localCenterY`
 * and inserts it at the horizontal slot matching `localCenterX`.
 */
export function assignMemberToTableRowAtPoint(
  group: OrganizationGroup,
  memberId: string,
  localCenterX: number,
  localCenterY: number,
  memberSizes: ReadonlyMap<string, MemberSize>,
): OrganizationGroup {
  const layoutBefore = computeOrganizationTableLayout(group, memberSizes);
  const bands = layoutBefore.rowBands;
  if (bands.length === 0) return group;

  let targetRowIndex = bands.length - 1;
  if (localCenterY < 0) {
    targetRowIndex = 0;
  } else {
    for (let i = 0; i < bands.length; i += 1) {
      const band = bands[i]!;
      if (localCenterY <= band.y + band.height) {
        targetRowIndex = i;
        break;
      }
    }
  }

  const nextRows = layoutBefore.group.rows!.map((row) => ({
    ...row,
    memberIds: row.memberIds.filter((id) => id !== memberId),
  }));

  const targetRow = nextRows[targetRowIndex];
  if (!targetRow) return group;

  // Determine left-to-right insertion index within the target row using sibling horizontal centers.
  let insertAt = targetRow.memberIds.length;
  let cursorX = TABLE_GROUP_RAIL_WIDTH;
  for (let i = 0; i < targetRow.memberIds.length; i += 1) {
    const siblingId = targetRow.memberIds[i]!;
    const sz = memberSizes.get(siblingId);
    const w = sz && Number.isFinite(sz.width) && sz.width > 0 ? sz.width : 320;
    const siblingCenterX = cursorX + w / 2;
    if (localCenterX < siblingCenterX) {
      insertAt = i;
      break;
    }
    cursorX += w + TABLE_GROUP_GAP_X;
  }

  targetRow.memberIds.splice(insertAt, 0, memberId);
  return {
    ...group,
    layoutMode: "table",
    rows: nextRows,
    memberIds: flattenRowMemberIds(nextRows),
  };
}
