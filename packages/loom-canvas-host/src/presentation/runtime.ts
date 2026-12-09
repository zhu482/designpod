import { isZhLocale, pickLocaleText } from "../locale-utils";

export function isPresentationFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").trim().toLowerCase();
  if (!/\.html?$/i.test(normalized)) return false;
  if (normalized.startsWith("outputs/presentations/")) return true;
  const leaf = normalized.split("/").at(-1) ?? "";
  return leaf.startsWith("canvas-ppt-") || leaf.endsWith(".deck.html") || leaf.endsWith(".slides.html");
}

export function presentationDisplayName(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  const cleaned = leaf.replace(/^\d{10,14}[-_]+/, "");
  const stem = cleaned.replace(/\.(deck|slides|ppt)\.html?$/i, "").replace(/\.html?$/i, "").trim();
  if (!stem || /^(?:canvas-)?(?:ppt|basic-page)-[a-z0-9_-]+$/i.test(stem) || stem === "未命名演示") {
    return pickLocaleText(locale, "演示文稿", "Presentation");
  }
  return stem;
}

export const LOOM_PRESENTATION_SAVED_EVENT = "loom:presentation-saved";

export interface LoomPresentationSavedDetail {
  agentId: string;
  path: string;
  savedAt: number;
  mtimeMs?: number;
  reloadIframe?: boolean;
}

export function dispatchPresentationSaved(detail: LoomPresentationSavedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<LoomPresentationSavedDetail>(LOOM_PRESENTATION_SAVED_EVENT, { detail }));
}

export const DEFAULT_BLANK_SLIDE_BODY = `<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background-color:#ffffff;color:#0f172a;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:600;letter-spacing:0.1em;color:#94a3b8;">
    <span>LOOM STUDIO</span>
    <span>16 : 9</span>
  </div>
  <div style="max-width:860px;">
    <h2 style="margin:0;font-size:52px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:#0f172a;">在这里输入本页主标题</h2>
    <p style="margin:18px 0 0;font-size:21px;line-height:1.6;color:#64748b;">双击文字即可直接改稿，右侧面板支持字体、配色、间距与对齐精细调节。</p>
  </div>
  <div style="display:flex;align-items:center;gap:10px;font-size:14px;color:#64748b;">
    <span style="width:7px;height:7px;border-radius:999px;background-color:#111827;"></span>
    <span>点选任意模块可发送给左侧 AI 定向精修</span>
  </div>
</div>`;

export const DEFAULT_BLANK_SLIDE_BODY_EN = `<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background-color:#ffffff;color:#0f172a;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:600;letter-spacing:0.1em;color:#94a3b8;">
    <span>LOOM STUDIO</span>
    <span>16 : 9</span>
  </div>
  <div style="max-width:860px;">
    <h2 style="margin:0;font-size:52px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:#0f172a;">Enter slide headline here</h2>
    <p style="margin:18px 0 0;font-size:21px;line-height:1.6;color:#64748b;">Double-click any text to edit directly. Use the right panel for typography, colors, spacing, and alignment.</p>
  </div>
  <div style="display:flex;align-items:center;gap:10px;font-size:14px;color:#64748b;">
    <span style="width:7px;height:7px;border-radius:999px;background-color:#111827;"></span>
    <span>Select any block to send to AI on the left for targeted refinement</span>
  </div>
</div>`;

export function getDefaultBlankSlideBody(locale?: string | null): string {
  return isZhLocale(locale) ? DEFAULT_BLANK_SLIDE_BODY : DEFAULT_BLANK_SLIDE_BODY_EN;
}

export const DEFAULT_NEW_PRESENTATION_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>未命名演示文稿</title>
  <style data-loom-deck-runtime="1">
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #141414;
      font-family: Inter, "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .loom-deck-stage {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .loom-slide {
      display: none;
      width: 1280px;
      height: 720px;
      flex: none;
      overflow: hidden;
      background: #ffffff;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.36);
      transform-origin: center center;
    }
    .loom-slide.is-active {
      display: block;
    }
    .loom-deck-controls {
      position: fixed;
      right: 20px;
      bottom: 18px;
      z-index: 40;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 9999px;
      background: rgba(24, 24, 27, 0.78);
      color: #ffffff;
      font-size: 12px;
      backdrop-filter: blur(10px);
    }
    .loom-deck-controls button {
      border: 0;
      background: transparent;
      color: #ffffff;
      cursor: pointer;
      padding: 4px 10px;
      border-radius: 9999px;
      font: inherit;
    }
    .loom-deck-controls button:hover {
      background: rgba(255, 255, 255, 0.14);
    }
  </style>
</head>
<body>
  <main class="loom-deck-stage">
    <section class="loom-slide is-active" data-loom-slide="1" data-slide-id="slide-1" data-slide-title="封面页">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background-color:#ffffff;color:#0f172a;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span data-slide-accent="1" style="display:inline-flex;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:600;letter-spacing:0.06em;background-color:#111827;color:#ffffff;">PRESENTATION</span>
          <span data-slide-muted="1" style="font-size:13px;font-weight:500;color:#64748b;">01 / 03</span>
        </div>
        <div style="max-width:920px;">
          <h1 data-slide-fg="1" style="margin:0;font-size:60px;font-weight:700;line-height:1.14;letter-spacing:-0.025em;color:#0f172a;">让想法从画布生长为专业演示文稿</h1>
          <p data-slide-muted="1" style="margin:22px 0 0;font-size:22px;line-height:1.6;max-width:760px;color:#64748b;">点击左侧页面切换并排序，直接在画布里双击改字、插入图形与区块，或选中模块发给 AI 定向精修。</p>
        </div>
        <div data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e8f0;padding-top:20px;font-size:14px;color:#64748b;">
          <span>16 : 9 宽屏演示文稿</span>
          <span>按方向键或空格快速翻页</span>
        </div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-2" data-slide-title="核心亮点">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background-color:#ffffff;color:#0f172a;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div>
          <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:#111827;">01 · 核心能力</div>
          <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.18;letter-spacing:-0.02em;color:#0f172a;">所见即所得，同时保留 AI 原生上限</h2>
        </div>
        <div style="display:flex;gap:24px;">
          <div data-slide-card="1" style="flex:1;padding:30px 26px;border-radius:16px;border:1px solid #e2e8f0;background-color:#f8fafc;">
            <div data-slide-muted="1" style="font-size:13px;font-weight:600;color:#64748b;">01</div>
            <h3 data-slide-fg="1" style="margin:14px 0 8px;font-size:21px;font-weight:600;color:#0f172a;">16:9 锁定比例舞台</h3>
            <p data-slide-muted="1" style="margin:0;font-size:15px;line-height:1.65;color:#64748b;">无论左右侧栏如何收放，画布始终保持 1280×720 等比清晰排版。</p>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 26px;border-radius:16px;border:1px solid #e2e8f0;background-color:#f8fafc;">
            <div data-slide-muted="1" style="font-size:13px;font-weight:600;color:#64748b;">02</div>
            <h3 data-slide-fg="1" style="margin:14px 0 8px;font-size:21px;font-weight:600;color:#0f172a;">版式与元素自由编排</h3>
            <p data-slide-muted="1" style="margin:0;font-size:15px;line-height:1.65;color:#64748b;">支持多种专业版式起稿、拖拽调顺序，自由插入图形文字与区块。</p>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 26px;border-radius:16px;border:1px solid #e2e8f0;background-color:#f8fafc;">
            <div data-slide-muted="1" style="font-size:13px;font-weight:600;color:#64748b;">03</div>
            <h3 data-slide-fg="1" style="margin:14px 0 8px;font-size:21px;font-weight:600;color:#0f172a;">PDF / PPTX 随时交付</h3>
            <p data-slide-muted="1" style="margin:0;font-size:15px;line-height:1.65;color:#64748b;">自带演讲者视图，并支持导出高清 PDF 与可编辑 PPTX 文件。</p>
          </div>
        </div>
        <div data-slide-muted="1" style="font-size:13px;color:#64748b;">Open DesignBot · 第 2 页</div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-3" data-slide-title="准备开讲">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background-color:#ffffff;color:#0f172a;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <span data-slide-accent="1" style="display:inline-flex;padding:7px 16px;border-radius:999px;font-size:12px;font-weight:600;background-color:#111827;color:#ffffff;">准备好了</span>
        <h2 data-slide-fg="1" style="margin:24px 0 0;max-width:820px;font-size:50px;font-weight:700;line-height:1.18;letter-spacing:-0.02em;color:#0f172a;">点击右上角「演示」，即刻开讲</h2>
        <p data-slide-muted="1" style="margin:16px 0 0;max-width:600px;font-size:18px;line-height:1.6;color:#64748b;">支持方向键与空格翻页、演讲者视图提词，所有修改实时同步回画布。</p>
      </div>
    </section>
  </main>

  <nav class="loom-deck-controls" aria-label="演示文稿控制">
    <button type="button" data-deck-prev aria-label="上一页">上一页</button>
    <span data-deck-counter>1 / 3</span>
    <button type="button" data-deck-next aria-label="下一页">下一页</button>
  </nav>

  <script data-loom-deck-runtime="1">
    (function () {
      var slides = Array.prototype.slice.call(document.querySelectorAll(".loom-slide"));
      if (!slides.length) return;
      var index = Math.max(0, slides.findIndex(function (s) { return s.classList.contains("is-active"); }));
      var counter = document.querySelector("[data-deck-counter]");
      function fitSlides() {
        var vw = window.innerWidth || 1280;
        var vh = window.innerHeight || 720;
        var scale = Math.min(vw / 1280, vh / 720);
        slides.forEach(function (s) { s.style.transform = "scale(" + scale + ")"; });
      }
      function show(next) {
        index = Math.max(0, Math.min(slides.length - 1, next));
        slides.forEach(function (s, i) { s.classList.toggle("is-active", i === index); });
        if (counter) counter.textContent = (index + 1) + " / " + slides.length;
      }
      var prevBtn = document.querySelector("[data-deck-prev]");
      var nextBtn = document.querySelector("[data-deck-next]");
      if (prevBtn) prevBtn.addEventListener("click", function () { show(index - 1); });
      if (nextBtn) nextBtn.addEventListener("click", function () { show(index + 1); });
      window.addEventListener("keydown", function (e) {
        if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") show(index + 1);
        else if (e.key === "ArrowLeft" || e.key === "PageUp") show(index - 1);
      });
      window.addEventListener("resize", fitSlides);
      fitSlides();
      show(index);
    })();
  </script>
</body>
</html>
`;

export const DEFAULT_NEW_PRESENTATION_HTML_EN = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Untitled Presentation</title>
  <style data-loom-deck-runtime="1">
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #141414;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .loom-deck-stage {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .loom-slide {
      display: none;
      width: 1280px;
      height: 720px;
      flex: none;
      overflow: hidden;
      background: #ffffff;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.36);
      transform-origin: center center;
    }
    .loom-slide.is-active {
      display: block;
    }
    .loom-deck-controls {
      position: fixed;
      right: 20px;
      bottom: 18px;
      z-index: 40;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 9999px;
      background: rgba(24, 24, 27, 0.78);
      color: #ffffff;
      font-size: 12px;
      backdrop-filter: blur(10px);
    }
    .loom-deck-controls button {
      border: 0;
      background: transparent;
      color: #ffffff;
      cursor: pointer;
      padding: 4px 10px;
      border-radius: 9999px;
      font: inherit;
    }
    .loom-deck-controls button:hover {
      background: rgba(255, 255, 255, 0.14);
    }
  </style>
</head>
<body>
  <main class="loom-deck-stage">
    <section class="loom-slide is-active" data-loom-slide="1" data-slide-id="slide-1" data-slide-title="Cover">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background-color:#ffffff;color:#0f172a;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span data-slide-accent="1" style="display:inline-flex;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:600;letter-spacing:0.06em;background-color:#111827;color:#ffffff;">PRESENTATION</span>
          <span data-slide-muted="1" style="font-size:13px;font-weight:500;color:#64748b;">01 / 03</span>
        </div>
        <div style="max-width:920px;">
          <h1 data-slide-fg="1" style="margin:0;font-size:60px;font-weight:700;line-height:1.14;letter-spacing:-0.025em;color:#0f172a;">Turn canvas ideas into polished presentations</h1>
          <p data-slide-muted="1" style="margin:22px 0 0;font-size:22px;line-height:1.6;max-width:760px;color:#64748b;">Switch and reorder slides on the left, double-click directly on the canvas to edit text, insert shapes and blocks, or send selections to AI for targeted refinement.</p>
        </div>
        <div data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e8f0;padding-top:20px;font-size:14px;color:#64748b;">
          <span>16 : 9 Widescreen Deck</span>
          <span>Use arrow keys or Space to navigate</span>
        </div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-2" data-slide-title="Key Highlights">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background-color:#ffffff;color:#0f172a;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div>
          <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:#111827;">01 · CORE CAPABILITIES</div>
          <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.18;letter-spacing:-0.02em;color:#0f172a;">WYSIWYG control with AI-native speed</h2>
        </div>
        <div style="display:flex;gap:24px;">
          <div data-slide-card="1" style="flex:1;padding:30px 26px;border-radius:16px;border:1px solid #e2e8f0;background-color:#f8fafc;">
            <div data-slide-muted="1" style="font-size:13px;font-weight:600;color:#64748b;">01</div>
            <h3 data-slide-fg="1" style="margin:14px 0 8px;font-size:21px;font-weight:600;color:#0f172a;">16:9 Fixed-Ratio Stage</h3>
            <p data-slide-muted="1" style="margin:0;font-size:15px;line-height:1.65;color:#64748b;">No matter how sidebars resize, the canvas preserves crisp 1280×720 proportional layout.</p>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 26px;border-radius:16px;border:1px solid #e2e8f0;background-color:#f8fafc;">
            <div data-slide-muted="1" style="font-size:13px;font-weight:600;color:#64748b;">02</div>
            <h3 data-slide-fg="1" style="margin:14px 0 8px;font-size:21px;font-weight:600;color:#0f172a;">Flexible Layouts & Blocks</h3>
            <p data-slide-muted="1" style="margin:0;font-size:15px;line-height:1.65;color:#64748b;">Start from curated slide layouts, reorder slides by dragging, and freely place shapes, text, and cards.</p>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 26px;border-radius:16px;border:1px solid #e2e8f0;background-color:#f8fafc;">
            <div data-slide-muted="1" style="font-size:13px;font-weight:600;color:#64748b;">03</div>
            <h3 data-slide-fg="1" style="margin:14px 0 8px;font-size:21px;font-weight:600;color:#0f172a;">Export PDF / PPTX Anytime</h3>
            <p data-slide-muted="1" style="margin:0;font-size:15px;line-height:1.65;color:#64748b;">Includes presenter view with speaker notes and exports to high-res PDF or editable PPTX.</p>
          </div>
        </div>
        <div data-slide-muted="1" style="font-size:13px;color:#64748b;">Open DesignBot · Slide 2</div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-3" data-slide-title="Ready to Present">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:64px 72px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background-color:#ffffff;color:#0f172a;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <span data-slide-accent="1" style="display:inline-flex;padding:7px 16px;border-radius:999px;font-size:12px;font-weight:600;background-color:#111827;color:#ffffff;">READY</span>
        <h2 data-slide-fg="1" style="margin:24px 0 0;max-width:820px;font-size:50px;font-weight:700;line-height:1.18;letter-spacing:-0.02em;color:#0f172a;">Click "Present" above to start</h2>
        <p data-slide-muted="1" style="margin:16px 0 0;max-width:600px;font-size:18px;line-height:1.6;color:#64748b;">Navigate with arrow keys or Space, follow speaker notes in presenter view, and sync all edits back to the canvas.</p>
      </div>
    </section>
  </main>

  <nav class="loom-deck-controls" aria-label="Presentation controls">
    <button type="button" data-deck-prev aria-label="Previous slide">Prev</button>
    <span data-deck-counter>1 / 3</span>
    <button type="button" data-deck-next aria-label="Next slide">Next</button>
  </nav>

  <script data-loom-deck-runtime="1">
    (function () {
      var slides = Array.prototype.slice.call(document.querySelectorAll(".loom-slide"));
      if (!slides.length) return;
      var index = Math.max(0, slides.findIndex(function (s) { return s.classList.contains("is-active"); }));
      var counter = document.querySelector("[data-deck-counter]");
      function fitSlides() {
        var vw = window.innerWidth || 1280;
        var vh = window.innerHeight || 720;
        var scale = Math.min(vw / 1280, vh / 720);
        slides.forEach(function (s) { s.style.transform = "scale(" + scale + ")"; });
      }
      function show(next) {
        index = Math.max(0, Math.min(slides.length - 1, next));
        slides.forEach(function (s, i) { s.classList.toggle("is-active", i === index); });
        if (counter) counter.textContent = (index + 1) + " / " + slides.length;
      }
      var prevBtn = document.querySelector("[data-deck-prev]");
      var nextBtn = document.querySelector("[data-deck-next]");
      if (prevBtn) prevBtn.addEventListener("click", function () { show(index - 1); });
      if (nextBtn) nextBtn.addEventListener("click", function () { show(index + 1); });
      window.addEventListener("keydown", function (e) {
        if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") show(index + 1);
        else if (e.key === "ArrowLeft" || e.key === "PageUp") show(index - 1);
      });
      window.addEventListener("resize", fitSlides);
      fitSlides();
      show(index);
    })();
  </script>
</body>
</html>
`;

export function getDefaultNewPresentationHtml(locale?: string | null): string {
  return isZhLocale(locale) ? DEFAULT_NEW_PRESENTATION_HTML : DEFAULT_NEW_PRESENTATION_HTML_EN;
}
