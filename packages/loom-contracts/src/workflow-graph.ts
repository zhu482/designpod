export const DESIGNPOD_WORKFLOW_NODE_KINDS = [
  "trigger",
  "asset",
  "llm",
  "media",
  "condition",
  "approval",
  "artifact",
  "notify",
  "browser",
  "tool",
  "canvas_op",
  "subworkflow",
  "note",
] as const;

export type LoomWorkflowNodeKind = (typeof DESIGNPOD_WORKFLOW_NODE_KINDS)[number];

export type LoomWorkflowBranch = "yes" | "no" | "default" | (string & {});

export type LoomWorkflowRunStatus = "running" | "waiting" | "succeeded" | "failed" | "cancelled";

export type LoomWorkflowStepStatus =
  | "pending"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "skipped"
  | "cancelled";

export interface LoomWorkflowApprovalQuestion {
  readonly id: string;
  readonly title: string;
  readonly type?: "single" | "multiple" | "text" | undefined;
  readonly options: readonly string[];
  readonly selected?: string | undefined;
  readonly allowCustom?: boolean | undefined;
  readonly allowOther?: boolean | undefined;
}

export interface NormalizeApprovalQuestionsOptions {
  readonly defaultAllowOther?: boolean | undefined;
  readonly defaultType?: "single" | "multiple" | "text" | undefined;
  readonly maxQuestions?: number | undefined;
  readonly maxOptions?: number | undefined;
}

/**
 * Strips blank titles/options and drops empty placeholder questions so neither the workflow
 * runner nor downstream chat/remote approval surfaces ever emit or render blank A/B/C rows.
 */
export function normalizeWorkflowApprovalQuestions(
  raw: unknown,
  opts?: NormalizeApprovalQuestionsOptions,
): LoomWorkflowApprovalQuestion[] {
  if (!Array.isArray(raw)) return [];
  const defaultType = opts?.defaultType ?? "single";
  const maxQuestions = opts?.maxQuestions ?? 12;
  const maxOptions = opts?.maxOptions ?? 24;
  const out: LoomWorkflowApprovalQuestion[] = [];

  for (let idx = 0; idx < raw.length && out.length < maxQuestions; idx++) {
    const item = raw[idx];
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) continue;

    const rawType =
      record.type === "multiple" || record.type === "text" || record.type === "single"
        ? record.type
        : defaultType;
    const rawOptions = Array.isArray(record.options) ? record.options : [];
    const options: string[] = [];
    const seen = new Set<string>();
    for (const candidate of rawOptions) {
      if (typeof candidate !== "string") continue;
      const trimmed = candidate.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      options.push(trimmed);
      if (options.length >= maxOptions) break;
    }

    if (rawType !== "text" && options.length === 0) continue;

    const id =
      typeof record.id === "string" && record.id.trim() ? record.id.trim() : `q-${out.length + 1}`;
    const selected =
      typeof record.selected === "string" && record.selected.trim()
        ? record.selected.trim()
        : undefined;
    const resolvedAllowOther =
      typeof record.allowOther === "boolean" ? record.allowOther : opts?.defaultAllowOther;

    out.push({
      id,
      title,
      type: rawType,
      options: rawType === "text" ? [] : options,
      ...(selected ? { selected } : {}),
      ...(typeof record.allowCustom === "boolean" ? { allowCustom: record.allowCustom } : {}),
      ...(resolvedAllowOther !== undefined ? { allowOther: resolvedAllowOther } : {}),
    });
  }

  return out;
}

export interface LoomWorkflowNode {
  readonly id: string;
  readonly kind: LoomWorkflowNodeKind;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly position: { readonly x: number; readonly y: number };
  readonly config: Record<string, unknown>;
}

export interface LoomWorkflowEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly branch?: LoomWorkflowBranch | undefined;
  readonly label?: string | undefined;
}

export interface LoomWorkflowDefinition {
  readonly id: string;
  readonly presetId?: string | undefined;
  readonly revision?: number | undefined;
  readonly name: string;
  readonly description: string;
  readonly icon?: string | undefined;
  readonly nodes: readonly LoomWorkflowNode[];
  readonly edges: readonly LoomWorkflowEdge[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type LoomWorkflowArtifactCountMode = "single" | "fixed" | "auto";

export type LoomWorkflowReferenceStrategy =
  | "auto"
  | "library_first"
  | "library_only"
  | "inspiration_only"
  | "off";

export interface LoomWorkflowArtifactBatchConfig {
  readonly countMode: LoomWorkflowArtifactCountMode;
  readonly count: number;
  readonly maxCount: number;
}

export interface LoomWorkflowArtifactOutputItem {
  readonly title: string;
  readonly kind: string;
  readonly placement?: string | undefined;
  readonly caption?: string | undefined;
  readonly outputPath?: string | undefined;
  readonly outputImageUrl?: string | undefined;
  readonly outputCanvasCardId?: string | undefined;
  readonly assetId?: string | undefined;
}

export interface LoomWorkflowStepRun {
  readonly nodeId: string;
  readonly status: LoomWorkflowStepStatus;
  readonly startedAt?: number | undefined;
  readonly finishedAt?: number | undefined;
  readonly outputText?: string | undefined;
  readonly outputAssetIds?: readonly string[] | undefined;
  readonly outputImagePaths?: readonly string[] | undefined;
  readonly outputImageUrl?: string | undefined;
  readonly outputImageUrls?: readonly string[] | undefined;
  readonly outputPath?: string | undefined;
  readonly outputCanvasCardId?: string | undefined;
  readonly outputCanvasCardIds?: readonly string[] | undefined;
  readonly outputItems?: readonly LoomWorkflowArtifactOutputItem[] | undefined;
  readonly branchTaken?: LoomWorkflowBranch | undefined;
  readonly approvalQuestions?: readonly LoomWorkflowApprovalQuestion[] | undefined;
  readonly approvalAnswers?: Readonly<Record<string, string>> | undefined;
  readonly loopCount?: number | undefined;
  readonly error?: string | undefined;
}

export type LoomWorkflowRunOriginKind = "chat" | "routine" | "schedule" | "webhook" | "manual";

export interface LoomWorkflowRunOrigin {
  readonly kind: LoomWorkflowRunOriginKind;
  readonly threadId?: string | undefined;
  readonly botId?: string | undefined;
  readonly chatRunId?: string | undefined;
  readonly routineId?: string | undefined;
  readonly routineRunId?: string | undefined;
  readonly scheduledFor?: string | undefined;
}

export interface LoomWorkflowRun {
  readonly id: string;
  readonly runNumber?: number | undefined;
  readonly revision?: number | undefined;
  readonly workflowId: string;
  readonly status: LoomWorkflowRunStatus;
  readonly triggerInput?: string | undefined;
  readonly triggerAssetIds?: readonly string[] | undefined;
  readonly triggerImagePaths?: readonly string[] | undefined;
  readonly triggerCanvasCardIds?: readonly string[] | undefined;
  readonly origin?: LoomWorkflowRunOrigin | undefined;
  readonly agentId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly locale?: string | undefined;
  readonly skipCanvasDelivery?: boolean | undefined;
  readonly waitingNodeId?: string | null | undefined;
  readonly stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>;
  readonly startedAt: number;
  readonly finishedAt?: number | undefined;
  readonly error?: string | undefined;
}

export interface LoomWorkflowSummary {
  readonly workflow: LoomWorkflowDefinition;
  readonly latestRun: LoomWorkflowRun | null;
  readonly runCount: number;
}

export interface LoomWorkflowCreateInput {
  readonly presetId?: string | undefined;
  readonly name: string;
  readonly description?: string | undefined;
  readonly icon?: string | undefined;
  readonly nodes?: readonly LoomWorkflowNode[] | undefined;
  readonly edges?: readonly LoomWorkflowEdge[] | undefined;
}

export interface LoomWorkflowUpdateInput {
  readonly expectedRevision?: number | undefined;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly icon?: string | undefined;
  readonly nodes?: readonly LoomWorkflowNode[] | undefined;
  readonly edges?: readonly LoomWorkflowEdge[] | undefined;
}

export interface LoomWorkflowRunStartInput {
  readonly triggerInput?: string | undefined;
  readonly triggerAssetIds?: readonly string[] | undefined;
  readonly triggerImagePaths?: readonly string[] | undefined;
  readonly triggerCanvasCardIds?: readonly string[] | undefined;
  readonly origin?: LoomWorkflowRunOrigin | undefined;
  readonly agentId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly fromNodeId?: string | undefined;
  readonly skipCanvasDelivery?: boolean | undefined;
}

export interface LoomWorkflowApprovalSubmitInput {
  readonly answers?: Readonly<Record<string, string>> | undefined;
  readonly multiAnswers?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly skipped?: boolean | undefined;
  readonly regenerate?: boolean | undefined;
  readonly customNote?: string | undefined;
}

export const DESIGNPOD_NOTIFICATION_CHANNEL_PROVIDERS = [
  "feishu",
  "dingtalk",
  "wecom",
  "slack",
  "telegram",
  "webhook",
] as const;

export type LoomNotificationChannelProvider =
  (typeof DESIGNPOD_NOTIFICATION_CHANNEL_PROVIDERS)[number];

export interface LoomNotificationChannel {
  readonly id: string;
  readonly provider: LoomNotificationChannelProvider;
  readonly name: string;
  readonly enabled: boolean;
  readonly endpointPreview: string;
  readonly hasSecret: boolean;
  readonly chatId?: string | undefined;
  readonly lastTestStatus?: "ok" | "error" | undefined;
  readonly lastTestAt?: number | undefined;
  readonly lastTestError?: string | undefined;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LoomNotificationChannelCreateInput {
  readonly provider: LoomNotificationChannelProvider;
  readonly name: string;
  readonly webhookUrl?: string | undefined;
  readonly secret?: string | undefined;
  readonly botToken?: string | undefined;
  readonly chatId?: string | undefined;
  readonly enabled?: boolean | undefined;
}

export interface LoomNotificationChannelUpdateInput {
  readonly name?: string | undefined;
  readonly webhookUrl?: string | undefined;
  readonly secret?: string | undefined;
  readonly clearSecret?: boolean | undefined;
  readonly botToken?: string | undefined;
  readonly chatId?: string | undefined;
  readonly enabled?: boolean | undefined;
}

export interface LoomNotificationChannelTestResult {
  readonly ok: boolean;
  readonly summary?: string | undefined;
  readonly error?: string | undefined;
  readonly channel: LoomNotificationChannel;
}

/**
 * Looks up whether a persisted canvas state already contains a materialized workflow flow frame
 * mapping `nodeId` to a live native canvas card (preferring exact `runId` match over `workflowId`).
 * Used by artifact delivery to avoid spawning a duplicate loose card outside the workflow frame.
 */
export function findCanvasWorkflowMappedCardId(
  canvasState: Record<string, unknown> | null | undefined,
  ref: {
    readonly workflowId?: string | undefined;
    readonly runId?: string | undefined;
    readonly nodeId?: string | undefined;
  },
): string | null {
  if (!canvasState || !ref.nodeId) return null;
  const flows = canvasState.workbenchWorkflowFlows;
  if (!Array.isArray(flows)) return null;
  let workflowMatch: string | null = null;
  for (const raw of flows) {
    if (!raw || typeof raw !== "object") continue;
    const flow = raw as {
      workflowId?: unknown;
      lastRunId?: unknown;
      nodeMap?: Record<string, unknown>;
    };
    const mapped = flow.nodeMap?.[ref.nodeId];
    if (typeof mapped !== "string" || !mapped.trim()) continue;
    if (ref.runId && flow.lastRunId === ref.runId) return mapped.trim();
    if (ref.workflowId && flow.workflowId === ref.workflowId && !workflowMatch) {
      workflowMatch = mapped.trim();
    }
  }
  return workflowMatch;
}

export const WORKFLOW_ARTIFACT_BATCH_MIN = 1;
export const WORKFLOW_ARTIFACT_BATCH_MAX = 12;

function clampBatchInt(raw: unknown, fallback: number): number {
  const num = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(
    WORKFLOW_ARTIFACT_BATCH_MIN,
    Math.min(WORKFLOW_ARTIFACT_BATCH_MAX, Math.trunc(num)),
  );
}

/**
 * Single source of truth for artifact multi-output configuration shared across engine, API, and UI.
 * Supports `single` (1 item), `fixed` (custom count 1..12), and `auto` (AI plans 1..maxCount items).
 */
export function normalizeWorkflowArtifactBatchConfig(
  config: Readonly<Record<string, unknown>> | null | undefined,
  modality?: string,
): LoomWorkflowArtifactBatchConfig {
  const cfg = config ?? {};
  const defaultMax = modality === "image" ? 4 : 3;
  const rawMode = typeof cfg.countMode === "string" ? cfg.countMode.trim().toLowerCase() : "";
  const rawCount = cfg.count;
  const rawMax = cfg.maxCount ?? cfg.autoMaxCount;

  if (
    rawMode === "auto" ||
    (typeof rawCount === "string" && rawCount.trim().toLowerCase() === "auto")
  ) {
    const maxCount = clampBatchInt(rawMax, defaultMax);
    return {
      countMode: "auto",
      count: clampBatchInt(rawCount, defaultMax),
      maxCount,
    };
  }

  if (rawMode === "fixed") {
    const count = clampBatchInt(rawCount, defaultMax);
    return {
      countMode: count <= 1 ? "single" : "fixed",
      count,
      maxCount: clampBatchInt(rawMax, Math.max(count, defaultMax)),
    };
  }

  // Backward-compatible shorthand: if AI sets numeric `count > 1` without `countMode`, treat as `fixed`.
  const parsedCount = clampBatchInt(rawCount, 1);
  if (rawMode !== "single" && parsedCount > 1) {
    return {
      countMode: "fixed",
      count: parsedCount,
      maxCount: clampBatchInt(rawMax, Math.max(parsedCount, defaultMax)),
    };
  }

  return {
    countMode: "single",
    count: 1,
    maxCount: clampBatchInt(rawMax, defaultMax),
  };
}

/**
 * Normalizes reference recall strategy shared with Reference Hub (`auto`, `library_first`,
 * `library_only`, `inspiration_only`, `off`). Defaults to `auto` so workflow artifacts inherit
 * the same Personal Library + Public Inspiration + Canvas DESIGN.md recall as Main Chat.
 */
export function normalizeWorkflowReferenceStrategy(
  raw: unknown,
  fallback: LoomWorkflowReferenceStrategy = "auto",
): LoomWorkflowReferenceStrategy {
  if (typeof raw !== "string") return fallback;
  const clean = raw.trim().toLowerCase();
  if (
    clean === "auto" ||
    clean === "library_first" ||
    clean === "library_only" ||
    clean === "inspiration_only" ||
    clean === "off"
  ) {
    return clean;
  }
  return fallback;
}
