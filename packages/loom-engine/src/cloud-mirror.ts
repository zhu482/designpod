/**
 * Single source of truth for Loom's shared cloud asset mirror (visual gallery,
 * web inspiration, and design systems).
 *
 * - Default points to the Tencent Cloud mirror so fresh desktop installs load
 *   assets online immediately without bundling gigabytes of images locally.
 * - Override with `LOOM_GALLERY_MIRROR_URL` (e.g. a custom CDN/COS domain) or
 *   set it to `off` / `none` / `false` to disable remote mirror fetches.
 * - Disabled by default under Vitest unless explicitly configured via env var,
 *   keeping unit tests deterministic and offline.
 */
export const DEFAULT_LOOM_GALLERY_MIRROR_URL = "http://42.192.100.201/gallery";

function isDisabledFlag(raw: string): boolean {
  const lowered = raw.toLowerCase();
  return lowered === "off" || lowered === "none" || lowered === "false" || lowered === "0";
}

function isTestRuntime(env: NodeJS.ProcessEnv): boolean {
  return env.VITEST === "true" || env.NODE_ENV === "test";
}

function normalizeHttpBase(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

export function resolveLoomGalleryMirrorUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.LOOM_GALLERY_MIRROR_URL?.trim();
  if (raw) {
    if (isDisabledFlag(raw)) return null;
    return normalizeHttpBase(raw);
  }
  if (isTestRuntime(env)) return null;
  return DEFAULT_LOOM_GALLERY_MIRROR_URL;
}

export function resolveDesignSystemsMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.LOOM_DESIGN_SYSTEMS_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const galleryMirror = resolveLoomGalleryMirrorUrl(env);
  return galleryMirror ? `${galleryMirror}/design-systems` : null;
}

export function resolveWebInspirationMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.LOOM_WEB_INSPIRATION_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const galleryMirror = resolveLoomGalleryMirrorUrl(env);
  return galleryMirror ? `${galleryMirror}/web-inspiration` : null;
}

export function resolveBrandInspirationMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.LOOM_BRAND_INSPIRATION_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const galleryMirror = resolveLoomGalleryMirrorUrl(env);
  return galleryMirror ? `${galleryMirror}/brand-inspiration` : null;
}

export function resolvePluginMarketplaceMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.LOOM_PLUGIN_MARKETPLACE_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const galleryMirror = resolveLoomGalleryMirrorUrl(env);
  return galleryMirror ? `${galleryMirror}/plugin-marketplace` : null;
}

export function resolveOfficialSkillsMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.LOOM_OFFICIAL_SKILLS_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const galleryMirror = resolveLoomGalleryMirrorUrl(env);
  return galleryMirror ? `${galleryMirror}/official-skills` : null;
}
