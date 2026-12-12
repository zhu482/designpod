import type {
  LoomProjectDecisionSource,
  LoomProjectDeliverableBreakdown,
  LoomProjectDeliverableKind,
  LoomProjectSummary,
} from "@designpod/canvas-contracts/ipc";
import { isZhLocale } from "../locale-utils";

export const DELIVERABLE_KIND_LABELS: Readonly<Record<LoomProjectDeliverableKind, string>> = {
  doc: "文档",
  page: "网页",
  presentation: "演示文稿",
  image: "视觉图",
  video: "视频",
  storyboard: "分镜",
  sketch: "白板",
  clip: "剪辑",
  other: "其他",
};

export const DELIVERABLE_KIND_LABELS_EN: Readonly<Record<LoomProjectDeliverableKind, string>> = {
  doc: "Doc",
  page: "Webpage",
  presentation: "Deck",
  image: "Visual",
  video: "Video",
  storyboard: "Storyboard",
  sketch: "Whiteboard",
  clip: "Clip",
  other: "Other",
};

export function getDeliverableKindLabels(
  locale?: string | null,
): Readonly<Record<LoomProjectDeliverableKind, string>> {
  return isZhLocale(locale) ? DELIVERABLE_KIND_LABELS : DELIVERABLE_KIND_LABELS_EN;
}

export const DECISION_SOURCE_LABELS: Readonly<Record<LoomProjectDecisionSource, string>> = {
  canvas: "定稿对比",
  conversation: "对话拍板",
  doc: "文档提炼",
  feedback: "外部反馈",
  manual: "手动记录",
};

export const DECISION_SOURCE_LABELS_EN: Readonly<Record<LoomProjectDecisionSource, string>> = {
  canvas: "Final Comparison",
  conversation: "Chat Decision",
  doc: "Doc Summary",
  feedback: "External Feedback",
  manual: "Manual Note",
};

export function getDecisionSourceLabels(
  locale?: string | null,
): Readonly<Record<LoomProjectDecisionSource, string>> {
  return isZhLocale(locale) ? DECISION_SOURCE_LABELS : DECISION_SOURCE_LABELS_EN;
}

export interface BotProjectDashboardStats {
  readonly totalProjects: number;
  readonly activeRecentProjects: number;
  readonly totalOutputs: number;
  readonly outputBreakdown: LoomProjectDeliverableBreakdown;
  readonly totalDeliverables: number;
  readonly deliverableBreakdown: LoomProjectDeliverableBreakdown;
  readonly totalDecisions: number;
  readonly projectsWithDecisions: number;
  readonly recentConclusions: readonly {
    readonly projectId: string;
    readonly projectTitle: string;
    readonly conclusion: string;
    readonly source?: LoomProjectDecisionSource | undefined;
    readonly updatedAt: string;
  }[];
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function inferDeliverableKindFromRaw(raw: string): LoomProjectDeliverableKind {
  if (raw.includes("演示") || raw.includes("PPT") || raw === "presentation") return "presentation";
  if (raw.includes("网页") || raw === "page") return "page";
  if (raw.includes("文档") || raw.includes("文字") || raw === "text" || raw === "doc") return "doc";
  if (raw.includes("分镜") || raw === "storyboard") return "storyboard";
  if (raw.includes("视频") || raw === "video") return "video";
  if (raw.includes("白板") || raw === "sketch") return "sketch";
  if (raw.includes("剪辑") || raw === "clip") return "clip";
  if (raw.includes("图") || raw === "image" || raw === "visual") return "image";
  return "other";
}

export function aggregateBotProjectStats(
  projects: readonly LoomProjectSummary[],
  nowMs = Date.now(),
): BotProjectDashboardStats {
  let activeRecentProjects = 0;
  let totalOutputs = 0;
  let outDoc = 0;
  let outPage = 0;
  let outPpt = 0;
  let outImage = 0;
  let outVideo = 0;
  let outStoryboard = 0;
  let outSketch = 0;
  let outClip = 0;
  let outOther = 0;

  let totalDeliverables = 0;
  let delDoc = 0;
  let delPage = 0;
  let delPpt = 0;
  let delImage = 0;
  let delVideo = 0;
  let delStoryboard = 0;
  let delSketch = 0;
  let delClip = 0;
  let delOther = 0;

  let totalDecisions = 0;
  let projectsWithDecisions = 0;
  const recentConclusions: Array<{
    projectId: string;
    projectTitle: string;
    conclusion: string;
    source?: LoomProjectDecisionSource | undefined;
    updatedAt: string;
  }> = [];

  for (const project of projects) {
    const updatedMs = Date.parse(project.updatedAt);
    if (Number.isFinite(updatedMs) && nowMs - updatedMs <= SEVEN_DAYS_MS) {
      activeRecentProjects += 1;
    }

    if (project.outputBreakdown) {
      totalOutputs += project.outputBreakdown.total;
      outDoc += project.outputBreakdown.doc;
      outPage += project.outputBreakdown.page;
      outPpt += project.outputBreakdown.presentation;
      outImage += project.outputBreakdown.image;
      outVideo += project.outputBreakdown.video;
      outStoryboard += project.outputBreakdown.storyboard;
      outSketch += project.outputBreakdown.sketch ?? 0;
      outClip += project.outputBreakdown.clip ?? 0;
      outOther += project.outputBreakdown.other;
    } else if (project.cardCount > 0) {
      totalOutputs += project.cardCount;
      outOther += project.cardCount;
    }

    const delCount = project.deliverableCount ?? 0;
    totalDeliverables += delCount;
    if (project.deliverableBreakdown) {
      delDoc += project.deliverableBreakdown.doc;
      delPage += project.deliverableBreakdown.page;
      delPpt += project.deliverableBreakdown.presentation;
      delImage += project.deliverableBreakdown.image;
      delVideo += project.deliverableBreakdown.video;
      delStoryboard += project.deliverableBreakdown.storyboard;
      delSketch += project.deliverableBreakdown.sketch ?? 0;
      delClip += project.deliverableBreakdown.clip ?? 0;
      delOther += project.deliverableBreakdown.other;
    } else if (delCount > 0) {
      delOther += delCount;
    }

    const decCount = project.decisionCount ?? 0;
    totalDecisions += decCount;
    if (decCount > 0) projectsWithDecisions += 1;

    if (project.latestConclusion?.trim()) {
      recentConclusions.push({
        projectId: project.id,
        projectTitle: project.title,
        conclusion: project.latestConclusion.trim(),
        ...(project.latestConclusionSource ? { source: project.latestConclusionSource } : {}),
        updatedAt: project.updatedAt,
      });
    }
  }

  return {
    totalProjects: projects.length,
    activeRecentProjects,
    totalOutputs,
    outputBreakdown: {
      total: totalOutputs,
      doc: outDoc,
      page: outPage,
      presentation: outPpt,
      image: outImage,
      video: outVideo,
      storyboard: outStoryboard,
      sketch: outSketch,
      clip: outClip,
      other: outOther,
    },
    totalDeliverables,
    deliverableBreakdown: {
      total: totalDeliverables,
      doc: delDoc,
      page: delPage,
      presentation: delPpt,
      image: delImage,
      video: delVideo,
      storyboard: delStoryboard,
      sketch: delSketch,
      clip: delClip,
      other: delOther,
    },
    totalDecisions,
    projectsWithDecisions,
    recentConclusions: recentConclusions.slice(0, 6),
  };
}

export function formatBreakdownSummary(
  breakdown?: LoomProjectDeliverableBreakdown,
  maxParts = 4,
  locale?: string | null,
): string {
  if (!breakdown || breakdown.total === 0) return "";
  const zh = isZhLocale(locale);
  const entries: Array<[string, number]> = zh
    ? [
        ["图", breakdown.image],
        ["网页", breakdown.page],
        ["PPT", breakdown.presentation],
        ["文档", breakdown.doc],
        ["视频", breakdown.video],
        ["分镜", breakdown.storyboard],
        ["白板", breakdown.sketch ?? 0],
        ["剪辑", breakdown.clip ?? 0],
        ["其他", breakdown.other],
      ]
    : [
        ["Images", breakdown.image],
        ["Pages", breakdown.page],
        ["Decks", breakdown.presentation],
        ["Docs", breakdown.doc],
        ["Videos", breakdown.video],
        ["Boards", breakdown.storyboard],
        ["Whiteboards", breakdown.sketch ?? 0],
        ["Clips", breakdown.clip ?? 0],
        ["Other", breakdown.other],
      ];
  return entries
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxParts)
    .map(([label, count]) => `${count} ${label}`)
    .join(" · ");
}

export function formatDeliverableBreakdownSummary(
  breakdown?: LoomProjectDeliverableBreakdown,
  locale?: string | null,
): string {
  return formatBreakdownSummary(breakdown, 5, locale);
}
