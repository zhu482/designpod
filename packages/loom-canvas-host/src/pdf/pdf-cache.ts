export interface PdfPageDim {
  readonly page: number;
  readonly width: number;
  readonly height: number;
}

export interface PdfDocInfo {
  readonly pageCount: number;
  readonly pages: readonly PdfPageDim[];
}

const MAX_PDF_CACHE_ENTRIES = 24;
const pdfInfoCache = new Map<string, PdfDocInfo>();
const pdfInfoInFlight = new Map<string, Promise<PdfDocInfo | null>>();
const pdfBlobUrlCache = new Map<string, string>();
const pdfBlobInFlight = new Map<string, Promise<string>>();

export function appendPdfQuery(url: string, query: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

export function peekCachedPdfInfo(sourceUrl: string): PdfDocInfo | null {
  return pdfInfoCache.get(sourceUrl) ?? null;
}

export function peekCachedPdfBlobUrl(sourceUrl: string): string | null {
  return pdfBlobUrlCache.get(sourceUrl) ?? null;
}

export function evictCachedPdf(sourceUrl: string): void {
  pdfInfoCache.delete(sourceUrl);
  const staleBlob = pdfBlobUrlCache.get(sourceUrl);
  if (staleBlob) {
    pdfBlobUrlCache.delete(sourceUrl);
    URL.revokeObjectURL(staleBlob);
  }
}

function setLruInfo(sourceUrl: string, info: PdfDocInfo): void {
  if (pdfInfoCache.size >= MAX_PDF_CACHE_ENTRIES) {
    const oldest = pdfInfoCache.keys().next();
    if (!oldest.done) pdfInfoCache.delete(oldest.value);
  }
  pdfInfoCache.set(sourceUrl, info);
}

function setLruBlobUrl(sourceUrl: string, blobUrl: string): void {
  if (pdfBlobUrlCache.size >= MAX_PDF_CACHE_ENTRIES) {
    const oldest = pdfBlobUrlCache.keys().next();
    if (!oldest.done) {
      const evicted = pdfBlobUrlCache.get(oldest.value);
      pdfBlobUrlCache.delete(oldest.value);
      if (evicted) URL.revokeObjectURL(evicted);
    }
  }
  pdfBlobUrlCache.set(sourceUrl, blobUrl);
}

/** Fetches rasterized PDF page dimensions with shared LRU caching and in-flight deduplication. */
export async function fetchCachedPdfInfo(
  sourceUrl: string,
  signal?: AbortSignal,
): Promise<PdfDocInfo | null> {
  const existing = pdfInfoCache.get(sourceUrl);
  if (existing) {
    pdfInfoCache.delete(sourceUrl);
    pdfInfoCache.set(sourceUrl, existing);
    return existing;
  }
  const pending = pdfInfoInFlight.get(sourceUrl);
  if (pending && !signal) return pending;

  const task = (async (): Promise<PdfDocInfo | null> => {
    const res = await fetch(appendPdfQuery(sourceUrl, "pdf=info"), {
      credentials: "include",
      signal,
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { pageCount?: number; pages?: PdfPageDim[] };
    if (
      !payload ||
      !Number.isFinite(payload.pageCount) ||
      !Array.isArray(payload.pages) ||
      payload.pages.length === 0
    ) {
      return null;
    }
    const info: PdfDocInfo = {
      pageCount: Number(payload.pageCount),
      pages: payload.pages,
    };
    setLruInfo(sourceUrl, info);
    return info;
  })();

  if (!signal) {
    pdfInfoInFlight.set(sourceUrl, task);
  }
  try {
    return await task;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  } finally {
    if (pdfInfoInFlight.get(sourceUrl) === task) {
      pdfInfoInFlight.delete(sourceUrl);
    }
  }
}

/** Fetches the raw PDF as an object URL fallback when server rasterization is unavailable. */
export async function fetchCachedPdfBlobUrl(
  sourceUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const existing = pdfBlobUrlCache.get(sourceUrl);
  if (existing) {
    pdfBlobUrlCache.delete(sourceUrl);
    pdfBlobUrlCache.set(sourceUrl, existing);
    return existing;
  }
  const pending = pdfBlobInFlight.get(sourceUrl);
  if (pending && !signal) return pending;

  const task = (async (): Promise<string> => {
    const res = await fetch(sourceUrl, { credentials: "include", signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    const createdUrl = URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }));
    setLruBlobUrl(sourceUrl, createdUrl);
    return createdUrl;
  })();

  if (!signal) {
    pdfBlobInFlight.set(sourceUrl, task);
  }
  try {
    return await task;
  } finally {
    if (pdfBlobInFlight.get(sourceUrl) === task) {
      pdfBlobInFlight.delete(sourceUrl);
    }
  }
}
