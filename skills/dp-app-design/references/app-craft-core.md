# 软件与 App UI 写码工艺核心铁律（dp-app-design · App Craft Core）

适用范围：**桌面软件 / 管理控制台 / SaaS 工作台 / AI 副驾 / 效率编辑器 / 数据图表分析 / 移动端 App UI**。
严格分流：营销官网、品牌落地页与活动页走 `dp-web-design`，绝不套用营销 Hero + 3-Card Features + Pricing 落地页骨架。

---

## 1. 先检索 2,133 张精品参考，再定风格与骨骼

生成前先按三维需求调用 `loom_inspiration(action: "search_web", ...)`（移动端传 `platform: "mobile"`；桌面软件传 `platform: "web", web_scope: "b-end"`），传入 `app_style` + `view_type` + 中文/英文关键词 `q`：
- **先看图抓核心**：选 **1 张** 审美 `8–9 分` 的标杆图作为**应用骨骼参考**，明确它的页面形态（`viewType`）、表面材质（`appStyle`）和关键组件清单（`components`）。
- **令牌优先级**：若当前已绑定项目 `DESIGN.md` / `tokens.css`，严格保留品牌 `:root` 颜色、字体与圆角，只借参考图的页面骨骼与组件排布；未绑定时，直接从 `skills/dp-app-design/components/presets.css` 选用对应 `data-preset="<appStyle>"` 完整令牌。

---

## 2. 八大应用视觉风格（`appStyle`）落地配方

| `appStyle` | 适用场景 | 表面材质与结构红线 |
| :--- | :--- | :--- |
| `minimalism` | 文档、笔记、效率工具、通用 SaaS | 大留白 + 微对比灰底分界；减掉多余边框与重阴影，靠排版字阶立层次 |
| `liquid-glass` | 空间音频/媒体播放器、AI 浮层、桌面/移动新锐应用 | 全幅氛围/人文摄影直铺画布，悬浮弧形高光折射玻璃圆钮与控制条（`rgba(255,255,255,0.14)` + `backdrop-filter: blur(22px) saturate(160%)` + `border: 0` + `::before` 方向性 1px `linear-gradient` 折射高光遮罩与 `inset 0 1px 1px rgba(255,255,255,0.55)`，严禁均质 1px 死白描边）**直接悬浮在摄影之上**；严禁套笨重深灰不透明方框底部面板，文字对比度 `>= 4.5:1` |
| `soft-aurora` | B端C化健康/财务/AI 看板、个人洞察工作台 | 人物/主视觉用 `mask-image: radial-gradient` **无框羽化融入底色**，悬浮 `1px` 细指引点线落在负空间；右/前景数据卡使用全幅柔和薄荷/暖杏/淡粉渐层洗色（去重边框），KPI 大数字左对齐（`32–44px`）搭配 `1.25px` 顺滑曲线/细腻脉搏柱/弧形表盘微图表；严禁死白方框硬包人物、数字硬挤右边缘或笨重粗柱条 |
| `precision-ui` | 云运维、开发者工具、金融/财务明细、调度后台 | 极细 `1px` 结构线、`tabular-nums` 等宽右对齐、紧凑 `32px` 控件高度、低饱和语义状态点（绿/琥珀/红）；禁止大圆角气泡卡片 |
| `tactile-skeuo` | 音频/播客控制器、智能家居、工具型硬件控制 | 单向 45° 受光微高光（`inset 0 1px 0 rgba(255,255,255,.85)`）+ 物理旋钮/分段推子/微凹槽；列表与文本区保持干净可读，不做油腻重金属贴图 |
| `editorial` | 阅读器、写作/策划工作区、知识库 | 暖纸感底色（`#fbf8f3`）+ 衬线标题（`400/500` 字重）+ 舒适行高 `1.65` + 文摘高亮卡片；不套冷蓝技术后台皮肤 |
| `playful-pop` | 教育打卡、消费者激励应用、协作白板 | 明快主色 + 清晰底部立体按键边（`0 3px 0`）+ 趣味任务徽章；全屏高亮强调色控制在 1–2 个，不搞色块大杂烩 |
| `neobrutalism` | 独立工具、潮牌/创作者工作室后台 | 干脆 `2px` 墨黑描边 + 实色硬偏移阴影（`3px 3px 0 #111`）+ 高反差状态标签；绝不混入模糊投影与毛玻璃 |

---

## 3. 九大页面形态（`viewType`）与硬件视口铁律

- **按第一动作选形态**（不要千篇一律「4 KPI 卡 + 折线图 + 表格」）：
  - `dashboard-overview`（仪表盘总览）：只在每个 KPI 卡都能说明决策阈值和联动筛选动作时才放 KPI 行
  - `analytics-dataviz`（数据图表分析）：主趋势图 + 分维度明细切换 + 时间窗口控制器
  - `table-list`（列表表格筛选）：粘性表头 + 实时搜索/状态筛选 + 勾选批量操作栏 + 右侧滑出详情抽屉（`440–560px`）
  - `kanban-schedule`（看板日历排程）：3–5 列阶段看板（`min-width: 260px`）或时间轴排程格
  - `ai-copilot`（AI 对话副驾）：左工作区/文档 + 右侧对话流与结构化动作卡（带快捷指令建议与撤销/采纳）
  - `editor-canvas`（编辑器画布）：顶工具栏 + 左图层/大纲树 + 居中画布视口 + 右属性检查器
  - `media-stage`（媒体播放沉浸）：大封面/视频/声景主舞台 + 真实波形/进度条 + 清晰实体/玻璃控制坞 + 底部/侧边队列
  - `settings-form`（表单设置抽屉）：左侧分组菜单 + 语义分区表单（身份/配额/安全/通知）+ 保存/校验反馈条
  - `auth-paywall`（登录引导定价）：居中聚焦单卡（最多含 1 栏摘要侧翼）+ 清晰权限与套餐对比
- **桌面端 (`1440×900`)**：左栏固定 `220–248px`（含 4–7 个产品真实模块名词，禁放泛泛而谈的 Help/Profile 凑数）、主工作区独立纵向滚动、`scrollWidth <= innerWidth` 零横向溢出；窄屏 (`<= 1024px` / `<= 768px`) 自动折叠侧栏为抽屉并保住表格 `overflow-x: auto`。
- **移动端 (`390×844`)**：严格单列竖屏架构（外层手机预览框仅用于桌面端预览或直接全屏自适应视口），保留安全区留白（顶部状态栏余量、底部固定 Dock / TabBar `padding-bottom: max(12px, env(safe-area-inset-bottom))`），所有主要可点击控件触摸高度 `>= 44px`。

---

## 4. 真实数据、组件状态机与软件禁区

1. **必须真能点、真能动**：导航 Tab 切换、搜索框过滤、状态筛选标签、点击行打开右侧滑出抽屉/弹窗（Esc 可关闭并恢复焦点）、新建/编辑校验 + Toast 反馈、空态搜索兜底全部写通真实客户端 JS 状态，严禁"演示模式/按钮未接入"死链。
2. **克制高级的数据细节**：使用真实不整齐业务数据（`+18.4 ms`、`¥14,820`、`1,247 条请求`、`昨天 16:42`、`林思远`），**严禁** `1,000` / `+10%` / `99.9%` / `张三` / `Lorem ipsum` / 假未联网外部占位图。
3. **语义标记规范**：在 `<html>` 标明 `data-ui-surface="software-app"` 与 `data-density="compact"|"comfortable"`，标准组件按 `components/primitives.css` 使用 `data-component` / `data-variant` / `data-slot`，并维持纯正中文界面文案（不夹杂未翻译英文短句，仅保留 `P99`、`SLA`、`HRV`、`KPI` 等通用缩写）。

---

## 5. 视觉反垃圾一票否决红线（违者必须打回返修）

1. **严禁 Unicode / Emoji 充当 UI 图标**：绝不允许出现 `🔍`、`☰`、`♡`、`⏸`、`⏮`、`⏭`、`↗`、⚙️ 等字符图标；所有 UI 图标必须写为 `<i data-loom-icon="lucide:search" data-size="16" data-stroke="1.75"></i>` 等格式，由 ODB 后处理统一注入精细 SVG。
2. **严禁用 CSS 圆球或粗糙 SVG 冒充主视觉封面**：凡是 `liquid-glass` / `soft-aurora` / `media-stage` 等需要氛围摄影、人物、专辑封面或空间光影主体的界面，必须声明 `<img data-loom-image-prompt="..." data-loom-aspect="..." data-loom-bg-hex="..." />` 触发真实 AI 生图槽位（画内零文字、零 UI 框）。
3. **桌面端 `1440×900` 必须饱满有层次，严禁半屏死黑/死白空洞**：控制台或看板必须同时具备侧栏导航图标、顶部搜索/动作栏、中段带坐标轴/刻度/多维度对比/彩色时间轴的真实图表或主视觉，以及完整的列表/抽屉闭环，禁止只画光秃秃单折线或 6 行表格空半屏。
4. **必须真实绑定 `DESIGN.md` / `presets.css` 与无样式组件**：优先贴合已绑定品牌规范或 `presets.css` 8 套应用预设及 `primitives.css` 标准组件结构，绝不手凑廉价灰框或纯平白框敷衍交差。
5. **动态 JS 图标必须复用 `<template>` 预水合 SVG**：凡是在 `<script>` 中动态渲染表格行或列表项图标时，必须先在静态 HTML 中声明 `<template id="ico-chevron"><i data-loom-icon="lucide:chevron-right" data-size="14"></i></template>`，再由 JS 读取 `.innerHTML` 插入；严禁在 JS 字符串模板里直接拼接 `<i data-loom-icon="...">`，避免后处理漏水合导致空白图标。

---

## 6. 光学级去山寨工艺配方（Optical Craft Recipes · 直接落到 CSS 与 SVG）

绝不靠口号喊“高级感”，下面 4 项细节是区分 Apple/Figma 正品与“高仿山寨 CSS”的分水岭，必须逐项落实：

1. **液态玻璃必须用「方向性折射高光环」，严禁均匀死白框**：
   - **反面山寨写法（严禁）**：`border: 1px solid #ffffffbd` 或 `rgba(255,255,255,0.6)` 均匀白圈、给顶部缩略卡套亮白硬边框。
   - **正品光学写法**：按钮本体 `border: 0; background: rgba(255,255,255,0.08); backdrop-filter: blur(24px) saturate(180%); box-shadow: inset 0 1px 0.5px rgba(255,255,255,0.42), 0 8px 24px rgba(0,0,0,0.16);`，再用 `::before` 伪元素叠加**左上亮、右下几乎透明的方向性渐变描边**：
     ```css
     .glass-rim { position: relative; border: 0; }
     .glass-rim::before {
       content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
       background: linear-gradient(145deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.16) 40%, rgba(255,255,255,0.03) 72%, rgba(255,255,255,0.22) 100%);
       -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
       -webkit-mask-composite: xor; mask-composite: exclude;
     }
     ```
   - 顶部错落缩略微卡（如声景预览）**严禁套白框**（`border: 0`），仅用 `mask-image: linear-gradient(to bottom, #000 55%, transparent 100%)` 与微弱阴影自然溶入底图。
2. **弥散柔光洗色必须清透明亮，微图表必须有层次（禁脏灰、禁 4 条线简笔画、禁原生丑 `<select>`）**：
   - 卡片光晕底色必须清透饱和（薄荷绿 `#C7F2D0` / 暖桃橙 `#FFD4AE` / 淡玫瑰 `#FAD9E5` 与纯白 `#FFFFFF` 平滑过渡），严禁发灰发暗的 40% 脏橄榄/土褐色；
   - 微图表 SVG 必须用 `<defs><linearGradient>` / `<radialGradient>` + 半透明白线（`rgba(255,255,255,0.75)`）+ 细腻柔光圆点（双层半透明光环 `<circle>`）画出编辑级层次：心脏年龄用柔光椭圆拓扑网格，血氧用双层柔和发光曲线，步数用渐变圆角立柱与胶囊进度条；**严禁 4 条生硬半圆像 Wi-Fi 图标或单一土褐色折线**；
   - 严禁出现浏览器原生灰框 `<select>` 下拉菜单，筛选器统一用极简文字胶囊按钮或极轻图标触发器。
3. **App 专属轻盈字阶（彻底摆脱官网 14px 长文规则绑架）**：
   - 刻度（`06:00`）、单位（`bpm` / `%` / `ms`）、时间戳（`01:54` / `04:20`）、角落极小对照词（`较年轻 / 较年长`）属于微元信息，必须退在 **`11px–12px`、字重 `400`、柔和浅墨色（浅底 `rgba(20,20,18,0.56)` / 深底 `rgba(255,255,255,0.66)`，兼顾克制层级与可读对比度）**，绝不撑到 `14px` 深灰跟主数字抢戏；
   - 中文主标题与大号 KPI 数字优先 **`font-weight: 400–500`**（干净利落有空气感），禁止用 `600/700` 笨重方块大黑字压扁版面。
4. **交互克制，把 80% 算力留给像素细节**：
   - JS 只写干净可靠的真实界面交互（导航/日期/曲目切换、进度拖动、点击滑出右侧/底部抽屉、Esc 关闭与 Toast）；**严禁写 50 行以上无意义的过程式 WebAudio 合成器或多余数据大表**抢占视觉精细度。
