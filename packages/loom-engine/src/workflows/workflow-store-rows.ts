import type {
  LoomWorkflowRun,
  LoomWorkflowRunOrigin,
  LoomWorkflowRunStatus,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";

export interface StoredTriggerAttachments {
  readonly assetIds?: readonly string[] | undefined;
  readonly imagePaths?: readonly string[] | undefined;
  readonly canvasCardIds?: readonly string[] | undefined;
}

export function parseStoreJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function cleanStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  return list.length > 0 ? Array.from(new Set(list)) : undefined;
}

export function serializeTriggerAttachments(run: LoomWorkflowRun): string | null {
  const assetIds = cleanStringList(run.triggerAssetIds);
  const imagePaths = cleanStringList(run.triggerImagePaths);
  const canvasCardIds = cleanStringList(run.triggerCanvasCardIds);
  if (!assetIds && !imagePaths && !canvasCardIds) return null;
  const payload: StoredTriggerAttachments = {
    ...(assetIds ? { assetIds } : {}),
    ...(imagePaths ? { imagePaths } : {}),
    ...(canvasCardIds ? { canvasCardIds } : {}),
  };
  return JSON.stringify(payload);
}

export function serializeRunOrigin(origin: LoomWorkflowRunOrigin | undefined): string | null {
  if (!origin || typeof origin !== "object") return null;
  return JSON.stringify(origin);
}

export function rowToWorkflowRun(row: Record<string, unknown>): LoomWorkflowRun {
  const runNumber =
    typeof row.run_number === "number" && row.run_number > 0 ? row.run_number : undefined;
  const revision = typeof row.revision === "number" && row.revision > 0 ? row.revision : 1;
  const attachments = parseStoreJson<StoredTriggerAttachments | null>(
    typeof row.trigger_attachments_json === "string" ? row.trigger_attachments_json : null,
    null,
  );
  const assetIds = cleanStringList(attachments?.assetIds);
  const imagePaths = cleanStringList(attachments?.imagePaths);
  const canvasCardIds = cleanStringList(attachments?.canvasCardIds);
  const rawOrigin = parseStoreJson<LoomWorkflowRunOrigin | null>(
    typeof row.origin_json === "string" ? row.origin_json : null,
    null,
  );
  const origin =
    rawOrigin && typeof rawOrigin === "object" && typeof rawOrigin.kind === "string"
      ? rawOrigin
      : undefined;

  return {
    id: String(row.id),
    ...(runNumber !== undefined ? { runNumber } : {}),
    revision,
    workflowId: String(row.workflow_id),
    status: row.status as LoomWorkflowRunStatus,
    ...(typeof row.trigger_input === "string" ? { triggerInput: row.trigger_input } : {}),
    ...(assetIds ? { triggerAssetIds: assetIds } : {}),
    ...(imagePaths ? { triggerImagePaths: imagePaths } : {}),
    ...(canvasCardIds ? { triggerCanvasCardIds: canvasCardIds } : {}),
    ...(origin ? { origin } : {}),
    ...(typeof row.agent_id === "string" ? { agentId: row.agent_id } : {}),
    ...(typeof row.project_id === "string" ? { projectId: row.project_id } : {}),
    ...(typeof row.locale === "string" && row.locale ? { locale: row.locale } : {}),
    ...(Number(row.skip_canvas_delivery) === 1 ? { skipCanvasDelivery: true } : {}),
    ...(row.waiting_node_id !== null && row.waiting_node_id !== undefined
      ? { waitingNodeId: String(row.waiting_node_id) }
      : { waitingNodeId: null }),
    stepRuns: parseStoreJson<Record<string, LoomWorkflowStepRun>>(row.step_runs_json as string, {}),
    startedAt: Number(row.started_at),
    ...(typeof row.finished_at === "number" ? { finishedAt: row.finished_at } : {}),
    ...(typeof row.error === "string" && row.error ? { error: row.error } : {}),
  };
}
