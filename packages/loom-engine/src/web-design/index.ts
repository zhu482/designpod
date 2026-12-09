export * from "./craft-directives.js";
export * from "./font-catalog.js";
export * from "./icon-catalog.js";
export * from "./image-hydrator.js";
export * from "./inline-html-assets.js";
export * from "./inspiration-retriever.js";
export * from "./motion-recipes.js";
export * from "./render-html-thumbnail.js";
export * from "./video-hydrator.js";
export * from "./visual-audit.js";

import type { FontPairingPreset } from "./font-catalog.js";
import { injectWebFontsIntoHtml } from "./font-catalog.js";
import type { HydrateIconsResult } from "./icon-catalog.js";
import { hydrateLoomIconsInHtml } from "./icon-catalog.js";
import type { HydrateImagesResult, LoomImageGeneratorCallback } from "./image-hydrator.js";
import { hydrateLoomImagesInHtml } from "./image-hydrator.js";
import type { WebpageTrack } from "./inspiration-retriever.js";

export interface PostProcessWebpageResult {
  readonly html: string;
  readonly fontPairingId: string;
  readonly injectedFontLinks: number;
  readonly icons: Omit<HydrateIconsResult, "html">;
  readonly images: Omit<HydrateImagesResult, "html">;
}

/**
 * Deterministic post-processor for Loom-generated HTML webpages:
 * 1. Replaces `<i data-loom-icon="lucide:cpu"></i>` tags with exact crisp vector SVGs (6 families + offline fallback)
 * 2. Resolves `<img data-loom-image-prompt="..." data-loom-safe-zone="...">` slots in parallel when an image generator is available
 * 3. Injects curated online open-source webfont stylesheets + local fallback stacks + typography craft CSS
 */
export async function postProcessGeneratedWebpageHtml(
  html: string,
  options?: {
    fontPairing?: FontPairingPreset;
    fontFamilyHint?: string;
    designSystemText?: string;
    track?: WebpageTrack;
    allowOnlineIcons?: boolean;
    allowOnlineFonts?: boolean;
    generateImage?: LoomImageGeneratorCallback;
    imageStyleAnchor?: string;
  },
): Promise<PostProcessWebpageResult> {
  const iconRes = await hydrateLoomIconsInHtml(html, {
    allowNetwork: options?.allowOnlineIcons !== false,
  });
  const imageRes = await hydrateLoomImagesInHtml(iconRes.html, {
    generateImage: options?.generateImage,
    designSystemText: options?.designSystemText,
    styleAnchor: options?.imageStyleAnchor,
  });
  const fontRes = injectWebFontsIntoHtml(imageRes.html, {
    pairing: options?.fontPairing,
    fontFamilyHint: options?.fontFamilyHint,
    designSystemText: options?.designSystemText,
    track: options?.track,
    enableOnlineLinks: options?.allowOnlineFonts !== false,
  });
  return {
    html: fontRes.html,
    fontPairingId: fontRes.pairingId,
    injectedFontLinks: fontRes.injectedLinks,
    icons: {
      replacedCount: iconRes.replacedCount,
      onlineHits: iconRes.onlineHits,
      offlineFallbacks: iconRes.offlineFallbacks,
      familiesUsed: iconRes.familiesUsed,
    },
    images: {
      totalSlots: imageRes.totalSlots,
      hydratedCount: imageRes.hydratedCount,
      skippedCount: imageRes.skippedCount,
    },
  };
}
