#!/usr/bin/env node
/**
 * Brand & Marketing Inspiration ("品牌宣发") catalog crawler, incremental updater,
 * and cloud mirror publisher.
 *
 * Sources:
 *  - posts.design      (tech brand launch posts, posters, milestones, charts, headers)
 *  - ogimage.gallery   (hand-picked Open Graph social share preview cards)
 *  (extensible for logotouse.com, fontinlogo.com, fontshare.com)
 *
 * Modes:
 *  - Default bootstrap: crawls all ogimage.gallery + latest `--limit-posts=1000` from posts.design
 *  - `--incremental`:   reads existing brand-inspiration.json, checks posts.design/sitemap.xml,
 *                       fetches ONLY newly published posts not yet in catalog (~3 seconds!),
 *                       merges & deduplicates cleanly
 *  - `--sync-cloud`:    pushes portable schemaVersion=1 index.json to
 *                       `odb-r2:odb-assets/brand-inspiration` (served at
 *                       `https://assets.bezier.top/brand-inspiration/`).
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultMirrorTarget, syncDirectoryToCloud } from "./cloud/r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "brand-inspiration",
  "brand-inspiration.json",
);
const DEFAULT_CLOUD_TARGET = defaultMirrorTarget("brand-inspiration");
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BRAND_CATEGORIES = [
  "新品与功能发布",
  "品牌与活动海报",
  "数据与融资里程碑",
  "OG 社交分享卡",
  "封面与社媒头图",
  "Logo 与字体",
];

const BRAND_STYLE_BUCKETS = [
  "极简留白",
  "暗黑科技",
  "创意动效",
  "3D 立体",
  "编辑杂志",
  "毛玻璃",
  "色彩鲜明",
  "复古排版",
];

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
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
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

function getMeta(html, name) {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)="${name}"[^>]+content="([^"]+)"`, "i");
  const re2 = new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="${name}"`, "i");
  return decodeHtml(re1.exec(html)?.[1] || re2.exec(html)?.[1] || "");
}

function inferStyles(hay, fallback = ["极简留白"]) {
  const s = String(hay || "").toLowerCase();
  const out = new Set();
  if (/(dark|night|black|noir|cyber|neon|glow|midnight|obsidian|void|shadow)/.test(s))
    out.add("暗黑科技");
  if (/(minimal|clean|simple|mono|monochrome|white|light|calm|flat|swiss|whitespace)/.test(s))
    out.add("极简留白");
  if (
    /(3d|webgl|spline|shader|orb|sphere|metal|metallic|chrome|render|spatial|isometric|hardware|device)/.test(
      s,
    )
  )
    out.add("3D 立体");
  if (
    /(motion|animat|kinetic|video|reel|teaser|trailer|launch film|demo|dynamic|interactive)/.test(s)
  )
    out.add("创意动效");
  if (
    /(editorial|magazine|serif|type|typographic|typography|font|letter|grid|book|press|report|article|blog)/.test(
      s,
    )
  )
    out.add("编辑杂志");
  if (
    /(glass|blur|frosted|aurora|mesh|gradient|pastel|holographic|iridescent|dreamy|mist|soft|liquid)/.test(
      s,
    )
  )
    out.add("毛玻璃");
  if (
    /(color|colorful|vibrant|bright|bold|playful|fun|pop|vivid|illustration|illustrative|poster|campaign|wrapped)/.test(
      s,
    )
  )
    out.add("色彩鲜明");
  if (
    /(retro|vintage|brutal|brutalist|pixel|ascii|halftone|dither|grain|film|analog|collage|meme|stamp)/.test(
      s,
    )
  )
    out.add("复古排版");
  if (out.size === 0) for (const f of fallback) out.add(f);
  return [...out].slice(0, 4);
}

function mapPostsDesignCategory(cats, title, desc, url) {
  const catSet = new Set(cats.map((c) => c.toLowerCase()));
  const text = `${title} ${desc} ${cats.join(" ")}`.toLowerCase();

  if (url.includes("/headers/") || /\b(header|banner|cover|article cover|carousel)\b/.test(text)) {
    return "封面与社媒头图";
  }
  if (/\b(og image|opengraph|open graph)\b/.test(text)) {
    return "OG 社交分享卡";
  }
  if (
    catSet.has("funding") ||
    catSet.has("milestone") ||
    catSet.has("charts") ||
    catSet.has("award") ||
    catSet.has("reward") ||
    /\b(series [a-e]|seed round|raised \$|million|billion|benchmark|chart|milestone|wrapped|crunched|award|hit \d+[mk])\b/.test(
      text,
    )
  ) {
    return "数据与融资里程碑";
  }
  if (
    catSet.has("launch") ||
    catSet.has("feature") ||
    catSet.has("update") ||
    catSet.has("teaser") ||
    catSet.has("integration") ||
    catSet.has("mcp") ||
    /\b(launch|introducing|announcing|now available|release|v\d|beta|general availability|update|new feature|mcp|api)\b/.test(
      text,
    )
  ) {
    return "新品与功能发布";
  }
  if (
    catSet.has("branding") ||
    catSet.has("poster") ||
    catSet.has("event") ||
    catSet.has("ad") ||
    catSet.has("hiring") ||
    catSet.has("partnership") ||
    catSet.has("celebration") ||
    catSet.has("deal") ||
    catSet.has("contest") ||
    catSet.has("meme") ||
    /\b(brand|identity|rebrand|poster|event|conference|summit|hiring|partner|campaign|merch)\b/.test(
      text,
    )
  ) {
    return "品牌与活动海报";
  }
  return "新品与功能发布";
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
// 1. OGimage.gallery (913 hand-picked OG social share cards)
// ---------------------------------------------------------------------------
async function crawlOgImageGallery(now, existingDetailSet = null) {
  const sm = await fetchText("https://www.ogimage.gallery/sitemap.xml", 2);
  if (!sm) return [];
  let locs = [
    ...sm.matchAll(/<loc>(https:\/\/www\.ogimage\.gallery\/og-images\/[^<]+)<\/loc>/g),
  ].map((m) => m[1]);
  if (existingDetailSet) {
    locs = locs.filter((u) => !existingDetailSet.has(u));
  }
  console.log(`[ogimage.gallery] scanning ${locs.length} OG image pages...`);
  if (locs.length === 0) return [];

  const items = [];
  await runPool(locs, 24, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1);
    if (!html) return;
    const ogImg = getMeta(html, "og:image");
    if (!ogImg || !/^https?:\/\//i.test(ogImg)) return;

    const h1 = decodeHtml(
      /<h1[^>]*class="[^"]*heading-1-show[^"]*"[^>]*>([^<]+)<\/h1>/i.exec(html)?.[1] || "",
    );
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
      id: `brand:ogimg:${sha1Short(detailUrl)}`,
      title: `${title} · OG`,
      thumbnailUrl: ogImg,
      imageWidth: 1200,
      imageHeight: 630,
      scope: "module",
      carrier: "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "OG 社交分享卡",
      styles: inferStyles(hay),
      tags: ["OG Image", ...cats].slice(0, 6),
      sourceId: "ogimage-gallery",
      sourceName: "OGimage.gallery",
      fetchedAt: now,
    });
  });
  console.log(`[ogimage.gallery] extracted ${items.length} OG cards`);
  return items;
}

// ---------------------------------------------------------------------------
// 2. Posts.design (newest N posts, plus incremental daily delta)
// ---------------------------------------------------------------------------
async function crawlPostsDesign(now, { limitPosts = 1000, existingDetailSet = null } = {}) {
  const sm = await fetchText("https://posts.design/sitemap.xml", 2, 15_000);
  if (!sm) return [];
  const allLocs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  // Dated brand posts are ordered newest-first in sitemap.xml
  let postLocs = allLocs.filter((u) =>
    /^https:\/\/posts\.design\/[^/?#]+-\d{4}-\d{2}-\d{2}$/.test(u),
  );

  if (existingDetailSet) {
    // Incremental mode: only scan the top window of newest posts not yet in catalog
    postLocs = postLocs
      .slice(0, Math.max(limitPosts, 300))
      .filter((u) => !existingDetailSet.has(u));
  } else if (limitPosts > 0) {
    postLocs = postLocs.slice(0, limitPosts);
  }

  console.log(`[posts.design] scanning ${postLocs.length} brand posts...`);
  if (postLocs.length === 0) return [];

  const items = [];
  let done = 0;
  await runPool(postLocs, 28, async (detailUrl) => {
    const html = await fetchText(detailUrl, 1, 10_000);
    done += 1;
    if (done % 250 === 0) {
      console.log(`[posts.design] progress ${done}/${postLocs.length} (valid=${items.length})`);
    }
    if (!html) return;

    const unescaped = html.replace(/\\"/g, '"');
    const mediaVideos = [
      ...new Set(
        unescaped.match(/https:\/\/posts\.design\/media\/posts\/[^"'\s<>\\]+\.(?:mp4|webm)/gi) ||
          [],
      ),
    ];
    const videoUrl = mediaVideos.find((u) => /-detail\.mp4$/i.test(u)) || mediaVideos[0];
    const previewVideoUrl = videoUrl ? videoUrl.replace(/-detail\.mp4$/i, ".mp4") : undefined;
    const mediaImgs = [
      ...new Set(
        unescaped.match(
          /https:\/\/posts\.design\/images\/posts\/[^"'\s<>\\]+\.(?:webp|png|jpe?g|avif)/gi,
        ) || [],
      ),
    ];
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
    const title = rawTitle.length > 76 ? `${rawTitle.slice(0, 74)}…` : rawTitle;
    const desc = getMeta(html, "description");

    const brandTags = [
      ...new Set(
        [...html.matchAll(/href="\/brands\/([^"?#]+)"/gi)].map((m) =>
          decodeURIComponent(m[1]).replace(/-/g, " "),
        ),
      ),
    ].slice(0, 2);
    const catTags = [
      ...new Set(
        [...html.matchAll(/href="\/categories\/([^"?#]+)"/gi)].map((m) =>
          decodeURIComponent(m[1]).replace(/-/g, " "),
        ),
      ),
    ].slice(0, 3);
    const subjTags = [
      ...new Set(
        [...html.matchAll(/href="\/subjects\/([^"?#]+)"/gi)].map((m) =>
          decodeURIComponent(m[1]).replace(/-/g, " "),
        ),
      ),
    ].slice(0, 2);

    const extLinks = [
      ...html.matchAll(
        /href="(https?:\/\/(?!posts\.design|www\.posts\.design|x\.com\/postsdesign|twitter\.com\/postsdesign|fonts\.|cdn\.)[^"]+)"/gi,
      ),
    ]
      .map((m) => cleanExternalUrl(m[1]))
      .filter(Boolean);
    const brandLiveUrl = extLinks.find(
      (u) => !/(?:^|\.)(?:x\.com|twitter\.com)$/i.test(extractRootHost(u)),
    );

    // Preserve publish date as timestamp for chronological sorting
    const dateM = /-(\d{4}-\d{2}-\d{2})$/.exec(detailUrl);
    const fetchedAt = dateM ? Date.parse(`${dateM[1]}T12:00:00Z`) || now : now;

    const category = mapPostsDesignCategory(catTags, rawTitle, desc, detailUrl);
    const tags = [...new Set([...brandTags, ...catTags, ...subjTags])].slice(0, 6);
    const hay = `${title} ${desc} ${tags.join(" ")}`;

    items.push({
      id: `brand:posts:${sha1Short(detailUrl)}`,
      title,
      ...(desc ? { description: desc.slice(0, 180) } : {}),
      thumbnailUrl: bestImg,
      ...(videoUrl ? { previewVideoUrl: previewVideoUrl || videoUrl, videoUrl } : {}),
      imageWidth: 1200,
      imageHeight: 675,
      scope: "module",
      carrier: "screenshot",
      ...(brandLiveUrl ? { liveUrl: brandLiveUrl } : {}),
      detailUrl,
      category,
      styles: inferStyles(hay),
      tags: tags.length ? tags : ["Brand Post"],
      sourceId: "posts-design",
      sourceName: "Posts.design",
      fetchedAt,
    });
  });

  // Sort newest first so latest brand launches always appear at top
  items.sort((a, b) => (b.fetchedAt || 0) - (a.fetchedAt || 0));
  console.log(`[posts.design] extracted ${items.length} brand posts`);
  return items;
}

function deduplicateBrandItems(items) {
  const seenDetail = new Set();
  const seenThumb = new Set();
  const out = [];
  for (const it of items) {
    const dk = it.detailUrl ? normalizeUrlKey(it.detailUrl) : "";
    const tk = it.thumbnailUrl ? normalizeUrlKey(it.thumbnailUrl) : "";
    if ((dk && seenDetail.has(dk)) || (tk && seenThumb.has(tk))) continue;
    if (dk) seenDetail.add(dk);
    if (tk) seenThumb.add(tk);
    out.push(it);
  }
  return out;
}

function interleaveFresh(items) {
  // Keep newest posts.design items fresh near top while interleaving ogimage-gallery smoothly (2:1)
  const posts = items
    .filter((i) => i.sourceId === "posts-design")
    .sort((a, b) => (b.fetchedAt || 0) - (a.fetchedAt || 0));
  const ogs = items.filter((i) => i.sourceId === "ogimage-gallery");
  const others = items.filter(
    (i) => i.sourceId !== "posts-design" && i.sourceId !== "ogimage-gallery",
  );
  const out = [];
  let pi = 0;
  let oi = 0;
  let xi = 0;
  while (pi < posts.length || oi < ogs.length || xi < others.length) {
    if (pi < posts.length) out.push(posts[pi++]);
    if (pi < posts.length) out.push(posts[pi++]);
    if (oi < ogs.length) out.push(ogs[oi++]);
    if (xi < others.length) out.push(others[xi++]);
  }
  return out;
}

function syncToCloud(manifest, target, strictTaxonomy = false, dryRun = false) {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-brand-insp-sync-"));
  fs.chmodSync(stageDir, 0o755);
  try {
    const stagedManifestPath = path.join(stageDir, "index.json");
    fs.writeFileSync(stagedManifestPath, JSON.stringify(manifest, null, 2), "utf8");
    const gateArgs = [
      "tsx",
      path.join(REPO_ROOT, "scripts", "enrich-inspiration-taxonomy.ts"),
      "--kind",
      "brand",
      "--input",
      stagedManifestPath,
      "--validate-only",
      ...(strictTaxonomy ? ["--strict-taxonomy"] : []),
    ];
    const gate = spawnSync("npx", gateArgs, { cwd: REPO_ROOT, stdio: "inherit" });
    if (gate.status !== 0) {
      throw new Error(`Unified taxonomy validation gate failed (exit ${gate.status ?? 1})`);
    }
    if (dryRun) {
      console.log(`Validation passed for ${manifest.items.length} items (dry-run; not uploaded)`);
      return;
    }
    syncDirectoryToCloud(stageDir, target, { deleteExtraneous: false });
    console.log(`Synced brand-inspiration manifest to ${target}`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const incremental = args.includes("--incremental");
  const manifestOnly = args.includes("--manifest-only");
  const syncCloud = args.includes("--sync-cloud");
  const strictTaxonomy = args.includes("--strict-taxonomy");
  const limitArg = args.find((a) => a.startsWith("--limit-posts="))?.slice("--limit-posts=".length);
  const limitPosts = limitArg ? Number(limitArg) : 1000;
  const now = Date.now();

  const existing = fs.existsSync(CATALOG_PATH)
    ? JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"))
    : { items: [], sourceStatus: {} };
  const existingItems = Array.isArray(existing.items) ? existing.items : [];

  if (manifestOnly) {
    const targetIdx = args.indexOf("--target");
    const cloudTarget =
      targetIdx >= 0 && args[targetIdx + 1] ? args[targetIdx + 1] : DEFAULT_CLOUD_TARGET;
    syncToCloud(
      { ...existing, updatedAt: new Date(now).toISOString(), items: existingItems },
      cloudTarget,
      strictTaxonomy,
      !syncCloud,
    );
    return;
  }
  const existingDetailSet = incremental
    ? new Set(existingItems.map((i) => i.detailUrl).filter(Boolean))
    : null;

  const [newPosts, newOgs] = await Promise.all([
    crawlPostsDesign(now, { limitPosts, existingDetailSet }),
    crawlOgImageGallery(now, existingDetailSet),
  ]);

  const merged = incremental
    ? deduplicateBrandItems([...newPosts, ...newOgs, ...existingItems])
    : deduplicateBrandItems([...newPosts, ...newOgs]);

  const ordered = interleaveFresh(merged);

  const bySource = {};
  const byCategory = {};
  for (const it of ordered) {
    bySource[it.sourceId] = (bySource[it.sourceId] || 0) + 1;
    byCategory[it.category] = (byCategory[it.category] || 0) + 1;
  }

  const manifest = {
    schemaVersion: 1,
    updatedAt: new Date(now).toISOString(),
    facets: {
      fullSiteCategories: [],
      moduleCategories: BRAND_CATEGORIES,
      styles: BRAND_STYLE_BUCKETS,
    },
    items: ordered,
    sourceStatus: {
      ...(existing.sourceStatus || {}),
      "posts-design": { ok: (bySource["posts-design"] || 0) > 0 },
      "ogimage-gallery": { ok: (bySource["ogimage-gallery"] || 0) > 0 },
    },
  };

  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  const tmp = `${CATALOG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), "utf8");
  fs.renameSync(tmp, CATALOG_PATH);

  console.log(`\n=== BRAND INSPIRATION (${incremental ? "INCREMENTAL" : "BOOTSTRAP"}) DONE ===`);
  console.log(`New fetched: posts=${newPosts.length}, ogimage=${newOgs.length}`);
  console.log(`Final catalog: ${ordered.length}`);
  console.log("By source:", JSON.stringify(bySource, null, 2));
  console.log("By category:", JSON.stringify(byCategory, null, 2));

  const targetIdx = args.indexOf("--target");
  const cloudTarget =
    targetIdx >= 0 && args[targetIdx + 1] ? args[targetIdx + 1] : DEFAULT_CLOUD_TARGET;
  if (syncCloud) {
    syncToCloud(manifest, cloudTarget, strictTaxonomy);
  }
}

main().catch((err) => {
  console.error("sync-brand-inspiration failed:", err);
  process.exit(1);
});
