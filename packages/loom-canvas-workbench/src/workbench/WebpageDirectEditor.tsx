"use client";

import { Select } from "@designpod/canvas-components";
import { dispatchLoomToast } from "@designpod/canvas-contracts";
import {
  Image as ImageIcon,
  Layers,
  Link2,
  Palette,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Wand2,
} from "lucide-react";
import React from "react";
import { bn } from "../locales/basic-node";
import { projectFileUrl } from "../platform/api-base";
import { useCanvasLocale } from "../platform/canvas-locale";
import type { CanvasReferenceResource } from "./ImageReferenceResourcePicker";
import styles from "./WebpageDirectEditor.module.css";
import type {
  HtmlHistoryStack,
  WebpageElementAnchor,
  WebpageElementKind,
  WebpageInteractionMode,
  WebpageLayerItem,
} from "./webpage-dom-editor";
import {
  applyElementStyle,
  applyImageReplace,
  applyInlineTextEdit,
  buildElementAiPrompt,
  classifyWebpageElement,
  collectElementLayerTree,
  deleteWebpageElement,
  ensureEditorStyleTag,
  extractElementAnchor,
  pickSelectableElement,
  resetElementInlineStyle,
  serializeDocumentHtml,
} from "./webpage-dom-editor";

type ElementBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type SubPanel = "none" | "layers" | "style" | "url" | "regenerate";

const PRESET_SWATCHES = [
  { id: "obsidian", labelZh: "曜黑", labelEn: "Obsidian", color: "#141518" },
  { id: "mist", labelZh: "雾灰", labelEn: "Mist", color: "#F5F5F7" },
  { id: "lavender", labelZh: "柔薰", labelEn: "Lavender", color: "#F4F2F7" },
  { id: "white", labelZh: "纯白", labelEn: "White", color: "#FFFFFF" },
] as const;

export type WebpageDirectEditorProps = {
  active: boolean;
  mode: WebpageInteractionMode;
  frameRef: React.MutableRefObject<HTMLIFrameElement | null>;
  previewPath: string;
  viewportWidth: number;
  cardWidth: number;
  cardHeight: number;
  history: HtmlHistoryStack;
  canvasImages: readonly CanvasReferenceResource[];
  onHistoryChange: () => void;
  onEditingTextChange?: (editing: boolean) => void;
  onPersistHtml: (html: string) => Promise<void>;
  onUploadImage?: (file: File) => Promise<{ path: string; src?: string; name?: string }>;
  onAttachElementToComposer: (anchor: WebpageElementAnchor) => void;
  onSpawnImageGenerator?: (anchor: WebpageElementAnchor) => Promise<void> | void;
  onSubmitElementAi: (input: {
    agentPrompt: string;
    visiblePrompt: string;
    anchor: WebpageElementAnchor;
  }) => Promise<void>;
  onExtractImageToCanvas?: (src: string, name: string) => void;
};

function rgbToHex(color: string): string {
  const trimmed = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toUpperCase();
  const match = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!match) return "#141518";
  const toHex = (value: string) =>
    Math.max(0, Math.min(255, Number(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(match[1]!)}${toHex(match[2]!)}${toHex(match[3]!)}`.toUpperCase();
}

export type OverlayFrameTransform = {
  offsetX: number;
  offsetY: number;
  localScale: number;
  frameRect: DOMRect | { left: number; top: number; width: number; height: number } | null;
  frameScale: number;
};

/**
 * Computes the coordinate transform between the editor's overlay div (card coordinates)
 * and the scaled preview `<iframe>` inside `.basic-output-frame`.
 * Measuring both rects at runtime absorbs frame border offsets (1px), canvas zoom,
 * and stale `node.width` props so hit-testing and highlight boxes stay exact inverses.
 */
export function computeOverlayFrameTransform(
  overlayEl: Pick<HTMLElement, "getBoundingClientRect" | "clientWidth" | "clientHeight"> | null,
  frameEl: Pick<HTMLIFrameElement, "getBoundingClientRect" | "clientWidth"> | null,
  viewportWidth: number,
  fallbackCardWidth: number,
): OverlayFrameTransform {
  const safeViewportWidth = Math.max(1, viewportWidth);
  if (overlayEl && frameEl && overlayEl.clientWidth > 0 && overlayEl.clientHeight > 0) {
    const overlayRect = overlayEl.getBoundingClientRect();
    const frameRect = frameEl.getBoundingClientRect();
    if (overlayRect.width > 0 && overlayRect.height > 0 && frameRect.width > 0) {
      const zoomX = overlayRect.width / overlayEl.clientWidth;
      const zoomY = overlayRect.height / overlayEl.clientHeight;
      const iframeCssWidth = frameEl.clientWidth > 0 ? frameEl.clientWidth : safeViewportWidth;
      const frameScale = frameRect.width / Math.max(1, iframeCssWidth);
      const localScale = frameScale / Math.max(1e-6, zoomX);
      const offsetX = (frameRect.left - overlayRect.left) / Math.max(1e-6, zoomX);
      const offsetY = (frameRect.top - overlayRect.top) / Math.max(1e-6, zoomY);
      return { offsetX, offsetY, localScale, frameRect, frameScale };
    }
  }
  return {
    offsetX: 0,
    offsetY: 0,
    localScale: fallbackCardWidth / safeViewportWidth,
    frameRect: null,
    frameScale: 0,
  };
}

export function WebpageDirectEditor({
  active,
  mode,
  frameRef,
  previewPath,
  viewportWidth,
  cardWidth,
  cardHeight,
  history,
  canvasImages: _canvasImages,
  onHistoryChange,
  onEditingTextChange,
  onPersistHtml,
  onUploadImage,
  onAttachElementToComposer,
  onSpawnImageGenerator,
  onSubmitElementAi,
  onExtractImageToCanvas: _onExtractImageToCanvas,
}: WebpageDirectEditorProps) {
  const isZh = useCanvasLocale() === "zh-CN";
  const copy = bn().actions;
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = React.useState<{
    kind: WebpageElementKind;
    tag: string;
    box: ElementBox;
  } | null>(null);
  const [selected, setSelected] = React.useState<{
    anchor: WebpageElementAnchor;
    box: ElementBox;
  } | null>(null);
  const [layerItems, setLayerItems] = React.useState<WebpageLayerItem[]>([]);
  const [editingText, setEditingText] = React.useState(false);
  const [subPanel, setSubPanel] = React.useState<SubPanel>("none");
  const [promptValue, setPromptValue] = React.useState("");
  const [urlValue, setUrlValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [styleDraft, setStyleDraft] = React.useState({
    fontSize: "16",
    lineHeight: "24",
    fontWeight: "500",
    padding: "0",
    borderRadius: "0",
    color: "#141518",
    backgroundColor: "#FFFFFF",
  });

  const selectedElRef = React.useRef<Element | null>(null);
  const hoveredElRef = React.useRef<Element | null>(null);
  const pendingHoverCoordsRef = React.useRef<{ x: number; y: number } | null>(null);
  const hoverRafRef = React.useRef<number | null>(null);
  const editSnapshotRef = React.useRef<string | null>(null);
  const pointerDownPosRef = React.useRef<{ x: number; y: number } | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const setEditingTextState = React.useCallback(
    (next: boolean) => {
      setEditingText(next);
      onEditingTextChange?.(next);
    },
    [onEditingTextChange],
  );

  const getFrameTransform = React.useCallback(
    () =>
      computeOverlayFrameTransform(overlayRef.current, frameRef.current, viewportWidth, cardWidth),
    [cardWidth, frameRef, viewportWidth],
  );

  const measureBox = React.useCallback(
    (el: Element): ElementBox => {
      const rect = el.getBoundingClientRect();
      const tx = getFrameTransform();
      return {
        left: tx.offsetX + rect.left * tx.localScale,
        top: tx.offsetY + rect.top * tx.localScale,
        width: rect.width * tx.localScale,
        height: rect.height * tx.localScale,
      };
    },
    [getFrameTransform],
  );

  const hitTestElement = React.useCallback(
    (clientX: number, clientY: number): Element | null => {
      const overlay = overlayRef.current;
      const doc = frameRef.current?.contentDocument;
      if (!overlay || !doc) return null;
      ensureEditorStyleTag(doc);
      const tx = getFrameTransform();
      let iframeX: number;
      let iframeY: number;
      if (tx.frameRect && tx.frameScale > 0) {
        iframeX = (clientX - tx.frameRect.left) / tx.frameScale;
        iframeY = (clientY - tx.frameRect.top) / tx.frameScale;
      } else {
        const rect = overlay.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const ratio = viewportWidth / rect.width;
        iframeX = (clientX - rect.left) * ratio;
        iframeY = (clientY - rect.top) * ratio;
      }
      const raw = doc.elementFromPoint(iframeX, iframeY);
      return pickSelectableElement(raw, doc);
    },
    [frameRef, getFrameTransform, viewportWidth],
  );

  const flashToast = React.useCallback(
    (next: "saving" | "saved" | "error") => {
      if (next === "saved") {
        dispatchLoomToast({ tone: "success", message: copy.webSaved });
      } else if (next === "error") {
        dispatchLoomToast({ tone: "error", message: copy.webSaveFailed });
      }
    },
    [copy.webSaveFailed, copy.webSaved],
  );

  const cancelPendingHover = React.useCallback(() => {
    pendingHoverCoordsRef.current = null;
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
  }, []);

  React.useEffect(
    () => () => {
      cancelPendingHover();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    [cancelPendingHover],
  );

  const clearSelection = React.useCallback(() => {
    if (selectedElRef.current) {
      selectedElRef.current.removeAttribute("data-loom-selected");
      selectedElRef.current.removeAttribute("data-loom-editing");
      selectedElRef.current.removeAttribute("contenteditable");
    }
    selectedElRef.current = null;
    setSelected(null);
    setLayerItems([]);
    setEditingTextState(false);
    setSubPanel("none");
    setPromptValue("");
  }, [setEditingTextState]);

  const persistCurrentDocument = React.useCallback(
    async (snapshotBeforeEdit?: string) => {
      const doc = frameRef.current?.contentDocument;
      if (!doc || !previewPath) return;
      if (snapshotBeforeEdit) {
        history.push(snapshotBeforeEdit);
        onHistoryChange();
      }
      const html = serializeDocumentHtml(doc);
      flashToast("saving");
      try {
        await onPersistHtml(html);
        flashToast("saved");
      } catch {
        flashToast("error");
      }
    },
    [frameRef, previewPath, history, onHistoryChange, onPersistHtml, flashToast],
  );

  const syncComputedStyleDraft = React.useCallback((el: Element) => {
    try {
      const computed = el.ownerDocument?.defaultView?.getComputedStyle(el);
      if (!computed) return;
      const fs = Math.round(parseFloat(computed.fontSize) || 16);
      const lh = Math.round(parseFloat(computed.lineHeight) || Math.round(fs * 1.4));
      const pad = Math.round(parseFloat(computed.paddingTop) || 0);
      const rad = Math.round(parseFloat(computed.borderRadius) || 0);
      setStyleDraft({
        fontSize: String(fs),
        lineHeight: String(lh),
        fontWeight: computed.fontWeight || "500",
        padding: String(pad),
        borderRadius: String(rad),
        color: rgbToHex(computed.color || "#141518"),
        backgroundColor:
          computed.backgroundColor === "rgba(0, 0, 0, 0)"
            ? "#FFFFFF"
            : rgbToHex(computed.backgroundColor || "#FFFFFF"),
      });
    } catch {
      /* ignore style read failure */
    }
  }, []);

  const selectElement = React.useCallback(
    (el: Element, keepPanel = false) => {
      if (selectedElRef.current && selectedElRef.current !== el) {
        selectedElRef.current.removeAttribute("data-loom-selected");
        selectedElRef.current.removeAttribute("data-loom-editing");
        selectedElRef.current.removeAttribute("contenteditable");
      }
      el.setAttribute("data-loom-selected", "true");
      selectedElRef.current = el;
      const anchor = extractElementAnchor(el);
      setSelected({ anchor, box: measureBox(el) });
      const doc = frameRef.current?.contentDocument;
      setLayerItems(doc ? collectElementLayerTree(el, doc) : []);
      setEditingTextState(false);
      if (!keepPanel) setSubPanel("none");
      setPromptValue("");
      syncComputedStyleDraft(el);
    },
    [frameRef, measureBox, setEditingTextState, syncComputedStyleDraft],
  );

  const startInlineTextEdit = React.useCallback(() => {
    const el = selectedElRef.current as HTMLElement | null;
    const doc = frameRef.current?.contentDocument;
    if (!el || !doc) return;
    editSnapshotRef.current = serializeDocumentHtml(doc);
    el.setAttribute("contenteditable", "true");
    el.setAttribute("data-loom-editing", "true");
    setEditingTextState(true);
    setSubPanel("none");
    requestAnimationFrame(() => el.focus());

    const handleEditKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        el.blur();
      }
    };
    const finish = () => {
      el.removeEventListener("blur", finish);
      el.removeEventListener("keydown", handleEditKeyDown);
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-loom-editing");
      setEditingTextState(false);
      const snapshot = editSnapshotRef.current;
      editSnapshotRef.current = null;
      const nextText = el.textContent ?? "";
      applyInlineTextEdit(el, nextText);
      if (el.isConnected) {
        setSelected({ anchor: extractElementAnchor(el), box: measureBox(el) });
      }
      if (snapshot && serializeDocumentHtml(doc) !== snapshot) {
        void persistCurrentDocument(snapshot);
      }
    };
    el.addEventListener("keydown", handleEditKeyDown);
    el.addEventListener("blur", finish);
  }, [frameRef, measureBox, persistCurrentDocument, setEditingTextState]);

  const handleDeleteSelected = React.useCallback(() => {
    const el = selectedElRef.current;
    const doc = frameRef.current?.contentDocument;
    if (!el || !doc) return;
    const snapshot = serializeDocumentHtml(doc);
    if (deleteWebpageElement(el)) {
      clearSelection();
      void persistCurrentDocument(snapshot);
    }
  }, [frameRef, clearSelection, persistCurrentDocument]);

  React.useEffect(() => {
    if (!active || mode !== "select") {
      cancelPendingHover();
      if (hoveredElRef.current) {
        hoveredElRef.current.removeAttribute("data-loom-hover");
        hoveredElRef.current = null;
      }
      setHovered(null);
      clearSelection();
      return;
    }
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (editingText) return;
      const activeTag = (document.activeElement?.tagName || "").toUpperCase();
      if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") return;
      if (event.key === "Escape" && selectedElRef.current) {
        clearSelection();
      } else if ((event.key === "Backspace" || event.key === "Delete") && selectedElRef.current) {
        event.preventDefault();
        handleDeleteSelected();
      }
    };
    window.addEventListener("keydown", handleWindowKeyDown);
    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown);
      cancelPendingHover();
      if (hoveredElRef.current) {
        hoveredElRef.current.removeAttribute("data-loom-hover");
        hoveredElRef.current = null;
      }
    };
  }, [active, mode, editingText, clearSelection, handleDeleteSelected, cancelPendingHover]);

  // Re-measure highlight boxes when card resizes, frame loads, or iframe fonts settle.
  React.useEffect(() => {
    if (!active || mode !== "select") return;
    let cancelled = false;
    const syncOverlayBoxes = () => {
      if (cancelled) return;
      const selectedEl = selectedElRef.current;
      if (selectedEl && selectedEl.isConnected) {
        const nextBox = measureBox(selectedEl);
        setSelected((current) => (current ? { ...current, box: nextBox } : current));
      }
      const hoveredEl = hoveredElRef.current;
      if (hoveredEl && hoveredEl.isConnected) {
        const nextBox = measureBox(hoveredEl);
        setHovered((current) => (current ? { ...current, box: nextBox } : current));
      }
    };

    syncOverlayBoxes();
    const overlayEl = overlayRef.current;
    let observer: ResizeObserver | null = null;
    if (overlayEl && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(syncOverlayBoxes);
      observer.observe(overlayEl);
    }

    const frameEl = frameRef.current;
    frameEl?.addEventListener("load", syncOverlayBoxes);
    try {
      const fontsReady = frameEl?.contentDocument?.fonts?.ready;
      if (fontsReady) {
        void fontsReady.then(syncOverlayBoxes).catch(() => undefined);
      }
    } catch {
      /* ignore cross-origin fonts access */
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      frameEl?.removeEventListener("load", syncOverlayBoxes);
    };
  }, [active, mode, cardWidth, cardHeight, viewportWidth, frameRef, measureBox]);

  if (!active || mode !== "select") return null;

  const elementKindLabel = (kind: WebpageElementAnchor["kind"]) =>
    kind === "text"
      ? copy.webElementText
      : kind === "image"
        ? copy.webElementImage
        : copy.webElementContainer;

  const handleOverlayMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (editingText || event.target !== overlayRef.current) return;
    pendingHoverCoordsRef.current = { x: event.clientX, y: event.clientY };
    if (hoverRafRef.current !== null) return;
    hoverRafRef.current = requestAnimationFrame(() => {
      hoverRafRef.current = null;
      const coords = pendingHoverCoordsRef.current;
      pendingHoverCoordsRef.current = null;
      if (!coords) return;
      const target = hitTestElement(coords.x, coords.y);
      if (target === hoveredElRef.current) return;
      if (hoveredElRef.current) {
        hoveredElRef.current.removeAttribute("data-loom-hover");
      }
      if (!target || target === selectedElRef.current) {
        if (hoveredElRef.current !== null) {
          hoveredElRef.current = null;
          setHovered(null);
        }
        return;
      }
      target.setAttribute("data-loom-hover", "true");
      hoveredElRef.current = target;
      setHovered({
        kind: classifyWebpageElement(target),
        tag: target.tagName.toLowerCase(),
        box: measureBox(target),
      });
    });
  };

  const handleOverlayMouseLeave = () => {
    cancelPendingHover();
    if (hoveredElRef.current) {
      hoveredElRef.current.removeAttribute("data-loom-hover");
      hoveredElRef.current = null;
    }
    setHovered(null);
  };

  const handleOverlayPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    cancelPendingHover();
    if (event.target !== overlayRef.current) return;
    pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
  };

  const handleOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (editingText || event.target !== overlayRef.current) return;
    const down = pointerDownPosRef.current;
    pointerDownPosRef.current = null;
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
    event.stopPropagation();
    const target = hitTestElement(event.clientX, event.clientY);
    if (!target) {
      clearSelection();
      return;
    }
    if (hoveredElRef.current) {
      hoveredElRef.current.removeAttribute("data-loom-hover");
      hoveredElRef.current = null;
    }
    setHovered(null);
    selectElement(target);
  };

  const handleOverlayDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== overlayRef.current) return;
    const target = hitTestElement(event.clientX, event.clientY);
    if (!target) return;
    const anchor = extractElementAnchor(target);
    if (anchor.kind !== "text") return;
    event.preventDefault();
    event.stopPropagation();
    selectElement(target);
    requestAnimationFrame(() => startInlineTextEdit());
  };

  const handleImageFileSelected = async (file: File) => {
    const el = selectedElRef.current;
    const doc = frameRef.current?.contentDocument;
    if (!el || !doc || !onUploadImage) return;
    setBusy(true);
    try {
      const snapshot = serializeDocumentHtml(doc);
      const uploaded = await onUploadImage(file);
      const nextSrc = uploaded.src || projectFileUrl(uploaded.path);
      if (applyImageReplace(el, nextSrc, uploaded.name || file.name)) {
        setSelected({ anchor: extractElementAnchor(el), box: measureBox(el) });
        await persistCurrentDocument(snapshot);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReplaceImageUrl = async (event: React.FormEvent) => {
    event.preventDefault();
    const el = selectedElRef.current;
    const doc = frameRef.current?.contentDocument;
    const nextSrc = urlValue.trim();
    if (!el || !doc || !nextSrc) return;
    setBusy(true);
    try {
      const snapshot = serializeDocumentHtml(doc);
      if (applyImageReplace(el, nextSrc)) {
        setSelected({ anchor: extractElementAnchor(el), box: measureBox(el) });
        setSubPanel("none");
        setUrlValue("");
        await persistCurrentDocument(snapshot);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApplyStylePatch = async (patch: Partial<typeof styleDraft>) => {
    const el = selectedElRef.current as HTMLElement | null;
    const doc = frameRef.current?.contentDocument;
    if (!el || !doc) return;
    const next = { ...styleDraft, ...patch };
    setStyleDraft(next);
    const snapshot = serializeDocumentHtml(doc);
    const changed = applyElementStyle(el, {
      ...(patch.fontSize !== undefined ? { fontSize: `${patch.fontSize}px` } : {}),
      ...(patch.lineHeight !== undefined ? { lineHeight: `${patch.lineHeight}px` } : {}),
      ...(patch.fontWeight !== undefined ? { fontWeight: patch.fontWeight } : {}),
      ...(patch.padding !== undefined ? { padding: `${patch.padding}px` } : {}),
      ...(patch.borderRadius !== undefined ? { borderRadius: `${patch.borderRadius}px` } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.backgroundColor !== undefined ? { backgroundColor: patch.backgroundColor } : {}),
    });
    if (changed) {
      setSelected({ anchor: extractElementAnchor(el), box: measureBox(el) });
      await persistCurrentDocument(snapshot);
    }
  };

  const handleResetStyle = async () => {
    const el = selectedElRef.current as HTMLElement | null;
    const doc = frameRef.current?.contentDocument;
    if (!el || !doc) return;
    const snapshot = serializeDocumentHtml(doc);
    if (resetElementInlineStyle(el)) {
      syncComputedStyleDraft(el);
      setSelected({ anchor: extractElementAnchor(el), box: measureBox(el) });
      await persistCurrentDocument(snapshot);
    }
  };

  const handleSubmitPrompt = async (event: React.FormEvent, submitMode: "regenerate-image") => {
    event.preventDefault();
    if (!selected || busy) return;
    setBusy(true);
    try {
      const payload = buildElementAiPrompt({
        anchor: selected.anchor,
        pagePath: previewPath,
        instruction: promptValue.trim(),
        mode: submitMode,
      });
      await onSubmitElementAi({ ...payload, anchor: selected.anchor });
      setSubPanel("none");
      setPromptValue("");
    } finally {
      setBusy(false);
    }
  };

  const effectiveCardHeight = overlayRef.current?.clientHeight || cardHeight;
  const bubbleLeft = selected ? selected.box.left + selected.box.width / 2 : 0;
  const preferAbove = selected
    ? selected.box.top + selected.box.height + 64 > effectiveCardHeight && selected.box.top > 72
    : false;
  const bubbleTop = selected
    ? preferAbove
      ? selected.box.top - 48
      : selected.box.top + selected.box.height + 10
    : 0;

  const activeSwatchColor =
    selected?.anchor.kind === "text" ? styleDraft.color : styleDraft.backgroundColor;

  return (
    <div
      ref={overlayRef}
      className={`${styles.overlay} ${editingText ? styles.overlayPassthrough : ""}`}
      onMouseMove={handleOverlayMouseMove}
      onMouseLeave={handleOverlayMouseLeave}
      onPointerDown={handleOverlayPointerDown}
      onClick={handleOverlayClick}
      onDoubleClick={handleOverlayDoubleClick}
    >
      {hovered && (
        <>
          <div
            className={styles.hoverBox}
            style={{
              left: hovered.box.left - 2,
              top: hovered.box.top - 2,
              width: hovered.box.width + 4,
              height: hovered.box.height + 4,
            }}
          />
          <div
            className={styles.hoverBadge}
            style={{
              left: Math.max(0, hovered.box.left - 2),
              top: hovered.box.top - 24,
            }}
          >
            {elementKindLabel(hovered.kind)} · {hovered.tag.toUpperCase()}
          </div>
        </>
      )}

      {selected && (
        <>
          <div
            className={styles.selectedBox}
            style={{
              left: selected.box.left - 2,
              top: selected.box.top - 2,
              width: selected.box.width + 4,
              height: selected.box.height + 4,
            }}
          />
          <div
            className={`${styles.hoverBadge} ${styles.selectedBadge}`}
            style={{
              left: Math.max(0, selected.box.left - 2),
              top: selected.box.top - 24,
            }}
          >
            {elementKindLabel(selected.anchor.kind)} · {selected.anchor.tag.toUpperCase()}
          </div>

          <div
            className={`${styles.bubbleHost} nodrag nopan`}
            style={{ left: bubbleLeft, top: bubbleTop }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            {/* 浮层二：紧凑元素悬浮操作条 */}
            <div
              className={styles.bubble}
              role="toolbar"
              aria-label={elementKindLabel(selected.anchor.kind)}
            >
              <button
                type="button"
                className={`${styles.bubbleButton} loom-tooltip ${subPanel === "layers" ? styles.bubbleButtonActive : ""}`}
                data-tooltip={isZh ? "查看与切换元素层级" : "Inspect and switch element layers"}
                aria-label={isZh ? "层级" : "Layers"}
                onClick={() => setSubPanel((current) => (current === "layers" ? "none" : "layers"))}
              >
                <Layers size={14} strokeWidth={1.75} />
                <span>{isZh ? "层级" : "Layers"}</span>
              </button>

              {selected.anchor.kind !== "image" && (
                <button
                  type="button"
                  className={`${styles.bubbleButton} loom-tooltip ${subPanel === "style" ? styles.bubbleButtonActive : ""}`}
                  data-tooltip={copy.webStyleTweak}
                  aria-label={copy.webStyleTweak}
                  onClick={() => setSubPanel((current) => (current === "style" ? "none" : "style"))}
                >
                  <Palette size={14} strokeWidth={1.75} />
                  <span>{copy.webStyleTweak}</span>
                </button>
              )}

              {selected.anchor.kind === "image" && (
                <>
                  <button
                    type="button"
                    className={`${styles.bubbleButton} loom-tooltip`}
                    data-tooltip={isZh ? "上传本地图片替换" : "Upload local image"}
                    aria-label={isZh ? "上传" : "Upload"}
                    disabled={busy || !onUploadImage}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} strokeWidth={1.75} />
                    <span>{isZh ? "上传" : "Upload"}</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.bubbleButton} loom-tooltip ${subPanel === "url" ? styles.bubbleButtonActive : ""}`}
                    data-tooltip={isZh ? "输入图片链接替换" : "Replace with image URL"}
                    aria-label={isZh ? "URL 换图" : "Image URL"}
                    disabled={busy}
                    onClick={() => {
                      setUrlValue(
                        selected.anchor.imageSrc && !selected.anchor.imageSrc.startsWith("data:")
                          ? selected.anchor.imageSrc
                          : "",
                      );
                      setSubPanel((current) => (current === "url" ? "none" : "url"));
                    }}
                  >
                    <Link2 size={14} strokeWidth={1.75} />
                    <span>{isZh ? "URL 换图" : "URL"}</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.bubbleButton} loom-tooltip`}
                    data-tooltip={
                      isZh
                        ? "新建关联生图卡片，自动带入参考图并回填"
                        : "Spawn connected image card and auto-sync"
                    }
                    aria-label={isZh ? "AI 生图" : "AI Image"}
                    disabled={busy}
                    onClick={() => {
                      if (onSpawnImageGenerator) {
                        setBusy(true);
                        setSubPanel("none");
                        void Promise.resolve(onSpawnImageGenerator(selected.anchor)).finally(() =>
                          setBusy(false),
                        );
                      } else {
                        setSubPanel((current) =>
                          current === "regenerate" ? "none" : "regenerate",
                        );
                      }
                    }}
                  >
                    <Wand2 size={14} strokeWidth={1.75} />
                    <span>{isZh ? "AI 生图" : "AI Image"}</span>
                  </button>
                </>
              )}

              <span className={styles.bubbleDivider} aria-hidden="true" />

              <button
                type="button"
                className={`${styles.bubbleButton} ${styles.bubbleButtonPrimary} loom-tooltip`}
                data-tooltip={
                  isZh
                    ? "把选中区块塞入下方输入框，让 AI 精准修改"
                    : "Attach element to prompt for AI edit"
                }
                aria-label={isZh ? "发给 AI" : "Ask AI"}
                disabled={busy}
                onClick={() => {
                  onAttachElementToComposer(selected.anchor);
                  setSubPanel("none");
                }}
              >
                <Sparkles size={13.5} strokeWidth={1.75} />
                <span>{isZh ? "发给 AI" : "Ask AI"}</span>
              </button>

              <span className={styles.bubbleDivider} aria-hidden="true" />

              <button
                type="button"
                className={`${styles.bubbleButton} ${styles.bubbleButtonDanger} loom-tooltip`}
                data-tooltip={isZh ? "删除选中区块" : "Delete selected element"}
                aria-label={copy.webDeleteElement}
                disabled={busy}
                onClick={handleDeleteSelected}
              >
                <Trash2 size={14} strokeWidth={1.75} />
              </button>
            </div>

            {/* 2A. 样式调节浮层（严格对齐 html (17).html） */}
            {subPanel === "style" && (
              <section className={styles.popover} aria-label={isZh ? "样式调节" : "Style controls"}>
                <div className={styles.panelHeader}>
                  <div className={styles.panelHeaderLeft}>
                    <span className={styles.panelTagPill}>
                      {elementKindLabel(selected.anchor.kind)} · {selected.anchor.tag.toUpperCase()}
                    </span>
                    <span className={styles.panelMono}>
                      {styleDraft.fontSize} / {styleDraft.lineHeight}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`${styles.resetButton} loom-tooltip`}
                    data-tooltip={isZh ? "还原默认样式" : "Reset inline styles"}
                    onClick={() => {
                      void handleResetStyle();
                    }}
                  >
                    {isZh ? "重置" : "Reset"}
                  </button>
                </div>

                <div className={styles.metricGrid3}>
                  <label className={styles.metricTile}>
                    <span className={styles.metricLabel}>{isZh ? "字号" : "Size"}</span>
                    <input
                      type="number"
                      min={10}
                      max={120}
                      className={styles.metricInput}
                      value={styleDraft.fontSize}
                      onChange={(event) => {
                        void handleApplyStylePatch({ fontSize: event.target.value });
                      }}
                    />
                  </label>
                  <label className={styles.metricTile}>
                    <span className={styles.metricLabel}>{isZh ? "行高" : "Line"}</span>
                    <input
                      type="number"
                      min={12}
                      max={160}
                      className={styles.metricInput}
                      value={styleDraft.lineHeight}
                      onChange={(event) => {
                        void handleApplyStylePatch({ lineHeight: event.target.value });
                      }}
                    />
                  </label>
                  <label className={styles.metricTile}>
                    <span className={styles.metricLabel}>{isZh ? "字重" : "Weight"}</span>
                    <Select
                      aria-label={isZh ? "字重" : "Font weight"}
                      className={styles.metricSelect}
                      value={styleDraft.fontWeight}
                      onChange={(event) => {
                        void handleApplyStylePatch({ fontWeight: event.target.value });
                      }}
                    >
                      <option value="400">Regular</option>
                      <option value="500">Medium</option>
                      <option value="600">Semibold</option>
                      <option value="700">Bold</option>
                    </Select>
                  </label>
                </div>

                <div className={styles.metricGrid2}>
                  <label className={styles.metricTileRow}>
                    <span className={styles.metricLabel}>{isZh ? "内边距" : "Padding"}</span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      className={`${styles.metricInput} ${styles.metricInputRight}`}
                      value={styleDraft.padding}
                      onChange={(event) => {
                        void handleApplyStylePatch({ padding: event.target.value });
                      }}
                    />
                  </label>
                  <label className={styles.metricTileRow}>
                    <span className={styles.metricLabel}>{isZh ? "圆角" : "Radius"}</span>
                    <input
                      type="number"
                      min={0}
                      max={999}
                      className={`${styles.metricInput} ${styles.metricInputRight}`}
                      value={styleDraft.borderRadius}
                      onChange={(event) => {
                        void handleApplyStylePatch({ borderRadius: event.target.value });
                      }}
                    />
                  </label>
                </div>

                <div className={styles.swatchFooter}>
                  <span className={styles.metricLabel}>{isZh ? "文字与容器配色" : "Color"}</span>
                  <div className={styles.swatchGroup}>
                    {PRESET_SWATCHES.map((swatch) => {
                      const swatchLabel = isZh ? swatch.labelZh : swatch.labelEn;
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          className={`${styles.swatchDot} loom-tooltip ${swatch.id === "lavender" ? styles.swatchLavender : swatch.id === "white" ? styles.swatchWhite : ""} ${activeSwatchColor === swatch.color ? styles.swatchDotActive : ""}`}
                          style={
                            swatch.id === "obsidian" || swatch.id === "mist"
                              ? { background: swatch.color }
                              : undefined
                          }
                          data-tooltip={swatchLabel}
                          aria-label={swatchLabel}
                          onClick={() => {
                            if (selected.anchor.kind === "text") {
                              void handleApplyStylePatch({ color: swatch.color });
                            } else {
                              void handleApplyStylePatch({ backgroundColor: swatch.color });
                            }
                          }}
                        />
                      );
                    })}
                    <input
                      type="color"
                      className={`${styles.colorInput} loom-tooltip`}
                      data-tooltip={isZh ? "自定义颜色" : "Custom color"}
                      aria-label={isZh ? "自定义颜色" : "Custom color"}
                      value={activeSwatchColor}
                      onChange={(event) => {
                        if (selected.anchor.kind === "text") {
                          void handleApplyStylePatch({ color: event.target.value.toUpperCase() });
                        } else {
                          void handleApplyStylePatch({
                            backgroundColor: event.target.value.toUpperCase(),
                          });
                        }
                      }}
                    />
                  </div>
                </div>
              </section>
            )}

            {/* 2B. 元素层级浮层（严格对齐 html (17).html） */}
            {subPanel === "layers" && (
              <section className={styles.popover} aria-label={isZh ? "元素层级" : "Element layers"}>
                <div className={`${styles.panelHeader} ${styles.panelHeaderBordered}`}>
                  <span className={styles.panelTitle}>{isZh ? "元素层级" : "Layers"}</span>
                  <span className={styles.panelMono}>
                    {isZh ? `DOM · ${layerItems.length} 层` : `DOM · ${layerItems.length}`}
                  </span>
                </div>
                <div className={styles.layerList}>
                  {layerItems.map((item, idx) => (
                    <button
                      key={`${item.tag}-${idx}`}
                      type="button"
                      className={`${styles.layerRow} ${item.selected ? styles.layerRowSelected : ""}`}
                      style={{ paddingLeft: `${8 + item.depth * 14}px` }}
                      onClick={() => selectElement(item.element, true)}
                    >
                      <span className={styles.layerRowLeft}>
                        {item.kind === "text" ? (
                          <Type size={13} strokeWidth={1.75} />
                        ) : item.kind === "image" ? (
                          <ImageIcon size={13} strokeWidth={1.75} />
                        ) : (
                          <Square size={13} strokeWidth={1.75} />
                        )}
                        <span className={styles.layerRowLabel}>{item.label}</span>
                      </span>
                      {item.selected ? (
                        <span className={styles.layerSelectedTag}>
                          {isZh ? "已选" : "Selected"}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {subPanel === "regenerate" && (
              <div className={styles.popover}>
                <form
                  className={styles.promptForm}
                  onSubmit={(event) => {
                    void handleSubmitPrompt(event, "regenerate-image");
                  }}
                >
                  <textarea
                    className={styles.promptInput}
                    value={promptValue}
                    autoFocus
                    disabled={busy}
                    placeholder={copy.webRegenPlaceholder}
                    onChange={(event) => setPromptValue(event.target.value)}
                  />
                  <div className={styles.promptFooter}>
                    <span className={styles.selectorHint} title={selected.anchor.selector}>
                      {selected.anchor.selector}
                    </span>
                    <div className={styles.promptActions}>
                      <button
                        type="button"
                        className={styles.ghostAction}
                        onClick={() => setSubPanel("none")}
                      >
                        {copy.webCancel}
                      </button>
                      <button type="submit" className={styles.primaryAction} disabled={busy}>
                        {copy.webApply}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}

            {subPanel === "url" && (
              <section className={styles.popover} aria-label={isZh ? "URL 换图" : "Image URL"}>
                <div className={styles.panelHeader}>
                  <span className={styles.panelTitle}>{isZh ? "URL 换图" : "Image URL"}</span>
                </div>
                <form
                  className={styles.promptForm}
                  onSubmit={(event) => {
                    void handleReplaceImageUrl(event);
                  }}
                >
                  <input
                    type="url"
                    className={styles.urlInput}
                    value={urlValue}
                    autoFocus
                    disabled={busy}
                    placeholder={isZh ? "粘贴图片链接（https://…）" : "Paste image URL (https://…)"}
                    onChange={(event) => setUrlValue(event.target.value)}
                  />
                  <div className={styles.promptFooter}>
                    <span className={styles.selectorHint} title={selected.anchor.selector}>
                      {selected.anchor.selector}
                    </span>
                    <div className={styles.promptActions}>
                      <button
                        type="button"
                        className={styles.ghostAction}
                        onClick={() => setSubPanel("none")}
                      >
                        {copy.webCancel}
                      </button>
                      <button
                        type="submit"
                        className={styles.primaryAction}
                        disabled={busy || !urlValue.trim()}
                      >
                        {copy.webApply}
                      </button>
                    </div>
                  </div>
                </form>
              </section>
            )}
          </div>
        </>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className={styles.hiddenInput}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleImageFileSelected(file);
        }}
      />
    </div>
  );
}
