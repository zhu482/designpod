#!/usr/bin/env node
/**
 * Full-catalog batch extractor for curated full-site web inspiration sources:
 * 1. landdding.com   (~2,769 landings + 95 category pages + 146 tag pages)
 * 2. recent.design   (formerly godly.website — sitemap /i/* website entries + tags + liveUrl)
 * 3. dark.design     (~247 dark-themed full sites with liveUrl, description & category)
 * 4. modulify.ai     (141 free full-site templates with live preview URLs)
 * 5. on.design       (curated web/UI gallery posts with high-res images)
 *
 * Note: land-book.com is gated by Cloudflare anti-bot challenge and intentionally skipped.
 *
 * Merges extracted full-site items with existing module items (`404`, `navbar`,
 * `pricing`, `footer`) and writes the unified catalog to Loom's local
 * `web-inspiration.json` (ready for `sync-web-inspiration-cloud.mjs`).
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
    const drop = /^(utm_|ref$|via$|source$|partner$|campaign_)/i;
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
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return String(raw).trim().toLowerCase();
  }
}

function inferFullSiteCategory(text, fallback = "官网品牌") {
  const hay = String(text || "").toLowerCase();
  if (/\b(ai|llm|agent|gpt|copilot|machine learning|neural|model|artificial intelligence|genai)\b/.test(hay)) {
    return "AI 产品";
  }
  if (/\b(saas|dashboard|software|platform|analytics|devtool|developer|cloud|api|app|crm|fintech|productivity|tool|workspace|infra|database|security|payment|crypto|web3)\b/.test(hay)) {
    return "SaaS 应用";
  }
  if (/\b(studio|agency|creative|design studio|labs|collective|consultancy|branding|production)\b/.test(hay)) {
    return "创意机构";
  }
  if (/\b(portfolio|designer|engineer|architect|personal|freelance|photographer|artist|director|developer portfolio)\b/.test(hay)) {
    return "作品集";
  }
  if (/\b(landing|launch|waitlist|product|startup|ecommerce|e-commerce|shop|store|hardware|consumer|template)\b/.test(hay)) {
    return "产品落地页";
  }
  return fallback;
}

function inferStyles(text, defaults = []) {
  const hay = String(text || "").toLowerCase();
  const out = new Set(defaults);
  if (/\b(minimal|minimalist|clean|simple|white|monochrome|swiss|light|whitespace)\b/.test(hay)) {
    out.add("极简留白");
  }
  if (/\b(dark|black|neon|cyber|obsidian|night|noir)\b/.test(hay)) {
    out.add("暗黑科技");
  }
  if (/\b(3d|animated|motion|webgl|interactive|scroll|playful|fun|kinetic|shader|gsap|spline)\b/.test(hay)) {
    out.add("创意动效");
  }
  if (/\b(editorial|magazine|typography|serif|brutalist|publishing|blog|journal|retro|swiss)\b/.test(hay)) {
    out.add("编辑杂志");
  }
  if (/\b(blur|blurred|glass|glassmorphism|translucent|frosted|gradient|aurora|glow)\b/.test(hay)) {
    out.add("毛玻璃");
  }
  if (/\b(colorful|vibrant|illustrated|illustration|pastel|bold|playful|vivid|bright)\b/.test(hay)) {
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
    } catch (err) {
      if (i === retries) return null;
      await new Promise((r) => setTimeout(r, 350 * (i + 1)));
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

function parseNextData(html) {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html || "");
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1. Dark.Design (full homepage payload ~247 sites)
// ---------------------------------------------------------------------------
async function crawlDarkDesign(now) {
  const html = await fetchText("https://www.dark.design/");
  if (!html) return [];
  const items = [];
  const seen = new Set();
  const unescaped = html.replace(/\\"/g, '"');
  const re =
    /"url":"(https?:\/\/[^"]+)","slug":"([^"]+)","description":"((?:[^"\\]|\\.)*)","screenshot_url":"(https?:\/\/[^"]+)"[\s\S]{0,420}?"categories":\{"id":"[^"]+","name":"([^"]+)"/g;
  let match;
  while ((match = re.exec(unescaped)) !== null) {
    const liveUrl = cleanExternalUrl(match[1]);
    const slug = match[2] ?? "";
    const description = decodeHtml((match[3] ?? "").replace(/\\n/g, " "));
    const thumbnailUrl = match[4] ?? "";
    const rawCat = decodeHtml(match[5] ?? "");
    if (!liveUrl || !thumbnailUrl || /sponsor/i.test(thumbnailUrl)) continue;
    const key = normalizeUrlKey(liveUrl);
    if (seen.has(key)) continue;
    seen.add(key);

    const slugTitle = slug
      .replace(/-\d{10,}$/, "")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
    const title = slugTitle || new URL(liveUrl).hostname.replace(/^www\./, "");
    const category = inferFullSiteCategory(`${rawCat} ${title} ${description}`, "官网品牌");
    const styles = inferStyles(`${rawCat} ${description}`, ["暗黑科技"]);

    items.push({
      id: `web:dark:${sha1Short(liveUrl)}`,
      title,
      ...(description ? { description: description.slice(0, 200) } : {}),
      thumbnailUrl,
      scope: "full-site",
      carrier: "live-page",
      liveUrl,
      detailUrl: `https://www.dark.design/website/${slug}`,
      category,
      styles,
      tags: rawCat ? [rawCat, "Dark"] : ["Dark"],
      sourceId: "dark-design",
      sourceName: "Dark.Design",
      fetchedAt: now,
    });
  }
  console.log(`[dark.design] extracted ${items.length} full-site items`);
  return items;
}

// ---------------------------------------------------------------------------
// 2. Modulify Templates (141 free full-site templates)
// ---------------------------------------------------------------------------
async function crawlModulifyTemplates(now) {
  const html = await fetchText("https://modulify.ai/templates");
  if (!html) return [];
  const items = [];
  const seen = new Set();
  const cardRe = /<article class="tg-card"[\s\S]*?<\/article>/gi;
  let m;
  while ((m = cardRe.exec(html)) !== null) {
    const block = m[0];
    const thumbnailUrl = /<img[^>]+class="tg-shot"[^>]+src="(https?:\/\/[^"]+)"/i.exec(block)?.[1]
      || /<img[^>]+src="(https:\/\/cdn\.modulify\.ai\/[^"]+)"/i.exec(block)?.[1];
    const liveUrl = cleanExternalUrl(/<a[^>]+class="tg-preview"[^>]+href="(https?:\/\/[^"]+)"/i.exec(block)?.[1]);
    const cloneUrl = cleanExternalUrl(/<a[^>]+class="tg-clone"[^>]+href="(https?:\/\/[^"]+)"/i.exec(block)?.[1]);
    const rawName = decodeHtml(/<h3[^>]*class="tg-name"[^>]*>([\s\S]*?)<\/h3>/i.exec(block)?.[1]?.replace(/<[^>]+>/g, "") || "");
    if (!thumbnailUrl || !rawName) continue;
    const key = normalizeUrlKey(liveUrl || cloneUrl || thumbnailUrl);
    if (seen.has(key)) continue;
    seen.add(key);

    const title = rawName.replace(/\s+Template$/i, "").trim() || rawName;
    const category = inferFullSiteCategory(title, "产品落地页");
    const styles = inferStyles(title, ["极简留白"]);

    items.push({
      id: `web:modulify:${sha1Short(key)}`,
      title,
      description: `${rawName} · Modulify 精选可复刻整站模板`,
      thumbnailUrl,
      scope: "full-site",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: cloneUrl || "https://modulify.ai/templates",
      category,
      styles,
      tags: ["Template", "Webflow"],
      sourceId: "modulify-templates",
      sourceName: "Modulify",
      fetchedAt: now,
    });
  }
  console.log(`[modulify.ai] extracted ${items.length} full-site templates`);
  return items;
}

// ---------------------------------------------------------------------------
// 3. Landdding.com (~2,769 landings + full category & tag enrichment)
// ---------------------------------------------------------------------------
function guessLiveUrlFromLandddingSlug(slug) {
  // Slugs look like `replay-ai-65ea4b93`, `town-com-04b4dae6`, `linear-app-1234abcd`
  const cleaned = String(slug || "").replace(/-[0-9a-f]{6,10}$/i, "");
  const m = /^([a-z0-9-]+)-(com|ai|io|co|app|dev|design|org|net|xyz|so|gg|me|studio|tech|sh|cloud|art|site|page|website|agency)$/i.exec(cleaned);
  if (!m) return undefined;
  return `https://${m[1]}.${m[2].toLowerCase()}`;
}

async function crawlLanddding(now) {
  const homeHtml = await fetchText("https://landdding.com/");
  const homeNd = parseNextData(homeHtml);
  const totalPages = Math.min(120, Number(homeNd?.props?.pageProps?.totalPages) || 93);

  const bySlug = new Map();
  const tagsBySlug = new Map();
  const catsBySlug = new Map();

  const addPost = (post, extraCat, extraTag) => {
    if (!post || !post.Slug || !post.Thumbnail) return;
    const slug = String(post.Slug);
    if (!bySlug.has(slug)) {
      bySlug.set(slug, post);
    }
    if (extraCat) {
      let s = catsBySlug.get(slug);
      if (!s) {
        s = new Set();
        catsBySlug.set(slug, s);
      }
      s.add(extraCat);
    }
    if (extraTag) {
      let s = tagsBySlug.get(slug);
      if (!s) {
        s = new Set();
        tagsBySlug.set(slug, s);
      }
      s.add(extraTag);
    }
  };

  for (const p of homeNd?.props?.pageProps?.initialPosts ?? []) addPost(p);

  // Crawl all /page/1 .. /page/totalPages in parallel
  const pageNums = Array.from({ length: totalPages }, (_, i) => i + 1);
  await runPool(pageNums, 16, async (page) => {
    const html = await fetchText(`https://landdding.com/page/${page}`);
    const nd = parseNextData(html);
    const posts = nd?.props?.pageProps?.posts ?? nd?.props?.pageProps?.initialPosts ?? [];
    for (const p of posts) addPost(p);
  });
  console.log(`[landdding.com] base pages (${totalPages}) collected ${bySlug.size} unique landings`);

  // Enrich with categories from /c/sitemap.xml
  const catSm = await fetchText("https://landdding.com/c/sitemap.xml");
  const catUrls = [...(catSm || "").matchAll(/<loc>(https:\/\/landdding\.com\/c\/[^<]+)<\/loc>/g)]
    .map((m) => m[1])
    .filter((u) => !u.endsWith("/c"));
  await runPool(catUrls, 16, async (u) => {
    const catSlug = /\/c\/([^/]+)/.exec(u)?.[1];
    if (!catSlug) return;
    const catLabel = decodeURIComponent(catSlug).replace(/-/g, " ");
    const html = await fetchText(u);
    const nd = parseNextData(html);
    const pp = nd?.props?.pageProps || {};
    const posts = pp.posts ?? pp.initialPosts ?? pp.landings ?? [];
    for (const p of posts) addPost(p, catLabel, null);
  });
  console.log(`[landdding.com] enriched categories from ${catUrls.length} category pages (total=${bySlug.size})`);

  // Enrich with tags from /g/sitemap.xml
  const tagSm = await fetchText("https://landdding.com/g/sitemap.xml");
  const tagUrls = [...(tagSm || "").matchAll(/<loc>(https:\/\/landdding\.com\/g\/[^<]+)<\/loc>/g)]
    .map((m) => m[1])
    .filter((u) => !u.endsWith("/g"));
  await runPool(tagUrls, 16, async (u) => {
    const tagSlug = /\/g\/([^/]+)/.exec(u)?.[1];
    if (!tagSlug) return;
    const tagLabel = decodeURIComponent(tagSlug).replace(/-/g, " ");
    const html = await fetchText(u);
    const nd = parseNextData(html);
    const pp = nd?.props?.pageProps || {};
    const posts = pp.posts ?? pp.initialPosts ?? pp.landings ?? [];
    for (const p of posts) addPost(p, null, tagLabel);
  });
  console.log(`[landdding.com] enriched tags from ${tagUrls.length} tag pages (total=${bySlug.size})`);

  const items = [];
  for (const [slug, post] of bySlug.entries()) {
    const rawName = decodeHtml(post.Name || slug);
    const [titlePart, ...descRest] = rawName.split(/\s+[|—–]\s+/);
    const title = (titlePart || rawName).trim().slice(0, 90);
    const description = descRest.length ? descRest.join(" · ").trim().slice(0, 180) : undefined;
    const cats = [...(catsBySlug.get(slug) ?? [])];
    const tags = [...new Set([...cats, ...(tagsBySlug.get(slug) ?? [])])].slice(0, 8);
    const hay = `${rawName} ${cats.join(" ")} ${tags.join(" ")}`;
    const category = inferFullSiteCategory(hay, "产品落地页");
    const styles = inferStyles(hay);
    const liveUrl = guessLiveUrlFromLandddingSlug(slug);
    const detailUrl = `https://landdding.com/l/${slug}`;

    items.push({
      id: `web:landdding:${sha1Short(slug)}`,
      title,
      ...(description ? { description } : {}),
      thumbnailUrl: String(post.Thumbnail),
      scope: "full-site",
      carrier: "live-page",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category,
      styles,
      tags,
      sourceId: "landdding",
      sourceName: "Landdding",
      fetchedAt: now,
    });
  }
  console.log(`[landdding.com] finalized ${items.length} full-site items`);
  return items;
}

// ---------------------------------------------------------------------------
// 4. Recent.design (formerly Godly.website — sitemap /i/* website items)
// ---------------------------------------------------------------------------
async function crawlRecentDesign(now) {
  const sm = await fetchText("https://recent.design/sitemap.xml");
  if (!sm) return [];
  const locs = [...sm.matchAll(/<loc>(https:\/\/recent\.design\/i\/[^<]+)<\/loc>/g)].map((m) => m[1]);
  console.log(`[recent.design] sitemap has ${locs.length} /i/ entries, scanning for websites...`);

  const items = [];
  const seen = new Set();
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    // Keep only full-site website entries (filter out icons/app-store screenshots/videos)
    const isWebsite =
      /cdn\.recent\.design\/items\/[^"'\s]+\/website\//i.test(html) ||
      /"type":"website"/i.test(html) ||
      /"category":"websites"/i.test(html);
    if (!isWebsite) return;

    const rawTitle = decodeHtml(/property="og:title"\s+content="([^"]+)"/i.exec(html)?.[1] || "");
    const title = rawTitle.replace(/\s+[—–-]\s+Recent$/i, "").trim();
    const description = decodeHtml(/property="og:description"\s+content="([^"]+)"/i.exec(html)?.[1] || "");
    // Prefer crisp website poster/screenshot over og banner
    const poster960 = /https:\/\/cdn\.recent\.design\/items\/[^"'\s]+\/website\/[^"'\s]+\/(?:960|1280|640)\.webp/i.exec(html)?.[0];
    const ogImg = /property="og:image"\s+content="([^"]+)"/i.exec(html)?.[1];
    const thumbnailUrl = poster960 || ogImg;
    if (!title || !thumbnailUrl) return;

    // Extract live external URL
    const extMatches = [
      ...html.matchAll(
        /href="(https?:\/\/(?!(?:cdn\.)?recent\.design|fonts\.|www\.w3\.org|x\.com|twitter\.com|instagram\.com|linkedin\.com|threads\.net|cdn\.visitors\.now|discord\.)[^"]+)"/gi,
      ),
    ].map((m) => cleanExternalUrl(m[1])).filter(Boolean);
    const liveUrl = extMatches[0];

    // Extract tags from dehydrated payload or meta
    const tagSet = new Set(["Godly / Recent"]);
    for (const tm of html.matchAll(/"(?:tag|name|label)":"([A-Za-z0-9 &/+.-]{2,28})"/g)) {
      const t = tm[1].trim();
      if (
        !/^(Recent|Websites|Website|View|Share|Copy|Login|Sign|Home|Info|Jobs|Tools|Skills|Sponsor|Launch Videos|OG Images|App Icons)$/i.test(t) &&
        t.toLowerCase() !== title.toLowerCase()
      ) {
        tagSet.add(t);
      }
      if (tagSet.size >= 7) break;
    }

    const key = normalizeUrlKey(liveUrl || detailUrl);
    if (seen.has(key)) return;
    seen.add(key);

    const hay = `${title} ${description} ${[...tagSet].join(" ")}`;
    items.push({
      id: `web:recent:${sha1Short(key)}`,
      title,
      ...(description ? { description: description.slice(0, 200) } : {}),
      thumbnailUrl,
      scope: "full-site",
      carrier: "live-page",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: inferFullSiteCategory(hay, "官网品牌"),
      styles: inferStyles(hay, ["创意动效"]),
      tags: [...tagSet].slice(0, 6),
      sourceId: "recent-design",
      sourceName: "Recent / Godly",
      fetchedAt: now,
    });
  });

  console.log(`[recent.design] extracted ${items.length} full-site websites`);
  return items;
}

// ---------------------------------------------------------------------------
// 5. On.design (curated web design showcase posts with live URLs / web tags)
// ---------------------------------------------------------------------------
async function crawlOnDesign(now) {
  const html = await fetchText("https://on.design/");
  if (!html) return [];
  const unescaped = html.replace(/\\"/g, '"');
  const items = [];
  const seen = new Set();
  // Match post objects containing title, content, and media.on.design image
  const re =
    /"id":"([a-z0-9-]+)"[\s\S]{0,300}?"title":"([^"]{2,120})"[\s\S]{0,600}?"content":"((?:[^"\\]|\\.)*)"[\s\S]{0,800}?"(?:thumbnailUrl|url)":"(https:\/\/media\.on\.design\/posts\/[^"]+\.(?:jpg|jpeg|png|webp))"/gi;
  let m;
  while ((m = re.exec(unescaped)) !== null) {
    const postId = m[1];
    const title = decodeHtml(m[2]);
    const content = decodeHtml(m[3].replace(/\\n/g, " "));
    const thumbnailUrl = m[4];
    if (!title || !thumbnailUrl || seen.has(postId)) continue;
    seen.add(postId);

    const extUrl = cleanExternalUrl(/https?:\/\/(?!(?:media\.)?on\.design)[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s"\\)]*)?/i.exec(content)?.[0]);
    const hay = `${title} ${content}`;
    items.push({
      id: `web:ondesign:${sha1Short(postId)}`,
      title,
      ...(content ? { description: content.slice(0, 180) } : {}),
      thumbnailUrl,
      scope: "full-site",
      carrier: extUrl ? "live-page" : "screenshot",
      ...(extUrl ? { liveUrl: extUrl } : {}),
      detailUrl: `https://on.design/post/${postId}`,
      category: inferFullSiteCategory(hay, "作品集"),
      styles: inferStyles(hay),
      tags: ["on.design"],
      sourceId: "on-design",
      sourceName: "On.design",
      fetchedAt: now,
    });
  }
  console.log(`[on.design] extracted ${items.length} gallery posts`);
  return items;
}

function interleaveBySource(items) {
  const buckets = new Map();
  for (const item of items) {
    const arr = buckets.get(item.sourceId) ?? [];
    arr.push(item);
    buckets.set(item.sourceId, arr);
  }
  const queues = [...buckets.values()];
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

  // Preserve only user-curated module sources (footer-design) and existing imagePath mappings
  const KEEP_MODULE_SOURCES = new Set(["footer-design"]);
  const existingModules = (existing.items || []).filter(
    (it) => it.scope === "module" && KEEP_MODULE_SOURCES.has(it.sourceId),
  );
  const prevImageMetaByUrl = new Map();
  for (const it of existing.items || []) {
    if (it.thumbnailUrl && it.imagePath) {
      prevImageMetaByUrl.set(it.thumbnailUrl, {
        imagePath: it.imagePath,
        imageWidth: it.imageWidth,
        imageHeight: it.imageHeight,
      });
    }
  }

  const [modulifyItems, landddingItems, recentItems, onDesignItems] = await Promise.all([
    crawlModulifyTemplates(now),
    crawlLanddding(now),
    crawlRecentDesign(now),
    crawlOnDesign(now),
  ]);

  const allCollected = [
    ...recentItems,
    ...modulifyItems,
    ...landddingItems,
    ...onDesignItems,
    ...existingModules,
  ];

  // Deduplicate across sources by scope + normalized liveUrl/thumbnailUrl
  const seen = new Set();
  const deduped = [];
  for (const item of allCollected) {
    const key = `${item.scope}:${normalizeUrlKey(item.liveUrl || item.detailUrl || item.thumbnailUrl)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const prevImg = prevImageMetaByUrl.get(item.thumbnailUrl);
    deduped.push(prevImg ? { ...item, ...prevImg } : item);
  }

  const interleaved = interleaveBySource(deduped);
  const bySource = {};
  for (const it of interleaved) {
    bySource[it.sourceId] = (bySource[it.sourceId] || 0) + 1;
  }

  const output = {
    schemaVersion: 1,
    updatedAt: new Date(now).toISOString(),
    items: interleaved,
    sourceStatus: {
      "modulify-templates": { ok: modulifyItems.length > 0 },
      landdding: { ok: landddingItems.length > 0 },
      "recent-design": { ok: recentItems.length > 0 },
      "on-design": { ok: onDesignItems.length > 0 },
      "footer-design": { ok: existingModules.length > 0 },
      "land-book": { ok: false, error: "Cloudflare challenge (skipped)" },
    },
  };

  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  const tmp = `${CATALOG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(output, null, 2), "utf8");
  fs.renameSync(tmp, CATALOG_PATH);

  const fullCount = interleaved.filter((i) => i.scope === "full-site").length;
  const modCount = interleaved.filter((i) => i.scope === "module").length;
  console.log(`\n=== DONE ===`);
  console.log(`Total saved: ${interleaved.length} (full-site: ${fullCount}, module: ${modCount})`);
  console.log(`Breakdown by source:`, JSON.stringify(bySource, null, 2));
}

main().catch((err) => {
  console.error("crawl-web-fullsites failed:", err);
  process.exit(1);
});
