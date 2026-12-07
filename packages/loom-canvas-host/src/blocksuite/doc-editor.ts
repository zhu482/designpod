import {
  AffineFormatBarWidget,
  AffineSlashMenuWidget,
  convertToDatabase,
  DatabaseBlockDataSource,
  EmbedLinkedDocBlockConfigExtension,
  getInlineEditorByModel,
  insertLinkedNode,
  LinkedDocIcon,
  type LinkedMenuGroup,
  type LinkedMenuItem,
  NewDocIcon,
  NotificationExtension,
  PageEditorBlockSpecs,
  REFERENCE_NODE,
  RefNodeSlotsExtension,
  RefNodeSlotsProvider,
  toast,
} from "@blocksuite/blocks";
import { DocTitle, PageEditor } from "@blocksuite/presets";
import { type BlockModel, type Doc, type DocCollection, Job, Slice, Text } from "@blocksuite/store";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import {
  decodeLinkedDocPageId,
  encodeLinkedDocPageId,
  extractAttachmentAssetPathsFromMarkdown,
  extractLinkedDocPathsFromMarkdown,
  LOOM_DOC_LINK_BASE_URL,
  LoomMarkdownAdapter,
} from "./markdown-codec";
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
  listWorkspaceDocs?: (() => Promise<Array<{ path: string; title: string }>>) | undefined;
  onCreateLinkedDoc?:
    | ((input: { title: string; markdown: string }) => Promise<{ path: string; title: string } | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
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
  const extMatch = /\.([a-z0-9]{1,8})$/i.exec(rawPath.trim());
  if (extMatch?.[1]) {
    return extMatch[1].toLowerCase();
  }
  const mime = (blob.type || "").toLowerCase();
  if (mime.includes("png")) return "png";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("svg")) return "svg";
  if (mime.includes("pdf")) return "pdf";
  if (mime.includes("json")) return "json";
  if (mime.includes("csv")) return "csv";
  if (mime.includes("markdown")) return "md";
  if (mime.includes("plain")) return "txt";
  if (mime.includes("zip")) return "zip";
  return "bin";
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, "").trim();
}

function ensureLinkedStubDoc(
  collection: DocCollection,
  filePath: string,
  title: string,
  previewMarkdown?: string,
): string {
  const pageId = encodeLinkedDocPageId(filePath);
  const resolvedTitle = title.trim() || titleFromPath(filePath);
  const existing = collection.getDoc(pageId);
  if (existing) {
    try {
      collection.meta.setDocMeta(pageId, { title: resolvedTitle });
      if (existing.root) {
        existing.withoutTransact(() => {
          const pageRoot = existing.root as unknown as { title?: Text };
          if (pageRoot.title) {
            pageRoot.title.replace(0, pageRoot.title.length, resolvedTitle);
          }
        });
      }
    } catch {
      // Ignore metadata update failures on stub docs.
    }
    return pageId;
  }

  const stub = collection.createDoc({ id: pageId });
  stub.load(() => {
    const rootId = stub.addBlock("affine:page", { title: new Text(resolvedTitle) });
    stub.addBlock("affine:surface", {}, rootId);
    const noteId = stub.addBlock("affine:note", {}, rootId);
    const previewLine = (previewMarkdown ?? "")
      .replace(/^#\s+[^\n]+\n*/m, "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean);
    if (previewLine) {
      stub.addBlock("affine:paragraph", { text: new Text(stripHtmlTags(previewLine).slice(0, 140)) }, noteId);
    }
  });
  collection.meta.setDocMeta(pageId, { title: resolvedTitle });
  return pageId;
}

function openPromptModal(options: {
  title: string;
  message: string;
  autofill?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  abort?: AbortSignal;
}): Promise<string | null> {
  if (typeof document === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise<string | null>((resolve) => {
    let settled = false;
    const backdrop = document.createElement("div");
    backdrop.className = "loom-bs-modal-backdrop";

    const card = document.createElement("div");
    card.className = "loom-bs-modal-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const titleEl = document.createElement("h3");
    titleEl.className = "loom-bs-modal-title";
    titleEl.textContent = options.title;

    const descEl = document.createElement("p");
    descEl.className = "loom-bs-modal-desc";
    descEl.textContent = options.message;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "loom-bs-modal-input";
    input.value = options.autofill ?? "";
    input.placeholder = options.placeholder ?? "";

    const actions = document.createElement("div");
    actions.className = "loom-bs-modal-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "loom-bs-modal-btn";
    cancelBtn.textContent = options.cancelText ?? "取消";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "loom-bs-modal-btn loom-bs-modal-btn--primary";
    confirmBtn.textContent = options.confirmText ?? "确定";

    actions.append(cancelBtn, confirmBtn);
    card.append(titleEl, descEl, input, actions);
    backdrop.appendChild(card);

    const cleanup = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("keydown", onKeyDown, true);
      options.abort?.removeEventListener("abort", onAbort);
      backdrop.remove();
      resolve(value);
    };

    const onAbort = () => cleanup(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cleanup(null);
      } else if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        cleanup(input.value);
      }
    };

    cancelBtn.addEventListener("click", () => cleanup(null));
    confirmBtn.addEventListener("click", () => cleanup(input.value));
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) cleanup(null);
    });
    window.addEventListener("keydown", onKeyDown, true);
    options.abort?.addEventListener("abort", onAbort, { once: true });

    document.body.appendChild(backdrop);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

function openConfirmModal(options: {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  abort?: AbortSignal;
}): Promise<boolean> {
  if (typeof document === "undefined") {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const backdrop = document.createElement("div");
    backdrop.className = "loom-bs-modal-backdrop";

    const card = document.createElement("div");
    card.className = "loom-bs-modal-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const titleEl = document.createElement("h3");
    titleEl.className = "loom-bs-modal-title";
    titleEl.textContent = options.title;

    const descEl = document.createElement("p");
    descEl.className = "loom-bs-modal-desc";
    descEl.textContent = options.message;

    const actions = document.createElement("div");
    actions.className = "loom-bs-modal-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "loom-bs-modal-btn";
    cancelBtn.textContent = options.cancelText ?? "取消";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "loom-bs-modal-btn loom-bs-modal-btn--primary";
    confirmBtn.textContent = options.confirmText ?? "确定";

    actions.append(cancelBtn, confirmBtn);
    card.append(titleEl, descEl, actions);
    backdrop.appendChild(card);

    const cleanup = (confirmed: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("keydown", onKeyDown, true);
      options.abort?.removeEventListener("abort", onAbort);
      backdrop.remove();
      resolve(confirmed);
    };

    const onAbort = () => cleanup(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cleanup(false);
      } else if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        cleanup(true);
      }
    };

    cancelBtn.addEventListener("click", () => cleanup(false));
    confirmBtn.addEventListener("click", () => cleanup(true));
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) cleanup(false);
    });
    window.addEventListener("keydown", onKeyDown, true);
    options.abort?.addEventListener("abort", onAbort, { once: true });

    document.body.appendChild(backdrop);
    requestAnimationFrame(() => confirmBtn.focus());
  });
}

function ensureTrailingParagraph(doc: Doc, anchorModel: BlockModel): void {
  const parent = doc.getParent(anchorModel);
  if (!parent) return;
  const idx = parent.children.indexOf(anchorModel);
  const next = parent.children[idx + 1];
  if (!next) {
    doc.addBlock("affine:paragraph", {}, parent.id, idx + 1);
  }
}

function insertCleanDatabaseBlock(
  rootComponent: {
    doc: Doc;
    std: {
      command: {
        chain: () => {
          getSelectedModels: () => {
            run: () => [unknown, { selectedModels?: BlockModel[] }];
          };
        };
      };
    };
  },
  fallbackModel: BlockModel,
  viewType: "table" | "kanban",
  locale?: string | null,
): void {
  const doc = rootComponent.doc;
  const [, ctx] = rootComponent.std.command.chain().getSelectedModels().run();
  const targetModel = ctx.selectedModels?.[ctx.selectedModels.length - 1] ?? fallbackModel;
  const parent = doc.getParent(targetModel);
  if (!parent) return;
  const isZh = isZhLocale(locale);
  doc.captureSync();

  const insertIndex = parent.children.indexOf(targetModel) + 1;
  const dbIds = doc.addSiblingBlocks(targetModel, [{ flavour: "affine:database" }], "after");
  const dbId = dbIds[0];
  if (!dbId) return;
  const dbModel = doc.getBlock(dbId)?.model as unknown as ConstructorParameters<typeof DatabaseBlockDataSource>[0] & BlockModel;
  if (!dbModel) return;

  const dataSource = new DatabaseBlockDataSource(dbModel);
  // 1. Add Title column and temporary table view
  const existingCols = (dbModel as unknown as { columns: Array<{ id: string; type: string }> }).columns;
  if (existingCols.length === 0) {
    dataSource.propertyAdd("start", "title");
  }
  const titleCol = (dbModel as unknown as { columns: Array<{ id: string; type: string }> }).columns.find(
    (c) => c.type === "title",
  );
  if (titleCol) {
    dataSource.propertyNameSet(titleCol.id, isZh ? "事项" : "Task");
  }

  // 2. Add Status select column with 3 valid options (fixing upstream Task 4 undefined bug)
  const statusColId = dataSource.propertyAdd("end", "select");
  dataSource.propertyNameSet(statusColId, isZh ? "状态" : "Status");
  const statusOptions = [
    { id: `${dbId}_opt_1`, color: "var(--affine-tag-red)", value: isZh ? "待办" : "TODO" },
    { id: `${dbId}_opt_2`, color: "var(--affine-tag-blue)", value: isZh ? "进行中" : "In Progress" },
    { id: `${dbId}_opt_3`, color: "var(--affine-tag-green)", value: isZh ? "已完成" : "Done" },
  ];
  dataSource.propertyDataSet(statusColId, { options: statusOptions });

  // 3. Seed 3 starter rows matching the 3 valid status options
  const rowLabels = isZh ? ["事项 1", "事项 2", "事项 3"] : ["Task 1", "Task 2", "Task 3"];
  rowLabels.forEach((label, idx) => {
    const rowId = doc.addBlock("affine:paragraph", { text: new Text(label) }, dbId);
    dataSource.cellValueChange(rowId, statusColId, statusOptions[idx]!.id);
  });

  // 4. Create the requested view
  const viewId = dataSource.viewManager.viewAdd(viewType);
  if (viewId) {
    dataSource.viewDataUpdate(viewId, () => ({
      name: viewType === "kanban" ? (isZh ? "看板视图" : "Kanban View") : (isZh ? "表格视图" : "Table View"),
    }));
  }

  // Remove the initial empty trigger paragraph if it has no text
  if (targetModel.text && targetModel.text.length === 0 && targetModel.id !== dbId) {
    doc.deleteBlock(targetModel);
  } else {
    void insertIndex;
  }

  ensureTrailingParagraph(doc, dbModel);
}

async function importMarkdownToDoc(
  collection: ReturnType<typeof createBlocksuiteCollection>,
  filePath: string,
  markdown: string,
  options?: {
    resolveAssetUrl?: (relPath: string) => string;
    locale?: string | null;
    docTitleMap?: Map<string, string>;
  },
): Promise<Doc> {
  const fallbackTitle = titleFromPath(filePath, options?.locale);
  const trimmed = markdown.replace(/\r\n/g, "\n").trim();

  // Hydrate stub docs for every loom-doc:// reference in the markdown so chips & embed cards render with real titles
  for (const ref of extractLinkedDocPathsFromMarkdown(trimmed)) {
    const mappedTitle = options?.docTitleMap?.get(ref.filePath) || ref.titleHint || titleFromPath(ref.filePath, options?.locale);
    ensureLinkedStubDoc(collection, ref.filePath, mappedTitle);
  }

  if (!trimmed) {
    const doc = buildFallbackDocFromMarkdown(collection, fallbackTitle, "");
    doc.resetHistory();
    return doc;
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
    const doc = buildFallbackDocFromMarkdown(collection, pageTitle, "");
    doc.resetHistory();
    return doc;
  }

  try {
    const job = new Job({ collection });
    job.adapterConfigs.set("docLinkBaseUrl", LOOM_DOC_LINK_BASE_URL);
    if (options?.resolveAssetUrl) {
      const assetUrls = new Set<string>();
      const imgRegex = /!\[[^\]]*\]\((?:<([^>\n]+)>|([^)\s]+))\)/g;
      for (let match = imgRegex.exec(bodyMarkdown); match; match = imgRegex.exec(bodyMarkdown)) {
        const rawUrl = (match[1] ?? match[2] ?? "").trim();
        if (rawUrl && !/^(?:https?:|data:|blob:)/i.test(rawUrl)) {
          assetUrls.add(rawUrl);
        }
      }
      for (const relPath of extractAttachmentAssetPathsFromMarkdown(bodyMarkdown)) {
        assetUrls.add(relPath);
      }

      await Promise.all(
        Array.from(assetUrls).map(async (relPath) => {
          try {
            const res = await fetch(options.resolveAssetUrl!(relPath), { credentials: "include" });
            if (!res.ok) return;
            const rawBlob = await res.blob();
            const fileName = relPath.split("/").at(-1) || "asset.bin";
            const file = new File([rawBlob], fileName, { type: rawBlob.type || "application/octet-stream" });
            const blobId = `loom-${relPath.replace(/[^a-zA-Z0-9_-]/g, "_").slice(-48)}`;
            job.assetsManager.getAssets().set(blobId, file);
            job.assetsManager.getPathBlobIdMap().set(relPath, blobId);
            await job.assetsManager.writeToBlob(blobId);
          } catch {
            // Non-fatal: keep markdown link if asset is missing
          }
        }),
      );
    }

    const adapter = new LoomMarkdownAdapter(job);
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
        imported.resetHistory();
        return imported;
      }
    }
  } catch (err) {
    console.warn("[loom-doc] markdown adapter import fallback triggered:", err);
  }

  const fallbackDoc = buildFallbackDocFromMarkdown(collection, pageTitle, bodyMarkdown);
  fallbackDoc.resetHistory();
  return fallbackDoc;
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
  const job = new Job({ collection: doc.collection });
  job.adapterConfigs.set("docLinkBaseUrl", LOOM_DOC_LINK_BASE_URL);
  for (const meta of doc.collection.meta.docMetas) {
    if (meta.title) {
      job.adapterConfigs.set(`title:${meta.id}`, meta.title);
    }
  }

  const snapshot = job.docToSnapshot(doc);
  if (!snapshot) {
    throw new Error("Failed to capture BlockSuite document snapshot");
  }

  const adapter = new LoomMarkdownAdapter(job);
  const exported = await adapter.fromDocSnapshot({
    snapshot,
    assets: job.assetsManager,
  });
  let body = exported.file.replace(/\r\n/g, "\n").trim();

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
      const safeId = blobId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "asset";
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
      // Replace all asset URL variants emitted by BlockSuite Image & Attachment adapters
      const baseNames = new Set<string>([
        rawName,
        rawName && !rawName.toLowerCase().endsWith(`.${ext}`) ? `${rawName}.${ext}` : "",
        `${blobId}.${ext}`,
        blobId,
      ]);
      for (const name of baseNames) {
        if (!name) continue;
        for (const candidate of [`assets/${name}`, name, encodeURI(`assets/${name}`)]) {
          const pattern = new RegExp(`\\((?:<)?${escapeRegExp(candidate)}(?:>)?(\\s+["']loom-attachment["'])?\\)`, "g");
          body = body.replace(pattern, (_m, titleSuffix: string | undefined) =>
            titleSuffix ? `(${workspaceRelPath}${titleSuffix})` : `(${workspaceRelPath})`,
          );
        }
      }
    }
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

async function exportModelsSliceToMarkdown(
  doc: Doc,
  models: BlockModel[],
  fallbackTitle: string,
): Promise<string> {
  if (models.length === 0) return `# ${fallbackTitle}\n`;
  const job = new Job({ collection: doc.collection });
  job.adapterConfigs.set("docLinkBaseUrl", LOOM_DOC_LINK_BASE_URL);
  for (const meta of doc.collection.meta.docMetas) {
    if (meta.title) {
      job.adapterConfigs.set(`title:${meta.id}`, meta.title);
    }
  }
  const adapter = new LoomMarkdownAdapter(job);
  const blockSnapshots = models
    .map((m) => job.blockToSnapshot(m))
    .filter((snap): snap is NonNullable<typeof snap> => Boolean(snap));
  const slice: Slice = Slice.fromModels(doc, models);
  const exported = await adapter.fromSliceSnapshot({
    snapshot: {
      type: "slice",
      content: blockSnapshots,
      workspaceId: slice.workspaceId,
      pageId: doc.id,
    },
    assets: job.assetsManager,
  });
  const body = exported.file.replace(/\r\n/g, "\n").trim();
  return body ? `# ${fallbackTitle}\n\n${body}\n` : `# ${fallbackTitle}\n`;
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
  const isZh = isZhLocale(options.locale);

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
    const prevSavedNormalized = lastSavedNormalized;
    try {
      const markdown = await exportDocToMarkdown(currentDoc, fallbackTitle, assetPersistence);
      const normalized = normalizeMarkdownForCompare(markdown);
      if (normalized === lastSavedNormalized) {
        dirty = false;
        emitSaveState("saved");
        return;
      }
      dirty = false;
      // Update BEFORE onSaveMarkdown so any synchronous/reactive loom:document-saved feedback
      // recognizes this snapshot as our own save and does NOT re-import the live Yjs doc.
      lastSavedNormalized = normalized;
      emitSaveState("saving");
      await options.onSaveMarkdown(markdown);
      if (!disposed) emitSaveState("saved");
    } catch (error) {
      lastSavedNormalized = prevSavedNormalized;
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

  const openLinkedFilePath = (pageId: string) => {
    if (!options.onOpenLinkedDoc) return;
    const targetPath = decodeLinkedDocPageId(pageId);
    if (!targetPath) return;
    void performSave().finally(() => {
      void options.onOpenLinkedDoc?.(targetPath);
    });
  };

  const buildLinkedDocMenus = async (
    query: string,
    abort: () => void,
    _editorHost: unknown,
    inlineEditor: Parameters<typeof insertLinkedNode>[0]["inlineEditor"],
  ): Promise<LinkedMenuGroup[]> => {
    const groups: LinkedMenuGroup[] = [];
    const normalizedCurrent = options.filePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const docs = options.listWorkspaceDocs ? await options.listWorkspaceDocs() : [];
    const filteredDocs = docs.filter((item) => {
      const norm = item.path.replace(/\\/g, "/").replace(/^\/+/, "");
      if (norm === normalizedCurrent) return false;
      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      return item.title.toLowerCase().includes(q) || norm.toLowerCase().includes(q);
    });

    if (filteredDocs.length > 0) {
      groups.push({
        name: pickLocaleText(options.locale, "关联已有文档", "Link to Doc"),
        maxDisplay: 8,
        overflowText: pickLocaleText(
          options.locale,
          `还有 ${filteredDocs.length - 8} 篇文档`,
          `${filteredDocs.length - 8} more docs`,
        ),
        items: filteredDocs.map((item): LinkedMenuItem => ({
          key: item.path,
          name: item.title || titleFromPath(item.path, options.locale),
          icon: LinkedDocIcon,
          action: () => {
            abort();
            const pageId = ensureLinkedStubDoc(collection, item.path, item.title);
            insertLinkedNode({ inlineEditor, docId: pageId });
            scheduleSave();
          },
        })),
      });
    }

    if (options.onCreateLinkedDoc) {
      const candidateTitle = query.trim() || pickLocaleText(options.locale, "未命名文档", "Untitled");
      groups.push({
        name: pickLocaleText(options.locale, "新建文档", "New Doc"),
        items: [
          {
            key: "__create_new__",
            name: pickLocaleText(options.locale, `新建「${candidateTitle}」`, `Create "${candidateTitle}"`),
            icon: NewDocIcon,
            action: () => {
              const savedRange = inlineEditor.getInlineRange();
              abort();
              void options
                .onCreateLinkedDoc?.({
                  title: candidateTitle,
                  markdown: `# ${candidateTitle}\n`,
                })
                .then((created) => {
                  if (!created || disposed) return;
                  const pageId = ensureLinkedStubDoc(collection, created.path, created.title);
                  if (savedRange) {
                    inlineEditor.insertText(savedRange, REFERENCE_NODE, {
                      reference: { type: "LinkedPage", pageId },
                    });
                    inlineEditor.setInlineRange({ index: savedRange.index + 1, length: 0 });
                  } else {
                    insertLinkedNode({ inlineEditor, docId: pageId });
                  }
                  scheduleSave();
                });
            },
          },
        ],
      });
    }

    return groups;
  };

  const configureWidgetsForDoc = (activeEditor: PageEditor, doc: Doc, attempt = 0) => {
    void activeEditor.updateComplete.then(() => {
      if (disposed || currentDoc !== doc || !doc.root) return;
      const std = activeEditor.std;
      if (!std) return;

      // 1. Intercept RefNode inline chip clicks so @文档 navigates cleanly in workspace
      const refSlots = std.getOptional(RefNodeSlotsProvider);
      if (refSlots && !(refSlots as { __loomWired?: boolean }).__loomWired) {
        (refSlots as { __loomWired?: boolean }).__loomWired = true;
        refSlots.docLinkClicked.on((info) => {
          openLinkedFilePath(info.pageId);
        });
      }

      // 2. Override std.getConfig('affine:page').linkedWidget dynamically for @ / [[ / /Linked Doc
      if (!(std as { __loomConfigWrapped?: boolean }).__loomConfigWrapped) {
        (std as { __loomConfigWrapped?: boolean }).__loomConfigWrapped = true;
        const rawGetConfig = std.getConfig.bind(std);
        std.getConfig = ((flavour: string) => {
          const base = rawGetConfig(flavour as never);
          if (flavour === "affine:page") {
            return {
              ...(base ?? {}),
              linkedWidget: {
                ...((base as unknown as { linkedWidget?: Record<string, unknown> } | undefined)?.linkedWidget ?? {}),
                getMenus: buildLinkedDocMenus,
              },
            };
          }
          return base;
        }) as typeof std.getConfig;
      }

      // 3. Customize Format Bar: wire real "Turn into Linked Doc" & trailing paragraph after "Create Table"
      const formatBar = std.view.getWidget("affine-format-bar-widget", doc.root.id) as AffineFormatBarWidget | null;
      const slashWidget = std.view.getWidget("affine-slash-menu-widget", doc.root.id) as AffineSlashMenuWidget | null;
      if ((!formatBar || !slashWidget) && attempt < 6) {
        requestAnimationFrame(() => configureWidgetsForDoc(activeEditor, doc, attempt + 1));
      }
      if (formatBar && !(formatBar as { __loomCustomized?: boolean }).__loomCustomized) {
        (formatBar as { __loomCustomized?: boolean }).__loomCustomized = true;
        formatBar.configItems = formatBar.configItems.flatMap((item) => {
          if (item.type === "inline-action" && item.id === "convert-to-database") {
            return [
              {
                ...item,
                action: () => {
                  convertToDatabase(formatBar.host, "table" as never);
                  const dbs = doc.getBlocksByFlavour("affine:database");
                  const lastDb = dbs.at(-1)?.model;
                  if (lastDb) ensureTrailingParagraph(doc, lastDb);
                  scheduleSave();
                },
              },
            ];
          }
          if (item.type === "inline-action" && item.id === "convert-to-linked-doc") {
            if (!options.onCreateLinkedDoc) return [];
            return [
              {
                ...item,
                action: (chain, bar) => {
                  const [, ctx] = chain
                    .getSelectedModels({ types: ["block", "text"], mode: "highest" })
                    .run();
                  const selectedModels = ctx.selectedModels ?? [];
                  if (!selectedModels.length) return;
                  const host = bar.host;
                  host.selection.clear();

                  const firstHeading =
                    selectedModels[0] &&
                    selectedModels[0].flavour === "affine:paragraph" &&
                    String((selectedModels[0] as unknown as { type?: string }).type ?? "").startsWith("h")
                      ? selectedModels[0].text?.toString()
                      : undefined;
                  const firstLineText =
                    selectedModels[0]?.text?.toString()?.trim().slice(0, 24) ||
                    pickLocaleText(options.locale, "未命名关联文档", "Untitled Linked Doc");
                  const autofill = (firstHeading?.trim() || firstLineText).slice(0, 48);

                  void openPromptModal({
                    title: pickLocaleText(options.locale, "转为关联文档", "Create linked doc"),
                    message: pickLocaleText(
                      options.locale,
                      "输入新关联文档的标题，所选内容将自动沉淀为独立文档并在此保留引用卡片。",
                      "Enter a title for the linked document. Selected blocks will move into a new file.",
                    ),
                    autofill,
                    placeholder: pickLocaleText(options.locale, "文档标题", "Document title"),
                    confirmText: pickLocaleText(options.locale, "创建并关联", "Create"),
                    cancelText: pickLocaleText(options.locale, "取消", "Cancel"),
                  }).then(async (enteredTitle) => {
                    if (enteredTitle === null || disposed) return;
                    const finalTitle = enteredTitle.trim() || autofill;
                    const stillPresent = selectedModels.filter((m) => Boolean(doc.getBlock(m.id)));
                    const anchor = stillPresent[0];
                    if (!anchor) return;

                    const sliceMd = await exportModelsSliceToMarkdown(doc, stillPresent, finalTitle);
                    const created = await options.onCreateLinkedDoc?.({
                      title: finalTitle,
                      markdown: sliceMd,
                    });
                    if (!created) {
                      toast(
                        host,
                        pickLocaleText(options.locale, "创建关联文档失败，请重试", "Failed to create linked doc"),
                      );
                      return;
                    }
                    const pageId = ensureLinkedStubDoc(collection, created.path, created.title, sliceMd);
                    const anchorBlock = doc.getBlock(anchor.id)?.model;
                    if (!anchorBlock) return;
                    doc.captureSync();
                    doc.addSiblingBlocks(
                      anchorBlock,
                      [
                        {
                          flavour: "affine:embed-linked-doc",
                          pageId,
                          title: created.title,
                          style: "horizontal",
                        } as never,
                      ],
                      "before",
                    );
                    for (const model of stillPresent) {
                      if (doc.getBlock(model.id)) {
                        doc.deleteBlock(model);
                      }
                    }
                    const note = doc.getBlocksByFlavour("affine:note")[0]?.model;
                    if (note && note.children.length === 0) {
                      doc.addBlock("affine:paragraph", {}, note.id);
                    }
                    scheduleSave();
                    toast(
                      host,
                      pickLocaleText(options.locale, `已转为关联文档「${created.title}」`, `Linked "${created.title}"`),
                    );
                  });
                },
              },
            ];
          }
          return [item];
        });
      }

      // 4. Customize Slash Menu: remove broken cloud embeds & fix Table View / Kanban View / New Doc / Linked Doc
      if (slashWidget && !(slashWidget as { __loomCustomized?: boolean }).__loomCustomized) {
        (slashWidget as { __loomCustomized?: boolean }).__loomCustomized = true;
        const hiddenSlashNames = new Set(["YouTube", "GitHub", "Figma", "Loom", "Todo"]);
        const baseItems = AffineSlashMenuWidget.DEFAULT_CONFIG.items;

        slashWidget.config = {
          ...AffineSlashMenuWidget.DEFAULT_CONFIG,
          items: baseItems
            .filter((item) => {
              if (typeof item === "function" || "groupName" in item) return true;
              if (hiddenSlashNames.has(item.name)) return false;
              if (item.name === "New Doc" && !options.onCreateLinkedDoc) return false;
              if (item.name === "Linked Doc" && !options.listWorkspaceDocs && !options.onCreateLinkedDoc) {
                return false;
              }
              return true;
            })
            .map((item) => {
              if (typeof item === "function" || "groupName" in item) return item;
              if (item.name === "Table View") {
                return {
                  ...item,
                  action: ({ rootComponent, model }) => {
                    insertCleanDatabaseBlock(rootComponent as never, model, "table", options.locale);
                    scheduleSave();
                  },
                };
              }
              if (item.name === "Kanban View") {
                return {
                  ...item,
                  action: ({ rootComponent, model }) => {
                    insertCleanDatabaseBlock(rootComponent as never, model, "kanban", options.locale);
                    scheduleSave();
                  },
                };
              }
              if (item.name === "New Doc" && options.onCreateLinkedDoc) {
                return {
                  ...item,
                  action: ({ rootComponent, model }) => {
                    const inlineEditor = getInlineEditorByModel(rootComponent.host, model);
                    const savedRange = inlineEditor?.getInlineRange() ?? {
                      index: model.text?.length ?? 0,
                      length: 0,
                    };
                    const defaultName = pickLocaleText(options.locale, "未命名文档", "Untitled");
                    void openPromptModal({
                      title: pickLocaleText(options.locale, "新建关联文档", "New linked doc"),
                      message: pickLocaleText(
                        options.locale,
                        "输入新文档标题，创建后会在当前位置插入文档引用。",
                        "Enter a title for the new linked document.",
                      ),
                      autofill: defaultName,
                      placeholder: defaultName,
                      confirmText: pickLocaleText(options.locale, "创建", "Create"),
                      cancelText: pickLocaleText(options.locale, "取消", "Cancel"),
                    }).then(async (enteredTitle) => {
                      if (enteredTitle === null || disposed) return;
                      const finalTitle = enteredTitle.trim() || defaultName;
                      const created = await options.onCreateLinkedDoc?.({
                        title: finalTitle,
                        markdown: `# ${finalTitle}\n`,
                      });
                      if (!created || disposed) return;
                      const pageId = ensureLinkedStubDoc(collection, created.path, created.title);
                      const editorNow = getInlineEditorByModel(rootComponent.host, model);
                      if (editorNow) {
                        editorNow.insertText(savedRange, REFERENCE_NODE, {
                          reference: { type: "LinkedPage", pageId },
                        });
                        editorNow.setInlineRange({ index: savedRange.index + 1, length: 0 });
                      } else if (model.text) {
                        model.text.insert(REFERENCE_NODE, Math.min(savedRange.index, model.text.length), {
                          reference: { type: "LinkedPage", pageId },
                        });
                      }
                      scheduleSave();
                    });
                  },
                };
              }
              return item;
            }),
        };
      }
    });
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

    const hostNotificationExt = NotificationExtension({
      toast: (message) => {
        if (editor?.host) {
          toast(editor.host, message);
        }
      },
      confirm: (confirmOpts) =>
        openConfirmModal({
          title: typeof confirmOpts.title === "string" ? confirmOpts.title : (isZh ? "确认操作" : "Confirm"),
          message: typeof confirmOpts.message === "string" ? confirmOpts.message : "",
          confirmText: confirmOpts.confirmText,
          cancelText: confirmOpts.cancelText,
          abort: confirmOpts.abort,
        }),
      prompt: (promptOpts) =>
        openPromptModal({
          title: typeof promptOpts.title === "string" ? promptOpts.title : (isZh ? "输入名称" : "Enter text"),
          message: typeof promptOpts.message === "string" ? promptOpts.message : "",
          autofill: promptOpts.autofill,
          placeholder: promptOpts.placeholder,
          confirmText: promptOpts.confirmText,
          cancelText: promptOpts.cancelText,
          abort: promptOpts.abort,
        }),
      notify: (notifyOpts) => {
        if (editor?.host && typeof notifyOpts.title === "string") {
          toast(editor.host, notifyOpts.title);
        }
        notifyOpts.onClose?.();
      },
    });

    const embedLinkedDocExt = EmbedLinkedDocBlockConfigExtension({
      handleClick: (event, _host, referenceInfo) => {
        if (!options.onOpenLinkedDoc) return;
        // Single-click opens when clicking directly on the title row, or when Meta/Ctrl is held;
        // otherwise double-click still opens immediately.
        const target = event.target as HTMLElement | null;
        if (event.metaKey || event.ctrlKey || target?.closest(".affine-embed-linked-doc-content-title")) {
          event.preventDefault();
          event.stopPropagation();
          openLinkedFilePath(referenceInfo.pageId);
        }
      },
      handleDoubleClick: (event, _host, referenceInfo) => {
        if (!options.onOpenLinkedDoc) return;
        event.preventDefault();
        event.stopPropagation();
        openLinkedFilePath(referenceInfo.pageId);
      },
    });

    const refNodeSlotsExt = RefNodeSlotsExtension();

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
      editor.specs = [
        ...PageEditorBlockSpecs,
        themeBridge.extension,
        hostNotificationExt,
        embedLinkedDocExt,
        refNodeSlotsExt,
      ];
      editor.doc = doc;
      mount.innerHTML = "";
      mount.appendChild(docTitle);
      mount.appendChild(editor);
    } else {
      if (docTitle) docTitle.doc = doc;
      editor.doc = doc;
    }

    configureWidgetsForDoc(editor, doc);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void performSave();
    }
  };
  root.addEventListener("keydown", onKeyDown);

  const loadWorkspaceDocTitles = async (): Promise<Map<string, string>> => {
    const map = new Map<string, string>();
    if (!options.listWorkspaceDocs) return map;
    try {
      const list = await options.listWorkspaceDocs();
      for (const item of list) {
        map.set(item.path.replace(/\\/g, "/").replace(/^\/+/, ""), item.title);
      }
    } catch {
      // Non-fatal
    }
    return map;
  };

  void Promise.all([loadWorkspaceDocTitles()]).then(([docTitleMap]) =>
    importMarkdownToDoc(collection, options.filePath, options.initialMarkdown, {
      resolveAssetUrl: options.resolveAssetUrl,
      locale: options.locale,
      docTitleMap,
    }).then((doc) => {
      if (disposed) return;
      isApplyingExternal = true;
      try {
        attachDoc(doc);
      } finally {
        isApplyingExternal = false;
      }
    }),
  );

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
      const docTitleMap = await loadWorkspaceDocTitles();
      if (disposed) return;
      const nextDoc = await importMarkdownToDoc(collection, options.filePath, nextMarkdown, {
        resolveAssetUrl: options.resolveAssetUrl,
        locale: options.locale,
        docTitleMap,
      });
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
