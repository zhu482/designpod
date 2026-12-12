import { dispatchLoomToast } from "@designpod/canvas-contracts";

export type CanvasToastTone = "info" | "success" | "error";

const ERROR_PATTERN =
  /失败|错误|异常|未能|超时|无法|不可用|不支持|找不到|暂未同步|failed|error|unable|unavailable|unsupported|not synced/i;

export function inferCanvasToastTone(message: string): CanvasToastTone {
  return ERROR_PATTERN.test(message) ? "error" : "success";
}

/**
 * Single unified notification helper for all canvas cards and workbench actions.
 * Keeps toast tone classification and presentation identical across every card
 * type instead of per-node local banners or duplicated regex wrappers.
 */
export function notifyCanvasToast(message: string, tone?: CanvasToastTone): void {
  const trimmed = message.trim();
  if (!trimmed) return;
  dispatchLoomToast({
    tone: tone ?? inferCanvasToastTone(trimmed),
    message: trimmed,
  });
}
