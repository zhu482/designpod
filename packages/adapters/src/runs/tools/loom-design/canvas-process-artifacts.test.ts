import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeMoodboardGroupGeometry,
  computeUpstreamProcessLayout,
  inspectTargetUpstreamProcessState,
  sanitizeProcessMilestoneRoles,
  sha256ProcessFingerprint,
  stampTargetLastGeneratedInputsHash,
  stripAppendedCanvasAttachmentBlocks,
  syncProcessMilestoneOnCanvas,
  UPSTREAM_PROCESS_RESERVE_WIDTH,
} from "./canvas-process-artifacts.js";

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6x0AAAAASUVORK5CYII=",
  "base64",
);

describe("canvas-process-artifacts", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function setupStore() {
    const root = mkdtempSync(path.join(tmpdir(), "loom-proc-"));
    dirs.push(root);
    const agentDir = path.join(root, "ws");
    mkdirSync(agentDir, { recursive: true });
    const store = new LoomCanvasStore(() => agentDir);
    return { store, agentDir };
  }

  it("strips auto-appended attachment blocks and sanitizes dynamic milestone lists", () => {
    const stripped = stripAppendedCanvasAttachmentBlocks(
      "把第 3 页改成时间轴\n\n[Upstream attachment: foo.md]\n# Hello\nworld",
    );
    expect(stripped.hadAppendedAttachments).toBe(true);
    expect(stripped.cleanUserPrompt).toBe("把第 3 页改成时间轴");

    expect(
      sanitizeProcessMilestoneRoles(["blueprint", "moodboard", "insight", "design-spec"], {
        hasBoundLibraryDesignSystem: true,
      }),
    ).toEqual(["insight", "blueprint"]);

    expect(
      sanitizeProcessMilestoneRoles(["insight", "moodboard", "design-spec", "blueprint"]),
    ).toEqual(["moodboard", "design-spec", "blueprint"]);

    expect(
      sanitizeProcessMilestoneRoles(["insight", "moodboard", "design-spec", "blueprint"], {
        dismissedRoles: ["moodboard", "design-spec"],
      }),
    ).toEqual(["insight", "blueprint"]);
  });

  it("places upstream DAG columns strictly to the left of targetCardId and avoids unrelated obstacles", () => {
    const targetBox = {
      id: "target-ppt",
      kind: "presentation",
      x: 1400,
      y: 200,
      width: 534,
      height: 300,
    };
    const obstacleBox = { id: "other-card", kind: "page", x: 852, y: 200, width: 460, height: 340 };
    const state = {
      workbenchBasicNodes: [targetBox, obstacleBox],
      workbenchImages: [],
      workbenchOrganizationGroups: [],
    } as unknown as LoomCanvasRecord;

    const layout = computeUpstreamProcessLayout({
      state,
      targetCardId: "target-ppt",
      roles: new Set(["moodboard", "design-spec", "blueprint"]),
      moodboardImageCount: 3,
    });

    const effectiveTargetX = layout.targetShift?.x ?? targetBox.x;
    expect(layout.designSpec).toBeDefined();
    expect(layout.blueprint).toBeDefined();
    expect(layout.moodboard).toBeDefined();
    expect(layout.designSpec!.x + layout.designSpec!.width).toBeLessThan(effectiveTargetX);
    expect(layout.moodboard!.groupBox.x + layout.moodboard!.groupBox.width).toBeLessThan(
      layout.designSpec!.x,
    );
    // Must stay collision-free relative to obstacleBox (left, right, above, or below)
    const specNoOverlap =
      layout.designSpec!.y + layout.designSpec!.height <= obstacleBox.y ||
      layout.designSpec!.y >= obstacleBox.y + obstacleBox.height ||
      layout.designSpec!.x + layout.designSpec!.width <= obstacleBox.x ||
      layout.designSpec!.x >= obstacleBox.x + obstacleBox.width;
    expect(specNoOverlap).toBe(true);
  });

  it("syncs moodboard, design-spec, and blueprint with provenance + data edges and respects user edit locks", async () => {
    const { store, agentDir } = setupStore();
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          {
            id: "ppt-card-1",
            kind: "presentation",
            title: "现代设计史",
            x: 1200,
            y: 160,
            width: 534,
            height: 300,
          },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    // 1. Emit Moodboard Group (2 anchor images)
    const mbRes = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
      slug: "modern-design",
      milestone: {
        role: "moodboard",
        title: "风格参考 · 当代编辑社论",
        images: [
          {
            image: { name: "a1.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) },
            label: "封面锚点",
          },
          {
            image: { name: "a2.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) },
            label: "对比锚点",
          },
        ],
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(mbRes?.skippedLocked).toBe(false);

    // 2. Emit Design Spec derived from Moodboard
    const dsRes = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
      slug: "modern-design",
      milestone: {
        role: "design-spec",
        title: "当代编辑社论 · 视觉规范",
        markdown: "# Deck DESIGN.md\n\n- `--bg: #FAF8F4`",
        derivedFromNodeId: mbRes!.nodeId,
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(dsRes?.filePath).toBe("outputs/specs/modern-design-DESIGN.md");
    expect(existsSync(path.join(agentDir, "outputs/specs/modern-design-DESIGN.md"))).toBe(true);

    // 3. Emit Blueprint, then stamp target lastGeneratedInputsHash
    const bpRes = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
      slug: "modern-design",
      milestone: {
        role: "blueprint",
        title: "现代设计史 · 演示架构蓝图",
        markdown: "# 演示架构蓝图 · 现代设计史\n\n## 第 1 页｜序言\n- **核心论点**：设计史演进",
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(bpRes?.filePath).toBe("outputs/specs/modern-design-blueprint.md");

    const stamped = await stampTargetLastGeneratedInputsHash({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
    });
    expect(stamped?.hash).toContain("modern-design-DESIGN.md");
    expect(stamped?.hash).toContain("modern-design-blueprint.md");

    const snapAfterCreate = await store.getCanvasState("space::chief", "default");
    const edges = snapAfterCreate.state.workbenchEdges as Array<{
      source: string;
      target: string;
      data?: { edgeKind?: string };
    }>;
    expect(edges).toContainEqual(
      expect.objectContaining({
        source: mbRes!.nodeId,
        target: dsRes!.nodeId,
        data: expect.objectContaining({ edgeKind: "provenance" }),
      }),
    );
    expect(edges).toContainEqual(
      expect.objectContaining({
        source: bpRes!.nodeId,
        target: "ppt-card-1",
        data: expect.objectContaining({ edgeKind: "data" }),
      }),
    );

    // 4. User has NOT edited blueprint -> re-sync MUST update in-place without duplicating nodes
    const updatedBpRes = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
      slug: "modern-design",
      milestone: {
        role: "blueprint",
        title: "现代设计史 · 演示架构蓝图",
        markdown: "# 演示架构蓝图 · 现代设计史\n\n## 第 1 页｜序言（补全骨架）",
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(updatedBpRes?.skippedLocked).toBe(false);
    expect(updatedBpRes?.nodeId).toBe(bpRes!.nodeId);

    // 5. Simulate user editing blueprint text & deleting 1 moodboard image -> MUST lock & preserve!
    const snapBeforeEdit = await store.getCanvasState("space::chief", "default");
    const editedNodes = (
      snapBeforeEdit.state.workbenchBasicNodes as Array<Record<string, unknown>>
    ).map((n) =>
      n.id === bpRes!.nodeId ? { ...n, text: "# 演示架构蓝图\n\n## 第 1 页｜用户手改标题" } : n,
    );
    const editedGroups = (
      snapBeforeEdit.state.workbenchOrganizationGroups as Array<Record<string, unknown>>
    ).map((g) =>
      g.id === mbRes!.nodeId && Array.isArray(g.memberIds)
        ? { ...g, memberIds: g.memberIds.slice(0, 1) }
        : g,
    );
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: editedNodes as LoomCanvasRecord["workbenchBasicNodes"],
        workbenchOrganizationGroups:
          editedGroups as LoomCanvasRecord["workbenchOrganizationGroups"],
      },
      base: snapBeforeEdit.state,
      expectedRevision: snapBeforeEdit.revision,
    });

    const lockedBpAttempt = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
      slug: "modern-design",
      milestone: {
        role: "blueprint",
        title: "Attempt Overwrite",
        markdown: "# AI Should Not Overwrite This",
      },
    });
    expect(lockedBpAttempt?.skippedLocked).toBe(true);

    const inspected = await inspectTargetUpstreamProcessState({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-card-1",
    });
    expect(inspected.hasAnyUserModification).toBe(true);
    expect(inspected.blueprint?.lockedByUser).toBe(true);
    expect(inspected.blueprint?.markdown).toContain("用户手改标题");
    expect(inspected.moodboard?.lockedByUser).toBe(true);
    expect(inspected.moodboard?.images).toHaveLength(1);
    expect(inspected.designSpec?.lockedByUser).toBe(false);
    expect(inspected.designSpec?.aiSyncedHash).toBe(
      sha256ProcessFingerprint("# Deck DESIGN.md\n\n- `--bg: #FAF8F4`"),
    );

    // Verify manual external image placement without group also resolves as locked moodboard
    const extraPath = "inputs/user-ref.png";
    writeFileSync(path.join(agentDir, extraPath), SAMPLE_PNG);
  });

  it("drops below dense occupied upstream columns instead of overlapping fallback (212, 120)", () => {
    const layout = computeUpstreamProcessLayout({
      state: {
        workbenchBasicNodes: [
          { id: "prev-ds", kind: "text", x: 212, y: 120, width: 460, height: 340 },
          { id: "prev-bp", kind: "text", x: 212, y: 492, width: 460, height: 380 },
        ],
        workbenchOrganizationGroups: [{ id: "prev-mb", x: -340, y: 120, width: 464, height: 312 }],
      } as unknown as LoomCanvasRecord,
      targetCardId: "unseeded-new-card",
      roles: new Set(["blueprint"]),
    });

    expect(layout.blueprint).toBeDefined();
    // Lowest obstacle bottom in the band is 492 + 380 = 872 -> placed safely below >= 920
    expect(layout.blueprint!.y).toBeGreaterThanOrEqual(872 + 48);
  });

  it("preserves exact processRole and dismissedRoles tombstones across derived cards", async () => {
    const { store } = setupStore();
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          {
            id: "proc-insight-v1",
            kind: "text",
            title: "过程笔记",
            text: "# 核心洞察\n- 突出架构与材料",
            x: 100,
            y: 100,
            processRole: "insight",
            processForCardId: "ppt-v1",
            aiSyncedHash: sha256ProcessFingerprint("# 核心洞察\n- 突出架构与材料"),
          },
          {
            id: "proc-bp-v1",
            kind: "text",
            title: "演示架构蓝图",
            text: "# 演示架构蓝图\n## 第 1 页｜封面",
            x: 100,
            y: 450,
            processRole: "blueprint",
            processForCardId: "ppt-v1",
            aiSyncedHash: sha256ProcessFingerprint("# 演示架构蓝图\n## 第 1 页｜封面"),
          },
          {
            id: "ppt-v2-derived",
            kind: "page",
            artifactFormat: "presentation",
            title: "V2",
            x: 1300,
            y: 100,
            dismissedProcessRoles: ["moodboard"],
          },
        ],
        workbenchEdges: [
          {
            id: "e1",
            source: "proc-insight-v1",
            target: "ppt-v2-derived",
            data: { edgeKind: "data" },
          },
          { id: "e2", source: "proc-bp-v1", target: "ppt-v2-derived", data: { edgeKind: "data" } },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    const inspected = await inspectTargetUpstreamProcessState({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "ppt-v2-derived",
    });

    expect(inspected.dismissedRoles).toEqual(["moodboard"]);
    expect(inspected.insight?.nodeId).toBe("proc-insight-v1");
    expect(inspected.insight?.lockedByUser).toBe(true);
    expect(inspected.blueprint?.nodeId).toBe("proc-bp-v1");
    expect(inspected.blueprint?.lockedByUser).toBe(true);
  });

  it("shifts [upstream + fresh target] together horizontally past a tall webpage and ignores remote outlier images at y=5201", async () => {
    const { store } = setupStore();
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          { id: "bp-left", kind: "text", x: 80, y: 80, width: 485, height: 610 },
          { id: "tall-web", kind: "page", x: 661, y: 80, width: 454, height: 1674 },
          {
            id: "fresh-ppt",
            kind: "page",
            artifactFormat: "presentation",
            title: "世界建筑史｜空间如何被建造",
            x: 1211,
            y: 80,
            width: 640,
            height: 360,
          },
        ],
        workbenchImages: [
          {
            id: "remote-outlier-img",
            path: "outputs/images/far.png",
            x: 10156,
            y: 5201,
            width: 320,
            height: 240,
          },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    // Stage 1 arrives with plannedRoles: blueprint -> should shift fresh-ppt right so whole cluster stays at y=80
    const bp = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-ppt",
      slug: "arch-ppt",
      milestone: {
        role: "blueprint",
        title: "演示架构蓝图",
        markdown: "# 演示架构蓝图\n## P1 封面",
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(bp?.skippedLocked).toBe(false);

    // Stage 2 arrives: moodboard + design-spec -> should slot cleanly beside fresh-ppt on the same row
    const mb = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-ppt",
      slug: "arch-ppt",
      milestone: {
        role: "moodboard",
        title: "风格参考",
        images: [
          { image: { name: "a1.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) } },
          { image: { name: "a2.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) } },
        ],
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(mb?.skippedLocked).toBe(false);

    const ds = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-ppt",
      slug: "arch-ppt",
      milestone: {
        role: "design-spec",
        title: "视觉规范",
        markdown: "# 视觉规范\n- `--bg: #FAF8F4`",
        derivedFromNodeId: mb!.nodeId,
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(ds?.skippedLocked).toBe(false);

    const finalSnap = await store.getCanvasState("space::chief", "default");
    const nodes = finalSnap.state.workbenchBasicNodes as Array<Record<string, unknown>>;
    const groups = finalSnap.state.workbenchOrganizationGroups as Array<Record<string, unknown>>;
    const pptNode = nodes.find((n) => n.id === "fresh-ppt")!;
    const bpNode = nodes.find((n) => n.id === bp!.nodeId)!;
    const dsNode = nodes.find((n) => n.id === ds!.nodeId)!;
    const mbGroup = groups.find((g) => g.id === mb!.nodeId)!;

    // Zero vertical drop: target & top row of upstream cluster stay aligned at y=80 (never 5000px down!)
    expect(pptNode.y).toBe(80);
    expect(dsNode.y).toBe(80);
    expect(mbGroup.y).toBe(80);
    expect(Number(bpNode.y)).toBeLessThan(600);
    // Strict left-to-right order right past tall-web (right edge 1115) with short wires
    expect(Number(mbGroup.x)).toBeGreaterThanOrEqual(661 + 454 + 28);
    expect(Number(dsNode.x)).toBeGreaterThan(Number(mbGroup.x) + Number(mbGroup.width));
    expect(Number(pptNode.x)).toBeGreaterThan(Number(dsNode.x) + Number(dsNode.width));
    expect(Number(pptNode.x) - (Number(dsNode.x) + Number(dsNode.width))).toBeLessThanOrEqual(120);
  });

  it("materializes design-spec as a visual design-system card with compiled snapshot without triggering external library lock", async () => {
    const { store } = setupStore();
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          {
            id: "deck-ds-1",
            kind: "presentation",
            title: "Demo Deck",
            x: 960,
            y: 120,
            width: 534,
            height: 300,
          },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    const fullDeckDesignMd = [
      "---",
      'name: "当代编辑社论 · 自我介绍"',
      'description: "16:9 演示视觉规范"',
      'source: "loom-deck-synthesis"',
      'modality: "presentation"',
      'polarity: "light"',
      "---",
      "",
      "## Overview",
      "无边框暖纸编辑画册语言。",
      "",
      "## Colors",
      "```yaml",
      "colors:",
      '  accent: "#C83E2B"',
      "  light:",
      '    primary: "#C83E2B"',
      '    on-primary: "#FAF8F4"',
      '    secondary: "#635E57"',
      '    background: "#FAF8F4"',
      '    on-background: "#171614"',
      '    surface: "#FFFFFF"',
      '    on-surface: "#171614"',
      '    outline-variant: "#E2DDD4"',
      "  dark:",
      '    primary: "#C83E2B"',
      '    on-primary: "#FAF8F4"',
      '    background: "#121110"',
      '    on-background: "#F5F7FA"',
      '    surface: "#1B1917"',
      '    on-surface: "#F5F7FA"',
      "```",
      "",
      "## Typography",
      "```yaml",
      "typography:",
      "  display-xl:",
      '    fontFamily: "Playfair Display"',
      "    fontSize: 68px",
      "    fontWeight: 700",
      "  body-md:",
      '    fontFamily: "Inter"',
      "    fontSize: 18px",
      "    fontWeight: 400",
      "```",
    ].join("\n");

    const dsRes = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "deck-ds-1",
      slug: "intro-deck",
      milestone: {
        role: "design-spec",
        title: "当代编辑社论 · 视觉规范",
        markdown: fullDeckDesignMd,
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    expect(dsRes?.skippedLocked).toBe(false);

    const snap = await store.getCanvasState("space::chief", "default");
    const dsNode = (snap.state.workbenchBasicNodes as Array<Record<string, unknown>>).find(
      (n) => n.id === dsRes!.nodeId,
    )!;
    expect(dsNode.kind).toBe("design-system");
    expect(dsNode.processRole).toBe("design-spec");
    expect(dsNode.designSystemId).toBe(dsRes!.nodeId);
    const cardSnap = dsNode.designSystemSnapshot as Record<string, unknown>;
    expect(cardSnap.displayFont).toBe("Playfair Display");
    expect(cardSnap.inlineParsed).toBeDefined();
    expect((cardSnap.previewTheme as Record<string, unknown>).primary).toBe("#C83E2B");

    // Inspecting upstream must classify owned process design-spec as designSpec (NOT external library DS)
    const inspected = await inspectTargetUpstreamProcessState({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "deck-ds-1",
    });
    expect(inspected.hasBoundLibraryDesignSystem).toBe(false);
    expect(inspected.designSpec?.nodeId).toBe(dsRes!.nodeId);
    expect(inspected.designSpec?.lockedByUser).toBe(false);

    // Editing text on the design-system process card locks it against AI overwrite
    const editedNodes = (snap.state.workbenchBasicNodes as Array<Record<string, unknown>>).map(
      (n) => (n.id === dsRes!.nodeId ? { ...n, text: `${String(n.text)}\n<!-- user edit -->` } : n),
    );
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: { workbenchBasicNodes: editedNodes as never },
      base: snap.state,
      expectedRevision: snap.revision,
    });
    const afterEdit = await inspectTargetUpstreamProcessState({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "deck-ds-1",
    });
    expect(afterEdit.designSpec?.lockedByUser).toBe(true);
    const blockedRes = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "deck-ds-1",
      slug: "intro-deck",
      milestone: {
        role: "design-spec",
        title: "当代编辑社论 · 视觉规范",
        markdown: "# AI overwrite attempt",
        plannedRoles: ["design-spec"],
      },
    });
    expect(blockedRes?.skippedLocked).toBe(true);
  });

  it("never jumps to remote global obstacles (y=5201) even when target card cannot shift", () => {
    const layout = computeUpstreamProcessLayout({
      state: {
        workbenchBasicNodes: [
          { id: "tall-web", kind: "page", x: 661, y: 80, width: 454, height: 1674 },
          { id: "pinned-ppt", kind: "presentation", x: 1211, y: 80, width: 640, height: 360 },
        ],
        workbenchImages: [{ id: "far-away-img", x: 10156, y: 5201, width: 320, height: 240 }],
        workbenchEdges: [{ id: "out-edge", source: "pinned-ppt", target: "downstream-card" }],
      } as unknown as LoomCanvasRecord,
      targetCardId: "pinned-ppt",
      roles: new Set(["moodboard", "design-spec", "blueprint"]),
    });

    expect(layout.targetShift).toBeUndefined();
    expect(layout.designSpec).toBeDefined();
    expect(layout.designSpec!.y).toBeLessThan(1600);
    expect(layout.moodboard!.groupBox.y).toBeLessThan(1600);
  });

  it("shifts webpage wired to a Top-Shelf Design System cleanly right at y=80 with 200px block gap & 96px column gap, and re-centers Top-Shelf DS above shifted webpage", async () => {
    const { store } = setupStore();
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          { id: "prev-web", kind: "page", x: 80, y: 80, width: 640, height: 1800 },
          {
            id: "ds-top",
            kind: "design-system",
            designSystemId: "ds-editorial",
            x: 810,
            y: -1040,
            width: 860,
            height: 980,
          },
          {
            id: "fresh-web",
            kind: "page",
            artifactFormat: "html",
            title: "新官网",
            x: 920,
            y: 80,
            width: 640,
            height: 400,
          },
        ],
        workbenchEdges: [{ id: "e-ds-top", source: "ds-top", target: "fresh-web" }],
      },
      base: {},
      expectedRevision: 0,
    });

    const mb = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-web",
      slug: "new-site",
      milestone: {
        role: "moodboard",
        title: "灵感参考",
        images: [
          { image: { name: "r1.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) } },
          { image: { name: "r2.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) } },
        ],
        plannedRoles: ["moodboard", "blueprint"],
      },
    });
    expect(mb?.skippedLocked).toBe(false);

    const bp = await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-web",
      slug: "new-site",
      milestone: {
        role: "blueprint",
        title: "结构蓝图",
        markdown: "# 结构蓝图\n\n## Hero",
        plannedRoles: ["moodboard", "blueprint"],
      },
    });
    expect(bp?.skippedLocked).toBe(false);

    const snap = await store.getCanvasState("space::chief", "default");
    const nodes = snap.state.workbenchBasicNodes as Array<Record<string, unknown>>;
    const groups = snap.state.workbenchOrganizationGroups as Array<Record<string, unknown>>;
    const webNode = nodes.find((n) => n.id === "fresh-web")!;
    const bpNode = nodes.find((n) => n.id === bp!.nodeId)!;
    const dsNode = nodes.find((n) => n.id === "ds-top")!;
    const mbGroup = groups.find((g) => g.id === mb!.nodeId)!;

    // Showcase block starts +200px right of prev-web (right edge 720 -> >= 920), top-aligned at y=80
    expect(mbGroup.y).toBe(80);
    expect(bpNode.y).toBe(80 + Number(mbGroup.height) + 48);
    expect(webNode.y).toBe(80);
    expect(Number(mbGroup.x)).toBeGreaterThanOrEqual(80 + 640 + 200);
    // Single-column flush alignment & 96px causal gap between process column and webpage
    expect(bpNode.x).toBe(mbGroup.x);
    expect(
      Number(webNode.x) -
        (Math.max(Number(mbGroup.width), Number(bpNode.width)) + Number(mbGroup.x)),
    ).toBe(96);
    // Top-Shelf Design System automatically re-centered above the shifted webpage
    expect(dsNode.x).toBe(
      Math.round((Number(webNode.x) + (Number(webNode.x) + 640)) / 2 - 860 / 2),
    );
    expect(Number(dsNode.y) + Number(dsNode.height)).toBe(-60);
  });

  it("computeMoodboardGroupGeometry preserves default 204x116 without dims and fits portrait dims proportionally", () => {
    const def = computeMoodboardGroupGeometry(0, 0, 2);
    expect(def.memberBoxes).toEqual([
      { x: 22, y: 46, width: 204, height: 116 },
      { x: 238, y: 46, width: 204, height: 116 },
    ]);
    expect(def.groupBox).toEqual({ x: 0, y: 0, width: 464, height: 184 });

    const portrait = computeMoodboardGroupGeometry(0, 0, 2, [
      { width: 896, height: 1200 },
      { width: 1600, height: 900 },
    ]);
    expect(portrait.memberBoxes[0]).toEqual({ x: 22, y: 46, width: 194, height: 260 });
    expect(portrait.memberBoxes[1]).toEqual({ x: 238, y: 46, width: 204, height: 115 });
    expect(portrait.groupBox).toEqual({ x: 0, y: 0, width: 464, height: 328 });
  });

  it("keeps a generating PPT card anchored with zero jumps across blueprint, moodboard, and design-spec when upstream width is reserved up front", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "loom-proc-no-jump-"));
    dirs.push(dir);
    const store = new LoomCanvasStore(() => dir);
    const { applyQueuedOp } = await import("@designpod/studio-engine/canvas-store");

    const seed = await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchImages: [
          {
            id: "existing-img",
            path: "outputs/images/dog.png",
            x: 489,
            y: 321,
            width: 360,
            height: 360,
          },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    const withGeneratingPpt = applyQueuedOp(seed.state, {
      type: "add-page",
      id: "fresh-ppt-anchored",
      format: "presentation",
      title: "GOLDEN HOUR",
      status: "generating",
      reserveLeftWidth: UPSTREAM_PROCESS_RESERVE_WIDTH,
    });
    expect(withGeneratingPpt).not.toBeNull();
    await store.patchCanvasState({
      agentId: "space::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: withGeneratingPpt!.workbenchBasicNodes as never,
      },
      base: seed.state,
      expectedRevision: seed.revision,
    });

    const initialSnap = await store.getCanvasState("space::chief", "default");
    const initialPpt = (
      initialSnap.state.workbenchBasicNodes as Array<Record<string, unknown>>
    ).find((n) => n.id === "fresh-ppt-anchored")!;
    const initialX = initialPpt.x;
    const initialY = initialPpt.y;

    await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-ppt-anchored",
      slug: "golden-hour",
      milestone: {
        role: "blueprint",
        title: "演示架构蓝图",
        markdown: "# 蓝图\n## P1",
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    const afterBp = await store.getCanvasState("space::chief", "default");
    const pptAfterBp = (afterBp.state.workbenchBasicNodes as Array<Record<string, unknown>>).find(
      (n) => n.id === "fresh-ppt-anchored",
    )!;
    expect(pptAfterBp.x).toBe(initialX);
    expect(pptAfterBp.y).toBe(initialY);

    await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-ppt-anchored",
      slug: "golden-hour",
      milestone: {
        role: "moodboard",
        title: "风格锚点",
        images: [
          { image: { name: "a1.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) } },
          { image: { name: "a2.png", mimeType: "image/png", data: new Uint8Array(SAMPLE_PNG) } },
        ],
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    const afterMb = await store.getCanvasState("space::chief", "default");
    const pptAfterMb = (afterMb.state.workbenchBasicNodes as Array<Record<string, unknown>>).find(
      (n) => n.id === "fresh-ppt-anchored",
    )!;
    expect(pptAfterMb.x).toBe(initialX);
    expect(pptAfterMb.y).toBe(initialY);

    await syncProcessMilestoneOnCanvas({
      canvasStore: store,
      agentKey: "space::chief",
      projectId: "default",
      targetCardId: "fresh-ppt-anchored",
      slug: "golden-hour",
      milestone: {
        role: "design-spec",
        title: "视觉规范",
        markdown: "# 视觉规范\n- `--bg: #F0EDE8`",
        plannedRoles: ["moodboard", "design-spec", "blueprint"],
      },
    });
    const afterDs = await store.getCanvasState("space::chief", "default");
    const pptAfterDs = (afterDs.state.workbenchBasicNodes as Array<Record<string, unknown>>).find(
      (n) => n.id === "fresh-ppt-anchored",
    )!;
    expect(pptAfterDs.x).toBe(initialX);
    expect(pptAfterDs.y).toBe(initialY);
  });
});
