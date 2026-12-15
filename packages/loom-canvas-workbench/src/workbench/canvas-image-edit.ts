import { isCanvasCardAspectMismatched } from '@designpod/canvas-contracts/canvas-layout';
import type { Dispatch, SetStateAction } from 'react';
import { getImageDisplaySize, type WorkbenchImage } from './ImageAssetNode';

type ImageEdit = Pick<WorkbenchImage, 'src' | 'path' | 'name' | 'naturalWidth' | 'naturalHeight'>;
type HistoryTransaction = { run: <T>(action: () => T) => T };

/** Local image edits are undoable canvas mutations, not generated candidates.
 * Commit after asynchronous file work finishes: history.run captures only the
 * synchronous mutation. Existing generated history is preserved, never extended.
 */
export function commitCanvasImageEdit(
  history: HistoryTransaction,
  setImages: Dispatch<SetStateAction<WorkbenchImage[]>>,
  id: string,
  patch: ImageEdit,
) {
  history.run(() =>
    setImages((current) =>
      current.map((image) => {
        if (image.id !== id) return image;
        const hasNewDims =
          typeof patch.naturalWidth === 'number' &&
          patch.naturalWidth > 0 &&
          typeof patch.naturalHeight === 'number' &&
          patch.naturalHeight > 0;
        const display =
          hasNewDims &&
          isCanvasCardAspectMismatched(image.width, image.height, patch.naturalWidth!, patch.naturalHeight!)
            ? getImageDisplaySize(patch.naturalWidth, patch.naturalHeight)
            : undefined;
        return {
          ...image,
          ...patch,
          ...(display ? { width: display.width, height: display.height } : {}),
          replacementRequestId: undefined,
        };
      }),
    ),
  );
}
