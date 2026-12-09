import type { PlaitBoard, PlaitElement } from "@plait/core";
import { getSelectedElements } from "@plait/core";
import type { PlaitMindBoard } from "@plait/mind";
import { canSetAbstract, MindElement, MindTransforms, PlaitMind } from "@plait/mind";
import { Brackets, Plus, Sparkles } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { pickLocaleText } from "../locale-utils";

export interface WhiteboardMindPopupActionsHandle {
  sync: (board: PlaitBoard | null) => void;
}

export interface WhiteboardMindPopupActionsProps {
  boardRef: React.RefObject<PlaitBoard | null>;
  portalContainer: HTMLElement | null;
  readOnly?: boolean | undefined;
  locale?: string | null | undefined;
  sendingToAi?: boolean | undefined;
  onSendSelectionToAi?: (() => void) | undefined;
  onActionsChanged?: (() => void) | undefined;
}

interface PopupActionsState {
  selectedCount: number;
  canAddChild: boolean;
  canAddAbstract: boolean;
}

const EMPTY_STATE: PopupActionsState = {
  selectedCount: 0,
  canAddChild: false,
  canAddAbstract: false,
};

function canCreateAbstractOnElement(el: MindElement): boolean {
  if (PlaitMind.isMind(el)) return false;
  try {
    return typeof canSetAbstract === "function" ? canSetAbstract(el) : true;
  } catch {
    return true;
  }
}

/**
 * Portals contextual actions directly into Drawnix's floating `.popup-toolbar`:
 * - Mindmap actions (`+` Add Child, `[]` Add Summary) when mindmap node(s) are selected
 * - Contextual `发给 AI` button whenever 1+ elements are selected (replaces top-right button)
 */
export const WhiteboardMindPopupActions = React.forwardRef<
  WhiteboardMindPopupActionsHandle,
  WhiteboardMindPopupActionsProps
>(function WhiteboardMindPopupActions(
  {
    boardRef,
    portalContainer,
    readOnly,
    locale,
    sendingToAi,
    onSendSelectionToAi,
    onActionsChanged,
  },
  ref,
) {
  const [state, setState] = React.useState<PopupActionsState>(EMPTY_STATE);
  const lastKeyRef = React.useRef("0|false|false");

  const syncInternal = React.useCallback(
    (board: PlaitBoard | null) => {
      if (!board) {
        if (lastKeyRef.current !== "0|false|false") {
          lastKeyRef.current = "0|false|false";
          setState(EMPTY_STATE);
        }
        return;
      }

      const selected = getSelectedElements(board);
      const selectedCount = selected.length;
      if (selectedCount === 0) {
        if (lastKeyRef.current !== "0|false|false") {
          lastKeyRef.current = "0|false|false";
          setState(EMPTY_STATE);
        }
        return;
      }

      let canAddChild = false;
      let canAddAbstract = false;
      if (!readOnly) {
        const mindSelected = selected.filter((el): el is MindElement =>
          MindElement.isMindElement(board, el),
        );
        if (mindSelected.length > 0 && mindSelected.length === selectedCount) {
          canAddChild = mindSelected.length === 1;
          canAddAbstract = mindSelected.some((el) => canCreateAbstractOnElement(el));
        }
      }

      const key = `${selectedCount}|${canAddChild}|${canAddAbstract}`;
      if (key === lastKeyRef.current) return;
      lastKeyRef.current = key;
      setState({ selectedCount, canAddChild, canAddAbstract });
    },
    [readOnly],
  );

  React.useImperativeHandle(
    ref,
    () => ({
      sync: syncInternal,
    }),
    [syncInternal],
  );

  React.useEffect(() => {
    if (portalContainer && state.selectedCount > 0) {
      onActionsChanged?.();
    }
  }, [
    onActionsChanged,
    portalContainer,
    state.canAddAbstract,
    state.canAddChild,
    state.selectedCount,
  ]);

  const hasMindActions = !readOnly && (state.canAddChild || state.canAddAbstract);
  const hasSendAi = Boolean(onSendSelectionToAi) && state.selectedCount > 0;
  if (!portalContainer || (!hasMindActions && !hasSendAi)) return null;

  const addChildTip = pickLocaleText(locale, "添加子节点 — Tab", "Add Child — Tab");
  const addChildLabel = pickLocaleText(locale, "添加子节点", "Add Child");
  const addSummaryTip = pickLocaleText(locale, "添加概要", "Add Summary");
  const addSummaryLabel = pickLocaleText(locale, "添加概要", "Add Summary");
  const sendAiTip =
    state.selectedCount > 1
      ? pickLocaleText(
          locale,
          `将所选 ${state.selectedCount} 项发给 AI`,
          `Send ${state.selectedCount} selected items to AI`,
        )
      : pickLocaleText(locale, "将所选内容发给 AI", "Send selection to AI");

  return createPortal(
    <>
      {hasMindActions ? (
        <>
          <span className="loom-wb-popup-sep" aria-hidden="true" />
          {state.canAddChild ? (
            <button
              type="button"
              className="loom-wb-popup-action-btn"
              data-wb-tip={addChildTip}
              aria-label={addChildLabel}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                const board = boardRef.current;
                if (!board) return;
                const first = getSelectedElements(board)[0];
                if (!first || !MindElement.isMindElement(board, first)) return;
                MindTransforms.insertChildNode(board as PlaitMindBoard, first);
                syncInternal(board);
              }}
            >
              <Plus size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}

          {state.canAddAbstract ? (
            <button
              type="button"
              className="loom-wb-popup-action-btn"
              data-wb-tip={addSummaryTip}
              aria-label={addSummaryLabel}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                const board = boardRef.current;
                if (!board) return;
                const targets = getSelectedElements(board).filter(
                  (el): el is PlaitElement =>
                    MindElement.isMindElement(board, el) && canCreateAbstractOnElement(el),
                );
                if (targets.length === 0) return;
                MindTransforms.insertAbstract(board, targets);
                syncInternal(board);
              }}
            >
              <Brackets size={14.5} strokeWidth={1.9} aria-hidden="true" />
            </button>
          ) : null}
        </>
      ) : null}

      {hasSendAi ? (
        <>
          <span className="loom-wb-popup-sep" aria-hidden="true" />
          <button
            type="button"
            className="loom-wb-popup-action-btn loom-wb-popup-ai-icon-btn"
            disabled={sendingToAi}
            data-wb-tip={sendAiTip}
            aria-label={sendAiTip}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onSendSelectionToAi?.();
            }}
          >
            <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </>
      ) : null}
    </>,
    portalContainer,
  );
});
