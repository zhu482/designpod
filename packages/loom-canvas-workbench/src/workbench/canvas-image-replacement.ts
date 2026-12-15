import { withCanvasResultHistory } from '@designpod/canvas-contracts';
import { isCanvasCardAspectMismatched } from '@designpod/canvas-contracts/canvas-layout';
import { getImageDisplaySize, type WorkbenchImage } from './ImageAssetNode';

/** Settle already accepted legacy tasks; new image requests use connected child nodes. */
export function applyCanvasImageReplacement(
  images: WorkbenchImage[],
  target: { imageId: string; requestId: string },
  completed: Array<{ path: string; src: string; naturalWidth?: number; naturalHeight?: number }>,
): WorkbenchImage[] {
  return images.map(image => {
    if (image.id !== target.imageId || image.replacementRequestId !== target.requestId) return image;
    let next = image;
    for (const result of completed) {
      // Replayed deliveries must not switch the user's currently selected version.
      if (!result.path || next.resultHistory?.some(snapshot => snapshot.path === result.path)) continue;
      const hasDims =
        typeof result.naturalWidth === 'number' &&
        result.naturalWidth > 0 &&
        typeof result.naturalHeight === 'number' &&
        result.naturalHeight > 0;
      const display =
        hasDims &&
        isCanvasCardAspectMismatched(next.width, next.height, result.naturalWidth!, result.naturalHeight!)
          ? getImageDisplaySize(result.naturalWidth, result.naturalHeight)
          : undefined;
      next = withCanvasResultHistory(
        next,
        {
          ...result,
          ...(display ? { width: display.width, height: display.height } : {}),
          status: 'ready' as const,
          error: undefined,
        },
        ['path', 'src', 'naturalWidth', 'naturalHeight'],
      );
    }
    return next;
  });
}
