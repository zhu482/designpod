import {
  expression,
  expressionDuration,
  eyesPath,
  loadingDuration,
  loadingPath,
  type Pose,
  staticPath,
} from "./loom-motion";

export const DESIGNPOD_LOGO_PATH: string = staticPath;
export const DESIGNPOD_LOGO_VIEW_BOX = "0 0 430 166";

const outline = `<path fill="currentColor" fill-rule="evenodd" d="${staticPath}"/>`;
const staticSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${DESIGNPOD_LOGO_VIEW_BOX}" role="img" aria-label="DesignPod">${outline}</svg>`;
let loadingSvg: string | undefined;

let eyeMotion: { duration: number; keyTimes: string; values: string } | undefined;

/** Returns the SVG keyframe data for a single V9 eye expression cycle. */
export function getLoomEyeMotion(): { duration: number; keyTimes: string; values: string } {
  if (eyeMotion) return eyeMotion;
  const times = [
    ...new Set([
      0,
      0.38,
      0.95,
      1.37,
      1.88,
      2.02,
      2.042,
      2.16,
      2.172,
      2.182,
      2.194,
      2.512,
      2.534,
      expressionDuration,
      ...Array.from({ length: 106 }, (_, i) => i / 40),
    ]),
  ].sort((a, b) => a - b);
  eyeMotion = {
    duration: expressionDuration,
    keyTimes: times.map((t) => (t / expressionDuration).toFixed(7)).join(";"),
    values: times.map((t) => eyesPath(expression(t))).join(";"),
  };
  return eyeMotion;
}

/** Builds a deformed Loom outline path for interactive blink or gaze poses. */
export function createLoomMarkPath(pose?: Pose): string {
  return eyesPath(pose);
}

/** Builds the standalone static or animated Loom SVG markup. */
export function createLoomLogoSvg(animated = false): string {
  if (!animated) return staticSvg;
  if (loadingSvg) return loadingSvg;
  const times = [
    ...new Set([
      0,
      0.12,
      0.66,
      2.42,
      3.12,
      4.04,
      4.5,
      loadingDuration,
      ...Array.from({ length: 185 }, (_, i) => i / 40).filter((t) => t < 2.42 || t > 3.12),
    ]),
  ].sort((a, b) => a - b);
  loadingSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${DESIGNPOD_LOGO_VIEW_BOX}" role="img" aria-label="DesignPod"><style>.loom-still{display:none}@media(prefers-reduced-motion:reduce){.loom-live{display:none}.loom-still{display:inline}}</style><path class="loom-live" fill="currentColor" fill-rule="evenodd" d="${staticPath}"><animate attributeName="d" dur="${loadingDuration}s" repeatCount="indefinite" calcMode="linear" keyTimes="${times.map((t) => (t / loadingDuration).toFixed(7)).join(";")}" values="${times.map((t) => loadingPath(t)).join(";")}"/></path><path class="loom-still" fill="currentColor" fill-rule="evenodd" d="${staticPath}"/></svg>`;
  return loadingSvg;
}
