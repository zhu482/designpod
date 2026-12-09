import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Eye, ImageOff, Maximize2, Minimize2, Trash2 } from "lucide-react";
import React from "react";
import { DocTooltip } from "../components/DocTooltip";
import { useLoomDocumentEditorContext } from "../editor-context";

function resolveImageDisplaySrc(
  rawSrc: string,
  resolveAssetUrl?: (relPath: string) => string,
): string {
  const cleaned = rawSrc.trim();
  if (!cleaned) return "";
  if (/^(?:https?:\/\/|data:image\/|blob:|\/api\/)/i.test(cleaned)) return cleaned;
  if (resolveAssetUrl && !/^[a-z]+:/i.test(cleaned)) {
    return resolveAssetUrl(cleaned.replace(/^\.\//, ""));
  }
  return cleaned;
}

function LoomImageView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const { isZh, readOnly, resolveAssetUrl, onPreviewImage } = useLoomDocumentEditorContext();
  const [loadError, setLoadError] = React.useState(false);

  const rawSrc = typeof node.attrs.src === "string" ? node.attrs.src : "";
  const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
  const caption = typeof node.attrs.caption === "string" ? node.attrs.caption : "";
  const width =
    node.attrs.width === "wide" || node.attrs.width === "compact" ? node.attrs.width : "normal";

  const displaySrc = React.useMemo(
    () => resolveImageDisplaySrc(rawSrc, resolveAssetUrl),
    [rawSrc, resolveAssetUrl],
  );

  React.useEffect(() => {
    setLoadError(false);
  }, [displaySrc]);

  const cycleWidth = React.useCallback(() => {
    if (readOnly) return;
    const order = ["compact", "normal", "wide"] as const;
    const idx = order.indexOf(width);
    const next = order[(idx + 1) % order.length] ?? "normal";
    updateAttributes({ width: next });
  }, [readOnly, updateAttributes, width]);

  return (
    <NodeViewWrapper
      className={`loom-doc-image loom-doc-image--${width} ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      data-testid="loom-doc-image"
    >
      <div className="loom-doc-image-frame">
        {displaySrc && !loadError ? (
          <img
            src={displaySrc}
            alt={alt || caption}
            draggable={false}
            className={onPreviewImage ? "is-previewable" : undefined}
            onClick={() => {
              if (onPreviewImage) {
                onPreviewImage({ src: displaySrc, alt: alt || caption, caption });
              }
            }}
            onError={() => setLoadError(true)}
          />
        ) : (
          <div className="loom-doc-image-placeholder">
            <ImageOff size={20} />
            <span>{isZh ? "图片加载失败或路径无效" : "Unable to load image"}</span>
            {rawSrc ? <code>{rawSrc}</code> : null}
          </div>
        )}

        {!readOnly || (onPreviewImage && displaySrc && !loadError) ? (
          <div className="loom-doc-image-toolbar">
            {onPreviewImage && displaySrc && !loadError ? (
              <DocTooltip label={isZh ? "查看大图" : "Preview image"} side="top">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPreviewImage({ src: displaySrc, alt: alt || caption, caption })}
                  aria-label={isZh ? "查看大图" : "Preview image"}
                  data-testid="loom-doc-image-preview-btn"
                >
                  <Eye size={13} />
                </button>
              </DocTooltip>
            ) : null}
            {!readOnly ? (
              <>
                <DocTooltip
                  label={
                    isZh
                      ? `切换尺寸（当前：${width === "wide" ? "宽幅" : width === "compact" ? "紧凑" : "标准"}）`
                      : `Toggle width (${width})`
                  }
                  side="top"
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={cycleWidth}
                    aria-label={isZh ? "切换尺寸" : "Toggle width"}
                  >
                    {width === "wide" ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                  </button>
                </DocTooltip>
                <DocTooltip label={isZh ? "删除图片" : "Delete image"} side="top">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={deleteNode}
                    aria-label={isZh ? "删除图片" : "Delete image"}
                  >
                    <Trash2 size={13} />
                  </button>
                </DocTooltip>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {!readOnly || caption ? (
        <input
          type="text"
          className="loom-doc-image-caption"
          readOnly={readOnly}
          value={caption}
          placeholder={isZh ? "添加图片说明…" : "Add a caption…"}
          onChange={(e) => updateAttributes({ caption: e.target.value })}
        />
      ) : null}
    </NodeViewWrapper>
  );
}

export const LoomImage = Node.create({
  name: "loomImage",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: "" },
      alt: { default: "" },
      caption: { default: "" },
      width: { default: "normal" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (el) => ({
          src: el.getAttribute("data-md-src") ?? el.getAttribute("src") ?? "",
          alt: el.getAttribute("alt") ?? "",
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", HTMLAttributes];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomImageView);
  },
});
