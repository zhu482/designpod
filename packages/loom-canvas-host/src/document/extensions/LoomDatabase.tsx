import { Button, Input, Select } from "@designpod/canvas-components";
import * as Popover from "@radix-ui/react-popover";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  Check,
  ChevronDown,
  Columns3,
  GripVertical,
  Kanban,
  Plus,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import React from "react";
import { DocTooltip } from "../components/DocTooltip";
import { useLoomDocumentEditorContext } from "../editor-context";
import { createDefaultDatabaseAttrs } from "../markdown-codec";
import { DESIGNPOD_TAG_COLORS, resolveTagColorDef } from "../palette";
import type {
  LoomDatabaseAttrs,
  LoomDatabaseColumn,
  LoomDatabaseColumnType,
  LoomDatabaseRow,
  LoomDatabaseSelectOption,
} from "../types";

function cloneAttrs(attrs: Record<string, unknown>, isZh: boolean): LoomDatabaseAttrs {
  const rawCols = Array.isArray(attrs.columns) ? (attrs.columns as LoomDatabaseColumn[]) : [];
  const rawRows = Array.isArray(attrs.rows) ? (attrs.rows as LoomDatabaseRow[]) : [];
  if (rawCols.length === 0) {
    return createDefaultDatabaseAttrs(attrs.viewMode === "kanban" ? "kanban" : "table", isZh);
  }
  return {
    title: typeof attrs.title === "string" ? attrs.title : isZh ? "数据表" : "Table",
    viewMode: attrs.viewMode === "kanban" ? "kanban" : "table",
    columns: rawCols.map((c) => ({
      ...c,
      ...(c.options ? { options: c.options.map((o) => ({ ...o })) } : {}),
    })),
    rows: rawRows.map((r) => ({
      id: r.id,
      cells: { ...r.cells },
    })),
    ...(typeof attrs.groupByColId === "string" ? { groupByColId: attrs.groupByColId } : {}),
  };
}

function defaultSelectOptions(isZh: boolean): LoomDatabaseSelectOption[] {
  return [
    { id: `opt_${Date.now()}_1`, value: isZh ? "待办" : "Todo", color: DESIGNPOD_TAG_COLORS[0]!.id },
    { id: `opt_${Date.now()}_2`, value: isZh ? "进行中" : "In Progress", color: DESIGNPOD_TAG_COLORS[5]!.id },
    { id: `opt_${Date.now()}_3`, value: isZh ? "已完成" : "Done", color: DESIGNPOD_TAG_COLORS[3]!.id },
  ];
}

interface StatusTagPickerProps {
  value: string;
  options: LoomDatabaseSelectOption[];
  readOnly: boolean;
  isZh: boolean;
  allowClear?: boolean;
  compact?: boolean;
  onSelect: (nextValue: string) => void;
  onAddOption?: (value: string) => void;
}

function StatusTagPicker({
  value,
  options,
  readOnly,
  isZh,
  allowClear = true,
  compact = false,
  onSelect,
  onAddOption,
}: StatusTagPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");

  const optIdx = options.findIndex((o) => o.value === value);
  const activeOpt = optIdx >= 0 ? options[optIdx] : undefined;
  const colorDef = resolveTagColorDef(activeOpt?.color, Math.max(0, optIdx));

  return (
    <div className={`loom-doc-tag-picker ${compact ? "is-compact" : ""}`}>
      <Popover.Root open={open && !readOnly} onOpenChange={(next) => !readOnly && setOpen(next)}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className={`loom-doc-tag-trigger ${value ? "has-value" : "is-empty"}`}
            disabled={readOnly}
            data-testid="loom-doc-tag-trigger"
            style={value ? { background: colorDef.bg, color: colorDef.fg } : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            {value ? <span className="loom-doc-db-tag-dot" style={{ background: colorDef.dot }} /> : null}
            <span className="loom-doc-tag-label">{value || (isZh ? "选择状态" : "Select")}</span>
            {!readOnly ? <ChevronDown size={11} className="loom-doc-tag-chevron" /> : null}
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            className="loom-doc-tag-popover nodrag nopan nowheel"
            data-testid="loom-doc-tag-popover"
            sideOffset={6}
            align="start"
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {options.map((opt, idx) => {
              const c = resolveTagColorDef(opt.color, idx);
              const selected = opt.value === value;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`loom-doc-tag-option ${selected ? "is-selected" : ""}`}
                  onClick={() => {
                    onSelect(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="loom-doc-db-tag-pill" style={{ background: c.bg, color: c.fg }}>
                    <span className="loom-doc-db-tag-dot" style={{ background: c.dot }} />
                    <span>{opt.value}</span>
                  </span>
                  {selected ? <Check size={12} className="loom-doc-tag-check" /> : null}
                </button>
              );
            })}

            {allowClear && value ? (
              <button
                type="button"
                className="loom-doc-tag-option is-clear"
                onClick={() => {
                  onSelect("");
                  setOpen(false);
                }}
              >
                <span>{isZh ? "清除状态" : "Clear"}</span>
              </button>
            ) : null}

            {onAddOption ? (
              <div className="loom-doc-tag-create">
                <Input
                  type="text"
                  value={draft}
                  placeholder={isZh ? "+ 新建标签并回车" : "+ New option…"}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && draft.trim()) {
                      e.preventDefault();
                      const created = draft.trim();
                      onAddOption(created);
                      onSelect(created);
                      setDraft("");
                      setOpen(false);
                    }
                  }}
                />
              </div>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

function LoomDatabaseView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const { isZh, readOnly } = useLoomDocumentEditorContext();
  const data = React.useMemo(() => cloneAttrs(node.attrs, isZh), [node.attrs, isZh]);
  const [editingColId, setEditingColId] = React.useState<string | null>(null);
  const [newOptionText, setNewOptionText] = React.useState("");
  const [dragRowId, setDragRowId] = React.useState<string | null>(null);
  const [dragOverGroup, setDragOverGroup] = React.useState<string | null>(null);
  const [statusFilter, setStatusFilter] = React.useState<string | null>(null);
  const [dragTableRowId, setDragTableRowId] = React.useState<string | null>(null);
  const [dragOverTableRowId, setDragOverTableRowId] = React.useState<string | null>(null);

  const reorderTableRow = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    commit((draft) => {
      const nextRows = [...draft.rows];
      const fromIdx = nextRows.findIndex((r) => r.id === fromId);
      const toIdx = nextRows.findIndex((r) => r.id === toId);
      if (fromIdx < 0 || toIdx < 0) return draft;
      const [moved] = nextRows.splice(fromIdx, 1);
      if (!moved) return draft;
      nextRows.splice(toIdx, 0, moved);
      return { ...draft, rows: nextRows };
    });
  };

  const commit = React.useCallback(
    (updater: (draft: LoomDatabaseAttrs) => LoomDatabaseAttrs) => {
      if (readOnly) return;
      const next = updater(cloneAttrs(node.attrs, isZh));
      updateAttributes(next as unknown as Record<string, unknown>);
    },
    [isZh, node.attrs, readOnly, updateAttributes],
  );

  const updateCell = (rowId: string, colId: string, value: string | boolean) => {
    commit((draft) => ({
      ...draft,
      rows: draft.rows.map((r) =>
        r.id === rowId ? { ...r, cells: { ...r.cells, [colId]: value } } : r,
      ),
    }));
  };

  const addRow = (presetCells: Record<string, string | boolean> = {}) => {
    commit((draft) => {
      const cells: Record<string, string | boolean> = {};
      draft.columns.forEach((col) => {
        if (col.id in presetCells) {
          cells[col.id] = presetCells[col.id]!;
        } else if (col.type === "checkbox") {
          cells[col.id] = false;
        } else if (col.type === "select" && col.options?.[0]) {
          cells[col.id] = col.options[0].value;
        } else {
          cells[col.id] = "";
        }
      });
      return {
        ...draft,
        rows: [
          ...draft.rows,
          { id: `row_${Date.now()}_${draft.rows.length + 1}`, cells },
        ],
      };
    });
  };

  const deleteRow = (rowId: string) => {
    commit((draft) => ({
      ...draft,
      rows: draft.rows.filter((r) => r.id !== rowId),
    }));
  };

  const addColumn = () => {
    commit((draft) => {
      const idx = draft.columns.length + 1;
      const newCol: LoomDatabaseColumn = {
        id: `col_${Date.now()}_${idx}`,
        name: isZh ? `列 ${idx}` : `Column ${idx}`,
        type: "text",
      };
      return {
        ...draft,
        columns: [...draft.columns, newCol],
      };
    });
  };

  const updateColumn = (colId: string, patch: Partial<LoomDatabaseColumn>) => {
    commit((draft) => {
      const nextCols = draft.columns.map((c) => {
        if (c.id !== colId) return c;
        const nextType = patch.type ?? c.type;
        let nextOptions = patch.options ?? c.options;
        if (nextType === "select" && (!nextOptions || nextOptions.length === 0)) {
          nextOptions = defaultSelectOptions(isZh);
        }
        return {
          ...c,
          ...patch,
          type: nextType,
          ...(nextOptions ? { options: nextOptions } : {}),
        };
      });
      return { ...draft, columns: nextCols };
    });
  };

  const deleteColumn = (colId: string) => {
    commit((draft) => {
      if (draft.columns.length <= 1) return draft;
      return {
        ...draft,
        columns: draft.columns.filter((c) => c.id !== colId),
      };
    });
    setEditingColId(null);
  };

  const switchViewMode = (mode: "table" | "kanban") => {
    commit((draft) => {
      if (mode === "kanban") {
        let groupCol = draft.columns.find((c) => c.type === "select");
        const nextCols = [...draft.columns];
        if (!groupCol) {
          groupCol = {
            id: `col_status_${Date.now()}`,
            name: isZh ? "状态" : "Status",
            type: "select",
            options: defaultSelectOptions(isZh),
          };
          nextCols.push(groupCol);
          const firstOpt = groupCol.options![0]!.value;
          const nextRows = draft.rows.map((r) => ({
            ...r,
            cells: { ...r.cells, [groupCol!.id]: r.cells[groupCol!.id] || firstOpt },
          }));
          return {
            ...draft,
            viewMode: "kanban",
            columns: nextCols,
            rows: nextRows,
            groupByColId: groupCol.id,
          };
        }
        return {
          ...draft,
          viewMode: "kanban",
          groupByColId: groupCol.id,
        };
      }
      return { ...draft, viewMode: "table" };
    });
  };

  const groupColumn = React.useMemo(() => {
    return (
      data.columns.find((c) => c.id === data.groupByColId && c.type === "select") ??
      data.columns.find((c) => c.type === "select") ??
      null
    );
  }, [data.columns, data.groupByColId]);

  const titleColumn = data.columns[0]!;

  const stopProseMirror = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <NodeViewWrapper
      className={`loom-doc-db ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      data-testid="loom-doc-database"
      onKeyDown={stopProseMirror}
    >
      {/* Header bar */}
      <div className="loom-doc-db-header">
        <div className="loom-doc-db-title-wrap">
          <input
            type="text"
            className="loom-doc-db-title"
            readOnly={readOnly}
            value={data.title}
            placeholder={isZh ? "未命名表格" : "Untitled Table"}
            onChange={(e) => commit((d) => ({ ...d, title: e.target.value }))}
          />
          <span className="loom-doc-db-count">
            {data.rows.length} {isZh ? "条" : "rows"}
          </span>
        </div>

        <div className="loom-doc-db-actions">
          <div className="loom-doc-db-view-switch" role="tablist" aria-label={isZh ? "视图切换" : "View mode"}>
            <DocTooltip label={isZh ? "切换为表格视图" : "Table view"} side="top">
              <button
                type="button"
                role="tab"
                aria-selected={data.viewMode === "table"}
                className={data.viewMode === "table" ? "is-active" : ""}
                onClick={() => switchViewMode("table")}
              >
                <Table2 size={13} />
                <span>{isZh ? "表格" : "Table"}</span>
              </button>
            </DocTooltip>
            <DocTooltip label={isZh ? "切换为状态看板" : "Board view"} side="top">
              <button
                type="button"
                role="tab"
                aria-selected={data.viewMode === "kanban"}
                className={data.viewMode === "kanban" ? "is-active" : ""}
                onClick={() => switchViewMode("kanban")}
              >
                <Kanban size={13} />
                <span>{isZh ? "看板" : "Board"}</span>
              </button>
            </DocTooltip>
          </div>

          {!readOnly ? (
            <>
              <DocTooltip label={isZh ? "添加新列" : "Add column"} side="top">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="loom-doc-db-btn"
                  onClick={addColumn}
                >
                  <Columns3 size={13} />
                  <span>{isZh ? "加列" : "Col"}</span>
                </Button>
              </DocTooltip>
              <DocTooltip label={isZh ? "添加新行" : "Add row"} side="top">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="loom-doc-db-btn"
                  onClick={() => addRow()}
                >
                  <Plus size={13} />
                  <span>{isZh ? "加行" : "Row"}</span>
                </Button>
              </DocTooltip>
              <DocTooltip label={isZh ? "删除整个数据表" : "Delete table"} side="top">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="loom-doc-db-btn is-danger"
                  onClick={deleteNode}
                  aria-label={isZh ? "删除表格" : "Delete table"}
                >
                  <Trash2 size={13} />
                </Button>
              </DocTooltip>
            </>
          ) : null}
        </div>
      </div>

      {/* Table View */}
      {data.viewMode === "table" ? (
        <div className="loom-doc-db-table-scroll">
          {groupColumn && (data.rows.length >= 2 || statusFilter !== null) ? (
            <div className="loom-doc-db-filter-bar" data-testid="loom-doc-db-filter-bar">
              <button
                type="button"
                className={`loom-doc-db-filter-pill ${statusFilter === null ? "is-active" : ""}`}
                onClick={() => setStatusFilter(null)}
              >
                <span>{isZh ? "全部" : "All"}</span>
                <span className="loom-doc-db-filter-count">{data.rows.length}</span>
              </button>
              {(groupColumn.options ?? []).map((opt, idx) => {
                const colorDef = resolveTagColorDef(opt.color, idx);
                const count = data.rows.filter((r) => String(r.cells[groupColumn.id] ?? "") === opt.value).length;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`loom-doc-db-filter-pill ${statusFilter === opt.value ? "is-active" : ""}`}
                    onClick={() => setStatusFilter((prev) => (prev === opt.value ? null : opt.value))}
                  >
                    <span className="loom-doc-db-tag-dot" style={{ background: colorDef.dot }} />
                    <span>{opt.value}</span>
                    <span className="loom-doc-db-filter-count">{count}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <table className="loom-doc-db-table">
            <thead>
              <tr>
                {!readOnly && statusFilter === null ? (
                  <th className="loom-doc-db-th-drag" aria-label={isZh ? "拖拽排序" : "Drag to reorder"} />
                ) : null}
                {data.columns.map((col) => {
                  const isEditingThis = editingColId === col.id;
                  return (
                    <th key={col.id} className="loom-doc-db-th">
                      <button
                        type="button"
                        className="loom-doc-db-th-btn"
                        disabled={readOnly}
                        onClick={() => setEditingColId(isEditingThis ? null : col.id)}
                      >
                        <span className="loom-doc-db-th-name">{col.name}</span>
                        <span className="loom-doc-db-th-type">
                          {col.type === "select"
                            ? isZh ? "标签" : "Tag"
                            : col.type === "number"
                              ? "#"
                              : col.type === "checkbox"
                                ? "☑"
                                : "Aa"}
                        </span>
                      </button>

                      {isEditingThis && !readOnly ? (
                        <div className="loom-doc-db-col-popover">
                          <label className="loom-doc-db-popover-label">
                            {isZh ? "列名" : "Name"}
                            <Input
                              type="text"
                              value={col.name}
                              onChange={(e) => updateColumn(col.id, { name: e.target.value })}
                            />
                          </label>
                          <label className="loom-doc-db-popover-label">
                            {isZh ? "字段类型" : "Type"}
                            <Select
                              value={col.type}
                              onChange={(e) =>
                                updateColumn(col.id, {
                                  type: e.target.value as LoomDatabaseColumnType,
                                })
                              }
                            >
                              <option value="text">{isZh ? "文本" : "Text"}</option>
                              <option value="select">{isZh ? "状态 / 单选" : "Select"}</option>
                              <option value="number">{isZh ? "数字" : "Number"}</option>
                              <option value="checkbox">{isZh ? "复选框" : "Checkbox"}</option>
                            </Select>
                          </label>

                          {col.type === "select" ? (
                            <div className="loom-doc-db-opt-editor">
                              <div className="loom-doc-db-opt-list">
                                {(col.options ?? []).map((opt, idx) => {
                                  const colorDef = resolveTagColorDef(opt.color, idx);
                                  return (
                                    <span
                                      key={opt.id}
                                      className="loom-doc-db-tag-pill"
                                      style={{ background: colorDef.bg, color: colorDef.fg }}
                                    >
                                      <span>{opt.value}</span>
                                      <button
                                        type="button"
                                        aria-label={isZh ? "删除选项" : "Delete option"}
                                        onClick={() =>
                                          updateColumn(col.id, {
                                            options: (col.options ?? []).filter((o) => o.id !== opt.id),
                                          })
                                        }
                                      >
                                        <X size={10} />
                                      </button>
                                    </span>
                                  );
                                })}
                              </div>
                              <div className="loom-doc-db-opt-add">
                                <Input
                                  type="text"
                                  value={newOptionText}
                                  placeholder={isZh ? "新标签名…" : "New option…"}
                                  onChange={(e) => setNewOptionText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && newOptionText.trim()) {
                                      e.preventDefault();
                                      const existing = col.options ?? [];
                                      const colorDef = resolveTagColorDef(undefined, existing.length);
                                      updateColumn(col.id, {
                                        options: [
                                          ...existing,
                                          {
                                            id: `opt_${Date.now()}`,
                                            value: newOptionText.trim(),
                                            color: colorDef.id,
                                          },
                                        ],
                                      });
                                      setNewOptionText("");
                                    }
                                  }}
                                />
                              </div>
                            </div>
                          ) : null}

                          <div className="loom-doc-db-popover-footer">
                            {data.columns.length > 1 ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="loom-doc-db-popover-del"
                                onClick={() => deleteColumn(col.id)}
                              >
                                <Trash2 size={12} />
                                <span>{isZh ? "删除此列" : "Delete"}</span>
                              </Button>
                            ) : <span />}
                            <Button
                              type="button"
                              variant="primary"
                              size="xs"
                              shape="pill"
                              className="loom-doc-db-popover-done"
                              onClick={() => setEditingColId(null)}
                            >
                              <Check size={12} />
                              <span>{isZh ? "完成" : "Done"}</span>
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </th>
                  );
                })}
                {!readOnly ? <th className="loom-doc-db-th-action" aria-label={isZh ? "操作" : "Actions"} /> : null}
              </tr>
            </thead>
            <tbody>
              {(groupColumn && statusFilter !== null
                ? data.rows.filter((r) => String(r.cells[groupColumn.id] ?? "") === statusFilter)
                : data.rows
              ).map((row) => (
                <tr
                  key={row.id}
                  draggable={!readOnly && statusFilter === null}
                  className={dragOverTableRowId === row.id && dragTableRowId !== row.id ? "is-drag-over" : undefined}
                  onDragStart={(e) => {
                    if (readOnly || statusFilter !== null) return;
                    setDragTableRowId(row.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", row.id);
                  }}
                  onDragOver={(e) => {
                    if (!dragTableRowId || statusFilter !== null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDragOverTableRowId(row.id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = dragTableRowId || e.dataTransfer.getData("text/plain");
                    if (sourceId) reorderTableRow(sourceId, row.id);
                    setDragTableRowId(null);
                    setDragOverTableRowId(null);
                  }}
                  onDragEnd={() => {
                    setDragTableRowId(null);
                    setDragOverTableRowId(null);
                  }}
                >
                  {!readOnly && statusFilter === null ? (
                    <td className="loom-doc-db-td-drag">
                      <span
                        className="loom-doc-db-row-drag"
                        aria-label={isZh ? "拖拽调整行顺序" : "Drag to reorder row"}
                      >
                        <GripVertical size={13} />
                      </span>
                    </td>
                  ) : null}
                  {data.columns.map((col) => {
                    const val = row.cells[col.id];
                    if (col.type === "checkbox") {
                      const checked = Boolean(val);
                      return (
                        <td key={col.id} className="loom-doc-db-td is-checkbox">
                          <input
                            type="checkbox"
                            disabled={readOnly}
                            checked={checked}
                            onChange={(e) => updateCell(row.id, col.id, e.target.checked)}
                          />
                        </td>
                      );
                    }
                    if (col.type === "select") {
                      const strVal = typeof val === "string" ? val : "";
                      return (
                        <td key={col.id} className="loom-doc-db-td is-select">
                          <StatusTagPicker
                            value={strVal}
                            options={col.options ?? []}
                            readOnly={readOnly}
                            isZh={isZh}
                            onSelect={(nextVal) => updateCell(row.id, col.id, nextVal)}
                            onAddOption={(label) => {
                              const existing = col.options ?? [];
                              if (existing.some((o) => o.value === label)) return;
                              const c = resolveTagColorDef(undefined, existing.length);
                              updateColumn(col.id, {
                                options: [
                                  ...existing,
                                  { id: `opt_${Date.now()}`, value: label, color: c.id },
                                ],
                              });
                            }}
                          />
                        </td>
                      );
                    }
                    return (
                      <td key={col.id} className="loom-doc-db-td">
                        <input
                          type={col.type === "number" ? "number" : "text"}
                          className="loom-doc-db-cell-input"
                          readOnly={readOnly}
                          value={typeof val === "string" ? val : ""}
                          placeholder="—"
                          onChange={(e) => updateCell(row.id, col.id, e.target.value)}
                        />
                      </td>
                    );
                  })}
                  {!readOnly ? (
                    <td className="loom-doc-db-td-action">
                      <button
                        type="button"
                        className="loom-doc-db-row-del"
                        onClick={() => deleteRow(row.id)}
                        title={isZh ? "删除行" : "Delete row"}
                        aria-label={isZh ? "删除行" : "Delete row"}
                      >
                        <X size={13} />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>

          {!readOnly ? (
            <button type="button" className="loom-doc-db-add-row-bar" onClick={() => addRow()}>
              <Plus size={13} />
              <span>{isZh ? "新建行" : "New row"}</span>
            </button>
          ) : null}
        </div>
      ) : (
        /* Kanban View */
        <div className="loom-doc-db-kanban">
          {(() => {
            const options = groupColumn?.options ?? [];
            const groups = [
              ...options.map((opt, idx) => ({
                key: opt.value,
                label: opt.value,
                color: resolveTagColorDef(opt.color, idx),
              })),
              ...(data.rows.some((r) => !groupColumn || !r.cells[groupColumn.id])
                ? [
                    {
                      key: "",
                      label: isZh ? "未分类" : "Uncategorized",
                      color: DESIGNPOD_TAG_COLORS[8]!,
                    },
                  ]
                : []),
            ];

            return groups.map((group) => {
              const colId = groupColumn?.id ?? "";
              const columnRows = data.rows.filter((r) => {
                const cellVal = colId && typeof r.cells[colId] === "string" ? r.cells[colId] : "";
                return cellVal === group.key;
              });

              return (
                <div
                  key={group.key || "__uncategorized"}
                  className={`loom-doc-db-kanban-col ${dragOverGroup === group.key ? "is-drag-over" : ""}`}
                  onDragOver={(e) => {
                    if (readOnly || !dragRowId || !colId) return;
                    e.preventDefault();
                    setDragOverGroup(group.key);
                  }}
                  onDragLeave={() => {
                    if (dragOverGroup === group.key) setDragOverGroup(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverGroup(null);
                    if (readOnly || !dragRowId || !colId) return;
                    updateCell(dragRowId, colId, group.key);
                    setDragRowId(null);
                  }}
                >
                  <div className="loom-doc-db-kanban-col-head">
                    <span
                      className="loom-doc-db-tag-pill"
                      style={{ background: group.color.bg, color: group.color.fg }}
                    >
                      <span className="loom-doc-db-tag-dot" style={{ background: group.color.dot }} />
                      <span>{group.label}</span>
                    </span>
                    <span className="loom-doc-db-kanban-count">{columnRows.length}</span>
                  </div>

                  <div className="loom-doc-db-kanban-cards">
                    {columnRows.map((row) => (
                      <div
                        key={row.id}
                        className="loom-doc-db-kanban-card"
                        draggable={!readOnly && Boolean(colId)}
                        onDragStart={() => setDragRowId(row.id)}
                        onDragEnd={() => {
                          setDragRowId(null);
                          setDragOverGroup(null);
                        }}
                      >
                        <div className="loom-doc-db-kanban-card-top">
                          <input
                            type="text"
                            className="loom-doc-db-kanban-title"
                            readOnly={readOnly}
                            value={
                              typeof row.cells[titleColumn.id] === "string"
                                ? (row.cells[titleColumn.id] as string)
                                : ""
                            }
                            placeholder={isZh ? "卡片标题…" : "Card title…"}
                            onChange={(e) => updateCell(row.id, titleColumn.id, e.target.value)}
                          />
                          {!readOnly ? (
                            <button
                              type="button"
                              className="loom-doc-db-kanban-del"
                              onClick={() => deleteRow(row.id)}
                              aria-label={isZh ? "删除卡片" : "Delete card"}
                            >
                              <X size={12} />
                            </button>
                          ) : null}
                        </div>

                        {data.columns
                          .filter((c) => c.id !== titleColumn.id && c.id !== colId)
                          .map((extraCol) => (
                            <div key={extraCol.id} className="loom-doc-db-kanban-field">
                              <span className="loom-doc-db-kanban-field-name">{extraCol.name}</span>
                              {extraCol.type === "checkbox" ? (
                                <input
                                  type="checkbox"
                                  disabled={readOnly}
                                  checked={Boolean(row.cells[extraCol.id])}
                                  onChange={(e) => updateCell(row.id, extraCol.id, e.target.checked)}
                                />
                              ) : (
                                <input
                                  type="text"
                                  className="loom-doc-db-kanban-field-input"
                                  readOnly={readOnly}
                                  value={
                                    typeof row.cells[extraCol.id] === "string"
                                      ? (row.cells[extraCol.id] as string)
                                      : ""
                                  }
                                  placeholder="—"
                                  onChange={(e) => updateCell(row.id, extraCol.id, e.target.value)}
                                />
                              )}
                            </div>
                          ))}

                        {!readOnly && colId && options.length > 0 ? (
                          <div className="loom-doc-db-kanban-move">
                            <StatusTagPicker
                              value={group.key}
                              options={options}
                              readOnly={readOnly}
                              isZh={isZh}
                              allowClear={false}
                              compact
                              onSelect={(nextVal) => updateCell(row.id, colId, nextVal)}
                              onAddOption={
                                groupColumn
                                  ? (label) => {
                                      const existing = groupColumn.options ?? [];
                                      if (existing.some((o) => o.value === label)) return;
                                      const c = resolveTagColorDef(undefined, existing.length);
                                      updateColumn(groupColumn.id, {
                                        options: [
                                          ...existing,
                                          { id: `opt_${Date.now()}`, value: label, color: c.id },
                                        ],
                                      });
                                    }
                                  : undefined
                              }
                            />
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {!readOnly && group.key ? (
                    <button
                      type="button"
                      className="loom-doc-db-kanban-add"
                      onClick={() => addRow(colId ? { [colId]: group.key } : {})}
                    >
                      <Plus size={12} />
                      <span>{isZh ? "添加卡片" : "Add card"}</span>
                    </button>
                  ) : null}
                </div>
              );
            });
          })()}
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const LoomDatabase = Node.create({
  name: "loomDatabase",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      title: { default: "数据表" },
      viewMode: { default: "table" },
      columns: { default: [] },
      rows: { default: [] },
      groupByColId: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-loom-database="1"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-loom-database": "1" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomDatabaseView);
  },
});
