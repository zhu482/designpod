import type { RunContext } from "../assembly/run-context.js";
import {
  loomImportExternalDoc,
  loomPatchDoc,
  loomPublishExternalDoc,
} from "./loom-doc/loom-doc-ops.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { loomGenerateArtifact } from "./run-tools-loom-artifact.js";
import { loomPatchTable, loomPatchWebpage, loomUpdateSlide } from "./run-tools-loom-edit.js";
import { loomExportArtifact } from "./run-tools-loom-export.js";
import { loomWebDesignKit } from "./run-tools-loom-web-design.js";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function withCallArgs(call: ToolCall, extra: Record<string, unknown>): ToolCall {
  return {
    ...call,
    args: { ...call.args, ...extra },
    finish: (result: Parameters<ToolCall["finish"]>[0]) => call.finish(result),
  };
}

function withGenerateDefaults(
  call: ToolCall,
  format: "webpage" | "presentation" | "document",
): ToolCall {
  const prompt = optString(call.args.prompt);
  const brief = call.args.design_brief;
  const fallbackPrompt =
    prompt ??
    (typeof brief === "string" && brief.trim()
      ? brief.trim()
      : brief && typeof brief === "object"
        ? JSON.stringify(brief)
        : optString(call.args.title));
  return withCallArgs(call, {
    format,
    ...(fallbackPrompt && !prompt ? { prompt: fallbackPrompt } : {}),
  });
}

async function loomWebpage(ctx: RunContext, call: ToolCall) {
  const explicitAction = optString(call.args.action);
  const action =
    explicitAction ??
    (optString(call.args.find) || optString(call.args.append_body)
      ? "patch"
      : optString(call.args.format)
        ? "export"
        : optString(call.args.prompt) || call.args.design_brief || optString(call.args.title)
          ? "generate"
          : undefined);
  switch (action) {
    case "generate":
      return loomGenerateArtifact(ctx, withGenerateDefaults(call, "webpage"));
    case "patch":
      return loomPatchWebpage(ctx, call);
    case "audit":
      return loomWebDesignKit(ctx, withCallArgs(call, { action: "audit_webpage" }));
    case "list_fonts":
      return loomWebDesignKit(ctx, withCallArgs(call, { action: "list_fonts" }));
    case "list_icons":
      return loomWebDesignKit(ctx, withCallArgs(call, { action: "list_icons" }));
    case "check_image_capability":
      return loomWebDesignKit(ctx, withCallArgs(call, { action: "check_image_capability" }));
    case "export": {
      const format = (optString(call.args.format) ?? "pdf").toLowerCase();
      if (format !== "pdf" && format !== "html") {
        return call.finish({
          error: "format must be 'pdf' or 'html' for loom_webpage(action='export').",
        });
      }
      return loomExportArtifact(ctx, withCallArgs(call, { format }));
    }
    default:
      return call.finish({
        error: `Unsupported loom_webpage action: "${action ?? "(empty)"}". Use generate, patch, audit, list_fonts, list_icons, check_image_capability, or export.`,
      });
  }
}

async function loomSlides(ctx: RunContext, call: ToolCall) {
  const explicitAction = optString(call.args.action);
  const action =
    explicitAction ??
    (optString(call.args.slide_action)
      ? "update_slide"
      : optString(call.args.format)
        ? "export"
        : optString(call.args.prompt) || call.args.design_brief || optString(call.args.title)
          ? "generate"
          : undefined);
  switch (action) {
    case "generate":
      return loomGenerateArtifact(ctx, withGenerateDefaults(call, "presentation"));
    case "update_slide":
      return loomUpdateSlide(ctx, call);
    case "export": {
      const format = (optString(call.args.format) ?? "pptx").toLowerCase();
      if (format !== "pptx" && format !== "pdf" && format !== "html") {
        return call.finish({
          error: "format must be 'pptx', 'pdf', or 'html' for loom_slides(action='export').",
        });
      }
      return loomExportArtifact(ctx, withCallArgs(call, { format }));
    }
    default:
      return call.finish({
        error: `Unsupported loom_slides action: "${action ?? "(empty)"}". Use generate, update_slide, or export.`,
      });
  }
}

async function loomDoc(ctx: RunContext, call: ToolCall) {
  const explicitAction = optString(call.args.action);
  const action =
    explicitAction ??
    (optString(call.args.table_action)
      ? "patch_table"
      : optString(call.args.find) ||
          Array.isArray(call.args.patches) ||
          optString(call.args.append_text)
        ? "patch"
        : optString(call.args.format)
          ? "export"
          : optString(call.args.prompt) || call.args.design_brief || optString(call.args.title)
            ? "generate"
            : undefined);
  switch (action) {
    case "generate":
      return loomGenerateArtifact(ctx, withGenerateDefaults(call, "document"));
    case "patch":
      return loomPatchDoc(ctx, call);
    case "patch_table":
      return loomPatchTable(ctx, call);
    case "import_external":
      return loomImportExternalDoc(ctx, call);
    case "publish_external":
      return loomPublishExternalDoc(ctx, call);
    case "export": {
      const format = (optString(call.args.format) ?? "pdf").toLowerCase();
      if (
        format !== "pdf" &&
        format !== "html" &&
        format !== "csv" &&
        format !== "tsv" &&
        format !== "json"
      ) {
        return call.finish({
          error:
            "format must be one of 'pdf', 'html', 'csv', 'tsv', 'json' for loom_doc(action='export').",
        });
      }
      return loomExportArtifact(ctx, withCallArgs(call, { format }));
    }
    default:
      return call.finish({
        error: `Unsupported loom_doc action: "${action ?? "(empty)"}". Use generate, patch, patch_table, import_external, publish_external, or export.`,
      });
  }
}

export const loomAppToolHandlers: ToolHandlers = {
  loom_webpage: loomWebpage,
  loom_slides: loomSlides,
  loom_doc: loomDoc,
};
