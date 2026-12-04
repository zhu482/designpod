import { canvasNodeCopy } from '../locales/node-catalog';
export type CanvasNodeCreationKind = 'image' | 'text' | 'sketch' | 'storyboard' | 'video' | 'clip' | 'page' | 'presentation' | 'browser' | 'design-system' | 'table' | 'chart' | 'audio';

/** One-shot host request to create a real node through the canvas state path. */
export type CanvasNodeCreationRequest = {
  nonce: string;
  kind: CanvasNodeCreationKind;
};

export type CanvasNodeCreationOption = {
  kind: CanvasNodeCreationKind;
  label: string;
  description: string;
  icon: 'type' | 'edit' | 'gallery-horizontal' | 'artifact-page' | 'artifact-presentation' | 'artifact-image' | 'artifact-video' | 'scissors' | 'browser' | 'palette' | 'table' | 'bar-chart' | 'music';
  disabled?: boolean;
  badge?: string;
};

/**
 * The single catalogue behind every canvas "add node" entry.
 *
 * The dock and the source-handle menu intentionally consume the same records:
 * adding a node type in one place must make it discoverable everywhere.
 *
 * Menu order is by what you are placing, not by when the feature shipped:
 * assets you make (image, text, sketch), the motion pipeline
 * (storyboard, then video, then the timeline), then formatted deliverables.
 */
// All menu glyphs use Lucide's 24px grid; legacy 16px paths make equal strokes heavier.
const NODE_ICONS = {
  image: 'artifact-image',
  text: 'type',
  sketch: 'edit',
  storyboard: 'gallery-horizontal',
  video: 'artifact-video',
  clip: 'scissors',
  page: 'artifact-page',
  presentation: 'artifact-presentation',
  browser: 'browser',
  'design-system': 'palette',
  table: 'table',
  chart: 'bar-chart',
  audio: 'music',
} as const satisfies Record<CanvasNodeCreationKind, CanvasNodeCreationOption['icon']>;

export function canvasNodeIconName(kind: CanvasNodeCreationKind): CanvasNodeCreationOption['icon'] {
  return NODE_ICONS[kind];
}

export const CANVAS_NODE_MENU_GROUPS: readonly (readonly CanvasNodeCreationKind[])[] = [
  ['image', 'text', 'sketch'],
  ['storyboard', 'video', 'clip'],
  ['page', 'presentation', 'browser'],
];

export function canvasNodeCreationOptions(locale?: string | null): readonly CanvasNodeCreationOption[] {
  const copy = canvasNodeCopy(locale);
  return CANVAS_NODE_MENU_GROUPS.flat().map((kind) => ({
    kind,
    label: copy[kind].label,
    description: copy[kind].description,
    icon: NODE_ICONS[kind],
  }));
}

/** Historical Chinese catalogue. Live menus use canvasNodeCreationOptions(locale). */
export const CANVAS_NODE_CREATION_OPTIONS: readonly CanvasNodeCreationOption[] = canvasNodeCreationOptions('zh-CN');

export function canvasNodeDefaultTitle(
  locale: string | null | undefined,
  kind: CanvasNodeCreationKind | 'artifact',
  artifactFormat?: 'html' | 'presentation',
): string {
  const resolved = (kind === 'page' || kind === 'artifact') && artifactFormat === 'presentation'
    ? 'presentation'
    : kind === 'artifact' ? 'page' : kind;
  return canvasNodeCopy(locale)[resolved].defaultTitle;
}

const NON_CONSUMING_TARGET_KINDS: readonly CanvasNodeCreationKind[] = ['sketch', 'browser', 'design-system'];
const CLIP_COMPATIBLE_SOURCES = new Set<string>(['image', 'video', 'clip', 'imageAsset', 'visual', 'imageGroup', 'organizationGroup']);

const CANVAS_NODE_DOWNSTREAM_EXCLUSIONS: Partial<Record<CanvasNodeCreationKind, readonly CanvasNodeCreationKind[]>> = {
  image: NON_CONSUMING_TARGET_KINDS,
  video: NON_CONSUMING_TARGET_KINDS,
  clip: NON_CONSUMING_TARGET_KINDS,
  text: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  sketch: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  page: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  presentation: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  browser: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  'design-system': [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  table: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  chart: [...NON_CONSUMING_TARGET_KINDS, 'clip'],
  audio: NON_CONSUMING_TARGET_KINDS,
  storyboard: ['storyboard', ...NON_CONSUMING_TARGET_KINDS, 'clip'],
};

/** Node kinds that must not be created or connected downstream of a source kind. */
export function excludedCanvasDownstreamKinds(sourceKind: CanvasNodeCreationKind) {
  return CANVAS_NODE_DOWNSTREAM_EXCLUSIONS[sourceKind] || NON_CONSUMING_TARGET_KINDS;
}

/** Human-readable rejection reason when a proposed source -> target edge is unsupported. */
export function canvasConnectionRejectionReason(
  sourceKind: string | undefined,
  targetKind: string | undefined,
): string | null {
  if (!targetKind) return null;
  if (targetKind === 'sketch') {
    return '白板卡片暂不支持连入上游内容，可从白板向右连出给其他卡片';
  }
  if (targetKind === 'browser') {
    return '浏览器卡片暂不支持连入上游内容，可从浏览器向右连出给其他卡片';
  }
  if (!sourceKind) return null;
  if (sourceKind === 'storyboard' && targetKind === 'storyboard') {
    return '镜头脚本暂不支持连入另一张镜头脚本';
  }
  if (targetKind === 'clip' && !CLIP_COMPATIBLE_SOURCES.has(sourceKind)) {
    return '剪辑时间线仅支持连入图片、视频或剪辑成片';
  }
  return null;
}

/** Shared guard for source menus and direct React Flow connections. */
export function isCanvasNodeConnectionAllowed(
  sourceKind: string | undefined,
  targetKind: string | undefined,
) {
  return canvasConnectionRejectionReason(sourceKind, targetKind) === null;
}
