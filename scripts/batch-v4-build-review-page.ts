#!/usr/bin/env tsx
/**
 * Builds an isolated, self-contained 99-site interactive review gallery HTML page
 * (`batch-v4-stage3/review-99.html`) from Stage 2 WebP media + Stage 3 enriched v4 specs.
 * Zero dependency on external CDNs and zero modification to Loom production stores.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDesignSystemMarkdown } from "../packages/loom-engine/src/design-system/compiler.js";

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE2_STATE = join(DS_ROOT, "batch-v4-stage2", "batch-v4-stage2-state.json");
const STAGE3_STATE = join(DS_ROOT, "batch-v4-stage3", "batch-v4-stage3-state.json");
const TRIAGE_PATH = join(DS_ROOT, "batch-v4-stage3", "quality-triage.json");
const OUT_HTML = join(DS_ROOT, "batch-v4-stage3", "review-99.html");

interface Stage2Rec {
  readonly id: string;
  readonly name: string;
  readonly liveUrl: string;
  readonly status: string;
  readonly scrollHeight?: number;
  readonly coverFile?: string;
  readonly coverBytes?: number;
  readonly fullpageFile?: string;
  readonly fullpageBytes?: number;
}

interface Stage3Rec {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly score?: number;
  readonly polarity?: string;
  readonly attempts?: number;
  readonly elapsedMs?: number;
  readonly totalTokens?: number;
  readonly outFile?: string;
}

function main() {
  const s2Raw = JSON.parse(readFileSync(STAGE2_STATE, "utf8")) as { records: Stage2Rec[] };
  const s3Raw = JSON.parse(readFileSync(STAGE3_STATE, "utf8")) as Record<string, Stage3Rec>;
  const s2Map = new Map(s2Raw.records.map((r) => [r.id, r]));
  const triageMap = new Map<string, any>();
  if (existsSync(TRIAGE_PATH)) {
    try {
      const tr = JSON.parse(readFileSync(TRIAGE_PATH, "utf8")) as { records?: any[] };
      for (const rec of tr.records || []) {
        if (rec?.id) triageMap.set(rec.id, rec);
      }
    } catch {}
  }

  const items = Object.values(s3Raw)
    .filter((r) => r.status === "enriched" && r.outFile && existsSync(r.outFile))
    .map((r) => {
      const s2 = s2Map.get(r.id);
      const tr = triageMap.get(r.id);
      const md = readFileSync(r.outFile!, "utf8");
      const parsed = parseDesignSystemMarkdown(md);
      const polarity = parsed.v3?.polarity === "dark" ? "dark" : "light";
      const nativeColors = polarity === "dark" ? parsed.colors.dark : parsed.colors.light;
      const swatchKeys = [
        "background",
        "surface",
        "surface-container-low",
        "surface-container",
        "surface-container-high",
        "on-background",
        "on-surface",
        "on-surface-variant",
        "primary",
        "on-primary",
        "secondary",
        "outline",
        "outline-variant",
      ];
      const themeSwatches = swatchKeys
        .filter((k) => Boolean(nativeColors[k]))
        .map((k) => ({ key: k, value: nativeColors[k]! }));
      const accentSwatches = Object.entries(parsed.colors.topLevel).map(([key, value]) => ({
        key,
        value,
      }));
      const firstTypo = Object.values(parsed.typography)[0];
      const displayFont =
        (parsed.typography["display-xl"]?.fontFamily ||
          parsed.typography["display-md"]?.fontFamily ||
          firstTypo?.fontFamily ||
          "Inter")
          .split(",")[0]
          ?.replace(/["']/g, "")
          .trim() || "Inter";

      return {
        id: r.id,
        name: String(parsed.frontmatter.name || r.name),
        liveUrl: parsed.v3?.liveUrl || s2?.liveUrl || "",
        polarity,
        score: r.score ?? 100,
        attempts: r.attempts ?? 1,
        elapsedSec: Math.round((r.elapsedMs ?? 0) / 1000),
        totalTokens: r.totalTokens ?? 0,
        coverKB: Math.round((s2?.coverBytes ?? 0) / 1024),
        fullpageKB: Math.round((s2?.fullpageBytes ?? 0) / 1024),
        scrollHeight: s2?.scrollHeight ?? 0,
        grade: (tr?.grade || "A") as "A" | "B" | "C",
        discarded: Boolean(tr?.discarded),
        useFullpage: tr ? Boolean(tr.useFullpage) : true,
        rescued: Boolean(tr?.rescuedCover || tr?.rescuedFullpage),
        rescuedCover: Boolean(tr?.rescuedCover),
        rescuedFullpage: Boolean(tr?.rescuedFullpage),
        triageReason: String(tr?.reason || ""),
        coverUrl: s2?.coverFile ? `../batch-v4-stage2/media/${s2.coverFile}` : "",
        fullpageUrl: s2?.fullpageFile ? `../batch-v4-stage2/media/${s2.fullpageFile}` : "",
        displayFont,
        description: String(parsed.frontmatter.description || parsed.overview || ""),
        facets: parsed.v3?.facets || {},
        tags: parsed.v3?.tags || [],
        themeSwatches,
        accentSwatches,
        typography: Object.entries(parsed.typography).map(([tier, t]) => ({ tier, ...t })),
        rounded: Object.entries(parsed.rounded).map(([key, value]) => ({ key, value })),
        spacing: Object.entries(parsed.spacing).map(([key, value]) => ({ key, value })),
        materials: Object.entries(parsed.materials).map(([key, value]) => ({
          key,
          value: typeof value === "string" ? value : JSON.stringify(value),
        })),
        sectionCadence: parsed.v3?.sectionCadence || [],
        microCraft: parsed.v3?.microCraft || [],
        imagePromptDna: parsed.v3?.imagePromptDna || "",
        knownGaps: parsed.v3?.knownGaps || [],
        dots: [
          nativeColors.background || "#ffffff",
          nativeColors.surface || "#f5f5f7",
          nativeColors.primary || "#141518",
          accentSwatches.find((a) => /^#[0-9a-f]{6}$/i.test(a.value))?.value ||
            nativeColors["on-background"] ||
            "#6b7280",
        ],
        markdown: md,
      };
    });

  const safeJson = JSON.stringify(items).replace(/<\//g, "<\\/");

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Loom Design Systems v4 · ${items.length} 站速览验货台</title>
<style>
  :root {
    --bg: #f4f5f7;
    --panel: #ffffff;
    --panel-alt: #f8f9fb;
    --ink: #141518;
    --muted: #646a75;
    --border: rgba(20, 21, 24, 0.1);
    --accent: #141518;
    --accent-ink: #ffffff;
    --warn: #d97706;
    --ok: #16a34a;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", sans-serif; background: var(--bg); color: var(--ink); }
  .app { display: grid; grid-template-columns: 330px minmax(0, 1fr); height: 100vh; overflow: hidden; }
  .sidebar { display: flex; flex-direction: column; border-right: 1px solid var(--border); background: var(--panel); height: 100vh; min-height: 0; }
  .sb-head { padding: 16px 16px 12px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }
  .sb-title { display: flex; align-items: center; justify-content: space-between; font-size: 15px; font-weight: 650; letter-spacing: -0.02em; }
  .badge { display: inline-flex; align-items: center; gap: 4px; border-radius: 9999px; padding: 2px 9px; font-size: 11px; font-weight: 600; background: #eef1f5; color: var(--ink); }
  .badge.ok { background: rgba(22, 163, 74, 0.12); color: #15803d; }
  .badge.dark { background: #141518; color: #f8fafc; }
  .badge.warn { background: rgba(217, 119, 6, 0.14); color: #b45309; }
  .badge.danger { background: rgba(220, 38, 38, 0.14); color: #b91c1c; }
  .badge.rescue { background: rgba(37, 99, 235, 0.12); color: #1d4ed8; }
  .grade-pill { display: inline-block; padding: 1px 6px; border-radius: 9999px; font-size: 10px; font-weight: 700; margin-left: 4px; }
  .grade-A { background: rgba(22, 163, 74, 0.14); color: #15803d; }
  .grade-B { background: rgba(217, 119, 6, 0.16); color: #b45309; }
  .grade-C { background: rgba(220, 38, 38, 0.16); color: #b91c1c; }
  .search { width: 100%; border: 1px solid var(--border); background: var(--panel-alt); border-radius: 10px; padding: 8px 11px; font-size: 13px; outline: none; color: var(--ink); }
  .search:focus { border-color: #141518; background: #fff; }
  .filters { display: flex; flex-wrap: wrap; gap: 5px; }
  .pill { border: 1px solid var(--border); background: var(--panel-alt); color: var(--muted); border-radius: 9999px; padding: 4px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer; }
  .pill.active { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
  .site-list { flex: 1; overflow-y: auto; padding: 8px; }
  .site-row { width: 100%; text-align: left; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 10px; border-radius: 10px; border: 1px solid transparent; background: transparent; cursor: pointer; margin-bottom: 2px; }
  .site-row:hover { background: var(--panel-alt); }
  .site-row.active { background: #eef2ff; border-color: rgba(20, 21, 24, 0.18); }
  .dots { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; width: 22px; height: 22px; border-radius: 6px; overflow: hidden; border: 1px solid var(--border); flex-shrink: 0; }
  .row-meta { min-width: 0; flex: 1; }
  .row-name { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row-sub { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
  .row-right { text-align: right; flex-shrink: 0; font-size: 11px; font-family: ui-monospace, monospace; color: var(--muted); }
  .main { height: 100vh; overflow-y: auto; padding: 24px 30px 64px; }
  .container { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }
  .hero-bar { background: var(--panel); border: 1px solid var(--border); border-radius: 18px; padding: 18px 22px; display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 14px; }
  .hero-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .hero-title h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
  .hero-desc { margin: 8px 0 0; font-size: 13.5px; line-height: 1.6; color: var(--muted); max-width: 780px; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--panel); color: var(--ink); border-radius: 9999px; padding: 7px 14px; font-size: 12.5px; font-weight: 550; cursor: pointer; text-decoration: none; }
  .btn:hover { background: var(--panel-alt); }
  .btn.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
  .screens { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .screen-card { position: relative; aspect-ratio: 16 / 10; background: #0f1115; border-radius: 16px; overflow: hidden; border: 1px solid var(--border); box-shadow: 0 4px 16px rgba(15, 17, 21, 0.06); }
  .cover-btn { width: 100%; height: 100%; padding: 0; border: none; background: transparent; cursor: zoom-in; display: block; }
  .cover-btn img { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; }
  .full-scroll { width: 100%; height: 100%; overflow-y: auto; overscroll-behavior: contain; background: #141518; }
  .full-scroll img { width: 100%; height: auto; display: block; }
  .float-tag { position: absolute; bottom: 10px; left: 10px; background: rgba(0, 0, 0, 0.72); color: #fff; font-size: 11px; font-weight: 500; padding: 3px 10px; border-radius: 9999px; pointer-events: none; backdrop-filter: blur(6px); }
  .float-zoom { position: absolute; top: 10px; right: 10px; background: rgba(0, 0, 0, 0.72); color: #fff; border: 1px solid rgba(255,255,255,0.2); font-size: 11.5px; font-weight: 500; padding: 5px 11px; border-radius: 9999px; cursor: pointer; backdrop-filter: blur(6px); }
  .float-zoom:hover { background: rgba(0,0,0,0.9); }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 16px; padding: 18px 20px; }
  .card h2 { margin: 0 0 12px; font-size: 15px; font-weight: 650; display: flex; align-items: center; justify-content: space-between; }
  .swatch-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: 12px; }
  .sw-btn { text-align: left; border: none; background: transparent; padding: 0; cursor: pointer; }
  .sw-box { height: 54px; border-radius: 10px; border: 1px solid var(--border); margin-bottom: 6px; }
  .sw-name { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sw-hex { font-size: 11px; color: var(--muted); font-family: ui-monospace, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .typo-row { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--border); }
  .typo-row:last-child { border-bottom: none; }
  .typo-meta { min-width: 190px; }
  .typo-sample { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
  .kv-box { background: var(--panel-alt); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; }
  .kv-k { font-size: 11px; font-family: ui-monospace, monospace; color: var(--muted); }
  .kv-v { font-size: 12.5px; font-weight: 500; margin-top: 4px; line-height: 1.45; word-break: break-word; }
  .bullet-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 1.55; }
  .prompt-box { background: var(--panel-alt); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.6; color: var(--ink); }
  pre.raw-md { margin: 0; white-space: pre-wrap; word-break: break-word; background: var(--panel-alt); border: 1px solid var(--border); border-radius: 12px; padding: 16px; font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.6; max-height: 520px; overflow-y: auto; }
  .lightbox { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.84); backdrop-filter: blur(8px); display: none; flex-direction: column; padding: 18px 24px; z-index: 100; }
  .lightbox.open { display: flex; }
  .lb-bar { display: flex; align-items: center; justify-content: space-between; color: #fff; margin-bottom: 12px; font-size: 14px; font-weight: 600; }
  .lb-stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .lb-stage.scroll { display: block; overflow-y: auto; border-radius: 12px; max-width: 1180px; width: 100%; margin: 0 auto; background: #141518; }
  .lb-stage img.cover { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 12px; }
  .lb-stage.scroll img { width: 100%; height: auto; display: block; }
  .toast { position: fixed; bottom: 20px; right: 24px; background: #141518; color: #fff; padding: 8px 14px; border-radius: 9999px; font-size: 12px; opacity: 0; pointer-events: none; transition: opacity 160ms; z-index: 200; }
  .toast.show { opacity: 1; }
  @media (max-width: 960px) {
    .app { grid-template-columns: 1fr; }
    .sidebar { height: 280px; border-right: none; border-bottom: 1px solid var(--border); }
    .screens, .two-col { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="sb-head">
      <div class="sb-title">
        <span>${items.length} 站 v4 速览验货台</span>
        <span id="summaryPill" class="badge ok"></span>
      </div>
      <input id="searchInput" class="search" type="search" placeholder="搜站点 / 字体 / 标签 / 色值 (↑↓切换)…" />
      <div class="filters" id="filterBar"></div>
    </div>
    <div class="site-list" id="siteList"></div>
  </aside>
  <main class="main" id="mainPane">
    <div class="container" id="detailRoot"></div>
  </main>
</div>

<div class="lightbox" id="lightbox">
  <div class="lb-bar">
    <span id="lbTitle"></span>
    <button class="btn" id="lbClose">关闭 (Esc)</button>
  </div>
  <div class="lb-stage" id="lbStage"></div>
</div>
<div class="toast" id="toast"></div>

<script>
const ITEMS = ${safeJson};
let activeFilter = "all";
let query = "";
let selectedId = ITEMS[0]?.id || "";

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__tTimer);
  window.__tTimer = setTimeout(() => el.classList.remove("show"), 1500);
}

function copyText(text, label) {
  navigator.clipboard?.writeText(text).then(() => showToast("已复制 " + label)).catch(() => showToast("已尝试复制 " + label));
}

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function getFiltered() {
  const q = query.trim().toLowerCase();
  return ITEMS.filter((it) => {
    if (activeFilter === "gradeA" && it.grade !== "A") return false;
    if (activeFilter === "gradeB" && it.grade !== "B") return false;
    if (activeFilter === "gradeC" && it.grade !== "C") return false;
    if (activeFilter === "rescued" && !it.rescued) return false;
    if (activeFilter === "light" && it.polarity !== "light") return false;
    if (activeFilter === "dark" && it.polarity !== "dark") return false;
    if (!q) return true;
    const hay = [it.name, it.liveUrl, it.displayFont, it.description, it.triageReason, ...it.tags, ...it.themeSwatches.map(s => s.value)].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

function renderFilters() {
  const counts = {
    all: ITEMS.length,
    gradeA: ITEMS.filter(i => i.grade === "A").length,
    gradeB: ITEMS.filter(i => i.grade === "B").length,
    gradeC: ITEMS.filter(i => i.grade === "C").length,
    rescued: ITEMS.filter(i => i.rescued).length,
    light: ITEMS.filter(i => i.polarity === "light").length,
    dark: ITEMS.filter(i => i.polarity === "dark").length,
  };
  document.getElementById("summaryPill").textContent = "A:" + counts.gradeA + " B:" + counts.gradeB + " C废:" + counts.gradeC;
  const defs = [
    ["all", "全部 (" + counts.all + ")"],
    ["gradeA", "A级完整通过 (" + counts.gradeA + ")"],
    ["gradeB", "B级仅保留封面 (" + counts.gradeB + ")"],
    ["gradeC", "C级已废弃 (" + counts.gradeC + ")"],
    ["rescued", "已重抓修复 (" + counts.rescued + ")"],
    ["light", "浅色 (" + counts.light + ")"],
    ["dark", "深色 (" + counts.dark + ")"],
  ];
  const bar = document.getElementById("filterBar");
  bar.innerHTML = defs.map(([k, lbl]) => '<button class="pill ' + (activeFilter === k ? "active" : "") + '" data-f="' + k + '">' + lbl + '</button>').join("");
  bar.querySelectorAll("button").forEach(btn => {
    btn.onclick = () => {
      activeFilter = btn.dataset.f;
      const list = getFiltered();
      if (list.length && !list.some(i => i.id === selectedId)) selectedId = list[0].id;
      renderAll();
    };
  });
}

function renderList() {
  const list = getFiltered();
  const root = document.getElementById("siteList");
  if (!list.length) {
    root.innerHTML = '<div style="padding:20px;color:var(--muted);font-size:13px;">没有匹配的站点</div>';
    return;
  }
  root.innerHTML = list.map((it) => {
    const gLbl = it.grade === "C" ? "C 废弃" : it.grade;
    const gBadge = '<span class="grade-pill grade-' + it.grade + '">' + gLbl + '</span>';
    const rTag = it.rescued ? ' · 修复' : '';
    return '<button class="site-row ' + (it.id === selectedId ? "active" : "") + '" data-id="' + esc(it.id) + '">' +
      '<span class="dots">' + it.dots.map(c => '<span style="background:' + esc(c) + '"></span>').join("") + '</span>' +
      '<span class="row-meta"><div class="row-name">' + esc(it.name) + gBadge + '</div>' +
      '<div class="row-sub">' + esc(it.displayFont) + ' · ' + esc(it.polarity) + ' · ' + it.coverKB + '/' + it.fullpageKB + 'KB' + rTag + '</div></span>' +
      '<span class="row-right">' + it.score + '分</span></button>';
  }).join("");
  root.querySelectorAll(".site-row").forEach(btn => {
    btn.onclick = () => {
      selectedId = btn.dataset.id;
      renderList();
      renderDetail();
      document.getElementById("mainPane").scrollTop = 0;
    };
  });
}

function openLightbox(title, url, isFull) {
  const lb = document.getElementById("lightbox");
  const st = document.getElementById("lbStage");
  document.getElementById("lbTitle").textContent = title;
  st.className = "lb-stage" + (isFull ? " scroll" : "");
  st.innerHTML = '<img class="' + (isFull ? "" : "cover") + '" src="' + esc(url) + '" alt="' + esc(title) + '" />';
  lb.classList.add("open");
}

function renderDetail() {
  const list = getFiltered();
  const idx = list.findIndex(i => i.id === selectedId);
  const it = list[idx >= 0 ? idx : 0];
  const root = document.getElementById("detailRoot");
  if (!it) { root.innerHTML = ""; return; }
  selectedId = it.id;

  const facetChips = [
    ...(it.facets.domain || []),
    ...(it.facets.style || []),
    ...(it.facets.layout || []),
    ...(it.facets.mood || []),
    ...it.tags,
  ].filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 10);

  const renderSwatch = (sw) =>
    '<button class="sw-btn" data-copy="' + esc(sw.value) + '" data-label="' + esc(sw.key + " " + sw.value) + '">' +
      '<div class="sw-box" style="background:' + esc(sw.value) + '"></div>' +
      '<div class="sw-name">' + esc(sw.key) + '</div>' +
      '<div class="sw-hex">' + esc(sw.value) + '</div>' +
    '</button>';

  const prevIt = idx > 0 ? list[idx - 1] : null;
  const nextIt = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;

  const gradeBadgeHtml = it.grade === "C"
    ? '<span class="badge danger">C级 · 已废弃 · 导入时跳过</span>'
    : it.grade === "B"
      ? '<span class="badge warn">B级 · 仅保留首屏封面</span>'
      : '<span class="badge ok">A级 · 完整通过</span>';
  const rescueBadgeHtml = it.rescued
    ? '<span class="badge rescue">已抢救修复 (' + (it.rescuedCover ? '封面' : '') + (it.rescuedCover && it.rescuedFullpage ? '+' : '') + (it.rescuedFullpage ? '长图' : '') + ')</span>'
    : '';
  const coverTag = it.discarded
    ? '已废弃 · 导入时跳过 (' + it.coverKB + ' KB)'
    : '首屏封面 16:9 · ' + it.coverKB + ' KB（点击放大）';
  const fullTag = it.discarded
    ? '已废弃 · 导入时跳过'
    : !it.useFullpage
      ? '长图已剔除 · 导入仅用封面（' + it.fullpageKB + ' KB）'
      : '完整全站长图 · ' + it.fullpageKB + ' KB · ' + it.scrollHeight + 'px（可滚轮浏览）';

  root.innerHTML =
    '<section class="hero-bar">' +
      '<div>' +
        '<div class="hero-title">' +
          '<h1>' + esc(it.name) + '</h1>' +
          '<span class="badge ' + (it.polarity === "dark" ? "dark" : "") + '">' + esc(it.polarity) + '</span>' +
          '<span class="badge ok">v4.0 · ' + it.score + '/100</span>' +
          gradeBadgeHtml +
          rescueBadgeHtml +
        '</div>' +
        (it.triageReason && it.grade !== "A" ? '<p style="margin:6px 0 0;font-size:12.5px;font-weight:600;color:' + (it.grade === "C" ? '#b91c1c' : '#b45309') + '">质检结论：' + esc(it.triageReason) + '</p>' : '') +
        '<p class="hero-desc">' + esc(it.description) + '</p>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">' +
          facetChips.map(t => '<span class="badge">' + esc(t) + '</span>').join("") +
        '</div>' +
      '</div>' +
      '<div class="actions">' +
        (prevIt ? '<button class="btn" id="btnPrev">← 上一站</button>' : '') +
        (nextIt ? '<button class="btn" id="btnNext">下一站 →</button>' : '') +
        (it.liveUrl ? '<a class="btn" href="' + esc(it.liveUrl) + '" target="_blank" rel="noreferrer">打开原站 ↗</a>' : '') +
        '<button class="btn primary" id="btnCopyMd">复制 DESIGN.md</button>' +
      '</div>' +
    '</section>' +

    '<section class="screens">' +
      '<div class="screen-card">' +
        '<button class="cover-btn" id="btnZoomCover"><img src="' + esc(it.coverUrl) + '" alt="' + esc(it.name) + ' cover" /></button>' +
        '<span class="float-tag">' + coverTag + '</span>' +
      '</div>' +
      '<div class="screen-card">' +
        '<div class="full-scroll"><img src="' + esc(it.fullpageUrl) + '" alt="' + esc(it.name) + ' full page" /></div>' +
        '<span class="float-tag">' + fullTag + '</span>' +
        '<button class="float-zoom" id="btnZoomFull">全屏看长图</button>' +
      '</div>' +
    '</section>' +

    '<section class="card">' +
      '<h2><span>Colors & Surfaces</span><span style="font-size:12px;font-weight:400;color:var(--muted)">点击色块复制 Hex · ' + (it.themeSwatches.length + it.accentSwatches.length) + ' 色值</span></h2>' +
      '<div class="swatch-grid">' + it.themeSwatches.map(renderSwatch).join("") + it.accentSwatches.map(renderSwatch).join("") + '</div>' +
    '</section>' +

    '<section class="two-col">' +
      '<div class="card">' +
        '<h2>Typography Specimen</h2>' +
        it.typography.map(t =>
          '<div class="typo-row">' +
            '<div class="typo-meta">' +
              '<div style="font-size:12px;font-weight:600;font-family:monospace">' + esc(t.tier) + '</div>' +
              '<div style="font-size:11px;color:var(--muted)">' + esc(t.fontFamily.split(",")[0]) + ' · w' + esc(t.fontWeight) + ' · ' + esc(t.fontSize) + '/' + esc(t.lineHeight) + '</div>' +
            '</div>' +
            '<div class="typo-sample" style="font-size:' + Math.min(28, parseInt(t.fontSize, 10) || 14) + 'px;font-weight:' + esc(t.fontWeight) + '">' + esc(it.name) + ' 设计规范</div>' +
          '</div>'
        ).join("") +
      '</div>' +
      '<div class="card">' +
        '<h2>Materials, Radius & Spacing</h2>' +
        '<div class="kv-grid">' +
          it.materials.slice(0, 6).map(m => '<div class="kv-box"><div class="kv-k">' + esc(m.key) + '</div><div class="kv-v">' + esc(m.value) + '</div></div>').join("") +
          '<div class="kv-box"><div class="kv-k">rounded</div><div class="kv-v">' + esc(it.rounded.map(r => r.key + ":" + r.value).join(" · ")) + '</div></div>' +
          '<div class="kv-box"><div class="kv-k">spacing & cost</div><div class="kv-v">' + esc(it.spacing.slice(0, 3).map(s => s.key + ":" + s.value).join(" · ")) + '<br/>' + it.attempts + '轮 · ' + it.elapsedSec + 's · ' + it.totalTokens + ' tokens</div></div>' +
        '</div>' +
      '</div>' +
    '</section>' +

    '<section class="two-col">' +
      '<div class="card">' +
        '<h2>Full-Site Section Anatomy（' + it.sectionCadence.length + ' 段）</h2>' +
        '<ul class="bullet-list">' + it.sectionCadence.map(s => '<li>' + esc(s.replace(/\\*\\*/g, "")) + '</li>').join("") + '</ul>' +
      '</div>' +
      '<div class="card">' +
        '<h2>Micro-Craft Fingerprints & Prompt DNA</h2>' +
        '<ul class="bullet-list" style="margin-bottom:12px">' + it.microCraft.map(s => '<li>' + esc(s.replace(/\\*\\*/g, "")) + '</li>').join("") + '</ul>' +
        (it.imagePromptDna ? '<div class="prompt-box">' + esc(it.imagePromptDna) + '</div>' : '') +
      '</div>' +
    '</section>' +

    '<section class="card">' +
      '<h2><span>完整 DESIGN.md（v4.0）</span><button class="btn" id="btnCopyMdBottom">复制全文</button></h2>' +
      '<pre class="raw-md">' + esc(it.markdown) + '</pre>' +
    '</section>';

  root.querySelectorAll(".sw-btn").forEach(b => b.onclick = () => copyText(b.dataset.copy, b.dataset.label));
  document.getElementById("btnCopyMd").onclick = () => copyText(it.markdown, it.name + " DESIGN.md");
  document.getElementById("btnCopyMdBottom").onclick = () => copyText(it.markdown, it.name + " DESIGN.md");
  document.getElementById("btnZoomCover").onclick = () => openLightbox(it.name + " · 首屏封面（16:9）", it.coverUrl, false);
  document.getElementById("btnZoomFull").onclick = () => openLightbox(it.name + " · 完整全站长图", it.fullpageUrl, true);
  if (prevIt) document.getElementById("btnPrev").onclick = () => { selectedId = prevIt.id; renderList(); renderDetail(); document.getElementById("mainPane").scrollTop = 0; };
  if (nextIt) document.getElementById("btnNext").onclick = () => { selectedId = nextIt.id; renderList(); renderDetail(); document.getElementById("mainPane").scrollTop = 0; };
}

function renderAll() {
  renderFilters();
  renderList();
  renderDetail();
}

document.getElementById("searchInput").oninput = (e) => {
  query = e.target.value;
  const list = getFiltered();
  if (list.length && !list.some(i => i.id === selectedId)) selectedId = list[0].id;
  renderList();
  renderDetail();
};

document.getElementById("lbClose").onclick = () => document.getElementById("lightbox").classList.remove("open");
document.getElementById("lightbox").onclick = (e) => {
  if (e.target.id === "lightbox" || e.target.id === "lbStage") document.getElementById("lightbox").classList.remove("open");
};

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { document.getElementById("lightbox").classList.remove("open"); return; }
  if (document.activeElement?.tagName === "INPUT") return;
  if (e.key === "ArrowDown" || e.key === "j") {
    e.preventDefault();
    const list = getFiltered();
    const i = list.findIndex(x => x.id === selectedId);
    if (i >= 0 && i < list.length - 1) { selectedId = list[i + 1].id; renderList(); renderDetail(); document.getElementById("mainPane").scrollTop = 0; document.querySelector(".site-row.active")?.scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "ArrowUp" || e.key === "k") {
    e.preventDefault();
    const list = getFiltered();
    const i = list.findIndex(x => x.id === selectedId);
    if (i > 0) { selectedId = list[i - 1].id; renderList(); renderDetail(); document.getElementById("mainPane").scrollTop = 0; document.querySelector(".site-row.active")?.scrollIntoView({ block: "nearest" }); }
  }
});

renderAll();
</script>
</body>
</html>
`;

  const OUT_ALL = join(DS_ROOT, "batch-v4-stage3", "review-all.html");
  writeFileSync(OUT_HTML, html, "utf8");
  writeFileSync(OUT_ALL, html, "utf8");
  console.log(`Generated ${OUT_HTML} & ${OUT_ALL} (${Math.round(html.length / 1024)} KB, ${items.length} sites)`);
}

main();
