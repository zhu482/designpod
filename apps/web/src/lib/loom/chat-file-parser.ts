import {
  classifyImportableCanvasFile,
  extractMarkdownFromBytes,
  isBinarySpreadsheetFile,
  isSpreadsheetFile,
  isWordDocumentFile,
  parseDelimitedTableData,
  parseSpreadsheetBytes,
  type CanvasTableData,
  type CanvasTableSheet,
} from "@designpod/canvas-contracts";

export type SyncableModality = "image" | "video" | "page" | "text" | "table" | "chart" | "audio";

export {
  extractMarkdownFromBytes,
  isBinarySpreadsheetFile,
  isSpreadsheetFile,
  isWordDocumentFile,
  parseDelimitedTableData,
  parseSpreadsheetBytes,
  type CanvasTableData,
  type CanvasTableSheet,
};

export function classifyImportableFile(
  mimeType: string,
  fileName = "",
): SyncableModality | null {
  const kind = classifyImportableCanvasFile(mimeType, fileName);
  if (kind === "pdf") return "text";
  if (kind === "figma") return null;
  return kind;
}
