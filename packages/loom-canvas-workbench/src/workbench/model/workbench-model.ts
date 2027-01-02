import { cr } from "../../locales/canvas-remainder";
import { localizeDaemonMessage } from "../../locales/daemon-messages";
import type {
  ActiveImageTask,
  CanvasViewport,
  TaskDrafts,
  VisualBusiness,
  VisualRatio,
  VisualResolution,
} from "./canvas-domain";

export function sameViewportValue(current: CanvasViewport, next: CanvasViewport) {
  return (
    Math.abs(current.x - next.x) < 0.5 &&
    Math.abs(current.y - next.y) < 0.5 &&
    Math.abs(current.scale - next.scale) < 0.001
  );
}

export type VisualPlanState = {
  requestId: string;
  revision: number;
  status: "prepared" | "committed" | "executing" | "completed" | "failed";
  request?: {
    model: string;
    business: VisualBusiness;
    styleId: string;
  };
  result?: {
    prompt: string;
    negative?: string;
    summary: string;
  } | null;
  execution?: { taskIds?: string[]; error?: string };
};

export type ImageTaskSlot = {
  slotId: string;
  variantIndex: number;
  variant: string;
  model: string;
  outputIndex: number;
  ratio?: VisualRatio;
  status: "queued" | "running" | "completed" | "failed";
  path: string;
  name: string;
  error: string;
};

export type ImageTask = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  ratio?: VisualRatio;
  ratios?: VisualRatio[];
  resolution: VisualResolution;
  outputs: Array<{ slotId?: string; path: string; name: string; model: string }>;
  evalStatus?: "pending" | "running" | "fixing" | "awaiting-recheck" | "completed" | "";
  evalOutputs?: Array<{
    id: string;
    path: string;
    name: string;
    model: string;
    parentSlotId: string;
    refinementPrompt?: string;
  }>;
  slots?: ImageTaskSlot[];
  retryContext?: {
    variants?: Array<{ prompt?: string; negative?: string; label?: string }>;
  };
  error?: string;
};

export type NativeMediaTask = {
  canvasDeliveryOwned?: boolean;
  canvasDelivery?: { status: string; error?: string | null };
  taskId: string;
  clientRequestId?: string;
  status: "queued" | "running" | "done" | "failed" | "interrupted" | "cancelled";
  surface?: string;
  model?: string;
  aspect?: string;
  resolution?: string;
  file?: {
    name?: string;
    mime?: string;
    size?: number;
    stub?: boolean;
    intentionalStub?: boolean;
    usedStubFallback?: boolean;
  };
  error?: { message?: string } | string | null;
};

export function matchesNativeMediaTask(
  task: Pick<NativeMediaTask, "taskId" | "clientRequestId">,
  trackedTaskId: string,
): boolean {
  if (task.taskId === trackedTaskId) return true;
  if (task.clientRequestId && `canvas-${task.clientRequestId}` === trackedTaskId) return true;
  return false;
}

export function nativeMediaErrorMessage(error: NativeMediaTask["error"]): string {
  const raw = typeof error === "string" ? error : error?.message || "";
  if (!raw) return "";
  if (/insufficient_balance/i.test(raw)) {
    return cr().designImageBalance;
  }
  if (/vela binary not found/i.test(raw)) {
    return cr().designImageRuntime;
  }
  const detail =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) || raw;
  return localizeDaemonMessage(detail.replace(/^Error:\s*/i, "").slice(0, 240));
}

export function nativeMediaTaskAsImageTask(
  task: NativeMediaTask,
  tracked: ActiveImageTask,
): ImageTask {
  const invalidResult =
    task.status === "done" &&
    (!task.file?.name?.trim() ||
      task.file.size === 0 ||
      task.file.stub ||
      task.file.intentionalStub ||
      task.file.usedStubFallback);
  const completed = task.status === "done" && !invalidResult;
  const failed =
    task.status === "failed" ||
    task.status === "interrupted" ||
    task.status === "cancelled" ||
    invalidResult;
  const path = completed && typeof task.file?.name === "string" ? task.file.name : "";
  const model = tracked.models?.[0] || (task.model?.includes("nano-banana") ? "gemini" : "gpt2");
  const ratio = (task.aspect || tracked.ratio || "1:1") as VisualRatio;
  const resolution = (task.resolution || tracked.resolution || "2K") as VisualResolution;
  const error = invalidResult ? cr().noRealImage : nativeMediaErrorMessage(task.error);
  const status: ImageTask["status"] = completed
    ? "completed"
    : failed
      ? "failed"
      : task.status === "running"
        ? "running"
        : "queued";
  const slotId = `media-${task.taskId}`;
  const name = path.split("/").at(-1) || `${model}-${task.taskId}.png`;
  return {
    id: task.taskId,
    status,
    ratio,
    ratios: [ratio],
    resolution,
    outputs: path ? [{ slotId, path, name, model }] : [],
    slots: [
      {
        slotId,
        variantIndex: 1,
        variant: cr().normalImageGen,
        model,
        outputIndex: 1,
        ratio,
        status,
        path,
        name,
        error,
      },
    ],
    error,
  };
}

export type CaseRuntimeSummary = {
  documentId: string;
  title: string;
  deliverable_type: string;
  phase: string;
  flow: Record<string, boolean>;
  full_chain?: boolean;
  progress: number;
  updated_at: string;
};

export function normalizeTaskDrafts(value: unknown): TaskDrafts {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as TaskDrafts) : {};
}

export function backendStyleId(styleId?: string): string | undefined {
  return styleId === "fixed-template" ? undefined : styleId;
}
