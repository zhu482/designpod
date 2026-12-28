# 演示文稿配图协议、自适应动效与全保真导出规范

> 统一收口配图数量/标签写法、动效与全保真 PPTX/PDF 导出口径，彻底消除跨文档矛盾。

---

## 1. 配图边界与数量（1 页 1 主视觉介质）

- **真实素材优先**：用户或个人资产库已有真实 Logo、产品截图、实拍照片时，**0ms 原样直填**，不重画不替代；需要产品界面但缺截图时，留素白占位框居中浅灰字「产品截图待补」，不画假界面；不捏造真人脸、不重画他人商标、不把 AI 图谎称「实拍」。
- **与 SVG 严格互斥**：数据图表、系统架构、流程拓扑、四象限与时间轴页走矢量 SVG，**不塞配图**；封面、章节、叙事/案例/器物/遗址页才用配图。
- **动态张数口径（与后端一致）**：短稿（≤11 页）**3–5 张**；长稿（12–30 页）按页数约 45% 动态扩展，上限 **10 张**。**同一 `data-loom-img-slot` 在同一页严禁出现两次**。
- **镜头轮换**：全套配图在「全景 / 细节特写 / 正上方俯视 / 孤体留白 / 主角动作 / 暗调氛围」间轮换，相邻配图页不重复镜头，至少一页无地平线；若第 2 页起延续同一件物理产品/建筑的不同角度，标记 `followsHeroSubject: true` 保持外观一致。

---

## 2. 统一 HTML 配图槽位与 5 种高定形态

**统一用 `<img ... />` 标签**（不再混用 `<div>` 槽位，避免破坏抠图与融边样式）：

- **前置已就绪槽位**：`<img data-loom-img-slot="deck-slide-N" data-loom-treatment="..." alt="..." style="width:100%;height:100%;object-fit:cover|contain;display:block;" />`
- **流式实时声明槽位**：`<img data-loom-image-prompt="主体、材质、光线、景别描述（画内零文字零水印）" data-loom-treatment="..." data-loom-aspect="16:9|4:3|1:1" data-loom-safe-zone="left-50|right-50|edge-frame|..." data-loom-bg-hex="#..." alt="..." style="width:100%;height:100%;object-fit:cover|contain;display:block;" />`

整套至少混用 **2–3 种**形态，拒绝清一色 1px 矩形方框：
1. **`cutout`（透明前景悬浮）**：加 `data-loom-cutout="true"`，`object-fit: contain`，去外框并由生图模型原生透明底或同底四边羽化融底，底部用独立静态 `radial-gradient` 接触影落地（禁在动效层叠加耗性能的 `filter: drop-shadow`）。
2. **`layered-depth`（前后分层叠压）**：底景 `z:1` → 可编辑巨型标题 `z:2` → 前景透明抠图主体 `z:3`（`pointer-events:none; object-fit:contain`）轻压字缘。
3. **`seamless-bleed`（同底融边出血）**：加 `data-loom-bg-hex` + `data-loom-safe-zone`，贴死画布对应边并用平滑 `mask-image` 羽化融进底色，零边框硬切口。
4. **`editorial-shape`（建筑感非矩形画幅）**：拱门、胶囊、切角 `clip-path` 或半屏纯出血。
5. **`illustrated-plate`（版画/器物/建筑图版）**：同底色极简版画融底，**说明文字一律放图外侧结构化排版，严禁在图上盲贴 `position: absolute` 覆盖文字**。

> **配图提示词 6 要素**：参考图继承点 + 锁定媒介画风 + 正在发生的画面（主体位置/体量/光线）+ 构图静区 + 画内零文字零水印 + 干净基线（不把字号/边距百分比写进生图提示词）。严禁遮挡底部 28px 页脚。

---

## 3. 自适应动效与 Z 轴景深

- 后端根据 `Deck DESIGN.md` 材质/极性/排印特征、场合密度与用户指令**自动匹配动效档位**（不写死依赖 6 个中文流派名）：
  - **`keynote`**：发布/高冲击主题 — 480ms 错落入场 + 图片微缩放落定 + SVG 路径描绘 + 核心大数字平滑滚动。
  - **`editorial`**：画册/社论/静奢主题 — 540ms 静谧浮现（7px 轻移 + 图片静落），关闭跳动滚数。
  - **`precision`**：工程/财报/极简网格 — 320ms 利落微动（5px 轻移 + 路径描绘 + 精准读数）。
  - **`none`**：用户要求纯静态，或处于打印 / PPTX 导出 / `prefers-reduced-motion` / 无头审计（`data-loom-audit="1"`）时，自动锁定 `opacity: 1; transform: none;`，零不可见死坑。
- Z 轴景深（`data-loom-z-bg` / `data-loom-z-fg`）仅用于已验证透明 RGBA 主体，满出血实拍不硬抠。

---

## 4. 全保真 PPTX / PDF 导出规则（画布与对话工具一致）

画布导出按钮与对话工具 `loom_slides(action: "export", format: "pptx" | "pdf")` 均基于真实渲染的 1280×720 DOM 坐标导出：

| 页面元素 | 导出结果 |
| :--- | :--- |
| 带背景色/描边的容器 | 原生矩形 / 圆角矩形形状（保留填充色、透明度、边框与坐标） |
| 真实 HTML 文字叶子节点 | **可编辑文本框**（保留坐标、字号 `px × 0.75 = pt`、颜色、对齐、粗斜体与 PowerPoint 兜底字体） |
| `<img>` | 原位高清图片 |
| `<svg>`（图表/架构/图标） | **自动解析 `:root` 变量并高清光栅化为透明 PNG 原位嵌入** |
| `data-speaker-notes` | 原生 PowerPoint 演讲者备注 |

**导出友好约定**：
- **核心文字必须留在 HTML 文本层**：即使页面有 `<svg>` 图表，主标题、结论与关键指标也用真实 HTML 文本排布，确保进 PPTX 后可直接双击改字。
- **避开不可导出的纯视觉依赖**：关键内容不用 `background-image`（改用 `<img>`）、`<canvas>` 或 `<video>`；不依赖 `mix-blend-mode` / 阴影 / 文字渐变承载可读性。
- **结构整洁**：一段话用一个 `<p>`（段内强调用 `<span>`/`<strong>`，不把一句话拆成并排碎片）；关键模块外层带 `id` 便于定位单页精修；最小字号 ≥12px（9pt），防止 PowerPoint 强行放大错位；`<img>` 必须用工作区真实文件或 `data:`，严禁外链。
