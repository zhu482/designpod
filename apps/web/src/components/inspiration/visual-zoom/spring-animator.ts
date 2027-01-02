import type { PromptGalleryListItem } from "@designpod/canvas-contracts/inspiration";
import type { TileLayout } from "./layout-engine";

export type TileAnimPhase = "entering" | "active" | "exiting";

export interface AnimatedTile {
  readonly id: string;
  item: PromptGalleryListItem;
  phase: TileAnimPhase;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  scaleVel: number;
  opacity: number;
  targetX: number;
  targetY: number;
  targetW: number;
  targetH: number;
  targetScale: number;
  targetOpacity: number;
  dominantHex: string | null;
  delayMs: number;
  elapsedMs: number;
}

export type LayoutTransitionKind = "filter" | "append" | "instant";

export interface CameraViewRect {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly radius: number;
}

/**
 * 2D world-space FLIP + radial scatter/gather physics animator for the infinite poster wall.
 */
export class GallerySpringAnimator {
  private tiles = new Map<string, AnimatedTile>();
  private loadingPulse = false;
  private settled = true;

  public getTiles(): IterableIterator<AnimatedTile> {
    return this.tiles.values();
  }

  public get size(): number {
    return this.tiles.size;
  }

  public isSettled(): boolean {
    return this.settled;
  }

  public setLoadingPulse(loading: boolean): void {
    if (this.loadingPulse === loading) return;
    this.loadingPulse = loading;
    this.settled = false;
  }

  public reset(): void {
    this.tiles.clear();
    this.settled = true;
  }

  public applyTiles(
    tiles: readonly TileLayout[],
    itemById: ReadonlyMap<string, PromptGalleryListItem>,
    kind: LayoutTransitionKind,
    view: CameraViewRect,
  ): void {
    const nextIds = new Set<string>();
    const maxDelay = kind === "filter" ? 140 : kind === "append" ? 65 : 0;
    const normRadius = Math.max(400, view.radius);

    for (const tile of tiles) {
      const item = itemById.get(tile.id);
      if (!item) continue;
      nextIds.add(tile.id);

      const existing = this.tiles.get(tile.id);
      if (existing) {
        existing.item = item;
        existing.phase = "active";
        existing.dominantHex = tile.dominantHex;
        existing.targetX = tile.x;
        existing.targetY = tile.y;
        existing.targetW = tile.w;
        existing.targetH = tile.h;
        existing.targetScale = 1;
        existing.targetOpacity = 1;
        existing.delayMs = 0;
        existing.elapsedMs = 0;

        if (kind === "instant") {
          existing.x = tile.x;
          existing.y = tile.y;
          existing.w = tile.w;
          existing.h = tile.h;
          existing.scale = 1;
          existing.opacity = 1;
        }
      } else {
        const isInView =
          tile.x + tile.w >= view.minX - 240 &&
          tile.x <= view.maxX + 240 &&
          tile.y + tile.h >= view.minY - 240 &&
          tile.y <= view.maxY + 240;
        const instant = kind === "instant" || !isInView;

        const cx = tile.x + tile.w * 0.5;
        const cy = tile.y + tile.h * 0.5;
        const dist = Math.hypot(cx - view.centerX, cy - view.centerY);
        const distNorm = Math.min(1, dist / normRadius);
        const delayMs = instant ? 0 : Math.round(distNorm * maxDelay);

        const pull = instant ? 0 : kind === "filter" ? 0.08 : 0.02;
        const startX = tile.x - (cx - view.centerX) * pull;
        const startY = tile.y - (cy - view.centerY) * pull;

        this.tiles.set(tile.id, {
          id: tile.id,
          item,
          phase: instant ? "active" : "entering",
          x: startX,
          y: startY,
          w: tile.w,
          h: tile.h,
          scale: instant ? 1 : 0.84,
          scaleVel: 0,
          opacity: instant ? 1 : 0,
          targetX: tile.x,
          targetY: tile.y,
          targetW: tile.w,
          targetH: tile.h,
          targetScale: 1,
          targetOpacity: 1,
          dominantHex: tile.dominantHex,
          delayMs,
          elapsedMs: 0,
        });
      }
    }

    for (const [id, tile] of this.tiles) {
      if (nextIds.has(id)) continue;

      const isVisible =
        tile.x + tile.w >= view.minX - 180 &&
        tile.x <= view.maxX + 180 &&
        tile.y + tile.h >= view.minY - 180 &&
        tile.y <= view.maxY + 180;
      if (kind === "instant" || !isVisible || tile.phase === "exiting") {
        if (kind === "instant" || !isVisible) {
          this.tiles.delete(id);
        }
        continue;
      }

      const cx = tile.x + tile.w * 0.5;
      const cy = tile.y + tile.h * 0.5;
      const dist = Math.hypot(cx - view.centerX, cy - view.centerY);
      const distNorm = Math.min(1, dist / normRadius);

      tile.phase = "exiting";
      tile.targetScale = 0.72;
      tile.targetOpacity = 0;
      tile.delayMs = Math.round(distNorm * 65);
      tile.elapsedMs = 0;
    }

    this.settled = kind === "instant" && !this.loadingPulse;
  }

  public step(dtMs: number): boolean {
    if (this.settled) return false;
    const clampedDt = Math.min(48, Math.max(1, dtMs));
    const dtSec = clampedDt * 0.001;
    const posFactor = 1 - Math.exp(-clampedDt * 0.017);
    const alphaFactor = 1 - Math.exp(-clampedDt * 0.02);
    const exitFactor = 1 - Math.exp(-clampedDt * 0.026);
    // Crisp lightly-underdamped spring for entering/active scale (gentle ~2.5% organic overshoot)
    const stiffness = 360;
    const damping = 26;

    let stillAnimating = false;
    const toDelete: string[] = [];

    for (const tile of this.tiles.values()) {
      if (tile.delayMs > 0) {
        tile.elapsedMs += clampedDt;
        if (tile.elapsedMs < tile.delayMs) {
          stillAnimating = true;
          continue;
        }
      }

      const desiredScale = tile.phase === "active" && this.loadingPulse ? 0.965 : tile.targetScale;
      const desiredOpacity =
        tile.phase === "active" && this.loadingPulse ? 0.76 : tile.targetOpacity;

      const fAlpha = tile.phase === "exiting" ? exitFactor : alphaFactor;

      tile.x += (tile.targetX - tile.x) * posFactor;
      tile.y += (tile.targetY - tile.y) * posFactor;
      tile.w += (tile.targetW - tile.w) * posFactor;
      tile.h += (tile.targetH - tile.h) * posFactor;

      if (tile.phase === "exiting") {
        tile.scale += (desiredScale - tile.scale) * exitFactor;
        tile.scaleVel = 0;
      } else {
        const force = (desiredScale - tile.scale) * stiffness;
        const accel = force - tile.scaleVel * damping;
        tile.scaleVel += accel * dtSec;
        tile.scale += tile.scaleVel * dtSec;
      }

      tile.opacity += (desiredOpacity - tile.opacity) * fAlpha;

      const settled =
        Math.abs(tile.targetX - tile.x) < 0.5 &&
        Math.abs(tile.targetY - tile.y) < 0.5 &&
        Math.abs(tile.targetW - tile.w) < 0.5 &&
        Math.abs(tile.targetH - tile.h) < 0.5 &&
        Math.abs(desiredScale - tile.scale) < 0.003 &&
        Math.abs(tile.scaleVel) < 0.02 &&
        Math.abs(desiredOpacity - tile.opacity) < 0.008;

      if (settled) {
        tile.x = tile.targetX;
        tile.y = tile.targetY;
        tile.w = tile.targetW;
        tile.h = tile.targetH;
        tile.scale = desiredScale;
        tile.scaleVel = 0;
        tile.opacity = desiredOpacity;

        if (tile.phase === "exiting") {
          toDelete.push(tile.id);
        } else if (tile.phase === "entering") {
          tile.phase = "active";
        }
      } else {
        stillAnimating = true;
      }
    }

    for (const id of toDelete) {
      this.tiles.delete(id);
    }

    this.settled = !stillAnimating;
    return stillAnimating;
  }

  public getTile(id: string): AnimatedTile | undefined {
    return this.tiles.get(id);
  }
}

export function hitTestAnimatedTiles(
  animator: GallerySpringAnimator,
  worldX: number,
  worldY: number,
): AnimatedTile | null {
  let hit: AnimatedTile | null = null;
  for (const tile of animator.getTiles()) {
    if (tile.phase === "exiting" || tile.opacity < 0.15) continue;
    if (
      worldX >= tile.x &&
      worldX <= tile.x + tile.w &&
      worldY >= tile.y &&
      worldY <= tile.y + tile.h
    ) {
      hit = tile;
    }
  }
  return hit;
}

export type { TileLayout };
