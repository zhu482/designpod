import { withGroup } from "@plait/common";
import type { PlaitBoard, PlaitElement, PlaitPlugin, ThemeColor } from "@plait/core";
import {
  BoardTransforms,
  getViewportOrigination,
  PlaitBoard as PlaitBoardUtil,
  PlaitGroupElement,
  RectangleClient,
  ThemeColorMode,
  WritableClipboardOperationType,
} from "@plait/core";
import { withDraw } from "@plait/draw";
import { withMind } from "@plait/mind";
import { Board, Wrapper } from "@plait-board/react-board";
import { AlertCircle, Check, Sparkles, X } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { pickLocaleText } from "../locale-utils";

export interface WhiteboardMermaidDialogProps {
  open: boolean;
  isDark: boolean;
  locale?: string | null | undefined;
  boardRef: React.RefObject<PlaitBoard | null>;
  themeColors: ThemeColor[];
  onClose: () => void;
}

const PREVIEW_PLUGINS: PlaitPlugin[] = [withDraw, withMind, withGroup];

const MERMAID_TEMPLATES: ReadonlyArray<{
  id: string;
  zh: string;
  en: string;
  code: string;
}> = [
  {
    id: "flowchart",
    zh: "流程图",
    en: "Flowchart",
    code: `flowchart TD
  A[需求输入] --> B{方案评估}
  B -->|通过| C[原型设计]
  B -->|补充| D[重新调研]
  C --> E[评审交付]`,
  },
  {
    id: "sequence",
    zh: "时序图",
    en: "Sequence",
    code: `sequenceDiagram
  participant U as 用户
  participant A as AI 助手
  participant W as 白板
  U->>A: 提出推演主题
  A->>W: 生成结构化导图
  W-->>U: 实时预览与编辑`,
  },
  {
    id: "class",
    zh: "类图",
    en: "Class",
    code: `classDiagram
  class Workspace {
    +String title
    +save()
  }
  class Whiteboard {
    +Element[] elements
    +exportToAi()
  }
  Workspace <|-- Whiteboard`,
  },
];

export function WhiteboardMermaidDialog({
  open,
  isDark,
  locale,
  boardRef,
  themeColors,
  onClose,
}: WhiteboardMermaidDialogProps) {
  const [code, setCode] = React.useState(() => MERMAID_TEMPLATES[0]!.code);
  const [elements, setElements] = React.useState<PlaitElement[]>([]);
  const [parseError, setParseError] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const previewBoardRef = React.useRef<PlaitBoard | null>(null);
  const deferredCode = React.useDeferredValue(code.trim());

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setIsLoading(true);
    setParseError(null);

    const run = async () => {
      if (!deferredCode) {
        if (!cancelled) {
          setElements([]);
          setIsLoading(false);
        }
        return;
      }
      try {
        const mod = await import("@plait-board/mermaid-to-drawnix");
        let parsed: { elements: PlaitElement[] };
        try {
          parsed = await mod.parseMermaidToDrawnix(deferredCode);
        } catch {
          parsed = await mod.parseMermaidToDrawnix(deferredCode.replace(/"/g, "'"));
        }
        if (!cancelled) {
          setElements(parsed.elements ?? []);
          setParseError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setElements([]);
          const msg = err instanceof Error ? err.message : String(err);
          setParseError(
            msg || pickLocaleText(locale, "Mermaid 语法解析失败", "Invalid Mermaid syntax"),
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [deferredCode, locale, open]);

  // Auto-fit preview canvas cleanly whenever parsed elements update
  React.useEffect(() => {
    if (!open || elements.length === 0) return;
    const raf = requestAnimationFrame(() => {
      const previewBoard = previewBoardRef.current;
      if (!previewBoard) return;
      try {
        BoardTransforms.fitViewport(previewBoard);
      } catch {
        // ignore unmounted preview board
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [elements, open]);

  const handleInsert = React.useCallback(() => {
    const board = boardRef.current;
    if (!board || elements.length === 0 || parseError) return;
    try {
      const rect = PlaitBoardUtil.getBoardContainer(board).getBoundingClientRect();
      const zoom = board.viewport?.zoom ?? 1;
      const origination = getViewportOrigination(board) ?? [0, 0];
      const centerX = origination[0] + rect.width / 2 / zoom;
      const centerY = origination[1] + rect.height / 2 / zoom;

      const measurable = elements.filter(
        (el) => !PlaitGroupElement.isGroup(el) && Array.isArray(el.points) && el.points.length > 0,
      );
      let startPoint: [number, number] = [centerX, centerY];
      if (measurable.length > 0) {
        const bbox = RectangleClient.getBoundingRectangle(
          measurable.map((el) => RectangleClient.getRectangleByPoints(el.points!)),
        );
        startPoint = [centerX - bbox.width / 2, centerY - bbox.height / 2];
      }

      board.insertFragment(
        { elements: JSON.parse(JSON.stringify(elements)) as PlaitElement[] },
        startPoint,
        WritableClipboardOperationType.paste,
      );
      onClose();
    } catch {
      // keep dialog open so user can retry
    }
  }, [boardRef, elements, onClose, parseError]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        handleInsert();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleInsert, onClose, open]);

  const previewOptions = React.useMemo(
    () => ({
      readonly: true,
      hideScrollbar: true,
      disabledScrollOnNonFocus: true,
      themeColors,
    }),
    [themeColors],
  );

  const previewTheme = React.useMemo(
    () => ({
      themeColorMode: isDark ? ThemeColorMode.dark : ThemeColorMode.default,
    }),
    [isDark],
  );

  if (!open || typeof document === "undefined") return null;

  const canInsert = !isLoading && !parseError && elements.length > 0;

  return createPortal(
    <div
      className="loom-wb-modal-backdrop"
      data-theme={isDark ? "dark" : "light"}
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="loom-wb-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loom-wb-mermaid-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="loom-wb-modal-header">
          <div className="loom-wb-modal-title-group">
            <h2 id="loom-wb-mermaid-title" className="loom-wb-modal-title">
              {pickLocaleText(locale, "导入 Mermaid 图表", "Import Mermaid Diagram")}
            </h2>
            <p className="loom-wb-modal-subtitle">
              {pickLocaleText(
                locale,
                "支持流程图、时序图与类图，插入白板后可直接拖拽与编辑",
                "Supports flowcharts, sequence, and class diagrams as editable board elements",
              )}
            </p>
          </div>

          <button
            type="button"
            className="loom-wb-modal-close"
            aria-label={pickLocaleText(locale, "关闭", "Close")}
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>

        <div className="loom-wb-modal-body">
          <div className="loom-wb-modal-pane">
            <div className="loom-wb-modal-pane-head">
              <span className="loom-wb-modal-pane-label">
                {pickLocaleText(locale, "Mermaid 语法", "Mermaid Syntax")}
              </span>
              <div className="loom-wb-modal-presets">
                {MERMAID_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`loom-wb-modal-preset-btn ${code.trim() === tpl.code.trim() ? "is-active" : ""}`}
                    onClick={() => setCode(tpl.code)}
                  >
                    {pickLocaleText(locale, tpl.zh, tpl.en)}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              className="loom-wb-modal-textarea"
              value={code}
              spellCheck={false}
              aria-label={pickLocaleText(locale, "Mermaid 语法输入", "Mermaid syntax input")}
              placeholder={pickLocaleText(
                locale,
                "输入 Mermaid 语法，例如 flowchart TD ...",
                "Enter Mermaid syntax, e.g. flowchart TD ...",
              )}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>

          <div className="loom-wb-modal-pane">
            <div className="loom-wb-modal-pane-head">
              <span className="loom-wb-modal-pane-label">
                {pickLocaleText(locale, "实时预览", "Live Preview")}
              </span>
              {elements.length > 0 && !parseError ? (
                <span className="loom-wb-modal-badge">
                  <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                  <span>{pickLocaleText(locale, "可编辑矢量", "Editable Vector")}</span>
                </span>
              ) : null}
            </div>

            <div className="loom-wb-modal-preview">
              {parseError ? (
                <div className="loom-wb-modal-error" role="alert">
                  <AlertCircle size={18} strokeWidth={1.85} aria-hidden="true" />
                  <div className="loom-wb-modal-error-body">
                    <div className="loom-wb-modal-error-title">
                      {pickLocaleText(locale, "语法解析失败", "Syntax Error")}
                    </div>
                    <pre className="loom-wb-modal-error-detail">{parseError}</pre>
                  </div>
                </div>
              ) : elements.length === 0 ? (
                <div className="loom-wb-modal-empty">
                  <Sparkles size={18} strokeWidth={1.7} aria-hidden="true" />
                  <span>
                    {isLoading
                      ? pickLocaleText(locale, "正在解析图表…", "Parsing diagram…")
                      : pickLocaleText(
                          locale,
                          "输入 Mermaid 语法即可预览",
                          "Type Mermaid syntax to preview",
                        )}
                  </span>
                </div>
              ) : (
                <div className="loom-wb-modal-preview-stage">
                  <Wrapper
                    value={elements}
                    options={previewOptions}
                    plugins={PREVIEW_PLUGINS}
                    theme={previewTheme}
                  >
                    <Board
                      afterInit={(b) => {
                        previewBoardRef.current = b;
                        requestAnimationFrame(() => {
                          try {
                            BoardTransforms.fitViewport(b);
                          } catch {
                            // ignore
                          }
                        });
                      }}
                    />
                  </Wrapper>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="loom-wb-modal-footer">
          <span className="loom-wb-modal-shortcut">
            {pickLocaleText(locale, "快捷键 ⌘ + Enter 直接插入", "Press ⌘ + Enter to insert")}
          </span>

          <div className="loom-wb-modal-actions">
            <button type="button" className="loom-wb-modal-btn-secondary" onClick={onClose}>
              {pickLocaleText(locale, "取消", "Cancel")}
            </button>
            <button
              type="button"
              className="loom-wb-modal-btn-primary"
              disabled={!canInsert}
              onClick={handleInsert}
            >
              {pickLocaleText(locale, "插入到白板", "Insert to Board")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
