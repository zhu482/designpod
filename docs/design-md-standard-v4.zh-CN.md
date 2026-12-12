# DesignPod `DESIGN.md` v4 统一标准规范（封版定稿）

> **状态**：**正式封版（v4.0 · 唯一标准）**  
> **适用范围**：DesignPod 网址提取、图片提取、画布浏览器快照提取、用户导入、以及官方设计规范库（全部统一输出与校验此规范；旧版 v2.4 规范正式废弃）。  
> **生态定位**：**Google `DESIGN.md`（`version: "alpha"`）兼容超集**——所有标准 Token 键名与 `{path.to.token}` 引用 100% 兼容 `@google/design.md` CLI、Google Stitch、Claude Code、Cursor 等工具，零适配直接读取；在此底座上融合全网头部项目高价值细项与 DesignPod 4 大高定增量。

---

## 一、设计边界与第一性原则

1. **`DESIGN.md` 是“客观网页设计解剖书”，不是“AI 施工质检单”**
   - 本文档只记录**真实存在于目标网站中的视觉、排印、布局、质感、动效与响应式事实**。
   - **严禁写入通用开发说教**（如“严禁抄袭原站”“严禁用 Emoji”“围绕新业务自由规划”“防横向溢出”等）——这类规则统一归属下游**网页生成端 Skill / 审图闭环**，不污染单站设计规范。
2. **单一事实源（Single Source of Truth）**
   - 所有机器可读的设计数值（颜色、字阶、圆角、间距、动效、组件状态）**只在顶部 YAML Frontmatter 定义一次**；正文用 `{colors.primary}`、`{typography.display-xl}` 等路径引用并辅以速查表解释视觉物理机理，绝不写两套互相打架的参数。
3. **写可执行视觉机理，不写抒情散文**
   - 彻底废弃“一句话定调”式感性修辞；每一句描述必须能直接转化为像素、光影、字距、留白比例或交互状态决策。
4. **测不到就留空（Unknown means absent）**
   - 原站仅提供浅色或暗黑单极性时，**绝不虚构对侧主题色板**；未观测到的表单报错态、数据图表或商业闭源字体分发权，如实记入第 11 节 `## 11. Known Gaps`。

---

## 二、顶部 YAML Frontmatter 规范（Google 兼容超集）

顶部 `--- ... ---` 同时承载 **Google 标准 Token 层** 与 **DesignPod / CJK 静默兼容扩展层**：

```yaml
---
# 1. Google 标准元信息 + DesignPod 检索扩展
version: "alpha"
schema: "loom.design-system/v4"
name: "<站点或系统名>"
description: "<1句冷静平实的建筑/工程概要，不含抒情修辞>"
liveUrl: "<真实可访问的官网 URL；图片提取无网址时省略>"
polarity: "light" | "dark"
motionTier: 0 | 1 | 2 | 3

# 2. 五维 AI 精准检索标签（受控词表见第三节）
facets:
  domain: ["..."]    # 行业/业务域（1–3 项）
  style: ["..."]     # 视觉流派（1–3 项）
  layout: ["..."]    # 布局骨架（1–3 项）
  mood: ["..."]      # 极性与氛围（1–3 项）
  pageType: ["..."]  # 页面形态（1–2 项）
tags: ["..."]        # 3–8 个高频合并检索标签

# 3. Google 标准 Token 树（单一事实源）
colors:
  background: "#..."
  on-background: "#..."
  surface: "#..."
  surface-container-lowest: "#..."   # 清晰表面明度阶梯（按需 3–5 档，不硬套 M3 45 键）
  surface-container-low: "#..."
  surface-container: "#..."
  surface-container-high: "#..."
  on-surface: "#..."
  on-surface-variant: "#..."
  primary: "#..."
  on-primary: "#..."
  primary-hover: "#..."
  # 按需补充: inverse-surface / accent-* / outline / hairline / semantic-*

typography:
  display-xl: { fontFamily: "...", fontSize: "64px", fontWeight: 600, lineHeight: 1.02, letterSpacing: "-0.02em" }
  headline-lg: { ... }
  body-md: { ... }
  label-sm: { ... }
  mono-xs: { ... }

# 4. 三层诚实字体注册表（兼容 Google lint-silence：禁用 fontFamily/fontSize 等保留键名与 px/hex 字符串）
fonts:
  roles:
    display: "<实测原字体名>"
    body: "<实测原字体名>"
    mono: "<实测等宽字体名>"
  faces:
    "<实测原字体名>":
      scripts: ["latin"]             # latin | han-hans | han-hant | kana | hangul
      evidence: ["live-surface-use"] # live-surface-use | official-product-use | declared-only
      distribution: "public" | "none-asserted" | "unresolved"
      note: "<形体特征简述>"
      substitutes:
        latin:   { family: "...", provider: "google", label: "substitute — not the brand face" }
        han-hans: { family: "...", provider: "google", label: "substitute — not the brand face" }
  safeDefaults:
    latin: ["Inter", "Helvetica Neue"]
    han-hans: ["PingFang SC", "Noto Sans SC"]

# 5. W3C CLREQ 结构化 CJK 排印规则（Google lint-silence 写法：数值不带单位）
typesetting:
  han-hans:
    wordBreak: "normal" | "keep-all" | "break-all"
    lineBreak: "strict" | "normal"
    punctuation:
      compression: "none" | "palt" | "halt" | "chws"
      hanging: "none" | "allow-end"
    interScriptSpacing: "autospace" | "none"
    tracking:
      display: { emMin: -0.025, emMax: -0.015 }
      body: { em: 0.01 }
    leading:
      displayMin: 1.06
      displayMax: 1.14
      bodyMin: 1.60
      bodyMax: 1.72
    numerals: "tabular" | "proportional"
    writingMode: "horizontal-tb" | "vertical-rl"

rounded:
  none: "0px"
  sm: "6px"
  md: "8px"
  lg: "16px"
  full: "9999px"

spacing:
  unit: "8px"
  container-max: "1280px"
  margin-desktop: "32px"
  margin-tablet: "24px"
  margin-mobile: "16px"
  gutter: "20px"
  section-gap: "128px"
  touch-min: "44px"

motion:
  micro:  { duration: "160ms", delay: "0ms", timingFunction: "cubic-bezier(0.2, 0, 0, 1)" }
  reveal: { duration: "520ms", delay: "0ms", timingFunction: "cubic-bezier(0.16, 1, 0.3, 1)" }

# 6. 组件默认态与交互态配方（必须通过 {category.key} 跨引用上方 Token）
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: "40px"
    padding: "0 18px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
---
```

> [!IMPORTANT]
> **Google Lint-Silence 约束**：在 `fonts` 与 `typesetting` 两个扩展块内，**不得**出现 Google 保留键名（`fontFamily` / `fontSize` / `fontWeight` / `lineHeight` / `letterSpacing`），也**不得**写入带单位的维度字符串（如 `"-0.02em"`）或十六进制色值，确保 `@google/design.md lint` 零报错零告警。

---

## 三、五维受控 AI 检索标签词表（`facets`）

为支撑 950+ 套规范的高召回检索与前端筛选，所有入库规范统一从以下 5 维词表取值（每维 1–3 项）：

| 维度 | 推荐标准词表 |
| :--- | :--- |
| **`domain`（行业域）** | `AI 产品`、`开发者工具`、`效率软件`、`创意机构`、`品牌官网`、`消费硬件`、`金融科技`、`企业 SaaS`、`内容出版`、`消费电商`、`设计工具`、`数字工作室` |
| **`style`（视觉流派）** | `极简留白`、`暗黑光影`、`液态玻璃`、`温润纸感`、`光学色散`、`精密工程`、`编辑杂志`、`复古排印`、`粗野印刷`、`3D 动效`、`实体手作` |
| **`layout`（布局骨架）** | `居中聚焦`、`左右分栏`、`Bento 网格`、`大字报排印`、`非对称画廊`、`全屏沉浸`、`极简出血首屏`、`纯字呼吸屏` |
| **`mood`（极性与氛围）** | `浅色`、`暗黑`、`克制精密`、`科技精密`、`艺术先锋`、`温暖亲和`、`极客酷感`、`松弛治愈`、`冷静专业` |
| **`pageType`（页面形态）** | `产品落地页`、`品牌故事页`、`作品画廊`、`开发者官网`、`单品官网`、`文档与工作台` |

---

## 四、正文 11 节完整契约（固定顺序 · 零废话）

正文严格按以下 **11 个 `##` 章节** 组织，总篇幅建议控制在 **260–450 行**（信息密度高、不灌水）：

| 节号 | 标准章节标题 | 核心职责与必填项 | 条件收录项（原站有才写，无则省略） |
| :---: | :--- | :--- | :--- |
| **1** | `## 1. Brand, Style & Voice` | 2 段冷静物理机理概括视觉风格；`Voice & Tone`（语气）与 `Content Rules`（标题字数、段落克制规则） | 多表面架构（如营销页 vs 控制台差异） |
| **2** | `## 2. Colors & Surfaces` | **色彩面积占比 `ratio`**；主底色、表面明度阶梯、文字对比层级、主操作色、发丝线角色 | `Brand Gradients`、多色标签谱系（`Spectrum`）、浅彩卡底（`Card Tints`）、`Code Syntax Colors` |
| **3** | `## 3. Typography & CJK Typesetting` | ① **三层诚实字体表**（原字形体特征 / 开源替代 / 安全兜底 + 欧文优先栈）；② **Hierarchy 速查表**；③ **排印版面构成**（大字占幅比、对齐/缩进、窄栏行长、纯语种原则）；④ **CJK 排印与 OpenType**（`0.85×` 光学字号、行高补偿、`text-wrap: balance`、`line-break: strict`、`tabular-nums`） | 竖排排版规则 |
| **4** | `## 4. Layout & Full-Site Cadence` | ① 间距尺度、最大版心与 **留白哲学（Whitespace Philosophy）**；② **全站从顶栏到页脚的实测段落骨架**（顶栏元素数、首屏元素上限、中段呼吸停顿或风格切换、页脚结构） | 粘性侧栏比例、全局悬浮底条位置 |
| **5** | `## 5. Elevation, Textures & Micro-Craft` | ① **纵深分级表（`Level 0–5 \| Treatment \| Use`）**；② **表面肌理与装饰纵深**（哑光/磨砂/颗粒噪点/点阵/顶边 1px 高光）；③ **3–5 条单站偏细节工艺指纹**（Micro-Craft Fingerprints） | — |
| **6** | `## 6. Shapes & Media Geometry` | ① **圆角比例尺表**；② **配图、Logo、图标与插画几何**（图幅比例与圆角、客户 Logo 高度、图标线宽与端点风格） | 数据图表（`Charts`）线宽与配色 |
| **7** | `## 7. Components & States` | `Top Navigation`、`Buttons`（默认 / Hover / Active / Focus）、**`Signature Components`（招牌组件）**、`Cards / Inputs / Lists`、`Footer` | `Segmented Tabs`、`Tables`、`Pills & Badges` |
| **8** | `## 8. Imagery, Edge Framing & Prompt DNA` | 视觉介质、光线色温、**边缘与出血规则**（无框融底 / 斜切出血 / 满幅圆角舞台 / 锐角展墙）、图文空间关系、**去品牌化 AI 生图 Prompt DNA** | — |
| **9** | `## 9. Motion` | 动效档位（`Tier 0` 克制静止 / `Tier 1` 精密微交互 / `Tier 2` 精密瞬态或轻弹 / `Tier 3` 丝滑阻尼叙事）、实测时长与缓动曲线、滚动/入场/悬浮/环境微动手感 | — |
| **10** | `## 10. Responsive & Accessibility` | 响应式 4 件套（**`Breakpoints` 表 + `Touch Targets` 触控热区 + `Collapsing Strategy` 折叠策略 + `Image Behavior` 图片响应**）+ 无障碍 3 底线（对比度、`:focus-visible` 焦点环、`prefers-reduced-motion`） | — |
| **11** | `## 11. Known Gaps` | 诚实列出单极性边界、闭源字体替代声明、以及页面未观测到的组件或状态 | — |

---

## 五、100 分制审核门禁标准（`compiler.ts` 自动验收）

入库与发布前由 DesignPod 编译器自动执行门禁，全部通过且总分 `>= 90` 方可入正式库：

1. **YAML 与 Frontmatter 门禁（20 分）**：YAML 零语法错误；必填 `schema`、`name`、`polarity`、`facets`、核心 Token 树完整；所有 `{category.key}` 组件引用 100% 可解析、零悬空引用。
2. **对比度门禁（15 分）**：原生极性下 `on-background / background >= 4.5:1` 且 `on-primary / primary >= 4.5:1`。
3. **排印完整性门禁（15 分）**：至少 4 档字阶，且包含字体三层替代或 CJK 排印说明。
4. **组件、纵深、配图与动效门禁（20 分）**：含至少 3 档圆角、完整 `motion` 实测参数、非空 `AI 生图 Prompt DNA`、全站布局节拍与单站微工艺描述。
5. **检索元数据与诚实边界门禁（10 分）**：`tags >= 3` 且至少命中 3 个 `facets` 维度，包含响应式与 `Known Gaps` 说明。
6. **原生极性色彩保真度（20 分）**：与实测 DOM / 视觉采样主底色、主字色、强调色吻合。

---

## 六、封版官方样板索引

- 浅色哑光画廊标杆：[off-brand-v4.design.md](./examples/off-brand-v4.design.md)（`OFF+BRAND`，11 节 427 行）
- 深黑精密工具标杆：[raycast-v4.design.md](./examples/raycast-v4.design.md)（`Raycast`，11 节 448 行）
