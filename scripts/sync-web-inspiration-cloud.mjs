#!/usr/bin/env node
/**
 * Syncs Loom Web Inspiration catalog (`index.json`) and thumbnail images to the
 * shared Cloudflare R2 mirror (`odb-r2:odb-assets/web-inspiration`, served at
 * `https://assets.bezier.top/web-inspiration/`).
 *
 * Output schema (`schemaVersion: 1`) is portable across Loom Desktop, future
 * web asset portals, and mobile apps:
 * - `facets`: canonical category & style ordering
 * - `items[].imagePath`: relative mirror path (`images/<hash>.<ext>`)
 * - `items[].imageWidth` / `imageHeight`: intrinsic image dimensions for masonry layout
 * - `items[].liveUrl` / `detailUrl` / `thumbnailUrl`: original URLs retained as fallback
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultMirrorTarget, syncDirectoryToCloud } from "./cloud/r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_INPUT = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "web-inspiration",
  "web-inspiration.json",
);
const DEFAULT_TARGET = defaultMirrorTarget("web-inspiration");
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const FULL_SITE_CATEGORIES = [
  "AI 产品",
  "SaaS 工具",
  "开发与科技",
  "金融与 Web3",
  "电商与消费",
  "创意机构",
  "个人作品集",
  "建站模板",
  "健康与生活",
  "教育与内容",
  "建筑与空间",
  "产品落地页",
];
const MODULE_CATEGORIES = [
  "Hero 首屏",
  "导航栏",
  "Bento 网格",
  "特性展示",
  "定价页",
  "CTA 行动召唤",
  "页脚",
  "用户评价与信任",
  "FAQ 与表单联系",
  "登录与注册",
  "关于与团队",
  "404 与空状态",
  "动态 Shader",
  "背景纹理",
  "OG 社交卡片",
  "品牌社媒视觉",
  "3D 与动效",
  "UI 交互组件",
  "移动端界面",
  "图标字体与品牌",
];
const STYLE_BUCKETS = [
  "极简留白",
  "暗黑科技",
  "创意动效",
  "3D 立体",
  "编辑杂志",
  "毛玻璃",
  "色彩鲜明",
  "复古排版",
];

function extFromContentType(ct, url) {
  const clean = (ct || "").split(";")[0].trim().toLowerCase();
  if (clean === "image/webp") return "webp";
  if (clean === "image/png") return "png";
  if (clean === "image/avif") return "avif";
  if (clean === "image/gif") return "gif";
  if (clean === "image/jpeg" || clean === "image/jpg") return "jpg";
  const m = /\.(webp|png|jpe?g|avif|gif)(?:[?#]|$)/i.exec(url || "");
  if (m) return m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase();
  return "jpg";
}

function readImageDimensions(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf.length >= 24
  ) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // WebP (RIFF....WEBP)
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width, height };
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { width, height };
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      return { width, height };
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const len = buf.readUInt16BE(offset + 2);
      if (len < 2 || offset + 2 + len > buf.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        return { width, height };
      }
      offset += 2 + len;
    }
  }
  return null;
}

async function downloadImage(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    referrerPolicy: "no-referrer",
    headers: {
      Accept: "image/webp,image/png,image/jpeg,image/*;q=0.8",
      "User-Agent": USER_AGENT,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get("content-type") || "";
  if (ct && !ct.toLowerCase().startsWith("image/")) {
    throw new Error(`non-image content-type: ${ct}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0 || buf.length > 6 * 1024 * 1024) {
    throw new Error(`invalid size: ${buf.length}`);
  }
  return { buf, ext: extFromContentType(ct, url) };
}

async function runPool(items, concurrency, fn) {
  let cursor = 0;
  const results = new Array(items.length);
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const manifestOnly = args.includes("--manifest-only");
  const strictTaxonomy = args.includes("--strict-taxonomy");
  const inputIdx = args.indexOf("--input");
  const targetIdx = args.indexOf("--target");
  const inputFile =
    inputIdx >= 0 && args[inputIdx + 1] ? path.resolve(args[inputIdx + 1]) : DEFAULT_INPUT;
  const target = targetIdx >= 0 && args[targetIdx + 1] ? args[targetIdx + 1] : DEFAULT_TARGET;

  if (!fs.existsSync(inputFile)) {
    throw new Error(`Input catalog not found: ${inputFile}`);
  }

  const raw = JSON.parse(fs.readFileSync(inputFile, "utf8"));
  const items = Array.isArray(raw.items) ? raw.items : [];
  if (items.length === 0) {
    throw new Error("Input catalog contains 0 items");
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-web-insp-sync-"));
  fs.chmodSync(stageDir, 0o755);
  const imagesDir = path.join(stageDir, "images");
  fs.mkdirSync(imagesDir, { recursive: true, mode: 0o755 });

  let downloaded = 0;
  let failed = 0;
  let totalBytes = 0;

  try {
    const syncedItems = manifestOnly
      ? items
      : await runPool(items, 8, async (item) => {
          const url = typeof item.thumbnailUrl === "string" ? item.thumbnailUrl.trim() : "";
          if (!url || !/^https?:\/\//i.test(url)) {
            return item;
          }
          const hash = createHash("sha1").update(url).digest("hex").slice(0, 20);
          try {
            const { buf, ext } = await downloadImage(url);
            const filename = `${hash}.${ext}`;
            fs.writeFileSync(path.join(imagesDir, filename), buf);
            const dims = readImageDimensions(buf);
            downloaded++;
            totalBytes += buf.length;
            return {
              ...item,
              imagePath: `images/${filename}`,
              ...(dims && dims.width > 0 && dims.height > 0
                ? { imageWidth: dims.width, imageHeight: dims.height }
                : {}),
            };
          } catch (err) {
            failed++;
            process.stderr.write(
              `[warn] failed to mirror ${item.id} (${url}): ${err instanceof Error ? err.message : String(err)}\n`,
            );
            return item;
          }
        });

    const manifest = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      facets: {
        fullSiteCategories: FULL_SITE_CATEGORIES,
        moduleCategories: MODULE_CATEGORIES,
        styles: STYLE_BUCKETS,
      },
      items: syncedItems,
      sourceStatus: raw.sourceStatus ?? {},
    };

    const stagedManifestPath = path.join(stageDir, "index.json");
    fs.writeFileSync(stagedManifestPath, JSON.stringify(manifest, null, 2), "utf8");

    // Unified Asset Taxonomy v1 publish validation gate (Single Source of Truth)
    const gateArgs = [
      "tsx",
      path.join(REPO_ROOT, "scripts", "enrich-inspiration-taxonomy.ts"),
      "--kind",
      "web",
      "--input",
      stagedManifestPath,
      "--validate-only",
      ...(strictTaxonomy ? ["--strict-taxonomy"] : []),
    ];
    const gate = spawnSync("npx", gateArgs, { cwd: REPO_ROOT, stdio: "inherit" });
    if (gate.status !== 0) {
      throw new Error(`Unified taxonomy validation gate failed (exit ${gate.status ?? 1})`);
    }

    const mb = (totalBytes / (1024 * 1024)).toFixed(2);
    process.stdout.write(
      `Prepared ${syncedItems.length} items (${downloaded} images mirrored, ${failed} fallback-only, ${mb} MB)\n`,
    );

    if (dryRun) {
      process.stdout.write(`Dry-run complete. Staged at: ${stageDir}\n`);
      return;
    }

    syncDirectoryToCloud(stageDir, target, { deleteExtraneous: false });
    process.stdout.write(`Synced to ${target}\n`);
  } finally {
    if (!dryRun) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  process.stderr.write(
    `sync-web-inspiration-cloud failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
