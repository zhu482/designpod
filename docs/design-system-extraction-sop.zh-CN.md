# 设计系统自动化提取与产出规范（v2.4 · 可视化全兼容 + 质感考究与 PRD 泛化定版）

> 本文档定义了一套工业级、经**多模态高复杂度案例“提取 → 可视化设计系统卡片直出 → 独立盲测子代理反推与跨 PRD 泛化生页 → 视觉盲审 → 规则修复复测”全闭环打磨**的**设计系统（Design System）自动化提取与产出规范**。
> 核心路线：**「全模态极速预处理 + 多模态视觉 AI 强 Schema 合成（纯扁平核心兼容可视化渲染 + 独立质感/考究度/按需配方扩展）+ 毫秒级对比度与结构自愈编译」**。
> 最终产出的 `DESIGN.md` 同时满足三大目标：**100% 无缝转成可视化设计系统卡片**、**精准还原原参考品类的设计师手调质感**、**直接赋能任意全新 PRD 泛化出同款高级页面**。

---

## 核心原则

1. **以真实渲染结果为准，不猜源码类名**
   所有样式必须来自无头浏览器或当前会话页面渲染稳定后的 `getComputedStyle`、`getBoundingClientRect()` 与 `document.fonts` 实际已加载字体状态。
2. **三维权重与置信度打分，过滤杂色噪点**
   同时统计**像素面积权重 × 节点频次权重 × CSS 属性用途分布**（用于文字 / 背景 / 边框 / 填充），剥离一次性样式与配图杂色，并输出每个 Token 的置信度分数。
3. **双速分层采集，兼顾即时体验与整站完整度**
   默认在当前已打开页面走 **8 秒快速就地提取**（直接复用已登录会话，天然穿透登录墙）；需要整站深度沉淀时再启用 **多路由 × 3 断点 × Light/Dark 深度提取**。
4. **程序定数值，视觉定语义与范式**
   精确色号、字阶、圆角、阴影与悬停差值全由程序测量；多模态视觉模型只做它最擅长的事——甄别真主色、提炼光晕/毛玻璃等表面质感、总结配图装帧规则、提炼产品独有的核心交互范式与正反禁忌；缺失色值用 OKLCH 受控推导并明确标记 `measured`（实测）或 `derived`（推导补全）。
5. **单一事实来源（SSOT）与闭环门禁**
   所有采集与视觉定调先汇聚成一份结构化规范数据，再确定性编译为标准的 **YAML 嵌入式 `DESIGN.md`**、`tokens.css` 与活体组件样张，通过对比度、字体回退与视觉一致性校验后方可交付。

---

## 一、完整提取维度标准（13 大核心维度）

### 1. 色彩系统、双极性映射与氛围渐变（Colors & Gradients）
* **中性表面灰阶**：画布底色（`background`）、低层容器（`surface-container-low`）、卡片表面（`surface`）、常规/高阶容器（`surface-container` / `surface-container-high`）、描边（`outline` / `outline-variant`）及多级文字色。
* **成对前背景色（Pairing Tokens）**：每个表面与功能角色强制成对绑定（如 `primary / on-primary`、`secondary / on-secondary`、`error / on-error`、`success / on-success`、`warning / on-warning`），从源头消灭“文字放底色上看不清”。
* **品牌、多色 Bento 表面与装饰色**：高对比操作主色、多色块 Bento 仪表盘的**功能性表面扩展色（`surface-accents`）**（如薰衣草卡底 `#C7B9F9`、鼠尾草绿卡底 `#DAEEBD`、反转黑曜石卡底 `#141418`），以及仅用于装饰/氛围的低饱和点缀色。
* **氛围与数据可视化渐变（Gradients）**：显式抓取 Hero 光晕/光线渐变、高光黑曜石胶囊纵渐变，以及细条进度/环形图的 **Data-Viz 微渐变**，同时注明表面颗粒噪点（Grain）与使用边界。
* **双极性 1:1 对称映射**：`light` 与 `dark` 两套映射保持完全对称的键名（含 `success / warning / error` 状态色）；目标站点若仅支持单色，可按需推导对侧主题并标注 `derived`。
* **Alpha 真实底色合成**：对半透明玻璃态表面，沿祖先链自底向上合成最终可见底色，再算对比度。

### 2. 排版、真实生效字体与替代回退链（Typography）
* **字体四元组**：每个层级明确 `fontFamily`（实测生效主字体）、`substitute`（当原字体为商业授权字体时提供免费开源/系统替代，如 `Poppins -> Manrope`）、`fallback`（明确中英文混排系统回退链，如 `PingFang SC, Microsoft YaHei, sans-serif`）以及来源状态（已加载 vs 回退）。
* **完整字阶层级**：按实际视觉占比归并出 `display-md`、`headline-lg`、`headline-md`、`title-md`、`body-md`、`body-sm`、`label-lg`、`label-sm`、`mono-sm`（桌面与移动端关键差异同步保留）。
* **微观排版属性**：精确记录 `fontSize`、`fontWeight`、`lineHeight`、`letterSpacing`（含负字距收紧规则）、大小写规则（Title Case / Sentence case / Uppercase）及等宽数字（`tabular-nums`）。

### 3. 表面层级与海拔（Elevation & Depth）
* **Surface Level 0–4 分级表**：按实际 Z 轴层级列出画布层、主卡片层、交互控件层、特色氛围框、悬浮工具层及其对应色值与用途。
* **深度秩序规则**：明确哪些层靠底色差区分、哪些层靠悬浮投影区分，以及焦点环（Focus Ring）层级。

### 4. 质感与表面工艺（Materials & Surface Craft · 独立必选大类）
> 盲测证实：结构与色号全对时，决定页面像“设计师手调作品”还是“廉价塑料 Demo”的分水岭在于是否把表面材质、光线与边缘工艺写成可执行参数。

* **核心材质定调（Archetype）**：锁定界面主材质家族，如 `frosted-architectural-glass`（建筑磨砂玻璃）、`ethereal-mist-and-obsidian`（雾面纸感 + 漆面黑曜石）、`matte-dark-metal-beams`（哑光暗黑金属 + 光束）、`editorial-flat-hairline`（印刷感极细线扁平）。
* **底板微纹理与环境光氛（Ground & Ambient Light）**：精确记录底板是否带 `24px` 极细点阵、细胶片颗粒噪点（`1%–3%` 透明度）、柔和工作室方向光洗底（明确亮部/暗部朝向与色温），还是纯雾感纸面。
* **通透度与景深层次（Glass & Optical Depth）**：记录磨砂表面的半透明浓度（`alpha`）、模糊柔和度（`backdrop-filter: blur() saturate()`），以及**前中后多层平面叠加时的景深虚实差**（如前景浮窗清晰高透白，后景底板略低对比/柔化退后）。
* **边缘收口与高光工艺（Edge & Specular Craft）**：
  * **外收口线**：区分极细冷灰发丝线（`0.5px/1px`）、双向受光渐变玻璃切边（左上亮白、右下微灰）。
  * **内发光与漆面高光**：明确记录玻璃内白边（`inset 0 1px 0 rgba(255,255,255,0.88)`）或深色黑曜石按钮的顶边漆面反光（`inset 0 1px 0 rgba(255,255,255,0.26)` + 纵深微渐变）。
* **多层手工光影配方（Multi-Layer Shadow Craft）**：严禁只写单层死黑 `rgba(0,0,0,0.15)`。强制拆出「贴底接触影（短距低散射）+ 大范围漫反射环境影（宽距柔散射）」，且阴影色必须带表面环境色倾向（如冷薰衣草灰或深蓝黑）。
* **图标与局部视觉件材质（Asset & Icon Finish）**：明确核心装饰图形、微图标与卡片配图的材质工艺（如：柔雾 3D 珠光微件 / 极细单色线性 `1.25px–1.5px` / 无硬黑框的柔和影棚配图），并标注哪些高精细度视觉锚点（星芒徽标、柔雾 3D 图标、真人对比照）在生产链路中优先走生图资产而非粗糙简笔画。

### 5. 空间架构、密度与留白克制预算（Layout, Spacing & Restraint Budget）
* **基数与密度评级**：计算高频间距最大公约数确定 `4px` 或 `8px` 基准网格，并判定整体信息密度档位（`compact` / `comfortable` / `airy`）。
* **统一间距比例尺**：序列化标准间距 Token（`gutter-xs` ~ `gutter-xl`、`section`、`page-margin`、`page-max-width`）。
* **留白与克制预算（Restraint Budget）**：显式规定单屏/单卡最低留白占比（如 `>= 42%`）、单卡最大指标/文案行数上限（防止 AI 把轻盈卡片塞成密密麻麻的数据表）、顶栏克制原则（原设计无顶栏状态条时严禁自行加塞胶囊堆砌），以及胶囊按钮/导航标签强制单行不折行（`nowrap`）。
* **App Shell 与页面节奏**：测量顶栏高度、侧边栏展开/收起宽度、主内容区最大宽度、悬浮工具栏/输入框定位方式，以及营销页与工作台各自的留白节奏。
* **Z-index 层级栈与断点规则**：记录 Desktop（`1440px`）、Tablet（`768px`）、Mobile（`390px`）的栏数坍缩、导航折叠与字号缩放。

### 6. 形状与元素级圆角映射（Shapes & Element Radii）
* **通用圆角阶梯**：`sm`、`DEFAULT`、`md`、`lg`、`xl`、`full（9999px）`。
* **元素级精确映射**：明确不同零件对应哪一档圆角（如 `cards`、`buttons`、`inputs`、`images`、`avatars/squircle`、`navigation`、`pills`），避免生成时把卡片圆角错套到按钮上。
* **同心圆角规律**：记录外容器与内嵌图片/投喂区的圆角递减关系（如外框 `24px`、内层 `12px`）。

### 7. 动效与全状态交互差（Motion & Interactive States）
* **全状态样式差（State Diff）**：主动探测 Default、`:hover`、`:focus-visible`、`:active`、`:disabled`、Selected/Error 态的背景、文字、描边与投影变化。
* **Focus Ring 规范**：焦点环颜色、宽度、偏移量。
* **微交互时序**：提取 `state-change`（如 `120ms ease-out`）、`surface-enter`（如 `240ms cubic-bezier(0.2, 0, 0, 1)`）与 `surface-exit`（如 `150ms cubic-bezier(0.3, 0, 1, 1)`），并约束仅动画化 `transform / opacity / color`。

### 8. 标志性组件配方与核心交互范式（Signature Components & Patterns）
* **标志性命名组件（Signature Components）**：不只提取通用 Button/Card，而是针对目标站点提炼 5–8 个最具辨识度的命名组件（如 *Electric Signal CTA*、*Pastel Showcase Frame*、*Frosted Capsule Toolbar*），每个用 **2 句精确配方**定义：角色定位 + 背景/文字/边框色 + 字阶 + 圆角 + 内边距。
* **核心交互范式（Interaction Matrix）**：总结目标产品的核心状态机（如“空/满态 × 静止/选中工具栏/展开输入态”或“三栏对话/侧栏检视器”），让 AI 复刻神韵而不止于像素表面。
* **基础原子组件状态**：补充常规 Button、Input、Select、Modal、Toast 的尺寸高度对齐（如 `36px`/`40px`）与状态表现。

### 9. 视觉媒体、配图装帧与图标系统（Imagery & Iconography）
* **配图与截图装帧规则**：记录网站怎么展示产品截图或配图（例如：是满铺裁切、还是嵌在 `24px` 圆角柔色外框内无阴影展示；文字压图时是否带暗色 Scrim 渐变遮罩）。
* **图标、品牌资产与零 Emoji 铁律**：明确图标线性 vs 面性、统一 `viewBox` 与 `stroke-width`、是否包裹圆形柔色底托；**严禁在规范与反推页面中使用彩色系统 Emoji（如 📅、💰）替代界面线性图标**；顺手提取 Logo SVG、Favicon 与关键图形材质语气（如 3D 柔雾微插画 vs 极简线框）。

### 10. 语调、微文案与状态兜底（Voice & Content Strategy）
* **语言与语气**：主语言（如简中 `zh-CN` / 英文）、专业度与情绪性格、按钮字数约束（如中文动作词 2–4 字）。
* **格式与兜底范式**：数字/比例展示格式（如 `1:1 · 2K`）、超长截断策略，以及 Empty State（空状态指引）、Loading（骨架屏 vs Spinner）、Error（行内 vs 全局通知）统一范式。

### 11. 无障碍合规基线（Accessibility Baseline）
* **对比度门禁**：所有配对组合在合成真实底色后，正文文本对比度 $\ge 4.5:1$（WCAG AA），大字（$\ge 18\text{px}$ 粗体或 $\ge 24\text{px}$）及关键 UI 边框/图标 $\ge 3.0:1$。
* **可点击热区**：核心交互控件最小点击热区桌面端 $\ge 32\times 32\text{px}$，移动端 $\ge 44\times 44\text{px}$。

### 12. 集中式正反例与负向约束（Do's & Don'ts）
* 单独设章输出可直接指导 AI 编码的 **Do（推荐做法）** 与 **Don't（严禁踩坑）**，每条必须带明确色号或像素数值（例如：“禁止用纯黑 `#000000` 做主背景；禁止给展示卡片加重阴影；严禁将高饱和强调色大面积铺作区块背景”）。

### 13. 置信度与溯源元数据（Confidence & Provenance）
* 记录采样 URL、采集模式（`quick` / `deep`）、采样视口、采样时间戳，以及每组色板/字体中哪些是 `measured` 实测高置信度值、哪些是 `derived` 推导补全值。

---

## 二、标准产出契约：目标 `DESIGN.md` 格式规范

为实现**「人可直接阅读审美原则、AI 可直接解析遵循、工程工具可直接编译导出样式文件」**的三重目标，最终交付的 `DESIGN.md` 严格采用 **YAML Frontmatter + 章节叙述正文 + 章节内嵌 YAML Token 块** 的标准结构。

> **重要约束**：不要让 AI 直接凭空拼凑多份彼此矛盾的文件。必须先由采集与校准流程生成统一的**规范结构化对象（Spec IR）**，再由模板引擎确定性渲染下述 `DESIGN.md` 以及派生的 `tokens.css` / `design-tokens.json` / `components/*.html`。

### 标准 `DESIGN.md` 输出模板（100% 兼容可视化设计系统卡片 + 独立扩展章节）

> **可视化兼容铁律**：`colors`（除 `light` / `dark` 外的顶层键）、`spacing`、`rounded` 三个基础 YAML 块必须保持**纯扁平 `key: value` 结构**，严禁在内部夹带多层嵌套子对象，确保设计系统可视化卡片渲染器 100% 无缝解析出全部色卡、渐变卡、字体预览、标尺与组件样张；所有进阶的**质感工艺、考究度数值纪律、元素级圆角映射、按需组件配方**统一放入独立扩展章节（`## Materials & Surface Craft` 与 `## Composition, Iconography & Craft Rules`）。

```markdown
---
name: "<设计系统名称>"
description: "<一句话概括视觉性格、氛围定调与核心配色/材质组合>"
source: "<采样页面 URL 或产品名称>"
captureMode: "quick | deep"
density: "compact | comfortable | airy"
confidence: 0.94
---

## Overview

<2~3 句概括目标产品适用的工作流/场景、核心视觉哲学、空间层级手法（如冷静雾感底色 + 纯白悬浮卡片 / 极暗面板 + 0.5px 细线）、主交互锚点以及点缀色克制原则。>

## Colors

<说明中性灰阶如何区分画布、容器与边框，强调所有表面与文字均采用 `X / on-X` 成对映射；说明装饰色与氛围渐变的严格使用边界。>

```yaml
colors:
  # 顶层装饰色、语义快捷色与渐变均为单层扁平字符串（100% 兼容可视化色板网格）
  accent-lavender: "#C7BEDB"
  accent-apricot: "#F0B699"
  accent-tint: "#F4F2F7"
  gradient-ambient: "radial-gradient(circle, rgba(199,190,219,0.22), rgba(240,182,153,0.16))"
  gradient-obsidian: "linear-gradient(180deg, #2D333E 0%, #161B23 42%, #0C1218 100%)"

  # 浅色主题（与 dark 保持 1:1 对称键名）
  light:
    primary: "#141518"
    on-primary: "#FFFFFF"
    primary-container: "#26282E"
    on-primary-container: "#FFFFFF"
    secondary: "#6C7078"
    on-secondary: "#FFFFFF"
    secondary-container: "#ECEEF1"
    on-secondary-container: "#141518"
    success: "#2E9E5B"
    on-success: "#FFFFFF"
    success-container: "#E8F6ED"
    on-success-container: "#14532D"
    warning: "#C47000"
    on-warning: "#FFFFFF"
    warning-container: "#FEF3C7"
    on-warning-container: "#78350F"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F5F5F7"
    on-background: "#141518"
    surface: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F5F5F7"
    surface-container: "#EFEFF2"
    surface-container-high: "#E6E7EB"
    on-surface: "#141518"
    on-surface-variant: "#5B5E66"
    outline: "#8E929B"
    outline-variant: "#E6E7EB"

  # 深色主题（1:1 对称映射；若原站无深色模式则标明 derived）
  dark:
    primary: "#F5F5F7"
    on-primary: "#141518"
    primary-container: "#2A2C32"
    on-primary-container: "#F5F5F7"
    secondary: "#A8ACB5"
    on-secondary: "#1B1C20"
    secondary-container: "#2C2E34"
    on-secondary-container: "#ECEEF1"
    success: "#4ADE80"
    on-success: "#052E16"
    success-container: "#14532D"
    on-success-container: "#DCFCE7"
    warning: "#FBBF24"
    on-warning: "#451A03"
    warning-container: "#78350F"
    on-warning-container: "#FEF3C7"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#121316"
    on-background: "#F5F5F7"
    surface: "#1A1B1F"
    surface-container-lowest: "#121316"
    surface-container-low: "#1E2025"
    surface-container: "#26282E"
    surface-container-high: "#31343B"
    on-surface: "#F5F5F7"
    on-surface-variant: "#A1A5AE"
    outline: "#757880"
    outline-variant: "#2E3037"
```

## Typography

<说明展示字体、正文字体、等宽字体各自的视觉性格、中英文混排回退链与免费替代字族建议。>

```yaml
typography:
  display-md:
    fontFamily: "Wix Madefor Display"
    substitute: "Plus Jakarta Sans"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 34px
    fontWeight: 600
    lineHeight: 40px
    letterSpacing: -0.68px
  display-md-mobile:
    fontFamily: "Wix Madefor Display"
    substitute: "Plus Jakarta Sans"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.56px
  headline-lg:
    fontFamily: "Wix Madefor Display"
    substitute: "Plus Jakarta Sans"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.44px
  headline-md:
    fontFamily: "Wix Madefor Display"
    substitute: "Plus Jakarta Sans"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.27px
  title-md:
    fontFamily: "Instrument Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.14px
  body-md:
    fontFamily: "Instrument Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Instrument Sans"
    substitute: "Inter"
    fallback: "PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    substitute: "JetBrains Mono"
    fallback: "ui-monospace, SFMono-Regular, monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
```

## Layout & Spacing

<描述页面骨架、栅格与呼吸留白原则，以及 Desktop / Tablet / Mobile 三断点折叠策略。>

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

<阐述表面层级如何靠背板对比、1px 细线、毛玻璃或弥散投影建立秩序，并附上 Surface Level 分级表。>

| Level | Name | Value | Purpose |
| :--- | :--- | :--- | :--- |
| 0 | Background | `#F5F5F7` | 主画布底色与最底层背景 |
| 1 | Surface | `#FFFFFF` | 常规卡片与内容面板 |
| 2 | Container | `#EFEFF2` | 浅分组底块与次级按钮底色 |
| 3 | Floating | `rgba(255,255,255,0.88)` + `blur(12px)` | 悬浮工具栏、上下文胶囊、Popover |

```yaml
elevation:
  flat-border: "0 0 0 1px rgba(20, 21, 24, 0.08)"
  raised: "0 1px 2px rgba(20, 21, 24, 0.04), 0 8px 24px rgba(20, 21, 24, 0.05)"
  floating: "0 2px 6px rgba(20, 21, 24, 0.05), 0 18px 44px rgba(20, 21, 24, 0.09)"
  focus-ring: "0 0 0 2px #FFFFFF, 0 0 0 4px #141518"
```

## Materials & Surface Craft

<描述界面的物理材质定调、底板微纹理/光照方向、磨砂通透与景深层级、外收口与内高光工艺、多层柔影配方，以及局部视觉件/图标的精细材质要求。>

```yaml
materials:
  archetype: "ethereal-mist-and-obsidian"
  ground-texture: "matte alabaster mist with soft top-left studio light wash and 1.2% ultra-fine film grain"
  glass-optics:
    surface-alpha: "0.78–0.90"
    backdrop-blur: "20px"
    backdrop-saturate: "1.35"
    depth-plane-contrast: "foreground panels crisp opaque-silk; recessed backdrop softens slightly"
  edge-specular:
    outer-hairline: "1px solid rgba(20, 21, 24, 0.06)"
    glass-inner-rim: "inset 0 1px 0 rgba(255, 255, 255, 0.85)"
    obsidian-bevel: "linear-gradient(180deg, #292D36 0%, #141518 55%, #0B0C10 100%) + inset 0 1px 0 rgba(255, 255, 255, 0.28)"
  shadow-craft:
    contact-layer: "0 1px 2px rgba(20, 24, 38, 0.05)"
    ambient-layer: "0 14px 36px rgba(20, 24, 38, 0.07)"
    tint-rule: "tint shadows with cool slate-indigo hue; never use muddy single-layer pure black"
  asset-icon-finish:
    ui-icons: "1.5px crisp monochrome outline"
    focal-emblem-and-micro-icons: "iridescent pearlescent 3D-matte finish or generated studio asset; never crude flat square icon boxes"
    media-framing: "borderless 14px soft-rounded editorial photography with zero heavy dark outline"
```

## Shapes

<说明各层元素的圆角尺度与同心递减原则，避免混用圆角尺度。>

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Composition, Iconography & Craft Rules

<设计师级考究度硬参数 + 按 PRD 场景按需取用的精准组件配方：既给死数字让 AI 精准执行，又不把设计系统绑死在单一页面布局上。>

```yaml
craft:
  focal-hierarchy:
    max-display-anchors-per-viewport: 1
    secondary-kpi-size: "16px–20px"
    headline-restraint: "reserve display-md strictly for the single primary hero/focal anchor; never blow up 3+ metrics simultaneously"
  proximity-rhythm:
    intra-group-gap: "8px–12px"
    card-grid-gap: "12px–16px"
    cluster-gap: "28px–44px"
    whitespace-ratio: ">= 44%"
    single-line-controls: true
  element-radii:
    shell: 24px
    cards: 18px
    inputs: 16px
    buttons: 9999px
    images: 14px
    pills: 9999px
  icon-craft:
    nav-icon-style: "soft solid-duotone filled 16px (active #0C1218, inactive #8C919B) | architectural 1.25px hairline"
    focal-icon-size: "32px–36px tilted 3D-matte frosted sculptural finish (never tiny pale 16px flat boxes)"
    required-micro-affordances: "high-contrast count badges, section fold chevrons, subtle list checkboxes or aligned table headers, right-edge subtle timestamps/action chevrons"
    anti-cookie-cutter: "adjacent showcase cards must vary their inner micro-visual/data structure; never paste identical placeholder graphics across 4 cards"
  asset-generation-boundary:
    use-generated-studio-assets-for: "hero iridescent emblems, 3D frosted micro-icons, real human portrait avatars, high-contrast editorial photography"
    never-fake-with-crude-svg: true
```

## Conditional Pattern Recipes & Interaction States

<按 PRD 需求按需取用的精准组件配方（“当页面出现某类模块时，如何按精确数值落地”），替代绑死单页的静态切片描述。>

<先总结目标产品的核心交互范式或状态矩阵；再逐一列出 4~8 个标志性命名组件（每项给精确的底色、字色、边框、字阶、圆角、内边距）及通用按钮/输入框的 Hover / Focus / Disabled 态。>

### <标志性组件 1>
**Role:** <组件在界面中的核心用途>
<用精确的色值、字阶、圆角、内边距和交互态变化描述如何复刻。>

## Motion & Micro-interaction

<说明动效速度档位、允许动画的属性限制，以及核心状态切换的曲线定义。>

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Imagery & Iconography

<描述产品截图/配图的装帧规则（如柔色圆角外框、满铺裁切或渐变遮罩）、图标线性与描边粗细、以及 Logo/图形语气。>

## Voice & Content Strategy

<描述界面文案语调、按钮字数原则、数字排版、截断策略，以及空态/加载/报错的统一兜底写法。>

## Do's & Don'ts

### Do
- <明确可执行的正向规则，必须带色号、间距或字阶参数>

### Don't
- <明确禁止的踩坑行为，防止 AI 生成滑向通用模板风>

## Components

- `components/button.html` — `button-primary`, `button-secondary`, `button-primary-disabled`, `button-icon`, `button-with-icon`
- `components/card.html` — `card-outlined`, `card-filled`, `card-interactive`
- `components/input.html` — `input-default`, `input-focus`, `input-error`, `searchbar-standard`
- `components/typography.html` — `typography-display`, `typography-body`, `typography-label`

## Audit & Provenance

- **Contrast Audit:** <通过率及自动微调修正记录>
- **Font Audit:** <实测加载成功的字体与回退替代声明>
- **Measured vs Derived:** <标明哪些属于网页实测高置信度 Token，哪些为补全对称性而推导>
```

### 同源衍生文件编译规则

| 衍生文件 | 编译源 | 用途 |
| :--- | :--- | :--- |
| `DESIGN.md` | Spec IR | 人机可读总规范（主交付物，直接入设计规范库） |
| `tokens.css` | Spec IR `colors / typography / spacing / rounded / elevation / motion` | 直接注入网页预览或页面搭建的 `:root` / `[data-theme="dark"]` 变量表 |
| `design-tokens.json` | Spec IR | W3C DTCG 兼容结构化数据，供第三方或版本 Diff 工具消费 |
| `components/*.html` | Spec IR + 标志性组件指纹 | 自包含活体组件 HTML 贴纸簿，直接在画布或弹窗中预览真实交互态 |

---

## 三、8 大工程边界场景与解法

| 边界场景 | 常见翻车现象 | 工程解法 |
| :--- | :--- | :--- |
| **1. 登录墙与反爬拦截** | 独立无头爬虫访问工作台类产品直接跳回登录页，只采到登录框 | **复用画布浏览器当前已登录会话**就地注入采集脚本，直接读取工作台真实 DOM 与样式 |
| **2. 多路由偏差** | 只扫营销首页，缺少工作台表格、表单、侧栏规范 | 深度模式下强制抽样 3–5 类路由（首页、工作台、列表、详情/设置），分离全局与局部 Token |
| **3. Shadow DOM 与 iframe** | Web Components 或内嵌应用样式完全漏采 | 遍历 DOM 时递归穿透 `node.shadowRoot` 与同源 `iframe.contentDocument` 合并采集 |
| **4. 伪元素隐藏样式** | 自定义选框、分割线、角标、内高光框全部丢失 | 对可见元素显式采集 `getComputedStyle(el, '::before' / '::after')`（`content !== 'none'`） |
| **5. 半透明与毛玻璃合成** | 直接用子节点带透明度颜色算对比度，结果严重失真 | 沿祖先链自底向上做 Alpha 混色合成真实底色后再算 WCAG，同时保留 `backdropFilter` |
| **6. 商业字体未加载与中文混排失真** | 页面 CSS 写了高级字体，实际渲染已回退或中文落成丑默认字体 | 检测 `document.fonts` 真实状态，未加载则追溯真实字体；并强制补充免费替代字族与中文回退链 |
| **7. 极简界面主色缺失** | 黑白灰极简产品，品牌色只藏在 Logo SVG 或首屏渐变动效里 | UI 控件颜色匮乏时，自动扫描内联 `<svg>` 的 `fill/stroke` 与首屏渐变背景作为品牌色候选 |
| **8. 强噪点污染** | 第三方客服挂件、Cookie 弹窗、代码块高亮把色板染成彩虹 | 预处理阶段剔除不可见节点、已知第三方插件容器、以及 `<pre>/<code>` 语法高亮子节点 |
| **9. 展示图外框（Mockup Bezel）污染** | Dribbble/Behance 等设计图自带大面积灰/渐变展示背景框，直接按外缘取色会把展示框误当 App 画布底色 | 图片取色强制执行**双区对比（外缘 8% 展示框 vs 核心 70% 应用区）**；当两区色差显著时自动剥离外框，只从核心区定画布色与强调色，并用 ≥320×240 分辨率保留毛玻璃极细文字墨色 |
| **10. 现代新色彩格式与 Emoji 字体污染** | Tailwind v4 页面用 `lab()/oklch()` 表达颜色导致正则解析丢采；页面大号装饰 Emoji 抢占 Display 字族；`cubic-bezier(...)` 逗号被误切 | 浏览器端用 1×1 离屏 Canvas 实时转译全部 CSS Color 4 色值；字体采集过滤 Emoji 字体并给 `h1/h2` 10× 权重；缓动曲线用括号感知拆分；等待首屏 `h1` 透明度与模糊度归零后再截图 |
| **11. 中亮高饱和品牌色对比度死锁** | 鲜红（`#E12D48`）、亮橙（`#F16C02`）配纯白和纯黑都略低于 4.5:1，单调前景色永远修不通 | 对比度自愈器支持**双向锚点 + 轻度背景明度微调（≤12%）**，保持品牌色相不变的同时让配对 100% 过关 |

---

## 四、双速 6 阶段端到端提取流程（SOP）

### 双速执行策略

| 模式 | 适用场景 | 采集范围 | 预计耗时 | 典型入口 |
| :--- | :--- | :--- | :--- | :--- |
| **快速模式（Quick）** | 浏览网页看到好设计，随手抽一张规范卡复用 | 当前已登录单页 + 1 套当前视口 + 关键可交互控件 | **约 6–10 秒** | 画布浏览器卡片「提取规范」 |
| **深度模式（Deep）** | 准备完整复刻某产品，需要沉淀入规范库长期使用 | 3–5 类路由 × 3 视口断点 × Light/Dark 双模 + 活体组件 | **约 30–50 秒** | 浏览器大屏「深度提取并入库」 |

### Phase 1：多维环境准备与降噪
1. **选择采样清单**：快速模式直接锁定当前活动页面；深度模式自动发现同站代表性路由并排队采样。
2. **设置视口与主题**：快速模式沿用当前视口并检查是否存在主题切换入口；深度模式依次遍历 `1440×900`、`768×1024`、`390×844` 及 Light/Dark。
3. **等待稳定态并降噪**：等待 `document.fonts.ready` 与首屏静止；隐藏已知 Cookie 弹窗与第三方客服悬浮球。

### Phase 2：深度样式、真实字体与局部视觉快照采集
1. **CSS 变量嗅探**：扫描可读样式表下的 Custom Properties（保留原语义变量名线索）及外部字体声明。
2. **全量计算样式与拓扑采集**：穿透 Shadow DOM 与伪元素，读取视觉样式、排版样式、渐变动效以及 `getBoundingClientRect()` 几何拓扑。
3. **真实字体核验与品牌资产抓取**：核对 `document.fonts` 确认真正生效的字体；抓取 Logo SVG、Favicon 与高频图标特征（线性/面性、`stroke-width`）。
4. **“全页 + 局部切片”双截图**：除整页长图外，自动对 Header、主按钮组、核心表单/卡片区域裁切 2–4 张高分局部特写，让后续视觉识别能看清 1px 描边与质感。

### Phase 3：确定性清洗、三维打分与聚类推导
1. **噪声剔除与三维打分**：排除不可见节点与代码块高亮噪点；统计每个颜色的 **面积权重、频次权重、用途分布（文字/背景/边框/填充）**，生成可信度分数。
2. **Alpha 合成与 OKLCH 感知聚类**：对半透明背景做祖先合成；转入 OKLCH 空间合并肉眼不可分色值（$\Delta E < 2.0$），划分出中性表面、品牌/装饰色、语义状态色。
3. **数值归并**：间距求 GCD 吸附到 4px/8px 网格并判断密度；字阶、圆角与阴影分别归并分桶，记录元素级圆角映射。
4. **受控推导补全**：若原站缺少深色模式或部分语义状态色，按对比度约束在 OKLCH 空间推导对称映射，并显式标记 `derived`。

### Phase 4：结构骨架、交互状态与标志性组件提取
1. **Shell 骨架剥离**：根据 `fixed/sticky`、贴边特征与层级拆出 Topbar、Sidebar、主内容区与悬浮 Dock 规格。
2. **CDP 伪类探测**：使用浏览器调试协议对核心按钮、输入框、导航项强制触发 `:hover`、`:focus-visible`、`:active`、`:disabled`，记录真实状态差与 `transition` 参数。
3. **标志性组件指纹抽取**：基于重复 DOM 子树结构与样式签名，提取 4–8 个站点最具代表性的组件指纹与精确参数，连同常规原子组件参数打包。

### Phase 5：多模态视觉对齐与语义定调（VLM）
将 Phase 3–4 的**量化候选报表**、**整页截图**与**核心控件局部特写**一起交由 VLM，完成 5 项高价值定调，直接填充 Spec IR 的语义槽位：
1. **真伪主色甄别**：对照画面剔除商品图/插画带进来的高频高饱和杂色，锁定真正属于 UI 系统的主色与装饰色。
2. **完整角色命名与成对锁定**：确认 `background / surface / primary / secondary / accent-*` 的精确归属与前背景配对关系。
3. **表面材质与配图装帧总结**：用精确术语描述点阵、光晕、毛玻璃、边框质感，以及截图/配图的装帧框规则与图标语气。
4. **核心交互范式提炼**：总结目标站点最核心的工作区结构与卡片/面板状态流转规律。
5. **正反例与禁忌提炼**：结合反面特征生成带具体色号/数值的 `Do's & Don'ts` 清单。

### Phase 6：SSOT 编译输出与闭环体检门禁
1. **模板编译**：由同一份 Spec IR 一次性生成标准 `DESIGN.md`、`tokens.css`、`design-tokens.json` 以及 `components/*.html` 活体样张。
2. **三项自动化体检门禁**：
   * **对比度门禁**：校验全部 `X / on-X` 及状态色组合，正文不足 4.5:1 或大字/边框不足 3.0:1 时自动在 OKLCH 中微调明度并重算；
   * **结构与字体门禁**：校验全部 YAML 块语法有效、Light/Dark 键名 1:1 对称、商业字体已配开源替代、中文回退链未缺失；
   * **样张回放校验**：使用生成的 `tokens.css` 渲染一份标准化验收样张（涵盖文本层级、表单、卡片、弹窗与深浅切换），无硬编码色值泄漏、无对比度告警后正式落库交付。

---

## 五、交付物自动化验收门禁清单（Checklist）

### 机器硬门禁（必须全部通过）
- [ ] `DESIGN.md` 严格包含约定章节与合法内嵌 YAML 块，`light` 与 `dark` 键名 1:1 完全对称。
- [ ] 所有 `X / on-X` 及 `on-surface` 文字-背景组合均经过 Alpha 合成并满足 WCAG AA（正文 $\ge 4.5:1$、控件 $\ge 3.0:1$）。
- [ ] 所有字体层级均包含真实 `fontFamily`、替代字体 `substitute` 与含中文字体的 `fallback` 回退链。
- [ ] 圆角清单同时包含通用阶梯与 `elements` 元素级精确映射（cards / buttons / inputs / pills / images）。
- [ ] `tokens.css` 与 `components/*.html` 均由同一份 Spec IR 编译产出，零孤立或自相矛盾色值。
- [ ] 已明确区分并记录 `measured`（实测）与 `derived`（推导补全）状态及总体置信度。
- [ ] **正文与 YAML 一致性门禁（盲测新增）**：正文叙述与组件配方中引用的所有 `#HEX` 色号、圆角 `px` 和字阶，必须与对应 YAML 块 100% 严格一致，零“正文写一个值、YAML 写另一个值”的漂移。
- [ ] **布局比例与交互态补齐门禁（盲测新增）**：必须显式写清核心 Shell 栏宽比例（如 `sidebar`、`max-width`、网格列比）、控件 `hover / focus / active` 变色规则、以及背景材质几何形态（`diagonal-ribbons` / `radial-bloom` / `dot-grid` / `hairline-grid`），不留给下游盲猜。
- [ ] **质感、考究度与可视化扁平核心门禁（v2.4 新增）**：`colors`（顶层键）、`spacing`、`rounded` 必须为 100% 纯扁平键值对以无缝驱动可视化设计系统卡片；同时必须包含独立的 `## Materials & Surface Craft`（`materials:` YAML 块）与 `## Composition, Iconography & Craft Rules`（`craft:` YAML 块，覆盖唯一主角字号上限、疏密具体数值、元素圆角映射、Icon 体量分级与微标点、防机械重复、生图资产边界），且组件配方按“条件适用场景”编写以支持跨 PRD 泛化。

### 视觉与规范质量抽检（VLM + 独立盲测生页复核）
- [ ] **双盲反推验货（终极金标准）**：由从未看过原图/原站的独立 AI 仅凭本 `DESIGN.md` 生成一个**不同业务领域**的全新界面；肉眼对比原站，检查视觉基因（色板、材质、布局节奏、组件神韵）是否保持一致，且零溢出、零文字重叠、零彩色 Emoji 冒充图标。
- [ ] 快速模式是否在 10 秒内交付可用结果；需要登录的产品页面是否成功复用当前会话样式。
- [ ] 标志性组件是否给出带精确色号、字阶、圆角和内边距的 2 句话可复现配方，而非空泛形容词。
- [ ] 是否清楚区分“品牌氛围渐变/装饰色”与“功能性按钮/正文色”，且写进 `Do's & Don'ts`。
- [ ] 核心交互范式与配图装帧规则是否准确反映原产品的视觉性格与信息密度。
