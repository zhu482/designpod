/**
 * Unified App Component Kit & DESIGN.md Token Bridge.
 *
 * Bridges ANY unified DesignPod `DESIGN.md` (v6 `--surface-base`/`--ink-primary`/`--surface-accent`
 * OR compiler `--ds-background`/`--ds-surface`/`--ds-primary`) directly into the 16 headless
 * component primitives in `skills/dp-app-design/components/primitives.css` (`--bg`/`--surface`/`--fg`/`--accent`).
 *
 * Slices `primitives.css` strictly on demand ("能用几个用几个", zero artificial cap) so every
 * standard control inherits brand/reference tokens automatically while unreferenced components
 * never bloat the generation prompt.
 */

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { AppViewTypeId } from "@designpod/canvas-contracts/asset-taxonomy";
import { resolveAppDesignComponentsDir } from "./craft-directives.js";
import type { L1AppViewport } from "./l1-entry-router.js";

export type AppPrimitiveId =
  | "AppShell"
  | "PageHeader"
  | "Tabs"
  | "DataTable"
  | "FilterBar"
  | "BulkActionBar"
  | "StatStrip"
  | "Button"
  | "FieldControl"
  | "FormSection"
  | "SelectionControl"
  | "StatusBadge"
  | "SlideOverDrawer"
  | "ConfirmModal"
  | "PopoverMenu"
  | "FeedbackKit";

/**
 * 25-line deterministic CSS Token Bridge:
 * Maps unified v6 DESIGN.md tokens (`--surface-*`, `--ink-*`, `--hairline`, `--radius-base`)
 * and compiled `tokens.css` tokens (`--ds-*`) seamlessly into the 16 headless component primitives.
 * Brand DESIGN.md tokens always win; neutral fallbacks guarantee clean rendering when skinning
 * directly from a reference image.
 */
export const APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS = `:root, [data-ui-surface="software-app"] {
  --bg: var(--surface-base, var(--ds-background, #ffffff));
  --surface: var(--surface-subtle, var(--ds-surface, var(--ds-surface-container, #ffffff)));
  --surface-warm: var(--ds-surface-container-low, color-mix(in oklab, var(--bg) 96%, var(--fg) 4%));
  --fg: var(--ink-primary, var(--ds-on-background, var(--ds-on-surface, #111827)));
  --fg-2: color-mix(in oklab, var(--fg) 80%, var(--bg));
  --muted: var(--ink-muted, var(--ds-on-surface-variant, color-mix(in oklab, var(--fg) 56%, var(--bg))));
  --meta: color-mix(in oklab, var(--fg) 44%, var(--bg));
  --border: var(--hairline, var(--ds-outline-variant, var(--ds-outline, color-mix(in oklab, var(--fg) 12%, transparent))));
  --border-soft: color-mix(in oklab, var(--border) 55%, transparent);
  --accent: var(--surface-accent, var(--ds-primary, var(--ds-brand-accent, #111827)));
  --accent-on: var(--ink-on-accent, var(--ds-on-primary, #ffffff));
  --accent-hover: color-mix(in oklab, var(--accent), black 8%);
  --accent-active: color-mix(in oklab, var(--accent), black 14%);
  --success: var(--ds-success, #15803d);
  --warn: var(--ds-warning, #b45309);
  --danger: var(--ds-error, #dc2626);
  --font-display: var(--loom-font-display, Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  --font-body: var(--loom-font-body, Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  --font-mono: var(--loom-font-mono, ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace);
  --text-xs: 11px; --text-sm: 13px; --text-base: 14px; --text-lg: 15px; --text-xl: 18px; --text-2xl: 22px; --text-3xl: 28px; --text-4xl: 34px;
  --leading-body: 1.5; --leading-tight: 1.25; --tracking-display: -0.02em;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-5: 20px; --space-6: 24px; --space-8: 32px; --space-12: 48px;
  --radius-sm: var(--ds-radius-sm, 6px);
  --radius-md: var(--radius-base, var(--ds-radius-md, 8px));
  --radius-lg: var(--ds-radius-lg, 12px);
  --radius-pill: 9999px;
  --elev-flat: none;
  --elev-ring: 0 0 0 1px var(--border);
  --elev-raised: 0 8px 24px color-mix(in oklab, var(--fg), transparent 90%);
  --focus-ring: 0 0 0 3px color-mix(in oklab, var(--accent), transparent 78%);
  --motion-fast: 140ms; --motion-base: 200ms;
  --ease-standard: var(--ease-editorial, cubic-bezier(0.22, 1, 0.36, 1));
}`;

const HEADER_NAME_TO_ID: Readonly<Record<string, AppPrimitiveId>> = {
  AppShell: "AppShell",
  PageHeader: "PageHeader",
  "Tabs / SplitPane": "Tabs",
  Tabs: "Tabs",
  DataTable: "DataTable",
  FilterBar: "FilterBar",
  BulkActionBar: "BulkActionBar",
  StatStrip: "StatStrip",
  Button: "Button",
  FieldControl: "FieldControl",
  FormSection: "FormSection",
  SelectionControl: "SelectionControl",
  StatusBadge: "StatusBadge",
  SlideOverDrawer: "SlideOverDrawer",
  ConfirmModal: "ConfirmModal",
  PopoverMenu: "PopoverMenu",
  FeedbackKit: "FeedbackKit",
};

interface ParsedPrimitivesCatalog {
  readonly mtimeMs: number;
  readonly baseCss: string;
  readonly sections: ReadonlyMap<AppPrimitiveId, string>;
}

const parsedPrimitivesCache = new Map<string, ParsedPrimitivesCatalog>();

function parsePrimitivesCss(raw: string): Omit<ParsedPrimitivesCatalog, "mtimeMs"> {
  const headerRe = /^\/\*\s*─+\s*\d+\.\s*([^\n─]+?)\s*─*\s*\*\/$/gm;
  const matches = Array.from(raw.matchAll(headerRe));
  if (matches.length === 0) {
    return { baseCss: raw.trim(), sections: new Map() };
  }
  const firstIdx = matches[0]!.index ?? 0;
  const baseCss = raw.slice(0, firstIdx).trim();
  const sections = new Map<AppPrimitiveId, string>();
  for (let i = 0; i < matches.length; i += 1) {
    const cur = matches[i]!;
    const start = cur.index ?? 0;
    const end = i + 1 < matches.length ? (matches[i + 1]!.index ?? raw.length) : raw.length;
    const rawName = (cur[1] ?? "").trim();
    const id = HEADER_NAME_TO_ID[rawName];
    if (id) {
      sections.set(id, raw.slice(start, end).trim());
    }
  }
  return { baseCss, sections };
}

function loadParsedPrimitivesCatalog(componentsDirOverride?: string): ParsedPrimitivesCatalog | undefined {
  const dir = componentsDirOverride ?? resolveAppDesignComponentsDir();
  if (!dir) return undefined;
  const absPath = join(dir, "primitives.css");
  try {
    const stat = statSync(absPath);
    const cached = parsedPrimitivesCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached;
    const raw = readFileSync(absPath, "utf8");
    const parsed = { mtimeMs: stat.mtimeMs, ...parsePrimitivesCss(raw) };
    parsedPrimitivesCache.set(absPath, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

const VIEW_TYPE_DEFAULT_COMPONENTS: Readonly<Record<AppViewTypeId, readonly AppPrimitiveId[]>> = {
  "dashboard-overview": [
    "AppShell",
    "PageHeader",
    "StatStrip",
    "Tabs",
    "FilterBar",
    "StatusBadge",
    "SlideOverDrawer",
    "Button",
    "FeedbackKit",
  ],
  "analytics-dataviz": [
    "AppShell",
    "PageHeader",
    "StatStrip",
    "Tabs",
    "FilterBar",
    "DataTable",
    "StatusBadge",
    "Button",
    "FeedbackKit",
  ],
  "table-list": [
    "AppShell",
    "PageHeader",
    "FilterBar",
    "DataTable",
    "BulkActionBar",
    "SelectionControl",
    "StatusBadge",
    "SlideOverDrawer",
    "ConfirmModal",
    "Button",
    "FieldControl",
    "FeedbackKit",
  ],
  "kanban-schedule": [
    "AppShell",
    "PageHeader",
    "Tabs",
    "FilterBar",
    "StatusBadge",
    "SlideOverDrawer",
    "Button",
    "FieldControl",
    "FeedbackKit",
  ],
  "ai-copilot": [
    "AppShell",
    "PageHeader",
    "Tabs",
    "Button",
    "FieldControl",
    "StatusBadge",
    "PopoverMenu",
    "FeedbackKit",
  ],
  "editor-canvas": [
    "AppShell",
    "Tabs",
    "Button",
    "FieldControl",
    "PopoverMenu",
    "StatusBadge",
    "FeedbackKit",
  ],
  "media-stage": ["Button", "Tabs", "SlideOverDrawer", "StatusBadge", "FeedbackKit"],
  "settings-form": [
    "AppShell",
    "PageHeader",
    "Tabs",
    "FormSection",
    "FieldControl",
    "SelectionControl",
    "Button",
    "ConfirmModal",
    "StatusBadge",
    "FeedbackKit",
  ],
  "auth-paywall": ["Button", "FieldControl", "SelectionControl", "StatusBadge", "FeedbackKit"],
};

const COMPONENT_SIGNAL_PATTERNS: ReadonlyArray<readonly [AppPrimitiveId, RegExp]> = [
  ["AppShell", /(?:侧边栏|侧栏|导航栏|工作台|后台|控制台|sidebar|app\s*shell|topbar)/i],
  ["PageHeader", /(?:页头|面包屑|标题栏|主操作|page\s*header|breadcrumb)/i],
  ["Tabs", /(?:标签页|页签|分段|切换|分栏|tab|segmented|split\s*pane)/i],
  ["DataTable", /(?:表格|列表|明细|订单|工单|账单|库存|对账|table|ledger|grid\s*list|rows)/i],
  ["FilterBar", /(?:筛选|搜索|过滤|检索|芯片|filter|search|⌘k|query)/i],
  ["BulkActionBar", /(?:批量|多选|勾选|批处理|bulk\s*action|batch)/i],
  ["StatStrip", /(?:kpi|指标|统计|概览|体征|数据卡|营收|metric|stat\s*card)/i],
  ["FieldControl", /(?:输入|表单|搜索框|编辑|新建|创建|配置|input|form|textarea|field)/i],
  ["FormSection", /(?:设置|表单分组|权限配置|参数配置|账号信息|settings|form\s*section)/i],
  ["SelectionControl", /(?:开关|复选|单选|勾选|切换按钮|switch|toggle|checkbox|radio)/i],
  ["StatusBadge", /(?:状态|标签|徽章|优先级|进度|status|badge|pill|tag)/i],
  ["SlideOverDrawer", /(?:抽屉|详情|侧滑|检视器|审批流|操作日志|drawer|inspector|slide[- ]?over|detail)/i],
  ["ConfirmModal", /(?:弹窗|确认|删除|新建弹窗|模态|modal|dialog|confirm)/i],
  ["PopoverMenu", /(?:更多菜单|右键|下拉菜单|浮层菜单|popover|context\s*menu|action\s*menu)/i],
  ["FeedbackKit", /(?:提示|空态|空状态|通知|加载|toast|empty\s*state|skeleton)/i],
];

const CANONICAL_ORDER: readonly AppPrimitiveId[] = [
  "AppShell",
  "PageHeader",
  "Tabs",
  "DataTable",
  "FilterBar",
  "BulkActionBar",
  "StatStrip",
  "Button",
  "FieldControl",
  "FormSection",
  "SelectionControl",
  "StatusBadge",
  "SlideOverDrawer",
  "ConfirmModal",
  "PopoverMenu",
  "FeedbackKit",
];

export interface SelectAppComponentsInput {
  readonly prompt: string;
  readonly title?: string | undefined;
  readonly viewport: L1AppViewport;
  readonly viewType?: AppViewTypeId | undefined;
  readonly referenceComponents?: readonly string[] | undefined;
}

/**
 * Selects ALL needed headless components strictly on demand ("能用几个用几个", zero fixed cap).
 * Mobile portrait views avoid heavy desktop sidebar/bulk-table chrome unless explicitly requested.
 */
export function selectNeededAppComponents(
  input: SelectAppComponentsInput,
): readonly AppPrimitiveId[] {
  const picked = new Set<AppPrimitiveId>(["Button", "FeedbackKit"]);
  const combined = `${input.title ?? ""}\n${input.prompt}\n${(input.referenceComponents ?? []).join(" ")}`;

  if (input.viewType && VIEW_TYPE_DEFAULT_COMPONENTS[input.viewType]) {
    for (const id of VIEW_TYPE_DEFAULT_COMPONENTS[input.viewType]) {
      // On mobile portrait, skip desktop sidebar AppShell & desktop DataTable/BulkActionBar unless asked
      if (
        input.viewport === "mobile" &&
        (id === "AppShell" || id === "DataTable" || id === "BulkActionBar")
      ) {
        continue;
      }
      picked.add(id);
    }
  } else if (input.viewport === "desktop") {
    picked.add("AppShell");
    picked.add("PageHeader");
  }

  for (const [id, re] of COMPONENT_SIGNAL_PATTERNS) {
    if (re.test(combined)) {
      if (input.viewport === "mobile" && id === "AppShell" && !/(?:侧边栏|侧栏|sidebar)/i.test(combined)) {
        continue;
      }
      picked.add(id);
    }
  }

  return CANONICAL_ORDER.filter((id) => picked.has(id));
}

export interface OnDemandAppComponentBundle {
  readonly selectedIds: readonly AppPrimitiveId[];
  readonly css: string;
  readonly promptBlock: string;
}

/**
 * Builds the exact Token Bridge + on-demand sliced `primitives.css` bundle for the active App turn.
 */
export function buildOnDemandAppComponentBundle(
  input: SelectAppComponentsInput & {
    readonly hasBoundDesignSystem?: boolean | undefined;
    readonly componentsDirOverride?: string | undefined;
  },
): OnDemandAppComponentBundle {
  const selectedIds = selectNeededAppComponents(input);
  const catalog = loadParsedPrimitivesCatalog(input.componentsDirOverride);

  const cssParts: string[] = [APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS];
  if (catalog) {
    if (catalog.baseCss) cssParts.push(catalog.baseCss);
    for (const id of selectedIds) {
      const sec = catalog.sections.get(id);
      if (sec) cssParts.push(sec);
    }
  }
  const css = cssParts.join("\n\n");

  const skinRule = input.hasBoundDesignSystem
    ? "1. **皮肤令牌（已绑定统一 DESIGN.md）**：原样保留已绑定规范的 `:root` 颜色、字体、圆角变量，下方「令牌桥接层」会自动把它们灌入全部标准组件——严禁手写硬编码色值覆盖品牌规范。"
    : "1. **皮肤令牌（以参考图为准）**：直接从所附参考图读取真实的底色、表面层级、文字阶梯、边框与强调色写入 `:root`（覆盖下方桥接变量即可），让全部标准组件一键吃进参考图皮肤。";

  const promptBlock = [
    `[L3 应用组件按需装配包 · 已切入 ${selectedIds.length} 个标准组件：${selectedIds.join(", ")}]`,
    skinRule,
    "2. **有组件直接拼**：凡命中上述标准组件的区域，直接复用下面按需切入的 CSS 与 `data-component=\"...\"` 语义结构（能用几个用几个，零重造轮子、零散写冲突样式）。",
    "3. **没组件按参考图手画（严禁乱发挥）**：组件库未覆盖的特色区（如液态玻璃悬浮控键、柔光微图表、人物羽化舞台、波形/拓扑图），标明 `data-component=\"Custom:<Name>\"` 并严格还原参考图的几何比例、光影材质与细节层级——参考图里没有的多余卡片框、角标或炫技效果绝不擅自加戏。",
    "```css",
    css,
    "```",
  ].join("\n");

  return { selectedIds, css, promptBlock };
}
