---
version: "alpha"
schema: "loom.design-system/v4"
name: "Raycast"
description: "Deep obsidian void canvas (#07080A) illuminated by grainy diagonal crimson-to-cyan optical light beams, floating frosted-glass navigation dock, four-layer inner-lit silver primary buttons (#E6E6E6), two-tone white/muted editorial headings, recessed glass product windows, and a blueprint dot-matrix developer bento grid with cobalt-blue isometric wireframes."
liveUrl: "https://www.raycast.com/"
polarity: "dark"
motionTier: 2
facets:
  domain: ["开发者工具", "效率软件", "AI 产品"]
  style: ["暗黑光影", "液态玻璃", "精密工程"]
  layout: ["居中聚焦", "Bento 网格", "分栏聚焦"]
  mood: ["暗黑", "科技精密", "极客酷感"]
  pageType: ["产品落地页", "开发者官网"]
tags: ["暗黑光影", "液态玻璃", "精密工程", "开发者工具", "Bento 网格", "效率软件"]

colors:
  background: "#07080A"
  on-background: "#FFFFFF"
  surface: "#0B0C0E"
  surface-container-lowest: "#07080A"
  surface-container-low: "#0B0C0E"
  surface-container: "#121316"
  surface-container-high: "#18191D"
  surface-container-highest: "#22242A"
  on-surface: "#FFFFFF"
  on-surface-variant: "#9C9EA2"
  on-surface-muted: "#6A6B6C"
  on-surface-dim: "#3E4045"
  primary: "#E6E6E6"
  on-primary: "#2F3031"
  primary-hover: "#FFFFFF"
  secondary: "#130D0E"
  on-secondary: "#FFFFFF"
  accent-crimson: "#FF434E"
  accent-ruby: "#C81D2E"
  accent-cyan: "#38BDF8"
  accent-cobalt: "#3B82F6"
  accent-emerald: "#34D399"
  outline: "rgba(255, 255, 255, 0.14)"
  outline-variant: "rgba(255, 255, 255, 0.08)"
  hairline: "rgba(255, 255, 255, 0.06)"
  specular-top: "rgba(255, 255, 255, 0.12)"

typography:
  display-xl:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "64px"
    fontWeight: 600
    lineHeight: 1.00
    letterSpacing: "-0.02em"
  headline-lg:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "32px"
    fontWeight: 500
    lineHeight: 1.20
    letterSpacing: "-0.025em"
  headline-spotlight:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "28px"
    fontWeight: 500
    lineHeight: 1.38
    letterSpacing: "-0.015em"
  headline-sm:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0.01em"
  body-lg:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.50
    letterSpacing: "-0.005em"
  body-md:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  label-sm:
    fontFamily: "Inter, Noto Sans SC, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.40
    letterSpacing: "0.01em"
  mono-xs:
    fontFamily: "Geist Mono, JetBrains Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0.02em"

fonts:
  roles:
    display: "Inter"
    body: "Inter"
    mono: "Geist Mono"
  faces:
    Inter:
      scripts: ["latin"]
      evidence: ["live-surface-use"]
      distribution: "public"
      note: "Open-source neo-grotesk verified directly in live computed styles; high x-height and crisp optical clarity on obsidian dark surfaces."
      substitutes:
        han-hans:
          family: "Noto Sans SC"
          provider: "google"
          label: "substitute — not the brand face"
    Geist Mono:
      scripts: ["latin"]
      evidence: ["live-surface-use"]
      distribution: "public"
      note: "Precision technical monospace used for hero OS metadata, blueprint figure labels (FIG_05), developer grid copy, and keyboard shortcuts."
      substitutes:
        latin:
          family: "JetBrains Mono"
          provider: "google"
          label: "substitute — not the brand face"
  safeDefaults:
    latin: ["Inter", "SF Pro Text"]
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
      body: { em: 0.005 }
    leading:
      displayMin: 1.08
      displayMax: 1.16
      bodyMin: 1.60
      bodyMax: 1.70
    numerals: "tabular"
    writingMode: "horizontal-tb"

rounded:
  none: "0px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  full: "9999px"

spacing:
  unit: "8px"
  container-max: "1200px"
  margin-desktop: "32px"
  margin-tablet: "24px"
  margin-mobile: "16px"
  gutter: "20px"
  section-gap: "128px"
  touch-min: "44px"

motion:
  micro:
    duration: "160ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.2, 0, 0, 1)"
  reveal:
    duration: "520ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.16, 1, 0.3, 1)"
  spotlight:
    duration: "320ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"

components:
  nav-dock:
    backgroundColor: "rgba(18, 19, 22, 0.72)"
    textColor: "{colors.on-surface-variant}"
    borderColor: "{colors.outline-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.xl}"
    height: "60px"
    padding: "0 16px"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "#111214"
  segmented-track:
    backgroundColor: "rgba(18, 19, 22, 0.65)"
    borderColor: "{colors.outline-variant}"
    rounded: "{rounded.full}"
    padding: "4px"
  segmented-pill-active:
    backgroundColor: "rgba(255, 255, 255, 0.09)"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: "36px"
    padding: "0 18px"
  card-window:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    borderColor: "{colors.outline-variant}"
    rounded: "{rounded.xl}"
    padding: "24px"
  card-keycap:
    backgroundColor: "rgba(255, 255, 255, 0.02)"
    textColor: "{colors.on-surface}"
    borderColor: "{colors.outline-variant}"
    rounded: "{rounded.lg}"
    padding: "16px"
  badge-announce:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.on-surface}"
    borderColor: "rgba(255, 67, 78, 0.25)"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: "30px"
    padding: "4px 12px"
  input-field:
    backgroundColor: "{colors.surface-container}"
    textColor: "{colors.on-surface}"
    borderColor: "{colors.outline-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: "40px"
    padding: "0 14px"
  blueprint-cell:
    backgroundColor: "{colors.background}"
    borderColor: "{colors.hairline}"
    rounded: "{rounded.none}"
    padding: "32px"
---

## 1. Brand, Style & Voice

该体系建立在“黑曜石暗室精密仪器（Obsidian Precision Hardware）”与“高光玻璃层叠（Inner-Lit Dark Glass）”的美学语言之上。整站以极深冷黑 `#07080A` 为基底，拒绝廉价紫蓝渐变或花哨多色卡片，而是通过**单一高能绯红光学折射光束、极细 `1px` 顶边玻璃反光、以及银白内发光物理键帽按钮**塑造极客级桌面工具的机械精密感。

- **Voice & Tone**: 干脆、笃定、面向高频键盘用户的极客工具口吻；短句直击效率与速度，绝无空泛企业口号。
- **Content Rules**: 首屏主标限 4–6 词（中文 ≤ 10 字）一句定乾坤；中段章节采用标志性的**“纯白短句 + 暗灰接续句”双色段头**（如白字 `快，不止省时间。` 紧接灰字 `而是让思维永不中断。`）；开发者模块正文切换为等宽字体并配 `FIG_01 / FIG_05` 工程图号。

## 2. Colors & Surfaces

色彩遵循 **“84% 极深黑曜石底面 + 9% 暗灰玻璃表面与发丝线 + 5% 纯白/中性灰字阶 + 2% 光学点缀（绯红光束 / 工程钴蓝线框）”** 的严格克制配比。

- **Void Canvas & Surface Ladder**: 主底色锁定极深冷黑 `#07080A`（非纯黑 `#000000`），容器表面按极细微步阶递进：`#0B0C0E`（主窗口卡）→ `#121316`（悬浮顶栏与输入框）→ `#18191D`（高阶浮窗）→ `#22242A`（激活态与微按键）。
- **Four-Tier Ink Hierarchy**: 纯白 `#FFFFFF`（核心标题与激活句）→ 浅银 `#9C9EA2`（正文与目录）→ 中灰 `#6A6B6C`（双色段头的接续副句与图注）→ 深暗灰 `#3E4045`（聚光灯段落中未激活的静默长句）。
- **Primary Action Surface (`{colors.primary}`)**: 主 CTA 按钮打破暗黑常规，采用**高亮度银白 `#E6E6E6` 底面 + 深炭字 `#2F3031` + 顶部 `1px` 纯白内高光与微弱外晕**，在全黑背景上像一枚通电的阳极氧化铝物理按键。
- **Scoped Chromatic Accents**:
  - **绯红至冰青光学带 (`accent-crimson` `#FF434E` / `accent-ruby` `#C81D2E` / `accent-cyan` `#38BDF8`)**: 仅用于首屏 45° 斜切光束主视觉、中段浮窗衬底与通知胶囊徽标，绝不平涂普通卡片背景。
  - **工程钴蓝 (`accent-cobalt` `#3B82F6`)**: 专用于下段开发者蓝图网格内的等轴测线框组件高光，与上半页绯红情绪形成清晰分区。
- **Code & Technical Syntax Tints**: 开发者模块与命令行演示内使用 `#FF434E`（关键词/光标）、`#38BDF8`（参数/路径）、`#34D399`（状态/成功节点）与 `#9C9EA2`（注释）。

## 3. Typography & CJK Typesetting

### Font Family, Substitutes & Safe Defaults

| Layer | Family | Evidence / Availability | Visual Character & Usage |
| :--- | :--- | :--- | :--- |
| **1. Brand Face (Sans)** | `Inter` | `live-surface-use` · 开源可商用 | 高 x-height、紧凑理性的现代新无衬线，在极黑底面上像素边缘极锐利 |
| **1. Brand Face (Mono)** | `Geist Mono` | `live-surface-use` · 开源可商用 | 精密技术等宽体，用于首屏安装元数据、快捷键徽章、开发者网格正文与 `FIG_05` 图号 |
| **2. Substitute (CJK)** | `Noto Sans SC` 400 / 500 / 600 | `substitute — not the brand face` | 现代中性黑体，与 `Inter` 的笔画均匀度和冷峻气质匹配 |
| **2. Substitute (Mono)** | `JetBrains Mono` | `substitute — not the brand face` | `Geist Mono` 离线兜底替代，保持高辨识度等宽数字与符号 |
| **3. Safe Default** | `SF Pro Text`, `PingFang SC` | 系统原生兜底 | 欧文优先回退栈确保按键字母、版本号、命令参数先由 `Inter / Geist Mono` 渲染 |

### Hierarchy

| Token | Size (Latin / CJK) | Weight | Line Height | Letter Spacing | Use |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `{typography.display-xl}` | `64px` / `54–58px` | `600` | `1.00` / `1.08` | `-0.02em` | 首屏居中核心大标题 |
| `{typography.headline-lg}` | `32px` / `28–30px` | `500` | `1.20` / `1.28` | `-0.025em` | 重大独立章节标题（如 AI 助手屏） |
| `{typography.headline-spotlight}` | `28px` / `24–26px` | `500` | `1.38` / `1.48` | `-0.015em` | 左栏多行滚动聚光灯叙事段落 |
| `{typography.headline-sm}` | `20px` / `18–20px` | `500` | `1.35` / `1.45` | `0.01em` | 标志性“纯白+暗灰”双色段头、卡片标题 |
| `{typography.body-lg}` | `18px` / `16–17px` | `400` | `1.50` / `1.62` | `-0.005em` | 首屏副标题（限 2 行居中） |
| `{typography.body-md}` | `14px` / `14px` | `400–500` | `1.55` / `1.65` | `0em` | 卡片说明正文、主按钮、页脚链接 |
| `{typography.label-sm}` | `13px` / `12–13px` | `500` | `1.40` | `0.01em` | 悬浮顶栏链接、分段胶囊 Tab |
| `{typography.mono-xs}` | `12px` / `11–12px` | `400` | `1.55` | `0.02em` | 开发者蓝图正文、`FIG_05` 图号、OS 元数据 |

### Typographic Composition & Principles

- **紧凑段头 + 双色接续**: 与常规大号 H2 官网不同，Raycast 多个核心章节的段头克制在 `20px`（`headline-sm`），靠“第一句纯白 `#FFFFFF` + 紧随其后的暗灰 `#6A6B6C` 第二句”在同一段内直接拉开主次，极具克制工程感。
- **双轨语言分工**: 营销叙事与界面卡片全部使用 `Inter`；一旦进入系统元数据、快捷键标注或下半页开发者蓝图网格，正文与图号统一切换为 `Geist Mono`（`12–13px`），一秒区分“面向用户”与“面向开发者”。
- **字块宽幅约束**: 首屏居中大标最大宽 `720px`（2 行封顶），副标题最大宽 `520px`（2 行封顶）；聚光灯段落左栏锁定 `420px–460px` 宽（约 `18–22` 汉字/行），确保亮暗交替的阅读节奏紧实。

### CJK Typesetting & OpenType

```css
.cjk-obsidian {
  text-wrap: balance;                 /* 居中大标与 2 行副标均衡断行 */
  line-break: strict;                 /* 严格中文标点禁则 */
  text-autospace: normal;             /* 中英命令/快捷键交界自动微距 */
  -webkit-font-smoothing: antialiased;/* 暗黑底面必须开启细渲染防字重发虚 */
}
.mono-telemetry {
  font-variant-numeric: tabular-nums; /* 延迟毫秒数、版本号、FIG 编号等宽对齐 */
}
```

- **暗底字重微调**: 深黑底面白字会产生光学膨胀，中文标题保持 `500–600`（不用 `700+` 重黑），正文锁定 `400` 配 `-webkit-font-smoothing: antialiased` 与 `#9C9EA2` 柔和银灰，避免长时间阅读刺眼。

## 4. Layout & Full-Site Cadence

### Spacing System, Grid & Whitespace Philosophy

- **基础尺度**: `8px` 基准单位；主版心 `1200px`（卡片双列区 `1080px`）；桌面外边距 `32px`；大段垂直间距 `128px`；卡片内边距 `24px`。
- **留白哲学**: 极深黑曜石底面 `#07080A` 充当光学暗室——四周大幅沉黑无噪点，把全部视觉能量集中到中心光束、内发光产品窗口与单一高亮度按钮上。

### Full-Site Section Anatomy（`0px → 16028px` 实测 7 段节拍）

- **Floating Nav Dock（悬浮玻璃顶栏）**: 距顶 `16px` 居中悬浮的 `16px` 圆角磨砂胶囊栏（宽约 `1200px`、高 `60px`），左品牌标、中 7–9 个紧凑 `13px` 导航项、右 `Log in` + 1 颗 `36px` 银白内发光主按钮。
- **Section 1 · Hero (`0–920px`)**: `100vh` 暗室居中构图。中心叠放 45° 斜切绯红至冰青细颗粒光学光带（无边框融进 `#07080A`），正中压住 2 行 `64px` 纯白大标 + 2 行居中副标；下方留足呼吸空隙落 **单颗** 银白主按钮 + 2 行 `12px` 等宽系统元数据。
- **Section 2 · Keycap Matrix (`~1400–3100px`)**: 35% / 65% 左右分栏。左侧放双色段头（`20px` 白+灰）与 1 颗银白按钮；右侧是一整片嵌入暗底、四周径向渐隐的**半透明机械键帽阵列**，仅中心 4 颗核心特性键帽微亮呈现细线图标与短句。
- **Section 3 · Segmented Switcher & Recessed Windows (`~3400–5600px`)**: 顶部左双色段头 + 右 `9999px` 深暗分段切换胶囊条；下方展开 2 列等宽 `16px` 圆角暗黑产品演示窗口卡（卡内顶部嵌入逼真命令栏 UI 并向底部渐隐，底部左对齐标题与 2 行灰字说明），最下居中 1 条纯文字 `Learn more ->` 链接。
- **Section 4 · Spotlight Narrative + Crimson-Backed Window (`~6500–9000px`)**: 45% / 55% 左右分栏。左侧为 8 行 `28px` 连续能力短句，**仅当前激活句高亮纯白带微光晕，其余全部沉暗至 `#3E4045`**，下方附小胶囊应用标与 2 行注；右侧为一枚悬浮暗黑磨砂小窗，背后左上角斜切露出高质感绯红折光玻璃底图。
- **Section 5 · Developer Blueprint Bento (`~11000–13800px`)**: 画风骤变为**精密工程蓝图网格**——全宽由 `1px solid rgba(255,255,255,0.06)` 无缝直角网格（`0px` 圆角）切分为不对称模块，底面铺超细微点阵，格内左上角标 `FIG_05` 等宽图号、右上角配 `↗`，主视觉为纯黑底上带**钴蓝 `#3B82F6` 局部高光的等轴测硬件/组件线框图**，说明文字切换为等宽体。
- **Section 6 · Footer (`~14800–16028px`)**: 上半部为极干净的 6 列暗灰目录链接（外链带 `↗`）；一道 `1px` 细线隔开底栏订阅区（左双色提示句，右 `#121316` 暗输入框 + 银白 `Subscribe` 按钮 + 2 行隐私小字）。

## 5. Elevation, Textures & Micro-Craft

### Depth & Elevation Scale

| Level | Treatment | Use |
| :--- | :--- | :--- |
| `0 (Void)` | `{colors.background}` `#07080A` | 全站暗室基底 |
| `1 (Blueprint)` | `#07080A` + `1px` 微点阵底纹 + `1px solid rgba(255,255,255,0.06)` 直角网格 | 开发者工程蓝图区 |
| `2 (Recessed)` | `#0B0C0E` + `1px solid rgba(255,255,255,0.08)` + `inset 0 1px 0 rgba(255,255,255,0.06)` | 双列产品窗口卡、激活态键帽、输入框 |
| `3 (Glass Dock)` | `rgba(18,19,22,0.72)` + `blur(16px)` + `1px solid rgba(255,255,255,0.08)` | 悬浮顶栏、悬浮小窗、分段胶囊条 |
| `4 (Inner-Lit)` | `#E6E6E6` + 四层复合光影（`0 0 0 2px rgba(0,0,0,0.5)`, `0 0 14px rgba(255,255,255,0.19)`, `inset 0 -1px 0.4px rgba(0,0,0,0.2)`, `inset 0 1px 0.4px #FFF`） | 全局主 CTA 按钮（全站最高视觉势能点） |
| `5 (Focus)` | `2px solid rgba(255, 67, 78, 0.55)`，offset `2px` | 键盘聚焦态控件 |

### Textures, Effects & Decorative Depth

- **细颗粒光学噪点（Film Grain on Light Beams）**: 首屏绯红光束并非光滑廉价矢量渐变，边缘带有精致的胶片颗粒散射质感，融入 `#07080A` 时呈现高级硬件海报肌理。
- **顶部 1px 镜面内高光（Top Specular Hairline）**: 几乎所有暗黑玻璃卡片、激活分段胶囊与输入栏都在顶边加一条 `inset 0 1px 0 rgba(255,255,255,0.10)` 极细内高光，模拟顶光打在黑色阳极氧化铝边缘的金属折射。
- **底部渐隐遮罩（Bottom Fade Mask）**: 卡片内嵌的命令列表与键帽矩阵四周均用线性/径向遮罩平滑沉入 `#07080A`，消除生硬截断感。

### Micro-Craft Fingerprints

1. **四层内光银白键帽按钮**: 实测四重 `box-shadow` 叠加，使一颗仅 `36px` 高的小按钮在全黑屏上像实体通电金属按键一样抓眼。
2. **双色连写段头**: 不另起副标题行，直接在同一个 `20px` 段落里用 `#FFFFFF` 和 `#6A6B6C` 分割主句与解释句。
3. **聚光灯激活句微辉光**: 多行特性文案中，仅当前选中句亮白并带极轻白色 `text-shadow: 0 0 18px rgba(255,255,255,0.35)`，其余句子沉至 `#3E4045`。
4. **微点阵蓝图图号**: 开发者模块每个直角单元格左上角印 `FIG_05`（`10px` 等宽 `#3E4045`），右上角印 `↗`，建立极强技术手册仪式感。

## 6. Shapes & Media Geometry

### Border Radius Scale

| Token | Value | Use |
| :--- | :---: | :--- |
| `{rounded.none}` | `0px` | 下半页开发者蓝图网格单元格 |
| `{rounded.sm}` | `6px` | 行内应用小徽章、快捷键 `<kbd>` 键帽 |
| `{rounded.md}` | `8px` | 全部主按钮、邮箱输入框、命令搜索条 |
| `{rounded.lg}` | `12px` | 机械键帽阵列单体、内嵌产品小窗 |
| `{rounded.xl}` | `16px` | 悬浮玻璃顶栏、双列产品展示大卡、绯红底浮窗容器 |
| `{rounded.full}` | `9999px` | 通知胶囊、分段切换条与激活项 |

### Photography, UI Mockup & Icon Geometry

- **图标规范**: 统一 `1.5px` 细线单色线性图标（`16px–20px`），默认 `#6A6B6C`，高亮态 `#FFFFFF`；外链箭头统一 `11px` 细斜箭头 `↗`。
- **等轴测蓝图插画**: 纯 `1px` 暗灰线框（`rgba(255,255,255,0.14)`）配局部钴蓝 `#3B82F6` 发光主体，严禁彩色扁平矢量插画。
- **UI 窗口切片**: 卡片内嵌的真实感软件命令栏保持 `1px` 暗边与顶部内高光，底部由暗色渐变自然淡出。

## 7. Components & States

### Floating Navigation Dock (`nav-dock`)

居中悬浮于视口顶部 `16px`，`max-width: 1200px`、高 `60px`、`16px` 圆角、`rgba(18,19,22,0.72)` 配 `blur(16px)` 与 `1px solid rgba(255,255,255,0.08)` 边框。链接 Hover 从 `#9C9EA2` 在 `160ms` 内亮至 `#FFFFFF`。

### Inner-Lit Primary Button (`button-primary`)

- **Default**: `#E6E6E6` 背景、`#2F3031` 文字、`8px` 圆角、高 `36px`、`padding: 8px 14px`，叠加实测四层内高光与微外晕阴影。
- **Hover**: `160ms` 提亮至 `#FFFFFF`，外晕略微增强至 `0 0 20px rgba(255,255,255,0.28)`。
- **Active / Focus**: Active 轻压 `translateY(1px)`；Focus 显露 `2px solid rgba(255,67,78,0.55)` 外环。

### Signature Components (`segmented-track`, `card-keycap`, `badge-announce`)

- **Segmented Switcher**: 全圆角深暗凹槽（`rgba(18,19,22,0.65)`），激活胶囊带 `rgba(255,255,255,0.09)` 填充与顶部 `inset 0 1px 0 rgba(255,255,255,0.14)` 高光；点击项平滑滑动切换下方内容。
- **Keycap Matrix Tiles**: `12px` 圆角低对比半透明键帽，非活跃键帽仅显露暗字母，核心特性键帽 Hover 时边框提亮至 `rgba(255,255,255,0.18)`。
- **Announcement Pill**: 深暗红黑底 `#130D0E`、`9999px` 圆角、高 `30px`、极细绯红微边。

### Recessed Product Cards & Blueprint Cells (`card-window` / `blueprint-cell`)

上半页产品窗口卡采用 `16px` 圆角、`#0B0C0E` 底与 `1px` 暗边；下半页开发者网格切换为 `0px` 直角无缝拼接，Hover 态微亮单元格右上角 `↗` 箭头。

### Footer & Newsletter (`input-field`)

6 列紧凑链接目录（`13px–14px` `#9C9EA2`，Hover 亮白）+ `1px` 横分割线 + 底部左右分栏订阅条（`#121316` 输入框配 `8px` 圆角，Focus 态边框提亮至 `rgba(255,255,255,0.28)`）。

## 8. Imagery, Edge Framing & Prompt DNA

- **视觉介质**: ① 深黑暗室中 45° 斜切的高能绯红至冰青细颗粒光学折射光带（首屏与浮窗背光）；② 暗黑精密软件命令面板切片；③ 钴蓝高光的深黑等轴测硬件/接口线框图（开发者蓝图区）。
- **边界与出血规则（Edge & Bleed）**:
  - **首屏光学主视觉**: **零边框、无矩形截断**——四边必须平滑衰减至纯 `#07080A` 暗室底面，居中居中文字直接压在光带高对比核心区之上。
  - **浮窗背光卡片**: 绯红斜切光影被干净裁切在 `16px` 圆角暗卡内部，前沿叠放一层磨砂半透明软件窗口形成景深。
- **AI 生图风格锚点（去品牌化 Prompt DNA）**:
  > `Ultra-clean dark obsidian void (#07080A) minimalist graphic studio render, diagonal 45-degree luminous crimson-ruby (#FF434E) optical glass light blades with subtle electric-cyan (#38BDF8) prism rim highlights and refined analog film-grain falloff fading completely into pure solid #07080A black before reaching all four borders, precision hardware launch aesthetic, zero clutter, zero border, no text`

## 9. Motion

- **动效档位**: `Tier 2 — 精密瞬态响应（Precision Native）`。整体追求原生桌面客户端般的干脆迅捷，绝无拖泥带水的大幅回弹。
- **Durations & Easings**: 按钮/链接/分段胶囊微交互 `160ms cubic-bezier(0.2, 0, 0, 1)`；聚光灯句子切换与面板过渡 `320ms cubic-bezier(0.22, 1, 0.36, 1)`；区块滚入显影 `520ms cubic-bezier(0.16, 1, 0.3, 1)`。
- **Choreography**: 首屏大标与绯红光带即刻清晰呈现；聚光灯段落点击或滚动切换高亮句并联动右侧暗黑浮窗内容平滑交替；按键矩阵与蓝图网格随鼠标悬停呈现克制的微光边界反馈。

## 10. Responsive & Accessibility

### Breakpoints

| Name | Width | Key Layout & Type Changes |
| :--- | :---: | :--- |
| Desktop-XL | `>= 1440px` | `1200px` 悬浮顶栏与版心；`display-xl` `64px`（中文 `56px`）；6 列页脚目录 |
| Tablet | `1024px` | 外边距 `24px`；顶栏压缩中段次要链接；页脚 6 列折为 3 列 × 2 行 |
| Mobile-Lg | `<= 768px` | 悬浮顶栏收敛为左 Logo + 右主按钮 + 菜单钮；键帽矩阵、双列窗口卡、聚光灯分栏与蓝图网格全部转单列；`display-xl` 缩至 `38–42px` |
| Mobile | `<= 480px` | 外边距 `16px`；分段胶囊条支持横向轻滑；底部订阅输入框与按钮垂直堆叠 |

### Touch Targets

- 桌面主按钮 `36px` 高在触屏断点（`<= 768px`）自动扩展至 `>= 44px` 触控高度；
- 分段切换胶囊、输入框与折叠菜单按钮在移动端统一守住 `>= 44px` 可点热区。

### Collapsing Strategy

- **悬浮顶栏**: `<= 1024px` 隐藏低频入口，`<= 768px` 收纳为抽屉菜单，保留主下载/开始按钮常驻。
- **键帽与蓝图网格**: 键帽阵列在移动端仅展示 4 颗核心特性卡（2×2 或单列），裁去装饰性外围暗键帽；蓝图区取消多列跨格，按线性卡片流依次展示 `FIG_01–FIG_06`。
- **字阶缩放**: 首屏大标采用 `clamp(38px, 4.8vw, 64px)`（中文 `clamp(34px, 4.2vw, 56px)`），聚光灯段落缩放至 `20px–22px`。

### Image Behavior

- 首屏绯红光束底图同步加载（`fetchpriority="high"`），移动端保持居中裁切使光带依然斜穿主标题背后；
- 开发者蓝图等轴测插图与产品浮窗保持原始纵横比不拉伸，首屏以下统一 `loading="lazy"`。

### Accessibility

- **对比度**: 主白字 `#FFFFFF` on `#07080A` 达 `19.6:1`（WCAG AAA）；银灰正文 `#9C9EA2` on `#07080A` 达 `7.5:1`（WCAG AAA）；按钮 `#2F3031` on `#E6E6E6` 达 `10.4:1`（WCAG AAA）。
- **键盘导航**: 所有可交互按钮、分段 Tab、聚光灯列表项与输入框显露 `2px solid rgba(255,67,78,0.55)`（`offset: 2px`）清晰 `:focus-visible` 焦点环，且支持键盘方向键切换分段 Tab 与聚光灯项。
- **减动效降级**: 响应 `@media (prefers-reduced-motion: reduce)`，关闭光束微动与面板位移动画，仅保留 `120ms` 透明度过渡。

## 11. Known Gaps

- **单极性暗黑系统**: 原站全线运行于深黑曜石暗色模式（`#07080A`），未提供浅色营销主题，因此不虚构浅色色板。
- **部分扩展组件未观测**: 首页未呈现复杂多列数据表格、多步弹窗向导与表单错误校验态，相关报错色与校验样式留空不臆造。
- **内嵌原生客户端界面**: 页面展示的大量命令面板属于 macOS 原生应用截图/交互模拟，网页本身采用标准 HTML/CSS 暗黑玻璃容器承接。
