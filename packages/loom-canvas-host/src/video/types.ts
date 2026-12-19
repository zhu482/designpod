import { tHost } from "../locale-utils";

export type LoomVideoAssetsTab = "media" | "text" | "captions";

export type LoomVideoTrackKind = "video" | "text" | "audio";
export type LoomVideoClipKind = "video" | "image" | "audio" | "text";

export type LoomVideoFilterPreset =
  | "none"
  | "cinema"
  | "warm"
  | "cool"
  | "bw"
  | "vivid"
  | "fade"
  | "vintage";

export type LoomVideoBlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten";

export type LoomVideoTransitionKind =
  | "none"
  | "fade"
  | "dissolve"
  | "slide-left"
  | "slide-right"
  | "slide-up"
  | "slide-down"
  | "zoom-in"
  | "zoom-out";

export type LoomVideoGuideMode = "none" | "grid" | "safe-9-16";

export interface LoomVideoTransform {
  /** Frame-relative center offset percentage (-100..100). */
  x: number;
  /** Frame-relative center offset percentage (-100..100). */
  y: number;
  /** Uniform scale multiplier (0.1..4). */
  scale: number;
  /** Degrees (-180..180). */
  rotation: number;
  /** Opacity (0..1). */
  opacity: number;
  flipH: boolean;
  flipV: boolean;
  fit: "contain" | "cover";
  /** Corner radius in preview/canvas pixels (0..120). */
  borderRadius: number;
  blendMode: LoomVideoBlendMode;
}

export interface LoomVideoCrop {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface LoomVideoColorAdjustments {
  /** -100..100 (0 = neutral). */
  brightness: number;
  /** -100..100 (0 = neutral). */
  contrast: number;
  /** -100..100 (0 = neutral). */
  saturation: number;
  /** -100..100 (0 = neutral). */
  exposure: number;
  /** -100..100 (negative = cool, positive = warm). */
  temperature: number;
  /** 0..24 px. */
  blur: number;
  /** 0..100%. */
  vignette: number;
}

export interface LoomVideoTextStyle {
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: 400 | 500 | 600 | 700 | 800;
  italic: boolean;
  align: "left" | "center" | "right";
  color: string;
  letterSpacing: number;
  lineHeight: number;
  strokeColor: string;
  strokeWidth: number;
  shadowEnabled: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  backgroundPaddingX: number;
  backgroundPaddingY: number;
  backgroundRadius: number;
}

export interface LoomVideoClip {
  id: string;
  trackId: string;
  kind: LoomVideoClipKind;
  name: string;
  /** Workspace-relative file path (empty for pure text clips). */
  path: string;
  mimeType: string;
  /** Timeline start time in seconds. */
  start: number;
  /** Source in-point in seconds. */
  sourceIn: number;
  /** Visible duration on the timeline in seconds. */
  duration: number;
  /** Intrinsic media duration in seconds, if known. */
  sourceDuration?: number | undefined;
  /** Native pixel size of the source media, if known. */
  intrinsicWidth?: number | undefined;
  intrinsicHeight?: number | undefined;
  /** Playback rate (0.25..4). */
  playbackRate: number;
  loop: boolean;
  /** Volume multiplier (0..2). */
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  transform: LoomVideoTransform;
  crop: LoomVideoCrop;
  filterPreset: LoomVideoFilterPreset;
  color: LoomVideoColorAdjustments;
  transitionIn: LoomVideoTransitionKind;
  transitionInDuration: number;
  transitionOut: LoomVideoTransitionKind;
  transitionOutDuration: number;
  textStyle?: LoomVideoTextStyle | undefined;
}

export interface LoomVideoTrack {
  id: string;
  kind: LoomVideoTrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  solo: boolean;
}

export interface LoomVideoSettings {
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  backgroundColor: string;
  guide: LoomVideoGuideMode;
}

export interface LoomVideoProject {
  version: 2;
  id: string;
  title: string;
  settings: LoomVideoSettings;
  tracks: LoomVideoTrack[];
  clips: LoomVideoClip[];
  timelineFingerprint?: string | undefined;
  manifestClipIds?: readonly string[] | undefined;
}

export type LoomVideoExportFormat = "mp4" | "webm" | "png";
export type LoomVideoExportQuality = "low" | "medium" | "high" | "ultra";

export interface LoomVideoExportOptions {
  format: LoomVideoExportFormat;
  quality: LoomVideoExportQuality;
  fps: 24 | 30 | 60;
  width: number;
  height: number;
  includeAudio: boolean;
  stillTime?: number | undefined;
}

export interface LoomVideoExportJobStatus {
  ok: boolean;
  jobId: string;
  status: "queued" | "running" | "complete" | "failed" | "cancelled";
  progress: number;
  exportedPath?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  duration?: number | undefined;
  size?: number | undefined;
  error?: string | undefined;
}

export interface FilterPresetMeta {
  id: LoomVideoFilterPreset;
  labelZh: string;
  labelEn: string;
  cssFilter: string;
  swatchColor: string;
}

export const FILTER_PRESETS: readonly FilterPresetMeta[] = [
  { id: "none", labelZh: "原片", labelEn: "Original", cssFilter: "", swatchColor: "#9ca3af" },
  {
    id: "cinema",
    labelZh: "电影感",
    labelEn: "Cinema",
    cssFilter: "contrast(1.12) saturate(0.88) brightness(0.96)",
    swatchColor: "#475569",
  },
  {
    id: "warm",
    labelZh: "暖阳",
    labelEn: "Warm",
    cssFilter: "sepia(0.18) saturate(1.16) brightness(1.03)",
    swatchColor: "#d97706",
  },
  {
    id: "cool",
    labelZh: "清冷",
    labelEn: "Cool",
    cssFilter: "hue-rotate(8deg) saturate(0.92) contrast(1.06) brightness(1.01)",
    swatchColor: "#2563eb",
  },
  {
    id: "bw",
    labelZh: "黑白",
    labelEn: "Mono",
    cssFilter: "grayscale(1) contrast(1.14)",
    swatchColor: "#141518",
  },
  {
    id: "vivid",
    labelZh: "鲜明",
    labelEn: "Vivid",
    cssFilter: "saturate(1.32) contrast(1.08) brightness(1.02)",
    swatchColor: "#db2777",
  },
  {
    id: "fade",
    labelZh: "褪色",
    labelEn: "Fade",
    cssFilter: "contrast(0.86) brightness(1.06) saturate(0.82)",
    swatchColor: "#a8a29e",
  },
  {
    id: "vintage",
    labelZh: "复古",
    labelEn: "Vintage",
    cssFilter: "sepia(0.32) contrast(1.04) brightness(0.95) saturate(0.85)",
    swatchColor: "#92400e",
  },
] as const;

export interface AspectRatioPreset {
  id: string;
  label: string;
  ratio: number;
  width1080: number;
  height1080: number;
}

export const ASPECT_RATIO_PRESETS: readonly AspectRatioPreset[] = [
  { id: "16:9", label: "16:9", ratio: 16 / 9, width1080: 1920, height1080: 1080 },
  { id: "9:16", label: "9:16", ratio: 9 / 16, width1080: 1080, height1080: 1920 },
  { id: "1:1", label: "1:1", ratio: 1, width1080: 1080, height1080: 1080 },
  { id: "4:3", label: "4:3", ratio: 4 / 3, width1080: 1440, height1080: 1080 },
  { id: "4:5", label: "4:5", ratio: 4 / 5, width1080: 1080, height1080: 1350 },
  { id: "21:9", label: "21:9", ratio: 21 / 9, width1080: 2520, height1080: 1080 },
];

export interface TextStylePresetMeta {
  id: string;
  labelZh: string;
  labelEn: string;
  previewTextZh: string;
  previewTextEn: string;
  defaultY: number;
  style: LoomVideoTextStyle;
}

export const DEFAULT_TEXT_STYLE: LoomVideoTextStyle = {
  get text() {
    return tHost("输入文字", "Enter text");
  },
  fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif',
  fontSize: 48,
  fontWeight: 600,
  italic: false,
  align: "center",
  color: "#ffffff",
  letterSpacing: 0,
  lineHeight: 1.3,
  strokeColor: "#141518",
  strokeWidth: 0,
  shadowEnabled: true,
  backgroundColor: "#141518",
  backgroundOpacity: 0,
  backgroundPaddingX: 20,
  backgroundPaddingY: 10,
  backgroundRadius: 12,
};

export const TEXT_STYLE_PRESETS: readonly TextStylePresetMeta[] = [
  {
    id: "cinema-subtitle",
    labelZh: "电影字幕",
    labelEn: "Cinema Subtitle",
    previewTextZh: "这一刻，画面开始流动",
    previewTextEn: "Every frame tells a story",
    defaultY: 36,
    style: {
      ...DEFAULT_TEXT_STYLE,
      get text() {
        return tHost("这一刻，画面开始流动", "Every frame tells a story");
      },
      fontSize: 38,
      fontWeight: 500,
      color: "#fef3c7",
      letterSpacing: 2,
      strokeColor: "#141518",
      strokeWidth: 2,
      shadowEnabled: true,
      backgroundOpacity: 0,
    },
  },
  {
    id: "hero-title",
    labelZh: "醒目大标题",
    labelEn: "Hero Title",
    previewTextZh: "主标题文案",
    previewTextEn: "HERO TITLE",
    defaultY: 0,
    style: {
      ...DEFAULT_TEXT_STYLE,
      get text() {
        return tHost("主标题文案", "HERO TITLE");
      },
      fontSize: 78,
      fontWeight: 800,
      color: "#ffffff",
      letterSpacing: -1,
      strokeWidth: 0,
      shadowEnabled: true,
      backgroundOpacity: 0,
    },
  },
  {
    id: "lower-third",
    labelZh: "底部说明条",
    labelEn: "Lower Third",
    previewTextZh: "章节导语 · 关键亮点",
    previewTextEn: "Chapter 01 · Key Takeaway",
    defaultY: 32,
    style: {
      ...DEFAULT_TEXT_STYLE,
      get text() {
        return tHost("章节导语 · 关键亮点", "Chapter 01 · Key Takeaway");
      },
      fontSize: 34,
      fontWeight: 600,
      color: "#ffffff",
      shadowEnabled: false,
      backgroundColor: "#141518",
      backgroundOpacity: 0.78,
      backgroundPaddingX: 24,
      backgroundPaddingY: 10,
      backgroundRadius: 999,
    },
  },
  {
    id: "editorial-serif",
    labelZh: "文艺宋体",
    labelEn: "Editorial Serif",
    previewTextZh: "光影之间，留白呼吸",
    previewTextEn: "Quiet Editorial Frame",
    defaultY: 0,
    style: {
      ...DEFAULT_TEXT_STYLE,
      get text() {
        return tHost("光影之间，留白呼吸", "Quiet Editorial Frame");
      },
      fontFamily: '"Songti SC", "Noto Serif SC", Georgia, serif',
      fontSize: 54,
      fontWeight: 600,
      color: "#ffffff",
      letterSpacing: 3,
      shadowEnabled: true,
    },
  },
  {
    id: "minimal-badge",
    labelZh: "极简角标",
    labelEn: "Minimal Badge",
    previewTextZh: "DESIGN STUDIO",
    previewTextEn: "DESIGN STUDIO",
    defaultY: -36,
    style: {
      ...DEFAULT_TEXT_STYLE,
      text: "DESIGN STUDIO",
      fontFamily: '"SF Mono", ui-monospace, monospace',
      fontSize: 26,
      fontWeight: 600,
      color: "#141518",
      letterSpacing: 3,
      shadowEnabled: false,
      backgroundColor: "#ffffff",
      backgroundOpacity: 0.92,
      backgroundPaddingX: 18,
      backgroundPaddingY: 8,
      backgroundRadius: 999,
    },
  },
  {
    id: "card-tag",
    labelZh: "卡片标签",
    labelEn: "Card Tag",
    previewTextZh: "重点提示",
    previewTextEn: "Highlight",
    defaultY: 28,
    style: {
      ...DEFAULT_TEXT_STYLE,
      get text() {
        return tHost("重点提示", "Highlight");
      },
      fontSize: 36,
      fontWeight: 700,
      color: "#141518",
      shadowEnabled: false,
      backgroundColor: "#f0b699",
      backgroundOpacity: 0.95,
      backgroundPaddingX: 20,
      backgroundPaddingY: 9,
      backgroundRadius: 12,
    },
  },
] as const;

export const DEFAULT_TRANSFORM: LoomVideoTransform = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
  flipH: false,
  flipV: false,
  fit: "contain",
  borderRadius: 0,
  blendMode: "normal",
};

export const DEFAULT_CROP: LoomVideoCrop = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export const DEFAULT_COLOR: LoomVideoColorAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  blur: 0,
  vignette: 0,
};
