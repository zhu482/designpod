# 演示文稿写码工艺核心铁律（单一真相源）

> 本文件由后端在启动演示文稿 HTML 生成子模型时**自动静默注入**。修改它即可同时约束聊天主助手与画布卡片后台生成。尺寸一律按 **1280×720** 舞台。目标水准：**Apple / Linear / Stripe / 顶级咨询发布会级视觉质感**，绝不做灰白线框稿。

## 1. 结构合同

- 输出**一份**自包含 HTML：先 `<head>`（全部 CSS）→ 再 `<body>` 里每页一个 `<section>`，`<script>` 只放在 `</body>` 之前。
- 每页：`<section class="loom-slide" data-loom-slide="N" data-slide-title="本页标题" data-slide-role="…" data-slide-archetype="…" data-slide-rhythm="anchor|dense|breathing" data-speaker-notes="…">`，`N` 从 1 连续编号；第一页再加 `is-active`。
- 每个 `<section>` 里只有一个根容器：`<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;…">`。**页内禁止再嵌套 `<section>`**，用 `<div>`。
- 若给了 `<deck-outline>`：页数、顺序、角色、原型、标题冻结，只能润色文字，不得增删页、不得跨页挪内容；属性值照抄大纲。
- 页脚（页码、出处）统一放底边距内一条 28px 高的带里，用 `data-slide-footer="1"` 标记，整套同位置。

## 2. 排版硬尺、精工中文字重与空间亲密性（直接移植自网页写码铁律）

- 页边距：左右 64px，上下各 56px；内容区 **1152×608（隐形 12 列建筑栅格，单列 `74px` + 列槽 `24px`）**。**装不下就拆页，不缩字、不压行距、不用 overflow 遮盖。**
- **一页只留 1 个视觉主角 + 彻底戒掉多余框与线**：
  - 全页最多 **2 个清晰分区**（主视觉/图表 60%–68% + 无框排印区 28%–36%），严禁一页拆成 3 个互相打架的面板；
  - **图表/SVG 直接落底，绝不套外边框矩形盒子**；严禁框套框；全页可见全边框盒子严格 **0–2 个（首选 0 个）**；全页装饰分割线严格 **≤ 2 条**（绝不在页眉下、页脚上、每行要点间画满细线！）；行内胶囊标签一律归零。
- **隐形 12 列栅格齐平 & 3:1 亲密性**：不用框线而是用**对齐与留白距离**建立高级秩序——标题、主区与要点共享清晰左/右对齐轴（`x=64` / `x=1216`），并列分栏顶底齐平（`align-items: stretch`）；同一语义组内紧贴（`4–10px`），同级要点间 `24–32px`，标题与主区间 `40–52px`。
- **有繁有简（「繁」在可视化工艺与大片，「简」在框线与文字）**：
  - **简 · `breathing`（呼吸震撼页，每套 2–3 页）**：留白 `50%–65%`，≤ 55 字，0 框，0 线，单一巨字/大片统治舞台。
  - **中 · `anchor`（视觉锚点页，每套 2 页）**：留白 `40%–50%`，≤ 95 字，0 框，1 张大片 + 1 列无框齐整短要点（≤3 条）。
  - **繁在图、简在框 · `dense`（精工可视化/解析页，每套 3–4 页）**：留白 `35%–45%`，≤ 145 字，0–2 框——用高保真无框精工 SVG 可视化承载信息丰富度，外层只留主标题 + 1 句洞察 + 2–3 条无框短要点（每条 ≤16 字），绝不堆框、绝不堆线、绝不堆小字。
- **单一主对齐轴 & 光学齐平**：每页锁定清晰主对齐轴（统一左对齐基线，仅居中宣言/发售页居中），相邻模块绝不左右漂移；图标与文字垂直居中；若确有嵌套圆角严格守同心圆角公式（`外圆角 = 内圆角 + 内边距`）。
- **严禁覆盖内置网页字体变量**：直接使用 `var(--loom-font-display)`（标题）、`var(--loom-font-body)`（正文）、`var(--loom-font-mono)`（指标数字/编号/代码），**绝对不要**在 `:root` 里把它们覆写成 `"PingFang SC"` / `"Microsoft YaHei"` / `sans-serif`。
- **精工中文字重纪律（严禁笨重 PPT 700 粗黑体！）**：
  - 中文主标题、展示大字与超大数字默认用 **`font-weight: 400` 或 `500`（常规 / 中等字重）**，靠 **3.5×–5× 巨细字号反差** + 紧凑光学字距（`-0.02em`）+ 舒展多行行高（`1.2–1.32`）+ `text-wrap: balance` 出精致锐度，**严禁把中文大标题和超大数字通通砸成 `700 / 800` 笨重粗黑体**！全页 `≥600` 粗体占比严格 ≤ 25%（只给极少数小号关键词）。
  - 演讲型：页标题 48–60（`400–500`），正文 22–26（`400`），小字 16–18，页脚 13–14，大数字 112–168（`300–500` + `tabular-nums`）。
  - 均衡型：页标题 38–48（`400–500`），正文 18–20（`400`），小字 15–16，页脚 13–14，大数字 84–132（`300–500` + `tabular-nums`）。
  - 传阅型：页标题 32–38（`500`），正文 16–18（`400`），小字 14–15，页脚 12–13，大数字 64–96（`400–500` + `tabular-nums`）。
- 封面主标题 `60–78px`、`font-weight: 400–500`、`letter-spacing: -0.025em`、`line-height: 1.15`；正文无单位行高 **`1.6–1.75`**、单行限宽 `28–38` 字；数字+单位（`42 ms`、`18 dB`、`240 TOPS`）与短词一律加 `white-space: nowrap` 彻底消灭行末孤字。
- 下限：任何文字 ≥12px；页脚以外 ≥14px；正文 ≥16px；标题 : 正文 字号比 ≥ 2.0；每组条目遵守 Cowan ≤ 4 认知预算。
- 每页可见字符上限（汉字计 1，英文字母计 0.5，不含页脚）：演讲型 90、均衡型 170、传阅型 320；封面 40 / 60 / 80。
- **反堆砌文字与零装饰小字铁律（最高优先级，绝不妥协）**：
  - **克制字数、聚焦唯一主角**：每页只表达 **1 个核心结论**，正文单条要点严控 ≤18 字（最多 1–2 行）；**严禁**在一页里同时堆叠多段 3–4 行小论文，也严禁在已有大图或大图表的页面里再塞满多张说明卡片（有图/有图表页只留「主标题 + 1 句核心洞察或 2–3 条极短词组」，把舞台还给画面和留白）。
  - **彻底清除“为了排版硬凑”的装饰性小字**：**严禁**编造无信息增量的英文装饰副标、科幻全大写眉标、中英双语逐行重复翻译、假期刊/档案编号或斜杠元数据条（明确反例：`VOL. 01 // ...`、`SPECIMEN NO. 02`、`BENCHMARK LAB // SPEC V3.4`、`SPECIAL KEYNOTE // 2024`、`01 / ARCHITECTURE`、`FRICTION AUDIT`）。整页除了**最多 1 处简短中文页眉**与**底部 1 处页码**外，其余装饰微标签一律清零！
  - **消灭蚂蚁小字与散乱感**：页脚和 SVG 坐标刻度以外，整页 `<15px` 的零碎微文案数量必须趋近于 0；留白是高级感本身，绝不是“空着必须拿小字/小框填满的洞”。
  - **右下角控制胶囊安全区**：底部页脚右侧必须留净至少 `200px` 空白（不要把页脚文字排到右下角 `x > 1060` 区域），避免被播放器自带的 `PREV X / N NEXT` 胶囊遮挡。

## 3. 实体高级材质、留白感、大片感与彻底禁用廉价磨砂 / AI 味

- **大厂大片感 5 条物理铁律（Apple / Polestar / Leica / Dieter Rams / Pentagram 标准）**：
  1. **实体高级材质，彻底禁用廉价磨砂玻璃与脏灰半透暗卡（一票否决）**：
     - **绝对禁止** `backdrop-filter: blur(...)` 假毛玻璃、**绝对禁止**半透明脏灰圆角卡片（如 `background: rgba(255,255,255,0.03–0.08)` 配细圆角边框）以及在卡片背后垫一团模糊蓝/紫/红光晕！这种“廉价暗黑磨砂玻璃卡”是低端 AI 模板最明显的标志。
     - **只允许两种真正高级的大厂表面语言**：
       - **首选 · 0 边框纯排印 + 1px 极细结构线**：像 Apple Keynote / Polestar 那样直接把精致排印、实拍大片或极净图表落在纯黑 `#0A0A0A` 或暖纸白 `#F6F5F0` 底面上，靠 **2×–3× 间距亲密性** 与 **1px 发丝水平/垂直结构线** 分组，**根本不画卡片外框**！
       - **次选 · 100% 不透明实色哑光建筑面块（Solid Matte Planes）**：确需大块分区时，用完全不透明的实色哑光色面拼接（如 `#0A0A0A` 底配 `#141415` 实色哑光黑面，或 `#F6F5F0` 暖白配 `#FFFFFF` / `#EAE7DF` 实色纸面，锐利 `0–2px` 建筑倒角、零模糊阴影、零发光描边、零框套框）。
  2. **真留白、少框少线**：每页保留 `35%–60%` 纯净呼吸底面，可见全边框盒子严格 `≤ 2` 个（首选 `0` 个，图表直接落底不套外框），分割线 `≤ 2` 条，行内胶囊标签归零。
  3. **真大片主角感（1 页只打 1 个重锤，打破每页“左文右卡”惯性）**：
     - **摄影/硬件/场景页**：让主体画面占 55%–100% 满幅或半幅出血，文字退居纯净留白区只留 **1 个大标题 + 1 句短副标**（绝不在大片旁再塞参数表和胶囊）。
     - **核心指标/观点页**：让 **1 个 120–180px 精致细/中字重巨型数字**或 **1 句 10–15 字短宣言**统治舞台，周围大片纯黑或暖白呼吸留白。
     - 主动交替 **满幅出血压字 / 居中单一物件 / 通栏上下堆叠 / 满版巨型排字 / 非对称双栏**，绝不连续两页套同一左右骨架。
  4. **纯粹大厂配色（Achromatic First，彻底告别廉价赛博蓝红）**：
     - **90% 纯粹无色偏中性色 + ≤10% 唯一低眩光高级矿物/工业色**：深色发布会用**无色偏纯黑 / 石墨（`#0A0A0A` / `#141415`）**配钛白（`#F4F4F5`）与银灰（`#8E8E93`），浅色画册用**建筑暖白 / 象牙白（`#F6F5F0` / `#FFFFFF`）**配炭墨（`#141413`）；唯一强调色选低眩光高级色（如暖钛铜 `#C97A4B`、克制岩灰蓝 `#6B8CAE`、国际朱红 `#C83E2B`、松墨绿 `#2A5C45`、或极简纯白高反差）。
     - **绝对禁止廉价 AI 荧光配色**：严禁电光青 `#00D4FF`/`#38BDF8`、Tailwind 默认亮蓝 `#3B82F6`/`#0EA5E9`、霓虹红粉 `#F43F5E`/`#FF2E63`、紫蓝渐变、模糊霓虹发光阴影与发蓝深海军底（`#090D16`）！
  5. **直接禁用 AI 味高频装饰陋习（HTML 与 SVG 同样生效）**：
     - **绝对禁用彩色装饰竖条与彩色顶横条**（`border-left` / `border-top` 彩条与 SVG 窄彩条 `<rect>` 一律归零）；
     - **绝对禁用科技方格底纹网格与假状态胶囊**（`ACTIVE / ZERO-LOSS`、`CORE FLOW`、`BENCH`、`LATENCY SENSITIVE` 等一律归零）；
     - **参考里没有的也是决定**：吸收参考图的留白比例、构图切割与巨型字阶，配色 100% 映射为本套 `:root` 实色高级色盘，绝不照抄英文参考图里的英文装饰微标。
- **节奏与版式变化**：相邻两页**必须**换不同构图；整套至少安排 1–2 页强反差极性翻转或满幅大片出血页，并安排 1–2 页留白 ≥ 55% 的极简呼吸页。

## 4. 每页必须有真实视觉锚点（图标 + 数据图表 + 架构图 + 配图）

- **硬禁纯文字/光秃数字线框页**：每一页内容页都必须有一个让人 3 秒看懂的视觉锚点，绝不允许只在空荡画布上孤零零放两个数字或三行纯文字表格。
- **内置开源图标库（自动水合 SVG）**：在架构节点、核心指标、路线阶段、决策清单中主动使用 `<i data-loom-icon="lucide:cpu" data-size="20" data-stroke="1.75"></i>`（整套锁定 1 个图标族，如 `lucide` / `ph` / `tabler` / `ri`，后端自动替换为真 SVG）；图标配微底块（`36×36px` 圆角 8px 强调色 10% 淡底）提升精致度，但严禁满屏彩色圆球图标泛滥，严禁 Emoji 充当图标。**CSS 隔离铁律**：给图表/流程图 `<svg>` 写宽高样式时必须用 `svg[data-loom-chart]` / `svg[data-loom-diagram]` 类选择器，严禁用宽泛的 `.wrapper svg { width: 100% }` 误放大同容器内的图标 `<svg>`。
- **数据页与对比页必做精致内联 `<svg data-loom-chart="1">` 数据图表**：
  - 指标对比、趋势、占比、ROI、预算分配页，必须画出**按真实比例精确绘制的 `<svg data-loom-chart="1">` 数据图**（带基线网格、精确数值柱状图 + 下降/增长箭头与差值标注、环形进度图/仪表盘、瀑布图或趋势折线图），让听众一眼看清量级差距，而不是画一条呆板的单色 div 细条。
  - 架构与流程页，必须画出**带方向箭头连线（`<svg data-loom-diagram="1">`）、节点图标、层间数据流标注的真实架构/流程图**，而不是三行普通列表。
- **严格禁止粗糙手绘假图（SVG 和 CSS DIV 一律禁止）**：
  - 严禁手写 `>120px` 的粗糙 `<svg>` 插画（机器、人物、建筑、风景），**同样严禁用手写 `<svg>` 盲敲地理疆域地图、历史版图、建筑遗址轮廓**，也严禁用一堆 `<div>` 拼盒子/斜切冒充插画！
  - **看实测图片定呈现方式（严禁盲排、严禁盖页脚、严禁盲贴图上标注）**：
    - 必须严格按照后端对真实生成图的像素体检结论（`<slide-image-slot>` / `<slide-1-generated-image-audit>`）来写 CSS，严禁对着不透明白底/灰底图假装透明悬浮，也严禁对着实拍图只羽化一边而露出上下硬切色差边或乱加 45° 黑角斜切！
    - **三条硬底线**：① 同一 `data-loom-img-slot` 本页只能出现 1 次；② 严禁用 `position: absolute` 往 AI 照片/地图上面盲贴地名或器物指向标注（说明文字统一放在图片外侧对齐排版）；③ 图片容器严禁遮挡底部 28px 页脚与页码（`bottom: 64px` 留净或让页脚清晰可读）。
  - 无生图能力时：封面右侧放置**高精工深色核心摘要面板 / 实时指标仪表卡（Executive Brief Card）**——展示本次提案的 2–3 个真实关键指标、迷你趋势图、架构层级摘要与图标锚点，呈现顶级产品发布会质感，绝不画简笔画。

## 5. 内容诚信与反 AI 味红线

- 数字、名称、日期只用用户给的或可查证的；没有就做结构化拆解，必须示意时页内注明「示例数据」。**禁止** `99.9%`、`10,000+`、`+10%`、`张三/李四`、`了解更多`。
- 整套标题同一种语法（推荐结论句）；不写「不是 A，而是 B」式伪洞察；屏上不出现工程黑话或演讲者提示（进 `data-speaker-notes`）。
- 封面有具体钩子，结尾有真结论或清晰拍板清单，不写光秃秃的「谢谢」；封面只有一页。
- 禁：彩色胶囊标签（`border-radius: 999px`）、紫蓝跨色相渐变、渐变文字、霓虹发光阴影、Emoji 图标、波浪背景、外链 unsplash / placehold 图。

## 6. 交付与导出兼容

- **先保 HTML 与 PDF 达到发布会级视觉水准**，再兼顾 PPTX 导出：所有标题、要点、图表数值与标签一律用真实 HTML 文本写出（即使同页有 `<svg>` 图表，核心数字和结论也同时保留在真实 HTML 文本层），确保 PPTX 导出保留完整可编辑文字与准确数值。
- 每个内容模块一个带 `id` 的外层容器；图片必须是工作区文件或 `data:`；动效默认关闭，如启用必须写 `@media (prefers-reduced-motion: reduce)` 且最终态立即可读。

## 7. 舞台外壳（原样复制，不改尺寸与脚本）

```html
<style data-loom-deck-runtime="1">
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0a0d14}
.loom-deck-stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}
.loom-slide{display:none;width:1280px;height:720px;flex:none;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.42);transform-origin:center center}
.loom-slide.is-active{display:block}
.loom-deck-controls{position:fixed;right:20px;bottom:18px;z-index:40;display:inline-flex;align-items:center;gap:6px;padding:5px 8px;border-radius:9999px;background:rgba(15,23,42,.82);color:#fff;font-size:12px}
.loom-deck-controls button{border:0;background:transparent;color:#fff;cursor:pointer;padding:4px 10px;border-radius:9999px;font:inherit}
</style>
<!-- body: <main class="loom-deck-stage"> …sections… </main>
<nav class="loom-deck-controls"><button type="button" data-deck-prev>上一页</button><span data-deck-counter>1 / N</span><button type="button" data-deck-next>下一页</button></nav> -->
<script data-loom-deck-runtime="1">
(function(){var s=[].slice.call(document.querySelectorAll(".loom-slide"));if(!s.length)return;var i=Math.max(0,s.findIndex(function(x){return x.classList.contains("is-active")})),c=document.querySelector("[data-deck-counter]");
function fit(){var k=Math.min((innerWidth||1280)/1280,(innerHeight||720)/720);s.forEach(function(x){x.style.transform="scale("+k+")"})}
function show(n){i=Math.max(0,Math.min(s.length-1,n));s.forEach(function(x,j){x.classList.toggle("is-active",j===i)});if(c)c.textContent=(i+1)+" / "+s.length}
var p=document.querySelector("[data-deck-prev]"),q=document.querySelector("[data-deck-next]");
if(p)p.addEventListener("click",function(){show(i-1)});if(q)q.addEventListener("click",function(){show(i+1)});
addEventListener("keydown",function(e){if(e.key==="ArrowRight"||e.key==="PageDown"||e.key===" ")show(i+1);else if(e.key==="ArrowLeft"||e.key==="PageUp")show(i-1)});
addEventListener("resize",fit);fit();show(i)})();
</script>
```
