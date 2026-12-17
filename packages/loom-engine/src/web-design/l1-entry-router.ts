/**
 * L1 Unified Webpage Entry & Channel Router (Single Source of Truth).
 *
 * Consolidates 4 previously scattered Website-vs-App classifiers and 3 duplicated
 * hospitality polarity regexes into one pure, deterministic, sub-millisecond router
 * consumed uniformly by Chat (`run-tools-loom-artifact.ts`), Canvas Jobs
 * (`loom-canvas-artifact-jobs.ts`), L2 retrieval, L3 director, and L4/L5.
 */

import type {
  DesignSystemDepth,
  DesignSystemGranularity,
} from "@designpod/canvas-contracts/design-system";
import type { ReferenceStrategy } from "../reference-hub.js";

export type L1EntryChannel = "website" | "app-ui";
export type L1LegacyWebpageTrack = "c-side-showcase" | "b-side-admin" | "b-side-dashboard";

export type L1WebsiteInputCase =
  | "edit-existing"
  | "explicit-spec-or-url"
  | "user-reference-image"
  | "open-text";

export interface L1ChannelClassification {
  readonly channel: L1EntryChannel;
  readonly legacyTrack: L1LegacyWebpageTrack;
  readonly isAppUi: boolean;
  readonly isLightHospitalityDomain: boolean;
  readonly reason: string;
}

export interface L1WebpageRouteInput {
  readonly prompt: string;
  readonly title?: string | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly hasExistingHtml?: boolean | undefined;
  readonly editMode?: string | undefined;
  readonly hasExplicitDesignSystem?: boolean | undefined;
  readonly hasInheritedCanvasDesignSystem?: boolean | undefined;
  readonly hasUserLockedUpstreamDesignSpec?: boolean | undefined;
  readonly hasExplicitInspirationIds?: boolean | undefined;
  readonly hasSourceUrl?: boolean | undefined;
  readonly hasUserReferenceImages?: boolean | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly granularityHint?: DesignSystemGranularity | undefined;
  /** Process planner whitelist inputs */
  readonly requirePlanForPause?: boolean | undefined;
  readonly hasUserModifiedUpstreamProcess?: boolean | undefined;
  readonly hasActiveUpstreamProcessNodes?: boolean | undefined;
  readonly resolvedDesignSystemDepth?: DesignSystemDepth | undefined;
}

export interface L1WebpageRouteDecision {
  readonly channel: L1EntryChannel;
  readonly legacyTrack: L1LegacyWebpageTrack;
  readonly isAppUi: boolean;
  readonly isLightHospitalityDomain: boolean;
  readonly inputCase: L1WebsiteInputCase;
  readonly granularity: DesignSystemGranularity;
  /** Whether L1->L2 should run automatic catalog matching (false for edit/explicit/user-image/app-ui/off). */
  readonly shouldAutoMatchWebsiteSpec: boolean;
  /** Whether legacy screenshot web-inspiration search should run (skipped for Route A full specs and app-ui). */
  readonly shouldFetchLegacyWebRefs: boolean;
  /** Whether the heavyweight upstream process planner (45-95s LLM) should run. */
  readonly shouldRunProcessPlanner: boolean;
  readonly processPlannerReason: string;
  readonly reasons: readonly string[];
}

/**
 * Shared single-source-of-truth domain gate for light/warm hospitality & editorial domains.
 * Consumed by L1 routing, L2 polarity guard, L3 signature-FX guard, and motion recipes.
 */
export const LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE =
  /(?:咖啡|烘焙|面包|茶室|茶饮|餐饮|餐厅|甜品|民宿|酒店|画廊|陶艺|花艺|诊所|医疗|书店|建筑日光|coffee|cafe|roaster|bakery|tea\s*house|restaurant|hospitality|hotel|gallery|ceramic|pottery|florist|clinic|bookstore)/i;

const APP_DASHBOARD_SIGNAL_RE =
  /(?:仪表盘|监控台|监控大屏|数据看板|观测视图|实时监控|集群监控|指标看板|bi\s*看板|数据大屏|毛利测算|投放台|分析台|dashboard|telemetry|observability|analytics\s+panel|metrics\s+console|monitoring\s+ui|ops\s+console)/i;

const APP_ADMIN_WORKBENCH_SIGNAL_RE =
  /(?:b\s*端|后台管理|管理后台|管理系统|后台页面|运营后台|订单履约|库存调度|仓储|wms|erp|crm|oa\s*系统|工单系统|审批流|权限管理|数据表格|批量操作|调拨单|控制台页面|工作台|协作台|剪辑台|软件界面|应用界面|工作区|ai\s*副驾|编辑器|播放器|设置页|移动端\s*(?:app|应用|界面)|手机端|伴侣\s*app|app\s*(?:界面|ui|原型)|ios\b|android\b|mobile\s*(?:ui|app|screen)|saas\s*(?:工作台|应用|控制台)|admin\s*(?:panel|console)|back[- ]?office|management\s+console|order\s+management|inventory\s+console|workbench|copilot|kanban|editor\s+ui|media\s+player|settings\s+page)/i;

const EXPLICIT_WEBSITE_MARKETING_RE =
  /(?:landing\s*page|着陆页|产品发布页|发布会|品牌官网|品牌站|官方网站|官网首页|官网|个人作品集|作品集|宣传页|营销页|portfolio|brand\s*site|marketing\s*site|official\s*website)/i;

const SECTION_GRANULARITY_RE =
  /(?:加一个(?:区块|模块|板块|分区)|新增(?:区块|模块|板块|分区)|只要这个(?:区块|模块|分区)|单区块|价格表区块|页脚区块|hero\s*section|pricing\s*section|add\s+a\s+section|single\s+section)/i;

const EXPLICIT_PROCESS_MILESTONE_REQUEST_RE =
  /(?:先出(?:方案|蓝图|策略|情绪板|架构卡|洞察卡)|先铺(?:过程卡|蓝图|情绪板)|分步(?:规划|确认)|暂停确认|process\s*cards?|blueprint\s*first|plan\s*first\s*then\s*build)/i;

const EXTERNAL_URL_RE = /\bhttps?:\/\/[^\s"'<>)]+/i;

export function isLightPolarityHospitalityDomain(text: string): boolean {
  return Boolean(text && LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE.test(text));
}

export function promptContainsExternalUrl(text: string): boolean {
  return EXTERNAL_URL_RE.test(text);
}

/**
 * Single source of truth for Website vs App-UI channel splitting across the entire pipeline.
 */
export function classifyWebEntryChannel(
  prompt: string,
  designSystemOrTitle?: string,
): L1ChannelClassification {
  const combined = `${prompt}\n${designSystemOrTitle ?? ""}`.trim();
  const hay = combined.toLowerCase();
  const isLightHospitalityDomain = LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE.test(hay);

  const isDashboard = APP_DASHBOARD_SIGNAL_RE.test(hay);
  const isAdmin = APP_ADMIN_WORKBENCH_SIGNAL_RE.test(hay);
  const explicitWebsite = EXPLICIT_WEBSITE_MARKETING_RE.test(hay);

  if (!explicitWebsite && (isAdmin || isDashboard)) {
    const legacyTrack: L1LegacyWebpageTrack =
      isAdmin && !isDashboard
        ? "b-side-admin"
        : isDashboard && !isAdmin
          ? "b-side-dashboard"
          : /(?:仪表盘|监控|观测|dashboard|telemetry)/i.test(prompt)
            ? "b-side-dashboard"
            : "b-side-admin";
    return {
      channel: "app-ui",
      legacyTrack,
      isAppUi: true,
      isLightHospitalityDomain,
      reason: `app-ui-isolated:${legacyTrack}`,
    };
  }

  return {
    channel: "website",
    legacyTrack: "c-side-showcase",
    isAppUi: false,
    isLightHospitalityDomain,
    reason: explicitWebsite ? "website:explicit-marketing" : "website:default-showcase",
  };
}

/**
 * Whitelist gate for the heavyweight 45–95s upstream process planner LLM.
 * Default is SKIP (0ms) for 90% of routine website builds, Route A full-spec drives,
 * and local edits. Only runs for 3 explicit high-value conditions.
 */
export function shouldRunWebpageProcessPlanner(input: {
  readonly prompt: string;
  readonly requirePlanForPause?: boolean | undefined;
  readonly hasExistingHtml?: boolean | undefined;
  readonly editMode?: string | undefined;
  readonly hasUserModifiedUpstreamProcess?: boolean | undefined;
  readonly hasActiveUpstreamProcessNodes?: boolean | undefined;
  readonly resolvedDesignSystemDepth?: DesignSystemDepth | undefined;
}): { readonly shouldRun: boolean; readonly reason: string } {
  if (input.requirePlanForPause) {
    return { shouldRun: true, reason: "whitelist:pause-after-plan" };
  }
  if (input.hasUserModifiedUpstreamProcess) {
    return { shouldRun: true, reason: "whitelist:user-modified-upstream-cards" };
  }
  if (
    input.hasExistingHtml &&
    input.editMode !== "rewrite" &&
    !input.hasActiveUpstreamProcessNodes
  ) {
    return { shouldRun: false, reason: "skip:local-edit-existing-html" };
  }
  if (EXPLICIT_PROCESS_MILESTONE_REQUEST_RE.test(input.prompt)) {
    return { shouldRun: true, reason: "whitelist:explicit-process-card-request" };
  }
  if (input.resolvedDesignSystemDepth === "full") {
    return { shouldRun: false, reason: "skip:route-a-full-spec-self-contained" };
  }
  return { shouldRun: false, reason: "skip:default-fast-path" };
}

/**
 * Pure deterministic L1 route resolver shared by Chat and Canvas entrypoints.
 */
export function resolveWebpageEntryRoute(input: L1WebpageRouteInput): L1WebpageRouteDecision {
  const fullText = `${input.title ?? ""}\n${input.prompt}`.trim();
  const classification = classifyWebEntryChannel(
    input.prompt,
    `${input.title ?? ""}\n${input.designSystemMarkdown ?? ""}`,
  );
  const reasons: string[] = [classification.reason];

  const isLocalEdit = Boolean(input.hasExistingHtml && input.editMode !== "rewrite");
  const hasExplicitSpec = Boolean(
    input.hasExplicitDesignSystem ||
      input.hasInheritedCanvasDesignSystem ||
      input.hasUserLockedUpstreamDesignSpec ||
      input.hasExplicitInspirationIds,
  );
  const hasSourceUrl = Boolean(input.hasSourceUrl || promptContainsExternalUrl(input.prompt));
  const hasUserImages = Boolean(input.hasUserReferenceImages);

  let inputCase: L1WebsiteInputCase;
  if (isLocalEdit) {
    inputCase = "edit-existing";
    reasons.push("case-1:edit-existing-html");
  } else if (hasExplicitSpec || hasSourceUrl) {
    inputCase = "explicit-spec-or-url";
    reasons.push(hasExplicitSpec ? "case-2:explicit-or-inherited-spec" : "case-2:external-url");
  } else if (hasUserImages && input.referenceStrategy !== "inspiration_only") {
    inputCase = "user-reference-image";
    reasons.push("case-3:user-reference-image-anti-hijack");
  } else {
    inputCase = "open-text";
    reasons.push("case-4:open-text-l2-auto-match");
  }

  const granularity: DesignSystemGranularity =
    input.granularityHint ?? (SECTION_GRANULARITY_RE.test(fullText) ? "section" : "site");
  if (granularity === "section") {
    reasons.push("granularity:section");
  }

  // Only open-text website builds (when strategy !== "off") auto-match a website Design System.
  // Never hijack App UIs, local edits, explicit specs, or user-uploaded reference images!
  const shouldAutoMatchWebsiteSpec =
    !classification.isAppUi && inputCase === "open-text" && input.referenceStrategy !== "off";

  // Legacy screenshot web-inspiration fetch (20MB disk / 2.2s cloud) is ONLY needed as a visual
  // fallback when NOT App UI, NOT local edit, NOT user-uploaded image, NOT explicit spec, and NOT full-depth Route A.
  const shouldFetchLegacyWebRefs =
    !classification.isAppUi &&
    inputCase === "open-text" &&
    input.referenceStrategy !== "off" &&
    input.referenceStrategy !== "library_only" &&
    input.resolvedDesignSystemDepth !== "full";

  const plannerGate = shouldRunWebpageProcessPlanner({
    prompt: input.prompt,
    requirePlanForPause: input.requirePlanForPause,
    hasExistingHtml: input.hasExistingHtml,
    editMode: input.editMode,
    hasUserModifiedUpstreamProcess: input.hasUserModifiedUpstreamProcess,
    hasActiveUpstreamProcessNodes: input.hasActiveUpstreamProcessNodes,
    resolvedDesignSystemDepth: input.resolvedDesignSystemDepth,
  });
  reasons.push(plannerGate.reason);

  return {
    channel: classification.channel,
    legacyTrack: classification.legacyTrack,
    isAppUi: classification.isAppUi,
    isLightHospitalityDomain: classification.isLightHospitalityDomain,
    inputCase,
    granularity,
    shouldAutoMatchWebsiteSpec,
    shouldFetchLegacyWebRefs,
    shouldRunProcessPlanner: plannerGate.shouldRun,
    processPlannerReason: plannerGate.reason,
    reasons,
  };
}
