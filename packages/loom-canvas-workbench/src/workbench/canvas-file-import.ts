export {
  classifyImportableCanvasFile as classifyImportableFile,
  extractMarkdownFromBytes,
  isBinarySpreadsheetFile,
  isSpreadsheetFile,
  isWordDocumentFile,
  parseDelimitedTableData,
  parseSpreadsheetBytes,
  type CanvasTableData,
  type CanvasTableSheet,
  type ImportableCanvasModality,
} from '@designpod/canvas-contracts';

export function clipboardImageFiles(clipboard: DataTransfer): File[] {
  const files = Array.from(clipboard.files ?? []).filter(file => file.type.startsWith('image/'));
  if (files.length) return files;
  return Array.from(clipboard.items ?? []).flatMap(item => {
    const file = item.kind === 'file' && item.type.startsWith('image/') && item.getAsFile();
    return file ? [file] : [];
  });
}

export function pasteImageReferences(
  event: React.ClipboardEvent,
  upload: (files: File[]) => Promise<unknown>,
) {
  const files = clipboardImageFiles(event.clipboardData);
  if (!files.length) return;
  event.preventDefault();
  // The upload owner displays errors in the card.
  void upload(files).catch(() => {});
}
