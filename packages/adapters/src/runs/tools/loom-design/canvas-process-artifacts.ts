import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import {
  CREATION_ORIGIN_Y,
  computeDesignSystemShelfPlacement,
  FLOW_BRANCH_GAP_Y,
  FLOW_COLUMN_GAP_X,
  WIDESCREEN_BLOCK_GAP_X,
} from "@designpod/canvas-contracts/canvas-layout";
import type { DesignSystemAsset } from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { auditDesignSystemMarkdown, summarizeAsset } from "@designpod/studio-engine/design-system";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import { detectImageMimeType } from "../../../media/image-mime-type.js";

export type ProcessArtifactRole = "insight" | "moodboard" | "design-spec" | "blueprint";

export const VALID_PROCESS_ARTIFACT_ROLES: readonly ProcessArtifactRole[] = [
  "insight",
  "moodboard",
  "design-spec",
  "blueprint",
] as const;

/**
 * Universal 3-Question Design Director Test shared by Chat Agent, PPT Planner, and Webpage Planner
 * so the AI decides dynamically—rather than via hardcoded UI templates—which intermediate process
 * artifacts warrant surfacing onto the Loom Canvas.
 */
export const PROCESS_ARTIFACT_SURFACING_CHARTER = [
  "Process-Artifact Surfacing Rule (3-Question Design Director Test — decide `canvasMilestones` dynamically, NEVER hardcode):",
  "1. High-Rework Fork? Surface ONLY milestones that lock an expensive creative decision before building: `insight` (ONLY when distilling long >=900-char or multi-source raw material into core theses), `moodboard` (2–3 cohesive style anchor images when establishing visual direction from scratch without a bound Brand Design System), `design-spec` (a newly synthesized `:root` palette/typography/anti-template `DESIGN.md` when no Brand Design System card is already bound), and `blueprint` (multi-slide >=4-page deck outline or multi-section >=4-block webpage architecture). NEVER surface scratch logs, rejected candidates, or color-stripped geometry-only structure references.",
  "2. 5-Second Human Readability & Control? Every surfaced milestone must be clean Markdown or a compact 2–3 image group that a person can scan in 5 seconds and edit/rewire to steer regeneration.",
  "3. Complexity Match & Anti-Bloat Budget? Output `[]` (0 process cards) for trivial single-component/404/modal tweaks, atomic media, or local surgical edits. NEVER emit a role the user already connected upstream. Cap surfaced milestones at <= 3 per deliverable; zero filler essays.",
].join("\n");

export function isProcessArtifactRole(value: unknown): value is ProcessArtifactRole {
  return (
    value === "insight" || value === "moodboard" || value === "design-spec" || value === "blueprint"
  );
}

/** Sanitizes and caps AI-selected process milestones (preserving canonical causal order, max 3). */
export function sanitizeProcessMilestoneRoles(
  raw: unknown,
  options?: {
    readonly hasBoundLibraryDesignSystem?: boolean | undefined;
    readonly dismissedRoles?: readonly ProcessArtifactRole[] | undefined;
    readonly maxMilestones?: number | undefined;
  },
): ProcessArtifactRole[] {
  if (!Array.isArray(raw)) return [];
  const dismissed = new Set<ProcessArtifactRole>(options?.dismissedRoles ?? []);
  const requested = new Set<ProcessArtifactRole>();
  for (const item of raw) {
    if (isProcessArtifactRole(item)) {
      if (dismissed.has(item)) continue;
      if (
        options?.hasBoundLibraryDesignSystem &&
        (item === "moodboard" || item === "design-spec")
      ) {
        continue;
      }
      requested.add(item);
    }
  }
  const ordered: ProcessArtifactRole[] = [];
  for (const role of VALID_PROCESS_ARTIFACT_ROLES) {
    if (requested.has(role)) ordered.push(role);
  }
  const cap = options?.maxMilestones ?? 3;
  if (ordered.length <= cap) return ordered;
  // When all 4 were requested, keep the 3 highest-leverage ones (moodboard, design-spec, blueprint).
  return ordered.slice(ordered.length - cap);
}

/** Deterministic SHA-256 hex over normalized LF trimmed text or sorted pipe-joined paths. */
export function sha256ProcessFingerprint(input: string): string {
  const normalized = input.replace(/\r\n/g, "\n").trim();
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 32);
}

const APPENDED_ATTACHMENT_BLOCK_RE =
  /\n\n\[(?:Linked design spec DESIGN\.md|Upstream attachment|已连接的设计规范|上游附件)[^\]]*\][\s\S]*$/i;

/**
 * Strips the `[Upstream attachment: ...]` / `[Linked design spec DESIGN.md ...]` blocks appended
 * by `LoomCanvasStage.tsx` when submitting a card that has incoming canvas edges, so fresh prompt
 * edits remain crisp while structured upstream state is read directly from live canvas nodes.
 */
export function stripAppendedCanvasAttachmentBlocks(rawPrompt: string): {
  readonly cleanUserPrompt: string;
  readonly hadAppendedAttachments: boolean;
} {
  const match = APPENDED_ATTACHMENT_BLOCK_RE.exec(rawPrompt);
  if (!match) {
    return { cleanUserPrompt: rawPrompt.trim(), hadAppendedAttachments: false };
  }
  const stripped = rawPrompt.slice(0, match.index).trim();
  return {
    cleanUserPrompt: stripped || "基于已连接的上游蓝图与参考规范生成",
    hadAppendedAttachments: true,
  };
}

export interface UpstreamMarkdownMilestoneState {
  readonly nodeId: string;
  readonly role: "insight" | "design-spec" | "blueprint";
  readonly title: string;
  readonly markdown: string;
  readonly filePath?: string | undefined;
  readonly lockedByUser: boolean;
  readonly currentHash: string;
  readonly aiSyncedHash?: string | undefined;
}

export interface UpstreamMoodboardMilestoneState {
  readonly nodeId: string;
  readonly title: string;
  readonly memberIds: readonly string[];
  readonly imagePaths: readonly string[];
  readonly images: readonly AgentInputImage[];
  readonly lockedByUser: boolean;
  readonly currentHash: string;
  readonly aiSyncedHash?: string | undefined;
}

export interface TargetUpstreamProcessState {
  readonly targetCardId: string;
  readonly hasBoundLibraryDesignSystem: boolean;
  readonly boundLibraryDesignSystemId?: string | undefined;
  readonly dismissedRoles: readonly ProcessArtifactRole[];
  readonly insight?: UpstreamMarkdownMilestoneState | undefined;
  readonly moodboard?: UpstreamMoodboardMilestoneState | undefined;
  readonly designSpec?: UpstreamMarkdownMilestoneState | undefined;
  readonly blueprint?: UpstreamMarkdownMilestoneState | undefined;
  readonly hasAnyProcessNodes: boolean;
  readonly hasAnyUserModification: boolean;
}

function asRecordArray(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is Record<string, unknown> =>
      Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
  );
}

function finiteNum(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeRelPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

function isDataEdgeToTarget(edge: Record<string, unknown>, targetCardId: string): boolean {
  if (edge.target !== targetCardId || typeof edge.source !== "string" || !edge.source.trim()) {
    return false;
  }
  const id = typeof edge.id === "string" ? edge.id : "";
  if (id.startsWith("chain-") || id.startsWith("edge-basic-browser-")) return false;
  const data =
    edge.data && typeof edge.data === "object" && !Array.isArray(edge.data)
      ? (edge.data as Record<string, unknown>)
      : undefined;
  if (data?.paused === true || data?.generated === true || data?.skipSourceContext === true) {
    return false;
  }
  const kind = typeof data?.edgeKind === "string" ? data.edgeKind : "data";
  return kind === "data";
}

async function readNodeMarkdownText(
  canvasStore: LoomCanvasStore,
  agentKey: string,
  node: Record<string, unknown>,
): Promise<string> {
  const inlineText = typeof node.text === "string" ? node.text : "";
  if (inlineText.trim()) return inlineText;
  const relPath =
    typeof node.projectFilePath === "string" && node.projectFilePath.trim()
      ? node.projectFilePath.trim()
      : "";
  if (!relPath) return "";
  try {
    const fileRes = await canvasStore.readTextFile(agentKey, relPath);
    return fileRes.content || "";
  } catch {
    return "";
  }
}

async function loadWorkspaceImageForModel(
  canvasStore: LoomCanvasStore,
  agentKey: string,
  relPath: string,
  fallbackName: string,
): Promise<AgentInputImage | null> {
  try {
    const absPath = await canvasStore.resolveSafeFilePath(agentKey, relPath);
    if (!existsSync(absPath)) return null;
    const bytes = readFileSync(absPath);
    if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024) return null;
    const mime = detectImageMimeType(bytes) ?? "image/png";
    return {
      name: path.basename(relPath) || fallbackName,
      mimeType: mime,
      data: new Uint8Array(bytes),
    };
  } catch {
    return null;
  }
}

/**
 * Inspects live incoming `data` edges into `targetCardId` to detect both AI-managed process
 * nodes and user-wired/user-edited upstream nodes, enforcing the `aiSyncedHash` ownership lock.
 */
export async function inspectTargetUpstreamProcessState(input: {
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly projectId: string;
  readonly targetCardId: string;
}): Promise<TargetUpstreamProcessState> {
  const targetCardId = input.targetCardId.trim();
  const empty: TargetUpstreamProcessState = {
    targetCardId,
    hasBoundLibraryDesignSystem: false,
    dismissedRoles: [],
    hasAnyProcessNodes: false,
    hasAnyUserModification: false,
  };
  if (!targetCardId) return empty;

  let state: LoomCanvasRecord;
  try {
    const snap = await input.canvasStore.getCanvasState(
      input.agentKey,
      input.projectId.trim() || "default",
    );
    state = (snap.state ?? {}) as LoomCanvasRecord;
  } catch {
    return empty;
  }

  const basicNodes = asRecordArray(state.workbenchBasicNodes);
  const images = asRecordArray(state.workbenchImages);
  const orgGroups = asRecordArray(state.workbenchOrganizationGroups);
  const edges = asRecordArray(state.workbenchEdges);

  const targetNode = basicNodes.find((n) => n.id === targetCardId);
  const dismissedRoles: ProcessArtifactRole[] = Array.isArray(targetNode?.dismissedProcessRoles)
    ? [
        ...new Set(
          targetNode.dismissedProcessRoles.filter((r): r is ProcessArtifactRole =>
            isProcessArtifactRole(r),
          ),
        ),
      ]
    : [];

  const incomingSourceIds: string[] = [];
  for (const edge of edges) {
    if (isDataEdgeToTarget(edge, targetCardId)) {
      const src = (edge.source as string).trim();
      if (!incomingSourceIds.includes(src)) incomingSourceIds.push(src);
    }
  }

  let hasBoundLibraryDesignSystem = false;
  let boundLibraryDesignSystemId: string | undefined;
  let insight: UpstreamMarkdownMilestoneState | undefined;
  let moodboard: UpstreamMoodboardMilestoneState | undefined;
  let designSpec: UpstreamMarkdownMilestoneState | undefined;
  let blueprint: UpstreamMarkdownMilestoneState | undefined;

  const manualImageNodes: Array<Record<string, unknown>> = [];

  for (const sourceId of incomingSourceIds) {
    const basic = basicNodes.find((n) => n.id === sourceId);
    if (basic) {
      const isOwnedOrProcessDesignSpec =
        basic.kind === "design-system" && basic.processRole === "design-spec";
      if (basic.kind === "design-system" && !isOwnedOrProcessDesignSpec) {
        hasBoundLibraryDesignSystem = true;
        if (typeof basic.designSystemId === "string" && basic.designSystemId.trim()) {
          boundLibraryDesignSystemId = basic.designSystemId.trim();
        }
        continue;
      }
      if (basic.kind === "text" || isOwnedOrProcessDesignSpec) {
        const markdown = await readNodeMarkdownText(input.canvasStore, input.agentKey, basic);
        const currentHash = sha256ProcessFingerprint(markdown);
        const explicitRole = isProcessArtifactRole(basic.processRole)
          ? basic.processRole
          : undefined;
        const isOwnedProcessNode = basic.processForCardId === targetCardId && Boolean(explicitRole);
        const aiSyncedHash =
          typeof basic.aiSyncedHash === "string" && basic.aiSyncedHash.trim()
            ? basic.aiSyncedHash.trim()
            : undefined;
        const lockedByUser = isOwnedProcessNode
          ? Boolean(!aiSyncedHash || currentHash !== aiSyncedHash)
          : true;
        const filePath =
          typeof basic.projectFilePath === "string" && basic.projectFilePath.trim()
            ? basic.projectFilePath.trim()
            : undefined;
        const title =
          typeof basic.title === "string" && basic.title.trim() ? basic.title.trim() : "过程文档";

        let classifiedRole: "insight" | "design-spec" | "blueprint";
        if (
          explicitRole === "insight" ||
          explicitRole === "design-spec" ||
          explicitRole === "blueprint"
        ) {
          classifiedRole = explicitRole;
        } else if (
          (filePath && /-DESIGN\.md$/i.test(filePath)) ||
          /DESIGN\.md|视觉规范|设计规范/i.test(title)
        ) {
          classifiedRole = "design-spec";
        } else if (
          /核心洞察|insight/i.test(title) ||
          (filePath && /-insight\.md$/i.test(filePath))
        ) {
          classifiedRole = "insight";
        } else if (!blueprint) {
          classifiedRole = "blueprint";
        } else {
          classifiedRole = "insight";
        }

        const record: UpstreamMarkdownMilestoneState = {
          nodeId: sourceId,
          role: classifiedRole,
          title,
          markdown,
          ...(filePath ? { filePath } : {}),
          lockedByUser,
          currentHash,
          ...(aiSyncedHash ? { aiSyncedHash } : {}),
        };
        if (classifiedRole === "design-spec" && (!designSpec || isOwnedProcessNode)) {
          designSpec = record;
        } else if (classifiedRole === "blueprint" && (!blueprint || isOwnedProcessNode)) {
          blueprint = record;
        } else if (classifiedRole === "insight" && (!insight || isOwnedProcessNode)) {
          insight = record;
        }
        continue;
      }
    }

    const group = orgGroups.find((g) => g.id === sourceId);
    if (group) {
      const memberIds = Array.isArray(group.memberIds)
        ? group.memberIds.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
        : [];
      const memberImgs = memberIds
        .map((id) => images.find((img) => img.id === id))
        .filter((img): img is Record<string, unknown> => Boolean(img));
      const imagePaths = memberImgs
        .map((img) => (typeof img.path === "string" ? normalizeRelPath(img.path) : ""))
        .filter(Boolean);
      const sortedPaths = [...imagePaths].sort();
      const currentHash = sha256ProcessFingerprint(sortedPaths.join("|"));
      const isOwnedGroup =
        group.processForCardId === targetCardId && group.processRole === "moodboard";
      const aiSyncedHash =
        typeof group.aiSyncedHash === "string" && group.aiSyncedHash.trim()
          ? group.aiSyncedHash.trim()
          : undefined;
      const lockedByUser = isOwnedGroup
        ? Boolean(!aiSyncedHash || currentHash !== aiSyncedHash)
        : true;
      const loadedImgs = (
        await Promise.all(
          imagePaths
            .slice(0, 4)
            .map((rel, idx) =>
              loadWorkspaceImageForModel(
                input.canvasStore,
                input.agentKey,
                rel,
                `moodboard-ref-${idx + 1}.png`,
              ),
            ),
        )
      ).filter((it): it is AgentInputImage => Boolean(it));
      moodboard = {
        nodeId: sourceId,
        title:
          typeof group.name === "string" && group.name.trim() ? group.name.trim() : "风格参考组",
        memberIds,
        imagePaths,
        images: loadedImgs,
        lockedByUser,
        currentHash,
        ...(aiSyncedHash ? { aiSyncedHash } : {}),
      };
      continue;
    }

    const directImage = images.find((img) => img.id === sourceId);
    if (directImage) {
      manualImageNodes.push(directImage);
    }
  }

  if (!moodboard && manualImageNodes.length > 0) {
    const imagePaths = manualImageNodes
      .map((img) => (typeof img.path === "string" ? normalizeRelPath(img.path) : ""))
      .filter(Boolean);
    const loadedImgs = (
      await Promise.all(
        imagePaths
          .slice(0, 4)
          .map((rel, idx) =>
            loadWorkspaceImageForModel(
              input.canvasStore,
              input.agentKey,
              rel,
              `manual-ref-${idx + 1}.png`,
            ),
          ),
      )
    ).filter((it): it is AgentInputImage => Boolean(it));
    moodboard = {
      nodeId: String(manualImageNodes[0]?.id ?? "manual-images"),
      title: "用户参考图",
      memberIds: manualImageNodes.map((img) => String(img.id ?? "")).filter(Boolean),
      imagePaths,
      images: loadedImgs,
      lockedByUser: true,
      currentHash: sha256ProcessFingerprint([...imagePaths].sort().join("|")),
    };
  }

  const hasAnyProcessNodes = Boolean(insight || moodboard || designSpec || blueprint);
  const hasAnyUserModification = Boolean(
    insight?.lockedByUser ||
      moodboard?.lockedByUser ||
      designSpec?.lockedByUser ||
      blueprint?.lockedByUser,
  );

  return {
    targetCardId,
    hasBoundLibraryDesignSystem,
    ...(boundLibraryDesignSystemId ? { boundLibraryDesignSystemId } : {}),
    dismissedRoles,
    ...(insight ? { insight } : {}),
    ...(moodboard ? { moodboard } : {}),
    ...(designSpec ? { designSpec } : {}),
    ...(blueprint ? { blueprint } : {}),
    hasAnyProcessNodes,
    hasAnyUserModification,
  };
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const COL_GAP_X = FLOW_COLUMN_GAP_X;
const ROW_GAP_Y = FLOW_BRANCH_GAP_Y;
const MD_CARD_WIDTH = 460;
const DESIGN_SPEC_HEIGHT = 340;
const BLUEPRINT_HEIGHT = 380;
const INSIGHT_WIDTH = 448;
const INSIGHT_HEIGHT = 300;
const THUMB_WIDTH = 204;
const THUMB_HEIGHT = 116;
const THUMB_MAX_HEIGHT = 260;
const THUMB_GAP = 12;
const GROUP_PAD_X = 22;
const GROUP_PAD_TOP = 46;
const GROUP_PAD_BOTTOM = 22;
const MAX_MOODBOARD_GROUP_WIDTH = 2 * THUMB_WIDTH + THUMB_GAP + GROUP_PAD_X * 2;
/** Total horizontal span reserved left of a fresh generating PPT/webpage for col2 (moodboard) + col1 (design-spec/blueprint). */
export const UPSTREAM_PROCESS_RESERVE_WIDTH =
  MD_CARD_WIDTH + COL_GAP_X + MAX_MOODBOARD_GROUP_WIDTH + COL_GAP_X;

export interface MoodboardMemberDimension {
  readonly width: number;
  readonly height: number;
}

function fitMoodboardThumbBox(dim?: MoodboardMemberDimension): { width: number; height: number } {
  if (
    !dim ||
    !Number.isFinite(dim.width) ||
    dim.width <= 0 ||
    !Number.isFinite(dim.height) ||
    dim.height <= 0
  ) {
    return { width: THUMB_WIDTH, height: THUMB_HEIGHT };
  }
  const scale = Math.min(THUMB_WIDTH / dim.width, THUMB_MAX_HEIGHT / dim.height);
  return {
    width: Math.max(72, Math.round(dim.width * scale)),
    height: Math.max(72, Math.round(dim.height * scale)),
  };
}

export function computeMoodboardGroupGeometry(
  groupX: number,
  groupY: number,
  imageCount: number,
  memberDimensions?: readonly (MoodboardMemberDimension | undefined)[],
): {
  readonly groupBox: Box;
  readonly memberBoxes: readonly Box[];
} {
  const count = Math.max(1, Math.min(4, imageCount));
  const cols = count === 1 ? 1 : 2;
  const rows = Math.ceil(count / cols);
  const thumbSizes = Array.from({ length: count }, (_, idx) =>
    fitMoodboardThumbBox(memberDimensions?.[idx]),
  );
  const rowHeights: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    let maxH = THUMB_HEIGHT;
    const rowItems: number[] = [];
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col;
      if (idx < count) rowItems.push(thumbSizes[idx]!.height);
    }
    maxH = rowItems.length > 0 ? Math.max(...rowItems) : THUMB_HEIGHT;
    rowHeights.push(maxH);
  }
  const innerW = cols * THUMB_WIDTH + (cols - 1) * THUMB_GAP;
  const innerH = rowHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, rows - 1) * THUMB_GAP;
  const width = innerW + GROUP_PAD_X * 2;
  const height = innerH + GROUP_PAD_TOP + GROUP_PAD_BOTTOM;
  const memberBoxes: Box[] = [];
  let cursorY = Math.round(groupY + GROUP_PAD_TOP);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col;
      if (idx >= count) break;
      const size = thumbSizes[idx]!;
      memberBoxes.push({
        x: Math.round(groupX + GROUP_PAD_X + col * (THUMB_WIDTH + THUMB_GAP)),
        y: cursorY,
        width: size.width,
        height: size.height,
      });
    }
    cursorY += rowHeights[row]! + THUMB_GAP;
  }
  return {
    groupBox: { x: Math.round(groupX), y: Math.round(groupY), width, height },
    memberBoxes,
  };
}

function boxesOverlapXY(a: Box, b: Box, gapX = ROW_GAP_Y, gapY = ROW_GAP_Y): boolean {
  return !(
    a.x + a.width + gapX <= b.x ||
    b.x + b.width + gapX <= a.x ||
    a.y + a.height + gapY <= b.y ||
    b.y + b.height + gapY <= a.y
  );
}

function boxesOverlap(a: Box, b: Box, margin = ROW_GAP_Y): boolean {
  return boxesOverlapXY(a, b, margin, margin);
}

function isTopShelfDesignSystemRecord(node: Record<string, unknown>): boolean {
  return (
    node.kind === "design-system" &&
    node.processRole !== "design-spec" &&
    !node.processForCardId &&
    finiteNum(node.y, -1040) + finiteNum(node.height, 980) <= CREATION_ORIGIN_Y
  );
}

export interface UpstreamProcessLayoutPlan {
  readonly insight?: Box | undefined;
  readonly moodboard?: {
    readonly groupBox: Box;
    readonly memberBoxes: readonly Box[];
  };
  readonly designSpec?: Box | undefined;
  readonly blueprint?: Box | undefined;
  /**
   * When the target card sits right beside an existing cluster with no room on its left,
   * shifting `[upstream process columns + target card]` together rightward keeps the whole
   * workflow compact on one horizontal row instead of dropping process cards far below.
   */
  readonly targetShift?: { readonly x: number; readonly y: number } | undefined;
}

function collectPlanBoxes(plan: UpstreamProcessLayoutPlan): Box[] {
  return [
    ...(plan.insight ? [plan.insight] : []),
    ...(plan.moodboard ? [plan.moodboard.groupBox] : []),
    ...(plan.designSpec ? [plan.designSpec] : []),
    ...(plan.blueprint ? [plan.blueprint] : []),
  ];
}

const MAX_LOCAL_VERTICAL_DRIFT = 1400;

/**
 * Computes reverse left-of-target causal DAG positions so upstream process artifacts always sit
 * cleanly to the LEFT of `targetCardId` (left-to-right causal reading flow) without overlapping
 * existing unrelated cards on the canvas or ever jumping thousands of pixels away.
 */
export function computeUpstreamProcessLayout(input: {
  readonly state: LoomCanvasRecord;
  readonly targetCardId: string;
  readonly roles: ReadonlySet<ProcessArtifactRole>;
  readonly moodboardImageCount?: number | undefined;
  readonly moodboardImageDimensions?: readonly (MoodboardMemberDimension | undefined)[] | undefined;
  readonly allowTargetShift?: boolean | undefined;
}): UpstreamProcessLayoutPlan {
  const basicNodes = asRecordArray(input.state.workbenchBasicNodes);
  const images = asRecordArray(input.state.workbenchImages);
  const orgGroups = asRecordArray(input.state.workbenchOrganizationGroups);
  const edges = asRecordArray(input.state.workbenchEdges);

  const targetNode = basicNodes.find((n) => n.id === input.targetCardId);
  const targetBox: Box = {
    x: finiteNum(targetNode?.x, 760),
    y: finiteNum(targetNode?.y, 120),
    width: finiteNum(targetNode?.width, 534),
    height: finiteNum(targetNode?.height, 300),
  };

  // Include already-materialized process roles for this target so incremental stage arrivals
  // (Stage 1 blueprint -> Stage 2 moodboard -> Stage 2 design-spec) align coherently.
  const activeRoles = new Set<ProcessArtifactRole>(input.roles);
  const ownedGroupMemberIds = new Set<string>();
  const ownedProcessIds = new Set<string>();
  for (const n of basicNodes) {
    if (n.processForCardId === input.targetCardId && isProcessArtifactRole(n.processRole)) {
      activeRoles.add(n.processRole);
      if (typeof n.id === "string") ownedProcessIds.add(n.id);
    }
  }
  for (const g of orgGroups) {
    if (g.processForCardId === input.targetCardId && g.processRole === "moodboard") {
      activeRoles.add("moodboard");
      if (typeof g.id === "string") ownedProcessIds.add(g.id);
      if (Array.isArray(g.memberIds)) {
        for (const mid of g.memberIds) {
          if (typeof mid === "string") ownedGroupMemberIds.add(mid);
        }
      }
    }
  }

  const hasMoodboard = activeRoles.has("moodboard");
  const hasDesignSpec = activeRoles.has("design-spec");
  const hasBlueprint = activeRoles.has("blueprint");
  const hasInsight = activeRoles.has("insight");
  const hasCol2 = (hasMoodboard && hasDesignSpec) || (hasInsight && hasBlueprint);

  const moodboardCount = Math.max(
    1,
    Math.min(
      4,
      input.moodboardImageCount ??
        (ownedGroupMemberIds.size > 0 ? ownedGroupMemberIds.size : undefined) ??
        3,
    ),
  );
  const existingMemberDimensions: (MoodboardMemberDimension | undefined)[] =
    input.moodboardImageDimensions && input.moodboardImageDimensions.length > 0
      ? [...input.moodboardImageDimensions]
      : [...ownedGroupMemberIds].map((mid) => {
          const img = images.find((item) => item.id === mid);
          if (!img) return undefined;
          const w =
            typeof img.naturalWidth === "number" && img.naturalWidth > 0
              ? img.naturalWidth
              : typeof img.width === "number" && img.width > 0
                ? img.width
                : 0;
          const h =
            typeof img.naturalHeight === "number" && img.naturalHeight > 0
              ? img.naturalHeight
              : typeof img.height === "number" && img.height > 0
                ? img.height
                : 0;
          return w > 0 && h > 0 ? { width: w, height: h } : undefined;
        });
  const sampleMoodboard = computeMoodboardGroupGeometry(
    0,
    0,
    moodboardCount,
    existingMemberDimensions,
  ).groupBox;

  const col1Width =
    Math.max(
      hasDesignSpec || hasBlueprint ? MD_CARD_WIDTH : 0,
      hasMoodboard && !hasCol2 ? sampleMoodboard.width : 0,
      hasInsight && !hasCol2 ? INSIGHT_WIDTH : 0,
    ) || MD_CARD_WIDTH;
  const col1X = Math.round(targetBox.x - col1Width - COL_GAP_X);
  const col2Width =
    Math.max(
      hasCol2 && hasMoodboard ? sampleMoodboard.width : 0,
      hasCol2 && hasInsight ? INSIGHT_WIDTH : 0,
    ) || Math.max(sampleMoodboard.width, INSIGHT_WIDTH);
  const col2X = Math.round(col1X - col2Width - COL_GAP_X);

  const buildAtOffset = (dx: number, dy: number): UpstreamProcessLayoutPlan => {
    const baseY = Math.round(targetBox.y + dy);
    let designSpecBox: Box | undefined;
    let blueprintBox: Box | undefined;
    let moodboardPlan: { groupBox: Box; memberBoxes: readonly Box[] } | undefined;
    let insightBox: Box | undefined;

    let col1CursorY = baseY;
    if (hasDesignSpec) {
      designSpecBox = {
        x: col1X + dx,
        y: col1CursorY,
        width: MD_CARD_WIDTH,
        height: DESIGN_SPEC_HEIGHT,
      };
      col1CursorY += DESIGN_SPEC_HEIGHT + ROW_GAP_Y;
    } else if (hasMoodboard && !hasCol2) {
      moodboardPlan = computeMoodboardGroupGeometry(
        col1X + dx,
        col1CursorY,
        moodboardCount,
        existingMemberDimensions,
      );
      col1CursorY += moodboardPlan.groupBox.height + ROW_GAP_Y;
    }

    if (hasBlueprint) {
      blueprintBox = {
        x: col1X + dx,
        y: col1CursorY,
        width: MD_CARD_WIDTH,
        height: BLUEPRINT_HEIGHT,
      };
      col1CursorY += BLUEPRINT_HEIGHT + ROW_GAP_Y;
    } else if (hasInsight && !hasCol2) {
      insightBox = {
        x: col1X + dx,
        y: col1CursorY,
        width: INSIGHT_WIDTH,
        height: INSIGHT_HEIGHT,
      };
    }

    if (hasCol2) {
      if (hasMoodboard) {
        const gy = designSpecBox ? designSpecBox.y : baseY;
        moodboardPlan = computeMoodboardGroupGeometry(
          col2X + dx,
          gy,
          moodboardCount,
          existingMemberDimensions,
        );
      }
      if (hasInsight) {
        const minY = moodboardPlan
          ? moodboardPlan.groupBox.y + moodboardPlan.groupBox.height + ROW_GAP_Y
          : baseY;
        const preferredY = blueprintBox ? Math.max(minY, blueprintBox.y) : minY;
        insightBox = {
          x: col2X + dx,
          y: preferredY,
          width: INSIGHT_WIDTH,
          height: INSIGHT_HEIGHT,
        };
      }
    }

    return {
      ...(insightBox ? { insight: insightBox } : {}),
      ...(moodboardPlan ? { moodboard: moodboardPlan } : {}),
      ...(designSpecBox ? { designSpec: designSpecBox } : {}),
      ...(blueprintBox ? { blueprint: blueprintBox } : {}),
    };
  };

  // Collect obstacle boxes excluding targetCardId, its own process nodes, and Top Shelf Design Systems.
  const obstacles: Box[] = [];
  const horizontalBlockObstacles: Box[] = [];
  for (const n of basicNodes) {
    if (n.id === input.targetCardId || n.processForCardId === input.targetCardId) continue;
    const box: Box = {
      x: finiteNum(n.x, 80),
      y: finiteNum(n.y, 80),
      width: finiteNum(n.width, 460),
      height: finiteNum(n.height, 340),
    };
    obstacles.push(box);
    if (!isTopShelfDesignSystemRecord(n)) {
      horizontalBlockObstacles.push(box);
    }
  }
  for (const img of images) {
    const id = typeof img.id === "string" ? img.id : "";
    if (img.processForCardId === input.targetCardId || ownedGroupMemberIds.has(id)) continue;
    const box: Box = {
      x: finiteNum(img.x, 80),
      y: finiteNum(img.y, 80),
      width: finiteNum(img.width, 320),
      height: finiteNum(img.height, 240),
    };
    obstacles.push(box);
    horizontalBlockObstacles.push(box);
  }
  for (const g of orgGroups) {
    if (g.processForCardId === input.targetCardId) continue;
    const box: Box = {
      x: finiteNum(g.x, 80),
      y: finiteNum(g.y, 80),
      width: finiteNum(g.width, 420),
      height: finiteNum(g.height, 240),
    };
    obstacles.push(box);
    horizontalBlockObstacles.push(box);
  }

  // Edges from Top Shelf Design Systems are cross-zone vertical references — never horizontal blockers.
  const hasExternalWiredEdge = edges.some((e) => {
    const src = typeof e.source === "string" ? e.source : "";
    const dst = typeof e.target === "string" ? e.target : "";
    if (src === input.targetCardId) return true;
    if (dst === input.targetCardId && !ownedProcessIds.has(src)) {
      const srcNode = basicNodes.find((n) => n.id === src);
      if (srcNode && isTopShelfDesignSystemRecord(srcNode)) {
        return false;
      }
      return true;
    }
    return false;
  });

  let hasUserLockedOwnedProcess = false;
  for (const n of basicNodes) {
    if (n.processForCardId === input.targetCardId && isProcessArtifactRole(n.processRole)) {
      const aiHash = typeof n.aiSyncedHash === "string" ? n.aiSyncedHash.trim() : "";
      const txt = typeof n.text === "string" ? n.text : "";
      if (!aiHash || (txt.trim() && sha256ProcessFingerprint(txt) !== aiHash)) {
        hasUserLockedOwnedProcess = true;
      }
    }
  }
  for (const g of orgGroups) {
    if (g.processForCardId === input.targetCardId && g.processRole === "moodboard") {
      const aiHash = typeof g.aiSyncedHash === "string" ? g.aiSyncedHash.trim() : "";
      if (!aiHash) {
        hasUserLockedOwnedProcess = true;
      }
    }
  }

  const canShiftTarget =
    Boolean(targetNode) &&
    input.allowTargetShift !== false &&
    !hasExternalWiredEdge &&
    !hasUserLockedOwnedProcess;

  const collidesAt = (planBoxes: readonly Box[], currentTarget: Box): boolean =>
    planBoxes.some(
      (box) =>
        boxesOverlapXY(box, currentTarget, COL_GAP_X - 4, ROW_GAP_Y - 4) ||
        obstacles.some((obs) => boxesOverlap(box, obs, ROW_GAP_Y)),
    );

  // Step 1: Ideal left-of-target placement at (0, 0) with zero target movement.
  // Enforce the wide 200px block buffer only before the first process card is anchored so
  // subsequent milestones (e.g. moodboard / design-spec arriving after blueprint) never
  // re-jump an already-positioned cluster unless a real overlap occurs.
  const ideal = buildAtOffset(0, 0);
  const idealBoxes = collectPlanBoxes(ideal);
  const enforceInitialBlockClearance = canShiftTarget && ownedProcessIds.size === 0;
  const idealClearForBlock = enforceInitialBlockClearance
    ? !idealBoxes.some((box) =>
        horizontalBlockObstacles.some((obs) =>
          boxesOverlapXY(box, obs, WIDESCREEN_BLOCK_GAP_X - 1, ROW_GAP_Y),
        ),
      )
    : true;
  if (!collidesAt(idealBoxes, targetBox) && idealClearForBlock) {
    return ideal;
  }

  // Step 2 (runs BEFORE vertical scatter): Atomic horizontal `[upstream + target]` block shift
  // at dy = 0 maintaining full 200px WIDESCREEN_BLOCK_GAP_X separation from left neighbors.
  if (canShiftTarget) {
    let shiftX = 0;
    for (let step = 0; step < 48; step += 1) {
      const plan = buildAtOffset(shiftX, 0);
      const shiftedTarget: Box = {
        ...targetBox,
        x: Math.round(targetBox.x + shiftX),
      };
      const clusterBoxes = [...collectPlanBoxes(plan), shiftedTarget];
      let maxNeededShift = 0;
      for (const box of clusterBoxes) {
        for (const obs of horizontalBlockObstacles) {
          if (boxesOverlapXY(box, obs, WIDESCREEN_BLOCK_GAP_X - 1, ROW_GAP_Y)) {
            const needed = Math.round(obs.x + obs.width + WIDESCREEN_BLOCK_GAP_X - box.x);
            if (needed > maxNeededShift) maxNeededShift = needed;
          }
        }
      }
      if (maxNeededShift === 0) {
        return {
          ...plan,
          ...(shiftX !== 0 ? { targetShift: { x: shiftedTarget.x, y: shiftedTarget.y } } : {}),
        };
      }
      shiftX += Math.max(48, maxNeededShift);
    }
  }

  // Step 3: Compact vertical-only nudge when target is pinned/wired and cannot shift.
  const MAX_COMPACT_VERTICAL_NUDGE = 420;
  let clearBelowDy = 0;
  let clearAboveDy = 0;
  for (const box of idealBoxes) {
    for (const obs of obstacles) {
      if (boxesOverlap(box, obs, ROW_GAP_Y)) {
        clearBelowDy = Math.max(clearBelowDy, Math.round(obs.y + obs.height + ROW_GAP_Y - box.y));
        clearAboveDy = Math.max(clearAboveDy, Math.round(box.y + box.height + ROW_GAP_Y - obs.y));
      }
    }
  }
  const compactVerticalCandidates: number[] = [];
  if (clearBelowDy > 0 && clearBelowDy <= MAX_COMPACT_VERTICAL_NUDGE) {
    compactVerticalCandidates.push(clearBelowDy);
  }
  if (
    clearAboveDy > 0 &&
    clearAboveDy <= MAX_COMPACT_VERTICAL_NUDGE &&
    targetBox.y - clearAboveDy >= CREATION_ORIGIN_Y
  ) {
    compactVerticalCandidates.push(-clearAboveDy);
  }
  for (const dy of compactVerticalCandidates) {
    const plan = buildAtOffset(0, dy);
    if (!collidesAt(collectPlanBoxes(plan), targetBox)) {
      return plan;
    }
  }

  // Step 4: Target cannot shift (pinned/wired/unseeded) -> try remaining compact local offsets.
  const candidateOffsets: ReadonlyArray<readonly [number, number]> = [
    [-260, 0],
    [-540, 0],
    [0, 520],
    [-540, 260],
  ];

  for (const [dx, dy] of candidateOffsets) {
    const plan = buildAtOffset(dx, dy);
    if (!collidesAt(collectPlanBoxes(plan), targetBox)) {
      return plan;
    }
  }

  // Step 5: Iterative local blocker-stepping downward (strictly colliding obstacles only).
  let candDy = 0;
  for (let step = 0; step < 24; step += 1) {
    const plan = buildAtOffset(0, candDy);
    const planBoxes = collectPlanBoxes(plan);
    let maxBlockerBottom: number | null = null;
    for (const box of planBoxes) {
      if (boxesOverlap(box, targetBox, ROW_GAP_Y)) {
        const b = targetBox.y + targetBox.height + ROW_GAP_Y;
        maxBlockerBottom = maxBlockerBottom === null ? b : Math.max(maxBlockerBottom, b);
      }
      for (const obs of obstacles) {
        if (boxesOverlap(box, obs, ROW_GAP_Y)) {
          const b = obs.y + obs.height + ROW_GAP_Y;
          maxBlockerBottom = maxBlockerBottom === null ? b : Math.max(maxBlockerBottom, b);
        }
      }
    }
    if (maxBlockerBottom === null) {
      return plan;
    }
    const nextDy = Math.max(candDy + 48, Math.round(maxBlockerBottom - targetBox.y));
    if (nextDy > MAX_LOCAL_VERTICAL_DRIFT) break;
    candDy = nextDy;
  }

  // Step 6: Step leftward at dy = 0 past only the colliding obstacle instead of dropping miles below.
  let candDx = 0;
  for (let step = 0; step < 24; step += 1) {
    const plan = buildAtOffset(candDx, 0);
    const planBoxes = collectPlanBoxes(plan);
    let maxLeftShift = 0;
    for (const box of planBoxes) {
      if (boxesOverlap(box, targetBox, ROW_GAP_Y)) {
        maxLeftShift = Math.max(maxLeftShift, Math.round(box.x + box.width - targetBox.x + 48));
      }
      for (const obs of obstacles) {
        if (boxesOverlap(box, obs, ROW_GAP_Y)) {
          maxLeftShift = Math.max(maxLeftShift, Math.round(box.x + box.width - obs.x + 48));
        }
      }
    }
    if (maxLeftShift === 0) {
      return plan;
    }
    candDx -= Math.max(48, maxLeftShift);
  }

  return buildAtOffset(candDx, 0);
}

function reconcileShiftedProcessCluster(input: {
  readonly targetCardId: string;
  readonly layout: UpstreamProcessLayoutPlan;
  readonly basicNodes: ReadonlyArray<Record<string, unknown>>;
  readonly images: ReadonlyArray<Record<string, unknown>>;
  readonly orgGroups: ReadonlyArray<Record<string, unknown>>;
  readonly edges: ReadonlyArray<Record<string, unknown>>;
}): {
  readonly basicNodes: Array<Record<string, unknown>>;
  readonly images: Array<Record<string, unknown>>;
  readonly orgGroups: Array<Record<string, unknown>>;
} {
  let nextBasicNodes = input.basicNodes.map((n) => ({ ...n }));
  let nextImages = input.images.map((img) => ({ ...img }));
  const nextGroups = input.orgGroups.map((g) => ({ ...g }));

  if (!input.layout.targetShift) {
    return { basicNodes: nextBasicNodes, images: nextImages, orgGroups: nextGroups };
  }

  nextBasicNodes = nextBasicNodes.map((n) => {
    if (n.id === input.targetCardId) {
      return { ...n, x: input.layout.targetShift!.x, y: input.layout.targetShift!.y };
    }
    if (n.processForCardId === input.targetCardId && isProcessArtifactRole(n.processRole)) {
      const txt = typeof n.text === "string" ? n.text : "";
      const aiHash = typeof n.aiSyncedHash === "string" ? n.aiSyncedHash.trim() : "";
      const unlocked = Boolean(aiHash) && sha256ProcessFingerprint(txt) === aiHash;
      if (unlocked) {
        const box =
          n.processRole === "design-spec"
            ? input.layout.designSpec
            : n.processRole === "blueprint"
              ? input.layout.blueprint
              : n.processRole === "insight"
                ? input.layout.insight
                : undefined;
        if (box) {
          return { ...n, x: box.x, y: box.y };
        }
      }
    }
    return n;
  });

  if (input.layout.moodboard) {
    const mbPlan = input.layout.moodboard;
    for (let gi = 0; gi < nextGroups.length; gi += 1) {
      const g = nextGroups[gi]!;
      if (g.processForCardId !== input.targetCardId || g.processRole !== "moodboard") continue;
      const aiHash = typeof g.aiSyncedHash === "string" ? g.aiSyncedHash.trim() : "";
      if (!aiHash) continue;
      const memberIds = Array.isArray(g.memberIds)
        ? g.memberIds.filter((m): m is string => typeof m === "string")
        : [];
      const geo = computeMoodboardGroupGeometry(
        mbPlan.groupBox.x,
        mbPlan.groupBox.y,
        memberIds.length || mbPlan.memberBoxes.length || 3,
      );
      nextGroups[gi] = {
        ...g,
        x: geo.groupBox.x,
        y: geo.groupBox.y,
        width: geo.groupBox.width,
        height: geo.groupBox.height,
      };
      nextImages = nextImages.map((img) => {
        const idx = typeof img.id === "string" ? memberIds.indexOf(img.id) : -1;
        if (idx < 0 || !geo.memberBoxes[idx]) return img;
        const box = geo.memberBoxes[idx]!;
        return { ...img, x: box.x, y: box.y, width: box.width, height: box.height };
      });
    }
  }

  // Re-center linked Top Shelf Design Systems over their moved target cards.
  const linkedDsIds = new Set<string>();
  for (const edge of input.edges) {
    if (edge.target === input.targetCardId && typeof edge.source === "string") {
      const srcNode = nextBasicNodes.find((n) => n.id === edge.source);
      if (srcNode && isTopShelfDesignSystemRecord(srcNode)) {
        linkedDsIds.add(edge.source);
      }
    }
  }

  for (const dsId of linkedDsIds) {
    const dsIndex = nextBasicNodes.findIndex((n) => n.id === dsId);
    if (dsIndex < 0) continue;
    const dsNode = nextBasicNodes[dsIndex]!;
    const targetNodeIds = input.edges
      .filter((e) => e.source === dsId && typeof e.target === "string")
      .map((e) => String(e.target));
    const shelfPos = computeDesignSystemShelfPlacement(
      {
        basicNodes: nextBasicNodes.filter((n) => n.id !== dsId) as never,
        images: nextImages as never,
        organizationGroups: nextGroups as never,
      },
      {
        width: finiteNum(dsNode.width, 860),
        height: finiteNum(dsNode.height, 980),
      },
      { targetNodeIds },
    );
    nextBasicNodes[dsIndex] = { ...dsNode, x: shelfPos.x, y: shelfPos.y };
  }

  return { basicNodes: nextBasicNodes, images: nextImages, orgGroups: nextGroups };
}

export type ProcessMilestonePayload =
  | {
      readonly role: "insight" | "design-spec" | "blueprint";
      readonly title: string;
      readonly markdown: string;
      readonly derivedFromNodeId?: string | undefined;
      readonly plannedRoles?: readonly ProcessArtifactRole[] | undefined;
    }
  | {
      readonly role: "moodboard";
      readonly title: string;
      readonly images: ReadonlyArray<{
        readonly image: AgentInputImage;
        readonly label?: string | undefined;
      }>;
      readonly plannedRoles?: readonly ProcessArtifactRole[] | undefined;
    };

export interface SyncProcessMilestoneResult {
  readonly nodeId: string;
  readonly revision: number;
  readonly skippedLocked: boolean;
  readonly filePath?: string | undefined;
}

function shortCardToken(targetCardId: string): string {
  return createHash("sha256").update(targetCardId, "utf8").digest("hex").slice(0, 10);
}

function sanitizeSlug(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || "artifact";
}

function extForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  return "png";
}

function buildProcessDesignSpecSnapshot(
  nodeId: string,
  title: string,
  markdown: string,
): Record<string, unknown> | undefined {
  try {
    const { parsed, audit } = auditDesignSystemMarkdown(markdown);
    const now = new Date().toISOString();
    const polarityRaw = parsed.frontmatter.polarity;
    const isDarkPolarity =
      polarityRaw === "dark" ||
      /dark|obsidian|blueprint|暗黑|深色/i.test(
        `${String(parsed.materials.archetype || "")} ${title}`,
      );
    const syntheticAsset: DesignSystemAsset = {
      id: nodeId,
      name: String(parsed.frontmatter.name || title || "视觉规范"),
      description: String(parsed.frontmatter.description || parsed.overview || `${title} 视觉规范`),
      source: "loom-deck-synthesis",
      modality: "web",
      density: "comfortable",
      confidence: 0.92,
      tags: isDarkPolarity ? ["演示规范", "暗黑风格"] : ["演示规范", "浅色风格"],
      isPreset: false,
      currentVersionId: "v1",
      versionCount: 1,
      markdown,
      tokensCss: "",
      parsed,
      audit,
      versions: [],
      createdAt: now,
      updatedAt: now,
    };
    const summary = summarizeAsset(syntheticAsset);
    return {
      ...summary,
      inlineParsed: parsed,
    } as unknown as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * Atomically materializes or updates a process milestone (`insight`, `moodboard`, `design-spec`,
 * or `blueprint`) on the canvas to the left of `targetCardId`, wires `provenance` + `data` edges,
 * and never overwrites a node that the user manually edited (`lockedByUser`).
 */
export async function syncProcessMilestoneOnCanvas(input: {
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly projectId: string;
  readonly targetCardId: string;
  readonly slug: string;
  readonly milestone: ProcessMilestonePayload;
}): Promise<SyncProcessMilestoneResult | null> {
  const targetCardId = input.targetCardId.trim();
  if (!targetCardId) return null;
  const projectId = input.projectId.trim() || "default";
  const token = shortCardToken(targetCardId);
  const slug = sanitizeSlug(input.slug || token);
  const { milestone } = input;

  if (milestone.role !== "moodboard" && !milestone.markdown.trim()) {
    return null;
  }
  if (milestone.role === "moodboard" && milestone.images.length === 0) {
    return null;
  }

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const snap = await input.canvasStore.getCanvasState(input.agentKey, projectId);
      const state = (snap.state ?? {}) as LoomCanvasRecord;
      const basicNodes = asRecordArray(state.workbenchBasicNodes);
      const images = asRecordArray(state.workbenchImages);
      const orgGroups = asRecordArray(state.workbenchOrganizationGroups);
      const edges = asRecordArray(state.workbenchEdges);

      const plannedRoles = new Set<ProcessArtifactRole>(milestone.plannedRoles ?? [milestone.role]);
      plannedRoles.add(milestone.role);

      if (milestone.role !== "moodboard") {
        const isDesignSpec = milestone.role === "design-spec";
        const existingNode = basicNodes.find(
          (n) =>
            (n.kind === "text" || (isDesignSpec && n.kind === "design-system")) &&
            n.processForCardId === targetCardId &&
            n.processRole === milestone.role,
        );
        if (existingNode) {
          const existingText = typeof existingNode.text === "string" ? existingNode.text : "";
          const existingHash = sha256ProcessFingerprint(existingText);
          const aiHash =
            typeof existingNode.aiSyncedHash === "string" ? existingNode.aiSyncedHash.trim() : "";
          if (!aiHash || existingHash !== aiHash) {
            return {
              nodeId: String(existingNode.id),
              revision: snap.revision,
              skippedLocked: true,
              ...(typeof existingNode.projectFilePath === "string"
                ? { filePath: existingNode.projectFilePath }
                : {}),
            };
          }
        }

        const filePath =
          milestone.role === "design-spec"
            ? `outputs/specs/${slug}-DESIGN.md`
            : milestone.role === "blueprint"
              ? `outputs/specs/${slug}-blueprint.md`
              : `outputs/specs/${slug}-insight.md`;
        const cleanMd = `${milestone.markdown.trim()}\n`;
        await input.canvasStore.writeFile({
          agentId: input.agentKey,
          path: filePath,
          text: cleanMd,
        });

        const layout = computeUpstreamProcessLayout({
          state,
          targetCardId,
          roles: plannedRoles,
        });
        const plannedBox =
          milestone.role === "design-spec"
            ? layout.designSpec
            : milestone.role === "blueprint"
              ? layout.blueprint
              : layout.insight;
        const nodeId =
          (typeof existingNode?.id === "string" && existingNode.id.trim()) ||
          `proc-${milestone.role}-${token}`;
        const nextHash = sha256ProcessFingerprint(cleanMd);

        const designSpecSnapshot = isDesignSpec
          ? buildProcessDesignSpecSnapshot(nodeId, milestone.title.trim(), cleanMd)
          : undefined;

        const nextNode: Record<string, unknown> = {
          ...(existingNode ?? {}),
          id: nodeId,
          kind: isDesignSpec ? "design-system" : "text",
          ...(isDesignSpec
            ? {
                designSystemId: nodeId,
                ...(designSpecSnapshot ? { designSystemSnapshot: designSpecSnapshot } : {}),
              }
            : {}),
          chatSyncZone: "creation",
          title: milestone.title.trim(),
          text: cleanMd,
          projectFilePath: filePath,
          sourceMime: "text/markdown",
          processRole: milestone.role,
          processForCardId: targetCardId,
          aiSyncedHash: nextHash,
          x: layout.targetShift
            ? (plannedBox?.x ?? finiteNum(existingNode?.x, 180))
            : finiteNum(existingNode?.x, plannedBox?.x ?? 180),
          y: layout.targetShift
            ? (plannedBox?.y ?? finiteNum(existingNode?.y, 120))
            : finiteNum(existingNode?.y, plannedBox?.y ?? 120),
          width: finiteNum(existingNode?.width, plannedBox?.width ?? MD_CARD_WIDTH),
          height: finiteNum(
            existingNode?.height,
            plannedBox?.height ??
              (milestone.role === "design-spec" ? DESIGN_SPEC_HEIGHT : BLUEPRINT_HEIGHT),
          ),
        };

        const nextEdges = [...edges];
        if (!nextEdges.some((e) => e.source === nodeId && e.target === targetCardId)) {
          nextEdges.push({
            id: `edge-proc-${milestone.role}-${token}`,
            source: nodeId,
            target: targetCardId,
            data: { edgeKind: "data" },
          });
        }
        if (
          milestone.derivedFromNodeId &&
          milestone.derivedFromNodeId !== nodeId &&
          !nextEdges.some((e) => e.source === milestone.derivedFromNodeId && e.target === nodeId)
        ) {
          nextEdges.push({
            id: `edge-prov-${milestone.role}-${token}`,
            source: milestone.derivedFromNodeId,
            target: nodeId,
            data: { edgeKind: "provenance", skipSourceContext: true },
          });
        }

        const reconciled = reconcileShiftedProcessCluster({
          targetCardId,
          layout,
          basicNodes,
          images,
          orgGroups,
          edges: nextEdges,
        });
        const nextBasicNodes = [...reconciled.basicNodes.filter((n) => n.id !== nodeId), nextNode];

        const patched = await input.canvasStore.patchCanvasState({
          agentId: input.agentKey,
          projectId,
          changes: {
            workbenchBasicNodes: nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
            ...(layout.targetShift && reconciled.images !== images
              ? { workbenchImages: reconciled.images as LoomCanvasRecord["workbenchImages"] }
              : {}),
            ...(layout.targetShift && reconciled.orgGroups !== orgGroups
              ? {
                  workbenchOrganizationGroups:
                    reconciled.orgGroups as LoomCanvasRecord["workbenchOrganizationGroups"],
                }
              : {}),
            workbenchEdges: nextEdges as LoomCanvasRecord["workbenchEdges"],
          },
          base: state,
          expectedRevision: snap.revision,
        });

        return {
          nodeId,
          revision: patched.revision,
          skippedLocked: false,
          filePath,
        };
      }

      // Moodboard image group branch
      const existingGroup = orgGroups.find(
        (g) => g.processForCardId === targetCardId && g.processRole === "moodboard",
      );
      if (existingGroup) {
        const existingMemberIds = Array.isArray(existingGroup.memberIds)
          ? existingGroup.memberIds.filter((m): m is string => typeof m === "string")
          : [];
        const existingPaths = existingMemberIds
          .map((mid) => images.find((img) => img.id === mid))
          .map((img) => (typeof img?.path === "string" ? normalizeRelPath(img.path) : ""))
          .filter(Boolean)
          .sort();
        const existingHash = sha256ProcessFingerprint(existingPaths.join("|"));
        const aiHash =
          typeof existingGroup.aiSyncedHash === "string" ? existingGroup.aiSyncedHash.trim() : "";
        if (!aiHash || existingHash !== aiHash) {
          return {
            nodeId: String(existingGroup.id),
            revision: snap.revision,
            skippedLocked: true,
          };
        }
      }

      const cappedImages = milestone.images.slice(0, 3);
      const probedDimensions = cappedImages.map((entry) => {
        const measured = imageSizeOfBytes(Buffer.from(entry.image.data));
        return measured ? { width: measured.width, height: measured.height } : undefined;
      });
      const layout = computeUpstreamProcessLayout({
        state,
        targetCardId,
        roles: plannedRoles,
        moodboardImageCount: cappedImages.length,
        moodboardImageDimensions: probedDimensions,
      });
      const baseGroupX = layout.targetShift
        ? (layout.moodboard?.groupBox.x ?? finiteNum(existingGroup?.x, 80))
        : finiteNum(existingGroup?.x, layout.moodboard?.groupBox.x ?? 80);
      const baseGroupY = layout.targetShift
        ? (layout.moodboard?.groupBox.y ?? finiteNum(existingGroup?.y, 120))
        : finiteNum(existingGroup?.y, layout.moodboard?.groupBox.y ?? 120);
      const geo = computeMoodboardGroupGeometry(
        baseGroupX,
        baseGroupY,
        cappedImages.length,
        probedDimensions,
      );

      const writtenPaths: string[] = [];
      const memberIds: string[] = [];
      const nextMemberImageNodes: Array<Record<string, unknown>> = [];

      for (let idx = 0; idx < cappedImages.length; idx += 1) {
        const entry = cappedImages[idx]!;
        const ext = extForMime(entry.image.mimeType);
        const relPath = `inputs/references/anchors/${slug}-anchor-${idx + 1}.${ext}`;
        await input.canvasStore.writeFile({
          agentId: input.agentKey,
          path: relPath,
          base64: Buffer.from(entry.image.data).toString("base64"),
        });
        const imgId = `proc-anchor-${token}-${idx + 1}`;
        const box = geo.memberBoxes[idx]!;
        const dims = probedDimensions[idx];
        const label = entry.label?.trim() || `风格锚点 ${idx + 1}`;
        writtenPaths.push(normalizeRelPath(relPath));
        memberIds.push(imgId);
        nextMemberImageNodes.push({
          id: imgId,
          path: relPath,
          name: label,
          title: label,
          prompt: "",
          status: "ready",
          chatSyncZone: "creation",
          processForCardId: targetCardId,
          ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
        });
      }

      const groupId =
        (typeof existingGroup?.id === "string" && existingGroup.id.trim()) ||
        `proc-moodboard-${token}`;
      const nextGroupHash = sha256ProcessFingerprint([...writtenPaths].sort().join("|"));
      const nextGroupNode: Record<string, unknown> = {
        ...(existingGroup ?? {}),
        id: groupId,
        name: milestone.title.trim(),
        memberIds,
        x: geo.groupBox.x,
        y: geo.groupBox.y,
        width: geo.groupBox.width,
        height: geo.groupBox.height,
        chatSyncZone: "creation",
        processRole: "moodboard",
        processForCardId: targetCardId,
        aiSyncedHash: nextGroupHash,
      };

      const nextEdges = [...edges];
      if (!nextEdges.some((e) => e.source === groupId && e.target === targetCardId)) {
        nextEdges.push({
          id: `edge-proc-moodboard-${token}`,
          source: groupId,
          target: targetCardId,
          data: { edgeKind: "data" },
        });
      }

      const reconciled = reconcileShiftedProcessCluster({
        targetCardId,
        layout,
        basicNodes,
        images,
        orgGroups,
        edges: nextEdges,
      });

      const nextImages = [
        ...reconciled.images.filter(
          (img) =>
            !(
              img.processForCardId === targetCardId &&
              typeof img.id === "string" &&
              img.id.startsWith(`proc-anchor-${token}-`)
            ),
        ),
        ...nextMemberImageNodes,
      ];
      const nextGroups = [...reconciled.orgGroups.filter((g) => g.id !== groupId), nextGroupNode];

      const patched = await input.canvasStore.patchCanvasState({
        agentId: input.agentKey,
        projectId,
        changes: {
          ...(layout.targetShift
            ? {
                workbenchBasicNodes:
                  reconciled.basicNodes as LoomCanvasRecord["workbenchBasicNodes"],
              }
            : {}),
          workbenchImages: nextImages as LoomCanvasRecord["workbenchImages"],
          workbenchOrganizationGroups:
            nextGroups as LoomCanvasRecord["workbenchOrganizationGroups"],
          workbenchEdges: nextEdges as LoomCanvasRecord["workbenchEdges"],
        },
        base: state,
        expectedRevision: snap.revision,
      });

      return {
        nodeId: groupId,
        revision: patched.revision,
        skippedLocked: false,
      };
    } catch (error) {
      const isConflict =
        error instanceof Error && /conflict|revision|mismatch/i.test(error.message);
      if (!isConflict || attempt === 3) {
        return null;
      }
    }
  }
  return null;
}

/**
 * Computes the exact same `linkedAttachmentsFingerprint` string used by `BasicCanvasNode.tsx`
 * (`JSON.stringify(validAttachments.map(item => [normalizedPath, item.content ?? ""]))`) over
 * live incoming `data` edges to `targetCardId`, and stamps `lastGeneratedInputsHash` onto
 * `targetCardId` so the canvas starts clean and lights up "上游已更新" immediately upon any
 * subsequent user edit to an upstream card or image group.
 */
export async function stampTargetLastGeneratedInputsHash(input: {
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly projectId: string;
  readonly targetCardId: string;
}): Promise<{
  readonly revision: number;
  readonly hash: string;
  readonly mutated: boolean;
} | null> {
  const targetCardId = input.targetCardId.trim();
  if (!targetCardId) return null;
  const projectId = input.projectId.trim() || "default";

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const snap = await input.canvasStore.getCanvasState(input.agentKey, projectId);
      const state = (snap.state ?? {}) as LoomCanvasRecord;
      const basicNodes = asRecordArray(state.workbenchBasicNodes);
      const images = asRecordArray(state.workbenchImages);
      const orgGroups = asRecordArray(state.workbenchOrganizationGroups);
      const edges = asRecordArray(state.workbenchEdges);

      const targetExists = basicNodes.some((n) => n.id === targetCardId);
      if (!targetExists) return null;

      const deduped = new Map<string, readonly [string, string]>();

      const appendSourceAttachments = (sourceId: string): void => {
        const group = orgGroups.find((g) => g.id === sourceId);
        if (group) {
          const mids = Array.isArray(group.memberIds)
            ? group.memberIds.filter((m): m is string => typeof m === "string")
            : [];
          const seenGroupPaths = new Set<string>();
          for (const mid of mids) {
            const img = images.find((it) => it.id === mid);
            const rawPath = typeof img?.path === "string" ? normalizeRelPath(img.path) : "";
            if (!rawPath || seenGroupPaths.has(rawPath)) continue;
            seenGroupPaths.add(rawPath);
            const key = `path:${rawPath}`;
            if (!deduped.has(key)) deduped.set(key, [rawPath, ""]);
          }
          return;
        }

        const basic = basicNodes.find((n) => n.id === sourceId);
        if (basic) {
          const kind = typeof basic.kind === "string" ? basic.kind : "";
          const rawFile =
            typeof basic.projectFilePath === "string" && basic.projectFilePath.trim()
              ? basic.projectFilePath.trim()
              : typeof (basic.generation as Record<string, unknown> | undefined)?.previewPath ===
                  "string"
                ? String((basic.generation as Record<string, unknown>).previewPath)
                : kind === "text"
                  ? `inputs/notes/canvas-${sourceId}.md`
                  : kind === "design-system"
                    ? `inputs/design-systems/${String(basic.designSystemId || sourceId)}-DESIGN.md`
                    : "";
          const normalized = normalizeRelPath(rawFile);
          if (!normalized) return;
          const inlineContent =
            kind === "text" || kind === "design-system"
              ? typeof basic.text === "string"
                ? basic.text
                : ""
              : "";
          const key = `path:${normalized}`;
          if (!deduped.has(key)) {
            deduped.set(key, [normalized, inlineContent]);
          }
          return;
        }

        const matchingImages = images.filter(
          (img) => img.id === sourceId || img.groupId === sourceId,
        );
        for (const img of matchingImages) {
          const rawPath = typeof img.path === "string" ? normalizeRelPath(img.path) : "";
          if (!rawPath) continue;
          const key = `path:${rawPath}`;
          if (!deduped.has(key)) deduped.set(key, [rawPath, ""]);
        }
      };

      for (const edge of edges) {
        if (isDataEdgeToTarget(edge, targetCardId)) {
          appendSourceAttachments((edge.source as string).trim());
        }
      }

      const entries = [...deduped.values()];
      const hash = entries.length > 0 ? JSON.stringify(entries) : "";
      let mutated = false;
      const nextBasicNodes = basicNodes.map((n) => {
        if (n.id !== targetCardId) return n;
        if ((n.lastGeneratedInputsHash ?? "") === hash) return n;
        mutated = true;
        return {
          ...n,
          ...(hash ? { lastGeneratedInputsHash: hash } : { lastGeneratedInputsHash: undefined }),
        };
      });

      if (!mutated) {
        return { revision: snap.revision, hash, mutated: false };
      }

      const patched = await input.canvasStore.patchCanvasState({
        agentId: input.agentKey,
        projectId,
        changes: {
          workbenchBasicNodes: nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
        },
        base: state,
        expectedRevision: snap.revision,
      });
      return { revision: patched.revision, hash, mutated: true };
    } catch (error) {
      const isConflict =
        error instanceof Error && /conflict|revision|mismatch/i.test(error.message);
      if (!isConflict || attempt === 2) {
        return null;
      }
    }
  }
  return null;
}
