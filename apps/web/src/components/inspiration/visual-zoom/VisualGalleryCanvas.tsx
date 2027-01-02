import type { PromptGalleryListItem } from "@designpod/canvas-contracts/inspiration";
import { useLingui } from "@lingui/react/macro";
import { Plus } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveInspirationImageUrl } from "../../../lib/loom/loom-api-client";
import { useEventListener } from "../../../lib/use-event-listener";
import type { AtlasSlotInfo } from "./atlas-store";
import { AtlasSheetCache } from "./atlas-store";
import type { SolidWallLayoutResult } from "./layout-engine";
import {
  cameraZoomToColumns,
  clampCameraToWall,
  columnsToCameraZoom,
  computeSolidWallLayout,
  forEachVisibleLayoutTile,
  hitTestLayoutTiles,
  permuteChunkItemIndex,
} from "./layout-engine";
import type { AnimatedTile, CameraViewRect, LayoutTransitionKind } from "./spring-animator";
import { GallerySpringAnimator, hitTestAnimatedTiles } from "./spring-animator";
import { TileImageCache } from "./tile-image-cache";
import {
  computeOpticalCurvature,
  mapCurvedScreenToSource,
  WebGLCurvedLens,
} from "./webgl-curved-lens";

export interface VisualGalleryCanvasProps {
  readonly items: readonly PromptGalleryListItem[];
  readonly initialColumns: number;
  readonly filterSignature: string;
  readonly loading: boolean;
  readonly hasMoreExpansion: boolean;
  readonly atlasSlotById?: ReadonlyMap<string, AtlasSlotInfo> | undefined;
  readonly atlasSheetBaseUrl?: string | undefined;
  readonly onNeedMoreItems: (missingVisibleCells: number) => void;
  readonly onSelect: (item: PromptGalleryListItem) => void;
  readonly onAddToCanvas: (item: PromptGalleryListItem) => void;
}

interface HoveredTilePreview {
  readonly item: PromptGalleryListItem;
  readonly imageUrl: string;
  readonly anchorX: number;
  readonly anchorY: number;
}

interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  vx: number;
  vy: number;
}

const IMAGE_FADE_MS = 240;
const DRAG_THRESHOLD_PX = 4;
/**
 * Initial pool target for non-Atlas search/subject queries: expands once up to ~300 items so
 * the 4-way infinite wall feels rich without periodically jumping while the user pans around.
 */
const STREAMING_POOL_TARGET = 300;
/**
 * Switch from 128px Sprite Atlas cell to full HD thumbnail whenever a card reaches >= 130px wide
 * on screen (~10 columns or closer on desktop), keeping zoomed-in viewing razor-sharp.
 */
const HD_UPGRADE_MIN_SCREEN_PX = 130;

function easeOutCubic(t: number): number {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  if (typeof ctx.roundRect === "function") {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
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

function drawCoverSubRect(
  ctx: CanvasRenderingContext2D,
  source: ImageBitmap | HTMLImageElement,
  srcX: number,
  srcY: number,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  if (srcW <= 0 || srcH <= 0 || dw <= 0 || dh <= 0) return;
  const srcRatio = srcW / srcH;
  const dstRatio = dw / dh;

  let sx = srcX;
  let sy = srcY;
  let sw = srcW;
  let sh = srcH;

  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio;
    sx = srcX + (srcW - sw) * 0.5;
  } else {
    sh = srcW / dstRatio;
    sy = srcY + (srcH - sh) * 0.5;
  }

  ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  drawCoverSubRect(ctx, source, 0, 0, srcW, srcH, dx, dy, dw, dh);
}

/**
 * True 4-Direction Infinite Poster Wall with WebGL Optical Curved Lens:
 * - Zero overlap & zero white corners: flat offscreen 2D masonry presented through a pixel-exact
 *   WebGL spherical dome shader whose curvature grows gently from 0 (close) to 0.24 (wide overview).
 * - Unstoppable 4-direction panning: chunk `(0, 0)` shows exact sorted order; neighboring chunks
 *   deterministically re-shuffle items via O(1) bijection so users never hit a wall or see flat repetition.
 * - Seamless HD upgrade at `>= 130px` card width (~10 columns) over 256-in-1 WebP Sprite Atlases.
 */
export const VisualGalleryCanvas = memo(function VisualGalleryCanvas({
  items,
  initialColumns,
  filterSignature,
  loading,
  hasMoreExpansion,
  atlasSlotById,
  atlasSheetBaseUrl,
  onNeedMoreItems,
  onSelect,
  onAddToCanvas,
}: VisualGalleryCanvasProps) {
  const { t } = useLingui();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglLensRef = useRef<WebGLCurvedLens | null>(null);

  const setCanvasNode = useCallback((node: HTMLCanvasElement | null) => {
    canvasRef.current = node;
    setCanvasEl(node);
  }, []);

  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 1120,
    height: 780,
  });
  const viewportRef = useRef(viewportSize);
  viewportRef.current = viewportSize;

  const [hoveredPreview, setHoveredPreview] = useState<HoveredTilePreview | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const animatorRef = useRef<GallerySpringAnimator | null>(null);
  if (!animatorRef.current) {
    animatorRef.current = new GallerySpringAnimator();
  }

  const startZoom = columnsToCameraZoom(initialColumns, viewportSize.width);
  const cameraRef = useRef<CameraState>({
    x: 0,
    y: 0,
    zoom: startZoom,
    targetX: 0,
    targetY: 0,
    targetZoom: startZoom,
    vx: 0,
    vy: 0,
  });

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastTs: number;
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastTs: 0,
  });

  const rafIdRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number>(0);
  const lastNeedCheckRef = useRef<number>(0);
  const hoveredKeyRef = useRef<string | null>(null);
  const hoverLiftRef = useRef<number>(0);
  const velShiftRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const prevFilterSigRef = useRef<string>(filterSignature);
  const prevItemCountRef = useRef<number>(0);
  const hasAppliedInitialRef = useRef<boolean>(false);

  const itemsRef = useRef<readonly PromptGalleryListItem[]>(items);
  itemsRef.current = items;
  const hasMoreRef = useRef<boolean>(hasMoreExpansion);
  hasMoreRef.current = hasMoreExpansion;
  const onNeedMoreRef = useRef<(missing: number) => void>(onNeedMoreItems);
  onNeedMoreRef.current = onNeedMoreItems;
  const atlasSlotByIdRef = useRef<ReadonlyMap<string, AtlasSlotInfo> | undefined>(atlasSlotById);
  atlasSlotByIdRef.current = atlasSlotById;

  const themeColorsRef = useRef<{ muted: string; ring: string; bg: string }>({
    muted: "rgba(128, 128, 128, 0.14)",
    ring: "rgba(24, 24, 27, 0.85)",
    bg: "transparent",
  });

  const refreshThemeColors = useCallback(() => {
    const el = hostRef.current ?? document.documentElement;
    const style = getComputedStyle(el);
    const muted = style.getPropertyValue("--muted").trim();
    const primary = style.getPropertyValue("--primary").trim();
    const bg = style.getPropertyValue("--background").trim();
    if (muted) themeColorsRef.current.muted = muted;
    if (primary) themeColorsRef.current.ring = primary;
    if (bg) themeColorsRef.current.bg = bg;
  }, []);

  const layout: SolidWallLayoutResult = useMemo(() => computeSolidWallLayout(items), [items]);
  const layoutRef = useRef<SolidWallLayoutResult>(layout);
  layoutRef.current = layout;

  const scheduleFrameRef = useRef<() => void>(() => undefined);

  // Initialize WebGL optical lens on the visible canvas (gracefully falls back to 2D if unavailable)
  useEffect(() => {
    if (!canvasEl) return;
    const lens = WebGLCurvedLens.create(canvasEl);
    webglLensRef.current = lens;
    if (lens && !offscreenCanvasRef.current) {
      offscreenCanvasRef.current = document.createElement("canvas");
    }
    scheduleFrameRef.current();
    return () => {
      lens?.dispose();
      if (webglLensRef.current === lens) {
        webglLensRef.current = null;
      }
    };
  }, [canvasEl]);

  const cacheRef = useRef<TileImageCache | null>(null);
  if (!cacheRef.current) {
    cacheRef.current = new TileImageCache(() => {
      scheduleFrameRef.current();
    });
  }

  const atlasCacheRef = useRef<AtlasSheetCache | null>(null);
  useEffect(() => {
    if (!atlasSheetBaseUrl) {
      atlasCacheRef.current?.dispose();
      atlasCacheRef.current = null;
      return;
    }
    const nextCache = new AtlasSheetCache(atlasSheetBaseUrl, () => {
      scheduleFrameRef.current();
    });
    atlasCacheRef.current = nextCache;
    scheduleFrameRef.current();
    return () => {
      nextCache.dispose();
      if (atlasCacheRef.current === nextCache) {
        atlasCacheRef.current = null;
      }
    };
  }, [atlasSheetBaseUrl]);

  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      cache?.dispose();
      cacheRef.current = null;
    };
  }, []);

  const clampCameraInPlace = useCallback((hard = false) => {
    const cam = cameraRef.current;
    const { width: vpW, height: vpH } = viewportRef.current;
    const curLayout = layoutRef.current;
    const clamped = clampCameraToWall(
      { x: cam.targetX, y: cam.targetY, zoom: cam.targetZoom },
      curLayout.bounds,
      vpW,
      vpH,
      curLayout.infiniteWrap,
    );
    if (clamped.x !== cam.targetX) cam.vx = 0;
    if (clamped.y !== cam.targetY) cam.vy = 0;
    cam.targetX = clamped.x;
    cam.targetY = clamped.y;
    cam.targetZoom = clamped.zoom;
    if (hard) {
      cam.x = clamped.x;
      cam.y = clamped.y;
      cam.zoom = clamped.zoom;
    }
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const measure = () => {
      const nextW = Math.max(320, Math.floor(host.clientWidth));
      const nextH = Math.max(320, Math.floor(host.clientHeight));
      setViewportSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      );
      refreshThemeColors();
      clampCameraInPlace(false);
      scheduleFrameRef.current();
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [refreshThemeColors, clampCameraInPlace]);

  const computeCameraViewRect = useCallback((): CameraViewRect => {
    const cam = cameraRef.current;
    const { width: vpW, height: vpH } = viewportRef.current;
    const halfW = vpW / (2 * Math.max(0.02, cam.zoom));
    const halfH = vpH / (2 * Math.max(0.02, cam.zoom));
    return {
      minX: cam.x - halfW,
      minY: cam.y - halfH,
      maxX: cam.x + halfW,
      maxY: cam.y + halfH,
      centerX: cam.x,
      centerY: cam.y,
      radius: Math.hypot(halfW, halfH),
    };
  }, []);

  const renderFrame = useCallback(
    (now: number) => {
      rafIdRef.current = null;
      const displayCanvas = canvasRef.current;
      const animator = animatorRef.current;
      const cache = cacheRef.current;
      if (!displayCanvas || !animator || !cache) return;

      const dt =
        lastFrameTsRef.current > 0 ? Math.min(48, Math.max(1, now - lastFrameTsRef.current)) : 16;
      lastFrameTsRef.current = now;

      const cam = cameraRef.current;
      const { width: vpW, height: vpH } = viewportRef.current;
      const curLayout = layoutRef.current;

      // 1. Advance silky inertia & camera smoothing (unbounded 4-direction pan when infiniteWrap is true!)
      let cameraMoving = false;
      if (!dragRef.current.active) {
        if (Math.abs(cam.vx) > 0.015 || Math.abs(cam.vy) > 0.015) {
          cam.targetX -= cam.vx * dt;
          cam.targetY -= cam.vy * dt;
          const decay = Math.exp(-dt * 0.0048);
          cam.vx *= decay;
          cam.vy *= decay;
          if (Math.abs(cam.vx) < 0.015) cam.vx = 0;
          if (Math.abs(cam.vy) < 0.015) cam.vy = 0;
          clampCameraInPlace(false);
          cameraMoving = true;
        }
      }

      const prevCamX = cam.x;
      const prevCamY = cam.y;
      const camEase = 1 - Math.exp(-dt * 0.022);
      const zoomEase = 1 - Math.exp(-dt * 0.02);
      cam.x += (cam.targetX - cam.x) * camEase;
      cam.y += (cam.targetY - cam.y) * camEase;
      cam.zoom += (cam.targetZoom - cam.zoom) * zoomEase;

      const clampedNow = clampCameraToWall(
        { x: cam.x, y: cam.y, zoom: cam.zoom },
        curLayout.bounds,
        vpW,
        vpH,
        curLayout.infiniteWrap,
      );
      cam.x = clampedNow.x;
      cam.y = clampedNow.y;
      cam.zoom = clampedNow.zoom;

      // Subtle velocity-reactive parallax shift for WebGL lens (damps cleanly back to 0 at rest)
      const screenMoveX = (cam.x - prevCamX) * cam.zoom;
      const screenMoveY = (cam.y - prevCamY) * cam.zoom;
      const targetShiftX = Math.max(
        -0.014,
        Math.min(0.014, (screenMoveX / Math.max(1, vpW)) * 0.45),
      );
      const targetShiftY = Math.max(
        -0.014,
        Math.min(0.014, (screenMoveY / Math.max(1, vpH)) * 0.45),
      );
      const shiftEase = 1 - Math.exp(-dt * 0.016);
      velShiftRef.current.x += (targetShiftX - velShiftRef.current.x) * shiftEase;
      velShiftRef.current.y += (targetShiftY - velShiftRef.current.y) * shiftEase;
      if (Math.abs(velShiftRef.current.x) < 0.0002) velShiftRef.current.x = 0;
      if (Math.abs(velShiftRef.current.y) < 0.0002) velShiftRef.current.y = 0;

      // Smooth hover micro-lift spring (0 -> 1)
      const hoverTarget = hoveredKeyRef.current && !dragRef.current.active ? 1 : 0;
      const hoverEase = 1 - Math.exp(-dt * 0.025);
      hoverLiftRef.current += (hoverTarget - hoverLiftRef.current) * hoverEase;
      const hoverAnimating = Math.abs(hoverTarget - hoverLiftRef.current) > 0.008;
      if (!hoverAnimating) hoverLiftRef.current = hoverTarget;

      if (
        Math.abs(cam.targetX - cam.x) > 0.25 ||
        Math.abs(cam.targetY - cam.y) > 0.25 ||
        Math.abs(cam.targetZoom - cam.zoom) > 0.0004 ||
        Math.abs(velShiftRef.current.x) > 0.0002 ||
        Math.abs(velShiftRef.current.y) > 0.0002
      ) {
        cameraMoving = true;
      } else {
        cam.x = cam.targetX;
        cam.y = cam.targetY;
        cam.zoom = cam.targetZoom;
      }

      if (
        hasMoreRef.current &&
        itemsRef.current.length < STREAMING_POOL_TARGET &&
        now - lastNeedCheckRef.current >= 220
      ) {
        lastNeedCheckRef.current = now;
        onNeedMoreRef.current(STREAMING_POOL_TARGET - itemsRef.current.length);
      }

      // 2. Step tile spring physics
      const stillAnimating = animator.step(dt);

      // 3. Dynamic DPR: 1.4x during active pan/zoom cuts WebGL texture upload bandwidth ~50%,
      //    then snaps back to crisp full Retina DPR the instant motion settles.
      const baseDpr = Math.min(2, window.devicePixelRatio || 1);
      const isActiveMotion = dragRef.current.active || cameraMoving;
      const drawDpr = isActiveMotion ? Math.min(1.4, baseDpr) : baseDpr;
      const targetDisplayW = Math.round(vpW * baseDpr);
      const targetDisplayH = Math.round(vpH * baseDpr);
      if (displayCanvas.width !== targetDisplayW || displayCanvas.height !== targetDisplayH) {
        displayCanvas.width = targetDisplayW;
        displayCanvas.height = targetDisplayH;
      }

      const lens = webglLensRef.current;
      const drawCanvas = lens ? offscreenCanvasRef.current : displayCanvas;
      if (!drawCanvas) return;
      const targetDrawW = Math.round(vpW * drawDpr);
      const targetDrawH = Math.round(vpH * drawDpr);
      if (drawCanvas.width !== targetDrawW || drawCanvas.height !== targetDrawH) {
        drawCanvas.width = targetDrawW;
        drawCanvas.height = targetDrawH;
      }

      const ctx = drawCanvas.getContext("2d", { alpha: true });
      if (!ctx) return;

      ctx.save();
      ctx.setTransform(drawDpr, 0, 0, drawDpr, 0, 0);
      ctx.clearRect(0, 0, vpW, vpH);

      const zoom = cam.zoom;
      const halfVpW = vpW * 0.5;
      const halfVpH = vpH * 0.5;
      const worldHalfW = halfVpW / zoom;
      const worldHalfH = halfVpH / zoom;
      const visMinX = cam.x - worldHalfW - 220;
      const visMaxX = cam.x + worldHalfW + 220;
      const visMinY = cam.y - worldHalfH - 220;
      const visMaxY = cam.y + worldHalfH + 220;

      const screenTileW = 240 * zoom;
      // Skip expensive per-tile rounded clip paths on dense micro-cards (< 72px) for 3x faster Canvas 2D draw
      const useRoundedClip = screenTileW >= 72;
      const screenRadius = Math.max(3, Math.min(14, screenTileW * 0.06));
      const desiredDecodeWidth = Math.max(
        160,
        Math.min(480, Math.ceil(screenTileW * baseDpr * 1.15)),
      );

      const visibleUrls = new Set<string>();
      const visibleSheets = new Set<number>();
      const mutedColor = themeColorsRef.current.muted;
      const ringColor = themeColorsRef.current.ring;
      const hoveredKey = hoveredKeyRef.current;

      let anyFadingIn = false;
      let anyShimmering = false;
      const hoveredOverlayHolder: {
        current: {
          readonly item: PromptGalleryListItem;
          readonly dx: number;
          readonly dy: number;
          readonly sw: number;
          readonly sh: number;
          readonly dominantHex: string | null;
        } | null;
      } = { current: null };

      // Determine visible chunk range (single chunk (0,0) for finite mode, or unbounded chunks for infinite wrap)
      const chunkW = curLayout.chunkWidth;
      const chunkH = curLayout.chunkHeight;
      const minCx =
        curLayout.infiniteWrap && chunkW > 0 ? Math.floor((visMinX + chunkW * 0.5) / chunkW) : 0;
      const maxCx =
        curLayout.infiniteWrap && chunkW > 0 ? Math.floor((visMaxX + chunkW * 0.5) / chunkW) : 0;
      const minCy =
        curLayout.infiniteWrap && chunkH > 0 ? Math.floor((visMinY + chunkH * 0.5) / chunkH) : 0;
      const maxCy =
        curLayout.infiniteWrap && chunkH > 0 ? Math.floor((visMaxY + chunkH * 0.5) / chunkH) : 0;

      const allItems = itemsRef.current;
      const itemCount = allItems.length;
      const atlasMap = atlasSlotByIdRef.current;
      const atlasCache = atlasCacheRef.current;

      const drawSingleTile = (
        item: PromptGalleryListItem,
        worldX: number,
        worldY: number,
        worldW: number,
        worldH: number,
        scale: number,
        opacity: number,
        dominantHex: string | null,
        hoverKey: string,
        isExiting: boolean,
      ) => {
        if (opacity <= 0.01) return;
        if (
          worldX + worldW < visMinX ||
          worldX > visMaxX ||
          worldY + worldH < visMinY ||
          worldY > visMaxY
        ) {
          return;
        }

        const sw = worldW * scale * zoom;
        const sh = worldH * scale * zoom;
        const scx = (worldX + worldW * 0.5 - cam.x) * zoom + halfVpW;
        const scy = (worldY + worldH * 0.5 - cam.y) * zoom + halfVpH;
        const dx = scx - sw * 0.5;
        const dy = scy - sh * 0.5;

        if (hoverKey === hoveredKey && !isExiting) {
          hoveredOverlayHolder.current = { item, dx, dy, sw, sh, dominantHex };
        }

        const rawThumb = item.thumbnailUrl;
        const url = rawThumb?.startsWith("https://assets.bezier.top/")
          ? rawThumb
          : rawThumb
            ? resolveInspirationImageUrl(rawThumb)
            : "";
        const priority = Math.hypot(worldX + worldW * 0.5 - cam.x, worldY + worldH * 0.5 - cam.y);
        const atlasSlot = atlasMap?.get(item.id);
        let atlasSheet = null;
        if (atlasSlot && atlasCache) {
          visibleSheets.add(atlasSlot.sheetIdx);
          atlasSheet = atlasCache.getOrLoad(atlasSlot.sheetIdx, priority);
        }

        // Upgrade to full HD thumbnail whenever card width >= 130px (~10 cols or closer)
        const needsIndividualThumb = !atlasSlot || screenTileW >= HD_UPGRADE_MIN_SCREEN_PX;
        let cached = null;
        if (needsIndividualThumb && url) {
          visibleUrls.add(url);
          cached = cache.getOrQueue(url, priority, desiredDecodeWidth);
        }

        // Organic pop-in bloom scale when an atlas sheet just finished decoding
        let popScale = 1;
        let atlasAlpha = 1;
        if (atlasSheet) {
          const age = now - atlasSheet.loadedAt;
          if (age < IMAGE_FADE_MS) {
            anyFadingIn = true;
            const eased = easeOutCubic(age / IMAGE_FADE_MS);
            atlasAlpha = eased;
            popScale = 0.955 + 0.045 * eased;
          }
        }

        const drawW = sw * popScale;
        const drawH = sh * popScale;
        const drawX = dx + (sw - drawW) * 0.5;
        const drawY = dy + (sh - drawH) * 0.5;

        ctx.save();
        if (opacity < 0.995) {
          ctx.globalAlpha = opacity;
        }

        if (useRoundedClip) {
          drawRoundedRectPath(ctx, drawX, drawY, drawW, drawH, screenRadius * scale);
          ctx.clip();
        }

        ctx.fillStyle = dominantHex || mutedColor;
        ctx.fillRect(drawX, drawY, drawW, drawH);

        // Lively diagonal shimmer wave while tile image is still downloading
        if (!atlasSheet && !cached) {
          anyShimmering = true;
          const wave = 0.5 + 0.5 * Math.sin(now * 0.0045 - (scx + scy) * 0.0075);
          ctx.fillStyle = "rgba(255, 255, 255, 1)";
          ctx.globalAlpha = opacity * (0.04 + wave * 0.14);
          ctx.fillRect(drawX, drawY, drawW, drawH);
          ctx.globalAlpha = opacity;
        }

        if (atlasSheet && atlasSlot) {
          ctx.globalAlpha = opacity * atlasAlpha;
          drawCoverSubRect(
            ctx,
            atlasSheet.bitmap,
            atlasSlot.sx,
            atlasSlot.sy,
            atlasSlot.sw,
            atlasSlot.sh,
            drawX,
            drawY,
            drawW,
            drawH,
          );
        }

        if (cached) {
          const age = now - cached.loadedAt;
          if (age < IMAGE_FADE_MS) {
            anyFadingIn = true;
            ctx.globalAlpha = opacity * easeOutCubic(age / IMAGE_FADE_MS);
          } else {
            ctx.globalAlpha = opacity;
          }
          drawCoverImage(
            ctx,
            cached.source,
            cached.width,
            cached.height,
            drawX,
            drawY,
            drawW,
            drawH,
          );
        }

        ctx.restore();
      };

      // Draw all visible chunks seamlessly across the infinite 2D plane using O(log N) spatial culling
      const animatorSettled = animator.isSettled();
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const oy = cy * chunkH;
        const localMinY = visMinY - oy;
        const localMaxY = visMaxY - oy;
        for (let cx = minCx; cx <= maxCx; cx += 1) {
          const ox = cx * chunkW;
          const localMinX = visMinX - ox;
          const localMaxX = visMaxX - ox;
          if (cx === 0 && cy === 0 && !animatorSettled) {
            // Origin chunk uses live spring animator during active FLIP / filter scatter-gather physics
            for (const tile of animator.getTiles()) {
              drawSingleTile(
                tile.item,
                tile.x,
                tile.y,
                tile.w,
                tile.h,
                tile.scale,
                tile.opacity,
                tile.dominantHex,
                `0,0:${tile.id}`,
                tile.phase === "exiting",
              );
            }
          } else if (cx === 0 && cy === 0 && itemCount > 0) {
            // Settled origin chunk renders only visible tiles via O(log N) column culling (120fps pan!)
            forEachVisibleLayoutTile(
              curLayout,
              localMinX,
              localMaxX,
              localMinY,
              localMaxY,
              (tile) => {
                const item = allItems[tile.index];
                if (!item) return;
                drawSingleTile(
                  item,
                  tile.x,
                  tile.y,
                  tile.w,
                  tile.h,
                  1,
                  1,
                  tile.dominantHex,
                  `0,0:${tile.id}`,
                  false,
                );
              },
            );
          } else if (itemCount > 0) {
            // Neighboring chunks use O(1) sheet-coherent shuffling + O(log N) spatial culling
            forEachVisibleLayoutTile(
              curLayout,
              localMinX,
              localMaxX,
              localMinY,
              localMaxY,
              (tile) => {
                const permIdx = permuteChunkItemIndex(tile.index, itemCount, cx, cy);
                const shuffledItem = allItems[permIdx];
                if (!shuffledItem) return;
                drawSingleTile(
                  shuffledItem,
                  tile.x + ox,
                  tile.y + oy,
                  tile.w,
                  tile.h,
                  1,
                  1,
                  shuffledItem.palette?.[0]?.hex ?? null,
                  `${cx},${cy}:${tile.index}`,
                  false,
                );
              },
            );
          }
        }
      }

      // Tactile hover micro-lift: redraw hovered card slightly scaled up on top with soft shadow & crisp ring
      const hoveredTileOverlay = hoveredOverlayHolder.current;
      if (hoveredTileOverlay && hoverLiftRef.current > 0.01 && !dragRef.current.active) {
        const { item, dx, dy, sw, sh, dominantHex } = hoveredTileOverlay;
        const lift = hoverLiftRef.current;
        const liftScale = 1 + 0.042 * lift;
        const lW = sw * liftScale;
        const lH = sh * liftScale;
        const lX = dx + (sw - lW) * 0.5;
        const lY = dy + (sh - lH) * 0.5;

        ctx.save();
        ctx.shadowColor = "rgba(15, 17, 21, 0.24)";
        ctx.shadowBlur = 18 * lift;
        ctx.shadowOffsetY = 6 * lift;
        drawRoundedRectPath(ctx, lX, lY, lW, lH, Math.max(4, screenRadius));
        ctx.fillStyle = dominantHex || mutedColor;
        ctx.fill();
        ctx.restore();

        ctx.save();
        drawRoundedRectPath(ctx, lX, lY, lW, lH, Math.max(4, screenRadius));
        ctx.clip();

        const atlasSlot = atlasMap?.get(item.id);
        if (atlasSlot) visibleSheets.add(atlasSlot.sheetIdx);
        const atlasSheet =
          atlasSlot && atlasCache ? atlasCache.getOrLoad(atlasSlot.sheetIdx, 0) : null;
        if (atlasSheet && atlasSlot) {
          drawCoverSubRect(
            ctx,
            atlasSheet.bitmap,
            atlasSlot.sx,
            atlasSlot.sy,
            atlasSlot.sw,
            atlasSlot.sh,
            lX,
            lY,
            lW,
            lH,
          );
        }
        const rawThumb = item.thumbnailUrl;
        const url = rawThumb?.startsWith("https://assets.bezier.top/")
          ? rawThumb
          : rawThumb
            ? resolveInspirationImageUrl(rawThumb)
            : "";
        const cached = url ? cache.getOrQueue(url, 0, desiredDecodeWidth) : null;
        if (cached) {
          drawCoverImage(ctx, cached.source, cached.width, cached.height, lX, lY, lW, lH);
        }
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = ringColor;
        ctx.globalAlpha = 0.78 * lift;
        ctx.lineWidth = screenTileW < 64 ? 1.5 : 2;
        drawRoundedRectPath(
          ctx,
          lX + 0.75,
          lY + 0.75,
          lW - 1.5,
          lH - 1.5,
          Math.max(4, screenRadius),
        );
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();

      // 4. Present offscreen 2D frame through the zero-overlap WebGL optical curved lens!
      if (lens) {
        const eqCols = cameraZoomToColumns(zoom, vpW);
        const curvature = computeOpticalCurvature(eqCols, curLayout.infiniteWrap);
        lens.present(drawCanvas, curvature, velShiftRef.current.x, velShiftRef.current.y);
      }

      atlasCache?.flushQueue(visibleSheets);
      cache.flushQueue(visibleUrls);

      if (cameraMoving || stillAnimating || anyFadingIn || anyShimmering || hoverAnimating) {
        rafIdRef.current = requestAnimationFrame(renderFrame);
      } else {
        lastFrameTsRef.current = 0;
      }
    },
    [clampCameraInPlace, computeCameraViewRect],
  );

  const scheduleFrame = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(renderFrame);
  }, [renderFrame]);
  scheduleFrameRef.current = scheduleFrame;

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  // Reconcile layout updates with 2D FLIP + radial scatter/gather animation
  useEffect(() => {
    const animator = animatorRef.current;
    if (!animator) return;

    let kind: LayoutTransitionKind;
    if (!hasAppliedInitialRef.current) {
      kind = "instant";
      hasAppliedInitialRef.current = true;
    } else if (prevFilterSigRef.current !== filterSignature) {
      kind = "filter";
      const cam = cameraRef.current;
      cam.targetX = 0;
      cam.targetY = 0;
      cam.vx = 0;
      cam.vy = 0;
    } else if (items.length > prevItemCountRef.current) {
      kind = "append";
    } else {
      kind = "filter";
    }

    prevFilterSigRef.current = filterSignature;
    prevItemCountRef.current = items.length;

    clampCameraInPlace(kind === "instant");

    const itemById = new Map<string, PromptGalleryListItem>();
    for (const it of items) {
      itemById.set(it.id, it);
    }

    animator.applyTiles(layout.tiles, itemById, kind, computeCameraViewRect());
    scheduleFrame();
  }, [layout, items, filterSignature, clampCameraInPlace, computeCameraViewRect, scheduleFrame]);

  useEffect(() => {
    animatorRef.current?.setLoadingPulse(loading);
    scheduleFrame();
  }, [loading, scheduleFrame]);

  // Two-finger pan & pointer-anchored pinch-to-zoom (3..40 columns)
  useEventListener(
    canvasEl,
    "wheel",
    (e: WheelEvent) => {
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const cam = cameraRef.current;
      const { width: vpW, height: vpH } = viewportRef.current;
      const curLayout = layoutRef.current;

      if (e.ctrlKey || e.metaKey) {
        const rect = canvas.getBoundingClientRect();
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;

        const eqCols = cameraZoomToColumns(cam.targetZoom, vpW);
        const curvature = webglLensRef.current
          ? computeOpticalCurvature(eqCols, curLayout.infiniteWrap)
          : 0;
        const { srcX, srcY } = mapCurvedScreenToSource(localX, localY, vpW, vpH, curvature);

        const worldBeforeX = (srcX - vpW * 0.5) / cam.targetZoom + cam.targetX;
        const worldBeforeY = (srcY - vpH * 0.5) / cam.targetZoom + cam.targetY;

        const clampedDelta = Math.max(-80, Math.min(80, e.deltaY));
        const desiredZoom = cam.targetZoom * Math.exp(-clampedDelta * 0.0095);
        const clampedBounds = clampCameraToWall(
          { x: cam.targetX, y: cam.targetY, zoom: desiredZoom },
          curLayout.bounds,
          vpW,
          vpH,
          curLayout.infiniteWrap,
        );

        const nextZoom = clampedBounds.zoom;
        cam.targetZoom = nextZoom;
        cam.targetX = worldBeforeX - (srcX - vpW * 0.5) / nextZoom;
        cam.targetY = worldBeforeY - (srcY - vpH * 0.5) / nextZoom;
        cam.vx = 0;
        cam.vy = 0;
        clampCameraInPlace(false);
      } else {
        const speed = 1 / Math.max(0.04, cam.zoom);
        cam.targetX += e.deltaX * speed;
        cam.targetY += e.deltaY * speed;
        cam.vx = 0;
        cam.vy = 0;
        clampCameraInPlace(false);
        setHoveredPreview(null);
      }

      scheduleFrame();
    },
    { passive: false },
  );

  // Pixel-exact curved hit-testing across all infinite chunks
  const resolveItemAtClient = useCallback(
    (
      clientX: number,
      clientY: number,
    ): {
      readonly item: PromptGalleryListItem;
      readonly hoverKey: string;
      readonly localX: number;
      readonly localY: number;
    } | null => {
      const canvas = canvasRef.current;
      const animator = animatorRef.current;
      if (!canvas || !animator) return null;

      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const cam = cameraRef.current;
      const { width: vpW, height: vpH } = viewportRef.current;
      const curLayout = layoutRef.current;

      const eqCols = cameraZoomToColumns(cam.zoom, vpW);
      const curvature = webglLensRef.current
        ? computeOpticalCurvature(eqCols, curLayout.infiniteWrap)
        : 0;
      const { srcX, srcY } = mapCurvedScreenToSource(localX, localY, vpW, vpH, curvature);

      const worldX = (srcX - vpW * 0.5) / cam.zoom + cam.x;
      const worldY = (srcY - vpH * 0.5) / cam.zoom + cam.y;

      const allItems = itemsRef.current;
      const itemCount = allItems.length;
      if (itemCount === 0) return null;

      if (!curLayout.infiniteWrap || curLayout.chunkWidth <= 0 || curLayout.chunkHeight <= 0) {
        if (animator.isSettled()) {
          const tile = hitTestLayoutTiles(curLayout, worldX, worldY);
          const item = tile ? allItems[tile.index] : undefined;
          return tile && item ? { item, hoverKey: `0,0:${tile.id}`, localX, localY } : null;
        }
        const hit: AnimatedTile | null = hitTestAnimatedTiles(animator, worldX, worldY);
        if (!hit) return null;
        return { item: hit.item, hoverKey: `0,0:${hit.id}`, localX, localY };
      }

      const cx = Math.floor((worldX + curLayout.chunkWidth * 0.5) / curLayout.chunkWidth);
      const cy = Math.floor((worldY + curLayout.chunkHeight * 0.5) / curLayout.chunkHeight);

      if (cx === 0 && cy === 0) {
        if (animator.isSettled()) {
          const tile = hitTestLayoutTiles(curLayout, worldX, worldY);
          const item = tile ? allItems[tile.index] : undefined;
          return tile && item ? { item, hoverKey: `0,0:${tile.id}`, localX, localY } : null;
        }
        const hit = hitTestAnimatedTiles(animator, worldX, worldY);
        if (!hit) return null;
        return { item: hit.item, hoverKey: `0,0:${hit.id}`, localX, localY };
      }

      const localWorldX = worldX - cx * curLayout.chunkWidth;
      const localWorldY = worldY - cy * curLayout.chunkHeight;
      const tile = hitTestLayoutTiles(curLayout, localWorldX, localWorldY);
      if (!tile) return null;
      const permIdx = permuteChunkItemIndex(tile.index, itemCount, cx, cy);
      const item = allItems[permIdx];
      if (!item) return null;
      return { item, hoverKey: `${cx},${cy}:${tile.index}`, localX, localY };
    },
    [],
  );

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTs: now,
    };
    cameraRef.current.vx = 0;
    cameraRef.current.vy = 0;
    setHoveredPreview(null);
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (drag.active && drag.pointerId === e.pointerId) {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        const totalDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (!drag.moved && totalDist >= DRAG_THRESHOLD_PX) {
          drag.moved = true;
          setIsDragging(true);
        }

        if (drag.moved) {
          const cam = cameraRef.current;
          const invZoom = 1 / Math.max(0.04, cam.zoom);
          cam.targetX -= dx * invZoom;
          cam.targetY -= dy * invZoom;
          clampCameraInPlace(true);

          const now = performance.now();
          const dt = Math.max(4, now - drag.lastTs);
          const instVx = (dx * invZoom) / dt;
          const instVy = (dy * invZoom) / dt;
          cam.vx = cam.vx * 0.45 + instVx * 0.55;
          cam.vy = cam.vy * 0.45 + instVy * 0.55;
          drag.lastTs = now;
          scheduleFrame();
        }

        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        return;
      }

      const resolved = resolveItemAtClient(e.clientX, e.clientY);
      const nextKey = resolved?.hoverKey ?? null;
      if (hoveredKeyRef.current !== nextKey) {
        hoveredKeyRef.current = nextKey;
        scheduleFrame();
      }

      if (!resolved) {
        setHoveredPreview(null);
        return;
      }

      const eqCols = cameraZoomToColumns(cameraRef.current.zoom, viewportRef.current.width);
      if (eqCols >= 10) {
        const imageUrl = resolved.item.thumbnailUrl
          ? resolveInspirationImageUrl(resolved.item.thumbnailUrl)
          : "";
        setHoveredPreview((prev) =>
          prev?.item.id === resolved.item.id
            ? prev
            : {
                item: resolved.item,
                imageUrl,
                anchorX: resolved.localX,
                anchorY: resolved.localY,
              },
        );
      } else {
        setHoveredPreview((prev) => (prev ? null : prev));
      }
    },
    [clampCameraInPlace, resolveItemAtClient, scheduleFrame],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (!drag.active || drag.pointerId !== e.pointerId) return;

      const wasDrag = drag.moved;
      drag.active = false;
      drag.moved = false;
      setIsDragging(false);

      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      if (!wasDrag) {
        const resolved = resolveItemAtClient(e.clientX, e.clientY);
        if (resolved) {
          onSelect(resolved.item);
        }
      } else {
        scheduleFrame();
      }
    },
    [onSelect, resolveItemAtClient, scheduleFrame],
  );

  const handlePointerLeave = useCallback(() => {
    if (hoveredKeyRef.current !== null) {
      hoveredKeyRef.current = null;
      scheduleFrame();
    }
    setHoveredPreview(null);
  }, [scheduleFrame]);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const resolved = resolveItemAtClient(e.clientX, e.clientY);
      if (resolved) return;
      const cam = cameraRef.current;
      cam.targetX = 0;
      cam.targetY = 0;
      cam.vx = 0;
      cam.vy = 0;
      clampCameraInPlace(false);
      scheduleFrame();
    },
    [clampCameraInPlace, resolveItemAtClient, scheduleFrame],
  );

  const loupeStyle = useMemo(() => {
    if (!hoveredPreview) return undefined;
    const previewW = 196;
    const previewH = 240;
    const margin = 16;
    const placeLeft = hoveredPreview.anchorX + previewW + 28 > viewportSize.width;
    const left = placeLeft
      ? Math.max(margin, hoveredPreview.anchorX - previewW - 18)
      : Math.min(viewportSize.width - previewW - margin, hoveredPreview.anchorX + 18);
    const top = Math.max(
      margin,
      Math.min(viewportSize.height - previewH - margin, hoveredPreview.anchorY - previewH * 0.4),
    );
    return { transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)` };
  }, [hoveredPreview, viewportSize.width, viewportSize.height]);

  return (
    <div ref={hostRef} className="relative size-full flex-1 overflow-hidden select-none">
      <canvas
        ref={setCanvasNode}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        className={`block size-full touch-none ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
        aria-label={t`Infinite inspiration canvas`}
      />

      {hoveredPreview && loupeStyle && !isDragging ? (
        <div
          style={loupeStyle}
          className="pointer-events-none absolute top-0 left-0 z-20 w-[196px] overflow-hidden rounded-2xl border border-border/70 bg-card/95 p-1.5 shadow-xl backdrop-blur-md transition-transform duration-100 ease-out"
        >
          <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-muted/50">
            {hoveredPreview.imageUrl ? (
              <img
                src={hoveredPreview.imageUrl}
                alt={hoveredPreview.item.title || t`Inspiration preview`}
                className="size-full object-cover"
              />
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-2 px-1.5 pt-1.5 pb-0.5">
            <span className="truncate text-caption font-medium text-foreground">
              {hoveredPreview.item.title || t`Visual reference`}
            </span>
            <button
              type="button"
              aria-label={t`Add to canvas`}
              onClick={(ev) => {
                ev.stopPropagation();
                onAddToCanvas(hoveredPreview.item);
              }}
              className="pointer-events-auto inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs transition-transform hover:scale-105"
            >
              <Plus className="size-3.5" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
});
