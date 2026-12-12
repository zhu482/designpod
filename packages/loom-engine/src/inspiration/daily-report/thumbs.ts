import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DailyReport, ReportItem } from "@designpod/canvas-contracts/inspiration";
import { extractMetaContent } from "../html-xml.js";
import { assertPublicHttpUrl, fetchPublicResource, isNonPublicHost } from "../public-fetch.js";

export const THUMB_URL_PREFIX = "loom-file://daily-report-thumb/";
export const THUMB_FILE_RE = /^[0-9a-f]{40}\.(?:jpg|jpeg|png|webp|gif|avif)$/;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 8_000;
const IMAGE_TIMEOUT_MS = 10_000;
const DEFAULT_CONCURRENCY = 4;

export type ThumbOrigin = "rss" | "og" | "twitter";

export interface ThumbDeps {
  fetchImpl?: typeof fetch;
  resolveHost?: (host: string) => Promise<string[]>;
  concurrency?: number;
}

function extForImageMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("avif")) return ".avif";
  return ".jpg";
}

export function thumbHashName(imageUrl: string): string {
  return createHash("sha1").update(imageUrl).digest("hex");
}

export function thumbsDir(reportDir: string): string {
  return path.join(reportDir, "thumbs");
}

export function findCachedThumbFile(reportDir: string, imageUrl: string): string | null {
  const dir = thumbsDir(reportDir);
  const hash = thumbHashName(imageUrl);
  for (const ext of [".jpg", ".png", ".webp", ".gif", ".avif"]) {
    const name = `${hash}${ext}`;
    if (fs.existsSync(path.join(dir, name))) return name;
  }
  return null;
}

export function extractPageImage(html: string, pageUrl: string): { url: string; origin: "og" | "twitter" } | null {
  const pick = (raw: string | undefined, origin: "og" | "twitter") => {
    if (!raw) return null;
    try {
      const u = new URL(raw, pageUrl);
      if ((u.protocol !== "http:" && u.protocol !== "https:") || isNonPublicHost(u.hostname)) return null;
      return { url: u.toString(), origin };
    } catch {
      return null;
    }
  };
  return (
    pick(extractMetaContent(html, ["og:image", "og:image:url", "og:image:secure_url"]), "og") ??
    pick(extractMetaContent(html, ["twitter:image", "twitter:image:src"]), "twitter")
  );
}

export async function fetchPageImage(
  pageUrl: string,
  deps: ThumbDeps = {},
): Promise<{ url: string; origin: "og" | "twitter" } | null> {
  try {
    await assertPublicHttpUrl(pageUrl, deps.resolveHost);
    const res = await fetchPublicResource(
      pageUrl,
      {
        maxBytes: MAX_PAGE_BYTES,
        timeoutMs: PAGE_TIMEOUT_MS,
        allowedMimeTypes: ["text/html", "application/xhtml+xml"],
        headers: { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
      },
      deps.fetchImpl,
    );
    return extractPageImage(res.body.toString("utf8"), res.finalUrl);
  } catch {
    return null;
  }
}

export async function cacheThumbnail(
  imageUrl: string,
  reportDir: string,
  deps: ThumbDeps = {},
): Promise<string | null> {
  const existing = findCachedThumbFile(reportDir, imageUrl);
  if (existing) return THUMB_URL_PREFIX + existing;
  try {
    await assertPublicHttpUrl(imageUrl, deps.resolveHost);
    const got = await fetchPublicResource(
      imageUrl,
      {
        maxBytes: MAX_IMAGE_BYTES,
        timeoutMs: IMAGE_TIMEOUT_MS,
        allowedMimeTypes: ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/avif"],
      },
      deps.fetchImpl,
    );
    const name = `${thumbHashName(imageUrl)}${extForImageMime(got.contentType)}`;
    const dir = thumbsDir(reportDir);
    const file = path.join(dir, name);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, got.body);
    fs.renameSync(tmp, file);
    return THUMB_URL_PREFIX + name;
  } catch {
    return null;
  }
}

export interface ThumbCandidate {
  id: string;
  href?: string | undefined;
  image?: string | undefined;
}

export interface ThumbResult {
  thumbnail?: string;
  origin?: ThumbOrigin;
}

export async function resolveThumbnails(
  candidates: ThumbCandidate[],
  reportDir: string,
  deps: ThumbDeps = {},
): Promise<Map<string, ThumbResult>> {
  const out = new Map<string, ThumbResult>();
  const unique = [...new Map(candidates.map((c) => [c.id, c])).values()];
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const c = unique[next++]!;
      let result: ThumbResult = {};
      try {
        if (c.image) {
          const t = await cacheThumbnail(c.image, reportDir, deps);
          if (t) result = { thumbnail: t, origin: "rss" };
        }
        if (!result.thumbnail && c.href && /^https?:/i.test(c.href)) {
          const page = await fetchPageImage(c.href, deps);
          if (page) {
            const t = await cacheThumbnail(page.url, reportDir, deps);
            if (t) result = { thumbnail: t, origin: page.origin };
          }
        }
      } catch {
        result = {};
      }
      out.set(c.id, result);
    }
  };
  const n = Math.max(1, Math.min(deps.concurrency ?? DEFAULT_CONCURRENCY, unique.length));
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

function reportLists(report: DailyReport): Array<readonly ReportItem[]> {
  return [report.highlights, report.worthALook ?? [], ...report.sections.map((s) => s.items)];
}

export async function attachThumbnails(
  report: DailyReport,
  imageById: Map<string, string | undefined>,
  reportDir: string,
  deps: ThumbDeps = {},
): Promise<{ report: DailyReport; results: Map<string, ThumbResult> }> {
  const candidates = reportLists(report)
    .flat()
    .map((i) => ({
      id: i.id,
      href: i.href,
      image: imageById.get(i.id),
    }));
  let results = new Map<string, ThumbResult>();
  try {
    results = await resolveThumbnails(candidates, reportDir, deps);
  } catch {
    // never fail the report
  }
  const apply = (list: readonly ReportItem[]): ReportItem[] =>
    list.map((item) => {
      const { thumbnail: _drop, ...rest } = item;
      const t = results.get(item.id)?.thumbnail;
      return t ? { ...rest, thumbnail: t } : rest;
    });
  return {
    report: {
      ...report,
      highlights: apply(report.highlights),
      ...(report.worthALook ? { worthALook: apply(report.worthALook) } : {}),
      sections: report.sections.map((s) => ({ ...s, items: apply(s.items) })),
    },
    results,
  };
}
