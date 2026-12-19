import { Button } from "@designpod/canvas-components";
import { Download, Eye, EyeOff, Maximize2, SlidersHorizontal } from "lucide-react";
import { cn } from "../../locales/clip-node";
import { projectFileUrl } from "../../platform/api-base";
import type { CanvasUiHost } from "../../platform/ui-host";
import type { BasicCanvasNodeData } from "../BasicCanvasNode";
import { CanvasSendToChatButton } from "../BasicCanvasNode";
import { CanvasCardMoreMenu } from "../CanvasCardMoreMenu";
import {
  CanvasExportButton,
  sanitizeExportFileName,
  triggerBlobDownload,
} from "../CanvasExportButton";

export interface ClipPrimaryActionsBarProps {
  item: BasicCanvasNodeData["node"];
  total: number;
  isZh: boolean;
  previewOpen: boolean;
  compositionKey: string;
  hasDetailEditor: boolean;
  clipUiHost: CanvasUiHost | null;
  onOpenDetailEditor: (autoAction?: "export") => void;
  onTogglePreview: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

export function ClipPrimaryActionsBar({
  item,
  total,
  isZh,
  previewOpen,
  compositionKey,
  hasDetailEditor,
  clipUiHost,
  onOpenDetailEditor,
  onTogglePreview,
  onDuplicate,
  onRemove,
}: ClipPrimaryActionsBarProps) {
  const hasFreshExport = Boolean(item.projectFilePath && item.clipExportKey === compositionKey);
  return (
    <div
      className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
      role="group"
      aria-label={cn().actions.enterDetail}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {hasDetailEditor ? (
        <Button
          variant="ghost"
          className="basic-output-open"
          aria-label={cn().actions.enterDetail}
          onClick={(event) => {
            event.stopPropagation();
            onOpenDetailEditor();
          }}
        >
          <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
          <span>{cn().actions.enterDetail}</span>
        </Button>
      ) : null}
      {total > 0 ? (
        <Button
          variant="ghost"
          size="icon"
          className="loom-tooltip"
          aria-label={previewOpen ? cn().actions.hidePreview : cn().actions.togglePreview}
          aria-pressed={previewOpen}
          data-tooltip={previewOpen ? cn().actions.hidePreview : cn().actions.togglePreview}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePreview();
          }}
        >
          {previewOpen ? (
            <EyeOff size={15} strokeWidth={1.75} />
          ) : (
            <Eye size={15} strokeWidth={1.75} />
          )}
        </Button>
      ) : null}
      <span className="basic-output-primary-divider" aria-hidden="true" />
      <CanvasSendToChatButton node={item} />
      {total > 0 || hasFreshExport ? (
        <CanvasExportButton
          testId="clip-card-export-btn"
          tooltip={isZh ? "导出 / 下载视频" : "Export / Download video"}
          onDownload={!hasFreshExport ? () => onOpenDetailEditor("export") : undefined}
          options={
            hasFreshExport
              ? [
                  {
                    id: "download-mp4",
                    label: isZh ? "下载成片 MP4" : "Download exported MP4",
                    icon: <Download size={14} strokeWidth={1.75} aria-hidden="true" />,
                    onSelect: async () => {
                      const url = projectFileUrl(item.projectFilePath!);
                      const fileName = `${sanitizeExportFileName(item.title, "video")}.mp4`;
                      if (clipUiHost?.downloadResource) {
                        await clipUiHost.downloadResource({ url, fileName, nodeId: item.id });
                      } else {
                        const res = await fetch(url);
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        triggerBlobDownload(await res.blob(), fileName);
                      }
                    },
                  },
                  {
                    id: "export-settings",
                    label: isZh ? "重新导出设置" : "Export settings",
                    icon: <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />,
                    onSelect: () => onOpenDetailEditor("export"),
                  },
                ]
              : undefined
          }
        />
      ) : null}
      <span className="basic-output-primary-divider" aria-hidden="true" />
      <CanvasCardMoreMenu onDuplicate={onDuplicate} onRemove={onRemove} />
    </div>
  );
}
