import {
  computeRotateOutputMetrics,
  normalizeAngle,
  type RotateTransform,
} from './rotate-geometry';

export class RotateExportError extends Error {
  constructor(public readonly stage: 'load' | 'export') {
    super(`Rotate ${stage} failed`);
  }
}

/** Export the full-resolution image with the exact CSS preview transform order: scale(fill) -> rotate -> flip. */
export async function exportRotatedImage(
  src: string,
  name: string,
  transform: RotateTransform,
  bounds: { width: number; height: number },
  signal: AbortSignal,
): Promise<{ file: File; meta: { width: number; height: number } }> {
  signal.throwIfAborted();
  const image = new Image();
  image.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    const clean = () => {
      image.onload = null;
      image.onerror = null;
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      clean();
      image.src = '';
      reject(signal.reason);
    };
    image.onload = () => {
      clean();
      resolve();
    };
    image.onerror = () => {
      clean();
      reject(new RotateExportError('load'));
    };
    signal.addEventListener('abort', abort, { once: true });
    image.src = src;
  });
  signal.throwIfAborted();
  if (!image.naturalWidth || !image.naturalHeight || bounds.width <= 0 || bounds.height <= 0) {
    throw new RotateExportError('load');
  }

  const { width: outW, height: outH, fillScale } = computeRotateOutputMetrics(
    image.naturalWidth,
    image.naturalHeight,
    transform.angle,
    transform.framing,
  );

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new RotateExportError('export');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.translate(outW / 2, outH / 2);
    if (fillScale !== 1) context.scale(fillScale, fillScale);
    context.rotate((normalizeAngle(transform.angle) * Math.PI) / 180);
    context.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);

    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    signal.throwIfAborted();
    if (!blob) throw new RotateExportError('export');
    const base = name.replace(/\.[^.]+$/, '') || 'image';
    return {
      file: new File([blob], `${base}-rotated.png`, { type: 'image/png' }),
      meta: { width: outW, height: outH },
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
