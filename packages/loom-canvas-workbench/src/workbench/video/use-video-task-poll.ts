import type { ProjectMediaTasksResponse } from "@designpod/canvas-contracts";
import React from "react";
import { localizeDaemonMessage } from "../../locales/daemon-messages";
import { vn } from "../../locales/video-node";
import { projectFetch } from "../../platform/api-base";
import type { BasicCanvasNodeData, CanvasVideoResult } from "../BasicCanvasNode";
import { mergeResults } from "./video-node-helpers";

export function useLegacyVideoTaskPoll(params: {
  busy: boolean;
  item: BasicCanvasNodeData["node"];
  selectedModelId: string;
  results: readonly CanvasVideoResult[];
  isZh: boolean;
  patchRef: React.MutableRefObject<BasicCanvasNodeData["onPatch"]>;
  latestNodeRef: React.MutableRefObject<BasicCanvasNodeData["node"]>;
  setNote: (note: string) => void;
  setAcceptedTaskId: (taskId: string | null) => void;
}) {
  const {
    busy,
    item,
    selectedModelId,
    results,
    isZh,
    patchRef,
    latestNodeRef,
    setNote,
    setAcceptedTaskId,
  } = params;
  const task = item.videoTask;

  React.useEffect(() => {
    if (!busy || !task?.id || task.backendOwned) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await projectFetch(
          `/media/tasks?includeDone=1&taskIds=${encodeURIComponent(task!.id)}`,
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error(vn().status.progressReconnect);
        const payload: ProjectMediaTasksResponse = await response.json();
        if (
          controller.signal.aborted ||
          latestNodeRef.current.id !== item.id ||
          latestNodeRef.current.videoTask?.id !== task!.id
        )
          return;
        const current = payload.tasks.find((value) => value.taskId === task!.id);
        if (!current) throw new Error(vn().status.noTaskRecord);
        const progressList = Array.isArray(current.progress) ? current.progress : [];
        if (current.status === "done") {
          const latestTask = latestNodeRef.current.videoTask ?? task!;
          const file = current.file as
            | {
                name?: string;
                path?: string;
                bytes?: number;
                size?: number;
                stub?: boolean;
                intentionalStub?: boolean;
                usedStubFallback?: boolean;
              }
            | undefined;
          const path = file?.path || file?.name;
          if (
            !path ||
            file?.bytes === 0 ||
            file?.size === 0 ||
            file?.stub ||
            file?.intentionalStub ||
            file?.usedStubFallback
          ) {
            patchRef.current(item.id, {
              videoTask: { ...latestTask, status: "failed", error: vn().status.noRealVideo },
            });
            setNote("");
            return;
          }
          const result: CanvasVideoResult = {
            id: latestTask.id,
            path,
            createdAt: latestTask.createdAt ?? Date.now(),
            model: latestTask.model ?? latestNodeRef.current.videoModel ?? selectedModelId,
            aspect: latestTask.aspect ?? latestNodeRef.current.videoAspect ?? "16:9",
            length: latestTask.length ?? latestNodeRef.current.videoLength ?? 5,
            resolution: latestTask.resolution ?? latestNodeRef.current.videoResolution ?? "720p",
          };
          patchRef.current(item.id, {
            videoTask: { ...latestTask, status: "done", path, progress: progressList },
            videoResults: mergeResults(latestNodeRef.current.videoResults ?? results, result),
            activeVideoResultId: result.id,
            projectFilePath: path,
            sourceMime: "video/mp4",
          });
          setNote("");
          return;
        }
        if (
          current.status === "failed" ||
          current.status === "interrupted" ||
          current.status === "cancelled"
        ) {
          const latestTask = latestNodeRef.current.videoTask ?? task!;
          setNote("");
          setAcceptedTaskId(null);
          const errorMessage =
            typeof current.error === "string"
              ? current.error
              : current.error?.message ||
                (current.status === "cancelled"
                  ? isZh
                    ? "视频生成已取消"
                    : "Video generation cancelled"
                  : vn().status.taskInterrupted);
          patchRef.current(item.id, {
            videoTask: {
              ...latestTask,
              status: "failed",
              progress: progressList,
              error: errorMessage,
            },
          });
          return;
        }
        const latestProgress = progressList.at(-1) || vn().status.generating;
        setNote(localizeDaemonMessage(latestProgress));
        const latestTask = latestNodeRef.current.videoTask ?? task!;
        const prevProgress = latestTask.progress ?? [];
        const progressChanged =
          prevProgress.length !== progressList.length ||
          prevProgress.some((entry, idx) => entry !== progressList[idx]);
        if (progressChanged) {
          patchRef.current(item.id, { videoTask: { ...latestTask, progress: progressList } });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setNote(
          error instanceof Error ? localizeDaemonMessage(error.message) : vn().status.reconnecting,
        );
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [busy, item.id, task?.id, task?.backendOwned]);
}
