'use client';

import React from 'react';
import { Handle, NodeResizer, Position } from '@xyflow/react';
import {
  ArrowUpDown,
  BarChart3,
  Check,
  Copy,
  Download,
  Maximize2,
  Music2,
  Search,
  Table2,
  X,
} from 'lucide-react';
import {
  isBinarySpreadsheetFile,
  type CanvasTableData,
  type CanvasTableSheet,
} from '@loom/contracts';
import { projectFileUrl } from '../platform/api-base';
import { openArtifact } from '../platform/artifact-bridge';
import { CanvasSendToChatButton, type CanvasBasicNode } from './BasicCanvasNode';
import { CanvasCardMoreMenu } from './CanvasCardMoreMenu';
import { CanvasSaveAssetButton } from './CanvasSaveAssetButton';

export type { CanvasTableData, CanvasTableSheet };

export type CanvasChartData = {
  name?: string;
  spec?: Record<string, unknown>;
  data?: unknown[];
  svg?: string;
  svgMarkup?: string;
};

function escapeCsvCell(value: string): string {
  const needsQuote = /[",\r\n]/.test(value);
  return needsQuote ? `"${value.replace(/"/g, '""')}"` : value;
}

function buildCsvText(columns: readonly string[], rows: readonly (readonly string[])[]): string {
  const header = columns.map(escapeCsvCell).join(',');
  const body = rows.map((row) => columns.map((_, idx) => escapeCsvCell(row[idx] ?? '')).join(','));
  return [header, ...body].join('\n');
}

function buildTsvText(columns: readonly string[], rows: readonly (readonly string[])[]): string {
  const clean = (cell: string) => cell.replace(/[\t\r\n]+/g, ' ');
  const header = columns.map(clean).join('\t');
  const body = rows.map((row) => columns.map((_, idx) => clean(row[idx] ?? '')).join('\t'));
  return [header, ...body].join('\n');
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function sanitizeSvgToDataUrl(rawSvg: string | undefined): string | null {
  if (!rawSvg) return null;
  const match = /<svg\b[^>]*>[\s\S]*<\/svg>/i.exec(rawSvg);
  if (!match) return null;
  let svg = match[0]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>|<foreignObject\b[^>]*\/>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const open = /<svg\b([^>]*)>/i.exec(svg);
  if (open && !/\bxmlns\s*=/i.test(open[1] ?? '')) {
    svg = svg.replace(/<svg\b([^>]*)>/i, '<svg xmlns="http://www.w3.org/2000/svg"$1>');
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const MAX_RENDERED_TABLE_ROWS = 200;

export const TableCanvasNode = React.memo(function TableCanvasNode({
  node,
  selected,
  onPatch,
  onDuplicate,
  onRemove,
}: {
  node: CanvasBasicNode;
  selected: boolean;
  onPatch: (id: string, patch: Partial<CanvasBasicNode>) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const tableData = node.tableData ?? { columns: [], rows: [] };
  const sheets = tableData.sheets && tableData.sheets.length > 0 ? tableData.sheets : undefined;
  const clampedActiveIdx = sheets
    ? Math.max(0, Math.min(sheets.length - 1, tableData.activeSheetIndex ?? 0))
    : 0;
  const activeSheet = sheets ? sheets[clampedActiveIdx] : undefined;
  const activeColumns = activeSheet?.columns ?? tableData.columns ?? [];
  const activeRows = activeSheet?.rows ?? tableData.rows ?? [];
  const activeTotalRows = activeSheet?.totalRows ?? tableData.totalRows;
  const activeTruncated = Boolean(activeSheet?.truncated ?? tableData.truncated);

  const [query, setQuery] = React.useState('');
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterInputRef = React.useRef<HTMLInputElement | null>(null);
  const [sort, setSort] = React.useState<{ col: number; dir: 'asc' | 'desc' } | null>(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (filterOpen) {
      filterInputRef.current?.focus();
    }
  }, [filterOpen]);

  const originalFileUrl = React.useMemo(() => {
    if (!node.projectFilePath) return undefined;
    if (!isBinarySpreadsheetFile(node.sourceMime || '', node.projectFilePath)) return undefined;
    try {
      return projectFileUrl(node.projectFilePath);
    } catch {
      return undefined;
    }
  }, [node.projectFilePath, node.sourceMime]);

  const originalDownloadName = React.useMemo(() => {
    if (!node.projectFilePath) return 'spreadsheet.xlsx';
    return node.projectFilePath.split('/').pop() || 'spreadsheet.xlsx';
  }, [node.projectFilePath]);

  const filteredRows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? activeRows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : activeRows;
    if (!sort) return base;
    const { col, dir } = sort;
    return [...base].sort((a, b) => {
      const av = (a[col] ?? '').trim();
      const bv = (b[col] ?? '').trim();
      const an = Number(av.replace(/,/g, ''));
      const bn = Number(bv.replace(/,/g, ''));
      let cmp = 0;
      if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
        cmp = an - bn;
      } else {
        cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
      }
      return dir === 'asc' ? cmp : -cmp;
    });
  }, [activeRows, query, sort]);

  const handleSort = (colIdx: number) => {
    setSort((current) => {
      if (!current || current.col !== colIdx) return { col: colIdx, dir: 'asc' };
      if (current.dir === 'asc') return { col: colIdx, dir: 'desc' };
      return null;
    });
  };

  const handleSwitchSheet = (idx: number) => {
    if (!sheets || idx === clampedActiveIdx || !sheets[idx]) return;
    const nextSheet = sheets[idx]!;
    setSort(null);
    onPatch(node.id, {
      tableData: {
        ...tableData,
        activeSheetIndex: idx,
        columns: nextSheet.columns,
        rows: nextSheet.rows,
        ...(nextSheet.truncated
          ? { totalRows: nextSheet.totalRows, truncated: true }
          : { totalRows: undefined, truncated: undefined }),
      },
    });
  };

  const handleCopyTsv = () => {
    const tsv = buildTsvText(activeColumns, filteredRows);
    void navigator.clipboard?.writeText(tsv).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleExportCsv = () => {
    const csv = `\uFEFF${buildCsvText(activeColumns, filteredRows)}`;
    const safeBase = (node.title || 'table').replace(/[\\/:*?"<>|]+/g, '') || 'table';
    const sheetSuffix = sheets && sheets.length > 1 && activeSheet?.name
      ? `-${activeSheet.name.replace(/[\\/:*?"<>|]+/g, '')}`
      : '';
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${safeBase}${sheetSuffix}.csv`);
  };

  const openDetail = React.useCallback(() => {
    if (node.projectFilePath) {
      void openArtifact({
        kind: 'project-file',
        path: node.projectFilePath,
        ...(node.sourceMime ? { mimeType: node.sourceMime } : {}),
      });
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('loom:open-table-detail', {
          detail: {
            nodeId: node.id,
            title: node.title || '数据表',
            tableData,
          },
        }),
      );
    }
  }, [node.id, node.projectFilePath, node.sourceMime, node.title, tableData]);

  const displayedTotalCount = activeTotalRows ?? activeRows.length;
  const rowCountLabel =
    query.trim() || activeTruncated
      ? `${filteredRows.length} / ${displayedTotalCount} 行`
      : `${filteredRows.length} 行`;
  const hasClippedDisplay = filteredRows.length > MAX_RENDERED_TABLE_ROWS || activeTruncated;
  const showFilterBar = filterOpen || query.length > 0;
  const showBottomBar = Boolean((sheets && sheets.length > 1) || hasClippedDisplay);
  const metaBadgeLabel =
    sheets && sheets.length > 1
      ? `${sheets.length} 表 · ${rowCountLabel}`
      : `${rowCountLabel} · ${activeColumns.length} 列`;

  return (
    <article
      data-canvas-node-surface
      data-testid="canvas-table-node"
      className={`basic-table-artifact-node${selected ? ' is-selected' : ''}`}
      tabIndex={0}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={320}
        minHeight={200}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) => onPatch(node.id, { width: params.width, height: params.height })}
      />

      <div className="basic-canvas-label node-drag-surface">
        <span className="basic-node-kind-icon" aria-hidden="true">
          <Table2 size={14} strokeWidth={1.85} />
        </span>
        <span className="basic-node-label-text">{node.title || '数据表'}</span>
        <span className="basic-text-char-count">{metaBadgeLabel}</span>
      </div>

      {selected ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label="表格操作"
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="basic-output-open"
            title="进入表格详情模式"
            onClick={(e) => {
              e.stopPropagation();
              openDetail();
            }}
          >
            <Maximize2 size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>预览</span>
          </button>
          <button
            type="button"
            className={`basic-output-open${showFilterBar ? ' is-active' : ''}`}
            title="筛选表格"
            onClick={(e) => {
              e.stopPropagation();
              if (showFilterBar) {
                setQuery('');
                setFilterOpen(false);
              } else {
                setFilterOpen(true);
              }
            }}
          >
            <Search size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>筛选</span>
          </button>
          <button
            type="button"
            className="basic-output-open"
            title="复制表格 (TSV)"
            onClick={(e) => {
              e.stopPropagation();
              handleCopyTsv();
            }}
          >
            {copied ? <Check size={14} strokeWidth={1.85} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.85} aria-hidden="true" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
          <button
            type="button"
            className="basic-output-open"
            title="导出 CSV"
            onClick={(e) => {
              e.stopPropagation();
              handleExportCsv();
            }}
          >
            <Download size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>CSV</span>
          </button>
          {originalFileUrl ? (
            <a
              href={originalFileUrl}
              download={originalDownloadName}
              title={`下载原文件 (${originalDownloadName})`}
              onClick={(e) => e.stopPropagation()}
              className="basic-output-open"
            >
              <Download size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>原文件</span>
            </a>
          ) : null}
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={node} />
          <CanvasSaveAssetButton nodeId={node.id} />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            onDuplicate={() => onDuplicate(node.id)}
            onRemove={() => onRemove(node.id)}
          />
        </div>
      ) : null}

      <div
        className="basic-table-surface flex h-full w-full flex-col overflow-hidden"
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a, input, [data-table-no-detail]')) return;
          e.stopPropagation();
          openDetail();
        }}
      >
        {showFilterBar ? (
          <div
            data-table-no-detail
            className="nodrag nopan flex items-center gap-2 border-b border-black/[0.06] bg-black/[0.02] px-3 py-1.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Search size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={filterInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选表格内容…"
              className="h-6 min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
            <button
              type="button"
              aria-label="关闭筛选"
              onClick={(e) => {
                e.stopPropagation();
                setQuery('');
                setFilterOpen(false);
              }}
              className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
            >
              <X size={12} />
            </button>
          </div>
        ) : null}

        <div
          className={`canvas-table-scroll min-h-0 flex-1 overflow-auto ${selected ? 'nodrag nowheel' : 'node-drag-surface'}`}
          onWheel={(e) => {
            if (selected) e.stopPropagation();
          }}
          onPointerDown={(e) => {
            if (selected) e.stopPropagation();
          }}
        >
          {activeColumns.length === 0 ? (
            <div className="grid h-full place-items-center p-6 text-[12.5px] text-muted-foreground">
              暂无表格数据
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[12px]">
              <thead className="sticky top-0 z-1 bg-[#f8f9fb] dark:bg-[#202227]">
                <tr>
                  {activeColumns.map((col, idx) => (
                    <th
                      key={`${col}-${idx}`}
                      className="border-b border-r border-black/[0.06] px-3 py-2 font-semibold text-foreground last:border-r-0 dark:border-white/[0.08]"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSort(idx);
                        }}
                        className="nodrag inline-flex w-full items-center justify-between gap-1.5 text-left hover:text-primary"
                      >
                        <span className="truncate">{col}</span>
                        <ArrowUpDown size={11} className="shrink-0 opacity-50" />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRows.slice(0, MAX_RENDERED_TABLE_ROWS).map((row, rowIdx) => (
                  <tr
                    key={rowIdx}
                    className="border-b border-black/[0.05] last:border-b-0 hover:bg-black/[0.025] dark:border-white/[0.06] dark:hover:bg-white/[0.03]"
                  >
                    {activeColumns.map((_, colIdx) => (
                      <td
                        key={colIdx}
                        className="max-w-[240px] truncate border-r border-black/[0.05] px-3 py-1.5 tabular-nums text-foreground/85 last:border-r-0 dark:border-white/[0.06]"
                        title={row[colIdx] ?? ''}
                      >
                        {row[colIdx] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {showBottomBar ? (
          <div
            data-table-no-detail
            className="nodrag nopan flex items-center justify-between gap-2 border-t border-black/[0.06] bg-[#fafbfc] px-2.5 py-1.5 dark:border-white/[0.08] dark:bg-[#16171b]"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {sheets && sheets.length > 1 ? (
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                {sheets.map((sheet, idx) => {
                  const active = idx === clampedActiveIdx;
                  return (
                    <button
                      key={`${sheet.name}-${idx}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSwitchSheet(idx);
                      }}
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                        active
                          ? 'bg-[#141518] font-medium text-white dark:bg-[#f5f5f7] dark:text-[#141518]'
                          : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      {sheet.name}
                    </button>
                  );
                })}
              </div>
            ) : <span />}
            {hasClippedDisplay ? (
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                展示前 {Math.min(MAX_RENDERED_TABLE_ROWS, filteredRows.length)} / {displayedTotalCount} 行
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <Handle type="target" position={Position.Left} className="basic-node-handle basic-node-handle-target" />
      <Handle type="source" position={Position.Right} className="basic-node-handle basic-node-handle-source" />
    </article>
  );
});

export const ChartCanvasNode = React.memo(function ChartCanvasNode({
  node,
  selected,
  onPatch,
  onDuplicate,
  onRemove,
}: {
  node: CanvasBasicNode;
  selected: boolean;
  onPatch: (id: string, patch: Partial<CanvasBasicNode>) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const chartData = node.chartData;
  const rawSvg = chartData?.svgMarkup ?? chartData?.svg;
  const svgUrl = React.useMemo(() => sanitizeSvgToDataUrl(rawSvg), [rawSvg]);
  const [exporting, setExporting] = React.useState(false);

  const handleExportSvg = () => {
    if (!rawSvg) return;
    const safeName = (node.title || chartData?.name || 'chart').replace(/[\\/:*?"<>|]+/g, '') || 'chart';
    downloadBlob(
      new Blob([rawSvg], { type: 'image/svg+xml;charset=utf-8' }),
      `${safeName}.svg`,
    );
  };

  const handleExportPng = async () => {
    if (!svgUrl || exporting) return;
    setExporting(true);
    try {
      const img = new Image();
      const loaded = await new Promise<boolean>((resolve) => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = svgUrl;
      });
      if (!loaded) return;
      const w = Math.max(400, img.naturalWidth || 640) * 2;
      const h = Math.max(240, img.naturalHeight || 400) * 2;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return;
      const safeName = (node.title || chartData?.name || 'chart').replace(/[\\/:*?"<>|]+/g, '') || 'chart';
      downloadBlob(blob, `${safeName}.png`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <article
      data-canvas-node-surface
      data-testid="canvas-chart-node"
      className={`basic-canvas-node basic-canvas-node-chart flex h-full w-full flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm${selected ? ' is-selected ring-2 ring-foreground/20' : ''}`}
      tabIndex={0}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={280}
        minHeight={200}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) => onPatch(node.id, { width: params.width, height: params.height })}
      />
      <div className="basic-canvas-label node-drag-surface flex items-center gap-2 border-b border-border/60 bg-muted/40 px-3 py-2">
        <BarChart3 size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
          {node.title || chartData?.name || '图表'}
        </span>
        <div className="nodrag nopan flex shrink-0 items-center gap-1">
          {rawSvg ? (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleExportSvg();
                }}
                className="inline-flex h-6 items-center rounded-md border border-border/70 px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                SVG
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleExportPng();
                }}
                className="inline-flex h-6 items-center rounded-md border border-border/70 px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                PNG
              </button>
            </>
          ) : null}
          <CanvasSaveAssetButton nodeId={node.id} />
          <CanvasCardMoreMenu
            onDuplicate={() => onDuplicate(node.id)}
            onRemove={() => onRemove(node.id)}
          />
        </div>
      </div>

      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-white p-3">
        {svgUrl ? (
          <img
            src={svgUrl}
            alt={node.title || chartData?.name || '图表'}
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
        ) : (
          <div className="text-center text-[12px] text-muted-foreground">
            {chartData?.data ? `图表数据（${chartData.data.length} 条）` : '暂无图表预览'}
          </div>
        )}
      </div>

      <Handle type="target" position={Position.Left} className="basic-node-handle basic-node-handle-target" />
      <Handle type="source" position={Position.Right} className="basic-node-handle basic-node-handle-source" />
    </article>
  );
});

export const AudioCanvasNode = React.memo(function AudioCanvasNode({
  node,
  selected,
  onDuplicate,
  onRemove,
}: {
  node: CanvasBasicNode;
  selected: boolean;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const src = React.useMemo(() => {
    if (!node.projectFilePath) return undefined;
    try {
      return projectFileUrl(node.projectFilePath);
    } catch {
      return undefined;
    }
  }, [node.projectFilePath]);
  const extLabel =
    node.projectFilePath?.split('.').pop()?.toUpperCase() ||
    node.sourceMime?.split('/').pop()?.toUpperCase() ||
    'AUDIO';

  return (
    <article
      data-canvas-node-surface
      data-testid="canvas-audio-node"
      className={`basic-canvas-node basic-canvas-node-audio flex h-full w-full flex-col justify-between overflow-hidden rounded-2xl border border-border/80 bg-card px-3.5 py-3 shadow-sm${selected ? ' is-selected ring-2 ring-foreground/20' : ''}`}
      tabIndex={0}
    >
      <div className="basic-canvas-label node-drag-surface flex items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-muted text-foreground">
          <Music2 size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-foreground">
            {node.title || '音频素材'}
          </div>
          <div className="text-[11px] text-muted-foreground">{extLabel}</div>
        </div>
        <div className="nodrag nopan flex shrink-0 items-center gap-1">
          {src ? (
            <a
              href={src}
              download={node.title || 'audio'}
              aria-label="下载音频"
              onClick={(e) => e.stopPropagation()}
              className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Download size={14} />
            </a>
          ) : null}
          <CanvasSaveAssetButton nodeId={node.id} />
          <CanvasCardMoreMenu
            onDuplicate={() => onDuplicate(node.id)}
            onRemove={() => onRemove(node.id)}
          />
        </div>
      </div>

      {src ? (
        // biome-ignore lint/a11y/useMediaCaption: Canvas audio clip player does not have subtitle tracks.
        <audio
          src={src}
          controls
          preload="metadata"
          className="nodrag nopan mt-2 h-9 w-full"
          onPointerDown={(e) => e.stopPropagation()}
        />
      ) : (
        <div className="mt-2 text-[12px] text-muted-foreground">音频文件未就绪</div>
      )}

      <Handle type="target" position={Position.Left} className="basic-node-handle basic-node-handle-target" />
      <Handle type="source" position={Position.Right} className="basic-node-handle basic-node-handle-source" />
    </article>
  );
});
