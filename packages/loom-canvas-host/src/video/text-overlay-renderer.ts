import {
  computeClipAudioGainAtTime,
  computeClipCssFilter,
  computeClipSourceTime,
  computeClipVisualStateAtTime,
  getActiveClipsAtTime,
  getProjectDuration,
} from "./engine";
import type { LoomVideoClip, LoomVideoExportOptions, LoomVideoProject } from "./types";
import { DEFAULT_TEXT_STYLE } from "./types";

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLinesToWidth(
  ctx: CanvasRenderingContext2D,
  paragraphs: readonly string[],
  maxLineWidth: number,
  extraCharSpacing: number,
): string[] {
  const out: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      out.push("");
      continue;
    }
    let current = "";
    for (const ch of para) {
      const candidate = current + ch;
      const measured =
        ctx.measureText(candidate).width + Math.max(0, candidate.length - 1) * extraCharSpacing;
      if (current && measured > maxLineWidth) {
        out.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  clip: LoomVideoClip,
  canvasWidth: number,
  canvasHeight: number,
  visualOverride?: {
    opacity: number;
    offsetXPercent: number;
    offsetYPercent: number;
    scaleMult: number;
  },
  designWidth?: number,
): void {
  const ts = clip.textStyle ?? DEFAULT_TEXT_STYLE;
  const rawParagraphs = (ts.text || "").split("\n");
  if (rawParagraphs.length === 0 || rawParagraphs.every((l) => !l.trim())) return;

  const opacity = visualOverride ? visualOverride.opacity : clip.transform.opacity;
  if (opacity <= 0.005) return;

  const sizeScale = designWidth && designWidth > 0 ? canvasWidth / designWidth : 1;
  const fontSize = ts.fontSize * sizeScale;
  const letterSpacing = ts.letterSpacing * sizeScale;
  const strokeWidth = ts.strokeWidth * sizeScale;
  const padX = ts.backgroundPaddingX * sizeScale;
  const padY = ts.backgroundPaddingY * sizeScale;
  const bgRadius = ts.backgroundRadius * sizeScale;

  const fontStylePrefix = ts.italic ? "italic " : "";
  const font = `${fontStylePrefix}${ts.fontWeight} ${fontSize}px ${ts.fontFamily}`;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.textAlign = ts.align;
  const ctxWithSpacing = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  const supportsLetterSpacing = "letterSpacing" in ctxWithSpacing;
  if (supportsLetterSpacing && letterSpacing !== 0) {
    ctxWithSpacing.letterSpacing = `${letterSpacing}px`;
  }

  const extraCharSpacing = supportsLetterSpacing ? 0 : letterSpacing;
  const maxWrapWidth = Math.max(40, canvasWidth * 0.92 - padX * 2);
  const lines = wrapTextLinesToWidth(ctx, rawParagraphs, maxWrapWidth, extraCharSpacing);

  const lineHeightPx = fontSize * ts.lineHeight;
  let maxWidth = 0;
  for (const line of lines) {
    const metrics = ctx.measureText(line);
    const extraSpacing = Math.max(0, line.length - 1) * extraCharSpacing;
    maxWidth = Math.max(maxWidth, metrics.width + extraSpacing);
  }
  const totalTextHeight = lines.length * lineHeightPx;

  const cx =
    canvasWidth / 2 +
    ((clip.transform.x + (visualOverride?.offsetXPercent ?? 0)) / 100) * canvasWidth;
  const cy =
    canvasHeight / 2 +
    ((clip.transform.y + (visualOverride?.offsetYPercent ?? 0)) / 100) * canvasHeight;
  const scale = clip.transform.scale * (visualOverride?.scaleMult ?? 1);

  ctx.translate(cx, cy);
  if (clip.transform.rotation !== 0) {
    ctx.rotate((clip.transform.rotation * Math.PI) / 180);
  }
  ctx.scale(scale * (clip.transform.flipH ? -1 : 1), scale * (clip.transform.flipV ? -1 : 1));

  if (ts.backgroundOpacity > 0.01) {
    const boxW = maxWidth + padX * 2;
    const boxH = totalTextHeight + padY * 2;
    ctx.save();
    ctx.globalAlpha = opacity * ts.backgroundOpacity;
    ctx.fillStyle = ts.backgroundColor;
    drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, bgRadius);
    ctx.fill();
    ctx.restore();
  }

  if (ts.shadowEnabled) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.58)";
    ctx.shadowBlur = Math.max(4, fontSize * 0.14);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(2, fontSize * 0.06);
  }

  const anchorX = ts.align === "left" ? -maxWidth / 2 : ts.align === "right" ? maxWidth / 2 : 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const y = -totalTextHeight / 2 + (i + 0.5) * lineHeightPx;
    if (strokeWidth > 0) {
      ctx.lineJoin = "round";
      ctx.lineWidth = strokeWidth * 2;
      ctx.strokeStyle = ts.strokeColor;
      ctx.strokeText(line, anchorX, y);
    }
    ctx.fillStyle = ts.color;
    ctx.fillText(line, anchorX, y);
  }

  ctx.restore();
}

/**
 * Renders a text clip onto a transparent canvas of the export dimensions and returns base64 PNG.
 * Used so FFmpeg composites WYSIWYG CJK/styled text identically without relying on libfreetype.
 */
export function renderTextClipToPngBase64(
  clip: LoomVideoClip,
  canvasWidth: number,
  canvasHeight: number,
  designWidth?: number,
): string | null {
  if (clip.kind !== "text") return null;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, canvasWidth);
  canvas.height = Math.max(2, canvasHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  // Render at full intrinsic opacity/scale; FFmpeg applies clip transitions if needed.
  drawTextLayer(
    ctx,
    clip,
    canvas.width,
    canvas.height,
    {
      opacity: clip.transform.opacity,
      offsetXPercent: 0,
      offsetYPercent: 0,
      scaleMult: 1,
    },
    designWidth,
  );
  const dataUrl = canvas.toDataURL("image/png");
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : null;
}

function drawVisualMediaLayer(
  ctx: CanvasRenderingContext2D,
  clip: LoomVideoClip,
  media: HTMLVideoElement | HTMLImageElement,
  canvasWidth: number,
  canvasHeight: number,
  time: number,
): void {
  const sourceW =
    media instanceof HTMLVideoElement
      ? media.videoWidth || canvasWidth
      : media.naturalWidth || canvasWidth;
  const sourceH =
    media instanceof HTMLVideoElement
      ? media.videoHeight || canvasHeight
      : media.naturalHeight || canvasHeight;
  if (sourceW <= 0 || sourceH <= 0) return;

  const vs = computeClipVisualStateAtTime(clip, time);
  if (vs.opacity <= 0.005) return;

  const cropL = (clip.crop.left / 100) * sourceW;
  const cropT = (clip.crop.top / 100) * sourceH;
  const cropW = Math.max(2, sourceW * (1 - (clip.crop.left + clip.crop.right) / 100));
  const cropH = Math.max(2, sourceH * (1 - (clip.crop.top + clip.crop.bottom) / 100));

  const scaleFit =
    clip.transform.fit === "cover"
      ? Math.max(canvasWidth / sourceW, canvasHeight / sourceH)
      : Math.min(canvasWidth / sourceW, canvasHeight / sourceH);
  const fullDrawW = sourceW * scaleFit;
  const fullDrawH = sourceH * scaleFit;
  const drawW = cropW * scaleFit;
  const drawH = cropH * scaleFit;
  const drawX = -fullDrawW / 2 + cropL * scaleFit;
  const drawY = -fullDrawH / 2 + cropT * scaleFit;

  const cx = canvasWidth / 2 + ((clip.transform.x + vs.offsetXPercent) / 100) * canvasWidth;
  const cy = canvasHeight / 2 + ((clip.transform.y + vs.offsetYPercent) / 100) * canvasHeight;
  const scale = clip.transform.scale * vs.scaleMult;

  ctx.save();
  ctx.globalAlpha = vs.opacity;
  ctx.globalCompositeOperation =
    clip.transform.blendMode === "normal"
      ? "source-over"
      : (clip.transform.blendMode as GlobalCompositeOperation);
  const filter = computeClipCssFilter(clip);
  if (filter) ctx.filter = filter;

  ctx.translate(cx, cy);
  if (clip.transform.rotation !== 0) {
    ctx.rotate((clip.transform.rotation * Math.PI) / 180);
  }
  ctx.scale(scale * (clip.transform.flipH ? -1 : 1), scale * (clip.transform.flipV ? -1 : 1));

  if (clip.transform.borderRadius > 0) {
    drawRoundedRect(ctx, drawX, drawY, drawW, drawH, clip.transform.borderRadius);
    ctx.clip();
  }

  ctx.drawImage(media, cropL, cropT, cropW, cropH, drawX, drawY, drawW, drawH);

  if (clip.color.vignette > 1) {
    ctx.filter = "none";
    const grad = ctx.createRadialGradient(
      0,
      0,
      Math.min(drawW, drawH) * 0.25,
      0,
      0,
      Math.max(drawW, drawH) * 0.72,
    );
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, `rgba(0,0,0,${(clip.color.vignette / 100) * 0.8})`);
    ctx.fillStyle = grad;
    ctx.fillRect(drawX, drawY, drawW, drawH);
  }
  ctx.restore();
}

export function captureCompositeFrameBlob(
  project: LoomVideoProject,
  time: number,
  mediaByClipId: ReadonlyMap<string, HTMLVideoElement | HTMLImageElement>,
): Promise<Blob | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  const canvas = document.createElement("canvas");
  canvas.width = project.settings.width;
  canvas.height = project.settings.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);

  ctx.fillStyle = project.settings.backgroundColor || "#000000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const active = getActiveClipsAtTime(project, time);
  for (const clip of active) {
    if (clip.kind === "text") {
      drawTextLayer(
        ctx,
        clip,
        canvas.width,
        canvas.height,
        computeClipVisualStateAtTime(clip, time),
      );
    } else if (clip.kind === "video" || clip.kind === "image") {
      const el = mediaByClipId.get(clip.id);
      if (el) drawVisualMediaLayer(ctx, clip, el, canvas.width, canvas.height, time);
    }
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

function seekVideoElement(video: HTMLVideoElement, targetSec: number): Promise<void> {
  if (Math.abs(video.currentTime - targetSec) < 0.02) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, 450);
    const onSeeked = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.currentTime = Math.max(0, targetSec);
  });
}

export async function exportProjectClientFallback(
  project: LoomVideoProject,
  resolveUrl: (path: string) => string,
  options: LoomVideoExportOptions,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
): Promise<{ blob: Blob; mimeType: string; extension: string }> {
  const width = Math.max(2, Math.round(options.width / 2) * 2);
  const height = Math.max(2, Math.round(options.height / 2) * 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");

  const mediaMap = new Map<string, HTMLVideoElement | HTMLImageElement>();
  const uniqueVisualClips = project.clips.filter((c) => c.kind === "video" || c.kind === "image");

  await Promise.all(
    uniqueVisualClips.map(async (clip) => {
      const url = resolveUrl(clip.path);
      if (clip.kind === "image") {
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = url;
        });
        mediaMap.set(clip.id, img);
      } else {
        const video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          video.addEventListener("loadeddata", done, { once: true });
          video.addEventListener("error", done, { once: true });
          video.src = url;
        });
        mediaMap.set(clip.id, video);
      }
    }),
  );

  if (options.format === "png") {
    const t = options.stillTime ?? 0;
    const active = getActiveClipsAtTime(project, t);
    for (const clip of active) {
      const el = mediaMap.get(clip.id);
      if (clip.kind === "video" && el instanceof HTMLVideoElement) {
        await seekVideoElement(el, computeClipSourceTime(clip, t));
      }
    }
    const blob = await captureCompositeFrameBlob(
      { ...project, settings: { ...project.settings, width, height } },
      t,
      mediaMap,
    );
    if (!blob) throw new Error("Failed to capture PNG frame");
    onProgress(1);
    return { blob, mimeType: "image/png", extension: "png" };
  }

  const totalDuration = Math.max(0.2, getProjectDuration(project));
  const mimeCandidates =
    options.format === "webm"
      ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8", "video/webm"]
      : ["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm"];
  const mimeType =
    mimeCandidates.find(
      (m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m),
    ) || "video/webm";
  const extension = mimeType.includes("mp4") ? "mp4" : "webm";

  const stream = canvas.captureStream(options.fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond:
      options.quality === "ultra"
        ? 10_000_000
        : options.quality === "high"
          ? 6_000_000
          : options.quality === "medium"
            ? 3_500_000
            : 1_800_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = () => reject(new Error("Browser recording export failed"));
  });

  recorder.start(250);
  const frameStep = 1 / options.fps;
  const totalFrames = Math.max(1, Math.ceil(totalDuration * options.fps));

  for (let f = 0; f < totalFrames; f += 1) {
    if (signal?.aborted) {
      recorder.stop();
      throw new Error("Export cancelled");
    }
    const t = Math.min(totalDuration - 0.001, f * frameStep);
    ctx.fillStyle = project.settings.backgroundColor || "#000000";
    ctx.fillRect(0, 0, width, height);

    const active = getActiveClipsAtTime(project, t);
    for (const clip of active) {
      if (clip.kind === "text") {
        drawTextLayer(ctx, clip, width, height, computeClipVisualStateAtTime(clip, t));
      } else {
        const el = mediaMap.get(clip.id);
        if (el instanceof HTMLVideoElement) {
          el.volume = Math.max(0, Math.min(1, computeClipAudioGainAtTime(clip, t)));
          await seekVideoElement(el, computeClipSourceTime(clip, t));
          drawVisualMediaLayer(ctx, clip, el, width, height, t);
        } else if (el instanceof HTMLImageElement) {
          drawVisualMediaLayer(ctx, clip, el, width, height, t);
        }
      }
    }
    onProgress(Math.min(0.98, (f + 1) / totalFrames));
    await new Promise((r) => window.setTimeout(r, 4));
  }

  recorder.stop();
  const blob = await stopPromise;
  onProgress(1);
  return { blob, mimeType, extension };
}
