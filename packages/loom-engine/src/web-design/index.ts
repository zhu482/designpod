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
 * Strips dead `<video>` shells that carry neither a real `src`/`<source>` nor a pending
 * `data-loom-video-prompt` (so disabled-video runs never ship hollow black `<video>` boxes
 * while active `full-media` video hydration slots remain intact).
 */
export function stripEmptyUnhydratedVideoSlots(
  html: string,
  pendingSlots?: ReadonlySet<string>,
): string {
  if (!html || !/<video\b/i.test(html)) return html;
  return html.replace(
    /(<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<textarea\b[^>]*>[\s\S]*?<\/textarea>)|<video\b([^>]*)>([\s\S]*?)<\/video>/gi,
    (full, skip: string | undefined, attrs: string | undefined, inner: string | undefined) => {
      if (skip !== undefined || attrs === undefined || inner === undefined) return full;
      const hasSrc = /\bsrc\s*=\s*(?:"[^"]+"|'[^']+')/i.test(attrs);
      const hasSourceChild = /<source\b[^>]*\bsrc\s*=/i.test(inner);
      const hasPendingPrompt = /\bdata-loom-video-prompt\s*=\s*(?:"[^"]+"|'[^']+')/i.test(attrs);
      const slot = attrs.match(/\bdata-loom-video-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const planned = slot && pendingSlots?.has(slot[1] ?? slot[2] ?? "");
      if (hasSrc || hasSourceChild || hasPendingPrompt || planned) return full;
      return "";
    },
  );
}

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

const DP_LIFECYCLE_SHIM_TAG =
  '<script data-loom-lifecycle-shim="1">(function(){if(window.__dpLifecycleShim)return;if(typeof window.requestAnimationFrame!=="function"||typeof window.cancelAnimationFrame!=="function")return;var origRaf=window.requestAnimationFrame.bind(window),origCancel=window.cancelAnimationFrame.bind(window),suspended=false,seq=1,queued=new Map(),resumed=new Map(),pausedVideos=[],host=window.parent;try{window.requestAnimationFrame=function(cb){if(typeof cb!=="function")return origRaf(cb);if(!suspended)return origRaf(cb);var id=-seq++;queued.set(id,cb);return id;};window.cancelAnimationFrame=function(id){if(queued.has(id)){queued.delete(id);return;}if(resumed.has(id)){var entry=resumed.get(id);resumed.delete(id);origCancel(entry.id);return;}origCancel(id);};}catch(e){return;}window.__dpLifecycleShim=1;function setSuspended(next){if(next===suspended)return;suspended=next;if(suspended){resumed.forEach(function(entry,negId){origCancel(entry.id);queued.set(negId,entry.cb);});resumed.clear();pausedVideos=[];document.querySelectorAll("video").forEach(function(v){if(!v.paused&&!v.ended){pausedVideos.push(v);try{v.pause();}catch(e){}}});window.dispatchEvent(new CustomEvent("dp-canvas-suspend"));}else{var entries=Array.from(queued.entries());queued.clear();entries.forEach(function(pair){var negId=pair[0],cb=pair[1];try{var realId=origRaf(function(ts){resumed.delete(negId);if(suspended){queued.set(negId,cb);return;}cb(ts);});resumed.set(negId,{id:realId,cb:cb});}catch(e){}});var vids=pausedVideos.slice();pausedVideos=[];vids.forEach(function(v){if(!v.isConnected)return;try{var p=v.play();if(p&&p.catch)p.catch(function(){});}catch(e){}});window.dispatchEvent(new CustomEvent("dp-canvas-resume"));}}window.addEventListener("message",function(ev){if(!host||host===window||ev.source!==host)return;var d=ev&&ev.data;if(!d||typeof d!=="object")return;if(d.type==="dp:suspend")setSuspended(true);else if(d.type==="dp:resume")setSuspended(false);});})();</script>';

const SKIP_HTML_RAW_BLOCK_RE =
  /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/gi;

function findFirstRealHtmlTagMatch(
  html: string,
  tagRe: RegExp,
): { readonly index: number; readonly match: string } | null {
  const masked = html.replace(SKIP_HTML_RAW_BLOCK_RE, (m) => " ".repeat(m.length));
  const hit = tagRe.exec(masked);
  if (!hit || hit.index === undefined) return null;
  return { index: hit.index, match: html.slice(hit.index, hit.index + hit[0].length) };
}

/**
 * Injects an idempotent `dp:lifecycle` suspend/resume shim into full HTML documents so the canvas
 * host can freeze off-screen `requestAnimationFrame` loops and `<video>` playback cleanly when
 * another card takes focus, without altering normal standalone browser behavior.
 */
export function injectCanvasLifecycleShim(html: string): string {
  if (!html || /data-loom-lifecycle-shim=/i.test(html)) return html;
  const headOpen = findFirstRealHtmlTagMatch(html, /<head\b[^>]*>/i);
  if (headOpen) {
    const insertAt = headOpen.index + headOpen.match.length;
    return `${html.slice(0, insertAt)}\n${DP_LIFECYCLE_SHIM_TAG}${html.slice(insertAt)}`;
  }
  const headClose = findFirstRealHtmlTagMatch(html, /<\/head>/i);
  if (headClose) {
    return `${html.slice(0, headClose.index)}${DP_LIFECYCLE_SHIM_TAG}\n${html.slice(headClose.index)}`;
  }
  const bodyOpen = findFirstRealHtmlTagMatch(html, /<body\b[^>]*>/i);
  if (bodyOpen) {
    return `${html.slice(0, bodyOpen.index)}${DP_LIFECYCLE_SHIM_TAG}\n${html.slice(bodyOpen.index)}`;
  }
  return html;
}

/**
 * Deterministic <1ms runtime performance enhancer for generated HTML webpages:
 * - Marks the first hero `<img>` with `fetchpriority="high" decoding="async"` for fast LCP.
 * - Marks subsequent below-the-fold `<img>` tags with `loading="lazy" decoding="async"` on
 *   scrolling webpages (never on fixed-frame presentation decks whose slides 2..N start hidden).
 * - Skips `<script>`, `<style>`, `<textarea>`, and HTML comments so JS string templates stay intact.
 * - Injects the idempotent `dp:lifecycle` suspend/resume shim into full HTML documents.
 */
export function optimizeGeneratedWebpageRuntimeHtml(html: string): string {
  if (!html) return html;
  let result = html;
  const isPresentationDeck = /\b(?:data-loom-slide|loom-slide)\b/i.test(result);
  if (/<img\b/i.test(result)) {
    let imgIndex = 0;
    result = result.replace(
      /(<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<textarea\b[^>]*>[\s\S]*?<\/textarea>)|<img\b([^>]*)>/gi,
      (full, skip: string | undefined, attrs: string | undefined) => {
        if (skip !== undefined || attrs === undefined) return full;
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
        } else if (!isPresentationDeck && !/\bloading\s*=/i.test(cleanAttrs)) {
          extra += ' loading="lazy"';
        }
        if (!extra) return full;
        return `<img${cleanAttrs}${extra}${isSelfClosing ? " />" : ">"}`;
      },
    );
  }
  return injectCanvasLifecycleShim(result);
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
    maxImageSlots?: number;
    pendingVideoSlots?: ReadonlySet<string> | undefined;
  },
): Promise<PostProcessWebpageResult> {
  const iconRes = await hydrateLoomIconsInHtml(html, {
    allowNetwork: options?.allowOnlineIcons !== false,
  });
  const imageRes = await hydrateLoomImagesInHtml(iconRes.html, {
    generateImage: options?.generateImage,
    designSystemText: options?.designSystemText,
    styleAnchor: options?.imageStyleAnchor,
    ...(options?.maxImageSlots !== undefined ? { maxSlots: options.maxImageSlots } : {}),
  });
  const sanitizedImagesHtml = optimizeGeneratedWebpageRuntimeHtml(
    stripEmptyUnhydratedVideoSlots(
      stripHallucinatedExternalStockImages(imageRes.html),
      options?.pendingVideoSlots,
    ),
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
