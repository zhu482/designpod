import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { getRuntimeHostLocale, isZhLocale } from "../../locale-utils";
import {
  type AiDiffHunk,
  buildPmBlockTextSpans,
  mapPlainOffsetToPmPos,
  mapPlainRangeToPmRanges,
} from "../ai-diff";

export interface AiDiffPluginState {
  hunks: AiDiffHunk[];
  activeHunkId: string | null;
  visible: boolean;
  isZh: boolean;
  onAcceptHunk?: ((hunkId: string) => void) | undefined;
  onRejectHunk?: ((hunkId: string) => void) | undefined;
  onSelectHunk?: ((hunkId: string) => void) | undefined;
}

export const AI_DIFF_META = "loomAiDiffMeta";
export const aiDiffPluginKey = new PluginKey<AiDiffPluginState>("loomAiDiff");

function createActionButtons(
  hunkId: string,
  isZh: boolean,
  acceptLabel: string,
  rejectLabel: string,
  onAccept?: (id: string) => void,
  onReject?: (id: string) => void,
): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "loom-doc-diff-hunk-actions";
  wrap.contentEditable = "false";
  wrap.setAttribute("data-diff-actions", hunkId);
  wrap.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  if (onAccept) {
    const acceptBtn = document.createElement("button");
    acceptBtn.type = "button";
    acceptBtn.className = "loom-doc-diff-mini-btn is-accept";
    acceptBtn.setAttribute("data-testid", `loom-doc-diff-accept-${hunkId}`);
    acceptBtn.setAttribute("aria-label", isZh ? "保留这一处" : "Accept this change");
    acceptBtn.textContent = acceptLabel;
    acceptBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onAccept(hunkId);
    });
    wrap.appendChild(acceptBtn);
  }

  if (onReject) {
    const rejectBtn = document.createElement("button");
    rejectBtn.type = "button";
    rejectBtn.className = "loom-doc-diff-mini-btn is-reject";
    rejectBtn.setAttribute("data-testid", `loom-doc-diff-reject-${hunkId}`);
    rejectBtn.setAttribute("aria-label", isZh ? "拒绝这一处" : "Reject this change");
    rejectBtn.textContent = rejectLabel;
    rejectBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onReject(hunkId);
    });
    wrap.appendChild(rejectBtn);
  }

  return wrap;
}

function createDeletedInlineWidget(text: string): HTMLElement {
  const span = document.createElement("span");
  span.className = "loom-doc-diff-del";
  span.contentEditable = "false";
  span.setAttribute("data-testid", "loom-doc-diff-del");
  span.textContent = text;
  return span;
}

function createDeletedBlockWidget(
  hunk: AiDiffHunk,
  isActive: boolean,
  state: AiDiffPluginState,
): HTMLElement {
  const box = document.createElement("div");
  box.className = `loom-doc-diff-block loom-doc-diff-block-deleted${isActive ? " is-active" : ""}`;
  box.contentEditable = "false";
  box.setAttribute("data-diff-hunk", hunk.id);
  box.setAttribute("data-testid", "loom-doc-diff-deleted-block");
  box.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button")) return;
    state.onSelectHunk?.(hunk.id);
  });

  const actions = createActionButtons(
    hunk.id,
    state.isZh,
    state.isZh ? "确认删除" : "Confirm delete",
    state.isZh ? "保留原段" : "Keep original",
    state.onAcceptHunk,
    state.onRejectHunk,
  );
  box.appendChild(actions);

  const textP = document.createElement("p");
  textP.className = "loom-doc-diff-deleted-text";
  textP.textContent = hunk.oldText || (state.isZh ? "[已删除段落]" : "[Removed block]");
  box.appendChild(textP);

  return box;
}

function buildAiDiffDecorations(doc: ProseMirrorNode, state: AiDiffPluginState): DecorationSet {
  if (!state.visible || state.hunks.length === 0) {
    return DecorationSet.empty;
  }

  const childOffsets: number[] = [];
  let cursor = 0;
  for (let i = 0; i < doc.childCount; i += 1) {
    childOffsets.push(cursor);
    cursor += doc.child(i).nodeSize;
  }

  const decorations: Decoration[] = [];

  for (const hunk of state.hunks) {
    const isActive = state.activeHunkId === hunk.id;

    if (hunk.kind === "deleted") {
      const targetIdx = Math.max(0, Math.min(hunk.insertBeforeIndex, doc.childCount));
      const anchorPos = targetIdx < doc.childCount ? childOffsets[targetIdx]! : cursor;
      decorations.push(
        Decoration.widget(anchorPos, () => createDeletedBlockWidget(hunk, isActive, state), {
          key: `del-block-${hunk.id}-${isActive ? "a" : "n"}`,
          side: targetIdx < doc.childCount ? -1 : 1,
          ignoreSelection: true,
        }),
      );
      continue;
    }

    if (
      hunk.nextBlockIndex === null ||
      hunk.nextBlockIndex < 0 ||
      hunk.nextBlockIndex >= doc.childCount
    ) {
      continue;
    }

    const blockIdx = hunk.nextBlockIndex;
    const blockNode = doc.child(blockIdx);
    const blockPos = childOffsets[blockIdx]!;
    const blockEnd = blockPos + blockNode.nodeSize;

    const kindClass =
      hunk.kind === "added" ? "loom-doc-diff-block-added" : "loom-doc-diff-block-modified";

    decorations.push(
      Decoration.node(blockPos, blockEnd, {
        class: `loom-doc-diff-block ${kindClass}${isActive ? " is-active" : ""}`,
        "data-diff-hunk": hunk.id,
      }),
    );

    if (hunk.kind === "added") {
      const { spans } = buildPmBlockTextSpans(blockNode, blockPos);
      for (const span of spans) {
        decorations.push(
          Decoration.inline(span.pmFrom, span.pmTo, {
            class: "loom-doc-diff-ins",
            "data-testid": "loom-doc-diff-ins",
          }),
        );
      }
    } else if (hunk.kind === "modified" && hunk.segments.length > 0) {
      const { spans } = buildPmBlockTextSpans(blockNode, blockPos);
      let plainCursor = 0;

      for (let sIdx = 0; sIdx < hunk.segments.length; sIdx += 1) {
        const seg = hunk.segments[sIdx]!;
        if (seg.type === "equal") {
          plainCursor += seg.text.length;
          continue;
        }
        if (seg.type === "insert") {
          const from = plainCursor;
          const to = plainCursor + seg.text.length;
          const pmRanges = mapPlainRangeToPmRanges(spans, from, to);
          for (const r of pmRanges) {
            decorations.push(
              Decoration.inline(r.from, r.to, {
                class: "loom-doc-diff-ins",
                "data-testid": "loom-doc-diff-ins",
              }),
            );
          }
          plainCursor = to;
          continue;
        }
        if (seg.type === "delete") {
          const pmPos = mapPlainOffsetToPmPos(spans, blockNode, blockPos, plainCursor);
          decorations.push(
            Decoration.widget(pmPos, () => createDeletedInlineWidget(seg.text), {
              key: `del-${hunk.id}-${sIdx}-${seg.text.length}`,
              side: -1,
              ignoreSelection: true,
            }),
          );
        }
      }
    }

    const actionPos = blockNode.isTextblock ? blockEnd - 1 : blockEnd;
    decorations.push(
      Decoration.widget(
        actionPos,
        () =>
          createActionButtons(
            hunk.id,
            state.isZh,
            state.isZh ? "接受" : "Accept",
            state.isZh ? "拒绝" : "Reject",
            state.onAcceptHunk,
            state.onRejectHunk,
          ),
        {
          key: `act-${hunk.id}-${isActive ? "a" : "n"}`,
          side: blockNode.isTextblock ? 1 : -1,
          ignoreSelection: true,
        },
      ),
    );
  }

  return DecorationSet.create(doc, decorations);
}

export interface LoomAiDiffOptions {
  isZh?: boolean;
}

export const LoomAiDiff = Extension.create<LoomAiDiffOptions>({
  name: "loomAiDiff",

  addOptions() {
    return {
      isZh: isZhLocale(getRuntimeHostLocale()),
    };
  },

  addProseMirrorPlugins() {
    const initialIsZh = this.options.isZh ?? isZhLocale(getRuntimeHostLocale());
    return [
      new Plugin<AiDiffPluginState>({
        key: aiDiffPluginKey,
        state: {
          init: () => ({
            hunks: [],
            activeHunkId: null,
            visible: true,
            isZh: initialIsZh,
          }),
          apply: (tr, prev) => {
            const meta = tr.getMeta(AI_DIFF_META) as Partial<AiDiffPluginState> | undefined;
            if (meta) {
              return { ...prev, ...meta };
            }
            if (tr.docChanged && prev.hunks.length > 0) {
              return { ...prev, hunks: [], activeHunkId: null };
            }
            return prev;
          },
        },
        props: {
          decorations: (editorState) => {
            const pluginState = aiDiffPluginKey.getState(editorState);
            if (!pluginState) return DecorationSet.empty;
            return buildAiDiffDecorations(editorState.doc, pluginState);
          },
          handleDOMEvents: {
            click: (view, event) => {
              const pluginState = aiDiffPluginKey.getState(view.state);
              if (!pluginState?.visible || !pluginState.onSelectHunk) return false;
              const target = event.target as HTMLElement | null;
              if (!target || target.closest("button")) return false;
              const hunkEl = target.closest<HTMLElement>("[data-diff-hunk]");
              const hunkId = hunkEl?.getAttribute("data-diff-hunk");
              if (hunkId) {
                pluginState.onSelectHunk(hunkId);
              }
              return false;
            },
          },
        },
      }),
    ];
  },
});
