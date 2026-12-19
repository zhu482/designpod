import { cr } from "../locales/canvas-remainder";

export type StoryboardStackStatusCode =
  | "idle"
  | "submitting"
  | "queued"
  | "generating"
  | "ready"
  | "failed";

/** Stack callbacks carry the owner binding; JSON alone silently retains stale dispatchers. */
export function createStoryboardStackSignature() {
  const ids = new WeakMap<(...args: never[]) => unknown, number>();
  let next = 0;
  return (data: Record<string, unknown>) =>
    JSON.stringify(data, (key, value) => {
      if (key !== "onGenerate" || typeof value !== "function") return value;
      const fn = value as (...args: never[]) => unknown;
      if (!ids.has(fn)) ids.set(fn, ++next);
      return ids.get(fn);
    });
}

const FAILURE_FEEDBACK_RE = /失败|错误|未开始|已删除|failed|error|timeout|cancelled|deleted/i;
const ACTIVE_FEEDBACK_RE = /提交|排队|生成中|正在生成|submitting|queued|generating|pending/i;

export function storyboardStackStatus(
  tasks: Array<{ status?: string }>,
  feedback = "",
  statusCode?: StoryboardStackStatusCode,
) {
  const failed =
    statusCode === "failed" ||
    tasks.some((t) => t.status === "failed") ||
    (statusCode === undefined && FAILURE_FEEDBACK_RE.test(feedback));
  const activeByCode =
    statusCode === "submitting" || statusCode === "queued" || statusCode === "generating";
  const activeByTasks = tasks.some((t) => t.status === "generating");
  const activeByFeedback =
    statusCode === undefined &&
    !tasks.some((t) => t.status === "ready") &&
    ACTIVE_FEEDBACK_RE.test(feedback);

  return {
    generating: !failed && (activeByCode || activeByTasks || activeByFeedback),
    generationError: failed
      ? feedback || cr().generateFailedRetry
      : !tasks.length && feedback
        ? feedback
        : undefined,
  };
}
