import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { fitGroupDragBounds } from "./canvas-group-operations";
import type { OrganizationGroup } from "./canvas-organization-groups";
import {
  addOrganizationGroupRow,
  assignMemberToTableRowAtPoint,
  computeOrganizationTableLayout,
  normalizeOrganizationGroupRows,
  reconcileOrganizationTableGroups,
  removeOrganizationGroupRow,
  reorderOrganizationGroupRow,
  TABLE_GROUP_FOOTER_HEIGHT,
  TABLE_GROUP_GAP_X,
  TABLE_GROUP_PAD_BOTTOM,
  TABLE_GROUP_PAD_TOP,
  TABLE_GROUP_RAIL_WIDTH,
} from "./canvas-organization-groups";

describe("ordered table organization groups", () => {
  it("clusters side-by-side cards into shared horizontal rows sorted top-to-bottom, left-to-right", () => {
    const boxes = new Map([
      ["img-1", { id: "img-1", x: 500, y: 100, width: 320, height: 180 }],
      ["txt-1", { id: "txt-1", x: 120, y: 110, width: 280, height: 160 }],
      ["txt-2", { id: "txt-2", x: 120, y: 380, width: 280, height: 160 }],
      ["img-2", { id: "img-2", x: 500, y: 370, width: 320, height: 180 }],
    ]);

    const rows = normalizeOrganizationGroupRows(
      { memberIds: ["img-1", "txt-2", "txt-1", "img-2"] },
      boxes,
    );

    expect(rows).toHaveLength(2);
    expect(rows[0]?.memberIds).toEqual(["txt-1", "img-1"]);
    expect(rows[1]?.memberIds).toEqual(["txt-2", "img-2"]);
  });

  it("reserves top headroom for floating titles, top-aligns row peers, and reorders rows cleanly", () => {
    const group: OrganizationGroup = {
      id: "grp-1",
      name: "分镜组",
      x: 100,
      y: 50,
      width: 600,
      height: 400,
      memberIds: ["t1", "i1", "t2", "i2"],
      layoutMode: "table",
      rows: [
        { id: "r1", memberIds: ["t1", "i1"] },
        { id: "r2", memberIds: ["t2", "i2"] },
      ],
    };
    const sizes = new Map([
      ["t1", { width: 240, height: 150 }],
      ["i1", { width: 320, height: 220 }],
      ["t2", { width: 240, height: 140 }],
      ["i2", { width: 320, height: 180 }],
    ]);

    const initial = computeOrganizationTableLayout(group, sizes);
    expect(initial.rowBands).toHaveLength(2);
    const t1 = initial.positions.find((p) => p.id === "t1")!;
    const i1 = initial.positions.find((p) => p.id === "i1")!;
    expect(t1.x).toBe(100 + TABLE_GROUP_RAIL_WIDTH);
    expect(i1.x).toBe(100 + TABLE_GROUP_RAIL_WIDTH + 240 + TABLE_GROUP_GAP_X);
    // Top-aligned so floating `.basic-output-title` headers share one baseline below the divider
    expect(t1.y).toBe(50 + TABLE_GROUP_PAD_TOP);
    expect(i1.y).toBe(50 + TABLE_GROUP_PAD_TOP);
    expect(initial.rowBands[0]?.height).toBe(220 + TABLE_GROUP_PAD_TOP + TABLE_GROUP_PAD_BOTTOM);

    const swapped = reorderOrganizationGroupRow(initial.group, 1, 0);
    expect(swapped.rows?.map((r) => r.id)).toEqual(["r2", "r1"]);
    expect(swapped.memberIds).toEqual(["t2", "i2", "t1", "i1"]);

    const relaid = computeOrganizationTableLayout(swapped, sizes);
    const t2Y = relaid.positions.find((p) => p.id === "t2")!.y;
    const t1Y = relaid.positions.find((p) => p.id === "t1")!.y;
    expect(t2Y).toBeLessThan(t1Y);
  });

  it("snaps a dragged member to target row/column and adds/removes empty rows safely", () => {
    const base: OrganizationGroup = {
      id: "grp-2",
      name: "序列组",
      x: 0,
      y: 0,
      width: 600,
      height: 300,
      memberIds: ["a", "b"],
      layoutMode: "table",
      rows: [
        { id: "r1", memberIds: ["a"] },
        { id: "r2", memberIds: ["b"] },
      ],
    };
    const sizes = new Map([
      ["a", { width: 240, height: 140 }],
      ["b", { width: 240, height: 140 }],
    ]);

    // Drag "b" up into row 1 to the right of "a"
    const moved = assignMemberToTableRowAtPoint(base, "b", 400, 60, sizes);
    expect(moved.rows?.[0]?.memberIds).toEqual(["a", "b"]);
    expect(moved.rows?.[1]?.memberIds).toEqual([]);

    const withNewRow = addOrganizationGroupRow(moved, "r3");
    expect(withNewRow.rows).toHaveLength(3);

    // Can remove empty row, cannot remove populated row
    const pruned = removeOrganizationGroupRow(withNewRow, "r3");
    expect(pruned.rows).toHaveLength(2);
    const unchanged = removeOrganizationGroupRow(pruned, "r1");
    expect(unchanged.rows).toHaveLength(2);
  });

  it("never collapses table group rail in fitGroupDragBounds and dynamically reflows when DOM sizes grow", () => {
    const group: OrganizationGroup = {
      id: "grp-live",
      name: "分镜序列",
      x: 80,
      y: 60,
      width: 800,
      height: 500,
      memberIds: ["txt-1", "page-1", "txt-2"],
      layoutMode: "table",
      rows: [
        { id: "row-1", memberIds: ["txt-1", "page-1"] },
        { id: "row-2", memberIds: ["txt-2"] },
      ],
    };
    const nodes: Node[] = [
      {
        id: "grp-live",
        type: "organizationGroup",
        position: { x: 80, y: 60 },
        width: 800,
        height: 500,
        style: { width: 800, height: 500 },
        data: { group },
      },
      {
        id: "txt-1",
        type: "basicCanvas",
        parentId: "grp-live",
        position: { x: 16, y: 16 }, // deliberately stale coordinates
        measured: { width: 280, height: 240 },
        data: {},
      },
      {
        id: "page-1",
        type: "basicCanvas",
        parentId: "grp-live",
        position: { x: 300, y: 16 },
        measured: { width: 534, height: 334 }, // auto-resized desktop webpage card
        data: {},
      },
      {
        id: "txt-2",
        type: "basicCanvas",
        parentId: "grp-live",
        position: { x: 16, y: 260 },
        measured: { width: 280, height: 210 },
        data: {},
      },
    ];

    // fitGroupDragBounds must leave table-mode groups completely untouched
    expect(fitGroupDragBounds(nodes)).toBe(nodes);

    // reconcileOrganizationTableGroups reflows row heights, group bounds, and relative child positions
    const reconciled = reconcileOrganizationTableGroups(nodes);
    const nextGroup = reconciled.find((n) => n.id === "grp-live")!;
    const txt1 = reconciled.find((n) => n.id === "txt-1")!;
    const page1 = reconciled.find((n) => n.id === "page-1")!;
    const txt2 = reconciled.find((n) => n.id === "txt-2")!;

    const expectedRow1H = 334 + TABLE_GROUP_PAD_TOP + TABLE_GROUP_PAD_BOTTOM;
    const expectedRow2H = 210 + TABLE_GROUP_PAD_TOP + TABLE_GROUP_PAD_BOTTOM;
    expect(txt1.position).toEqual({ x: TABLE_GROUP_RAIL_WIDTH, y: TABLE_GROUP_PAD_TOP });
    expect(page1.position).toEqual({
      x: TABLE_GROUP_RAIL_WIDTH + 280 + TABLE_GROUP_GAP_X,
      y: TABLE_GROUP_PAD_TOP,
    });
    expect(txt2.position).toEqual({
      x: TABLE_GROUP_RAIL_WIDTH,
      y: expectedRow1H + TABLE_GROUP_PAD_TOP,
    });
    expect(nextGroup.height).toBe(expectedRow1H + expectedRow2H + TABLE_GROUP_FOOTER_HEIGHT);
    expect(
      (nextGroup.data as { rowBands?: Array<{ y: number; height: number }> }).rowBands,
    ).toEqual([
      { id: "row-1", index: 0, y: 0, height: expectedRow1H, memberIds: ["txt-1", "page-1"] },
      {
        id: "row-2",
        index: 1,
        y: expectedRow1H,
        height: expectedRow2H,
        memberIds: ["txt-2"],
      },
    ]);

    // Strictly idempotent on a second pass (zero re-render churn)
    expect(reconcileOrganizationTableGroups(reconciled)).toBe(reconciled);

    // Skips reconciliation while a member card is actively being dragged
    const draggingNodes = reconciled.map((n) =>
      n.id === "txt-2" ? { ...n, dragging: true, position: { x: 120, y: 30 } } : n,
    );
    expect(reconcileOrganizationTableGroups(draggingNodes)).toBe(draggingNodes);
  });
});
