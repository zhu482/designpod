import { buildLoomFileUrl, type LoomCanvasJsonValue } from "@loom/canvas-host/canvas";
import {
  extractMarkdownFromBytes,
  isSpreadsheetFile,
  isWordDocumentFile,
  parseSpreadsheetBytes,
  type CanvasTableData,
} from "@loom/contracts";
import {
  computeCreationZonePosition,
  computeMoodboardPosition,
  estimateImageDisplaySize,
  type ExistingCanvasBasicNodeLike,
  type ExistingCanvasImageLike,
} from "./chat-canvas-sync-layout";
import { createRakazoLoomBackend, loomPersonalAssetsApi } from "./loom-api-client";

function uint8ToBase64(buf: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function asRecordArray<T extends Record<string, unknown>>(value: unknown): T[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is T => Boolean(entry && typeof entry === "object"))
    : [];
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function base64ToFile(base64: string, filename: string, mimeType: string): File {
  const bytes = base64ToUint8Array(base64);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], filename, { type: mimeType || "image/jpeg" });
}

export function extensionFromMime(contentType: string, fallback = "jpg"): string {
  const lower = contentType.toLowerCase();
  if (lower.includes("svg")) return "svg";
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("avif")) return "avif";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  return fallback;
}

async function probeImageDimensionsFromBase64(
  base64: string,
  mimeType: string,
): Promise<{ width: number; height: number }> {
  if (typeof window === "undefined") return { width: 1024, height: 1024 };
  try {
    const url = `data:${mimeType || "image/jpeg"};base64,${base64}`;
    const img = new Image();
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      img.onload = () =>
        resolve({
          width: img.naturalWidth || 1024,
          height: img.naturalHeight || 1024,
        });
      img.onerror = () => resolve({ width: 1024, height: 1024 });
      img.src = url;
    });
    return dims;
  } catch {
    return { width: 1024, height: 1024 };
  }
}

function inferCanvasRatio(width: number, height: number): "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9" {
  if (!width || !height) return "1:1";
  const r = width / height;
  const candidates: Array<[number, "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9"]> = [
    [1, "1:1"],
    [2 / 3, "2:3"],
    [3 / 2, "3:2"],
    [3 / 4, "3:4"],
    [4 / 3, "4:3"],
    [4 / 5, "4:5"],
    [5 / 4, "5:4"],
    [9 / 16, "9:16"],
    [16 / 9, "16:9"],
    [21 / 9, "21:9"],
  ];
  let best = candidates[0]!;
  let minDiff = Math.abs(r - best[0]);
  for (const cand of candidates) {
    const diff = Math.abs(r - cand[0]);
    if (diff < minDiff) {
      minDiff = diff;
      best = cand;
    }
  }
  return best[1];
}

export async function appendImageToCanvas(input: {
  readonly agentId: string;
  readonly projectId?: string | null | undefined;
  readonly title: string;
  readonly base64: string;
  readonly contentType: string;
  readonly prompt?: string | undefined;
  readonly source?: string | undefined;
  readonly includePromptCard?: boolean | undefined;
  readonly zone?: "moodboard" | "creation" | undefined;
}): Promise<{ relPath: string; cardId: string; promptCardId?: string | undefined }> {
  const ext = extensionFromMime(input.contentType);
  const relPath = `assets/inspiration-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const backend = createRakazoLoomBackend({ getAgents: () => [] });

  await backend.writeFile({
    agentId: input.agentId,
    path: relPath,
    base64: input.base64,
  });

  const natural = await probeImageDimensionsFromBase64(input.base64, input.contentType);
  const displaySize = estimateImageDisplaySize(natural.width, natural.height);
  const ratio = inferCanvasRatio(natural.width, natural.height);
  const cardId = `insp-img-${crypto.randomUUID().slice(0, 8)}`;
  const promptText = input.prompt?.trim() || "";
  const shouldCreatePromptCard = input.includePromptCard === true && promptText.length > 0;
  const promptCardId = shouldCreatePromptCard
    ? `insp-prompt-${crypto.randomUUID().slice(0, 8)}`
    : undefined;

  const patchOnce = async (retryOnConflict: boolean): Promise<void> => {
    const snap = await backend.getCanvasState(input.agentId, input.projectId ?? undefined);
    const remoteState = snap.state ?? {};
    const existingImages = asRecordArray<ExistingCanvasImageLike & Record<string, unknown>>(
      remoteState.workbenchImages,
    );
    const existingBasicNodes = asRecordArray<ExistingCanvasBasicNodeLike & Record<string, unknown>>(
      remoteState.workbenchBasicNodes,
    );

    const promptCardWidth = 340;
    const pairGap = 24;
    const placementSize = shouldCreatePromptCard
      ? {
          width: displaySize.width + pairGap + promptCardWidth,
          height: Math.max(displaySize.height, 260),
        }
      : displaySize;

    const targetZone = input.zone ?? "moodboard";
    const pos =
      targetZone === "moodboard"
        ? computeMoodboardPosition(existingImages, existingBasicNodes, placementSize)
        : computeCreationZonePosition(existingImages, existingBasicNodes, placementSize, {
            artifactGroup: "image",
          });

    const nextImages = [
      ...existingImages,
      {
        id: cardId,
        name: input.title.slice(0, 64) || "灵感参考图",
        path: relPath,
        src: buildLoomFileUrl(input.agentId, relPath),
        x: pos.x,
        y: pos.y,
        naturalWidth: natural.width,
        naturalHeight: natural.height,
        ratio,
        status: "ready",
        chatSyncZone: targetZone,
        ...(promptText
          ? {
              prompt: promptText,
              generationDraft: {
                prompt: promptText,
                models: [],
                ratios: [ratio],
                resolution: "2K",
                count: 1,
                references: [],
              },
            }
          : {}),
        ...(input.source ? { source: input.source } : {}),
      },
    ];

    const nextBasicNodes = shouldCreatePromptCard
      ? [
          ...existingBasicNodes,
          {
            id: promptCardId!,
            kind: "text",
            x: pos.x + displaySize.width + pairGap,
            y: pos.y,
            width: promptCardWidth,
            height: Math.max(240, Math.min(360, displaySize.height)),
            title: `提示词 · ${input.title.slice(0, 24) || "灵感"}`,
            text: promptText,
            chatSyncZone: targetZone,
          },
        ]
      : existingBasicNodes;

    try {
      await backend.patchCanvasState({
        agentId: input.agentId,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        changes: {
          workbenchImages: nextImages as unknown as LoomCanvasJsonValue,
          ...(shouldCreatePromptCard
            ? { workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue }
            : {}),
        },
        base: {
          ...(remoteState.workbenchImages !== undefined
            ? { workbenchImages: remoteState.workbenchImages }
            : {}),
          ...(shouldCreatePromptCard && remoteState.workbenchBasicNodes !== undefined
            ? { workbenchBasicNodes: remoteState.workbenchBasicNodes }
            : {}),
        },
        expectedRevision: snap.revision,
      });
    } catch (err) {
      if (retryOnConflict) {
        await patchOnce(false);
        return;
      }
      throw err;
    }
  };

  await patchOnce(true);
  window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
  return { relPath, cardId, promptCardId };
}

export interface LibraryCanvasItemInput {
  readonly id: string;
  readonly sourceType: "personal" | "artifact" | "workspace";
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
  readonly modality:
    | "image"
    | "video"
    | "webpage"
    | "presentation"
    | "whiteboard"
    | "doc"
    | "audio"
    | "table"
    | "code";
  readonly subkind?: "clip" | "storyboard" | undefined;
  readonly previewUrl?: string | undefined;
  readonly textExcerpt?: string | undefined;
  readonly workspacePath?: string | undefined;
}

export async function appendLibraryItemsToCanvas(input: {
  readonly agentId: string;
  readonly projectId?: string | null | undefined;
  readonly items: readonly LibraryCanvasItemInput[];
}): Promise<number> {
  if (input.items.length === 0) return 0;
  const backend = createRakazoLoomBackend({ getAgents: () => [] });

  // Stage files first outside the revision patch loop
  const staged: Array<{
    item: LibraryCanvasItemInput;
    relPath?: string | undefined;
    natural?: { width: number; height: number } | undefined;
    textBody?: string | undefined;
    tableData?: CanvasTableData | undefined;
    isTable?: boolean | undefined;
    isWord?: boolean | undefined;
  }> = [];

  for (const item of input.items) {
    let relPath: string | undefined;
    let natural: { width: number; height: number } | undefined;
    let textBody: string | undefined = item.textExcerpt;
    let tableData: CanvasTableData | undefined;
    const isTable = isSpreadsheetFile(item.mimeType, item.name) || item.modality === "table";
    const isWord = isWordDocumentFile(item.mimeType, item.name);

    if (item.sourceType === "personal") {
      try {
        const used = await loomPersonalAssetsApi.useInWorkspace({
          assetId: item.id,
          agentId: input.agentId,
        });
        relPath = used.file.path;
      } catch {
        // Fallback below if previewUrl exists
      }
    } else if (item.sourceType === "workspace" && item.workspacePath) {
      relPath = item.workspacePath;
    }

    const fetchSourceUrl =
      item.previewUrl || (relPath ? buildLoomFileUrl(input.agentId, relPath) : undefined);

    if (item.modality === "image" && item.previewUrl) {
      try {
        const res = await fetch(item.previewUrl, { credentials: "include" });
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          const b64 = uint8ToBase64(buf);
          const mime = res.headers.get("content-type")?.split(";")[0] || item.mimeType || "image/jpeg";
          natural = await probeImageDimensionsFromBase64(b64, mime);
          if (!relPath) {
            const ext = extensionFromMime(mime);
            relPath = `assets/library-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
            await backend.writeFile({ agentId: input.agentId, path: relPath, base64: b64 });
          }
        }
      } catch {
        // Keep default dimensions
      }
    } else if (
      (item.mimeType === "application/pdf" || /\.pdf$/i.test(item.name)) &&
      item.previewUrl &&
      !relPath
    ) {
      try {
        const res = await fetch(item.previewUrl, { credentials: "include" });
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          relPath = `assets/library-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.pdf`;
          await backend.writeFile({ agentId: input.agentId, path: relPath, base64: uint8ToBase64(buf) });
        }
      } catch {
        // Ignore; fallback text card remains safe if download fails
      }
    } else if (isTable && fetchSourceUrl) {
      try {
        const res = await fetch(fetchSourceUrl, { credentials: "include" });
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          if (!relPath) {
            const rawExt = item.name.split(".").pop()?.toLowerCase();
            const ext = rawExt && /^(csv|tsv|xlsx|xlsm|xls)$/.test(rawExt) ? rawExt : "csv";
            relPath = `assets/library-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
            await backend.writeFile({ agentId: input.agentId, path: relPath, base64: uint8ToBase64(buf) });
          }
          tableData = (await parseSpreadsheetBytes(buf, item.name, item.mimeType)) ?? undefined;
        }
      } catch {
        // Ignore; fallback empty table notice
      }
    } else if (isWord && fetchSourceUrl) {
      try {
        const res = await fetch(fetchSourceUrl, { credentials: "include" });
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          if (!relPath) {
            const rawExt = item.name.split(".").pop()?.toLowerCase();
            const ext = rawExt && /^(docx|doc|rtf)$/.test(rawExt) ? rawExt : "docx";
            relPath = `assets/library-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
            await backend.writeFile({ agentId: input.agentId, path: relPath, base64: uint8ToBase64(buf) });
          }
          textBody = (await extractMarkdownFromBytes(buf, item.name, item.mimeType)).slice(0, 40_000);
        }
      } catch {
        // Ignore
      }
    } else if (
      (item.modality === "doc" ||
        item.modality === "code" ||
        item.modality === "webpage" ||
        item.modality === "presentation") &&
      item.previewUrl &&
      item.mimeType !== "application/pdf"
    ) {
      try {
        const res = await fetch(item.previewUrl, { credentials: "include" });
        if (res.ok) textBody = (await res.text()).slice(0, 120_000);
      } catch {
        // Ignore
      }
    }

    staged.push({ item, relPath, natural, textBody, tableData, isTable, isWord });
  }

  const patchOnce = async (retryOnConflict: boolean): Promise<void> => {
    const snap = await backend.getCanvasState(input.agentId, input.projectId ?? undefined);
    const remoteState = snap.state ?? {};
    const nextImages = asRecordArray<ExistingCanvasImageLike & Record<string, unknown>>(
      remoteState.workbenchImages,
    );
    const nextBasicNodes = asRecordArray<ExistingCanvasBasicNodeLike & Record<string, unknown>>(
      remoteState.workbenchBasicNodes,
    );

    for (const entry of staged) {
      const { item, relPath, natural, textBody, tableData, isTable, isWord } = entry;
      const cardId = `lib-${crypto.randomUUID().slice(0, 8)}`;

      if (item.modality === "image" && relPath) {
        const w = natural?.width ?? 1024;
        const h = natural?.height ?? 1024;
        const displaySize = estimateImageDisplaySize(w, h);
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, displaySize);
        nextImages.push({
          id: cardId,
          name: item.name,
          path: relPath,
          src: buildLoomFileUrl(input.agentId, relPath),
          x: pos.x,
          y: pos.y,
          naturalWidth: w,
          naturalHeight: h,
          status: "ready",
          chatSyncZone: "moodboard",
        });
      } else if (item.modality === "video" && relPath) {
        const width = 384;
        const height = 216;
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, { width, height });
        nextBasicNodes.push({
          id: cardId,
          kind: "video",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: item.name,
          projectFilePath: relPath,
          sourceMime: item.mimeType || "video/mp4",
          activeVideoResultId: cardId,
          chatSyncZone: "moodboard",
          videoResults: [
            {
              id: cardId,
              path: relPath,
              createdAt: Date.now(),
              model: "library",
              aspect: "16:9",
              length: 5,
              resolution: "720p",
            },
          ],
        });
      } else if (item.modality === "whiteboard" && relPath) {
        const width = 480;
        const height = 340;
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, { width, height });
        nextBasicNodes.push({
          id: cardId,
          kind: "sketch",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: item.name,
          projectFilePath: relPath,
          chatSyncZone: "moodboard",
        });
      } else if (
        (item.modality === "webpage" ||
          item.modality === "presentation" ||
          item.mimeType === "text/html") &&
        (textBody || relPath)
      ) {
        const isPresentation = item.modality === "presentation";
        const width = isPresentation ? 520 : 480;
        const height = isPresentation ? 320 : 340;
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, { width, height });
        nextBasicNodes.push({
          id: cardId,
          kind: "page",
          artifactFormat: isPresentation ? "presentation" : "html",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: item.name,
          ...(relPath ? { projectFilePath: relPath } : {}),
          ...(textBody ? { text: textBody } : {}),
          chatSyncZone: "moodboard",
        });
      } else if ((item.mimeType === "application/pdf" || /\.pdf$/i.test(item.name)) && relPath) {
        const width = 420;
        const height = 520;
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, { width, height });
        nextBasicNodes.push({
          id: cardId,
          kind: "text",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: item.name.replace(/\.pdf$/i, "") || item.name,
          projectFilePath: relPath,
          sourceMime: "application/pdf",
          text: "",
          chatSyncZone: "moodboard",
        });
      } else if (isTable) {
        const resolvedTable: CanvasTableData = tableData ?? {
          columns: ["提示"],
          rows: [["未能从该表格中提取可展示的数据（可能已加密或为空），原文件已保存，可点击下载或发给 AI 分析。"]],
        };
        const wideTable =
          resolvedTable.columns.length >= 4 || (resolvedTable.sheets?.length ?? 0) > 1;
        const width = wideTable ? 520 : 460;
        const height = wideTable ? 360 : 320;
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, { width, height });
        nextBasicNodes.push({
          id: cardId,
          kind: "table",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: item.name.replace(/\.(?:xlsx|xlsm|xls|csv|tsv)$/i, "") || item.name,
          ...(relPath ? { projectFilePath: relPath } : {}),
          sourceMime: item.mimeType || "text/csv",
          tableData: resolvedTable,
          chatSyncZone: "moodboard",
        });
      } else {
        const width = 420;
        const height = isWord ? 520 : 360;
        const pos = computeMoodboardPosition(nextImages, nextBasicNodes, { width, height });
        nextBasicNodes.push({
          id: cardId,
          kind: "text",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: isWord ? item.name.replace(/\.(?:docx|doc|rtf)$/i, "") || item.name : item.name,
          ...(relPath ? { projectFilePath: relPath } : {}),
          ...(isWord && item.mimeType ? { sourceMime: item.mimeType } : {}),
          text: textBody || item.description || item.name,
          chatSyncZone: "moodboard",
        });
      }
    }

    try {
      await backend.patchCanvasState({
        agentId: input.agentId,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        changes: {
          workbenchImages: nextImages as unknown as LoomCanvasJsonValue,
          workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue,
        },
        base: {
          ...(remoteState.workbenchImages !== undefined
            ? { workbenchImages: remoteState.workbenchImages }
            : {}),
          ...(remoteState.workbenchBasicNodes !== undefined
            ? { workbenchBasicNodes: remoteState.workbenchBasicNodes }
            : {}),
        },
        expectedRevision: snap.revision,
      });
    } catch (err) {
      if (retryOnConflict) {
        await patchOnce(false);
        return;
      }
      throw err;
    }
  };

  await patchOnce(true);
  window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
  return staged.length;
}

export interface NewsCanvasNoteInput {
  readonly title: string;
  readonly summary: string;
  readonly source: string;
  readonly href?: string | undefined;
  readonly category?: "design" | "ai" | undefined;
  readonly timeLabel?: string | undefined;
}

export async function appendNewsNotesToCanvas(input: {
  readonly agentId: string;
  readonly projectId?: string | null | undefined;
  readonly items: readonly NewsCanvasNoteInput[];
}): Promise<{ cardIds: string[] }> {
  if (input.items.length === 0) return { cardIds: [] };
  const backend = createRakazoLoomBackend({ getAgents: () => [] });

  const prepared: Array<{
    cardId: string;
    title: string;
    relPath: string;
    markdown: string;
  }> = [];

  for (const item of input.items) {
    const cardId = `news-note-${crypto.randomUUID().slice(0, 8)}`;
    const relPath = `research/news-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.md`;
    const metaLine = [
      item.source ? `来源：${item.source}` : "",
      item.category === "ai" ? "分类：AI 与模型" : item.category === "design" ? "分类：设计与创意" : "",
      item.timeLabel ? `时间：${item.timeLabel}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const markdown = [
      `# ${item.title}`,
      metaLine ? `> ${metaLine}` : "",
      item.summary ? item.summary : "",
      item.href ? `原文链接：${item.href}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      await backend.writeFile({
        agentId: input.agentId,
        path: relPath,
        text: markdown,
      });
    } catch {
      // Keep text card content inline even if file write fails
    }

    prepared.push({
      cardId,
      title: item.title.slice(0, 64) || "资讯笔记",
      relPath,
      markdown,
    });
  }

  const patchOnce = async (retryOnConflict: boolean): Promise<void> => {
    const snap = await backend.getCanvasState(input.agentId, input.projectId ?? undefined);
    const remoteState = snap.state ?? {};
    const existingImages = asRecordArray<ExistingCanvasImageLike & Record<string, unknown>>(
      remoteState.workbenchImages,
    );
    const nextBasicNodes = asRecordArray<ExistingCanvasBasicNodeLike & Record<string, unknown>>(
      remoteState.workbenchBasicNodes,
    );

    for (const entry of prepared) {
      const width = 420;
      const height = 340;
      const pos = computeCreationZonePosition(
        existingImages,
        nextBasicNodes,
        { width, height },
        { artifactGroup: "text" },
      );
      nextBasicNodes.push({
        id: entry.cardId,
        kind: "text",
        x: pos.x,
        y: pos.y,
        width,
        height,
        title: entry.title,
        projectFilePath: entry.relPath,
        text: entry.markdown,
        chatSyncZone: "creation",
      });
    }

    try {
      await backend.patchCanvasState({
        agentId: input.agentId,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        changes: {
          workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue,
        },
        base: {
          ...(remoteState.workbenchBasicNodes !== undefined
            ? { workbenchBasicNodes: remoteState.workbenchBasicNodes }
            : {}),
        },
        expectedRevision: snap.revision,
      });
    } catch (err) {
      if (retryOnConflict) {
        await patchOnce(false);
        return;
      }
      throw err;
    }
  };

  await patchOnce(true);
  window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
  return { cardIds: prepared.map((p) => p.cardId) };
}
