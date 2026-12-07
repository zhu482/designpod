import type { ComposerMention, ComposerMentionBinding } from "@opendesignbot/core";
import { composerMentionSegments, mentionChipKey } from "@opendesignbot/core";
import { resolvePersonaColorDef } from "@opendesignbot/ui-web";
import type { InlineTokenBinding } from "./inline-attachments";
import { INLINE_TOKEN_SENTINEL } from "./inline-attachments";

export const TOKEN_HOST_ATTR = "data-inline-token-id";
export const TOKEN_KIND_ATTR = "data-inline-token-kind";
export const MENTION_TOKEN_ATTR = "data-mention-token";
export const TRAILING_BR_ATTR = "data-editor-trailing-br";

export type RichInlineSegment =
  | { kind: "text"; text: string; start: number; end: number }
  | {
      kind: "mention";
      text: string;
      start: number;
      end: number;
      binding: ComposerMentionBinding;
      mentionKind: ComposerMention["kind"];
      colorHex?: string;
      avatarUrl?: string;
    }
  | { kind: "token"; id: string; start: number; end: number; binding: InlineTokenBinding };

export interface RichEditorSnapshot {
  readonly text: string;
  readonly tokenPositions: ReadonlyArray<{ readonly id: string; readonly offset: number }>;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "BLOCKQUOTE", "PRE", "H1", "H2", "H3", "H4", "H5", "H6"]);

/** Builds ordered flat segments covering `[0, text.length]` for mentions and atomic inline tokens. */
export function buildRichInlineSegments(
  text: string,
  mentionBindings: readonly ComposerMentionBinding[],
  inlineTokens: readonly InlineTokenBinding[],
  targets: readonly ComposerMention[] = [],
): RichInlineSegment[] {
  const current = new Map(targets.map((target) => [mentionChipKey(target), target]));
  const resolveMentionMeta = (binding: ComposerMentionBinding) => {
    const resolved = current.get(mentionChipKey(binding.mention)) ?? binding.mention;
    const isAvatarUrl =
      resolved.kind === "bot" &&
      typeof resolved.color === "string" &&
      (/^(?:data:image\/|https?:\/\/|\/)/.test(resolved.color));
    const colorHex =
      resolved.kind === "bot" && resolved.color && !isAvatarUrl
        ? resolvePersonaColorDef(resolved.id, resolved.color).hex
        : undefined;
    const avatarUrl =
      resolved.kind === "bot" && isAvatarUrl
        ? resolved.color
        : resolved.kind === "canvas_card" || resolved.kind === "library_asset"
          ? resolved.previewUrl
          : undefined;
    return { mentionKind: resolved.kind, colorHex, avatarUrl };
  };

  if (inlineTokens.length === 0) {
    let offset = 0;
    return composerMentionSegments(text, mentionBindings).map((seg) => {
      const start = offset;
      const end = offset + seg.text.length;
      offset = end;
      if (seg.binding) {
        const meta = resolveMentionMeta(seg.binding);
        return {
          kind: "mention" as const,
          text: seg.text,
          start,
          end,
          binding: seg.binding,
          ...meta,
        };
      }
      return { kind: "text" as const, text: seg.text, start, end };
    });
  }

  const ordered: Array<
    | { kind: "mention"; start: number; end: number; binding: ComposerMentionBinding }
    | { kind: "token"; start: number; end: number; binding: InlineTokenBinding }
  > = [];
  for (const b of mentionBindings) {
    if (b.start >= 0 && b.end <= text.length && b.start < b.end) {
      ordered.push({ kind: "mention", start: b.start, end: b.end, binding: b });
    }
  }
  for (const b of inlineTokens) {
    if (
      b.start >= 0 &&
      b.end <= text.length &&
      b.start < b.end &&
      text.slice(b.start, b.end) === b.token
    ) {
      ordered.push({ kind: "token", start: b.start, end: b.end, binding: b });
    }
  }
  ordered.sort((a, b) => a.start - b.start);

  const segments: RichInlineSegment[] = [];
  let cursor = 0;
  for (const item of ordered) {
    if (item.start < cursor) continue;
    if (item.start > cursor) {
      segments.push({
        kind: "text",
        text: text.slice(cursor, item.start),
        start: cursor,
        end: item.start,
      });
    }
    if (item.kind === "mention") {
      const meta = resolveMentionMeta(item.binding);
      segments.push({
        kind: "mention",
        text: text.slice(item.start, item.end),
        start: item.start,
        end: item.end,
        binding: item.binding,
        ...meta,
      });
    } else {
      segments.push({
        kind: "token",
        id: item.binding.id,
        start: item.start,
        end: item.end,
        binding: item.binding,
      });
    }
    cursor = item.end;
  }
  if (cursor < text.length) {
    segments.push({
      kind: "text",
      text: text.slice(cursor),
      start: cursor,
      end: text.length,
    });
  }
  return segments;
}

function isTokenHostElement(node: Node): node is HTMLSpanElement {
  return node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).hasAttribute(TOKEN_HOST_ATTR);
}

function isTrailingBr(node: Node): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as HTMLElement).tagName === "BR" &&
    (node as HTMLElement).hasAttribute(TRAILING_BR_ATTR)
  );
}

/**
 * Reads the live `contentEditable` DOM into a linear text string (with `\uFFFC` per atomic token),
 * exact token offsets, and linear selection range `[selectionStart, selectionEnd]`.
 */
export function readRichEditorSnapshot(
  root: HTMLElement,
  fallbackSelection?: { start: number; end: number },
): RichEditorSnapshot {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  const hasSelectionInside = Boolean(
    sel &&
      sel.rangeCount > 0 &&
      sel.anchorNode &&
      sel.focusNode &&
      (root === sel.anchorNode || root.contains(sel.anchorNode)) &&
      (root === sel.focusNode || root.contains(sel.focusNode)),
  );
  const anchorNode = hasSelectionInside ? sel!.anchorNode : null;
  const anchorOffset = hasSelectionInside ? sel!.anchorOffset : 0;
  const focusNode = hasSelectionInside ? sel!.focusNode : null;
  const focusOffset = hasSelectionInside ? sel!.focusOffset : 0;

  let text = "";
  const tokenPositions: Array<{ id: string; offset: number }> = [];
  let resolvedAnchor: number | null = null;
  let resolvedFocus: number | null = null;

  const checkBoundary = (container: Node, childIndex: number) => {
    if (anchorNode === container && anchorOffset === childIndex && resolvedAnchor === null) {
      resolvedAnchor = text.length;
    }
    if (focusNode === container && focusOffset === childIndex && resolvedFocus === null) {
      resolvedFocus = text.length;
    }
  };

  const walkChildren = (parent: Node) => {
    const children = parent.childNodes;
    for (let i = 0; i < children.length; i += 1) {
      checkBoundary(parent, i);
      const child = children[i]!;

      if (child.nodeType === Node.TEXT_NODE) {
        const raw = (child as Text).data;
        const cleanStart = text.length;
        // Strip zero-width spaces if a browser injected one while keeping offset accurate.
        if (raw.includes("\u200B")) {
          let clean = "";
          let anchorMapped: number | null = null;
          let focusMapped: number | null = null;
          for (let k = 0; k < raw.length; k += 1) {
            if (anchorNode === child && anchorOffset === k) anchorMapped = cleanStart + clean.length;
            if (focusNode === child && focusOffset === k) focusMapped = cleanStart + clean.length;
            if (raw[k] !== "\u200B") clean += raw[k];
          }
          if (anchorNode === child && anchorOffset >= raw.length) {
            anchorMapped = cleanStart + clean.length;
          }
          if (focusNode === child && focusOffset >= raw.length) {
            focusMapped = cleanStart + clean.length;
          }
          text += clean;
          if (anchorMapped !== null && resolvedAnchor === null) resolvedAnchor = anchorMapped;
          if (focusMapped !== null && resolvedFocus === null) resolvedFocus = focusMapped;
        } else {
          if (anchorNode === child && resolvedAnchor === null) {
            resolvedAnchor = cleanStart + Math.min(anchorOffset, raw.length);
          }
          if (focusNode === child && resolvedFocus === null) {
            resolvedFocus = cleanStart + Math.min(focusOffset, raw.length);
          }
          text += raw;
        }
        continue;
      }

      if (isTokenHostElement(child)) {
        const tokenOffset = text.length;
        const id = child.getAttribute(TOKEN_HOST_ATTR) ?? "";
        // If browser selection landed inside a non-editable token widget, snap to its edge.
        if (anchorNode && (anchorNode === child || child.contains(anchorNode)) && resolvedAnchor === null) {
          resolvedAnchor = anchorOffset > 0 ? tokenOffset + 1 : tokenOffset;
        }
        if (focusNode && (focusNode === child || child.contains(focusNode)) && resolvedFocus === null) {
          resolvedFocus = focusOffset > 0 ? tokenOffset + 1 : tokenOffset;
        }
        if (id) tokenPositions.push({ id, offset: tokenOffset });
        text += INLINE_TOKEN_SENTINEL;
        continue;
      }

      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        if (isTrailingBr(el)) {
          continue;
        }
        if (el.tagName === "BR") {
          text += "\n";
          continue;
        }
        const isBlock = BLOCK_TAGS.has(el.tagName);
        if (isBlock && i > 0 && !text.endsWith("\n")) {
          text += "\n";
        }
        // Empty block containing only a single <br> represents an empty newline, not double newline.
        if (
          isBlock &&
          el.childNodes.length === 1 &&
          el.firstChild?.nodeType === Node.ELEMENT_NODE &&
          (el.firstChild as HTMLElement).tagName === "BR"
        ) {
          checkBoundary(el, 0);
          if (i === 0) text += "\n";
          checkBoundary(el, 1);
          continue;
        }
        walkChildren(el);
      }
    }
    checkBoundary(parent, children.length);
  };

  walkChildren(root);

  const clampedFallbackStart = Math.max(0, Math.min(fallbackSelection?.start ?? text.length, text.length));
  const clampedFallbackEnd = Math.max(
    clampedFallbackStart,
    Math.min(fallbackSelection?.end ?? clampedFallbackStart, text.length),
  );
  const a = resolvedAnchor ?? clampedFallbackStart;
  const f = resolvedFocus ?? (resolvedAnchor !== null ? resolvedAnchor : clampedFallbackEnd);
  return {
    text,
    tokenPositions,
    selectionStart: Math.min(a, f),
    selectionEnd: Math.max(a, f),
  };
}

const ZWS = "\u200B";

function visibleTextLength(data: string): number {
  if (!data.includes(ZWS)) return data.length;
  let count = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (data[i] !== ZWS) count += 1;
  }
  return count;
}

function visibleOffsetToRawOffset(data: string, visibleOffset: number): number {
  if (!data.includes(ZWS)) return Math.max(0, Math.min(visibleOffset, data.length));
  let seen = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (seen === visibleOffset && data[i] !== ZWS) return i;
    if (data[i] !== ZWS) seen += 1;
  }
  return data.length;
}

/** Maps a linear offset `[0..text.length]` to a DOM `(node, offset)` position inside `root`. */
function resolveDomPosition(root: HTMLElement, targetOffset: number): { node: Node; offset: number } {
  const clamped = Math.max(0, targetOffset);
  let cursor = 0;
  const children = root.childNodes;

  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;

    if (isTrailingBr(child)) {
      return { node: root, offset: i };
    }

    if (child.nodeType === Node.TEXT_NODE) {
      const data = (child as Text).data;
      const len = visibleTextLength(data);
      if (len === 0) {
        if (clamped === cursor) {
          const prev = i > 0 ? children[i - 1] : null;
          return { node: child, offset: prev && isTokenHostElement(prev) ? data.length : 0 };
        }
        continue;
      }
      if (clamped <= cursor + len) {
        return { node: child, offset: visibleOffsetToRawOffset(data, clamped - cursor) };
      }
      cursor += len;
      continue;
    }

    if (isTokenHostElement(child)) {
      if (clamped === cursor) {
        const prev = i > 0 ? children[i - 1] : null;
        if (prev?.nodeType === Node.TEXT_NODE) {
          return { node: prev, offset: (prev as Text).data.length };
        }
        return { node: root, offset: i };
      }
      cursor += 1;
      if (clamped === cursor) {
        const next = i + 1 < children.length ? children[i + 1] : null;
        if (next?.nodeType === Node.TEXT_NODE) {
          const nextData = (next as Text).data;
          return { node: next, offset: nextData === ZWS ? nextData.length : 0 };
        }
        return { node: root, offset: i + 1 };
      }
      continue;
    }

    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement;
      if (el.tagName === "BR") {
        if (clamped === cursor) return { node: root, offset: i };
        cursor += 1;
        if (clamped === cursor) return { node: root, offset: i + 1 };
        continue;
      }
      // Inline element such as a mention <span> containing text nodes.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let textNode = walker.nextNode() as Text | null;
      while (textNode) {
        const len = visibleTextLength(textNode.data);
        if (clamped <= cursor + len) {
          return { node: textNode, offset: visibleOffsetToRawOffset(textNode.data, clamped - cursor) };
        }
        cursor += len;
        textNode = walker.nextNode() as Text | null;
      }
    }
  }

  // Land right before trailing <br> if present, otherwise end of last text node or root.
  const last = children[children.length - 1];
  if (last && isTrailingBr(last)) {
    return { node: root, offset: children.length - 1 };
  }
  if (last?.nodeType === Node.TEXT_NODE) {
    return { node: last, offset: (last as Text).data.length };
  }
  return { node: root, offset: children.length };
}

/** Applies a linear selection `[start, end]` onto the browser Selection inside `root`. */
export function setRichEditorSelection(root: HTMLElement, start: number, end: number): void {
  if (typeof window === "undefined") return;
  const sel = window.getSelection();
  if (!sel) return;
  const safeStart = Math.max(0, Math.min(start, end));
  const safeEnd = Math.max(safeStart, end);
  const startPos = resolveDomPosition(root, safeStart);
  const endPos =
    safeEnd === safeStart ? startPos : resolveDomPosition(root, safeEnd);
  try {
    const range = document.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // Ignore transient DOM detachment in tests/unmount.
  }
}

function tokenHostClassName(binding: InlineTokenBinding): string {
  if (binding.kind === "attachment" && binding.isImage) {
    return "inline-flex indent-0 align-middle select-none leading-none mx-[6px] my-[3px] first:ms-[2px]";
  }
  return "inline-flex indent-0 align-middle select-none leading-none mx-[5px] my-[2px] first:ms-[2px]";
}

function buildMentionSpan(seg: Extract<RichInlineSegment, { kind: "mention" }>): HTMLSpanElement {
  const span = document.createElement("span");
  span.setAttribute(MENTION_TOKEN_ATTR, "true");
  span.setAttribute("data-testid", "mention-chip");
  span.setAttribute("data-mention-kind", seg.mentionKind);
  if (seg.avatarUrl) span.setAttribute("data-mention-avatar", seg.avatarUrl);
  if (seg.colorHex) span.setAttribute("data-mention-color", seg.colorHex);
  span.className =
    "rounded-[6px] bg-[#EFEFF2] px-1 py-[1px] ring-1 ring-[#E6E7EB]/80 box-decoration-clone dark:bg-muted dark:ring-border";
  if (seg.colorHex) {
    span.style.color = seg.colorHex;
  }
  if (seg.avatarUrl) {
    const img = document.createElement("img");
    img.src = seg.avatarUrl;
    img.alt = "";
    img.setAttribute("contenteditable", "false");
    img.className = "me-0.5 inline-block size-3.5 align-[-2px] rounded-[3px] object-cover";
    span.appendChild(img);
  }
  span.appendChild(document.createTextNode(seg.text));
  return span;
}

type ExpectedChatDomSlot =
  | { kind: "text"; text: string }
  | { kind: "mention"; seg: Extract<RichInlineSegment, { kind: "mention" }> }
  | { kind: "token"; seg: Extract<RichInlineSegment, { kind: "token" }>; className: string }
  | { kind: "trailing-br" };

function buildExpectedChatDomSlots(
  segments: readonly RichInlineSegment[],
  needsTrailingBr: boolean,
): ExpectedChatDomSlot[] {
  const slots: ExpectedChatDomSlot[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.kind === "text") {
      slots.push({ kind: "text", text: seg.text });
      continue;
    }
    if (seg.kind === "mention") {
      slots.push({ kind: "mention", seg });
      continue;
    }
    // Insert zero-width caret anchors around atomic tokens so Blink always paints a crisp
    // text-height caret cleanly separated from the image/pill margin instead of gluing onto it.
    if (slots.length === 0 || slots[slots.length - 1]?.kind === "token") {
      slots.push({ kind: "text", text: ZWS });
    }
    slots.push({ kind: "token", seg, className: tokenHostClassName(seg.binding) });
    const next = segments[i + 1];
    if (!next || next.kind === "token") {
      slots.push({ kind: "text", text: ZWS });
    }
  }
  if (needsTrailingBr) {
    slots.push({ kind: "trailing-br" });
  }
  return slots;
}

function domMatchesSlots(root: HTMLElement, slots: readonly ExpectedChatDomSlot[]): boolean {
  if (root.childNodes.length !== slots.length) return false;
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const node = root.childNodes[i]!;
    if (slot.kind === "text") {
      if (node.nodeType !== Node.TEXT_NODE || (node as Text).data !== slot.text) return false;
    } else if (slot.kind === "trailing-br") {
      if (!isTrailingBr(node)) return false;
    } else if (slot.kind === "token") {
      if (
        !isTokenHostElement(node) ||
        node.getAttribute(TOKEN_HOST_ATTR) !== slot.seg.id ||
        node.className !== slot.className
      ) {
        return false;
      }
    } else {
      const seg = slot.seg;
      if (
        node.nodeType !== Node.ELEMENT_NODE ||
        !(node as HTMLElement).hasAttribute(MENTION_TOKEN_ATTR) ||
        node.textContent !== seg.text ||
        ((node as HTMLElement).getAttribute("data-mention-avatar") ?? undefined) !== seg.avatarUrl ||
        ((node as HTMLElement).getAttribute("data-mention-color") ?? undefined) !== seg.colorHex
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Reconciles `root.childNodes` to match `segments` while preserving existing token host spans
 * in `hostMap` so React portals mounted inside atomic tokens never flicker or unmount.
 */
export function reconcileRichEditorDom(
  root: HTMLElement,
  text: string,
  segments: readonly RichInlineSegment[],
  hostMap: Map<string, HTMLSpanElement>,
): { mutated: boolean; hostsChanged: boolean } {
  const needsTrailingBr = text.endsWith("\n");
  const slots = buildExpectedChatDomSlots(segments, needsTrailingBr);
  if (domMatchesSlots(root, slots)) {
    // Still prune stale map entries if any.
    const activeIds = new Set(
      segments.filter((s): s is Extract<RichInlineSegment, { kind: "token" }> => s.kind === "token").map((s) => s.id),
    );
    let hostsChanged = false;
    for (const id of hostMap.keys()) {
      if (!activeIds.has(id)) {
        hostMap.delete(id);
        hostsChanged = true;
      }
    }
    return { mutated: false, hostsChanged };
  }

  let hostsChanged = false;
  const activeIds = new Set<string>();
  const desiredNodes: Node[] = [];

  for (const slot of slots) {
    if (slot.kind === "text") {
      desiredNodes.push(document.createTextNode(slot.text));
    } else if (slot.kind === "trailing-br") {
      const br = document.createElement("br");
      br.setAttribute(TRAILING_BR_ATTR, "true");
      desiredNodes.push(br);
    } else if (slot.kind === "mention") {
      desiredNodes.push(buildMentionSpan(slot.seg));
    } else {
      const seg = slot.seg;
      activeIds.add(seg.id);
      let host = hostMap.get(seg.id);
      if (!host) {
        host = document.createElement("span");
        host.setAttribute("contenteditable", "false");
        host.setAttribute(TOKEN_HOST_ATTR, seg.id);
        host.setAttribute(TOKEN_KIND_ATTR, seg.binding.kind);
        host.className = slot.className;
        hostMap.set(seg.id, host);
        hostsChanged = true;
      } else if (host.className !== slot.className) {
        host.className = slot.className;
      }
      desiredNodes.push(host);
    }
  }

  // Prune any host spans no longer present in the document.
  for (const id of hostMap.keys()) {
    if (!activeIds.has(id)) {
      hostMap.delete(id);
      hostsChanged = true;
    }
  }

  // Replace children in place while keeping existing host elements mounted without re-creating them.
  root.replaceChildren(...desiredNodes);
  return { mutated: true, hostsChanged };
}
