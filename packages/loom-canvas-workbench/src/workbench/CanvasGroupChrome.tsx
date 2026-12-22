"use client";

import { Button } from "@designpod/canvas-components";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Columns3,
  CopyPlus,
  Download,
  LayoutGrid,
  ListOrdered,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Rows3,
  Sparkles,
  Trash2,
  Ungroup,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { useCanvasLocale } from "../platform/canvas-locale";
import { notifyCanvasToast } from "../platform/canvas-toast";
import { CompositionSafeInput } from "./CompositionSafeField";
import type {
  OrganizationGroupColor,
  OrganizationGroupLayoutMode,
} from "./canvas-organization-groups";

export type GroupArrangeMode = "grid" | "row" | "column";

export const GROUP_COLOR_SWATCHES: ReadonlyArray<{
  readonly id: OrganizationGroupColor;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly dot: string;
}> = [
  { id: "neutral", labelZh: "雾灰", labelEn: "Mist", dot: "#9ca3af" },
  { id: "lavender", labelZh: "薰衣草", labelEn: "Lavender", dot: "#a896cf" },
  { id: "apricot", labelZh: "暖杏", labelEn: "Apricot", dot: "#df9a75" },
  { id: "mist", labelZh: "冰蓝", labelEn: "Ice", dot: "#7ba0bf" },
  { id: "sage", labelZh: "鼠尾草", labelEn: "Sage", dot: "#7fa68f" },
  { id: "obsidian", labelZh: "曜石", labelEn: "Obsidian", dot: "#27292f" },
];

export function resolveGroupSwatch(color?: OrganizationGroupColor) {
  const id = color ?? "neutral";
  return GROUP_COLOR_SWATCHES.find((item) => item.id === id) ?? GROUP_COLOR_SWATCHES[0]!;
}

type PopoverAnchor = {
  top: number;
  left: number;
  right: number;
  align: "center" | "end";
};

/**
 * Compact Ethereal Mist glass summary card rendered when a group is collapsed.
 */
export function CanvasGroupCollapsedCard({
  name,
  countText,
  color,
  dragHandleClassName = "node-drag-surface",
  onExpand,
}: {
  name: string;
  countText: string;
  color?: OrganizationGroupColor;
  dragHandleClassName?: string;
  onExpand?: () => void;
}) {
  const locale = useCanvasLocale();
  const isChinese = locale !== "en";
  const swatch = resolveGroupSwatch(color);
  const expandTip = isChinese ? "展开分组" : "Expand group";

  return (
    <div
      className={`loom-group-collapsed-card ${dragHandleClassName}`}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onExpand?.();
      }}
    >
      <span
        className="loom-group-color-dot"
        style={{ background: swatch.dot }}
        aria-hidden="true"
      />
      <span className="loom-group-collapsed-title" title={name}>
        {name}
      </span>
      <span className="loom-group-collapsed-count">{countText}</span>
      {onExpand ? (
        <Button
          variant="ghost"
          size="icon"
          className="nodrag nopan loom-group-expand-btn"
          aria-label={expandTip}
          data-tip={expandTip}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onExpand();
          }}
        >
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Unified top header for expanded groups (both ImageGroupNode and OrganizationGroupNode).
 *
 * Lives directly inside the group node (inside `.react-flow__viewport`) so panning,
 * zooming, and GPU direct-dragging move the label pill and action toolbar together as
 * one rigid 120fps GPU layer with ZERO drift and ZERO Zustand re-renders.
 *
 * Only when the user opens a dropdown menu (Color / Arrange / More) does that menu
 * portal to `document.body` at z-index 9999 so child cards can NEVER occlude it.
 */
export function CanvasGroupHeaderBar({
  name,
  count,
  countLabel,
  color,
  selected,
  dragHandleClassName = "node-drag-surface",
  layoutMode,
  onSetLayoutMode,
  onRename,
  onSetColor,
  onArrangeMembers,
  onToggleGenerate,
  generateActive = false,
  generateLabel,
  onSendToAi,
  onSaveAllAssets,
  onDownloadAll,
  onToggleCollapse,
  onUngroup,
  onDuplicate,
  onRemove,
  duplicateLabel,
  removeLabel,
}: {
  name: string;
  count: number;
  countLabel?: string;
  color?: OrganizationGroupColor;
  selected: boolean;
  dragHandleClassName?: string;
  layoutMode?: OrganizationGroupLayoutMode;
  onSetLayoutMode?: (mode: OrganizationGroupLayoutMode) => void;
  onRename?: (nextName: string) => void;
  onSetColor?: (color: OrganizationGroupColor) => void;
  onArrangeMembers?: (mode: GroupArrangeMode) => void;
  onToggleGenerate?: (anchorRect?: DOMRect) => void;
  generateActive?: boolean;
  generateLabel?: string;
  onSendToAi?: () => void;
  onSaveAllAssets?: () => void;
  onDownloadAll?: () => void;
  onToggleCollapse?: () => void;
  onUngroup: () => string | void;
  onDuplicate?: () => void;
  onRemove?: () => void;
  duplicateLabel?: string;
  removeLabel?: string;
}) {
  const locale = useCanvasLocale();
  const isChinese = locale !== "en";
  const currentColor: OrganizationGroupColor = color ?? "neutral";
  const currentSwatch = resolveGroupSwatch(currentColor);

  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(name);
  const [openMenu, setOpenMenu] = React.useState<"none" | "color" | "arrange" | "more">("none");
  const [popoverAnchor, setPopoverAnchor] = React.useState<PopoverAnchor | null>(null);

  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  const portalRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (editing) setDraft(name);
  }, [editing, name]);

  React.useEffect(() => {
    if (!selected) {
      setOpenMenu("none");
      setPopoverAnchor(null);
    }
  }, [selected]);

  React.useEffect(() => {
    if (openMenu === "none") return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof globalThis.Node ? event.target : null;
      if (
        (target && toolbarRef.current?.contains(target)) ||
        (target && portalRef.current?.contains(target))
      ) {
        return;
      }
      setOpenMenu("none");
      setPopoverAnchor(null);
    };
    const handleDismiss = () => {
      setOpenMenu("none");
      setPopoverAnchor(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleDismiss();
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("wheel", handleDismiss, { capture: true, passive: true });
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("wheel", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [openMenu]);

  function toggleMenu(
    kind: "color" | "arrange" | "more",
    triggerEl: HTMLElement,
    align: "center" | "end" = "center",
  ) {
    if (openMenu === kind) {
      setOpenMenu("none");
      setPopoverAnchor(null);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    setPopoverAnchor({
      top: rect.bottom + 8,
      left: rect.left + rect.width / 2,
      right: rect.right,
      align,
    });
    setOpenMenu(kind);
  }

  const hasMoreItems = Boolean(
    onRename ||
      (onSaveAllAssets && count > 0) ||
      (onDownloadAll && count > 0) ||
      onDuplicate ||
      onRemove,
  );

  const colorTip = isChinese ? "分组配色" : "Group color";
  const arrangeTip = isChinese ? "整理组内卡片" : "Arrange cards";
  const sendAiTip = isChinese ? "发给 AI 对话" : "Send to AI chat";
  const collapseTip = isChinese ? "折叠分组" : "Collapse group";
  const ungroupTip = isChinese ? "解散分组" : "Ungroup";
  const moreTip = isChinese ? "更多操作" : "More actions";
  const resolvedGenTip = generateLabel ?? (isChinese ? "参考整组生图" : "Generate from group");

  const portalStyle: React.CSSProperties | undefined = popoverAnchor
    ? popoverAnchor.align === "end"
      ? {
          position: "fixed",
          top: popoverAnchor.top,
          left: Math.max(8, popoverAnchor.right),
          transform: "translateX(-100%)",
          zIndex: 9999,
        }
      : {
          position: "fixed",
          top: popoverAnchor.top,
          left: popoverAnchor.left,
          transform: "translateX(-50%)",
          zIndex: 9999,
        }
    : undefined;

  return (
    <div className="image-group-chrome nopan">
      {/* Left: quiet label pill (native drag handle, double-click to inline rename) */}
      <div
        className={`loom-group-label-pill ${editing ? "is-editing nodrag" : dragHandleClassName}`}
        data-tip={
          !editing && onRename
            ? isChinese
              ? "拖动整组 · 双击重命名"
              : "Drag group · Double-click to rename"
            : undefined
        }
        onDoubleClick={(event) => {
          if (!onRename) return;
          event.stopPropagation();
          setEditing(true);
        }}
      >
        <span
          className="loom-group-color-dot"
          style={{ background: currentSwatch.dot }}
          aria-hidden="true"
        />
        {editing ? (
          <CompositionSafeInput
            autoFocus
            className="loom-group-label-input nodrag nopan"
            aria-label={isChinese ? "分组名称" : "Group name"}
            value={draft}
            onValueChange={setDraft}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onBlur={() => {
              onRename?.(draft.trim() || name);
              setEditing(false);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              } else if (event.key === "Enter") {
                event.preventDefault();
                onRename?.(draft.trim() || name);
                setEditing(false);
              }
            }}
          />
        ) : (
          <span className="loom-group-label-title">{name}</span>
        )}
        <span className="loom-group-label-count">{countLabel ?? count}</span>
      </div>

      {/* Right: action capsule (shown when selected, rigidly locked inside viewport) */}
      {selected ? (
        <div
          ref={toolbarRef}
          className="canvas-action-surface loom-group-toolbar nodrag nopan"
          role="toolbar"
          aria-label={isChinese ? "分组操作" : "Group actions"}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <div className="loom-group-toolbar-inner">
            {onSetColor ? (
              <Button
                variant="ghost"
                size="icon"
                className={openMenu === "color" ? "is-active" : ""}
                aria-label={colorTip}
                aria-expanded={openMenu === "color"}
                data-tip={colorTip}
                onClick={(event) => toggleMenu("color", event.currentTarget, "center")}
              >
                <span
                  className="loom-group-color-dot is-swatch-btn"
                  style={{ background: currentSwatch.dot }}
                  aria-hidden="true"
                />
              </Button>
            ) : null}

            {(onArrangeMembers && count >= 2) || onSetLayoutMode ? (
              <Button
                variant="ghost"
                size="icon"
                className={openMenu === "arrange" || layoutMode === "table" ? "is-active" : ""}
                aria-label={arrangeTip}
                aria-expanded={openMenu === "arrange"}
                data-tip={arrangeTip}
                onClick={(event) => toggleMenu("arrange", event.currentTarget, "center")}
              >
                {layoutMode === "table" ? (
                  <ListOrdered size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <LayoutGrid size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </Button>
            ) : null}

            {onToggleGenerate || (onSendToAi && count > 0) ? (
              <span className="selection-group-divider" aria-hidden="true" />
            ) : null}

            {onToggleGenerate ? (
              <Button
                variant="ghost"
                size="icon"
                disabled={!count}
                className={generateActive ? "is-active" : ""}
                aria-label={resolvedGenTip}
                data-tip={resolvedGenTip}
                onClick={(event) => {
                  setOpenMenu("none");
                  setPopoverAnchor(null);
                  onToggleGenerate(event.currentTarget.getBoundingClientRect());
                }}
              >
                <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            ) : null}

            {onSendToAi && count > 0 ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={sendAiTip}
                data-tip={sendAiTip}
                onClick={() => {
                  setOpenMenu("none");
                  setPopoverAnchor(null);
                  onSendToAi();
                }}
              >
                {onToggleGenerate ? (
                  <MessageSquarePlus size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </Button>
            ) : null}

            <span className="selection-group-divider" aria-hidden="true" />

            {onToggleCollapse ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={collapseTip}
                data-tip={collapseTip}
                onClick={() => {
                  setOpenMenu("none");
                  setPopoverAnchor(null);
                  onToggleCollapse();
                }}
              >
                <Minimize2 size={14} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            ) : null}

            <Button
              variant="ghost"
              size="icon"
              aria-label={ungroupTip}
              data-tip={ungroupTip}
              onClick={() => {
                setOpenMenu("none");
                setPopoverAnchor(null);
                const error = onUngroup();
                if (error) notifyCanvasToast(error, "error");
              }}
            >
              <Ungroup size={14} strokeWidth={1.75} aria-hidden="true" />
            </Button>

            {hasMoreItems ? (
              <Button
                variant="ghost"
                size="icon"
                className={openMenu === "more" ? "is-active" : ""}
                aria-label={moreTip}
                aria-expanded={openMenu === "more"}
                data-tip={moreTip}
                onClick={(event) => toggleMenu("more", event.currentTarget, "end")}
              >
                <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Body-portaled popover menus: ONLY mounted when open, z-index 9999 above all cards */}
      {openMenu !== "none" && portalStyle && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={portalRef}
              className="canvas-workbench canvas-workbench-portal loom-group-portal-layer nodrag nopan"
              data-loom-portal-layer="true"
              style={portalStyle}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              {openMenu === "color" && onSetColor ? (
                <div
                  className="selection-align-popover loom-group-color-popover is-portaled"
                  role="menu"
                  aria-label={colorTip}
                >
                  {GROUP_COLOR_SWATCHES.map((swatch) => {
                    const active = currentColor === swatch.id;
                    const label = isChinese ? swatch.labelZh : swatch.labelEn;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        aria-label={label}
                        data-tip={label}
                        className={`loom-group-color-chip${active ? " is-active" : ""}`}
                        onClick={() => {
                          onSetColor(swatch.id);
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                        }}
                      >
                        <span style={{ background: swatch.dot }}>
                          {active ? <Check size={10} strokeWidth={2.5} aria-hidden="true" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {openMenu === "arrange" && (onArrangeMembers || onSetLayoutMode) ? (
                <div
                  className="selection-align-popover loom-group-menu-popover is-portaled"
                  role="menu"
                  aria-label={arrangeTip}
                >
                  {onSetLayoutMode ? (
                    <>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={layoutMode === "table"}
                        className="selection-align-option"
                        onClick={() => {
                          onSetLayoutMode("table");
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                        }}
                      >
                        <ListOrdered size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{isChinese ? "排序表" : "Ordered table"}</span>
                        {layoutMode === "table" ? (
                          <Check
                            size={12}
                            strokeWidth={2.2}
                            style={{ marginLeft: "auto" }}
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={layoutMode !== "table"}
                        className="selection-align-option"
                        onClick={() => {
                          onSetLayoutMode("free");
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                        }}
                      >
                        <LayoutGrid size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{isChinese ? "自由布局" : "Free canvas"}</span>
                        {layoutMode !== "table" ? (
                          <Check
                            size={12}
                            strokeWidth={2.2}
                            style={{ marginLeft: "auto" }}
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                      {onArrangeMembers && count >= 2 ? (
                        <hr className="loom-group-menu-divider" />
                      ) : null}
                    </>
                  ) : null}
                  {onArrangeMembers && count >= 2 ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option"
                        onClick={() => {
                          onArrangeMembers("grid");
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                        }}
                      >
                        <LayoutGrid size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{isChinese ? "宫格排列" : "Grid layout"}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option"
                        onClick={() => {
                          onArrangeMembers("row");
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                        }}
                      >
                        <Columns3 size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{isChinese ? "水平排列" : "Row layout"}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option"
                        onClick={() => {
                          onArrangeMembers("column");
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                        }}
                      >
                        <Rows3 size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{isChinese ? "垂直排列" : "Column layout"}</span>
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}

              {openMenu === "more" ? (
                <div
                  className="selection-align-popover loom-group-menu-popover is-portaled"
                  role="menu"
                  aria-label={moreTip}
                >
                  {onRename ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        setOpenMenu("none");
                        setPopoverAnchor(null);
                        setEditing(true);
                      }}
                    >
                      <Pencil size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{isChinese ? "重命名分组" : "Rename group"}</span>
                    </button>
                  ) : null}

                  {onSaveAllAssets && count > 0 ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        setOpenMenu("none");
                        setPopoverAnchor(null);
                        onSaveAllAssets();
                      }}
                    >
                      <BookmarkPlus size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{isChinese ? "批量存入资料库" : "Save all to library"}</span>
                    </button>
                  ) : null}

                  {onDownloadAll && count > 0 ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        setOpenMenu("none");
                        setPopoverAnchor(null);
                        onDownloadAll();
                      }}
                    >
                      <Download size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{isChinese ? "批量下载" : "Download all"}</span>
                    </button>
                  ) : null}

                  {onDuplicate ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="selection-align-option"
                      onClick={() => {
                        setOpenMenu("none");
                        setPopoverAnchor(null);
                        onDuplicate();
                      }}
                    >
                      <CopyPlus size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{duplicateLabel ?? (isChinese ? "复制整组" : "Duplicate group")}</span>
                    </button>
                  ) : null}

                  {onRemove ? (
                    <>
                      <div className="selection-align-divider" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className="selection-align-option is-danger"
                        onClick={() => {
                          setOpenMenu("none");
                          setPopoverAnchor(null);
                          onRemove();
                        }}
                      >
                        <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>{removeLabel ?? (isChinese ? "删除整组" : "Delete group")}</span>
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
