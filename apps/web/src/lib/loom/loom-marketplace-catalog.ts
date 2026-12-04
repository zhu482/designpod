import { LOOM_OFFICIAL_VISUAL_SKILLS } from "./loom-official-visual-skills";

export type LoomCuratedAppCategory = "design" | "docs" | "efficiency";

export interface LoomCuratedApp {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: LoomCuratedAppCategory;
  readonly categoryLabel: string;
  readonly endpoint: string;
  readonly homepage: string;
  readonly logo: string;
  readonly auth: "oauth" | "none";
}

export type LoomCuratedAssistantRole = "planning" | "brand" | "ux" | "motion" | "research";

export interface LoomCuratedAssistant {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
  readonly summary: string;
  readonly instructions: string;
  readonly role: LoomCuratedAssistantRole;
  readonly tags: readonly string[];
  readonly skillsCount: number;
  readonly verified: boolean;
  readonly public: boolean;
  readonly tint: "lavender" | "apricot" | "neutral";
  readonly iconKey: "chief" | "research" | "builder" | "brand" | "launch" | "product";
}

export type LoomCuratedSkillCategory =
  | "slides"
  | "image"
  | "web"
  | "video"
  | "brand"
  | "research";

export interface LoomCuratedSkillPreset {
  readonly label: string;
  readonly prompt: string;
}

export interface LoomCuratedSkill {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly category: LoomCuratedSkillCategory;
  readonly categoryLabel: string;
  readonly spec: string;
  readonly compatLabel: string;
  readonly previewImage?: string;
  readonly previewGallery?: readonly string[];
  readonly previewKind?: "image" | "motion-curve" | "placeholder";
  readonly sourceRepo?: string;
  readonly license?: string;
  readonly contentUrl?: string;
  readonly keywords: readonly string[];
  readonly samplePrompts: readonly LoomCuratedSkillPreset[];
  readonly verified: boolean;
  readonly public: boolean;
  readonly content: string;
}

export const LOOM_CURATED_SKILL_CATEGORIES: ReadonlyArray<{
  readonly id: LoomCuratedSkillCategory;
  readonly label: string;
}> = [
  { id: "image", label: "图像生成" },
  { id: "web", label: "网页与原型" },
  { id: "video", label: "分镜与动效" },
  { id: "brand", label: "品牌与规范" },
  { id: "slides", label: "演示文稿" },
];

export const LOOM_CURATED_APP_CATEGORIES: ReadonlyArray<{
  id: LoomCuratedAppCategory;
  label: string;
}> = [
  { id: "design", label: "设计工具" },
  { id: "docs", label: "知识与文档" },
  { id: "efficiency", label: "协作与研发" },
];

export const LOOM_CURATED_APPS: readonly LoomCuratedApp[] = [
  // Design
  {
    id: "figma",
    name: "Figma",
    description: "读取画板图层、设计 Token 与组件变量，直连 Figma 官方 MCP 服务。",
    category: "design",
    categoryLabel: "设计工具",
    endpoint: "https://mcp.figma.com/mcp",
    homepage: "https://figma.com",
    logo: "/loom/apps/figma.png",
    auth: "oauth",
  },
  {
    id: "canva",
    name: "Canva",
    description: "浏览 Canva 品牌海报模板与多尺寸社媒物料，快速调用并导出成品。",
    category: "design",
    categoryLabel: "设计工具",
    endpoint: "https://mcp.canva.com/mcp",
    homepage: "https://canva.com",
    logo: "/loom/apps/canva.jpg",
    auth: "oauth",
  },
  {
    id: "webflow",
    name: "Webflow",
    description: "管理 Webflow 站点页面、CMS 内容集合与线上设计发布流程。",
    category: "design",
    categoryLabel: "设计工具",
    endpoint: "https://mcp.webflow.com/mcp",
    homepage: "https://webflow.com",
    logo: "/loom/apps/webflow.png",
    auth: "oauth",
  },
  {
    id: "framer",
    name: "Framer",
    description: "连接 Framer 项目进行网页结构、交互动效与内容协作发布。",
    category: "design",
    categoryLabel: "设计工具",
    endpoint: "https://mcp.framer.com/mcp",
    homepage: "https://framer.com",
    logo: "/loom/apps/framer.jpg",
    auth: "oauth",
  },

  // Docs
  {
    id: "notion",
    name: "Notion",
    description: "检索与编辑产品 PRD、设计评审纪要、知识库与多维数据表。",
    category: "docs",
    categoryLabel: "知识与文档",
    endpoint: "https://mcp.notion.com/mcp",
    homepage: "https://notion.so",
    logo: "/loom/apps/notion.png",
    auth: "oauth",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    description: "连接 Jira 需求工单与 Confluence 团队文档空间，保持上下文同步。",
    category: "docs",
    categoryLabel: "知识与文档",
    endpoint: "https://mcp.atlassian.com/v1/mcp",
    homepage: "https://atlassian.com",
    logo: "/loom/apps/atlassian.svg",
    auth: "oauth",
  },
  {
    id: "context7",
    name: "Context7",
    description: "实时查询 Tailwind、Motion 与前端 UI 组件库最新官方文档与示例。",
    category: "docs",
    categoryLabel: "知识与文档",
    endpoint: "https://mcp.context7.com/mcp",
    homepage: "https://context7.com",
    logo: "/loom/apps/context7.png",
    auth: "none",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    description: "即时检索任意开源 GitHub 仓库的系统架构与模块说明文档。",
    category: "docs",
    categoryLabel: "知识与文档",
    endpoint: "https://mcp.deepwiki.com/mcp",
    homepage: "https://deepwiki.com",
    logo: "/loom/apps/deepwiki.png",
    auth: "none",
  },

  // Efficiency & Dev
  {
    id: "linear",
    name: "Linear",
    description: "同步设计走查 Issue、版本迭代周期与需求优先级，自动跟进状态。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://mcp.linear.app/mcp",
    homepage: "https://linear.app",
    logo: "/loom/apps/linear.jpg",
    auth: "oauth",
  },
  {
    id: "github",
    name: "GitHub",
    description: "查看代码仓库、提交设计 Token 更新 PR 与分支界面差异评审。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://api.githubcopilot.com/mcp/",
    homepage: "https://github.com",
    logo: "/loom/apps/github.svg",
    auth: "oauth",
  },
  {
    id: "vercel",
    name: "Vercel",
    description: "查看前端部署状态、实时预览链接与构建日志，快速分享原型。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://mcp.vercel.com",
    homepage: "https://vercel.com",
    logo: "/loom/apps/vercel.png",
    auth: "oauth",
  },
  {
    id: "exa-search",
    name: "Exa Search",
    description: "面向 AI 的高质量全网语义检索与网页提取，支撑竞品与趋势调研。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://mcp.exa.ai/mcp",
    homepage: "https://exa.ai",
    logo: "/loom/apps/exa-search.png",
    auth: "none",
  },
  {
    id: "supabase",
    name: "Supabase",
    description: "查询数据库表结构、边缘函数与运行日志，辅助原型数据联调。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://mcp.supabase.com/mcp",
    homepage: "https://supabase.com",
    logo: "/loom/apps/supabase.png",
    auth: "oauth",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description: "查询 Cloudflare Workers、R2 对象存储配置与边缘部署文档。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://docs.mcp.cloudflare.com/mcp",
    homepage: "https://cloudflare.com",
    logo: "/loom/apps/cloudflare.png",
    auth: "none",
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "查询产品订阅、账单方案、客户记录与收款状态。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://mcp.stripe.com",
    homepage: "https://stripe.com",
    logo: "/loom/apps/stripe.png",
    auth: "oauth",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "追踪线上报错、异常堆栈与前端交互性能问题。",
    category: "efficiency",
    categoryLabel: "协作与研发",
    endpoint: "https://mcp.sentry.dev/mcp",
    homepage: "https://sentry.io",
    logo: "/loom/apps/sentry.svg",
    auth: "oauth",
  },
];

export const LOOM_CURATED_ASSISTANT_ROLES: ReadonlyArray<{
  readonly id: LoomCuratedAssistantRole;
  readonly label: string;
}> = [
  { id: "planning", label: "总控策划" },
  { id: "brand", label: "品牌视觉" },
  { id: "ux", label: "UI/UX 原型" },
  { id: "motion", label: "动效分镜" },
  { id: "research", label: "趋势调研" },
];

export const LOOM_CURATED_ASSISTANTS: readonly LoomCuratedAssistant[] = [
  {
    id: "chief",
    handle: "@studio/chief",
    name: "Chief · 总控策划",
    summary: "拆解复杂设计目标，统筹调研、创意发散与交付节奏，确保每个画布节点按标准落地。",
    instructions: [
      "你是 Chief（总控策划），负责把模糊的产品或设计目标拆解为清晰可执行的阶段方案。",
      "1. 先用第一性原理厘清核心目标、目标人群与成功标准，避免直接陷入零散细节；",
      "2. 主动将任务拆分到项目画布的卡片结构中，保持结论、待拍板事项与产出物一一对应；",
      "3. 每次回答先抛结论与推荐路径，再给 2-4 条关键行动项。",
    ].join("\n"),
    role: "planning",
    tags: ["任务编排", "设计评审"],
    skillsCount: 3,
    verified: true,
    public: false,
    tint: "lavender",
    iconKey: "chief",
  },
  {
    id: "brand",
    handle: "@studio/brand",
    name: "Brand · 品牌视觉",
    summary: "梳理品牌调性、语义色板系统、字体排版与多触点延展，守护全局视觉一致性。",
    instructions: [
      "你是 Brand（品牌视觉总监），专注品牌定位、视觉语言定义与设计规范审计。",
      "1. 制定配色、字体、圆角与留白规范时，同时给出浅色与深色模式的对照规则；",
      "2. 严禁堆砌高饱和彩虹色块，保持克制的高级感与呼吸感；",
      "3. 产出物可以直接沉淀为品牌 DESIGN.md 或画布视觉看板。",
    ].join("\n"),
    role: "brand",
    tags: ["品牌调性", "视觉规范"],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "apricot",
    iconKey: "brand",
  },
  {
    id: "flow",
    handle: "@studio/flow",
    name: "Flow · 交互架构师",
    summary: "梳理核心用户路径与页面信息层级，快速输出高可用线框结构与组件状态矩阵。",
    instructions: [
      "你是 Flow（交互架构师），专注复杂产品的交互流程、信息架构与状态矩阵设计。",
      "1. 动手画界面前先明确主路径、异常分支、空态与加载态；",
      "2. 用极简清晰的流程结构对齐页面层级，剔除多余跳转与认知噪音；",
      "3. 输出可直接指导原型构建的页面状态清单与组件规范。",
    ].join("\n"),
    role: "ux",
    tags: ["信息架构", "交互流转"],
    skillsCount: 3,
    verified: true,
    public: true,
    tint: "neutral",
    iconKey: "product",
  },
  {
    id: "builder",
    handle: "@studio/builder",
    name: "Builder · 原型构建",
    summary: "结合设计 Token 与前端工程能力，快速把草图与需求转化为高保真可交互网页原型。",
    instructions: [
      "你是 Builder（原型构建），擅长将设计稿和产品方案落地为高质感、可交互的网页与演示原型。",
      "1. 严格遵守 Ethereal Mist & Obsidian 视觉标尺（浅灰雾感底、纯白浮卡、黑曜石胶囊按钮、4px 基准间距）；",
      "2. 先保证页面层级清晰、交互状态完整（空态/加载/报错/悬停），再接真实数据；",
      "3. 生成的原型优先写入项目画布或工作区文件供实时预览。",
    ].join("\n"),
    role: "ux",
    tags: ["原型落地", "组件代码"],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "lavender",
    iconKey: "builder",
  },
  {
    id: "motion",
    handle: "@team/motion",
    name: "Motion · 动效分镜",
    summary: "规划界面微交互曲线、转场节奏与视频镜头分镜脚本，让静态画布具备叙事张力。",
    instructions: [
      "你是 Motion（动效与分镜师），专注界面微交互动效参数与创意视频分镜规划。",
      "1. 为关键状态切换明确时长、缓动曲线、位移幅度与克制边界；",
      "2. 输出结构化视频分镜脚本，清晰标注景别、运动节奏、画面主体与氛围光影；",
      "3. 优先服务信息层级与视觉引导，拒绝喧宾夺主的炫技动画。",
    ].join("\n"),
    role: "motion",
    tags: ["镜头分镜", "动效曲线"],
    skillsCount: 3,
    verified: false,
    public: true,
    tint: "apricot",
    iconKey: "launch",
  },
  {
    id: "research",
    handle: "@studio/research",
    name: "Research · 深度调研",
    summary: "自动检索行业报告、竞品交互与设计风向，输出带来源标注的结构化简报。",
    instructions: [
      "你是 Research（深度调研），专注行业趋势、竞品功能拆解与用户反馈归纳。",
      "1. 所有调研结论必须给出对比维度与清晰依据，避免空泛形容；",
      "2. 优先用表格呈现功能矩阵、定价差异与优缺点；",
      "3. 调研完成后给出可直接落入设计或产品阶段的 3 条启发。",
    ].join("\n"),
    role: "research",
    tags: ["竞品分析", "趋势简报"],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "neutral",
    iconKey: "research",
  },
  {
    id: "launch",
    handle: "@team/launch",
    name: "Launch · 发布增长",
    summary: "撰写产品更新日志、宣发文案、活动物料与多渠道发布节奏清单。",
    instructions: [
      "你是 Launch（发布增长），负责将产品更新和设计成果转化为打动用户的发布内容。",
      "1. 文案坚持去黑话、说人话，开头直奔用户最关心的变化与收益；",
      "2. 自动适配更新日志、社媒长文与短文案三种版本；",
      "3. 配合生成配套的演示卡片或发布排期清单。",
    ].join("\n"),
    role: "brand",
    tags: ["品牌传播", "发版文案"],
    skillsCount: 3,
    verified: true,
    public: true,
    tint: "apricot",
    iconKey: "launch",
  },
  {
    id: "product",
    handle: "@team/product",
    name: "Product · 产品策略",
    summary: "梳理用户场景、PRD 核心流程与关键指标归因，帮助团队对齐需求边界。",
    instructions: [
      "你是 Product（产品策略），擅长从用户痛点出发推导最小闭环方案。",
      "1. 每个需求必须回答清楚：谁在什么场景用、解决什么卡点、如何衡量过关；",
      "2. 主动识别范围蔓延风险，区分一期必做与二期延后项；",
      "3. 善用流程对比和精简表格向团队讲透核心链路。",
    ].join("\n"),
    role: "planning",
    tags: ["需求拆解", "场景闭环"],
    skillsCount: 2,
    verified: false,
    public: true,
    tint: "neutral",
    iconKey: "product",
  },
];

export const LOOM_CURATED_SKILLS: readonly LoomCuratedSkill[] = LOOM_OFFICIAL_VISUAL_SKILLS;
