import { getCanvasActiveLocale } from "../platform/canvas-locale";

export type WebpageInteractionMode = "select" | "interact";
export type WebpageViewportPreset = "desktop" | "tablet" | "mobile";
export type WebpageElementKind = "text" | "image" | "container";

export const WEBPAGE_VIEWPORT_WIDTHS: Record<WebpageViewportPreset, number> = {
  desktop: 1440,
  tablet: 768,
  mobile: 390,
};

export const WEBPAGE_FOLD_HEIGHTS: Record<WebpageViewportPreset, number> = {
  desktop: 900,
  tablet: 1024,
  mobile: 844,
};

export const WEBPAGE_LONG_PAGE_THRESHOLD = 1600;
export const WEBPAGE_MAX_AUTO_HEIGHT = 16000;
export const WEBPAGE_MIN_CARD_HEIGHT = 240;

export type WebpageElementAnchor = {
  kind: WebpageElementKind;
  tag: string;
  selector: string;
  textPreview?: string;
  imageSrc?: string;
  aspectWidth?: number;
  aspectHeight?: number;
  outerHtmlSnippet: string;
};

export type SupportedImageRatio =
  | "1:1"
  | "2:3"
  | "3:2"
  | "3:4"
  | "4:3"
  | "4:5"
  | "5:4"
  | "9:16"
  | "16:9"
  | "21:9";

const RATIO_CANDIDATES: ReadonlyArray<{ label: SupportedImageRatio; value: number }> = [
  { label: "1:1", value: 1 },
  { label: "2:3", value: 2 / 3 },
  { label: "3:2", value: 3 / 2 },
  { label: "3:4", value: 3 / 4 },
  { label: "4:3", value: 4 / 3 },
  { label: "4:5", value: 4 / 5 },
  { label: "5:4", value: 5 / 4 },
  { label: "9:16", value: 9 / 16 },
  { label: "16:9", value: 16 / 9 },
  { label: "21:9", value: 21 / 9 },
];

/**
 * Pick the closest supported image-generation aspect ratio for an element's
 * rendered box dimensions.
 */
export function matchClosestImageRatio(width?: number, height?: number): SupportedImageRatio {
  if (
    !width ||
    !height ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return "1:1";
  }
  const actual = width / height;
  let best = RATIO_CANDIDATES[0]!;
  let bestDiff = Math.abs(Math.log(actual / best.value));
  for (const candidate of RATIO_CANDIDATES) {
    const diff = Math.abs(Math.log(actual / candidate.value));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best.label;
}

export type WebpageStylePatch = {
  color?: string;
  backgroundColor?: string;
  fontSize?: string;
  lineHeight?: string;
  fontWeight?: string;
  padding?: string;
  borderRadius?: string;
};

export type WebpageLayerItem = {
  element: Element;
  kind: WebpageElementKind;
  tag: string;
  label: string;
  depth: number;
  selected: boolean;
};

const TEXT_TAGS = new Set([
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "P",
  "SPAN",
  "A",
  "BUTTON",
  "LABEL",
  "LI",
  "BLOCKQUOTE",
  "FIGCAPTION",
  "STRONG",
  "EM",
  "SMALL",
  "MARK",
  "CODE",
  "TD",
  "TH",
  "DT",
  "DD",
  "TIME",
]);

const BLOCK_CHILD_TAGS = new Set([
  "DIV",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "NAV",
  "MAIN",
  "ASIDE",
  "UL",
  "OL",
  "TABLE",
  "FORM",
  "FIGURE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "P",
]);

const SKIP_TAGS = new Set(["HTML", "BODY", "HEAD", "SCRIPT", "STYLE", "META", "LINK", "NOSCRIPT"]);

const EDITOR_STYLE_ATTR = "data-loom-editor-style";
export const CANVAS_STABILIZER_STYLE_ATTR = "data-loom-canvas-stabilizer";
const EDITOR_TRANSIENT_ATTRS = [
  "data-loom-hover",
  "data-loom-selected",
  "data-loom-editing",
  "data-loom-vh-id",
  "data-loom-canvas-backdrop",
  "data-loom-canvas-sticky-track",
  "data-loom-webgl-overexposed",
  "contenteditable",
];

function extractBackgroundImageUrl(el: Element): string | undefined {
  const inlineBg = (el as HTMLElement).style?.backgroundImage || "";
  let bg = inlineBg;
  if (!bg || bg === "none") {
    try {
      const view = el.ownerDocument?.defaultView;
      bg = view?.getComputedStyle(el).backgroundImage || "";
    } catch {
      bg = "";
    }
  }
  const match = bg.match(/url\((['"]?)(.*?)\1\)/i);
  const url = match?.[2]?.trim();
  return url && !url.startsWith("none") ? url : undefined;
}

function hasDirectNonEmptyText(el: Element): boolean {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3 && (node.textContent?.trim().length ?? 0) > 0) {
      return true;
    }
  }
  return false;
}

function hasBlockElementChild(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    if (BLOCK_CHILD_TAGS.has(child.tagName.toUpperCase())) return true;
  }
  return false;
}

export function classifyWebpageElement(el: Element): WebpageElementKind {
  const tag = el.tagName.toUpperCase();
  if (tag === "IMG" || tag === "PICTURE" || tag === "CANVAS") return "image";

  if (tag === "SVG") {
    const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    if (rect && (rect.width >= 48 || rect.height >= 48)) return "image";
    return "container";
  }

  const bgUrl = extractBackgroundImageUrl(el);
  if (bgUrl && !hasDirectNonEmptyText(el) && el.children.length <= 2) {
    return "image";
  }

  if (TEXT_TAGS.has(tag)) {
    if ((tag === "A" || tag === "LI" || tag === "BUTTON") && hasBlockElementChild(el)) {
      return "container";
    }
    return "text";
  }

  if (el.children.length === 0 && hasDirectNonEmptyText(el)) {
    return "text";
  }

  return "container";
}

export function pickSelectableElement(rawTarget: Element | null, doc: Document): Element | null {
  let current: Element | null = rawTarget;
  while (current && current !== doc.body && current !== doc.documentElement) {
    const tag = current.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) return null;

    if (current.namespaceURI === "http://www.w3.org/2000/svg" && tag !== "SVG") {
      current = current.parentElement;
      continue;
    }

    if (tag === "SVG") {
      const rect =
        typeof current.getBoundingClientRect === "function"
          ? current.getBoundingClientRect()
          : null;
      const isSmallIcon = rect ? rect.width < 48 && rect.height < 48 : true;
      if (
        isSmallIcon &&
        current.parentElement &&
        !SKIP_TAGS.has(current.parentElement.tagName.toUpperCase())
      ) {
        current = current.parentElement;
        continue;
      }
    }

    return current;
  }
  return null;
}

export function buildElementSelector(el: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && current.tagName && depth < 5) {
    const tag = current.tagName.toLowerCase();
    if (tag === "html" || tag === "body") break;

    if (current.id && /^[a-zA-Z][\w-]*$/.test(current.id)) {
      parts.unshift(`#${current.id}`);
      break;
    }

    const parent: Element | null = current.parentElement;
    let segment = tag;
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (sibling) => sibling.tagName === current!.tagName,
      );
      if (siblings.length > 1) {
        const index = siblings.indexOf(current) + 1;
        segment = `${tag}:nth-of-type(${index})`;
      }
    }
    parts.unshift(segment);
    current = parent;
    depth += 1;
  }

  return parts.join(" > ") || el.tagName.toLowerCase();
}

function resolveElementUrl(
  raw: string | null | undefined,
  doc: Document | null,
): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (/^(?:data:|blob:|https?:\/\/|\/)/i.test(trimmed)) return trimmed;
  try {
    if (doc?.baseURI) return new URL(trimmed, doc.baseURI).href;
  } catch {
    /* ignore invalid URL */
  }
  return trimmed;
}

function serializeSvgElementToDataUrl(el: Element): string | undefined {
  try {
    const clone = el.cloneNode(true) as Element;
    for (const attr of EDITOR_TRANSIENT_ATTRS) clone.removeAttribute(attr);
    if (!clone.getAttribute("xmlns")) {
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    }
    const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    if (!clone.getAttribute("width") && rect && rect.width > 0) {
      clone.setAttribute("width", String(Math.round(rect.width)));
    }
    if (!clone.getAttribute("height") && rect && rect.height > 0) {
      clone.setAttribute("height", String(Math.round(rect.height)));
    }
    const serialized =
      typeof XMLSerializer !== "undefined"
        ? new XMLSerializer().serializeToString(clone)
        : clone.outerHTML;
    if (!serialized) return undefined;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  } catch {
    return undefined;
  }
}

export function extractElementImageSrc(el: Element): string | undefined {
  const tag = el.tagName.toUpperCase();
  if (tag === "IMG") {
    return resolveElementUrl(
      el.getAttribute("src") || (el as HTMLImageElement).currentSrc,
      el.ownerDocument,
    );
  }
  if (tag === "PICTURE") {
    const img = el.querySelector("img");
    return resolveElementUrl(img?.getAttribute("src") || img?.currentSrc, el.ownerDocument);
  }
  if (tag === "SVG") {
    return serializeSvgElementToDataUrl(el);
  }
  if (tag === "CANVAS") {
    try {
      return (el as HTMLCanvasElement).toDataURL("image/png");
    } catch {
      return undefined;
    }
  }
  return resolveElementUrl(extractBackgroundImageUrl(el), el.ownerDocument);
}

export function extractElementAnchor(el: Element): WebpageElementAnchor {
  const kind = classifyWebpageElement(el);
  const tag = el.tagName.toLowerCase();
  const selector = buildElementSelector(el);
  const rawText = (el.textContent || "").replace(/\s+/g, " ").trim();
  const textPreview = rawText ? rawText.slice(0, 140) : undefined;
  const imageSrc = kind === "image" ? extractElementImageSrc(el) : undefined;
  const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
  const aspectWidth = rect && rect.width > 0 ? Math.round(rect.width) : undefined;
  const aspectHeight = rect && rect.height > 0 ? Math.round(rect.height) : undefined;

  const clone = el.cloneNode(true) as Element;
  for (const attr of EDITOR_TRANSIENT_ATTRS) {
    clone.removeAttribute(attr);
  }
  const rawHtml = (clone.outerHTML || "").replace(/\s+/g, " ").trim();
  const outerHtmlSnippet = rawHtml.length > 600 ? `${rawHtml.slice(0, 600)}…` : rawHtml;

  return {
    kind,
    tag,
    selector,
    ...(textPreview ? { textPreview } : {}),
    ...(imageSrc ? { imageSrc } : {}),
    ...(aspectWidth && aspectHeight ? { aspectWidth, aspectHeight } : {}),
    outerHtmlSnippet,
  };
}

export function computeWebpageCardHeight(input: {
  cardWidth: number;
  viewportPreset: WebpageViewportPreset;
  naturalHeight: number;
  designWidth?: number;
  collapsed?: boolean;
}): number {
  const effectiveWidth =
    input.designWidth && input.designWidth > 0
      ? input.designWidth
      : WEBPAGE_VIEWPORT_WIDTHS[input.viewportPreset];
  const foldHeight = WEBPAGE_FOLD_HEIGHTS[input.viewportPreset];
  const clampedNatural = Math.max(
    foldHeight,
    Math.min(WEBPAGE_MAX_AUTO_HEIGHT, Math.ceil(input.naturalHeight || foldHeight)),
  );
  const effectiveHeight = input.collapsed ? foldHeight : clampedNatural;
  const scale = Math.max(0.1, input.cardWidth / effectiveWidth);
  return Math.max(WEBPAGE_MIN_CARD_HEIGHT, Math.round(effectiveHeight * scale));
}

export function applyInlineTextEdit(el: Element, nextText: string): boolean {
  const current = el.textContent ?? "";
  if (current === nextText) return false;
  el.textContent = nextText;
  return true;
}

export function applyElementStyle(el: HTMLElement, patch: WebpageStylePatch): boolean {
  let changed = false;
  const assign = (key: keyof WebpageStylePatch) => {
    const next = patch[key];
    if (next !== undefined && el.style[key] !== next) {
      el.style[key] = next;
      changed = true;
    }
  };
  assign("color");
  assign("backgroundColor");
  assign("fontSize");
  assign("lineHeight");
  assign("fontWeight");
  assign("padding");
  assign("borderRadius");
  return changed;
}

export function resetElementInlineStyle(el: HTMLElement): boolean {
  const keys: Array<keyof WebpageStylePatch> = [
    "color",
    "backgroundColor",
    "fontSize",
    "lineHeight",
    "fontWeight",
    "padding",
    "borderRadius",
  ];
  let changed = false;
  for (const key of keys) {
    if (el.style[key]) {
      el.style[key] = "";
      changed = true;
    }
  }
  return changed;
}

/**
 * Collect a compact, user-friendly DOM layer tree around the selected element
 * (ancestors up to 2 levels, direct siblings, and immediate children).
 */
export function collectElementLayerTree(selectedEl: Element, doc: Document): WebpageLayerItem[] {
  const ancestors: Element[] = [];
  let cursor = selectedEl.parentElement;
  while (cursor && cursor !== doc.body && cursor !== doc.documentElement && ancestors.length < 2) {
    ancestors.unshift(cursor);
    cursor = cursor.parentElement;
  }

  const isZh = getCanvasActiveLocale() === "zh-CN";
  const labelFor = (el: Element, kind: WebpageElementKind): string => {
    const tag = el.tagName.toUpperCase();
    const kindPrefix = isZh
      ? kind === "text"
        ? "文本"
        : kind === "image"
          ? "图片"
          : "容器"
      : kind === "text"
        ? "Text"
        : kind === "image"
          ? "Image"
          : "Container";
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (kind === "text" && text) {
      return `${kindPrefix} · ${tag} ${text.length > 12 ? `${text.slice(0, 12)}…` : text}`;
    }
    if (el.id) return `${kindPrefix} · #${el.id}`;
    return `${kindPrefix} · ${tag}`;
  };

  const items: WebpageLayerItem[] = [];
  ancestors.forEach((anc, idx) => {
    const kind = classifyWebpageElement(anc);
    items.push({
      element: anc,
      kind,
      tag: anc.tagName.toLowerCase(),
      label: labelFor(anc, kind),
      depth: idx,
      selected: false,
    });
  });

  const baseDepth = ancestors.length;
  const parent = selectedEl.parentElement;
  const siblings = parent
    ? Array.from(parent.children)
        .filter((child) => !SKIP_TAGS.has(child.tagName.toUpperCase()))
        .slice(0, 6)
    : [selectedEl];

  if (!siblings.includes(selectedEl)) siblings.push(selectedEl);

  for (const sib of siblings) {
    const kind = classifyWebpageElement(sib);
    const isSel = sib === selectedEl;
    items.push({
      element: sib,
      kind,
      tag: sib.tagName.toLowerCase(),
      label: labelFor(sib, kind),
      depth: baseDepth,
      selected: isSel,
    });
    if (isSel) {
      const children = Array.from(sib.children)
        .filter((child) => !SKIP_TAGS.has(child.tagName.toUpperCase()))
        .slice(0, 4);
      for (const child of children) {
        const cKind = classifyWebpageElement(child);
        items.push({
          element: child,
          kind: cKind,
          tag: child.tagName.toLowerCase(),
          label: labelFor(child, cKind),
          depth: baseDepth + 1,
          selected: false,
        });
      }
    }
  }

  return items;
}

export function applyImageReplace(el: Element, nextSrc: string, alt?: string): boolean {
  const trimmed = nextSrc.trim();
  if (!trimmed) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "IMG") {
    el.setAttribute("src", trimmed);
    el.removeAttribute("srcset");
    if (alt !== undefined) el.setAttribute("alt", alt);
    return true;
  }
  if (tag === "PICTURE") {
    for (const source of Array.from(el.querySelectorAll("source"))) {
      source.remove();
    }
    const img = el.querySelector("img");
    if (img) {
      img.setAttribute("src", trimmed);
      img.removeAttribute("srcset");
      if (alt !== undefined) img.setAttribute("alt", alt);
      return true;
    }
    return false;
  }
  if (tag === "SVG" || tag === "CANVAS") {
    const doc = el.ownerDocument;
    const parent = el.parentNode;
    if (!doc || !parent) return false;
    const img = doc.createElement("img");
    img.setAttribute("src", trimmed);
    img.setAttribute("alt", alt ?? "Generated image");
    const cls = el.getAttribute("class");
    if (cls) img.setAttribute("class", cls);
    if (el.id) img.setAttribute("id", el.id);
    const existingStyle = el.getAttribute("style");
    if (existingStyle) img.setAttribute("style", existingStyle);
    const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    if (!img.style.width)
      img.style.width = rect && rect.width > 0 ? `${Math.round(rect.width)}px` : "100%";
    if (!img.style.height && rect && rect.height > 0)
      img.style.height = `${Math.round(rect.height)}px`;
    if (!img.style.objectFit) img.style.objectFit = "cover";
    if (!img.style.display) img.style.display = "block";
    parent.replaceChild(img, el);
    return true;
  }
  if (el instanceof HTMLElement || "style" in el) {
    (el as HTMLElement).style.backgroundImage = `url("${trimmed.replace(/"/g, '\\"')}")`;
    if (!(el as HTMLElement).style.backgroundSize) {
      (el as HTMLElement).style.backgroundSize = "cover";
    }
    if (!(el as HTMLElement).style.backgroundPosition) {
      (el as HTMLElement).style.backgroundPosition = "center";
    }
    return true;
  }
  return false;
}

export function deleteWebpageElement(el: Element): boolean {
  if (!el.parentNode) return false;
  el.parentNode.removeChild(el);
  return true;
}

export function serializeDocumentHtml(doc: Document): string {
  const clone = doc.documentElement.cloneNode(true) as HTMLElement;
  for (const styleEl of Array.from(
    clone.querySelectorAll(`style[${EDITOR_STYLE_ATTR}], style[${CANVAS_STABILIZER_STYLE_ATTR}]`),
  )) {
    styleEl.remove();
  }
  const allElements = [clone, ...Array.from(clone.querySelectorAll("*"))];
  for (const node of allElements) {
    for (const attr of EDITOR_TRANSIENT_ATTRS) {
      if (node.hasAttribute(attr)) {
        node.removeAttribute(attr);
      }
    }
  }
  const doctype = doc.doctype
    ? `<!DOCTYPE ${doc.doctype.name}${doc.doctype.publicId ? ` PUBLIC "${doc.doctype.publicId}"` : ""}${doc.doctype.systemId ? ` "${doc.doctype.systemId}"` : ""}>`
    : "<!DOCTYPE html>";
  return `${doctype}\n${clone.outerHTML}`;
}

export class HtmlHistoryStack {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = 30) {
    this.maxEntries = maxEntries;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  push(snapshotBeforeEdit: string): void {
    if (this.undoStack[this.undoStack.length - 1] === snapshotBeforeEdit) return;
    this.undoStack.push(snapshotBeforeEdit);
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  undo(currentHtml: string): string | null {
    const previous = this.undoStack.pop();
    if (previous === undefined) return null;
    this.redoStack.push(currentHtml);
    return previous;
  }

  redo(currentHtml: string): string | null {
    const next = this.redoStack.pop();
    if (next === undefined) return null;
    this.undoStack.push(currentHtml);
    return next;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}

export function formatElementChipLabel(anchor: WebpageElementAnchor): string {
  const tag = `<${anchor.tag}>`;
  const preview = anchor.textPreview?.replace(/\s+/g, " ").trim();
  if (preview) {
    const short = preview.length > 14 ? `${preview.slice(0, 14)}…` : preview;
    return `${tag} ${short}`;
  }
  const shortSelector =
    anchor.selector.length > 18 ? `${anchor.selector.slice(0, 18)}…` : anchor.selector;
  return `${tag} ${shortSelector}`;
}

export function buildElementAiPrompt(input: {
  anchor: WebpageElementAnchor;
  pagePath: string;
  instruction: string;
  mode?: "edit" | "variants" | "regenerate-image";
}): { agentPrompt: string; visiblePrompt: string } {
  const isZh = getCanvasActiveLocale() === "zh-CN";
  const { anchor, pagePath, instruction, mode = "edit" } = input;
  const trimmedInstruction = instruction.trim();
  const lines = [
    isZh ? `目标网页文件：${pagePath}` : `Target webpage: ${pagePath}`,
    isZh
      ? `目标元素类型：${anchor.kind} (<${anchor.tag}>)`
      : `Element type: ${anchor.kind} (<${anchor.tag}>)`,
    isZh ? `定位选择器：${anchor.selector}` : `Selector: ${anchor.selector}`,
    anchor.textPreview
      ? isZh
        ? `当前文案：${anchor.textPreview}`
        : `Current text: ${anchor.textPreview}`
      : "",
    anchor.imageSrc
      ? isZh
        ? `当前图片地址：${anchor.imageSrc}`
        : `Current image src: ${anchor.imageSrc}`
      : "",
    `${isZh ? "当前元素片段：" : "Element HTML:"}\n${anchor.outerHtmlSnippet}`,
  ].filter(Boolean);

  if (mode === "regenerate-image") {
    const request =
      trimmedInstruction ||
      (isZh
        ? "根据页面整体视觉风格，重新生成一张更契合该位置的配图并替换当前图片"
        : "Generate a better-matching image for this slot aligned with the page visual style and replace it");
    return {
      agentPrompt: [
        isZh
          ? `请只更新网页 ${pagePath} 中指定图片元素，不要改动页面其他结构与文案。`
          : `Update only the specified image element in ${pagePath}; leave all other structure and copy untouched.`,
        ...lines,
        `${isZh ? "配图要求：" : "Image request: "}${request}`,
        isZh
          ? "请生成或选用高契合度图片保存到项目目录，并直接更新该元素的图片引用地址。"
          : "Save the new image to the project directory and update this element src reference.",
      ].join("\n\n"),
      visiblePrompt: isZh ? `重新生成网页图片：${request}` : `Regenerate webpage image: ${request}`,
    };
  }

  if (mode === "variants") {
    const request =
      trimmedInstruction ||
      (isZh
        ? "保持内容一致，为该区块提供更精致的布局与视觉层级优化"
        : "Keep the content consistent while refining layout and visual hierarchy for this section");
    return {
      agentPrompt: [
        isZh
          ? `请针对网页 ${pagePath} 中的指定区块做局部改版，保留页面其余部分不变。`
          : `Refine only the specified section in ${pagePath}; keep the rest of the page unchanged.`,
        ...lines,
        `${isZh ? "局部改版方向：" : "Section direction: "}${request}`,
        isZh
          ? "请直接在目标文件中优化该区块的排版、留白与交互细节，保持与整页设计语言一致。"
          : "Refine layout, spacing, and interaction details directly in the target file while staying consistent with the page design.",
      ].join("\n\n"),
      visiblePrompt: isZh
        ? `局部区块改版（${anchor.selector}）：${request}`
        : `Refine section (${anchor.selector}): ${request}`,
    };
  }

  return {
    agentPrompt: [
      isZh
        ? `请只修改网页 ${pagePath} 中用户选中的这个元素，严禁误改页面其他无关区域。`
        : `Modify only the selected element in ${pagePath}; do not alter unrelated areas.`,
      ...lines,
      `${isZh ? "修改要求：" : "Requested change: "}${trimmedInstruction}`,
    ].join("\n\n"),
    visiblePrompt: isZh
      ? `修改网页元素（${anchor.selector}）：${trimmedInstruction}`
      : `Edit webpage element (${anchor.selector}): ${trimmedInstruction}`,
  };
}

export const WEBPAGE_EDITOR_INJECTED_CSS = `
  [data-loom-editing="true"] {
    outline: 2px solid #141518 !important;
    outline-offset: 2px !important;
    background: rgba(99, 102, 241, 0.06) !important;
    cursor: text !important;
  }
`;

const injectedEditorStyleDocs = new WeakSet<Document>();

export function ensureEditorStyleTag(doc: Document): void {
  if (injectedEditorStyleDocs.has(doc)) return;
  if (!doc.querySelector(`style[${EDITOR_STYLE_ATTR}]`)) {
    const style = doc.createElement("style");
    style.setAttribute(EDITOR_STYLE_ATTR, "true");
    style.textContent = WEBPAGE_EDITOR_INJECTED_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }
  injectedEditorStyleDocs.add(doc);
}

/**
 * Convert an in-page image source (including inline SVG data URLs) into a raster
 * File suitable for uploading into a linked canvas image-generation node.
 */
export async function imageSrcToUploadFile(
  src: string,
  fallbackName = "webpage-ref.png",
): Promise<File | null> {
  const trimmed = src.trim();
  if (!trimmed) return null;

  // Rasterize SVG data URLs to PNG so image-generation models accept them reliably.
  if (/^data:image\/svg\+xml/i.test(trimmed) || /\.svg(?:[?#]|$)/i.test(trimmed)) {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("svg load failed"));
        img.src = trimmed;
      });
      const width = Math.max(256, Math.min(2048, img.naturalWidth || 1024));
      const height = Math.max(256, Math.min(2048, img.naturalHeight || 768));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        );
        if (blob) {
          const safeName = fallbackName.replace(/\.[^.]+$/, "") + ".png";
          return new File([blob], safeName, { type: "image/png" });
        }
      }
    } catch {
      // Fall through to raw fetch below.
    }
  }

  try {
    const response = await fetch(trimmed);
    if (!response.ok) return null;
    const blob = await response.blob();
    const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
    const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
    const safeName = fallbackName.replace(/\.[^.]+$/, "") + `.${ext}`;
    return new File([blob], safeName, { type: mime });
  } catch {
    return null;
  }
}

/**
 * Replace an image element inside an HTML string by CSS selector (used for
 * auto-backfilling when the webpage iframe is offscreen or sleeping).
 */
export function replaceHtmlImageBySelector(
  html: string,
  selector: string,
  nextSrc: string,
): string | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const el = doc.querySelector(selector);
  if (!el) return null;
  if (!applyImageReplace(el, nextSrc)) return null;
  return serializeDocumentHtml(doc);
}

function collectOriginalImageSrcCandidates(originalSrc: string | undefined): string[] {
  const raw = originalSrc?.trim() ?? "";
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return [];
  const candidates = new Set<string>();
  const add = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (trimmed && trimmed.length >= 4) candidates.add(trimmed);
  };
  add(raw);
  try {
    const parsed = new URL(raw, "http://localhost");
    add(parsed.pathname + parsed.search);
    add(parsed.pathname);
    try {
      const decoded = decodeURIComponent(parsed.pathname);
      add(decoded);
      if (parsed.search) add(decoded + parsed.search);
    } catch {
      // Ignore malformed percent-encoding.
    }
    const imageTailMatch = parsed.pathname.match(/\/(?:outputs\/)?images\/([^/]+)$/);
    if (imageTailMatch?.[1]) {
      add(`../images/${imageTailMatch[1]}`);
      add(`./images/${imageTailMatch[1]}`);
      try {
        const decodedLeaf = decodeURIComponent(imageTailMatch[1]);
        add(`../images/${decodedLeaf}`);
        add(`./images/${decodedLeaf}`);
      } catch {
        // Ignore malformed percent-encoding.
      }
    }
  } catch {
    // Keep raw string candidate.
  }
  // Prefer longer, more specific URLs first so partial suffixes never shadow full paths.
  return [...candidates].sort((a, b) => b.length - a.length);
}

/**
 * Replace an image slot in raw HTML by BOTH static CSS selector and literal `originalSrc`
 * references (e.g. JS asset arrays / template strings that dynamically inject `<img>` at runtime).
 * Ensures regenerating or replacing an image works even when the webpage card is unselected
 * (iframe unmounted) or when the image is rendered by `<script>`.
 */
export function replaceHtmlImageBySelectorOrSrc(
  html: string,
  options: {
    selector?: string;
    originalSrc?: string;
    nextSrc: string;
  },
): string | null {
  const nextSrc = options.nextSrc.trim();
  if (!html || !nextSrc) return null;

  let current = html;
  let changed = false;

  if (options.selector) {
    const bySelector = replaceHtmlImageBySelector(current, options.selector, nextSrc);
    if (bySelector && bySelector !== current) {
      current = bySelector;
      changed = true;
    }
  }

  for (const candidate of collectOriginalImageSrcCandidates(options.originalSrc)) {
    if (candidate === nextSrc || !current.includes(candidate)) continue;
    const replaced = current.split(candidate).join(nextSrc);
    if (replaced !== current) {
      current = replaced;
      changed = true;
    }
  }

  return changed ? current : null;
}
