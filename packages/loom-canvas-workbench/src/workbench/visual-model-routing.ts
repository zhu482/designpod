import { canvasImageModelId, nativeImageModelId } from '@designpod/canvas-contracts';
import type { VisualModel } from './model/canvas-domain';
import { isCanvasMediaProviderEnabled } from '../platform/media-policy';
import {
  getCanvasMediaSnapshot,
  type CanvasMediaModel,
  type CanvasMediaSnapshot,
} from '../platform/media-catalog';

export function normalizeVisualModelId(model: string | undefined): string | undefined {
  const trimmed = model?.trim();
  if (!trimmed) return undefined;
  return canvasImageModelId(trimmed);
}

function supportsImageEditModel(entry: CanvasMediaModel): boolean {
  return entry.imageCapabilities?.imageEdit === true || entry.caps.includes('i2i');
}

export function isVisualModelEnabled(model: string): boolean {
  const normalized = normalizeVisualModelId(model);
  if (!normalized || normalized === 'gpt2' || normalized === 'gemini') return false;
  if (normalized === 'codex-gpt2') return isCanvasMediaProviderEnabled('codex');
  const entry = getCanvasMediaSnapshot().image.find(item => item.id === normalized);
  return Boolean(entry && isCanvasMediaProviderEnabled(entry.provider));
}

export function defaultVisualModel(): VisualModel {
  return resolveVisualModelSelection(undefined, getCanvasMediaSnapshot());
}

function isHealthyModel(entry: CanvasMediaModel): boolean {
  return entry.health?.status !== 'degraded';
}

/** Select from discovered models before submission; keep a usable explicit choice. */
export function resolveVisualModelSelection(
  current: string | undefined,
  catalog: CanvasMediaSnapshot,
): VisualModel {
  const normalized = normalizeVisualModelId(current);
  if (!catalog.ready || !catalog.image.length) return normalized || 'codex-gpt2';
  if (normalized && catalog.image.some(model => model.id === normalized)) return normalized;
  const healthy = catalog.image.filter(isHealthyModel);
  const pool = healthy.length > 0 ? healthy : catalog.image;
  return (pool.find(model => model.default) ?? pool[0]!).id;
}

/**
 * Resolve an enabled image-edit capable canvas model for annotated/reference edits.
 * Normalizes native IDs (e.g. `codex-gpt-image-2` -> `codex-gpt2`), rejects non-image
 * provenance labels (e.g. `upload`, `video-editor`) or t2i-only / disabled models, prefers
 * healthy providers, and falls back to an enabled image-edit model from the live catalog.
 */
export function resolveImageEditVisualModel(
  preferred: string | undefined,
  catalog: CanvasMediaSnapshot = getCanvasMediaSnapshot(),
): VisualModel {
  const normalized = normalizeVisualModelId(preferred);
  if (!catalog.ready || !catalog.image.length) {
    return normalized && isVisualModelEnabled(normalized) ? normalized : 'codex-gpt2';
  }
  const enabled = catalog.image.filter(item => isCanvasMediaProviderEnabled(item.provider));
  const editable = enabled.filter(supportsImageEditModel);
  const healthyEditable = editable.filter(isHealthyModel);
  if (normalized) {
    const matched = enabled.find(item => item.id === normalized);
    if (matched && supportsImageEditModel(matched) && (isHealthyModel(matched) || healthyEditable.length === 0)) {
      return matched.id;
    }
  }
  const pool = healthyEditable.length > 0 ? healthyEditable : editable;
  const defaultEditable = pool.find(item => item.default);
  if (defaultEditable) return defaultEditable.id;
  if (pool[0]) return pool[0].id;
  return resolveVisualModelSelection(undefined, catalog);
}

/** Shared media endpoint IDs for the existing visual picker choices. */
export function visualModelToNativeMediaModel(model: VisualModel): string {
  const normalized = normalizeVisualModelId(model) ?? '';
  if (!isVisualModelEnabled(normalized)) throw new Error('This media provider is disabled by the product configuration');
  return nativeImageModelId(normalized);
}

/** Preserve the source's billing/provider choice; availability and auth errors
 * belong to submission, never to a silent provider fallback here. Historical
 * images without a recognized source use the current card's visible choice. */
export function resolveCompanionVisualModel(
  sourceModel: string | undefined,
  visibleModel: VisualModel,
): VisualModel {
  const normalized = normalizeVisualModelId(sourceModel);
  if (normalized) return normalized;
  return normalizeVisualModelId(visibleModel) ?? visibleModel;
}
