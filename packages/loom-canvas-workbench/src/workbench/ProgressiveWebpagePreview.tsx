"use client";

import React from "react";
import { useCanvasLocale } from "../platform/canvas-locale";
import type { CardPolishingStatus, ProgressiveHtmlStreamEntry } from "./progressive-html-morph";
import {
  measureDocumentContentHeight,
  morphProgressiveDocument,
  PROGRESSIVE_IFRAME_SHELL_HTML,
  progressiveHtmlStreamStore,
} from "./progressive-html-morph";

const DEFAULT_WEB_DESIGN_WIDTH = 1440;
const DEFAULT_WEB_DESIGN_HEIGHT = 900;
const DECK_DESIGN_WIDTH = 1280;
const DECK_DESIGN_HEIGHT = 720;

export function useProgressiveHtmlStream(cardId: string): ProgressiveHtmlStreamEntry | undefined {
  return React.useSyncExternalStore(
    React.useCallback(
      (onStoreChange) => progressiveHtmlStreamStore.subscribe(cardId, onStoreChange),
      [cardId],
    ),
    React.useCallback(() => progressiveHtmlStreamStore.get(cardId), [cardId]),
    () => undefined,
  );
}

export function useCardPolishingStatus(cardId: string): CardPolishingStatus | undefined {
  return React.useSyncExternalStore(
    React.useCallback(
      (onStoreChange) => progressiveHtmlStreamStore.subscribePolishingStatus(cardId, onStoreChange),
      [cardId],
    ),
    React.useCallback(() => progressiveHtmlStreamStore.getPolishingStatus(cardId), [cardId]),
    () => undefined,
  );
}

/**
 * Flicker-free live progressive webpage/presentation preview powered by Idiomorph.
 * Mounts one persistent blank iframe shell and incrementally morphs streamed HTML blocks
 * and parallel background image slots into its live DOM without reloading `srcDoc`.
 */
export function ProgressiveWebpagePreview({
  html,
  imageSlots,
  title,
  presentation = false,
  viewportWidth = DEFAULT_WEB_DESIGN_WIDTH,
  onContentHeightChange,
}: {
  html: string;
  imageSlots: Readonly<Record<string, string>>;
  title?: string;
  presentation?: boolean;
  viewportWidth?: number;
  onContentHeightChange?: (naturalHeight: number) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const isZh = useCanvasLocale() === "zh-CN";
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const [frameReady, setFrameReady] = React.useState(false);
  React.useEffect(() => {
    const doc = frameRef.current?.contentDocument;
    if (doc && doc.readyState === "complete" && doc.body) {
      setFrameReady(true);
    }
  }, []);
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null);
  const [webHeight, setWebHeight] = React.useState<number>(DEFAULT_WEB_DESIGN_HEIGHT);
  const heightCbRef = React.useRef(onContentHeightChange);
  heightCbRef.current = onContentHeightChange;
  const lastReportedHeightRef = React.useRef<number>(DEFAULT_WEB_DESIGN_HEIGHT);
  const latestHtmlRef = React.useRef(html);
  latestHtmlRef.current = html;

  const foldHeight = presentation
    ? DECK_DESIGN_HEIGHT
    : viewportWidth <= 420
      ? 844
      : viewportWidth <= 900
        ? 1024
        : DEFAULT_WEB_DESIGN_HEIGHT;
  const designWidth = presentation ? DECK_DESIGN_WIDTH : viewportWidth;
  const designHeight = presentation ? DECK_DESIGN_HEIGHT : webHeight;

  React.useLayoutEffect(() => {
    const target = containerRef.current;
    if (!target) return;
    const measure = (width: number, height: number) => {
      const nextW = Math.round(width);
      const nextH = Math.round(height);
      if (nextW <= 0 || nextH <= 0) return;
      setSize((prev) =>
        prev && Math.abs(prev.width - nextW) <= 1 && Math.abs(prev.height - nextH) <= 1
          ? prev
          : { width: nextW, height: nextH },
      );
    };
    measure(target.clientWidth, target.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const hit = entries.find((item) => item.target === target);
      if (hit) measure(hit.contentRect.width, hit.contentRect.height);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const measureDocumentHeight = React.useCallback(
    (doc: Document) => {
      const rawHtml = latestHtmlRef.current;
      // Skip height updates while an author <style> block is still mid-stream/unclosed or
      // before any rendered content exists, so unstyled markup never inflates card height.
      const styleOpens = rawHtml.match(/<style\b/gi)?.length ?? 0;
      const styleCloses = rawHtml.match(/<\/style>/gi)?.length ?? 0;
      if (styleOpens > styleCloses) return;
      if (!doc.body || doc.body.children.length === 0) return;
      try {
        const clamped = measureDocumentContentHeight(doc, foldHeight, 16000);
        if (Math.abs(clamped - lastReportedHeightRef.current) <= 8) return;
        lastReportedHeightRef.current = clamped;
        setWebHeight((prev) => (Math.abs(prev - clamped) <= 8 ? prev : clamped));
        heightCbRef.current?.(clamped);
      } catch {
        // Ignore measurement errors during unload.
      }
    },
    [foldHeight],
  );

  React.useEffect(() => {
    if (!frameReady) return;
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    morphProgressiveDocument(doc, html, imageSlots, { foldHeight });

    if (!presentation) {
      const raf = requestAnimationFrame(() => measureDocumentHeight(doc));
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [frameReady, html, imageSlots, presentation, foldHeight, measureDocumentHeight]);

  // Keep streaming height synced when images load or fonts settle inside the live iframe,
  // coalesced to a single animation frame without ever resizing the iframe to probe.
  React.useEffect(() => {
    if (!frameReady || presentation || typeof ResizeObserver === "undefined") return;
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) return;
    let rafId = 0;
    const observer = new ResizeObserver(() => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measureDocumentHeight(doc);
      });
    });
    observer.observe(doc.body);
    return () => {
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [frameReady, presentation, measureDocumentHeight]);

  const scale =
    size && size.width > 0
      ? presentation
        ? Math.min(size.width / DECK_DESIGN_WIDTH, size.height / DECK_DESIGN_HEIGHT)
        : size.width / Math.max(1, designWidth)
      : 1;
  const left = size && presentation ? Math.round((size.width - DECK_DESIGN_WIDTH * scale) / 2) : 0;
  const top = size && presentation ? Math.round((size.height - DECK_DESIGN_HEIGHT * scale) / 2) : 0;

  return (
    <div
      ref={containerRef}
      data-loom-progressive-preview="true"
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        background: "#ffffff",
        contain: "layout paint",
      }}
    >
      <iframe
        ref={frameRef}
        srcDoc={PROGRESSIVE_IFRAME_SHELL_HTML}
        title={title || (isZh ? "正在实时生成预览" : "Generating live preview")}
        className="basic-output-live-preview nodrag nopan"
        sandbox="allow-scripts allow-same-origin"
        onLoad={() => setFrameReady(true)}
        style={{
          position: "absolute",
          width: designWidth,
          height: designHeight,
          maxWidth: "none",
          maxHeight: "none",
          border: 0,
          left: 0,
          top: 0,
          pointerEvents: "none",
          transform: `translate3d(${left}px, ${top}px, 0) scale(${scale})`,
          transformOrigin: "top left",
        }}
      />
    </div>
  );
}
