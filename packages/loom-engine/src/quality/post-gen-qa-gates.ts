export type PostGenQaPipeline = "artifactVisual" | "posterQuality" | "textLightQa";

export const POST_GEN_QA_DEFAULTS: Readonly<Record<PostGenQaPipeline, boolean>> = {
  artifactVisual: false,
  posterQuality: false,
  textLightQa: false,
};

const DISABLE_TOKENS = new Set(["0", "false", "off", "none"]);
const ENABLE_ALL_TOKENS = new Set(["1", "true", "all"]);

/**
 * Centralized switchboard controlling post-generation secondary QA and auto-repair loops.
 * All pipelines default to `false` until explicitly opted in via `LOOM_ENABLE_POST_GEN_QA`
 * (e.g. `"all"`, `"artifactVisual"`, or `"posterQuality,textLightQa"`).
 */
export function isPostGenQaEnabled(
  pipeline: PostGenQaPipeline,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const raw = env.LOOM_ENABLE_POST_GEN_QA?.trim();
  if (!raw) {
    return POST_GEN_QA_DEFAULTS[pipeline];
  }
  const tokens = raw
    .split(/[,\s]+/)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
  if (tokens.some((token) => DISABLE_TOKENS.has(token))) {
    return false;
  }
  if (tokens.some((token) => ENABLE_ALL_TOKENS.has(token))) {
    return true;
  }
  return tokens.includes(pipeline.toLowerCase());
}
