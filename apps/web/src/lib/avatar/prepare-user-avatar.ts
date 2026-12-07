/** Client-side user avatar validation and adaptive center-crop compression. */

export const USER_AVATAR_MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Kept comfortably below the 64 KB `/api/auth/*` JSON body limit. */
export const USER_AVATAR_MAX_DATA_URL_LENGTH = 48_000;

const SAFE_RASTER_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

const ENCODE_STEPS: ReadonlyArray<{ size: number; mime: "image/webp" | "image/jpeg"; quality: number }> = [
  { size: 256, mime: "image/webp", quality: 0.86 },
  { size: 256, mime: "image/webp", quality: 0.72 },
  { size: 256, mime: "image/jpeg", quality: 0.82 },
  { size: 192, mime: "image/webp", quality: 0.72 },
  { size: 192, mime: "image/jpeg", quality: 0.76 },
  { size: 160, mime: "image/jpeg", quality: 0.7 },
  { size: 128, mime: "image/jpeg", quality: 0.65 },
];

export type PreparedAvatarErrorCode = "invalid-type" | "file-too-large" | "decode-failed" | "too-large";

export class PrepareUserAvatarError extends Error {
  constructor(readonly code: PreparedAvatarErrorCode, message: string) {
    super(message);
    this.name = "PrepareUserAvatarError";
  }
}

export function isSafeUserAvatarDataUrl(value: string): boolean {
  return value.length <= USER_AVATAR_MAX_DATA_URL_LENGTH && SAFE_RASTER_DATA_URL.test(value);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new PrepareUserAvatarError("decode-failed", "Could not read image file"));
      }
    };
    reader.onerror = () =>
      reject(new PrepareUserAvatarError("decode-failed", "Could not read image file"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new PrepareUserAvatarError("decode-failed", "Image has invalid dimensions"));
      }
    };
    img.onerror = () =>
      reject(new PrepareUserAvatarError("decode-failed", "Could not decode image file"));
    img.src = src;
  });
}

/**
 * Center-crops an uploaded image file to a crisp square raster data URL sized to fit inside
 * the auth update-user request budget.
 */
export async function prepareUserAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new PrepareUserAvatarError("invalid-type", "Please choose a PNG, JPG, WebP, or GIF image");
  }
  if (file.size > USER_AVATAR_MAX_FILE_BYTES) {
    throw new PrepareUserAvatarError("file-too-large", "Image file must be 10 MB or smaller");
  }

  const rawSrc = await readFileAsDataUrl(file);
  const img = await loadImage(rawSrc);
  const minDim = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = Math.floor((img.naturalWidth - minDim) / 2);
  const sy = Math.floor((img.naturalHeight - minDim) / 2);

  const canvas = document.createElement("canvas");
  for (const step of ENCODE_STEPS) {
    canvas.width = step.size;
    canvas.height = step.size;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new PrepareUserAvatarError("decode-failed", "Canvas is unavailable");
    }
    ctx.clearRect(0, 0, step.size, step.size);
    if (step.mime === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, step.size, step.size);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, step.size, step.size);

    const encoded = canvas.toDataURL(step.mime, step.quality);
    if (isSafeUserAvatarDataUrl(encoded)) {
      return encoded;
    }
  }

  throw new PrepareUserAvatarError("too-large", "Image is too complex to fit the avatar size limit");
}
