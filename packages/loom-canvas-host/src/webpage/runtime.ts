import { isZhLocale, pickLocaleText } from "../locale-utils";

export function isWebPageFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").trim().toLowerCase();
  if (!/\.html?$/i.test(normalized)) return false;
  if (normalized.startsWith("outputs/presentations/")) return false;
  const leaf = normalized.split("/").at(-1) ?? "";
  if (leaf.startsWith("canvas-ppt-")) return false;
  if (leaf.endsWith(".deck.html") || leaf.endsWith(".slides.html")) return false;
  return true;
}

export function webPageDisplayName(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  const cleaned = leaf.replace(/^\d{10,14}[-_]+/, "");
  const stem = cleaned.replace(/\.html?$/i, "").trim();
  if (!stem || /^(?:canvas-)?(?:basic-page|webpage|page)-[a-z0-9_-]+$/i.test(stem)) {
    return pickLocaleText(locale, "未命名网页", "Untitled Webpage");
  }
  return stem;
}

export const LOOM_WEB_SAVED_EVENT = "loom:webpage-saved";

export interface LoomWebSavedDetail {
  agentId: string;
  path: string;
  savedAt: number;
  mtimeMs?: number;
  /** Defaults to `true`. Set `false` for in-canvas DOM edits that already mutated the live iframe. */
  reloadIframe?: boolean;
}

export function dispatchWebPageSaved(detail: LoomWebSavedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<LoomWebSavedDetail>(LOOM_WEB_SAVED_EVENT, { detail }));
}

const HERO_ARTWORK_DATA_URL =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 720">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#F5F5F7"/>
        <stop offset="50%" stop-color="#EFEAF7"/>
        <stop offset="100%" stop-color="#F9ECE4"/>
      </linearGradient>
      <radialGradient id="orb1" cx="0.3" cy="0.35" r="0.55">
        <stop offset="0%" stop-color="#C7BEDB" stop-opacity="0.9"/>
        <stop offset="100%" stop-color="#C7BEDB" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="orb2" cx="0.72" cy="0.65" r="0.5">
        <stop offset="0%" stop-color="#F0B699" stop-opacity="0.85"/>
        <stop offset="100%" stop-color="#F0B699" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="1200" height="720" fill="url(#bg)"/>
    <rect width="1200" height="720" fill="url(#orb1)"/>
    <rect width="1200" height="720" fill="url(#orb2)"/>
    <rect x="110" y="96" width="980" height="528" rx="36" fill="#FFFFFF" fill-opacity="0.72" stroke="#E6E7EB" stroke-width="2"/>
    <circle cx="380" cy="360" r="150" fill="#141518" fill-opacity="0.92"/>
    <circle cx="430" cy="320" r="92" fill="#C7BEDB" fill-opacity="0.55"/>
    <rect x="610" y="210" width="360" height="44" rx="22" fill="#141518"/>
    <rect x="610" y="282" width="290" height="20" rx="10" fill="#8E929B" fill-opacity="0.45"/>
    <rect x="610" y="320" width="330" height="20" rx="10" fill="#8E929B" fill-opacity="0.3"/>
    <rect x="610" y="388" width="160" height="48" rx="24" fill="#F4F2F7" stroke="#C7BEDB" stroke-width="2"/>
    <rect x="788" y="388" width="140" height="48" rx="24" fill="#FFFFFF" stroke="#E6E7EB" stroke-width="2"/>
  </svg>`);

const GALLERY_IMG_1 =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560">
    <defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ECE6DF"/><stop offset="100%" stop-color="#D7C8B8"/></linearGradient></defs>
    <rect width="800" height="560" fill="url(#g1)"/>
    <rect x="88" y="64" width="280" height="432" rx="24" fill="#FFFFFF" fill-opacity="0.55"/>
    <rect x="412" y="120" width="300" height="376" rx="28" fill="#141518" fill-opacity="0.88"/>
    <circle cx="562" cy="272" r="78" fill="#F0B699" fill-opacity="0.85"/>
  </svg>`);

const GALLERY_IMG_2 =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560">
    <defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F4F2F7"/><stop offset="100%" stop-color="#DFD7EE"/></linearGradient></defs>
    <rect width="800" height="560" fill="url(#g2)"/>
    <circle cx="400" cy="280" r="170" fill="#FFFFFF" fill-opacity="0.72" stroke="#C7BEDB" stroke-width="3"/>
    <circle cx="445" cy="245" r="108" fill="#C7BEDB" fill-opacity="0.65"/>
    <circle cx="350" cy="315" r="64" fill="#141518" fill-opacity="0.86"/>
  </svg>`);

const GALLERY_IMG_3 =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560">
    <defs><linearGradient id="g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#EBF0F4"/><stop offset="100%" stop-color="#CFD8E3"/></linearGradient></defs>
    <rect width="800" height="560" fill="url(#g3)"/>
    <rect x="76" y="88" width="648" height="384" rx="28" fill="#FFFFFF" fill-opacity="0.82"/>
    <rect x="116" y="136" width="220" height="288" rx="18" fill="#F5F5F7" stroke="#E6E7EB" stroke-width="2"/>
    <rect x="364" y="136" width="320" height="132" rx="18" fill="#141518"/>
    <rect x="364" y="292" width="320" height="132" rx="18" fill="#F4F2F7" stroke="#C7BEDB" stroke-width="2"/>
  </svg>`);

export const DEFAULT_NEW_WEBPAGE_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>未命名网页</title>
  <script src="/windcraft/editor/vendor/tailwindcss.js"></script>
</head>
<body class="bg-[#F5F5F7] text-[#141518] antialiased">
  <header class="mx-auto flex max-w-5xl items-center justify-between border-b border-[#E6E7EB]/60 px-8 py-5">
    <div class="flex items-center gap-2.5">
      <div class="flex h-7 w-7 items-center justify-center rounded-xl bg-[#141518] text-xs font-semibold text-white">L</div>
      <span class="text-sm font-semibold tracking-tight text-[#141518]">Open DesignBot</span>
    </div>
    <nav class="flex items-center gap-6 text-xs font-medium text-[#5B5E66]">
      <a href="#showcase" class="hover:text-[#141518]">灵感图集</a>
      <a href="#features" class="hover:text-[#141518]">能力特性</a>
      <button type="button" id="cta-try" class="rounded-full bg-[#141518] px-4 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#26282E]">立即体验</button>
    </nav>
  </header>

  <main class="mx-auto max-w-5xl px-8 py-12 space-y-10">
    <!-- Hero 区块（带主视觉大图） -->
    <section id="hero" class="rounded-3xl border border-[#E6E7EB]/80 bg-white p-10 shadow-[0_14px_36px_rgba(20,21,24,0.06)]">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
        <div class="md:col-span-6 space-y-4">
          <span class="inline-flex items-center rounded-full bg-[#F4F2F7] px-3 py-1 text-xs font-medium text-[#141518]">画布直编 · 所见即改</span>
          <h1 class="text-4xl font-semibold tracking-tight text-[#141518] leading-tight">让想法从画布直接生长为真实网页</h1>
          <p class="text-sm leading-relaxed text-[#5B5E66]">点击任意文字可直接改字或调样式，点击任意图片可本地上传、从画布挑图替换、AI 重生或拖出到画布；切换顶部「交互」模式即可体验下方真实筛选交互。</p>
          <div class="pt-2 flex items-center gap-3">
            <button type="button" id="hero-primary-btn" class="rounded-full bg-[#141518] px-5 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#26282E]">开始创作</button>
            <button type="button" id="hero-secondary-btn" class="rounded-full border border-[#E6E7EB] bg-white px-5 py-2.5 text-xs font-medium text-[#141518] transition hover:bg-[#F5F5F7]">查看层级</button>
          </div>
        </div>
        <div class="md:col-span-6">
          <img
            src="${HERO_ARTWORK_DATA_URL}"
            alt="Open DesignBot 主视觉概念图"
            class="w-full aspect-[5/3] rounded-2xl object-cover border border-[#E6E7EB]/70 shadow-sm"
          />
        </div>
      </div>
    </section>

    <!-- 灵感精选图集（带真实交互 Tab + 3 张可替换配图） -->
    <section id="showcase" class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 class="text-xl font-semibold tracking-tight text-[#141518]">灵感精选图集</h2>
          <p class="mt-1 text-xs text-[#5B5E66]">选中下方任意图片测试「上传替换 / 画布选图 / AI 重生 / 拖出到画布」</p>
        </div>
        <div id="filter-tabs" class="inline-flex items-center gap-1 rounded-full bg-white p-1 border border-[#E6E7EB]/80">
          <button type="button" data-filter="all" class="filter-tab rounded-full bg-[#141518] px-3.5 py-1 text-xs font-medium text-white">全部</button>
          <button type="button" data-filter="space" class="filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]">空间光影</button>
          <button type="button" data-filter="material" class="filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]">材质形态</button>
          <button type="button" data-filter="ui" class="filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]">产品界面</button>
        </div>
      </div>

      <div id="gallery-grid" class="grid grid-cols-1 md:grid-cols-3 gap-5">
        <article data-category="space" class="gallery-card overflow-hidden rounded-2xl border border-[#E6E7EB]/80 bg-white shadow-sm">
          <img src="${GALLERY_IMG_1}" alt="Atelier Nord 建筑光影" class="w-full aspect-[4/3] object-cover" />
          <div class="p-4 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-[#141518]">Atelier Nord · 建筑官网</h3>
              <p class="mt-0.5 text-xs text-[#8E929B]">空间光影 · 留白排印</p>
            </div>
            <span class="rounded-full bg-[#F5F5F7] px-2.5 py-1 text-[11px] font-medium text-[#5B5E66]">空间</span>
          </div>
        </article>

        <article data-category="material" class="gallery-card overflow-hidden rounded-2xl border border-[#E6E7EB]/80 bg-white shadow-sm">
          <img src="${GALLERY_IMG_2}" alt="Iridescent Glass 玻璃质感" class="w-full aspect-[4/3] object-cover" />
          <div class="p-4 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-[#141518]">Iridescent Glass · 玻璃质感</h3>
              <p class="mt-0.5 text-xs text-[#8E929B]">柔薰光晕 · 3D 透明材质</p>
            </div>
            <span class="rounded-full bg-[#F4F2F7] px-2.5 py-1 text-[11px] font-medium text-[#141518]">材质</span>
          </div>
        </article>

        <article data-category="ui" class="gallery-card overflow-hidden rounded-2xl border border-[#E6E7EB]/80 bg-white shadow-sm">
          <img src="${GALLERY_IMG_3}" alt="Daily Studio AI 工作台" class="w-full aspect-[4/3] object-cover" />
          <div class="p-4 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-[#141518]">Daily Studio · AI 工作台</h3>
              <p class="mt-0.5 text-xs text-[#8E929B]">极简画布 · 悬浮玻璃面板</p>
            </div>
            <span class="rounded-full bg-[#F5F5F7] px-2.5 py-1 text-[11px] font-medium text-[#5B5E66]">界面</span>
          </div>
        </article>
      </div>
    </section>

    <!-- 特性三卡 -->
    <section id="features" class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div class="rounded-2xl border border-[#E6E7EB]/80 bg-white p-6">
        <div class="text-xs font-medium text-[#8E929B]">01</div>
        <h3 class="mt-2 text-base font-semibold text-[#141518]">所见即所得</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-[#5B5E66]">直接点击元素调字号、行高、内边距、圆角与配色，实时写回干净 HTML。</p>
      </div>
      <div class="rounded-2xl border border-[#E6E7EB]/80 bg-white p-6">
        <div class="text-xs font-medium text-[#8E929B]">02</div>
        <h3 class="mt-2 text-base font-semibold text-[#141518]">三端视口切换</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-[#5B5E66]">顶栏一键切换电脑 1440 / 平板 768 / 手机 390，长页面自然铺开预览。</p>
      </div>
      <div class="rounded-2xl border border-[#E6E7EB]/80 bg-white p-6">
        <div class="text-xs font-medium text-[#8E929B]">03</div>
        <h3 class="mt-2 text-base font-semibold text-[#141518]">选中发 AI 精改</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-[#5B5E66]">点选局部模块点「AI 改这段」，直接把块标签塞入下方输入框精准迭代。</p>
      </div>
    </section>
  </main>

  <script>
    (function () {
      var tabs = document.querySelectorAll('.filter-tab');
      var cards = document.querySelectorAll('.gallery-card');
      tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
          var filter = tab.getAttribute('data-filter');
          tabs.forEach(function (t) {
            t.className = 'filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]';
          });
          tab.className = 'filter-tab rounded-full bg-[#141518] px-3.5 py-1 text-xs font-medium text-white';
          cards.forEach(function (card) {
            var cat = card.getAttribute('data-category');
            card.style.display = (filter === 'all' || cat === filter) ? '' : 'none';
          });
        });
      });
    })();
  </script>
</body>
</html>
`;

export const DEFAULT_NEW_WEBPAGE_HTML_EN = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Untitled Webpage</title>
  <script src="/windcraft/editor/vendor/tailwindcss.js"></script>
</head>
<body class="bg-[#F5F5F7] text-[#141518] antialiased">
  <header class="mx-auto flex max-w-5xl items-center justify-between border-b border-[#E6E7EB]/60 px-8 py-5">
    <div class="flex items-center gap-2.5">
      <div class="flex h-7 w-7 items-center justify-center rounded-xl bg-[#141518] text-xs font-semibold text-white">L</div>
      <span class="text-sm font-semibold tracking-tight text-[#141518]">Open DesignBot</span>
    </div>
    <nav class="flex items-center gap-6 text-xs font-medium text-[#5B5E66]">
      <a href="#showcase" class="hover:text-[#141518]">Gallery</a>
      <a href="#features" class="hover:text-[#141518]">Features</a>
      <button type="button" id="cta-try" class="rounded-full bg-[#141518] px-4 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#26282E]">Try Now</button>
    </nav>
  </header>

  <main class="mx-auto max-w-5xl px-8 py-12 space-y-10">
    <!-- Hero section -->
    <section id="hero" class="rounded-3xl border border-[#E6E7EB]/80 bg-white p-10 shadow-[0_14px_36px_rgba(20,21,24,0.06)]">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
        <div class="md:col-span-6 space-y-4">
          <span class="inline-flex items-center rounded-full bg-[#F4F2F7] px-3 py-1 text-xs font-medium text-[#141518]">Canvas Editing · Live Preview</span>
          <h1 class="text-4xl font-semibold tracking-tight text-[#141518] leading-tight">Grow canvas ideas straight into real webpages</h1>
          <p class="text-sm leading-relaxed text-[#5B5E66]">Click any text to edit copy or style directly, click any image to upload, swap from canvas, regenerate with AI, or drag out; switch to "Interact" mode above to test live filtering below.</p>
          <div class="pt-2 flex items-center gap-3">
            <button type="button" id="hero-primary-btn" class="rounded-full bg-[#141518] px-5 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#26282E]">Start Creating</button>
            <button type="button" id="hero-secondary-btn" class="rounded-full border border-[#E6E7EB] bg-white px-5 py-2.5 text-xs font-medium text-[#141518] transition hover:bg-[#F5F5F7]">View Layers</button>
          </div>
        </div>
        <div class="md:col-span-6">
          <img
            src="${HERO_ARTWORK_DATA_URL}"
            alt="Open DesignBot Hero Concept Visual"
            class="w-full aspect-[5/3] rounded-2xl object-cover border border-[#E6E7EB]/70 shadow-sm"
          />
        </div>
      </div>
    </section>

    <!-- Curated gallery -->
    <section id="showcase" class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 class="text-xl font-semibold tracking-tight text-[#141518]">Curated Gallery</h2>
          <p class="mt-1 text-xs text-[#5B5E66]">Select any image below to test upload, canvas picker, AI regeneration, or drag-to-canvas</p>
        </div>
        <div id="filter-tabs" class="inline-flex items-center gap-1 rounded-full bg-white p-1 border border-[#E6E7EB]/80">
          <button type="button" data-filter="all" class="filter-tab rounded-full bg-[#141518] px-3.5 py-1 text-xs font-medium text-white">All</button>
          <button type="button" data-filter="space" class="filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]">Space & Light</button>
          <button type="button" data-filter="material" class="filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]">Materials</button>
          <button type="button" data-filter="ui" class="filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]">Product UI</button>
        </div>
      </div>

      <div id="gallery-grid" class="grid grid-cols-1 md:grid-cols-3 gap-5">
        <article data-category="space" class="gallery-card overflow-hidden rounded-2xl border border-[#E6E7EB]/80 bg-white shadow-sm">
          <img src="${GALLERY_IMG_1}" alt="Atelier Nord Architecture Lighting" class="w-full aspect-[4/3] object-cover" />
          <div class="p-4 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-[#141518]">Atelier Nord · Architecture</h3>
              <p class="mt-0.5 text-xs text-[#8E929B]">Spatial Light · Editorial Grid</p>
            </div>
            <span class="rounded-full bg-[#F5F5F7] px-2.5 py-1 text-[11px] font-medium text-[#5B5E66]">Space</span>
          </div>
        </article>

        <article data-category="material" class="gallery-card overflow-hidden rounded-2xl border border-[#E6E7EB]/80 bg-white shadow-sm">
          <img src="${GALLERY_IMG_2}" alt="Iridescent Glass Material" class="w-full aspect-[4/3] object-cover" />
          <div class="p-4 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-[#141518]">Iridescent Glass · Material</h3>
              <p class="mt-0.5 text-xs text-[#8E929B]">Soft Glow · 3D Translucency</p>
            </div>
            <span class="rounded-full bg-[#F4F2F7] px-2.5 py-1 text-[11px] font-medium text-[#141518]">Material</span>
          </div>
        </article>

        <article data-category="ui" class="gallery-card overflow-hidden rounded-2xl border border-[#E6E7EB]/80 bg-white shadow-sm">
          <img src="${GALLERY_IMG_3}" alt="Daily Studio AI Workspace" class="w-full aspect-[4/3] object-cover" />
          <div class="p-4 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold text-[#141518]">Daily Studio · AI Workspace</h3>
              <p class="mt-0.5 text-xs text-[#8E929B]">Minimal Canvas · Floating Glass</p>
            </div>
            <span class="rounded-full bg-[#F5F5F7] px-2.5 py-1 text-[11px] font-medium text-[#5B5E66]">UI</span>
          </div>
        </article>
      </div>
    </section>

    <!-- Feature cards -->
    <section id="features" class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div class="rounded-2xl border border-[#E6E7EB]/80 bg-white p-6">
        <div class="text-xs font-medium text-[#8E929B]">01</div>
        <h3 class="mt-2 text-base font-semibold text-[#141518]">True WYSIWYG</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-[#5B5E66]">Click any element to tune typography, spacing, radius, and color—written cleanly back to HTML.</p>
      </div>
      <div class="rounded-2xl border border-[#E6E7EB]/80 bg-white p-6">
        <div class="text-xs font-medium text-[#8E929B]">02</div>
        <h3 class="mt-2 text-base font-semibold text-[#141518]">Responsive Viewports</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-[#5B5E66]">Switch between Desktop 1440, Tablet 768, and Mobile 390 from the top bar with full-page scroll preview.</p>
      </div>
      <div class="rounded-2xl border border-[#E6E7EB]/80 bg-white p-6">
        <div class="text-xs font-medium text-[#8E929B]">03</div>
        <h3 class="mt-2 text-base font-semibold text-[#141518]">Targeted AI Edits</h3>
        <p class="mt-1.5 text-xs leading-relaxed text-[#5B5E66]">Select any section and click "Edit with AI" to send a scoped tag straight to the composer below.</p>
      </div>
    </section>
  </main>

  <script>
    (function () {
      var tabs = document.querySelectorAll('.filter-tab');
      var cards = document.querySelectorAll('.gallery-card');
      tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
          var filter = tab.getAttribute('data-filter');
          tabs.forEach(function (t) {
            t.className = 'filter-tab rounded-full px-3.5 py-1 text-xs font-medium text-[#5B5E66] hover:text-[#141518]';
          });
          tab.className = 'filter-tab rounded-full bg-[#141518] px-3.5 py-1 text-xs font-medium text-white';
          cards.forEach(function (card) {
            var cat = card.getAttribute('data-category');
            card.style.display = (filter === 'all' || cat === filter) ? '' : 'none';
          });
        });
      });
    })();
  </script>
</body>
</html>
`;

export function getDefaultNewWebpageHtml(locale?: string | null): string {
  return isZhLocale(locale) ? DEFAULT_NEW_WEBPAGE_HTML : DEFAULT_NEW_WEBPAGE_HTML_EN;
}
