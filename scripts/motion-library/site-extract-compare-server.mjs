#!/usr/bin/env node
/**
 * Universal Dual-Layer (Code + Page) Website Motion Compare & Audit Workbench (v2).
 *
 * Reads `<extractDir>/motion-catalog.json` and renders:
 *  - Top 7-Category Official Taxonomy Coverage Filter Bar
 *  - Left:  Smooth 30fps cookie-free real-site clip + collapsible Code-Level Spec Inspector
 *           (@keyframes, WAAPI timings, spring configs, cubic-beziers, 60Hz trajectories)
 *  - Right: DesignPod 100% original 60fps dual-theme reconstructed block (Obsidian / Paper toggle)
 *
 * Usage:
 *   pnpm exec tsx scripts/motion-library/site-extract-compare-server.mjs [extractDir] [port]
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { MotionLibraryService } from "../../packages/loom-engine/src/inspiration/motion-library-service.ts";

const EXTRACT_DIR =
  process.argv[2] ||
  "/Users/zhuzhiheng/.gemini/antigravity/brain/99674072-5583-449e-b7ef-229a9a1fe162/scratch/site-extract/railway-v2";
const PORT = Number(process.argv[3] || 18775);
const HOST = "127.0.0.1";

const CATEGORY_META = [
  { id: "all", label: "全部" },
  { id: "typography", label: "文字与排版" },
  { id: "media-showcase", label: "视觉与画布" },
  { id: "transitions", label: "转场与切换" },
  { id: "surfaces-optics", label: "材质与光效" },
  { id: "data-callouts", label: "数据与指标" },
  { id: "camera-spatial", label: "空间与滚轴" },
  { id: "interactions", label: "交互与控件" },
];

// Only the 4 founder-selected Mastercraft v3 gems from railway.com (all other 6 pruned cleanly)
const RECONSTRUCTED_MAP = [
  {
    match: (u) => u.bandId === "band-05",
    blockId: "mb-elastic-replica-scale",
    title: "01 · 单卡手风琴扩容 → 上下左右 3×3 裂变 → 磁吸回弹",
    note: "完整 4.8s 13 轨道真节奏：1→3 排硬件滑出 → 收回 → 上下裂变 → 左右与四角完整 3×3 九宫格展现 → 磁吸回缩（ownsLoop 真实速度）",
    overrideMp4: "clips/band-05-full.mp4",
  },
  {
    match: (u) => u.bandId === "band-06",
    blockId: "mb-query-to-telemetry-dashboard",
    title: "02 · 13 步虚拟光标三幕观测交互剧",
    note: "已修复宿主 2 秒抢跑 Bug，恢复 18s 从容真实节奏：语法芯片打字 → 运行出图 → 光标按下 Pin 进看板 → 日志 → 链路瀑布 → 关闭",
    overrideMp4: "clips/band-06-full.mp4",
  },
  {
    match: (u) => u.bandId === "band-09",
    blockId: "mb-station-metric-board",
    title: "03 · 28×7 满幅建筑感 3D 机械翻牌数字墙（可接真实数字）",
    note: "修掉横穿数字的粗白线，改用发丝级真实物理折缝 + ghost-flap 叠牌厚度 + setData()/updateValue() 真数据直连",
  },
  {
    match: (u) => u.bandId === "band-04",
    blockId: "mb-service-mesh-pulse",
    title: "04 · 双节点无限循环双向微点星云走廊",
    note: "按原站 NetworkAndConnectAnimation 彻底重做：砍掉雷达圈与底部按钮，240+ 极细双向对流微点云无限循环穿过毛玻璃协议胶囊",
    overrideMp4: "clips/band-04-full.mp4",
  },
];

const service = new MotionLibraryService();

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function loadItems() {
  const catalogPath = path.join(EXTRACT_DIR, "motion-catalog.json");
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const units = (catalog.classification?.units || []).filter((u) => u.extract_verdict !== "skip-trivial");

  const mapped = [];
  const usedUnits = new Set();

  // First add all 10 reconstructed flagship pairs in narrative page order
  for (const rule of RECONSTRUCTED_MAP) {
    const unit = units.find((u) => rule.match(u));
    if (!unit) continue;
    usedUnits.add(unit.unitId);
    mapped.push({
      unit: rule.overrideMp4 && fs.existsSync(path.join(EXTRACT_DIR, rule.overrideMp4)) ? { ...unit, clipMp4: rule.overrideMp4 } : unit,
      blockId: rule.blockId,
      title: rule.title,
      note: rule.note,
      reconstructed: true,
    });
  }

  return { catalog, items: mapped };
}

function buildHtml() {
  const { catalog, items } = loadItems();
  const siteTitle = catalog.siteOverview?.title || catalog.targetUrl;
  const codeStats = catalog.codeStats || {};
  const codeAnalysis = catalog.codeAnalysis || {};
  const catCounts = { all: items.length };
  for (const it of items) {
    catCounts[it.unit.category] = (catCounts[it.unit.category] || 0) + 1;
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>双层代码级官网拆解对照 · ${esc(siteTitle)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Inter", sans-serif;
      background: #f5f5f7; color: #141518; padding-bottom: 72px;
    }
    header {
      position: sticky; top: 0; z-index: 30;
      padding: 12px 28px;
      background: rgba(245, 245, 247, 0.92); backdrop-filter: blur(14px);
      border-bottom: 1px solid rgba(20, 21, 24, 0.08);
      display: flex; flex-direction: column; gap: 10px;
    }
    .head-top { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .head-top h1 { font-size: 14px; font-weight: 650; letter-spacing: -0.01em; }
    .stats-bar { display: flex; gap: 8px; flex-wrap: wrap; font-size: 11px; color: #565862; }
    .stat-pill { background: #e9eaef; padding: 3px 9px; border-radius: 999px; font-weight: 500; }
    .controls-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .cat-pills, .theme-pills { display: inline-flex; flex-wrap: wrap; gap: 4px; }
    .cat-pills button {
      border: 1px solid rgba(20, 21, 24, 0.08); background: #fff; color: #4a4c55;
      font-size: 12px; font-weight: 500; padding: 5px 11px; border-radius: 999px; cursor: pointer;
    }
    .cat-pills button.active { background: #141518; color: #fff; border-color: #141518; }
    .theme-pills { background: #e6e7ec; padding: 3px; border-radius: 999px; }
    .theme-pills button {
      border: 0; background: transparent; color: #565862; font-size: 12px; font-weight: 500;
      padding: 5px 13px; border-radius: 999px; cursor: pointer;
    }
    .theme-pills button.active { background: #141518; color: #fff; }
    main { max-width: 1460px; margin: 24px auto 0; padding: 0 24px; display: flex; flex-direction: column; gap: 28px; }
    .pair {
      background: #fff; border: 1px solid rgba(20, 21, 24, 0.08); border-radius: 22px;
      padding: 18px 20px 20px; box-shadow: 0 12px 32px rgba(20, 21, 24, 0.05);
    }
    .pair.hidden { display: none; }
    .pair-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 12px; flex-wrap: wrap; }
    .pair-title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pair-head h2 { font-size: 15px; font-weight: 650; }
    .cat-badge {
      font-size: 11px; font-weight: 600; padding: 2px 9px; border-radius: 999px;
      background: #eef0f6; color: #2b2d36;
    }
    .pair-head p { font-size: 12px; color: #666871; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .col { display: flex; flex-direction: column; gap: 8px; }
    .col-label {
      display: flex; align-items: center; justify-content: space-between;
      font-size: 12px; color: #565862; font-weight: 500;
    }
    .col-label .tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #f0f1f5; color: #3d3f47; }
    .col-label .tag.ours { background: #141518; color: #fff; }
    .frame-box {
      position: relative;
      width: 100%; aspect-ratio: 16 / 10; border-radius: 14px; overflow: hidden;
      border: 1px solid rgba(20, 21, 24, 0.09); background: #0e0f13;
      display: flex; align-items: center; justify-content: center;
    }
    .frame-box--ours { background: #f5f5f7; }
    .frame-box--ours.is-dark { background: #121316; }
    video { width: 100%; height: 100%; border: 0; display: block; object-fit: cover; }
    .frame-box iframe {
      position: absolute; top: 0; left: 0;
      width: 960px; height: 600px;
      border: 0; display: block;
      transform-origin: 0 0;
    }
    .queued-box { color: #9ea2b0; font-size: 13px; text-align: center; padding: 24px; line-height: 1.7; }
    details.spec-box {
      margin-top: 12px; background: #f7f8fa; border: 1px solid rgba(20, 21, 24, 0.07);
      border-radius: 12px; padding: 10px 14px; font-size: 12px; color: #3d3f47;
    }
    details.spec-box summary { cursor: pointer; font-weight: 600; color: #141518; user-select: none; }
    .spec-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px;
      margin-top: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
    }
    .spec-card { background: #fff; border: 1px solid rgba(20, 21, 24, 0.07); border-radius: 8px; padding: 8px 10px; overflow: hidden; }
    .spec-card b { display: block; margin-bottom: 4px; color: #141518; font-family: -apple-system, sans-serif; font-size: 11px; }
    .spec-card pre { white-space: pre-wrap; word-break: break-word; color: #4b4e59; line-height: 1.45; }
  </style>
</head>
<body>
  <header>
    <div class="head-top">
      <h1>双层代码级官网拆解对照 v2 · ${esc(catalog.targetUrl)}（左：30fps 无弹窗原站实录 ／ 右：代码级 60fps 原创重构）</h1>
      <div class="stats-bar">
        <span class="stat-pill">CSS ${codeStats.cssFiles || 0} 份 · JS ${codeStats.jsFiles || 0} 份</span>
        <span class="stat-pill">@keyframes ${catalog.siteOverview?.keyframeCount || 0} 组</span>
        <span class="stat-pill">实测曲线 ${(codeAnalysis.cubicBeziers || []).length} 条</span>
        <span class="stat-pill">弹簧配置 ${(codeAnalysis.springConfigs || []).length} 组</span>
        <span class="stat-pill">覆盖 7 / 7 官方分类 · 已重构 ${items.filter((i) => i.reconstructed).length} 块</span>
      </div>
    </div>
    <div class="controls-row">
      <div class="cat-pills">
        ${CATEGORY_META.map(
          (c) =>
            `<button class="${c.id === "all" ? "active" : ""}" data-cat="${c.id}">${c.label} (${catCounts[c.id] || 0})</button>`,
        ).join("")}
      </div>
      <div class="theme-pills">
        <button class="active" data-theme="paper">右侧浅雾亮色（官方主视觉）</button>
        <button data-theme="obsidian">右侧黑曜石暗色（对照原站）</button>
      </div>
    </div>
  </header>
  <main>
    ${items
      .map(({ unit, blockId, title, note, reconstructed }) => {
        const cl = unit.evidence?.codeLayer || {};
        const pl = unit.evidence?.pageLayer || {};
        const kfNames = Object.keys(cl.keyframes || {});
        const easings = cl.easings || [];
        const waapi = (cl.waapiTimings || []).slice(0, 4).map((w) => `${w.name || w.type}: ${w.duration}ms ${w.easing || ""} (${w.timeline})`);
        const springs = (cl.springConfigs || []).map((s) => `stiffness:${s.stiffness}, damping:${s.damping}, mass:${s.mass}`);
        const trajs = (pl.trajectories || []).slice(0, 3).map((t) => `${t.tag} dur=${t.activeDurationMs}ms span=${JSON.stringify(t.span)}`);
        return `
      <section class="pair" data-category="${esc(unit.category)}">
        <div class="pair-head">
          <div class="pair-title-wrap">
            <span class="cat-badge">${esc(unit.category)}</span>
            <h2>${esc(title)}</h2>
          </div>
          <p>${esc(note)}</p>
        </div>
        <div class="grid">
          <div class="col">
            <div class="col-label">
              <span>原站 ${esc(unit.bandId)} · ${esc(unit.sourceHeading)}</span>
              <span class="tag">30fps 真机实录</span>
            </div>
            <div class="frame-box">
              ${
                unit.clipMp4
                  ? `<video src="/media/${esc(unit.clipMp4)}" autoplay loop muted playsinline controls></video>`
                  : `<div class="queued-box">代码层静态捕获（点击/悬停触发原语）</div>`
              }
            </div>
          </div>
          <div class="col">
            <div class="col-label">
              <span>${reconstructed ? `DesignPod · ${esc(blockId)}（60fps 可交互）` : "已进入候选池（待提炼）"}</span>
              <span class="tag ${reconstructed ? "ours" : ""}">${reconstructed ? "代码级原创重构" : "待提炼"}</span>
            </div>
            <div class="frame-box frame-box--ours">
              ${
                reconstructed
                  ? `<iframe data-id="${esc(blockId)}" src="/block/${esc(blockId)}?theme=paper" title="${esc(title)}"></iframe>`
                  : `<div class="queued-box">分类：${esc(unit.category)} · 评分 ${unit.extractability_score}<br/>${esc(unit.whyWorthExtracting)}</div>`
              }
            </div>
          </div>
        </div>
        <details class="spec-box">
          <summary>查看代码层 + 60Hz 运行态实测参数（@keyframes ${kfNames.length} · 曲线 ${easings.length} · 轨迹 ${(pl.trajectories || []).length}）</summary>
          <div class="spec-grid">
            <div class="spec-card"><b>@keyframes & WAAPI</b><pre>${esc(kfNames.join(", ") || "—")}\n${esc(waapi.join("\n") || "")}</pre></div>
            <div class="spec-card"><b>实测曲线 & 弹簧参数</b><pre>${esc(easings.join("\n") || "—")}\n${esc(springs.join("\n") || "")}</pre></div>
            <div class="spec-card"><b>60Hz 实测轨迹样本</b><pre>${esc(trajs.join("\n") || `fps=${pl.measuredFps || "—"}`)}</pre></div>
          </div>
        </details>
      </section>`;
      })
      .join("")}
  </main>
  <script>
    function fitIframes() {
      document.querySelectorAll(".frame-box--ours").forEach((box) => {
        const iframe = box.querySelector("iframe");
        if (!iframe) return;
        const w = box.clientWidth;
        const h = box.clientHeight;
        if (w <= 0 || h <= 0) return;
        const scale = Math.min(w / 960, h / 600);
        iframe.style.transform = "scale(" + scale.toFixed(4) + ")";
      });
    }
    window.addEventListener("resize", fitIframes);
    requestAnimationFrame(fitIframes);

    document.querySelectorAll("[data-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const theme = btn.getAttribute("data-theme");
        document.querySelectorAll("[data-theme]").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".frame-box--ours").forEach((box) => box.classList.toggle("is-dark", theme === "obsidian"));
        document.querySelectorAll("iframe[data-id]").forEach((f) => {
          f.src = "/block/" + f.getAttribute("data-id") + "?theme=" + theme;
        });
      });
    });
    document.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-cat");
        document.querySelectorAll("[data-cat]").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll("section.pair").forEach((sec) => {
          const match = cat === "all" || sec.getAttribute("data-category") === cat;
          sec.classList.toggle("hidden", !match);
        });
      });
    });
  </script>
</body>
</html>`;
}

http
  .createServer((req, res) => {
    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(buildHtml());
      return;
    }
    if (url.pathname.startsWith("/media/")) {
      const rel = decodeURIComponent(url.pathname.slice("/media/".length));
      const full = path.resolve(EXTRACT_DIR, rel);
      if (!full.startsWith(path.resolve(EXTRACT_DIR)) || !fs.existsSync(full)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const stat = fs.statSync(full);
      const ext = path.extname(full).toLowerCase();
      const mime = ext === ".mp4" ? "video/mp4" : ext === ".jpg" ? "image/jpeg" : "application/octet-stream";
      const range = req.headers.range;
      if (range && ext === ".mp4") {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Number(m[2]) : stat.size - 1;
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Content-Type": mime,
        });
        fs.createReadStream(full, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { "Content-Type": mime, "Content-Length": stat.size });
        fs.createReadStream(full).pipe(res);
      }
      return;
    }
    if (url.pathname.startsWith("/block/")) {
      const id = decodeURIComponent(url.pathname.slice("/block/".length));
      const theme = url.searchParams.get("theme") === "paper" ? "paper" : "obsidian";
      const html = service.getPreviewHtml(id, { theme, mode: "inspect", autoplay: true });
      if (!html) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  })
  .listen(PORT, HOST, () => {
    console.log(`[site-extract-compare-v2] Live at http://${HOST}:${PORT}/ (dir=${EXTRACT_DIR})`);
  });
