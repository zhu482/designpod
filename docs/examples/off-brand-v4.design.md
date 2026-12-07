---
version: "alpha"
schema: "loom.design-system/v4"
name: "OFF+BRAND"
description: "Matte warm-stone gallery canvas (#E5E4E0) paired with 1px hairline rules, 400-weight monumental geometric sans, frameless pastel optical iridescence, concentric dashed orbital drafting lines, and same-tone pill buttons that invert to charcoal (#1D1D1D) on hover."
liveUrl: "https://www.itsoffbrand.com/"
polarity: "light"
motionTier: 3
facets:
  domain: ["创意机构", "品牌官网", "数字工作室"]
  style: ["极简留白", "光学色散", "编辑杂志"]
  layout: ["大字报排印", "全屏沉浸", "非对称画廊"]
  mood: ["浅色", "艺术先锋", "克制精密"]
  pageType: ["品牌故事页", "作品画廊"]
tags: ["极简留白", "光学色散", "大字报排印", "非对称画廊", "艺术先锋", "品牌官网"]

colors:
  background: "#E5E4E0"
  on-background: "#1D1D1D"
  surface: "#E5E4E0"
  surface-container-lowest: "#EFEFEA"
  surface-container-low: "#E5E4E0"
  surface-container: "#DCDAD4"
  surface-container-high: "#2A2A28"
  surface-container-highest: "#1D1D1D"
  on-surface: "#1D1D1D"
  on-surface-variant: "#6B6A66"
  inverse-surface: "#1D1D1D"
  inverse-on-surface: "#E5E4E0"
  primary: "#1D1D1D"
  on-primary: "#E5E4E0"
  primary-hover: "#000000"
  secondary: "#6B6A66"
  on-secondary: "#E5E4E0"
  accent-rose: "#F4B6C2"
  accent-amber: "#F8D866"
  accent-cyan: "#8ECAE6"
  outline: "rgba(29, 29, 29, 0.28)"
  outline-variant: "rgba(111, 111, 111, 0.20)"
  hairline: "rgba(29, 29, 29, 0.14)"
  hairline-dashed: "rgba(29, 29, 29, 0.12)"

typography:
  display-xl:
    fontFamily: "Ataero Retina OB Edition, Space Grotesk, Noto Sans SC, sans-serif"
    fontSize: "76px"
    fontWeight: 400
    lineHeight: 1.02
    letterSpacing: "-0.02em"
  headline-lg:
    fontFamily: "Ataero Retina OB Edition, Space Grotesk, Noto Sans SC, sans-serif"
    fontSize: "52px"
    fontWeight: 400
    lineHeight: 1.08
    letterSpacing: "-0.015em"
  headline-cta:
    fontFamily: "Ataero Retina OB Edition, Space Grotesk, Noto Sans SC, sans-serif"
    fontSize: "24px"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "0.01em"
  body-md:
    fontFamily: "Ataero Retina OB Edition, Inter, PingFang SC, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.52
    letterSpacing: "0.01em"
  label-sm:
    fontFamily: "Ataero Retina OB Edition, Inter, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.30
    letterSpacing: "0.06em"
  mono-xs:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.40
    letterSpacing: "0.05em"

fonts:
  roles:
    display: "Ataero Retina OB Edition"
    body: "Ataero Retina OB Edition"
    mono: "JetBrains Mono"
  faces:
    Ataero Retina OB Edition:
      scripts: ["latin"]
      evidence: ["live-surface-use"]
      distribution: "none-asserted"
      note: "Proprietary custom studio geometric sans observed in live computed styles; slim proportions with tight counters at weight 400."
      substitutes:
        latin:
          family: "Space Grotesk"
          provider: "google"
          label: "substitute — not the brand face"
        han-hans:
          family: "Noto Sans SC"
          provider: "google"
          label: "substitute — not the brand face"
  safeDefaults:
    latin: ["Inter", "Helvetica Neue"]
    han-hans: ["PingFang SC", "Noto Sans SC"]

typesetting:
  han-hans:
    wordBreak: "normal"
    lineBreak: "strict"
    punctuation:
      compression: "none"
      hanging: "allow-end"
    interScriptSpacing: "autospace"
    tracking:
      display: { emMin: -0.025, emMax: -0.015 }
      body: { em: 0.01 }
    leading:
      displayMin: 1.06
      displayMax: 1.12
      bodyMin: 1.60
      bodyMax: 1.72
    numerals: "tabular"
    writingMode: "horizontal-tb"

rounded:
  none: "0px"
  xs: "4px"
  sm: "6px"
  md: "12px"
  lg: "24px"
  full: "9999px"

spacing:
  unit: "8px"
  container-max: "1400px"
  margin-desktop: "40px"
  margin-tablet: "28px"
  margin-mobile: "20px"
  gutter: "20px"
  section-gap: "144px"
  touch-min: "44px"

motion:
  micro:
    duration: "200ms"
    delay: "0ms"
    timingFunction: "ease"
  reveal:
    duration: "1200ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.165, 0.84, 0.44, 1)"
  scroll-parallax:
    duration: "900ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  media-zoom:
    duration: "600ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.165, 0.84, 0.44, 1)"

components:
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-sm}"
    padding: "4px 0"
  button-pill:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    borderColor: "{colors.outline-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.full}"
    height: "48px"
    padding: "0 24px"
  button-pill-hover:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    borderColor: "{colors.primary}"
  button-pill-xl:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    borderColor: "{colors.outline-variant}"
    typography: "{typography.headline-cta}"
    rounded: "{rounded.full}"
    height: "75px"
    padding: "0 36px"
  button-pill-xl-hover:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    borderColor: "{colors.primary}"
  tag-boxed:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    borderColor: "{colors.primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    padding: "2px 10px"
  floating-command-bar:
    backgroundColor: "rgba(29, 29, 29, 0.88)"
    textColor: "{colors.inverse-on-surface}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: "44px"
    padding: "0 16px"
  floating-command-bar-hover:
    backgroundColor: "rgba(29, 29, 29, 0.96)"
  menu-toggle:
    backgroundColor: "rgba(229, 228, 224, 0.82)"
    textColor: "{colors.primary}"
    borderColor: "{colors.outline-variant}"
    rounded: "{rounded.sm}"
    height: "40px"
  work-tile:
    backgroundColor: "transparent"
    rounded: "{rounded.xs}"
    borderColor: "transparent"
  orbital-card:
    backgroundColor: "transparent"
    rounded: "{rounded.md}"
---

## 1. Brand, Style & Voice

该设计体系建立在“高留白哑光画廊（Matte Gallery Minimalism）”与“低饱和光学色散（Soft Iridescent Optics）”的二元对比之上。整站以无涂布暖石灰底面统一空间基底，依靠 `5:1` 极端字号落差、`1px` 实/虚工程线与无框柔焦光影建立建筑秩序，彻底剥离传统软件界面的阴影卡片、彩色功能图标与高密度信息面板。

- **Voice & Tone**: 冷静、自信、克制的策展式陈述口吻；不堆砌形容词、不出现推销感叹号或营销话术。
- **Content Rules**: 首屏仅保留 3–5 词的极简短语（无副标题段落、无数据卖点条）；宣言段严格控制在 3–4 行内；下方叙述拆为两列极窄短段，每段不超过 3–4 行；全部操作与目录文案限 1–3 词，外链附 `↗`、站内跳转附 `->`。

## 2. Colors & Surfaces

色彩遵循 **“80% 哑光暖石画布 + 10% 低饱和柔光色散 + 7% 炭黑排印 + 3% 深色交互锚点”** 的面积配比，拒绝大面积纯白 `#FFFFFF` 铺底与高饱和霓虹纯色。

- **Canvas & Same-Tone Controls (`{colors.background}` / `{colors.surface}`)**: `#E5E4E0` 暖调石膏灰既是全站主底色，也是常规与超大号胶囊按钮的默认底色；按钮仅借 `1px solid {colors.outline-variant}` 极淡边框与底面区分，形成克制的“同色嵌刻”观感。
- **Surface Ladder**: 底面之上仅存在 2 级极微弱明度微调（`#EFEFEA` 极浅提亮、`#DCDAD4` 极轻沉降）与 1 级深炭黑反转层（`#1D1D1D` / `#2A2A28`），层级清晰不浑浊。
- **Ink (`{colors.on-surface}` / `{colors.on-surface-variant}`)**: 核心文字统一使用深炭黑 `#1D1D1D`（相对底面对比度 `13.2:1`），次级元信息、年份与页脚栏头退至中性暖灰 `#6B6A66`（对比度 `4.6:1`）。
- **Brand Gradients & Optical Accents (`accent-rose` / `accent-amber` / `accent-cyan`)**: 暖粉 `#F4B6C2`、淡黄 `#F8D866`、浅青 `#8ECAE6` 绝不用于实心按钮或文字着色，仅以大羽化多层径向/线性渐变出现于三处：① 首屏与间奏的中心柔焦光学体；② 宣言屏右上角斜向渗入的柔和背光；③ 页脚顶部横贯全宽的三色柔和过渡光带（边缘平滑归零至 `rgba(229,228,224,0)`）。
- **Hairlines (`{colors.hairline}` / `{colors.hairline-dashed}`)**: `rgba(29,29,29,0.14)` 实线用于板块横隔，`rgba(29,29,29,0.12)` 虚线用于中后段背景同心圆弧坐标系。

## 3. Typography & CJK Typesetting

### Font Family, Substitutes & Safe Defaults

| Layer | Family | Evidence / Availability | Visual Character & Usage |
| :--- | :--- | :--- | :--- |
| **1. Brand Face** | `Ataero Retina OB Edition` | `live-surface-use` · 商业定制不可分发 | 偏瘦高、字怀紧致、笔画均匀纤细的新派几何无衬线体；`400` 常规字重拉大至 `76px` 依然轻盈锋利 |
| **2. Substitute (Latin)** | `Space Grotesk` (Google Fonts) | `substitute — not the brand face` | 几何骨架与偏高字身最接近原字体；展示标题统一取 `400` 常规字重 |
| **2. Substitute (CJK)** | `Noto Sans SC` 300 / 400 | `substitute — not the brand face` | 保持纤瘦冷峻的现代无衬线轮廓，避免宽胖或 `700+` 粗黑破坏画廊轻盈感 |
| **3. Safe Default** | `Inter`, `Helvetica Neue`, `PingFang SC` | 系统与通用开源兜底 | 欧文优先回退栈确保英文字形、数字与箭头先由拉丁字体渲染，中文再回落至中文字体 |

### Hierarchy

| Token | Size (Latin / CJK) | Weight | Line Height | Letter Spacing | Use |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `{typography.display-xl}` | `76px` / `64–68px` | `400` (`300` CJK) | `1.02` / `1.08` | `-0.02em` | 首屏对角短语、第 2 屏核心宣言块 |
| `{typography.headline-lg}` | `52px` / `44–48px` | `400` | `1.08` / `1.14` | `-0.015em` | 页脚 4 行巨型邀约、轨道能力区主标 |
| `{typography.headline-cta}` | `24px` / `20–22px` | `400` | `1.15` | `0.01em` | 页脚行内超大号 `75px` 胶囊按钮 |
| `{typography.body-md}` | `15px` / `14–15px` | `400` | `1.52` / `1.65` | `0.01em` | 窄栏叙述正文、标准胶囊按钮、双行板块标签 |
| `{typography.label-sm}` | `12px` / `11–12px` | `400` | `1.30` | `0.06em` | 顶栏全大写链接、页脚目录栏头与项、悬浮条提示 |
| `{typography.mono-xs}` | `11px` | `400` | `1.40` | `0.05em` | 作品年份、技术编号、微小上标计数 |

### Typographic Composition & Principles

- **单一字族 + 极端字号比**: 展示与正文同属同一无衬线声音，靠 `5:1` 字号反差（`76px` vs `15px`）而非字重加粗建立层级；展示大字全程守住 `300–400` 轻字重。
- **字距反向对比**: 巨型展示字使用负字距（`-0.02em`）锁紧体块感，而 `11–12px` 微标签使用正字距（`+0.06em`）并全大写，使微元信息清晰独立。
- **大字块版面几何**:
  - **首屏对角短语**: 三段大字横向跨度覆盖视口宽度的 `78%–86%`（左起 ~`7%`，右抵 ~`92%`），以海报级尺度压住画幅，不缩成居中一小团。
  - **宣言块（Section 2）**: 左对齐紧凑矩形字块，占版心 `70%–76%`（`980px–1050px`），**首行固定缩进 `4–6` 字符宽度**形成标志性编辑切口；每行视觉长度紧凑均衡。
- **窄栏正文与垂直间距比**: 宣言大字下方留 `110px–140px` 空地后再排两列极窄正文——左栏占宽 `18%`（定位短语 + 链接），右栏占宽 `28%`（每行严格控制在 `20–26` 汉字 / `38–46ch`）。
- **语种纯粹性**: 单句大标题坚持纯中文或纯英文排印，英文大写仅用于独立角标、字标或技术参数，避免同一句大标题内生硬拼凑半中半英造成基线与密度断裂。

### CJK Typesetting & OpenType

```css
.cjk-editorial {
  text-wrap: balance;                 /* 标题均衡断行，杜绝末行落单孤字 */
  line-break: strict;                 /* 严格执行 W3C CLREQ 避头尾标点禁则 */
  hanging-punctuation: allow-end;     /* 行尾句号/逗号允许轻度悬挂对齐右边线 */
  text-autospace: normal;             /* 中英/数字交界自动保留微间距 */
  font-kerning: auto;
}
.meta-tabular {
  font-variant-numeric: tabular-nums; /* 年份、编号、作品计数等宽对齐 */
}
```

- **光学字号与行高补偿**: 汉字方块视觉满度高于拉丁字母，中文展示标题按英文标称值的 `0.85×–0.90×` 取值（`76px → 64–68px`），行高比英文放宽 `+0.06~+0.12`（展示 `1.08`、正文 `1.65`）。

## 4. Layout & Full-Site Cadence

### Spacing System, Grid & Whitespace Philosophy

- **基础尺度**: `8px` 基准单位；最大版心 `1400px`；桌面外边距 `40px`、平板 `28px`、移动 `20px`；卡片/图幅列间距 `20px`；大段垂直间距 `144px`。
- **留白哲学（Whitespace Philosophy）**: 哑光暖石灰画布本身就是页面的第一主角——全站留白率维持在 `55%–60%` 以上，宁可让整屏只承载一个视觉焦点，也绝不为了填满空间而塞入统计数字条、多列特性卡片或冗余副标题。

### Full-Site Section Anatomy（`0px → 11065px` 实测 8 段节拍）

- **Header（顶栏）**: `56px` 全透明无底色单行固定顶栏，无底线。左侧仅 1 枚纯文字字标，右侧仅 2 条 `11px` 全大写带 `↗` 链接 + 1 颗 `48px` 同色淡框胶囊按钮（`navLinks: 2`）。
- **Section 1 · Hero (`0–900px`)**: `100vh` 无框画廊海报。仅 2 个主体：居中偏右的无边框柔焦光学雕塑 + 对角错落占满画幅的 3 段 `display-xl` 短语，右下角仅落 `SCROLL ↓`。零卡片、零副标题段落、零按钮组、零 KPI 指标条。
- **Section 2 · Manifesto (`900–1820px`)**: 上区为首行缩进的 3–4 行 `display-xl` 紧凑宣言块（右上角无边框渗入暖粉/淡黄径向背光）；下方隔开 `120px+` 空地排 2 列窄栏文字（左定位短语 + `ABOUT US ->`，右 3–4 行说明）。
- **Section 3 · Client Grid (`1820–2399px`)**: 上下 `1px` 发丝线界定。左 20% 放双行异构板块标题（`TRUSTED BY` + `[LEADERS]`），右 80% 为 2 行无底色纯单色客户徽标网格。
- **Section 4 · Featured Work (`2399–5527px`)**: **25% 左侧粘性目录 + 75% 右侧大画幅双列展墙**。左栏仅放板块名、微小上标作品数（`¹¹`）与 `ALL WORK ->` 胶囊按钮；右栏紧排大尺度锐角作品图幅，最右列自然逼近视口边缘。
- **Section 5 · Orbital Capabilities (`5527–6891px`)**: 居中铺设多圈 `1px dashed` 同心轨道虚线环与柔彩核心，十余张 `12px` 圆角能力缩略图沿轨道错落浮现，左下角叠放巨型无衬线标题。
- **Section 6 · Recognitions (`6891–7700px`)**: 极简线性荣誉与奖项列表，以细线与微字阶维持低密度编辑秩序。
- **Section 7 · Visual Interlude (`7764–10399px`)**: 全屏静默视觉间奏——纯暖石灰底面上仅居中单一大尺寸虹彩球体、同心虚线轨道与极简符号；底部以横贯全宽的三色水平柔光带（底角 `24px` 圆角）承接页脚。
- **Section 8 · Footer (`10399–11065px`)**: 55% / 45% 非对称建筑页脚，背景贯穿淡虚线大圆弧。左侧为 4 行 `headline-lg` 邀约标题，并将 `75px` 超大号同色淡框胶囊直接嵌在句子行内；右侧为 3 列极简全大写目录（`SITEMAP / CONNECT / OFFICES / ADMIN`）；右下角以贴底裁切的巨型品牌字标收束全页。

## 5. Elevation, Textures & Micro-Craft

### Depth & Elevation Scale

| Level | Treatment | Use |
| :--- | :--- | :--- |
| `0 (Base)` | `{colors.background}` `#E5E4E0`，无投影、无边框 | 全站画布、标题与正文基底 |
| `1 (Drafting)` | `1px dashed` `{colors.hairline-dashed}` 超大幅同心圆弧线 | 第 5 屏至页脚的隐蔽空间坐标系 |
| `2 (Optical)` | 无边框径向羽化光晕与无框主视觉，零阴影 | 首屏焦点、宣言右上背光、间奏球体与页脚顶光带 |
| `3 (Hairline)` | `1px solid` `{colors.hairline}` / `{colors.outline-variant}` | 板块横线、客户网格、同色淡框胶囊按钮、线框标签 |
| `4 (Floating)` | `rgba(29,29,29,0.88)` + `blur(12px)` + `0 12px 32px rgba(0,0,0,0.16)` | 视口底部居中悬浮命令条（全站唯一浮离画布元件） |
| `5 (Focus)` | `1.5px solid` `{colors.primary}`，`outline-offset: 2px` | 键盘聚焦态按钮与交互控件 |

### Textures, Effects & Decorative Depth

- **哑光纸石表面**: 全站无高光反射、无厚重暗影卡片，呈现出类似无涂布艺术馆墙面与精密图纸的干爽质感。
- **装饰纵深来源**: 纵深完全由“大幅虚线工程轨道 + 低饱和羽化光场 + 高对比作品实拍”提供，而非卡片层叠阴影。

### Micro-Craft Fingerprints

1. **双行异构板块标题**: 区块标签由“无框纯字第一行 + 紧贴其下的 `1px solid #1D1D1D`、`6px` 圆角细框词第二行”构成（如 `TRUSTED BY` / `[LEADERS]`）。
2. **行内嵌合超大按钮**: 页脚把 `75px` 高、`24px` 字号的超大淡框胶囊直接嵌在巨型标题行间。
3. **呼吸感字形微错位**: 首屏大标题个别字形带 `2px–4px` 极克制的基线上下错动，破除几何体的机械感。
4. **双层文字滚动置换**: 链接与按钮内置双份叠加文本，悬浮时上层滑出、下层滑入，配合极细 `->` / `↗` 与上标数字（`¹¹`）。

## 6. Shapes & Media Geometry

### Border Radius Scale

| Token | Value | Use |
| :--- | :---: | :--- |
| `{rounded.none}` / `{rounded.xs}` | `0px` / `4px` | 作品画廊大画幅、板块发丝分割线 |
| `{rounded.sm}` | `6px` | 双行异构线框标签（`[LEADERS]`）、右下菜单方钮 |
| `{rounded.md}` | `12px` | 轨道漂浮能力小图 |
| `{rounded.lg}` | `24px` | 页脚顶部横贯全宽的三色过渡光带底角 |
| `{rounded.full}` | `9999px` | 全部按钮与底部悬浮命令条 |

### Photography, Logo & Icon Geometry

- **作品展墙图幅**: 主推 `4:3` 或 `16:10` 锐角大画幅（`0px–4px` 圆角），严禁外包灰边/白边卡片壳。
- **客户徽标**: 纯单色 `#1D1D1D` 矢量字标，视觉高度统一在 `22px–26px`，直接落于暖石底面，无卡片边框。
- **图标与符号**: 全站线性符号统一 `1.25px` 均匀线宽、直角/微圆端点，仅使用极简方向箭头（`->` / `↗` / `↓`）、`+` 十字准星与双横线菜单符。

## 7. Components & States

### Top Navigation (`nav-link` + `button-pill`)

`56px` 全透明单行顶栏，左侧纯字标，右侧 2 条 `12px` 全大写链接（配 `↗`）+ 1 颗 `48px` 同色淡框胶囊。链接 Hover 触发双层文本垂直滑换与箭头微移；滚过深色作品图幅区域时顶部可辅以极淡 `#E5E4E0` 顶缘渐隐保障可读性。

### Pill Buttons (`button-pill` / `button-pill-xl`)

- **Default**: 底色 `{colors.surface}`（`#E5E4E0`），文字 `{colors.primary}`，边框 `1px solid {colors.outline-variant}`，圆角 `9999px`（常规高 `48px`、页脚超大号高 `75px`）。
- **Hover**: `200ms ease` 平滑反转为 `{colors.primary}`（`#1D1D1D`）实底 + `{colors.on-primary}`（`#E5E4E0`）浅字，同时触发双层文本滚动与箭头右移 `4px`。
- **Active / Focus**: Active 轻度缩放 `0.98`；Focus 显露 `1.5px solid #1D1D1D` 外环（`offset: 2px`）。

### Signature Components (`floating-command-bar` & `tag-boxed`)

- **Floating Command Bar**: 视口底部居中固定（距底 `20px`），宽 `280px–320px`、高 `44px`，深炭黑磨砂（`rgba(29,29,29,0.88)` + `blur(12px)`），左微彩圆点、中低对比提示语、右极细提交圆钮；Hover 态背景微深至 `0.96` 透明度。右下角独立配 `40px×40px`、`6px` 圆角双横线菜单方钮（`menu-toggle`）。
- **Boxed Section Badge**: 透明底、`1px solid #1D1D1D`、`6px` 圆角、极紧凑内边距（`2px 10px`），成对紧贴在无框眉标下一行。

### Gallery Tiles & Directory Lists (`work-tile`)

作品图幅无底色、无外框、无投影，下方仅配一行极简项目名与等宽年份；Hover 时容器锁死，内图以 `600ms` 轻缓缩放 `1.025`。页脚目录列以全大写微字距排布，站内用 `->`、外链用 `↗`。

### Footer

55% / 45% 非对称双区布局，上方由三色柔光带自然过渡，背景贯穿 `1px dashed` 大圆弧；左区大标题行内嵌 `75px` 胶囊按钮，右区 3 列极简目录，右下角巨型裁切字标紧贴视口底边且与居中悬浮条留足水平安全距。

## 8. Imagery, Edge Framing & Prompt DNA

- **视觉介质**: 柔焦光学材质的 3D 雕塑/精密工业光学静物（核心叙事锚点）+ 高对比、极简构图的数字品牌/硬件大画幅实拍（作品展墙）。
- **光线与色温**: 漫射美术馆自然日光（中性偏微暖 `5000K–5400K`），主体细节锐利，边缘带极克制的柔粉/淡黄/浅青光学色散。
- **边界与出血规则（Edge & Bleed）**:
  - **首屏与视觉间奏**: **零边框、零矩形容器**——背景必须精确匹配 `#E5E4E0` 并做柔和径向羽化，使四边完全融进画布，肉眼绝不可见矩形图片边界。
  - **作品展墙**: `0px–4px` 锐角紧排大画幅，最右列可逼近或出血至视口边缘，不套任何外盒与阴影。
- **AI 生图风格锚点（去品牌化 Prompt DNA）**:
  > `Minimalist architectural studio photography on seamless matte warm-stone #E5E4E0 backdrop, translucent frosted optical glass and brushed precision hardware sculpture floating freely in center with generous negative space, soft pastel rose-pink (#F4B6C2), pale butter-yellow (#F8D866) and cool sky-cyan (#8ECAE6) optical caustics fading smoothly into #E5E4E0 well before the frame edges, diffused museum gallery daylight, zero pedestal, zero border, no text`

## 9. Motion

- **动效档位**: `Tier 3 — 丝滑阻尼叙事（Cinematic Smooth）`。整站以 Lenis 平滑惯性滚动统一阻尼重量，全程优雅减速、无弹跳。
- **Durations & Easings**: 微交互 `200ms ease`；入场显影 `1200ms cubic-bezier(0.165, 0.84, 0.44, 1)`；画廊内图缩放 `600ms cubic-bezier(0.165, 0.84, 0.44, 1)`；滚动视差 `900ms cubic-bezier(0.22, 1, 0.36, 1)`。
- **Choreography**: 首屏主视觉与大字首帧直接可见，滚动进入后续段落时触发轻柔渐显与轻微视差；悬浮命令条与双层文字按钮提供干脆的微交互反馈；中心光学焦点保持极低频缓慢呼吸。

## 10. Responsive & Accessibility

### Breakpoints

| Name | Width | Key Layout & Type Changes |
| :--- | :---: | :--- |
| Desktop-XL | `>= 1440px` | 默认 `1400px` 版心、`40px` 外边距；`display-xl` `76px`（中文 `68px`）；作品区 `25% / 75%` 粘性双栏 |
| Tablet | `1024px` | 外边距收至 `28px`；`display-xl` 缩至 `54px`；作品展墙维持 2 列但取消右出血 |
| Mobile-Lg | `<= 768px` | 顶栏 2 条链接折入右下菜单钮；宣言双注、作品区与页脚全收为单列；`display-xl` 缩至 `36–42px` |
| Mobile | `<= 480px` | 外边距 `20px`；首屏三段字转左齐紧凑堆叠；底部悬浮条宽自适应 `calc(100% - 88px)` 避让菜单钮 |

### Touch Targets

- 桌面与移动端所有胶囊按钮保持 `>= 44px` 触控高度（常规 `48px`、页脚超大号在移动端收至 `56px`）；
- 右下角菜单方钮与悬浮命令条内图标按钮在触屏下保持 `>= 44px×44px` 可点热区。

### Collapsing Strategy

- **顶栏**: `<= 768px` 时隐藏 2 条文字链接并汇入右下双横线全屏目录，仅保留左字标与右主胶囊按钮。
- **非对称画廊与页脚**: `25% / 75%` 粘性画廊在 `<= 768px` 解除粘性改为上下流式单列；页脚 3 列目录转为 2 列或单列堆叠，行内 `75px` 按钮转为独立块级胶囊。
- **字阶缩放**: 展示字阶按 `clamp(36px, 5.2vw, 76px)`（中文 `clamp(34px, 4.6vw, 68px)`）平滑缩放，正文锁定 `15px` 不缩小。

### Image Behavior

- 首屏无框主视觉使用 `fetchpriority="high"` 同步加载（不设懒加载），移动端居中缩放并保证上下文字安全呼吸区；
- 作品展墙实拍保持原始 `4:3` / `16:10` 比例不裁切关键主体，首屏以下统一 `loading="lazy"`。

### Accessibility

- **对比度**: 主文字 `#1D1D1D` on `#E5E4E0` 达 `13.2:1`（WCAG AAA）；次级标签 `#6B6A66` on `#E5E4E0` 达 `4.6:1`（WCAG AA）。
- **键盘导航**: 所有按钮、链接与悬浮命令条须显露 `1.5px solid #1D1D1D`（`offset: 2px`）清晰 `:focus-visible` 焦点环。
- **减动效降级**: 响应 `@media (prefers-reduced-motion: reduce)`，关闭 Lenis 惯性平滑滚动、环境呼吸与视差位移，仅保留 `150ms` 透明度淡变。

## 11. Known Gaps

- **单极性系统**: 原站仅提供浅色暖石模式（`#E5E4E0`），未设计暗黑主题，因此不虚构暗黑配色表。
- **商业定制字体**: `Ataero Retina OB Edition` 未公开分发，落地时按第 3 节三层替代规则使用 `Space Grotesk` + `Noto Sans SC`（300/400）。
- **未观测场景**: 首页未包含多字段复杂表单校验、数据统计图表与多色状态标签，对应的报错色、图表色板与表格态按“测不到就留空”原则暂不臆造。
