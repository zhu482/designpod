import {
  type AttachmentBlockModel,
  type BookmarkBlockModel,
  type BrushElementModel,
  type ConnectorElementModel,
  type FrameBlockModel,
  getSurfaceBlock,
  type ImageBlockModel,
  type MindmapElementModel,
  type MindmapNode,
  type NoteBlockModel,
  type ShapeElementModel,
  type TextElementModel,
} from "@blocksuite/blocks";
import type { EdgelessEditor } from "@blocksuite/presets";
import type { BlockModel, Doc, DocSnapshot } from "@blocksuite/store";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { reasoningDisplayName } from "./runtime";

export interface LoomReasoningStats {
  notes: number;
  mindmaps: number;
  shapes: number;
  connectors: number;
  frames: number;
  links: number;
  attachments: number;
  drawings: number;
}

export const REASONING_PREVIEW_VERSION = 2;

export interface LoomReasoningFileEnvelope {
  format: "loom-reasoning-v1";
  title: string;
  updatedAt: string;
  snapshot: DocSnapshot;
  assets?: Record<string, { mimeType: string; base64: string }>;
  aiContextMarkdown: string;
  previewPngPath?: string;
  previewVersion?: number;
  aiContextPath?: string;
  stats: LoomReasoningStats;
}

export interface ExtractedReasoningContext {
  title: string;
  markdown: string;
  stats: LoomReasoningStats;
  hasContent: boolean;
}

type RectBox = { x: number; y: number; w: number; h: number };

function parseXYWH(raw: unknown): RectBox | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 4 && parsed.every((n) => typeof n === "number" && Number.isFinite(n))) {
      return { x: parsed[0] as number, y: parsed[1] as number, w: parsed[2] as number, h: parsed[3] as number };
    }
  } catch {
    // Ignore malformed xywh.
  }
  return null;
}

function readYText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && "toString" in value && typeof value.toString === "function") {
    const text = String(value.toString());
    return text === "[object Object]" ? "" : text.trim();
  }
  return "";
}

function readInlineLinks(textObj: unknown): Array<{ label: string; url: string }> {
  const links: Array<{ label: string; url: string }> = [];
  if (!textObj || typeof textObj !== "object") return links;
  const candidate = textObj as { toDelta?: () => unknown };
  if (typeof candidate.toDelta !== "function") return links;
  try {
    const delta = candidate.toDelta();
    if (!Array.isArray(delta)) return links;
    for (const op of delta) {
      if (!op || typeof op !== "object") continue;
      const attrs = (op as { attributes?: { link?: unknown } }).attributes;
      const url = typeof attrs?.link === "string" ? attrs.link.trim() : "";
      if (!url) continue;
      const insert = typeof (op as { insert?: unknown }).insert === "string" ? String((op as { insert?: unknown }).insert).trim() : "";
      links.push({ label: insert || url, url });
    }
  } catch {
    // Ignore delta extraction issues.
  }
  return links;
}

function shapeLabel(shapeType: unknown, locale?: string | null): string {
  switch (shapeType) {
    case "diamond":
      return pickLocaleText(locale, "判断/菱形", "Decision / Diamond");
    case "ellipse":
      return pickLocaleText(locale, "椭圆节点", "Ellipse Node");
    case "triangle":
      return pickLocaleText(locale, "三角节点", "Triangle Node");
    case "rect":
    default:
      return pickLocaleText(locale, "节点", "Node");
  }
}

function centerInside(inner: RectBox | null, outer: RectBox | null): boolean {
  if (!inner || !outer) return false;
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
}

function extractBlockTreeLines(
  block: BlockModel,
  indent = 0,
  collectedLinks: Array<{ title: string; url: string }> = [],
  collectedAttachments: Array<{ name: string; kind: string; caption?: string }> = [],
  locale?: string | null,
): string[] {
  const pad = "  ".repeat(indent);
  const flavour = block.flavour;
  const props = block as unknown as Record<string, unknown>;
  const lines: string[] = [];

  if (flavour === "affine:paragraph") {
    const text = readYText(props.text);
    for (const link of readInlineLinks(props.text)) {
      collectedLinks.push({ title: link.label, url: link.url });
    }
    const type = typeof props.type === "string" ? props.type : "text";
    if (text) {
      if (type === "h1") lines.push(`${pad}# ${text}`);
      else if (type === "h2") lines.push(`${pad}## ${text}`);
      else if (type === "h3") lines.push(`${pad}### ${text}`);
      else if (type === "h4" || type === "h5" || type === "h6") lines.push(`${pad}#### ${text}`);
      else if (type === "quote") lines.push(`${pad}> ${text}`);
      else lines.push(`${pad}${text}`);
    }
  } else if (flavour === "affine:list") {
    const text = readYText(props.text);
    for (const link of readInlineLinks(props.text)) {
      collectedLinks.push({ title: link.label, url: link.url });
    }
    const type = typeof props.type === "string" ? props.type : "bulleted";
    if (text) {
      if (type === "todo") {
        const checked = props.checked === true ? "x" : " ";
        lines.push(`${pad}- [${checked}] ${text}`);
      } else if (type === "numbered") {
        lines.push(`${pad}1. ${text}`);
      } else {
        lines.push(`${pad}- ${text}`);
      }
    }
  } else if (flavour === "affine:code") {
    const text = readYText(props.text);
    const lang = typeof props.language === "string" ? props.language : "";
    if (text) {
      lines.push(`${pad}\`\`\`${lang}`);
      for (const codeLine of text.split("\n")) {
        lines.push(`${pad}${codeLine}`);
      }
      lines.push(`${pad}\`\`\``);
    }
  } else if (flavour === "affine:divider") {
    lines.push(`${pad}---`);
  } else if (flavour === "affine:bookmark") {
    const bm = block as unknown as BookmarkBlockModel;
    const url = typeof bm.url === "string" ? bm.url.trim() : "";
    const title = (typeof bm.title === "string" && bm.title.trim()) || url;
    const desc = typeof bm.description === "string" ? bm.description.trim() : "";
    if (url) {
      collectedLinks.push({ title, url });
      lines.push(
        pickLocaleText(
          locale,
          `${pad}- 链接：[${title}](${url})${desc ? ` — ${desc}` : ""}`,
          `${pad}- Link: [${title}](${url})${desc ? ` — ${desc}` : ""}`,
        ),
      );
    }
  } else if (flavour === "affine:image") {
    const img = block as unknown as ImageBlockModel;
    const caption = typeof img.caption === "string" ? img.caption.trim() : "";
    const fallbackImg = pickLocaleText(locale, "白板图片", "Whiteboard image");
    collectedAttachments.push({ name: caption || fallbackImg, kind: "image", ...(caption ? { caption } : {}) });
    lines.push(
      pickLocaleText(
        locale,
        `${pad}- [图片] ${caption || "已嵌入参考图片（详见随附快照图）"}`,
        `${pad}- [Image] ${caption || "Embedded reference image (see attached snapshot)"}`,
      ),
    );
  } else if (flavour === "affine:attachment") {
    const att = block as unknown as AttachmentBlockModel;
    const name =
      typeof att.name === "string" && att.name.trim()
        ? att.name.trim()
        : pickLocaleText(locale, "未命名附件", "Untitled attachment");
    const caption = typeof att.caption === "string" ? att.caption.trim() : "";
    collectedAttachments.push({ name, kind: att.type || "file", ...(caption ? { caption } : {}) });
    lines.push(
      pickLocaleText(
        locale,
        `${pad}- [附件] ${name}${caption ? `（${caption}）` : ""}`,
        `${pad}- [Attachment] ${name}${caption ? ` (${caption})` : ""}`,
      ),
    );
  } else if (flavour === "affine:edgeless-text") {
    const text = readYText(props.text);
    if (text) lines.push(`${pad}${text}`);
  }

  for (const child of block.children) {
    lines.push(
      ...extractBlockTreeLines(
        child,
        flavour === "affine:note" ? indent : indent + 1,
        collectedLinks,
        collectedAttachments,
        locale,
      ),
    );
  }
  return lines;
}

function renderMindmapTree(node: MindmapNode, depth = 0, locale?: string | null): string[] {
  const label =
    readYText((node.element as ShapeElementModel | undefined)?.text) ||
    pickLocaleText(locale, "(空节点)", "(Empty node)");
  const lines = [`${"  ".repeat(depth)}- ${label}`];
  for (const child of node.children ?? []) {
    lines.push(...renderMindmapTree(child, depth + 1, locale));
  }
  return lines;
}

function collectMindmapElementIds(node: MindmapNode, ids: Set<string>): void {
  if (node.element?.id) ids.add(node.element.id);
  for (const child of node.children ?? []) {
    collectMindmapElementIds(child, ids);
  }
}

export function extractReasoningAiContext(
  doc: Doc,
  options?: {
    title?: string;
    selectedIds?: ReadonlySet<string> | null;
    locale?: string | null;
  },
): ExtractedReasoningContext {
  const locale = options?.locale;
  const zh = isZhLocale(locale);
  const selectedIds = options?.selectedIds && options.selectedIds.size > 0 ? options.selectedIds : null;
  const includeId = (id: string) => !selectedIds || selectedIds.has(id);

  const rootTitle = readYText((doc.root as unknown as { title?: unknown } | null)?.title);
  const title = options?.title?.trim() || rootTitle || (zh ? "未命名白板" : "Untitled Whiteboard");

  const surface = getSurfaceBlock(doc);
  const collectedLinks: Array<{ title: string; url: string }> = [];
  const collectedAttachments: Array<{ name: string; kind: string; caption?: string }> = [];

  const labelById = new Map<string, string>();
  const boxById = new Map<string, RectBox>();

  // 1. Frames
  const frameBlocks = doc.getBlocksByFlavour("affine:frame").map((b) => b.model as FrameBlockModel);
  const frames = frameBlocks
    .filter((frame) => includeId(frame.id))
    .map((frame) => {
      const frameTitle = readYText(frame.title) || (zh ? "未命名分区" : "Untitled Frame");
      const box = parseXYWH(frame.xywh);
      if (box) boxById.set(frame.id, box);
      labelById.set(frame.id, zh ? `分区「${frameTitle}」` : `Frame "${frameTitle}"`);
      return { id: frame.id, title: frameTitle, box };
    });

  // 2. Mindmaps
  const mindmapMemberIds = new Set<string>();
  const mindmapSections: Array<{ id: string; rootLabel: string; lines: string[]; box: RectBox | null }> = [];
  if (surface) {
    const mindmaps = surface.elementModels.filter(
      (el) => (el as unknown as { type?: string }).type === "mindmap",
    ) as unknown as MindmapElementModel[];
    for (const mm of mindmaps) {
      if (mm.tree) {
        collectMindmapElementIds(mm.tree, mindmapMemberIds);
      }
      if (!mm.tree) continue;
      const anyMemberSelected =
        !selectedIds ||
        selectedIds.has(mm.id) ||
        [...mindmapMemberIds].some((memberId) => selectedIds.has(memberId));
      if (!anyMemberSelected) continue;
      const rootLabel =
        readYText((mm.tree.element as ShapeElementModel | undefined)?.text) ||
        (zh ? "思维导图" : "Mind Map");
      const lines = renderMindmapTree(mm.tree, 0, locale);
      const box = parseXYWH(mm.xywh);
      if (box) boxById.set(mm.id, box);
      labelById.set(mm.id, zh ? `导图「${rootLabel}」` : `Mind Map "${rootLabel}"`);
      // Also label individual mindmap nodes for connectors
      const registerNodeLabels = (node: MindmapNode) => {
        if (node.element?.id) {
          const text = readYText((node.element as ShapeElementModel).text);
          if (text) labelById.set(node.element.id, text);
          const nBox = parseXYWH(node.element.xywh);
          if (nBox) boxById.set(node.element.id, nBox);
        }
        for (const child of node.children ?? []) registerNodeLabels(child);
      };
      registerNodeLabels(mm.tree);
      mindmapSections.push({ id: mm.id, rootLabel, lines, box });
    }
  }

  // 3. Notes & Edgeless Text blocks
  const noteModels = doc.getBlocksByFlavour("affine:note").map((b) => b.model as NoteBlockModel);
  const noteSections: Array<{ id: string; title: string; body: string; box: RectBox | null }> = [];
  for (const note of noteModels) {
    if (!includeId(note.id)) continue;
    const lines = extractBlockTreeLines(note, 0, collectedLinks, collectedAttachments, locale).filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;
    const firstLine = (lines[0] ?? (zh ? "便签" : "Note")).replace(/^#+\s*/, "").replace(/^[-*]\s*/, "").slice(0, 40);
    const box = parseXYWH(note.xywh);
    if (box) boxById.set(note.id, box);
    labelById.set(note.id, firstLine);
    noteSections.push({ id: note.id, title: firstLine, body: lines.join("\n"), box });
  }

  const edgelessTextModels = doc.getBlocksByFlavour("affine:edgeless-text").map((b) => b.model);
  for (const et of edgelessTextModels) {
    if (!includeId(et.id)) continue;
    const lines = extractBlockTreeLines(et, 0, collectedLinks, collectedAttachments, locale).filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;
    const firstLine = (lines[0] ?? (zh ? "文字" : "Text")).slice(0, 40);
    const box = parseXYWH((et as unknown as { xywh?: unknown }).xywh);
    if (box) boxById.set(et.id, box);
    labelById.set(et.id, firstLine);
    noteSections.push({ id: et.id, title: firstLine, body: lines.join("\n"), box });
  }

  // Top-level bookmarks / images / attachments directly on root or surface
  for (const bmEntry of doc.getBlocksByFlavour("affine:bookmark")) {
    const bm = bmEntry.model as BookmarkBlockModel;
    if (!includeId(bm.id)) continue;
    const parentFlavour = doc.getParent(bm)?.flavour;
    if (parentFlavour === "affine:note") continue; // Already extracted in note
    const url = typeof bm.url === "string" ? bm.url.trim() : "";
    const bmTitle = (typeof bm.title === "string" && bm.title.trim()) || url;
    if (url) {
      collectedLinks.push({ title: bmTitle, url });
      labelById.set(bm.id, zh ? `链接「${bmTitle}」` : `Link "${bmTitle}"`);
    }
  }
  for (const imgEntry of doc.getBlocksByFlavour("affine:image")) {
    const img = imgEntry.model as ImageBlockModel;
    if (!includeId(img.id)) continue;
    const parentFlavour = doc.getParent(img)?.flavour;
    if (parentFlavour === "affine:note") continue;
    const caption = typeof img.caption === "string" ? img.caption.trim() : "";
    const imgLabel = caption || (zh ? "白板图片" : "Whiteboard image");
    collectedAttachments.push({ name: imgLabel, kind: "image", ...(caption ? { caption } : {}) });
    labelById.set(img.id, imgLabel);
  }
  for (const attEntry of doc.getBlocksByFlavour("affine:attachment")) {
    const att = attEntry.model as AttachmentBlockModel;
    if (!includeId(att.id)) continue;
    const parentFlavour = doc.getParent(att)?.flavour;
    if (parentFlavour === "affine:note") continue;
    const name =
      typeof att.name === "string" && att.name.trim()
        ? att.name.trim()
        : zh
          ? "未命名附件"
          : "Untitled attachment";
    const caption = typeof att.caption === "string" ? att.caption.trim() : "";
    collectedAttachments.push({ name, kind: att.type || "file", ...(caption ? { caption } : {}) });
    labelById.set(att.id, zh ? `附件「${name}」` : `Attachment "${name}"`);
  }

  // 4. Standalone shapes & text elements
  const shapeItems: Array<{ id: string; kind: string; text: string; box: RectBox | null }> = [];
  const freeTextItems: Array<{ id: string; text: string; box: RectBox | null }> = [];
  let brushCount = 0;

  if (surface) {
    const shapes = surface.getElementsByType("shape") as ShapeElementModel[];
    for (const shape of shapes) {
      if (mindmapMemberIds.has(shape.id)) continue;
      if (!includeId(shape.id)) continue;
      const text = readYText(shape.text);
      const kind = shapeLabel(shape.shapeType, locale);
      const box = parseXYWH(shape.xywh);
      if (box) boxById.set(shape.id, box);
      const label = text || `${kind}(${shape.id.slice(0, 4)})`;
      labelById.set(shape.id, label);
      shapeItems.push({ id: shape.id, kind, text: label, box });
    }

    const texts = surface.getElementsByType("text") as TextElementModel[];
    for (const item of texts) {
      if (!includeId(item.id)) continue;
      const text = readYText(item.text);
      if (!text) continue;
      const box = parseXYWH(item.xywh);
      if (box) boxById.set(item.id, box);
      labelById.set(item.id, text.slice(0, 40));
      freeTextItems.push({ id: item.id, text, box });
    }

    const brushes = surface.getElementsByType("brush") as BrushElementModel[];
    for (const brush of brushes) {
      if (includeId(brush.id)) brushCount += 1;
    }
  }

  // 5. Connectors (flow relationships)
  const connectorLines: string[] = [];
  if (surface) {
    const connectors = surface.getElementsByType("connector") as ConnectorElementModel[];
    for (const conn of connectors) {
      if (!includeId(conn.id)) {
        const srcSelected = conn.source?.id && selectedIds?.has(conn.source.id);
        const dstSelected = conn.target?.id && selectedIds?.has(conn.target.id);
        if (!srcSelected && !dstSelected) continue;
      }
      const fallbackItem = zh ? "元素" : "Element";
      const sourceLabel = conn.source?.id
        ? labelById.get(conn.source.id) ?? `${fallbackItem}(${conn.source.id.slice(0, 4)})`
        : zh
          ? "起点"
          : "Start";
      const targetLabel = conn.target?.id
        ? labelById.get(conn.target.id) ?? `${fallbackItem}(${conn.target.id.slice(0, 4)})`
        : zh
          ? "终点"
          : "End";
      const connText = readYText(conn.text);
      if (connText) {
        connectorLines.push(
          zh
            ? `- 「${sourceLabel}」 ──(${connText})──> 「${targetLabel}」`
            : `- "${sourceLabel}" ──(${connText})──> "${targetLabel}"`,
        );
      } else {
        connectorLines.push(
          zh
            ? `- 「${sourceLabel}」 ──> 「${targetLabel}」`
            : `- "${sourceLabel}" ──> "${targetLabel}"`,
        );
      }
    }
  }

  // Deduplicate links
  const uniqueLinks = [...new Map(collectedLinks.map((item) => [item.url, item])).values()];

  const stats: LoomReasoningStats = {
    notes: noteSections.length,
    mindmaps: mindmapSections.length,
    shapes: shapeItems.length + freeTextItems.length,
    connectors: connectorLines.length,
    frames: frames.length,
    links: uniqueLinks.length,
    attachments: collectedAttachments.length,
    drawings: brushCount,
  };

  const md: string[] = [];
  md.push(
    zh
      ? `# 白板：${title}${selectedIds ? "（局部选中范围）" : ""}`
      : `# Whiteboard: ${title}${selectedIds ? " (Selected region)" : ""}`,
  );

  const statSummaryParts: string[] = [];
  if (stats.mindmaps) statSummaryParts.push(zh ? `${stats.mindmaps} 个导图` : `${stats.mindmaps} mind maps`);
  if (stats.notes) statSummaryParts.push(zh ? `${stats.notes} 条便签/笔记` : `${stats.notes} notes`);
  if (stats.shapes) statSummaryParts.push(zh ? `${stats.shapes} 个图形节点` : `${stats.shapes} shapes`);
  if (stats.connectors) statSummaryParts.push(zh ? `${stats.connectors} 条连线` : `${stats.connectors} connectors`);
  if (stats.frames) statSummaryParts.push(zh ? `${stats.frames} 个分区` : `${stats.frames} frames`);
  if (stats.links) statSummaryParts.push(zh ? `${stats.links} 个链接` : `${stats.links} links`);
  if (stats.attachments) statSummaryParts.push(zh ? `${stats.attachments} 个附件/图片` : `${stats.attachments} attachments/images`);
  if (stats.drawings) statSummaryParts.push(zh ? `${stats.drawings} 笔手绘草图` : `${stats.drawings} freehand strokes`);

  if (statSummaryParts.length > 0) {
    md.push(zh ? `> 内容概览：${statSummaryParts.join(" · ")}` : `> Summary: ${statSummaryParts.join(" · ")}`);
  }

  if (frames.length > 0) {
    md.push("", zh ? "## 分区结构" : "## Frames");
    for (const frame of frames) {
      const members: string[] = [];
      for (const [elId, box] of boxById.entries()) {
        if (elId === frame.id) continue;
        if (centerInside(box, frame.box)) {
          const label = labelById.get(elId);
          if (label) members.push(label);
        }
      }
      md.push(
        zh
          ? `- **${frame.title}**${members.length > 0 ? `：包含 ${members.join("、")}` : ""}`
          : `- **${frame.title}**${members.length > 0 ? `: contains ${members.join(", ")}` : ""}`,
      );
    }
  }

  if (mindmapSections.length > 0) {
    md.push("", zh ? "## 思维导图" : "## Mind Maps");
    for (const mm of mindmapSections) {
      md.push(...mm.lines, "");
    }
  }

  if (shapeItems.length > 0 || freeTextItems.length > 0) {
    md.push("", zh ? "## 流程图节点与文字" : "## Diagram Nodes & Text");
    for (const item of shapeItems) {
      md.push(`- [${item.kind}] ${item.text}`);
    }
    for (const item of freeTextItems) {
      md.push(`- [${zh ? "文字" : "Text"}] ${item.text}`);
    }
  }

  if (connectorLines.length > 0) {
    md.push("", zh ? "## 节点连线与逻辑流向" : "## Connectors & Flow", ...connectorLines);
  }

  if (noteSections.length > 0) {
    md.push("", zh ? "## 便签与说明内容" : "## Notes");
    for (const note of noteSections) {
      md.push(note.body, "");
    }
  }

  if (uniqueLinks.length > 0) {
    md.push("", zh ? "## 参考链接" : "## Links");
    for (const link of uniqueLinks) {
      md.push(`- [${link.title}](${link.url})`);
    }
  }

  if (collectedAttachments.length > 0) {
    md.push("", zh ? "## 附件与嵌入图片" : "## Attachments & Images");
    for (const att of collectedAttachments) {
      md.push(`- ${att.name} (${att.kind})${att.caption ? ` — ${att.caption}` : ""}`);
    }
  }

  if (brushCount > 0) {
    md.push(
      "",
      zh ? "## 手绘草图提示" : "## Freehand Sketches",
      zh
        ? `- 白板包含 ${brushCount} 笔手绘草图与视觉标注，请结合随附的高清白板快照图一并理解页面结构、圈选重点与视觉意图。`
        : `- The whiteboard contains ${brushCount} freehand strokes and annotations; use the attached high-resolution snapshot to interpret structure and visual highlights.`,
    );
  }

  const hasContent = statSummaryParts.length > 0;
  if (!hasContent) {
    md.push("", zh ? "（当前白板暂无内容）" : "(No content on this whiteboard yet)");
  }

  return {
    title,
    markdown: md.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    stats,
    hasContent,
  };
}

export function formatReasoningStatsBadge(stats: LoomReasoningStats, locale?: string | null): string {
  const zh = isZhLocale(locale);
  const parts: string[] = [];
  if (stats.mindmaps > 0) parts.push(zh ? `${stats.mindmaps} 导图` : `${stats.mindmaps} maps`);
  if (stats.notes > 0) parts.push(zh ? `${stats.notes} 便签` : `${stats.notes} notes`);
  if (stats.shapes > 0) parts.push(zh ? `${stats.shapes} 节点` : `${stats.shapes} shapes`);
  if (stats.connectors > 0) parts.push(zh ? `${stats.connectors} 连线` : `${stats.connectors} links`);
  if (stats.links > 0) parts.push(zh ? `${stats.links} 链接` : `${stats.links} URLs`);
  if (stats.attachments > 0) parts.push(zh ? `${stats.attachments} 附件` : `${stats.attachments} files`);
  if (stats.drawings > 0) parts.push(zh ? `手绘` : `sketches`);
  return parts.slice(0, 4).join(" · ");
}

export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(""));
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "application/octet-stream" });
}

function unionBounds(boxes: readonly RectBox[]): RectBox | null {
  if (boxes.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    if (b.w <= 0 || b.h <= 0) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  const pad = 40;
  return {
    x: minX - pad,
    y: minY - pad,
    w: Math.max(240, maxX - minX + pad * 2),
    h: Math.max(160, maxY - minY + pad * 2),
  };
}

function readSurfaceElementBound(el: unknown): RectBox | null {
  if (!el || typeof el !== "object") return null;
  const candidate = el as {
    elementBound?: { x?: number; y?: number; w?: number; h?: number };
    xywh?: unknown;
    type?: string;
    source?: { position?: [number, number] };
    target?: { position?: [number, number] };
    absolutePath?: Array<[number, number]>;
  };
  const eb = candidate.elementBound;
  if (
    eb &&
    typeof eb.x === "number" &&
    typeof eb.y === "number" &&
    typeof eb.w === "number" &&
    typeof eb.h === "number" &&
    Number.isFinite(eb.x) &&
    Number.isFinite(eb.y) &&
    Number.isFinite(eb.w) &&
    Number.isFinite(eb.h) &&
    (eb.w > 0 || eb.h > 0)
  ) {
    return { x: eb.x, y: eb.y, w: Math.max(4, eb.w), h: Math.max(4, eb.h) };
  }
  const parsed = parseXYWH(candidate.xywh);
  if (parsed && (parsed.w > 0 || parsed.h > 0)) {
    return { x: parsed.x, y: parsed.y, w: Math.max(4, parsed.w), h: Math.max(4, parsed.h) };
  }
  const pts: Array<[number, number]> = [];
  if (Array.isArray(candidate.absolutePath)) {
    for (const p of candidate.absolutePath) {
      if (Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number") pts.push([p[0], p[1]]);
    }
  }
  if (Array.isArray(candidate.source?.position) && candidate.source.position.length >= 2) {
    pts.push([candidate.source.position[0], candidate.source.position[1]]);
  }
  if (Array.isArray(candidate.target?.position) && candidate.target.position.length >= 2) {
    pts.push([candidate.target.position[0], candidate.target.position[1]]);
  }
  if (pts.length > 0) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [px, py] of pts) {
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
    if (Number.isFinite(minX) && Number.isFinite(minY)) {
      return { x: minX, y: minY, w: Math.max(8, maxX - minX), h: Math.max(8, maxY - minY) };
    }
  }
  return null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [""];
  const lines: string[] = [];
  for (const rawParagraph of text.split(/\r?\n/)) {
    if (!rawParagraph) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const char of Array.from(rawParagraph)) {
      const next = current + char;
      if (current && ctx.measureText(next).width > maxWidth) {
        lines.push(current);
        current = char === " " ? "" : char;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function resolveNoteFillColor(rawColor: unknown, isDark: boolean): string {
  const fallback = isDark ? "#202127" : "#ffffff";
  const value =
    typeof rawColor === "string"
      ? rawColor
      : rawColor && typeof rawColor === "object" && "normal" in rawColor
        ? String((rawColor as { normal?: unknown }).normal ?? "")
        : "";
  if (!value) return fallback;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^rgba?\(/i.test(value)) {
    return value;
  }
  const lower = value.toLowerCase();
  if (lower.includes("yellow")) return isDark ? "#332d18" : "#fef9c3";
  if (lower.includes("orange")) return isDark ? "#362519" : "#ffedd5";
  if (lower.includes("red") || lower.includes("pink") || lower.includes("rose")) return isDark ? "#351d24" : "#ffe4e6";
  if (lower.includes("purple") || lower.includes("violet")) return isDark ? "#2b2038" : "#f3e8ff";
  if (lower.includes("blue") || lower.includes("sky")) return isDark ? "#1c2a3a" : "#dbeafe";
  if (lower.includes("green") || lower.includes("teal")) return isDark ? "#1a3026" : "#dcfce7";
  if (lower.includes("grey") || lower.includes("gray")) return isDark ? "#27282e" : "#f3f4f6";
  return fallback;
}

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';
const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

interface RenderableNoteLine {
  text: string;
  font: string;
  lineHeight: number;
  indent: number;
  color?: string;
  prefix?: string;
  isQuote?: boolean;
  isCode?: boolean;
  isDivider?: boolean;
}

function collectNoteRenderLines(block: BlockModel, isDark: boolean, depth = 0): RenderableNoteLine[] {
  const lines: RenderableNoteLine[] = [];
  const props = block as unknown as Record<string, unknown>;
  const flavour = block.flavour;
  const textColor = isDark ? "#eceef2" : "#18181b";
  const mutedColor = isDark ? "#a1a1aa" : "#52525b";
  const linkColor = isDark ? "#60a5fa" : "#2563eb";
  const indent = Math.min(depth, 4) * 16;

  if (flavour === "affine:paragraph") {
    const text = readYText(props.text);
    const type = typeof props.type === "string" ? props.type : "text";
    if (text) {
      if (type === "h1") lines.push({ text, font: `700 20px ${FONT_STACK}`, lineHeight: 28, indent, color: textColor });
      else if (type === "h2") lines.push({ text, font: `700 17px ${FONT_STACK}`, lineHeight: 24, indent, color: textColor });
      else if (type === "h3") lines.push({ text, font: `600 15px ${FONT_STACK}`, lineHeight: 22, indent, color: textColor });
      else if (type === "quote") {
        lines.push({ text, font: `400 14px ${FONT_STACK}`, lineHeight: 21, indent: indent + 10, color: mutedColor, isQuote: true });
      } else {
        lines.push({ text, font: `400 14px ${FONT_STACK}`, lineHeight: 21, indent, color: textColor });
      }
    }
  } else if (flavour === "affine:list") {
    const text = readYText(props.text);
    const type = typeof props.type === "string" ? props.type : "bulleted";
    if (text) {
      const prefix = type === "todo" ? (props.checked === true ? "☑ " : "☐ ") : type === "numbered" ? "• " : "• ";
      lines.push({ text: `${prefix}${text}`, font: `400 14px ${FONT_STACK}`, lineHeight: 21, indent: indent + 4, color: textColor });
    }
  } else if (flavour === "affine:code") {
    const text = readYText(props.text);
    if (text) {
      lines.push({ text, font: `400 12px ${MONO_STACK}`, lineHeight: 18, indent: indent + 6, color: textColor, isCode: true });
    }
  } else if (flavour === "affine:divider") {
    lines.push({ text: "", font: `400 12px ${FONT_STACK}`, lineHeight: 12, indent, isDivider: true });
  } else if (flavour === "affine:bookmark") {
    const bm = block as unknown as BookmarkBlockModel;
    const label = (typeof bm.title === "string" && bm.title.trim()) || (typeof bm.url === "string" ? bm.url : "Link");
    lines.push({ text: `🔗 ${label}`, font: `500 13px ${FONT_STACK}`, lineHeight: 20, indent, color: linkColor });
  } else if (flavour === "affine:attachment") {
    const att = block as unknown as AttachmentBlockModel;
    const label = (typeof att.name === "string" && att.name.trim()) || "Attachment";
    lines.push({ text: `📎 ${label}`, font: `500 13px ${FONT_STACK}`, lineHeight: 20, indent, color: mutedColor });
  } else if (flavour === "affine:image") {
    const img = block as unknown as ImageBlockModel;
    const caption = typeof img.caption === "string" && img.caption.trim() ? img.caption.trim() : "Image";
    lines.push({ text: `🖼 ${caption}`, font: `500 13px ${FONT_STACK}`, lineHeight: 20, indent, color: mutedColor });
  } else if (flavour === "affine:edgeless-text") {
    const text = readYText(props.text);
    if (text) {
      lines.push({ text, font: `500 15px ${FONT_STACK}`, lineHeight: 22, indent, color: textColor });
    }
  }

  for (const child of block.children) {
    lines.push(...collectNoteRenderLines(child, isDark, flavour === "affine:note" ? depth : depth + 1));
  }
  return lines;
}

function drawNoteCard(
  ctx: CanvasRenderingContext2D,
  note: NoteBlockModel,
  box: RectBox,
  isDark: boolean,
): void {
  const fill = resolveNoteFillColor((note as unknown as { background?: unknown }).background, isDark);
  const border = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const padX = 18;
  const padY = 16;

  ctx.save();
  ctx.shadowColor = isDark ? "rgba(0, 0, 0, 0.35)" : "rgba(15, 23, 42, 0.08)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 3;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 10);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 10);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  const items = collectNoteRenderLines(note, isDark, 0);
  let cursorY = box.y + padY;
  const maxY = box.y + box.h - padY;
  const contentWidth = Math.max(40, box.w - padX * 2);

  for (const item of items) {
    if (cursorY > maxY) break;
    if (item.isDivider) {
      ctx.beginPath();
      ctx.moveTo(box.x + padX, cursorY + 6);
      ctx.lineTo(box.x + box.w - padX, cursorY + 6);
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
      cursorY += 14;
      continue;
    }

    ctx.font = item.font;
    ctx.textBaseline = "top";
    const wrapped = wrapTextLines(ctx, item.text, Math.max(40, contentWidth - item.indent));
    const blockHeight = wrapped.length * item.lineHeight;

    if (item.isCode) {
      drawRoundedRect(ctx, box.x + padX + item.indent - 6, cursorY - 3, contentWidth - item.indent + 6, blockHeight + 6, 5);
      ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.05)";
      ctx.fill();
    } else if (item.isQuote) {
      ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.25)" : "rgba(15, 23, 42, 0.22)";
      ctx.fillRect(box.x + padX + item.indent - 10, cursorY + 2, 3, Math.max(14, blockHeight - 4));
    }

    ctx.fillStyle = item.color ?? (isDark ? "#eceef2" : "#18181b");
    for (const line of wrapped) {
      if (cursorY > maxY) break;
      ctx.fillText(line, box.x + padX + item.indent, cursorY);
      cursorY += item.lineHeight;
    }
    cursorY += 5;
  }

  ctx.restore();
}

async function decodeImageBlockSource(
  editor: EdgelessEditor,
  imgBlock: ImageBlockModel,
): Promise<HTMLImageElement | null> {
  try {
    const view = editor.host?.view?.getBlock(imgBlock.id) as HTMLElement | null;
    const domImg = view?.querySelector("img") as HTMLImageElement | null;
    if (domImg && domImg.complete && domImg.naturalWidth > 0) {
      return domImg;
    }
  } catch {
    // Fall back to blobSync lookup.
  }

  try {
    const sourceId = imgBlock.sourceId;
    if (!sourceId) return null;
    const blob = await imgBlock.doc.blobSync.get(sourceId);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    try {
      const loaded = await new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
      });
      return loaded;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

export async function captureReasoningSnapshotPng(
  editor: EdgelessEditor,
  options?: { selectedOnly?: boolean; locale?: string | null },
): Promise<{ blob: Blob; base64: string; width: number; height: number } | null> {
  try {
    const host = editor.host;
    const doc = editor.doc;
    if (!host || !doc) return null;

    const edgelessRoot = host.querySelector("affine-edgeless-root") as
      | (HTMLElement & {
          gfx?: {
            selection?: { selectedElements?: Array<{ id: string; xywh?: string }> };
            viewport?: { zoom?: number };
          };
          surface?: {
            renderer?: {
              getCanvasByBound?: (
                bound: RectBox,
                surfaceElements?: unknown[],
                canvas?: HTMLCanvasElement,
                clearBeforeDrawing?: boolean,
                withZoom?: boolean,
              ) => HTMLCanvasElement;
            };
          };
        })
      | null;

    const selected = options?.selectedOnly ? edgelessRoot?.gfx?.selection?.selectedElements ?? [] : [];
    const selectedIds = selected.length > 0 ? new Set(selected.map((item) => item.id)) : null;

    const surfaceModel = getSurfaceBlock(doc);
    // Expand selected mindmap/group IDs to include their member elements.
    if (selectedIds && surfaceModel) {
      for (const el of surfaceModel.elementModels) {
        if (!selectedIds.has(el.id)) continue;
        const candidate = el as unknown as { type?: string; tree?: MindmapNode; childIds?: string[] };
        if (candidate.type === "mindmap" && candidate.tree) {
          collectMindmapElementIds(candidate.tree, selectedIds);
        }
        if (Array.isArray(candidate.childIds)) {
          for (const cid of candidate.childIds) selectedIds.add(cid);
        }
      }
    }

    const includeId = (id: string) => !selectedIds || selectedIds.has(id);
    const zoom = Math.max(0.1, edgelessRoot?.gfx?.viewport?.zoom ?? 1);

    const resolveBlockBox = (blockId: string, xywh: unknown, measureDomHeight = false): RectBox | null => {
      const box = parseXYWH(xywh);
      if (!box) return null;
      if (measureDomHeight) {
        try {
          const blockEl = host.view?.getBlock(blockId) as HTMLElement | null;
          const rect = blockEl?.getBoundingClientRect();
          if (rect && rect.height > 0) {
            const unscaledH = rect.height / zoom;
            if (unscaledH > box.h) {
              return { ...box, h: Math.ceil(unscaledH) };
            }
          }
        } catch {
          // Use persisted xywh height.
        }
      }
      return box;
    };

    const boxes: RectBox[] = [];
    const frames: Array<{ model: FrameBlockModel; box: RectBox }> = [];
    const notes: Array<{ model: NoteBlockModel; box: RectBox }> = [];
    const images: Array<{ model: ImageBlockModel; box: RectBox }> = [];
    const edgelessTexts: Array<{ model: BlockModel; box: RectBox }> = [];
    const bookmarks: Array<{ model: BookmarkBlockModel; box: RectBox }> = [];
    const attachments: Array<{ model: AttachmentBlockModel; box: RectBox }> = [];

    for (const block of doc.getBlocksByFlavour("affine:frame")) {
      if (!includeId(block.id)) continue;
      const model = block.model as FrameBlockModel;
      const box = resolveBlockBox(block.id, model.xywh);
      if (box) {
        boxes.push(box);
        frames.push({ model, box });
      }
    }
    for (const block of doc.getBlocksByFlavour("affine:note")) {
      if (!includeId(block.id)) continue;
      const model = block.model as NoteBlockModel;
      // Skip completely empty placeholder notes so they don't bloat the preview crop.
      if (collectNoteRenderLines(model, false, 0).length === 0) continue;
      const box = resolveBlockBox(block.id, model.xywh, true);
      if (box) {
        boxes.push(box);
        notes.push({ model, box });
      }
    }
    for (const block of doc.getBlocksByFlavour("affine:image")) {
      if (!includeId(block.id)) continue;
      const model = block.model as ImageBlockModel;
      if (doc.getParent(model)?.flavour === "affine:note") continue;
      const box = resolveBlockBox(block.id, model.xywh);
      if (box) {
        boxes.push(box);
        images.push({ model, box });
      }
    }
    for (const block of doc.getBlocksByFlavour("affine:edgeless-text")) {
      if (!includeId(block.id)) continue;
      const box = resolveBlockBox(block.id, (block.model as unknown as { xywh?: unknown }).xywh, true);
      if (box) {
        boxes.push(box);
        edgelessTexts.push({ model: block.model, box });
      }
    }
    for (const block of doc.getBlocksByFlavour("affine:bookmark")) {
      if (!includeId(block.id)) continue;
      const model = block.model as BookmarkBlockModel;
      if (doc.getParent(model)?.flavour === "affine:note") continue;
      const box = resolveBlockBox(block.id, model.xywh);
      if (box) {
        boxes.push(box);
        bookmarks.push({ model, box });
      }
    }
    for (const block of doc.getBlocksByFlavour("affine:attachment")) {
      if (!includeId(block.id)) continue;
      const model = block.model as AttachmentBlockModel;
      if (doc.getParent(model)?.flavour === "affine:note") continue;
      const box = resolveBlockBox(block.id, model.xywh);
      if (box) {
        boxes.push(box);
        attachments.push({ model, box });
      }
    }

    const surfaceElements: unknown[] = [];
    if (surfaceModel) {
      for (const el of surfaceModel.elementModels) {
        if (!includeId(el.id)) continue;
        const b = readSurfaceElementBound(el);
        if (b) boxes.push(b);
        surfaceElements.push(el);
      }
    }

    const bound = unionBounds(boxes);
    if (!bound) return null;

    const isDark = editor.closest(".loom-bs-root")?.getAttribute("data-theme") === "dark";
    const bg = isDark ? "#18191e" : "#ffffff";
    const maxDim = 1600;
    const targetDpr = Math.min(2, window.devicePixelRatio || 1);
    const scale = Math.min(targetDpr, maxDim / Math.max(bound.w, bound.h));
    const outW = Math.max(240, Math.round(bound.w * scale));
    const outH = Math.max(160, Math.round(bound.h * scale));

    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext("2d");
    if (!ctx) return null;

    // 1. Clean board background + subtle dot grid
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, outW, outH);

    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-bound.x, -bound.y);

    // Subtle grid dots (24px spacing in board space)
    const gridStep = 24;
    if (bound.w * bound.h < 4_500_000) {
      ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.09)";
      const startX = Math.ceil(bound.x / gridStep) * gridStep;
      const startY = Math.ceil(bound.y / gridStep) * gridStep;
      for (let gx = startX; gx < bound.x + bound.w; gx += gridStep) {
        for (let gy = startY; gy < bound.y + bound.h; gy += gridStep) {
          ctx.fillRect(gx, gy, 1.2, 1.2);
        }
      }
    }

    // 2. Frames (background grouping containers)
    for (const { model, box } of frames) {
      const frameTitle = readYText(model.title) || pickLocaleText(options?.locale, "未命名分区", "Untitled Frame");
      ctx.save();
      drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 12);
      ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(241, 245, 249, 0.55)";
      ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(148, 163, 184, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.font = `600 13px ${FONT_STACK}`;
      ctx.fillStyle = isDark ? "#d4d4d8" : "#475569";
      ctx.textBaseline = "bottom";
      ctx.fillText(frameTitle, box.x + 8, box.y - 6);
      ctx.restore();
    }

    // 3. Top-level embedded images
    for (const { model, box } of images) {
      const loaded = await decodeImageBlockSource(editor, model);
      if (!loaded) continue;
      ctx.save();
      drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 8);
      ctx.clip();
      ctx.drawImage(loaded, box.x, box.y, box.w, box.h);
      ctx.restore();
    }

    // 4. Notes (rich text cards rendered crisply without html2canvas)
    for (const { model, box } of notes) {
      drawNoteCard(ctx, model, box, isDark);
    }

    // 5. Edgeless free text blocks
    for (const { model, box } of edgelessTexts) {
      const lines = collectNoteRenderLines(model, isDark, 0);
      let cursorY = box.y + 4;
      ctx.save();
      for (const item of lines) {
        ctx.font = item.font;
        ctx.fillStyle = item.color ?? (isDark ? "#eceef2" : "#18181b");
        ctx.textBaseline = "top";
        for (const line of wrapTextLines(ctx, item.text, Math.max(80, box.w))) {
          ctx.fillText(line, box.x + 4, cursorY);
          cursorY += item.lineHeight;
        }
      }
      ctx.restore();
    }

    // 6. Top-level bookmarks & attachments
    for (const { model, box } of bookmarks) {
      const label = (typeof model.title === "string" && model.title.trim()) || model.url || pickLocaleText(options?.locale, "链接", "Link");
      const url = typeof model.url === "string" ? model.url : "";
      ctx.save();
      drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 10);
      ctx.fillStyle = isDark ? "#202127" : "#ffffff";
      ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `600 13px ${FONT_STACK}`;
      ctx.fillStyle = isDark ? "#f4f4f5" : "#18181b";
      ctx.textBaseline = "top";
      ctx.fillText(`🔗 ${label}`, box.x + 14, box.y + 14, Math.max(40, box.w - 28));
      if (url && url !== label) {
        ctx.font = `400 11px ${FONT_STACK}`;
        ctx.fillStyle = isDark ? "#9ca3af" : "#64748b";
        ctx.fillText(url, box.x + 14, box.y + 36, Math.max(40, box.w - 28));
      }
      ctx.restore();
    }

    for (const { model, box } of attachments) {
      const label = (typeof model.name === "string" && model.name.trim()) || pickLocaleText(options?.locale, "附件", "Attachment");
      ctx.save();
      drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 10);
      ctx.fillStyle = isDark ? "#202127" : "#f8fafc";
      ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `500 13px ${FONT_STACK}`;
      ctx.fillStyle = isDark ? "#f4f4f5" : "#18181b";
      ctx.textBaseline = "middle";
      ctx.fillText(`📎 ${label}`, box.x + 14, box.y + box.h / 2, Math.max(40, box.w - 28));
      ctx.restore();
    }

    // 7. Native BlockSuite Surface Canvas (shapes, connectors, mindmaps, brush strokes, surface texts)
    if (surfaceElements.length > 0 && typeof edgelessRoot?.surface?.renderer?.getCanvasByBound === "function") {
      try {
        const surfaceCanvas = edgelessRoot.surface.renderer.getCanvasByBound(
          bound,
          selectedIds ? surfaceElements : undefined,
          undefined,
          true,
          false,
        );
        if (surfaceCanvas && surfaceCanvas.width > 0 && surfaceCanvas.height > 0) {
          ctx.drawImage(surfaceCanvas, bound.x, bound.y, bound.w, bound.h);
        }
      } catch {
        // Surface render is best-effort; blocks already rendered cleanly above.
      }
    }

    ctx.restore();

    const blob = await canvasToPngBlob(out);
    if (!blob) return null;
    return {
      blob,
      base64: await blobToBase64(blob),
      width: outW,
      height: outH,
    };
  } catch {
    // Best-effort snapshot capture.
  }
  return null;
}

function resolveSnapshotColor(raw: unknown, fallback: string, isDark: boolean): string {
  const value =
    typeof raw === "string"
      ? raw
      : raw && typeof raw === "object" && "normal" in raw
        ? String((raw as { normal?: unknown }).normal ?? "")
        : "";
  if (!value) return fallback;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^rgba?\(/i.test(value)) return value;
  const lower = value.toLowerCase();
  if (lower.includes("transparent")) return "transparent";
  if (lower.includes("white")) return isDark ? "#202127" : "#ffffff";
  if (lower.includes("black")) return isDark ? "#f4f4f5" : "#18181b";
  if (lower.includes("purple") || lower.includes("violet")) return "#7c3aed";
  if (lower.includes("magenta") || lower.includes("pink") || lower.includes("rose")) return "#ec4899";
  if (lower.includes("orange")) return "#f59e0b";
  if (lower.includes("yellow")) return "#facc15";
  if (lower.includes("red")) return "#ef4444";
  if (lower.includes("green") || lower.includes("teal")) return "#10b981";
  if (lower.includes("blue") || lower.includes("sky")) return "#3b82f6";
  if (lower.includes("grey") || lower.includes("gray")) return "#94a3b8";
  return fallback;
}

function readSnapshotDeltaText(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const delta = (raw as { delta?: unknown }).delta;
  if (!Array.isArray(delta)) return "";
  return delta
    .map((op) => (op && typeof op === "object" && typeof (op as { insert?: unknown }).insert === "string" ? (op as { insert: string }).insert : ""))
    .join("")
    .trim();
}

function collectSnapshotBlockTexts(node: unknown, out: string[]): void {
  if (!node || typeof node !== "object") return;
  const block = node as { props?: { text?: unknown; title?: unknown }; children?: unknown[] };
  const text = readSnapshotDeltaText(block.props?.text);
  if (text) out.push(text);
  if (Array.isArray(block.children)) {
    for (const child of block.children) collectSnapshotBlockTexts(child, out);
  }
}

/**
 * Fast, pure-data miniature preview renderer directly from a persisted BlockSuite DocSnapshot.
 * Used as an instant fit-to-view fallback for cards whose on-disk PNG is missing or stale.
 */
export function renderReasoningSnapshotFallbackDataUrl(
  snapshot: unknown,
  isDark = false,
  locale?: string | null,
): string | null {
  if (typeof document === "undefined" || !snapshot || typeof snapshot !== "object") return null;
  const blocksRoot = (snapshot as { blocks?: { children?: unknown[] } }).blocks;
  const topChildren = Array.isArray(blocksRoot?.children) ? blocksRoot.children : [];
  if (topChildren.length === 0) return null;

  const boxes: RectBox[] = [];
  const frames: Array<{ box: RectBox; title: string }> = [];
  const notes: Array<{ box: RectBox; lines: string[]; fill: string }> = [];
  const shapes = new Map<string, { box: RectBox; text: string; fill: string; stroke: string; shapeType: string }>();
  const mindmapEdges: Array<{ parentId: string; childId: string; color: string }> = [];
  const connectors: Array<{ x1: number; y1: number; x2: number; y2: number; color: string }> = [];

  for (const child of topChildren) {
    if (!child || typeof child !== "object") continue;
    const item = child as { flavour?: string; props?: Record<string, unknown>; children?: unknown[] };
    if (item.flavour === "affine:frame") {
      const box = parseXYWH(item.props?.xywh);
      if (box) {
        boxes.push(box);
        frames.push({ box, title: readSnapshotDeltaText(item.props?.title) || pickLocaleText(locale, "分区", "Frame") });
      }
    } else if (item.flavour === "affine:note") {
      const lines: string[] = [];
      collectSnapshotBlockTexts(item, lines);
      if (lines.length === 0) continue;
      const box = parseXYWH(item.props?.xywh);
      if (box) {
        boxes.push(box);
        notes.push({ box, lines, fill: resolveNoteFillColor(item.props?.background, isDark) });
      }
    } else if (item.flavour === "affine:surface" && item.props?.elements && typeof item.props.elements === "object") {
      const elements = item.props.elements as Record<string, Record<string, unknown>>;
      for (const [id, el] of Object.entries(elements)) {
        if (!el || typeof el !== "object") continue;
        if (el.type === "shape") {
          const box = parseXYWH(el.xywh);
          if (!box) continue;
          boxes.push(box);
          shapes.set(id, {
            box,
            text: readSnapshotDeltaText(el.text),
            fill: resolveSnapshotColor(el.fillColor, isDark ? "#202127" : "#ffffff", isDark),
            stroke: resolveSnapshotColor(el.strokeColor, isDark ? "#71717a" : "#94a3b8", isDark),
            shapeType: typeof el.shapeType === "string" ? el.shapeType : "rect",
          });
        } else if (el.type === "text") {
          const box = parseXYWH(el.xywh);
          const text = readSnapshotDeltaText(el.text);
          if (box && text) {
            boxes.push(box);
            notes.push({ box, lines: [text], fill: "transparent" });
          }
        }
      }
      for (const el of Object.values(elements)) {
        if (!el || typeof el !== "object") continue;
        if (el.type === "mindmap") {
          const treeJson = (el.children as { json?: Record<string, { parent?: string }> } | undefined)?.json;
          if (treeJson && typeof treeJson === "object") {
            for (const [nodeId, meta] of Object.entries(treeJson)) {
              if (meta?.parent && shapes.has(meta.parent) && shapes.has(nodeId)) {
                const childShape = shapes.get(nodeId)!;
                mindmapEdges.push({ parentId: meta.parent, childId: nodeId, color: childShape.stroke });
              }
            }
          }
        } else if (el.type === "connector") {
          const src = el.source as { id?: string; position?: [number, number] } | undefined;
          const dst = el.target as { id?: string; position?: [number, number] } | undefined;
          const srcBox = src?.id ? shapes.get(src.id)?.box : null;
          const dstBox = dst?.id ? shapes.get(dst.id)?.box : null;
          const x1 = srcBox ? srcBox.x + srcBox.w / 2 : src?.position?.[0];
          const y1 = srcBox ? srcBox.y + srcBox.h / 2 : src?.position?.[1];
          const x2 = dstBox ? dstBox.x + dstBox.w / 2 : dst?.position?.[0];
          const y2 = dstBox ? dstBox.y + dstBox.h / 2 : dst?.position?.[1];
          if (typeof x1 === "number" && typeof y1 === "number" && typeof x2 === "number" && typeof y2 === "number") {
            boxes.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(8, Math.abs(x2 - x1)), h: Math.max(8, Math.abs(y2 - y1)) });
            connectors.push({ x1, y1, x2, y2, color: resolveSnapshotColor(el.stroke, "#94a3b8", isDark) });
          }
        }
      }
    }
  }

  const bound = unionBounds(boxes);
  if (!bound) return null;

  const maxDim = 960;
  const scale = Math.min(2, maxDim / Math.max(bound.w, bound.h));
  const outW = Math.max(240, Math.round(bound.w * scale));
  const outH = Math.max(160, Math.round(bound.h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = isDark ? "#18191e" : "#ffffff";
  ctx.fillRect(0, 0, outW, outH);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-bound.x, -bound.y);

  // Frames
  for (const frame of frames) {
    drawRoundedRect(ctx, frame.box.x, frame.box.y, frame.box.w, frame.box.h, 12);
    ctx.fillStyle = isDark ? "rgba(255,255,255,0.04)" : "rgba(241,245,249,0.55)";
    ctx.fill();
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.16)" : "rgba(148,163,184,0.55)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Notes
  for (const note of notes) {
    if (note.fill !== "transparent") {
      ctx.save();
      ctx.shadowColor = isDark ? "rgba(0,0,0,0.3)" : "rgba(15,23,42,0.07)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 2;
      drawRoundedRect(ctx, note.box.x, note.box.y, note.box.w, note.box.h, 10);
      ctx.fillStyle = note.fill;
      ctx.fill();
      ctx.restore();
      drawRoundedRect(ctx, note.box.x, note.box.y, note.box.w, note.box.h, 10);
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.save();
    drawRoundedRect(ctx, note.box.x, note.box.y, note.box.w, note.box.h, 10);
    ctx.clip();
    ctx.font = `400 14px ${FONT_STACK}`;
    ctx.fillStyle = isDark ? "#eceef2" : "#18181b";
    ctx.textBaseline = "top";
    let cy = note.box.y + 16;
    for (const para of note.lines) {
      for (const line of wrapTextLines(ctx, para, Math.max(40, note.box.w - 36))) {
        if (cy > note.box.y + note.box.h - 12) break;
        ctx.fillText(line, note.box.x + 18, cy);
        cy += 21;
      }
      cy += 4;
    }
    ctx.restore();
  }

  // Mindmap smooth bezier branches
  for (const edge of mindmapEdges) {
    const p = shapes.get(edge.parentId)?.box;
    const c = shapes.get(edge.childId)?.box;
    if (!p || !c) continue;
    const goRight = c.x >= p.x;
    const sx = goRight ? p.x + p.w : p.x;
    const sy = p.y + p.h / 2;
    const ex = goRight ? c.x : c.x + c.w;
    const ey = c.y + c.h / 2;
    const midX = (sx + ex) / 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(midX, sy, midX, ey, ex, ey);
    ctx.strokeStyle = edge.color;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  // Connectors
  for (const conn of connectors) {
    ctx.beginPath();
    ctx.moveTo(conn.x1, conn.y1);
    ctx.lineTo(conn.x2, conn.y2);
    ctx.strokeStyle = conn.color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Shapes
  for (const shape of shapes.values()) {
    ctx.save();
    if (shape.shapeType === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(
        shape.box.x + shape.box.w / 2,
        shape.box.y + shape.box.h / 2,
        shape.box.w / 2,
        shape.box.h / 2,
        0,
        0,
        Math.PI * 2,
      );
    } else {
      drawRoundedRect(ctx, shape.box.x, shape.box.y, shape.box.w, shape.box.h, 8);
    }
    if (shape.fill !== "transparent") {
      ctx.fillStyle = shape.fill;
      ctx.fill();
    }
    if (shape.stroke !== "transparent") {
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (shape.text) {
      ctx.font = `500 14px ${FONT_STACK}`;
      ctx.fillStyle = isDark ? "#f4f4f5" : "#18181b";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(shape.text, shape.box.x + shape.box.w / 2, shape.box.y + shape.box.h / 2, Math.max(24, shape.box.w - 16));
    }
    ctx.restore();
  }

  ctx.restore();
  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

export function parseReasoningFileEnvelope(
  rawText: string,
  filePath?: string,
  locale?: string | null,
): LoomReasoningFileEnvelope | null {
  if (!rawText || !rawText.trim()) return null;
  try {
    const parsed = JSON.parse(rawText) as Partial<LoomReasoningFileEnvelope>;
    if (parsed && parsed.format === "loom-reasoning-v1" && parsed.snapshot && typeof parsed.snapshot === "object") {
      return {
        format: "loom-reasoning-v1",
        title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title : reasoningDisplayName(filePath ?? "", locale),
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
        snapshot: parsed.snapshot,
        ...(parsed.assets && typeof parsed.assets === "object" ? { assets: parsed.assets } : {}),
        aiContextMarkdown: typeof parsed.aiContextMarkdown === "string" ? parsed.aiContextMarkdown : "",
        ...(typeof parsed.previewPngPath === "string" ? { previewPngPath: parsed.previewPngPath } : {}),
        ...(typeof parsed.previewVersion === "number" ? { previewVersion: parsed.previewVersion } : {}),
        ...(typeof parsed.aiContextPath === "string" ? { aiContextPath: parsed.aiContextPath } : {}),
        stats: parsed.stats ?? {
          notes: 0,
          mindmaps: 0,
          shapes: 0,
          connectors: 0,
          frames: 0,
          links: 0,
          attachments: 0,
          drawings: 0,
        },
      };
    }
  } catch {
    // Legacy or empty file — caller initializes a fresh doc.
  }
  return null;
}
