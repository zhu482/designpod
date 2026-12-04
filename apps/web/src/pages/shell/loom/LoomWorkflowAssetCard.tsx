import { Handle, Position } from "@loom/canvas-workbench";
import type { LoomPersonalAsset } from "@loom/contracts/ipc";
import type { LoomWorkflowNode, LoomWorkflowStepRun } from "@loom/contracts/workflow-graph";
import {
  Check,
  Copy,
  FileText,
  FolderOpen,
  Lock,
  Maximize2,
  Plus,
  Search,
  Trash2,
  LockOpen as Unlock,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";

interface LinkedAssetTile {
  asset: LoomPersonalAsset;
  isImage: boolean;
  alias: string;
  ext: string;
}

function serializeMentionEditor(root: HTMLElement): string {
  if (
    !root.textContent?.replace(/\u200B/g, "").trim() &&
    root.querySelectorAll("[data-mention-alias]").length === 0
  ) {
    return root.textContent?.replace(/\u200B/g, "") ?? "";
  }
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? "").replace(/\u00A0/g, " ").replace(/\u200B/g, "");
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const alias = node.dataset.mentionAlias;
    if (alias) {
      out += `@${alias}`;
      return;
    }
    if (node.tagName === "BR") {
      out += "\n";
      return;
    }
    const isBlock = node !== root && (node.tagName === "DIV" || node.tagName === "P");
    if (isBlock && out.length > 0 && !out.endsWith("\n")) {
      out += "\n";
    }
    node.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return out;
}

function createMentionChipElement(tile: LinkedAssetTile): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.dataset.mentionAlias = tile.alias;
  chip.className =
    "inline-flex items-center gap-1 align-middle mx-0.5 rounded-[7px] border border-[#E6E7EB] bg-white px-1.5 py-0.5 text-[12px] font-medium leading-[16px] text-[#141518] shadow-2xs select-none";

  if (tile.isImage) {
    const img = document.createElement("img");
    img.src = loomPersonalAssetsApi.fileUrl(tile.asset.id);
    img.alt = tile.asset.name;
    img.className = "size-4 shrink-0 rounded-[4px] object-cover pointer-events-none";
    chip.appendChild(img);
  } else {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "size-3.5 shrink-0 text-[#5B5E66] pointer-events-none");
    const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p1.setAttribute("d", "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z");
    const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p2.setAttribute("d", "M14 2v4a2 2 0 0 0 2 2h4");
    svg.appendChild(p1);
    svg.appendChild(p2);
    chip.appendChild(svg);
  }

  const label = document.createElement("span");
  label.textContent = `@${tile.alias}`;
  chip.appendChild(label);
  return chip;
}

function hydrateMentionEditor(
  root: HTMLElement,
  text: string,
  tilesByAlias: ReadonlyMap<string, LinkedAssetTile>,
) {
  root.innerHTML = "";
  if (!text) return;
  const parts = text.split(/(@(?:图\d+|文件\d+)|\n)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part === "\n") {
      root.appendChild(document.createElement("br"));
      continue;
    }
    if (part.startsWith("@")) {
      const tile = tilesByAlias.get(part.slice(1));
      if (tile) {
        root.appendChild(createMentionChipElement(tile));
        continue;
      }
    }
    root.appendChild(document.createTextNode(part));
  }
}

export interface LoomWorkflowAssetCardProps {
  node: LoomWorkflowNode;
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  personalAssets: readonly LoomPersonalAsset[];
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onUploadAssets?: ((files: File[]) => Promise<void>) | undefined;
  onPreviewImage?: ((url: string, title: string) => void) | undefined;
  statusBadge: React.ReactNode;
}

export function LoomWorkflowAssetCard({
  node,
  stepRun,
  selected,
  personalAssets,
  onUpdateNode,
  onDeleteNode,
  onUploadAssets,
  onPreviewImage,
  statusBadge,
}: LoomWorkflowAssetCardProps) {
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const lastEmittedTextRef = useRef<string | null>(null);
  const lastTilesSigRef = useRef<string>("");
  const savedRangeRef = useRef<Range | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [libFilter, setLibFilter] = useState<"all" | "image" | "file">("all");
  const [libSearch, setLibSearch] = useState("");
  const [mentionOpen, setMentionOpen] = useState(false);
  const [assetDragActive, setAssetDragActive] = useState(false);
  const [uploadingAssets, setUploadingAssets] = useState(false);
  const [lockedView, setLockedView] = useState(false);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (!drawerOpen && !mentionOpen) return;
    const onDocPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (cardRootRef.current && cardRootRef.current.contains(target)) return;
      setDrawerOpen(false);
      setMentionOpen(false);
    };
    document.addEventListener("mousedown", onDocPointerDown);
    return () => document.removeEventListener("mousedown", onDocPointerDown);
  }, [drawerOpen, mentionOpen]);

  const asStr = (key: string, fallback = "") =>
    typeof node.config[key] === "string" ? (node.config[key] as string) : fallback;

  const assetIds = useMemo(
    () =>
      Array.isArray(node.config.assetIds)
        ? (node.config.assetIds as unknown[]).filter((x): x is string => typeof x === "string")
        : [],
    [node.config.assetIds],
  );

  const linkedAssets = useMemo(
    () =>
      assetIds
        .map((id) => personalAssets.find((a) => a.id === id))
        .filter((a): a is LoomPersonalAsset => Boolean(a)),
    [assetIds, personalAssets],
  );

  const linkedAssetTiles = useMemo<LinkedAssetTile[]>(() => {
    let imgIdx = 0;
    let fileIdx = 0;
    return linkedAssets.map((asset) => {
      const isImage = asset.kind === "image";
      const alias = isImage ? `图${++imgIdx}` : `文件${++fileIdx}`;
      const ext =
        (asset.versions.at(-1)?.filename || asset.name).split(".").pop()?.toUpperCase() || "FILE";
      return { asset, isImage, alias, ext };
    });
  }, [linkedAssets]);

  const linkedTilesByAlias = useMemo(
    () => new Map(linkedAssetTiles.map((tile) => [tile.alias, tile])),
    [linkedAssetTiles],
  );
  const tilesSignature = useMemo(
    () => linkedAssetTiles.map((t) => `${t.alias}:${t.asset.id}`).join("|"),
    [linkedAssetTiles],
  );

  const promptText = asStr("text");

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const textChangedExternally = promptText !== lastEmittedTextRef.current;
    const tilesChanged = tilesSignature !== lastTilesSigRef.current;
    if (!textChangedExternally && !tilesChanged) return;
    lastEmittedTextRef.current = promptText;
    lastTilesSigRef.current = tilesSignature;
    hydrateMentionEditor(editor, promptText, linkedTilesByAlias);
  }, [promptText, tilesSignature, linkedTilesByAlias]);

  const filteredLibraryAssets = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return personalAssets.filter((asset) => {
      const isImage = asset.kind === "image";
      if (libFilter === "image" && !isImage) return false;
      if (libFilter === "file" && isImage) return false;
      if (q && !asset.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [personalAssets, libFilter, libSearch]);

  const stopCanvasInteraction = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== node.title) {
      onUpdateNode({ title: trimmed });
    } else {
      setTitleDraft(node.title);
    }
  };

  const handleCardFilesUpload = async (fileList: FileList | File[]) => {
    const files = [...fileList];
    if (files.length === 0 || !onUploadAssets) return;
    setUploadingAssets(true);
    try {
      await onUploadAssets(files);
    } finally {
      setUploadingAssets(false);
    }
  };

  const toggleAssetSelection = (assetId: string) => {
    const exists = assetIds.includes(assetId);
    const nextIds = exists ? assetIds.filter((id) => id !== assetId) : [...assetIds, assetId];
    onUpdateNode({ config: { ...node.config, assetIds: nextIds } });
  };

  const emitEditorText = (editor: HTMLElement) => {
    const nextText = serializeMentionEditor(editor);
    lastEmittedTextRef.current = nextText;
    onUpdateNode({ config: { ...node.config, text: nextText } });
    return nextText;
  };

  const handleEditorInput = () => {
    const editor = editorRef.current;
    if (!editor || isComposingRef.current) return;

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (editor.contains(range.startContainer)) {
        savedRangeRef.current = range.cloneRange();
        if (range.collapsed && range.startContainer.nodeType === Node.TEXT_NODE) {
          const textNode = range.startContainer as Text;
          const before = textNode.data.slice(0, range.startOffset);
          const tagMatch = before.match(/(@(图\d+|文件\d+))$/);
          if (tagMatch) {
            const tile = linkedTilesByAlias.get(tagMatch[2]!);
            if (tile) {
              const afterText = textNode.data.slice(range.startOffset);
              const prefixText = before.slice(0, before.length - tagMatch[1]!.length);
              const chip = createMentionChipElement(tile);
              const trailSpace = document.createTextNode(afterText.startsWith(" ") ? "" : " ");
              const parent = textNode.parentNode;
              if (parent) {
                textNode.data = prefixText;
                const refSibling = textNode.nextSibling;
                parent.insertBefore(chip, refSibling);
                if (trailSpace.data) {
                  parent.insertBefore(trailSpace, chip.nextSibling);
                }
                if (afterText) {
                  parent.insertBefore(
                    document.createTextNode(afterText),
                    (trailSpace.parentNode ? trailSpace : chip).nextSibling,
                  );
                }
                if (!prefixText) textNode.remove();
                const nextCaret = document.createRange();
                if (trailSpace.parentNode) {
                  nextCaret.setStart(trailSpace, trailSpace.length);
                } else {
                  nextCaret.setStartAfter(chip);
                }
                nextCaret.collapse(true);
                sel.removeAllRanges();
                sel.addRange(nextCaret);
                savedRangeRef.current = nextCaret.cloneRange();
                setMentionOpen(false);
                emitEditorText(editor);
                return;
              }
            }
          }

          if (before.endsWith("@") && linkedAssetTiles.length > 0) {
            setMentionOpen(true);
          } else {
            setMentionOpen(false);
          }
        } else {
          setMentionOpen(false);
        }
      }
    }

    const nextText = emitEditorText(editor);
    if (!nextText.includes("@")) setMentionOpen(false);
  };

  const handleInsertMention = (alias: string) => {
    const editor = editorRef.current;
    const tile = linkedTilesByAlias.get(alias);
    if (!editor || !tile || lockedView) return;

    editor.focus();
    const sel = window.getSelection();
    let range =
      savedRangeRef.current && editor.contains(savedRangeRef.current.startContainer)
        ? savedRangeRef.current.cloneRange()
        : null;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }

    range.deleteContents();
    if (
      range.startContainer.nodeType === Node.TEXT_NODE &&
      range.startOffset > 0 &&
      (range.startContainer as Text).data[range.startOffset - 1] === "@"
    ) {
      range.setStart(range.startContainer, range.startOffset - 1);
      range.deleteContents();
    }

    const chip = createMentionChipElement(tile);
    const spaceNode = document.createTextNode(" ");
    range.insertNode(spaceNode);
    range.insertNode(chip);

    const afterRange = document.createRange();
    afterRange.setStart(spaceNode, spaceNode.length);
    afterRange.collapse(true);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(afterRange);
    }
    savedRangeRef.current = afterRange.cloneRange();
    setMentionOpen(false);
    emitEditorText(editor);
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "产品资料" ? node.subtitle : "画布 · 表单卡(素材)";

  const cardRingClass = assetDragActive
    ? "border-[#C7BEDB] ring-[4px] ring-[#C7BEDB]/30 bg-[#F4F2F7]/50 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : selected
      ? "border-[#141518] ring-[3px] ring-[#141518]/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
      : "border-[#E6E7EB] shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-[#8E929B]/70";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={drawerOpen || mentionOpen ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-hidden="true"
        tabIndex={-1}
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleCardFilesUpload(e.target.files);
            e.target.value = "";
          }
        }}
      />
      {/* Floating Node Action Toolbar Above Card (Matches html (5).html) */}
      {selected && (
        <div
          role="toolbar"
          aria-label="节点操作"
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-[#E6E7EB] bg-white/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={drawerOpen ? "收起资料库" : "展开资料库"}
            aria-label="展开资料库"
            onClick={() => setDrawerOpen((v) => !v)}
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              drawerOpen
                ? "bg-[#EFEFF2] text-[#141518]"
                : "text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
            }`}
          >
            <FolderOpen className="size-3.5" />
          </button>
          <button
            type="button"
            title="本地上传素材"
            aria-label="本地上传素材"
            disabled={uploadingAssets}
            onClick={() => fileInputRef.current?.click()}
            className="flex size-7 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-120 hover:bg-[#EFEFF2] hover:text-[#141518] disabled:opacity-50"
          >
            <Upload className="size-3.5" />
          </button>
          <button
            type="button"
            title="复制已引用别名"
            aria-label="复制已引用别名"
            onClick={() => {
              const tags = linkedAssetTiles.map((t) => `@${t.alias}`).join(" ");
              if (tags) {
                void navigator.clipboard.writeText(tags);
              }
            }}
            className="flex size-7 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-120 hover:bg-[#EFEFF2] hover:text-[#141518]"
          >
            <Copy className="size-3.5" />
          </button>
          <button
            type="button"
            title={lockedView ? "解锁编辑" : "锁定预览"}
            aria-label={lockedView ? "解锁编辑" : "锁定预览"}
            onClick={() => setLockedView((v) => !v)}
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-[#EFEFF2] text-[#141518]"
                : "text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="h-4 w-px bg-[#E6E7EB]" aria-hidden="true" />
          <button
            type="button"
            title="删除节点"
            aria-label="删除节点"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-120 hover:bg-[#FFDAD6]/50 hover:text-[#BA1A1A]"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Floating Header Outside Card Top-Left */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[#141518]">
            <FileText className="size-3.5 shrink-0" />
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onMouseDown={stopCanvasInteraction}
                onClick={stopCanvasInteraction}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(node.title);
                    setEditingTitle(false);
                  }
                }}
                className="nodrag w-28 rounded border border-[#E6E7EB] bg-white px-1.5 py-0.5 text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518] outline-none"
              />
            ) : (
              <button
                type="button"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingTitle(true);
                }}
                title="双击修改节点名称"
                className="truncate text-left text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518]"
              >
                {node.title}
              </button>
            )}
          </span>
          <span className="truncate rounded-full border border-[#E6E7EB] bg-white/90 px-3 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">
          {statusBadge}
        </div>
      </div>

      {/* Outer Card Shell */}
      <article
        onDragOver={(e) => {
          if (lockedView || !onUploadAssets) return;
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            e.stopPropagation();
            setAssetDragActive(true);
          }
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          setAssetDragActive(false);
        }}
        onDrop={(e) => {
          if (lockedView || !onUploadAssets) return;
          const files = [...(e.dataTransfer?.files ?? [])];
          setAssetDragActive(false);
          if (files.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          void handleCardFilesUpload(files);
        }}
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-white p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left-Side Input Connector Port (•) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
        />
        <Handle
          type="target"
          position={Position.Left}
          style={{
            right: "calc(100% + 12px)",
            left: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !shadow-md"
        >
          <span aria-hidden="true" className="pointer-events-none size-2 rounded-full bg-[#5B5E66]" />
        </Handle>

        {/* Right-Side Output Connector Port (+) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
        />
        <Handle
          type="source"
          position={Position.Right}
          style={{
            left: "calc(100% + 12px)",
            right: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !text-[#5B5E66] !shadow-md !transition-colors hover:!border-[#8E929B] hover:!text-[#141518]"
        >
          <Plus className="pointer-events-none size-4" />
        </Handle>

        {/* Bottom-Right Decorative Corner Handle */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-br-lg border-r-2 border-b-2 ${
            selected ? "border-[#141518]" : "border-[#8E929B]/60"
          }`}
        />

        {/* Section 1: 参考素材 */}
        <section
          onMouseDown={stopCanvasInteraction}
          className="nodrag nowheel flex flex-col gap-3 rounded-[16px] border border-[#E6E7EB]/70 bg-[#F5F5F7] p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518]">
                参考素材
              </h3>
              {linkedAssetTiles.length > 0 && (
                <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
                  已选 {linkedAssetTiles.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDrawerOpen((v) => !v);
                }}
                className={`inline-flex items-center gap-1 rounded-[12px] border px-2 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] transition-colors duration-120 ${
                  drawerOpen
                    ? "border-[#141518] bg-[#141518] text-white"
                    : "border-[#E6E7EB] bg-white text-[#141518] hover:border-[#8E929B]"
                }`}
              >
                <FolderOpen className="size-3.5 opacity-80" />
                <span>资料库</span>
              </button>
              <button
                type="button"
                disabled={uploadingAssets || lockedView}
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="inline-flex items-center gap-1 rounded-[12px] border border-[#E6E7EB] bg-white px-2 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#141518] transition-colors duration-120 hover:border-[#8E929B] disabled:opacity-50"
              >
                <Upload className="size-3.5 text-[#5B5E66]" />
                <span>{uploadingAssets ? "上传中" : "本地上传"}</span>
              </button>
            </div>
          </div>

          {/* Empty Dropzone or Selected Asset Chips List */}
          {linkedAssetTiles.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#8E929B]/60 px-3 py-6 text-center">
              <p className="text-[12px] leading-[18px] text-[#5B5E66]">
                支持多选资料库、本地上传，或直接拖入文件
              </p>
            </div>
          ) : (
            <div className="flex max-h-52 flex-col gap-1 overflow-y-auto">
              {linkedAssetTiles.map(({ asset, isImage, alias, ext }) => {
                const imgUrl = isImage ? loomPersonalAssetsApi.fileUrl(asset.id) : "";
                return (
                  <div
                    key={asset.id}
                    className="group/chip flex items-center justify-between gap-2 rounded-[12px] border border-[#E6E7EB] bg-white px-2 py-1.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isImage ? (
                        <button
                          type="button"
                          onClick={() => onPreviewImage?.(imgUrl, asset.name)}
                          title={`${asset.name}（点击查看大图）`}
                          className="relative size-6 shrink-0 overflow-hidden rounded-[6px] bg-[#EFEFF2]"
                        >
                          <img src={imgUrl} alt={asset.name} className="size-full object-cover" />
                        </button>
                      ) : (
                        <div className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-[#EFEFF2] text-[#5B5E66]">
                          <FileText className="size-3.5" />
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleInsertMention(alias)}
                        title={`点击插入 @${alias}`}
                        className="shrink-0 font-medium text-[12px] leading-[16px] tracking-[0.1px] text-[#141518] hover:underline"
                      >
                        @{alias}
                      </button>
                      <span className="truncate text-[12px] leading-[18px] text-[#5B5E66]">
                        {asset.name}
                      </span>
                      {!isImage && (
                        <span className="hidden rounded bg-[#F5F5F7] px-1 py-0.5 font-mono text-[9px] text-[#8E929B] sm:inline">
                          {ext}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {isImage && onPreviewImage && (
                        <button
                          type="button"
                          title="查看大图"
                          onClick={() => onPreviewImage(imgUrl, asset.name)}
                          className="hidden text-[#5B5E66] hover:text-[#141518] group-hover/chip:inline-flex"
                        >
                          <Maximize2 className="size-3.5" />
                        </button>
                      )}
                      {!lockedView && (
                        <button
                          type="button"
                          aria-label={`移除 ${asset.name}`}
                          onClick={() => toggleAssetSelection(asset.id)}
                          className="text-[#5B5E66] hover:text-[#141518]"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 2: Prompt / Usage Instructions + Inline @ Thumbnail Chips */}
        <section
          onMouseDown={stopCanvasInteraction}
          className="nodrag nowheel relative rounded-[16px] border border-[#E6E7EB]/70 bg-[#F5F5F7] p-3"
        >
          {!promptText && (
            <div className="pointer-events-none absolute inset-x-3 top-3 text-[14px] leading-[21px] text-[#5B5E66]">
              {linkedAssetTiles.length > 0
                ? "可选：输入 @ 引用上方素材（如：参考 @图1 色调，保留 @图2 主体）"
                : "可选：输入提示词、背景文案或素材使用说明..."}
            </div>
          )}
          <div
            ref={editorRef}
            contentEditable={!lockedView}
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="提示词与素材说明"
            onInput={handleEditorInput}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
              handleEditorInput();
            }}
            onKeyUp={() => {
              const editor = editorRef.current;
              const sel = window.getSelection();
              if (editor && sel && sel.rangeCount > 0) {
                const r = sel.getRangeAt(0);
                if (editor.contains(r.startContainer)) {
                  savedRangeRef.current = r.cloneRange();
                }
              }
            }}
            onMouseUp={() => {
              const editor = editorRef.current;
              const sel = window.getSelection();
              if (editor && sel && sel.rangeCount > 0) {
                const r = sel.getRangeAt(0);
                if (editor.contains(r.startContainer)) {
                  savedRangeRef.current = r.cloneRange();
                }
              }
            }}
            onPaste={(e) => {
              e.preventDefault();
              const plain = e.clipboardData.getData("text/plain");
              if (!plain) return;
              document.execCommand("insertText", false, plain);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && mentionOpen) {
                e.stopPropagation();
                setMentionOpen(false);
              }
            }}
            className="min-h-[84px] w-full whitespace-pre-wrap break-words bg-transparent p-0 text-[14px] leading-[24px] text-[#141518] focus:outline-none"
          />

          {/* @ Mention Glass Popover */}
          {mentionOpen && linkedAssetTiles.length > 0 && (
            <div
              role="listbox"
              aria-label="引用上方素材"
              className="absolute left-3 top-14 z-50 flex w-72 flex-col gap-1 rounded-[24px] border border-[#E6E7EB] bg-white/95 p-1.5 shadow-2xl backdrop-blur-2xl"
            >
              <div className="flex items-center justify-between px-2 py-1">
                <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
                  引用上方素材 (@)
                </span>
                <button
                  type="button"
                  onClick={() => setMentionOpen(false)}
                  className="text-[#8E929B] hover:text-[#141518]"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                {linkedAssetTiles.map(({ asset, isImage, alias }) => {
                  const imgUrl = isImage ? loomPersonalAssetsApi.fileUrl(asset.id) : "";
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => handleInsertMention(alias)}
                      className="flex w-full items-center gap-2 rounded-[12px] px-2 py-1.5 text-left transition-colors duration-120 hover:bg-[#EFEFF2]"
                    >
                      {isImage ? (
                        <img
                          src={imgUrl}
                          alt={asset.name}
                          className="size-6 shrink-0 rounded-[6px] object-cover"
                        />
                      ) : (
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-[#EFEFF2] text-[#5B5E66]">
                          <FileText className="size-3.5" />
                        </span>
                      )}
                      <span className="shrink-0 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#141518]">
                        @{alias}
                      </span>
                      <span className="truncate text-[12px] leading-[18px] text-[#5B5E66]">
                        {asset.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-[#FFDAD6] px-3 py-2 text-[11.5px] text-[#93000A]">
            {stepRun.error}
          </div>
        )}

        {/* Attached Side 资料库 Glass Drawer (Top-aligned cleanly with white outer card) */}
        {drawerOpen && (
          <aside
            aria-label="资料库选择器"
            onMouseDown={stopCanvasInteraction}
            className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-80 flex-col gap-3 rounded-[24px] border border-[#E6E7EB] bg-white/95 p-3 shadow-2xl backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518]">
                资料库
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={uploadingAssets || lockedView}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#5B5E66] transition-colors duration-120 hover:text-[#141518] disabled:opacity-50"
                >
                  <Upload className="size-3.5" />
                  <span>{uploadingAssets ? "上传中" : "上传"}</span>
                </button>
                <button
                  type="button"
                  aria-label="关闭资料库"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-full p-0.5 text-[#8E929B] hover:bg-[#EFEFF2] hover:text-[#141518]"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>

            {/* Searchbar */}
            <div className="flex items-center gap-2 rounded-[16px] border border-[#E6E7EB] bg-[#EFEFF2] px-3 py-1.5 transition-colors duration-120 focus-within:border-[#8E929B] focus-within:bg-white">
              <Search className="size-3.5 shrink-0 text-[#5B5E66]" />
              <input
                type="search"
                value={libSearch}
                onChange={(e) => setLibSearch(e.target.value)}
                placeholder="搜索文件"
                aria-label="搜索文件"
                className="w-full border-0 bg-transparent p-0 text-[14px] leading-[21px] text-[#141518] placeholder:text-[#5B5E66] focus:outline-none"
              />
            </div>

            {/* Filter Tabs */}
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "all", label: "最近" },
                  { id: "image", label: "图片" },
                  { id: "file", label: "文件" },
                ] as const
              ).map((tab) => {
                const active = libFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLibFilter(tab.id)}
                    className={`rounded-full px-3 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] transition-colors duration-120 ${
                      active
                        ? "bg-[#EFEFF2] text-[#141518]"
                        : "text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* 3-Column Asset Grid */}
            {filteredLibraryAssets.length === 0 ? (
              <div className="rounded-[12px] bg-[#F5F5F7] py-8 text-center text-[12px] text-[#8E929B]">
                {personalAssets.length === 0 ? "资料库暂无素材，请点击右上角上传" : "无匹配素材"}
              </div>
            ) : (
              <div className="grid max-h-64 grid-cols-3 gap-2.5 overflow-y-auto p-1">
                {filteredLibraryAssets.map((asset) => {
                  const isSelectedAsset = assetIds.includes(asset.id);
                  const isImage = asset.kind === "image";
                  const imgUrl = isImage ? loomPersonalAssetsApi.fileUrl(asset.id) : "";
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      disabled={lockedView}
                      onClick={() => toggleAssetSelection(asset.id)}
                      className="group flex flex-col gap-1 text-left"
                    >
                      <div
                        className={`relative h-16 w-full overflow-hidden rounded-[12px] transition-all duration-120 ${
                          isSelectedAsset
                            ? "border-2 border-[#141518]"
                            : "border border-[#E6E7EB] hover:border-[#8E929B]"
                        }`}
                      >
                        {isImage ? (
                          <img src={imgUrl} alt={asset.name} className="size-full object-cover" />
                        ) : (
                          <div className="flex size-full items-center justify-center bg-[#EFEFF2] text-[#5B5E66]">
                            <FileText className="size-4" />
                          </div>
                        )}
                        {isSelectedAsset && (
                          <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-[#141518] text-white">
                            <Check className="size-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="w-full truncate text-[12px] leading-[18px] text-[#141518]">
                        {asset.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </article>
    </div>
  );
}
