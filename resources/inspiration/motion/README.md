# DesignPod Motion Library — 动效积木库入库与检索规范

> **第一性原则：动效是「可换皮、可改触发」的物理动作单元。**
> 视觉风格（极简 / 暗黑 / 杂志 / 瑞士网格）属于 `DESIGN.md` 的皮肤层，使用端（网页 / PPT / 视频 / App）属于触发适配层——**两者均不作为动效库的硬过滤墙**，避免把可改造的高质量动效藏死。

---

## 1. 唯一真相源与 5 个本质不变量标签

每条动效位于 `resources/inspiration/motion/items/<mb-id>/`，包含：
- `template.html`：零外部框架依赖的纯 HTML + CSS + JS 积木（100% 绑定 `DESIGN.md` 语义变量，零硬编码色值，零 `transition: all`，必含 `@media (prefers-reduced-motion: reduce)`；支持时间轴推进的必须暴露 `setProgress(t ∈ [0, 1])`）。
- `meta.json`：结构化检索元数据，核心靠 **5 个换皮也改不掉的本质不变量** + **1 个物理硬门槛** 描述：

| 维度 | 字段 | 标准枚举值 | 决定什么 |
| :--- | :--- | :--- | :--- |
| **① 内容形态** | `content_shape` | `headline-only` / `before-after-pair` / `feature-to-metric-pair` / `multi-item-cards` / `single-hero-media` / `single-kpi-number` / `nav-links-or-icons` / `action-button` / `sortable-list` / `logo-or-gallery-strip` / `metric-series` / `overlay-sheet` | 板块手里装了什么料（AI 最确定的已知条件） |
| **② 叙事动作** | `narrative_jobs` | `prove-contrast` / `reveal-payoff` / `unpack-steps` / `focus-on-detail` / `elevate-number` / `reward-interaction` / `establish-atmosphere` / `organize-items` | 想让观众大脑完成什么理解或交互闭环 |
| **③ 能量档位** | `energy_role` | `signature`（招牌高潮，整页 ≤1） / `choreographed`（主叙事，1~2） / `micro`（克制微动效） | 控制整页/整片的节奏音量，防高潮打架 |
| **④ 物理手感** | `feel` | `crisp`（干脆快门） / `heavy`（沉稳惯性） / `smooth`（顺滑推轨） / `fluid`（温润弹性） / `light`（轻盈呼吸） | 保证一整套作品的运动气质统一 |
| **⑤ 空间占位** | `footprint` | `full-viewport` / `section-block` / `card-unit` / `inline-control` | 区分整屏大戏、独立章节、单卡与行内控件 |
| **唯一硬门槛** | `requires_assets` | `none` / `single-image` / `multi-image` / `cutout-png` / `dual-aligned-image` / `data-series` / `video-frames` | 只有物理素材缺失才硬拦截 |

> **关于 `mediums` 与 `drivers`**：仅作**原生能力说明与弱排序提示**，检索时不做硬拦截（除非调用方显式传 `supports_progress_t: true` 要求严格确定性逐帧时间轴）。

---

## 2. 开源选源、去重、移植与双层验真 SOP

未来继续扩充动效库时，严格执行以下 5 步闭环，严禁盲猜手感或堆砌土味/重复项：

1. **选源与机制去重**：
   - **合规白名单**：仅允许 **MIT / Apache-2.0 / 原创** 开源动效（如 `motion-primitives`、`fancycomponents.dev`、`microinteractions.dev`、`Codrops MIT`、`ShotCraft Apache-2.0`），每条 `meta.json` 的 `source` 必须如实标注仓库与协议；严禁从带再分发禁令的库（ReactDrops / ReactBits / Aceternity / Skiper 等）复制或改写源码。
   - **先真机审片、按机制去重**：新源必须先在本地审片台真实可交互预览，经人工打分确认；同一家族的多变体（如 Codrops 十几个字符变体）必须按**独立物理机制**提炼合并，绝不塞进十几个换汤不换药的重复卡。
   - **纯 HTML 单一真源**：库内只维护一份零外部框架依赖的 `HTML + CSS + Vanilla JS` 源码（调用端需要 React / Vue 时通过 `target: "react" | "vue"` 翻译适配）。

2. **移植改造 5 条铁律（写进 `template.html`）**：
   - **双主题零硬编码色值**：`<style>` 严禁任何 `#hex`、严禁 `transition: all`、必带 `@media (prefers-reduced-motion: reduce)`；全量绑定 `--bg / --surface / --surface-subtle / --ink / --muted / --accent / --accent-soft / --accent-warm / --line / --shadow-card / --shadow-elevated` 与 `color-mix()`，同时保证 **`paper`（浅雾）** 与 **`obsidian`（黑曜石）** 两套主题画廊级观感。
   - **绝对禁止自画大 SVG**：仅允许 `≤ 32px` 极简 UI 图标（或 `0×0` 滤镜定义）；任何曲线、波形、仪表盘、飞线、轨道、蓝图描线、HUD 准星一律用 **高 DPI `<canvas>`**（动态 `getComputedStyle` 读 CSS 变量 + `MutationObserver` 监听主题切换）或纯 CSS 几何实现。
   - **100% 自有摄影样图**：严禁复用上游组件自带图或外链 CDN；所有摄影槽位统一写 `<img data-slot="photo_1"`..`"photo_4"`（对比类用 `outer` / `xray`）且**不写 `src` 属性**，由 `motion-preview-html.ts` 自动注入 `preview-assets/` 下的自有摄影样图（API 经 `/api/loom/inspiration/motion/assets/:filename` 强缓存下发，拒绝 1MB 内联 base64）。
   - **统一 `960×600` 黄金舞台**：根节点 `<section data-motion-id="<id>">` 适配 `max-width: 924px; height: min(520px, calc(100vh - 36px))`，居中克制、无越界裁切。
   - **双重可控时间轴契约**：既支持开箱平滑自动预览，又必须暴露 `window.DesignPodMotion[id]`（返回 `{ setProgress, destroy }`）且挂载 `root.setMotionProgress = setProgress`；外部一旦调用 `setProgress(t)`（如截封面、视频逐帧导出），内部自动循环必须立刻让出控制权。

3. **Layer 1 · 机械静态门禁**（每次扩库必跑）：
   ```bash
   node scripts/motion-library/build-index.mjs && node scripts/motion-library/build-index.mjs --check
   ```
   自动校验目录与 ID 一致、5 维枚举合法、零 `#hex`、零 `transition: all`、零 `>32px` SVG、必带 `prefers-reduced-motion`、`supports_progress_t` 契约与素材 DOM 一致性。

4. **Layer 2 · 双主题真机截帧 + 运行态冒烟 + 肉眼抽检**：
   ```bash
   pnpm exec tsx scripts/motion-library/capture-posters.mjs --only-missing
   ```
   - 6 路并发无头 Chrome 同步截取 `paper` / `obsidian` 双主题 `960×600` WebP 封面至 `preview-assets/posters/`（均重 ~16KB/张），并自动捕获 `pageerror` 要求 **`0` 报错**；
   - 必须检查最小体积封面并肉眼抽检浅/深封面，确认无白屏、无错位、无截断；
   - 动效频道严守 **0 闲置 `<iframe>`**（网格默认渲染静态 WebP 封面，悬停单卡防抖 120ms 再挂载实时 `<iframe>`），后端 `MotionLibraryService` 监听 `index.json` `mtimeMs` 自动热重载。

---

## 3. AI 的 3 种标准调用方式

1. **整页导演一次性配角（推荐首选）**：`loom_inspiration({ action: "plan_motion_cast", sections: [...], preferred_feel?, diversify? })`
   - AI 提交整页/整套 PPT/视频的板块清单（每个板块标出内容形态、叙事意图或简述与可用素材），引擎自动按「≤1 `signature` + ≤2 `choreographed` + 同手感 `micro`」控死节奏预算、绝不重复 ID，一次返回完整选角表。
2. **按内容形态 + 叙事动作单块精准查**：`loom_inspiration({ action: "search_motion", content_shape?, narrative_job?, energy_role?, feel?, footprint?, available_assets?, q? })`
   - 彻底替代低效的「文字动效 / 开头动效」猜词搜索；若组合条件过严，引擎自动在内存中阶梯软降级兜底，绝不返回 0 条。
3. **无损拉源码装配**：`loom_inspiration({ action: "get_motion", item_id, target?: "html" | "react" | "vue" })`
   - 原样保留核心物理曲线与无障碍兜底，只填真实业务槽位、绑当前 `DESIGN.md` 变量，按需改触发方式（滚轮 / 点击 / `setProgress(t)`）。

---

## 4. 真实标杆官网双层（代码 + 页面 60fps）动效提取与七分类分析工程（v2）

当开源动效库已枯竭、需要从 `data/loom-engine/loom-inspiration/web-training-v1/sites/`（272 个金标官网、144 个含 GSAP/ScrollTrigger/Lenis/WebGL）持续提炼高品味真实官网动效时，统一使用 `scripts/motion-library/extractor/` 工程套件：

```bash
# 方式 A：直接传入任意官网 URL
pnpm exec tsx scripts/motion-library/extractor/extract-site.mjs https://railway.com/ <outDir>

# 方式 B：直接按本地金标站 ID 拆解（自动读 web-training-v1/sites/<id>/done.json）
pnpm exec tsx scripts/motion-library/extractor/extract-site.mjs --site-id web_0001 <outDir>

# 启动双层实录 vs 重构对照审片台（支持七大官方分类筛选 + 展开代码级实测参数）
pnpm exec tsx scripts/motion-library/site-extract-compare-server.mjs <outDir> 18775
```

- **模块化职责边界**：
  - `browser-probes.mjs`：中英双语 Cookie 弹窗自动清理、全页区块与全局滚轴导轨（`ViewTimeline`/`ScrollTimeline`）探测、完整 CSS `@keyframes` / `@property` 提取、实时 WAAPI `document.getAnimations()` 内省、无阻塞 60Hz `rAF` 滚动 + 停留轨迹采样、自动 Tab/按钮交互扫点（实测触发状态变化）与视觉工艺蓝图采集。
  - `code-analyzer.mjs`：无拷贝源码前提下，对同源 CSS / JS 网络负载做静态参数扫描，提取真实弹簧配置（`stiffness / damping / mass`）、`cubic-bezier(...)` 曲线集群、ScrollTrigger 配置与动效架构信号。
  - `motion-classifier.mjs`：合并「代码层 + 页面 60Hz 运行态」双层证据，将整页所有值得提炼的动效自动归类到官方 **7 大分类**（`typography / media-showcase / transitions / surfaces-optics / data-callouts / camera-spatial / interactions`），输出覆盖矩阵与逐块代码级重构规格书（`motion-catalog.json` + `REPORT.md`）。
  - `video-recorder.mjs`：基于 Chromium 原生 CDP `Page.startScreencast` + 真实时间戳 concat 编码，输出丝滑 **30fps 无弹窗 MP4** 与 **3×2 六帧高清故事板**，彻底告别 8fps 截屏卡顿。
- **版权与重构铁律**：只学习代码级物理曲线、关键帧节奏、3D 矩阵与交互状态机，严禁复制上游源码、品牌文案或图片资产；所有重构积木必须是 100% 原创品牌中性代码（`source: { origin: "original", license: "MIT", reference: "<domain> code-level extraction v2" }`）。
- **物理与皮肤解耦审美红线（必须对齐 DesignPod Ethereal Mist & Obsidian 规范）**：
  - **绝不照搬原站暗黑开发工具杂乱框体**：提取的是原站的物理曲线与编排节奏，**视觉外壳必须 100% 回到 DesignPod 审美体系**（参考标杆 `mb-staggered-metric-bars` / `mb-scroll-stacking-cards`）——通透雾感底上浮单一 `24–26px` 纯白/黑曜石大圆角主卡 + 极轻发丝线 + 柔散阴影 + 单角极淡环境柔光，严禁套娃式多框嵌套与假 macOS 红黄绿圆点。
  - **纯黑白灰明度阶为主角，严禁脏紫/脏棕填满图表**：数据柱、热力格、激活槽位、主按钮一律用高对比 `--ink` 纯黑/纯白及其明度阶（`92% / 44% / 16% / 6%`）；`--accent-soft`（薰衣草紫）与 `--accent-warm`（暖杏）仅允许做极淡环境柔光或单点微徽标，绝不铺成大片脏灰紫/土棕块。
  - **全胶囊控件 + 彻底去噪**：所有 Tab 切换器、分段开关、主次按钮统一 `9999px` 全胶囊；严禁残留开发者调试参数（如 `160ms · 4px`）、底部操作唠叨提示（`点击切换…`）、无意义装饰小图标与多余脚注。
  - **两类动效模板与「起承转合」清晰度铁律**：
    - **单动作原语（Atomic）**：0.5 秒一眼叫出物理动作名（如 3D 机械翻牌、液态 X 光透视、圆形转场）。
    - **连续编排动效套组（Choreographed Sequence / 打包连续模板）**：允许把一段完整的多拍联动打包成连续模板（如「单卡手风琴扩容 → 上下左右 3×3 裂变 → 磁吸回弹」、「13 步虚拟光标三幕观测交互剧」），但必须守住 **3 条表达清晰铁律**：① 彻底删掉与动作无关的静态营销文案栏、假 IDE 顶栏和假多行清单，让唯一主角占满舞台；② 每一拍只有 1 个绝对视觉焦点，清晰演完「触发 → 联动变化 → 落定停顿（≥1.2s）」；③ 采用 `ResizeObserver` 虚拟画布等比缩放，在 `560px–960px` 任意预览宽下零折行、零重叠、零滚动条、外围多列完整露全。
- **官网拆解 5 条硬防线（防返工机械门禁）**：
  1. **组件级状态机优先，严禁看糊图盲猜**：必须先定位独立动画 Chunk 的 `step` 状态机 / Theatre.js 轨道 / 完整周期（7–15s）多轨坐标表与 30fps 视频，再开工重构；
  2. **宁缺毋滥，只收招牌 Top 2–4**：分析器扫全页盘点，但入库只提 0.5 秒一眼能认出独特物理机制的招牌项，不拿平庸淡入或杂乱业务图凑数；
  3. **长周期连续动效必返 `ownsLoop: true`**：凡 `params.cycle_ms.default >= 4000` 或无限实时循环积木必须返回 `ownsLoop: true` 自管真实正向速度（`build-index.mjs` 已机械拦截，防止被宿主 `motion-preview-html.ts` 劫持成 2 秒 8 倍抢跑往返）；
  4. **双主题细部不失真**：翻牌中缝等机械缝一律使用 `1px` 半透明物理暗缝（严禁亮色下用不透明纯白条横切黑字）；
  5. **四维验收缺一不可**：浅+深双主题、`560×350`+`960×600` 双尺寸、首/中/末全周期关键帧、与原站 30fps 完整周期视频逐秒对比节奏。
