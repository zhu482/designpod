import { browserSessionIdForNode } from "@designpod/canvas-contracts/browser-protocol";
import { t } from "@lingui/core/macro";
import type { UserMessageContextTag } from "../../../lib/loom/chat-message-display";

export interface FocusedCanvasCard {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly browserUrl?: string | undefined;
  readonly browserSessionId?: string | undefined;
  readonly filePath?: string | undefined;
  readonly previewUrl?: string | undefined;
  readonly textExcerpt?: string | undefined;
  readonly figmaSnapshotDir?: string | undefined;
  readonly figmaDesignSystemPath?: string | undefined;
  readonly figmaContextPath?: string | undefined;
  readonly figmaThumbnailPath?: string | undefined;
}

export function canvasCardKindLabel(kind: string): string {
  switch (kind) {
    case "browser":
      return t`Browser`;
    case "image":
    case "imageAsset":
      return t`Image`;
    case "text":
      return t`Text`;
    case "page":
    case "webpage":
      return t`Webpage`;
    case "presentation":
      return t`Slides`;
    case "sketch":
      return t`Whiteboard`;
    case "storyboard":
      return t`Storyboard`;
    case "video":
      return t`Video`;
    case "clip":
      return t`Clip`;
    case "table":
      return t`Table`;
    case "chart":
      return t`Chart`;
    case "audio":
      return t`Audio`;
    case "imageGroup":
      return t`Image group`;
    case "organizationGroup":
    case "group":
      return t({ id: "canvas.card.kind.group", message: "Group" });
    case "workflowRunGroup":
    case "workflowFlowFrame":
      return t`Workflow`;
    case "canvasForm":
      return t`Form`;
    case "design-system":
      return t`Design system`;
    case "document":
    case "doc":
    case "markdown":
    case "pdf":
      return t`Document`;
    case "visual":
    case "workbenchCard":
      return t`Visual`;
    default:
      return t({ id: "canvas.card.kind.generic", message: "Card" });
  }
}

function browserSessionKeyForNode(nodeId: string): string {
  return browserSessionIdForNode(nodeId);
}

function stripTitleMarkdown(raw: string): string {
  return raw
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*{1,3}(.+?)\*{1,3}$/, "$1")
    .replace(/^_{1,3}(.+?)_{1,3}$/, "$1")
    .trim();
}

function truncateCardTitle(raw: string, max = 22): string {
  const clean = raw.trim();
  if (!clean) return "";
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Clean title for single-row composer focus chips (icon already conveys card kind). */
export function formatFocusedCardTitle(card: FocusedCanvasCard): string {
  const clean = stripTitleMarkdown(card.title);
  return clean || canvasCardKindLabel(card.kind);
}

export function formatFocusedCardChipLabel(card: FocusedCanvasCard): string {
  const kindLabel = canvasCardKindLabel(card.kind);
  const shortTitle = truncateCardTitle(card.title, 22);
  if (!shortTitle || shortTitle === kindLabel) {
    return kindLabel;
  }
  if (shortTitle.endsWith(kindLabel) || shortTitle.endsWith(`· ${kindLabel}`)) {
    return shortTitle;
  }
  return `${shortTitle} · ${kindLabel}`;
}

export function parseFocusedCanvasCards(rawNodes: unknown): FocusedCanvasCard[] {
  if (!Array.isArray(rawNodes)) return [];
  const seen = new Set<string>();
  const result: FocusedCanvasCard[] = [];

  for (const item of rawNodes) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const kind = typeof rec.kind === "string" && rec.kind.trim() ? rec.kind.trim() : "card";
    const title =
      typeof rec.title === "string" && rec.title.trim()
        ? rec.title.trim()
        : canvasCardKindLabel(kind);
    const browserUrl =
      typeof rec.browserUrl === "string" && rec.browserUrl.trim()
        ? rec.browserUrl.trim()
        : undefined;
    const browserSessionId =
      typeof rec.browserSessionId === "string" && rec.browserSessionId.trim()
        ? rec.browserSessionId.trim()
        : kind === "browser"
          ? browserSessionKeyForNode(id)
          : undefined;
    const filePath =
      typeof rec.filePath === "string" && rec.filePath.trim() ? rec.filePath.trim() : undefined;
    const previewUrl =
      typeof rec.previewUrl === "string" && rec.previewUrl.trim()
        ? rec.previewUrl.trim()
        : undefined;
    const textExcerpt =
      typeof rec.textExcerpt === "string" && rec.textExcerpt.trim()
        ? rec.textExcerpt.trim()
        : undefined;
    const figmaSnapshotDir =
      typeof rec.figmaSnapshotDir === "string" && rec.figmaSnapshotDir.trim()
        ? rec.figmaSnapshotDir.trim()
        : undefined;
    const figmaDesignSystemPath =
      typeof rec.figmaDesignSystemPath === "string" && rec.figmaDesignSystemPath.trim()
        ? rec.figmaDesignSystemPath.trim()
        : undefined;
    const figmaContextPath =
      typeof rec.figmaContextPath === "string" && rec.figmaContextPath.trim()
        ? rec.figmaContextPath.trim()
        : undefined;
    const figmaThumbnailPath =
      typeof rec.figmaThumbnailPath === "string" && rec.figmaThumbnailPath.trim()
        ? rec.figmaThumbnailPath.trim()
        : undefined;

    result.push({
      id,
      title,
      kind,
      ...(browserUrl ? { browserUrl } : {}),
      ...(browserSessionId ? { browserSessionId } : {}),
      ...(filePath ? { filePath } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(textExcerpt ? { textExcerpt } : {}),
      ...(figmaSnapshotDir ? { figmaSnapshotDir } : {}),
      ...(figmaDesignSystemPath ? { figmaDesignSystemPath } : {}),
      ...(figmaContextPath ? { figmaContextPath } : {}),
      ...(figmaThumbnailPath ? { figmaThumbnailPath } : {}),
    });
  }

  return result;
}

export function buildFocusedCanvasCardsContext(cards: readonly FocusedCanvasCard[]): {
  tags: UserMessageContextTag[];
  hiddenContext: string;
} {
  if (cards.length === 0) {
    return { tags: [], hiddenContext: "" };
  }

  const tags: UserMessageContextTag[] = [];
  const blocks: string[] = [];

  if (cards.length > 1) {
    blocks.push(
      `[用户当前在画布上同时选中了 ${cards.length} 张聚焦卡片，请优先围绕以下卡片执行操作]`,
    );
  }

  for (const card of cards) {
    tags.push({ kind: "focus", label: formatFocusedCardChipLabel(card) });
    if (card.kind === "browser") {
      const sessionId = card.browserSessionId || browserSessionKeyForNode(card.id);
      blocks.push(
        [
          `[当前聚焦画布卡片：${card.title} | 类型：浏览器 (browser) | node_id: ${card.id} | session_id: ${sessionId} | url: ${card.browserUrl || "(空白页)"}]`,
          `（重要：用户当前在画布上聚焦了这张浏览器卡片。当用户要求在此浏览器中搜索、浏览、点击、填表或找图时，必须亲自操作这张卡片：先调用 loom_browser(action="snapshot", node_id="${card.id}", session_id="${sessionId}") 查看当前可交互元素 @eN，再用 loom_browser(action="act", interaction="click"|"fill"|"press"|"scroll", node_id="${card.id}", session_id="${sessionId}") 在页面内真实点击与输入，最后用 loom_browser(action="collect", ...) 采集回画布。不要绕开浏览器改用 web_search/web_fetch，也不要另开第二张浏览器卡片。）`,
        ].join("\n"),
      );
      continue;
    }

    if (card.figmaSnapshotDir) {
      const dsPath = card.figmaDesignSystemPath || `${card.figmaSnapshotDir}/DESIGN.md`;
      const ctxPath = card.figmaContextPath || `${card.figmaSnapshotDir}/DESIGN-context.md`;
      const tokensPath = `${card.figmaSnapshotDir}/tokens.json`;
      const treePath = `${card.figmaSnapshotDir}/tree.json`;
      const figmaLines = [
        `[Focused Figma Design Card: ${card.title} | node_id: ${card.id} | snapshot: ${card.figmaSnapshotDir}/]`,
        `Authoritative Figma files: DESIGN.md=${dsPath}, context=${ctxPath}, tokens=${tokensPath}, tree=${treePath}${
          card.figmaThumbnailPath ? `, preview_image=${card.figmaThumbnailPath}` : ""
        }.`,
        "Guidance: Read DESIGN.md and DESIGN-context.md (plus tree.json / tokens.json when exact copy, hierarchy, or AutoLayout metrics matter) to continue, modify, or expand this Figma design into clean responsive HTML/CSS or slides. Do NOT read or dump raw SVG markup from preview.html.",
      ];
      blocks.push(figmaLines.join("\n"));
      continue;
    }

    const kindLabel = canvasCardKindLabel(card.kind);
    const metaParts = [
      `当前聚焦画布卡片：${card.title}`,
      `类型：${kindLabel} (${card.kind})`,
      `node_id: ${card.id}`,
      ...(card.filePath ? [`file: ${card.filePath}`] : []),
      ...(card.textExcerpt ? [`摘要：${card.textExcerpt}`] : []),
    ];
    blocks.push(`[${metaParts.join(" | ")}]`);
  }

  return {
    tags,
    hiddenContext: blocks.join("\n\n"),
  };
}

export function buildSilentCanvasProjectContext(
  project: { id: string; title: string } | null | undefined,
): string {
  if (!project) return "";
  return `[当前画布项目：${project.title} (project_id: ${project.id})]`;
}
