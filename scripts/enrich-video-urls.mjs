#!/usr/bin/env node
/**
 * Enriches existing web-inspiration.json and brand-inspiration.json catalogs
 * with native video/animation URLs (MP4) without losing existing items:
 *  - details.so (3,407 items): small-*.mp4 (card hover) + big-*.mp4 (HD modal) via video-sitemap.xml
 *  - scrolltide-shaders (177 items): native .mp4 preview alongside posterImage
 *  - bentogrids: attaches https://v.bentogrids.com/<id>.mp4 where available
 *  - posts.design (brand-inspiration.json): extracts native https://posts.design/media/posts/*.mp4
 *    for video posts while keeping static image posts purely static
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const WEB_CATALOG = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "web-inspiration",
  "web-inspiration.json",
);
const BRAND_CATALOG = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "brand-inspiration",
  "brand-inspiration.json",
);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function fetchText(url, retries = 1, timeoutMs = 15_000) {
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": UA },
      });
      if (!r.ok) {
        if (i === retries) return null;
        continue;
      }
      return await r.text();
    } catch {
      if (i === retries) return null;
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

async function enrichWebCatalog() {
  const data = JSON.parse(fs.readFileSync(WEB_CATALOG, "utf8"));
  const items = Array.isArray(data.items) ? data.items : [];

  // 1. Fetch details.so video-sitemap.xml in 1 request
  const dtXml = await fetchText("https://www.details.so/video-sitemap.xml", 2, 20_000);
  const dtMap = new Map();
  if (dtXml) {
    for (const m of dtXml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const b = m[1];
      const loc = /<loc>([^<]+)<\/loc>/i.exec(b)?.[1]?.trim();
      const big = /<video:content_loc>([^<]+)<\/video:content_loc>/i.exec(b)?.[1]?.trim();
      if (loc && big) {
        const small = big.replace("/inspo-video/big-", "/inspo-video/small-");
        dtMap.set(loc, { previewVideoUrl: small, videoUrl: big });
      }
    }
  }

  // 2. Fetch bentogrids __NEXT_DATA__ in 1 request for shots with video assets
  const bgHtml = await fetchText("https://bentogrids.com/", 2);
  const bgVideoMap = new Map();
  if (bgHtml) {
    const nd = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(bgHtml);
    if (nd) {
      try {
        const shots = JSON.parse(nd[1])?.props?.pageProps?.shots || [];
        for (const s of shots) {
          const vid = (s.assets || []).find((a) => a && a.isVideo && a.id);
          if (vid) {
            bgVideoMap.set(`https://bentogrids.com/shots/${s.id}`, `https://v.bentogrids.com/${vid.id}.mp4`);
          }
        }
      } catch {
        // ignore parse errors
      }
    }
  }

  let detailsEnriched = 0;
  let shaderEnriched = 0;
  let bentoEnriched = 0;

  const updated = items.map((it) => {
    if (it.sourceId === "details-so" && it.detailUrl && dtMap.has(it.detailUrl)) {
      const v = dtMap.get(it.detailUrl);
      detailsEnriched++;
      return { ...it, previewVideoUrl: v.previewVideoUrl, videoUrl: v.videoUrl };
    }
    if (it.sourceId === "scrolltide-shaders" && /\.jpg$/i.test(it.thumbnailUrl || "")) {
      const mp4 = it.thumbnailUrl.replace(/\.jpg$/i, ".mp4");
      shaderEnriched++;
      return { ...it, previewVideoUrl: mp4, videoUrl: mp4 };
    }
    if (it.sourceId === "bentogrids" && it.detailUrl && bgVideoMap.has(it.detailUrl)) {
      const mp4 = bgVideoMap.get(it.detailUrl);
      bentoEnriched++;
      return { ...it, previewVideoUrl: mp4, videoUrl: mp4 };
    }
    return it;
  });

  const next = { ...data, updatedAt: new Date().toISOString(), items: updated };
  const tmp = `${WEB_CATALOG}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, WEB_CATALOG);
  console.log(
    `[web-inspiration] enriched videos: details-so=${detailsEnriched}, scrolltide-shaders=${shaderEnriched}, bentogrids=${bentoEnriched}`,
  );
}

async function enrichBrandCatalog() {
  const data = JSON.parse(fs.readFileSync(BRAND_CATALOG, "utf8"));
  const items = Array.isArray(data.items) ? data.items : [];

  // Identify posts.design items that are videos (either thumbnail has `-video-` or description mentions video/motion/second)
  const videoCandidates = items.filter(
    (it) =>
      it.sourceId === "posts-design" &&
      it.detailUrl &&
      !it.videoUrl &&
      (/-video-/i.test(it.thumbnailUrl || "") ||
        /\b(video|second|reel|teaser|animation|animated|clip|film|gif)\b/i.test(it.description || "")),
  );
  console.log(`[brand-inspiration] checking ${videoCandidates.length} posts.design video candidates...`);

  const foundMap = new Map();
  let done = 0;
  await runPool(videoCandidates, 28, async (it) => {
    const html = await fetchText(it.detailUrl, 1, 10_000);
    done++;
    if (done % 150 === 0) {
      console.log(`[brand-inspiration] progress ${done}/${videoCandidates.length} (found=${foundMap.size})`);
    }
    if (!html) return;
    const unescaped = html.replace(/\\"/g, '"');
    const vids = [
      ...new Set(
        unescaped.match(
          /https:\/\/posts\.design\/media\/posts\/[^"'\s<>\\]+\.(?:mp4|webm)/gi,
        ) || [],
      ),
    ];
    const mp4 = vids.find((u) => /-detail\.mp4$/i.test(u)) || vids[0];
    if (mp4) foundMap.set(it.id, mp4);
  });

  let brandEnriched = 0;
  const updated = items.map((it) => {
    const mp4 = foundMap.get(it.id);
    if (mp4) {
      brandEnriched++;
      return {
        ...it,
        previewVideoUrl: mp4.replace(/-detail\.mp4$/i, ".mp4"),
        videoUrl: mp4,
      };
    }
    return it;
  });

  const next = { ...data, updatedAt: new Date().toISOString(), items: updated };
  const tmp = `${BRAND_CATALOG}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, BRAND_CATALOG);
  console.log(
    `[brand-inspiration] enriched ${brandEnriched} native videos out of ${items.length} total items (static posts preserved as static)`,
  );
}

async function main() {
  await Promise.all([enrichWebCatalog(), enrichBrandCatalog()]);
}

main().catch((err) => {
  console.error("enrich-video-urls failed:", err);
  process.exit(1);
});
