import type { LoomWorkflowNode } from "@designpod/canvas-contracts/workflow-graph";
import type { LoomFlowCanvasApi } from "@designpod/canvas-workbench";
import { ListSearchInput } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  Hand,
  Map as MapIcon,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Undo2,
} from "lucide-react";
import type { RefObject } from "react";
import { memo, useMemo } from "react";
import type { NodePaletteEntry } from "./workflow-constants";
import {
  NODE_PALETTE,
  PALETTE_CATEGORY_LABELS,
  PALETTE_CATEGORY_ORDER,
} from "./workflow-constants";

export type WorkflowHudMenu = "none" | "add-node" | "node-search" | "canvas-settings";

export interface WorkflowCanvasHudProps {
  openHudMenu: WorkflowHudMenu;
  onOpenHudMenuChange: (
    next: WorkflowHudMenu | ((prev: WorkflowHudMenu) => WorkflowHudMenu),
  ) => void;
  minimapOpen: boolean;
  onToggleMinimap: () => void;
  zoomLabelRef: RefObject<HTMLButtonElement | null>;
  canvasApiRef: RefObject<LoomFlowCanvasApi | null>;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFitView: () => void;
  onAutoLayout: () => void;
  canvasBackground: "dots" | "grid" | "none";
  onCanvasBackgroundChange: (bg: "dots" | "grid" | "none") => void;
  canvasTone: "default" | "warm-gray" | "cool-gray";
  onCanvasToneChange: (tone: "default" | "warm-gray" | "cool-gray") => void;
  toolMode: "select" | "hand";
  onToolModeChange: (mode: "select" | "hand") => void;
  pickerSearch: string;
  onPickerSearchChange: (q: string) => void;
  nodeSearchQuery: string;
  onNodeSearchQueryChange: (q: string) => void;
  nodes: readonly LoomWorkflowNode[];
  onAddNode: (entry: NodePaletteEntry) => void;
  onLocateNode: (nodeId: string) => void;
}

export const WorkflowCanvasHud = memo(function WorkflowCanvasHud({
  openHudMenu,
  onOpenHudMenuChange,
  minimapOpen,
  onToggleMinimap,
  zoomLabelRef,
  canvasApiRef,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onFitView,
  onAutoLayout,
  canvasBackground,
  onCanvasBackgroundChange,
  canvasTone,
  onCanvasToneChange,
  toolMode,
  onToolModeChange,
  pickerSearch,
  onPickerSearchChange,
  nodeSearchQuery,
  onNodeSearchQueryChange,
  nodes,
  onAddNode,
  onLocateNode,
}: WorkflowCanvasHudProps) {
  const { t, i18n } = useLingui();

  const filteredPalette = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return NODE_PALETTE;
    return NODE_PALETTE.filter(
      (item) =>
        i18n._(item.label).toLowerCase().includes(q) ||
        i18n._(item.subtitle).toLowerCase().includes(q) ||
        i18n._(PALETTE_CATEGORY_LABELS[item.category]).toLowerCase().includes(q),
    );
  }, [pickerSearch, i18n]);

  const matchedSearchNodes = useMemo(() => {
    const q = nodeSearchQuery.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter(
      (n) => n.title.toLowerCase().includes(q) || (n.subtitle || "").toLowerCase().includes(q),
    );
  }, [nodes, nodeSearchQuery]);

  return (
    <>
      {/* Bottom-left quiet utility pill */}
      <div
        data-loom-hud-popover
        className={`pointer-events-auto absolute bottom-4 start-4 inline-flex h-8 items-center gap-0.5 rounded-full border border-border/70 bg-card/75 px-1.5 text-muted-foreground shadow-sm backdrop-blur-md transition-all duration-150 hover:bg-card hover:text-foreground hover:shadow-md ${
          openHudMenu === "canvas-settings" ? "z-50 bg-card text-foreground" : "z-30"
        }`}
      >
        <button
          type="button"
          onClick={onToggleMinimap}
          aria-label={t`Minimap`}
          title={minimapOpen ? t`Hide minimap` : t`Show minimap`}
          className={`flex size-6 items-center justify-center rounded-full transition-colors ${
            minimapOpen
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
          }`}
        >
          <MapIcon className="size-3.5" />
        </button>

        <button
          ref={zoomLabelRef}
          type="button"
          onClick={() => canvasApiRef.current?.setZoom(1)}
          title={t`Click to reset to 100%`}
          className="min-w-[38px] rounded-full px-1.5 py-0.5 text-center font-mono text-caption tabular-nums text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
        >
          100%
        </button>

        <button
          type="button"
          onClick={onFitView}
          aria-label={t`Fit view`}
          title={t`Fit view`}
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
        >
          <Maximize2 className="size-3" />
        </button>

        <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label={t`Undo`}
          title={t`Undo (⌘Z)`}
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
        >
          <Undo2 className="size-3.5" />
        </button>

        <button
          type="button"
          disabled={!canRedo}
          onClick={onRedo}
          aria-label={t`Redo`}
          title={t`Redo (⇧⌘Z)`}
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
        >
          <Redo2 className="size-3.5" />
        </button>

        <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

        <button
          type="button"
          onClick={() =>
            onOpenHudMenuChange((prev) => (prev === "canvas-settings" ? "none" : "canvas-settings"))
          }
          aria-label={t`Canvas layout & appearance`}
          title={t`Canvas layout & appearance`}
          className={`flex size-6 items-center justify-center rounded-full transition-colors ${
            openHudMenu === "canvas-settings"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
          }`}
        >
          <SlidersHorizontal className="size-3" />
        </button>

        {openHudMenu === "canvas-settings" && (
          <div className="absolute bottom-10 start-0 z-50 flex w-[216px] flex-col gap-2 rounded-2xl border border-border bg-card p-2.5 shadow-xl">
            <div className="flex flex-col gap-1">
              <span className="px-2 pb-0.5 text-caption font-medium tracking-wide text-muted-foreground/80">
                {t`Canvas Layout`}
              </span>
              <button
                type="button"
                onClick={() => {
                  onAutoLayout();
                  onOpenHudMenuChange("none");
                }}
                className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-body-sm font-normal text-foreground transition-colors hover:bg-muted/70"
              >
                <Sparkles className="size-3.5 text-muted-foreground" />
                <span>{t`Auto-arrange by flow`}</span>
              </button>
              <div className="grid grid-cols-3 gap-1 rounded-[10px] bg-muted/70 p-0.5">
                <button
                  type="button"
                  title={t`Zoom out`}
                  onClick={() => canvasApiRef.current?.zoomOut()}
                  className="flex h-7 items-center justify-center rounded-[8px] text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                >
                  <Minus className="size-3.5" />
                </button>
                <button
                  type="button"
                  title={t`Reset to 100%`}
                  onClick={() => canvasApiRef.current?.setZoom(1)}
                  className="flex h-7 items-center justify-center rounded-[8px] font-mono text-caption font-medium text-foreground tabular-nums transition-colors hover:bg-card"
                >
                  100%
                </button>
                <button
                  type="button"
                  title={t`Zoom in`}
                  onClick={() => canvasApiRef.current?.zoomIn()}
                  className="flex h-7 items-center justify-center rounded-[8px] text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
            </div>

            <span className="h-px w-full bg-border/60" aria-hidden="true" />

            <div className="flex flex-col gap-1.5 px-1">
              <span className="text-caption font-medium tracking-wide text-muted-foreground/80">
                {t`Background Style`}
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
                {(
                  [
                    { id: "dots", label: t`Dots` },
                    { id: "grid", label: t`Grid` },
                    { id: "none", label: t`Clean` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onCanvasBackgroundChange(opt.id)}
                    className={`h-7 rounded-[8px] text-label font-medium transition-all ${
                      canvasBackground === opt.id
                        ? "bg-card text-foreground shadow-2xs dark:bg-background"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 px-1">
              <span className="text-caption font-medium tracking-wide text-muted-foreground/80">
                {t`Canvas Tone`}
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
                {(
                  [
                    { id: "default", label: t`Mist` },
                    { id: "warm-gray", label: t`Warm` },
                    { id: "cool-gray", label: t`Cool` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onCanvasToneChange(opt.id)}
                    className={`h-7 rounded-[8px] text-label font-medium transition-all ${
                      canvasTone === opt.id
                        ? "bg-card text-foreground shadow-2xs dark:bg-background"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Left vertical floating tool dock */}
      <div
        data-loom-hud-popover
        className={`pointer-events-none absolute start-4 top-1/2 flex -translate-y-1/2 items-center gap-2 ${
          openHudMenu === "add-node" || openHudMenu === "node-search" ? "z-50" : "z-30"
        }`}
      >
        <div className="pointer-events-auto flex flex-col items-center gap-1 rounded-full border border-border/80 bg-card/90 p-1 shadow-md backdrop-blur-md">
          <button
            type="button"
            title={t`Add node`}
            aria-label={t`Add node`}
            onClick={() =>
              onOpenHudMenuChange((prev) => (prev === "add-node" ? "none" : "add-node"))
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              openHudMenu === "add-node"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/80 text-foreground hover:bg-primary hover:text-primary-foreground"
            }`}
          >
            <Plus className="size-4" />
          </button>

          <span className="my-0.5 h-px w-3.5 bg-border/70" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onToolModeChange("select")}
            aria-label={t`Select tool`}
            title={t`Select tool (V)`}
            className={`flex size-7 items-center justify-center rounded-full transition-colors ${
              toolMode === "select"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
            }`}
          >
            <MousePointer2 className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onToolModeChange("hand")}
            aria-label={t`Hand pan`}
            title={t`Hand pan (H)`}
            className={`flex size-7 items-center justify-center rounded-full transition-colors ${
              toolMode === "hand"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
            }`}
          >
            <Hand className="size-3.5" />
          </button>

          <span className="my-0.5 h-px w-3.5 bg-border/70" aria-hidden="true" />

          <button
            type="button"
            onClick={() =>
              onOpenHudMenuChange((prev) => (prev === "node-search" ? "none" : "node-search"))
            }
            aria-label={t`Locate canvas node`}
            title={t`Locate canvas node`}
            className={`flex size-7 items-center justify-center rounded-full transition-colors ${
              openHudMenu === "node-search"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
            }`}
          >
            <Search className="size-3.5" />
          </button>
        </div>

        {openHudMenu === "add-node" && (
          <div className="pointer-events-auto z-50 flex w-[240px] flex-col gap-2.5 rounded-[24px] border border-border bg-card p-3.5 shadow-xl">
            <ListSearchInput
              query={pickerSearch}
              setQuery={onPickerSearchChange}
              label={t`Search nodes`}
              placeholder={t`Search nodes`}
              shape="pill"
              size="sm"
              surface="muted"
            />
            <div className="flex max-h-72 flex-col gap-2.5 overflow-y-auto">
              {PALETTE_CATEGORY_ORDER.map((cat) => {
                const items = filteredPalette.filter((i) => i.category === cat);
                if (items.length === 0) return null;
                return (
                  <div key={cat} className="flex flex-col gap-1">
                    <span className="px-1.5 text-caption font-medium text-muted-foreground">
                      {i18n._(PALETTE_CATEGORY_LABELS[cat])}
                    </span>
                    <div className="grid grid-cols-2 gap-1">
                      {items.map((item) => {
                        const ItemIcon = item.icon;
                        return (
                          <button
                            key={item.kind}
                            type="button"
                            onClick={() => onAddNode(item)}
                            className="group flex h-8 items-center gap-2 rounded-xl px-2 text-left text-body-sm font-medium text-foreground transition-colors hover:bg-muted/75"
                          >
                            <ItemIcon className={`size-4 shrink-0 ${item.iconColor}`} />
                            <span className="truncate">{i18n._(item.label)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {openHudMenu === "node-search" && (
          <div className="pointer-events-auto z-50 flex w-[240px] flex-col gap-2 rounded-[24px] border border-border bg-card p-3.5 shadow-xl">
            <ListSearchInput
              query={nodeSearchQuery}
              setQuery={onNodeSearchQueryChange}
              label={t`Locate node on canvas`}
              placeholder={t`Locate node on canvas...`}
              shape="pill"
              size="sm"
              surface="muted"
            />
            <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
              {matchedSearchNodes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onLocateNode(n.id)}
                  className="flex h-8 w-full items-center justify-between rounded-xl px-2 text-left text-body-sm transition-colors hover:bg-muted/75"
                >
                  <span className="truncate font-medium text-foreground">{n.title}</span>
                  <span className="shrink-0 pl-2 text-caption text-faint-foreground">
                    {n.subtitle || n.kind}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
});
