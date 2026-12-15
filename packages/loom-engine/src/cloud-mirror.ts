/**
 * Single source of truth for Loom's shared cloud asset mirror:
 * - Public assets channel (`DESIGNPOD_ASSETS_MIRROR_URL`, falling back to legacy `DESIGNPOD_GALLERY_MIRROR_URL`):
 *   serves Design Systems, Web/Brand Inspiration, Official Skills, Plugin Marketplace, and motion previews.
 *   Defaults to the formal HTTPS CDN domain (`https://assets.bezier.top`, backed by Cloudflare R2);
 *   set `DESIGNPOD_ASSETS_MIRROR_URL=off` for offline/local-only mode.
 * - Private visual gallery channel (`DESIGNPOD_VISUAL_GALLERY_ENABLED=1`, `DESIGNPOD_PRIVATE_GALLERY_URL`,
 *   optional `DESIGNPOD_PRIVATE_GALLERY_TOKEN` sent as `X-Loom-Mirror-Token`): disabled by default for
 *   clean open-source builds so private gallery feeds & mirrors stay strictly opt-in.
 */
export const DEFAULT_LOOM_GALLERY_MIRROR_URL = "https://assets.bezier.top";

export interface PrivateVisualGalleryMirrorConfig {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

function isDisabledFlag(raw: string): boolean {
  const lowered = raw.toLowerCase();
  return lowered === "off" || lowered === "none" || lowered === "false" || lowered === "0";
}

function isEnabledFlag(raw: string | undefined): boolean {
  if (!raw) return false;
  const lowered = raw.trim().toLowerCase();
  return lowered === "1" || lowered === "true" || lowered === "yes" || lowered === "on";
}

function isTestRuntime(env: NodeJS.ProcessEnv): boolean {
  return env.VITEST === "true" || env.NODE_ENV === "test";
}

function normalizeHttpBase(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Feature flag gating the optional Visual Gallery (prompt/image gallery & jimeng proxy).
 * Defaults to `false` so open-source installations stay clean unless explicitly opted in.
 */
export function isLoomVisualGalleryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEnabledFlag(env.DESIGNPOD_VISUAL_GALLERY_ENABLED);
}

/**
 * Resolves the public assets mirror base URL (Design Systems, Web/Brand Inspiration, Skills, Plugins).
 * Checks `DESIGNPOD_ASSETS_MIRROR_URL` first, then legacy `DESIGNPOD_GALLERY_MIRROR_URL`, then the compiled default.
 */
export function resolveLoomAssetsMirrorUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.DESIGNPOD_ASSETS_MIRROR_URL?.trim() || env.DESIGNPOD_GALLERY_MIRROR_URL?.trim();
  if (raw) {
    if (isDisabledFlag(raw)) return null;
    return normalizeHttpBase(raw);
  }
  if (isTestRuntime(env)) return null;
  return normalizeHttpBase(DEFAULT_LOOM_GALLERY_MIRROR_URL);
}

/** Backward-compatible alias for `resolveLoomAssetsMirrorUrl`. */
export function resolveLoomGalleryMirrorUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  return resolveLoomAssetsMirrorUrl(env);
}

/**
 * Resolves the private visual gallery mirror (jimeng / external visual thumbs) plus optional auth header.
 * Returns `null` whenever `DESIGNPOD_VISUAL_GALLERY_ENABLED` is not explicitly enabled.
 */
export function resolvePrivateVisualGalleryMirror(
  env: NodeJS.ProcessEnv = process.env,
): PrivateVisualGalleryMirrorConfig | null {
  if (!isLoomVisualGalleryEnabled(env)) return null;
  const raw = env.DESIGNPOD_PRIVATE_GALLERY_URL?.trim();
  let baseUrl: string | null = null;
  if (raw) {
    if (isDisabledFlag(raw)) return null;
    baseUrl = normalizeHttpBase(raw);
  } else {
    baseUrl = resolveLoomAssetsMirrorUrl(env);
  }
  if (!baseUrl) return null;
  const token = env.DESIGNPOD_PRIVATE_GALLERY_TOKEN?.trim();
  return {
    baseUrl,
    headers: token ? { "X-Loom-Mirror-Token": token } : {},
  };
}

export function resolveDesignSystemsMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.DESIGNPOD_DESIGN_SYSTEMS_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/design-systems` : null;
}

export function resolveWebInspirationMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.DESIGNPOD_WEB_INSPIRATION_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/web-inspiration` : null;
}

export function resolveDatavizInspirationMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.DESIGNPOD_DATAVIZ_INSPIRATION_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/dataviz-inspiration` : null;
}

export function resolveSlidesInspirationMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.DESIGNPOD_SLIDES_INSPIRATION_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/slides-inspiration` : null;
}

export function resolvePluginMarketplaceMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.DESIGNPOD_PLUGIN_MARKETPLACE_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/plugin-marketplace` : null;
}

export function resolveOfficialSkillsMirrorBase(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/official-skills` : null;
}

export function resolveAssistantsMirrorBase(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.DESIGNPOD_ASSISTANTS_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/assistants` : null;
}

export function resolveCuratedAppsMirrorBase(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.DESIGNPOD_CURATED_APPS_CDN_BASE?.trim();
  if (explicit) {
    if (isDisabledFlag(explicit)) return null;
    return normalizeHttpBase(explicit);
  }
  const assetsMirror = resolveLoomAssetsMirrorUrl(env);
  return assetsMirror ? `${assetsMirror}/curated-apps` : null;
}

export interface CloudSearchApiConfig {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

export const DEFAULT_CLOUD_SEARCH_API_URL = "https://search.bezier.top";

/**
 * Resolves the unified cloud aesthetic search & similar recommendation API endpoint.
 * Defaults to the formal HTTPS domain (`https://search.bezier.top`, backed by Tencent Cloud + Cloudflare Tunnel)
 * outside tests when unset, and can be overridden via `DESIGNPOD_SEARCH_API_URL`.
 * Set `DESIGNPOD_SEARCH_API_URL=off` to disable.
 */
export function resolveCloudSearchApiConfig(
  env: NodeJS.ProcessEnv = process.env,
): CloudSearchApiConfig | null {
  const raw = env.DESIGNPOD_SEARCH_API_URL?.trim();
  let baseUrl: string | null = null;
  if (raw) {
    if (isDisabledFlag(raw)) return null;
    baseUrl = normalizeHttpBase(raw);
  } else if (!isTestRuntime(env)) {
    baseUrl = DEFAULT_CLOUD_SEARCH_API_URL;
  }
  if (!baseUrl) return null;
  const apiKey = env.DESIGNPOD_SEARCH_API_KEY?.trim();
  return {
    baseUrl,
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
  };
}
