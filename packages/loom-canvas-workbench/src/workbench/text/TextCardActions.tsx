"use client";

import { Copy, FileCode, Printer } from "lucide-react";
import { projectFileUrl } from "../../platform/api-base";
import { useCanvasUiHost } from "../../platform/ui-host";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { CanvasSendToChatButton } from "../BasicCanvasNode";
import { CanvasCardMoreMenu } from "../CanvasCardMoreMenu";
import {
  CanvasExportButton,
  printMarkdownAsPdf,
  sanitizeExportFileName,
  triggerBlobDownload,
  triggerTextDownload,
} from "../CanvasExportButton";
import { CanvasSaveAssetButton } from "../CanvasSaveAssetButton";

export interface TextCardSharedActionsProps {
  readonly item: CanvasBasicNode;
  readonly isZh: boolean;
  readonly isPdf: boolean;
  readonly isEmpty: boolean;
  readonly variant: "card-bar" | "inline-toolbar";
  readonly onDuplicate: () => void;
  readonly onRemove: () => void;
}

/**
 * Shared send/save/export/copy/more action cluster reused by both the floating
 * read-mode primary bar and the inline Tiptap formatting toolbar.
 */
export function TextCardSharedActions({
  item,
  isZh,
  isPdf,
  isEmpty,
  variant,
  onDuplicate,
  onRemove,
}: TextCardSharedActionsProps) {
  const uiHost = useCanvasUiHost();
  const isInline = variant === "inline-toolbar";
  const dividerClass = isInline ? "markdown-word-toolbar-divider" : "basic-output-primary-divider";
  const toolButtonClass = isInline ? "markdown-word-tool" : undefined;
  const showContentActions = !isEmpty || isPdf;

  const exportOptions =
    !isPdf && item.text?.trim()
      ? [
          {
            id: "markdown",
            label: isZh ? "下载 Markdown (.md)" : "Download Markdown (.md)",
            icon: <FileCode size={14} strokeWidth={1.75} aria-hidden="true" />,
            onSelect: () => {
              triggerTextDownload(
                item.text || "",
                `${sanitizeExportFileName(item.title, "document")}.md`,
                "text/markdown;charset=utf-8",
              );
            },
          },
          {
            id: "pdf",
            label: isZh ? "导出 PDF" : "Export PDF",
            icon: <Printer size={14} strokeWidth={1.75} aria-hidden="true" />,
            onSelect: () => {
              printMarkdownAsPdf(item.text || "", item.title || "document");
            },
          },
        ]
      : undefined;

  const pdfDownloadHandler =
    isPdf && item.projectFilePath
      ? async () => {
          const pdfUrl = projectFileUrl(item.projectFilePath!);
          const fileName = `${sanitizeExportFileName(
            item.title || item.projectFilePath!.split("/").pop(),
            "document",
          )}.pdf`;
          if (uiHost?.downloadResource) {
            await uiHost.downloadResource({ url: pdfUrl, fileName, nodeId: item.id });
          } else {
            const res = await fetch(pdfUrl);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            triggerBlobDownload(await res.blob(), fileName);
          }
        }
      : undefined;

  const moreExtraItems =
    isPdf || isEmpty
      ? []
      : [
          {
            id: "copy-full-text",
            label: isZh ? "复制全文" : "Copy text",
            icon: <Copy size={14} strokeWidth={1.75} aria-hidden="true" />,
            onSelect: () => {
              if (item.text?.trim()) void navigator.clipboard?.writeText(item.text);
            },
          },
        ];

  return (
    <>
      {showContentActions ? (
        <>
          <CanvasSendToChatButton node={item} />
          <CanvasSaveAssetButton nodeId={item.id} className={toolButtonClass} />
          <CanvasExportButton
            testId={isInline ? "text-inline-export-btn" : "text-card-export-btn"}
            className={toolButtonClass}
            onDownload={pdfDownloadHandler}
            options={exportOptions}
            tooltip={
              isPdf ? (isZh ? "下载 PDF" : "Download PDF") : isZh ? "导出文档" : "Export document"
            }
          />
        </>
      ) : null}
      <span className={dividerClass} aria-hidden="true" />
      <CanvasCardMoreMenu
        extraItems={moreExtraItems}
        onDuplicate={onDuplicate}
        onRemove={onRemove}
      />
    </>
  );
}
