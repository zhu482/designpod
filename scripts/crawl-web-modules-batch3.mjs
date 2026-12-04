#!/usr/bin/env node
/**
 * Full-volume extractor for Batch 3 curated sources:
 *  1. details.so       (3,407 animated web details & micro-interactions via video-sitemap.xml)
 *  2. ogimage.gallery  (913 hand-picked OG social preview cards via sitemap.xml)
 *  3. posts.design     (5,496 brand launch & social design posts via sitemap.xml)
 *
 * Merges with existing catalog, runs category-scoped 3-tier cross-source deduplication,
 * and writes web-inspiration.json.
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
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function sha1Short(input) {
  return createHash("sha1").update(String(input)).digest("hex").slice(0, 14);
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&#8217;|&#x2019;/gi, "'")
    .replace(/&#8211;|&#x2013;|&ndash;/gi, "–")
    .replace(/&#8212;|&#x2014;|&mdash;/gi, "—")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExternalUrl(raw) {
  if (!raw) return undefined;
  const decoded = decodeHtml(raw).trim();
  if (!/^https?:\/\//i.test(decoded)) return undefined;
  try {
    const u = new URL(decoded);
    for (const p of [
      "ref",
      "via",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
      "utm_term",
      "source",
    ]) {
      u.searchParams.delete(p);
    }
    return u.toString();
  } catch {
    return undefined;
  }
}

function normalizeUrlKey(raw) {
  if (!raw) return "";
  try {
    const u = new URL(raw);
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
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function normalizeTitleKey(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/\s*[·|—–-]\s*(footer|cta|hero|navbar|pricing|404|bento|og image|details|template|webflow|framer|unsection|landingfolio).*$/i, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "")
    .trim();
}

function inferStyles(hay, fallback = ["极简留白"]) {
  const s = String(hay || "").toLowerCase();
  const out = new Set();
  if (/(dark|night|black|noir|cyber|neon|glow|midnight|obsidian|void|shadow)/.test(s)) out.add("暗黑科技");
  if (/(minimal|clean|simple|mono|monochrome|monochromatic|white|light|calm|flat|swiss|whitespace)/.test(s)) out.add("极简留白");
  if (/(3d|webgl|three\.js|threejs|spline|shader|orb|sphere|metal|metallic|chrome|sculpture|spatial|isometric|depth)/.test(s)) out.add("3D 立体");
  if (/(motion|animat|kinetic|interactive|scroll|parallax|gsap|fluid|liquid|wave|ripple|swirl|dynamic|shader|transition|hover|cursor|preloader|morphing|micro-interaction)/.test(s)) out.add("创意动效");
  if (/(editorial|magazine|serif|type|typographic|typography|large type|small type|grid|publication|journal|print|book)/.test(s)) out.add("编辑杂志");
  if (/(glass|blur|frosted|aurora|mesh|gradient|pastel|holographic|iridescent|dreamy|mist|soft|glow)/.test(s)) out.add("毛玻璃");
  if (/(color|colorful|vibrant|bright|bold|playful|fun|pop|vivid|saturated|rainbow|illustration|illustrative)/.test(s)) out.add("色彩鲜明");
  if (/(retro|vintage|brutal|brutalist|pixel|ascii|halftone|dither|grain|film|analog|nostalgia|y2k|punk|collage|unusual layout)/.test(s)) out.add("复古排版");
  if (out.size === 0) for (const f of fallback) out.add(f);
  return [...out].slice(0, 4);
}

function getMeta(html, name) {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)="${name}"[^>]+content="([^"]+)"`, "i");
  const re2 = new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="${name}"`, "i");
  return decodeHtml(re1.exec(html)?.[1] || re2.exec(html)?.[1] || "");
}

async function fetchText(url, retries = 1, timeoutMs = 12_000) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });
      if (!res.ok) {
        if (attempt === retries) return null;
        continue;
      }
      return await res.text();
    } catch {
      if (attempt === retries) return null;
    }
  }
  return null;
}

async function runPool(items, concurrency, fn) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

// ---------------------------------------------------------------------------
// 1. Details.so (https://www.details.so/video-sitemap.xml — 3,407 web details)
// ---------------------------------------------------------------------------
function classifyDetailsCategory(desc) {
  const lead = String(desc || "").split(".")[0].toLowerCase();
  // Keep animations, transitions, loaders, cursors, hover, 3D, micro-interactions in "3D 与动效"
  if (
    /(transition|scroll animation|preloader|loader|cursor|hover|morph|3d|webgl|parallax|marquee|carousel|draggable|text reveal|micro-?interaction|animation|button|drawer|modal|accordion|tab|dropdown|slider|menu animation)/.test(
      lead,
    )
  ) {
    return "3D 与动效";
  }
  if (/\bhero\b/.test(lead)) return "Hero 首屏";
  if (/\b(navigation|navbar|header|menu)\b/.test(lead)) return "导航栏";
  if (/\bbento\b/.test(lead)) return "Bento 网格";
  if (/\bpricing\b/.test(lead)) return "定价页";
  if (/\bfooter\b/.test(lead)) return "页脚";
  if (/\bcta\b|call to action/.test(lead)) return "CTA 行动召唤";
  if (/\b404\b|error page/.test(lead)) return "404 与空状态";
  if (/\b(faq|contact|form)\b/.test(lead)) return "FAQ 与表单联系";
  if (/\b(testimonial|review|social proof|case stud|stats|logo)\b/.test(lead)) return "用户评价与信任";
  if (/\b(about|team|career|blog|article|timeline)\b/.test(lead)) return "关于与团队";
  if (/\b(login|sign ?in|sign ?up|auth)\b/.test(lead)) return "登录与注册";
  if (/\b(feature|product|service|showcase|gallery|works|portfolio|card|list|grid|row)\b/.test(lead)) return "特性展示";
  return "3D 与动效";
}

function extractDetailsTag(desc) {
  const lead = String(desc || "").split(".")[0];
  const m = /^(.+?)\s+(?:design|section)\s+(?:with|on)\s+/i.exec(lead) || /^(.+?)\s+on\s+/i.exec(lead);
  const raw = (m?.[1] || "").replace(/\s+section$/i, "").trim();
  return raw && raw.length <= 36 ? raw : "";
}

async function crawlDetailsSo(now) {
  const xml = await fetchText("https://www.details.so/video-sitemap.xml", 2, 20_000);
  if (!xml) return [];
  const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)];
  console.log(`[1. details.so] parsing ${blocks.length} video-sitemap entries...`);

  const items = [];
  for (const m of blocks) {
    const b = m[1];
    const detailUrl = decodeHtml(/<loc>([^<]+)<\/loc>/i.exec(b)?.[1] || "");
    const thumbUrl = decodeHtml(/<video:thumbnail_loc>([^<]+)<\/video:thumbnail_loc>/i.exec(b)?.[1] || "");
    const rawTitle = decodeHtml(/<video:title>([^<]+)<\/video:title>/i.exec(b)?.[1] || "");
    const desc = decodeHtml(/<video:description>([\s\S]*?)<\/video:description>/i.exec(b)?.[1] || "");
    if (!detailUrl || !thumbUrl || !rawTitle) continue;

    const category = classifyDetailsCategory(desc);
    const detailTag = extractDetailsTag(desc);
    const title = detailTag ? `${rawTitle} · ${detailTag}` : rawTitle;
    const tags = [...new Set(["Details.so", ...(detailTag ? [detailTag] : []), "Motion"])].slice(0, 6);
    const hay = `${title} ${desc} ${tags.join(" ")}`;

    items.push({
      id: `web:details:${sha1Short(detailUrl)}`,
      title,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: thumbUrl,
      imageWidth: 1280,
      imageHeight: 720,
      scope: "module",
      carrier: "screenshot",
      detailUrl,
      category,
      styles: inferStyles(hay, ["创意动效"]),
      tags,
      sourceId: "details-so",
      sourceName: "Details.so",
      fetchedAt: now,
    });
  }
  console.log(`[1. details.so] extracted ${items.length} interactive web details`);
  return items;
}

// ---------------------------------------------------------------------------
// 2. OGimage.gallery (https://www.ogimage.gallery/sitemap.xml — 913 OG cards)
// ---------------------------------------------------------------------------
async function crawlOgImageGallery(now) {
  const sm = await fetchText("https://www.ogimage.gallery/sitemap.xml", 2);
  if (!sm) return [];
  const locs = [
    ...sm.matchAll(/<loc>(https:\/\/www\.ogimage\.gallery\/og-images\/[^<]+)<\/loc>/g),
  ].map((m) => m[1]);
  console.log(`[2. ogimage.gallery] scanning ${locs.length} OG image detail pages...`);

  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const ogImg = getMeta(html, "og:image");
    if (!ogImg || !/^https?:\/\//i.test(ogImg)) return;

    const h1 = decodeHtml(/<h1[^>]*class="[^"]*heading-1-show[^"]*"[^>]*>([^<]+)<\/h1>/i.exec(html)?.[1] || "");
    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "")
      .replace(/^OGimage\.gallery\s*\|\s*/i, "")
      .replace(/\s+OG Image from .*$/i, "")
      .trim();
    const title = h1 || rawTitle;
    if (!title) return;

    const linkM =
      /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="[^"]*link-to-source[^"]*"/i.exec(html) ||
      /<a[^>]+class="[^"]*link-to-source[^"]*"[^>]*href="(https?:\/\/[^"]+)"/i.exec(html);
    const liveUrl = cleanExternalUrl(linkM?.[1]);

    // Extract item-specific category tag near heading (before related cards)
    const showIdx = html.indexOf("heading-1-show");
    const tagSlice = showIdx >= 0 ? html.slice(showIdx, showIdx + 2400) : "";
    const cats = [
      ...new Set(
        [...tagSlice.matchAll(/href="\/category\/([^"]+)"[^>]*>([^<]+)<\/a>/gi)].map((m) =>
          decodeHtml(m[2] || m[1]),
        ),
      ),
    ].slice(0, 4);

    const hay = `${title} ${cats.join(" ")}`;
    items.push({
      id: `web:ogimg:${sha1Short(detailUrl)}`,
      title: `${title} · OG`,
      thumbnailUrl: ogImg,
      imageWidth: 1200,
      imageHeight: 630,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "OG 社交卡片",
      styles: inferStyles(hay),
      tags: ["OG Image", ...cats].slice(0, 6),
      sourceId: "ogimage-gallery",
      sourceName: "OGimage.gallery",
      fetchedAt: now,
    });
  });
  console.log(`[2. ogimage.gallery] extracted ${items.length} OG cards`);
  return items;
}

// ---------------------------------------------------------------------------
// 3. Posts.design (https://posts.design/sitemap.xml — 5,496 brand posts)
// ---------------------------------------------------------------------------
async function crawlPostsDesign(now) {
  const sm = await fetchText("https://posts.design/sitemap.xml", 2, 15_000);
  if (!sm) return [];
  const allLocs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const postLocs = allLocs.filter((u) => /^https:\/\/posts\.design\/[^/?#]+-\d{4}-\d{2}-\d{2}$/.test(u));
  console.log(`[3. posts.design] scanning ${postLocs.length} brand post detail pages...`);

  const items = [];
  let done = 0;
  await runPool(postLocs, 32, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1, 10_000);
    done += 1;
    if (done % 1000 === 0) {
      console.log(`[3. posts.design] progress ${done}/${postLocs.length} (valid=${items.length})`);
    }
    if (!html) return;

    const unescaped = html.replace(/\\"/g, '"');
    const mediaImgs = [
      ...new Set(
        unescaped.match(
          /https:\/\/posts\.design\/images\/posts\/[^"'\s<>\\]+\.(?:webp|png|jpe?g|avif)/gi,
        ) || [],
      ),
    ];
    // Pick highest-width responsive image (prefer w1200 / w1080 / non-thumb)
    const bestImg =
      mediaImgs.find((u) => /-w1200-/.test(u)) ||
      mediaImgs.find((u) => /-w1080-/.test(u)) ||
      mediaImgs.find((u) => /-w800-/.test(u)) ||
      mediaImgs[0];
    if (!bestImg) return;

    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "")
      .replace(/\s*[—–|-]\s*posts\.design\s*$/i, "")
      .trim();
    if (!rawTitle) return;
    const title = rawTitle.length > 72 ? `${rawTitle.slice(0, 70)}…` : rawTitle;
    const desc = getMeta(html, "description");

    // Extract brand & category tags from detail links
    const brandTags = [
      ...new Set(
        [...html.matchAll(/href="\/brands\/([^"?#]+)"/gi)].map((m) =>
          decodeURIComponent(m[1]).replace(/-/g, " "),
        ),
      ),
    ].slice(0, 2);
    const subjTags = [
      ...new Set(
        [...html.matchAll(/href="\/(?:subjects|categories)\/([^"?#]+)"/gi)].map((m) =>
          decodeURIComponent(m[1]).replace(/-/g, " "),
        ),
      ),
    ].slice(0, 3);

    // Optional external brand link (prefer real brand website over x.com if present)
    const extLinks = [
      ...html.matchAll(
        /href="(https?:\/\/(?!posts\.design|www\.posts\.design|x\.com\/postsdesign|twitter\.com\/postsdesign|fonts\.|cdn\.)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const brandLiveUrl = extLinks.find((u) => !/(?:^|\.)(?:x\.com|twitter\.com)$/i.test(extractRootHost(u)));

    const tags = [...new Set(["Brand Post", ...brandTags, ...subjTags])].slice(0, 6);
    const hay = `${title} ${desc} ${tags.join(" ")}`;

    items.push({
      id: `web:postsdesign:${sha1Short(detailUrl)}`,
      title,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: bestImg,
      imageWidth: 1200,
      imageHeight: 675,
      scope: "module",
      carrier: "screenshot",
      ...(brandLiveUrl ? { liveUrl: brandLiveUrl } : {}),
      detailUrl,
      category: "品牌社媒视觉",
      styles: inferStyles(hay),
      tags,
      sourceId: "posts-design",
      sourceName: "Posts.design",
      fetchedAt: now,
    });
  });

  console.log(`[3. posts.design] extracted ${items.length} brand posts`);
  return items;
}

// ---------------------------------------------------------------------------
// 3-Tier Category-Scoped Cross-Source Smart Deduplication
// ---------------------------------------------------------------------------
const SOURCE_PRIORITY = {
  "recent-design": 6,
  "hero-gallery": 6,
  supahero: 5,
  bentogrids: 6,
  "navbar-gallery": 6,
  "pricing-pages": 6,
  "404s-design": 6,
  "empty-states": 6,
  "cta-gallery": 6,
  "footer-design": 6,
  "ogimage-gallery": 6,
  "details-so": 6,
  "posts-design": 5,
  "scrolltide-shaders": 5,
  "backgrounds-supply": 5,
  unsection: 5,
  landingfolio: 4,
  "modulify-templates": 5,
  landdding: 3,
  "on-design": 2,
};

function richnessScore(item) {
  let score = SOURCE_PRIORITY[item.sourceId] ?? 1;
  if (item.liveUrl) score += 10;
  if (item.description && item.description.length > 15) score += 3;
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
    ...(winner.liveUrl ? {} : loser.liveUrl ? { liveUrl: loser.liveUrl, carrier: winner.carrier === "live-page" ? "live-page" : loser.carrier } : {}),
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
    // For brand social posts (multiple distinct campaign graphics from the same company),
    // do not collapse distinct posts solely by company homepage liveUrl.
    const useLiveKey = item.sourceId !== "posts-design" && Boolean(item.liveUrl);
    const liveKey = useLiveKey ? `${ns}:${normalizeUrlKey(item.liveUrl)}` : "";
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
      if (item.sourceId !== "details-so" && item.sourceId !== "posts-design" && (!hostA || !hostB || hostA === hostB)) {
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
      if (useLiveKey && merged.liveUrl) byLiveKey.set(`${ns}:${normalizeUrlKey(merged.liveUrl)}`, existingIdx);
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
    "details-so",
    "ogimage-gallery",
    "posts-design",
    "hero-gallery",
    "supahero",
    "bentogrids",
    "navbar-gallery",
    "pricing-pages",
    "404s-design",
    "cta-gallery",
    "footer-design",
    "unsection",
    "landingfolio",
    "scrolltide-shaders",
    "backgrounds-supply",
    "empty-states",
    "modulify-templates",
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
  const onlyArg = process.argv.find((a) => a.startsWith("--only="))?.slice("--only=".length);
  const onlySet = onlyArg ? new Set(onlyArg.split(",").map((s) => s.trim()).filter(Boolean)) : null;
  const shouldRun = (id) => !onlySet || onlySet.has(id);

  const now = Date.now();
  const existing = fs.existsSync(CATALOG_PATH)
    ? JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"))
    : { items: [], sourceStatus: {} };

  const ALL_B3 = ["details-so", "ogimage-gallery", "posts-design"];
  const replaceIds = new Set(ALL_B3.filter(shouldRun));
  const preserved = (existing.items || []).filter((it) => !replaceIds.has(it.sourceId));

  const [detailsItems, ogItems, postsItems] = await Promise.all([
    shouldRun("details-so") ? crawlDetailsSo(now) : [],
    shouldRun("ogimage-gallery") ? crawlOgImageGallery(now) : [],
    shouldRun("posts-design") ? crawlPostsDesign(now) : [],
  ]);

  const combined = [...preserved, ...detailsItems, ...ogItems, ...postsItems];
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
      ...(shouldRun("details-so") ? { "details-so": { ok: detailsItems.length > 0 } } : {}),
      ...(shouldRun("ogimage-gallery") ? { "ogimage-gallery": { ok: ogItems.length > 0 } } : {}),
      ...(shouldRun("posts-design") ? { "posts-design": { ok: postsItems.length > 0 } } : {}),
    },
  };

  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  const tmp = `${CATALOG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(output, null, 2), "utf8");
  fs.renameSync(tmp, CATALOG_PATH);

  const fullCount = interleaved.filter((i) => i.scope === "full-site").length;
  const modCount = interleaved.filter((i) => i.scope === "module").length;
  console.log("\n=== BATCH 3 (DETAILS.SO + OGIMAGE + POSTS.DESIGN) DONE ===");
  console.log("Raw extracted:", JSON.stringify({
    "details-so": detailsItems.length,
    "ogimage-gallery": ogItems.length,
    "posts-design": postsItems.length,
  }));
  console.log("Dedup stats:", JSON.stringify(stats));
  console.log(`Final catalog: ${interleaved.length} (full-site: ${fullCount}, module: ${modCount})`);
  console.log("By source:", JSON.stringify(bySource, null, 2));
  console.log("By category:", JSON.stringify(byCategory, null, 2));
}

main().catch((err) => {
  console.error("crawl-web-modules-batch3 failed:", err);
  process.exit(1);
});
