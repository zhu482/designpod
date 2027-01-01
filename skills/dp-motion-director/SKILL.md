---
name: dp-motion-director
description: DesignPod 跨媒介动效总导演技能（薄共用内功 + 分品类招式册）：先在统一设计规范下定主骨架、情绪弧线与物理动词，再调灵感库动效积木（plan_motion_cast / search_motion → get_motion 无损取源码）挑选改造，并按当前媒介只挂载对应分册；100% 继承当前 DESIGN.md 配色与字体绝不改色。（动效导演/动效库/节奏编排/卷轴/分层/物理手感/粒子/Shader/3D）
---

# DesignPod Motion Director — 跨媒介动效总导演

> **核心理念：底线锁死，创意松绑；先定方向，再查积木；按媒介分层，绝不串味。**
> 下方 4 条底线绝不妥协；底线之上的结构、弧线、节奏与招牌创意全是参考坐标系，鼓励按具体题材组合、变体甚至破格发明——只要逻辑自洽、不落入默认 AI 模板。

---

## 不可妥协的 4 条硬底线（The Floor）

1. **视觉边界绝不越权**：只管怎么动，不私自换皮。所有光效、阴影、遮罩、粒子、Shader 与模糊边缘 100% 绑定当前激活的 `DESIGN.md` 语义变量（`var(--bg)` / `var(--surface)` / `var(--ink)` / `var(--accent)` / `currentColor`），严禁自带紫蓝极光或改动字体与圆角；**严禁手绘大尺寸写实/人物/场景插画 `<svg>`**（写实画面交给视觉导演，硬件剖面/架构拓扑/出版级数据图表交给 `dp-svg-craft` 精密矢量导演并通过 `data-loom-svg-slot` 与 `<g id="part-...">` 分组联动驱动）。
2. **物理自洽、告别 AI 套路（融入 Emil Kowalski 交互纪律）**：全站遵循同一套物理气质（同一缓动与速度家族），严禁上屏机械硬切、下屏突然 Q 弹；严禁给每个区块机械重复同款 `fade-up` 淡入上移；**严禁 `scale(0)` 凭空蹦出**（弹窗/浮层从 `0.95` 或触发点自然展开）；常规交互反馈 `<300ms` 干脆利落。
3. **全页节奏拆解 + 双轨协同 + 构图守恒**：在 Stage ③ 接手完整网页时，**先通读整页全部分幕地图做全页动静拆解分析**（自主定级 `hero-depth` / `media-kinetic` / `signature` / `keep-static`，绝不把全页所有照片留成死贴静态图！），再双轨编排：① 用一套统一轻量 `pageMediaMotion`（单 `rAF` 帧率无关阻尼）给全页所有摄影大片赋予窗内贯通视差与入场显影，让图片真正灵动；② 对自主选定的高潮幕从 177 动效模板库提取完整物理核彻底剥壳，做出贯穿视口行程的肉眼惊艳交互。所有交互中途可无缝转向、支持快甩倒滚，**严格原样保留 `data-loom-img-slot` / `data-loom-video-slot` / `data-loom-svg-slot` 占位标记**，**严禁破坏原区块的主对齐轴线（居中雕塑构图必须保持居中、双栏保持双栏），严禁私自往区块里塞入原页原本没有的工程师 HUD 读数或演示眉标（如 `44%`、`01/03`、`SECTION / ...`、`SCROLL PROGRESS`、`FPS`）**。
4. **静态底盘、触屏与离屏兜底**：无 JS/WebGL 时核心标题、视觉与主操作依然完整可读；移动端 `:hover` 隔离在 `@media (hover: hover)` 且有触屏版交互；`prefers-reduced-motion: reduce` 保留清晰状态切换；离屏与后台标签页自动暂停 `rAF` 与 WebGL。

---

## 按媒介与任务规模快速分流（拒绝串味与官僚填表）

- **演示文稿（PPT 1280×720）**：只挂 [references/slides.md](references/slides.md)（`.loom-slide.is-active` 一拍落定与导出安全红线），完全剥离网页滚轮与 WebGL 重场景。
- **软件 / 应用工作台 / 文档中心 / 后台管理**：只挂 [references/app.md](references/app.md)（`micro-only` 120–240ms 瞬时状态反馈，禁用一切卷轴与氛围特效）。
- **完整官网 / 品牌发布页 / 作品集**：完整走 Step 1（先在大设计规范下定方向）→ Step 2（查动效积木库挑选改造）→ Step 3（节奏与单屏主次）→ Step 4（按需只挂 1–2 本网页手册 `01`–`04`）。
- **单屏 Hero / 局部区块 / 用户已指定创意**：锁定「物理动词 + 这块的核心动作」即可直接选积木或查对应手册开工，不强行推翻用户方向。

---

## Step 1 · 先在大设计规范下定创意坐标系（先定方向，再查库）

动工前摒弃“高级、现代、酷炫”这类空词，在当前 `DESIGN.md` 与业务架构下先用 **3 个具体维度** 定出本页的动效气质：

### 1. 主导骨架参考（Primary Spine）
> *配色决定页面长什么样，骨架决定页面「是什么」。允许整页定 1 条主骨架并局部混入辅助结构（例如“电影一镜开场 → 策展画廊选色 → 双栏对照测性能”），也可按题材发明全新结构——只需同时写下 **2 条「本页绝不碰的俗套」** 防止滑回默认模板。*

| 参考原型 | 典型适用题材 | 空间与滚动体感 | 常见需要避开的俗套 |
| :--- | :--- | :--- | :--- |
| **电影一镜到底** `filmic-one-shot` | 单品旗舰发布、强情绪故事 | 连续推镜无接缝，上一幕未退完下一幕已承接 | 杂乱顶部导航、工具栏感按钮堆砌 |
| **杂志分章阅读** `chaptered-editorial` | 品牌宣言、深度专题、建筑/人文案例 | 翻页硬切、章节留白、图文分栏节奏 | 全屏视频卷轴抢戏、花哨磁吸按钮 |
| **活体产品工作台** `live-surface` | AI 工具、SaaS、效率软件、开发平台 | 页面本身就是可操作的真实界面，滚动驱动状态 | 假大空装饰 3D 球遮挡真实产品力 |
| **连续空间穿梭** `continuous-world` | 创意工作室、3D 展馆、沉浸式概念站 | 单一固定画布/3D 场景随滚动穿行路标 | 多套 WebGL 打架、生硬常规卡片打断空间 |
| **纯字体海报** `typographic-poster` | 鲜明态度的机构、活动、极简品牌宣言 | 超大字号比例反差与动态字形撑全场 | 多余配图卡片墙、背景粒子抢字形焦点 |
| **策展陈列馆** `gallery-catalog` | 多型号硬件、器物目录、作品集 | 像逛博物馆看展品，清晰标签 + 拖拽/横移陈列 | 长篇营销说教、每张展品卡乱跳 |
| **双栏张力对照** `split-stage` | 改造前后、传统 vs 智能、双线对比 | 左右双栏拉扯对照，随滚动逐步揭晓答案 | 退化成无关联的普通左右图文块 |
| **高能硬切节奏表** `rhythmic-cutlist` | 潮牌、运动、音乐节、快消青年品牌 | 短平快硬切节拍，高反差干脆利落 | 慢吞吞淡入、长时间钉屏拖节奏 |

### 2. 整页能量弧线参考（Choreography Arc）
想清楚**哪里该炸裂、哪里该推进、哪里该呼吸**（可组合或自创，但必须有起伏）：
- **慢热积蓄 `cold-open`**：克制安静开屏 → 中段层层加码 → 尾屏留白干脆收口（适合靠产品/内容自证的站点）。
- **首屏重拳 `broadside`**：0–1s 开屏直击 → 中段紧绷推进 → 尾屏反差释放（适合旗舰发布、奖项级作品）。
- **阅读节拍 `editorial`**：贴合视线阅读节奏逐块揭幕，零浮夸压迫（适合长文、建筑/设计案例）。
- **动静反差 `ambient`**：背景光场/材质持续低频呼吸，前景 UI 纹丝不动（适合 AI 平台、氛围感工具）。
- **高频顿挫 `staccato`**：短促干脆、紧密错峰，像精密仪器响应（适合开发者工具、高密度能力展示）。

### 3. 唯一物理动词（Motion Verb）
用 **1 个真实物理动作** 统领全站手感，所有进场、悬停、滚动与切换都从这 1 句衍生：
- 例：`像机械快门干脆弹合` / `像重物滑轨并精准落锁` / `像厚棉纸轻落桌面` / `像镜头缓慢推轨` / `像液态玻璃受微压回弹`。

---

## Step 2 · 带着已定方向查动效积木库（克制选角 + 取核脱壳）

方向定好后，优先按已确定的**内容形态 + 叙事动作 + 能量档位 + 物理手感**检索 DesignPod 动效积木库（`loom_inspiration`，现已内置 **169 个**双主题真机验真积木），但严守**「少而狠 · 取核脱壳」**铁律——动效库是**物理引擎素材库**，不是拿来每屏贴一个独立 Demo 白盒的模板拼盘：
1. **整页/多段任务首选 · 导演一次配角**：调 `loom_inspiration({ action: "plan_motion_cast", sections: [{ name, content_shape?, narrative_job?, q?, available_assets?, preferred_energy? }], preferred_feel?, max_signatures?: 2, max_choreographed?: 1, max_micro?: 2, diversify?: true })`。
   - 引擎代码级硬控克制节奏：**最多 1～2 个 `signature` 高潮 + 最多 1 个 `choreographed` 主叙事 + 最多 2 个同手感 `micro` 微交互**，禁止相邻两屏连续上重型交互舞台，并在 4 屏以上的页面强制保留 **≥40% `keep-static` 安静排版呼吸屏**（严禁给 `keep-static` 板块私自加戏）。
2. **单块精准查库**：调 `loom_inspiration({ action: "search_motion", content_shape?, narrative_job?, energy_role?, feel?, footprint?, q?, available_assets?, supports_progress_t?, diversify? })`（查看全部维度可调 `action: "get_motion_facets"`）。
   - **5 个本质查询维度**：
     - `content_shape`：`headline-only` / `before-after-pair` / `feature-to-metric-pair` / `multi-item-cards` / `single-hero-media` / `single-kpi-number` / `nav-links-or-icons` / `action-button` / `sortable-list` / `logo-or-gallery-strip` / `metric-series` / `overlay-sheet`；
     - `narrative_job`：`prove-contrast` / `reveal-payoff` / `unpack-steps` / `focus-on-detail` / `elevate-number` / `reward-interaction` / `establish-atmosphere` / `organize-items`；
     - `energy_role`：`signature` / `choreographed` / `micro`；
     - `feel`：`crisp` / `heavy` / `smooth` / `fluid` / `light`；
     - `footprint`：`full-viewport` / `section-block` / `card-unit` / `inline-control`。
   - **唯一硬门槛 `available_assets`**：务必如实传入已有素材（如 `["single-image"]`、`["dual-aligned-image"]`、`["data-series"]` 或 `[]`），工具会自动过滤缺素材的积木。
3. **取核脱壳 · 一体融入宿主版式（严禁照搬预览盒）**：对 `decision: "assigned"` 的积木调 `loom_inspiration({ action: "get_motion", item_id, target?: "html" | "react" | "vue" })` 取回源码后，**只抽取其物理内核**（弹簧参数、贝塞尔曲线、高 DPI `<canvas>` 渲染算法、滚动/指针交互状态机与 `prefers-reduced-motion` 兜底），**必须彻底剥离预览外壳**：
   - **必删**：原模板的 `960×600` 固定演示白盒、多余圆角边框、演示眉标（如 `SPATIAL GALLERY · 3D RING`）、参数标尺/脚注（如 `BEZIER 300ms` / `45° DETENTS` / `AUTO SCAN` / `FPS`）与独立“点击重播”控件；
   - **重构融入**：直接按宿主页面当前 `DESIGN.md` 的网格、留白、字号比例和真实业务内容重新长出 DOM 结构，可自由改触发方式（滚轮 ↔ 点击 ↔ 视口入场 ↔ PPT/视频 `setProgress(t)`），让用户感觉动效是**天生为这个品牌长出来的**，绝不拼出“一屏一个 Demo 框”；
   - **单块物理隔离升级（Stage ③ 协同原则）**：动效导演直接看着已写好的真实网页高潮区块（`<section data-loom-motion-tier="signature">`）与 `:root` 配色做单块剥壳升级，**严禁碰静止呼吸幕，严禁丢弃区块内的图片槽（`data-loom-img-slot`）或矢量槽（`data-loom-svg-slot`）**，所有新增样式锁在 `#sectionId` 作用域内并带防坏回滚闸门。
4. **未命中或需定制创意**：按需挂载 Step 4 中命中的 1～2 本专项手册。

---

## Step 3 · 节奏起伏、招牌高光与单屏秩序

1. **情绪与景别先于手法**：先想清每一屏的情绪变化并错开景别尺度（`远景定场 → 中景推进 → 微距特写 → 拉远留白`），相邻两屏情绪重复先合并精简。
2. **有峰必有谷**：常规叙事页让 **30%～50% 区块安静克制**，能量聚焦在 **1 个招牌高光**（超长旗舰页最多 1 主 + 1 次）；全屏 3D 站用镜头停顿与景深拉远制造呼吸感。招牌高光动工前明确：触发方式、物理动词、3 秒可发现性、手机触屏版与弱动效降级。
3. **单屏三层主次**：`Anchor（唯一主角大动作）→ Support（2～4 个配角在前一层 30%～50% 时叠入）→ Detail（编号/细线/微标签快收）`。演示机制优先于纯装饰；正在被阅读的正文保持稳定不漂移；**单主渲染器协同**（整页明确 1 套主滚动/渲染驱动，杜绝多套 `rAF` 互殴）。

---

## Step 4 · 按需路由到分册与专项手册（只挂当前需要的 1–2 本）

| 专项手册 / 媒介分册 | 解决什么问题 | 何时必读 |
| :--- | :--- | :--- |
| **[slides.md](references/slides.md)** | 1280×720 演示文稿 `.is-active` 一拍三层错峰、PPTX/PDF 导出安全与 `data-loom-audit="1"` 立即落定 | **做 PPT 时唯一挂载**（不读网页卷轴/3D 手册） |
| **[app.md](references/app.md)** | 软件/应用界面 `micro-only` 120–240ms 瞬时状态反馈与交互打断纪律 | **做软件/应用 UI 时唯一挂载** |
| **[01-physics-and-rhythm.md](references/01-physics-and-rhythm.md)** | 速度感、重量感、物理曲线与弹簧、5 类触发驱动、中途可打断、垃圾 AI 动效黑名单、60fps 合成底线 | **网页几乎必读**（定全站缓动与手感） |
| **[02-scroll-and-layering.md](references/02-scroll-and-layering.md)** | 何时绑滚动决策、2.5D 摄影机调度、卷轴钉屏、横移画卷、透明抠图跨幕交接、多层景深与动态排版 | 网页涉及卷轴叙事、2.5D 运镜或遮罩揭幕时读 |
| **[03-optics-fx-and-3d.md](references/03-optics-fx-and-3d.md)** | 3 档防土决策：光学材质与真图增强 → 真图 GPU 表面 Shader → 严控闸门的真 3D 摄影机与粒子 | 网页招牌高光涉及光学材质、Shader 或真 3D 时读 |
| **[04-tech-stack-map.md](references/04-tech-stack-map.md)** | CSS/WAAPI、GSAP+Lenis、SVG、Canvas 2D、Three.js/WebGL 职责分工与单文件零报错起手式 | 网页搭建复合技术底座前读 |

---

## Step 5 · 交付前总导演 5 问自检

1. **通用感测试**：把同样需求丢给默认 AI，出来的动效是不是也长这样？如果是，把招牌高光重做。
2. **有峰有谷吗**：整页能一眼看出哪个瞬间最炸吗？高潮前后有没有留出呼吸反差？
3. **手感跟手吗**：快点按钮、弹窗开一半立刻关、快甩滚与倒滚回放——是否丝滑转向、绝不跳帧卡死？
4. **活的还是吵的**：主 CTA 和卡片是否都用同一个物理动词回应？正在读的正文是否纹丝不动？
5. **底盘兜住没**：关 JS、开 `prefers-reduced-motion`、切手机触屏、切后台标签页与滚离视口——是否全部干净优雅、配色 100% 源自 `DESIGN.md`？
