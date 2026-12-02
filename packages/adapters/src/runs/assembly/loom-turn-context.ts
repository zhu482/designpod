import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import {
  buildLoomCanvasMapForPrompt,
  extractProjectIdFromPromptText,
  resolveLoomFocusedVisualImages,
} from "@loom/engine/canvas-context";
import type { AgentInputImage } from "@rakazo/adapter-kit";
import { resolveLoomWorkspacePathForRun } from "../tools/run-tools-loom.js";

const MAX_FOCUSED_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_FOCUSED_IMAGES = 3;

const IMAGE_MIME_BY_EXT: Readonly<Record<string, AgentInputImage["mimeType"]>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export interface LoomTurnContext {
  canvasMap?: string;
  focusedImages: AgentInputImage[];
}

export function loadLoomTurnContext(options: {
  dataDir?: string;
  spaceId: string;
  botId: string;
  groupId?: string | null;
  promptText: string;
  includeVisualImages: boolean;
  maxVisualImages?: number;
}): LoomTurnContext {
  const workspacePath = resolveLoomWorkspacePathForRun(
    options.dataDir,
    options.spaceId,
    options.botId,
    options.groupId,
  );
  if (!workspacePath || !existsSync(workspacePath)) {
    return { focusedImages: [] };
  }

  try {
    const requestedProjectId = extractProjectIdFromPromptText(options.promptText);
    const canvasMap = buildLoomCanvasMapForPrompt(workspacePath, requestedProjectId) ?? undefined;
    const budget = options.includeVisualImages
      ? Math.max(0, Math.min(MAX_FOCUSED_IMAGES, options.maxVisualImages ?? MAX_FOCUSED_IMAGES))
      : 0;
    const focusedImages: AgentInputImage[] = [];

    if (budget > 0) {
      const imagePaths = resolveLoomFocusedVisualImages(workspacePath, requestedProjectId);
      for (const filePath of imagePaths) {
        if (focusedImages.length >= budget) break;
        const mimeType = IMAGE_MIME_BY_EXT[extname(filePath).toLowerCase()];
        if (!mimeType) continue;
        try {
          const stat = statSync(filePath);
          if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_FOCUSED_IMAGE_BYTES) continue;
          const bytes = readFileSync(filePath);
          focusedImages.push({
            name: basename(filePath) || "canvas-focus.png",
            mimeType,
            data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          });
        } catch {
          // Best-effort per image: skip unreadable files without breaking the turn.
        }
      }
    }

    return {
      ...(canvasMap ? { canvasMap } : {}),
      focusedImages,
    };
  } catch {
    return { focusedImages: [] };
  }
}
