import type { JSONContent } from "@tiptap/core";

export type LoomDatabaseColumnType = "text" | "select" | "number" | "checkbox";

export interface LoomDatabaseSelectOption {
  id: string;
  value: string;
  color: string;
}

export interface LoomDatabaseColumn {
  id: string;
  name: string;
  type: LoomDatabaseColumnType;
  width?: number;
  hide?: boolean;
  options?: LoomDatabaseSelectOption[];
}

export interface LoomDatabaseRow {
  id: string;
  cells: Record<string, string | boolean>;
}

export interface LoomDatabaseAttrs {
  title: string;
  viewMode: "table" | "kanban";
  columns: LoomDatabaseColumn[];
  rows: LoomDatabaseRow[];
  groupByColId?: string;
}

export type LoomCalloutVariant = "note" | "tip" | "warning" | "important";

export interface LoomDatabaseMetaV1 {
  v: 1;
  title?: string;
  columns: Array<{
    name: string;
    type: string;
    width?: number;
    hide?: boolean;
    data?: Record<string, unknown>;
  }>;
  views?: Array<{
    name?: string;
    mode: string;
    columns?: Array<{ colIdx: number; width?: number; hide?: boolean }>;
    filter?: Record<string, unknown>;
    groupBy?: Record<string, unknown> & { colIdx?: number };
    sort?: Record<string, unknown>;
    groupProperties?: Array<Record<string, unknown>>;
    header?: { titleColumnIdx?: number; iconColumn?: string };
  }>;
}

export interface ParsedDocumentState {
  title: string;
  doc: JSONContent;
}

export interface MarkdownToTiptapOptions {
  /** Extract leading `# Title` from the markdown into `title` (full-page document mode). */
  extractTitle?: boolean;
  /** Fallback file name when no leading `# Title` exists. */
  fallbackTitle?: string;
  locale?: string | null;
}

export interface TiptapToMarkdownOptions {
  /** Prepend `# <title>\n\n` at the top when non-empty (full-page document mode). */
  title?: string | null;
}
