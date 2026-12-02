export type LoomAttachmentKind = "image" | "file";
export type LoomAttachmentPreviewKind = "image" | "pdf" | "text" | "none";
export type LoomStoredFileSource = "attachment" | "generated" | "workspace" | "download";
export type LoomStoredFileStatus = "available" | "missing" | "remote" | "failed";

export interface LoomAttachmentSummaryLike {
  id: string;
  name: string;
  size: number;
  kind: LoomAttachmentKind;
  mimeType: string;
  previewKind: LoomAttachmentPreviewKind;
  previewUrl: string | null;
}

export interface LoomStoredFileConversation {
  id: string;
  title: string;
}

export interface LoomStoredFileRow extends LoomAttachmentSummaryLike {
  source: LoomStoredFileSource;
  agentId: string | null;
  conversation: LoomStoredFileConversation | null;
  messageId: string | null;
  createdAt: string;
  status: LoomStoredFileStatus;
  deletable: boolean;
}

export interface LoomLibraryFolderLike {
  id: string;
  agentId: string;
  name: string;
  parentId?: string;
}

export interface LoomAgentProfileLike {
  id: string;
  name: string;
}

export interface LoomCodeToken<TType extends string = string> {
  text: string;
  type?: TType | undefined;
}

export type LoomCodeLine<TType extends string = string> = LoomCodeToken<TType>[];

export interface LoomParsedWorkbookSheet {
  readonly name?: string | undefined;
  readonly rows: readonly (readonly string[])[];
}

export interface LoomParsedWorkbook {
  readonly sheets: readonly LoomParsedWorkbookSheet[];
}
