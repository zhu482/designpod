import { isZhLocale, pickLocaleText } from "../locale-utils";

export function isPresentationFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").trim().toLowerCase();
  if (!/\.html?$/i.test(normalized)) return false;
  if (normalized.startsWith("outputs/presentations/")) return true;
  const leaf = normalized.split("/").at(-1) ?? "";
  return (
    leaf.startsWith("canvas-ppt-") || leaf.endsWith(".deck.html") || leaf.endsWith(".slides.html")
  );
}

export function presentationDisplayName(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  const cleaned = leaf.replace(/^\d{10,14}[-_]+/, "");
  const stem = cleaned
    .replace(/\.(deck|slides|ppt)\.html?$/i, "")
    .replace(/\.html?$/i, "")
    .trim();
  if (
    !stem ||
    /^(?:canvas-)?(?:ppt|basic-page)-[a-z0-9_-]+$/i.test(stem) ||
    stem === "未命名演示"
  ) {
    return pickLocaleText(locale, "演示文稿", "Presentation");
  }
  return stem;
}

export const DESIGNPOD_PRESENTATION_SAVED_EVENT = "loom:presentation-saved";

export interface LoomPresentationSavedDetail {
  agentId: string;
  path: string;
  savedAt: number;
  mtimeMs?: number;
  reloadIframe?: boolean;
}

export function dispatchPresentationSaved(detail: LoomPresentationSavedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<LoomPresentationSavedDetail>(DESIGNPOD_PRESENTATION_SAVED_EVENT, { detail }),
  );
}

export const DEFAULT_BLANK_SLIDE_BODY = `<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#fafaf8;color:#141518;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:600;letter-spacing:0.1em;color:#525866;">
    <span style="display:inline-flex;align-items:center;gap:12px;"><span data-slide-accent="1" style="display:inline-block;width:24px;height:2px;background-color:#141518;"></span>DESIGNPOD STUDIO</span>
    <span>16 : 9</span>
  </div>
  <div style="max-width:860px;">
    <h2 data-slide-fg="1" style="margin:0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:#141518;">本页核心观点标题</h2>
    <p data-slide-muted="1" style="margin:20px 0 0;font-size:22px;line-height:1.55;color:#525866;">双击文字直接改稿，或在右侧微调排版与配色；选中区块可交由 AI 精修。</p>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e4e9;padding-top:16px;font-size:14px;color:#525866;">
    <span>DesignPod · 空白页</span>
    <span>1280 × 720</span>
  </div>
</div>`;

export const DEFAULT_BLANK_SLIDE_BODY_EN = `<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#fafaf8;color:#141518;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:600;letter-spacing:0.1em;color:#525866;">
    <span style="display:inline-flex;align-items:center;gap:12px;"><span data-slide-accent="1" style="display:inline-block;width:24px;height:2px;background-color:#141518;"></span>DESIGNPOD STUDIO</span>
    <span>16 : 9</span>
  </div>
  <div style="max-width:860px;">
    <h2 data-slide-fg="1" style="margin:0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:#141518;">State the core takeaway here</h2>
    <p data-slide-muted="1" style="margin:20px 0 0;font-size:22px;line-height:1.55;color:#525866;">Double-click text to edit directly, or select any block to refine with AI.</p>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e4e9;padding-top:16px;font-size:14px;color:#525866;">
    <span>DesignPod · Blank Slide</span>
    <span>1280 × 720</span>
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
      background: #fafaf8;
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
      background: rgba(20, 21, 24, 0.78);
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
    <section class="loom-slide is-active" data-loom-slide="1" data-slide-id="slide-1" data-slide-title="封面页" data-slide-role="cover" data-slide-archetype="mono-statement" data-slide-rhythm="anchor" data-speaker-notes="开场简要说明这份演示的主题、对象以及接下来将展示的三个核心能力。">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#fafaf8;color:#141518;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <div style="display:inline-flex;align-items:center;gap:14px;">
            <span data-slide-accent="1" style="display:inline-block;width:32px;height:3px;background-color:#1d4ed8;"></span>
            <span data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:#1d4ed8;">DESIGNPOD DECK</span>
          </div>
          <span data-slide-muted="1" style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:#525866;">01 / 03</span>
        </div>
        <div style="max-width:940px;">
          <h1 data-slide-fg="1" style="margin:0;font-size:60px;font-weight:700;line-height:1.12;letter-spacing:-0.025em;color:#141518;">让想法从画布生长为专业演示文稿</h1>
          <p data-slide-muted="1" style="margin:24px 0 0;font-size:22px;line-height:1.55;max-width:740px;color:#525866;">点击左侧页面切换并排序，画布内双击改字，或选中区块交由 AI 定向精修。</p>
        </div>
        <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e4e9;padding-top:16px;font-size:14px;color:#525866;">
          <span>16 : 9 · 1280 × 720</span>
          <span>方向键 / 空格翻页</span>
        </div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-2" data-slide-title="核心亮点" data-slide-role="argument" data-slide-archetype="compare-columns" data-slide-rhythm="dense" data-speaker-notes="重点介绍三项优势：锁定 16:9 舞台、版式与 AI 协同编排、PDF 与可编辑 PPTX 无损交付。">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#fafaf8;color:#141518;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div>
          <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:#1d4ed8;">01 · 核心能力</div>
          <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:#141518;">所见即所得，同时保留 AI 原生上限</h2>
        </div>
        <div style="display:flex;gap:32px;flex:1;align-items:stretch;margin:36px 0 28px;">
          <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid #1d4ed8;background-color:#f1f2f4;display:flex;flex-direction:column;justify-content:space-between;">
            <div>
              <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:#1d4ed8;">01</div>
              <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:#141518;">16:9 锁定比例舞台</h3>
              <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:#525866;">无论侧栏如何收放，画布始终保持 1280×720 等比排版，演示导出一致。</p>
            </div>
            <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:#525866;">安全边距 · 零裁剪</div>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid #141518;background-color:#f1f2f4;display:flex;flex-direction:column;justify-content:space-between;">
            <div>
              <div data-slide-muted="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:#525866;">02</div>
              <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:#141518;">版式与 AI 自由协同</h3>
              <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:#525866;">内置多种专业版式起稿、拖拽调序，也能选中局部交由 AI 精准改写。</p>
            </div>
            <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:#525866;">结构清晰 · 局部可控</div>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid #141518;background-color:#f1f2f4;display:flex;flex-direction:column;justify-content:space-between;">
            <div>
              <div data-slide-muted="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:#525866;">03</div>
              <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:#141518;">PDF / PPTX 随时交付</h3>
              <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:#525866;">自带演讲者提词视图，一键导出高清 PDF 存档或可编辑原生 PPTX。</p>
            </div>
            <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:#525866;">即插即讲 · 完整备注</div>
          </div>
        </div>
        <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e4e9;padding-top:16px;font-size:14px;color:#525866;">
          <span>DesignPod</span>
          <span style="font-variant-numeric:tabular-nums;">02 / 03</span>
        </div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-3" data-slide-title="准备开讲" data-slide-role="closing" data-slide-archetype="closing-action" data-slide-rhythm="anchor" data-speaker-notes="收尾提醒观众当前已准备好进入正式演示，可按方向键翻页或在演讲者视图查看备注。">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#141518;color:#fafaf8;font-family:Inter,'PingFang SC',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <div style="display:inline-flex;align-items:center;gap:14px;">
            <span style="display:inline-block;width:32px;height:3px;background-color:#60a5fa;"></span>
            <span style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:#60a5fa;">READY TO PRESENT</span>
          </div>
          <span style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:#a1a7b3;">03 / 03</span>
        </div>
        <div style="max-width:860px;">
          <h2 style="margin:0;font-size:60px;font-weight:700;line-height:1.14;letter-spacing:-0.025em;color:#fafaf8;">点击右上角「演示」，即刻开讲</h2>
          <p style="margin:24px 0 0;max-width:680px;font-size:22px;line-height:1.58;color:#a1a7b3;">支持方向键翻页与演讲者视图提词，每次微调都会实时同步回画布。</p>
        </div>
        <div data-slide-footer="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid rgba(255,255,255,0.16);padding-top:16px;font-size:14px;color:#a1a7b3;">
          <span>DesignPod</span>
          <span>Esc 退出演示</span>
        </div>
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
      background: #fafaf8;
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
      background: rgba(20, 21, 24, 0.78);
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
    <section class="loom-slide is-active" data-loom-slide="1" data-slide-id="slide-1" data-slide-title="Cover" data-slide-role="cover" data-slide-archetype="mono-statement" data-slide-rhythm="anchor" data-speaker-notes="Open by framing the deck objective, audience, and the three core workflow capabilities covered next.">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#fafaf8;color:#141518;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <div style="display:inline-flex;align-items:center;gap:14px;">
            <span data-slide-accent="1" style="display:inline-block;width:32px;height:3px;background-color:#1d4ed8;"></span>
            <span data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:#1d4ed8;">DESIGNPOD DECK</span>
          </div>
          <span data-slide-muted="1" style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:#525866;">01 / 03</span>
        </div>
        <div style="max-width:920px;">
          <h1 data-slide-fg="1" style="margin:0;font-size:60px;font-weight:700;line-height:1.12;letter-spacing:-0.025em;color:#141518;">Turn canvas ideas into crisp decks</h1>
          <p data-slide-muted="1" style="margin:24px 0 0;font-size:22px;line-height:1.55;max-width:740px;color:#525866;">Edit copy directly on canvas, or send any block to AI for surgical polish.</p>
        </div>
        <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e4e9;padding-top:16px;font-size:14px;color:#525866;">
          <span>16 : 9 · 1280 × 720</span>
          <span>Arrow keys / Space</span>
        </div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-2" data-slide-title="Key Highlights" data-slide-role="argument" data-slide-archetype="compare-columns" data-slide-rhythm="dense" data-speaker-notes="Walk through the fixed 16:9 canvas, layout plus AI co-editing, and native PDF and PPTX export.">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#fafaf8;color:#141518;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div>
          <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:#1d4ed8;">01 · CORE CAPABILITIES</div>
          <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:#141518;">WYSIWYG control with AI speed</h2>
        </div>
        <div style="display:flex;gap:32px;flex:1;align-items:stretch;margin:36px 0 28px;">
          <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid #1d4ed8;background-color:#f1f2f4;display:flex;flex-direction:column;justify-content:space-between;">
            <div>
              <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:#1d4ed8;">01</div>
              <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:#141518;">Locked 16:9 Stage</h3>
              <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:#525866;">Crisp 1280×720 layout stays identical from draft to live delivery.</p>
            </div>
            <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:#525866;">Zero clipping</div>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid #141518;background-color:#f1f2f4;display:flex;flex-direction:column;justify-content:space-between;">
            <div>
              <div data-slide-muted="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:#525866;">02</div>
              <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:#141518;">Layouts &amp; AI Co-Edit</h3>
              <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:#525866;">Start from clean layouts and send any selected block to AI for edits.</p>
            </div>
            <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:#525866;">Direct control</div>
          </div>
          <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid #141518;background-color:#f1f2f4;display:flex;flex-direction:column;justify-content:space-between;">
            <div>
              <div data-slide-muted="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:#525866;">03</div>
              <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:#141518;">PDF &amp; PPTX Ready</h3>
              <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:#525866;">Present with speaker notes or export editable PPTX and sharp PDF.</p>
            </div>
            <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:#525866;">Export ready</div>
          </div>
        </div>
        <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e2e4e9;padding-top:16px;font-size:14px;color:#525866;">
          <span>DesignPod</span>
          <span style="font-variant-numeric:tabular-nums;">02 / 03</span>
        </div>
      </div>
    </section>

    <section class="loom-slide" data-loom-slide="1" data-slide-id="slide-3" data-slide-title="Ready to Present" data-slide-role="closing" data-slide-archetype="closing-action" data-slide-rhythm="anchor" data-speaker-notes="Close by inviting the audience to start presenting right away or jump into Q&A.">
      <div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background-color:#141518;color:#fafaf8;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <div style="display:inline-flex;align-items:center;gap:14px;">
            <span style="display:inline-block;width:32px;height:3px;background-color:#60a5fa;"></span>
            <span style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:#60a5fa;">READY TO PRESENT</span>
          </div>
          <span style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:#a1a7b3;">03 / 03</span>
        </div>
        <div style="max-width:860px;">
          <h2 style="margin:0;font-size:60px;font-weight:700;line-height:1.14;letter-spacing:-0.025em;color:#fafaf8;">Click "Present" to begin</h2>
          <p style="margin:24px 0 0;max-width:660px;font-size:22px;line-height:1.58;color:#a1a7b3;">Navigate with arrow keys, follow speaker notes, and sync edits live.</p>
        </div>
        <div data-slide-footer="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid rgba(255,255,255,0.16);padding-top:16px;font-size:14px;color:#a1a7b3;">
          <span>DesignPod</span>
          <span>Press Esc to exit</span>
        </div>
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
