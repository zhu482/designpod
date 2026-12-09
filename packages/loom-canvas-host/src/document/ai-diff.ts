import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export interface InlineDiffSegment {
  type: "equal" | "insert" | "delete";
  text: string;
}

export type AiDiffHunkKind = "added" | "deleted" | "modified";

export interface AiDiffHunk {
  id: string;
  kind: AiDiffHunkKind;
  nextBlockIndex: number | null;
  insertBeforeIndex: number;
  oldNodeJson: JSONContent | null;
  oldText: string;
  newText: string;
  segments: InlineDiffSegment[];
}

export interface PmTextSpan {
  plainStart: number;
  plainEnd: number;
  pmFrom: number;
  pmTo: number;
}

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;

export function extractJsonNodePlainText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (node.type === "hardBreak") return "\n";
  if (node.type === "loomBookmark") {
    return typeof node.attrs?.title === "string"
      ? node.attrs.title
      : typeof node.attrs?.url === "string"
        ? node.attrs.url
        : "";
  }
  if (node.type === "loomImage") {
    return typeof node.attrs?.caption === "string" && node.attrs.caption
      ? node.attrs.caption
      : typeof node.attrs?.alt === "string"
        ? node.attrs.alt
        : "";
  }
  if (node.type === "loomLinkedDoc" || node.type === "loomLinkedDocCard") {
    return typeof node.attrs?.title === "string" ? node.attrs.title : "";
  }
  if (node.type === "loomAttachment") {
    return typeof node.attrs?.name === "string" ? node.attrs.name : "";
  }
  if (node.type === "loomDatabase") {
    const title = typeof node.attrs?.title === "string" ? node.attrs.title : "";
    const rows = Array.isArray(node.attrs?.rows)
      ? (node.attrs.rows as Array<{ cells?: Record<string, unknown> }>)
      : [];
    const cellParts = rows.map((r) => Object.values(r.cells ?? {}).join(" ")).filter(Boolean);
    return [title, ...cellParts].filter(Boolean).join("\n");
  }
  const children = Array.isArray(node.content) ? node.content : [];
  if (children.length === 0) return "";
  const isContainerBlock =
    node.type === "bulletList" ||
    node.type === "orderedList" ||
    node.type === "taskList" ||
    node.type === "listItem" ||
    node.type === "taskItem" ||
    node.type === "blockquote" ||
    node.type === "loomCallout" ||
    node.type === "doc";
  if (!isContainerBlock) {
    return children.map((c) => extractJsonNodePlainText(c)).join("");
  }
  const parts: string[] = [];
  for (const child of children) {
    const sub = extractJsonNodePlainText(child);
    if (sub) parts.push(sub);
  }
  return parts.join("\n");
}

function blockFingerprint(node: JSONContent): string {
  const type = node.type ?? "unknown";
  const level =
    type === "heading" && node.attrs?.level ? `:h${String(node.attrs.level)}` : "";
  const text = extractJsonNodePlainText(node).trim();
  const extra =
    type === "loomImage"
      ? String(node.attrs?.src ?? "")
      : type === "loomBookmark"
        ? String(node.attrs?.url ?? "")
        : type === "loomAttachment"
          ? String(node.attrs?.src ?? "")
          : type === "loomDatabase"
            ? JSON.stringify(node.attrs?.rows ?? [])
            : "";
  return `${type}${level}::${text}::${extra}`;
}

export function tokenizeForInlineDiff(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];
  let idx = 0;
  while (idx < text.length) {
    const ch = text[idx]!;
    if (CJK_RE.test(ch)) {
      tokens.push(ch);
      idx += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      let end = idx + 1;
      while (end < text.length && /\s/.test(text[end]!)) end += 1;
      tokens.push(text.slice(idx, end));
      idx = end;
      continue;
    }
    if (/[A-Za-z0-9_]/.test(ch)) {
      let end = idx + 1;
      while (end < text.length && /[A-Za-z0-9_]/.test(text[end]!)) end += 1;
      tokens.push(text.slice(idx, end));
      idx = end;
      continue;
    }
    tokens.push(ch);
    idx += 1;
  }
  return tokens;
}

function tokenizeByClause(text: string): string[] {
  return text.split(/([。！？.!?；;\n])/).filter(Boolean);
}

function mergeSegments(raw: InlineDiffSegment[]): InlineDiffSegment[] {
  const out: InlineDiffSegment[] = [];
  for (const seg of raw) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      out.push({ type: seg.type, text: seg.text });
    }
  }
  return out;
}

function lcsDiffArrays<T>(
  a: readonly T[],
  b: readonly T[],
  eq: (x: T, y: T) => boolean,
): Array<{ type: "equal" | "delete" | "insert"; aIdx?: number; bIdx?: number; value: T }> {
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (eq(a[i]!, b[j]!)) {
        row[j] = nextRow[j + 1]! + 1;
      } else {
        row[j] = Math.max(nextRow[j]!, row[j + 1]!);
      }
    }
  }

  const ops: Array<{ type: "equal" | "delete" | "insert"; aIdx?: number; bIdx?: number; value: T }> =
    [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (eq(a[i]!, b[j]!)) {
      ops.push({ type: "equal", aIdx: i, bIdx: j, value: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ type: "delete", aIdx: i, value: a[i]! });
      i += 1;
    } else {
      ops.push({ type: "insert", bIdx: j, value: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: "delete", aIdx: i, value: a[i]! });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: "insert", bIdx: j, value: b[j]! });
    j += 1;
  }
  return ops;
}

export function computeInlineDiff(oldText: string, newText: string): InlineDiffSegment[] {
  if (oldText === newText) {
    return oldText ? [{ type: "equal", text: oldText }] : [];
  }
  if (!oldText) return [{ type: "insert", text: newText }];
  if (!newText) return [{ type: "delete", text: oldText }];

  let oldTokens = tokenizeForInlineDiff(oldText);
  let newTokens = tokenizeForInlineDiff(newText);
  if (oldTokens.length * newTokens.length > 600_000) {
    oldTokens = tokenizeByClause(oldText);
    newTokens = tokenizeByClause(newText);
  }

  const ops = lcsDiffArrays(oldTokens, newTokens, (x, y) => x === y);
  return mergeSegments(ops.map((op) => ({ type: op.type, text: op.value })));
}

function tokenSimilarity(a: string, b: string): number {
  const ta = tokenizeForInlineDiff(a.trim());
  const tb = tokenizeForInlineDiff(b.trim());
  if (ta.length === 0 || tb.length === 0) return 0;
  const setA = new Set(ta.filter((t) => t.trim().length > 0));
  let overlap = 0;
  for (const t of tb) {
    if (t.trim().length > 0 && setA.has(t)) overlap += 1;
  }
  return (2 * overlap) / (ta.length + tb.length);
}

const TEXT_COMPATIBLE_BLOCKS = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "loomCallout",
  "bulletList",
  "orderedList",
  "taskList",
]);

function canPairAsModified(a: JSONContent, b: JSONContent): boolean {
  const ta = a.type ?? "";
  const tb = b.type ?? "";
  if (!TEXT_COMPATIBLE_BLOCKS.has(ta) || !TEXT_COMPATIBLE_BLOCKS.has(tb)) return false;
  const textA = extractJsonNodePlainText(a).trim();
  const textB = extractJsonNodePlainText(b).trim();
  if (!textA || !textB) return false;
  const sim = tokenSimilarity(textA, textB);
  if (sim >= 0.22) return true;
  if (ta === "heading" && tb === "heading" && sim >= 0.1) return true;
  return false;
}

export function computeDocumentDiffHunks(
  prevDocJson: JSONContent,
  nextDocJson: JSONContent,
): AiDiffHunk[] {
  const prevBlocks = Array.isArray(prevDocJson.content) ? prevDocJson.content : [];
  const nextBlocks = Array.isArray(nextDocJson.content) ? nextDocJson.content : [];

  const prevFps = prevBlocks.map(blockFingerprint);
  const nextFps = nextBlocks.map(blockFingerprint);
  const ops = lcsDiffArrays(prevFps, nextFps, (x, y) => x === y);

  const hunks: AiDiffHunk[] = [];
  let seq = 0;

  let cursor = 0;
  let nextAnchor = 0;
  while (cursor < ops.length) {
    if (ops[cursor]!.type === "equal") {
      nextAnchor = (ops[cursor]!.bIdx ?? nextAnchor) + 1;
      cursor += 1;
      continue;
    }

    const oldSlice: Array<{ idx: number; node: JSONContent }> = [];
    const newSlice: Array<{ idx: number; node: JSONContent }> = [];
    while (cursor < ops.length && ops[cursor]!.type !== "equal") {
      const op = ops[cursor]!;
      if (op.type === "delete" && typeof op.aIdx === "number") {
        oldSlice.push({ idx: op.aIdx, node: prevBlocks[op.aIdx]! });
      } else if (op.type === "insert" && typeof op.bIdx === "number") {
        newSlice.push({ idx: op.bIdx, node: nextBlocks[op.bIdx]! });
      }
      cursor += 1;
    }

    const matchedOld = new Set<number>();
    const pairs: Array<{ oldIdx: number; oldNode: JSONContent; newIdx: number; newNode: JSONContent }> =
      [];

    let oPtr = 0;
    for (let nPtr = 0; nPtr < newSlice.length; nPtr += 1) {
      const nItem = newSlice[nPtr]!;
      let bestOld = -1;
      let bestScore = -1;
      for (let k = oPtr; k < oldSlice.length; k += 1) {
        if (matchedOld.has(k)) continue;
        const oItem = oldSlice[k]!;
        if (!canPairAsModified(oItem.node, nItem.node)) continue;
        const score =
          tokenSimilarity(
            extractJsonNodePlainText(oItem.node),
            extractJsonNodePlainText(nItem.node),
          ) + (oItem.node.type === nItem.node.type ? 0.15 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestOld = k;
        }
      }
      if (bestOld >= 0) {
        matchedOld.add(bestOld);
        pairs.push({
          oldIdx: bestOld,
          oldNode: oldSlice[bestOld]!.node,
          newIdx: nItem.idx,
          newNode: nItem.node,
        });
        oPtr = bestOld + 1;
      }
    }

    // Emit unpaired deleted blocks at their nearest nextBlock position
    for (let k = 0; k < oldSlice.length; k += 1) {
      if (matchedOld.has(k)) continue;
      const oItem = oldSlice[k]!;
      const oldText = extractJsonNodePlainText(oItem.node);
      if (!oldText.trim() && oldSlice.length > 0 && oItem.node.type === "paragraph") {
        continue;
      }
      const prevMatchedPair = pairs.filter((p) => p.oldIdx < k).pop();
      const insertBefore = prevMatchedPair ? prevMatchedPair.newIdx + 1 : nextAnchor;
      seq += 1;
      hunks.push({
        id: `hunk_${seq}`,
        kind: "deleted",
        nextBlockIndex: null,
        insertBeforeIndex: insertBefore,
        oldNodeJson: oItem.node,
        oldText,
        newText: "",
        segments: oldText ? [{ type: "delete", text: oldText }] : [],
      });
    }

    // Emit paired modified & unpaired added blocks in ascending nextBlockIndex order
    for (let nPtr = 0; nPtr < newSlice.length; nPtr += 1) {
      const nItem = newSlice[nPtr]!;
      const pair = pairs.find((p) => p.newIdx === nItem.idx);
      const newText = extractJsonNodePlainText(nItem.node);
      if (pair) {
        const oldText = extractJsonNodePlainText(pair.oldNode);
        seq += 1;
        hunks.push({
          id: `hunk_${seq}`,
          kind: "modified",
          nextBlockIndex: nItem.idx,
          insertBeforeIndex: nItem.idx,
          oldNodeJson: pair.oldNode,
          oldText,
          newText,
          segments: computeInlineDiff(oldText, newText),
        });
      } else {
        if (!newText.trim() && nItem.node.type === "paragraph" && oldSlice.length === 0) {
          continue;
        }
        seq += 1;
        hunks.push({
          id: `hunk_${seq}`,
          kind: "added",
          nextBlockIndex: nItem.idx,
          insertBeforeIndex: nItem.idx,
          oldNodeJson: null,
          oldText: "",
          newText,
          segments: newText ? [{ type: "insert", text: newText }] : [],
        });
      }
    }

    if (newSlice.length > 0) {
      nextAnchor = newSlice[newSlice.length - 1]!.idx + 1;
    }
  }

  return hunks;
}

/**
 * Walks a ProseMirror top-level block node and collects plain-text-to-PM-position spans
 * matching `extractJsonNodePlainText` offsets so inline diff decorations map accurately
 * across bold/italic/color marks and links.
 */
export function buildPmBlockTextSpans(
  blockNode: ProseMirrorNode,
  blockStartPos: number,
): { spans: PmTextSpan[]; totalLength: number } {
  const spans: PmTextSpan[] = [];
  let offset = 0;
  let lastWasTextOrLeaf = false;

  const walk = (node: ProseMirrorNode, pos: number, parentIsContainer: boolean) => {
    if (node.isText) {
      const len = node.text?.length ?? 0;
      if (len > 0) {
        spans.push({
          plainStart: offset,
          plainEnd: offset + len,
          pmFrom: pos,
          pmTo: pos + len,
        });
        offset += len;
        lastWasTextOrLeaf = true;
      }
      return;
    }
    if (node.type.name === "hardBreak") {
      spans.push({
        plainStart: offset,
        plainEnd: offset + 1,
        pmFrom: pos,
        pmTo: pos + node.nodeSize,
      });
      offset += 1;
      lastWasTextOrLeaf = true;
      return;
    }
    const isContainer =
      node.type.name === "bulletList" ||
      node.type.name === "orderedList" ||
      node.type.name === "taskList" ||
      node.type.name === "listItem" ||
      node.type.name === "taskItem" ||
      node.type.name === "blockquote" ||
      node.type.name === "loomCallout";

    let childPos = pos + 1;
    for (let i = 0; i < node.childCount; i += 1) {
      const child = node.child(i);
      if (i > 0 && (parentIsContainer || isContainer) && lastWasTextOrLeaf && child.textContent) {
        offset += 1;
      }
      walk(child, childPos, isContainer);
      childPos += child.nodeSize;
    }
  };

  walk(blockNode, blockStartPos, false);
  return { spans, totalLength: offset };
}

export function mapPlainRangeToPmRanges(
  spans: readonly PmTextSpan[],
  plainFrom: number,
  plainTo: number,
): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  for (const span of spans) {
    const start = Math.max(plainFrom, span.plainStart);
    const end = Math.min(plainTo, span.plainEnd);
    if (end > start) {
      ranges.push({
        from: span.pmFrom + (start - span.plainStart),
        to: span.pmFrom + (end - span.plainStart),
      });
    }
  }
  return ranges;
}

export function mapPlainOffsetToPmPos(
  spans: readonly PmTextSpan[],
  blockNode: ProseMirrorNode,
  blockStartPos: number,
  targetOffset: number,
): number {
  for (const span of spans) {
    if (targetOffset <= span.plainStart) {
      return span.pmFrom;
    }
    if (targetOffset <= span.plainEnd) {
      return span.pmFrom + (targetOffset - span.plainStart);
    }
  }
  if (spans.length > 0) {
    return spans[spans.length - 1]!.pmTo;
  }
  return blockStartPos + Math.max(1, blockNode.nodeSize - 1);
}
