import { apiErrorMessage } from '../platform/api-base';
import type { WorkbenchImage } from './ImageAssetNode';
import { cr } from '../locales/canvas-remainder';

/**
 * True only when `sourceId` currently has an actively generating cutout derivative on canvas.
 * Relying on the live derivative card (rather than a potentially stale `source.cutoutTaskId`
 * marker alone) guarantees that interrupted, failed, or deleted cutouts can never permanently
 * deadlock the source card's Cutout button.
 */
export function hasActiveCutoutForSource(
  images: readonly WorkbenchImage[],
  sourceId: string,
  excludeDerivativeId?: string,
): boolean {
  const source = images.find((item) => item.id === sourceId);
  if (!source) return false;
  return images.some((item) => {
    if (item.id === sourceId || item.id === excludeDerivativeId) return false;
    if (item.status !== 'generating') return false;
    if (item.assetKind === 'cutout' && item.cutoutSourceImageId === sourceId) return true;
    return Boolean(
      source.cutoutTaskId &&
        (item.cutoutTaskId === source.cutoutTaskId || item.taskId === source.cutoutTaskId),
    );
  });
}

/**
 * Strip stale `cutoutTaskId` markers from settled cutout derivatives and from source images
 * that no longer have any actively generating cutout derivative on canvas.
 * Returns the original array reference when nothing needs healing.
 */
export function pruneOrphanedCutoutTaskIds(images: WorkbenchImage[]): WorkbenchImage[] {
  let changed = false;
  const next = images.map((item) => {
    if (!item.cutoutTaskId || item.status === 'generating') return item;
    if (item.assetKind !== 'cutout' && hasActiveCutoutForSource(images, item.id)) {
      return item;
    }
    changed = true;
    return { ...item, cutoutTaskId: undefined };
  });
  return changed ? next : images;
}

/**
 * Remove the requested image cards and release any source `cutoutTaskId` lock whose
 * generating cutout derivative was among the removed cards.
 */
export function clearCutoutLinksOnRemove(
  images: WorkbenchImage[],
  removedIds: ReadonlySet<string>,
): WorkbenchImage[] {
  const remaining = images.filter((item) => !removedIds.has(item.id));
  return pruneOrphanedCutoutTaskIds(remaining);
}

/**
 * Atomically stage a cutout run on canvas. When `retryDerivativeId` exists, reuses that failed
 * cutout card in place (preserving its position and provenance edge) instead of deleting it.
 */
export function stageCanvasCutout(
  images: WorkbenchImage[],
  params: {
    sourceId: string;
    taskId: string;
    derivative: WorkbenchImage;
    retryDerivativeId?: string;
  },
): WorkbenchImage[] {
  const { sourceId, taskId, derivative, retryDerivativeId } = params;
  if (!images.some((item) => item.id === sourceId)) return images;
  if (hasActiveCutoutForSource(images, sourceId, retryDerivativeId)) return images;
  const retryExisting = Boolean(
    retryDerivativeId && images.some((item) => item.id === retryDerivativeId),
  );
  if (retryExisting && retryDerivativeId) {
    return images.map((item) => {
      if (item.id === sourceId) {
        return { ...item, cutoutTaskId: taskId };
      }
      if (item.id === retryDerivativeId) {
        return {
          ...item,
          status: 'generating',
          error: undefined,
          path: undefined,
          src: undefined,
          taskId,
          cutoutTaskId: taskId,
          generatingStartedAt: derivative.generatingStartedAt,
          model: derivative.model,
          prompt: derivative.prompt,
          assetKind: 'cutout',
          cutoutSourceImageId: sourceId,
          parentImageId: sourceId,
        };
      }
      return item;
    });
  }
  return [
    ...images.map((item) => (item.id === sourceId ? { ...item, cutoutTaskId: taskId } : item)),
    derivative,
  ];
}

/** A rejected submission only clears markers belonging to that exact attempt.
 * Source pixels/history and newer attempts or delivered results stay intact. */
export function failCanvasCutout(
  images: WorkbenchImage[],
  attempt: { sourceId: string; derivativeId: string; taskId: string },
  error: string,
): WorkbenchImage[] {
  return images.map(image => {
    if (image.id === attempt.derivativeId && image.taskId === attempt.taskId
      && image.cutoutTaskId === attempt.taskId && image.status === 'generating' && !image.path) {
      return { ...image, status: 'failed', error, cutoutTaskId: undefined, generatingStartedAt: undefined };
    }
    if (image.id === attempt.sourceId && image.cutoutTaskId === attempt.taskId) {
      return { ...image, cutoutTaskId: undefined };
    }
    return image;
  });
}

/** Persist before submission; never apply an old project's async outcome to the
 * active canvas. Capability/auth rejections remain the daemon's exact error. */
export async function submitCanvasCutout(port: {
  isCurrent: () => boolean;
  stage: () => void;
  flush: () => Promise<unknown>;
  exists: () => boolean;
  submit: () => Promise<Response>;
  accepted: (taskId: string) => void;
  failed: (message: string) => void;
}): Promise<void> {
  if (!port.isCurrent()) return;
  try {
    port.stage();
    await port.flush();
    if (!port.isCurrent() || !port.exists()) return;
    const response = await port.submit();
    const payload = await response.json().catch(() => null) as { taskId?: unknown; error?: unknown } | null;
    if (!port.isCurrent()) return;
    if (!response.ok || typeof payload?.taskId !== 'string' || !payload.taskId) {
      throw new Error(apiErrorMessage(payload?.error, cr().cutoutHttpFail(response.status)));
    }
    port.accepted(payload.taskId);
  } catch (error) {
    if (port.isCurrent()) port.failed(error instanceof Error ? error.message : cr().cutoutFail);
  }
}
