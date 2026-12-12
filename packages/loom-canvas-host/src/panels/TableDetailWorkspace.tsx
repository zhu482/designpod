import { Button } from "@designpod/canvas-components";
import {
  type CanvasTableData,
  type CanvasTableSheet,
  humanizeErrorMessage,
  isBinarySpreadsheetFile,
  parseSpreadsheetBytes,
} from "@designpod/canvas-contracts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Download,
  RefreshCw,
  Search,
  Send,
  Table2,
  X,
} from "lucide-react";
import React from "react";
import { buildLoomFileUrl } from "../ipc-transport";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { type LoomWorkspaceFileSyncPort, publishLoomLiveFocusWith } from "../workspace/live-focus-sync";
import type { LoomPanelToastAdapter } from "./shared";

export interface LoomTableDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  filePath: string;
  fileName: string;
  mimeType?: string | undefined;
  initialContent?: string | undefined;
  initialTableData?: CanvasTableData | undefined;
  locale?: string | undefined;
  fileSyncPort?: LoomWorkspaceFileSyncPort | undefined;
  onStageText?: ((text: string) => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

const INITIAL_VISIBLE_ROWS = 400;
const LOAD_MORE_STEP = 400;

function escapeCsvCell(value: string): string {
  const needsQuote = /[",\r\n]/.test(value);
  return needsQuote ? `"${value.replace(/"/g, '""')}"` : value;
}

function buildCsvText(columns: readonly string[], rows: readonly (readonly string[])[]): string {
  const header = columns.map(escapeCsvCell).join(",");
  const body = rows.map((row) => columns.map((_, idx) => escapeCsvCell(row[idx] ?? "")).join(","));
  return [header, ...body].join("\n");
}

function buildTsvText(columns: readonly string[], rows: readonly (readonly string[])[]): string {
  const clean = (cell: string) => cell.replace(/[\t\r\n]+/g, " ");
  const header = columns.map(clean).join("\t");
  const body = rows.map((row) => columns.map((_, idx) => clean(row[idx] ?? "")).join("\t"));
  return [header, ...body].join("\n");
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function toColumnLetter(index: number): string {
  let n = index;
  let label = "";
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

function buildInlineMarkdownPreview(
  title: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  sheetName?: string,
  locale?: string | null,
): string {
  const zh = isZhLocale(locale);
  const safeCols = columns.map((c) => c.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim() || " ");
  const header = `| ${safeCols.join(" | ")} |`;
  const sep = `| ${safeCols.map(() => "---").join(" | ")} |`;
  const maxRows = 30;
  const body = rows.slice(0, maxRows).map((row) => {
    const cells = safeCols.map((_, idx) =>
      String(row[idx] ?? "")
        .replace(/\|/g, "\\|")
        .replace(/\r?\n/g, " ")
        .trim(),
    );
    return `| ${cells.join(" | ")} |`;
  });
  const heading = zh
    ? sheetName
      ? `表格「${title} · ${sheetName}」`
      : `表格「${title}」`
    : sheetName
      ? `Table "${title} · ${sheetName}"`
      : `Table "${title}"`;
  const tail =
    rows.length > maxRows
      ? zh
        ? `\n（仅展示前 ${maxRows} 行，共 ${rows.length} 行）`
        : `\n(Showing first ${maxRows} of ${rows.length} rows)`
      : "";
  return `${heading}\n${header}\n${sep}\n${body.join("\n")}${tail}`;
}

export function LoomTableDetailWorkspace(props: LoomTableDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const isInlineTable = props.filePath.startsWith("table://");
  const isBinaryFile = !isInlineTable && isBinarySpreadsheetFile(props.mimeType ?? "", props.filePath);

  const [tableData, setTableData] = React.useState<CanvasTableData | null>(
    props.initialTableData ?? null,
  );
  const [loadState, setLoadState] = React.useState<"loading" | "ready" | "error">(
    props.initialTableData ? "ready" : "loading",
  );
  const [errorMsg, setErrorMsg] = React.useState<string>("");
  const [reloadNonce, setReloadNonce] = React.useState(0);

  const [activeSheetIdx, setActiveSheetIdx] = React.useState<number>(
    props.initialTableData?.activeSheetIndex ?? 0,
  );
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<{ col: number; dir: "asc" | "desc" } | null>(null);
  const [visibleLimit, setVisibleLimit] = React.useState(INITIAL_VISIBLE_ROWS);
  const [selectedCell, setSelectedCell] = React.useState<{
    rowIdx: number;
    colIdx: number;
    value: string;
    colLabel: string;
  } | null>(null);
  const [copiedTable, setCopiedTable] = React.useState(false);
  const [copiedCell, setCopiedCell] = React.useState(false);

  // Sync live focus for file-backed spreadsheets so chat context knows which file is open
  React.useEffect(() => {
    if (!props.fileSyncPort || isInlineTable) return;
    publishLoomLiveFocusWith(props.fileSyncPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: true,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "document",
    });
  }, [isInlineTable, props.agentId, props.filePath, props.fileSyncPort, props.serverId]);

  // Reset UI state when opening a different table/file
  React.useEffect(() => {
    setQuery("");
    setSort(null);
    setSelectedCell(null);
    setVisibleLimit(INITIAL_VISIBLE_ROWS);
  }, [props.agentId, props.filePath]);

  // Load spreadsheet bytes (prefer inline tableData or initialContent for delimited files)
  React.useEffect(() => {
    if (props.initialTableData) {
      setTableData(props.initialTableData);
      setActiveSheetIdx(props.initialTableData.activeSheetIndex ?? 0);
      setLoadState("ready");
      setErrorMsg("");
      return undefined;
    }

    if (isInlineTable) {
      setTableData({ columns: [], rows: [] });
      setActiveSheetIdx(0);
      setLoadState("ready");
      setErrorMsg("");
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;

    const load = async () => {
      setLoadState("loading");
      setErrorMsg("");
      try {
        let parsed: CanvasTableData | null = null;
        if (!isBinaryFile && props.initialContent && props.initialContent.trim().length > 0) {
          const bytes = new TextEncoder().encode(props.initialContent);
          parsed = await parseSpreadsheetBytes(bytes, props.fileName, props.mimeType);
        } else {
          const url = buildLoomFileUrl(props.agentId, props.filePath, props.serverId);
          const res = await fetch(url, { credentials: "include", signal: controller.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = await res.arrayBuffer();
          parsed = await parseSpreadsheetBytes(
            new Uint8Array(buf),
            props.fileName,
            props.mimeType,
          );
        }
        if (cancelled) return;
        const resolved = parsed ?? { columns: [], rows: [] };
        setTableData(resolved);
        setActiveSheetIdx(resolved.activeSheetIndex ?? 0);
        setLoadState("ready");
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setErrorMsg(err instanceof Error ? err.message : isEn ? "Failed to parse table" : "表格解析失败");
        setLoadState("error");
      }
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    isBinaryFile,
    isEn,
    isInlineTable,
    props.agentId,
    props.fileName,
    props.filePath,
    props.initialContent,
    props.initialTableData,
    props.mimeType,
    props.serverId,
    reloadNonce,
  ]);

  const sheets: readonly CanvasTableSheet[] | undefined =
    tableData?.sheets && tableData.sheets.length > 0 ? tableData.sheets : undefined;
  const clampedSheetIdx = sheets
    ? Math.max(0, Math.min(sheets.length - 1, activeSheetIdx))
    : 0;
  const activeSheet = sheets ? sheets[clampedSheetIdx] : undefined;
  const activeColumns = React.useMemo(
    () => activeSheet?.columns ?? tableData?.columns ?? [],
    [activeSheet?.columns, tableData?.columns],
  );
  const activeRows = React.useMemo(
    () => activeSheet?.rows ?? tableData?.rows ?? [],
    [activeSheet?.rows, tableData?.rows],
  );
  const activeTotalRows = activeSheet?.totalRows ?? tableData?.totalRows;
  const activeTruncated = Boolean(activeSheet?.truncated ?? tableData?.truncated);

  React.useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_ROWS);
  }, [clampedSheetIdx, query]);

  const filteredRows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? activeRows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : activeRows;
    if (!sort) return base;
    const { col, dir } = sort;
    return [...base].sort((a, b) => {
      const av = (a[col] ?? "").trim();
      const bv = (b[col] ?? "").trim();
      const an = Number(av.replace(/,/g, ""));
      const bn = Number(bv.replace(/,/g, ""));
      let cmp = 0;
      if (av !== "" && bv !== "" && Number.isFinite(an) && Number.isFinite(bn)) {
        cmp = an - bn;
      } else {
        cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
      }
      return dir === "asc" ? cmp : -cmp;
    });
  }, [activeRows, query, sort]);

  const displayedTotalCount = activeTotalRows ?? activeRows.length;
  const rowCountLabel =
    query.trim() || activeTruncated
      ? isEn
        ? `${filteredRows.length} / ${displayedTotalCount} rows`
        : `${filteredRows.length} / ${displayedTotalCount} 行`
      : isEn
        ? `${filteredRows.length} rows`
        : `${filteredRows.length} 行`;
  const statsLabel =
    sheets && sheets.length > 1
      ? isEn
        ? `${sheets.length} sheets · ${rowCountLabel} · ${activeColumns.length} cols`
        : `${sheets.length} 表 · ${rowCountLabel} · ${activeColumns.length} 列`
      : isEn
        ? `${rowCountLabel} · ${activeColumns.length} cols`
        : `${rowCountLabel} · ${activeColumns.length} 列`;

  const visibleRows = React.useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit],
  );
  const hasMoreRows = filteredRows.length > visibleLimit;

  const originalFileUrl = React.useMemo(() => {
    if (!isBinaryFile) return undefined;
    try {
      return buildLoomFileUrl(props.agentId, props.filePath, props.serverId);
    } catch {
      return undefined;
    }
  }, [isBinaryFile, props.agentId, props.filePath, props.serverId]);

  const handleSort = (colIdx: number) => {
    setSelectedCell(null);
    setSort((current) => {
      if (!current || current.col !== colIdx) return { col: colIdx, dir: "asc" };
      if (current.dir === "asc") return { col: colIdx, dir: "desc" };
      return null;
    });
  };

  const handleSwitchSheet = (idx: number) => {
    if (!sheets || idx === clampedSheetIdx || !sheets[idx]) return;
    setActiveSheetIdx(idx);
    setSort(null);
    setSelectedCell(null);
  };

  const handleCopyTsv = () => {
    const tsv = buildTsvText(activeColumns, filteredRows);
    void navigator.clipboard?.writeText(tsv).then(() => {
      setCopiedTable(true);
      props.toast?.success?.(isEn ? "Copied table (TSV)" : "已复制当前表格内容");
      window.setTimeout(() => setCopiedTable(false), 1800);
    });
  };

  const handleExportCsv = () => {
    const csv = `\uFEFF${buildCsvText(activeColumns, filteredRows)}`;
    const safeBase =
      (props.fileName || "table").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "") ||
      "table";
    const sheetSuffix =
      sheets && sheets.length > 1 && activeSheet?.name
        ? `-${activeSheet.name.replace(/[\\/:*?"<>|]+/g, "")}`
        : "";
    downloadBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `${safeBase}${sheetSuffix}.csv`,
    );
  };

  const handleCopySelectedCell = () => {
    if (!selectedCell) return;
    void navigator.clipboard?.writeText(selectedCell.value).then(() => {
      setCopiedCell(true);
      window.setTimeout(() => setCopiedCell(false), 1500);
    });
  };

  const handleSendToAi = () => {
    const label = pickLocaleText(props.locale, `表格 · ${props.fileName}`, `Table · ${props.fileName}`);
    const hiddenContext = isInlineTable
      ? buildInlineMarkdownPreview(props.fileName, activeColumns, activeRows, activeSheet?.name, props.locale)
      : isEn
        ? `[Table: ${props.fileName}] (${props.filePath})${activeSheet?.name ? ` [Sheet: ${activeSheet.name}]` : ""}`
        : `[表格：${props.fileName}] (${props.filePath})${activeSheet?.name ? ` [工作表：${activeSheet.name}]` : ""}`;
    window.dispatchEvent(
      new CustomEvent("loom:stage-composer-context", {
        detail: {
          id: `table:${props.filePath}`,
          kind: "canvas",
          label,
          hiddenContext,
          openChat: true,
        },
      }),
    );
    props.toast?.success?.(isEn ? "Table attached to chat" : "已将表格引用加入对话框");
  };

  return (
    <>
      <header className="loom-detail-header">
        <div className="loom-detail-header-left">
          <span className="loom-detail-kind-icon" aria-hidden="true">
            <Table2 size={15} />
          </span>
          <h2 className="loom-detail-title" title={props.filePath}>
            {props.fileName}
          </h2>
          {loadState === "ready" ? (
            <span className="loom-detail-stats-pill tabular-nums">{statsLabel}</span>
          ) : null}
        </div>

        <div className="loom-detail-header-actions">
          <div className="mr-1 flex h-7 w-44 items-center gap-1.5 rounded-full border border-border/70 bg-background/80 px-2.5 text-muted-foreground transition-colors focus-within:border-foreground/30 focus-within:text-foreground">
            <Search size={12.5} className="shrink-0 opacity-75" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isEn ? "Filter rows…" : "搜索表格内容…"}
              className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/70 outline-none"
            />
            {query ? (
              <button
                type="button"
                title={isEn ? "Clear filter" : "清空搜索"}
                onClick={() => setQuery("")}
                className="grid size-4 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={11} />
              </button>
            ) : null}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="loom-web-pill-btn h-7 gap-1 rounded-full px-2.5 text-[12px]"
            title={isEn ? "Copy as TSV" : "复制表格 (TSV)"}
            disabled={loadState !== "ready" || activeColumns.length === 0}
            onClick={handleCopyTsv}
          >
            {copiedTable ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            <span>{copiedTable ? (isEn ? "Copied" : "已复制") : isEn ? "Copy" : "复制"}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="loom-web-pill-btn h-7 gap-1 rounded-full px-2.5 text-[12px]"
            title={isEn ? "Export CSV" : "导出 CSV"}
            disabled={loadState !== "ready" || activeColumns.length === 0}
            onClick={handleExportCsv}
          >
            <Download size={13} aria-hidden="true" />
            <span>CSV</span>
          </Button>

          {originalFileUrl ? (
            <a
              href={originalFileUrl}
              download={props.fileName}
              title={isEn ? "Download original file" : `下载原文件 (${props.fileName})`}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Download size={13} aria-hidden="true" />
              <span>{isEn ? "Original" : "原文件"}</span>
            </a>
          ) : null}

          <Button
            type="button"
            variant="secondary"
            size="xs"
            className="loom-detail-ai-btn"
            onClick={handleSendToAi}
          >
            <Send size={13} aria-hidden="true" />
            <span>{isEn ? "Send to AI" : "发给 AI"}</span>
          </Button>
        </div>
      </header>

      <div className="loom-detail-body flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        {selectedCell ? (
          <div className="flex shrink-0 items-center gap-2 border-b border-border/60 bg-muted/35 px-4 py-1.5 text-[12px]">
            <span className="shrink-0 rounded-md bg-foreground/[0.08] px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
              {toColumnLetter(selectedCell.colIdx)}
              {selectedCell.rowIdx + 1}
            </span>
            <span className="shrink-0 text-muted-foreground">{selectedCell.colLabel}</span>
            <span className="text-muted-foreground/50">·</span>
            <span className="min-w-0 flex-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words select-text font-mono text-[12px] text-foreground">
              {selectedCell.value || (isEn ? "(empty)" : "（空）")}
            </span>
            <button
              type="button"
              onClick={handleCopySelectedCell}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {copiedCell ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedCell ? (isEn ? "Copied" : "已复制") : isEn ? "Copy cell" : "复制单元格"}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedCell(null)}
              title={isEn ? "Dismiss" : "收起"}
              className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X size={12} />
            </button>
          </div>
        ) : null}

        {loadState === "loading" ? (
          <div className="grid flex-1 place-items-center text-[13px] text-muted-foreground">
            {isEn ? "Loading spreadsheet…" : "正在解析表格数据…"}
          </div>
        ) : loadState === "error" ? (
          <div className="grid flex-1 place-items-center p-6">
            <div
              role="alert"
              data-error-tier="L3"
              className="flex w-full max-w-md flex-col items-center rounded-2xl border border-border/70 bg-muted/40 px-6 py-7 text-center dark:bg-[#22242a]/80"
            >
              <span
                aria-hidden="true"
                className="grid size-10 place-items-center rounded-full border border-border/70 bg-card text-muted-foreground shadow-xs"
              >
                <Table2 size={18} strokeWidth={1.75} />
              </span>
              <div className="mt-3 space-y-1">
                <div className="text-[14px] font-semibold text-foreground">
                  {isEn ? "Unable to load spreadsheet" : "表格加载失败"}
                </div>
                <p className="text-[12.5px] leading-5 text-muted-foreground">
                  {humanizeErrorMessage(errorMsg, isEn ? "Unable to load spreadsheet" : "表格解析失败，请重试")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{isEn ? "Try again" : "重试"}</span>
              </button>
            </div>
          </div>
        ) : activeColumns.length === 0 ? (
          <div className="grid flex-1 place-items-center p-6 text-[13px] text-muted-foreground">
            {isEn ? "No table data" : "暂无表格数据"}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-max border-collapse text-left text-[12.5px]">
              <thead>
                <tr>
                  <th className="sticky top-0 left-0 z-20 w-12 border-b border-r border-border/70 bg-[#f8f9fb] px-2.5 py-2 text-center font-mono text-[11px] font-medium text-muted-foreground dark:bg-[#1e2025]">
                    #
                  </th>
                  {activeColumns.map((col, idx) => {
                    const isSorted = sort?.col === idx;
                    return (
                      <th
                        key={`${col}-${idx}`}
                        className="sticky top-0 z-10 max-w-[320px] border-b border-r border-border/70 bg-[#f8f9fb] px-3 py-2 font-semibold text-foreground last:border-r-0 dark:bg-[#1e2025]"
                      >
                        <button
                          type="button"
                          onClick={() => handleSort(idx)}
                          className="inline-flex w-full items-center justify-between gap-2 text-left hover:text-foreground/80"
                        >
                          <span className="truncate">{col || toColumnLetter(idx)}</span>
                          {isSorted && sort.dir === "asc" ? (
                            <ArrowUp size={12} className="shrink-0 text-foreground" />
                          ) : isSorted && sort.dir === "desc" ? (
                            <ArrowDown size={12} className="shrink-0 text-foreground" />
                          ) : (
                            <ArrowUpDown size={11.5} className="shrink-0 opacity-40" />
                          )}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={activeColumns.length + 1}
                      className="px-4 py-12 text-center text-[12.5px] text-muted-foreground"
                    >
                      {query.trim()
                        ? isEn
                          ? "No matching rows"
                          : "没有匹配搜索条件的行"
                        : isEn
                          ? "Empty sheet"
                          : "当前工作表暂无数据行"}
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, rowIdx) => (
                    <tr
                      key={rowIdx}
                      className="group border-b border-border/50 last:border-b-0 hover:bg-muted/35"
                    >
                      <td className="sticky left-0 z-10 w-12 select-none border-r border-border/60 bg-background px-2.5 py-1.5 text-center font-mono text-[11px] tabular-nums text-muted-foreground group-hover:bg-[#f6f7f9] dark:group-hover:bg-[#22242a]">
                        {rowIdx + 1}
                      </td>
                      {activeColumns.map((colLabel, colIdx) => {
                        const cellVal = row[colIdx] ?? "";
                        const isCellSelected =
                          selectedCell?.rowIdx === rowIdx && selectedCell?.colIdx === colIdx;
                        return (
                          <td
                            key={colIdx}
                            onClick={() =>
                              setSelectedCell({
                                rowIdx,
                                colIdx,
                                value: cellVal,
                                colLabel: colLabel || toColumnLetter(colIdx),
                              })
                            }
                            title={cellVal}
                            className={`max-w-[320px] cursor-pointer truncate border-r border-border/50 px-3 py-1.5 tabular-nums text-foreground/90 last:border-r-0 ${
                              isCellSelected
                                ? "bg-foreground/[0.05] ring-1 ring-inset ring-[#141518] dark:ring-[#f5f5f7]"
                                : ""
                            }`}
                          >
                            {cellVal}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {hasMoreRows ? (
              <div className="flex items-center justify-center gap-2 border-t border-border/60 bg-muted/20 px-4 py-3 text-[12px] text-muted-foreground">
                <span>
                  {isEn
                    ? `Showing ${visibleRows.length} of ${filteredRows.length} rows`
                    : `已展示前 ${visibleRows.length} 行（共 ${filteredRows.length} 行）`}
                </span>
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + LOAD_MORE_STEP)}
                  className="rounded-full border border-border/80 bg-background px-3 py-1 text-[11.5px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {isEn ? `Load +${LOAD_MORE_STEP}` : `加载更多 (+${LOAD_MORE_STEP} 行)`}
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filteredRows.length)}
                  className="rounded-full border border-border/80 bg-background px-3 py-1 text-[11.5px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {isEn ? "Show all" : "显示全部"}
                </button>
              </div>
            ) : null}
          </div>
        )}

        {(sheets && sheets.length > 1) || activeTruncated ? (
          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border/70 bg-muted/25 px-4 py-2">
            {sheets && sheets.length > 1 ? (
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                {sheets.map((sheet, idx) => {
                  const active = idx === clampedSheetIdx;
                  return (
                    <button
                      key={`${sheet.name}-${idx}`}
                      type="button"
                      onClick={() => handleSwitchSheet(idx)}
                      className={`shrink-0 rounded-full px-3 py-1 text-[12px] transition-colors ${
                        active
                          ? "bg-[#141518] font-medium text-white dark:bg-[#f5f5f7] dark:text-[#141518]"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      {sheet.name}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span />
            )}
            <div className="flex shrink-0 items-center gap-2 text-[11.5px] tabular-nums text-muted-foreground">
              {activeTruncated && activeTotalRows ? (
                <span>
                  {isEn
                    ? `Preview limited to first ${activeRows.length} / ${activeTotalRows} rows`
                    : `工作表已截取前 ${activeRows.length} / ${activeTotalRows} 行`}
                </span>
              ) : null}
            </div>
          </footer>
        ) : null}
      </div>
    </>
  );
}
