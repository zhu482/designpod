import {
  CAMERA_MOVEMENT_PUSH,
  SHOT_SIZE_CLOSE,
  SHOT_SIZE_EXTREME_WIDE,
  SHOT_SIZE_MEDIUM,
  SHOT_SIZE_WIDE,
  STORYBOARD_CAMERA_MOVEMENTS,
  STORYBOARD_SHOT_SIZES,
} from "../../locales/storyboard-enums";
import { storyboardNodeCopy } from "../../locales/storyboard-node";
import { useCanvasLocale } from "../../platform/canvas-locale";
import type {
  StoryboardCameraMovement,
  StoryboardPlan,
  StoryboardShot,
  StoryboardShotSize,
} from "../storyboard-card";
import type { VideoCameraMove, VideoCameraMoveId, VideoCameraShot } from "../video-camera-move";
import { DEFAULT_VIDEO_CAMERA_MOVE } from "../video-camera-move";

export function useStoryboardCopy() {
  return storyboardNodeCopy(useCanvasLocale());
}

export const SHOT_SIZES = STORYBOARD_SHOT_SIZES;

const STORYBOARD_TO_VIDEO_MOVE: Partial<Record<StoryboardCameraMovement, VideoCameraMoveId>> = {
  推进: "push_in",
  拉远: "pull_out",
  横移: "track_right",
  跟拍: "track_right",
  环绕: "orbit_right",
};

export function storyboardShotToVideoCameraMove(shot: StoryboardShot): VideoCameraMove | undefined {
  if (shot.cameraMove) return shot.cameraMove;
  const move = STORYBOARD_TO_VIDEO_MOVE[shot.cameraMovement];
  if (!move) return undefined;
  const videoShot: VideoCameraShot =
    shot.shotSize === SHOT_SIZE_EXTREME_WIDE || shot.shotSize === SHOT_SIZE_WIDE
      ? "wide"
      : shot.shotSize === SHOT_SIZE_MEDIUM
        ? "medium"
        : "close";
  return { ...DEFAULT_VIDEO_CAMERA_MOVE, move, shot: videoShot };
}

export function videoMoveToStoryboardMovement(move: VideoCameraMoveId): StoryboardCameraMovement {
  if (move === "push_in" || move === "zoom_in") return CAMERA_MOVEMENT_PUSH;
  if (move === "pull_out" || move === "zoom_out" || move === "dolly_zoom")
    return STORYBOARD_CAMERA_MOVEMENTS[2];
  if (move === "orbit_left" || move === "orbit_right") return STORYBOARD_CAMERA_MOVEMENTS[5];
  if (move === "crane_up" || move === "crane_down") return STORYBOARD_CAMERA_MOVEMENTS[4];
  return STORYBOARD_CAMERA_MOVEMENTS[3];
}

export function videoShotToStoryboardShotSize(shot: VideoCameraShot): StoryboardShotSize {
  if (shot === "wide") return SHOT_SIZE_EXTREME_WIDE;
  if (shot === "close") return SHOT_SIZE_CLOSE;
  return SHOT_SIZE_MEDIUM;
}

export type StoryboardEntryMode = "generate" | "edit";
export type StoryboardViewMode = "board" | "list";

export function patchShot(
  plan: StoryboardPlan,
  shotId: string,
  patch: Partial<StoryboardShot>,
): StoryboardPlan {
  return {
    ...plan,
    shots: plan.shots.map((shot) => (shot.id === shotId ? { ...shot, ...patch } : shot)),
  };
}

export function clampDuration(sec: number): number {
  return Math.min(30, Math.max(1, Math.round(sec)));
}
