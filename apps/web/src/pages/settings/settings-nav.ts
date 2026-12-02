import { useLingui } from "@lingui/react/macro";
import {
  ArrowLeftRight,
  Bell,
  Brain,
  Camera,
  ClipboardList,
  CloudDownload,
  Cpu,
  CreditCard,
  FlaskConical,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  LayoutGrid,
  MessageCircle,
  Monitor,
  MousePointer2,
  Palette,
  PanelRight,
  Power,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  User,
  Users,
  Volume2,
  Wallet,
} from "lucide-react";
import type { ComponentType } from "react";
import type { SettingsSection } from "../shell/shell-overlay-url";

export type SettingsNavScope = "personal" | "workspace";
export type SettingsNavGroup =
  | "core"
  | "account"
  | "device"
  | "workspace_top"
  | "workspace_bots"
  | "workspace_people"
  | "workspace_system";

export type SettingsNavItem = {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  scope: SettingsNavScope;
  group: SettingsNavGroup;
  /** One line under the page title, only where the name alone does not say what the page is for. */
  description?: string;
  /** Extra search terms matched in the sidebar filter. */
  keywords?: readonly string[];
};

const WORKSPACE_SECTIONS = new Set<SettingsSection>([
  "workspace-general",
  "models",
  "personality",
  "bot-defaults",
  "memory",
  "vault",
  "browser-profiles",
  "sites",
  "messaging",
  "wallet",
  "members",
  "confirmations",
  "audit-log",
  "storage",
  "remote-desktop",
  "migration",
  "spaces",
  "space",
  "organization",
  "labs",
]);

export function settingsScopeForSection(section: SettingsSection): SettingsNavScope {
  return WORKSPACE_SECTIONS.has(section) ? "workspace" : "personal";
}

/** The settings sections this deployment offers, grouped into Personal Settings and Workspace Settings. */
export function useSettingsNavItems(available: {
  messaging: boolean;
  wallet: boolean;
  computer: boolean;
  billing: boolean;
  updates: boolean;
  labs: boolean;
}): SettingsNavItem[] {
  const { t, i18n } = useLingui();
  const isZh = i18n.locale.startsWith("zh");

  return [
    // Personal · Core
    {
      id: "general",
      label: isZh ? "通用" : t`General`,
      icon: Settings,
      scope: "personal",
      group: "core",
      description: isZh ? "管理对话发送方式、消息布局及外部链接安全策略。" : undefined,
      keywords: ["发送", "enter", "排序", "未读", "消息操作", "外链", "对话", "chat", "sort"],
    },
    {
      id: "appearance",
      label: isZh ? "外观" : "Appearance",
      icon: Palette,
      scope: "personal",
      group: "core",
      keywords: [
        "主题",
        "深色",
        "浅色",
        "密度",
        "图标",
        "头像",
        "语言",
        "时区",
        "theme",
        "language",
      ],
    },
    {
      id: "notifications",
      label: isZh ? "通知" : "Notifications",
      icon: Bell,
      scope: "personal",
      group: "core",
      keywords: ["提醒", "声音", "提示音", "免打扰", "dnd", "sound", "alerts"],
    },
    {
      id: "voice",
      label: isZh ? "语音" : t`Voice`,
      icon: Volume2,
      scope: "personal",
      group: "core",
      description: t`Calls, dictation, and replies read aloud.`,
      keywords: ["语音", "朗读", "听写", "通话"],
    },

    // Personal · Account
    {
      id: "profile",
      label: isZh ? "个人资料" : "Profile",
      icon: User,
      scope: "personal",
      group: "account",
      keywords: ["姓名", "邮箱", "密码", "passkey", "api", "导入", "导出", "删除账号", "security"],
    },
    {
      id: "usage",
      label: isZh ? "用量" : t`Usage`,
      icon: Gauge,
      scope: "personal",
      group: "account",
      description: isZh ? "查看模型配额消耗、Token 明细与每日费用趋势。" : undefined,
      keywords: ["用量", "额度", "token", "账单"],
    },
    ...(available.billing
      ? [
          {
            id: "billing" as const,
            label: isZh ? "账单" : t`Billing`,
            icon: CreditCard,
            scope: "personal" as const,
            group: "account" as const,
            keywords: ["账单", "订阅", "付款"],
          },
        ]
      : []),

    // Personal · This Computer
    {
      id: "app-behavior",
      label: isZh ? "应用行为" : "App behavior",
      icon: Power,
      scope: "personal",
      group: "device",
      description: isZh ? "设置开机启动、快捷键与后台驻留策略。" : undefined,
      keywords: ["开机", "自启", "托盘", "快捷键", "外链", "浏览器", "launch", "tray", "shortcut"],
    },
    {
      id: "agent-dock",
      label: isZh ? "智能体停靠栏" : "Agent dock",
      icon: PanelRight,
      scope: "personal",
      group: "device",
      description: isZh ? "配置屏幕边缘多助手停靠条与快速呼出快捷键。" : undefined,
      keywords: ["停靠栏", "侧边", "浮层", "悬浮", "dock", "floating"],
    },
    {
      id: "screenshot",
      label: isZh ? "截图" : "Screenshot",
      icon: Camera,
      scope: "personal",
      group: "device",
      description: isZh ? "配置全局截图快捷键、框选标注及发给 AI / 存资料库联动。" : undefined,
      keywords: ["截图", "截屏", "标注", "快捷键", "发给ai", "资料库", "screenshot", "capture"],
    },
    {
      id: "computer",
      label: "Computer Use",
      icon: MousePointer2,
      scope: "personal",
      group: "device",
      description: isZh ? "管理桌面键鼠操作授权、安全确认与关联电脑。" : undefined,
      keywords: ["电脑", "computer use", "沙盒", "设备", "权限"],
    },
    {
      id: "updates",
      label: isZh ? "更新" : t`Updates`,
      icon: CloudDownload,
      scope: "personal",
      group: "device",
      description: isZh ? "管理版本更新通道、自动下载与重启安装策略。" : undefined,
      keywords: ["更新", "版本", "通道", "beta", "update"],
    },

    // Workspace · Top (mirrors LOOM NEXT unheaded top group: 通用 / 服务商 / 个性)
    {
      id: "workspace-general",
      label: isZh ? "通用" : t`General`,
      icon: Settings,
      scope: "workspace",
      group: "workspace_top",
      description: isZh
        ? "管理当前组织名称与旗下彼此隔离的创作空间。"
        : "Manage workspace identity and isolated Spaces.",
      keywords: ["通用", "组织", "空间", "工作区", "spaces", "organization"],
    },
    {
      id: "models",
      label: isZh ? "服务商" : "Providers",
      icon: Cpu,
      scope: "workspace",
      group: "workspace_top",
      description: isZh
        ? "配置默认 AI 服务商、主模型与生图生视频能力。"
        : t`Which LLMs your bots use.`,
      keywords: ["服务商", "模型", "llm", "provider", "key", "models"],
    },
    {
      id: "personality",
      label: isZh ? "个性" : "Personality",
      icon: Smile,
      scope: "workspace",
      group: "workspace_top",
      description: isZh
        ? "设定整个工作区共用的表达语气、输出风格与通用指令。"
        : "Workspace-wide tone, verbosity, language and shared instructions.",
      keywords: ["个性", "风格", "语气", "人设", "性格", "personality", "tone"],
    },

    // Workspace · Assistants (助手)
    {
      id: "bot-defaults",
      label: isZh ? "助手默认值" : "Bot defaults",
      icon: SlidersHorizontal,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "配置新建助手默认套用的对话模式、沙盒环境与起始指令。"
        : "Default reply mode, computer sandbox and instructions for new bots.",
      keywords: ["助手默认值", "默认", "新建助手", "bot defaults"],
    },
    {
      id: "memory",
      label: isZh ? "记忆" : t`Memory`,
      icon: Brain,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "管理助手跨对话沉淀的共享知识与上下文。"
        : t`What your bots remember between chats.`,
      keywords: ["记忆", "知识", "memory"],
    },
    {
      id: "vault",
      label: isZh ? "保险库" : t`Vault`,
      icon: KeyRound,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "安全存放助手可调用的登录态与 API 凭据。"
        : t`Logins and keys your bots can use.`,
      keywords: ["保险库", "密钥", "密码", "凭据", "vault"],
    },
    {
      id: "browser-profiles",
      label: isZh ? "浏览器配置文件" : "Browser profiles",
      icon: Globe,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "控制网页任务会话隔离方式、Cookie 留存与可信外链域名。"
        : "Browser session isolation, cookie persistence and trusted sites.",
      keywords: ["浏览器", "配置文件", "cookie", "可信站点", "browser"],
    },
    {
      id: "sites",
      label: isZh ? "站点" : "Sites",
      icon: LayoutGrid,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "查看助手生成的交互页面、访问权限与分享链接。"
        : "Hosted pages, visibility and share links.",
      keywords: ["站点", "页面", "发布", "分享", "sites", "pages"],
    },
    {
      id: "messaging",
      label: isZh ? "消息渠道" : t`Messaging`,
      icon: MessageCircle,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "连接飞书、钉钉、企微、Slack、Telegram 等通讯软件，供工作流通知与对话使用。"
        : t`Chat with your bots from other apps.`,
      keywords: ["消息", "渠道", "飞书", "钉钉", "企微", "slack", "telegram", "webhook"],
    },
    ...(available.wallet
      ? [
          {
            id: "wallet" as const,
            label: isZh ? "支付钱包" : t`Wallet`,
            icon: Wallet,
            scope: "workspace" as const,
            group: "workspace_bots" as const,
            description: isZh
              ? "助手代表工作区发起支付时的资金来源。"
              : t`Where your bots pay from.`,
            keywords: ["钱包", "支付"],
          },
        ]
      : []),

    // Workspace · People (人员)
    {
      id: "members",
      label: isZh ? "成员" : "Members",
      icon: Users,
      scope: "workspace",
      group: "workspace_people",
      description: isZh
        ? "管理工作区/组织成员名单、角色分工与邀请链接。"
        : "Manage members and invitations.",
      keywords: ["成员", "邀请", "团队", "members", "invite"],
    },
    {
      id: "confirmations",
      label: isZh ? "权限" : t`Approvals`,
      icon: ShieldCheck,
      scope: "workspace",
      group: "workspace_people",
      description: isZh
        ? "设置助手执行关键动作前何时向你请求确认。"
        : t`When bots check with you before acting.`,
      keywords: ["权限", "审批", "确认", "approvals", "permissions"],
    },
    {
      id: "audit-log",
      label: isZh ? "审计日志" : "Audit log",
      icon: ClipboardList,
      scope: "workspace",
      group: "workspace_people",
      description: isZh
        ? "查看组织与工作区内的关键操作轨迹并导出审计记录。"
        : "Activity log and exportable audit events.",
      keywords: ["审计", "日志", "操作记录", "audit"],
    },

    // Workspace · System (工作区 / 服务器对位组)
    {
      id: "storage",
      label: isZh ? "存储" : "Storage",
      icon: HardDrive,
      scope: "workspace",
      group: "workspace_system",
      description: isZh
        ? "监控后台运行任务、各助手磁盘占用分布及最大对话。"
        : "Monitor active runs, disk usage breakdown and largest chats.",
      keywords: ["存储", "磁盘", "空间", "后台进程", "最大对话", "storage", "disk"],
    },
    {
      id: "remote-desktop",
      label: isZh ? "远程桌面" : "Remote desktop",
      icon: Monitor,
      scope: "workspace",
      group: "workspace_system",
      description: isZh
        ? "管理云端沙盒规格、关联电脑与远程主机连接。"
        : "Cloud computers, paired devices and remote host connections.",
      keywords: ["远程桌面", "沙盒", "云端电脑", "remote", "computer"],
    },
    {
      id: "migration",
      label: isZh ? "导入与迁移" : "Import & Migration",
      icon: ArrowLeftRight,
      scope: "workspace",
      group: "workspace_system",
      description: isZh
        ? "导入其他应用智能体，或导出与恢复工作区完整备份包。"
        : "Import agents from other apps, or export and restore full workspace backups.",
      keywords: ["导入", "迁移", "导出", "备份", "恢复", "import", "migration", "export"],
    },
    ...(available.labs
      ? [
          {
            id: "labs" as const,
            label: isZh ? "实验性" : t`Labs`,
            icon: FlaskConical,
            scope: "workspace" as const,
            group: "workspace_system" as const,
            keywords: ["实验性", "实验室", "labs"],
          },
        ]
      : []),
  ];
}
