#!/usr/bin/env node
/**
 * Full-volume module & section extractor for curated sites #1–#10:
 *  1. unsection.com       (5,978 real website sections across sections-1/2/3.xml)
 *  2. landingfolio.com    (40+ /components/* & /inspiration/* SSR collections)
 *  3. curated.design      (unsigned craftwork-files live site cards; signed /sections/ skipped to prevent 1h token expiry)
 *  4. hero.gallery        (241 /hero-gallery/* detail pages)
 *  5. supahero.io         (573 Hero sections + detail liveUrl)
 *  6. bentogrids.com      (286 Bento grid shots via __NEXT_DATA__ + s.bentogrids.com)
 *  7. navbar.gallery      (526 /navbar/* detail pages)
 *  8. pricingpages.design (134 /sites/* pricing pages)
 *  9. 404s.design         (287 /sites/* creative 404 pages)
 * 10. emptystat.es        (60 empty states via Gatsby page-data.json)
 *
 * Merges with existing catalog (keeping full-sites + previous 4 module sources),
 * runs category-scoped 3-tier cross-source deduplication, and writes web-inspiration.json.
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
    .replace(/\s*[·|—–-]\s*(footer|cta|hero|navbar|pricing|404|bento|template|webflow|framer|unsection|landingfolio).*$/i, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "")
    .trim();
}

function inferStyles(hay, fallback = ["极简留白"]) {
  const s = String(hay || "").toLowerCase();
  const out = new Set();
  if (/(dark|night|black|noir|cyber|neon|glow|midnight|obsidian|void|shadow)/.test(s)) out.add("暗黑科技");
  if (/(minimal|clean|simple|mono|monochrome|monochromatic|white|light|calm|flat|swiss|whitespace)/.test(s)) out.add("极简留白");
  if (/(3d|webgl|three\.js|threejs|spline|shader|orb|sphere|metal|metallic|chrome|sculpture|spatial|isometric|depth)/.test(s)) out.add("3D 立体");
  if (/(motion|animat|kinetic|interactive|scroll|parallax|gsap|fluid|liquid|wave|ripple|swirl|dynamic|shader)/.test(s)) out.add("创意动效");
  if (/(editorial|magazine|serif|type|typographic|typography|large type|small type|grid|publication|journal|print|book)/.test(s)) out.add("编辑杂志");
  if (/(glass|blur|frosted|aurora|mesh|gradient|pastel|holographic|iridescent|dreamy|mist|soft|glow)/.test(s)) out.add("毛玻璃");
  if (/(color|colorful|vibrant|bright|bold|playful|fun|pop|vivid|saturated|rainbow|illustration|illustrative)/.test(s)) out.add("色彩鲜明");
  if (/(retro|vintage|brutal|brutalist|pixel|ascii|halftone|dither|grain|film|analog|nostalgia|y2k|punk|collage|unusual layout)/.test(s)) out.add("复古排版");
  if (out.size === 0) for (const f of fallback) out.add(f);
  return [...out].slice(0, 4);
}

function mapModuleCategory(rawType, fallback = "特性展示") {
  const s = String(rawType || "").toLowerCase();
  if (/(^|[\s/_-])(hero|above[\s_-]the[\s_-]fold|banner[\s_-]hero|nft-hero)([\s/_-]|$)/.test(s)) return "Hero 首屏";
  if (/(^|[\s/_-])(navbar|navigation|header|mega[\s_-]menu|top[\s_-]bar|menu|announcement|notification-bar|promotion-bar)([\s/_-]|$)/.test(s)) return "导航栏";
  if (/(bento)/.test(s)) return "Bento 网格";
  if (/(pricing|plans?|tier|billing)/.test(s)) return "定价页";
  if (/(footer)/.test(s)) return "页脚";
  if (/(^|[\s/_-])(cta|call[\s_-]to[\s_-]action|newsletter|leadmagnet|waitlist|subscribe|email[\s_-]capture|demo)([\s/_-]|$)/.test(s)) return "CTA 行动召唤";
  if (/(404|not[\s_-]?found|empty[\s_-]?state|error[\s_-]?page)/.test(s)) return "404 与空状态";
  if (/(login|sign[\s_-]?in|sign[\s_-]?up|auth|register|onboarding)/.test(s)) return "登录与注册";
  if (/(testimonial|review|social[\s_-]?proof|logo[\s_-]?cloud|logos?|client|partner|sponsor|award|case[\s_-]?stud|stats?|metric|number|trust)/.test(s)) return "用户评价与信任";
  if (/(faq|question|contact|form|popup|modal|cookie|support|help|map)/.test(s)) return "FAQ 与表单联系";
  if (/(about|team|career|job|blog|article|changelog|roadmap|timeline|story|mission|manifesto|company|press)/.test(s)) return "关于与团队";
  if (/(og[\s_-]?image|open[\s_-]?graph)/.test(s)) return "OG 社交卡片";
  if (/(feature|how[\s_-]?it[\s_-]?works|integration|product|solution|problem|before[\s_-]?after|comparison|compare|security|api|showcase|gallery|works|portfolio|benefit|process|step|workflow|use[\s_-]?case|service|catalog|content|audience)/.test(s)) return "特性展示";
  return fallback;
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

function getMeta(html, name) {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)="${name}"[^>]+content="([^"]+)"`, "i");
  const re2 = new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="${name}"`, "i");
  return decodeHtml(re1.exec(html)?.[1] || re2.exec(html)?.[1] || "");
}

// ---------------------------------------------------------------------------
// #4. Hero Gallery (https://hero.gallery/sitemap.xml)
// ---------------------------------------------------------------------------
async function crawlHeroGallery(now) {
  const sm = await fetchText("https://hero.gallery/sitemap.xml", 2);
  if (!sm) return [];
  const locs = [...sm.matchAll(/<loc>(https:\/\/hero\.gallery\/hero-gallery\/[^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  console.log(`[4. hero.gallery] scanning ${locs.length} hero detail pages...`);
  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const fullTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "");
    // Grab the main non-lazy hero screenshot <img> (skip generic site og:image)
    const imgTagM = /<img\s+decoding="async"\s+width="(\d+)"\s+height="(\d+)"[^>]+src="(https:\/\/framerusercontent\.com\/images\/[^"]+)"/i.exec(
      html,
    );
    const heroImg = imgTagM?.[3] || "";
    if (!heroImg || /ybUcfNmqO5II2Wemlqj0aBDmjgA/i.test(heroImg)) return;
    const imgW = imgTagM?.[1] ? Number(imgTagM[1]) : 1440;
    const imgH = imgTagM?.[2] ? Number(imgTagM[2]) : 900;

    const cleanFull = fullTitle.replace(/\s*\|\s*Hero Gallery\s*$/i, "").trim();
    const [leftPart, rightPart] = cleanFull.split(/\s*[—–-]\s*/);
    const brandName = (leftPart || "").replace(/\s*Hero Section\s*$/i, "").trim() || detailUrl.split("/").pop();
    const rawTags = (rightPart || "")
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 1 && t.length < 32);

    const extMatches = [
      ...html.matchAll(
        /href="(https?:\/\/(?!hero\.gallery|framerusercontent\.com|framer\.com|fonts\.|twitter\.com|x\.com|tiktok\.com|pinterest\.com|instagram\.com|linkedin\.com|tally\.so|buymeacoffee\.com)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const liveUrl = extMatches.find((u) => /ref=hero\.gallery/i.test(u)) || extMatches[0];
    const cleanLive = cleanExternalUrl(liveUrl);

    const tags = [...new Set(["Hero", ...rawTags])].slice(0, 6);
    const hay = `${brandName} ${tags.join(" ")}`;

    items.push({
      id: `web:herogallery:${sha1Short(detailUrl)}`,
      title: `${brandName} · Hero`,
      thumbnailUrl: heroImg,
      imageWidth: imgW,
      imageHeight: imgH,
      scope: "module",
      carrier: cleanLive ? "live-page" : "screenshot",
      ...(cleanLive ? { liveUrl: cleanLive } : {}),
      detailUrl,
      category: "Hero 首屏",
      styles: inferStyles(hay),
      tags,
      sourceId: "hero-gallery",
      sourceName: "Hero Gallery",
      fetchedAt: now,
    });
  });
  console.log(`[4. hero.gallery] extracted ${items.length} heroes`);
  return items;
}

// ---------------------------------------------------------------------------
// #5. Supahero (https://supahero.io/ — 573 heroes + detail liveUrl)
// ---------------------------------------------------------------------------
async function crawlSupahero(now) {
  const html = await fetchText("https://supahero.io/", 2, 15_000);
  if (!html) return [];
  const cards = [];
  const seen = new Set();
  const re =
    /<a[^>]+href="(\/hero\/[^"]+)"[^>]*>[\s\S]{0,450}?<img[^>]+src="(https:\/\/pub-[^"]+\.(?:webp|png|jpe?g|avif))"[^>]*alt="([^"]*)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slugPath = m[1];
    const imgUrl = m[2];
    const alt = decodeHtml(m[3]);
    if (seen.has(slugPath)) continue;
    seen.add(slugPath);
    cards.push({ slugPath, imgUrl, alt });
  }
  console.log(`[5. supahero.io] found ${cards.length} heroes on homepage, resolving liveUrls...`);

  const items = [];
  await runPool(cards, 28, async (card) => {
    const detailUrl = `https://supahero.io${card.slugPath}`;
    const dHtml = await fetchText(detailUrl, 1, 10_000);
    let liveUrl;
    let desc = "";
    if (dHtml) {
      desc = getMeta(dHtml, "description");
      const ext = [
        ...dHtml.matchAll(
          /href="(https?:\/\/(?!supahero\.io|screensdesign\.com|pub-|fonts\.|twitter\.com|x\.com|instagram\.com|linkedin\.com|cdn\.)[^"]+)"/gi,
        ),
      ]
        .map((x) => cleanExternalUrl(x[1]))
        .filter(Boolean);
      liveUrl = ext[0];
    }
    const name = card.alt || card.slugPath.replace(/^\/hero\//, "").replace(/-/g, " ");
    const hay = `${name} ${desc}`;
    items.push({
      id: `web:supahero:${sha1Short(detailUrl)}`,
      title: `${name} · Hero`,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: card.imgUrl,
      imageWidth: 1440,
      imageHeight: 900,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "Hero 首屏",
      styles: inferStyles(hay),
      tags: ["Hero", "Supahero"],
      sourceId: "supahero",
      sourceName: "Supahero",
      fetchedAt: now,
    });
  });
  console.log(`[5. supahero.io] extracted ${items.length} heroes`);
  return items;
}

// ---------------------------------------------------------------------------
// #6. BentoGrids (https://bentogrids.com/ — __NEXT_DATA__ shots)
// ---------------------------------------------------------------------------
async function crawlBentoGrids(now) {
  const html = await fetchText("https://bentogrids.com/", 2);
  if (!html) return [];
  const nd = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!nd) return [];
  let shots = [];
  try {
    shots = JSON.parse(nd[1])?.props?.pageProps?.shots || [];
  } catch {
    return [];
  }
  const items = [];
  for (const s of shots) {
    const assets = Array.isArray(s.assets) ? s.assets : [];
    const imgAsset = assets.find((a) => a && !a.isVideo && a.id && a.format);
    if (!imgAsset) continue;
    const thumbnailUrl = `https://s.bentogrids.com/${imgAsset.id}.${imgAsset.format}`;
    const liveUrl = cleanExternalUrl(s.sourceLink);
    const title = decodeHtml(s.title || "Bento Grid");
    const tags = ["Bento", ...(s.category ? [String(s.category)] : []), s.isDark ? "dark" : "light"];
    const hay = `${title} ${tags.join(" ")}`;
    items.push({
      id: `web:bento:${sha1Short(s.id || thumbnailUrl)}`,
      title,
      thumbnailUrl,
      ...(imgAsset.width && imgAsset.height ? { imageWidth: imgAsset.width, imageHeight: imgAsset.height } : {}),
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: `https://bentogrids.com/shots/${s.id}`,
      category: "Bento 网格",
      styles: inferStyles(hay, [s.isDark ? "暗黑科技" : "极简留白"]),
      tags: [...new Set(tags)].slice(0, 6),
      sourceId: "bentogrids",
      sourceName: "BentoGrids",
      fetchedAt: now,
    });
  }
  console.log(`[6. bentogrids.com] extracted ${items.length} bento grids (from ${shots.length} shots)`);
  return items;
}

// ---------------------------------------------------------------------------
// #7. Navbar Gallery (https://www.navbar.gallery/sitemap-0.xml — 526 navbars)
// ---------------------------------------------------------------------------
async function crawlNavbarGallery(now) {
  const sm = await fetchText("https://www.navbar.gallery/sitemap-0.xml", 2);
  if (!sm) return [];
  const locs = [
    ...sm.matchAll(/<loc>(https:\/\/www\.navbar\.gallery\/navbar\/[^<]+)<\/loc>/g),
  ].map((m) => m[1]);
  console.log(`[7. navbar.gallery] scanning ${locs.length} navbar detail pages...`);
  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const ogImg = getMeta(html, "og:image");
    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "");
    const title = rawTitle
      .replace(/\s*[–—|-]\s*Navbar Gallery\s*$/i, "")
      .replace(/\s*Navigation Design\s*$/i, "")
      .trim();
    if (!title || !ogImg || /ogimage/i.test(ogImg)) return;

    const desc = getMeta(html, "description");
    // Grab main card external link (before Related section)
    const mainEnd = html.indexOf("Similar") > 0 ? html.indexOf("Similar") : Math.min(html.length, 18_000);
    const mainSlice = html.slice(0, mainEnd);
    const ext = [
      ...mainSlice.matchAll(
        /href="(https?:\/\/(?!www\.navbar\.gallery|navbar\.gallery|cdn\.navbar\.gallery|dub\.sh|footer\.design|supercharged\.design|fonts\.|twitter\.com|x\.com|instagram\.com|linkedin\.com)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const liveUrl = ext[0];

    // Item-specific tags from mainSlice only (skip global nav dropdown by starting after <main)
    const mainStart = Math.max(0, html.indexOf("<main"));
    const tagSlice = html.slice(mainStart, mainEnd > mainStart ? mainEnd : mainStart + 6000);
    const tags = [
      ...new Set(
        [...tagSlice.matchAll(/href="\/(?:type|style|platform)\/([^"]+)"/gi)].map((m) =>
          decodeURIComponent(m[1]).replace(/-/g, " "),
        ),
      ),
    ].slice(0, 5);

    const hay = `${title} ${desc} ${tags.join(" ")}`;
    items.push({
      id: `web:navbar:${sha1Short(detailUrl)}`,
      title: `${title} · Navbar`,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: ogImg,
      imageWidth: 1440,
      imageHeight: 540,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "导航栏",
      styles: inferStyles(hay),
      tags: ["Navbar", ...tags].slice(0, 6),
      sourceId: "navbar-gallery",
      sourceName: "Navbar Gallery",
      fetchedAt: now,
    });
  });
  console.log(`[7. navbar.gallery] extracted ${items.length} navbars`);
  return items;
}

// ---------------------------------------------------------------------------
// #8. Pricing Pages (https://pricingpages.design/sitemap.xml — 134 pricing pages)
// ---------------------------------------------------------------------------
async function crawlPricingPages(now) {
  const sm = await fetchText("https://pricingpages.design/sitemap.xml", 2);
  if (!sm) return [];
  const locs = [
    ...sm.matchAll(/<loc>(https:\/\/pricingpages\.design\/sites\/[^<]+)<\/loc>/g),
  ].map((m) => m[1]);
  console.log(`[8. pricingpages.design] scanning ${locs.length} pricing pages...`);
  const items = [];
  await runPool(locs, 20, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const title = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "")
      .replace(/\s*[–—|-]\s*Pricing Pages.*$/i, "")
      .trim();
    const slug = detailUrl.split("/sites/")[1]?.replace(/\/+$/, "").toLowerCase() || "";
    const imgs = [
      ...new Set(
        html.match(
          /https:\/\/cdn\.prod\.website-files\.com\/689668ab1aaf9433c413498d\/[^"'\s<>]+\.(?:webp|png|jpe?g|avif)/gi,
        ) || [],
      ),
    ];
    const desktopImg =
      imgs.find((u) => slug && u.toLowerCase().includes(slug) && /desktop/i.test(u)) ||
      imgs.find((u) => /desktop/i.test(u)) ||
      imgs[0];
    if (!title || !desktopImg) return;

    const ext = [
      ...html.matchAll(
        /href="(https?:\/\/(?!pricingpages\.design|cdn\.|fonts\.|twitter\.com|x\.com|webflow\.com|instagram\.com|linkedin\.com)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const liveUrl = ext[0];
    const desc = getMeta(html, "description");
    const hay = `${title} ${desc}`;
    items.push({
      id: `web:pricing:${sha1Short(detailUrl)}`,
      title: `${title} · Pricing`,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: desktopImg,
      imageWidth: 1440,
      imageHeight: 1100,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "定价页",
      styles: inferStyles(hay),
      tags: ["Pricing"],
      sourceId: "pricing-pages",
      sourceName: "Pricing Pages",
      fetchedAt: now,
    });
  });
  console.log(`[8. pricingpages.design] extracted ${items.length} pricing pages`);
  return items;
}

// ---------------------------------------------------------------------------
// #9. 404s.design (https://404s.design/sitemap.xml — 287 creative 404 pages)
// ---------------------------------------------------------------------------
async function crawl404sDesign(now) {
  const sm = await fetchText("https://404s.design/sitemap.xml", 2);
  if (!sm) return [];
  const locs = [...sm.matchAll(/<loc>(https:\/\/404s\.design\/sites\/[^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  console.log(`[9. 404s.design] scanning ${locs.length} 404 detail pages...`);
  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "");
    const title = rawTitle
      .replace(/\s*[–—|-]\s*404s.*$/i, "")
      .replace(/\s*404 page\s*$/i, "")
      .trim();
    const imgs = [
      ...new Set(
        html.match(
          /https:\/\/cdn\.sanity\.io\/images\/zl1iklym\/production\/[^"'\s<>]+\.(?:webp|png|jpe?g|avif)/gi,
        ) || [],
      ),
    ];
    // Prefer landscape desktop capture (e.g. -1440x900 or -2880x1800) over mobile (780x1688)
    const pick =
      imgs.find((u) => /-(\d+)x(\d+)\./.test(u) && Number(/-(\d+)x(\d+)\./.exec(u)[1]) >= Number(/-(\d+)x(\d+)\./.exec(u)[2])) ||
      imgs[0];
    if (!title || !pick) return;

    const dimM = /-(\d+)x(\d+)\./.exec(pick);
    const ext = [
      ...html.matchAll(
        /href="(https?:\/\/(?!404s\.design|www\.mobbin\.com|mobbin\.com|cdn\.|fonts\.|twitter\.com|x\.com|instagram\.com|linkedin\.com)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const liveUrl = ext[0];
    const desc = getMeta(html, "description");
    const hay = `${title} ${desc}`;

    items.push({
      id: `web:404s:${sha1Short(detailUrl)}`,
      title: `${title} · 404`,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: pick,
      ...(dimM ? { imageWidth: Number(dimM[1]), imageHeight: Number(dimM[2]) } : { imageWidth: 1440, imageHeight: 900 }),
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "404 与空状态",
      styles: inferStyles(hay),
      tags: ["404"],
      sourceId: "404s-design",
      sourceName: "404s.design",
      fetchedAt: now,
    });
  });
  console.log(`[9. 404s.design] extracted ${items.length} 404 pages`);
  return items;
}

// ---------------------------------------------------------------------------
// #10. Empty States (https://emptystat.es/page-data/index/page-data.json)
// ---------------------------------------------------------------------------
async function crawlEmptyStates(now) {
  const txt = await fetchText("https://emptystat.es/page-data/index/page-data.json", 2);
  if (!txt) return [];
  let edges = [];
  try {
    edges = JSON.parse(txt)?.result?.data?.allMarkdownRemark?.edges || [];
  } catch {
    return [];
  }
  const items = [];
  for (const edge of edges) {
    const node = edge?.node;
    const fm = node?.frontmatter;
    const slug = node?.fields?.slug;
    const gatsby = fm?.image?.childImageSharp?.gatsbyImageData;
    const srcSet = gatsby?.images?.fallback?.srcSet || "";
    const fallbackSrc = gatsby?.images?.fallback?.src || "";
    // Prefer highest-res entry in srcSet (usually 1200w)
    const candidates = srcSet
      .split(",")
      .map((s) => s.trim().split(/\s+/)[0])
      .filter(Boolean);
    const bestRel = candidates[candidates.length - 1] || fallbackSrc;
    if (!bestRel) continue;
    const thumbnailUrl = bestRel.startsWith("http") ? bestRel : `https://emptystat.es${bestRel}`;
    const title = decodeHtml(fm?.title || "Empty State");
    const detailUrl = slug ? `https://emptystat.es${slug}` : "https://emptystat.es/";
    items.push({
      id: `web:emptystate:${sha1Short(detailUrl)}`,
      title,
      thumbnailUrl,
      ...(gatsby?.width && gatsby?.height ? { imageWidth: gatsby.width, imageHeight: gatsby.height } : {}),
      scope: "module",
      carrier: "screenshot",
      detailUrl,
      category: "404 与空状态",
      styles: inferStyles(title, ["极简留白"]),
      tags: ["Empty State"],
      sourceId: "empty-states",
      sourceName: "Empty States",
      fetchedAt: now,
    });
  }
  console.log(`[10. emptystat.es] extracted ${items.length} empty states`);
  return items;
}

// ---------------------------------------------------------------------------
// #2. Landingfolio (https://www.landingfolio.com/components/* & /inspiration/*)
// ---------------------------------------------------------------------------
const LANDINGFOLIO_PATHS = [
  ["/components/hero", "Hero 首屏", "Hero"],
  ["/components/header", "导航栏", "Header"],
  ["/components/notification-bar", "导航栏", "Announcement"],
  ["/components/promotion-bar", "导航栏", "Promotion Bar"],
  ["/components/feature", "特性展示", "Feature"],
  ["/components/how-it-works", "特性展示", "How It Works"],
  ["/components/integrations", "特性展示", "Integrations"],
  ["/components/before-after", "特性展示", "Before & After"],
  ["/components/products", "特性展示", "Products"],
  ["/components/security", "特性展示", "Security"],
  ["/components/api", "特性展示", "API"],
  ["/components/solution", "特性展示", "Solution"],
  ["/components/problem", "特性展示", "Problem"],
  ["/components/pricing", "定价页", "Pricing"],
  ["/components/call-to-action", "CTA 行动召唤", "CTA"],
  ["/components/newsletter", "CTA 行动召唤", "Newsletter"],
  ["/components/leadmagnet", "CTA 行动召唤", "Lead Magnet"],
  ["/components/demo", "CTA 行动召唤", "Demo"],
  ["/components/footer", "页脚", "Footer"],
  ["/components/testimonial", "用户评价与信任", "Testimonial"],
  ["/components/logo-cloud", "用户评价与信任", "Logo Cloud"],
  ["/components/stats", "用户评价与信任", "Stats"],
  ["/components/casestudies", "用户评价与信任", "Case Studies"],
  ["/components/awards", "用户评价与信任", "Awards"],
  ["/components/partners", "用户评价与信任", "Partners"],
  ["/components/sponsors", "用户评价与信任", "Sponsors"],
  ["/components/faq", "FAQ 与表单联系", "FAQ"],
  ["/components/contact", "FAQ 与表单联系", "Contact"],
  ["/components/popup", "FAQ 与表单联系", "Popup"],
  ["/components/cookie", "FAQ 与表单联系", "Cookie"],
  ["/components/login", "登录与注册", "Login"],
  ["/components/signup", "登录与注册", "Signup"],
  ["/components/about", "关于与团队", "About"],
  ["/components/team", "关于与团队", "Team"],
  ["/components/timeline", "关于与团队", "Timeline"],
  ["/components/blog", "关于与团队", "Blog"],
  ["/inspiration/notfound", "404 与空状态", "404"],
  ["/inspiration/login", "登录与注册", "Login"],
  ["/inspiration/signup", "登录与注册", "Signup"],
  ["/inspiration/pricing", "定价页", "Pricing"],
  ["/inspiration/about", "关于与团队", "About"],
  ["/inspiration/og-images", "OG 社交卡片", "OG Image"],
];

async function crawlLandingfolio(now) {
  console.log(`[2. landingfolio.com] scanning ${LANDINGFOLIO_PATHS.length} categorized section pages...`);
  const items = [];
  const seenImg = new Set();
  await runPool(LANDINGFOLIO_PATHS, 10, async ([relPath, category, tagLabel]) => {
    const pageUrl = `https://www.landingfolio.com${relPath}`;
    const html = await fetchText(pageUrl, 1, 15_000);
    if (!html) return;
    const re =
      /<img[^>]+src="(https:\/\/landingfoliocom\.imgix\.net\/[^"]+)"[^>]*alt="([^"]*)"[^>]*?(?:style="[^"]*aspect-ratio:\s*1\s*\/\s*([0-9.]+))?/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const rawImg = decodeHtml(m[1]);
      const baseImg = rawImg.split("?")[0];
      if (!baseImg || seenImg.has(baseImg)) continue;
      if (/og-image|logo|avatar|icon/i.test(baseImg)) continue;
      seenImg.add(baseImg);

      const alt = decodeHtml(m[2]);
      const ratio = m[3] ? Number(m[3]) : 0.625;
      const imageWidth = 1000;
      const imageHeight =
        Number.isFinite(ratio) && ratio > 0.15 && ratio < 2.2
          ? Math.round(1000 * ratio)
          : 625;

      const cleanTitle = alt
        ? alt.replace(/\s*(screenshot|preview|landing page|component)\s*$/i, "").trim()
        : `${tagLabel} Section`;
      const finalTitle = cleanTitle.length > 64 ? `${cleanTitle.slice(0, 62)}…` : cleanTitle;
      const hay = `${alt} ${tagLabel}`;

      items.push({
        id: `web:lf:${sha1Short(baseImg)}`,
        title: finalTitle,
        ...(alt && alt !== finalTitle ? { description: alt.slice(0, 180) } : {}),
        thumbnailUrl: rawImg,
        imageWidth,
        imageHeight,
        scope: "module",
        carrier: "screenshot",
        detailUrl: pageUrl,
        category,
        styles: inferStyles(hay),
        tags: [tagLabel, "Landingfolio"],
        sourceId: "landingfolio",
        sourceName: "Landingfolio",
        fetchedAt: now,
      });
    }
  });
  console.log(`[2. landingfolio.com] extracted ${items.length} section modules`);
  return items;
}

// ---------------------------------------------------------------------------
// #1. Unsection (https://www.unsection.com/sitemaps/sections-1..3.xml — 5,978 sections)
// ---------------------------------------------------------------------------
async function crawlUnsection(now) {
  const allLocs = [];
  for (const idx of [1, 2, 3]) {
    const sm = await fetchText(`https://www.unsection.com/sitemaps/sections-${idx}.xml`, 2, 15_000);
    if (!sm) continue;
    for (const m of sm.matchAll(/<loc>(https:\/\/www\.unsection\.com\/section\/[^<]+)<\/loc>/g)) {
      allLocs.push(m[1]);
    }
  }
  console.log(`[1. unsection.com] scanning ${allLocs.length} section detail pages...`);

  const items = [];
  let done = 0;
  await runPool(allLocs, 36, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1, 10_000);
    done += 1;
    if (done % 1000 === 0) {
      console.log(`[1. unsection.com] progress ${done}/${allLocs.length} (valid=${items.length})`);
    }
    if (!html) return;

    const ogImg = getMeta(html, "og:image");
    if (!ogImg || !ogImg.includes("unsection.b-cdn.net")) return;

    const rawTitle = decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] || "");
    const title = rawTitle.replace(/\s*\|\s*Unsection\s*$/i, "").trim();
    if (!title) return;

    const desc = getMeta(html, "description");
    const slug = detailUrl.split("/section/")[1]?.replace(/\/+$/, "") || "";

    // Extract section type from "A <Type> section from <domain>: ..."
    const descTypeMatch = /^An?\s+(.+?)\s+section\s+from\s+/i.exec(desc);
    const rawType = descTypeMatch?.[1] || slug;
    const category = mapModuleCategory(`${rawType} ${slug} ${title}`, "特性展示");

    // Extract liveUrl (`?ref=unsection.com`, excluding trackers/sponsors)
    const extMatches = [
      ...html.matchAll(
        /href="(https?:\/\/(?!www\.unsection\.com|unsection\.com|unsection\.b-cdn\.net|www\.mobbin\.com|mobbin\.com|shadcnblocks\.com|supafeedback\.com|www\.supafeedback\.com|www\.googletagmanager\.com|mrkr\.app|fonts\.|twitter\.com|x\.com|instagram\.com|linkedin\.com)[^"]+\?ref=unsection\.com[^"]*)"/gi,
      ),
    ];
    const liveUrl = cleanExternalUrl(extMatches[0]?.[1]);

    const tags = [
      ...new Set(
        [
          descTypeMatch?.[1]?.trim(),
          category,
          ...(desc.toLowerCase().includes("bento") ? ["Bento"] : []),
          ...(desc.toLowerCase().includes("dark") ? ["Dark"] : []),
          ...(desc.toLowerCase().includes("illustration") ? ["Illustration"] : []),
        ].filter(Boolean),
      ),
    ].slice(0, 6);

    const hay = `${title} ${desc} ${slug}`;
    items.push({
      id: `web:unsection:${sha1Short(detailUrl)}`,
      title,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: ogImg,
      imageWidth: 1440,
      imageHeight: 900,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category,
      styles: inferStyles(hay),
      tags,
      sourceId: "unsection",
      sourceName: "Unsection",
      fetchedAt: now,
    });
  });

  console.log(`[1. unsection.com] extracted ${items.length} real website sections`);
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

  const ALL_BATCH2_IDS = [
    "unsection",
    "landingfolio",
    "hero-gallery",
    "supahero",
    "bentogrids",
    "navbar-gallery",
    "pricing-pages",
    "404s-design",
    "empty-states",
  ];
  const replaceIds = new Set(ALL_BATCH2_IDS.filter(shouldRun));
  const preserved = (existing.items || []).filter((it) => !replaceIds.has(it.sourceId));

  // Run selected sites in parallel
  const [
    heroItems,
    supaheroItems,
    bentoItems,
    navbarItems,
    pricingItems,
    err404Items,
    emptyItems,
    lfItems,
    unsectionItems,
  ] = await Promise.all([
    shouldRun("hero-gallery") ? crawlHeroGallery(now) : [],
    shouldRun("supahero") ? crawlSupahero(now) : [],
    shouldRun("bentogrids") ? crawlBentoGrids(now) : [],
    shouldRun("navbar-gallery") ? crawlNavbarGallery(now) : [],
    shouldRun("pricing-pages") ? crawlPricingPages(now) : [],
    shouldRun("404s-design") ? crawl404sDesign(now) : [],
    shouldRun("empty-states") ? crawlEmptyStates(now) : [],
    shouldRun("landingfolio") ? crawlLandingfolio(now) : [],
    shouldRun("unsection") ? crawlUnsection(now) : [],
  ]);

  const combined = [
    ...preserved,
    ...heroItems,
    ...supaheroItems,
    ...bentoItems,
    ...navbarItems,
    ...pricingItems,
    ...err404Items,
    ...emptyItems,
    ...lfItems,
    ...unsectionItems,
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
      ...(shouldRun("unsection") ? { unsection: { ok: unsectionItems.length > 0 } } : {}),
      ...(shouldRun("landingfolio") ? { landingfolio: { ok: lfItems.length > 0 } } : {}),
      ...(shouldRun("hero-gallery") ? { "hero-gallery": { ok: heroItems.length > 0 } } : {}),
      ...(shouldRun("supahero") ? { supahero: { ok: supaheroItems.length > 0 } } : {}),
      ...(shouldRun("bentogrids") ? { bentogrids: { ok: bentoItems.length > 0 } } : {}),
      ...(shouldRun("navbar-gallery") ? { "navbar-gallery": { ok: navbarItems.length > 0 } } : {}),
      ...(shouldRun("pricing-pages") ? { "pricing-pages": { ok: pricingItems.length > 0 } } : {}),
      ...(shouldRun("404s-design") ? { "404s-design": { ok: err404Items.length > 0 } } : {}),
      ...(shouldRun("empty-states") ? { "empty-states": { ok: emptyItems.length > 0 } } : {}),
    },
  };

  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  const tmp = `${CATALOG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(output, null, 2), "utf8");
  fs.renameSync(tmp, CATALOG_PATH);

  const fullCount = interleaved.filter((i) => i.scope === "full-site").length;
  const modCount = interleaved.filter((i) => i.scope === "module").length;
  console.log("\n=== BATCH 2 (SITES 1-10) CRAWL + FULL DEDUP DONE ===");
  console.log("Raw extracted:", JSON.stringify({
    unsection: unsectionItems.length,
    landingfolio: lfItems.length,
    "hero-gallery": heroItems.length,
    supahero: supaheroItems.length,
    bentogrids: bentoItems.length,
    "navbar-gallery": navbarItems.length,
    "pricing-pages": pricingItems.length,
    "404s-design": err404Items.length,
    "empty-states": emptyItems.length,
  }));
  console.log("Dedup stats:", JSON.stringify(stats));
  console.log(`Final catalog: ${interleaved.length} (full-site: ${fullCount}, module: ${modCount})`);
  console.log("By source:", JSON.stringify(bySource, null, 2));
  console.log("By category:", JSON.stringify(byCategory, null, 2));
}

main().catch((err) => {
  console.error("crawl-web-modules-batch2 failed:", err);
  process.exit(1);
});
