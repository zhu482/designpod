import {
  defaultBlockMarkdownAdapterMatchers,
  MarkdownAdapter,
  PageEditorBlockSpecs,
} from "@blocksuite/blocks";
import { DocTitle, PageEditor } from "@blocksuite/presets";
import { type Doc, Job, Text } from "@blocksuite/store";
import { pickLocaleText } from "../locale-utils";
import {
  createBlocksuiteCollection,
  createHostThemeBridge,
  ensureBlocksuiteEffects,
} from "./runtime";

export interface MountBlocksuiteDocOptions {
  filePath: string;
  initialMarkdown: string;
  onSaveMarkdown: (markdown: string) => Promise<void> | void;
  onWriteBase64File?: ((path: string, base64: string) => Promise<unknown>) | undefined;
  resolveAssetUrl?: ((relPath: string) => string) | undefined;
  onSaveStateChange?: (state: "idle" | "saving" | "saved" | "error") => void;
  locale?: string | null;
}

export interface BlocksuiteDocHandle {
  getMarkdown: () => Promise<string>;
  updateExternalMarkdown: (markdown: string) => Promise<void>;
  flushSave: () => Promise<void>;
  unmount: () => void;
}

function titleFromPath(filePath: string, locale?: string | null): string {
  const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath;
  const stem = leaf.replace(/\.(md|markdown)$/i, "");
  if (!stem || /^(canvas-)?basic-(text|sketch|page|storyboard|video)-[a-z0-9-]+$/i.test(stem)) {
    return pickLocaleText(locale, "未命名文档", "Untitled");
  }
  return stem;
}

function normalizeMarkdownForCompare(raw: string): string {
  return raw.replace(/\r\n/g, "\n").trim();
}

function buildFallbackDocFromMarkdown(
  collection: ReturnType<typeof createBlocksuiteCollection>,
  title: string,
  markdown: string,
): Doc {
  const doc = collection.createDoc();
  doc.load();
  const rootId = doc.addBlock("affine:page", { title: new Text(title) });
  doc.addBlock("affine:surface", {}, rootId);
  const noteId = doc.addBlock("affine:note", {}, rootId);
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let added = 0;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hMatch) {
      const level = Math.min(6, hMatch[1]?.length ?? 1);
      const headingTypes = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
      const headingType = headingTypes[level - 1] ?? "h1";
      doc.addBlock("affine:paragraph", { type: headingType, text: new Text(hMatch[2] ?? "") }, noteId);
      added += 1;
      continue;
    }
    const todoMatch = /^[-*]\s+\[( |x|X)\]\s+(.+)$/.exec(line);
    if (todoMatch) {
      doc.addBlock(
        "affine:list",
        { type: "todo", checked: todoMatch[1]?.toLowerCase() === "x", text: new Text(todoMatch[2] ?? "") },
        noteId,
      );
      added += 1;
      continue;
    }
    const bulletMatch = /^[-*+]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      doc.addBlock("affine:list", { type: "bulleted", text: new Text(bulletMatch[1] ?? "") }, noteId);
      added += 1;
      continue;
    }
    const numMatch = /^\d+\.\s+(.+)$/.exec(line);
    if (numMatch) {
      doc.addBlock("affine:list", { type: "numbered", text: new Text(numMatch[1] ?? "") }, noteId);
      added += 1;
      continue;
    }
    const quoteMatch = /^>\s+(.+)$/.exec(line);
    if (quoteMatch) {
      doc.addBlock("affine:paragraph", { type: "quote", text: new Text(quoteMatch[1] ?? "") }, noteId);
      added += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      doc.addBlock("affine:divider", {}, noteId);
      added += 1;
      continue;
    }
    doc.addBlock("affine:paragraph", { text: new Text(line) }, noteId);
    added += 1;
  }
  if (added === 0) {
    doc.addBlock("affine:paragraph", {}, noteId);
  }
  return doc;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function inferAssetExt(blob: Blob, rawPath: string): string {
  const mime = (blob.type || "").toLowerCase();
  if (mime.includes("png")) return "png";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("svg")) return "svg";
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(rawPath.trim());
  return extMatch?.[1]?.toLowerCase() ?? "png";
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function importMarkdownToDoc(
  collection: ReturnType<typeof createBlocksuiteCollection>,
  filePath: string,
  markdown: string,
  resolveAssetUrl?: (relPath: string) => string,
  locale?: string | null,
): Promise<Doc> {
  const fallbackTitle = titleFromPath(filePath, locale);
  const trimmed = markdown.replace(/\r\n/g, "\n").trim();

  if (!trimmed) {
    return buildFallbackDocFromMarkdown(collection, fallbackTitle, "");
  }

  // Extract optional leading H1 as the BlockSuite page title so it renders naturally at the top
  let pageTitle = fallbackTitle;
  let bodyMarkdown = trimmed;
  const leadingH1 = /^#\s+([^\n]+)(?:\n+([\s\S]*))?$/.exec(trimmed);
  if (leadingH1) {
    pageTitle = (leadingH1[1] ?? fallbackTitle).trim() || fallbackTitle;
    bodyMarkdown = (leadingH1[2] ?? "").trim();
  }

  if (!bodyMarkdown) {
    return buildFallbackDocFromMarkdown(collection, pageTitle, "");
  }

  try {
    const job = new Job({ collection });
    if (resolveAssetUrl) {
      const imageUrls = new Set<string>();
      const imgRegex = /!\[[^\]]*\]\((?:<([^>\n]+)>|([^)\s]+))\)/g;
      for (let match = imgRegex.exec(bodyMarkdown); match; match = imgRegex.exec(bodyMarkdown)) {
        const rawUrl = (match[1] ?? match[2] ?? "").trim();
        if (rawUrl && !/^(?:https?:|data:|blob:)/i.test(rawUrl)) {
          imageUrls.add(rawUrl);
        }
      }
      await Promise.all(
        Array.from(imageUrls).map(async (relPath) => {
          try {
            const res = await fetch(resolveAssetUrl(relPath), { credentials: "include" });
            if (!res.ok) return;
            const rawBlob = await res.blob();
            const fileName = relPath.split("/").at(-1) || "image.png";
            const file = new File([rawBlob], fileName, { type: rawBlob.type || "image/png" });
            const blobId = `loom-${relPath.replace(/[^a-zA-Z0-9_-]/g, "_").slice(-48)}`;
            job.assetsManager.getAssets().set(blobId, file);
            job.assetsManager.getPathBlobIdMap().set(relPath, blobId);
            await job.assetsManager.writeToBlob(blobId);
          } catch {
            // Non-fatal: keep markdown link if image is missing
          }
        }),
      );
    }
    const adapter = new MarkdownAdapter(job, defaultBlockMarkdownAdapterMatchers);
    const snapshot = await adapter.toDocSnapshot({
      file: bodyMarkdown,
      assets: job.assetsManager,
    });
    if (snapshot) {
      snapshot.meta.title = pageTitle;
      const rootProps = snapshot.blocks?.props as Record<string, unknown> | undefined;
      if (rootProps) {
        rootProps.title = { "$blocksuite:internal:text$": true, delta: [{ insert: pageTitle }] };
      }
      const imported = await job.snapshotToDoc(snapshot);
      if (imported) {
        imported.load();
        if (imported.getBlocksByFlavour("affine:note").length === 0 && imported.root) {
          const noteId = imported.addBlock("affine:note", {}, imported.root.id);
          imported.addBlock("affine:paragraph", {}, noteId);
        }
        return imported;
      }
    }
  } catch {
    // Fall back to deterministic line parser if MarkdownAdapter encounters unusual syntax.
  }

  return buildFallbackDocFromMarkdown(collection, pageTitle, bodyMarkdown);
}

async function exportDocToMarkdown(
  doc: Doc,
  fallbackTitle: string,
  assetPersistence?: {
    savedBlobIds: Set<string>;
    onWriteBase64File?: ((path: string, base64: string) => Promise<unknown>) | undefined;
  },
): Promise<string> {
  const rootTitle = String((doc.root as unknown as { title?: { toString?: () => string } } | null)?.title?.toString?.() ?? "").trim();
  let body = "";
  try {
    const job = new Job({ collection: doc.collection });
    const snapshot = job.docToSnapshot(doc);
    if (snapshot) {
      const adapter = new MarkdownAdapter(job, defaultBlockMarkdownAdapterMatchers);
      const exported = await adapter.fromDocSnapshot({
        snapshot,
        assets: job.assetsManager,
      });
      body = exported.file.replace(/\r\n/g, "\n").trim();

      if (assetPersistence?.onWriteBase64File) {
        const assetsMap = job.assetsManager.getAssets();
        for (const [blobId, blob] of assetsMap.entries()) {
          if (!blob) continue;
          const rawName =
            blob instanceof File && blob.name
              ? blob.name
              : typeof (blob as { name?: unknown }).name === "string"
                ? ((blob as { name?: string }).name ?? "")
                : "";
          const safeId = blobId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "img";
          const ext = inferAssetExt(blob, rawName);
          const workspaceRelPath = `.loom/doc-assets/${safeId}.${ext}`;
          if (!assetPersistence.savedBlobIds.has(blobId)) {
            try {
              const base64 = await blobToBase64(blob);
              await assetPersistence.onWriteBase64File(workspaceRelPath, base64);
              assetPersistence.savedBlobIds.add(blobId);
            } catch {
              continue;
            }
          }
          // Replace all asset URL variants emitted by BlockSuite's ImageBlockMarkdownAdapter
          const baseNames = new Set<string>([
            rawName,
            rawName && !rawName.toLowerCase().endsWith(`.${ext}`) ? `${rawName}.${ext}` : "",
            `${blobId}.${ext}`,
            blobId,
          ]);
          for (const name of baseNames) {
            if (!name) continue;
            for (const candidate of [`assets/${name}`, name, encodeURI(`assets/${name}`)]) {
              const pattern = new RegExp(`\\((?:<)?${escapeRegExp(candidate)}(?:>)?\\)`, "g");
              body = body.replace(pattern, `(${workspaceRelPath})`);
            }
          }
        }
      }
    }
  } catch {
    // Fallback to plain block extraction
    const paragraphs = doc.getBlocksByFlavour("affine:paragraph").map((b) => {
      const m = b.model as unknown as { text?: { toString?: () => string } };
      return m.text?.toString?.() ?? "";
    });
    body = paragraphs.join("\n\n").trim();
  }

  const effectiveTitle = rootTitle || fallbackTitle;
  const bodyStartsWithSameH1 =
    effectiveTitle.length > 0 &&
    body.startsWith(`# ${effectiveTitle}`);

  if (effectiveTitle && !bodyStartsWithSameH1) {
    return body ? `# ${effectiveTitle}\n\n${body}\n` : `# ${effectiveTitle}\n`;
  }
  return body ? `${body}\n` : "";
}

export function mountBlocksuiteDocEditor(
  container: HTMLElement,
  options: MountBlocksuiteDocOptions,
): BlocksuiteDocHandle {
  ensureBlocksuiteEffects();

  const root = document.createElement("div");
  root.className = "loom-bs-root";
  const mount = document.createElement("div");
  mount.className = "loom-bs-doc-mount affine-page-viewport";
  root.appendChild(mount);
  container.innerHTML = "";
  container.appendChild(root);

  const themeBridge = createHostThemeBridge(root);
  const collection = createBlocksuiteCollection();
  const fallbackTitle = titleFromPath(options.filePath, options.locale);

  let disposed = false;
  let currentDoc: Doc | null = null;
  let docTitle: DocTitle | null = null;
  let editor: PageEditor | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSavedNormalized = normalizeMarkdownForCompare(options.initialMarkdown);
  let lastSaveState: "idle" | "saving" | "saved" | "error" = "idle";
  let dirty = false;
  let isSaving = false;
  let queuedSave = false;
  let isApplyingExternal = false;
  let docCleanup: (() => void) | null = null;
  const savedBlobIds = new Set<string>();
  const assetPersistence = {
    savedBlobIds,
    onWriteBase64File: options.onWriteBase64File,
  };

  const emitSaveState = (next: "idle" | "saving" | "saved" | "error") => {
    if (lastSaveState === next) return;
    lastSaveState = next;
    options.onSaveStateChange?.(next);
  };

  const performSave = async (retryAttempt = 0) => {
    if (disposed || !currentDoc) return;
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (isSaving) {
      queuedSave = true;
      return;
    }
    isSaving = true;
    try {
      const markdown = await exportDocToMarkdown(currentDoc, fallbackTitle, assetPersistence);
      const normalized = normalizeMarkdownForCompare(markdown);
      if (!dirty && normalized === lastSavedNormalized) return;
      dirty = false;
      emitSaveState("saving");
      await options.onSaveMarkdown(markdown);
      lastSavedNormalized = normalized;
      if (!disposed) emitSaveState("saved");
    } catch (error) {
      dirty = true;
      if (!disposed && retryAttempt < 2) {
        const delayMs = retryAttempt === 0 ? 1200 : 2500;
        saveTimer = setTimeout(() => {
          saveTimer = undefined;
          void performSave(retryAttempt + 1);
        }, delayMs);
      } else {
        console.warn("[loom-doc] save failed:", error);
        if (!disposed) emitSaveState("error");
      }
    } finally {
      isSaving = false;
      if (!disposed && queuedSave) {
        queuedSave = false;
        void performSave();
      }
    }
  };

  const scheduleSave = () => {
    if (disposed || isApplyingExternal) return;
    dirty = true;
    emitSaveState("saving");
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      void performSave();
    }, 900);
  };

  const attachDoc = (doc: Doc) => {
    docCleanup?.();
    currentDoc = doc;
    const onSpaceUpdate = () => scheduleSave();
    doc.spaceDoc.on("update", onSpaceUpdate);
    const sub = doc.slots.blockUpdated.on(() => scheduleSave());
    docCleanup = () => {
      doc.spaceDoc.off("update", onSpaceUpdate);
      sub.dispose();
    };

    if (!editor) {
      docTitle = new DocTitle();
      docTitle.doc = doc;
      // Pressing Enter inside the standalone DocTitle should move focus into the first body paragraph.
      docTitle.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key !== "Enter" || event.isComposing || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        const editable = editor?.querySelector<HTMLElement>(
          "affine-paragraph [contenteditable='true'], rich-text [contenteditable='true'], [contenteditable='true']",
        );
        if (editable) {
          editable.focus();
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(editable);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
      });
      editor = new PageEditor();
      editor.hasViewport = false;
      editor.specs = [...PageEditorBlockSpecs, themeBridge.extension];
      editor.doc = doc;
      mount.innerHTML = "";
      mount.appendChild(docTitle);
      mount.appendChild(editor);
    } else {
      if (docTitle) docTitle.doc = doc;
      editor.doc = doc;
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void performSave();
    }
  };
  root.addEventListener("keydown", onKeyDown);

  void importMarkdownToDoc(collection, options.filePath, options.initialMarkdown, options.resolveAssetUrl, options.locale).then((doc) => {
    if (disposed) return;
    isApplyingExternal = true;
    try {
      attachDoc(doc);
    } finally {
      isApplyingExternal = false;
    }
  });

  return {
    getMarkdown: async () => {
      if (!currentDoc) return options.initialMarkdown;
      return exportDocToMarkdown(currentDoc, fallbackTitle, assetPersistence);
    },
    updateExternalMarkdown: async (nextMarkdown: string) => {
      if (disposed) return;
      const normalized = normalizeMarkdownForCompare(nextMarkdown);
      if (normalized === lastSavedNormalized) return;
      lastSavedNormalized = normalized;
      const nextDoc = await importMarkdownToDoc(collection, options.filePath, nextMarkdown, options.resolveAssetUrl, options.locale);
      if (disposed) return;
      isApplyingExternal = true;
      try {
        attachDoc(nextDoc);
      } finally {
        isApplyingExternal = false;
      }
    },
    flushSave: () => performSave(),
    unmount: () => {
      const docToDispose = currentDoc;
      const flushPromise = dirty && docToDispose ? performSave() : Promise.resolve();
      disposed = true;
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
      }
      root.removeEventListener("keydown", onKeyDown);
      docCleanup?.();
      docCleanup = null;
      themeBridge.dispose();
      void flushPromise.finally(() => {
        docTitle?.remove();
        docTitle = null;
        editor?.remove();
        editor = null;
        root.remove();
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
