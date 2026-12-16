import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join } from "node:path";
import {
  normalizeFigmaNodeId,
  parseFigmaShareUrl,
} from "@designpod/canvas-contracts/figma-clipboard";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { pickLoomText } from "@designpod/studio-engine";
import {
  importFigmaFromBytes,
  importFigmaFromUrl,
} from "@designpod/studio-engine/figma/figma-import";
import { FigmaRestError } from "@designpod/studio-engine/figma/figma-rest-import";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import {
  createAesSecretCipher,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveRunLocale,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

type FigmaImportResult = Awaited<ReturnType<typeof importFigmaFromUrl>>;

const SUPPORTED_FIGMA_EXTS = new Set([".fig", ".jam", ".deck"]);

interface StoredFigmaToken {
  ciphertext?: string;
}

interface FigmaTokenFile {
  version?: number;
  users?: Record<string, StoredFigmaToken>;
}

async function resolveFigmaPersonalAccessToken(
  ctx: RunContext,
  engineDataRoot: string,
): Promise<string | undefined> {
  const tokenFile = join(engineDataRoot, "figma-tokens.json");
  let users: Record<string, StoredFigmaToken> | undefined;
  try {
    const raw = await readFile(tokenFile, "utf8");
    const parsed = JSON.parse(raw) as FigmaTokenFile;
    if (parsed?.version === 1 && parsed.users && typeof parsed.users === "object") {
      users = parsed.users;
    }
  } catch {
    // Missing or unreadable figma-tokens.json falls through to env token.
  }

  if (users) {
    const cipher = createAesSecretCipher(resolveEncryptionKey());
    const tryDecrypt = (entry: StoredFigmaToken | undefined): string | undefined => {
      if (!entry || typeof entry.ciphertext !== "string" || !entry.ciphertext) return undefined;
      try {
        const plain = cipher.decrypt(Buffer.from(entry.ciphertext, "base64")).trim();
        return plain || undefined;
      } catch {
        return undefined;
      }
    };

    const userId = ctx.run.userId;
    if (userId) {
      const own = tryDecrypt(users[userId]);
      if (own) return own;
    }

    const prisma = ctx.deps.prisma;
    const spaceId = ctx.run.spaceId;
    if (prisma && spaceId) {
      try {
        const owners = await prisma.spaceMember.findMany({
          where: { spaceId, role: "owner" },
          orderBy: { createdAt: "asc" },
          select: { userId: true },
        });
        for (const owner of owners) {
          if (!owner.userId || owner.userId === userId) continue;
          const shared = tryDecrypt(users[owner.userId]);
          if (shared) return shared;
        }
      } catch {
        // Owner lookup failure must never block env token fallback.
      }
    }
  }

  const envToken = process.env.FIGMA_API_KEY?.trim() || process.env.FIGMA_TOKEN?.trim();
  return envToken || undefined;
}

async function placeImportedFigmaCards(
  ctx: RunContext,
  scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>,
  result: FigmaImportResult,
  requestedProjectId: string | undefined,
  locale: string | undefined,
) {
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  const canvasCards: Array<{
    kind: "document" | "image";
    nodeId: string;
    projectId: string;
    path: string;
  }> = [];

  const projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
  const docTitle = `Figma · ${result.label}`.slice(0, 48);
  const docCard = await upsertNodeOnCanvas(canvasStore, scoped.key, {
    projectId,
    kind: "document",
    title: docTitle,
    filePath: result.contextPath,
  });
  await notifyLoomCanvasUpdated(ctx, {
    projectId: docCard.projectId,
    revision: docCard.revision,
    nodeIds: [docCard.nodeId],
    phase: "creating",
    kind: "document",
    title: docTitle,
    ...(docCard.delta ? { delta: docCard.delta } : {}),
  });
  canvasCards.push({
    kind: "document",
    nodeId: docCard.nodeId,
    projectId: docCard.projectId,
    path: result.contextPath,
  });

  if (result.thumbnailPath) {
    let naturalWidth: number | undefined;
    let naturalHeight: number | undefined;
    if (result.thumbnailBase64) {
      const dims = imageSizeOfBytes(Buffer.from(result.thumbnailBase64, "base64"));
      if (dims) {
        naturalWidth = dims.width;
        naturalHeight = dims.height;
      }
    }
    const previewTitle = pickLoomText(
      locale,
      `${result.label} · 预览`,
      `${result.label} · Preview`,
    ).slice(0, 48);
    const imgCard = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      kind: "image",
      title: previewTitle,
      filePath: result.thumbnailPath,
      ...(naturalWidth ? { naturalWidth } : {}),
      ...(naturalHeight ? { naturalHeight } : {}),
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: imgCard.projectId,
      revision: imgCard.revision,
      nodeIds: [imgCard.nodeId],
      phase: "creating",
      kind: "image",
      title: previewTitle,
      ...(imgCard.delta ? { delta: imgCard.delta } : {}),
    });
    canvasCards.push({
      kind: "image",
      nodeId: imgCard.nodeId,
      projectId: imgCard.projectId,
      path: result.thumbnailPath,
    });
  }

  return canvasCards;
}

async function loomImportFigma(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }

  const rawUrl = typeof call.args.url === "string" ? call.args.url.trim() : "";
  const rawFilePath = typeof call.args.file_path === "string" ? call.args.file_path.trim() : "";
  const urlCandidate =
    rawUrl || (/^https?:\/\//i.test(rawFilePath) ? rawFilePath : "");

  if (!urlCandidate && !rawFilePath) {
    return call.finish({
      error: "Provide either url (Figma design link) or file_path (.fig/.jam/.deck archive) for loom_canvas(action='import_figma').",
    });
  }

  const locale = await resolveRunLocale(ctx);
  const { canvasStore, engineDataRoot } = getLoomServices(ctx.deps.dataDir);
  const workspaceRoot = canvasStore.getAgentWorkspaceRoot(scoped.key);
  const notes =
    typeof call.args.notes === "string" && call.args.notes.trim()
      ? call.args.notes.trim()
      : undefined;
  const placeOnCanvas = call.args.place_on_canvas !== false;
  const requestedProjectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : undefined;

  // ── Path A: Online Figma Share URL via PAT REST API ──
  if (urlCandidate) {
    const parsed = parseFigmaShareUrl(urlCandidate);
    if (!parsed) {
      return call.finish({
        ok: false,
        error: "Invalid Figma link. Provide a valid https://www.figma.com/design/... URL.",
      });
    }
    if (parsed.kind !== "design" && parsed.kind !== "file" && parsed.kind !== "proto") {
      return call.finish({
        ok: false,
        code: "FIGMA_UNSUPPORTED_KIND",
        error: `Figma ${parsed.kind} links cannot be imported via REST API; only design/file/proto links are supported (or export a local .jam/.deck file and pass file_path).`,
      });
    }
    const figmaToken = await resolveFigmaPersonalAccessToken(ctx, engineDataRoot);
    if (!figmaToken) {
      return call.finish({
        ok: false,
        code: "FIGMA_TOKEN_REQUIRED",
        error: pickLoomText(
          locale,
          "尚未配置 Figma Personal Access Token，无法直接导入在线链接。请先调用 connect_app(app='figma') 弹出连接卡片让用户填写 Token，或让用户在「设置 → Figma」配置，或改为导出本地 .fig 文件上传。",
          "Figma Personal Access Token is not configured yet. Call connect_app(app='figma') so the user can connect Figma, or ask them to configure it in Settings → Figma or upload an exported .fig file.",
        ),
      });
    }

    try {
      const result = await importFigmaFromUrl({
        workspaceRoot,
        fileKey: parsed.fileKey,
        nodeId: normalizeFigmaNodeId(parsed.nodeId),
        figmaToken,
        restCacheDir: join(engineDataRoot, "figma-rest-cache"),
        sourceUrl: parsed.normalizedUrl,
        ...(call.args.bypass_cache === true ? { bypassCache: true } : {}),
        ...(notes ? { notes } : {}),
      });
      const canvasCards = placeOnCanvas
        ? await placeImportedFigmaCards(ctx, scoped, result, requestedProjectId, locale)
        : [];
      return call.finish({
        ok: true,
        source: "figma-url",
        sourceUrl: parsed.normalizedUrl,
        label: result.label,
        snapshotDir: result.snapshotDir,
        contextPath: result.contextPath,
        ...(result.designSystemPath ? { designSystemPath: result.designSystemPath } : {}),
        ...(result.previewHtmlPath ? { previewHtmlPath: result.previewHtmlPath } : {}),
        ...(result.thumbnailPath ? { thumbnailPath: result.thumbnailPath } : {}),
        inventory: result.inventory,
        files: result.files,
        suggestedPrompt: result.suggestedPrompt,
        canvasCards,
      });
    } catch (error) {
      if (error instanceof FigmaRestError) {
        const code =
          error.code === "unauthorized" || error.code === "forbidden"
            ? "FIGMA_TOKEN_REJECTED"
            : error.code === "rate_limited"
              ? "FIGMA_RATE_LIMITED"
              : error.code === "not_found"
                ? "FIGMA_NOT_FOUND"
                : "FIGMA_UNAVAILABLE";
        return call.finish({ ok: false, code, error: error.message });
      }
      return call.finish({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // ── Path B: Local Offline .fig / .jam / .deck Archive ──
  let absPath = "";
  try {
    if (isAbsolute(rawFilePath)) {
      if (!existsSync(rawFilePath)) {
        return call.finish({ error: `Figma file not found: ${rawFilePath}` });
      }
      absPath = rawFilePath;
    } else {
      absPath = await canvasStore.resolveSafeFilePath(scoped.key, rawFilePath);
      if (!existsSync(absPath)) {
        return call.finish({ error: `Workspace file not found: ${rawFilePath}` });
      }
    }
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }

  const filename =
    typeof call.args.filename === "string" && call.args.filename.trim()
      ? call.args.filename.trim()
      : basename(absPath);
  const ext = extname(filename).toLowerCase() || extname(absPath).toLowerCase();
  if (!SUPPORTED_FIGMA_EXTS.has(ext)) {
    return call.finish({
      error: `Unsupported file extension "${ext || "(none)"}". loom_canvas(action='import_figma') only accepts .fig, .jam, or .deck archives.`,
    });
  }

  try {
    const bytes = await readFile(absPath);
    const result = await importFigmaFromBytes(bytes, {
      workspaceRoot,
      filename,
      ...(notes ? { notes } : {}),
    });
    const canvasCards = placeOnCanvas
      ? await placeImportedFigmaCards(ctx, scoped, result, requestedProjectId, locale)
      : [];

    return call.finish({
      ok: true,
      source: "figma-file",
      label: result.label,
      snapshotDir: result.snapshotDir,
      contextPath: result.contextPath,
      ...(result.designSystemPath ? { designSystemPath: result.designSystemPath } : {}),
      ...(result.previewHtmlPath ? { previewHtmlPath: result.previewHtmlPath } : {}),
      ...(result.thumbnailPath ? { thumbnailPath: result.thumbnailPath } : {}),
      inventory: result.inventory,
      files: result.files,
      suggestedPrompt: result.suggestedPrompt,
      canvasCards,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export { loomImportFigma };
