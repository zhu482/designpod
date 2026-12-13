/**
 * Scene-to-track isolation for `loom_inspiration` (`search_web`).
 *
 * Prevents new desktop webpage/landing-page searches from being drowned by the 95%
 * of catalog items that are isolated UI sections (72%) or mobile app screens (23%).
 * Explicit caller filters (`scope`, `platform`, `web_scope`) always win.
 */

export interface ResolvedWebSearchTrack {
  readonly scope?: "full-site" | "module" | "all";
  readonly platform?: "web" | "mobile" | "all";
  readonly webScope?: "full-site" | "section" | "b-end" | "all";
  readonly inferred: boolean;
  readonly reason: string;
}

const MOBILE_INTENT_RE =
  /(?:移动端|手机端|小程序|app\s*(?:界面|页面|设计|ui)|ios\b|android\b|mobile\s*(?:ui|app|screen|page)|h5\s*(?:页面|界面)|竖屏)/i;

const EXPLICIT_FULL_SITE_RE =
  /(?:官网|整站|全站|首页|落地页|着陆页|品牌站|宣传页|作品集|homepage|landing\s*page|full[- ]?site|website|brand\s*site|portfolio\s*site)/i;

const B_END_INTENT_RE =
  /(?:后台|管理后台|管理系统|仪表盘|数据看板|监控台|工作台|控制台|数据表格|b\s*端|软件界面|应用界面|工作区|ai\s*副驾|审批流|看板|编辑器|设置页|workbench|copilot|kanban|editor\s*ui|settings\s*page|dashboard|admin\s*(?:panel|console)|back[- ]?office|analytics\s*panel|data\s*table|console\s*ui)/i;

const SECTION_MODULE_RE =
  /(?:页脚|导航栏|定价区|定价表|价格表|特性模块|卡片模块|弹窗|空状态|背景纹理|动态\s*shader|局部模块|组件|区块|footer|navbar|navigation\s*bar|pricing\s*(?:section|table|card)|bento\s*(?:grid|section|card)|faq\s*section|cta\s*(?:section|banner)|404\s*page|shader\s*background|modal|dropdown|mega\s*menu|onboarding\s*modal)/i;

export function inferWebSearchTrackDefaults(input: {
  readonly queryText: string;
  readonly scope?: string | undefined;
  readonly platform?: string | undefined;
  readonly webScope?: string | undefined;
  readonly appStyle?: string | undefined;
  readonly viewType?: string | undefined;
}): ResolvedWebSearchTrack {
  const scope =
    input.scope === "full-site" || input.scope === "module" || input.scope === "all"
      ? input.scope
      : undefined;
  const platform =
    input.platform === "web" || input.platform === "mobile" || input.platform === "all"
      ? input.platform
      : undefined;
  const webScope =
    input.webScope === "full-site" ||
    input.webScope === "section" ||
    input.webScope === "b-end" ||
    input.webScope === "all"
      ? input.webScope
      : undefined;

  // Respect any explicit track choice from the caller (including explicit "all").
  if (scope !== undefined || platform !== undefined || webScope !== undefined) {
    return {
      ...(scope !== undefined ? { scope } : {}),
      ...(platform !== undefined ? { platform } : {}),
      ...(webScope !== undefined ? { webScope } : {}),
      inferred: false,
      reason: "explicit",
    };
  }

  const q = input.queryText.trim();
  if (MOBILE_INTENT_RE.test(q)) {
    return {
      platform: "mobile",
      inferred: true,
      reason: "mobile-ui-intent",
    };
  }

  const wantsFullSite = EXPLICIT_FULL_SITE_RE.test(q);
  if ((input.appStyle || input.viewType) && !wantsFullSite) {
    return {
      platform: "web",
      webScope: "b-end",
      inferred: true,
      reason: "app-ui-facet-intent",
    };
  }

  if (B_END_INTENT_RE.test(q) && !wantsFullSite) {
    return {
      platform: "web",
      webScope: "b-end",
      inferred: true,
      reason: "b-end-workspace-intent",
    };
  }

  if (SECTION_MODULE_RE.test(q) && !wantsFullSite) {
    return {
      platform: "web",
      webScope: "section",
      scope: "module",
      inferred: true,
      reason: "section-module-intent",
    };
  }

  return {
    platform: "web",
    webScope: "full-site",
    scope: "full-site",
    inferred: true,
    reason: "default-desktop-full-site",
  };
}
