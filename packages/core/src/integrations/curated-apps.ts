export const CURATED_MCP_CONNECTOR_ID = "curated-mcp";
export const CURATED_CLI_CONNECTOR_ID = "curated-cli";

export const CURATED_APP_CATEGORIES = ["design", "office", "docs", "efficiency"] as const;

export type CuratedAppCategory = (typeof CURATED_APP_CATEGORIES)[number];

export type CuratedAppConnectMode =
  | "remote_mcp_oauth"
  | "remote_mcp_none"
  | "remote_mcp_token"
  | "local_cli";

export interface CuratedAppCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly nameZh?: string;
  readonly aliases: readonly string[];
  readonly domains: readonly string[];
  readonly category: CuratedAppCategory;
  readonly connectMode: CuratedAppConnectMode;
  readonly endpoint?: string;
  readonly tokenHeaderName?: string;
  readonly tokenPrefix?: string;
  readonly tokenHelpUrl?: string;
  readonly cliAppId?: string;
  readonly homepage: string;
  readonly logo: string | null;
  readonly description: string;
  readonly descriptionZh?: string;
}

export const CURATED_APP_CATALOG: readonly CuratedAppCatalogEntry[] = [
  // Design
  {
    id: "figma",
    name: "Figma",
    aliases: ["figma", "figjam", "figma token", "framelink"],
    domains: ["figma.com"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "figma",
    tokenHelpUrl: "https://www.figma.com/developers/api#access-tokens",
    homepage: "https://figma.com",
    logo: "/loom/apps/figma.png",
    description:
      "Connect Figma with a Personal Access Token (Framelink MCP) to read frames, styles, and design tokens on any plan.",
    descriptionZh:
      "使用 Figma Personal Access Token（Framelink MCP）直连，免费版也能读取画板图层、样式与设计 Token。",
  },
  {
    id: "figma-desktop",
    name: "Figma Desktop",
    nameZh: "Figma 桌面端",
    aliases: ["figma desktop", "figma local", "figma 桌面端", "figma 3845"],
    domains: [],
    category: "design",
    connectMode: "remote_mcp_none",
    endpoint: "http://127.0.0.1:3845/mcp",
    homepage: "https://figma.com",
    logo: "/loom/apps/figma.png",
    description:
      "Connect directly to the local Figma Desktop Dev Mode MCP server (127.0.0.1:3845) for live selection sync.",
    descriptionZh:
      "直连本机 Figma 桌面端 Dev Mode MCP（127.0.0.1:3845），免 OAuth 白名单实时读取当前选中画板。",
  },
  {
    id: "google-stitch",
    name: "Google Stitch",
    nameZh: "Google Stitch",
    aliases: ["stitch", "google stitch", "google-stitch", "谷歌 stitch"],
    domains: ["stitch.withgoogle.com"],
    category: "design",
    connectMode: "remote_mcp_token",
    endpoint: "https://stitch.googleapis.com/mcp",
    tokenHeaderName: "X-Goog-Api-Key",
    tokenPrefix: "",
    tokenHelpUrl: "https://stitch.withgoogle.com",
    homepage: "https://stitch.withgoogle.com",
    logo: "/loom/apps/google-stitch.svg",
    description:
      "Connect Google Stitch via its official remote MCP server to read screens, variants, and UI specs.",
    descriptionZh:
      "接入 Google Stitch 官方远程 MCP（API Key），读取界面项目、多方案变体并直接生成可编辑 UI。",
  },
  {
    id: "google-slides",
    name: "Google Slides",
    nameZh: "Google 幻灯片",
    aliases: ["google slides", "gslides", "谷歌幻灯片", "谷歌ppt"],
    domains: ["slides.google.com"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "google-workspace",
    homepage: "https://slides.google.com",
    logo: "/loom/apps/google-slides.svg",
    description:
      "Sign in once via Google Workspace CLI (gws) to read and structure Google Slides decks for design delivery.",
    descriptionZh:
      "共享 Google Workspace 官方 CLI（gws）一次登录，读写 Google 幻灯片结构与文案并同步到画布。",
  },
  {
    id: "mastergo",
    name: "MasterGo",
    aliases: ["mastergo", "莫高", "莫高设计"],
    domains: ["mastergo.com"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "mastergo",
    tokenHelpUrl: "https://mastergo.com",
    homepage: "https://mastergo.com",
    logo: "/loom/apps/mastergo.png",
    description:
      "Read MasterGo design layers, component specs, and DSL tokens directly into your DesignPod canvas.",
    descriptionZh:
      "读取 MasterGo 莫高设计图层、组件规范与 DSL Token，直接引入 DesignPod 画布生成网页与组件。",
  },
  {
    id: "pixso",
    name: "Pixso",
    aliases: ["pixso"],
    domains: ["pixso.cn", "pixso.net"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "pixso",
    tokenHelpUrl: "https://pixso.cn",
    homepage: "https://pixso.cn",
    logo: "/loom/apps/pixso.png",
    description:
      "Inspect active Pixso design boards, layer trees, and slice assets for rapid UI generation.",
    descriptionZh: "读取 Pixso 在线画板图层树与切图资源，辅助 AI 快速还原高保真前端界面。",
  },
  {
    id: "lanhu",
    name: "Lanhu",
    nameZh: "蓝湖",
    aliases: ["lanhu", "蓝湖"],
    domains: ["lanhuapp.com"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "lanhu",
    tokenHelpUrl: "https://lanhuapp.com",
    homepage: "https://lanhuapp.com",
    logo: "/loom/apps/lanhu.svg",
    description:
      "Extract Lanhu design annotations, slice assets, and Axure product specs directly in chat.",
    descriptionZh: "在对话中直读蓝湖设计图标注、切图规范与 Axure 产品文档。",
  },
  {
    id: "mobbin",
    name: "Mobbin",
    aliases: ["mobbin"],
    domains: ["mobbin.com"],
    category: "design",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://api.mobbin.com/mcp",
    homepage: "https://mobbin.com",
    logo: "/loom/apps/mobbin.png",
    description:
      "Search 600,000+ real shipped mobile and web UI screens to ground prototypes in proven patterns.",
    descriptionZh: "检索 60 万+真实已上线移动与网页界面截图，用成熟交互模式打底原型设计。",
  },
  {
    id: "miro",
    name: "Miro",
    aliases: ["miro"],
    domains: ["miro.com"],
    category: "design",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.miro.com/",
    homepage: "https://miro.com",
    logo: "/loom/apps/miro.svg",
    description:
      "Read team brainstorm boards, sticky notes, and user flows to turn diagrams into designs.",
    descriptionZh: "读取团队头脑风暴白板、便签梳理与用户流程图，一键转化为页面原型。",
  },
  {
    id: "canva",
    name: "Canva",
    nameZh: "Canva 可画",
    aliases: ["canva", "可画"],
    domains: ["canva.com", "canva.cn"],
    category: "design",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.canva.com/mcp",
    homepage: "https://canva.com",
    logo: "/loom/apps/canva.jpg",
    description:
      "Browse Canva brand poster templates and multi-size social assets, then export finished designs.",
    descriptionZh: "调用 Canva 品牌海报模板与多尺寸宣发物料，完成生成与成品导出。",
  },
  {
    id: "webflow",
    name: "Webflow",
    aliases: ["webflow"],
    domains: ["webflow.com"],
    category: "design",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.webflow.com/mcp",
    homepage: "https://webflow.com",
    logo: "/loom/apps/webflow.png",
    description: "Manage Webflow site pages, CMS collections, and live web publishing workflows.",
    descriptionZh: "管理 Webflow 站点页面结构、CMS 内容集合与线上发布工作流。",
  },
  {
    id: "framer",
    name: "Framer",
    aliases: ["framer"],
    domains: ["framer.com", "framer.website"],
    category: "design",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.framer.com/mcp",
    homepage: "https://framer.com",
    logo: "/loom/apps/framer.jpg",
    description:
      "Connect Framer projects for page structure, interactive motion, and collaborative publishing.",
    descriptionZh: "接入 Framer 站点工程，同步页面布局、交互动效与协作发布。",
  },
  {
    id: "lottiefiles",
    name: "LottieFiles",
    nameZh: "LottieFiles 动效",
    aliases: ["lottie", "lottiefiles", "动效", "lottie 动效"],
    domains: ["lottiefiles.com", "app.lottiefiles.com"],
    category: "design",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.lottiefiles.com/mcp",
    homepage: "https://lottiefiles.com",
    logo: "/loom/apps/lottiefiles.svg",
    description:
      "Search and import lightweight Lottie vector animations for web prototypes and UI motion.",
    descriptionZh: "接入 LottieFiles 官方 MCP，检索并导入轻量矢量动效资产到网页与交互原型中。",
  },
  {
    id: "21st-dev",
    name: "21st.dev Magic",
    nameZh: "21st.dev 组件库",
    aliases: ["21st", "21st.dev", "magic ui", "组件灵感"],
    domains: ["21st.dev"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "21st-dev",
    tokenHelpUrl: "https://21st.dev/magic/console",
    homepage: "https://21st.dev",
    logo: "/loom/apps/21st-dev.png",
    description:
      "Generate and adapt polished React + Tailwind UI components from 21st.dev curated inspiration.",
    descriptionZh:
      "通过 21st.dev Magic MCP 拉取高质量 React + Tailwind 交互组件参考，加速高保真网页构建。",
  },
  {
    id: "storybook",
    name: "Storybook",
    aliases: ["storybook", "组件文档"],
    domains: ["storybook.js.org"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "storybook",
    homepage: "https://storybook.js.org",
    logo: "/loom/apps/storybook.svg",
    description:
      "Read live Storybook component manifests, props, and variants to keep AI output on-system.",
    descriptionZh:
      "连接 Storybook 官方 MCP 读取团队现有组件清单、Props 与变体规范，确保生成界面贴合设计系统。",
  },
  {
    id: "blender",
    name: "Blender",
    aliases: ["blender", "3d", "三维建模"],
    domains: ["blender.org"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "blender",
    homepage: "https://blender.org",
    logo: "/loom/apps/blender.svg",
    description:
      "Control local Blender scenes, 3D geometry, materials, and lighting via MCP for 3D visual workflows.",
    descriptionZh:
      "通过本地桥接控制 Blender 场景、三维模型、材质与灯光渲染，服务电商 3D 与主视觉创作。",
  },
  {
    id: "unsplash",
    name: "Unsplash",
    nameZh: "Unsplash 高清图库",
    aliases: ["unsplash", "无版权图库", "高清图库"],
    domains: ["unsplash.com"],
    category: "design",
    connectMode: "local_cli",
    cliAppId: "unsplash",
    tokenHelpUrl: "https://unsplash.com/developers",
    homepage: "https://unsplash.com",
    logo: "/loom/apps/unsplash.svg",
    description:
      "Search royalty-free high-resolution photography for moodboards, hero banners, and brand decks.",
    descriptionZh: "检索 Unsplash 高清无版权摄影素材，直接补充情绪板、落地页首图与品牌提案配图。",
  },

  // Office & Chat
  {
    id: "feishu",
    name: "Feishu",
    nameZh: "飞书",
    aliases: ["feishu", "lark", "飞书"],
    domains: ["feishu.cn", "larksuite.com", "larkoffice.com"],
    category: "office",
    connectMode: "local_cli",
    cliAppId: "feishu",
    homepage: "https://open.feishu.cn",
    logo: "/loom/apps/feishu.png",
    description:
      "Sign in with Feishu QR to read cloud docs, group requests, and deliver designs back to chats.",
    descriptionZh:
      "扫码登录飞书官方 CLI，直接读取云文档/知识库/群聊需求，确认后将设计产出回传飞书群。",
  },
  {
    id: "dingtalk",
    name: "DingTalk",
    nameZh: "钉钉",
    aliases: ["dingtalk", "dingding", "dws", "钉钉"],
    domains: ["dingtalk.com", "alidocs.dingtalk.com"],
    category: "office",
    connectMode: "local_cli",
    cliAppId: "dingtalk",
    homepage: "https://open.dingtalk.com",
    logo: "/loom/apps/dingtalk.png",
    description:
      "Sign in with DingTalk to read docs, follow group requirements, and share deliverables back.",
    descriptionZh: "扫码登录钉钉官方 dws CLI，读取钉钉文档与项目需求，确认后将成果分享回钉钉群。",
  },
  {
    id: "wecom",
    name: "WeCom",
    nameZh: "企业微信",
    aliases: ["wecom", "wxwork", "企业微信", "企微"],
    domains: ["work.weixin.qq.com", "doc.weixin.qq.com"],
    category: "office",
    connectMode: "local_cli",
    cliAppId: "wecom",
    tokenHelpUrl: "https://developer.work.weixin.qq.com",
    homepage: "https://work.weixin.qq.com",
    logo: "/loom/apps/wecom.png",
    description:
      "Connect WeCom webhook or enterprise key to deliver design reviews and assets to team chats.",
    descriptionZh: "接入企业微信机器人或企业密钥，确认后将设计评审稿与进度同步至企微工作群。",
  },
  {
    id: "gmail",
    name: "Gmail",
    nameZh: "Gmail 邮箱",
    aliases: ["gmail", "google mail", "谷歌邮箱"],
    domains: ["mail.google.com"],
    category: "office",
    connectMode: "local_cli",
    cliAppId: "google-workspace",
    homepage: "https://mail.google.com",
    logo: "/loom/apps/gmail.svg",
    description:
      "Sign in once via Google Workspace CLI (gws) to search threads, read client briefs, and draft replies.",
    descriptionZh:
      "共享 Google Workspace 官方 CLI（gws）一次登录，检索客户邮件需求、整理反馈并起草回复。",
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    nameZh: "Google 日历",
    aliases: ["google calendar", "gcal", "谷歌日历"],
    domains: ["calendar.google.com"],
    category: "office",
    connectMode: "local_cli",
    cliAppId: "google-workspace",
    homepage: "https://calendar.google.com",
    logo: "/loom/apps/google-calendar.svg",
    description:
      "Sign in once via Google Workspace CLI (gws) to check design review schedules and milestone dates.",
    descriptionZh:
      "共享 Google Workspace 官方 CLI（gws）一次登录，查看设计评审日程与项目关键时间节点。",
  },
  {
    id: "slack",
    name: "Slack",
    aliases: ["slack"],
    domains: ["slack.com"],
    category: "office",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.slack.com/mcp",
    homepage: "https://slack.com",
    logo: "/loom/apps/slack.svg",
    description:
      "Search Slack channel threads, gather feedback, and post finished design updates in workspace channels.",
    descriptionZh: "检索 Slack 频道讨论上下文与设计反馈，并把成品交付进度同步到工作区群组。",
  },
  {
    id: "intercom",
    name: "Intercom",
    aliases: ["intercom", "客服反馈", "用户反馈"],
    domains: ["intercom.com", "app.intercom.com"],
    category: "office",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.intercom.com/mcp",
    homepage: "https://intercom.com",
    logo: "/loom/apps/intercom.svg",
    description:
      "Inspect customer support conversations and real UX pain points directly from Intercom.",
    descriptionZh: "连接 Intercom 官方 MCP，读取一线用户反馈与工单原话，快速提炼产品改版痛点。",
  },
  {
    id: "discord",
    name: "Discord",
    aliases: ["discord", "社区"],
    domains: ["discord.com", "discord.gg"],
    category: "office",
    connectMode: "local_cli",
    cliAppId: "discord",
    tokenHelpUrl: "https://discord.com/developers/applications",
    homepage: "https://discord.com",
    logo: "/loom/apps/discord.svg",
    description:
      "Connect Discord Bot token to read community feedback threads and share design updates.",
    descriptionZh: "接入 Discord Bot Token，抓取社区用户反馈频道内容并同步设计迭代进展。",
  },

  // Docs & Knowledge
  {
    id: "google-drive",
    name: "Google Drive",
    nameZh: "Google 云端硬盘",
    aliases: ["google drive", "gdrive", "谷歌云盘", "谷歌网盘"],
    domains: ["drive.google.com"],
    category: "docs",
    connectMode: "local_cli",
    cliAppId: "google-workspace",
    homepage: "https://drive.google.com",
    logo: "/loom/apps/google-drive.svg",
    description:
      "Sign in once via Google Workspace CLI (gws) to search folders, inspect shared specs, and pull assets.",
    descriptionZh:
      "共享 Google Workspace 官方 CLI（gws）一次登录，直接检索云盘目录、共享规范与项目素材。",
  },
  {
    id: "google-docs",
    name: "Google Docs",
    nameZh: "Google 文档",
    aliases: ["google docs", "gdocs", "谷歌文档"],
    domains: ["docs.google.com"],
    category: "docs",
    connectMode: "local_cli",
    cliAppId: "google-workspace",
    homepage: "https://docs.google.com",
    logo: "/loom/apps/google-docs.svg",
    description:
      "Sign in once via Google Workspace CLI (gws) to read PRDs and research briefs from Google Docs.",
    descriptionZh:
      "共享 Google Workspace 官方 CLI（gws）一次登录，直读 Google 文档中的 PRD 与调研纪要。",
  },
  {
    id: "google-sheets",
    name: "Google Sheets",
    nameZh: "Google 表格",
    aliases: ["google sheets", "gsheets", "谷歌表格"],
    domains: ["sheets.google.com"],
    category: "docs",
    connectMode: "local_cli",
    cliAppId: "google-workspace",
    homepage: "https://sheets.google.com",
    logo: "/loom/apps/google-sheets.svg",
    description:
      "Sign in once via Google Workspace CLI (gws) to inspect structured tables, copy matrices, and trackers.",
    descriptionZh:
      "共享 Google Workspace 官方 CLI（gws）一次登录，读取多语言文案表、数据排期与结构化清单。",
  },
  {
    id: "notion",
    name: "Notion",
    aliases: ["notion"],
    domains: ["notion.so", "notion.site"],
    category: "docs",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.notion.com/mcp",
    homepage: "https://notion.so",
    logo: "/loom/apps/notion.png",
    description:
      "Search and edit PRDs, design review notes, knowledge bases, and multi-view databases.",
    descriptionZh: "检索并编辑 PRD、设计评审纪要、产品知识库与多视图数据库。",
  },
  {
    id: "tencent-docs",
    name: "Tencent Docs",
    nameZh: "腾讯文档",
    aliases: ["tencent-docs", "tencent docs", "qq-docs", "腾讯文档"],
    domains: ["docs.qq.com"],
    category: "docs",
    connectMode: "remote_mcp_token",
    endpoint: "https://docs.qq.com/openapi/mcp",
    tokenHeaderName: "Authorization",
    tokenPrefix: "Bearer ",
    tokenHelpUrl: "https://docs.qq.com/openapi/mcp",
    homepage: "https://docs.qq.com",
    logo: "/loom/apps/tencent-docs.png",
    description:
      "Read and update Tencent SmartCanvas docs and SmartSheet tables directly from your assistant.",
    descriptionZh: "直接在助手内读取与更新腾讯文档智能文档与多维表格数据。",
  },
  {
    id: "yuque",
    name: "Yuque",
    nameZh: "语雀",
    aliases: ["yuque", "语雀"],
    domains: ["yuque.com"],
    category: "docs",
    connectMode: "local_cli",
    cliAppId: "yuque",
    tokenHelpUrl: "https://www.yuque.com/settings/tokens",
    homepage: "https://www.yuque.com",
    logo: "/loom/apps/yuque.svg",
    description:
      "Search Yuque knowledge bases, read product docs, and write structured design notes.",
    descriptionZh: "检索语雀知识库、直读需求文档，并沉淀结构化设计复盘与规范说明。",
  },
  {
    id: "airtable",
    name: "Airtable",
    aliases: ["airtable"],
    domains: ["airtable.com"],
    category: "docs",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.airtable.com/mcp",
    homepage: "https://airtable.com",
    logo: "/loom/apps/airtable.svg",
    description:
      "Read campaign schedules, content pipelines, and structured asset tables for batch creative work.",
    descriptionZh: "读取营销排期、内容管线与结构化素材数据表，用于批量图文和创意生产。",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    aliases: ["atlassian", "jira", "confluence"],
    domains: ["atlassian.net", "atlassian.com"],
    category: "docs",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.atlassian.com/v1/mcp",
    homepage: "https://atlassian.com",
    logo: "/loom/apps/atlassian.svg",
    description:
      "Connect Jira tickets and Confluence spaces to keep product and design context in sync.",
    descriptionZh: "打通 Jira 工单与 Confluence 文档空间，让设计与研发任务上下游对齐。",
  },
  {
    id: "context7",
    name: "Context7",
    aliases: ["context7"],
    domains: ["context7.com"],
    category: "docs",
    connectMode: "remote_mcp_none",
    endpoint: "https://mcp.context7.com/mcp",
    homepage: "https://context7.com",
    logo: "/loom/apps/context7.png",
    description:
      "Look up up-to-date official docs and examples for Tailwind, Motion, and frontend UI libraries.",
    descriptionZh: "实时查询 Tailwind、Motion 等现代前端与 UI 库的最新官方文档与代码范例。",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    aliases: ["deepwiki"],
    domains: ["deepwiki.com"],
    category: "docs",
    connectMode: "remote_mcp_none",
    endpoint: "https://mcp.deepwiki.com/mcp",
    homepage: "https://deepwiki.com",
    logo: "/loom/apps/deepwiki.png",
    description:
      "Instantly query system architecture and module documentation for any open-source GitHub repo.",
    descriptionZh: "一键检索任意开源 GitHub 仓库的架构拆解与模块文档。",
  },

  // Research & Dev
  {
    id: "firecrawl",
    name: "Firecrawl",
    aliases: ["firecrawl"],
    domains: ["firecrawl.dev"],
    category: "efficiency",
    connectMode: "remote_mcp_none",
    endpoint: "https://mcp.firecrawl.dev/v2/mcp",
    homepage: "https://firecrawl.dev",
    logo: "/loom/apps/firecrawl.png",
    description:
      "Extract clean Markdown and structure from any public webpage for competitor teardowns and cloning.",
    descriptionZh: "从任意公开网页高速提取干净 Markdown 与页面结构，用于竞品拆解与复刻。",
  },
  {
    id: "playwright",
    name: "Playwright Browser",
    nameZh: "Playwright 浏览器",
    aliases: ["playwright", "browser-verify", "浏览器验收"],
    domains: [],
    category: "efficiency",
    connectMode: "local_cli",
    cliAppId: "playwright",
    homepage: "https://playwright.dev",
    logo: "/loom/apps/playwright.svg",
    description:
      "Drive a real browser locally to inspect live prototypes, capture responsive screenshots, and verify UI.",
    descriptionZh: "本地驱动真实浏览器巡检可运行原型、截取多端视口截图并自动校验 UI 效果。",
  },
  {
    id: "posthog",
    name: "PostHog",
    aliases: ["posthog"],
    domains: ["posthog.com"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.posthog.com/mcp",
    homepage: "https://posthog.com",
    logo: "/loom/apps/posthog.svg",
    description:
      "Inspect product funnels, retention metrics, and user behavior data before iterating on UX.",
    descriptionZh: "查看产品转化漏斗、留存与用户行为数据，用真指标指导改版设计。",
  },
  {
    id: "linear",
    name: "Linear",
    aliases: ["linear"],
    domains: ["linear.app"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.linear.app/mcp",
    homepage: "https://linear.app",
    logo: "/loom/apps/linear.jpg",
    description:
      "Sync design QA issues, release cycles, and priorities with automatic status tracking.",
    descriptionZh: "同步设计走查 Issue、版本迭代周期与优先级状态。",
  },
  {
    id: "github",
    name: "GitHub",
    aliases: ["github"],
    domains: ["github.com"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://api.githubcopilot.com/mcp/",
    homepage: "https://github.com",
    logo: "/loom/apps/github.svg",
    description: "Inspect repositories, open design-token update PRs, and review UI diff branches.",
    descriptionZh: "查阅代码仓库、发起设计 Token 更新 PR 并评审前端 UI 差异分支。",
  },
  {
    id: "vercel",
    name: "Vercel",
    aliases: ["vercel"],
    domains: ["vercel.com"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.vercel.com",
    homepage: "https://vercel.com",
    logo: "/loom/apps/vercel.png",
    description:
      "Check frontend deployment status, live preview URLs, and build logs to share prototypes fast.",
    descriptionZh: "查看前端构建日志与在线预览链接，方便直接向客户或团队分享可交互原型。",
  },
  {
    id: "exa-search",
    name: "Exa Search",
    aliases: ["exa", "exa-search", "exa search"],
    domains: ["exa.ai"],
    category: "efficiency",
    connectMode: "remote_mcp_none",
    endpoint: "https://mcp.exa.ai/mcp",
    homepage: "https://exa.ai",
    logo: "/loom/apps/exa-search.png",
    description:
      "High-signal semantic web search and page extraction for competitor and trend research.",
    descriptionZh: "高信噪比语义全网检索与正文抓取，服务行业趋势调研与竞品分析。",
  },
  {
    id: "supabase",
    name: "Supabase",
    aliases: ["supabase"],
    domains: ["supabase.com"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.supabase.com/mcp",
    homepage: "https://supabase.com",
    logo: "/loom/apps/supabase.png",
    description:
      "Query database schemas, edge functions, and runtime logs to wire up prototype data.",
    descriptionZh: "查询表结构、边缘函数与运行日志，快速联调全栈交互原型。",
  },
  {
    id: "youtube",
    name: "YouTube",
    aliases: ["youtube", "油管", "视频字幕"],
    domains: ["youtube.com", "youtu.be"],
    category: "efficiency",
    connectMode: "local_cli",
    cliAppId: "youtube",
    homepage: "https://youtube.com",
    logo: "/loom/apps/youtube.svg",
    description:
      "Extract video transcripts and key product walkthrough notes directly from YouTube links.",
    descriptionZh: "从 YouTube 视频链接自动提取完整字幕与竞品演示要点，方便做调研拆解与脚本参考。",
  },
  {
    id: "tavily",
    name: "Tavily Search",
    nameZh: "Tavily AI 搜索",
    aliases: ["tavily", "ai搜索", "深度搜索"],
    domains: ["tavily.com"],
    category: "efficiency",
    connectMode: "remote_mcp_token",
    endpoint: "https://mcp.tavily.com/mcp/",
    tokenHeaderName: "Authorization",
    tokenPrefix: "Bearer ",
    tokenHelpUrl: "https://app.tavily.com/home",
    homepage: "https://tavily.com",
    logo: "/loom/apps/tavily.png",
    description:
      "Run real-time AI web search and deep page extraction for market research and design grounding.",
    descriptionZh:
      "接入 Tavily 官方远程搜索 MCP（API Key），用于实时全网调研与竞品资料结构化抓取。",
  },
  {
    id: "asana",
    name: "Asana",
    aliases: ["asana", "项目管理"],
    domains: ["asana.com", "app.asana.com"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.asana.com/v2/mcp",
    homepage: "https://asana.com",
    logo: "/loom/apps/asana.svg",
    description:
      "Sync Asana project tasks, design review checklists, and launch timelines with your assistant.",
    descriptionZh: "接入 Asana 官方远程 MCP（OAuth），读取项目任务清单、设计评审状态与发布排期。",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    aliases: ["hubspot", "crm", "营销"],
    domains: ["hubspot.com", "app.hubspot.com"],
    category: "efficiency",
    connectMode: "remote_mcp_oauth",
    endpoint: "https://mcp.hubspot.com",
    homepage: "https://hubspot.com",
    logo: "/loom/apps/hubspot.svg",
    description:
      "Read HubSpot CRM campaign metrics, landing page funnels, and customer segments for growth design.",
    descriptionZh:
      "接入 HubSpot 官方远程 MCP（OAuth），读取增长转化数据与客户画像，指导落地页与投放改版。",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    aliases: ["cloudflare"],
    domains: ["cloudflare.com", "dash.cloudflare.com"],
    category: "efficiency",
    connectMode: "remote_mcp_none",
    endpoint: "https://docs.mcp.cloudflare.com/mcp",
    homepage: "https://cloudflare.com",
    logo: "/loom/apps/cloudflare.png",
    description:
      "Browse Cloudflare Workers, R2 object storage configuration, and edge deployment docs.",
    descriptionZh: "浏览 Cloudflare Workers、R2 对象存储与边缘部署官方文档。",
  },
];

let runtimeCuratedAppCatalog: readonly CuratedAppCatalogEntry[] | null = null;

/**
 * Returns the active curated app catalog (cloud-synced manifest when loaded, else built-in defaults).
 */
export function getActiveCuratedAppCatalog(): readonly CuratedAppCatalogEntry[] {
  return runtimeCuratedAppCatalog && runtimeCuratedAppCatalog.length > 0
    ? runtimeCuratedAppCatalog
    : CURATED_APP_CATALOG;
}

/**
 * Updates the in-memory curated app catalog from cloud mirror snapshots (pass null to reset to built-in).
 */
export function setRuntimeCuratedAppCatalog(
  entries: readonly CuratedAppCatalogEntry[] | null,
): void {
  runtimeCuratedAppCatalog = entries && entries.length > 0 ? entries : null;
}

export function normalizeCuratedEndpoint(url: string | null | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

const TRAILING_URL_PUNCTUATION = /[.,;:!?)}\]>'"，。；：！？）》」】]+$/;

/**
 * Extracts http/https URLs from free-form text using a single linear-time character class scan.
 */
export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const urls: string[] = [];
  const matches = text.match(/https?:\/\/[^\s<>()"'[\]]+/gi);
  if (!matches) return urls;
  for (const raw of matches) {
    const cleaned = raw.replace(TRAILING_URL_PUNCTUATION, "");
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        urls.push(parsed.href);
      }
    } catch {
      // Ignore malformed URL-like tokens.
    }
  }
  return urls;
}

export function hostnameMatchesDomain(hostname: string, domain: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  const suffix = domain
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, "");
  if (!host || !suffix) return false;
  return host === suffix || host.endsWith(`.${suffix}`);
}

const PUBLIC_MARKETING_PATH_RE =
  /^\/(?:features|pricing|about|blog|changelog|customers|enterprise|security|download|brand|careers|contact|legal|privacy|terms|press|showcase|templates|integrations|switch|plan|method|now|mobile|product|solutions|developers|docs|home|index\.html)?\/?$/i;

/**
 * Returns true when a URL looks like a public marketing homepage/landing page (e.g. `https://linear.app`
 * or `https://linear.app/features`) rather than a private workspace resource/document/issue deep link.
 */
export function isPublicMarketingAppUrl(parsed: URL): boolean {
  const pathname = parsed.pathname.trim();
  const hasWorkspaceSubdomain =
    parsed.hostname.split(".").length >= 3 && !/^www\./i.test(parsed.hostname);
  if (hasWorkspaceSubdomain && pathname !== "" && pathname !== "/") {
    return false;
  }
  return PUBLIC_MARKETING_PATH_RE.test(pathname);
}

/**
 * Matches URLs inside text against curated app domain rules, deduplicated in order of appearance.
 * Pass `deepLinksOnly: true` to ignore bare public marketing homepages (e.g. `https://linear.app`
 * shared for design reference) while still matching private workspace/file/issue URLs.
 */
export function matchCuratedAppsByUrls(
  text: string,
  catalog: readonly CuratedAppCatalogEntry[] = getActiveCuratedAppCatalog(),
  options?: { readonly deepLinksOnly?: boolean },
): CuratedAppCatalogEntry[] {
  const urls = extractUrlsFromText(text);
  if (urls.length === 0) return [];
  const seen = new Set<string>();
  const matched: CuratedAppCatalogEntry[] = [];
  for (const url of urls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (options?.deepLinksOnly && isPublicMarketingAppUrl(parsed)) {
      continue;
    }
    const hostname = parsed.hostname;
    for (const entry of catalog) {
      if (seen.has(entry.id)) continue;
      if (entry.domains.some((domain) => hostnameMatchesDomain(hostname, domain))) {
        seen.add(entry.id);
        matched.push(entry);
      }
    }
  }
  return matched;
}

const GENERIC_MENTION_ALIASES = new Set<string>([
  "3d",
  "crm",
  "动效",
  "社区",
  "营销",
  "项目管理",
  "组件灵感",
  "组件文档",
  "三维建模",
  "高清图库",
  "无版权图库",
  "深度搜索",
  "视频字幕",
  "浏览器验收",
  "客服反馈",
  "用户反馈",
  "ai搜索",
  "figma token",
  "framelink",
  "figma 3845",
  "lottie 动效",
  "dws",
  "exa",
  "21st",
]);

function isAsciiAlphaNum(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) // a-z
  );
}

function findMentionOffset(
  haystackLower: string,
  rawNeedle: string,
  maskedRanges: ReadonlyArray<readonly [number, number]>,
): number {
  const needle = rawNeedle.trim().toLowerCase();
  if (!needle || GENERIC_MENTION_ALIASES.has(needle)) return -1;

  const isAscii = /^[a-z0-9 ._-]+$/.test(needle);
  if (isAscii && needle.length < 3) return -1;
  if (!isAscii && needle.length < 2) return -1;

  let fromIndex = 0;
  while (fromIndex <= haystackLower.length - needle.length) {
    const idx = haystackLower.indexOf(needle, fromIndex);
    if (idx === -1) return -1;
    const end = idx + needle.length;
    fromIndex = idx + 1;

    if (maskedRanges.some(([mStart, mEnd]) => idx >= mStart && end <= mEnd)) {
      continue;
    }

    if (isAscii) {
      if (idx > 0 && isAsciiAlphaNum(haystackLower.charCodeAt(idx - 1))) continue;
      if (end < haystackLower.length && isAsciiAlphaNum(haystackLower.charCodeAt(end))) continue;
    }
    return idx;
  }
  return -1;
}

/**
 * Matches curated apps explicitly mentioned by brand name or non-generic alias in text.
 * Skips broad category keywords so casual design requests never trigger false prompts.
 */
export function matchCuratedAppsByMentions(
  text: string,
  catalog: readonly CuratedAppCatalogEntry[] = getActiveCuratedAppCatalog(),
): CuratedAppCatalogEntry[] {
  if (!text.trim()) return [];
  const lower = text.toLowerCase();
  const maskedRanges: Array<readonly [number, number]> = [];
  const hits: Array<{ entry: CuratedAppCatalogEntry; offset: number }> = [];
  const seen = new Set<string>();

  // Match more-specific compound entries (e.g. "figma-desktop" before "figma", "google-stitch" before "stitch")
  // by ordering longer name/id candidates first while preserving appearance order in the returned array.
  const orderedCatalog = [...catalog].sort((a, b) => {
    const aLen = Math.max(a.id.length, a.name.length);
    const bLen = Math.max(b.id.length, b.name.length);
    return bLen - aLen;
  });

  for (const entry of orderedCatalog) {
    if (seen.has(entry.id)) continue;
    const candidates = [
      entry.name,
      ...(entry.nameZh ? [entry.nameZh] : []),
      entry.id,
      ...entry.aliases,
    ].sort((a, b) => b.length - a.length);

    let bestOffset = -1;
    let bestLength = 0;
    for (const candidate of candidates) {
      const offset = findMentionOffset(lower, candidate, maskedRanges);
      if (offset !== -1 && (bestOffset === -1 || offset < bestOffset)) {
        bestOffset = offset;
        bestLength = candidate.trim().length;
      }
    }
    if (bestOffset !== -1) {
      seen.add(entry.id);
      maskedRanges.push([bestOffset, bestOffset + bestLength]);
      hits.push({ entry, offset: bestOffset });
    }
  }

  return hits.sort((a, b) => a.offset - b.offset).map((item) => item.entry);
}

function normalizeLookupKey(value: string): string {
  return value.trim().toLowerCase();
}

function squashLookupKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Finds a curated app by id, name, alias (including Chinese names), or URL/domain string.
 */
export function findCuratedApp(
  identifier: string,
  catalog: readonly CuratedAppCatalogEntry[] = getActiveCuratedAppCatalog(),
): CuratedAppCatalogEntry | undefined {
  const raw = identifier.trim();
  if (!raw) return undefined;

  if (/^https?:\/\//i.test(raw)) {
    const urlMatch = matchCuratedAppsByUrls(raw, catalog)[0];
    if (urlMatch) return urlMatch;
  }

  const lower = normalizeLookupKey(raw);
  const squashed = squashLookupKey(raw);

  const exact = catalog.find(
    (entry) =>
      entry.id.toLowerCase() === lower ||
      entry.name.toLowerCase() === lower ||
      entry.nameZh?.toLowerCase() === lower ||
      entry.aliases.some((alias) => alias.toLowerCase() === lower),
  );
  if (exact) return exact;

  if (squashed) {
    const squashedMatch = catalog.find(
      (entry) =>
        squashLookupKey(entry.id) === squashed ||
        squashLookupKey(entry.name) === squashed ||
        (entry.nameZh ? squashLookupKey(entry.nameZh) === squashed : false) ||
        entry.aliases.some((alias) => squashLookupKey(alias) === squashed),
    );
    if (squashedMatch) return squashedMatch;
  }

  if (lower.includes(".")) {
    const hostCandidate = lower.split("/")[0]?.split(":")[0] ?? "";
    if (hostCandidate) {
      return catalog.find((entry) =>
        entry.domains.some((domain) => hostnameMatchesDomain(hostCandidate, domain)),
      );
    }
  }

  return undefined;
}

/**
 * Searches curated apps by URL domain, name, alias (English/Chinese), id, or description.
 */
export function searchCuratedApps(
  query: string,
  catalog: readonly CuratedAppCatalogEntry[] = getActiveCuratedAppCatalog(),
): CuratedAppCatalogEntry[] {
  const trimmed = query.trim();
  if (!trimmed) return [...catalog];

  const urlMatched = matchCuratedAppsByUrls(trimmed, catalog);
  const scored = new Map<string, { entry: CuratedAppCatalogEntry; score: number }>();
  for (const entry of urlMatched) {
    scored.set(entry.id, { entry, score: 100 });
  }

  const lower = trimmed.toLowerCase();
  const squashed = squashLookupKey(trimmed);
  const tokens = lower.split(/[\s,，。；;]+/).filter(Boolean);

  for (const entry of catalog) {
    let score = scored.get(entry.id)?.score ?? 0;
    const idLower = entry.id.toLowerCase();
    const nameLower = entry.name.toLowerCase();
    const nameZhLower = entry.nameZh?.toLowerCase() ?? "";
    const aliasesLower = entry.aliases.map((a) => a.toLowerCase());
    const descLower = `${entry.description} ${entry.descriptionZh ?? ""}`.toLowerCase();

    if (
      idLower === lower ||
      nameLower === lower ||
      nameZhLower === lower ||
      aliasesLower.includes(lower)
    ) {
      score = Math.max(score, 90);
    } else if (
      squashed &&
      (squashLookupKey(entry.id) === squashed ||
        squashLookupKey(entry.name) === squashed ||
        (entry.nameZh ? squashLookupKey(entry.nameZh) === squashed : false) ||
        entry.aliases.some((a) => squashLookupKey(a) === squashed))
    ) {
      score = Math.max(score, 85);
    } else if (
      nameLower.includes(lower) ||
      nameZhLower.includes(lower) ||
      idLower.includes(lower) ||
      aliasesLower.some((a) => a.includes(lower) || lower.includes(a))
    ) {
      score = Math.max(score, 60);
    } else if (
      entry.domains.some((d) => lower.includes(d) || d.includes(lower)) ||
      descLower.includes(lower)
    ) {
      score = Math.max(score, 40);
    } else if (tokens.length > 0) {
      const tokenHits = tokens.filter(
        (token) =>
          token.length >= 2 &&
          (nameLower.includes(token) ||
            nameZhLower.includes(token) ||
            idLower.includes(token) ||
            aliasesLower.some((a) => a.includes(token) || token.includes(a)) ||
            entry.domains.some((d) => token.includes(d) || d.includes(token)) ||
            descLower.includes(token)),
      ).length;
      if (tokenHits > 0) {
        score = Math.max(score, 20 + tokenHits * 10);
      }
    }

    if (score > 0) {
      scored.set(entry.id, { entry, score });
    }
  }

  return [...scored.values()].sort((a, b) => b.score - a.score).map((item) => item.entry);
}
