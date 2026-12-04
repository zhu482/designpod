export const VISUAL_NODE_SIZE = {
  '1:1': { width: 340, height: 340 },
  '2:3': { width: 280, height: 420 },
  '3:2': { width: 460, height: 306 },
  '3:4': { width: 300, height: 400 },
  '4:3': { width: 400, height: 300 },
  '4:5': { width: 320, height: 400 },
  '5:4': { width: 400, height: 320 },
  '9:16': { width: 236, height: 420 },
  '16:9': { width: 460, height: 260 },
  '21:9': { width: 462, height: 198 },
};

const TARGET_VISUAL_AREA = 350 * 350;
const MAX_VISUAL_SIDE = 420;
const MIN_VISUAL_SIDE = 96;

/** Fit a generator card frame to the actual decoded image aspect while preserving balanced canvas weight. */
export function getVisualImageNodeSize(
  naturalWidth?: number,
  naturalHeight?: number,
  fallbackRatio: keyof typeof VISUAL_NODE_SIZE = '1:1',
): { width: number; height: number } {
  if (!naturalWidth || !naturalHeight || !Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight) || naturalWidth <= 0 || naturalHeight <= 0) {
    return VISUAL_NODE_SIZE[fallbackRatio] ?? VISUAL_NODE_SIZE['1:1'];
  }
  const aspect = naturalWidth / naturalHeight;
  const rawWidth = Math.sqrt(TARGET_VISUAL_AREA * aspect);
  const rawHeight = Math.sqrt(TARGET_VISUAL_AREA / aspect);
  const scaleDown = Math.min(1, MAX_VISUAL_SIDE / rawWidth, MAX_VISUAL_SIDE / rawHeight);
  return {
    width: Math.max(MIN_VISUAL_SIDE, Math.min(MAX_VISUAL_SIDE, Math.round(rawWidth * scaleDown))),
    height: Math.max(MIN_VISUAL_SIDE, Math.min(MAX_VISUAL_SIDE, Math.round(rawHeight * scaleDown))),
  };
}

/** Widescreen HTML/PPT cards aligned with the unified 300px empty card height. */
export const HTML_PAGE_CARD_SIZE = { width: 534, height: 300 } as const;
