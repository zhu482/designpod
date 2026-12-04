import { useLingui } from "@lingui/react/macro";
import {
  ArrowLeftRight as ArrowsLeftRight,
  Bell,
  Brain,
  Camera,
  MessageCircle as ChatCircle,
  ClipboardList as ClipboardText,
  CloudDownload as CloudArrowDown,
  Cpu,
  CreditCard,
  MousePointerClick as CursorClick,
  Gauge,
  Settings as GearSix,
  Globe,
  HardDrive as HardDrives,
  type LucideIcon as PhosphorIcon,
  KeyRound as Key,
  Palette,
  Power,
  ShieldCheck,
  PanelRight as SidebarSimple,
  SlidersHorizontal,
  Volume2 as SpeakerHigh,
  User,
  Users,
  Wallet,
} from "lucide-react";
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
  icon: PhosphorIcon;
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
      icon: GearSix,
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
      icon: SpeakerHigh,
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
      icon: SidebarSimple,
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
      icon: CursorClick,
      scope: "personal",
      group: "device",
      description: isZh ? "管理桌面键鼠操作授权、安全确认与关联电脑。" : undefined,
      keywords: ["电脑", "computer use", "沙盒", "设备", "权限"],
    },
    {
      id: "updates",
      label: isZh ? "更新" : t`Updates`,
      icon: CloudArrowDown,
      scope: "personal",
      group: "device",
      description: isZh ? "管理版本更新通道、自动下载与重启安装策略。" : undefined,
      keywords: ["更新", "版本", "通道", "beta", "update"],
    },

    // Workspace · Top (通用 / 服务商)
    {
      id: "workspace-general",
      label: isZh ? "通用" : t`General`,
      icon: GearSix,
      scope: "workspace",
      group: "workspace_top",
      description: isZh
        ? "管理当前工作区名称与基础信息。"
        : "Manage workspace name and basic settings.",
      keywords: ["通用", "组织", "工作区", "名称", "organization"],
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

    // Workspace · Assistants (助手)
    {
      id: "bot-defaults",
      label: isZh ? "助手默认值" : "Bot defaults",
      icon: SlidersHorizontal,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "配置助手共用的表达风格、默认语言、全局指令与任务完成提醒。"
        : "Shared writing style, default language, global instructions and finish notifications.",
      keywords: [
        "助手默认值",
        "默认",
        "新建助手",
        "个性",
        "风格",
        "语气",
        "人设",
        "指令",
        "bot defaults",
        "personality",
      ],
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
      icon: Key,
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
      id: "messaging",
      label: isZh ? "通知渠道" : t`Messaging`,
      icon: ChatCircle,
      scope: "workspace",
      group: "workspace_bots",
      description: isZh
        ? "配置飞书、钉钉、企微、Slack、Telegram 与自定义 Webhook，供工作流发送通知。"
        : "Connect Feishu, DingTalk, WeCom, Slack, Telegram or webhooks for workflow notifications.",
      keywords: ["通知", "消息", "渠道", "飞书", "钉钉", "企微", "slack", "telegram", "webhook"],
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
      icon: ClipboardText,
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
      icon: HardDrives,
      scope: "workspace",
      group: "workspace_system",
      description: isZh
        ? "监控后台运行任务、各助手磁盘占用分布及最大对话。"
        : "Monitor active runs, disk usage breakdown and largest chats.",
      keywords: ["存储", "磁盘", "空间", "后台进程", "最大对话", "storage", "disk"],
    },
    {
      id: "migration",
      label: isZh ? "导入与迁移" : "Import & Migration",
      icon: ArrowsLeftRight,
      scope: "workspace",
      group: "workspace_system",
      description: isZh
        ? "导入其他应用智能体，或导出与恢复工作区完整备份包。"
        : "Import agents from other apps, or export and restore full workspace backups.",
      keywords: ["导入", "迁移", "导出", "备份", "恢复", "import", "migration", "export"],
    },
  ];
}
