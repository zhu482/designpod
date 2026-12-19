import { Button } from "@designpod/canvas-components";
import { vn } from "../../locales/video-node";
import { projectFileUrl } from "../../platform/api-base";
import { CanvasHostedDialog } from "../../platform/ui-host";
import { Icon } from "../../ui/Icon";
import type { CanvasVideoResult } from "../BasicCanvasNode";

export interface VideoPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  activeResult: CanvasVideoResult;
}

export function VideoPreviewDialog({
  open,
  onOpenChange,
  title,
  activeResult,
}: VideoPreviewDialogProps) {
  return (
    <CanvasHostedDialog
      open={open}
      onOpenChange={onOpenChange}
      className="video-node-preview-dialog"
      ariaLabel={vn().labels.videoPreview}
    >
      <div className="video-node-preview-dialog-header">
        <div>
          <strong>{title || vn().labels.video}</strong>
          <span>
            {activeResult.aspect} · {activeResult.length} {vn().labels.secondsDot}{" "}
            {activeResult.resolution}
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={vn().ui.closePreview}
          onClick={() => onOpenChange(false)}
        >
          <Icon name="close" size={18} />
        </Button>
      </div>
      <video
        controls
        autoPlay
        playsInline
        src={projectFileUrl(activeResult.path)}
        aria-label={vn().ui.largePreview}
      />
    </CanvasHostedDialog>
  );
}
