import { i18n } from "@lingui/core";
import type { LoomCuratedSkill, LoomCuratedSkillCategory, LoomCuratedSkillPreset } from "./loom-marketplace-catalog";

/**
 * Curated A-tier external open-source & community visual/design skills bundled in Loom's official library.
 * Cloud-first catalog mirrored on Tencent Cloud (`/gallery/official-skills/`).
 * Previews stream on demand via `/api/loom/official-skills/preview/<file>` and full SKILL.md bodies
 * download on demand via `/api/loom/official-skills/md/<slug>` only when installed or used.
 * This array serves as a lightweight offline/test metadata fallback.
 */
const RAW_OFFICIAL_VISUAL_SKILLS: readonly LoomCuratedSkill[] = [
  {
    id: "taxue-creative-style",
    slug: "taxue-creative-style",
    title: "踏雪影像风格引擎",
    description:
      "水墨、东方古典、治愈插画、留白海报、剪纸、皮影与写实摄影全风格生图引擎，附七维提示词诊断。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "全风格 · 生图引擎",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/taxue-creative-style.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/taxue-creative-style.jpg",
      "/api/loom/official-skills/preview/taxue-creative-style-2.jpg",
    ],
    sourceRepo: "taxueseek/taxue-creative-style",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/taxue-creative-style",
    keywords: ["生图", "水墨", "东方", "插画", "海报", "摄影", "踏雪", "风格"],
    samplePrompts: [
      {
        label: "治愈插画",
        prompt:
          "用踏雪治愈插画风格，画一只在秋日百叶窗光影下藤椅打盹的熊猫，桌边一杯柠檬气泡水，大面积留白。",
      },
      {
        label: "东方水墨",
        prompt: "用笔意水墨与宣纸留白语法，画一叶扁舟穿过晨雾青山，克制淡赭石点缀。",
      },
      {
        label: "概念海报",
        prompt: "用留白海报美学设计一张独立书店秋季读书会竖版视觉图，主体偏下留出上方排版空区。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: taxue-creative-style\ndescription: 水墨、东方古典、治愈插画、留白海报、剪纸、皮影与写实摄影全风格生图引擎，附七维提示词诊断。\n---\n\n# 踏雪影像风格引擎\n\n水墨、东方古典、治愈插画、留白海报、剪纸、皮影与写实摄影全风格生图引擎，附七维提示词诊断。\n\n来源：taxueseek/taxue-creative-style (MIT)",
  },
  {
    id: "taxue-halftone",
    slug: "taxue-halftone",
    title: "半调与 Riso 印刷封面",
    description:
      "用限墨与网点语法生成半调、Riso 孔版、双色 Duotone、木刻、蓝晒与撕纸拼贴封面海报。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "限墨印刷 · 封面",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/taxue-halftone.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/taxue-halftone.jpg",
      "/api/loom/official-skills/preview/taxue-halftone-2.jpg",
    ],
    sourceRepo: "taxueseek/taxue-halftone",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/taxue-halftone",
    keywords: ["半调", "Riso", "孔版", "印刷", "封面", "海报", "双色", "木刻"],
    samplePrompts: [
      {
        label: "Riso 孔版",
        prompt:
          "用双色 Riso 孔版网点（荧光绿 + 靛蓝）设计一张独立音乐节封面，带微妙套印错位与当代纸张留白。",
      },
      {
        label: "蓝晒版画",
        prompt: "用蓝晒（Cyanotype）印刷质感制作一张植物标本主题杂志封面。",
      },
      {
        label: "撕纸拼贴",
        prompt: "用粗网点半调 + 撕纸拼贴语言设计一期播客节目专题封面。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: taxue-halftone\ndescription: 用限墨与网点语法生成半调、Riso 孔版、双色 Duotone、木刻、蓝晒与撕纸拼贴封面海报。\n---\n\n# 半调与 Riso 印刷封面\n\n用限墨与网点语法生成半调、Riso 孔版、双色 Duotone、木刻、蓝晒与撕纸拼贴封面海报。\n\n来源：taxueseek/taxue-halftone (MIT)",
  },
  {
    id: "qiaomu-mondo-poster-design",
    slug: "qiaomu-mondo-poster-design",
    title: "Mondo 丝网海报美学",
    description:
      "致敬 33+ 传奇设计师的丝网印刷海报引擎，覆盖电影海报、书封、21:9 公众号与 3:4 小红书封面。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "丝网海报 · 多比例",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/qiaomu-mondo-poster-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/qiaomu-mondo-poster-design.jpg",
      "/api/loom/official-skills/preview/qiaomu-mondo-poster-design-2.jpg",
    ],
    sourceRepo: "joeseesun/qiaomu-mondo-poster-design",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/qiaomu-mondo-poster-design",
    keywords: ["Mondo", "海报", "丝网印刷", "电影海报", "封面", "小红书", "公众号"],
    samplePrompts: [
      {
        label: "电影海报",
        prompt:
          "用 Mondo 丝网海报风格为科幻悬疑片《时间尽头的灯塔》设计一张 3:4 主视觉海报，强剪影与双色对比。",
      },
      {
        label: "公众号封面",
        prompt: "设计一张 21:9 复古几何丝网印刷风格的深度专题头图，主题是「AI 时代的工匠精神」。",
      },
      {
        label: "专辑封面",
        prompt: "用 Olly Moss 式正负形巧思设计一张城市夜行爵士黑胶唱片封面。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: qiaomu-mondo-poster-design\ndescription: 致敬 33+ 传奇设计师的丝网印刷海报引擎，覆盖电影海报、书封、21:9 公众号与 3:4 小红书封面。\n---\n\n# Mondo 丝网海报美学\n\n致敬 33+ 传奇设计师的丝网印刷海报引擎，覆盖电影海报、书封、21:9 公众号与 3:4 小红书封面。\n\n来源：joeseesun/qiaomu-mondo-poster-design (MIT)",
  },
  {
    id: "ian-xiaohei-illustrations",
    slug: "ian-xiaohei-illustrations",
    title: "小黑手绘文章配图",
    description:
      "纯白底极简手绘 + 红橙蓝克制批注的 16:9 中文正文配图，用小黑 IP 讲透方法论、流程与隐喻。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "16:9 · 手绘配图",
    compatLabel: "适配 Brand · Chief",
    previewImage: "/api/loom/official-skills/preview/ian-xiaohei-illustrations.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/ian-xiaohei-illustrations.jpg",
      "/api/loom/official-skills/preview/ian-xiaohei-illustrations-2.jpg",
    ],
    sourceRepo: "helloianneo/ian-xiaohei-illustrations",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/ian-xiaohei-illustrations",
    keywords: ["小黑", "手绘", "文章配图", "插画", "方法论", "公众号", "简笔画"],
    samplePrompts: [
      {
        label: "概念隐喻",
        prompt: "用小黑手绘风格画一张 16:9 配图，表现「工具越多，注意力越分散，反而需要做减法」。",
      },
      {
        label: "流程拆解",
        prompt: "画一张小黑手绘 3 步流程图，解释「提问 → 拆解 → 实测闭环」的工作法。",
      },
      {
        label: "对比反差",
        prompt: "画一张左右对比的小黑配图：左边堆满复杂仪表盘，右边只有一条清晰的箭头路径。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: ian-xiaohei-illustrations\ndescription: 纯白底极简手绘 + 红橙蓝克制批注的 16:9 中文正文配图，用小黑 IP 讲透方法论、流程与隐喻。\n---\n\n# 小黑手绘文章配图\n\n纯白底极简手绘 + 红橙蓝克制批注的 16:9 中文正文配图，用小黑 IP 讲透方法论、流程与隐喻。\n\n来源：helloianneo/ian-xiaohei-illustrations (MIT)",
  },
  {
    id: "majiang-photo-story",
    slug: "majiang-photo-story",
    title: "照片小人微缩剧场",
    description:
      "喜茶式「照片小人剧场」：保留真实照片主体，在纯白留白里长出稚拙黑线小人故事与中文手写字。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "实拍改图 · 叙事海报",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/majiang-photo-story.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/majiang-photo-story.jpg",
      "/api/loom/official-skills/preview/majiang-photo-story-2.jpg",
    ],
    sourceRepo: "SilviaZhong/majiang-photo-story",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/majiang-photo-story",
    keywords: ["照片", "小人", "手绘", "喜茶", "海报", "改图", "微缩剧场"],
    samplePrompts: [
      {
        label: "咖啡杯剧场",
        prompt:
          "以一杯冰美式实拍为主角，纯白底留白，画两个黑线小人爬梯子往杯子里搬冰块，配一句朴拙手写短句。",
      },
      {
        label: "水果海报",
        prompt: "以一颗切开的青提为主体，画小人撑伞坐在果肉上乘凉，生成 3:4 社交叙事海报。",
      },
      {
        label: "文具故事",
        prompt: "以一支钢笔为主角，画几个小人沿着笔尖流出的墨水线条划小船。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: majiang-photo-story\ndescription: 喜茶式「照片小人剧场」：保留真实照片主体，在纯白留白里长出稚拙黑线小人故事与中文手写字。\n---\n\n# 照片小人微缩剧场\n\n喜茶式「照片小人剧场」：保留真实照片主体，在纯白留白里长出稚拙黑线小人故事与中文手写字。\n\n来源：SilviaZhong/majiang-photo-story (MIT)",
  },
  {
    id: "soviet-cold-war-aesthetic",
    slug: "soviet-cold-war-aesthetic",
    title: "冷战科学宣传海报",
    description:
      "有历史依据的苏联冷战航天、科学与公共宣传海报艺术指导合同：强几何构图、限色印刷与版式张力。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "海报美学 · 复古印刷",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/soviet-cold-war-aesthetic.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/soviet-cold-war-aesthetic.jpg",
      "/api/loom/official-skills/preview/soviet-cold-war-aesthetic-2.jpg",
    ],
    sourceRepo: "plbbl/soviet-cold-war-aesthetic",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/soviet-cold-war-aesthetic",
    keywords: ["海报", "复古", "航天", "科学", "宣传画", "构成主义", "印刷"],
    samplePrompts: [
      {
        label: "航天科学",
        prompt:
          "用 1960 年代太空探索宣传海报美学，设计一张「迈向通用人工智能时代」竖版海报，朱红/靛蓝/米黄三色限墨。",
      },
      {
        label: "技术峰会",
        prompt: "用构成主义斜切构图与几何矢量语言，生成一张开发者大会主视觉。",
      },
      {
        label: "城市旅游",
        prompt: "用 Intourist 复古旅行海报风格，画一张上海外滩与火箭塔意象结合的纪念海报。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: soviet-cold-war-aesthetic\ndescription: 有历史依据的苏联冷战航天、科学与公共宣传海报艺术指导合同：强几何构图、限色印刷与版式张力。\n---\n\n# 冷战科学宣传海报\n\n有历史依据的苏联冷战航天、科学与公共宣传海报艺术指导合同：强几何构图、限色印刷与版式张力。\n\n来源：plbbl/soviet-cold-war-aesthetic (MIT)",
  },
  {
    id: "xiaoma-durex-copywriter",
    slug: "xiaoma-durex-copywriter",
    title: "双层语义借势海报",
    description:
      "环时黄金期「双层语义 + 极简留白」借势创意：先给 3–5 个概念方向，再出短文案与 5 比例极简海报构图。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "创意文案 · 借势海报",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/xiaoma-durex-copywriter.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/xiaoma-durex-copywriter.jpg",
      "/api/loom/official-skills/preview/xiaoma-durex-copywriter-2.jpg",
    ],
    sourceRepo: "crawfordxx/xiaoma-durex-copywriter",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/xiaoma-durex-copywriter",
    keywords: ["借势", "海报", "文案", "双关", "广告", "营销", "创意"],
    samplePrompts: [
      {
        label: "节气借势",
        prompt:
          "为一家独立咖啡品牌做「芒种」节气借势海报：给 3 个克制双关方向，并配极简道具视觉构图。",
      },
      {
        label: "新品悬念",
        prompt: "为一款降噪耳机写一组「世界终于安静了」主题的双层语义海报文案与视觉方案。",
      },
      {
        label: "热点响应",
        prompt: "围绕「周五下班」做一个打工人共鸣的极简文字海报方案。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: xiaoma-durex-copywriter\ndescription: 环时黄金期「双层语义 + 极简留白」借势创意：先给 3–5 个概念方向，再出短文案与 5 比例极简海报构图。\n---\n\n# 双层语义借势海报\n\n环时黄金期「双层语义 + 极简留白」借势创意：先给 3–5 个概念方向，再出短文案与 5 比例极简海报构图。\n\n来源：crawfordxx/xiaoma-durex-copywriter (MIT)",
  },
  {
    id: "imagegen-frontend-web",
    slug: "imagegen-frontend-web",
    title: "网页视觉概念图生成",
    description: "先用生图模型探索高转化、强品牌感的网站首屏与界面视觉概念参考图，再指导代码落地。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "16:9 · 网页概念图",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/imagegen-frontend-web.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/imagegen-frontend-web.jpg",
      "/api/loom/official-skills/preview/imagegen-frontend-web-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/imagegen-frontend-web",
    keywords: ["网页概念图", "视觉参考", "首屏", "Landing", "生图", "UI"],
    samplePrompts: [
      {
        label: "SaaS 官网",
        prompt: "生成一张极简瑞士网格风格的 AI 设计工具官网首屏高保真视觉概念图。",
      },
      {
        label: "消费品牌",
        prompt: "生成一张主打有机陶土与柔和自然光的精品咖啡品牌电商首页概念图。",
      },
      {
        label: "创意工作室",
        prompt: "生成一张黑曜石深色质感、大字号衬线标题的数字建筑工作室作品集首屏概念图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: imagegen-frontend-web\ndescription: 先用生图模型探索高转化、强品牌感的网站首屏与界面视觉概念参考图，再指导代码落地。\n---\n\n# 网页视觉概念图生成\n\n先用生图模型探索高转化、强品牌感的网站首屏与界面视觉概念参考图，再指导代码落地。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "imagegen-frontend-mobile",
    slug: "imagegen-frontend-mobile",
    title: "App 界面概念图生成",
    description:
      "专注原生移动端 App 界面与关键流程的高定概念图生成，遵循 iOS / Android 真实组件尺度。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "9:16 · 移动概念图",
    compatLabel: "适配 Flow · Builder",
    previewImage: "/api/loom/official-skills/preview/imagegen-frontend-mobile.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/imagegen-frontend-mobile.jpg",
      "/api/loom/official-skills/preview/imagegen-frontend-mobile-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/imagegen-frontend-mobile",
    keywords: ["App", "移动端", "iOS", "界面概念", "生图", "UI"],
    samplePrompts: [
      {
        label: "健康应用",
        prompt: "生成一套极简浅色雾感风格的睡眠与心率监测 iOS App 首页概念图。",
      },
      {
        label: "播客播放器",
        prompt: "生成一张高质感杂志风移动端播客播放页概念图，突出专辑封面与克制控件。",
      },
      {
        label: "记账工具",
        prompt: "生成一张大数字排版、柔和中性灰底色的个人财务记账 App 核心屏概念图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: imagegen-frontend-mobile\ndescription: 专注原生移动端 App 界面与关键流程的高定概念图生成，遵循 iOS / Android 真实组件尺度。\n---\n\n# App 界面概念图生成\n\n专注原生移动端 App 界面与关键流程的高定概念图生成，遵循 iOS / Android 真实组件尺度。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "canvas-design",
    slug: "canvas-design",
    title: "视觉艺术海报编排",
    description:
      "Anthropic 开源设计哲学技能：先建立视觉美学宣言，再产出精工级 PNG / PDF 平面艺术与海报作品。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "海报 · 平面设计",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/canvas-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/canvas-design.jpg",
      "/api/loom/official-skills/preview/canvas-design-2.jpg",
    ],
    sourceRepo: "anthropics/skills",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/canvas-design",
    keywords: ["平面设计", "海报", "PNG", "PDF", "视觉艺术", "构图"],
    samplePrompts: [
      {
        label: "展览海报",
        prompt: "为「声音与建筑」当代艺术展设计一张极具几何呼吸感与细腻排版层次的平面海报。",
      },
      {
        label: "黑胶封套",
        prompt: "用极简主义平面设计语言创作一张实验电子乐专辑封套视觉。",
      },
      {
        label: "活动邀请函",
        prompt: "设计一张高定纸张质感、信息层级清晰的线下设计沙龙视觉海报。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: canvas-design\ndescription: Anthropic 开源设计哲学技能：先建立视觉美学宣言，再产出精工级 PNG / PDF 平面艺术与海报作品。\n---\n\n# 视觉艺术海报编排\n\nAnthropic 开源设计哲学技能：先建立视觉美学宣言，再产出精工级 PNG / PDF 平面艺术与海报作品。\n\n来源：anthropics/skills (Apache-2.0)",
  },
  {
    id: "logo-design",
    slug: "logo-design",
    title: "品牌 Logo 全流程设计",
    description:
      "从品牌 Brief、概念发散、标识类型选型（Wordmark/Monogram/图形标）到 SVG 矢量交付的完整 Logo 技能。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "矢量 Logo · VI",
    compatLabel: "适配 Brand · Chief",
    previewImage: "/api/loom/official-skills/preview/logo-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/logo-design.jpg",
      "/api/loom/official-skills/preview/logo-design-2.jpg",
    ],
    sourceRepo: "kaankiziltug/logo-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/logo-design",
    keywords: ["Logo", "商标", "品牌标识", "SVG", "VI", "视觉识别"],
    samplePrompts: [
      {
        label: "科技品牌",
        prompt:
          "为一家名为「Pulsewave」的音频 AI 硬件品牌设计 3 个差异化 Logo 概念方向（图形标 + 字体标）。",
      },
      {
        label: "户外咖啡",
        prompt: "为山野露营咖啡品牌「Alderpeak」设计极简几何标志与单色反白规范。",
      },
      {
        label: "字母标",
        prompt:
          "为设计工作室「Open DesignBot」设计一套可缩放至 16px 依然清晰的 Monogram 字母标志。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: logo-design\ndescription: 从品牌 Brief、概念发散、标识类型选型（Wordmark/Monogram/图形标）到 SVG 矢量交付的完整 Logo 技能。\n---\n\n# 品牌 Logo 全流程设计\n\n从品牌 Brief、概念发散、标识类型选型（Wordmark/Monogram/图形标）到 SVG 矢量交付的完整 Logo 技能。\n\n来源：kaankiziltug/logo-design-skill (MIT)",
  },
  {
    id: "brandkit",
    slug: "brandkit",
    title: "品牌规范画板生成",
    description:
      "一键生成高定 Brand Guidelines 展示板，涵盖 Logo 变体、色板体系、字体层次与延展物料同框呈现。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "VI 画板 · 品牌手册",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/brandkit.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/brandkit.jpg",
      "/api/loom/official-skills/preview/brandkit-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/brandkit",
    keywords: ["品牌手册", "VI", "Brandkit", "规范板", "视觉识别"],
    samplePrompts: [
      {
        label: "整套 VI 板",
        prompt:
          "为一个极简有机茶饮品牌生成整张高定品牌视觉规范画板，含主标志、色卡、字体与包装延展。",
      },
      {
        label: "科技品牌",
        prompt: "为开发者效率工具生成黑白灰 + 单强调色的 Bento 式 Brand Guidelines 总览图。",
      },
      {
        label: "潮牌视觉",
        prompt: "生成一套包含吊牌、贴纸、色票与字标的年轻化生活方式品牌手册板。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: brandkit\ndescription: 一键生成高定 Brand Guidelines 展示板，涵盖 Logo 变体、色板体系、字体层次与延展物料同框呈现。\n---\n\n# 品牌规范画板生成\n\n一键生成高定 Brand Guidelines 展示板，涵盖 Logo 变体、色板体系、字体层次与延展物料同框呈现。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "color-expert",
    slug: "color-expert",
    title: "OKLCH 色彩科学专家",
    description:
      "内含 28.6 万字色彩科学参考库：OKLCH/OKLAB 感知均匀色阶、语义 Token、无障碍对比度与和谐配色算法。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "OKLCH · 色板科学",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/color-expert.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/color-expert.jpg",
      "/api/loom/official-skills/preview/color-expert-2.jpg",
    ],
    sourceRepo: "meodai/skill.color-expert",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/color-expert",
    keywords: ["配色", "色彩", "OKLCH", "色板", "对比度", "Tokens"],
    samplePrompts: [
      {
        label: "构建色板",
        prompt:
          "基于 OKLCH 感知均匀亮度，为一个浅雾灰 + 曜石黑工作台生成完整的 11 级中性灰阶与浅/深色语义变量。",
      },
      {
        label: "对比度审计",
        prompt: "检查并优化当前页面文字与按钮在深浅模式下的 WCAG AA/AAA 对比度。",
      },
      {
        label: "品牌配色",
        prompt: "围绕「温润陶土红 #8C3B2A」推导一套杂志感低饱和辅助色与表面层级。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: color-expert\ndescription: 内含 28.6 万字色彩科学参考库：OKLCH/OKLAB 感知均匀色阶、语义 Token、无障碍对比度与和谐配色算法。\n---\n\n# OKLCH 色彩科学专家\n\n内含 28.6 万字色彩科学参考库：OKLCH/OKLAB 感知均匀色阶、语义 Token、无障碍对比度与和谐配色算法。\n\n来源：meodai/skill.color-expert (Community)",
  },
  {
    id: "creative-director",
    slug: "creative-director",
    title: "创意总监多维发散",
    description:
      "内置 20+ 经典创意方法论（SIT / TRIZ / SCAMPER / 跨界联结）与递归自评机制，打破平庸第一直觉。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "创意总监 · 概念发散",
    compatLabel: "适配 Chief · Brand",
    previewImage: "/api/loom/official-skills/preview/creative-director.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/creative-director.jpg",
      "/api/loom/official-skills/preview/creative-director-2.jpg",
    ],
    sourceRepo: "smixs/creative-director-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/creative-director",
    keywords: ["创意总监", "头脑风暴", "概念", "TRIZ", "广告", "视觉方向"],
    samplePrompts: [
      {
        label: "战役创意",
        prompt:
          "用 3 种不同创意方法论，为新品发布会产出 3 个反常识的核心视觉大创意，并各自打分筛选。",
      },
      {
        label: "破局思路",
        prompt:
          "我们的落地页看起来太像普通 SaaS 模板了，请从创意总监视角给出 3 个完全跳出套路的叙事钩子。",
      },
      {
        label: "视觉隐喻",
        prompt:
          "为「多智能体协作画布」构思 5 个具象且高级的视觉隐喻，避免出现大脑、电路板和机器人。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: creative-director\ndescription: 内置 20+ 经典创意方法论（SIT / TRIZ / SCAMPER / 跨界联结）与递归自评机制，打破平庸第一直觉。\n---\n\n# 创意总监多维发散\n\n内置 20+ 经典创意方法论（SIT / TRIZ / SCAMPER / 跨界联结）与递归自评机制，打破平庸第一直觉。\n\n来源：smixs/creative-director-skill (Community)",
  },
  {
    id: "anatomy",
    slug: "anatomy",
    title: "等距物理机器原理图",
    description:
      "一句话把抽象技术原理画成一台可交互的等距精密机器（表盘/抽屉/阀门/实时读数），纯 HTML/SVG 运行。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "交互图解 · Isometric",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/anatomy.webp",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/anatomy.webp",
      "/api/loom/official-skills/preview/anatomy-2.webp",
    ],
    sourceRepo: "wheresryan22/anatomy",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/anatomy",
    keywords: ["等距", "原理图", "机器", "交互图解", "SVG", "技术可视化"],
    samplePrompts: [
      {
        label: "AI 推理机",
        prompt: "把「LLM Token 采样与 KV Cache 机制」画成一台可点击交互的等距精密仪器原理图。",
      },
      {
        label: "咖啡萃取",
        prompt: "把意式浓缩咖啡机的压力、水温与萃取过程做成一台可交互等距解剖图。",
      },
      {
        label: "网络协议",
        prompt: "把 HTTPS 握手与加密传输过程画成一套带阀门与密钥齿轮的物理机械装置。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: anatomy\ndescription: 一句话把抽象技术原理画成一台可交互的等距精密机器（表盘/抽屉/阀门/实时读数），纯 HTML/SVG 运行。\n---\n\n# 等距物理机器原理图\n\n一句话把抽象技术原理画成一台可交互的等距精密机器（表盘/抽屉/阀门/实时读数），纯 HTML/SVG 运行。\n\n来源：wheresryan22/anatomy (MIT)",
  },
  {
    id: "anidoodle",
    slug: "anidoodle",
    title: "32 种笔触手绘延时动画",
    description:
      "纯代码绘制彩铅、水彩、炭笔、刺绣、木刻、Riso、蓝图等 32 种笔触静帧、作画延时片与配乐短片。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "32 笔触 · 延时作画",
    compatLabel: "适配 Motion · Brand",
    previewImage: "/api/loom/official-skills/preview/anidoodle.gif",
    previewKind: "image",
    sourceRepo: "alexgreensh/anidoodle",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/anidoodle",
    keywords: ["手绘动画", "延时作画", "水彩", "彩铅", "刺绣", "木刻", "Canvas"],
    samplePrompts: [
      {
        label: "水彩延时",
        prompt: "用水彩笔触做一个 8 秒钟海边灯塔从落笔到成画的延时作画网页动画。",
      },
      {
        label: "木刻版画",
        prompt: "用木刻版画线条风格绘制一幅城市夜景插画并带逐笔绘制回放。",
      },
      {
        label: "蓝图绘制",
        prompt: "用工程蓝图白色粉笔线稿，动态演示一台复古相机的绘制过程。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: anidoodle\ndescription: 纯代码绘制彩铅、水彩、炭笔、刺绣、木刻、Riso、蓝图等 32 种笔触静帧、作画延时片与配乐短片。\n---\n\n# 32 种笔触手绘延时动画\n\n纯代码绘制彩铅、水彩、炭笔、刺绣、木刻、Riso、蓝图等 32 种笔触静帧、作画延时片与配乐短片。\n\n来源：alexgreensh/anidoodle (Apache-2.0)",
  },
  {
    id: "huashu-art-motion",
    slug: "huashu-art-motion",
    title: "花叔 35 流派艺术动效",
    description:
      "覆盖 35 种艺术流派（梵高/克里姆特/包豪斯/浮世绘/蒸汽波/新海诚）与 3B1B/Vox/Keynote 讲解动画语法。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "35 流派 · 动画语法",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/huashu-art-motion.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/huashu-art-motion.jpg",
      "/api/loom/official-skills/preview/huashu-art-motion-2.jpg",
      "/api/loom/official-skills/preview/huashu-art-motion-3.jpg",
    ],
    sourceRepo: "alchaincyf/huashu-art-motion",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/huashu-art-motion",
    keywords: ["花叔", "艺术动效", "3B1B", "Vox", "Kurzgesagt", "包豪斯", "动画"],
    samplePrompts: [
      {
        label: "Vox 讲解风",
        prompt: "用 Vox 信息图表动画语法，制作一段 15 秒介绍「设计系统如何提效」的网页动效演示。",
      },
      {
        label: "包豪斯几何",
        prompt: "用包豪斯构成主义动态几何风格，制作一个品牌片头开场动画。",
      },
      {
        label: "3B1B 数学风",
        prompt: "用 3Blue1Brown 黑板几何演绎风格，直观动态解释贝塞尔曲线的插值原理。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: huashu-art-motion\ndescription: 覆盖 35 种艺术流派（梵高/克里姆特/包豪斯/浮世绘/蒸汽波/新海诚）与 3B1B/Vox/Keynote 讲解动画语法。\n---\n\n# 花叔 35 流派艺术动效\n\n覆盖 35 种艺术流派（梵高/克里姆特/包豪斯/浮世绘/蒸汽波/新海诚）与 3B1B/Vox/Keynote 讲解动画语法。\n\n来源：alchaincyf/huashu-art-motion (MIT)",
  },
  {
    id: "lemo-opuscar",
    slug: "lemo-opuscar",
    title: "43 风格纯代码导演短片",
    description:
      "不用视频模型，用 HTML/Canvas/Three.js + 43 套油画/水墨/浮世绘风格包与 98 电影库逐帧导演风格化短片。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "43 风格 · 代码电影",
    compatLabel: "适配 Motion · Chief",
    previewImage: "/api/loom/official-skills/preview/lemo-opuscar.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/lemo-opuscar.jpg",
      "/api/loom/official-skills/preview/lemo-opuscar-2.jpg",
    ],
    sourceRepo: "lemomo-ai/lemo-opuscar",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/lemo-opuscar",
    keywords: ["代码短片", "油画", "水墨", "浮世绘", "导演", "电影风格", "MP4"],
    samplePrompts: [
      {
        label: "浮世绘短片",
        prompt: "用浮世绘浪花木版风格导演一段 10 秒「冲浪者穿越巨浪」的代码动画分镜。",
      },
      {
        label: "中国水墨",
        prompt: "用中国水墨留白风格设计一段「独行侠踏雪入山」三镜头短片脚本与 Canvas 渲染页。",
      },
      {
        label: "厚涂油画",
        prompt: "用印象派厚涂油画风格创作一段傍晚咖啡馆雨窗光影流动短片。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: lemo-opuscar\ndescription: 不用视频模型，用 HTML/Canvas/Three.js + 43 套油画/水墨/浮世绘风格包与 98 电影库逐帧导演风格化短片。\n---\n\n# 43 风格纯代码导演短片\n\n不用视频模型，用 HTML/Canvas/Three.js + 43 套油画/水墨/浮世绘风格包与 98 电影库逐帧导演风格化短片。\n\n来源：lemomo-ai/lemo-opuscar (MIT)",
  },
  {
    id: "animate",
    slug: "animate",
    title: "程序化单页故事动画",
    description:
      "单文件 Canvas 逐帧动画 + 合成配乐，内置剪纸、交叉排线墨线、Riso、速写本、数学、像素与等距 7 种风格。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "7 种风格 · Canvas 动画",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/animate.png",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/animate.png",
      "/api/loom/official-skills/preview/animate-2.png",
      "/api/loom/official-skills/preview/animate-3.jpg",
    ],
    sourceRepo: "cth9191/animate",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/animate",
    keywords: ["Canvas", "动画", "剪纸", "像素", "墨线", "讲解片", "故事片"],
    samplePrompts: [
      {
        label: "剪纸童话",
        prompt: "用多层剪纸投影风格，在单页 HTML Canvas 里制作一段「小狐狸寻找星星」12 秒动画。",
      },
      {
        label: "交叉墨线",
        prompt: "用钢笔交叉排线风格制作一段简短的「活字印刷简史」讲解动画。",
      },
      {
        label: "Riso 动效",
        prompt: "用 Riso 双色印刷质感制作一段轻快的产品核心卖点循环动画。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: animate\ndescription: 单文件 Canvas 逐帧动画 + 合成配乐，内置剪纸、交叉排线墨线、Riso、速写本、数学、像素与等距 7 种风格。\n---\n\n# 程序化单页故事动画\n\n单文件 Canvas 逐帧动画 + 合成配乐，内置剪纸、交叉排线墨线、Riso、速写本、数学、像素与等距 7 种风格。\n\n来源：cth9191/animate (MIT)",
  },
  {
    id: "inked-explainer",
    slug: "inked-explainer",
    title: "暖纸蓝图墨线讲解片",
    description:
      "高辨识度固定美学讲解片：暖色印刷纸 + 海军蓝蓝图交替、手绘道具叙事、打字标题与右上进度表盘。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "Remotion · 墨线讲解",
    compatLabel: "适配 Motion · Launch",
    previewImage: "/api/loom/official-skills/preview/inked-explainer.gif",
    previewKind: "image",
    sourceRepo: "mateo-khalil/inked-explainer",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/inked-explainer",
    keywords: ["墨线", "讲解片", "蓝图", "Remotion", "宣传视频", "暖纸"],
    samplePrompts: [
      {
        label: "产品讲解",
        prompt:
          "按暖纸 + 海军蓝蓝图手绘墨线风格，拆解一段 30 秒 Open DesignBot 无限画布产品介绍讲解片分镜与组件。",
      },
      {
        label: "概念科普",
        prompt:
          "用墨线手绘道具与右上进度表盘风格，设计一段解释「什么是 Agent Skill」的短视频方案。",
      },
      {
        label: "品牌故事",
        prompt: "用暖纸胶片颗粒 + 打字机标题美学，策划一段团队创业缘起短片。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: inked-explainer\ndescription: 高辨识度固定美学讲解片：暖色印刷纸 + 海军蓝蓝图交替、手绘道具叙事、打字标题与右上进度表盘。\n---\n\n# 暖纸蓝图墨线讲解片\n\n高辨识度固定美学讲解片：暖色印刷纸 + 海军蓝蓝图交替、手绘道具叙事、打字标题与右上进度表盘。\n\n来源：mateo-khalil/inked-explainer (MIT)",
  },
  {
    id: "reelmimic",
    slug: "reelmimic",
    title: "参考片风格克隆工作室",
    description:
      "拆解参考视频的剪辑节奏、镜头长度、转场、构图与运镜，用同一套视觉语法原创生成全新 2D 影片。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "参考拆解 · 2D 影片",
    compatLabel: "适配 Motion · Chief",
    previewImage: "/api/loom/official-skills/preview/reelmimic.gif",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/reelmimic.gif",
      "/api/loom/official-skills/preview/reelmimic-2.gif",
    ],
    sourceRepo: "edenfunf/reelmimic",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/reelmimic",
    keywords: ["拉片", "参考视频", "风格克隆", "运镜", "转场", "2D动画"],
    samplePrompts: [
      {
        label: "节奏拆解",
        prompt: "拆解一段快节奏产品发布宣传片的镜头节拍表与转场语言，并套用到我的新产品上。",
      },
      {
        label: "赛璐璐动画",
        prompt: "用复古日漫赛璐璐分镜语言，规划一段 15 秒都市清晨咖啡广告短片。",
      },
      {
        label: "动效仿写",
        prompt: "分析一个极简字体动态海报视频的构图与律动，生成全新主题的动画方案。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: reelmimic\ndescription: 拆解参考视频的剪辑节奏、镜头长度、转场、构图与运镜，用同一套视觉语法原创生成全新 2D 影片。\n---\n\n# 参考片风格克隆工作室\n\n拆解参考视频的剪辑节奏、镜头长度、转场、构图与运镜，用同一套视觉语法原创生成全新 2D 影片。\n\n来源：edenfunf/reelmimic (MIT)",
  },
  {
    id: "oil-motion",
    slug: "oil-motion",
    title: "滚动与指针叙事动效",
    description:
      "将视频或序列帧编译成随页面滚动、指针移动、拖动实时响应的高帧率交互式网页叙事动画。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "Scroll Motion · 网页交互",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/oil-motion.webp",
    previewKind: "image",
    sourceRepo: "oil-oil/oil-motion",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/oil-motion",
    keywords: ["滚动动画", "Scrollytelling", "指针交互", "序列帧", "网页动效"],
    samplePrompts: [
      {
        label: "苹果风滚动",
        prompt: "设计一个随鼠标滚轮推进的 3 段式硬件产品拆解交互叙事网页。",
      },
      {
        label: "指针视差",
        prompt: "做一个跟随光标轻度视差与视线追踪的创意个人主页首屏。",
      },
      {
        label: "时间轴编排",
        prompt: "把一段 4 幕品牌故事拆成带滚动进度映射与平滑缓动的交互网页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: oil-motion\ndescription: 将视频或序列帧编译成随页面滚动、指针移动、拖动实时响应的高帧率交互式网页叙事动画。\n---\n\n# 滚动与指针叙事动效\n\n将视频或序列帧编译成随页面滚动、指针移动、拖动实时响应的高帧率交互式网页叙事动画。\n\n来源：oil-oil/oil-motion (MIT)",
  },
  {
    id: "algorithmic-art",
    slug: "algorithmic-art",
    title: "p5.js 可复现生成艺术",
    description:
      "Anthropic 开源生成艺术技能：用种子随机数与数学流场在浏览器里实时渲染可复现、可调参的艺术画面。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "p5.js · 生成艺术",
    compatLabel: "适配 Motion · Brand",
    previewImage: "/api/loom/official-skills/preview/algorithmic-art.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/algorithmic-art.jpg",
      "/api/loom/official-skills/preview/algorithmic-art-2.jpg",
    ],
    sourceRepo: "anthropics/skills",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/algorithmic-art",
    keywords: ["生成艺术", "p5.js", "流场", "算法艺术", "交互画布"],
    samplePrompts: [
      {
        label: "柏林噪声流场",
        prompt: "用 p5.js 创作一幅带种子切换与参数滑块的「水墨风柏林噪声流场」可交互生成艺术页。",
      },
      {
        label: "几何声波",
        prompt: "用同心圆与谐波干涉公式生成一幅极简黑白印刷感动态海报。",
      },
      {
        label: "粒子星云",
        prompt: "创作一幅低饱和暖杏与靛蓝配色的有机生长粒子系统画作。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: algorithmic-art\ndescription: Anthropic 开源生成艺术技能：用种子随机数与数学流场在浏览器里实时渲染可复现、可调参的艺术画面。\n---\n\n# p5.js 可复现生成艺术\n\nAnthropic 开源生成艺术技能：用种子随机数与数学流场在浏览器里实时渲染可复现、可调参的艺术画面。\n\n来源：anthropics/skills (Apache-2.0)",
  },
  {
    id: "emilkowalski-motion",
    slug: "emilkowalski-motion",
    title: "Emil 交互微动效法则",
    description:
      "源自 Emil Kowalski 的高频产品微交互指南：弹簧阻尼、弹窗进出场、按钮按压反馈与零干扰动效纪律。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "微动效 · 交互手感",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/emilkowalski-motion.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/emilkowalski-motion.jpg",
      "/api/loom/official-skills/preview/emilkowalski-motion-2.jpg",
    ],
    sourceRepo: "emilkowalski/skills",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/emilkowalski-motion",
    keywords: ["Emil", "微动效", "缓动曲线", "交互手感", "过渡"],
    samplePrompts: [
      {
        label: "手感优化",
        prompt: "按 Emil 动效纪律，优化这个网页里弹窗、抽屉与标签切换的缓动曲线和时长。",
      },
      {
        label: "按钮反馈",
        prompt: "给主操作胶囊、开关与复制图标补上克制的微按压反馈与状态切换过渡。",
      },
      {
        label: "降噪精简",
        prompt: "审查页面里过度花哨的入场动画，只保留真正提升操作反馈的交互动效。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: emilkowalski-motion\ndescription: 源自 Emil Kowalski 的高频产品微交互指南：弹簧阻尼、弹窗进出场、按钮按压反馈与零干扰动效纪律。\n---\n\n# Emil 交互微动效法则\n\n源自 Emil Kowalski 的高频产品微交互指南：弹簧阻尼、弹窗进出场、按钮按压反馈与零干扰动效纪律。\n\n来源：emilkowalski/skills (Community)",
  },
  {
    id: "review-animations",
    slug: "review-animations",
    title: "界面动效质量评审",
    description:
      "对照高标准设计工程规范逐项审查网页动画代码：性能重排、帧率卡顿、时长失衡与减弱动效降级。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "动效评审 · 性能审计",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/review-animations.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/review-animations.jpg",
      "/api/loom/official-skills/preview/review-animations-2.jpg",
    ],
    sourceRepo: "emilkowalski/skills",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/review-animations",
    keywords: ["动效评审", "动画审计", "GPU", "性能", "reduced-motion"],
    samplePrompts: [
      {
        label: "代码审查",
        prompt: "审查这张网页卡片的 CSS/JS 动画，指出触发布局重排或体感拖沓的问题并直接修复。",
      },
      {
        label: "节奏校准",
        prompt: "统一页面内所有 hover、modal、toast 的过渡时间与缓动曲线。",
      },
      {
        label: "无障碍降级",
        prompt: "检查并补齐 prefers-reduced-motion 降级规则。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: review-animations\ndescription: 对照高标准设计工程规范逐项审查网页动画代码：性能重排、帧率卡顿、时长失衡与减弱动效降级。\n---\n\n# 界面动效质量评审\n\n对照高标准设计工程规范逐项审查网页动画代码：性能重排、帧率卡顿、时长失衡与减弱动效降级。\n\n来源：emilkowalski/skills (Community)",
  },
  {
    id: "hallmark",
    slug: "hallmark",
    title: "Hallmark 反 AI 味网页设计",
    description:
      "自带成品高定主题库（hum/lumen 等）与宏结构菜谱，支持建站、审计、旧站改版与参考站语言拆解。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "反 AI 味 · 主题库",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/hallmark.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/hallmark.jpg",
      "/api/loom/official-skills/preview/hallmark-2.jpg",
    ],
    sourceRepo: "Nutlope/hallmark",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/hallmark",
    keywords: ["Hallmark", "反AI味", "网页设计", "落地页", "审计", "改版"],
    samplePrompts: [
      {
        label: "品牌官网",
        prompt: "用 Hallmark 反 AI 套路美学，为一家精品建筑事务所做一个极简编辑风单页官网。",
      },
      {
        label: "网页审计",
        prompt: "用 Hallmark 标准审查当前网页，挑出所有 AI 模板痕迹并给出精修方案。",
      },
      {
        label: "参考拆解",
        prompt: "提炼一个参考网站的版式比例、留白节奏与字体层次，应用到我的新产品页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: hallmark\ndescription: 自带成品高定主题库（hum/lumen 等）与宏结构菜谱，支持建站、审计、旧站改版与参考站语言拆解。\n---\n\n# Hallmark 反 AI 味网页设计\n\n自带成品高定主题库（hum/lumen 等）与宏结构菜谱，支持建站、审计、旧站改版与参考站语言拆解。\n\n来源：Nutlope/hallmark (MIT)",
  },
  {
    id: "website-cloner",
    slug: "website-cloner",
    title: "Website Cloner 网址高保真复刻",
    description:
      "输入公开网址，自动完成浏览器实采、DESIGN.md 规范锁定、区块骨架拆解与双端高保真原型复刻。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "网址复刻 · DESIGN.md",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/website-cloner.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/website-cloner.jpg",
      "/api/loom/official-skills/preview/website-cloner-2.jpg",
    ],
    sourceRepo: "JCodesMore/ai-website-cloner-template",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/website-cloner",
    keywords: ["网址复刻", "网站克隆", "参考站", "URL", "原型", "DESIGN.md"],
    samplePrompts: [
      {
        label: "画布原型复刻",
        prompt:
          "参考这个公开网站：https://linear.app ，按 website-cloner 流程先提取 DESIGN.md，再在画布生成高保真单页原型与发布前替换清单。",
      },
      {
        label: "保留骨架换皮",
        prompt:
          "按 website-cloner 拆解这个参考站的版式骨架与节奏，但皮肤换成我当前绑定的 DESIGN.md 品牌规范。",
      },
      {
        label: "输出工程源码",
        prompt:
          "按 website-cloner 五阶段流程，把目标网址拆解并复刻成模块化 Tailwind 响应式前端页面。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: website-cloner\ndescription: 输入任意公开网址，自动完成页面侦察、DESIGN.md 视觉规范沉淀、分区块高保真复刻与双端对照校验，并输出版权替换清单。\n---\n\n# 网址结构拆解与高保真原型复刻（Website Cloner）\n\n输入任意公开网址，自动完成浏览器实采、DESIGN.md 规范沉淀、分区块原型复刻与发布前替换清单输出。\n\n来源：JCodesMore/ai-website-cloner-template (MIT)",
  },
  {
    id: "oil-ui",
    slug: "oil-ui",
    title: "Oil UI 多方向比稿设计",
    description:
      "围绕同一需求生成多个差异化视觉方向，做成并排比稿对照页并结合真实截图评审，快速敲定最佳美学。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "多方向比稿 · 界面探索",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/oil-ui.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/oil-ui.jpg",
      "/api/loom/official-skills/preview/oil-ui-2.jpg",
    ],
    sourceRepo: "oil-oil/oil-ui",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/oil-ui",
    keywords: ["比稿", "多方向", "UI探索", "风格对比", "网页设计"],
    samplePrompts: [
      {
        label: "3 方向比稿",
        prompt:
          "为 AI 笔记应用首页产出 3 个截然不同的视觉方向（瑞士编辑风 / 暖纸手作 / 精密深色），做成同屏对比页。",
      },
      {
        label: "首屏探索",
        prompt: "为新品发布页快速生成 2 套差异化首屏排版方案供团队拍板。",
      },
      {
        label: "组件比稿",
        prompt: "为定价卡片区探索 3 种视觉密度不同的设计方案。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: oil-ui\ndescription: 围绕同一需求生成多个差异化视觉方向，做成并排比稿对照页并结合真实截图评审，快速敲定最佳美学。\n---\n\n# Oil UI 多方向比稿设计\n\n围绕同一需求生成多个差异化视觉方向，做成并排比稿对照页并结合真实截图评审，快速敲定最佳美学。\n\n来源：oil-oil/oil-ui (MIT)",
  },
  {
    id: "impeccable",
    slug: "impeccable",
    title: "Impeccable 界面精修大师",
    description:
      "前端界面全面诊断与精修指南：从视觉层级、留白、字体、色彩、微文案到极端边界状态一次打磨到位。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "全维精修 · UI 审计",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/impeccable.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/impeccable.jpg",
      "/api/loom/official-skills/preview/impeccable-2.jpg",
    ],
    sourceRepo: "pbakaus/impeccable",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/impeccable",
    keywords: ["Impeccable", "精修", "UI审计", "去AI味", "体验打磨"],
    samplePrompts: [
      {
        label: "视觉降噪",
        prompt:
          "用 Impeccable 标准帮我精简这个网页，去掉多余边框、徽章和重复卡片，让视觉焦点更聚焦。",
      },
      {
        label: "提升张力",
        prompt: "当前页面太平淡像普通后台，请保持克制的前提下强化首屏排版张力与层次。",
      },
      {
        label: "全面体检",
        prompt: "从层次、留白、文案、无障碍与边缘态全面体检当前界面并直接修复。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: impeccable\ndescription: 前端界面全面诊断与精修指南：从视觉层级、留白、字体、色彩、微文案到极端边界状态一次打磨到位。\n---\n\n# Impeccable 界面精修大师\n\n前端界面全面诊断与精修指南：从视觉层级、留白、字体、色彩、微文案到极端边界状态一次打磨到位。\n\n来源：pbakaus/impeccable (Apache-2.0)",
  },
  {
    id: "nothing-design",
    slug: "nothing-design",
    title: "Nothing 工业点阵设计系统",
    description:
      "Nothing 标志性点阵字体、单色黑白灰 + 极少量正红强调、透明与精密硬件工业质感设计系统。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "工业美学 · 点阵系统",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/nothing-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/nothing-design.jpg",
      "/api/loom/official-skills/preview/nothing-design-2.jpg",
    ],
    sourceRepo: "dominikmartn/nothing-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/nothing-design",
    keywords: ["Nothing", "点阵", "工业风", "单色", "硬件", "设计系统"],
    samplePrompts: [
      {
        label: "硬件官网",
        prompt: "用 Nothing 工业点阵设计语言，做一个无线降噪耳机产品发布单页。",
      },
      {
        label: "极客仪表盘",
        prompt: "用黑白单色 + 点阵数字 + 红点状态灯设计一个极简系统监控面板。",
      },
      {
        label: "音频播放器",
        prompt: "设计一个带精密刻度与点阵显示区的网页版播客/黑胶播放器。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: nothing-design\ndescription: Nothing 标志性点阵字体、单色黑白灰 + 极少量正红强调、透明与精密硬件工业质感设计系统。\n---\n\n# Nothing 工业点阵设计系统\n\nNothing 标志性点阵字体、单色黑白灰 + 极少量正红强调、透明与精密硬件工业质感设计系统。\n\n来源：dominikmartn/nothing-design-skill (MIT)",
  },
  {
    id: "taste-skill",
    slug: "taste-skill",
    title: "Taste 反套路落地页引擎",
    description:
      "高口碑反 AI 味前端设计技能：强控排版比例、不对称留白与品牌质感，告别千篇一律的模板落地页。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "落地页 · 高品位前端",
    compatLabel: "适配 Builder · Launch",
    previewImage: "/api/loom/official-skills/preview/taste-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/taste-skill.jpg",
      "/api/loom/official-skills/preview/taste-skill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/taste-skill",
    keywords: ["Taste", "落地页", "反套路", "作品集", "高级感", "网页"],
    samplePrompts: [
      {
        label: "SaaS 首页",
        prompt: "用 Taste 高品位前端规范做一个开发者 AI 协作平台首页，杜绝紫色发光与三列图标墙。",
      },
      {
        label: "个人作品集",
        prompt: "为一位资深产品设计师制作克制、充满作品呼吸感的个人作品集网站。",
      },
      {
        label: "品牌着陆页",
        prompt: "做一个高端独立咖啡烘焙品牌的产品故事着陆页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: taste-skill\ndescription: 高口碑反 AI 味前端设计技能：强控排版比例、不对称留白与品牌质感，告别千篇一律的模板落地页。\n---\n\n# Taste 反套路落地页引擎\n\n高口碑反 AI 味前端设计技能：强控排版比例、不对称留白与品牌质感，告别千篇一律的模板落地页。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "brutalist-skill",
    slug: "brutalist-skill",
    title: "瑞士粗野机械美学",
    description:
      "融合瑞士国际印刷网格与军工终端质感的硬核界面风格：清晰栅格线、等宽标号、零多余圆角装饰。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "瑞士网格 · 粗野主义",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/brutalist-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/brutalist-skill.jpg",
      "/api/loom/official-skills/preview/brutalist-skill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/brutalist-skill",
    keywords: ["粗野主义", "瑞士网格", "Brutalist", "机械感", "终端风"],
    samplePrompts: [
      {
        label: "硬核工具页",
        prompt: "用瑞士粗野主义网格与精密终端字体，做一个开源命令行工具官网。",
      },
      {
        label: "展览日程",
        prompt: "用高对比黑白粗野印刷排版做一个设计双年展日程与购票页。",
      },
      {
        label: "技术宣言",
        prompt: "做一份带等宽编号与严密栅格边框的架构白皮书单页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: brutalist-skill\ndescription: 融合瑞士国际印刷网格与军工终端质感的硬核界面风格：清晰栅格线、等宽标号、零多余圆角装饰。\n---\n\n# 瑞士粗野机械美学\n\n融合瑞士国际印刷网格与军工终端质感的硬核界面风格：清晰栅格线、等宽标号、零多余圆角装饰。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "minimalist-skill",
    slug: "minimalist-skill",
    title: "暖单色极简编辑风",
    description:
      "温润纸色单色体系、克制字体对比与扁平 Bento 网格，适合高端内容品牌、出版物与个人专栏。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "暖单色 · 编辑极简",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/minimalist-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/minimalist-skill.jpg",
      "/api/loom/official-skills/preview/minimalist-skill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/minimalist-skill",
    keywords: ["极简", "暖单色", "编辑风", "出版", "Bento", "网页"],
    samplePrompts: [
      {
        label: "品牌专刊",
        prompt: "用暖单色编辑极简美学做一个独立香氛品牌的原料故事专题页。",
      },
      {
        label: "个人专栏",
        prompt: "设计一个阅读体验极致舒适的周刊订阅与文章精选首页。",
      },
      {
        label: "工作室主页",
        prompt: "做一个克制留白、仅靠字体大小与细线构筑层次的设计工作室官网。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: minimalist-skill\ndescription: 温润纸色单色体系、克制字体对比与扁平 Bento 网格，适合高端内容品牌、出版物与个人专栏。\n---\n\n# 暖单色极简编辑风\n\n温润纸色单色体系、克制字体对比与扁平 Bento 网格，适合高端内容品牌、出版物与个人专栏。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "soft-skill",
    slug: "soft-skill",
    title: "高端工作室柔光质感",
    description:
      "教 AI 像顶级创意代理公司一样打磨网页：精确字号阶梯、轻盈空气感投影、柔和圆角与高级留白。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "Agency 质感 · 柔光",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/soft-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/soft-skill.jpg",
      "/api/loom/official-skills/preview/soft-skill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/soft-skill",
    keywords: ["工作室", "柔光", "圆角", "阴影", "高级感", "Agency"],
    samplePrompts: [
      {
        label: "消费科技",
        prompt: "用顶级设计工作室的柔光浅色质感，做一个智能家居产品介绍页。",
      },
      {
        label: "创意工具",
        prompt: "设计一个温润、亲和且细节精致的播客剪辑工具官网。",
      },
      {
        label: "定价页",
        prompt: "做一个卡片层级清晰、视觉极其通透的 SaaS 订阅方案页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: soft-skill\ndescription: 教 AI 像顶级创意代理公司一样打磨网页：精确字号阶梯、轻盈空气感投影、柔和圆角与高级留白。\n---\n\n# 高端工作室柔光质感\n\n教 AI 像顶级创意代理公司一样打磨网页：精确字号阶梯、轻盈空气感投影、柔和圆角与高级留白。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "redesign-skill",
    slug: "redesign-skill",
    title: "旧网页高端改版升级",
    description:
      "先诊断现有网页的平庸与视觉杂乱病灶，再系统性升级排版、配色、留白与信息架构到高定水准。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "旧站升级 · 视觉重塑",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/redesign-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/redesign-skill.jpg",
      "/api/loom/official-skills/preview/redesign-skill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/redesign-skill",
    keywords: ["改版", "重设计", "Redesign", "升级", "网页优化"],
    samplePrompts: [
      {
        label: "彻底改版",
        prompt: "把我画布上现有的产品首页按高定品牌水准全面改版，保留所有业务内容但彻底重做视觉。",
      },
      {
        label: "首屏重塑",
        prompt: "诊断并重构当前网页略显老气的首屏布局与按钮层级。",
      },
      {
        label: "去杂乱",
        prompt: "精简当前数据看板里的多余边框和装饰，升级为安静精密的现代界面。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: redesign-skill\ndescription: 先诊断现有网页的平庸与视觉杂乱病灶，再系统性升级排版、配色、留白与信息架构到高定水准。\n---\n\n# 旧网页高端改版升级\n\n先诊断现有网页的平庸与视觉杂乱病灶，再系统性升级排版、配色、留白与信息架构到高定水准。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "gpt-tasteskill",
    slug: "gpt-tasteskill",
    title: "GSAP 动态布局创意页",
    description:
      "面向高表现力创意网站的 UX/UI 与 GSAP 动效工程指南，打破固定模板结构，强调独特构图与滚动编排。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "创意网页 · GSAP 动效",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/gpt-tasteskill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/gpt-tasteskill.jpg",
      "/api/loom/official-skills/preview/gpt-tasteskill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/gpt-tasteskill",
    keywords: ["GSAP", "动态布局", "创意网站", "交互动效", "前端"],
    samplePrompts: [
      {
        label: "创意发布页",
        prompt: "做一个带细腻滚动视差与大字体动态进场的独立游戏发布页。",
      },
      {
        label: "交互作品集",
        prompt: "做一个非传统布局、带流畅悬停与页面转场的设计作品展示页。",
      },
      {
        label: "品牌故事页",
        prompt: "用横向叙事与克制 GSAP 节奏讲完一个 5 幕品牌起源故事。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: gpt-tasteskill\ndescription: 面向高表现力创意网站的 UX/UI 与 GSAP 动效工程指南，打破固定模板结构，强调独特构图与滚动编排。\n---\n\n# GSAP 动态布局创意页\n\n面向高表现力创意网站的 UX/UI 与 GSAP 动效工程指南，打破固定模板结构，强调独特构图与滚动编排。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "image-to-code-skill",
    slug: "image-to-code-skill",
    title: "先图后码高保真建站",
    description:
      "对视觉要求极高的页面，先定调并生成视觉参考概念图锁死构图与光影，再 1:1 还原成可交互网页代码。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "以图定调 · 1:1 还原",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/image-to-code-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/image-to-code-skill.jpg",
      "/api/loom/official-skills/preview/image-to-code-skill-2.jpg",
    ],
    sourceRepo: "Leonxlnx/taste-skill",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/image-to-code-skill",
    keywords: ["图转码", "先图后码", "高保真", "网页还原", "视觉锁定"],
    samplePrompts: [
      {
        label: "概念转网页",
        prompt: "先生成一张高定艺术画廊官网首屏视觉图锁定氛围，再精准还原为可交互 HTML 网页。",
      },
      {
        label: "参考图还原",
        prompt: "把画布上这张设计稿图片高保真还原成响应式网页，保留原版间距、字号和配色。",
      },
      {
        label: "双步精做",
        prompt: "为新品智能手表先定视觉首图再落地完整展示页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: image-to-code-skill\ndescription: 对视觉要求极高的页面，先定调并生成视觉参考概念图锁死构图与光影，再 1:1 还原成可交互网页代码。\n---\n\n# 先图后码高保真建站\n\n对视觉要求极高的页面，先定调并生成视觉参考概念图锁死构图与光影，再 1:1 还原成可交互网页代码。\n\n来源：Leonxlnx/taste-skill (Community)",
  },
  {
    id: "jakub-interfaces",
    slug: "jakub-interfaces",
    title: "Jakub 界面精修全家桶",
    description:
      "整合排版、色彩、表面/圆角/图标、布局、动效、无障碍与微文案的 9 合 1 界面精修与评审体系。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "9 合 1 · 像素级精修",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/jakub-interfaces.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/jakub-interfaces.jpg",
      "/api/loom/official-skills/preview/jakub-interfaces-2.jpg",
    ],
    sourceRepo: "jakubkrehel/skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/jakub-interfaces",
    keywords: ["Jakub", "better-ui", "排版", "圆角", "无障碍", "UI精修"],
    samplePrompts: [
      {
        label: "全面评审",
        prompt:
          "按 Jakub 界面精修标准，从排版、圆角同心度、光学对齐、配色与文案逐项检查并优化这个页面。",
      },
      {
        label: "表面质感",
        prompt: "打磨卡片阴影、边框发丝线与图标视觉平衡，让整个界面更精致。",
      },
      {
        label: "文案优化",
        prompt: "重写页面里的空状态、按钮标签与错误提示文案，让用户一眼知道下一步怎么做。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: jakub-interfaces\ndescription: 整合排版、色彩、表面/圆角/图标、布局、动效、无障碍与微文案的 9 合 1 界面精修与评审体系。\n---\n\n# Jakub 界面精修全家桶\n\n整合排版、色彩、表面/圆角/图标、布局、动效、无障碍与微文案的 9 合 1 界面精修与评审体系。\n\n来源：jakubkrehel/skills (MIT)",
  },
  {
    id: "emil-design-eng",
    slug: "emil-design-eng",
    title: "Emil 设计工程哲学",
    description:
      "Emil Kowalski 的设计工程心法：组件细节打磨、交互直觉、状态边界与「让人感觉顺手」的隐形工艺。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "设计工程 · 组件工艺",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/emil-design-eng.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/emil-design-eng.jpg",
      "/api/loom/official-skills/preview/emil-design-eng-2.jpg",
    ],
    sourceRepo: "emilkowalski/skills",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/emil-design-eng",
    keywords: ["设计工程", "Emil", "组件", "交互细节", "手感"],
    samplePrompts: [
      {
        label: "组件打磨",
        prompt: "用设计工程标准设计一套带键盘导航、焦点环与顺手反馈的命令面板弹窗。",
      },
      {
        label: "交互体检",
        prompt: "检查这个交互原型里哪些地方会让用户觉得生硬或误触，直接给出修正方案。",
      },
      {
        label: "表单体验",
        prompt: "重新设计一个响应即时、报错温和、细节到位的多步骤设置表单。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: emil-design-eng\ndescription: Emil Kowalski 的设计工程心法：组件细节打磨、交互直觉、状态边界与「让人感觉顺手」的隐形工艺。\n---\n\n# Emil 设计工程哲学\n\nEmil Kowalski 的设计工程心法：组件细节打磨、交互直觉、状态边界与「让人感觉顺手」的隐形工艺。\n\n来源：emilkowalski/skills (Community)",
  },
  {
    id: "lieflat-charts",
    slug: "lieflat-charts",
    title: "Lieflat 编辑风图表与报告",
    description:
      "Lupi 编辑叙事型 / Glance / Basics / Maps 高审美数据图表 + 12 套中英文整页 HTML 报告模板，单文件即开即发。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "12 套报告 · 编辑图表",
    compatLabel: "适配 Research · Chief",
    previewImage: "/api/loom/official-skills/preview/lieflat-charts.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/lieflat-charts.jpg",
      "/api/loom/official-skills/preview/lieflat-charts-2.jpg",
    ],
    sourceRepo: "moxt.ai / 躺在废墟里",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/lieflat-charts",
    keywords: ["图表", "数据可视化", "报告", "年报", "Lupi", "HTML报告", "信息图"],
    samplePrompts: [
      {
        label: "编辑风图表",
        prompt:
          "把这组 2024–2026 季度用户增长与留存数据做成一张杂志编辑风单文件 HTML 信息图，可直接发公众号。",
      },
      {
        label: "整页季报",
        prompt: "用 Lieflat 中文报告模板生成一份包含关键指标、趋势对比与结论摘要的整页经营季报。",
      },
      {
        label: "三秒快读",
        prompt: "用 Glance 仪表盘风格把 4 个渠道的投放 ROI 做成一图看懂的对比卡片。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: lieflat-charts\ndescription: Lupi 编辑叙事型 / Glance / Basics / Maps 高审美数据图表 + 12 套中英文整页 HTML 报告模板，单文件即开即发。\n---\n\n# Lieflat 编辑风图表与报告\n\nLupi 编辑叙事型 / Glance / Basics / Maps 高审美数据图表 + 12 套中英文整页 HTML 报告模板，单文件即开即发。\n\n来源：moxt.ai / 躺在废墟里 (Community)",
  },
  {
    id: "d3-visualization",
    slug: "d3-visualization",
    title: "D3.js 交互数据可视化",
    description:
      "使用 D3.js 构建力导向图、桑基图、树图、地理投影与自定义交互数据可视化，突破常规图表库限制。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "D3.js · 定制图表",
    compatLabel: "适配 Research · Builder",
    previewImage: "/api/loom/official-skills/preview/d3-visualization.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/d3-visualization.jpg",
      "/api/loom/official-skills/preview/d3-visualization-2.jpg",
    ],
    sourceRepo: "jiannanya/snow-d3",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/d3-visualization",
    keywords: ["D3", "桑基图", "力导向", "数据可视化", "交互图表", "SVG"],
    samplePrompts: [
      {
        label: "桑基流向图",
        prompt: "用 D3.js 绘制一张可悬停高亮路径的用户获客漏斗桑基图（Sankey Diagram）。",
      },
      {
        label: "知识图谱",
        prompt: "用 D3 力导向网络图可视化展示品牌资产与核心项目的关联关系，支持拖拽节点。",
      },
      {
        label: "层次旭日图",
        prompt: "用 D3 旭日图或矩阵树图展示年度预算在各业务线的分配比例。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: d3-visualization\ndescription: 使用 D3.js 构建力导向图、桑基图、树图、地理投影与自定义交互数据可视化，突破常规图表库限制。\n---\n\n# D3.js 交互数据可视化\n\n使用 D3.js 构建力导向图、桑基图、树图、地理投影与自定义交互数据可视化，突破常规图表库限制。\n\n来源：jiannanya/snow-d3 (Community)",
  },
  {
    id: "hand-drawn-diagrams",
    slug: "hand-drawn-diagrams",
    title: "Excalidraw 手绘结构图",
    description:
      "一句话生成手绘质感 Excalidraw 架构图、流程图与系统关系图，支持清爽 SVG / PNG 导出。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "手绘架构图 · SVG",
    compatLabel: "适配 Chief · Builder",
    previewImage: "/api/loom/official-skills/preview/hand-drawn-diagrams.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/hand-drawn-diagrams.jpg",
      "/api/loom/official-skills/preview/hand-drawn-diagrams-2.jpg",
    ],
    sourceRepo: "muthuishere/hand-drawn-diagrams",
    license: "Community",
    contentUrl: "/api/loom/official-skills/md/hand-drawn-diagrams",
    keywords: ["手绘", "架构图", "流程图", "Excalidraw", "白板", "草图"],
    samplePrompts: [
      {
        label: "系统架构",
        prompt: "用手绘草图风画一张「用户提问 → AI 路由 → 并发生成 → 渐进渲染」的系统流程图。",
      },
      {
        label: "业务闭环",
        prompt: "画一张轻松易懂的手绘风内容增长飞轮示意图，适合放进分享 PPT。",
      },
      {
        label: "对比草图",
        prompt: "用手绘白板风格对比「串行等待」与「并发边画边看」两种体验链路。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: hand-drawn-diagrams\ndescription: 一句话生成手绘质感 Excalidraw 架构图、流程图与系统关系图，支持清爽 SVG / PNG 导出。\n---\n\n# Excalidraw 手绘结构图\n\n一句话生成手绘质感 Excalidraw 架构图、流程图与系统关系图，支持清爽 SVG / PNG 导出。\n\n来源：muthuishere/hand-drawn-diagrams (Community)",
  },
  {
    id: "lottiefiles-motion-design",
    slug: "lottiefiles-motion-design",
    title: "LottieFiles 动效导演规范",
    description:
      "LottieFiles 官方动效技能：整合迪士尼动画原则、情绪人格映射、时序缓动表与 1/3 编排法则，通用于 CSS / GSAP / Framer Motion / Lottie。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "动效导演 · 全栈通用",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/lottiefiles-motion-design.svg",
    previewKind: "image",
    sourceRepo: "LottieFiles/motion-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/lottiefiles-motion-design",
    keywords: [
      "LottieFiles",
      "Lottie",
      "动效导演",
      "迪士尼原则",
      "缓动表",
      "微交互",
      "转场",
      "Motion",
    ],
    samplePrompts: [
      {
        label: "动效系统定调",
        prompt:
          "用 LottieFiles 动效导演规范，为我们的浅色雾感设计工作台制定一套品牌动效人格、进出场时序表与缓动曲线。",
      },
      {
        label: "微交互落地",
        prompt:
          "按迪士尼动画预期与跟随原则，为网页里的卡片展开、成功勾选与加载态编写流畅细腻的 CSS/SVG 动画。",
      },
      {
        label: "多元素编排",
        prompt:
          "用 1/3 编排法则重新设计这个首屏 5 个视觉块的入场错峰节奏，让主视觉先立住而不显杂乱。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: lottiefiles-motion-design\ndescription: LottieFiles 官方动效导演规范：将迪士尼动画原则、情绪节奏、时序缓动表与 1/3 编排法则应用到 CSS、GSAP、Framer Motion、Lottie 与交互网页动效。\n---\n\n# LottieFiles 动效导演规范\n\nLottieFiles 官方动效导演规范：将迪士尼动画原则、情绪节奏、时序缓动表与 1/3 编排法则应用到 CSS、GSAP、Framer Motion、Lottie 与交互网页动效。\n\n来源：LottieFiles/motion-design-skill (MIT)",
  },
  {
    id: "openmotion",
    slug: "openmotion",
    title: "OpenMotion 动态影像导演",
    description:
      "OpenMotion 开源动态影像与 Motion.md 导演体系：先规划视觉事件、镜头节拍、转场与跨镜头一致性，再协同代码动效与 AIGC 素材出片。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "Motion.md · 动态短片",
    compatLabel: "适配 Motion · Chief",
    previewImage: "/api/loom/official-skills/preview/openmotion.gif",
    previewGallery: [
      "/api/loom/official-skills/preview/openmotion.gif",
      "/api/loom/official-skills/preview/openmotion-2.gif",
      "/api/loom/official-skills/preview/openmotion-3.gif",
    ],
    previewKind: "image",
    sourceRepo: "nexu-io/openmotion",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/openmotion",
    keywords: [
      "OpenMotion",
      "Motion.md",
      "动态影像",
      "产品宣传片",
      "分镜",
      "镜头节拍",
      "转场",
      "视频",
    ],
    samplePrompts: [
      {
        label: "新品宣传片",
        prompt:
          "用 OpenMotion 导演方法，为我们的 AI 无限画布产品策划一条 15 秒发布短片：先出问题→方案镜头节拍与 Motion.md 分镜，再标出哪些镜头走代码动效、哪些走生图升级。",
      },
      {
        label: "品牌标识演绎",
        prompt: "用 OpenMotion 动态图形语法设计一段 8 秒品牌 Logo 拆解与重组片头动画网页。",
      },
      {
        label: "跨镜头一致性",
        prompt: "规划一条 5 镜连续动作产品广告分镜，锁定主视觉锚点与每镜衔接切点，避免切镜跳画风。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: openmotion\ndescription: OpenMotion 开源动态影像与 Motion.md 导演技能：先规划关键视觉事件、镜头节拍、转场与跨镜头一致性，再结合代码动效与 AIGC 素材产出可编辑的动态影片与分镜。\n---\n\n# OpenMotion 动态影像导演\n\nOpenMotion 开源动态影像与 Motion.md 导演技能：先规划关键视觉事件、镜头节拍、转场与跨镜头一致性，再结合代码动效与 AIGC 素材产出可编辑的动态影片与分镜。\n\n来源：nexu-io/openmotion (Apache-2.0)",
  },
  {
    id: "ppt-master",
    slug: "ppt-master",
    title: "PPT Master 原生幻灯片引擎",
    description:
      "8.2 万星原生 PPTX 制作引擎：把文档或主题编排成带原生形状、母版与流畅过渡的可编辑 PowerPoint。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "16:9 · 原生 PPTX",
    compatLabel: "适配 Chief · Brand",
    previewImage: "/api/loom/official-skills/preview/ppt-master.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/ppt-master.jpg",
      "/api/loom/official-skills/preview/ppt-master-2.jpg",
    ],
    sourceRepo: "hugohe3/ppt-master",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/ppt-master",
    keywords: ["PPT", "PPTX", "幻灯片", "演示文稿", "路演", "排版"],
    samplePrompts: [
      {
        label: "商业路演",
        prompt:
          "用 PPT Master 规范为我们的 AI 设计工作台做一份 10 页商业路演演示文稿，结构清晰、每页一个核心论点。",
      },
      {
        label: "方案汇报",
        prompt: "把这份季度复盘大纲拆解成 8 页高质感 16:9 汇报幻灯片，含数据图卡与路线图。",
      },
      {
        label: "文档转PPT",
        prompt: "把这份产品 PRD 文档浓缩成 6 页面向管理层的高管摘要演示页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: ppt-master\ndescription: 8.2 万星原生 PPTX 制作引擎：把文档或主题编排成带原生形状、母版与流畅过渡的可编辑 PowerPoint。\n---\n\n# PPT Master 原生幻灯片引擎\n\n8.2 万星原生 PPTX 制作引擎：把文档或主题编排成带原生形状、母版与流畅过渡的可编辑 PowerPoint。\n\n来源：hugohe3/ppt-master (MIT)",
  },
  {
    id: "frontend-slides",
    slug: "frontend-slides",
    title: "Frontend Slides 网页级幻灯片",
    description:
      "零依赖 16:9 网页级高审美演示文稿技能：强控反 AI 味排版、单页节奏与动效，并支持旧 PPT 翻新。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "16:9 · 网页 PPT",
    compatLabel: "适配 Builder · Chief",
    previewImage: "/api/loom/official-skills/preview/frontend-slides.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/frontend-slides.jpg",
      "/api/loom/official-skills/preview/frontend-slides-2.jpg",
    ],
    sourceRepo: "zarazhangrui/frontend-slides",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/frontend-slides",
    keywords: ["HTML PPT", "网页幻灯片", "Slides", "反AI味", "演示"],
    samplePrompts: [
      {
        label: "发布会Deck",
        prompt:
          "用 Frontend Slides 做一个零依赖单文件 HTML 新品发布会 16:9 演示文稿，支持键盘翻页。",
      },
      {
        label: "极简提案",
        prompt: "用瑞士极简排版做一份 6 页设计提案网页幻灯片，克制留白与清晰层次。",
      },
      {
        label: "旧稿翻新",
        prompt: "把这份枯燥的文字大纲重构成杂志感交互式网页演示文稿。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: frontend-slides\ndescription: 零依赖 16:9 网页级高审美演示文稿技能：强控反 AI 味排版、单页节奏与动效，并支持旧 PPT 翻新。\n---\n\n# Frontend Slides 网页级幻灯片\n\n零依赖 16:9 网页级高审美演示文稿技能：强控反 AI 味排版、单页节奏与动效，并支持旧 PPT 翻新。\n\n来源：zarazhangrui/frontend-slides (MIT)",
  },
  {
    id: "open-slide",
    slug: "open-slide",
    title: "Open Slide 智能体幻灯片框架",
    description:
      "专为 AI Agent 打造的新一代幻灯片框架，支持高表现力视觉组件、平滑转场与 3D 动效演示。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "Agent Slide · 动效演示",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/open-slide.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/open-slide.jpg",
      "/api/loom/official-skills/preview/open-slide-2.jpg",
    ],
    sourceRepo: "open-slide/open-slide",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/open-slide",
    keywords: ["Open Slide", "幻灯片", "3D转场", "交互PPT", "演示框架"],
    samplePrompts: [
      {
        label: "产品演示",
        prompt: "用 Open Slide 框架做一个带平滑过渡与产品界面特写的 6 页交互式演示文稿。",
      },
      {
        label: "技术分享",
        prompt: "用 Open Slide 制作一份带动态代码高亮与架构演进转场的技术分享 Deck。",
      },
      {
        label: "品牌故事",
        prompt: "制作一份电影感宽屏视觉叙事演示页，每页平滑过渡。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: open-slide\ndescription: 专为 AI Agent 打造的新一代幻灯片框架，支持高表现力视觉组件、平滑转场与 3D 动效演示。\n---\n\n# Open Slide 智能体幻灯片框架\n\n专为 AI Agent 打造的新一代幻灯片框架，支持高表现力视觉组件、平滑转场与 3D 动效演示。\n\n来源：open-slide/open-slide (MIT)",
  },
  {
    id: "oil-slide",
    slug: "oil-slide",
    title: "Oil Slide 先图后码可编辑 PPT",
    description:
      "Oil 系列新作：先由生图模型定调画出高设计感视觉整稿，再拆层还原为可编辑 HTML 与原生幻灯片。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "先图后码 · 可编辑PPT",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/oil-slide.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/oil-slide.jpg",
      "/api/loom/official-skills/preview/oil-slide-2.jpg",
    ],
    sourceRepo: "oil-oil/oil-slide",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/oil-slide",
    keywords: ["Oil Slide", "先图后码", "可编辑PPT", "高设计感", "幻灯片"],
    samplePrompts: [
      {
        label: "先图定调",
        prompt:
          "用 Oil Slide 先为消费硬件新品定调 4 页视觉概念稿，再拆层还原成文字可编辑的 HTML 幻灯片。",
      },
      {
        label: "品牌提案",
        prompt: "设计一套带大视觉背景与精准排版图层的品牌升级提案页。",
      },
      {
        label: "封面精修",
        prompt: "为年度设计大会制作一张电影级封面页与目录页组合。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: oil-slide\ndescription: Oil 系列新作：先由生图模型定调画出高设计感视觉整稿，再拆层还原为可编辑 HTML 与原生幻灯片。\n---\n\n# Oil Slide 先图后码可编辑 PPT\n\nOil 系列新作：先由生图模型定调画出高设计感视觉整稿，再拆层还原为可编辑 HTML 与原生幻灯片。\n\n来源：oil-oil/oil-slide (MIT)",
  },
  {
    id: "minimax-pptx-suite",
    slug: "minimax-pptx-suite",
    title: "MiniMax PPT 全流程编排套件",
    description:
      "融合总控编排、设计风格、配色字体与逐页制作 4 项专业技能的企业级幻灯片全链路规范。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "4 合 1 · 企业级 PPT",
    compatLabel: "适配 Chief · Brand",
    previewImage: "/api/loom/official-skills/preview/minimax-pptx-suite.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/minimax-pptx-suite.jpg",
      "/api/loom/official-skills/preview/minimax-pptx-suite-2.jpg",
    ],
    sourceRepo: "minimax-ai/skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/minimax-pptx-suite",
    keywords: ["MiniMax", "PPT", "配色字体", "版式", "编排", "汇报"],
    samplePrompts: [
      {
        label: "年度汇报",
        prompt: "按 MiniMax PPT 全流程套件，先定主辅色与字体体系，再输出 8 页企业年度战略汇报。",
      },
      {
        label: "方案比选",
        prompt: "做一份含架构对比表、里程碑甘特与成本收益卡的商业方案 Deck。",
      },
      {
        label: "视觉统一",
        prompt: "把零散的 6 页汇报内容统一成克制深蓝 + 雾灰的高管汇报视觉体系。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: minimax-pptx-suite\ndescription: 融合总控编排、设计风格、配色字体与逐页制作 4 项专业技能的企业级幻灯片全链路规范。\n---\n\n# MiniMax PPT 全流程编排套件\n\n融合总控编排、设计风格、配色字体与逐页制作 4 项专业技能的企业级幻灯片全链路规范。\n\n来源：minimax-ai/skills (MIT)",
  },
  {
    id: "kami-editorial-pdf",
    slug: "kami-editorial-pdf",
    title: "Kami 纸张级出版与报告排版",
    description:
      "好内容值得好纸张：面向白皮书、长文报告与 PDF 出版物的高级版式规则、留白节奏与打印级网格。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "出版排版 · PDF 报告",
    compatLabel: "适配 Chief · Research",
    previewImage: "/api/loom/official-skills/preview/kami-editorial-pdf.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/kami-editorial-pdf.jpg",
      "/api/loom/official-skills/preview/kami-editorial-pdf-2.jpg",
    ],
    sourceRepo: "tw93/kami",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/kami-editorial-pdf",
    keywords: ["Kami", "PDF", "出版", "报告排版", "白皮书", "电子书"],
    samplePrompts: [
      {
        label: "行业白皮书",
        prompt: "用 Kami 纸张级排版规范，把这篇 AI 设计趋势调研排成可导出 PDF 的出版级白皮书。",
      },
      {
        label: "研究长报",
        prompt: "用克制衬线标题、双栏脚注与清晰图表边距排版一份季度经营分析报告。",
      },
      {
        label: "作品集手册",
        prompt: "把这 5 个设计案例编排成一套适合打印与分享的极简作品集 PDF。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: kami-editorial-pdf\ndescription: 好内容值得好纸张：面向白皮书、长文报告与 PDF 出版物的高级版式规则、留白节奏与打印级网格。\n---\n\n# Kami 纸张级出版与报告排版\n\n好内容值得好纸张：面向白皮书、长文报告与 PDF 出版物的高级版式规则、留白节奏与打印级网格。\n\n来源：tw93/kami (MIT)",
  },
  {
    id: "html-ppt-studio",
    slug: "html-ppt-studio",
    title: "HTML PPT Studio 24 主题演播室",
    description:
      "内置 24 套成品视觉主题、31 种精密版式骨架与 20+ 过渡动效的专业级 HTML 演示文稿工作室。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "24 主题 · 31 版式",
    compatLabel: "适配 Builder · Chief",
    previewImage: "/api/loom/official-skills/preview/html-ppt-studio.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/html-ppt-studio.jpg",
      "/api/loom/official-skills/preview/html-ppt-studio-2.jpg",
    ],
    sourceRepo: "lewislulu/html-ppt-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/html-ppt-studio",
    keywords: ["HTML PPT", "24主题", "31版式", "演示文稿", "动效"],
    samplePrompts: [
      {
        label: "产品发布",
        prompt: "从 HTML PPT Studio 挑一套高端极简主题，搭配 6 种不重复版式做新品发布演示页。",
      },
      {
        label: "融资路演",
        prompt: "用数据大字卡、竞品矩阵与时间轴版式组合出一份 10 页创业融资 Pitch Deck。",
      },
      {
        label: "主题切换",
        prompt: "把同一份 5 页演示内容做成支持浅色编辑风与暗黑科技风一键切换的网页 PPT。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: html-ppt-studio\ndescription: 内置 24 套成品视觉主题、31 种精密版式骨架与 20+ 过渡动效的专业级 HTML 演示文稿工作室。\n---\n\n# HTML PPT Studio 24 主题演播室\n\n内置 24 套成品视觉主题、31 种精密版式骨架与 20+ 过渡动效的专业级 HTML 演示文稿工作室。\n\n来源：lewislulu/html-ppt-skill (MIT)",
  },
  {
    id: "visual-explainer",
    slug: "visual-explainer",
    title: "Visual Explainer 一页式图解汇报",
    description:
      "把复杂技术方案、架构差异、评审结论一键转化为结构清晰、可交互的富视觉 HTML 讲解页或演示页。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "方案可视化 · 单页汇报",
    compatLabel: "适配 Chief · Builder",
    previewImage: "/api/loom/official-skills/preview/visual-explainer.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/visual-explainer.jpg",
      "/api/loom/official-skills/preview/visual-explainer-2.jpg",
    ],
    sourceRepo: "nicobailon/visual-explainer",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/visual-explainer",
    keywords: ["可视化讲解", "一页报告", "方案评审", "HTML", "信息架构"],
    samplePrompts: [
      {
        label: "架构评审",
        prompt:
          "把这套多智能体协作架构做成一页式富视觉 HTML 评审讲解页，含核心流程、风险对比与结论。",
      },
      {
        label: "改版对比",
        prompt: "做一份新版 vs 旧版产品体验升级的可视化对比汇报页。",
      },
      {
        label: "项目立项",
        prompt: "把一份 3000 字立项文档提炼成领导 2 分钟能看完的可视化决策单页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: visual-explainer\ndescription: 把复杂技术方案、架构差异、评审结论一键转化为结构清晰、可交互的富视觉 HTML 讲解页或演示页。\n---\n\n# Visual Explainer 一页式图解汇报\n\n把复杂技术方案、架构差异、评审结论一键转化为结构清晰、可交互的富视觉 HTML 讲解页或演示页。\n\n来源：nicobailon/visual-explainer (MIT)",
  },
  {
    id: "baoyu-comic",
    slug: "baoyu-comic",
    title: "宝玉知识漫画与连环分格",
    description:
      "把枯燥科普、人物传记或产品教程画成连贯分格漫画，支持欧漫清线、日漫、水墨与欧姆社教程多种画风。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "知识漫画 · 分格分镜",
    compatLabel: "适配 Launch · Motion",
    previewImage: "/api/loom/official-skills/preview/baoyu-comic.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/baoyu-comic.jpg",
      "/api/loom/official-skills/preview/baoyu-comic-2.jpg",
    ],
    sourceRepo: "JimLiu/baoyu-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/baoyu-comic",
    keywords: ["漫画", "知识漫画", "分格", "宝玉", "清线", "科普"],
    samplePrompts: [
      {
        label: "科普四格",
        prompt: "用欧漫清线（Ligne Claire）风格画一组 4 格漫画，通俗讲懂什么是 Design Token。",
      },
      {
        label: "产品故事",
        prompt: "用轻松治愈手绘漫画分格，表现设计师从反复改稿崩溃到用画布一键出图的反转故事。",
      },
      {
        label: "教程图解",
        prompt: "用欧姆社技术漫画风格画一页解释「渐进流式渲染」的趣味漫画。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: baoyu-comic\ndescription: 把枯燥科普、人物传记或产品教程画成连贯分格漫画，支持欧漫清线、日漫、水墨与欧姆社教程多种画风。\n---\n\n# 宝玉知识漫画与连环分格\n\n把枯燥科普、人物传记或产品教程画成连贯分格漫画，支持欧漫清线、日漫、水墨与欧姆社教程多种画风。\n\n来源：JimLiu/baoyu-skills (MIT)",
  },
  {
    id: "gif-factory",
    slug: "gif-factory",
    title: "GIF 工厂与 40 风格大字封面",
    description:
      "X 2,160 赞爆款开源套件：涵盖 40 种大字标题小红书封面排版、粘土吉祥物、像素、光栅卡与动态海报制作。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "40 字体排版 · 动图海报",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/gif-factory.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/gif-factory.jpg",
      "/api/loom/official-skills/preview/gif-factory-2.jpg",
    ],
    sourceRepo: "WoYun520/gif-factory",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/gif-factory",
    keywords: ["大字标题", "小红书封面", "粘土", "像素", "动态海报", "GIF"],
    samplePrompts: [
      {
        label: "大字封面",
        prompt: "用 40 风格大字标题排版语法，配一张清晨雪山风景图做一张高级感小红书封面。",
      },
      {
        label: "粘土吉祥物",
        prompt: "生成一个低饱和软陶粘土质感的小猫设计助手 3D 吉祥物角色图。",
      },
      {
        label: "动态海报",
        prompt: "设计一张带强视觉张力大字排版的音乐节宣传视觉海报。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: gif-factory\ndescription: X 2,160 赞爆款开源套件：涵盖 40 种大字标题小红书封面排版、粘土吉祥物、像素、光栅卡与动态海报制作。\n---\n\n# GIF 工厂与 40 风格大字封面\n\nX 2,160 赞爆款开源套件：涵盖 40 种大字标题小红书封面排版、粘土吉祥物、像素、光栅卡与动态海报制作。\n\n来源：WoYun520/gif-factory (MIT)",
  },
  {
    id: "vane-cover-poster",
    slug: "vane-cover-poster",
    title: "99 风格百变封面与电影海报",
    description:
      "内置 99 种百变封面风格（人像/宠物/旅行/美食/产品）与 36 种电影级海报版式（巨型文字/双重曝光/负空间）。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "99 封面 · 36 电影海报",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/vane-cover-poster.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/vane-cover-poster.jpg",
      "/api/loom/official-skills/preview/vane-cover-poster-2.jpg",
    ],
    sourceRepo: "VaneAi888/vane-gpt-image-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/vane-cover-poster",
    keywords: ["百变封面", "电影海报", "双重曝光", "巨型文字", "负空间", "小红书"],
    samplePrompts: [
      {
        label: "电影感海报",
        prompt: "用双重曝光 + 极简负空间电影海报版式，为一支独立咖啡纪录片设计主视觉海报。",
      },
      {
        label: "美食封面",
        prompt: "把手冲咖啡与可颂的日常随手拍变成杂志大片质感的小红书封面。",
      },
      {
        label: "旅行大片",
        prompt: "用巨型衬线字叠印版式设计一张京都秋日街道摄影杂志封面。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: vane-cover-poster\ndescription: 内置 99 种百变封面风格（人像/宠物/旅行/美食/产品）与 36 种电影级海报版式（巨型文字/双重曝光/负空间）。\n---\n\n# 99 风格百变封面与电影海报\n\n内置 99 种百变封面风格（人像/宠物/旅行/美食/产品）与 36 种电影级海报版式（巨型文字/双重曝光/负空间）。\n\n来源：VaneAi888/vane-gpt-image-skills (MIT)",
  },
  {
    id: "antv-infographic",
    slug: "antv-infographic",
    title: "AntV 矢量信息图渲染引擎",
    description:
      "蚂蚁 AntV 官方开源 AI 信息图技能：将文字与结构化要点直接渲染为可缩放、零乱码的精致矢量信息图。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "AntV · 矢量信息图",
    compatLabel: "适配 Research · Builder",
    previewImage: "/api/loom/official-skills/preview/antv-infographic.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/antv-infographic.jpg",
      "/api/loom/official-skills/preview/antv-infographic-2.jpg",
    ],
    sourceRepo: "antvis/infographic",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/antv-infographic",
    keywords: ["AntV", "信息图", "矢量", "SVG", "数据图解", "清单"],
    samplePrompts: [
      {
        label: "产品路线图",
        prompt: "用 AntV 信息图语法画一张 2026 Q1–Q4 产品迭代里程碑矢量信息图。",
      },
      {
        label: "架构分层",
        prompt: "把 Open DesignBot 的「画布层 → 编排层 → 技能层 → 模型层」画成清爽矢量分层信息图。",
      },
      {
        label: "要点卡片",
        prompt: "把这 6 条核心用户洞察整理成对称 Bento 矢量信息图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: antv-infographic\ndescription: 蚂蚁 AntV 官方开源 AI 信息图技能：将文字与结构化要点直接渲染为可缩放、零乱码的精致矢量信息图。\n---\n\n# AntV 矢量信息图渲染引擎\n\n蚂蚁 AntV 官方开源 AI 信息图技能：将文字与结构化要点直接渲染为可缩放、零乱码的精致矢量信息图。\n\n来源：antvis/infographic (MIT)",
  },
  {
    id: "ecommerce-visual-sop",
    slug: "ecommerce-visual-sop",
    title: "电商视觉与卖点主图 SOP",
    description:
      "38KB 资深电商设计总监 SOP：从竞品痛点、卖点分级、构图视线到高转化主图/详情页视觉方案一次出全。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "电商主图 · 转化 SOP",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/ecommerce-visual-sop.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/ecommerce-visual-sop.jpg",
      "/api/loom/official-skills/preview/ecommerce-visual-sop-2.jpg",
    ],
    sourceRepo: "feichanggege/ecommerce-visual-copywriting-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/ecommerce-visual-sop",
    keywords: ["电商", "主图", "详情页", "卖点文案", "商品图", "视觉SOP"],
    samplePrompts: [
      {
        label: "爆款主图",
        prompt: "为一款售价 399 元的轻量级挂耳咖啡机策划高点击电商首图视觉方案与出图提示词。",
      },
      {
        label: "详情页框架",
        prompt: "为一款人体工学静音鼠标规划前 5 屏高转化电商详情页的图文结构与画面指令。",
      },
      {
        label: "卖点对比图",
        prompt: "设计一张一眼看懂核心差异的「新款 vs 传统款」电商卖点视觉对比图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: ecommerce-visual-sop\ndescription: 38KB 资深电商设计总监 SOP：从竞品痛点、卖点分级、构图视线到高转化主图/详情页视觉方案一次出全。\n---\n\n# 电商视觉与卖点主图 SOP\n\n38KB 资深电商设计总监 SOP：从竞品痛点、卖点分级、构图视线到高转化主图/详情页视觉方案一次出全。\n\n来源：feichanggege/ecommerce-visual-copywriting-skill (MIT)",
  },
  {
    id: "ecommerce-39-templates",
    slug: "ecommerce-39-templates",
    title: "电商 39 场景商品图模板库",
    description:
      "内置 39 套真实商业电商场景模板（棚拍白底、生活氛围、微距材质、礼盒拆箱、促销主图），保持商品形态零畸变。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "39 模板 · 商品棚拍",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/ecommerce-39-templates.jpg",
    previewKind: "image",
    sourceRepo: "buluslan/gpt-image2-ecommerce",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/ecommerce-39-templates",
    keywords: ["电商模板", "商品图", "棚拍", "白底图", "场景图", "带货"],
    samplePrompts: [
      {
        label: "微距材质",
        prompt: "用微距质感棚拍模板，展现这款哑光钛金属保温杯的细腻磨砂表面与水珠细节。",
      },
      {
        label: "居家氛围",
        prompt: "把这款原木香薰机放进清晨自然光北欧客厅场景中，生成自然种草氛围图。",
      },
      {
        label: "礼盒视觉",
        prompt: "为中秋茶礼盒生成一张高定暖调影棚布光商业主图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: ecommerce-39-templates\ndescription: 内置 39 套真实商业电商场景模板（棚拍白底、生活氛围、微距材质、礼盒拆箱、促销主图），保持商品形态零畸变。\n---\n\n# 电商 39 场景商品图模板库\n\n内置 39 套真实商业电商场景模板（棚拍白底、生活氛围、微距材质、礼盒拆箱、促销主图），保持商品形态零畸变。\n\n来源：buluslan/gpt-image2-ecommerce (MIT)",
  },
  {
    id: "product-shots-studio",
    slug: "product-shots-studio",
    title: "单图裂变全套商业棚拍物料",
    description:
      "上传一张产品实拍图，自动裂变出电商主图、A+ 详情图、多角度展示、生活方式场景与多平台广告视觉全套物料。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "单图裂变 · 商业全套",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/product-shots-studio.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/product-shots-studio.jpg",
      "/api/loom/official-skills/preview/product-shots-studio-2.jpg",
    ],
    sourceRepo: "motiful/product-shots",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/product-shots-studio",
    keywords: ["Product Shots", "产品摄影", "电商物料", "A+详情", "棚拍"],
    samplePrompts: [
      {
        label: "全套物料",
        prompt: "围绕这瓶琥珀色玻璃精华液，规划并生成白底精修、石材棚拍、使用场景 3 张商业图。",
      },
      {
        label: "多角度展台",
        prompt: "为这款蓝牙音箱设计自然洞石展台侧光棚拍主图与俯拍细节图。",
      },
      {
        label: "社媒广告",
        prompt: "把这款运动水壶做成适合小红书与 Instagram 投放的 4:5 清爽户外广告图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: product-shots-studio\ndescription: 上传一张产品实拍图，自动裂变出电商主图、A+ 详情图、多角度展示、生活方式场景与多平台广告视觉全套物料。\n---\n\n# 单图裂变全套商业棚拍物料\n\n上传一张产品实拍图，自动裂变出电商主图、A+ 详情图、多角度展示、生活方式场景与多平台广告视觉全套物料。\n\n来源：motiful/product-shots (MIT)",
  },
  {
    id: "sprite-gen",
    slug: "sprite-gen",
    title: "2D 游戏精灵图与帧动画雪碧图",
    description:
      "按动作状态行精准生成透明底 2D 游戏角色精灵图（Sprite Sheet）与逐帧动画序列，保持角色比例与画风严格一致。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "Sprite Sheet · 2D 动画帧",
    compatLabel: "适配 Motion · Brand",
    previewImage: "/api/loom/official-skills/preview/sprite-gen.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/sprite-gen.jpg",
      "/api/loom/official-skills/preview/sprite-gen-2.jpg",
    ],
    sourceRepo: "aldegad/sprite-gen",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/sprite-gen",
    keywords: ["精灵图", "Sprite", "像素风", "2D游戏", "帧动画", "角色"],
    samplePrompts: [
      {
        label: "角色动作表",
        prompt:
          "为一只穿风衣的赛博橘猫设计一套 2D 像素风 Sprite Sheet（待机/奔跑/跳跃三行帧序列）。",
      },
      {
        label: "图标动效帧",
        prompt: "生成一套 6 帧循环闪烁的手绘复古金币精灵图序列。",
      },
      {
        label: "角色设定",
        prompt: "设计一位 Q 版扁平奇幻炼金术士的正侧背三视图与基础动作帧。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: sprite-gen\ndescription: 按动作状态行精准生成透明底 2D 游戏角色精灵图（Sprite Sheet）与逐帧动画序列，保持角色比例与画风严格一致。\n---\n\n# 2D 游戏精灵图与帧动画雪碧图\n\n按动作状态行精准生成透明底 2D 游戏角色精灵图（Sprite Sheet）与逐帧动画序列，保持角色比例与画风严格一致。\n\n来源：aldegad/sprite-gen (Apache-2.0)",
  },
  {
    id: "ui-ux-pro-max",
    slug: "ui-ux-pro-max",
    title: "UI/UX Pro Max 全球设计智库",
    description:
      "GitHub 15.8 万星设计智库：内置 192 种行业产品原型配色、字体搭配、风格体系与无障碍规范，先定设计系统再落地。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "192 行业 · 设计智库",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/ui-ux-pro-max.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/ui-ux-pro-max.jpg",
      "/api/loom/official-skills/preview/ui-ux-pro-max-2.jpg",
    ],
    sourceRepo: "nextlevelbuilder/ui-ux-pro-max-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/ui-ux-pro-max",
    keywords: ["UI/UX Pro Max", "设计智库", "配色", "字体搭配", "设计系统"],
    samplePrompts: [
      {
        label: "生成系统",
        prompt:
          "用 UI/UX Pro Max 为一家高端睡眠健康 App 推导完整配色板、字体搭配与组件规范 MASTER.md。",
      },
      {
        label: "行业对齐",
        prompt: "为金融科技 B2B 数据平台推荐克制专业的浅色设计语言与图表规范。",
      },
      {
        label: "Banner规范",
        prompt: "制定一套全站统一的营销 Banner 与卡片层级视觉标尺。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: ui-ux-pro-max\ndescription: GitHub 15.8 万星设计智库：内置 192 种行业产品原型配色、字体搭配、风格体系与无障碍规范，先定设计系统再落地。\n---\n\n# UI/UX Pro Max 全球设计智库\n\nGitHub 15.8 万星设计智库：内置 192 种行业产品原型配色、字体搭配、风格体系与无障碍规范，先定设计系统再落地。\n\n来源：nextlevelbuilder/ui-ux-pro-max-skill (MIT)",
  },
  {
    id: "awesome-design-md",
    slug: "awesome-design-md",
    title: "大厂品牌 DESIGN.md 设计规范库",
    description:
      "13.2 万星大厂设计 DNA 宝库：汇集 Stripe、Linear、Apple、Vercel、Notion 等 130+ 顶级科技与消费品牌的 DESIGN.md 精髓。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "130+ 大厂 · DESIGN.md",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/awesome-design-md.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/awesome-design-md.jpg",
      "/api/loom/official-skills/preview/awesome-design-md-2.jpg",
    ],
    sourceRepo: "VoltAgent/awesome-design-md",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/awesome-design-md",
    keywords: ["DESIGN.md", "Linear", "Stripe", "Apple", "大厂规范", "设计系统"],
    samplePrompts: [
      {
        label: "Linear 质感",
        prompt: "参照 Linear 的精密极简设计规范，为我们的开发者工作台起草一份完整 DESIGN.md。",
      },
      {
        label: "Stripe 层次",
        prompt: "借鉴 Stripe 的清晰排版、数据可视化与克制光感，重构当前产品定价页规范。",
      },
      {
        label: "自建规范",
        prompt: "按标准 9 段式 DESIGN.md 模板，为我们品牌沉淀一份全团队共用的设计规范文档。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: awesome-design-md\ndescription: 13.2 万星大厂设计 DNA 宝库：汇集 Stripe、Linear、Apple、Vercel、Notion 等 130+ 顶级科技与消费品牌的 DESIGN.md 精髓。\n---\n\n# 大厂品牌 DESIGN.md 设计规范库\n\n13.2 万星大厂设计 DNA 宝库：汇集 Stripe、Linear、Apple、Vercel、Notion 等 130+ 顶级科技与消费品牌的 DESIGN.md 精髓。\n\n来源：VoltAgent/awesome-design-md (MIT)",
  },
  {
    id: "huashu-design",
    slug: "huashu-design",
    title: "花叔全栈交付设计总监",
    description:
      "3.1 万星旗舰设计引擎：主张「以设计师视角直接交付」，一句话产出网页、App 原型、App Store 宣传图、小红书与 PPTX。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "全栈设计 · 多端交付",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/huashu-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/huashu-design.jpg",
      "/api/loom/official-skills/preview/huashu-design-2.jpg",
    ],
    sourceRepo: "alchaincyf/huashu-design",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/huashu-design",
    keywords: ["花叔", "全栈设计", "App Store", "原型", "小红书", "PPTX"],
    samplePrompts: [
      {
        label: "商店宣传图",
        prompt: "用花叔设计规范，为我们的效率 App 生成一套 4 张高转化 App Store 宣传截屏设计。",
      },
      {
        label: "品牌落地页",
        prompt: "以资深设计总监视角，为一个极简机械键盘品牌设计整页展示站。",
      },
      {
        label: "多端延展",
        prompt: "围绕同一品牌视觉，同步规划官网首屏 + 小红书首图 + 发布会封面页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: huashu-design\ndescription: 3.1 万星旗舰设计引擎：主张「以设计师视角直接交付」，一句话产出网页、App 原型、App Store 宣传图、小红书与 PPTX。\n---\n\n# 花叔全栈交付设计总监\n\n3.1 万星旗舰设计引擎：主张「以设计师视角直接交付」，一句话产出网页、App 原型、App Store 宣传图、小红书与 PPTX。\n\n来源：alchaincyf/huashu-design (MIT)",
  },
  {
    id: "stitch-extract-design-md",
    slug: "stitch-extract-design-md",
    title: "Google Stitch DESIGN.md 提炼器",
    description:
      "Google Labs 官方设计规范技能：从参考页面或界面截图精准提炼结构化语义 DESIGN.md，供全站页面复刻统一风格。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "Google Labs · DESIGN.md",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/stitch-extract-design-md.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/stitch-extract-design-md.jpg",
      "/api/loom/official-skills/preview/stitch-extract-design-md-2.jpg",
    ],
    sourceRepo: "google-labs-code/stitch-skills",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/stitch-extract-design-md",
    keywords: ["Google Stitch", "DESIGN.md", "规范提炼", "Token", "风格迁移"],
    samplePrompts: [
      {
        label: "提炼规范",
        prompt: "分析画布上这张参考界面图，按 Google Stitch 规范提炼一份可直接复用的 DESIGN.md。",
      },
      {
        label: "风格迁移",
        prompt: "把提取出的 DESIGN.md 语义变量完整套用到我们的新登录页与仪表盘上。",
      },
      {
        label: "色阶梳理",
        prompt: "把参考页面的表面层级、边框发丝线与文字阶梯整理成标准 CSS 变量表。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: stitch-extract-design-md\ndescription: Google Labs 官方设计规范技能：从参考页面或界面截图精准提炼结构化语义 DESIGN.md，供全站页面复刻统一风格。\n---\n\n# Google Stitch DESIGN.md 提炼器\n\nGoogle Labs 官方设计规范技能：从参考页面或界面截图精准提炼结构化语义 DESIGN.md，供全站页面复刻统一风格。\n\n来源：google-labs-code/stitch-skills (Apache-2.0)",
  },
  {
    id: "design-extract",
    slug: "design-extract",
    title: "任意网站 DTCG 设计系统提取",
    description:
      "一键拆解目标网站的完整 DTCG Design Tokens（原始色阶、语义变量、组件间距、字体与圆角），形成可执行规范。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "DTCG Tokens · 逆向提取",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/design-extract.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/design-extract.jpg",
      "/api/loom/official-skills/preview/design-extract-2.jpg",
    ],
    sourceRepo: "Manavarya09/design-extract",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/design-extract",
    keywords: ["DTCG", "Design Tokens", "提取", "CSS变量", "设计系统"],
    samplePrompts: [
      {
        label: "提取 Token",
        prompt: "提取当前参考网页的色彩、字体、间距与阴影，整理为标准 DTCG JSON 与 CSS 变量。",
      },
      {
        label: "对比审计",
        prompt: "对比我们当前页面与提取的标杆设计系统，找出最明显的视觉断层并修复。",
      },
      {
        label: "主题转换",
        prompt: "把提取出的浅色 Token 体系完整推导出对应的深色模式语义映射。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: design-extract\ndescription: 一键拆解目标网站的完整 DTCG Design Tokens（原始色阶、语义变量、组件间距、字体与圆角），形成可执行规范。\n---\n\n# 任意网站 DTCG 设计系统提取\n\n一键拆解目标网站的完整 DTCG Design Tokens（原始色阶、语义变量、组件间距、字体与圆角），形成可执行规范。\n\n来源：Manavarya09/design-extract (MIT)",
  },
  {
    id: "awesome-design-themes",
    slug: "awesome-design-themes",
    title: "67 套高定美学风格母版库",
    description:
      "覆盖极简、粗野、咖啡馆、Bento、编辑杂志、奢侈品、北欧、复古纸张等 67 种独立美学方向的可切换风格体系。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "67 风格 · 美学母版",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/awesome-design-themes.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/awesome-design-themes.jpg",
      "/api/loom/official-skills/preview/awesome-design-themes-2.jpg",
    ],
    sourceRepo: "bergside/awesome-design-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/awesome-design-themes",
    keywords: ["67风格", "美学母版", "Bento", "杂志风", "奢侈品", "主题"],
    samplePrompts: [
      {
        label: "精品咖啡风",
        prompt: "套用温润烘焙咖啡馆美学母版，设计一家精品手冲咖啡品牌官网。",
      },
      {
        label: "奢品编辑风",
        prompt: "套用高定奢侈品杂志风母版，设计新品香氛系列展示页。",
      },
      {
        label: "风格探索",
        prompt: "为同一个产品首页，分别套用 3 种截然不同的美学母版做视觉对比。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: awesome-design-themes\ndescription: 覆盖极简、粗野、咖啡馆、Bento、编辑杂志、奢侈品、北欧、复古纸张等 67 种独立美学方向的可切换风格体系。\n---\n\n# 67 套高定美学风格母版库\n\n覆盖极简、粗野、咖啡馆、Bento、编辑杂志、奢侈品、北欧、复古纸张等 67 种独立美学方向的可切换风格体系。\n\n来源：bergside/awesome-design-skills (MIT)",
  },
  {
    id: "dtcg-brand-system",
    slug: "dtcg-brand-system",
    title: "DTCG 品牌工程与组件宪章",
    description:
      "面向严肃设计工程团队的规范套件：涵盖设计宪章、OKLCH DTCG 三级 Token、无障碍 WCAG 校验与品牌视觉包。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "设计宪章 · WCAG 校验",
    compatLabel: "适配 Brand · Flow",
    previewImage: "/api/loom/official-skills/preview/dtcg-brand-system.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/dtcg-brand-system.jpg",
      "/api/loom/official-skills/preview/dtcg-brand-system-2.jpg",
    ],
    sourceRepo: "plugin87/ux-ui-agent-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/dtcg-brand-system",
    keywords: ["DTCG", "OKLCH", "WCAG", "设计宪章", "品牌系统", "Token"],
    samplePrompts: [
      {
        label: "三级Token",
        prompt:
          "为一个多端协作产品搭建 Primitive → Semantic → Component 三级 DTCG 设计 Token 体系。",
      },
      {
        label: "设计宪章",
        prompt: "编写一份明确禁止项与验收红线的产品视觉设计宪章。",
      },
      {
        label: "品牌套件",
        prompt: "输出含主副色、无障碍对比度表与核心组件态的完整品牌规范页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: dtcg-brand-system\ndescription: 面向严肃设计工程团队的规范套件：涵盖设计宪章、OKLCH DTCG 三级 Token、无障碍 WCAG 校验与品牌视觉包。\n---\n\n# DTCG 品牌工程与组件宪章\n\n面向严肃设计工程团队的规范套件：涵盖设计宪章、OKLCH DTCG 三级 Token、无障碍 WCAG 校验与品牌视觉包。\n\n来源：plugin87/ux-ui-agent-skills (MIT)",
  },
  {
    id: "hue-brand-system",
    slug: "hue-brand-system",
    title: "Hue 品牌 DNA 自动推演引擎",
    description:
      "Nothing Design 同作者 61KB 深度新作：读取任意品牌资料或视觉锚点，自动学习并推演出完整可用的设计系统。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "61KB · 品牌 DNA 推演",
    compatLabel: "适配 Brand · Chief",
    previewImage: "/api/loom/official-skills/preview/hue-brand-system.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/hue-brand-system.jpg",
      "/api/loom/official-skills/preview/hue-brand-system-2.jpg",
    ],
    sourceRepo: "dominikmartn/hue",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/hue-brand-system",
    keywords: ["Hue", "品牌DNA", "设计系统", "配色字体", "全套规范"],
    samplePrompts: [
      {
        label: "推演系统",
        prompt: "用 Hue 方法论，从我们「浅灰雾感 + 黑曜石 + 极简精密」三句话推演完整品牌视觉系统。",
      },
      {
        label: "品牌延展",
        prompt: "基于既有主视觉海报，推导官网、PPT、社媒卡片三端统一的设计规范。",
      },
      {
        label: "气质校准",
        prompt: "诊断当前品牌视觉缺乏辨识度的根因，重塑核心色彩与排版锚点。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: hue-brand-system\ndescription: Nothing Design 同作者 61KB 深度新作：读取任意品牌资料或视觉锚点，自动学习并推演出完整可用的设计系统。\n---\n\n# Hue 品牌 DNA 自动推演引擎\n\nNothing Design 同作者 61KB 深度新作：读取任意品牌资料或视觉锚点，自动学习并推演出完整可用的设计系统。\n\n来源：dominikmartn/hue (MIT)",
  },
  {
    id: "swiss-design-skill",
    slug: "swiss-design-skill",
    title: "瑞士国际主义排版设计系统",
    description:
      "X 829 赞爆款：纯正瑞士国际主义平面设计系统——严密数学网格、无衬线字号反差、留白张力与零废话排版。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "瑞士网格 · 国际主义",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/swiss-design-skill.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/swiss-design-skill.jpg",
      "/api/loom/official-skills/preview/swiss-design-skill-2.jpg",
    ],
    sourceRepo: "zeke/swiss-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/swiss-design-skill",
    keywords: ["瑞士风格", "国际主义", "网格", "平面排版", "海报", "网页"],
    samplePrompts: [
      {
        label: "展览网页",
        prompt: "用纯正瑞士国际主义网格系统，设计一张现代建筑双年展活动官网与海报。",
      },
      {
        label: "品牌主页",
        prompt: "仅靠黑白灰、一抹瑞士红、清晰栅格线和极强字号反差设计工作室主页。",
      },
      {
        label: "版式重构",
        prompt: "用瑞士平面排版纪律重排这份凌乱的产品特性介绍页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: swiss-design-skill\ndescription: X 829 赞爆款：纯正瑞士国际主义平面设计系统——严密数学网格、无衬线字号反差、留白张力与零废话排版。\n---\n\n# 瑞士国际主义排版设计系统\n\nX 829 赞爆款：纯正瑞士国际主义平面设计系统——严密数学网格、无衬线字号反差、留白张力与零废话排版。\n\n来源：zeke/swiss-design-skill (MIT)",
  },
  {
    id: "design-dna",
    slug: "design-dna",
    title: "Design DNA 参考界面量化提取",
    description:
      "把任意参考 UI 截图或网页地址量化成结构化 Design DNA JSON（色板、字阶、圆角、阴影密度与质感参数）。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "界面量化 · Design DNA",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/design-dna.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/design-dna.jpg",
      "/api/loom/official-skills/preview/design-dna-2.jpg",
    ],
    sourceRepo: "zanwei/design-dna",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/design-dna",
    keywords: ["Design DNA", "参考图提取", "风格量化", "JSON", "UI复刻"],
    samplePrompts: [
      {
        label: "量化截图",
        prompt: "把画布上这张高质感 App 截图量化成 Design DNA JSON，并标注最关键的 5 个视觉指纹。",
      },
      {
        label: "精准仿写",
        prompt: "用刚提取的 Design DNA 搭建一个全新的设置中心页面，保持完全一致的视觉质感。",
      },
      {
        label: "跨品迁移",
        prompt: "保留参考站的视觉 DNA，但把业务内容完全换成我们的 AI 创作工具。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: design-dna\ndescription: 把任意参考 UI 截图或网页地址量化成结构化 Design DNA JSON（色板、字阶、圆角、阴影密度与质感参数）。\n---\n\n# Design DNA 参考界面量化提取\n\n把任意参考 UI 截图或网页地址量化成结构化 Design DNA JSON（色板、字阶、圆角、阴影密度与质感参数）。\n\n来源：zanwei/design-dna (MIT)",
  },
  {
    id: "open-design-agent-kit",
    slug: "open-design-agent-kit",
    title: "Open Design 全场景创作套件",
    description:
      "44KB 全场景设计规范：覆盖活动战役、海报、社媒卡片、作品集、数据看板、URL 提取设计系统与专业设计评审。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "全场景 · 海报/社媒/网页",
    compatLabel: "适配 Brand · Launch",
    previewImage: "/api/loom/official-skills/preview/open-design-agent-kit.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/open-design-agent-kit.jpg",
      "/api/loom/official-skills/preview/open-design-agent-kit-2.jpg",
    ],
    sourceRepo: "feimacode/open-design-agent-kit",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/open-design-agent-kit",
    keywords: ["Open Design", "战役视觉", "海报", "社媒", "看板", "作品集"],
    samplePrompts: [
      {
        label: "营销战役",
        prompt: "为新品发布策划一套统一视觉的官网首屏 + 社媒海报 + 倒计时卡片。",
      },
      {
        label: "作品集站",
        prompt: "设计一个强视觉焦点、支持项目沉浸式预览的个人创意作品集网站。",
      },
      {
        label: "设计走查",
        prompt: "按 Open Design 评审清单逐项挑出当前页面的排版、对比度与对齐瑕疵。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: open-design-agent-kit\ndescription: 44KB 全场景设计规范：覆盖活动战役、海报、社媒卡片、作品集、数据看板、URL 提取设计系统与专业设计评审。\n---\n\n# Open Design 全场景创作套件\n\n44KB 全场景设计规范：覆盖活动战役、海报、社媒卡片、作品集、数据看板、URL 提取设计系统与专业设计评审。\n\n来源：feimacode/open-design-agent-kit (MIT)",
  },
  {
    id: "archify-diagrams",
    slug: "archify-diagrams",
    title: "Archify 交互式架构与一页图解",
    description:
      "10.3 万星图解神器：把任意想法、方案或代码库变成 10 种高颜值交互式架构图或一页式清晰视觉解答。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "10 类图解 · 交互架构",
    compatLabel: "适配 Chief · Builder",
    previewImage: "/api/loom/official-skills/preview/archify-diagrams.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/archify-diagrams.jpg",
      "/api/loom/official-skills/preview/archify-diagrams-2.jpg",
    ],
    sourceRepo: "tt-a1i/archify",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/archify-diagrams",
    keywords: ["Archify", "架构图", "交互图解", "流程图", "可视化", "SVG"],
    samplePrompts: [
      {
        label: "系统架构",
        prompt:
          "用 Archify 把我们的「画布 + 对话 + 并发出图」系统画成一张可点击高亮模块说明的交互架构图。",
      },
      {
        label: "业务流转",
        prompt: "把电商从下单、风控、履约到售后的全链路画成清爽分层交互流程图。",
      },
      {
        label: "一页讲透",
        prompt: "把这份复杂的技术改造方案做成一页式图文交互讲解页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: archify-diagrams\ndescription: 10.3 万星图解神器：把任意想法、方案或代码库变成 10 种高颜值交互式架构图或一页式清晰视觉解答。\n---\n\n# Archify 交互式架构与一页图解\n\n10.3 万星图解神器：把任意想法、方案或代码库变成 10 种高颜值交互式架构图或一页式清晰视觉解答。\n\n来源：tt-a1i/archify (Apache-2.0)",
  },
  {
    id: "diagram-design",
    slug: "diagram-design",
    title: "杂志级编辑信息图解设计",
    description:
      "7.8 万星 35KB 深度图解规范：像纽约时报与经济学人一样画流程图、框架图与对比图，彻底告别廉价框线图。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "35KB · 杂志级图解",
    compatLabel: "适配 Research · Chief",
    previewImage: "/api/loom/official-skills/preview/diagram-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/diagram-design.jpg",
      "/api/loom/official-skills/preview/diagram-design-2.jpg",
    ],
    sourceRepo: "cathrynlavery/diagram-design",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/diagram-design",
    keywords: ["编辑图解", "流程图", "SVG", "信息图", "框架图", "对比图"],
    samplePrompts: [
      {
        label: "概念框架图",
        prompt: "用杂志编辑级图解美学，画一张展示「好设计四要素」的极简矢量结构图。",
      },
      {
        label: "流程对比",
        prompt: "画一张零交叉、克制中性配色的「串行 vs 并发」对比逻辑图。",
      },
      {
        label: "商业模型",
        prompt: "用清晰视觉层级把这套双边平台飞轮画成可直接插进 PPT 的高清图解。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: diagram-design\ndescription: 7.8 万星 35KB 深度图解规范：像纽约时报与经济学人一样画流程图、框架图与对比图，彻底告别廉价框线图。\n---\n\n# 杂志级编辑信息图解设计\n\n7.8 万星 35KB 深度图解规范：像纽约时报与经济学人一样画流程图、框架图与对比图，彻底告别廉价框线图。\n\n来源：cathrynlavery/diagram-design (MIT)",
  },
  {
    id: "fireworks-tech-graph",
    slug: "fireworks-tech-graph",
    title: "Fireworks 7 画风生产级技术图",
    description:
      "X 1,372 赞爆款（1.2 万星）：一句话生成生产级 SVG+PNG 技术图，内置暗黑终端、工程蓝图、毛玻璃与大厂风 7 种画风。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "7 画风 · SVG+PNG",
    compatLabel: "适配 Builder · Chief",
    previewImage: "/api/loom/official-skills/preview/fireworks-tech-graph.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/fireworks-tech-graph.jpg",
      "/api/loom/official-skills/preview/fireworks-tech-graph-2.jpg",
    ],
    sourceRepo: "yizhiyanhua-ai/fireworks-tech-graph",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/fireworks-tech-graph",
    keywords: ["技术图", "架构图", "蓝图风", "终端风", "毛玻璃", "SVG"],
    samplePrompts: [
      {
        label: "工程蓝图风",
        prompt: "用工程蓝图画风绘制一张 LLM Agent 工具路由与沙箱执行架构 SVG 图。",
      },
      {
        label: "暗黑终端风",
        prompt: "用深色极客终端风画一张 CI/CD 自动化发布与灰度验证链路图。",
      },
      {
        label: "毛玻璃风",
        prompt: "用通透浅色毛玻璃风格画一张多端协同设计系统数据流图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: fireworks-tech-graph\ndescription: X 1,372 赞爆款（1.2 万星）：一句话生成生产级 SVG+PNG 技术图，内置暗黑终端、工程蓝图、毛玻璃与大厂风 7 种画风。\n---\n\n# Fireworks 7 画风生产级技术图\n\nX 1,372 赞爆款（1.2 万星）：一句话生成生产级 SVG+PNG 技术图，内置暗黑终端、工程蓝图、毛玻璃与大厂风 7 种画风。\n\n来源：yizhiyanhua-ai/fireworks-tech-graph (MIT)",
  },
  {
    id: "nature-scientific-figure",
    slug: "nature-scientific-figure",
    title: "Nature 顶刊级科研图表绘制",
    description:
      "5.6 万星学术顶刊视觉规范：严格遵守 Nature / Science 论文级配色、字体字号、误差线与多子图组合排版标准。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "Nature 级 · 科研绘图",
    compatLabel: "适配 Research · Chief",
    previewImage: "/api/loom/official-skills/preview/nature-scientific-figure.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/nature-scientific-figure.jpg",
      "/api/loom/official-skills/preview/nature-scientific-figure-2.jpg",
    ],
    sourceRepo: "yuan1z0825/nature-skills",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/nature-scientific-figure",
    keywords: ["Nature", "科研绘图", "论文图表", "学术", "数据可视化", "顶刊"],
    samplePrompts: [
      {
        label: "顶刊对比图",
        prompt:
          "按 Nature 顶刊配色与排版标准，把这组 4 个模型的准确率与延迟评测数据画成多子图对比面板。",
      },
      {
        label: "实验机理图",
        prompt: "用学术矢量插图风格绘制一张清晰标注的算法训练与蒸馏机制示意图。",
      },
      {
        label: "图表合规",
        prompt: "按学术出版规范优化这张图表的色盲友好配色、刻度线宽与图注排版。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: nature-scientific-figure\ndescription: 5.6 万星学术顶刊视觉规范：严格遵守 Nature / Science 论文级配色、字体字号、误差线与多子图组合排版标准。\n---\n\n# Nature 顶刊级科研图表绘制\n\n5.6 万星学术顶刊视觉规范：严格遵守 Nature / Science 论文级配色、字体字号、误差线与多子图组合排版标准。\n\n来源：yuan1z0825/nature-skills (Apache-2.0)",
  },
  {
    id: "interface-design",
    slug: "interface-design",
    title: "Interface Design 工具产品工艺",
    description:
      "6,000+ 星 29KB 深度 UI 工艺指南：专为复杂 SaaS、工作台与效率工具打造，强控信息密度、微层次与跨屏一致性。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "SaaS 工作台 · 29KB 工艺",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/interface-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/interface-design.jpg",
      "/api/loom/official-skills/preview/interface-design-2.jpg",
    ],
    sourceRepo: "dammyjay93/interface-design",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/interface-design",
    keywords: ["Interface", "SaaS", "工作台", "UI工艺", "后台", "产品界面"],
    samplePrompts: [
      {
        label: "工作台界面",
        prompt: "用 Interface Design 工艺设计一个安静精密、信息密度克制的 AI 知识库工作台界面。",
      },
      {
        label: "设置中心",
        prompt: "设计一个层级清晰、表单间距考究的多 Tab 团队权限与成员管理界面。",
      },
      {
        label: "数据列表",
        prompt: "做一个带高雅筛选条、状态徽章与清晰空态的任务调度列表页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: interface-design\ndescription: 6,000+ 星 29KB 深度 UI 工艺指南：专为复杂 SaaS、工作台与效率工具打造，强控信息密度、微层次与跨屏一致性。\n---\n\n# Interface Design 工具产品工艺\n\n6,000+ 星 29KB 深度 UI 工艺指南：专为复杂 SaaS、工作台与效率工具打造，强控信息密度、微层次与跨屏一致性。\n\n来源：dammyjay93/interface-design (MIT)",
  },
  {
    id: "apple-hig-design",
    slug: "apple-hig-design",
    title: "Apple HIG 苹果设计规范评审",
    description:
      "28KB 跨平台 Apple Human Interface Guidelines 规范与审查技能：打磨导航层级、触控尺度、毛玻璃质感与原生直觉。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "Apple HIG · 原生质感",
    compatLabel: "适配 Flow · Builder",
    previewImage: "/api/loom/official-skills/preview/apple-hig-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/apple-hig-design.jpg",
      "/api/loom/official-skills/preview/apple-hig-design-2.jpg",
    ],
    sourceRepo: "dickwu/apple-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/apple-hig-design",
    keywords: ["Apple HIG", "iOS", "macOS", "原生设计", "交互规范", "评审"],
    samplePrompts: [
      {
        label: "macOS 应用",
        prompt:
          "严格遵循 Apple HIG，设计一个极简侧边栏 + 毛玻璃工具栏的 macOS 播客桌面客户端界面。",
      },
      {
        label: "iOS 界面",
        prompt: "按 iOS 人机交互规范设计一个带流畅底部表单与清晰安全区的移动记账首页。",
      },
      {
        label: "HIG 走查",
        prompt: "对照 Apple HIG 审查当前界面在点击热区、层级深度与反馈一致性上的问题。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: apple-hig-design\ndescription: 28KB 跨平台 Apple Human Interface Guidelines 规范与审查技能：打磨导航层级、触控尺度、毛玻璃质感与原生直觉。\n---\n\n# Apple HIG 苹果设计规范评审\n\n28KB 跨平台 Apple Human Interface Guidelines 规范与审查技能：打磨导航层级、触控尺度、毛玻璃质感与原生直觉。\n\n来源：dickwu/apple-design-skill (MIT)",
  },
  {
    id: "scroll-craft",
    slug: "scroll-craft",
    title: "Scroll Craft 苹果级滚动叙事页",
    description:
      "24KB 沉浸式滚动叙事网页引擎：规划章节吸附、视差层次、镜头推进与丝滑滚动进度联动，打造大片级产品官网。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "Scrollytelling · 滚动大片",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/scroll-craft.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/scroll-craft.jpg",
      "/api/loom/official-skills/preview/scroll-craft-2.jpg",
    ],
    sourceRepo: "nateherkai/scroll-craft",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/scroll-craft",
    keywords: ["滚动叙事", "Scrollytelling", "苹果官网", "视差", "产品发布页"],
    samplePrompts: [
      {
        label: "硬件发布页",
        prompt: "用 Scroll Craft 打造一个带 4 段滚动视差与特性渐进揭示的智能眼镜产品官网。",
      },
      {
        label: "品牌故事",
        prompt: "设计一个随滚轮平滑切换章节与背景光影的品牌十周年互动叙事页。",
      },
      {
        label: "首屏推进",
        prompt: "做一个滚动时主产品卡片从居中平滑缩放展开为全屏体验区的首屏。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: scroll-craft\ndescription: 24KB 沉浸式滚动叙事网页引擎：规划章节吸附、视差层次、镜头推进与丝滑滚动进度联动，打造大片级产品官网。\n---\n\n# Scroll Craft 苹果级滚动叙事页\n\n24KB 沉浸式滚动叙事网页引擎：规划章节吸附、视差层次、镜头推进与丝滑滚动进度联动，打造大片级产品官网。\n\n来源：nateherkai/scroll-craft (MIT)",
  },
  {
    id: "appllama-app-design",
    slug: "appllama-app-design",
    title: "Appllama 畅销 App 界面范式",
    description:
      "提炼全球畅销榜头部移动 App 的真实留存与转化交互范式，快速落地高完成度的移动端原生界面原型。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "移动 App · 畅销范式",
    compatLabel: "适配 Flow · Builder",
    previewImage: "/api/loom/official-skills/preview/appllama-app-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/appllama-app-design.jpg",
      "/api/loom/official-skills/preview/appllama-app-design-2.jpg",
    ],
    sourceRepo: "Appllama/appllama-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/appllama-app-design",
    keywords: ["App设计", "移动端", "留存", "引导页", "付费墙", "iOS"],
    samplePrompts: [
      {
        label: "新手引导",
        prompt: "设计一套高转化的 3 步移动端 App 个性化新手引导（Onboarding）交互原型。",
      },
      {
        label: "订阅付费页",
        prompt: "设计一个信息透明、对比清晰且视觉克制的移动端 Pro 会员订阅页。",
      },
      {
        label: "习惯追踪",
        prompt: "参考头部健康应用交互范式，设计一款极简打卡与连续记录 App 核心屏。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: appllama-app-design\ndescription: 提炼全球畅销榜头部移动 App 的真实留存与转化交互范式，快速落地高完成度的移动端原生界面原型。\n---\n\n# Appllama 畅销 App 界面范式\n\n提炼全球畅销榜头部移动 App 的真实留存与转化交互范式，快速落地高完成度的移动端原生界面原型。\n\n来源：Appllama/appllama-skills (MIT)",
  },
  {
    id: "styleseed-22",
    slug: "styleseed-22",
    title: "StyleSeed 22 种交互视觉流派",
    description:
      "开源设计方法引擎：内置 22 种风格迥异且完整可交互的视觉流派原型与 101 张实景参考，一秒切风格不跑偏。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "22 流派 · 视觉方法论",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/styleseed-22.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/styleseed-22.jpg",
      "/api/loom/official-skills/preview/styleseed-22-2.jpg",
    ],
    sourceRepo: "bitjaru/styleseed",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/styleseed-22",
    keywords: ["StyleSeed", "22风格", "流派", "视觉探索", "网页设计"],
    samplePrompts: [
      {
        label: "风格探索",
        prompt: "用 StyleSeed 挑 2 种截然不同的高审美流派，为这家独立建筑摄影工作室做首屏对比。",
      },
      {
        label: "编辑极简",
        prompt: "套用温润印刷编辑流派做一个设计周刊订阅与精选阅读页。",
      },
      {
        label: "精密科技",
        prompt: "套用深色精密仪表流派做一个 AI 模型实时评测看板。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: styleseed-22\ndescription: 开源设计方法引擎：内置 22 种风格迥异且完整可交互的视觉流派原型与 101 张实景参考，一秒切风格不跑偏。\n---\n\n# StyleSeed 22 种交互视觉流派\n\n开源设计方法引擎：内置 22 种风格迥异且完整可交互的视觉流派原型与 101 张实景参考，一秒切风格不跑偏。\n\n来源：bitjaru/styleseed (MIT)",
  },
  {
    id: "auteur-film-web",
    slug: "auteur-film-web",
    title: "Auteur 电影导演式整站设计",
    description:
      "20KB 创意建站工作流：像电影导演一样先出分镜板（Contact Sheet）与定制视觉资产，再把整站拍成一条互动影片。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "导演思维 · 电影感官网",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/auteur-film-web.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/auteur-film-web.jpg",
      "/api/loom/official-skills/preview/auteur-film-web-2.jpg",
    ],
    sourceRepo: "agiwhitelist/auteur",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/auteur-film-web",
    keywords: ["Auteur", "电影感网站", "导演思维", "分镜建站", "Awwwards"],
    samplePrompts: [
      {
        label: "工作室官网",
        prompt: "用 Auteur 电影导演工作流，先出 4 幕视觉分镜再构建一家创意影像工作室官网。",
      },
      {
        label: "概念展页",
        prompt: "为一个数字艺术个展打造强镜头节奏与全屏视觉张力的单页展厅网站。",
      },
      {
        label: "品牌大片页",
        prompt: "把新锐户外机能品牌的秋冬企划做成一部可滑动浏览的互动网页短片。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: auteur-film-web\ndescription: 20KB 创意建站工作流：像电影导演一样先出分镜板（Contact Sheet）与定制视觉资产，再把整站拍成一条互动影片。\n---\n\n# Auteur 电影导演式整站设计\n\n20KB 创意建站工作流：像电影导演一样先出分镜板（Contact Sheet）与定制视觉资产，再把整站拍成一条互动影片。\n\n来源：agiwhitelist/auteur (MIT)",
  },
  {
    id: "inkworks-3d",
    slug: "inkworks-3d",
    title: "Inkworks 工程制图 3D 原理页",
    description:
      "X 1,716 赞爆款：把任意机械或系统原理画成「精密工程图纸质感 + 可拖拽交互 3D」的讲解网页。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "3D 工程图 · 交互原理",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/inkworks-3d.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/inkworks-3d.jpg",
      "/api/loom/official-skills/preview/inkworks-3d-2.jpg",
    ],
    sourceRepo: "Moh4696/inkworks-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/inkworks-3d",
    keywords: ["Inkworks", "3D原理图", "工程图纸", "Three.js", "交互讲解"],
    samplePrompts: [
      {
        label: "机械原理",
        prompt: "用 Inkworks 工程制图 3D 风格，做一个可旋转拆解的机械相机快门原理交互页。",
      },
      {
        label: "硬件结构",
        prompt: "把降噪耳机的声学腔体与芯片堆叠做成工程线稿质感的 3D 爆炸视图网页。",
      },
      {
        label: "物理演示",
        prompt: "做一个可调节参数的涡轮发动机工作原理 3D 图纸互动演示页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: inkworks-3d\ndescription: X 1,716 赞爆款：把任意机械或系统原理画成「精密工程图纸质感 + 可拖拽交互 3D」的讲解网页。\n---\n\n# Inkworks 工程制图 3D 原理页\n\nX 1,716 赞爆款：把任意机械或系统原理画成「精密工程图纸质感 + 可拖拽交互 3D」的讲解网页。\n\n来源：Moh4696/inkworks-skill (MIT)",
  },
  {
    id: "hyperframes-video",
    slug: "hyperframes-video",
    title: "HyperFrames 开源 AI 视频剪辑体系",
    description:
      "HeyGen 9.5 万星开源视频技能套件：融合动效铁律、版本发布宣传片、动态字幕叠加与风格采样全套工作流。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "HeyGen · 视频剪辑体系",
    compatLabel: "适配 Motion · Launch",
    previewImage: "/api/loom/official-skills/preview/hyperframes-video.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/hyperframes-video.jpg",
      "/api/loom/official-skills/preview/hyperframes-video-2.jpg",
    ],
    sourceRepo: "heygen-com/hyperframes",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/hyperframes-video",
    keywords: ["HyperFrames", "HeyGen", "视频剪辑", "发版视频", "字幕", "动效"],
    samplePrompts: [
      {
        label: "发版宣传片",
        prompt:
          "用 HyperFrames 版本发布视频规范，为 Open DesignBot 本次更新策划一条 20 秒高节奏产品发布短片。",
      },
      {
        label: "动效铁律",
        prompt: "按 HyperFrames Motion Doctrine 审查并重构这段产品 Demo 动画的镜头节拍与缓动曲线。",
      },
      {
        label: "动态字幕",
        prompt: "为一条 30 秒演讲视频设计高辨识度、重点词强调的动态字幕叠加样式。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: hyperframes-video\ndescription: HeyGen 9.5 万星开源视频技能套件：融合动效铁律、版本发布宣传片、动态字幕叠加与风格采样全套工作流。\n---\n\n# HyperFrames 开源 AI 视频剪辑体系\n\nHeyGen 9.5 万星开源视频技能套件：融合动效铁律、版本发布宣传片、动态字幕叠加与风格采样全套工作流。\n\n来源：heygen-com/hyperframes (Apache-2.0)",
  },
  {
    id: "gsap-official-motion",
    slug: "gsap-official-motion",
    title: "GSAP 官方前端动效规范",
    description:
      "GSAP（GreenSock）官方 1.9 万星开源技能：精准驾驭 Timeline、ScrollTrigger、Flip 与 SplitText，彻底告别生硬动画。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "GSAP 官方 · 专业动效",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/gsap-official-motion.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/gsap-official-motion.jpg",
      "/api/loom/official-skills/preview/gsap-official-motion-2.jpg",
    ],
    sourceRepo: "greensock/gsap-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/gsap-official-motion",
    keywords: ["GSAP", "GreenSock", "ScrollTrigger", "SplitText", "前端动画"],
    samplePrompts: [
      {
        label: "文字进场",
        prompt: "用 GSAP SplitText 与 Timeline 为品牌首屏大标题编写丝滑克制的逐字揭示动效。",
      },
      {
        label: "滚动联动",
        prompt: "用 GSAP ScrollTrigger 实现一个卡片随滚动无缝切换与钉住（Pin）的展示区。",
      },
      {
        label: "布局过渡",
        prompt: "用 GSAP Flip 实现画廊网格筛选与卡片展开详情时的零跳变平滑变形动画。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: gsap-official-motion\ndescription: GSAP（GreenSock）官方 1.9 万星开源技能：精准驾驭 Timeline、ScrollTrigger、Flip 与 SplitText，彻底告别生硬动画。\n---\n\n# GSAP 官方前端动效规范\n\nGSAP（GreenSock）官方 1.9 万星开源技能：精准驾驭 Timeline、ScrollTrigger、Flip 与 SplitText，彻底告别生硬动画。\n\n来源：greensock/gsap-skills (MIT)",
  },
  {
    id: "video-shotcraft",
    slug: "video-shotcraft",
    title: "Shotcraft 124 镜头电影宣传片",
    description:
      "2.4 万星 Remotion 电影级产品宣传片引擎：内置 124 张可复用镜头配方卡，告别像 PPT 翻页一样的廉价代码视频。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "124 镜头卡 · Remotion",
    compatLabel: "适配 Motion · Launch",
    previewImage: "/api/loom/official-skills/preview/video-shotcraft.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/video-shotcraft.jpg",
      "/api/loom/official-skills/preview/video-shotcraft-2.jpg",
    ],
    sourceRepo: "Vincentwei1021/video-shotcraft",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/video-shotcraft",
    keywords: ["Shotcraft", "Remotion", "宣传片", "镜头配方", "产品视频"],
    samplePrompts: [
      {
        label: "新品宣传片",
        prompt:
          "从 Shotcraft 挑选 6 张高张力镜头配方卡，编排一条 15 秒 AI 画布产品发布宣传片分镜与代码。",
      },
      {
        label: "特性特写",
        prompt: "做一个带 3D 倾斜推镜、光效扫过与数据弹跳的核心卖点 8 秒展示镜头。",
      },
      {
        label: "品牌片尾",
        prompt: "设计一条 4 秒干净利落的 Logo 汇聚 + Slogan 呼吸揭示片尾动画。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: video-shotcraft\ndescription: 2.4 万星 Remotion 电影级产品宣传片引擎：内置 124 张可复用镜头配方卡，告别像 PPT 翻页一样的廉价代码视频。\n---\n\n# Shotcraft 124 镜头电影宣传片\n\n2.4 万星 Remotion 电影级产品宣传片引擎：内置 124 张可复用镜头配方卡，告别像 PPT 翻页一样的廉价代码视频。\n\n来源：Vincentwei1021/video-shotcraft (Apache-2.0)",
  },
  {
    id: "reanimate-clone",
    slug: "reanimate-clone",
    title: "Reanimate 任意动画逐帧复刻",
    description:
      "X 1,637 赞爆款：输入任意参考动效或视频片段，逐帧拆解运动轨迹、缓动节奏并代码复刻校验一致性。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "逐帧拆解 · 动效复刻",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/reanimate-clone.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/reanimate-clone.jpg",
      "/api/loom/official-skills/preview/reanimate-clone-2.jpg",
    ],
    sourceRepo: "NiazMorshed2007/reanimate",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/reanimate-clone",
    keywords: ["Reanimate", "动画复刻", "逐帧拆解", "缓动曲线", "参考动效"],
    samplePrompts: [
      {
        label: "复刻交互",
        prompt: "逐帧拆解这个参考卡片的弹性展开与背景模糊过渡，用纯 CSS/JS 高精度复刻。",
      },
      {
        label: "复刻片头",
        prompt: "分析这段 5 秒几何文字开场动画的关键帧时间轴并移植到我们的品牌名上。",
      },
      {
        label: "节奏校准",
        prompt: "核对复刻后的动画与原参考在加速段、停顿帧和衰减曲线上的误差并调平。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: reanimate-clone\ndescription: X 1,637 赞爆款：输入任意参考动效或视频片段，逐帧拆解运动轨迹、缓动节奏并代码复刻校验一致性。\n---\n\n# Reanimate 任意动画逐帧复刻\n\nX 1,637 赞爆款：输入任意参考动效或视频片段，逐帧拆解运动轨迹、缓动节奏并代码复刻校验一致性。\n\n来源：NiazMorshed2007/reanimate (MIT)",
  },
  {
    id: "papercraft-3d",
    slug: "papercraft-3d",
    title: "Papercraft 3D 立体折纸绘本",
    description:
      "X 4,407 赞爆款（2,834 星）：用 Three.js 在浏览器里亲手搭出立体折纸/立体绘本（Pop-up Book）风格 3D 场景与动画。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "Three.js · 立体折纸 3D",
    compatLabel: "适配 Motion · Brand",
    previewImage: "/api/loom/official-skills/preview/papercraft-3d.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/papercraft-3d.jpg",
      "/api/loom/official-skills/preview/papercraft-3d-2.jpg",
    ],
    sourceRepo: "xikhar/papercraft",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/papercraft-3d",
    keywords: ["Papercraft", "立体折纸", "立体书", "Three.js", "3D场景", "手作感"],
    samplePrompts: [
      {
        label: "折纸场景",
        prompt: "用 Papercraft 立体折纸美学，在浏览器里做一个小火车穿过纸艺山谷的交互 3D 场景。",
      },
      {
        label: "立体贺卡",
        prompt: "制作一张鼠标拖动即可 360° 观赏的立体折纸风节日城市微缩场景页。",
      },
      {
        label: "品牌世界",
        prompt: "把一家烘焙咖啡馆做成带暖光阴影与纸张肌理的 3D 立体绘本互动主页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: papercraft-3d\ndescription: X 4,407 赞爆款（2,834 星）：用 Three.js 在浏览器里亲手搭出立体折纸/立体绘本（Pop-up Book）风格 3D 场景与动画。\n---\n\n# Papercraft 3D 立体折纸绘本\n\nX 4,407 赞爆款（2,834 星）：用 Three.js 在浏览器里亲手搭出立体折纸/立体绘本（Pop-up Book）风格 3D 场景与动画。\n\n来源：xikhar/papercraft (MIT)",
  },
  {
    id: "huashu-motion",
    slug: "huashu-motion",
    title: "花叔商业级产品发布宣传片",
    description:
      "花叔 3,400+ 星爆款：用 HTML + GSAP 一键直出商业级产品发布片，支持自动配乐、节奏卡点与指着画面微调。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "HTML+GSAP · 商业宣传片",
    compatLabel: "适配 Motion · Launch",
    previewImage: "/api/loom/official-skills/preview/huashu-motion.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/huashu-motion.jpg",
      "/api/loom/official-skills/preview/huashu-motion-2.jpg",
    ],
    sourceRepo: "alchaincyf/huashu-motion",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/huashu-motion",
    keywords: ["花叔动效", "发布宣传片", "GSAP", "卡点视频", "商业片"],
    samplePrompts: [
      {
        label: "产品发布",
        prompt: "用花叔商业宣传片规范，做一个 15 秒节奏紧凑的 AI 工作台核心卖点发布动画页。",
      },
      {
        label: "功能亮点",
        prompt: "把「灵感搜集 → 并发出图 → 实时排版」3 个卖点做成带鼓点节奏的 12 秒宣传动效。",
      },
      {
        label: "数据战报",
        prompt: "把年度核心增长数字做成强视觉冲击的 10 秒动态数据战报短片。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: huashu-motion\ndescription: 花叔 3,400+ 星爆款：用 HTML + GSAP 一键直出商业级产品发布片，支持自动配乐、节奏卡点与指着画面微调。\n---\n\n# 花叔商业级产品发布宣传片\n\n花叔 3,400+ 星爆款：用 HTML + GSAP 一键直出商业级产品发布片，支持自动配乐、节奏卡点与指着画面微调。\n\n来源：alchaincyf/huashu-motion (MIT)",
  },
  {
    id: "bang-motion",
    slug: "bang-motion",
    title: "Bang Motion 动态字体与片头引擎",
    description:
      "38KB 浏览器动态图形引擎：专注高冲击力开场片头、品牌转场、动态字体（Kinetic Typography）与节奏编排。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "动态字体 · 浏览器 MG",
    compatLabel: "适配 Motion · Launch",
    previewImage: "/api/loom/official-skills/preview/bang-motion.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/bang-motion.jpg",
      "/api/loom/official-skills/preview/bang-motion-2.jpg",
    ],
    sourceRepo: "bangtutorial/bang-motion",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/bang-motion",
    keywords: ["Kinetic Typography", "动态字体", "片头", "MG动画", "转场"],
    samplePrompts: [
      {
        label: "动态字体",
        prompt:
          "用 Bang Motion 制作一段 8 秒强节奏黑白高对比动态字体（Kinetic Typography）品牌宣言。",
      },
      {
        label: "视频片头",
        prompt: "为设计频道制作一段 5 秒极简几何图形 + 字母弹出的循环片头动画。",
      },
      {
        label: "快节奏宣传",
        prompt: "制作一段 12 秒多切镜、带弹性缩放与色块转场的新品预告 MG 动画。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: bang-motion\ndescription: 38KB 浏览器动态图形引擎：专注高冲击力开场片头、品牌转场、动态字体（Kinetic Typography）与节奏编排。\n---\n\n# Bang Motion 动态字体与片头引擎\n\n38KB 浏览器动态图形引擎：专注高冲击力开场片头、品牌转场、动态字体（Kinetic Typography）与节奏编排。\n\n来源：bangtutorial/bang-motion (MIT)",
  },
  {
    id: "pixel2motion-logo",
    slug: "pixel2motion-logo",
    title: "Pixel2Motion 静态 Logo 变动态",
    description:
      "28KB 专业 Logo 动效技能：把任意静态商标拆解几何路径，转化为丝滑的 SVG 动态 Logo、HTML 展示与 GIF。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "动态 Logo · SVG 动画",
    compatLabel: "适配 Brand · Motion",
    previewImage: "/api/loom/official-skills/preview/pixel2motion-logo.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/pixel2motion-logo.jpg",
      "/api/loom/official-skills/preview/pixel2motion-logo-2.jpg",
    ],
    sourceRepo: "nolangz/pixel2motion",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/pixel2motion-logo",
    keywords: ["动态Logo", "SVG动画", "品牌片头", "Pixel2Motion", "路径绘制"],
    samplePrompts: [
      {
        label: "描边汇聚",
        prompt: "为这个极简几何字母 Logo 设计一段 2.4 秒的线条描边揭示 + 填充定格 SVG 动画。",
      },
      {
        label: "加载动效",
        prompt: "把品牌图形标改成一段 1.6 秒无缝循环呼吸与轻微旋转的网页 Loading 动画。",
      },
      {
        label: "多态演绎",
        prompt: "输出同一 Logo 的 3 种开场动效方案（几何拼装 / 液态显现 / 弹性落位）同屏预览。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: pixel2motion-logo\ndescription: 28KB 专业 Logo 动效技能：把任意静态商标拆解几何路径，转化为丝滑的 SVG 动态 Logo、HTML 展示与 GIF。\n---\n\n# Pixel2Motion 静态 Logo 变动态\n\n28KB 专业 Logo 动效技能：把任意静态商标拆解几何路径，转化为丝滑的 SVG 动态 Logo、HTML 展示与 GIF。\n\n来源：nolangz/pixel2motion (MIT)",
  },
  {
    id: "text-to-lottie",
    slug: "text-to-lottie",
    title: "Text-to-Lottie 矢量微动效生成",
    description:
      "5,870 星开源技能：用自然语言直接生成轻量、可投产的 Lottie JSON 矢量动画，适配 App 与网页图标微交互。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "Lottie JSON · 矢量动画",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/text-to-lottie.gif",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/text-to-lottie.gif",
      "/api/loom/official-skills/preview/text-to-lottie-2.gif",
    ],
    sourceRepo: "diffusionstudio/lottie",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/text-to-lottie",
    keywords: ["Lottie", "矢量动画", "微交互", "图标动画", "JSON"],
    samplePrompts: [
      {
        label: "成功勾选",
        prompt: "生成一个 1.2 秒丝滑弹性勾选 + 轻量粒子扩散的 Lottie JSON 矢量动画。",
      },
      {
        label: "加载图标",
        prompt: "生成一个极简黑曜石几何轨道无缝循环的 1.5 秒 Lottie 加载动画。",
      },
      {
        label: "空态插画",
        prompt: "生成一个温柔轻微漂浮的极简纸飞机 Lottie 空状态矢量动画。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: text-to-lottie\ndescription: 5,870 星开源技能：用自然语言直接生成轻量、可投产的 Lottie JSON 矢量动画，适配 App 与网页图标微交互。\n---\n\n# Text-to-Lottie 矢量微动效生成\n\n5,870 星开源技能：用自然语言直接生成轻量、可投产的 Lottie JSON 矢量动画，适配 App 与网页图标微交互。\n\n来源：diffusionstudio/lottie (MIT)",
  },
  {
    id: "shader-skills",
    slug: "shader-skills",
    title: "GLSL 程序化 Shader 视觉特效",
    description:
      "涵盖 21 个模块与 197 个程序化 GLSL 函数：快速写出丝滑流体渐变、噪点光斑、玻璃折射与 3D 着色器网页背景。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "GLSL · WebGL 着色器",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/shader-skills.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/shader-skills.jpg",
      "/api/loom/official-skills/preview/shader-skills-2.jpg",
    ],
    sourceRepo: "gokayfem/shader-skills",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/shader-skills",
    keywords: ["Shader", "GLSL", "WebGL", "流体背景", "光影", "Three.js"],
    samplePrompts: [
      {
        label: "雾感流体",
        prompt: "用 GLSL 写一个低饱和浅灰雾感 + 极微弱薰衣草光斑缓慢流动的 60fps WebGL 网页背景。",
      },
      {
        label: "液态玻璃",
        prompt: "做一个跟随鼠标微弱折射与色散波动的高定磨砂玻璃 Shader 交互卡片。",
      },
      {
        label: "噪声纹理",
        prompt: "为深色作品集首页生成一个带微妙胶片颗粒与丝绸极光波纹的 Shader 背景。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: shader-skills\ndescription: 涵盖 21 个模块与 197 个程序化 GLSL 函数：快速写出丝滑流体渐变、噪点光斑、玻璃折射与 3D 着色器网页背景。\n---\n\n# GLSL 程序化 Shader 视觉特效\n\n涵盖 21 个模块与 197 个程序化 GLSL 函数：快速写出丝滑流体渐变、噪点光斑、玻璃折射与 3D 着色器网页背景。\n\n来源：gokayfem/shader-skills (MIT)",
  },
  {
    id: "oil-showcase",
    slug: "oil-showcase",
    title: "Oil Showcase 产品截图大片包装",
    description:
      "Oil 系列高审美新作：把普通软件/网页截图一键包装成带细节放大标注、引导曲线与电影感布光的商业发布展示图。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "产品展图 · 细节标注",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/oil-showcase.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/oil-showcase.jpg",
      "/api/loom/official-skills/preview/oil-showcase-2.jpg",
    ],
    sourceRepo: "oil-oil/oil-showcase",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/oil-showcase",
    keywords: ["产品截图", "Mockup", "发布图", "标注", "Oil", "展示图"],
    samplePrompts: [
      {
        label: "功能聚焦图",
        prompt:
          "把这张产品主界面截图包装成深色影棚风商业发布图，右侧拉出 3 个核心交互区域的放大特写标注。",
      },
      {
        label: "对比展示",
        prompt: "把新版界面截图放进克制浅雾灰背景与精致 macOS 窗口框里，配一句核心卖点标题。",
      },
      {
        label: "多屏组合",
        prompt: "把桌面端与移动端两张产品截图排成高质感产品发布 Hero 视觉图。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: oil-showcase\ndescription: Oil 系列高审美新作：把普通软件/网页截图一键包装成带细节放大标注、引导曲线与电影感布光的商业发布展示图。\n---\n\n# Oil Showcase 产品截图大片包装\n\nOil 系列高审美新作：把普通软件/网页截图一键包装成带细节放大标注、引导曲线与电影感布光的商业发布展示图。\n\n来源：oil-oil/oil-showcase (MIT)",
  },
  {
    id: "variate-design",
    slug: "variate-design",
    title: "Variate 组件 4 变体美学迭代",
    description:
      "Hallmark 同作者小众神作：针对同一页面或组件，一次性给出 4 个截然不同审美方向的精修变体并排对比拍板。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "4 变体 · 并排比稿",
    compatLabel: "适配 Builder · Flow",
    previewImage: "/api/loom/official-skills/preview/variate-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/variate-design.jpg",
      "/api/loom/official-skills/preview/variate-design-2.jpg",
    ],
    sourceRepo: "Nutlope/variate",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/variate-design",
    keywords: ["Variate", "多变体", "组件比稿", "迭代", "UI探索", "Hallmark"],
    samplePrompts: [
      {
        label: "首屏4方向",
        prompt:
          "围绕当前产品首屏，用 Variate 产出 4 个差异明显的审美变体（克制编辑/暗黑精密/不对称分栏/大字冲击）。",
      },
      {
        label: "卡片精修",
        prompt: "为这张定价卡片生成 4 套不同信息层级与表面质感的精致变体。",
      },
      {
        label: "导航重构",
        prompt: "探索 4 种不同气质的顶部悬浮导航栏方案并标出各自取舍。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: variate-design\ndescription: Hallmark 同作者小众神作：针对同一页面或组件，一次性给出 4 个截然不同审美方向的精修变体并排对比拍板。\n---\n\n# Variate 组件 4 变体美学迭代\n\nHallmark 同作者小众神作：针对同一页面或组件，一次性给出 4 个截然不同审美方向的精修变体并排对比拍板。\n\n来源：Nutlope/variate (MIT)",
  },
  {
    id: "suzhe-ui",
    slug: "suzhe-ui",
    title: "Suzhe UI 双气质极简网页方法",
    description:
      "小众设计师极简心法：克制页面骨架 + 全屏唯一标志性视觉锚点 + 少即是多，自由切换商业精密与人文编辑双气质。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "双气质 · 极简骨架",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/suzhe-ui.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/suzhe-ui.jpg",
      "/api/loom/official-skills/preview/suzhe-ui-2.jpg",
    ],
    sourceRepo: "suzhe-ai/suzhe-ui",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/suzhe-ui",
    keywords: ["Suzhe UI", "极简网页", "双气质", "视觉锚点", "克制设计"],
    samplePrompts: [
      {
        label: "商业克制风",
        prompt:
          "用 Suzhe UI 商业精密气质设计一家 AI 工具官网首页：极简骨架、全页仅留一个标志性核心视觉。",
      },
      {
        label: "编辑人文风",
        prompt: "用 Suzhe UI 编辑气质设计一个创作者思想专栏与作品归档站。",
      },
      {
        label: "页面做减法",
        prompt: "按 Suzhe UI 原则删掉这个页面里多余的视觉噪音，把注意力收敛到唯一主视觉。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: suzhe-ui\ndescription: 小众设计师极简心法：克制页面骨架 + 全屏唯一标志性视觉锚点 + 少即是多，自由切换商业精密与人文编辑双气质。\n---\n\n# Suzhe UI 双气质极简网页方法\n\n小众设计师极简心法：克制页面骨架 + 全屏唯一标志性视觉锚点 + 少即是多，自由切换商业精密与人文编辑双气质。\n\n来源：suzhe-ai/suzhe-ui (Apache-2.0)",
  },
  {
    id: "scrolltide-components",
    slug: "scrolltide-components",
    title: "Scrolltide 物理触感交互组件",
    description:
      "高定微交互组件技能：打造对每一次悬停、点击和拖拽都有真实物理弹簧、指针响应与微光反馈的精致界面组件。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "物理弹簧 · 触感组件",
    compatLabel: "适配 Builder · Motion",
    previewImage: "/api/loom/official-skills/preview/scrolltide-components.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/scrolltide-components.jpg",
      "/api/loom/official-skills/preview/scrolltide-components-2.jpg",
    ],
    sourceRepo: "scrolltide/components-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/scrolltide-components",
    keywords: ["物理弹簧", "微交互", "指针响应", "交互组件", "WebGL", "手感"],
    samplePrompts: [
      {
        label: "触感卡片",
        prompt: "做一个随鼠标指针产生微妙 3D 倾角、镜面微光与阻尼回弹的高定产品展示卡。",
      },
      {
        label: "弹簧开关",
        prompt: "设计一套带物理弹性阻尼与清晰状态反馈的胶囊切换器与分段控件。",
      },
      {
        label: "磁吸按钮",
        prompt: "编写一个克制顺手、带轻微磁吸位移与按压回弹的主操作按钮组件。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: scrolltide-components\ndescription: 高定微交互组件技能：打造对每一次悬停、点击和拖拽都有真实物理弹簧、指针响应与微光反馈的精致界面组件。\n---\n\n# Scrolltide 物理触感交互组件\n\n高定微交互组件技能：打造对每一次悬停、点击和拖拽都有真实物理弹簧、指针响应与微光反馈的精致界面组件。\n\n来源：scrolltide/components-skill (MIT)",
  },
  {
    id: "xiaopu-web-design",
    slug: "xiaopu-web-design",
    title: "先规后码高定现代网页设计",
    description:
      "19KB 完整设计流程 + 44 张实拍标杆：先分析氛围、锁定视觉规格与交互档位，再落地轻奢光感与高度一致的现代官网。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "先规后码 · 轻奢现代",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/xiaopu-web-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/xiaopu-web-design.jpg",
      "/api/loom/official-skills/preview/xiaopu-web-design-2.jpg",
    ],
    sourceRepo: "xiaopu-ai/web-design",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/xiaopu-web-design",
    keywords: ["现代官网", "轻奢光感", "设计规格", "网页设计", "高一致性"],
    samplePrompts: [
      {
        label: "消费App官网",
        prompt:
          "用先规后码流程，为一款极简效率 App 设计柔和光晕 + 衬线副标 + 清晰大标题的高定落地页。",
      },
      {
        label: "品牌重塑",
        prompt: "先输出本页面的视觉规格与配色字阶确认单，再一次性写完高保真响应式单页。",
      },
      {
        label: "多页统一",
        prompt: "确保首页、特性页与定价页保持完全统一的留白韵律与按钮体系。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: xiaopu-web-design\ndescription: 19KB 完整设计流程 + 44 张实拍标杆：先分析氛围、锁定视觉规格与交互档位，再落地轻奢光感与高度一致的现代官网。\n---\n\n# 先规后码高定现代网页设计\n\n19KB 完整设计流程 + 44 张实拍标杆：先分析氛围、锁定视觉规格与交互档位，再落地轻奢光感与高度一致的现代官网。\n\n来源：xiaopu-ai/web-design (MIT)",
  },
  {
    id: "claude-design-official",
    slug: "claude-design-official",
    title: "Claude Design 多模态美学体系",
    description:
      "还原 Claude Design 标志性多模态视觉设计哲学：在单一 HTML 交付物里兼顾海报级排版、交互原型与信息演示美学。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "多模态 HTML · 视觉哲学",
    compatLabel: "适配 Builder · Chief",
    previewImage: "/api/loom/official-skills/preview/claude-design-official.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/claude-design-official.jpg",
      "/api/loom/official-skills/preview/claude-design-official-2.jpg",
    ],
    sourceRepo: "jiji262/claude-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/claude-design-official",
    keywords: ["Claude Design", "HTML作品", "原型", "海报", "多模态设计"],
    samplePrompts: [
      {
        label: "交互作品页",
        prompt: "用 Claude Design 美学体系构建一个集品牌宣言、交互演示与数据卡片于一体的单页作品。",
      },
      {
        label: "产品原型",
        prompt: "快速做出一个带真实交互状态与高完成度视觉细节的可点击产品原型。",
      },
      {
        label: "视觉简报",
        prompt: "把这份产品构想做成兼具杂志美感与交互体验的视觉提案网页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: claude-design-official\ndescription: 还原 Claude Design 标志性多模态视觉设计哲学：在单一 HTML 交付物里兼顾海报级排版、交互原型与信息演示美学。\n---\n\n# Claude Design 多模态美学体系\n\n还原 Claude Design 标志性多模态视觉设计哲学：在单一 HTML 交付物里兼顾海报级排版、交互原型与信息演示美学。\n\n来源：jiji262/claude-design-skill (MIT)",
  },
  {
    id: "anthropic-frontend-design",
    slug: "anthropic-frontend-design",
    title: "Anthropic 官方反 AI 味前端设计",
    description:
      "Anthropic 官方经典前端设计技能：彻底根治紫色渐变与默认模板脸，强制先定鲜明美学流派与精工排版细节。",
    category: "web",
    categoryLabel: "网页与原型",
    spec: "Anthropic 官方 · 反套路",
    compatLabel: "适配 Builder · Brand",
    previewImage: "/api/loom/official-skills/preview/anthropic-frontend-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/anthropic-frontend-design.jpg",
      "/api/loom/official-skills/preview/anthropic-frontend-design-2.jpg",
    ],
    sourceRepo: "anthropics/skills",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/anthropic-frontend-design",
    keywords: ["Anthropic", "Frontend Design", "反AI味", "大胆排版", "前端设计"],
    samplePrompts: [
      {
        label: "艺术画廊",
        prompt: "用 Anthropic 反 AI 味原则，选定鲜明杂志编辑流派设计一家当代雕塑画廊官网。",
      },
      {
        label: "独立工具",
        prompt: "抛弃一切常规 SaaS 模板，为一款音乐采样合成器设计辨识度极高的 Web 界面。",
      },
      {
        label: "视觉破局",
        prompt: "为这个平淡的产品页重新选定一种高辨识度美学方向并彻底重写。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: anthropic-frontend-design\ndescription: Anthropic 官方经典前端设计技能：彻底根治紫色渐变与默认模板脸，强制先定鲜明美学流派与精工排版细节。\n---\n\n# Anthropic 官方反 AI 味前端设计\n\nAnthropic 官方经典前端设计技能：彻底根治紫色渐变与默认模板脸，强制先定鲜明美学流派与精工排版细节。\n\n来源：anthropics/skills (Apache-2.0)",
  },
  {
    id: "anthropic-theme-factory",
    slug: "anthropic-theme-factory",
    title: "Anthropic 官方视觉主题换肤工厂",
    description:
      "Anthropic 官方出品：内置多套经过专业校准的配色与字体主题包，一键为网页、PPT 与文档切换统一品牌皮肤。",
    category: "brand",
    categoryLabel: "品牌与规范",
    spec: "Anthropic 官方 · 主题工厂",
    compatLabel: "适配 Brand · Builder",
    previewImage: "/api/loom/official-skills/preview/anthropic-theme-factory.jpg",
    previewKind: "image",
    sourceRepo: "anthropics/skills",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/anthropic-theme-factory",
    keywords: ["Theme Factory", "主题换肤", "配色方案", "字体组合", "Anthropic"],
    samplePrompts: [
      {
        label: "整站换肤",
        prompt: "为当前网页与演示文稿挑选一套温润纸感编辑主题，统一替换配色、字阶与表面层次。",
      },
      {
        label: "定制主题",
        prompt: "围绕「深海青 + 暖沙白」打造一套完整的双色品牌主题包。",
      },
      {
        label: "多主题预览",
        prompt: "为这份产品说明页提供 3 套不同气质的成品视觉主题对比切换。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: anthropic-theme-factory\ndescription: Anthropic 官方出品：内置多套经过专业校准的配色与字体主题包，一键为网页、PPT 与文档切换统一品牌皮肤。\n---\n\n# Anthropic 官方视觉主题换肤工厂\n\nAnthropic 官方出品：内置多套经过专业校准的配色与字体主题包，一键为网页、PPT 与文档切换统一品牌皮肤。\n\n来源：anthropics/skills (Apache-2.0)",
  },
  {
    id: "ian-handdrawn-ppt",
    slug: "ian-handdrawn-ppt",
    title: "小黑手绘技术 PPT 整页视觉",
    description:
      "小黑文章配图同作者：纯白底极简手绘风格技术 PPT 规范（21:9 封面 + 16:9 正文），用轻松简笔画讲透硬核技术。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "手绘 PPT · 极简白底",
    compatLabel: "适配 Chief · Brand",
    previewImage: "/api/loom/official-skills/preview/ian-handdrawn-ppt.jpg",
    previewKind: "image",
    sourceRepo: "helloianneo/ian-handdrawn-ppt",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/ian-handdrawn-ppt",
    keywords: ["手绘PPT", "小黑", "技术分享", "极简白底", "简笔画", "演示"],
    samplePrompts: [
      {
        label: "技术分享PPT",
        prompt:
          "用小黑极简手绘风格设计一套 6 页「Agent 架构原理」中文技术分享 PPT（含 21:9 封面）。",
      },
      {
        label: "方法论课件",
        prompt: "把「高效拆解复杂任务的 4 个步骤」做成轻松亲和的白底手绘风演讲页面。",
      },
      {
        label: "单页原理图",
        prompt: "画一页手绘风 16:9 演示页，对比「单步硬算」和「分步验证」的差异。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: ian-handdrawn-ppt\ndescription: 小黑文章配图同作者：纯白底极简手绘风格技术 PPT 规范（21:9 封面 + 16:9 正文），用轻松简笔画讲透硬核技术。\n---\n\n# 小黑手绘技术 PPT 整页视觉\n\n小黑文章配图同作者：纯白底极简手绘风格技术 PPT 规范（21:9 封面 + 16:9 正文），用轻松简笔画讲透硬核技术。\n\n来源：helloianneo/ian-handdrawn-ppt (MIT)",
  },
  {
    id: "mckinsey-ppt-design",
    slug: "mckinsey-ppt-design",
    title: "麦肯锡咨询风商业 PPT 系统",
    description:
      "面向高管决策与战略咨询的严谨扁平商业 PPT 体系：70 种咨询公司版式模式 + 常见崩坏反模式硬门禁，零花哨废话。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "70 版式 · 咨询决策风",
    compatLabel: "适配 Chief · Research",
    previewImage: "/api/loom/official-skills/preview/mckinsey-ppt-design.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/mckinsey-ppt-design.jpg",
      "/api/loom/official-skills/preview/mckinsey-ppt-design-2.jpg",
    ],
    sourceRepo: "likaku/Mck-ppt-design-skill",
    license: "Apache-2.0",
    contentUrl: "/api/loom/official-skills/md/mckinsey-ppt-design",
    keywords: ["麦肯锡", "咨询PPT", "商业汇报", "战略Deck", "高管摘要"],
    samplePrompts: [
      {
        label: "战略汇报",
        prompt:
          "按麦肯锡咨询公司 PPT 规范，输出一份 8 页「年度产品增长战略」决策汇报，每页顶栏一句 Action Title。",
      },
      {
        label: "行业诊断",
        prompt: "用 MECE 框架与双栏数据证据版式排版一份竞品格局与切入机会分析页。",
      },
      {
        label: "方案拍板",
        prompt: "把 3 套技术与商业落地路线排成一页高管 30 秒可拍板的对比矩阵页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: mckinsey-ppt-design\ndescription: 面向高管决策与战略咨询的严谨扁平商业 PPT 体系：70 种咨询公司版式模式 + 常见崩坏反模式硬门禁，零花哨废话。\n---\n\n# 麦肯锡咨询风商业 PPT 系统\n\n面向高管决策与战略咨询的严谨扁平商业 PPT 体系：70 种咨询公司版式模式 + 常见崩坏反模式硬门禁，零花哨废话。\n\n来源：likaku/Mck-ppt-design-skill (Apache-2.0)",
  },
  {
    id: "slidespeak-editorial-deck",
    slug: "slidespeak-editorial-deck",
    title: "SlideSpeak 定制美学演示引擎",
    description:
      "拒绝套模板：根据你的演讲主题与受众自动推导专属视觉语言，精准渲染 1920×1080 杂志感图文、图表与数据表页。",
    category: "slides",
    categoryLabel: "演示文稿",
    spec: "1920×1080 · 定制美学",
    compatLabel: "适配 Chief · Brand",
    previewImage: "/api/loom/official-skills/preview/slidespeak-editorial-deck.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/slidespeak-editorial-deck.jpg",
      "/api/loom/official-skills/preview/slidespeak-editorial-deck-2.jpg",
    ],
    sourceRepo: "SlideSpeak/slide-design-skill",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/slidespeak-editorial-deck",
    keywords: ["SlideSpeak", "路演Deck", "Pitch", "定制美学", "数据图表页"],
    samplePrompts: [
      {
        label: "投资人路演",
        prompt: "用 SlideSpeak 路演叙事弧线，设计一套 10 页面向早期投资人的极简高定 Pitch Deck。",
      },
      {
        label: "年度总结",
        prompt: "围绕温暖深绿 + 暖米白定制视觉语言，做一份 6 页品牌年度复盘演示页。",
      },
      {
        label: "数据叙事",
        prompt: "把这组 4 个季度的用户留存与客单价数据做成高辨识度 16:9 演示图表页。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: slidespeak-editorial-deck\ndescription: 拒绝套模板：根据你的演讲主题与受众自动推导专属视觉语言，精准渲染 1920×1080 杂志感图文、图表与数据表页。\n---\n\n# SlideSpeak 定制美学演示引擎\n\n拒绝套模板：根据你的演讲主题与受众自动推导专属视觉语言，精准渲染 1920×1080 杂志感图文、图表与数据表页。\n\n来源：SlideSpeak/slide-design-skill (MIT)",
  },
  {
    id: "frontend-post-xhs",
    slug: "frontend-post-xhs",
    title: "12 风格像素锁死小红书卡片",
    description:
      "超精致中文小红书排版执行器：内置奶油拿铁、莫兰迪、校园手账、暗黑科技、复古杂志等 12 套预设，严控密度超量自动拆页。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "12 风格 · 小红书排版",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/frontend-post-xhs.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/frontend-post-xhs.jpg",
      "/api/loom/official-skills/preview/frontend-post-xhs-2.jpg",
    ],
    sourceRepo: "KellyGong0301/frontend-post",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/frontend-post-xhs",
    keywords: ["小红书卡片", "奶油拿铁", "莫兰迪", "手账风", "杂志大字", "图文排版"],
    samplePrompts: [
      {
        label: "奶油拿铁风",
        prompt: "用奶油拿铁风格，把这篇「独居生活 5 个极简习惯」排成 4 张 3:4 小红书图文卡片。",
      },
      {
        label: "手账清单风",
        prompt: "用横线手账便签风格制作一套「爆款笔记 5 个排版心法」收藏向图文卡。",
      },
      {
        label: "复古杂志风",
        prompt: "用暖米白复古杂志排版风格制作一组深度书评金句卡片。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: frontend-post-xhs\ndescription: 超精致中文小红书排版执行器：内置奶油拿铁、莫兰迪、校园手账、暗黑科技、复古杂志等 12 套预设，严控密度超量自动拆页。\n---\n\n# 12 风格像素锁死小红书卡片\n\n超精致中文小红书排版执行器：内置奶油拿铁、莫兰迪、校园手账、暗黑科技、复古杂志等 12 套预设，严控密度超量自动拆页。\n\n来源：KellyGong0301/frontend-post (MIT)",
  },
  {
    id: "luobo-article-visual",
    slug: "luobo-article-visual",
    title: "萝卜电影感文章视觉导演",
    description:
      "35KB 重度打磨的中文内容视觉导演（附 40 张高质感样图）：统管电影感公众号封面、X 横幅、正文插图与小红书多页教程。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "35KB · 电影感封面/配图",
    compatLabel: "适配 Launch · Brand",
    previewImage: "/api/loom/official-skills/preview/luobo-article-visual.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/luobo-article-visual.jpg",
      "/api/loom/official-skills/preview/luobo-article-visual-2.jpg",
    ],
    sourceRepo: "zhouwei713/luobo-article-visual",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/luobo-article-visual",
    keywords: ["文章视觉", "电影感封面", "公众号", "X横幅", "配图导演"],
    samplePrompts: [
      {
        label: "电影感封面",
        prompt:
          "用萝卜视觉导演风格，为深度科技长文设计一张胶片光影 + 强视觉隐喻的 21:9 公众号头图。",
      },
      {
        label: "全篇视觉策划",
        prompt: "通读这篇文章并策划 1 张主封面 + 3 张情绪连贯的电影质感章节配图。",
      },
      {
        label: "教程组图",
        prompt: "把这篇 AI 创作工作流教程设计成视觉统一的 5 页小红书干货图文。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: luobo-article-visual\ndescription: 35KB 重度打磨的中文内容视觉导演（附 40 张高质感样图）：统管电影感公众号封面、X 横幅、正文插图与小红书多页教程。\n---\n\n# 萝卜电影感文章视觉导演\n\n35KB 重度打磨的中文内容视觉导演（附 40 张高质感样图）：统管电影感公众号封面、X 横幅、正文插图与小红书多页教程。\n\n来源：zhouwei713/luobo-article-visual (MIT)",
  },
  {
    id: "sprite-stacking-3d",
    slug: "sprite-stacking-3d",
    title: "Sprite Stacking 伪 3D 旋转像素",
    description:
      "X 922 赞小众神作（25KB 深度规范）：把 4 视图像素画逐层切片堆叠，变成可在网页里 360° 丝滑旋转的伪 3D 像素微缩模型。",
    category: "image",
    categoryLabel: "图像生成",
    spec: "伪 3D 像素 · 360° 旋转",
    compatLabel: "适配 Motion · Brand",
    previewImage: "/api/loom/official-skills/preview/sprite-stacking-3d.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/sprite-stacking-3d.jpg",
      "/api/loom/official-skills/preview/sprite-stacking-3d-2.jpg",
    ],
    sourceRepo: "danielwh2/sprite-stacking",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/sprite-stacking-3d",
    keywords: ["像素3D", "Sprite Stacking", "微缩模型", "像素艺术", "体素", "复古游戏"],
    samplePrompts: [
      {
        label: "像素小车",
        prompt:
          "用 Sprite Stacking 技法画一辆复古薄荷绿露营面包车的四视图并生成可 360° 旋转的伪 3D 网页预览。",
      },
      {
        label: "微缩建筑",
        prompt: "设计一座带暖灯窗户的像素风日式拉面小摊伪 3D 旋转体素展示。",
      },
      {
        label: "像素道具",
        prompt: "把一台复古胶片相机做成可鼠标拖动旋转的层叠像素 3D 图标。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: sprite-stacking-3d\ndescription: X 922 赞小众神作（25KB 深度规范）：把 4 视图像素画逐层切片堆叠，变成可在网页里 360° 丝滑旋转的伪 3D 像素微缩模型。\n---\n\n# Sprite Stacking 伪 3D 旋转像素\n\nX 922 赞小众神作（25KB 深度规范）：把 4 视图像素画逐层切片堆叠，变成可在网页里 360° 丝滑旋转的伪 3D 像素微缩模型。\n\n来源：danielwh2/sprite-stacking (MIT)",
  },
  {
    id: "animated-shorts-3d",
    slug: "animated-shorts-3d",
    title: "2D 角色入 3D 世界故事短片",
    description:
      "6,153 星爆款视觉风格：用 Three.js 搭建立体场景 + 2D 灵动手绘纸片角色演出，一键导演高辨识度立体绘本故事短片。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "2D×3D · 故事短片",
    compatLabel: "适配 Motion · Chief",
    previewImage: "/api/loom/official-skills/preview/animated-shorts-3d.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/animated-shorts-3d.jpg",
      "/api/loom/official-skills/preview/animated-shorts-3d-2.jpg",
    ],
    sourceRepo: "mromidev/claude-animated-shorts",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/animated-shorts-3d",
    keywords: ["2D进3D", "立体绘本", "故事短片", "Three.js", "Remotion", "卡通动画"],
    samplePrompts: [
      {
        label: "奇幻航海",
        prompt: "导演一段 12 秒「两位 2D 小厨师在 3D 木质帆船上掌舵出海」的立体绘本风格短片场景。",
      },
      {
        label: "都市寓言",
        prompt: "做一个 2D 手绘小猫穿梭在 3D 夕阳电车站台的 10 秒情绪动画网页。",
      },
      {
        label: "科普小剧场",
        prompt: "用 2D 纸片角色站在 3D 微缩工厂里，趣味演示数据从输入到成图的流程。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: animated-shorts-3d\ndescription: 6,153 星爆款视觉风格：用 Three.js 搭建立体场景 + 2D 灵动手绘纸片角色演出，一键导演高辨识度立体绘本故事短片。\n---\n\n# 2D 角色入 3D 世界故事短片\n\n6,153 星爆款视觉风格：用 Three.js 搭建立体场景 + 2D 灵动手绘纸片角色演出，一键导演高辨识度立体绘本故事短片。\n\n来源：mromidev/claude-animated-shorts (MIT)",
  },
  {
    id: "still-to-motion-director",
    slug: "still-to-motion-director",
    title: "静帧摄影转电影运镜导演",
    description:
      "小众高品位图生视频提示词专家：先精读单张静帧的构图、景深与物理规律，再写出克制自然、零畸变的电影运镜指令。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "图生视频 · 克制运镜",
    compatLabel: "适配 Motion · Brand",
    previewImage: "/api/loom/official-skills/preview/still-to-motion-director.jpg",
    previewKind: "image",
    previewGallery: [
      "/api/loom/official-skills/preview/still-to-motion-director.jpg",
      "/api/loom/official-skills/preview/still-to-motion-director-2.jpg",
    ],
    sourceRepo: "LiamGvchi/gc-still-image-motion-director",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/still-to-motion-director",
    keywords: ["图生视频", "运镜提示词", "电影感", "静帧转动态", "防畸变"],
    samplePrompts: [
      {
        label: "产品缓推",
        prompt:
          "分析画布上这张咖啡杯棚拍静帧，写出克制、光影不闪烁的 5 秒微距推镜 + 热气袅袅视频提示词。",
      },
      {
        label: "人像呼吸感",
        prompt: "为这张窗边人像摄影写一段自然微风拂发、眼神微动、保持脸部零崩坏的动态提示词。",
      },
      {
        label: "建筑光影",
        prompt: "为这张清水混凝土建筑静帧设计一段太阳斜影缓慢移动的 6 秒延时感运镜脚本。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: still-to-motion-director\ndescription: 小众高品位图生视频提示词专家：先精读单张静帧的构图、景深与物理规律，再写出克制自然、零畸变的电影运镜指令。\n---\n\n# 静帧摄影转电影运镜导演\n\n小众高品位图生视频提示词专家：先精读单张静帧的构图、景深与物理规律，再写出克制自然、零畸变的电影运镜指令。\n\n来源：LiamGvchi/gc-still-image-motion-director (MIT)",
  },
  {
    id: "earshot-sound-design",
    slug: "earshot-sound-design",
    title: "Earshot 纯代码拟真音效设计",
    description:
      "Taste-Skill 同作者 47KB 独创神作：不用音频素材库，用纯代码程序化合成 200+ 种清脆点击、转场、碰撞与交互拟真音效。",
    category: "video",
    categoryLabel: "分镜与动效",
    spec: "200+ 音效 · 代码合成",
    compatLabel: "适配 Motion · Builder",
    previewImage: "/api/loom/official-skills/preview/earshot-sound-design.jpg",
    previewKind: "image",
    sourceRepo: "Leonxlnx/earshot",
    license: "MIT",
    contentUrl: "/api/loom/official-skills/md/earshot-sound-design",
    keywords: ["音效设计", "Earshot", "Web Audio", "交互声音", "转场音效", "配乐"],
    samplePrompts: [
      {
        label: "UI 音效包",
        prompt:
          "用 Earshot 纯代码合成一套极简克制的网页交互音效（轻柔按键滴答、卡片展开气流、成功清脆和弦）。",
      },
      {
        label: "动效配音",
        prompt: "为一段 10 秒几何图形拼装与弹跳落位的品牌片头编写精准卡点的 Web Audio 音效。",
      },
      {
        label: "反馈调优",
        prompt: "把刺耳的默认提示音改造成低频温润、像机械旋钮一样高级的触觉拟真声效。",
      },
    ],
    verified: true,
    public: true,
    content:
      "---\nname: earshot-sound-design\ndescription: Taste-Skill 同作者 47KB 独创神作：不用音频素材库，用纯代码程序化合成 200+ 种清脆点击、转场、碰撞与交互拟真音效。\n---\n\n# Earshot 纯代码拟真音效设计\n\nTaste-Skill 同作者 47KB 独创神作：不用音频素材库，用纯代码程序化合成 200+ 种清脆点击、转场、碰撞与交互拟真音效。\n\n来源：Leonxlnx/earshot (MIT)",
  },
];

interface OfficialSkillEnMeta {
  readonly titleEn: string;
  readonly descriptionEn: string;
  readonly specEn: string;
  readonly keywordsEn: readonly string[];
  readonly presetLabelsEn: readonly string[];
}

const CATEGORY_LABEL_EN: Record<LoomCuratedSkillCategory, string> = {
  image: "Image Generation",
  brand: "Brand & Guidelines",
  video: "Storyboards & Motion",
  web: "Web & Prototypes",
  slides: "Presentations",
  research: "Research",
};

const OFFICIAL_SKILL_EN_META: Record<string, OfficialSkillEnMeta> = {
  "taxue-creative-style": {
    titleEn: "Taxue Visual Style Engine",
    descriptionEn:
      "All-style image engine covering ink wash, Eastern classics, cozy illustration, minimalist posters, paper-cut, shadow play, and photorealism with 7-axis prompt diagnostics.",
    specEn: "All-Style · Image Engine",
    keywordsEn: ["image gen", "ink wash", "oriental", "illustration", "poster", "photography", "taxue", "style"],
    presetLabelsEn: ["Cozy Illustration", "Oriental Ink", "Concept Poster"],
  },
  "taxue-halftone": {
    titleEn: "Halftone & Riso Print Covers",
    descriptionEn:
      "Generate halftone, Risograph, duotone, woodcut, cyanotype, and torn-paper collage covers using spot-ink and screen-dot syntax.",
    specEn: "Spot Ink · Covers",
    keywordsEn: ["halftone", "Riso", "risograph", "print", "cover", "poster", "duotone", "woodcut"],
    presetLabelsEn: ["Riso Print", "Cyanotype", "Torn Collage"],
  },
  "qiaomu-mondo-poster-design": {
    titleEn: "Mondo Screenprint Poster Engine",
    descriptionEn:
      "Screenprint poster engine inspired by 33+ iconic designers, covering film posters, book covers, 21:9 headers, and 3:4 social covers.",
    specEn: "Screenprint · Multi-Ratio",
    keywordsEn: ["Mondo", "poster", "screenprint", "movie poster", "cover", "social cover", "editorial"],
    presetLabelsEn: ["Film Poster", "Article Cover", "Album Cover"],
  },
  "ian-xiaohei-illustrations": {
    titleEn: "Xiaohei Hand-Drawn Article Art",
    descriptionEn:
      "Minimal white-background hand-drawn 16:9 article illustrations with restrained red, orange, and blue annotations to explain frameworks, flows, and metaphors.",
    specEn: "16:9 · Hand-Drawn Art",
    keywordsEn: ["xiaohei", "hand-drawn", "article art", "illustration", "framework", "sketch"],
    presetLabelsEn: ["Concept Metaphor", "Flow Breakdown", "Contrast View"],
  },
  "majiang-photo-story": {
    titleEn: "Photo-Miniature Line Story",
    descriptionEn:
      "Keep real photo subjects intact while growing playful black-ink miniature characters and handwritten notes in crisp white margins.",
    specEn: "Photo Edit · Story Poster",
    keywordsEn: ["photo", "miniature", "hand-drawn", "poster", "photo edit", "storytelling"],
    presetLabelsEn: ["Coffee Cup Scene", "Fruit Poster", "Stationery Story"],
  },
  "soviet-cold-war-aesthetic": {
    titleEn: "Cold War Sci-Fi Propaganda Posters",
    descriptionEn:
      "Historically grounded Soviet space, science, and civic poster art direction featuring bold geometric composition, limited-ink printing, and typographic tension.",
    specEn: "Poster Art · Retro Print",
    keywordsEn: ["poster", "retro", "aerospace", "science", "constructivism", "print"],
    presetLabelsEn: ["Space Science", "Tech Summit", "City Travel"],
  },
  "xiaoma-durex-copywriter": {
    titleEn: "Double-Entendre Campaign Posters",
    descriptionEn:
      "Dual-meaning copywriting paired with minimalist negative-space poster direction: 3–5 concept angles, crisp copy, and 5 aspect-ratio layouts.",
    specEn: "Campaign Copy · Minimal Poster",
    keywordsEn: ["campaign", "poster", "copywriting", "wordplay", "ads", "marketing", "creative"],
    presetLabelsEn: ["Seasonal Tie-In", "Launch Teaser", "Trend Response"],
  },
  "imagegen-frontend-web": {
    titleEn: "Web UI Concept Generator",
    descriptionEn:
      "Explore high-converting, brand-forward website heroes and interface visual concepts with image generation before writing code.",
    specEn: "16:9 · Web Concepts",
    keywordsEn: ["web concept", "visual reference", "hero", "landing page", "image gen", "UI"],
    presetLabelsEn: ["SaaS Website", "Consumer Brand", "Creative Studio"],
  },
  "imagegen-frontend-mobile": {
    titleEn: "Mobile App UI Concept Generator",
    descriptionEn:
      "Generate bespoke native mobile app screen concepts and key user flows following authentic iOS and Android component proportions.",
    specEn: "9:16 · Mobile Concepts",
    keywordsEn: ["App", "mobile", "iOS", "interface concept", "image gen", "UI"],
    presetLabelsEn: ["Health App", "Podcast Player", "Expense Tracker"],
  },
  "canvas-design": {
    titleEn: "Visual Art & Poster Composition",
    descriptionEn:
      "Anthropic open-source design philosophy skill: establish a visual aesthetic manifesto first, then craft gallery-grade PNG and PDF posters.",
    specEn: "Posters · Graphic Design",
    keywordsEn: ["graphic design", "poster", "PNG", "PDF", "visual art", "composition"],
    presetLabelsEn: ["Exhibition Poster", "Vinyl Sleeve", "Event Invite"],
  },
  "logo-design": {
    titleEn: "End-to-End Brand Logo Design",
    descriptionEn:
      "Complete logo workflow from brand brief and concept divergence to mark selection (Wordmark, Monogram, Pictorial) and clean SVG vector delivery.",
    specEn: "Vector Logo · Identity",
    keywordsEn: ["Logo", "trademark", "brand mark", "SVG", "visual identity"],
    presetLabelsEn: ["Tech Brand", "Outdoor Coffee", "Monogram"],
  },
  "brandkit": {
    titleEn: "Brand Guidelines Board Generator",
    descriptionEn:
      "Generate polished Brand Guidelines boards presenting logo lockups, color systems, type hierarchy, and brand applications in one frame.",
    specEn: "Identity Board · Brand Book",
    keywordsEn: ["brand book", "identity", "Brandkit", "guidelines", "visual system"],
    presetLabelsEn: ["Full Identity Board", "Tech Brand", "Streetwear Visuals"],
  },
  "color-expert": {
    titleEn: "OKLCH Color Science Specialist",
    descriptionEn:
      "Backed by a comprehensive color science reference: perceptually uniform OKLCH/OKLAB ramps, semantic tokens, WCAG contrast, and harmonious palettes.",
    specEn: "OKLCH · Palette Science",
    keywordsEn: ["color", "palette", "OKLCH", "contrast", "tokens", "accessibility"],
    presetLabelsEn: ["Build Palette", "Contrast Audit", "Brand Colors"],
  },
  "creative-director": {
    titleEn: "Multi-Axis Creative Director",
    descriptionEn:
      "Built-in 20+ classic ideation frameworks (SIT, TRIZ, SCAMPER, cross-domain analogy) with recursive self-critique to break past obvious first ideas.",
    specEn: "Creative Direction · Ideation",
    keywordsEn: ["creative director", "brainstorm", "concept", "TRIZ", "advertising", "direction"],
    presetLabelsEn: ["Campaign Idea", "Breakthrough Angle", "Visual Metaphor"],
  },
  "anatomy": {
    titleEn: "Isometric Mechanical Diagrams",
    descriptionEn:
      "Turn abstract technical systems into interactive isometric precision machines with dials, drawers, valves, and live readouts in pure HTML/SVG.",
    specEn: "Interactive Diagram · Isometric",
    keywordsEn: ["isometric", "diagram", "machine", "interactive", "SVG", "tech visualization"],
    presetLabelsEn: ["AI Inference Rig", "Espresso Extraction", "Network Protocol"],
  },
  "anidoodle": {
    titleEn: "32-Brush Hand-Drawn Time-Lapse",
    descriptionEn:
      "Programmatically render 32 tactile media—colored pencil, watercolor, charcoal, embroidery, woodcut, Riso, blueprint—as stills, drawing time-lapses, or scored shorts.",
    specEn: "32 Brushes · Time-Lapse",
    keywordsEn: ["hand-drawn", "time-lapse", "watercolor", "pencil", "embroidery", "woodcut", "Canvas"],
    presetLabelsEn: ["Watercolor Process", "Woodcut Print", "Blueprint Draw"],
  },
  "huashu-art-motion": {
    titleEn: "Huashu 35-Movement Art Motion",
    descriptionEn:
      "Covers 35 art movements (Van Gogh, Klimt, Bauhaus, Ukiyo-e, Vaporwave, Shinkai) plus 3B1B, Vox, and Keynote explainer animation grammars.",
    specEn: "35 Movements · Motion Grammar",
    keywordsEn: ["art motion", "3B1B", "Vox", "Kurzgesagt", "Bauhaus", "animation"],
    presetLabelsEn: ["Vox Explainer", "Bauhaus Geometry", "3B1B Math"],
  },
  "lemo-opuscar": {
    titleEn: "43-Style Code-Directed Shorts",
    descriptionEn:
      "Direct stylized frame-by-frame films using HTML/Canvas/Three.js with 43 oil, ink, and ukiyo-e style packs and 98 cinematic references—no video model needed.",
    specEn: "43 Styles · Code Cinema",
    keywordsEn: ["code film", "oil painting", "ink wash", "ukiyo-e", "director", "cinema", "MP4"],
    presetLabelsEn: ["Ukiyo-e Short", "Chinese Ink", "Impasto Oil"],
  },
  "animate": {
    titleEn: "Single-File Story Animation",
    descriptionEn:
      "Single-file Canvas frame animation with synthesized audio, featuring 7 built-in styles: papercut, crosshatch ink, Riso, sketchbook, math, pixel, and isometric.",
    specEn: "7 Styles · Canvas Animation",
    keywordsEn: ["Canvas", "animation", "papercut", "pixel", "ink", "explainer", "story"],
    presetLabelsEn: ["Papercut Tale", "Crosshatch Ink", "Riso Motion"],
  },
  "inked-explainer": {
    titleEn: "Warm Paper & Blueprint Explainers",
    descriptionEn:
      "Signature high-contrast explainer aesthetic: warm print paper alternating with navy blueprints, hand-drawn props, typewriter titles, and a corner progress dial.",
    specEn: "Remotion · Ink Explainer",
    keywordsEn: ["ink line", "explainer", "blueprint", "Remotion", "promo video", "warm paper"],
    presetLabelsEn: ["Product Walkthrough", "Concept Explainer", "Brand Story"],
  },
  "reelmimic": {
    titleEn: "Reference Film Style Cloner",
    descriptionEn:
      "Deconstruct a reference video's editing rhythm, shot lengths, transitions, framing, and camera moves to direct an original 2D film in the same visual grammar.",
    specEn: "Reference Analysis · 2D Film",
    keywordsEn: ["breakdown", "reference video", "style clone", "camera", "transitions", "2D animation"],
    presetLabelsEn: ["Pacing Breakdown", "Cel Animation", "Motion Mimic"],
  },
  "oil-motion": {
    titleEn: "Scroll & Pointer Narrative Motion",
    descriptionEn:
      "Compile video or frame sequences into high-FPS interactive web narratives that respond smoothly to scroll, cursor movement, and drag.",
    specEn: "Scroll Motion · Web Interactive",
    keywordsEn: ["scroll animation", "scrollytelling", "pointer interaction", "frames", "web motion"],
    presetLabelsEn: ["Apple-Style Scroll", "Cursor Parallax", "Timeline Sync"],
  },
  "algorithmic-art": {
    titleEn: "p5.js Reproducible Generative Art",
    descriptionEn:
      "Anthropic open-source generative art skill: render seeded, tunable mathematical flow fields and algorithmic compositions live in the browser.",
    specEn: "p5.js · Generative Art",
    keywordsEn: ["generative art", "p5.js", "flow field", "algorithmic", "interactive canvas"],
    presetLabelsEn: ["Perlin Flow Field", "Geometric Soundwaves", "Particle Nebula"],
  },
  "emilkowalski-motion": {
    titleEn: "Emil Micro-Interaction Laws",
    descriptionEn:
      "Practical UI micro-interaction rules inspired by Emil Kowalski: spring damping, modal entrances/exits, tactile button press feedback, and distraction-free restraint.",
    specEn: "Micro-Motion · Tactile Feel",
    keywordsEn: ["Emil", "micro-interactions", "easing", "tactile feel", "transitions"],
    presetLabelsEn: ["Feel Polish", "Button Feedback", "Noise Reduction"],
  },
  "review-animations": {
    titleEn: "UI Animation Quality Audit",
    descriptionEn:
      "Audit web animation code against engineering standards: layout thrashing, dropped frames, timing imbalances, and reduced-motion fallbacks.",
    specEn: "Motion Audit · Perf Review",
    keywordsEn: ["motion review", "animation audit", "GPU", "performance", "reduced-motion"],
    presetLabelsEn: ["Code Review", "Timing Calibration", "Reduced Motion"],
  },
  "hallmark": {
    titleEn: "Hallmark Anti-Slop Web Design",
    descriptionEn:
      "Ships with curated high-craft themes (hum, lumen, etc.) and macro layout recipes for building new sites, auditing UIs, redesigns, and reference tear-downs.",
    specEn: "Anti-Slop · Theme Library",
    keywordsEn: ["Hallmark", "anti-slop", "web design", "landing page", "audit", "redesign"],
    presetLabelsEn: ["Brand Homepage", "Page Audit", "Reference Breakdown"],
  },
  "website-cloner": {
    titleEn: "Website Cloner High-Fi Replica",
    descriptionEn:
      "Enter a public URL to capture live browser visuals, extract a DESIGN.md spec, dissect section skeletons, and rebuild a responsive high-fidelity prototype.",
    specEn: "URL Clone · DESIGN.md",
    keywordsEn: ["site clone", "replica", "reference site", "URL", "prototype", "DESIGN.md"],
    presetLabelsEn: ["Canvas Replica", "Keep Layout & Reskin", "Export Source"],
  },
  "oil-ui": {
    titleEn: "Oil UI Multi-Direction Exploration",
    descriptionEn:
      "Generate multiple distinct visual directions for one brief, display them side by side for comparison, and critique with real rendered screenshots.",
    specEn: "Multi-Direction · UI Exploration",
    keywordsEn: ["exploration", "multi-option", "UI design", "style comparison", "web design"],
    presetLabelsEn: ["3-Way Pitch", "Hero Exploration", "Component Variants"],
  },
  "impeccable": {
    titleEn: "Impeccable UI Craft Polish",
    descriptionEn:
      "Comprehensive frontend diagnostic and refinement guide covering hierarchy, whitespace, typography, color, microcopy, and edge-case states.",
    specEn: "Full Polish · UI Audit",
    keywordsEn: ["Impeccable", "polish", "UI audit", "anti-slop", "craft"],
    presetLabelsEn: ["Visual Declutter", "Elevate Contrast", "Full Audit"],
  },
  "nothing-design": {
    titleEn: "Nothing Dot-Matrix Design System",
    descriptionEn:
      "Signature dot-matrix typography, monochrome palette with surgical red accents, transparency layers, and precision hardware industrial aesthetic.",
    specEn: "Industrial · Dot-Matrix System",
    keywordsEn: ["Nothing", "dot-matrix", "industrial", "monochrome", "hardware", "design system"],
    presetLabelsEn: ["Hardware Site", "Geek Dashboard", "Audio Player"],
  },
  "taste-skill": {
    titleEn: "Taste Anti-Template Landing Engine",
    descriptionEn:
      "Opinionated anti-slop frontend design skill enforcing bold typographic ratios, asymmetric whitespace, and brand personality over generic templates.",
    specEn: "Landing Pages · High-Taste UI",
    keywordsEn: ["Taste", "landing page", "anti-template", "portfolio", "editorial", "web"],
    presetLabelsEn: ["SaaS Home", "Portfolio", "Brand Landing"],
  },
  "brutalist-skill": {
    titleEn: "Swiss Brutalist Mechanical UI",
    descriptionEn:
      "Combines Swiss International typographic grids with rugged technical terminal precision: exposed grid lines, monospace indexing, and zero fluff.",
    specEn: "Swiss Grid · Brutalist",
    keywordsEn: ["brutalist", "Swiss grid", "mechanical", "terminal", "typography"],
    presetLabelsEn: ["Pro Tool Page", "Exhibition Schedule", "Tech Manifesto"],
  },
  "minimalist-skill": {
    titleEn: "Warm Monochrome Editorial Web",
    descriptionEn:
      "Warm paper-tinted monochrome system, restrained type contrast, and flat Bento grids tailored for editorial publications, studios, and essays.",
    specEn: "Warm Mono · Editorial Minimal",
    keywordsEn: ["minimalist", "warm monochrome", "editorial", "publishing", "Bento", "web"],
    presetLabelsEn: ["Brand Journal", "Personal Column", "Studio Site"],
  },
  "soft-skill": {
    titleEn: "High-Craft Studio Soft Aesthetic",
    descriptionEn:
      "Craft web interfaces like a boutique design agency: calibrated type ramps, airy layered shadows, soft radii, and generous breathing room.",
    specEn: "Agency Craft · Soft Light",
    keywordsEn: ["studio", "soft UI", "radius", "shadows", "craft", "agency"],
    presetLabelsEn: ["Consumer Tech", "Creative Tool", "Pricing Page"],
  },
  "redesign-skill": {
    titleEn: "Legacy Webpage Luxury Redesign",
    descriptionEn:
      "Diagnose generic or cluttered traits in an existing page first, then systematically elevate layout, palette, whitespace, and hierarchy.",
    specEn: "Site Upgrade · Visual Overhaul",
    keywordsEn: ["redesign", "overhaul", "upgrade", "web optimization", "cleanup"],
    presetLabelsEn: ["Full Redesign", "Hero Overhaul", "Declutter Pass"],
  },
  "gpt-tasteskill": {
    titleEn: "GSAP Dynamic Creative Pages",
    descriptionEn:
      "UX/UI and GSAP motion engineering guide for expressive creative websites—breaking rigid templates with bespoke composition and scroll choreography.",
    specEn: "Creative Web · GSAP Motion",
    keywordsEn: ["GSAP", "dynamic layout", "creative web", "interactive motion", "frontend"],
    presetLabelsEn: ["Creative Launch", "Interactive Portfolio", "Brand Story"],
  },
  "image-to-code-skill": {
    titleEn: "Image-First 1:1 Web Build",
    descriptionEn:
      "For visually demanding pages, lock composition and lighting with a concept render first, then translate it 1:1 into interactive HTML/CSS/JS.",
    specEn: "Image-First · 1:1 Fidelity",
    keywordsEn: ["image-to-code", "visual lock", "high-fidelity", "web build", "reference"],
    presetLabelsEn: ["Concept to Web", "Reference Fidelity", "Two-Pass Craft"],
  },
  "jakub-interfaces": {
    titleEn: "Jakub 9-in-1 Interface Polish",
    descriptionEn:
      "Nine-part interface engineering suite unifying typography, color, surfaces, radii, icons, layout, motion, accessibility, and microcopy.",
    specEn: "9-in-1 · Pixel Polish",
    keywordsEn: ["Jakub", "better-ui", "typography", "radius", "a11y", "UI polish"],
    presetLabelsEn: ["Full Review", "Surface Craft", "Copy Polish"],
  },
  "emil-design-eng": {
    titleEn: "Emil Design Engineering Craft",
    descriptionEn:
      "Emil Kowalski's design engineering playbook: component micro-details, intuitive interaction, edge states, and invisible craft that feels effortless.",
    specEn: "Design Eng · Component Craft",
    keywordsEn: ["design engineering", "Emil", "components", "interaction", "feel"],
    presetLabelsEn: ["Component Polish", "Interaction Audit", "Form UX"],
  },
  "lieflat-charts": {
    titleEn: "Lieflat Editorial Charts & Reports",
    descriptionEn:
      "Lupi-inspired narrative charts (Glance, Basics, Maps) plus 12 bilingual single-file HTML report templates ready to open and share.",
    specEn: "12 Reports · Editorial Charts",
    keywordsEn: ["charts", "data viz", "reports", "annual report", "Lupi", "HTML", "infographic"],
    presetLabelsEn: ["Editorial Chart", "Quarterly Report", "3-Second Glance"],
  },
  "d3-visualization": {
    titleEn: "D3.js Interactive Data Viz",
    descriptionEn:
      "Build force-directed graphs, Sankey flows, treemaps, geo projections, and custom interactive visualizations with D3.js beyond standard chart libraries.",
    specEn: "D3.js · Custom Charts",
    keywordsEn: ["D3", "Sankey", "force graph", "data visualization", "interactive chart", "SVG"],
    presetLabelsEn: ["Sankey Flow", "Knowledge Graph", "Sunburst Hierarchy"],
  },
  "hand-drawn-diagrams": {
    titleEn: "Excalidraw Sketch Diagrams",
    descriptionEn:
      "Generate clean hand-drawn Excalidraw architecture diagrams, flowcharts, and system maps from a single prompt with crisp SVG/PNG export.",
    specEn: "Sketch Diagrams · SVG",
    keywordsEn: ["hand-drawn", "architecture", "flowchart", "Excalidraw", "whiteboard", "sketch"],
    presetLabelsEn: ["System Architecture", "Business Loop", "Comparison Sketch"],
  },
  "lottiefiles-motion-design": {
    titleEn: "LottieFiles Motion Director",
    descriptionEn:
      "Official LottieFiles motion skill uniting Disney animation principles, emotional personality mapping, timing tables, and the 1/3 choreography rule across CSS/GSAP/Lottie.",
    specEn: "Motion Director · Cross-Stack",
    keywordsEn: ["LottieFiles", "Lottie", "motion design", "Disney principles", "easing", "transitions"],
    presetLabelsEn: ["Motion System", "Micro-Interactions", "Choreography"],
  },
  "openmotion": {
    titleEn: "OpenMotion Film Director",
    descriptionEn:
      "OpenMotion & Motion.md film system: plan visual beats, shot pacing, transitions, and cross-shot consistency before uniting code motion with AIGC assets.",
    specEn: "Motion.md · Motion Shorts",
    keywordsEn: ["OpenMotion", "Motion.md", "motion film", "promo video", "storyboard", "pacing"],
    presetLabelsEn: ["Product Promo", "Logo Reveal", "Cross-Shot Sync"],
  },
  "ppt-master": {
    titleEn: "PPT Master Native Deck Engine",
    descriptionEn:
      "Native PPTX creation engine turning documents or briefs into editable PowerPoint decks with native shapes, slide masters, and smooth transitions.",
    specEn: "16:9 · Native PPTX",
    keywordsEn: ["PPT", "PPTX", "slides", "presentation", "pitch deck", "layout"],
    presetLabelsEn: ["Pitch Deck", "Executive Brief", "Doc to PPT"],
  },
  "frontend-slides": {
    titleEn: "Frontend Slides Web Decks",
    descriptionEn:
      "Zero-dependency 16:9 web-grade presentation skill enforcing anti-slop typography, per-slide pacing, motion, and legacy deck makeovers.",
    specEn: "16:9 · Web Slides",
    keywordsEn: ["HTML PPT", "web slides", "presentations", "anti-slop", "deck"],
    presetLabelsEn: ["Launch Keynote", "Minimal Proposal", "Deck Makeover"],
  },
  "open-slide": {
    titleEn: "Open Slide Agent Deck Framework",
    descriptionEn:
      "Next-gen slide framework built for AI agents with expressive visual components, smooth transitions, and 3D presentation effects.",
    specEn: "Agent Slide · Motion Deck",
    keywordsEn: ["Open Slide", "slides", "3D transitions", "interactive deck", "framework"],
    presetLabelsEn: ["Product Demo", "Tech Talk", "Brand Story"],
  },
  "oil-slide": {
    titleEn: "Oil Slide Image-First Editable PPT",
    descriptionEn:
      "Generate high-craft slide visuals via image direction first, then decompose layers into clean, editable HTML and native presentations.",
    specEn: "Image-First · Editable PPT",
    keywordsEn: ["Oil Slide", "image-first", "editable PPT", "high-craft", "slides"],
    presetLabelsEn: ["Visual Tone", "Brand Pitch", "Cover Polish"],
  },
  "minimax-pptx-suite": {
    titleEn: "MiniMax Enterprise PPTX Suite",
    descriptionEn:
      "Four-part enterprise slide workflow combining master orchestration, design direction, color/type systems, and slide-by-slide assembly.",
    specEn: "4-in-1 · Enterprise PPT",
    keywordsEn: ["MiniMax", "PPT", "typography", "layout", "orchestration", "reporting"],
    presetLabelsEn: ["Annual Review", "Option Comparison", "Visual Unification"],
  },
  "kami-editorial-pdf": {
    titleEn: "Kami Editorial Print & PDF Layout",
    descriptionEn:
      "Great writing deserves great paper: print-grade grids, pacing, and whitespace rules for whitepapers, long-form reports, and PDF publications.",
    specEn: "Print Layout · PDF Reports",
    keywordsEn: ["Kami", "PDF", "publishing", "report layout", "whitepaper", "ebook"],
    presetLabelsEn: ["Industry Whitepaper", "Research Report", "Portfolio Book"],
  },
  "html-ppt-studio": {
    titleEn: "HTML PPT Studio 24-Theme Deck",
    descriptionEn:
      "Professional HTML presentation studio with 24 finished visual themes, 31 precision slide skeletons, and 20+ transition presets.",
    specEn: "24 Themes · 31 Layouts",
    keywordsEn: ["HTML PPT", "24 themes", "31 layouts", "presentations", "transitions"],
    presetLabelsEn: ["Product Launch", "Fundraising Pitch", "Theme Switcher"],
  },
  "visual-explainer": {
    titleEn: "Visual Explainer One-Page Briefs",
    descriptionEn:
      "Turn complex architecture diffs, technical proposals, and review findings into structured, interactive visual HTML explainers.",
    specEn: "Visual Brief · Single Page",
    keywordsEn: ["visual explainer", "one-pager", "design review", "HTML", "architecture"],
    presetLabelsEn: ["Architecture Review", "Redesign Diff", "Project Kickoff"],
  },
  "baoyu-comic": {
    titleEn: "Baoyu Knowledge Comics & Panels",
    descriptionEn:
      "Transform dense tutorials, biographies, or science concepts into sequential comic panels in ligne claire, manga, ink wash, or educational manga styles.",
    specEn: "Knowledge Comic · Panels",
    keywordsEn: ["comic", "knowledge comic", "panels", "ligne claire", "explainer"],
    presetLabelsEn: ["4-Panel Science", "Product Story", "Visual Tutorial"],
  },
  "gif-factory": {
    titleEn: "GIF Factory & 40 Display Covers",
    descriptionEn:
      "Covers 40 bold typographic social cover layouts, clay mascots, pixel art, lenticular cards, and animated kinetic posters.",
    specEn: "40 Type Styles · Animated Posters",
    keywordsEn: ["display type", "social cover", "clay mascot", "pixel", "animated poster", "GIF"],
    presetLabelsEn: ["Bold Title Cover", "Clay Mascot", "Animated Poster"],
  },
  "vane-cover-poster": {
    titleEn: "99 Covers & 36 Cinema Posters",
    descriptionEn:
      "Includes 99 cover styles (portrait, pet, travel, food, product) and 36 cinematic poster layouts (giant type, double exposure, negative space).",
    specEn: "99 Covers · 36 Film Posters",
    keywordsEn: ["cover styles", "movie poster", "double exposure", "giant type", "negative space"],
    presetLabelsEn: ["Cinema Poster", "Food Cover", "Travel Shot"],
  },
  "antv-infographic": {
    titleEn: "AntV Vector Infographic Engine",
    descriptionEn:
      "Official AntV open-source AI infographic skill rendering structured text and bullet points directly into crisp, scalable vector infographics.",
    specEn: "AntV · Vector Infographics",
    keywordsEn: ["AntV", "infographic", "vector", "SVG", "diagram", "checklist"],
    presetLabelsEn: ["Product Roadmap", "Layered Architecture", "Summary Card"],
  },
  "ecommerce-visual-sop": {
    titleEn: "E-Commerce Hero & PDP Visual SOP",
    descriptionEn:
      "Senior e-commerce creative director SOP covering pain-point audits, selling-point hierarchy, visual eye-flow, and high-converting hero/detail pages.",
    specEn: "E-Com Hero · Conversion SOP",
    keywordsEn: ["e-commerce", "hero image", "PDP", "selling points", "product visual", "SOP"],
    presetLabelsEn: ["Hero Image", "PDP Structure", "Feature Comparison"],
  },
  "ecommerce-39-templates": {
    titleEn: "39 E-Commerce Product Scene Templates",
    descriptionEn:
      "39 commercial product photography templates (studio white, lifestyle mood, macro texture, unboxing, promo hero) preserving product geometry.",
    specEn: "39 Templates · Product Studio",
    keywordsEn: ["e-commerce templates", "product photo", "studio", "white background", "lifestyle"],
    presetLabelsEn: ["Macro Texture", "Home Lifestyle", "Gift Box Visual"],
  },
  "product-shots-studio": {
    titleEn: "Single-Shot Commercial Pack Generator",
    descriptionEn:
      "Upload one real product photo to spin out e-commerce hero images, A+ detail graphics, multi-angle views, lifestyle scenes, and ad creatives.",
    specEn: "1-to-Many · Commercial Pack",
    keywordsEn: ["Product Shots", "product photography", "e-commerce", "A+ content", "studio"],
    presetLabelsEn: ["Full Asset Pack", "Multi-Angle Stage", "Social Ads"],
  },
  "sprite-gen": {
    titleEn: "2D Game Sprite Sheet Generator",
    descriptionEn:
      "Generate transparent-background 2D character sprite sheets and frame-by-frame animation rows with strict proportion and style consistency.",
    specEn: "Sprite Sheet · 2D Frames",
    keywordsEn: ["sprite", "pixel art", "2D game", "frame animation", "character sheet"],
    presetLabelsEn: ["Action Sheet", "Icon Frames", "Character Sheet"],
  },
  "ui-ux-pro-max": {
    titleEn: "UI/UX Pro Max Design Knowledge Base",
    descriptionEn:
      "192 industry prototype palettes, font pairings, visual styles, and accessibility checklists—define your design system before building.",
    specEn: "192 Industries · Design KB",
    keywordsEn: ["UI/UX Pro Max", "design KB", "palette", "font pairing", "design system"],
    presetLabelsEn: ["Generate System", "Industry Match", "Banner Specs"],
  },
  "awesome-design-md": {
    titleEn: "Top Brand DESIGN.md Library",
    descriptionEn:
      "Distilled DESIGN.md blueprints from 130+ iconic tech and consumer brands including Stripe, Linear, Apple, Vercel, and Notion.",
    specEn: "130+ Brands · DESIGN.md",
    keywordsEn: ["DESIGN.md", "Linear", "Stripe", "Apple", "brand specs", "design system"],
    presetLabelsEn: ["Linear Craft", "Stripe Depth", "Custom Spec"],
  },
  "huashu-design": {
    titleEn: "Huashu Full-Stack Design Director",
    descriptionEn:
      "Ship from a designer's lens: generate websites, mobile prototypes, App Store screenshots, social decks, and PPTX from one prompt.",
    specEn: "Full-Stack · Multi-Platform",
    keywordsEn: ["huashu", "full-stack design", "App Store", "prototype", "PPTX"],
    presetLabelsEn: ["Store Screenshots", "Brand Landing", "Multi-Surface"],
  },
  "stitch-extract-design-md": {
    titleEn: "Google Stitch DESIGN.md Extractor",
    descriptionEn:
      "Google Labs design spec skill extracting structured semantic DESIGN.md tokens from reference pages or screenshots for site-wide consistency.",
    specEn: "Google Labs · DESIGN.md",
    keywordsEn: ["Google Stitch", "DESIGN.md", "spec extraction", "tokens", "style transfer"],
    presetLabelsEn: ["Extract Spec", "Style Transfer", "Color Scale"],
  },
  "design-extract": {
    titleEn: "Website DTCG Design Token Extractor",
    descriptionEn:
      "Deconstruct any target website into actionable DTCG Design Tokens—primitive color ramps, semantic variables, spacing, typography, and radii.",
    specEn: "DTCG Tokens · Reverse Spec",
    keywordsEn: ["DTCG", "Design Tokens", "extract", "CSS variables", "design system"],
    presetLabelsEn: ["Extract Tokens", "Comparison Audit", "Theme Convert"],
  },
  "awesome-design-themes": {
    titleEn: "67 Curated Aesthetic Theme Library",
    descriptionEn:
      "Switchable aesthetic direction library covering minimalist, brutalist, cafe, Bento, editorial, luxury, Nordic, and vintage paper styles.",
    specEn: "67 Styles · Theme Masters",
    keywordsEn: ["67 styles", "aesthetic themes", "Bento", "editorial", "luxury", "themes"],
    presetLabelsEn: ["Artisan Cafe", "Luxury Editorial", "Style Explorer"],
  },
  "dtcg-brand-system": {
    titleEn: "DTCG Brand Engineering & Charter",
    descriptionEn:
      "Design engineering kit covering design charters, 3-tier OKLCH DTCG tokens, WCAG contrast verification, and brand visual packages.",
    specEn: "Design Charter · WCAG Check",
    keywordsEn: ["DTCG", "OKLCH", "WCAG", "design charter", "brand system", "tokens"],
    presetLabelsEn: ["3-Tier Tokens", "Design Charter", "Brand Kit"],
  },
  "hue-brand-system": {
    titleEn: "Hue Brand DNA Inference Engine",
    descriptionEn:
      "Read any brand brief or visual anchor to infer and synthesize a complete, production-ready color, typography, and token design system.",
    specEn: "61KB · Brand DNA Engine",
    keywordsEn: ["Hue", "brand DNA", "design system", "colors & type", "full spec"],
    presetLabelsEn: ["Infer System", "Brand Extension", "Tone Calibration"],
  },
  "swiss-design-skill": {
    titleEn: "Swiss International Typography System",
    descriptionEn:
      "Pure Swiss International graphic design system built on mathematical grids, stark sans-serif scale contrast, and zero-fluff whitespace tension.",
    specEn: "Swiss Grid · International Style",
    keywordsEn: ["Swiss style", "internationalism", "grid", "typography", "poster", "web"],
    presetLabelsEn: ["Exhibition Site", "Brand Home", "Layout Refactor"],
  },
  "design-dna": {
    titleEn: "Design DNA Visual Quantifier",
    descriptionEn:
      "Quantify any reference UI screenshot or URL into structured Design DNA JSON covering palettes, type scales, radii, shadow density, and texture.",
    specEn: "UI Quantify · Design DNA",
    keywordsEn: ["Design DNA", "screenshot extract", "quantify", "JSON", "UI replication"],
    presetLabelsEn: ["Quantify Shot", "Exact Match", "Cross-Brand Port"],
  },
  "open-design-agent-kit": {
    titleEn: "Open Design All-Scenario Kit",
    descriptionEn:
      "All-in-one design system covering campaigns, posters, social cards, portfolios, dashboards, URL spec extraction, and design QA.",
    specEn: "All-Scenario · Poster/Social/Web",
    keywordsEn: ["Open Design", "campaign", "poster", "social", "dashboard", "portfolio"],
    presetLabelsEn: ["Marketing Campaign", "Portfolio Site", "Design QA"],
  },
  "archify-diagrams": {
    titleEn: "Archify Interactive Diagrams",
    descriptionEn:
      "Turn any idea, proposal, or codebase into 10 crisp interactive architecture diagrams or a clear one-page visual explanation.",
    specEn: "10 Diagram Types · Interactive",
    keywordsEn: ["Archify", "architecture", "interactive diagram", "flowchart", "SVG"],
    presetLabelsEn: ["System Architecture", "Business Flow", "One-Page Explainer"],
  },
  "diagram-design": {
    titleEn: "Editorial Magazine Diagrams",
    descriptionEn:
      "Craft NYT- and Economist-grade flowcharts, framework maps, and comparison diagrams—replacing boxy generic charts with editorial clarity.",
    specEn: "35KB · Editorial Diagrams",
    keywordsEn: ["editorial diagram", "flowchart", "SVG", "infographic", "framework"],
    presetLabelsEn: ["Concept Framework", "Flow Comparison", "Business Model"],
  },
  "fireworks-tech-graph": {
    titleEn: "Fireworks 7-Style Tech Diagrams",
    descriptionEn:
      "Generate production SVG+PNG technical diagrams in one prompt across 7 built-in styles including dark terminal, blueprint, glassmorphism, and crisp enterprise.",
    specEn: "7 Styles · SVG+PNG",
    keywordsEn: ["tech diagram", "architecture", "blueprint", "terminal", "glass", "SVG"],
    presetLabelsEn: ["Blueprint Style", "Dark Terminal", "Frosted Glass"],
  },
  "nature-scientific-figure": {
    titleEn: "Nature-Grade Scientific Figures",
    descriptionEn:
      "Publication-grade scientific figure standards adhering strictly to Nature/Science palettes, type sizes, error bars, and multi-panel layouts.",
    specEn: "Nature-Grade · Research Figures",
    keywordsEn: ["Nature", "scientific figure", "paper chart", "academic", "data viz"],
    presetLabelsEn: ["Journal Comparison", "Mechanism Figure", "Compliance Check"],
  },
  "interface-design": {
    titleEn: "Interface Design SaaS Craft",
    descriptionEn:
      "Deep UI craft guide built for complex SaaS products, workbenches, and productivity tools—controlling density, micro-hierarchy, and cross-screen consistency.",
    specEn: "SaaS Workbench · 29KB Craft",
    keywordsEn: ["Interface", "SaaS", "workbench", "UI craft", "admin", "product UI"],
    presetLabelsEn: ["Workbench UI", "Settings Hub", "Data Table"],
  },
  "apple-hig-design": {
    titleEn: "Apple HIG Design Guidelines Audit",
    descriptionEn:
      "Cross-platform Apple Human Interface Guidelines reference and audit skill for navigation hierarchy, touch targets, vibrancy, and native feel.",
    specEn: "Apple HIG · Native Craft",
    keywordsEn: ["Apple HIG", "iOS", "macOS", "native design", "guidelines", "audit"],
    presetLabelsEn: ["macOS App", "iOS Interface", "HIG Audit"],
  },
  "scroll-craft": {
    titleEn: "Scroll Craft Narrative Pages",
    descriptionEn:
      "Immersive scrollytelling engine planning section snapping, parallax depth, camera push-ins, and scroll-linked product storytelling.",
    specEn: "Scrollytelling · Launch Pages",
    keywordsEn: ["scrollytelling", "parallax", "product launch", "scroll narrative"],
    presetLabelsEn: ["Hardware Launch", "Brand Story", "Hero Push-In"],
  },
  "appllama-app-design": {
    titleEn: "Appllama Top-Chart App Patterns",
    descriptionEn:
      "Distills proven retention and conversion UX patterns from top-grossing mobile apps to ship polished native mobile prototypes quickly.",
    specEn: "Mobile App · Proven Patterns",
    keywordsEn: ["app design", "mobile", "retention", "onboarding", "paywall", "iOS"],
    presetLabelsEn: ["Onboarding Flow", "Subscription Paywall", "Habit Tracker"],
  },
  "styleseed-22": {
    titleEn: "StyleSeed 22 Interactive Styles",
    descriptionEn:
      "Open design methodology engine with 22 distinct interactive style prototypes and 101 visual references for instant, cohesive style switching.",
    specEn: "22 Movements · Style Engine",
    keywordsEn: ["StyleSeed", "22 styles", "movements", "visual exploration", "web design"],
    presetLabelsEn: ["Style Explorer", "Editorial Minimal", "Precision Tech"],
  },
  "auteur-film-web": {
    titleEn: "Auteur Cinema-Directed Websites",
    descriptionEn:
      "Creative site workflow that builds a contact sheet storyboard and bespoke visual assets first, then directs the entire website like a film.",
    specEn: "Director Lens · Cinema Web",
    keywordsEn: ["Auteur", "cinema website", "director", "storyboard", "Awwwards"],
    presetLabelsEn: ["Studio Site", "Concept Showcase", "Brand Feature"],
  },
  "inkworks-3d": {
    titleEn: "Inkworks 3D Technical Explainers",
    descriptionEn:
      "Turn any mechanical or system principle into an interactive draggable 3D explainer rendered with precision technical drafting aesthetics.",
    specEn: "3D Drafting · Interactive",
    keywordsEn: ["Inkworks", "3D diagram", "technical drawing", "Three.js", "explainer"],
    presetLabelsEn: ["Mechanical System", "Hardware Cutaway", "Physics Demo"],
  },
  "hyperframes-video": {
    titleEn: "HyperFrames AI Video Editing System",
    descriptionEn:
      "Open-source HeyGen video skill suite uniting motion laws, launch trailers, dynamic captions, and style sampling in one workflow.",
    specEn: "HeyGen · Video Pipeline",
    keywordsEn: ["HyperFrames", "HeyGen", "video editing", "launch video", "captions", "motion"],
    presetLabelsEn: ["Release Trailer", "Motion Rules", "Dynamic Captions"],
  },
  "gsap-official-motion": {
    titleEn: "GSAP Official Motion Guidelines",
    descriptionEn:
      "Official GreenSock skill for mastering Timeline, ScrollTrigger, Flip, and SplitText—eliminating stiff, amateur web animations.",
    specEn: "GSAP Official · Pro Motion",
    keywordsEn: ["GSAP", "GreenSock", "ScrollTrigger", "SplitText", "web animation"],
    presetLabelsEn: ["Text Reveal", "Scroll Sync", "Layout Flip"],
  },
  "video-shotcraft": {
    titleEn: "Shotcraft 124-Shot Promo Engine",
    descriptionEn:
      "Remotion cinema-grade promo engine with 124 reusable shot recipe cards—replacing slide-deck videos with real director pacing.",
    specEn: "124 Shot Cards · Remotion",
    keywordsEn: ["Shotcraft", "Remotion", "promo video", "shot recipes", "product film"],
    presetLabelsEn: ["Launch Trailer", "Feature Close-Up", "Brand Outro"],
  },
  "reanimate-clone": {
    titleEn: "Reanimate Frame-by-Frame Cloner",
    descriptionEn:
      "Analyze any reference animation or clip frame by frame—extracting motion trajectories and easing curves—then verify the code replica.",
    specEn: "Frame Analysis · Motion Clone",
    keywordsEn: ["Reanimate", "motion clone", "frame analysis", "easing", "reference"],
    presetLabelsEn: ["Clone Interaction", "Clone Title Sequence", "Timing Sync"],
  },
  "papercraft-3d": {
    titleEn: "Papercraft 3D Pop-Up Worlds",
    descriptionEn:
      "Build tactile origami and pop-up book 3D scenes and animations directly in the browser using Three.js.",
    specEn: "Three.js · 3D Papercraft",
    keywordsEn: ["Papercraft", "origami", "pop-up book", "Three.js", "3D scene", "tactile"],
    presetLabelsEn: ["Origami Scene", "Pop-Up Card", "Brand Diorama"],
  },
  "huashu-motion": {
    titleEn: "Huashu Commercial Launch Videos",
    descriptionEn:
      "Generate commercial-grade product launch videos with HTML + GSAP, featuring beat-synced pacing, synthesized audio, and visual fine-tuning.",
    specEn: "HTML+GSAP · Launch Film",
    keywordsEn: ["huashu motion", "launch video", "GSAP", "beat sync", "commercial"],
    presetLabelsEn: ["Product Launch", "Feature Highlights", "Metrics Recap"],
  },
  "bang-motion": {
    titleEn: "Bang Motion Kinetic Type Engine",
    descriptionEn:
      "Browser motion graphics engine specialized in high-impact title openers, brand transitions, kinetic typography, and rhythmic pacing.",
    specEn: "Kinetic Type · Browser MG",
    keywordsEn: ["Kinetic Typography", "title opener", "motion graphics", "transitions"],
    presetLabelsEn: ["Kinetic Type", "Video Opener", "Fast Promo"],
  },
  "pixel2motion-logo": {
    titleEn: "Pixel2Motion Animated Logos",
    descriptionEn:
      "Deconstruct any static logo into clean vector paths and animate it into fluid SVG logos, interactive HTML showcases, and GIFs.",
    specEn: "Animated Logo · SVG Motion",
    keywordsEn: ["animated logo", "SVG animation", "brand bumper", "Pixel2Motion", "path draw"],
    presetLabelsEn: ["Stroke Reveal", "Loader Loop", "Morphing Mark"],
  },
  "text-to-lottie": {
    titleEn: "Text-to-Lottie Vector Micro-Motion",
    descriptionEn:
      "Generate lightweight, production-ready Lottie JSON vector animations from natural language for app and web icon micro-interactions.",
    specEn: "Lottie JSON · Vector Motion",
    keywordsEn: ["Lottie", "vector animation", "micro-interaction", "icon motion", "JSON"],
    presetLabelsEn: ["Success Check", "Spinner Icon", "Empty State"],
  },
  "shader-skills": {
    titleEn: "GLSL Procedural Shader Effects",
    descriptionEn:
      "21 modules and 197 procedural GLSL functions for fluid gradients, noise blooms, glass refraction, and interactive 3D shader backgrounds.",
    specEn: "GLSL · WebGL Shaders",
    keywordsEn: ["Shader", "GLSL", "WebGL", "fluid gradient", "lighting", "Three.js"],
    presetLabelsEn: ["Mist Fluid", "Liquid Glass", "Noise Grain"],
  },
  "oil-showcase": {
    titleEn: "Oil Showcase Product Launch Visuals",
    descriptionEn:
      "Transform plain app or web screenshots into launch-ready showcase graphics with callout zoom loupes, leader lines, and studio lighting.",
    specEn: "Product Showcase · Callouts",
    keywordsEn: ["screenshot", "mockup", "launch graphic", "callouts", "Oil", "showcase"],
    presetLabelsEn: ["Feature Zoom", "Before & After", "Multi-Screen Grid"],
  },
  "variate-design": {
    titleEn: "Variate 4-Way Component Explorer",
    descriptionEn:
      "Generate four genuinely distinct aesthetic variations of the same page or component side by side for rapid visual decision-making.",
    specEn: "4 Variants · Side-by-Side",
    keywordsEn: ["Variate", "variants", "component pitch", "iteration", "UI exploration"],
    presetLabelsEn: ["4 Hero Directions", "Card Polish", "Nav Refactor"],
  },
  "suzhe-ui": {
    titleEn: "Suzhe UI Dual-Tone Minimal Web",
    descriptionEn:
      "Restrained page skeleton paired with one signature full-viewport anchor—switching cleanly between crisp commercial precision and warm editorial calm.",
    specEn: "Dual-Tone · Minimal Skeleton",
    keywordsEn: ["Suzhe UI", "minimal web", "dual-tone", "visual anchor", "restraint"],
    presetLabelsEn: ["Precision Mode", "Editorial Mode", "Simplify Page"],
  },
  "scrolltide-components": {
    titleEn: "Scrolltide Tactile Physics Components",
    descriptionEn:
      "Craft micro-interactive UI components with spring physics, pointer tracking, and subtle specular feedback on every hover, click, and drag.",
    specEn: "Spring Physics · Tactile UI",
    keywordsEn: ["spring physics", "micro-interaction", "pointer tracking", "components", "tactile"],
    presetLabelsEn: ["Tactile Card", "Spring Toggle", "Magnetic Button"],
  },
  "xiaopu-web-design": {
    titleEn: "Spec-First Modern Luxury Web",
    descriptionEn:
      "Full spec-first web design workflow with 44 real benchmarks: lock atmosphere, visual tokens, and motion tier before building cohesive modern sites.",
    specEn: "Spec-First · Modern Luxury",
    keywordsEn: ["modern web", "refined glow", "design spec", "consistency", "landing"],
    presetLabelsEn: ["Consumer App Site", "Brand Refresh", "Multi-Page Sync"],
  },
  "claude-design-official": {
    titleEn: "Claude Design Multimodal System",
    descriptionEn:
      "Recreates Claude Design's signature multimodal aesthetic—blending poster-grade typography, interactive prototypes, and visual storytelling in one HTML artifact.",
    specEn: "Multimodal HTML · Design Ethos",
    keywordsEn: ["Claude Design", "HTML artifact", "prototype", "poster", "multimodal"],
    presetLabelsEn: ["Interactive Essay", "Product Prototype", "Visual Brief"],
  },
  "anthropic-frontend-design": {
    titleEn: "Anthropic Anti-Slop Frontend Design",
    descriptionEn:
      "Classic Anthropic frontend craft skill eliminating generic purple gradients and cookie-cutter cards by committing to bold aesthetic direction first.",
    specEn: "Anthropic Official · Anti-Slop",
    keywordsEn: ["Anthropic", "Frontend Design", "anti-slop", "bold typography", "web UI"],
    presetLabelsEn: ["Art Gallery", "Indie Tool", "Visual Breakthrough"],
  },
  "anthropic-theme-factory": {
    titleEn: "Anthropic Visual Theme Factory",
    descriptionEn:
      "Official Anthropic theme toolkit with calibrated color and font presets to re-skin webpages, decks, and documents consistently in one step.",
    specEn: "Anthropic Official · Theme Kit",
    keywordsEn: ["Theme Factory", "theming", "color palette", "font pairing", "Anthropic"],
    presetLabelsEn: ["Full-Site Reskin", "Custom Theme", "Theme Preview"],
  },
  "ian-handdrawn-ppt": {
    titleEn: "Xiaohei Hand-Drawn Tech Decks",
    descriptionEn:
      "Pure white-background minimalist sketch style for technical presentations (21:9 cover + 16:9 slides) explaining hard engineering with clear doodles.",
    specEn: "Sketch PPT · Crisp White",
    keywordsEn: ["sketch PPT", "xiaohei", "tech talk", "white canvas", "diagrams", "slides"],
    presetLabelsEn: ["Tech Talk Deck", "Framework Slides", "Single Diagram Slide"],
  },
  "mckinsey-ppt-design": {
    titleEn: "McKinsey-Style Strategy Decks",
    descriptionEn:
      "Executive-grade flat business deck system featuring 70 consulting slide patterns and strict anti-clutter guardrails for strategic decisions.",
    specEn: "70 Layouts · Strategy Deck",
    keywordsEn: ["McKinsey", "consulting PPT", "executive deck", "strategy", "briefing"],
    presetLabelsEn: ["Strategy Review", "Industry Audit", "Decision Memo"],
  },
  "slidespeak-editorial-deck": {
    titleEn: "SlideSpeak Bespoke Deck Engine",
    descriptionEn:
      "No cookie-cutter templates: derives a bespoke visual language from your topic and audience, rendering crisp 1920×1080 editorial slides and data views.",
    specEn: "1920×1080 · Bespoke Deck",
    keywordsEn: ["SlideSpeak", "pitch deck", "editorial", "data slides", "custom aesthetic"],
    presetLabelsEn: ["Investor Pitch", "Annual Recap", "Data Narrative"],
  },
  "frontend-post-xhs": {
    titleEn: "12-Style Pixel-Locked Social Cards",
    descriptionEn:
      "Precision multi-card social layout engine with 12 curated presets (Cream Latte, Morandi, Campus Journal, Dark Tech, Vintage Zine) and auto-pagination.",
    specEn: "12 Styles · Social Cards",
    keywordsEn: ["social cards", "Cream Latte", "Morandi", "journal style", "editorial cards"],
    presetLabelsEn: ["Cream Latte", "Journal Checklist", "Vintage Magazine"],
  },
  "luobo-article-visual": {
    titleEn: "Luobo Cinematic Article Visuals",
    descriptionEn:
      "Refined editorial visual director backed by 40 curated references covering cinematic article covers, X banners, inline art, and multi-slide tutorials.",
    specEn: "35KB · Cinematic Article Art",
    keywordsEn: ["article visuals", "cinematic cover", "X banner", "editorial art"],
    presetLabelsEn: ["Cinematic Cover", "Full Article Suite", "Tutorial Carousel"],
  },
  "sprite-stacking-3d": {
    titleEn: "Sprite Stacking Pseudo-3D Pixels",
    descriptionEn:
      "Slice 4-view pixel art into stacked layers to build smooth 360°-rotatable pseudo-3D pixel miniatures right inside a webpage.",
    specEn: "Pseudo-3D Pixel · 360° Spin",
    keywordsEn: ["pixel 3D", "Sprite Stacking", "miniature", "pixel art", "voxel", "retro"],
    presetLabelsEn: ["Pixel Car", "Mini Building", "Pixel Prop"],
  },
  "animated-shorts-3d": {
    titleEn: "2D Characters in 3D Worlds",
    descriptionEn:
      "Combine Three.js 3D environments with expressive 2D hand-drawn paper cutout characters to direct distinctive storybook animated shorts.",
    specEn: "2D×3D · Story Shorts",
    keywordsEn: ["2D in 3D", "storybook", "animated short", "Three.js", "Remotion"],
    presetLabelsEn: ["Fantasy Voyage", "Urban Fable", "Visual Explainer"],
  },
  "still-to-motion-director": {
    titleEn: "Still-to-Motion Cinema Director",
    descriptionEn:
      "Image-to-video prompt specialist that reads composition, depth, and physics from a still frame before writing restrained, distortion-free camera motion.",
    specEn: "Img2Vid · Restrained Motion",
    keywordsEn: ["image-to-video", "camera motion", "cinematic", "still to motion", "stability"],
    presetLabelsEn: ["Product Push-In", "Subtle Portrait", "Architectural Light"],
  },
  "earshot-sound-design": {
    titleEn: "Earshot Procedural UI Sound Design",
    descriptionEn:
      "Synthesize 200+ crisp clicks, swooshes, collisions, and tactile UI feedback sounds purely in Web Audio code—no external audio asset library needed.",
    specEn: "200+ Sounds · Code Synth",
    keywordsEn: ["sound design", "Earshot", "Web Audio", "UI sounds", "transitions", "sfx"],
    presetLabelsEn: ["UI Sound Pack", "Motion Foley", "Tactile Tuning"],
  },
};

function isEnglishUiLocale(): boolean {
  return Boolean(i18n.locale && !i18n.locale.startsWith("zh"));
}

function withLocalizedSkillMeta(skill: LoomCuratedSkill): LoomCuratedSkill {
  const en = OFFICIAL_SKILL_EN_META[skill.slug];
  const categoryLabelEn = CATEGORY_LABEL_EN[skill.category] ?? skill.categoryLabel;
  const compatLabelEn = skill.compatLabel.replace(/^适配\s*/, "Fits ");
  const titleZh = skill.title;
  const descriptionZh = skill.description;
  const categoryLabelZh = skill.categoryLabel;
  const specZh = skill.spec;
  const compatLabelZh = skill.compatLabel;
  const keywordsZh = skill.keywords;

  const localizedPresets: readonly LoomCuratedSkillPreset[] = skill.samplePrompts.map(
    (preset, index) => {
      const labelZh = preset.label;
      const labelEn = en?.presetLabelsEn[index];
      if (!labelEn) return preset;
      return {
        get label() {
          return isEnglishUiLocale() ? labelEn : labelZh;
        },
        labelEn,
        prompt: preset.prompt,
      };
    },
  );

  return {
    ...skill,
    get title() {
      return isEnglishUiLocale() && en ? en.titleEn : titleZh;
    },
    ...(en ? { titleEn: en.titleEn } : {}),
    get description() {
      return isEnglishUiLocale() && en ? en.descriptionEn : descriptionZh;
    },
    ...(en ? { descriptionEn: en.descriptionEn } : {}),
    get categoryLabel() {
      return isEnglishUiLocale() ? categoryLabelEn : categoryLabelZh;
    },
    categoryLabelEn,
    get spec() {
      return isEnglishUiLocale() && en ? en.specEn : specZh;
    },
    ...(en ? { specEn: en.specEn } : {}),
    get compatLabel() {
      return isEnglishUiLocale() ? compatLabelEn : compatLabelZh;
    },
    compatLabelEn,
    get keywords() {
      return isEnglishUiLocale() && en ? en.keywordsEn : keywordsZh;
    },
    ...(en ? { keywordsEn: en.keywordsEn } : {}),
    samplePrompts: localizedPresets,
  };
}

export const LOOM_OFFICIAL_VISUAL_SKILLS: readonly LoomCuratedSkill[] =
  RAW_OFFICIAL_VISUAL_SKILLS.map(withLocalizedSkillMeta);
