/** Storyboard-owned subjects and locations. Names never imply shared identity. */
export type StoryboardAspectRatio = "16:9" | "9:16" | "1:1" | "4:3" | "3:4";
export type StoryboardShotSize = "远景" | "全景" | "中景" | "近景" | "特写";
export type StoryboardCameraMovement = "固定" | "推进" | "拉远" | "横移" | "跟拍" | "环绕";

export const STORYBOARD_ASPECT_RATIOS: readonly StoryboardAspectRatio[] = [
  "16:9",
  "9:16",
  "1:1",
  "4:3",
  "3:4",
];
export const STORYBOARD_SHOT_SIZES: readonly StoryboardShotSize[] = [
  "远景",
  "全景",
  "中景",
  "近景",
  "特写",
];
export const STORYBOARD_CAMERA_MOVEMENTS: readonly StoryboardCameraMovement[] = [
  "固定",
  "推进",
  "拉远",
  "横移",
  "跟拍",
  "环绕",
];

const SHOT_SIZE_ALIASES: Record<string, StoryboardShotSize> = {
  远景: "远景",
  大远景: "远景",
  全景: "全景",
  中景: "中景",
  中全景: "中景",
  近景: "近景",
  中近景: "近景",
  特写: "特写",
  大特写: "特写",
  "long shot": "远景",
  "extreme wide": "远景",
  "extreme wide shot": "远景",
  "wide shot": "远景",
  wide: "远景",
  "full shot": "全景",
  establishing: "全景",
  "establishing shot": "全景",
  "medium shot": "中景",
  medium: "中景",
  "medium close-up": "近景",
  "medium close up": "近景",
  "close shot": "近景",
  "close-up": "特写",
  "close up": "特写",
  closeup: "特写",
  "extreme close-up": "特写",
  close: "特写",
};

const CAMERA_MOVEMENT_ALIASES: Record<string, StoryboardCameraMovement> = {
  固定: "固定",
  定镜: "固定",
  静止: "固定",
  固定机位: "固定",
  推进: "推进",
  推镜: "推进",
  前推: "推进",
  慢推: "推进",
  拉远: "拉远",
  拉镜: "拉远",
  后拉: "拉远",
  横移: "横移",
  平移: "横移",
  摇镜: "横移",
  左移: "横移",
  右移: "横移",
  跟拍: "跟拍",
  跟镜: "跟拍",
  跟随: "跟拍",
  环绕: "环绕",
  环拍: "环绕",
  static: "固定",
  fixed: "固定",
  locked: "固定",
  "push in": "推进",
  "dolly in": "推进",
  "zoom in": "推进",
  push_in: "推进",
  "pull out": "拉远",
  "dolly out": "拉远",
  "zoom out": "拉远",
  pull_out: "拉远",
  pan: "横移",
  "pan left": "横移",
  "pan right": "横移",
  truck: "横移",
  "track left": "横移",
  "track right": "横移",
  track_left: "横移",
  track_right: "横移",
  follow: "跟拍",
  tracking: "跟拍",
  orbit: "环绕",
  arc: "环绕",
  "orbit around": "环绕",
};

export function normalizeStoryboardAspectRatio(
  value: unknown,
  fallback: StoryboardAspectRatio = "16:9",
): StoryboardAspectRatio {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if ((STORYBOARD_ASPECT_RATIOS as readonly string[]).includes(trimmed)) {
      return trimmed as StoryboardAspectRatio;
    }
  }
  return fallback;
}

export function normalizeStoryboardShotSize(
  value: unknown,
  fallback: StoryboardShotSize = "中景",
): StoryboardShotSize {
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (key in SHOT_SIZE_ALIASES) return SHOT_SIZE_ALIASES[key]!;
  }
  return fallback;
}

export function normalizeStoryboardCameraMovement(
  value: unknown,
  fallback: StoryboardCameraMovement = "固定",
): StoryboardCameraMovement {
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (key in CAMERA_MOVEMENT_ALIASES) return CAMERA_MOVEMENT_ALIASES[key]!;
  }
  return fallback;
}

export function storyboardAssetId(kind: StoryboardAsset["kind"], name: string): string {
  return `${kind}:${encodeURIComponent(name.trim().normalize("NFKC").toLocaleLowerCase())}`;
}

export function resolveStoryboardAssetDefaultVariantId(
  asset: Pick<StoryboardAsset, "activeVariantId" | "variants"> | undefined,
): string | undefined {
  if (!asset) return undefined;
  return asset.activeVariantId || asset.variants[0]?.id;
}

export type StoryboardAssetVariant = {
  id: string;
  name: string;
  description: string;
  prompt?: string;
  descriptionOverride?: string;
  view?: "default" | "three" | "front" | "detail";
  sceneView?: "default" | "wide" | "multi" | "top" | "detail";
  timeOfDay?: "default" | "day" | "dusk" | "night";
  imageCount?: 1 | 2 | 4;
  imageRatio?: StoryboardAspectRatio;
  inputReferences?: string[];
  history?: Array<{ id: string; path: string; nodeId?: string }>;
  referencePath?: string;
  referenceNodeId?: string;
  generationNodeId?: string;
};
export type StoryboardAsset = {
  id: string;
  ownerStoryboardId?: string;
  originAssetId?: string;
  kind: "character" | "scene";
  name: string;
  description: string;
  revision: number;
  visualStyle?: string;
  activeVariantId?: string;
  variants: StoryboardAssetVariant[];
};
export type StoryboardAssetRef = { assetId: string; variantId?: string };
export const STORYBOARD_ASSETS_STATE_KEY = "workbenchStoryboardAssets";
