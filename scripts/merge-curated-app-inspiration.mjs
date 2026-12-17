#!/usr/bin/env node
/**
 * Merges the curated 8-9 score App UI screens (`curated-app-5k/selected_5000.json`)
 * into `data/loom-engine/loom-inspiration/web-inspiration/web-inspiration.json` and
 * hardlinks (or copies) their local `.webp` thumbnails into `web-inspiration/thumbs/`
 * using pure-hex `<sha1_16hex>.webp` filenames compatible with `WEB_IMAGE_FILE_RE`
 * and future Cloudflare R2 mirror sync (`scripts/sync-web-inspiration-cloud.mjs`).
 *
 * Idempotent: re-running replaces all existing `curated-app-5k:*` items cleanly.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CURATED_DIR = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "curated-app-5k",
);
const WEB_DIR = path.join(REPO_ROOT, "data", "loom-engine", "loom-inspiration", "web-inspiration");
const THUMBS_DIR = path.join(WEB_DIR, "thumbs");
const SELECTED_PATH = path.join(CURATED_DIR, "selected_5000.json");
const REVIEW_STATE_PATH = path.join(CURATED_DIR, "review_state.json");
const CATALOG_PATH = path.join(WEB_DIR, "web-inspiration.json");

const APP_STYLE_META = {
  minimalism: {
    labelZh: "极简主义",
    unifiedStyle: () => ["minimal"],
    surfaceCraft: "flat-open",
    fontStyle: "sans",
  },
  "liquid-glass": {
    labelZh: "液态玻璃",
    unifiedStyle: () => ["glass-3d"],
    surfaceCraft: "frosted-glass",
    fontStyle: "sans",
  },
  "soft-aurora": {
    labelZh: "弥散柔光",
    unifiedStyle: (tone) => (tone === "dark" ? ["dark-glow"] : ["minimal", "glass-3d"]),
    surfaceCraft: "glow-gradient",
    fontStyle: "sans",
  },
  "precision-ui": {
    labelZh: "精密工程",
    unifiedStyle: () => ["precision"],
    surfaceCraft: "hairline-grid",
    fontStyle: "mono",
  },
  "tactile-skeuo": {
    labelZh: "轻拟物",
    unifiedStyle: () => ["organic"],
    surfaceCraft: "soft-shadow",
    fontStyle: "sans",
  },
  editorial: {
    labelZh: "纸感编辑",
    unifiedStyle: () => ["editorial"],
    surfaceCraft: "paper-grain",
    fontStyle: "serif",
  },
  "playful-pop": {
    labelZh: "波普撞色",
    unifiedStyle: () => ["vibrant"],
    surfaceCraft: "soft-shadow",
    fontStyle: "sans",
  },
  neobrutalism: {
    labelZh: "新粗野",
    unifiedStyle: () => ["swiss-grid"],
    surfaceCraft: "brutalist-border",
    fontStyle: "geometric",
  },
};

const VIEW_TYPE_LABELS = {
  "dashboard-overview": "仪表盘总览",
  "analytics-dataviz": "数据图表分析",
  "table-list": "列表表格筛选",
  "kanban-schedule": "看板日历排程",
  "ai-copilot": "AI对话副驾",
  "editor-canvas": "编辑器画布",
  "media-stage": "媒体播放沉浸",
  "settings-form": "表单设置抽屉",
  "auth-paywall": "登录引导定价",
};

const CATEGORY_TO_DOMAIN = {
  效率协作: ["saas"],
  "AI 智能": ["ai"],
  创作工具: ["creative"],
  商业数据: ["saas", "dev-tech"],
  健康教育: ["health"],
  金融理财: ["fintech"],
  社交影音: ["media"],
  消费生活: ["consumer"],
};

const SOURCE_DISPLAY_NAMES = {
  pinterest: "App 精选 · Pinterest",
  nicelydone: "App 精选 · Nicelydone",
  screensdesign: "App 精选 · Screensdesign",
  appinspo: "App 精选 · Appinspo",
  huaban: "App 精选 · 花瓣",
};

const VALID_COLOR_HUES = new Set(["neutral", "blue", "purple", "green", "red", "orange", "yellow"]);
const VALID_DENSITIES = new Set(["airy", "comfortable", "compact"]);

function linkOrCopyFile(srcPath, destPath) {
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing local image: ${srcPath}`);
  }
  try {
    const srcStat = fs.statSync(srcPath);
    if (fs.existsSync(destPath)) {
      const destStat = fs.statSync(destPath);
      if (destStat.ino === srcStat.ino || destStat.size === srcStat.size) {
        return "existing";
      }
      fs.unlinkSync(destPath);
    }
    try {
      fs.linkSync(srcPath, destPath);
      return "linked";
    } catch (err) {
      if (err && (err.code === "EXDEV" || err.code === "EPERM")) {
        fs.copyFileSync(srcPath, destPath);
        return "copied";
      }
      throw err;
    }
  } catch (err) {
    throw new Error(
      `Failed to stage image ${srcPath} -> ${destPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function loadReviewOverrides() {
  if (!fs.existsSync(REVIEW_STATE_PATH)) {
    return { rejectedIds: new Set(), overridesById: new Map() };
  }
  const raw = JSON.parse(fs.readFileSync(REVIEW_STATE_PATH, "utf8"));
  const rejectedIds = new Set(Array.isArray(raw?.rejectedIds) ? raw.rejectedIds : []);
  const overridesById = new Map();
  const states = raw?.items ?? raw?.states ?? raw;
  if (states && typeof states === "object") {
    for (const [id, entry] of Object.entries(states)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.status === "rejected" || entry.rejected === true) {
        rejectedIds.add(id);
      } else {
        overridesById.set(id, entry);
      }
    }
  }
  return { rejectedIds, overridesById };
}

function resolveHeroMedium(viewType) {
  if (viewType === "dashboard-overview" || viewType === "analytics-dataviz") return "data-viz";
  if (viewType === "media-stage") return "video-interactive";
  return "product-ui";
}

function resolveLayout(viewType) {
  if (viewType === "dashboard-overview" || viewType === "analytics-dataviz") return "bento";
  if (viewType === "auth-paywall") return "centered";
  return "workspace";
}

function main() {
  const dryRun = process.argv.includes("--dry-run");
  if (!fs.existsSync(SELECTED_PATH)) {
    throw new Error(`selected_5000.json not found at ${SELECTED_PATH}`);
  }
  if (!fs.existsSync(CATALOG_PATH)) {
    throw new Error(`web-inspiration.json not found at ${CATALOG_PATH}`);
  }

  const selectedRaw = JSON.parse(fs.readFileSync(SELECTED_PATH, "utf8"));
  if (!Array.isArray(selectedRaw)) {
    throw new Error("selected_5000.json must be an array");
  }
  const { rejectedIds, overridesById } = loadReviewOverrides();

  const existingCatalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const existingItems = Array.isArray(existingCatalog.items) ? existingCatalog.items : [];
  let prunedLowScoreApp = 0;
  let prunedStrayUnsection = 0;
  const retainedExisting = existingItems.filter((item) => {
    if (typeof item?.id !== "string" || item.id.startsWith("curated-app-5k:")) {
      return false;
    }
    const isLegacyApp = item.platform === "mobile" || item.webScope === "b-end";
    if (!isLegacyApp) return true;
    if (item.sourceId === "unsection") {
      prunedStrayUnsection += 1;
      return false;
    }
    const score = Number(item?.taxonomy?.aestheticScore ?? 0);
    if (!Number.isFinite(score) || score < 8) {
      prunedLowScoreApp += 1;
      return false;
    }
    return true;
  });

  if (!dryRun) {
    fs.mkdirSync(THUMBS_DIR, { recursive: true });
  }

  const baseNow = Date.now();
  const linkStats = { existing: 0, linked: 0, copied: 0 };
  const platformStats = { desktop: 0, mobile: 0 };
  const styleStats = {};
  const viewTypeStats = {};
  let skippedRejected = 0;

  const curatedEntries = [];
  for (let i = 0; i < selectedRaw.length; i++) {
    const rawItem = selectedRaw[i];
    const override = overridesById.get(rawItem.id);
    const mergedRaw = override ? { ...rawItem, ...override } : rawItem;
    if (rejectedIds.has(mergedRaw.id) || mergedRaw.status === "rejected") {
      skippedRejected += 1;
      continue;
    }

    const appStyle = APP_STYLE_META[mergedRaw.appStyle] ? mergedRaw.appStyle : "minimalism";
    const styleMeta = APP_STYLE_META[appStyle];
    const viewType = VIEW_TYPE_LABELS[mergedRaw.viewType]
      ? mergedRaw.viewType
      : "dashboard-overview";
    const viewTypeLabelZh = VIEW_TYPE_LABELS[viewType];
    const isMobile = mergedRaw.platform === "mobile";
    const tone = mergedRaw.tone === "dark" ? "dark" : "light";
    const colorHue = VALID_COLOR_HUES.has(mergedRaw.colorHue) ? mergedRaw.colorHue : "neutral";
    const density = VALID_DENSITIES.has(mergedRaw.density) ? mergedRaw.density : "comfortable";
    const category = CATEGORY_TO_DOMAIN[mergedRaw.category] ? mergedRaw.category : "效率协作";
    const domain = CATEGORY_TO_DOMAIN[category];
    const aestheticScore = Number(mergedRaw.score) >= 9 ? 9 : 8;
    const components = Array.isArray(mergedRaw.components)
      ? [...new Set(mergedRaw.components.map((c) => String(c).trim()).filter(Boolean))].slice(0, 8)
      : [];

    const summaryBase = String(mergedRaw.visualSummary ?? "").trim();
    const titleZh =
      String(mergedRaw.titleZh || mergedRaw.title || "").trim() || `${category}${viewTypeLabelZh}`;
    const visualSummary =
      summaryBase.length >= 8
        ? summaryBase
        : `${titleZh} · ${styleMeta.labelZh}风格${viewTypeLabelZh}界面`;

    const hex = createHash("sha1")
      .update(`curated-app-5k:${mergedRaw.id}`)
      .digest("hex")
      .slice(0, 16);
    const filename = `${hex}.webp`;
    if (!dryRun) {
      const outcome = linkOrCopyFile(mergedRaw.local_image, path.join(THUMBS_DIR, filename));
      linkStats[outcome] += 1;
    }

    const tags = [...new Set([viewTypeLabelZh, styleMeta.labelZh, ...components])];
    const visualKeywords = [...new Set([viewTypeLabelZh, styleMeta.labelZh, ...components])].slice(
      0,
      8,
    );
    const sourceKey = String(mergedRaw.source || "curated")
      .trim()
      .toLowerCase();

    const item = {
      id: `curated-app-5k:${mergedRaw.id}`,
      title: titleZh,
      description: visualSummary,
      thumbnailUrl: String(mergedRaw.image_url || ""),
      imagePath: `images/${filename}`,
      ...(Number.isFinite(mergedRaw.width) && mergedRaw.width > 0
        ? { imageWidth: mergedRaw.width }
        : {}),
      ...(Number.isFinite(mergedRaw.height) && mergedRaw.height > 0
        ? { imageHeight: mergedRaw.height }
        : {}),
      scope: "module",
      platform: isMobile ? "mobile" : "web",
      ...(isMobile ? {} : { webScope: "b-end" }),
      tone,
      carrier: "screenshot",
      ...(mergedRaw.source_url ? { detailUrl: String(mergedRaw.source_url) } : {}),
      category,
      styles: [styleMeta.labelZh],
      tags,
      sourceId: `curated-app-5k-${sourceKey}`,
      sourceName: SOURCE_DISPLAY_NAMES[sourceKey] ?? `App 精选 · ${sourceKey}`,
      // Give 9-score items higher fetchedAt and preserve curated order within each tier.
      fetchedAt: baseNow + (aestheticScore === 9 ? 10_000_000 : 0) - i,
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone,
        colorHue,
        domain,
        style: styleMeta.unifiedStyle(tone),
        density,
        aestheticScore,
        surfaceScope: isMobile ? "mobile-ui" : "section-module",
        pageType: viewType === "auth-paywall" ? "auth-onboarding" : "workspace",
        heroMedium: resolveHeroMedium(viewType),
        layout: resolveLayout(viewType),
        surfaceCraft: styleMeta.surfaceCraft,
        fontStyle: styleMeta.fontStyle,
        appStyle,
        viewType,
        ...(components.length > 0 ? { components } : {}),
        visualKeywords,
        visualSummary,
      },
    };

    curatedEntries.push({ score: aestheticScore, index: i, item });
    platformStats[isMobile ? "mobile" : "desktop"] += 1;
    styleStats[appStyle] = (styleStats[appStyle] ?? 0) + 1;
    viewTypeStats[viewType] = (viewTypeStats[viewType] ?? 0) + 1;
  }

  curatedEntries.sort((a, b) => b.score - a.score || a.index - b.index);
  const newItems = curatedEntries.map((entry) => entry.item);
  const mergedItems = [...newItems, ...retainedExisting];

  const sourceStatus = { ...(existingCatalog.sourceStatus ?? {}) };
  for (const it of newItems) {
    if (!sourceStatus[it.sourceId]) {
      sourceStatus[it.sourceId] = { ok: true };
    }
  }

  const nextCatalog = {
    ...existingCatalog,
    schemaVersion: existingCatalog.schemaVersion ?? 1,
    updatedAt: new Date(baseNow).toISOString(),
    items: mergedItems,
    sourceStatus,
  };

  if (!dryRun) {
    const tmpPath = `${CATALOG_PATH}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(nextCatalog, null, 2), "utf8");
    fs.renameSync(tmpPath, CATALOG_PATH);
  }

  const summaryJson = JSON.stringify(
    {
      dryRun,
      existingRetained: retainedExisting.length,
      prunedLowScoreApp,
      prunedStrayUnsection,
      curatedAdded: newItems.length,
      skippedRejected,
      totalMerged: mergedItems.length,
      platformStats,
      linkStats,
      styleStats,
      viewTypeStats,
    },
    null,
    2,
  );
  process.stdout.write(`${summaryJson}\n`);
}

main();
