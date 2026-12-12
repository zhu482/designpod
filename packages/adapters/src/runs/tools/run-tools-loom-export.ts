import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import {
  exportHtmlOrMarkdownToPdf,
  exportPresentationHtmlToPptxBytes,
  exportTableToFormat,
} from "@designpod/studio-engine/artifact-export";
import type { PresentationAspectRatio } from "@designpod/studio-engine/surgical-edits";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveTargetProjectId,
  scopedKeyForRun,
} from "./run-tools-loom-shared.js";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function findCardNode(
  state: LoomCanvasRecord,
  cardId: string,
): Record<string, unknown> | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const node of basicNodes) {
    if (node && typeof node === "object" && (node as { id?: unknown }).id === cardId) {
      return node as Record<string, unknown>;
    }
  }
  return undefined;
}

function buildDefaultOutputPath(
  sourcePath: string | undefined,
  cardTitle: string | undefined,
  format: string,
): string {
  const rawBase =
    (sourcePath ? basename(sourcePath, extname(sourcePath)) : undefined) || cardTitle || "export";
  const slug =
    rawBase
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "export";
  return `outputs/exports/${slug}.${format}`;
}

function serializeInlineTableDataToCsv(tableData: Record<string, unknown>): string {
  const cols = Array.isArray(tableData.columns)
    ? tableData.columns.map((c) => String(c ?? ""))
    : [];
  const rows = Array.isArray(tableData.rows)
    ? tableData.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : []))
    : [];
  if (cols.length === 0) return "";
  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  return `${[cols.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n")}\n`;
}

async function loomExportArtifact(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }

  const format = optString(call.args.format)?.toLowerCase();
  if (
    format !== "pptx" &&
    format !== "pdf" &&
    format !== "html" &&
    format !== "csv" &&
    format !== "tsv" &&
    format !== "json"
  ) {
    return call.finish({
      error: "format is required and must be one of: pptx, pdf, html, csv, tsv, json.",
    });
  }

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const projectId = await resolveTargetProjectId(
      canvasStore,
      scoped.key,
      optString(call.args.project_id),
    );

    const cardId = optString(call.args.card_id);
    let sourcePath = optString(call.args.file_path);
    let cardNode: Record<string, unknown> | undefined;

    if (cardId) {
      const snap = await canvasStore.getCanvasState(scoped.key, projectId);
      cardNode = findCardNode((snap.state ?? {}) as LoomCanvasRecord, cardId);
      if (
        !sourcePath &&
        typeof cardNode?.projectFilePath === "string" &&
        cardNode.projectFilePath.trim()
      ) {
        sourcePath = cardNode.projectFilePath.trim();
      }
    }

    let sourceText = "";
    if (sourcePath) {
      const read = await canvasStore.readTextFile(scoped.key, sourcePath);
      sourceText = read.content;
    } else if (cardNode) {
      if (typeof cardNode.text === "string" && cardNode.text.trim()) {
        sourceText = cardNode.text;
      } else if (cardNode.tableData && typeof cardNode.tableData === "object") {
        sourceText = serializeInlineTableDataToCsv(cardNode.tableData as Record<string, unknown>);
      }
    }

    if (!sourceText.trim()) {
      return call.finish({
        error: "No source content found to export. Provide a valid card_id or file_path.",
      });
    }

    const cardTitle = typeof cardNode?.title === "string" ? cardNode.title : undefined;
    const outputPath =
      optString(call.args.output_path) ?? buildDefaultOutputPath(sourcePath, cardTitle, format);

    if (format === "pptx") {
      const aspectRaw = optString(call.args.aspect_ratio);
      const aspectRatio: PresentationAspectRatio =
        aspectRaw === "4:3" || aspectRaw === "9:16" || aspectRaw === "1:1" ? aspectRaw : "16:9";
      const safeSourceDir = sourcePath
        ? dirname(await canvasStore.resolveSafeFilePath(scoped.key, sourcePath))
        : await canvasStore.resolveSafeFilePath(scoped.key, ".");

      const resolvedMediaMap = new Map<string, { bytes: Uint8Array; ext: "png" | "jpg" }>();
      const imgMatches = [...sourceText.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)];
      for (const m of imgMatches) {
        const rawSrc = m[1]?.trim();
        if (!rawSrc || rawSrc.startsWith("data:image/") || resolvedMediaMap.has(rawSrc)) continue;
        const clean = rawSrc
          .replace(/^\/api\/loom\/files\/agent\/[^/]+\//, "")
          .replace(/^\.?\//, "");
        try {
          const absCandidate =
            clean.startsWith("outputs/") || clean.startsWith("sources/")
              ? await canvasStore.resolveSafeFilePath(scoped.key, clean)
              : await canvasStore.resolveSafeFilePath(
                  scoped.key,
                  `${dirname(sourcePath ?? ".")}/${clean}`.replace(/^\.\//, ""),
                );
          if (!existsSync(absCandidate)) continue;
          const lower = absCandidate.toLowerCase();
          if (!lower.endsWith(".png") && !lower.endsWith(".jpg") && !lower.endsWith(".jpeg")) {
            continue;
          }
          resolvedMediaMap.set(rawSrc, {
            bytes: Uint8Array.from(readFileSync(absCandidate)),
            ext: lower.endsWith(".png") ? "png" : "jpg",
          });
        } catch {
          // Ignore unsafe or external image URLs
        }
      }
      void safeSourceDir;

      const compiled = exportPresentationHtmlToPptxBytes(sourceText, {
        title: cardTitle,
        aspectRatio,
        resolveAssetBytes: (rawSrc) => resolvedMediaMap.get(rawSrc) ?? null,
      });

      const absOut = await canvasStore.resolveSafeFilePath(scoped.key, outputPath);
      mkdirSync(dirname(absOut), { recursive: true });
      writeFileSync(absOut, compiled.bytes);

      return call.finish({
        ok: true,
        format,
        projectId,
        ...(cardId ? { cardId } : {}),
        outputPath,
        bytes: compiled.bytes.byteLength,
        slideCount: compiled.slideCount,
        downloadUrl: `/api/loom/files/agent/${scoped.agentId}/${outputPath}`,
      });
    }

    if (format === "csv" || format === "tsv" || format === "json") {
      const serialized = exportTableToFormat(sourceText, format);
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: outputPath,
        text: serialized,
      });
      return call.finish({
        ok: true,
        format,
        projectId,
        ...(cardId ? { cardId } : {}),
        outputPath,
        bytes: Buffer.byteLength(serialized, "utf8"),
        downloadUrl: `/api/loom/files/agent/${scoped.agentId}/${outputPath}`,
      });
    }

    if (format === "html") {
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: outputPath,
        text: sourceText,
      });
      return call.finish({
        ok: true,
        format,
        projectId,
        ...(cardId ? { cardId } : {}),
        outputPath,
        bytes: Buffer.byteLength(sourceText, "utf8"),
        downloadUrl: `/api/loom/files/agent/${scoped.agentId}/${outputPath}`,
      });
    }

    // PDF export
    const absOut = await canvasStore.resolveSafeFilePath(scoped.key, outputPath);
    const workspaceRoot = await canvasStore.resolveSafeFilePath(scoped.key, ".");
    const isHtml =
      sourcePath?.toLowerCase().endsWith(".html") ||
      /<(?:!doctype|html|section|div)\b/i.test(sourceText);
    const pdfRes = await exportHtmlOrMarkdownToPdf(sourceText, {
      format: isHtml ? "html" : "markdown",
      outputPath: absOut,
      title: cardTitle,
      landscape: call.args.landscape === true,
      baseDir: workspaceRoot,
    });
    return call.finish({
      ok: true,
      format: "pdf",
      projectId,
      ...(cardId ? { cardId } : {}),
      outputPath,
      bytes: pdfRes.bytes,
      engine: pdfRes.engine,
      downloadUrl: `/api/loom/files/agent/${scoped.agentId}/${outputPath}`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomExportToolHandlers: ToolHandlers = {
  loom_export_artifact: loomExportArtifact,
};
