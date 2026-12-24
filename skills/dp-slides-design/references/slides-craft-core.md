# 演示文稿舞台排版、密度硬尺与工艺底线（单一真相源）

> 本手册同时作为第 1 页外壳与第 2–N 页并发单页作者的共享工艺核心（保持 Prompt Cache），并约束聊天与画布双端。舞台固定 **1280×720（16:9，1px = 0.75pt，导出 PowerPoint 为 13.33×7.5 英寸）**。

---

## 1. 权限顺序（解开三股力量打架）

1. **`Deck DESIGN.md` 独占视觉皮肤**：底色/极性、`:root` 色盘、字族、圆角、材质与字重决策 100% 听 `Deck DESIGN.md`（若绑定规范明确定义了玻璃态、粗黑海报字、品牌蓝或结构卡片网格，忠实执行，绝不强行洗白）。
2. **本页大纲与内容结构决定版式分区**：按要点数量与角色分出清晰主次，不为了硬套某个壳子把内容撑散或挤爆。
3. **单页参考图仅作工艺启发**：只借其构图比例、图表标注精度与留白节奏，**100% 剥离参考原色与原文字**，绝不抄出空洞的占位列。

---

## 2. 结构合同（第 1 页与第 2–N 页统一遵守）

- 自包含 HTML5：`<head>` 放全部共享 CSS → `<body>` 放 `<main class="loom-deck-stage">` 与按序 `<section class="loom-slide" data-loom-slide="N" data-slide="N" data-slide-title="…" data-slide-role="…" data-slide-archetype="…" data-slide-rhythm="anchor|dense|breathing" data-speaker-notes="…">`（仅第 1 页带 `is-active`）→ `<script>` 放 `</body>` 之前。
- 每页唯一根容器：`<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;…">`，**严禁页内嵌套 `<section>`**（改用 `<div>`）。
- 冻结 `<deck-outline>` 时，页数、顺序、角色与标题锁定，只能润色文案，不得增删页或跨页挪内容。
- 安全边距：左右 **64px**、上下 **56px**（内容区 `1152×608`，扣页脚带后正文可用约 `560px`；演讲型可放宽到 `72px`）。正文栏宽 `560–720px`（展示行最长 `~1000px`），不把一行正文拉满 `1152px`。
- 底栏页脚（页码、出处）固定在底边距内 **28px** 带并标 `data-slide-footer="1"`，**右下角 `x > 1060` 留净 ≥200px** 避让播放控制胶囊。
- 舞台不滚动：纵向高度先算预算（`字号 × 行高 × 行数 + 间距`），超出即精简或拆页，**绝不缩字、压行距或用 `overflow:auto`**。

---

## 3. 场合密度、字号阶梯与排版硬尺

| 维度 | 演讲型 (`speaker`) | 均衡型 (`balanced`) | 传阅型 (`reading`) |
| :--- | :--- | :--- | :--- |
| 每页可见字符上限（不含页脚，汉字=1 / 英文=0.5） | 90 | 170 | 320 |
| 封面可见字符上限 / 内容块上限 | 40 / 3 块 | 60 / 4 块 | 80 / 6 块 |
| 封面主标 / 章节标题 / 页标题（px） | 72–96 / 64–80 / 44–56 | 64–80 / 52–64 / 36–44 | 52–64 / 40–52 / 30–36 |
| 导语 / 正文 / 小字 / 页脚 / 大数字（px） | 28–32 / 26–30 / 20–22 / 14–16 / 120–200 | 22–26 / 20–24 / 16–18 / 13–15 / 88–140 | 18–22 / 16–19 / 14–16 / 12–14 / 60–96 |

- **铁打下限**：全页任何文字 `≥12px`（9pt），页脚外 `≥14px`，正文 `≥16px`；标题:正文字号比 `≥1.4`（封面 `2.5–4×`）；整套锁定 **4–5 档字号**（至多 2 个临时大数字字号），同类页标题位置整套一致。
- **对比度红线**：正文 `≥4.5:1`，`≥24px` 大字 `≥3:1`，低于 `2.2:1` 视为阻断错误；图上文字必须落在图的干净留白区。
- **字体与字重**：直接使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`（含 PowerPoint 兜底中文栈，禁覆写为纯系统字体）。无特别指定时，中文大标题与大数字优先 **`font-weight: 400–500`** 靠字号阶差拉锐度（粗体占比 ≤35%，禁 800–900；仅强海报/设计规范明示时可用 600–700）；正文行高 `1.55–1.7`，标题 `1.15–1.25`，中文标题字距 `0` 到 `-0.01em`；汉字约 1em 宽、英文约 0.55em 宽，语义完整处折行防孤字，数字+单位用 `white-space: nowrap` + `tabular-nums`。
- **空间秩序与三档节奏**：
  - 隐形 12 列栅格、每页 1 条主对齐轴（相邻模块对齐误差 ≤4px）、**1 个视觉主角 + ≤2 个分区**（主视觉/图表 `60%–68%` + 无框排印 `28%–36%`，并列分栏 `align-items: stretch` 顶底齐平）。
  - 3:1 亲密性间距：组内 `6–12px`，同级要点 `24–32px`，标题与主区 `36–48px`。
  - `breathing`（呼吸页）：留白 `50%–65%`，≤55 字，0 框；`anchor`（锚点页）：留白 `40%–50%`，≤95 字，1 主图 + ≤3 短要点；`dense`（信息页）：留白 `35%–45%`，内容区垂直填充 ≥45% 避免空洞，丰富度倾注到无框精工图表而非堆框。

---

## 4. 默认表面工艺与反 AI 味硬红线

- **色盘分工（服从 `Deck DESIGN.md`）**：底色 `60–75%` + 主墨/灰阶 `20–30%` + 单一强调色 `5–10%`；8 个 `:root` 角色（`--bg` / `--surface` / `--ink` / `--ink-2` / `--line` / `--accent` / `--accent-2` / `--on-accent`），正文不写裸十六进制。未绑定特定风格时默认高质感中性色（避免纯 `#000`/`#fff` 死白死黑，避开发蓝深底 `#090D16` 与刺眼荧光青/霓虹紫粉渐变）。
- **克制分组，默认去框**：未获 `Deck DESIGN.md` 明确授权时，禁用 `backdrop-filter: blur` 廉价磨砂暗卡、半透脏灰圆角框、卡片/SVG 左侧或顶部彩色装饰细条、背景满屏 1px 科技方格网、框套框与同页 `≥4` 个同质边框卡；优先「0 边框纯排印 + 1px 发丝线（每页 `≤2` 条）」或「100% 不透明实色哑光面块」。
- **清零装饰与文案噪音**：
  - 禁用成排状态胶囊（`border-radius:999px`）、同页 `≥3` 个圆形序号盘/彩底小圆图标、商业波浪/发光大脑/塑料 3D 球、Emoji 当图标、手绘 `>120px` 粗糙插画 SVG 或 CSS div 拼图、外链 `unsplash.com` / `placehold.co` / `picsum.photos`、页脚水印。
  - 图标统一用 `<i data-loom-icon="lucide:..." data-size="20" data-stroke="1.75"></i>`；图表 CSS 选择器必须限定为 `svg[data-loom-chart]` / `svg[data-loom-diagram]`，严禁宽泛 `.wrapper svg { width: 100% }` 撑爆图标。
  - **大白话与内容诚信**：整套标题同一种语法（禁「不是 A，而是 B」伪洞察）；屏上禁工程黑话、模型名、演讲者提示（进 `data-speaker-notes`）、中文页里硬塞英文科幻眉标（`SPEC V3.4` / `VOL.01 // ...`）或中英逐行重复翻译；真实素材 100% 原样保留，空白示范稿用自然连贯的出版级示例文案（页脚轻标「示例 · 单击可改」），严禁堆满 `〔待填〕` / `请输入` / `Lorem ipsum` / `99.9%` / `张三` / `了解更多`；图表几何必须与数据同比例，无数据不瞎画图。

---

## 5. 舞台外壳（第 1 页原样复制，不改尺寸与脚本）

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
