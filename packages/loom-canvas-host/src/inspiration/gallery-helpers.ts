import type { InspirationItem, PromptGalleryItem, PromptGalleryListItem } from "@loom/contracts";

export const PROMPT_GALLERY_PURPOSE_BUCKETS: readonly string[] = [
  "海报·品牌",
  "电商·产品",
  "人像·时尚",
  "角色·IP",
  "场景·空间",
  "自然·静物",
  "图形·元素",
  "图标·UI",
  "其他",
];

export const PROMPT_GALLERY_STYLE_BUCKETS: readonly string[] = [
  "摄影写实",
  "3D·CG",
  "插画·绘画",
  "动漫·卡通",
  "国风·东方",
  "平面·极简",
  "复古·印刷",
  "奇幻·科幻",
  "其他",
];

export const ASPECT_FILTERS: readonly string[] = ["方图", "竖图", "横图"];

export type GallerySort = "latest" | "random";

export interface GalleryFilters {
  q: string;
  source: string;
  model: string;
  tag: string;
  purpose: string;
  styles: string[];
  aspect: string;
  sort: GallerySort;
  seed: number;
}

export const EMPTY_FILTERS: GalleryFilters = {
  q: "",
  source: "",
  model: "",
  tag: "",
  purpose: "",
  styles: [],
  aspect: "",
  sort: "latest",
  seed: 0,
};

export const PAGE_SIZE = 40;

export const SOURCE_DOMAIN: Record<string, string> = {
  "sref-archive": "sref-archive.pages.dev",
  kajimelo: "kajimelo.com",
  promptsgalleryai: "promptsgalleryai.com",
  designhint: "designhint.com",
  jimeng: "jimeng.jianying.com",
};

const SOURCE_NAMES: Record<string, string> = {
  jimeng: "即梦",
  "sref-archive": "Sgt sref",
  kajimelo: "Kajimelo",
  promptsgalleryai: "Prompts Gallery",
  designhint: "Designhint",
};

export function thumbSrc(u: string | null | undefined): string | null {
  if (!u) return null;
  if (u.startsWith("loom-file://") || u.startsWith("data:") || u.startsWith("blob:")) return u;
  if (!/^https?:\/\//i.test(u)) return null;
  return `loom-file://inspiration-thumb/?u=${encodeURIComponent(u)}`;
}

export function aspectRatio(aspect: string | null | undefined): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect ?? "");
  if (!m) return 1;
  const r = Number(m[1]) / Number(m[2]);
  return Number.isFinite(r) && r > 0 ? Math.min(3, Math.max(1 / 3, r)) : 1;
}

export function isSrefPrompt(p: string | null | undefined): boolean {
  return Boolean(p && /^\s*--sref\b/.test(p) && p.length < 120);
}

export function displayTitle(it: Pick<PromptGalleryListItem, "title" | "prompt" | "source">): string {
  return (it.title ?? "").trim() || (it.prompt ?? "").trim().slice(0, 80) || "未命名";
}

export function samplePrompts(item: Pick<PromptGalleryItem, "params">): string[] {
  const v = (item.params as Record<string, unknown> | undefined)?.sample_prompts;
  return Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
        .map((x) => x.replace(/^\s*Prompt:\s*/i, "").trim())
    : [];
}

export function displayParams(item: Pick<PromptGalleryItem, "params">): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(item.params ?? {})) {
    if (k === "sample_prompts" || v == null || v === "") continue;
    if (Array.isArray(v)) {
      const s = v.filter((x) => ["string", "number", "boolean"].includes(typeof x)).join(", ");
      if (s) out.push([k, s]);
    } else if (["string", "number", "boolean"].includes(typeof v)) {
      out.push([k, String(v)]);
    }
  }
  return out;
}

export function distribute<T>(items: readonly T[], cols: number, ratio: (t: T) => number): T[][] {
  const n = Math.max(1, Math.floor(cols));
  const out: T[][] = Array.from({ length: n }, () => []);
  const h = new Array<number>(n).fill(0);
  for (const it of items) {
    let best = 0;
    for (let i = 1; i < n; i++) if (h[i]! < h[best]! - 1e-6) best = i;
    out[best]!.push(it);
    h[best]! += 1 / ratio(it) + 0.12;
  }
  return out;
}

export function columnsFor(width: number): number {
  if (width < 560) return 2;
  return Math.max(2, Math.min(5, Math.floor((width + 16) / 256)));
}

export function formatLastCollected(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "尚未采集";
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t < Date.UTC(2000, 0, 1)) return "尚未采集";
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return "刚刚采集";
  if (m < 60) return `${m} 分钟前采集`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小时前采集`;
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日采集`;
}

export function isJimengItem(it: Pick<PromptGalleryListItem, "id" | "origin" | "source">): boolean {
  return it.origin === "jimeng" || it.source === "jimeng" || it.id.startsWith("jimeng:");
}

export function gallerySourceName(it: Pick<PromptGalleryListItem, "id" | "origin" | "source">): string {
  return SOURCE_NAMES[isJimengItem(it) ? "jimeng" : it.source] ?? it.source;
}

export function gallerySourceLink(it: Pick<PromptGalleryListItem, "url">): string | null {
  return it.url && /^https?:\/\//i.test(it.url) ? it.url : null;
}

const PARAM_KEYS = [
  "ar",
  "aspect_ratio",
  "sref",
  "style",
  "stylize",
  "s",
  "v",
  "version",
  "niji",
  "chaos",
  "c",
  "weird",
  "w",
  "seed",
  "q",
  "quality",
  "cfg",
  "steps",
  "sampler",
];

export function compactParams(item: Partial<Pick<PromptGalleryItem, "params">>): Array<[string, string]> {
  const all = displayParams({ params: item.params ?? {} }).filter(([, v]) => v.length <= 48);
  const rank = (k: string) => {
    const i = PARAM_KEYS.indexOf(k.toLowerCase());
    return i < 0 ? 99 : i;
  };
  return all.sort((a, b) => rank(a[0]) - rank(b[0])).slice(0, 6);
}

export function galleryByline(it: Partial<Pick<PromptGalleryItem, "author" | "model" | "publishedAt">>): string[] {
  return [it.author?.trim(), it.model?.trim(), it.publishedAt ? it.publishedAt.slice(0, 10) : null].filter(
    (v): v is string => Boolean(v),
  );
}

export function tagLabel(t: string): string {
  return t.startsWith("cat:") ? t.slice(4) : t;
}

export function toInspirationItem(it: PromptGalleryListItem & Partial<PromptGalleryItem>): InspirationItem {
  const jimeng = isJimengItem(it);
  const id = jimeng && it.id.startsWith("jimeng:") ? it.id.slice(7) : it.id;
  const urls = it.imageUrls?.length ? it.imageUrls : it.thumbnailUrl ? [it.thumbnailUrl] : [];
  return {
    source: "jimeng",
    id,
    itemType: it.itemType === 109 ? 109 : 9,
    sourceUrl: it.url,
    title: it.title?.trim() || (jimeng ? "" : displayTitle(it)),
    author: { id: null, name: it.author ?? "" },
    thumbnailUrl: jimeng ? it.thumbnailUrl : thumbSrc(it.thumbnailUrl),
    images: urls.map((url) => ({ url, width: null, height: null, expiresAt: null })),
    prompt: it.prompt,
    model: it.model,
    publishedAt: it.publishedAt ?? null,
  };
}
