const PUBLIC_GALLERY_CDN_ORIGIN = "https://assets.bezier.top";

/**
 * Resolves a local proxy gallery image URL to its direct HTTP/2 public CDN URL (with the original
 * local proxy route preserved as an automatic `onError` fallback).
 *
 * Why: Routing 30-60 card thumbnails through `localhost` (HTTP/1.1, max 6 connections) starves
 * concurrent JSON pagination requests (`searchWebInspiration`, `designSystems.list`) behind slow
 * proxied image downloads. Serving public mirror assets directly from the separate HTTP/2 CDN
 * origin keeps the local API pipe 100% free and multiplexes thumbnails in parallel.
 */
export function resolveGalleryImageSources(
  rawUrl: string | null | undefined,
  options?: { readonly allowDirectCdn?: boolean },
): { readonly primary: string; readonly fallback: string } {
  const clean = (rawUrl ?? "").trim();
  if (!clean) return { primary: "", fallback: "" };
  if (options?.allowDirectCdn === false) {
    return { primary: clean, fallback: clean };
  }
  const webMatch = /^\/api\/loom\/inspiration\/web\/image\/([^/?#]+)$/.exec(clean);
  if (webMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/web-inspiration/images/${webMatch[1]}`,
      fallback: clean,
    };
  }
  const brandMatch = /^\/api\/loom\/inspiration\/brand\/image\/([^/?#]+)$/.exec(clean);
  if (brandMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/brand-inspiration/images/${brandMatch[1]}`,
      fallback: clean,
    };
  }
  const datavizMatch = /^\/api\/loom\/inspiration\/dataviz\/image\/([^/?#]+)$/.exec(clean);
  if (datavizMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/dataviz-inspiration/images/${datavizMatch[1]}`,
      fallback: clean,
    };
  }
  const slidesMatch = /^\/api\/loom\/inspiration\/slides\/image\/([^/?#]+)$/.exec(clean);
  if (slidesMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/slides-inspiration/images/${slidesMatch[1]}`,
      fallback: clean,
    };
  }
  const dsMatch = /^\/api\/loom\/design-systems\/media\/([^/?#]+)$/.exec(clean);
  if (dsMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/design-systems/media/${dsMatch[1]}`,
      fallback: clean,
    };
  }
  return { primary: clean, fallback: clean };
}
