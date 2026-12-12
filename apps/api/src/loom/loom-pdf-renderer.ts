import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface PdfPageDimension {
  page: number;
  width: number;
  height: number;
}

export interface PdfDocumentInfo {
  pageCount: number;
  pages: PdfPageDimension[];
}

const SNAPPED_WIDTHS = [600, 900, 1200, 1600, 2200] as const;
const MAX_INFO_MEMORY_CACHE = 64;
const infoMemoryCache = new Map<string, PdfDocumentInfo>();
const infoInFlight = new Map<string, Promise<PdfDocumentInfo | null>>();
const renderInFlight = new Map<string, Promise<Buffer | null>>();

export function snapPdfRenderWidth(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 900;
  for (const w of SNAPPED_WIDTHS) {
    if (raw <= w) return w;
  }
  return SNAPPED_WIDTHS[SNAPPED_WIDTHS.length - 1] ?? 2200;
}

export function pdfCacheKey(absPath: string, size: number, mtimeMs: number): string {
  return createHash("sha256")
    .update(`${absPath}:${size}:${Math.trunc(mtimeMs)}`)
    .digest("hex")
    .slice(0, 20);
}

function pdfCacheDir(engineDataRoot: string, key: string): string {
  return join(engineDataRoot, "pdf-cache", key);
}

const INFO_SCRIPT = `
ObjC.import("PDFKit");
const env = $.NSProcessInfo.processInfo.environment;
const pdfPath = ObjC.unwrap(env.objectForKey("DESIGNPOD_PDF_PATH"));
const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(pdfPath));
if (!doc || doc.isNil()) {
  JSON.stringify({ error: "open_failed" });
} else {
  const count = Number(doc.pageCount);
  const pages = [];
  for (let i = 0; i < count; i += 1) {
    const p = doc.pageAtIndex(i);
    const box = p.boundsForBox($.kPDFDisplayBoxCropBox);
    const rot = Number(p.rotation) || 0;
    const rawW = Math.max(1, Math.round(Number(box.size.width) || 612));
    const rawH = Math.max(1, Math.round(Number(box.size.height) || 792));
    const swap = rot % 180 !== 0;
    pages.push({ page: i + 1, width: swap ? rawH : rawW, height: swap ? rawW : rawH });
  }
  JSON.stringify({ pageCount: count, pages });
}
`;

const RENDER_BATCH_SCRIPT = `
ObjC.import("PDFKit");
ObjC.import("AppKit");
const env = $.NSProcessInfo.processInfo.environment;
const pdfPath = ObjC.unwrap(env.objectForKey("DESIGNPOD_PDF_PATH"));
const outDir = ObjC.unwrap(env.objectForKey("DESIGNPOD_PDF_OUT_DIR"));
const startPage = Math.max(1, parseInt(ObjC.unwrap(env.objectForKey("DESIGNPOD_PDF_START_PAGE")), 10) || 1);
const endPageReq = Math.max(startPage, parseInt(ObjC.unwrap(env.objectForKey("DESIGNPOD_PDF_END_PAGE")), 10) || startPage);
const pixelW = Math.max(200, parseInt(ObjC.unwrap(env.objectForKey("DESIGNPOD_PDF_WIDTH")), 10) || 900);
const fm = $.NSFileManager.defaultManager;
const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(pdfPath));
if (!doc || doc.isNil()) {
  "open_failed";
} else {
  const count = Number(doc.pageCount);
  const endPage = Math.min(count, endPageReq);
  const rendered = [];
  for (let p = startPage; p <= endPage; p += 1) {
    const outPath = outDir + "/w" + pixelW + "-p" + p + ".jpg";
    if (fm.fileExistsAtPath(outPath)) {
      rendered.push(p);
      continue;
    }
    const pdfPage = doc.pageAtIndex(p - 1);
    if (!pdfPage || pdfPage.isNil()) continue;
    const cropBox = pdfPage.boundsForBox($.kPDFDisplayBoxCropBox);
    const rot = Number(pdfPage.rotation) || 0;
    const rawW = Number(cropBox.size.width) || 612;
    const rawH = Number(cropBox.size.height) || 792;
    const origW = rot % 180 !== 0 ? rawH : rawW;
    const origH = rot % 180 !== 0 ? rawW : rawH;
    const pixelH = Math.max(1, Math.min(4800, Math.round(pixelW * (origH / Math.max(1, origW)))));
    const thumb = pdfPage.thumbnailOfSizeForBox($.NSMakeSize(pixelW, pixelH), $.kPDFDisplayBoxCropBox);
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null,
      pixelW,
      pixelH,
      8,
      4,
      true,
      false,
      $.NSCalibratedRGBColorSpace,
      0,
      0
    );
    const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext(ctx);
    $.NSColor.whiteColor.setFill;
    $.NSRectFill($.NSMakeRect(0, 0, pixelW, pixelH));
    thumb.drawInRectFromRectOperationFraction(
      $.NSMakeRect(0, 0, pixelW, pixelH),
      $.NSZeroRect,
      $.NSCompositingOperationSourceOver,
      1.0
    );
    ctx.flushGraphics;
    $.NSGraphicsContext.restoreGraphicsState;
    const jpg = rep.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({ NSImageCompressionFactor: 0.88 }));
    if (jpg && !jpg.isNil()) {
      jpg.writeToFileAtomically(outPath, true);
      rendered.push(p);
    }
  }
  JSON.stringify({ rendered });
}
`;

export async function getPdfInfo(
  absPath: string,
  fileStat: { size: number; mtimeMs: number },
  engineDataRoot: string,
): Promise<PdfDocumentInfo | null> {
  if (process.platform !== "darwin") return null;

  const key = pdfCacheKey(absPath, fileStat.size, fileStat.mtimeMs);
  const mem = infoMemoryCache.get(key);
  if (mem) {
    infoMemoryCache.delete(key);
    infoMemoryCache.set(key, mem);
    return mem;
  }

  const pending = infoInFlight.get(key);
  if (pending) return pending;

  const task = (async (): Promise<PdfDocumentInfo | null> => {
    const dir = pdfCacheDir(engineDataRoot, key);
    const infoPath = join(dir, "info.json");
    try {
      const rawDisk = await readFile(infoPath, "utf8");
      const parsed = JSON.parse(rawDisk) as PdfDocumentInfo;
      if (parsed && typeof parsed.pageCount === "number" && Array.isArray(parsed.pages)) {
        if (infoMemoryCache.size >= MAX_INFO_MEMORY_CACHE) {
          const oldest = infoMemoryCache.keys().next();
          if (!oldest.done) infoMemoryCache.delete(oldest.value);
        }
        infoMemoryCache.set(key, parsed);
        return parsed;
      }
    } catch {
      // Cache miss
    }

    try {
      const { stdout } = await execFileAsync(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", INFO_SCRIPT],
        {
          env: { ...process.env, DESIGNPOD_PDF_PATH: absPath },
          timeout: 15_000,
          maxBuffer: 4 * 1024 * 1024,
        },
      );
      const parsed = JSON.parse(stdout.trim()) as PdfDocumentInfo & { error?: string };
      if (!parsed || parsed.error || !Number.isFinite(parsed.pageCount) || parsed.pageCount <= 0) {
        return null;
      }
      const info: PdfDocumentInfo = {
        pageCount: parsed.pageCount,
        pages: Array.isArray(parsed.pages) ? parsed.pages : [],
      };
      await mkdir(dir, { recursive: true });
      const tmpInfo = `${infoPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
      await writeFile(tmpInfo, JSON.stringify(info), "utf8");
      await rename(tmpInfo, infoPath);
      if (infoMemoryCache.size >= MAX_INFO_MEMORY_CACHE) {
        const oldest = infoMemoryCache.keys().next();
        if (!oldest.done) infoMemoryCache.delete(oldest.value);
      }
      infoMemoryCache.set(key, info);
      return info;
    } catch {
      return null;
    }
  })();

  infoInFlight.set(key, task);
  try {
    return await task;
  } finally {
    if (infoInFlight.get(key) === task) {
      infoInFlight.delete(key);
    }
  }
}

export async function renderPdfPage(
  absPath: string,
  fileStat: { size: number; mtimeMs: number },
  engineDataRoot: string,
  page: number,
  rawWidth: number,
): Promise<Buffer | null> {
  if (process.platform !== "darwin") return null;
  if (!Number.isFinite(page) || page < 1) return null;

  const pageNum = Math.floor(page);
  const width = snapPdfRenderWidth(rawWidth);
  const key = pdfCacheKey(absPath, fileStat.size, fileStat.mtimeMs);
  const dir = pdfCacheDir(engineDataRoot, key);
  const pagePath = join(dir, `w${width}-p${pageNum}.jpg`);

  try {
    return await readFile(pagePath);
  } catch {
    // Cache miss -> render batch
  }

  const batchStart = Math.floor((pageNum - 1) / 4) * 4 + 1;
  const batchEnd = batchStart + 3;
  const batchKey = `${key}:w${width}:b${batchStart}`;

  let batchPromise = renderInFlight.get(batchKey);
  if (!batchPromise) {
    batchPromise = (async (): Promise<Buffer | null> => {
      try {
        await mkdir(dir, { recursive: true });
        await execFileAsync("/usr/bin/osascript", ["-l", "JavaScript", "-e", RENDER_BATCH_SCRIPT], {
          env: {
            ...process.env,
            DESIGNPOD_PDF_PATH: absPath,
            DESIGNPOD_PDF_OUT_DIR: dir,
            DESIGNPOD_PDF_START_PAGE: String(batchStart),
            DESIGNPOD_PDF_END_PAGE: String(batchEnd),
            DESIGNPOD_PDF_WIDTH: String(width),
          },
          timeout: 30_000,
          maxBuffer: 2 * 1024 * 1024,
        });
        return await readFile(pagePath);
      } catch {
        return null;
      }
    })();
    renderInFlight.set(batchKey, batchPromise);
    try {
      await batchPromise;
    } finally {
      if (renderInFlight.get(batchKey) === batchPromise) {
        renderInFlight.delete(batchKey);
      }
    }
  } else {
    await batchPromise;
  }

  try {
    return await readFile(pagePath);
  } catch {
    return null;
  }
}
