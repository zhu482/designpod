import { EdgelessEditorBlockSpecs } from "@blocksuite/blocks";
import { EdgelessEditor } from "@blocksuite/presets";
import { type Doc, Job, Text } from "@blocksuite/store";
import { isZhLocale } from "../locale-utils";
import {
  base64ToBlob,
  blobToBase64,
  captureReasoningSnapshotPng,
  extractReasoningAiContext,
  type LoomReasoningFileEnvelope,
  type LoomReasoningStats,
  parseReasoningFileEnvelope,
  REASONING_PREVIEW_VERSION,
} from "./reasoning-translator";
import {
  createBlocksuiteCollection,
  createHostThemeBridge,
  dispatchReasoningSaved,
  ensureBlocksuiteEffects,
  reasoningAiContextPath,
  reasoningDisplayName,
  reasoningPreviewPngPath,
  reasoningSelectionAiContextPath,
  reasoningSelectionPreviewPngPath,
} from "./runtime";

export interface ReasoningAiExportPayload {
  title: string;
  markdown: string;
  stats: LoomReasoningStats;
  pngFile: File | null;
  previewPngPath: string;
  aiContextPath: string;
  tagRefId: string;
  selectedOnly: boolean;
  selectedCount: number;
}

export interface MountBlocksuiteReasoningOptions {
  agentId: string;
  filePath: string;
  initialRawContent: string;
  onWriteTextFile: (path: string, text: string) => Promise<void>;
  onWriteBase64File: (path: string, base64: string) => Promise<void>;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  onStatsChange?: (stats: LoomReasoningStats, markdown: string) => void;
  onSelectionCountChange?: (count: number) => void;
  locale?: string | null;
}

export interface BlocksuiteReasoningHandle {
  flushSave: () => Promise<void>;
  exportForAi: (scope?: "all" | "selection") => Promise<ReasoningAiExportPayload>;
  getAiMarkdown: () => string;
  unmount: () => void;
}

function createFreshReasoningDoc(collection: ReturnType<typeof createBlocksuiteCollection>, title: string): Doc {
  const doc = collection.createDoc();
  doc.load();
  const rootId = doc.addBlock("affine:page", { title: new Text(title) });
  doc.addBlock("affine:surface", {}, rootId);
  return doc;
}

async function loadReasoningDoc(
  collection: ReturnType<typeof createBlocksuiteCollection>,
  filePath: string,
  initialRawContent: string,
  locale?: string | null,
): Promise<{
  doc: Doc;
  title: string;
  initialAssets: Map<string, { mimeType: string; base64: string }>;
  initialPreviewPath?: string;
  initialPreviewVersion?: number;
}> {
  const fallbackTitle = reasoningDisplayName(filePath, locale);
  const envelope = parseReasoningFileEnvelope(initialRawContent, filePath, locale);
  const initialAssets = new Map<string, { mimeType: string; base64: string }>();

  if (envelope) {
    try {
      const job = new Job({ collection });
      if (envelope.assets) {
        for (const [assetId, asset] of Object.entries(envelope.assets)) {
          if (asset?.base64) {
            initialAssets.set(assetId, { mimeType: asset.mimeType, base64: asset.base64 });
            job.assets.set(assetId, base64ToBlob(asset.base64, asset.mimeType));
          }
        }
      }
      const restored = await job.snapshotToDoc(envelope.snapshot);
      if (restored) {
        restored.load();
        if (restored.getBlocksByFlavour("affine:surface").length === 0 && restored.root) {
          restored.addBlock("affine:surface", {}, restored.root.id);
        }
        const rawTitle = envelope.title?.trim() ?? "";
        const normalizedTitle =
          !rawTitle || /^canvas-(basic-)?(sketch|reasoning)-[a-z0-9-]+$/i.test(rawTitle) ? fallbackTitle : rawTitle;
        return {
          doc: restored,
          title: normalizedTitle,
          initialAssets,
          ...(envelope.previewPngPath ? { initialPreviewPath: envelope.previewPngPath } : {}),
          ...(typeof envelope.previewVersion === "number" ? { initialPreviewVersion: envelope.previewVersion } : {}),
        };
      }
    } catch {
      // Fall back to fresh board if snapshot schema is corrupted.
    }
  }

  return { doc: createFreshReasoningDoc(collection, fallbackTitle), title: fallbackTitle, initialAssets };
}

type EdgelessRootWithSelection = HTMLElement & {
  gfx?: {
    selection?: {
      selectedIds?: string[];
      selectedElements?: Array<{ id: string }>;
      slots?: {
        updated?: {
          on?: (cb: () => void) => { dispose: () => void };
        };
      };
    };
  };
};

function findEdgelessRoot(editor: EdgelessEditor | null): EdgelessRootWithSelection | null {
  if (!editor?.host) return null;
  try {
    return editor.host.querySelector("affine-edgeless-root") as EdgelessRootWithSelection | null;
  } catch {
    return null;
  }
}

function readSelectedElementIds(editor: EdgelessEditor | null): Set<string> {
  const ids = new Set<string>();
  const edgelessRoot = findEdgelessRoot(editor);
  if (!edgelessRoot) return ids;
  try {
    const selection = edgelessRoot.gfx?.selection;
    if (Array.isArray(selection?.selectedIds)) {
      for (const id of selection.selectedIds) ids.add(id);
    } else if (Array.isArray(selection?.selectedElements)) {
      for (const item of selection.selectedElements) {
        if (item?.id) ids.add(item.id);
      }
    }
  } catch {
    // Selection query is best-effort.
  }
  return ids;
}

const AUTO_SAVE_DEBOUNCE_MS = 1800;

export function mountBlocksuiteReasoningEditor(
  container: HTMLElement,
  options: MountBlocksuiteReasoningOptions,
): BlocksuiteReasoningHandle {
  ensureBlocksuiteEffects();

  const root = document.createElement("div");
  root.className = "loom-bs-root";
  const mount = document.createElement("div");
  mount.className = "loom-bs-reasoning-mount";
  root.appendChild(mount);
  container.innerHTML = "";
  container.appendChild(root);

  const themeBridge = createHostThemeBridge(root);
  const collection = createBlocksuiteCollection();
  const previewPngPath = reasoningPreviewPngPath(options.filePath);
  const aiContextPath = reasoningAiContextPath(options.filePath);

  let disposed = false;
  let currentDoc: Doc | null = null;
  let currentTitle = reasoningDisplayName(options.filePath, options.locale);
  let editor: EdgelessEditor | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastEditAt = 0;
  let lastSaveState: "idle" | "saving" | "saved" | "error" = "idle";
  let lastSelectionCount = 0;
  let latestMarkdown = "";
  let knownPreviewPath: string | undefined;
  let knownPreviewVersion: number | undefined;
  let dirty = false;
  let previewDirty = false;
  let isPointerDown = false;
  let isSaving = false;
  let queuedSave = false;
  let queuedCaptureImage = false;
  let docCleanup: (() => void) | null = null;
  let selectionCleanup: (() => void) | null = null;
  const assetBase64Cache = new Map<string, { mimeType: string; base64: string }>();

  const emitSaveState = (next: "idle" | "saving" | "saved" | "error") => {
    if (lastSaveState === next) return;
    lastSaveState = next;
    options.onSaveStateChange?.(next);
  };

  const syncSelectionCount = () => {
    if (disposed || !editor) return;
    const count = readSelectedElementIds(editor).size;
    if (count !== lastSelectionCount) {
      lastSelectionCount = count;
      options.onSelectionCountChange?.(count);
    }
  };

  const serializeAndSave = async (captureImage = false, allowWhenDisposed = false): Promise<void> => {
    if ((!allowWhenDisposed && disposed) || !currentDoc) return;
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }

    // Single-flight guard: never stack concurrent snapshot/PNG exports on the main thread.
    if (isSaving) {
      queuedSave = true;
      queuedCaptureImage = queuedCaptureImage || captureImage;
      return;
    }

    isSaving = true;
    dirty = false;
    if (!disposed) emitSaveState("saving");

    try {
      const job = new Job({ collection: currentDoc.collection });
      const snapshot = job.docToSnapshot(currentDoc);
      if (!snapshot) {
        if (!disposed) emitSaveState("error");
        return;
      }

      const assets: Record<string, { mimeType: string; base64: string }> = {};
      for (const [assetId, blob] of job.assets.entries()) {
        const cached = assetBase64Cache.get(assetId);
        if (cached) {
          assets[assetId] = cached;
          continue;
        }
        if (blob.size <= 8 * 1024 * 1024) {
          const encoded = {
            mimeType: blob.type || "application/octet-stream",
            base64: await blobToBase64(blob),
          };
          assetBase64Cache.set(assetId, encoded);
          assets[assetId] = encoded;
        }
      }

      const extracted = extractReasoningAiContext(currentDoc, {
        title: currentTitle,
        locale: options.locale,
      });
      latestMarkdown = extracted.markdown;
      if (!disposed) {
        options.onStatsChange?.(extracted.stats, extracted.markdown);
      }

      let previewUpdated = false;
      if (captureImage && editor) {
        const png = await captureReasoningSnapshotPng(editor, {
          selectedOnly: false,
          locale: options.locale,
        });
        if (png) {
          await options.onWriteBase64File(previewPngPath, png.base64);
          knownPreviewPath = previewPngPath;
          knownPreviewVersion = REASONING_PREVIEW_VERSION;
          previewUpdated = true;
          previewDirty = false;
        }
      }

      const updatedAt = new Date().toISOString();
      const envelope: LoomReasoningFileEnvelope = {
        format: "loom-reasoning-v1",
        title: extracted.title,
        updatedAt,
        snapshot,
        ...(Object.keys(assets).length > 0 ? { assets } : {}),
        aiContextMarkdown: extracted.markdown,
        ...(knownPreviewPath ? { previewPngPath: knownPreviewPath } : {}),
        ...(knownPreviewVersion ? { previewVersion: knownPreviewVersion } : {}),
        aiContextPath,
        stats: extracted.stats,
      };

      await Promise.all([
        options.onWriteTextFile(options.filePath, `${JSON.stringify(envelope)}\n`),
        options.onWriteTextFile(aiContextPath, `${extracted.markdown}\n`),
      ]);

      if (!disposed) {
        emitSaveState("saved");
      }
      dispatchReasoningSaved({
        agentId: options.agentId,
        path: options.filePath,
        previewPngPath: knownPreviewPath ?? previewPngPath,
        previewUpdated,
        aiContextPath,
        updatedAt,
        stats: extracted.stats,
      });
    } catch {
      if (!disposed) emitSaveState("error");
    } finally {
      isSaving = false;
      if (!disposed && queuedSave) {
        const nextCapture = queuedCaptureImage;
        queuedSave = false;
        queuedCaptureImage = false;
        void serializeAndSave(nextCapture);
      }
    }
  };

  // O(1) coalesced debounce: avoids clearTimeout/setTimeout churn during 120fps drag & brush strokes.
  const tickSaveTimer = () => {
    saveTimer = undefined;
    if (disposed || !dirty) return;
    const elapsed = performance.now() - lastEditAt;
    if (isPointerDown || elapsed < AUTO_SAVE_DEBOUNCE_MS) {
      saveTimer = setTimeout(tickSaveTimer, isPointerDown ? 600 : AUTO_SAVE_DEBOUNCE_MS - elapsed + 40);
      return;
    }
    // Capture our fast direct Canvas 2D composite PNG (~8ms, zero html2canvas) once editing has settled.
    void serializeAndSave(previewDirty);
  };

  const scheduleSave = () => {
    if (disposed) return;
    dirty = true;
    previewDirty = true;
    lastEditAt = performance.now();
    emitSaveState("saving");
    if (saveTimer === undefined) {
      saveTimer = setTimeout(tickSaveTimer, AUTO_SAVE_DEBOUNCE_MS);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void serializeAndSave(true);
    }
  };
  const onPointerDown = () => {
    isPointerDown = true;
  };
  const onPointerUp = () => {
    isPointerDown = false;
    requestAnimationFrame(syncSelectionCount);
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden" && (dirty || previewDirty) && currentDoc) {
      void serializeAndSave(previewDirty);
    }
  };
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("pointerdown", onPointerDown, { passive: true });
  root.addEventListener("pointerup", onPointerUp, { passive: true });
  root.addEventListener("pointercancel", onPointerUp, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange);

  void loadReasoningDoc(collection, options.filePath, options.initialRawContent, options.locale).then(
    ({ doc, title, initialAssets, initialPreviewPath, initialPreviewVersion }) => {
      if (disposed) {
        try {
          doc.dispose();
        } catch {
          // Best-effort cleanup.
        }
        return;
      }
      currentDoc = doc;
      currentTitle = title;
      knownPreviewPath = initialPreviewPath;
      knownPreviewVersion = initialPreviewVersion;
      for (const [k, v] of initialAssets) {
        assetBase64Cache.set(k, v);
      }

      const extracted = extractReasoningAiContext(doc, { title, locale: options.locale });
      latestMarkdown = extracted.markdown;
      options.onStatsChange?.(extracted.stats, extracted.markdown);

      const onUpdate = () => scheduleSave();
      doc.spaceDoc.on("update", onUpdate);
      const sub = doc.slots.blockUpdated.on(() => scheduleSave());
      docCleanup = () => {
        doc.spaceDoc.off("update", onUpdate);
        sub.dispose();
      };

      editor = new EdgelessEditor();
      editor.specs = [...EdgelessEditorBlockSpecs, themeBridge.extension];
      editor.doc = doc;
      mount.innerHTML = "";
      mount.appendChild(editor);

      requestAnimationFrame(() => {
        if (disposed) return;
        const edgelessRoot = findEdgelessRoot(editor);
        const selSub = edgelessRoot?.gfx?.selection?.slots?.updated?.on?.(() => {
          syncSelectionCount();
        });
        if (selSub) {
          selectionCleanup = () => selSub.dispose();
        }
        // Automatically upgrade legacy or missing PNG previews once after mount.
        if (extracted.hasContent && (!initialPreviewPath || initialPreviewVersion !== REASONING_PREVIEW_VERSION)) {
          setTimeout(() => {
            if (!disposed && !isPointerDown) {
              void serializeAndSave(true);
            }
          }, 500);
        }
      });
    },
  );

  const exportForAi = async (scope: "all" | "selection" = "all"): Promise<ReasoningAiExportPayload> => {
    const selectedIds = scope === "selection" ? readSelectedElementIds(editor) : new Set<string>();
    const useSelection = scope === "selection" && selectedIds.size > 0;

    // Persist latest state + full PNG snapshot on demand when sending to AI
    await serializeAndSave(true);

    const extracted = currentDoc
      ? extractReasoningAiContext(currentDoc, {
          title: currentTitle,
          locale: options.locale,
          ...(useSelection ? { selectedIds } : {}),
        })
      : {
          title: currentTitle,
          markdown:
            latestMarkdown ||
            (isZhLocale(options.locale)
              ? `# 白板：${currentTitle}\n\n（当前白板暂无内容）`
              : `# Whiteboard: ${currentTitle}\n\n(No content on this whiteboard yet)`),
          stats: { notes: 0, mindmaps: 0, shapes: 0, connectors: 0, frames: 0, links: 0, attachments: 0, drawings: 0 },
          hasContent: false,
        };

    let pngFile: File | null = null;
    let outPreviewPngPath = previewPngPath;
    let outAiContextPath = aiContextPath;
    let tagRefId = options.filePath;

    if (useSelection) {
      const selKey = Date.now().toString(36);
      outPreviewPngPath = reasoningSelectionPreviewPngPath(options.filePath, selKey);
      outAiContextPath = reasoningSelectionAiContextPath(options.filePath, selKey);
      tagRefId = `${options.filePath}#sel=${selKey}`;

      await options.onWriteTextFile(outAiContextPath, `${extracted.markdown}\n`);
      if (editor) {
        const captured = await captureReasoningSnapshotPng(editor, {
          selectedOnly: true,
          locale: options.locale,
        });
        if (captured) {
          await options.onWriteBase64File(outPreviewPngPath, captured.base64);
          const safeName = `${extracted.title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "reasoning"}-selection.png`;
          pngFile = new File([captured.blob], safeName, { type: "image/png" });
        }
      }
    } else if (editor) {
      const captured = await captureReasoningSnapshotPng(editor, {
        selectedOnly: false,
        locale: options.locale,
      });
      if (captured) {
        await options.onWriteBase64File(previewPngPath, captured.base64);
        const safeName = `${extracted.title.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_") || "reasoning"}.png`;
        pngFile = new File([captured.blob], safeName, { type: "image/png" });
      }
    }

    return {
      title: extracted.title,
      markdown: extracted.markdown,
      stats: extracted.stats,
      pngFile,
      previewPngPath: outPreviewPngPath,
      aiContextPath: outAiContextPath,
      tagRefId,
      selectedOnly: useSelection,
      selectedCount: selectedIds.size,
    };
  };

  return {
    flushSave: () => serializeAndSave(true),
    exportForAi,
    getAiMarkdown: () => latestMarkdown,
    unmount: () => {
      const docToDispose = currentDoc;
      const shouldFlush = (dirty || previewDirty) && Boolean(docToDispose);
      const flushPromise = shouldFlush ? serializeAndSave(previewDirty, true) : Promise.resolve();

      disposed = true;
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
      }
      root.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointerup", onPointerUp);
      root.removeEventListener("pointercancel", onPointerUp);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      selectionCleanup?.();
      selectionCleanup = null;
      docCleanup?.();
      docCleanup = null;
      themeBridge.dispose();

      // Defer tearing down editor/doc until any final unmount flush captures its snapshot,
      // then explicitly dispose BlockSuite Doc + Collection to prevent DOM & memory leaks.
      void flushPromise.finally(() => {
        editor?.remove();
        editor = null;
        root.remove();
        assetBase64Cache.clear();
        if (docToDispose) {
          try {
            collection.removeDoc(docToDispose.id);
          } catch {
            // Ignore already-removed doc.
          }
          try {
            docToDispose.dispose();
          } catch {
            // Ignore already-disposed doc.
          }
        }
        currentDoc = null;
      });
    },
  };
}
