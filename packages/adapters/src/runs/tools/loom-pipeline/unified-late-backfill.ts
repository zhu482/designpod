/**
 * Unified Non-Blocking Late Image Backfill Watcher (180s finite cap).
 *
 * Shared by Chat (`run-tools-loom-artifact.ts`) and Canvas (`loom-canvas-artifact-jobs.ts`).
 * Any slow image that finishes past the initial streaming wait budget (up to 180s) is cleanly
 * spliced into the persisted HTML file (and optional v1 version snapshot) without racing writes.
 */

import { bestEffort } from "@designpod/logging";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import type { ArtifactImageSpec } from "../loom-design/artifact-generation-engine.js";
import {
  encodeWorkspaceFileUrl,
  injectResolvedImageSlotsIntoHtml,
} from "../loom-design/artifact-generation-engine.js";
import { finalizeDeclaredImageSlotsInHtml } from "../loom-design/streaming-image-slots.js";
import type { UnifiedArtifactCanvasStore } from "./unified-artifact-pipeline.js";

const LATE_IMAGE_WAIT_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_FINALIZE_IMAGE_SLOTS = Number.POSITIVE_INFINITY;

export type UnifiedMediaWaitService = Pick<LoomMediaService, "waitForTask">;

export interface AttachUnifiedLateImageBackfillInput {
  readonly mediaService: UnifiedMediaWaitService;
  readonly canvasStore: UnifiedArtifactCanvasStore;
  readonly scopedKey: string;
  readonly agentId: string;
  readonly outputPath: string;
  /** Optional version snapshot path (e.g. `.loom/versions/<cardId>/v1.html`) to keep in sync when late images arrive. */
  readonly snapshotPath?: string | undefined;
  readonly launchedImageTasks: readonly {
    readonly spec: ArtifactImageSpec;
    readonly taskId: string;
  }[];
  readonly resolvedImages: ReadonlyMap<string, string>;
  readonly allImageSpecs?: readonly ArtifactImageSpec[] | undefined;
  readonly readyToBackfill?: Promise<void> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly maxFinalizeSlots?: number | undefined;
  readonly onBackfillWritten?: (payload: {
    readonly slot: string;
    readonly url: string;
  }) => Promise<void> | void;
}

export function attachUnifiedLateImageBackfill(input: AttachUnifiedLateImageBackfillInput): number {
  const pending = input.launchedImageTasks.filter(
    (entry) => !input.resolvedImages.has(entry.spec.slot),
  );
  if (pending.length === 0) return 0;

  let writeChain: Promise<void> = Promise.resolve();
  const seenSpecSlots = new Set<string>();
  const specs: ArtifactImageSpec[] = [];
  for (const spec of [
    ...(input.allImageSpecs ?? []),
    ...input.launchedImageTasks.map((item) => item.spec),
  ]) {
    if (seenSpecSlots.has(spec.slot)) continue;
    seenSpecSlots.add(spec.slot);
    specs.push(spec);
  }
  const maxSlots = input.maxFinalizeSlots ?? DEFAULT_MAX_FINALIZE_IMAGE_SLOTS;

  for (const entry of pending) {
    void bestEffort(
      "unified-late-image-backfill",
      input.mediaService
        .waitForTask(entry.taskId, LATE_IMAGE_WAIT_TIMEOUT_MS)
        .then(async (lateDone) => {
          if (input.signal?.aborted) return;
          if (lateDone.status !== "done" || !lateDone.file?.name) return;
          const lateUrl = encodeWorkspaceFileUrl(input.agentId, lateDone.file.name);
          if (input.readyToBackfill) {
            await input.readyToBackfill;
          }
          if (input.signal?.aborted) return;
          writeChain = bestEffort(
            "unified-late-image-backfill-write",
            writeChain.then(async () => {
              if (input.signal?.aborted) return;
              const current = await input.canvasStore.readTextFile(
                input.scopedKey,
                input.outputPath,
              );
              if (!current.content.trim()) return;
              const lateMap = new Map([[entry.spec.slot, lateUrl]]);
              const patched = injectResolvedImageSlotsIntoHtml(
                finalizeDeclaredImageSlotsInHtml(current.content, lateMap, maxSlots),
                lateMap,
                specs,
              );
              if (patched === current.content) return;
              await input.canvasStore.writeFile({
                agentId: input.scopedKey,
                path: input.outputPath,
                text: patched,
              });
              if (input.snapshotPath && input.snapshotPath !== input.outputPath) {
                await bestEffort(
                  "unified-late-image-backfill-snapshot",
                  (async () => {
                    const snapCurrent = await input.canvasStore.readTextFile(
                      input.scopedKey,
                      input.snapshotPath!,
                    );
                    if (!snapCurrent.content.trim()) return;
                    const patchedSnap = injectResolvedImageSlotsIntoHtml(
                      finalizeDeclaredImageSlotsInHtml(snapCurrent.content, lateMap, maxSlots),
                      lateMap,
                      specs,
                    );
                    if (patchedSnap === snapCurrent.content) return;
                    await input.canvasStore.writeFile({
                      agentId: input.scopedKey,
                      path: input.snapshotPath!,
                      text: patchedSnap,
                      skipThumbnailPrewarm: true,
                    });
                  })(),
                );
              }
              await input.onBackfillWritten?.({ slot: entry.spec.slot, url: lateUrl });
            }),
          ).then(() => undefined);
        }),
    );
  }
  return pending.length;
}
