export { createDocumentExtensions, type CreateDocumentExtensionsOptions } from "./extensions/createDocumentExtensions";
export {
  type AiDiffHunk,
  type AiDiffHunkKind,
  computeDocumentDiffHunks,
  computeInlineDiff,
  type InlineDiffSegment,
  tokenizeForInlineDiff,
} from "./ai-diff";
export {
  buildLoomDocUrl,
  decodeLinkedDocPageId,
  encodeLinkedDocPageId,
  extractAttachmentAssetPathsFromMarkdown,
  extractLinkedDocPathsFromMarkdown,
  DESIGNPOD_DOC_LINK_BASE_URL,
  normalizeDocRelPath,
  parseLoomDocUrl,
  type ParsedLoomDocUrl,
} from "./linked-doc-url";
export {
  LoomDocumentEditor,
  looksLikeMarkdown,
  type LoomDocumentEditorHandle,
  type LoomDocumentEditorProps,
  type LoomDocumentStats,
} from "./LoomDocumentEditor";
export {
  createDefaultDatabaseAttrs,
  markdownToTiptapJson,
  parseInlineMarkdown,
  tiptapJsonToMarkdown,
} from "./markdown-codec";
export {
  DESIGNPOD_BG_COLORS,
  DESIGNPOD_TAG_COLORS,
  DESIGNPOD_TEXT_COLORS,
  type LoomColorSwatch,
  normalizeIncomingColor,
  resolveTagColorDef,
} from "./palette";
export type {
  LoomCalloutVariant,
  LoomDatabaseAttrs,
  LoomDatabaseColumn,
  LoomDatabaseColumnType,
  LoomDatabaseRow,
  LoomDatabaseSelectOption,
  MarkdownToTiptapOptions,
  ParsedDocumentState,
  TiptapToMarkdownOptions,
} from "./types";
