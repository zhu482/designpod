import { useLingui } from "@lingui/react/macro";
import type { LucideIcon as PhosphorIcon } from "lucide-react";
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
  Frame as FigmaIcon,
  Gauge,
  Settings as GearSix,
  Globe,
  HardDrive as HardDrives,
  KeyRound as Key,
  Palette,
  Plug,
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

export type SettingsNavScope = "global" | "workspace";
export type SettingsNavGroup = "global_ai" | "workspace" | "personal" | "device";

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
  "bot-defaults",
  "personality",
  "memory",
  "browser-profiles",
  "sites",
  "messaging",
  "wallet",
  "members",
  "audit-log",
  "storage",
  "migration",
  "space",
  "spaces",
  "organization",
]);

const SECTION_ALIASES: Partial<Record<SettingsSection, SettingsSection>> = {
  personality: "bot-defaults",
  space: "workspace-general",
  spaces: "workspace-general",
  organization: "workspace-general",
};

export function normalizeSettingsSection(section: SettingsSection): SettingsSection {
  return SECTION_ALIASES[section] ?? section;
}

export function settingsScopeForSection(section: SettingsSection): SettingsNavScope {
  const normalized = normalizeSettingsSection(section);
  return WORKSPACE_SECTIONS.has(normalized) || WORKSPACE_SECTIONS.has(section)
    ? "workspace"
    : "global";
}

/** Unified 4-block settings navigation: Global AI -> Workspace -> Personal -> Device. */
export function useSettingsNavItems(available: {
  messaging: boolean;
  wallet: boolean;
  computer: boolean;
  billing: boolean;
  updates: boolean;
}): SettingsNavItem[] {
  const { t } = useLingui();

  return [
    // 1. Global · AI & Security
    {
      id: "models",
      label: t`Providers`,
      icon: Cpu,
      scope: "global",
      group: "global_ai",
      description: t`Which LLMs your bots use.`,
      keywords: ["服务商", "模型", "生图", "视频", "音乐", "llm", "provider", "key", "models"],
    },
    {
      id: "voice",
      label: t`Voice`,
      icon: SpeakerHigh,
      scope: "global",
      group: "global_ai",
      description: t`Calls, dictation, and replies read aloud.`,
      keywords: ["语音", "朗读", "听写", "通话"],
    },
    {
      id: "confirmations",
      label: t`Approvals`,
      icon: ShieldCheck,
      scope: "global",
      group: "global_ai",
      description: t`When bots check with you before acting.`,
      keywords: ["权限", "审批", "确认", "approvals", "permissions"],
    },
    {
      id: "vault",
      label: t`Vault`,
      icon: Key,
      scope: "global",
      group: "global_ai",
      description: t`Logins and keys your bots can use.`,
      keywords: ["保险库", "密钥", "密码", "凭据", "vault"],
    },
    {
      id: "api-mcp",
      label: t`API & MCP`,
      icon: Plug,
      scope: "global",
      group: "global_ai",
      description: t`Connect Claude Code, Cursor, Codex, or scripts to Open DesignBot via MCP and API keys.`,
      keywords: [
        "mcp",
        "api",
        "key",
        "密钥",
        "接入",
        "claude code",
        "cursor",
        "codex",
        "stdio",
        "http",
        "客户端",
      ],
    },
    {
      id: "figma",
      label: t`Figma`,
      icon: FigmaIcon,
      scope: "global",
      group: "global_ai",
      description: t`Connect a Figma token so pasted frames and links look exactly like Figma.`,
      keywords: ["figma", "design", "token", "paste", "svg"],
    },

    // 2. Workspace (scoped to active workspace)
    {
      id: "workspace-general",
      label: t`Workspace Overview`,
      icon: GearSix,
      scope: "workspace",
      group: "workspace",
      description: t`Manage workspace name, deletion, and optional voice/approvals/vault overrides.`,
      keywords: ["通用", "组织", "工作区", "概览", "名称", "覆盖", "organization", "space"],
    },
    {
      id: "bot-defaults",
      label: t`Bot defaults`,
      icon: SlidersHorizontal,
      scope: "workspace",
      group: "workspace",
      description: t`Configure per-workspace default models, writing style, global instructions and finish notifications.`,
      keywords: [
        "助手默认值",
        "默认模型",
        "模型配置",
        "model",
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
      label: t`Memory`,
      icon: Brain,
      scope: "workspace",
      group: "workspace",
      description: t`What your bots remember between chats.`,
      keywords: ["记忆", "知识", "memory"],
    },
    {
      id: "messaging",
      label: t`Messaging`,
      icon: ChatCircle,
      scope: "workspace",
      group: "workspace",
      description: t`Connect Feishu, DingTalk, WeCom, Slack, Telegram or webhooks for workflow notifications.`,
      keywords: ["通知", "消息", "渠道", "飞书", "钉钉", "企微", "slack", "telegram", "webhook"],
    },
    {
      id: "browser-profiles",
      label: t`Browser profiles`,
      icon: Globe,
      scope: "workspace",
      group: "workspace",
      description: t`Browser session isolation, cookie persistence and trusted sites.`,
      keywords: ["浏览器", "配置文件", "cookie", "可信站点", "browser"],
    },
    {
      id: "members",
      label: t`Members`,
      icon: Users,
      scope: "workspace",
      group: "workspace",
      description: t`Manage members and invitations.`,
      keywords: ["成员", "邀请", "团队", "members", "invite"],
    },
    {
      id: "audit-log",
      label: t`Audit log`,
      icon: ClipboardText,
      scope: "workspace",
      group: "workspace",
      description: t`Activity log and exportable audit events.`,
      keywords: ["审计", "日志", "操作记录", "audit"],
    },
    {
      id: "storage",
      label: t`Storage`,
      icon: HardDrives,
      scope: "workspace",
      group: "workspace",
      description: t`Monitor active runs, disk usage breakdown and largest chats.`,
      keywords: ["存储", "磁盘", "空间", "后台进程", "最大对话", "storage", "disk"],
    },
    {
      id: "migration",
      label: t`Import & Migration`,
      icon: ArrowsLeftRight,
      scope: "workspace",
      group: "workspace",
      description: t`Import agents from other apps, or export and restore full workspace backups.`,
      keywords: ["导入", "迁移", "导出", "备份", "恢复", "import", "migration", "export"],
    },
    ...(available.wallet
      ? [
          {
            id: "wallet" as const,
            label: t`Wallet`,
            icon: Wallet,
            scope: "workspace" as const,
            group: "workspace" as const,
            description: t`Where your bots pay from.`,
            keywords: ["钱包", "支付"],
          },
        ]
      : []),

    // 3. Personal & Preferences
    {
      id: "general",
      label: t`General`,
      icon: GearSix,
      scope: "global",
      group: "personal",
      description: t`Manage send shortcuts, message layout, and external link safety.`,
      keywords: ["发送", "enter", "排序", "未读", "消息操作", "外链", "对话", "chat", "sort"],
    },
    {
      id: "appearance",
      label: t`Appearance`,
      icon: Palette,
      scope: "global",
      group: "personal",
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
      label: t`Notifications`,
      icon: Bell,
      scope: "global",
      group: "personal",
      keywords: ["提醒", "声音", "提示音", "免打扰", "dnd", "sound", "alerts"],
    },
    {
      id: "profile",
      label: t`Profile`,
      icon: User,
      scope: "global",
      group: "personal",
      keywords: ["头像", "avatar", "姓名", "邮箱", "密码", "passkey", "删除账号", "security"],
    },
    {
      id: "usage",
      label: t`Usage`,
      icon: Gauge,
      scope: "global",
      group: "personal",
      description: t`View model quota usage, token breakdown, and daily cost trends.`,
      keywords: ["用量", "额度", "token", "账单"],
    },
    ...(available.billing
      ? [
          {
            id: "billing" as const,
            label: t`Billing`,
            icon: CreditCard,
            scope: "global" as const,
            group: "personal" as const,
            keywords: ["账单", "订阅", "付款"],
          },
        ]
      : []),

    // 4. Device & System
    {
      id: "app-behavior",
      label: t`App behavior`,
      icon: Power,
      scope: "global",
      group: "device",
      description: t`Configure launch at login, shortcuts, and background tray behavior.`,
      keywords: ["开机", "自启", "托盘", "快捷键", "外链", "浏览器", "launch", "tray", "shortcut"],
    },
    {
      id: "agent-dock",
      label: t`Agent dock`,
      icon: SidebarSimple,
      scope: "global",
      group: "device",
      description: t`Configure the multi-bot screen-edge dock and quick-toggle shortcut.`,
      keywords: ["停靠栏", "侧边", "浮层", "悬浮", "dock", "floating"],
    },
    {
      id: "screenshot",
      label: t`Screenshot`,
      icon: Camera,
      scope: "global",
      group: "device",
      description: t`Configure global screenshot shortcuts, quick annotations, and AI or library actions.`,
      keywords: ["截图", "截屏", "标注", "快捷键", "发给ai", "资料库", "screenshot", "capture"],
    },
    {
      id: "computer",
      label: t`Computer Use`,
      icon: CursorClick,
      scope: "global",
      group: "device",
      description: t`Manage desktop input permissions, safety approvals, and paired computers.`,
      keywords: ["电脑", "computer use", "沙盒", "设备", "权限"],
    },
    {
      id: "updates",
      label: t`Updates`,
      icon: CloudArrowDown,
      scope: "global",
      group: "device",
      description: t`Manage update channels, automatic downloads, and restart behavior.`,
      keywords: ["更新", "版本", "通道", "beta", "update"],
    },
  ];
}
