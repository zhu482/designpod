import { pickLoomText } from "@designpod/studio-engine";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import { importFigmaFromBytes } from "@designpod/studio-engine/figma/figma-import";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveRunLocale,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const SUPPORTED_FIGMA_EXTS = new Set([".fig", ".jam", ".deck"]);

async function loomImportFigma(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }

  const rawFilePath = typeof call.args.file_path === "string" ? call.args.file_path.trim() : "";
  if (!rawFilePath) {
    return call.finish({ error: "file_path is required." });
  }

  const locale = await resolveRunLocale(ctx);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const workspaceRoot = canvasStore.getAgentWorkspaceRoot(scoped.key);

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
      error: `Unsupported file extension "${ext || "(none)"}". loom_import_figma only accepts .fig, .jam, or .deck archives.`,
    });
  }

  const notes = typeof call.args.notes === "string" && call.args.notes.trim() ? call.args.notes.trim() : undefined;
  const placeOnCanvas = call.args.place_on_canvas !== false;
  const requestedProjectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : undefined;

  try {
    const bytes = await readFile(absPath);
    const result = await importFigmaFromBytes(bytes, {
      workspaceRoot,
      filename,
      ...(notes ? { notes } : {}),
    });

    const canvasCards: Array<{ kind: "document" | "image"; nodeId: string; projectId: string; path: string }> = [];
    if (placeOnCanvas) {
      const projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
      const docCard = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        kind: "document",
        title: `Figma · ${result.label}`.slice(0, 48),
        filePath: result.contextPath,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: docCard.projectId,
        revision: docCard.revision,
        nodeIds: [docCard.nodeId],
        phase: "creating",
        kind: "document",
        title: `Figma · ${result.label}`.slice(0, 48),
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
    }

    return call.finish({
      ok: true,
      label: result.label,
      snapshotDir: result.snapshotDir,
      contextPath: result.contextPath,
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

export const loomFigmaToolHandlers: ToolHandlers = {
  loom_import_figma: loomImportFigma,
};
