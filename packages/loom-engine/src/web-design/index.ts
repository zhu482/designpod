export * from "./app-component-kit.js";
export * from "./craft-directives.js";
export * from "./deck-audit.js";
export * from "./deck-audit-codes.js";
export * from "./deck-audit-eval.js";
export * from "./deck-audit-script.js";
export * from "./deck-director.js";
export * from "./deck-entry-router.js";
export * from "./deck-motion.js";
export * from "./deck-spec.js";
export * from "./font-catalog.js";
export * from "./icon-catalog.js";
export * from "./image-hydrator.js";
export * from "./inline-html-assets.js";
export * from "./inspiration-retriever.js";
export * from "./l1-entry-router.js";
export * from "./l2-app-retrieval.js";
export * from "./l3-director.js";
export * from "./motion-recipes.js";
export * from "./render-html-thumbnail.js";
export * from "./slides-craft.js";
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

const HALLUCINATED_STOCK_IMG_TAG_RE =
  /<img\b[^>]*\bsrc\s*=\s*(?:"https?:\/\/(?:[a-z0-9-]+\.)?(?:unsplash\.com|placehold\.co|picsum\.photos|via\.placeholder\.com|placeholder\.com|dummyimage\.com)[^"]*"|'https?:\/\/(?:[a-z0-9-]+\.)?(?:unsplash\.com|placehold\.co|picsum\.photos|via\.placeholder\.com|placeholder\.com|dummyimage\.com)[^']*')[^>]*\/?>/gi;
const HALLUCINATED_STOCK_BG_URL_RE =
  /url\(\s*["']?https?:\/\/(?:[a-z0-9-]+\.)?(?:unsplash\.com|placehold\.co|picsum\.photos|via\.placeholder\.com|placeholder\.com|dummyimage\.com)[^)"']*["']?\s*\)/gi;

/**
 * Strips hallucinated external placeholder/stock image URLs (unsplash/placehold/picsum)
 * so generated webpages and slide decks never ship broken third-party `<img>` boxes.
 */
export function stripHallucinatedExternalStockImages(html: string): string {
  if (!html) return html;
  return html
    .replace(HALLUCINATED_STOCK_IMG_TAG_RE, "")
    .replace(HALLUCINATED_STOCK_BG_URL_RE, "none");
}

/**
 * Deterministic <1ms runtime performance enhancer for generated HTML webpages:
 * - Marks the first hero `<img>` with `fetchpriority="high" decoding="async"` for fast LCP.
 * - Marks subsequent below-the-fold `<img>` tags with `loading="lazy" decoding="async"` so
 *   off-screen images never stall scroll frame pacing or main-thread image decoding.
 */
export function optimizeGeneratedWebpageRuntimeHtml(html: string): string {
  if (!html || !/<img\b/i.test(html)) return html;
  let imgIndex = 0;
  return html.replace(/<img\b([^>]*)>/gi, (full, attrs: string) => {
    const isSelfClosing = /\/\s*>$/.test(full);
    const cleanAttrs = (isSelfClosing ? attrs.replace(/\s*\/\s*$/, "") : attrs).trimEnd();
    const idx = imgIndex;
    imgIndex += 1;
    let extra = "";
    if (!/\bdecoding\s*=/i.test(cleanAttrs)) {
      extra += ' decoding="async"';
    }
    if (idx === 0) {
      if (!/\bfetchpriority\s*=/i.test(cleanAttrs) && !/\bloading\s*=/i.test(cleanAttrs)) {
        extra += ' fetchpriority="high"';
      }
    } else if (!/\bloading\s*=/i.test(cleanAttrs)) {
      extra += ' loading="lazy"';
    }
    if (!extra) return full;
    return `<img${cleanAttrs}${extra}${isSelfClosing ? " />" : ">"}`;
  });
}

/**
 * Deterministic post-processor for Loom-generated HTML webpages:
 * 1. Replaces `<i data-loom-icon="lucide:cpu"></i>` tags with exact crisp vector SVGs (6 families + offline fallback)
 * 2. Resolves `<img data-loom-image-prompt="..." data-loom-safe-zone="...">` slots in parallel when an image generator is available
 * 3. Strips any hallucinated external stock/placeholder image URLs (`unsplash.com` / `placehold.co` / `picsum.photos`)
 * 4. Injects curated online open-source webfont stylesheets + local fallback stacks + typography craft CSS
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
  const sanitizedImagesHtml = optimizeGeneratedWebpageRuntimeHtml(
    stripHallucinatedExternalStockImages(imageRes.html),
  );
  const fontRes = injectWebFontsIntoHtml(sanitizedImagesHtml, {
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
