# DesignPod 统一资产标签规范 v1（Unified Asset Taxonomy）

> **唯一真源（Single Source of Truth）**：`packages/loom-contracts/src/asset-taxonomy.ts`（导出路径 `@designpod/canvas-contracts/asset-taxonomy`）。
> 本文档用于人工查阅与新资产接入约束；**一切代码枚举、VLM 打标提示词、CDN 发布校验闸门与检索引擎必须直接引用代码模块，严禁另抄一份私有词表。**

---

## 一、核心原则

1. **以「设计规范」为母标准**：沿用 `design-system-filters.ts` 与 `design-system.ts` 已有的核心分面，现有 885 套 `DESIGN.md` 通过 `projectDesignSystemToWebTaxonomy()` 零大模型成本确定性对齐。
2. **双层结构**：
   - **通用美学底座（所有资产库共用）**：打通跨库检索，让 AI 用同一套视觉语言同时穿透网页、设计规范、品牌 VI、视觉画廊与个人资产库。
   - **各库高颗粒度专属维度（5~6 把手术刀）**：把单次检索从数百条精确收敛到 5~10 条高匹配参考。
3. **检索防搜空策略**：只对 1~2 个底线字段做硬过滤（如终端形态、不可直嵌参考图），其余细维度走**多维命中阶梯加权精排**（`countMatchedTaxonomyAxes`），既保证 Top 结果极准，又永不返回空结果。

---

## 二、全库通用美学底座（`UnifiedAssetTaxonomyBase`）

| 字段 | 类型 / 标准枚举 ID | 说明 |
| :--- | :--- | :--- |
| `taxonomyVersion` | 固定 `1` | 规范版本号，增量脚本据此判断是否已达标 |
| `tone` | `light`（浅色） / `dark`（深色） | 页面/画面的底色明暗极性 |
| `colorHue` | `neutral` / `blue` / `purple` / `green` / `red` / `orange` / `yellow` | 主色系（7 桶，与设计规范现有色彩筛子 1:1 对齐） |
| `domain` | `ai` / `dev-tech` / `saas` / `fintech` / `creative` / `consumer` / `health` / `media` | 行业与业务场景（多选 1~2 项） |
| `style` | `minimal` / `editorial` / `precision` / `organic` / `dark-glow` / `swiss-grid` / `glass-3d` / `vibrant` | 美学流派（多选 1~3 项） |
| `density` | `airy`（高留白） / `comfortable`（均衡） / `compact`（紧凑） | 空间留白密度 |
| `aestheticScore` | 可选整数 `1..9`（由 `dp-inspiration-curation` 写入） | `8~9` 尖货（检索高加权）、`7` 精选可用、`≤5` 淘汰不进主库 |
| `mood` | 2~3 个简洁中文氛围词 | 如 `克制`、`冷静`、`松弛`、`先锋` |
| `visualKeywords` / `visualKeywordsEn` | 4~8 个中英视觉细词 | 兜住长尾细分审美特征，禁止空洞站点套话 |
| `visualSummary` / `visualSummaryEn` | 1 句看图实话（20~60 字） | 描述真实配色、首屏骨架、主角内容与材质质感 |

---

## 三、各资产库专属高颗粒度维度

### 1. 网页灵感 & 设计规范（`WebAssetTaxonomy`，6 维）
- `surfaceScope`（终端范围）：`desktop-full`（桌面整站） / `section-module`（局部模块） / `mobile-ui`（移动端界面）
- `pageType`（页面角色）：`homepage` / `landing` / `pricing` / `portfolio` / `docs-blog` / `workspace` / `ecommerce` / `auth-onboarding` / `brand-about`
- `heroMedium`（首屏视觉主角）：`typography-led` / `product-ui` / `photography` / `3d-abstract` / `illustration` / `data-viz` / `video-interactive`
- `layout`（结构布局）：`centered` / `bento` / `split` / `fullbleed` / `single-col` / `workspace` / `masonry`
- `surfaceCraft`（表面与边框工艺）：`flat-open` / `hairline-grid` / `soft-shadow` / `frosted-glass` / `paper-grain` / `glow-gradient` / `brutalist-border`
- `fontStyle`（字体气质）：`sans` / `geometric` / `serif` / `mono`
- `uiPatterns`（特征组件，多选 1~4）：`oversized-type` / `floating-nav` / `interactive-demo` / `pricing-table` / `terminal-frame` / `sidebar-nav` / `timeline` / `card-gallery` / `split-scroll` / `marquee`
- `motionTier`（可选，0~3 档）：动效强弱

### 2. 品牌 VI 灵感（`BrandAssetTaxonomy`，5 维）
- `carrier`（落地载体）：`logo-mark` / `wordmark-type` / `vi-system` / `packaging` / `og-social` / `poster-print` / `brand-film` / `spatial-merch`
- `visualCraft`（视觉手法）：`wordmark-only` / `geometric-mark` / `illustration-mascot` / `editorial-photo` / `3d-material` / `grid-typography` / `retro-badge`
- `campaignRole`（传播场景）：`product-launch` / `rebrand` / `social-card` / `event-key-visual` / `evergreen-brand`
- `brandTier`（品牌定位层级）：`luxury-editorial` / `tech-pioneer` / `approachable-consumer` / `indie-culture` / `enterprise-b2b`
- `brandTexture`（质感工艺）：`matte-paper` / `metallic-chrome` / `neon-vivid` / `film-photo` / `flat-minimal` / `organic-craft`

### 2.5 图表与架构图灵感（`DatavizAssetTaxonomy`，5 维 + 自动画幅）
- `vizCategory`（大类分流）：`chart`（数据图表） / `diagram`（架构与流程图）
- `chartType`（细粒度图表/逻辑图型，20 枚举）：
  - 图表 12 类：`line-area` / `bar-column` / `donut-pie` / `kpi-card` / `progress-meter` / `sankey-funnel` / `heatmap-matrix` / `scatter-bubble` / `radar-polar` / `data-table` / `geo-map` / `multi-chart-infographic`
  - 逻辑图 8 类：`node-workflow` / `isometric-arch` / `system-arch` / `linear-flow` / `cycle-loop` / `tree-hierarchy` / `timeline-roadmap` / `matrix-quadrant`
- `dataIntent`（表达意图）：`trend` / `comparison` / `composition` / `flow-conversion` / `distribution` / `kpi-summary` / `system-structure` / `process-logic`
- `surfaceCraft`（表面工艺）：`hairline-grid` / `card-widget` / `editorial-print` / `isometric-3d` / `flat-vector` / `glow-accent`
- `carrierFit`（适配载体）：`ppt-slide` / `ui-widget` / `article-report` / `landing-diagram`
- `orientation`（画幅，像素自动计算）：`landscape` / `square` / `portrait`
- 注：含完整导航栏与侧边栏的整屏 SaaS 仪表盘归入 `web-inspiration`（`仪表盘工作台`，复用 `WebAssetTaxonomy`），不混入本频道。

### 3. 视觉画廊（`GalleryAssetTaxonomy`，5 维 — 仅用于新入库/重绘原创图）
- `subjectType`：`product-still` / `portrait` / `lifestyle-scene` / `architecture-space` / `nature-landscape` / `abstract-texture` / `3d-icon-element` / `graphic-poster`
- `renderMedium`：`studio-photo` / `film-photo` / `3d-render` / `flat-vector` / `textured-illustration` / `oriental-ink` / `experimental`
- `composition`：`centered-subject` / `left-subject-right-space` / `right-subject-left-space` / `macro-closeup` / `wide-scene` / `flatlay-topdown` / `seamless-texture`
- `lighting`：`soft-natural` / `clean-studio` / `dramatic-contrast` / `neon-rim` / `translucent-glass`
- `webFit`：`hero-backdrop` / `card-visual` / `clean-cutout` / `ambient-texture` / `inspiration-only-with-text`

### 4. 个人资产库（`PersonalAssetTaxonomy`，5 维 — 上传时自动分析产出）
- `assetRole`：`brand-logo` / `real-product` / `ui-screenshot` / `people-team` / `scene-atmosphere` / `style-reference-only` / `brand-document`
- `slotFit`：`nav-logo` / `hero-visual` / `feature-card` / `background-texture` / `avatar-proof` / `not-for-embed`
- `orientation`：`landscape` / `square` / `portrait`（由像素宽高比自动计算）
- `composition`：`centered-subject` / `text-safe-space` / `transparent-or-clean-bg` / `full-bleed-scene`
- `cleanliness`：`clean-no-text` / `minimal-brand-text` / `heavy-text-or-watermark`
- `subjectEntity`：具体实体名称

---

## 四、全链路自动生效流程

> **重要约束**：离线补标一律直接使用 Antigravity 内置多模态工作流额度（`run_workflow` + `flash`），**不调用火山方舟或本机 `GEMINI_*` 外部 API 变量**。

1. **先筛选打分，再对过线精品增量精标（合体闭环）**：
   ```bash
   # 0) 先按 dp-inspiration-curation 跑去重 + 联系表 1~9 分审美筛选，产出 scores.json

   # 1) 仅拉取 >= 7 分且未打标精品的本地图片与最新规范字典（直接省 60%~70% 算力）
   npx tsx scripts/enrich-inspiration-taxonomy.ts --kind web --prepare-batch --out-dir /tmp/dp-tax-web --curation-scores /tmp/scores.json --min-score 7

   # 2) 由 Antigravity 内置 Flash 多模态工作流并发看图，输出 results.json

   # 3) 严格归一化 + 自动写入 aestheticScore + 枚举校验 + 原子回写目录
   npx tsx scripts/enrich-inspiration-taxonomy.ts --kind web --apply-batch /tmp/dp-tax-web/results.json --curation-scores /tmp/scores.json

   # 仅体检校验覆盖率与合法性（零模型调用）
   npx tsx scripts/enrich-inspiration-taxonomy.ts --kind web --validate-only
   ```
2. **推云端热更新（仅推清单，免重传原图、免发新版客户端）**：
   ```bash
   node scripts/sync-brand-inspiration.mjs --manifest-only --sync-cloud --strict-taxonomy
   node scripts/sync-web-inspiration-cloud.mjs --manifest-only --strict-taxonomy
   node scripts/sync-dataviz-inspiration-cloud.mjs --strict-taxonomy
   ```
   > 同步脚本内置规范校验：若存在非标准枚举会直接拦截报错；补标过渡期可不加 `--strict-taxonomy`，脚本仍会校验所有已带 `taxonomy` 的条目并输出覆盖率报告。
3. **个人资产无感生效**：用户在产品内上传图片时，`LoomPersonalAssetAnalysisService` 动态读取 `buildTaxonomyPromptSpec("personal")` 并自动写入 `asset.taxonomy`，召回引擎立即把 `assetRole / slotFit / orientation / cleanliness` 纳入打分并输出给 AI。
