import { vn } from "../../locales/video-node";
import { projectFileUrl } from "../../platform/api-base";
import { Icon } from "../../ui/Icon";
import type { BasicCanvasNodeData } from "../BasicCanvasNode";
import { CanvasEmptyCardSurface } from "../CanvasNodeStarter";
import { CanvasOutputFrame, CanvasOutputNode } from "../CanvasOutputNode";
import styles from "../VideoCanvasNode.module.css";
import { mergeResults, resultFromLegacyTask } from "./video-node-helpers";

export function DisabledVideoCanvasNode({
  data,
  selected,
}: {
  data: BasicCanvasNodeData;
  selected?: boolean;
}) {
  const results = mergeResults(data.node.videoResults, resultFromLegacyTask(data));
  const result =
    results.find((value) => value.id === data.node.activeVideoResultId) ?? results.at(-1);
  return (
    <CanvasOutputNode
      className="video-asset-node"
      selected={selected}
      title={data.node.title || vn().labels.video}
      icon={<Icon name="video" size={16} />}
      onRemove={() => data.onRemove(data.node.id)}
      minWidth={280}
      minHeight={158}
      keepAspectRatio
      onResizeEnd={(width, height) => data.onPatch(data.node.id, { width, height })}
      sourceOrigin={{
        x: data.node.x,
        y: data.node.y,
        width: data.node.width || 384,
        height: data.node.height || 216,
        attachments: data.node.linkedAttachments,
      }}
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(data.node.id, kind, origin)}
      onDuplicate={() => data.onDuplicate(data.node.id)}
    >
      <CanvasOutputFrame state={result ? "preview" : "empty"}>
        {result ? (
          <video
            className="video-node-media nodrag nopan nowheel"
            aria-label={vn().labels.generatedVideo}
            controls
            playsInline
            preload="metadata"
            src={projectFileUrl(result.path)}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            <track kind="captions" />
          </video>
        ) : (
          <CanvasEmptyCardSurface
            interactive={false}
            icon={<Icon name="video" size={22} strokeWidth={1.75} />}
            hint={vn().errors.noVideoModel}
            ariaLabel={vn().ui.previewArea}
          />
        )}
      </CanvasOutputFrame>
      {result && selected && (
        <p className={styles.unconfiguredNotice} role="status">
          {vn().errors.noVideoModel}
        </p>
      )}
    </CanvasOutputNode>
  );
}
