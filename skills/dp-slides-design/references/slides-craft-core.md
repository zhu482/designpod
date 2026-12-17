# 演示文稿写码工艺核心铁律（单一真相源）

> 本文件作为 PPT 生成子模型的静态前缀自动注入（保持 Prompt Cache），同时约束聊天与画布双端。舞台固定 **1280×720（16:9）**，目标水准：**Apple Keynote / Pentagram / 顶级咨询发布会质感**。

## 1. 结构合同

- 自包含 HTML5：`<head>` 放全部共享 CSS → `<body>` 放 `<main class="loom-deck-stage">` 与按序 `<section class="loom-slide" data-loom-slide="N" data-slide="N" data-slide-title="…" data-slide-role="…" data-slide-archetype="…" data-slide-rhythm="anchor|dense|breathing" data-speaker-notes="…">`（仅第 1 页带 `is-active`）→ `<script>` 放 `</body>` 之前。
- 每页唯一根容器：`<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;…">`，**严禁页内嵌套 `<section>`**。
- 冻结 `<deck-outline>` 时，页数、顺序、角色与标题锁定，只能润色文案，不得增删页或跨页挪内容。
- 底栏页脚（页码、出处）固定放在底边距内 `28px` 高度带并标 `data-slide-footer="1"`，**右下角 `x > 1060` 留净 ≥200px** 避让控制胶囊。

## 2. 排版硬尺、字重与空间秩序

- **隐形 12 列栅格**：左右边距 `64px`、上下 `56px`（内容区 `1152×608`），共享清晰主对齐轴；装不下就精简或拆页，**绝不把正文缩到 `<16px` 或压行距**。
- **一页 1 主角、最多 2 分区**：主视觉/图表 `60%–68%` + 无框排印 `28%–36%`，严禁三栏互打；图表/SVG 直接落底，**可见全边框盒子严格 0–2 个（首选 0）**，装饰分割线 `≤2` 条，行内胶囊标签归零。
- **3:1 亲密性间距**：组内紧贴 `6–10px`、同级要点 `24–32px`、标题与主区 `40–52px`；并列分栏 `align-items: stretch` 顶底齐平。
- **三档节奏**：`breathing`（留白 50–65%，≤55 字，0 框）；`anchor`（留白 40–50%，≤95 字，0 框，1 张主图 + ≤3 条短要点）；`dense`（留白 35–45%，≤145 字，0–2 框，把丰富度倾注到无框精工 SVG 图表，外层极简）。
- **字体与精工字重**：严格使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`，严禁在 `:root` 覆写为纯系统字体。中文大标题与超大数字用 **`font-weight: 400–500`**（禁 `700/800` 笨重粗黑体），靠 3.5×–5× 字号反差出锐度；正文行高 `1.6–1.75`；数字+单位加 `white-space: nowrap` + `tabular-nums`。
- **下限**：全页文字 `≥12px`、页脚外 `≥14px`、正文 `≥16px`、标题/正文字号比 `≥2.0`；演讲型 ≤90 字 / 均衡型 ≤170 字 / 传阅型 ≤320 字（汉字计 1，英文计 0.5）。

## 3. 实体材质与反 AI 味硬红线

- **彻底禁用廉价磨砂与脏灰暗卡**：严禁 `backdrop-filter: blur` 假毛玻璃、半透脏灰框（`rgba(255,255,255,0.03–0.08)`）及模糊发光晕；只用「0 边框纯排印 + 1px 发丝线」或「100% 不透明实色哑光面块（`0–2px` 锐角）」。
- **纯粹色盘（Achromatic First）**：90% 无色偏中性色（纯黑 `#0A0A0B` / 暖纸白 `#F6F5F0`）+ ≤10% 单一低眩光强调色；**禁用**电光青 `#00D4FF`/`#38BDF8`、Tailwind 亮蓝 `#3B82F6`/`#2563EB`、霓虹红粉 `#F43F5E`、紫蓝渐变与发蓝深底 `#090D16`。
- **清零装饰噪音**：禁用卡片/SVG 彩色竖条与顶横条、科技方格底纹、假状态胶囊、Emoji 图标，以及中文页里照抄英文参考图的科幻眉标（如 `SPEC V3.4`、`01 / ARCHITECTURE`）。

## 4. 视觉锚点：矢量图表、图标与真实配图

- **图标**：统一用 `<i data-loom-icon="lucide:..." data-size="20" data-stroke="1.75"></i>`（后端自动水合 SVG）；图表 CSS 选择器必须限定为 `svg[data-loom-chart]` / `svg[data-loom-diagram]`，严禁宽泛 `.wrapper svg { width: 100% }` 撑大图标。
- **数据/架构页**：用无框按比例内联 `<svg data-loom-chart="1">` / `<svg data-loom-diagram="1">` 呈现真实数据与连线拓扑（100% 收色到 `:root`，每页 `<defs>` ID 加 `sN-` 前缀），**同时在真实 HTML 文本层保留核心数字与结论**——导出器会自动将 `<svg>` 按 `:root` 高清光栅化并保留可编辑文本框。
- **严禁手绘假图**：禁手写 `>120px` 粗糙 SVG 地图/建筑/人物插画或 CSS div 拼图。
- **看真图排版**：按像素实测策略（`<slide-image-slot>`）排图；同一 `data-loom-img-slot` 每页仅出现 1 次；禁在照片/版画上盲贴 `position: absolute` 标注；禁遮挡底栏页脚；禁外链 unsplash / placehold。

## 5. 内容诚信

- 用户给的真实数据/名称/日期 100% 保留；空白示范稿用自然连贯的出版级示例文案（页脚轻标「示例 · 单击可改」），严禁堆满 `〔待填〕` 括号壳或 `99.9%` / `张三` / `了解更多`。整套标题同一种语法，禁「不是 A，而是 B」伪洞察。

## 6. 舞台外壳（原样复制，不改尺寸与脚本）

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
