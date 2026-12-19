/**
 * Central backend capability switches for modular chat visual enhancements.
 *
 * Either capability can be unplugged cleanly from the backend without affecting
 * legacy chat, AskCard, or canvas whiteboard flows — either by flipping its
 * default below to `false` or by listing its key in `DESIGNPOD_DISABLE_CHAT_FEATURES`
 * (comma-separated, e.g. `DESIGNPOD_DISABLE_CHAT_FEATURES=ask-outline,streaming-diagram`).
 */
export const CHAT_VISUAL_FEATURES = {
  /** Interactive editable outline inside `ask_user` (`outline` schema + prompt guidance). */
  askOutline: true,
  /** Live node-by-node streaming ` ```diagram ` blocks in chat + whiteboard draw chat sync. */
  streamingDiagram: true,
} as const;

export type ChatVisualFeatureKey = "ask-outline" | "streaming-diagram";

function parseDisabledFeatures(raw: string | undefined): ReadonlySet<string> {
  if (!raw?.trim()) return new Set();
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** True when the backend exposes the `ask_user.outline` editable-skeleton capability. */
export function isAskOutlineBackendEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (!CHAT_VISUAL_FEATURES.askOutline) return false;
  return !parseDisabledFeatures(env.DESIGNPOD_DISABLE_CHAT_FEATURES).has("ask-outline");
}

/** True when the backend enables live streaming ` ```diagram ` blocks & whiteboard chat streaming. */
export function isStreamingDiagramBackendEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (!CHAT_VISUAL_FEATURES.streamingDiagram) return false;
  return !parseDisabledFeatures(env.DESIGNPOD_DISABLE_CHAT_FEATURES).has("streaming-diagram");
}
