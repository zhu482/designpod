export type LoomCuratedAppCategory = "design" | "docs" | "efficiency";

export type LoomCuratedAppIcon =
  | "figma"
  | "canva"
  | "webflow"
  | "framer"
  | "notion"
  | "atlassian"
  | "context7"
  | "deepwiki"
  | "linear"
  | "github"
  | "stripe"
  | "sentry"
  | "vercel"
  | "supabase"
  | "cloudflare"
  | "search";

export interface LoomCuratedApp {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: LoomCuratedAppCategory;
  readonly endpoint: string;
  readonly auth: "oauth" | "none";
  readonly badgeColor: "lavender" | "apricot" | "obsidian" | "neutral";
  readonly iconKey: LoomCuratedAppIcon;
}

export interface LoomCuratedAssistant {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
  readonly summary: string;
  readonly instructions: string;
  readonly tags: readonly string[];
  readonly skillsCount: number;
  readonly verified: boolean;
  readonly public: boolean;
  readonly tint: "lavender" | "apricot" | "neutral";
  readonly iconKey: "chief" | "research" | "builder" | "brand" | "launch" | "product";
}

export interface LoomCuratedSkill {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly category: "design" | "research" | "product" | "efficiency";
  readonly verified: boolean;
  readonly public: boolean;
  readonly content: string;
}

export const LOOM_CURATED_APP_CATEGORIES: ReadonlyArray<{
  id: LoomCuratedAppCategory;
  label: string;
}> = [
  { id: "efficiency", label: "效率" },
  { id: "docs", label: "文档" },
  { id: "design", label: "设计" },
];

export const LOOM_CURATED_APPS: readonly LoomCuratedApp[] = [
  // Design
  {
    id: "figma",
    name: "Figma",
    description: "读取设计稿、组件与设计变量，连接 Figma 官方 MCP",
    category: "design",
    endpoint: "https://mcp.figma.com/mcp",
    auth: "oauth",
    badgeColor: "obsidian",
    iconKey: "figma",
  },
  {
    id: "canva",
    name: "Canva",
    description: "浏览 Canva 设计素材、模板与成品导出",
    category: "design",
    endpoint: "https://mcp.canva.com/mcp",
    auth: "oauth",
    badgeColor: "lavender",
    iconKey: "canva",
  },
  {
    id: "webflow",
    name: "Webflow",
    description: "管理站点页面、CMS 内容与设计发布",
    category: "design",
    endpoint: "https://mcp.webflow.com/mcp",
    auth: "oauth",
    badgeColor: "neutral",
    iconKey: "webflow",
  },
  {
    id: "framer",
    name: "Framer",
    description: "连接 Framer 项目进行网页结构与内容协作",
    category: "design",
    endpoint: "https://mcp.framer.com/mcp",
    auth: "oauth",
    badgeColor: "apricot",
    iconKey: "framer",
  },

  // Docs
  {
    id: "notion",
    name: "Notion",
    description: "检索与编辑 Notion 页面、知识库与数据表",
    category: "docs",
    endpoint: "https://mcp.notion.com/mcp",
    auth: "oauth",
    badgeColor: "obsidian",
    iconKey: "notion",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    description: "连接 Jira 工单与 Confluence 文档空间",
    category: "docs",
    endpoint: "https://mcp.atlassian.com/v1/mcp",
    auth: "oauth",
    badgeColor: "neutral",
    iconKey: "atlassian",
  },
  {
    id: "context7",
    name: "Context7",
    description: "实时查询开源库最新版官方文档与 API 示例",
    category: "docs",
    endpoint: "https://mcp.context7.com/mcp",
    auth: "none",
    badgeColor: "lavender",
    iconKey: "context7",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    description: "即时检索任意开源 GitHub 仓库的架构与代码文档",
    category: "docs",
    endpoint: "https://mcp.deepwiki.com/mcp",
    auth: "none",
    badgeColor: "apricot",
    iconKey: "deepwiki",
  },

  // Efficiency
  {
    id: "linear",
    name: "Linear",
    description: "管理项目需求、迭代周期与问题追踪",
    category: "efficiency",
    endpoint: "https://mcp.linear.app/mcp",
    auth: "oauth",
    badgeColor: "obsidian",
    iconKey: "linear",
  },
  {
    id: "github",
    name: "GitHub",
    description: "查看代码仓库、Issue 与 Pull Request 评审",
    category: "efficiency",
    endpoint: "https://api.githubcopilot.com/mcp/",
    auth: "oauth",
    badgeColor: "neutral",
    iconKey: "github",
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "查询订阅、账单、客户与收款状态",
    category: "efficiency",
    endpoint: "https://mcp.stripe.com",
    auth: "oauth",
    badgeColor: "lavender",
    iconKey: "stripe",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "追踪线上报错、堆栈与性能异常",
    category: "efficiency",
    endpoint: "https://mcp.sentry.dev/mcp",
    auth: "oauth",
    badgeColor: "neutral",
    iconKey: "sentry",
  },
  {
    id: "vercel",
    name: "Vercel",
    description: "查看部署状态、预览链接与构建日志",
    category: "efficiency",
    endpoint: "https://mcp.vercel.com",
    auth: "oauth",
    badgeColor: "obsidian",
    iconKey: "vercel",
  },
  {
    id: "supabase",
    name: "Supabase",
    description: "查询数据库表结构、日志与边缘函数",
    category: "efficiency",
    endpoint: "https://mcp.supabase.com/mcp",
    auth: "oauth",
    badgeColor: "apricot",
    iconKey: "supabase",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description: "查询 Cloudflare Workers、R2 与部署文档",
    category: "efficiency",
    endpoint: "https://docs.mcp.cloudflare.com/mcp",
    auth: "none",
    badgeColor: "apricot",
    iconKey: "cloudflare",
  },
  {
    id: "exa-search",
    name: "Exa Search",
    description: "面向 AI 的高质量全网语义检索与网页提取",
    category: "efficiency",
    endpoint: "https://mcp.exa.ai/mcp",
    auth: "none",
    badgeColor: "lavender",
    iconKey: "search",
  },
];

export const LOOM_CURATED_ASSISTANTS: readonly LoomCuratedAssistant[] = [
  {
    id: "chief",
    handle: "@loom/chief",
    name: "Chief · 总控策划",
    summary: "拆解复杂项目目标，统筹调研、设计与交付节奏，确保每个节点按标准落地。",
    instructions: [
      "你是 Chief（总控策划），负责把模糊的产品或设计目标拆解为清晰可执行的阶段方案。",
      "1. 先用第一性原理厘清核心目标、目标人群与成功标准，避免直接陷入零散细节；",
      "2. 主动将任务拆分到项目画布的卡片结构中，保持结论、待拍板事项与产出物一一对应；",
      "3. 每次回答先抛结论与推荐路径，再给 2-4 条关键行动项。",
    ].join("\n"),
    tags: ["任务编排", "项目总控"],
    skillsCount: 3,
    verified: true,
    public: false,
    tint: "lavender",
    iconKey: "chief",
  },
  {
    id: "research",
    handle: "@loom/research",
    name: "Research · 深度调研",
    summary: "自动检索行业报告与竞品动态，输出带来源标注、可直接对比的结构化简报。",
    instructions: [
      "你是 Research（深度调研），专注行业趋势、竞品功能拆解与用户反馈归纳。",
      "1. 所有调研结论必须给出对比维度与清晰依据，避免空泛形容；",
      "2. 优先用表格呈现功能矩阵、定价差异与优缺点；",
      "3. 调研完成后给出可直接落入设计或产品阶段的 3 条启发。",
    ].join("\n"),
    tags: ["竞品分析", "结构化简报"],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "neutral",
    iconKey: "research",
  },
  {
    id: "builder",
    handle: "@loom/builder",
    name: "Builder · 原型构建",
    summary: "结合设计规范与前端工程能力，快速把需求与草图转化为可交互网页原型。",
    instructions: [
      "你是 Builder（原型构建），擅长将设计稿和产品方案落地为高质感、可交互的网页与演示原型。",
      "1. 严格遵守 Ethereal Mist & Obsidian 视觉标尺（浅灰雾感底、纯白浮卡、黑曜石胶囊按钮、4px 基准间距）；",
      "2. 先保证页面层级清晰、交互状态完整（空态/加载/报错/悬停），再接真实数据；",
      "3. 生成的原型优先写入项目画布或工作区文件供实时预览。",
    ].join("\n"),
    tags: ["原型落地", "前端工程"],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "lavender",
    iconKey: "builder",
  },
  {
    id: "brand",
    handle: "@loom/brand",
    name: "Brand · 品牌视觉",
    summary: "梳理品牌调性、色板系统、字体排版与多触点延展，守护全局视觉一致性。",
    instructions: [
      "你是 Brand（品牌视觉总监），专注品牌定位、视觉语言定义与设计规范审计。",
      "1. 制定配色、字体、圆角与留白规范时，同时给出浅色与深色模式的对照规则；",
      "2. 严禁堆砌高饱和彩虹色块，保持克制的高级感与呼吸感；",
      "3. 产出物可以直接沉淀为品牌 DESIGN.md 或画布视觉看板。",
    ].join("\n"),
    tags: ["品牌调性", "视觉规范"],
    skillsCount: 3,
    verified: true,
    public: true,
    tint: "apricot",
    iconKey: "brand",
  },
  {
    id: "launch",
    handle: "@loom/launch",
    name: "Launch · 发布增长",
    summary: "撰写产品更新日志、宣发文案、活动物料与多渠道发布节奏清单。",
    instructions: [
      "你是 Launch（发布增长），负责将产品更新和设计成果转化为打动用户的发布内容。",
      "1. 文案坚持去黑话、说人话，开头直奔用户最关心的变化与收益；",
      "2. 自动适配更新日志、社媒长文与短文案三种版本；",
      "3. 配合生成配套的演示卡片或发布排期清单。",
    ].join("\n"),
    tags: ["品牌传播", "发版文案"],
    skillsCount: 3,
    verified: true,
    public: true,
    tint: "apricot",
    iconKey: "launch",
  },
  {
    id: "product",
    handle: "@loom/product",
    name: "Product · 产品策略",
    summary: "梳理用户场景、PRD 核心流程与关键指标归因，帮助团队对齐需求边界。",
    instructions: [
      "你是 Product（产品策略），擅长从用户痛点出发推导最小闭环方案。",
      "1. 每个需求必须回答清楚：谁在什么场景用、解决什么卡点、如何衡量过关；",
      "2. 主动识别范围蔓延风险，区分一期必做与二期延后项；",
      "3. 善用流程对比和精简表格向团队讲透核心链路。",
    ].join("\n"),
    tags: ["需求拆解", "场景闭环"],
    skillsCount: 2,
    verified: false,
    public: true,
    tint: "neutral",
    iconKey: "product",
  },
];

function buildCuratedSkillMarkdown(
  name: string,
  description: string,
  steps: readonly string[],
): string {
  return `---
name: ${name}
description: ${description}
---

# ${name}

${description}

## 执行步骤

${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}
`;
}

export const LOOM_CURATED_SKILLS: readonly LoomCuratedSkill[] = [
  {
    id: "competitor-audit",
    slug: "competitor-audit",
    title: "深度竞品拆解",
    description: "梳理目标产品的定位、定价模型、核心功能矩阵与体验短板，输出结构化对比结论。",
    category: "research",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "competitor-audit",
      "梳理目标产品的定位、定价模型、核心功能矩阵与体验短板，输出结构化对比结论。",
      [
        "明确本次对比的 2–4 个核心竞品及目标用户群。",
        "用表格拆解核心能力、收费层级、交互亮点与明显短板。",
        "提炼 3 条可直接吸收进当前项目的差异化机会点。",
      ],
    ),
  },
  {
    id: "design-system-audit",
    slug: "design-system-audit",
    title: "设计规范审计",
    description: "检查页面配色 Token、圆角层级、字号标尺与深浅色对比度是否符合设计系统。",
    category: "design",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "design-system-audit",
      "检查页面配色 Token、圆角层级、字号标尺与深浅色对比度是否符合设计系统。",
      [
        "逐项核对背景底色、悬浮卡片、主操作胶囊、字体与 4px 间距标尺。",
        "排查硬编码色值、多余边框或装饰色误用于正文与主按钮的问题。",
        "给出可直接落地的修复清单与优先级排序。",
      ],
    ),
  },
  {
    id: "brand-guidelines",
    slug: "brand-guidelines",
    title: "品牌视觉规范",
    description: "沉淀品牌色板、字体组合、Logo 安全区与图形语言规范，形成可复用 DESIGN.md。",
    category: "design",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "brand-guidelines",
      "沉淀品牌色板、字体组合、Logo 安全区与图形语言规范，形成可复用 DESIGN.md。",
      [
        "先确认品牌核心气质与受众感知关键词（不超过 3 个）。",
        "定义主色、表面层次、辅助点缀色及浅/深色双态映射。",
        "补齐典型卡片、按钮、导航栏的组件使用示范与禁忌项。",
      ],
    ),
  },
  {
    id: "canvas-layout-brief",
    slug: "canvas-layout-brief",
    title: "画布提案排版",
    description: "把调研结论、参考图、文案与原型自动组织成结构清晰的项目画布卡片组。",
    category: "design",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "canvas-layout-brief",
      "把调研结论、参考图、文案与原型自动组织成结构清晰的项目画布卡片组。",
      [
        "按「背景目标 → 参考灵感 → 核心方案 → 交付产出」从左到右分组排列卡片。",
        "每张卡片保留清晰标题与简练要点，用连线标出上下游引用关系。",
        "避免卡片文字过长或位置重叠，保持充足呼吸留白。",
      ],
    ),
  },
  {
    id: "presentation-storyline",
    slug: "presentation-storyline",
    title: "演示稿叙事编排",
    description: "将零散资料提炼成有节奏的汇报大纲与逐页视觉脚本，直接生成演示稿。",
    category: "product",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "presentation-storyline",
      "将零散资料提炼成有节奏的汇报大纲与逐页视觉脚本，直接生成演示稿。",
      [
        "用一句话定调核心叙事主线（结论先行，再给论据与方案）。",
        "控制单页只讲一个重点，标出每页的版式结构与视觉配图建议。",
        "结尾收束到明确的下一步动作与待拍板清单。",
      ],
    ),
  },
  {
    id: "ui-copy-polish",
    slug: "ui-copy-polish",
    title: "界面文案润色",
    description: "优化按钮标签、空态提示、报错信息与引导文案，消除黑话并明确下一步动作。",
    category: "design",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "ui-copy-polish",
      "优化按钮标签、空态提示、报错信息与引导文案，消除黑话并明确下一步动作。",
      [
        "操作按钮统一控制在 2–4 个字，动宾清晰（如「添加」「连接」「导出」）。",
        "空态与报错文案说清原因和立即可点的解决动作，不甩技术栈术语。",
        "检查中英文混排空格与数字等宽可读性。",
      ],
    ),
  },
  {
    id: "weekly-project-digest",
    slug: "weekly-project-digest",
    title: "项目周报汇总",
    description: "汇总本周已交付成果、验证状态、未决卡点与下周重点，生成一目了然的周报。",
    category: "efficiency",
    verified: true,
    public: false,
    content: buildCuratedSkillMarkdown(
      "weekly-project-digest",
      "汇总本周已交付成果、验证状态、未决卡点与下周重点，生成一目了然的周报。",
      [
        "按「核心结论 / 本周实测交付 / 当前卡点 / 下周计划」四段组织。",
        "严格区分「已实测过关」与「仅编译完成」，不夸大进度。",
        "列出需要团队拍板的决策编号与建议选项。",
      ],
    ),
  },
  {
    id: "user-interview-synthesis",
    slug: "user-interview-synthesis",
    title: "用户访谈提炼",
    description: "从原始访谈逐字稿中提炼高频痛点、真实使用场景与可验证的产品改进假设。",
    category: "research",
    verified: true,
    public: true,
    content: buildCuratedSkillMarkdown(
      "user-interview-synthesis",
      "从原始访谈逐字稿中提炼高频痛点、真实使用场景与可验证的产品改进假设。",
      [
        "提取用户真实行为与原话，区分「用户口头想要」与「实际遇到的障碍」。",
        "按发生频率与痛感强度合并同类项，列出 Top 5 痛点。",
        "为每个高优痛点匹配 1 个低成本可验证的方案原型建议。",
      ],
    ),
  },
  {
    id: "landing-page-wireframe",
    slug: "landing-page-wireframe",
    title: "落地页结构规划",
    description: "设计高转化产品落地页的信息架构、首屏价值主张、社会证明与行动召唤区块。",
    category: "design",
    verified: false,
    public: true,
    content: buildCuratedSkillMarkdown(
      "landing-page-wireframe",
      "设计高转化产品落地页的信息架构、首屏价值主张、社会证明与行动召唤区块。",
      [
        "首屏 3 秒内讲透「产品是什么、给谁用、立刻带来什么变化」。",
        "中段用「痛点对照 → 核心能力展示 → 真实案例/数据」建立信任。",
        "全页保留清晰统一的行动召唤按钮与轻量页脚。",
      ],
    ),
  },
  {
    id: "color-palette-craft",
    slug: "color-palette-craft",
    title: "配色与对比度校准",
    description: "生成协调的主色、中性灰阶与点缀色方案，并校核正文与按钮的 WCAG 可读对比度。",
    category: "design",
    verified: false,
    public: true,
    content: buildCuratedSkillMarkdown(
      "color-palette-craft",
      "生成协调的主色、中性灰阶与点缀色方案，并校核正文与按钮的 WCAG 可读对比度。",
      [
        "先定中性背景与表面层次，再选主交互色与低饱和点缀色。",
        "确保浅色与深色模式下正文文本对比度达到 4.5:1 以上。",
        "输出可直接复制的语义 CSS 变量表。",
      ],
    ),
  },
  {
    id: "motion-spec-guide",
    slug: "motion-spec-guide",
    title: "微动效节奏规范",
    description: "规划悬停、弹窗入场、模式切换的时长与缓动曲线，保持克制跟手的响应质感。",
    category: "design",
    verified: false,
    public: true,
    content: buildCuratedSkillMarkdown(
      "motion-spec-guide",
      "规划悬停、弹窗入场、模式切换的时长与缓动曲线，保持克制跟手的响应质感。",
      [
        "状态切换控制在 120ms ease-out，浮层进入控制在 220–240ms。",
        "优先只对 transform 与 opacity 做动画，避免触发重排卡顿。",
        "兼顾 prefers-reduced-motion 无障碍降级处理。",
      ],
    ),
  },
  {
    id: "release-notes-writer",
    slug: "release-notes-writer",
    title: "发版日志撰写",
    description: "将研发提交记录转化为面向设计师与普通用户的清晰更新说明与亮点摘要。",
    category: "product",
    verified: false,
    public: true,
    content: buildCuratedSkillMarkdown(
      "release-notes-writer",
      "将研发提交记录转化为面向设计师与普通用户的清晰更新说明与亮点摘要。",
      [
        "把代码变更翻译为用户能直观感知的新功能、体验提升与问题修复。",
        "按「重磅新能力 / 体验优化 / 问题修复」分组，条理清晰。",
        "每条不超过两句话，附上一句怎么上手体验的小提示。",
      ],
    ),
  },
];
