import React from "react";

export interface LoomWorkspaceDocSummary {
  path: string;
  title: string;
}

export interface LoomDocumentSelectionExcerpt {
  tag: string;
  path: string;
  label: string;
  text: string;
  html: string;
}

export interface LoomDocumentImagePreview {
  src: string;
  alt?: string | undefined;
  caption?: string | undefined;
}

export interface LoomDocumentEditorContextValue {
  locale: string;
  isZh: boolean;
  readOnly: boolean;
  resolveAssetUrl?: ((relPath: string) => string) | undefined;
  onWriteBase64File?: ((relPath: string, base64: string) => Promise<void>) | undefined;
  listWorkspaceDocs?: (() => Promise<LoomWorkspaceDocSummary[]>) | undefined;
  onCreateLinkedDoc?:
    | ((input: { title: string; markdown: string }) => Promise<LoomWorkspaceDocSummary | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
  onStageText?: ((text: string) => void) | undefined;
  onAttachSelection?: ((selection: LoomDocumentSelectionExcerpt) => void) | undefined;
  onPreviewImage?: ((image: LoomDocumentImagePreview) => void) | undefined;
}

export const LoomDocumentEditorContext = React.createContext<LoomDocumentEditorContextValue>({
  locale: "zh-CN",
  isZh: true,
  readOnly: false,
});

export function useLoomDocumentEditorContext(): LoomDocumentEditorContextValue {
  return React.useContext(LoomDocumentEditorContext);
}
