#!/usr/bin/env node
/**
 * Full-catalog batch extractor for curated Web Module & Background sources,
 * followed by a 3-tier cross-source deduplication pass over the ENTIRE catalog:
 *
 * Module & Background Sources (from user's curated list):
 * 1. cta.gallery          (~523 CTA modules from /sitemap.xml -> /cta/*)
 * 2. footer.design        (~776 Footers from /sitemap.xml -> /sites/*)
 * 3. scrolltide.co/shaders (~177 animated Hero shaders from RSC payload)
 * 4. backgrounds.supply   (54 wallpaper collections from /sitemap.xml -> /wallpapers/*)
 *
 * 3-Tier Cross-Source Deduplication (within the same `scope`):
 * - Tier 1: Normalized `liveUrl` (protocol/www/query/trailing-slash stripped)
 * - Tier 2: Normalized `thumbnailUrl`
 * - Tier 3: Normalized title + non-conflicting host (merges duplicate entries
 *           across Landdding / Recent / Modulify / On.design, keeping the richest
 *           record and unioning tags & styles).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "web-inspiration",
  "web-inspiration.json",
);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function sha1Short(input) {
  return createHash("sha1").update(input).digest("hex").slice(0, 14);
}

function decodeHtml(input) {
  return String(input || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&#8217;|&#x2019;/gi, "'")
    .replace(/&#8211;|&#x2013;/gi, "–")
    .replace(/&#8212;|&#x2014;/gi, "—")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExternalUrl(raw) {
  if (!raw) return undefined;
  const decoded = decodeHtml(raw).trim();
  if (!/^https?:\/\//i.test(decoded)) return undefined;
  try {
    const u = new URL(decoded);
    const drop = /^(utm_|ref$|via$|source$|partner$|campaign_|fbclid|gclid)/i;
    for (const key of [...u.searchParams.keys()]) {
      if (drop.test(key)) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return decoded;
  }
}

function normalizeUrlKey(raw) {
  if (!raw) return "";
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const p = u.pathname.replace(/\/+$/, "").toLowerCase();
    return `${host}${p}`;
  } catch {
    return String(raw).trim().toLowerCase();
  }
}

function extractRootHost(raw) {
  if (!raw) return "";
  try {
    return new URL(raw.trim()).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function normalizeTitleKey(title) {
  if (!title) return "";
  const cleaned = String(title)
    .replace(/\s*[·|—–-]\s*(?:CTA|Footer|404|Navbar|Pricing|Template|Website|Landing Page).*$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
  if (cleaned.length < 4) return "";
  if (
    /^(home|landing|portfolio|studio|agency|design|template|website|product|dashboard|app|blog|shop|store)$/.test(
      cleaned,
    )
  ) {
    return "";
  }
  return cleaned;
}

function inferStyles(text, defaults = []) {
  const hay = String(text || "").toLowerCase();
  const out = new Set(defaults);
  if (/\b(minimal|minimalist|clean|simple|white|monochrome|swiss|light)\b/.test(hay)) {
    out.add("极简留白");
  }
  if (/\b(dark|black|neon|cyber|obsidian|night|noir)\b/.test(hay)) {
    out.add("暗黑科技");
  }
  if (/\b(3d|animated|motion|webgl|interactive|scroll|playful|fun|kinetic|shader|fluid|liquid|wave|warp|orbs)\b/.test(hay)) {
    out.add("创意动效");
  }
  if (/\b(editorial|magazine|typography|typographic|serif|brutalist|retro|grain|halftone|ascii)\b/.test(hay)) {
    out.add("编辑杂志");
  }
  if (/\b(blur|blurred|glass|glassmorphism|translucent|frosted|gradient|aurora|glow|haze|mesh|iridescent|silk)\b/.test(hay)) {
    out.add("毛玻璃");
  }
  if (/\b(colorful|vibrant|illustrated|illustrative|illustration|pastel|bold|bright|vivid|chromatic|prismatic)\b/.test(hay)) {
    out.add("色彩鲜明");
  }
  if (out.size === 0) out.add("极简留白");
  return [...out];
}

async function fetchText(url, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15_000),
        headers: {
          "user-agent": UA,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });
      if (!res.ok) {
        if (res.status === 404 || res.status === 403) return null;
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.text();
    } catch {
      if (i === retries) return null;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  return null;
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  const results = new Array(items.length);
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// 1. CTA Gallery (https://www.cta.gallery/sitemap.xml -> /cta/*)
// ---------------------------------------------------------------------------
async function crawlCtaGallery(now) {
  const sm = await fetchText("https://www.cta.gallery/sitemap.xml");
  if (!sm) return [];
  const locs = [...sm.matchAll(/<loc>(https:\/\/www\.cta\.gallery\/cta\/[^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  console.log(`[cta.gallery] scanning ${locs.length} /cta/* detail pages...`);

  const NAV_CATEGORY_NOISE = new Set([
    "button",
    "call-to-buy",
    "download",
    "form",
    "modal-pop-up",
    "navigation",
    "newsletter",
    "pricing",
    "all-types",
  ]);

  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "");
    const title = rawTitle.replace(/\s*\|\s*Call-to-Action.*$/i, "").trim();
    const ogImgRaw = /property="og:image"\s+content="([^"]+)"/i.exec(html)?.[1];
    const ogImg = ogImgRaw ? decodeHtml(ogImgRaw) : "";
    if (!title || !ogImg || ogImg.includes("yXhxFS3RMgsD2U3vLGvsjBaE4Q")) return;

    const wMatch = /[?&]width=(\d+)/.exec(ogImg);
    const hMatch = /[?&]height=(\d+)/.exec(ogImg);
    const imageWidth = wMatch ? Number(wMatch[1]) : undefined;
    const imageHeight = hMatch ? Number(hMatch[1]) : undefined;

    const extLinks = [
      ...html.matchAll(
        /href="(https?:\/\/(?!(?:www\.)?cta\.gallery|framer|fonts\.|x\.com|twitter\.com|instagram\.com|linkedin\.com|webestica|iconstica|youtube\.com|tally\.so)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const liveUrl = extLinks[0];

    // Extract industry & mode tags specific to this CTA item
    const modeTags = [...new Set([...html.matchAll(/href="\.\.\/mode\/([^"]+)"/gi)].map((m) => m[1]))];
    const indTags = [...new Set([...html.matchAll(/href="\.\.\/industry\/([^"]+)"/gi)].map((m) => m[1]))];
    const rawCats = [...new Set([...html.matchAll(/href="\.\.\/categories\/([^"]+)"/gi)].map((m) => m[1]))]
      .filter((t) => !NAV_CATEGORY_NOISE.has(t));
    const tags = [...new Set(["CTA", ...indTags, ...modeTags, ...rawCats])]
      .map((t) => decodeURIComponent(t).replace(/-/g, " "))
      .slice(0, 6);

    const hay = `${title} ${tags.join(" ")}`;
    items.push({
      id: `web:cta:${sha1Short(detailUrl)}`,
      title: `${title} · CTA`,
      thumbnailUrl: ogImg,
      ...(imageWidth && imageHeight ? { imageWidth, imageHeight } : {}),
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "CTA 行动召唤",
      styles: inferStyles(hay),
      tags,
      sourceId: "cta-gallery",
      sourceName: "CTA Gallery",
      fetchedAt: now,
    });
  });

  console.log(`[cta.gallery] extracted ${items.length} CTA modules`);
  return items;
}

// ---------------------------------------------------------------------------
// 2. Footer Design (https://www.footer.design/sitemap.xml -> /sites/*)
// ---------------------------------------------------------------------------
async function crawlFooterDesign(now) {
  const sm = await fetchText("https://www.footer.design/sitemap.xml");
  if (!sm) return [];
  const locs = [...sm.matchAll(/<loc>(https:\/\/www\.footer\.design\/sites\/[^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  console.log(`[footer.design] scanning ${locs.length} /sites/* footer pages...`);

  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "");
    const title = rawTitle.replace(/^Footer\s*\|\s*/i, "").trim();
    const slug = detailUrl.split("/sites/")[1]?.replace(/\/+$/, "") || "";

    const imgs = [
      ...new Set(
        html.match(
          /https:\/\/cdn\.prod\.website-files\.com\/64fe1f9c06690a6cee3471ec\/[^"'\s<>]+\.(?:avif|webp|jpe?g|png)/gi,
        ) || [],
      ),
    ];
    const desktopImg =
      /<div class="site_image-container"[^>]*>[\s\S]{0,300}?<img[^>]+src="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+)"/i.exec(
        html,
      )?.[1] ||
      imgs.find((u) => slug && u.toLowerCase().includes(slug.toLowerCase()) && /desktop/i.test(u)) ||
      imgs.find((u) => /desktop/i.test(u)) ||
      imgs[0];
    if (!title || !desktopImg) return;

    const descMatch = /<h2 class="text-paragraph text-color-secondary"[^>]*>([\s\S]*?)<\/h2>/i.exec(html);
    const description = descMatch ? decodeHtml(descMatch[1].replace(/<[^>]+>/g, "")) : "";

    const viewWebsiteMatch =
      /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="[^"]*button secondary[^"]*"[^>]*>[\s\S]{0,120}?View Website/i.exec(
        html,
      ) ||
      /<a[^>]+class="[^"]*button secondary[^"]*"[^>]*href="(https?:\/\/[^"]+)"[^>]*>[\s\S]{0,120}?View Website/i.exec(
        html,
      );
    const liveUrl = cleanExternalUrl(viewWebsiteMatch?.[1]);

    // Extract ONLY this footer's own Styles & Type tags from `.site_hero-bottom`
    const heroBottomStart = html.indexOf('class="site_hero-bottom"');
    const heroBottomEnd =
      heroBottomStart >= 0 ? html.indexOf("Date Added", heroBottomStart) : -1;
    const tagSlice =
      heroBottomStart >= 0
        ? html.slice(
            heroBottomStart,
            heroBottomEnd > heroBottomStart ? heroBottomEnd : heroBottomStart + 3500,
          )
        : "";
    const tags = [
      ...new Set(
        [...tagSlice.matchAll(/href="\/(?:styles|types)\/([^"]+)"[^>]*>([^<]+)<\/a>/gi)].map((m) =>
          decodeHtml(m[2] || decodeURIComponent(m[1]).replace(/-/g, " ")),
        ),
      ),
    ].slice(0, 6);

    const hay = `${title} ${description} ${tags.join(" ")}`;
    items.push({
      id: `web:footer:${sha1Short(detailUrl)}`,
      title: `${title} · Footer`,
      ...(description ? { description: description.slice(0, 180) } : {}),
      thumbnailUrl: desktopImg,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "页脚",
      styles: inferStyles(hay),
      tags: ["Footer", ...tags].slice(0, 6),
      sourceId: "footer-design",
      sourceName: "Footer Design",
      fetchedAt: now,
    });
  });

  console.log(`[footer.design] extracted ${items.length} footers`);
  return items;
}

// ---------------------------------------------------------------------------
// 3. Scrolltide Shaders (https://www.scrolltide.co/shaders — RSC embedded JSON)
// ---------------------------------------------------------------------------
async function crawlScrolltideShaders(now) {
  const html = await fetchText("https://www.scrolltide.co/shaders");
  if (!html) return [];
  const unescaped = html.replace(/\\"/g, '"');

  const items = [];
  const seen = new Set();
  const re =
    /"id":(\d+),"slug":"([^"]+)","name":"([^"]+)","kind":"shader","category":"([^"]*)","description":"((?:[^"\\]|\\.)*)"[\s\S]{0,600}?"posterImage":"(https?:\/\/[^"]+)"[\s\S]{0,120}?"previewWidth":(\d+),"previewHeight":(\d+),"tags":\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(unescaped)) !== null) {
    const slug = m[2];
    const name = decodeHtml(m[3]);
    const rawCat = decodeHtml(m[4]);
    const description = decodeHtml(m[5].replace(/\\n/g, " "));
    const posterImage = m[6];
    const imageWidth = Number(m[7]) || 1536;
    const imageHeight = Number(m[8]) || 864;
    const rawTags = [...m[9].matchAll(/"([^"]+)"/g)].map((t) => t[1]);

    if (!slug || !posterImage || seen.has(slug)) continue;
    seen.add(slug);

    const tags = [...new Set(["Shader", ...(rawCat ? [rawCat] : []), ...rawTags])].slice(0, 6);
    const hay = `${name} ${rawCat} ${description} ${tags.join(" ")}`;

    items.push({
      id: `web:shader:${sha1Short(slug)}`,
      title: name,
      ...(description ? { description: description.slice(0, 180) } : {}),
      thumbnailUrl: posterImage,
      imageWidth,
      imageHeight,
      scope: "module",
      carrier: "screenshot",
      detailUrl: `https://www.scrolltide.co/shaders/${slug}`,
      category: "动态 Shader",
      styles: inferStyles(hay, ["创意动效"]),
      tags,
      sourceId: "scrolltide-shaders",
      sourceName: "Scrolltide Shaders",
      fetchedAt: now,
    });
  }
  console.log(`[scrolltide.co/shaders] extracted ${items.length} shaders`);
  return items;
}

// ---------------------------------------------------------------------------
// 4. Backgrounds.supply (54 wallpaper collections from /sitemap.xml)
// ---------------------------------------------------------------------------
async function crawlBackgroundsSupply(now) {
  const sm = await fetchText("https://backgrounds.supply/sitemap.xml");
  if (!sm) return [];
  const locs = [
    ...sm.matchAll(/<loc>(https:\/\/backgrounds\.supply\/wallpapers\/[^<]+)<\/loc>/g),
  ].map((m) => m[1]);
  console.log(`[backgrounds.supply] scanning ${locs.length} wallpaper collections...`);

  const items = [];
  const seenKey = new Set();
  await runPool(locs, 12, async (colUrl) => {
    const html = await fetchText(colUrl, 1);
    if (!html) return;
    const slug = colUrl.split("/wallpapers/")[1]?.replace(/\/+$/, "") || "background";
    const colTitle = slug
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

    // Prefer 800w webp over avif for maximum compatibility, deduplicated by base image path
    const allUrls = [
      ...new Set(
        html.match(
          /https:\/\/app\.backgrounds\.supply\/api\/r2-public\/sized\/[^"'\s<>]+-800w\.(?:webp|avif|jpg|png)/gi,
        ) || [],
      ),
    ];
    const byStem = new Map();
    for (const u of allUrls) {
      const stem = u.replace(/\.(webp|avif|jpg|png)$/i, "");
      const existing = byStem.get(stem);
      if (!existing || (u.endsWith(".webp") && !existing.endsWith(".webp"))) {
        byStem.set(stem, u);
      }
    }

    let idx = 0;
    for (const imgUrl of byStem.values()) {
      if (seenKey.has(imgUrl)) continue;
      seenKey.add(imgUrl);
      idx += 1;
      const hay = `${colTitle} ${slug} background wallpaper`;
      items.push({
        id: `web:bgsupply:${sha1Short(imgUrl)}`,
        title: `${colTitle} #${String(idx).padStart(2, "0")}`,
        description: `${colTitle} 系列网页视觉背景素材 · Backgrounds.supply`,
        thumbnailUrl: imgUrl,
        imageWidth: 800,
        imageHeight: 500,
        scope: "module",
        carrier: "screenshot",
        detailUrl: colUrl,
        category: "背景纹理",
        styles: inferStyles(hay, ["毛玻璃"]),
        tags: ["Background", colTitle],
        sourceId: "backgrounds-supply",
        sourceName: "Backgrounds.supply",
        fetchedAt: now,
      });
    }
  });

  console.log(`[backgrounds.supply] extracted ${items.length} background assets`);
  return items;
}

// ---------------------------------------------------------------------------
// 3-Tier Cross-Source Smart Deduplication (keeps richest item, unions tags)
// ---------------------------------------------------------------------------
const SOURCE_PRIORITY = {
  "recent-design": 6,
  "modulify-templates": 5,
  "cta-gallery": 5,
  "footer-design": 5,
  "scrolltide-shaders": 5,
  "backgrounds-supply": 4,
  landdding: 3,
  "on-design": 2,
};

function richnessScore(item) {
  let score = SOURCE_PRIORITY[item.sourceId] ?? 1;
  if (item.liveUrl) score += 10;
  if (item.description && item.description.length > 12) score += 3;
  if (item.imageWidth && item.imageHeight) score += 2;
  if (item.color) score += 1;
  score += Math.min(4, (item.tags || []).length * 0.5);
  return score;
}

function mergeDuplicateItems(primary, secondary) {
  const [winner, loser] =
    richnessScore(primary) >= richnessScore(secondary) ? [primary, secondary] : [secondary, primary];
  const mergedTags = [...new Set([...(winner.tags || []), ...(loser.tags || [])])].slice(0, 8);
  const mergedStyles = [...new Set([...(winner.styles || []), ...(loser.styles || [])])].slice(0, 4);
  return {
    ...winner,
    ...(winner.liveUrl ? {} : loser.liveUrl ? { liveUrl: loser.liveUrl, carrier: "live-page" } : {}),
    ...(winner.description ? {} : loser.description ? { description: loser.description } : {}),
    ...(winner.color ? {} : loser.color ? { color: loser.color } : {}),
    ...(winner.imageWidth ? {} : loser.imageWidth ? { imageWidth: loser.imageWidth, imageHeight: loser.imageHeight } : {}),
    tags: mergedTags,
    styles: mergedStyles.length ? mergedStyles : winner.styles,
  };
}

function deduplicateCatalog(allItems) {
  const records = [];
  const byLiveKey = new Map();
  const byThumbKey = new Map();
  const byTitleKey = new Map();

  let dupByUrl = 0;
  let dupByThumb = 0;
  let dupByTitle = 0;

  for (const item of allItems) {
    const scope = item.scope || "full-site";
    const ns = scope === "module" ? `module:${item.category || "misc"}` : "full-site";
    const liveKey = item.liveUrl ? `${ns}:${normalizeUrlKey(item.liveUrl)}` : "";
    const thumbKey = item.thumbnailUrl ? `${ns}:${normalizeUrlKey(item.thumbnailUrl)}` : "";
    const titleNorm = normalizeTitleKey(item.title);
    const titleKey = titleNorm ? `${ns}:${titleNorm}` : "";

    let existingIdx = -1;
    let reason = "";

    if (liveKey && byLiveKey.has(liveKey)) {
      existingIdx = byLiveKey.get(liveKey);
      reason = "url";
    } else if (thumbKey && byThumbKey.has(thumbKey)) {
      existingIdx = byThumbKey.get(thumbKey);
      reason = "thumb";
    } else if (titleKey && byTitleKey.has(titleKey)) {
      const candIdx = byTitleKey.get(titleKey);
      const cand = records[candIdx];
      const hostA = extractRootHost(cand.liveUrl);
      const hostB = extractRootHost(item.liveUrl);
      // Merge by title unless both have distinct real hosts (e.g. different companies sharing a word)
      if (!hostA || !hostB || hostA === hostB) {
        existingIdx = candIdx;
        reason = "title";
      }
    }

    if (existingIdx >= 0) {
      if (reason === "url") dupByUrl++;
      else if (reason === "thumb") dupByThumb++;
      else dupByTitle++;
      const merged = mergeDuplicateItems(records[existingIdx], item);
      records[existingIdx] = merged;
      if (merged.liveUrl) byLiveKey.set(`${ns}:${normalizeUrlKey(merged.liveUrl)}`, existingIdx);
      if (merged.thumbnailUrl) byThumbKey.set(`${ns}:${normalizeUrlKey(merged.thumbnailUrl)}`, existingIdx);
      continue;
    }

    const idx = records.length;
    records.push(item);
    if (liveKey) byLiveKey.set(liveKey, idx);
    if (thumbKey) byThumbKey.set(thumbKey, idx);
    if (titleKey && !byTitleKey.has(titleKey)) byTitleKey.set(titleKey, idx);
  }

  return {
    items: records,
    stats: {
      inputCount: allItems.length,
      outputCount: records.length,
      removedTotal: allItems.length - records.length,
      dupByUrl,
      dupByThumb,
      dupByTitle,
    },
  };
}

function interleaveBySource(items) {
  const buckets = new Map();
  for (const item of items) {
    const arr = buckets.get(item.sourceId) ?? [];
    arr.push(item);
    buckets.set(item.sourceId, arr);
  }
  const preferredOrder = [
    "recent-design",
    "cta-gallery",
    "footer-design",
    "scrolltide-shaders",
    "modulify-templates",
    "backgrounds-supply",
    "landdding",
    "on-design",
  ];
  const queues = [];
  for (const id of preferredOrder) {
    const q = buckets.get(id);
    if (q?.length) {
      queues.push(q);
      buckets.delete(id);
    }
  }
  for (const q of buckets.values()) {
    if (q.length) queues.push(q);
  }
  const out = [];
  let cursor = 0;
  while (queues.length > 0) {
    const idx = cursor % queues.length;
    const next = queues[idx].shift();
    if (next) out.push(next);
    if (queues[idx].length === 0) queues.splice(idx, 1);
    else cursor += 1;
  }
  return out;
}

async function main() {
  const now = Date.now();
  const existing = fs.existsSync(CATALOG_PATH)
    ? JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"))
    : { items: [], sourceStatus: {} };

  // Keep existing user-curated full-site items
  const KEEP_FULL_SOURCES = new Set(["landdding", "modulify-templates", "recent-design", "on-design"]);
  const existingFullSites = (existing.items || []).filter(
    (it) => it.scope === "full-site" && KEEP_FULL_SOURCES.has(it.sourceId),
  );

  const [ctaItems, footerItems, shaderItems, bgItems] = await Promise.all([
    crawlCtaGallery(now),
    crawlFooterDesign(now),
    crawlScrolltideShaders(now),
    crawlBackgroundsSupply(now),
  ]);

  const combined = [
    ...existingFullSites,
    ...ctaItems,
    ...footerItems,
    ...shaderItems,
    ...bgItems,
  ];

  const { items: deduped, stats } = deduplicateCatalog(combined);
  const interleaved = interleaveBySource(deduped);

  const bySource = {};
  const byCategory = {};
  for (const it of interleaved) {
    bySource[it.sourceId] = (bySource[it.sourceId] || 0) + 1;
    byCategory[it.category] = (byCategory[it.category] || 0) + 1;
  }

  const output = {
    schemaVersion: 1,
    updatedAt: new Date(now).toISOString(),
    items: interleaved,
    sourceStatus: {
      ...(existing.sourceStatus || {}),
      "cta-gallery": { ok: ctaItems.length > 0 },
      "footer-design": { ok: footerItems.length > 0 },
      "scrolltide-shaders": { ok: shaderItems.length > 0 },
      "backgrounds-supply": { ok: bgItems.length > 0 },
    },
  };

  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  const tmp = `${CATALOG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(output, null, 2), "utf8");
  fs.renameSync(tmp, CATALOG_PATH);

  const fullCount = interleaved.filter((i) => i.scope === "full-site").length;
  const modCount = interleaved.filter((i) => i.scope === "module").length;
  console.log("\n=== MODULE CRAWL + FULL DEDUP DONE ===");
  console.log("Dedup stats:", JSON.stringify(stats));
  console.log(`Final catalog: ${interleaved.length} (full-site: ${fullCount}, module: ${modCount})`);
  console.log("By source:", JSON.stringify(bySource, null, 2));
  console.log("By category:", JSON.stringify(byCategory, null, 2));
}

main().catch((err) => {
  console.error("crawl-web-modules-and-dedup failed:", err);
  process.exit(1);
});
