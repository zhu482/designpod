import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  getSharedLoomBrowserService,
  sanitizeBrowserSessionId,
} from "@loom/engine/browser/agent-browser-service";
import {
  buildSpecIrFromEvidence,
  evidenceFromWebPayload,
  extractWebViaAgentBrowser,
  WEB_EXTRACTION_DOM_SCRIPT,
  type WebEvalPayload,
} from "@loom/engine/design-system";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { getLoomServices, scopedKeyForRun } from "./run-tools-loom-shared.js";

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

async function loomDesignSystem(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = cleanOptionalString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required." });
  }

  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getDesignSystemStore(scoped.spaceKey);

  try {
    if (action === "list") {
      const listed = await store.listWithMirror();
      const query = cleanOptionalString(call.args.query)?.toLowerCase() ?? "";
      const source = cleanOptionalString(call.args.source) ?? "all";
      const limit =
        typeof call.args.limit === "number" && Number.isFinite(call.args.limit)
          ? Math.max(1, Math.min(50, Math.round(call.args.limit)))
          : 20;

      const filtered = listed.assets.filter((item) => {
        if (source === "preset" && !item.isPreset) return false;
        if (source === "custom" && item.isPreset) return false;
        if (!query) return true;
        return (
          item.name.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query) ||
          item.displayFont.toLowerCase().includes(query) ||
          item.tags.some((t) => t.toLowerCase().includes(query))
        );
      });

      return call.finish({
        ok: true,
        total: listed.assets.length,
        matched: filtered.length,
        assets: filtered.slice(0, limit).map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description,
          isPreset: a.isPreset,
          displayFont: a.displayFont,
          bodyFont: a.bodyFont,
          auditScore: a.auditScore,
          tags: [...a.tags],
          swatches: a.previewSwatches,
        })),
      });
    }

    if (action === "get") {
      const targetId = cleanOptionalString(call.args.asset_id);
      if (!targetId) {
        return call.finish({ error: "asset_id is required for action='get'." });
      }
      const asset = await store.getWithMirror(targetId);
      if (!asset) {
        return call.finish({ error: `Design system '${targetId}' not found.` });
      }
      return call.finish({
        ok: true,
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          source: asset.source,
          isPreset: asset.isPreset,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          markdown: asset.markdown,
          tokensCss: asset.tokensCss,
        },
      });
    }

    if (action === "extract_url") {
      const url = cleanOptionalString(call.args.url);
      if (!url || !/^https?:\/\//i.test(url)) {
        return call.finish({ error: "A valid http(s) url is required for extract_url." });
      }
      const captureMode = call.args.capture_mode === "deep" ? "deep" : "quick";
      const name = cleanOptionalString(call.args.name);
      const evidence = await extractWebViaAgentBrowser(url, { captureMode });
      const ir = buildSpecIrFromEvidence(evidence, { ...(name ? { name } : {}) });
      const asset = store.createFromSpecIr(ir, {
        tags: ["对话提取", "网页提取"],
        note: `对话中从网页提取 (${url})`,
      });
      return call.finish({
        ok: true,
        savedTo: "我的提取",
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          markdown: asset.markdown,
        },
      });
    }

    if (action === "extract_browser") {
      const rawSessionId = cleanOptionalString(call.args.session_id);
      if (!rawSessionId) {
        return call.finish({ error: "session_id is required for extract_browser." });
      }
      const captureMode = call.args.capture_mode === "deep" ? "deep" : "quick";
      const name = cleanOptionalString(call.args.name);
      const start = Date.now();
      const browserService = getSharedLoomBrowserService(services.engineDataRoot);
      const scopedSessionId = `${sanitizeBrowserSessionId(scoped.spaceKey).slice(0, 16)}-${sanitizeBrowserSessionId(rawSessionId)}`;
      const evaluated = await browserService.evaluateReadOnly<WebEvalPayload>(
        scopedSessionId,
        `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`,
      );
      let coverImageUrl: string | undefined;
      try {
        const shot = await browserService.captureScreenshot(scopedSessionId, {
          fullPage: false,
          actor: "ai",
        });
        const mediaDir = join(services.engineDataRoot, "design-systems", scoped.spaceKey, "media");
        mkdirSync(mediaDir, { recursive: true });
        const filename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
        writeFileSync(join(mediaDir, filename), shot.bytes);
        coverImageUrl = `/api/loom/design-systems/media/${filename}`;
      } catch {
        // Optional cover screenshot
      }
      const evidence = evidenceFromWebPayload(
        { ...evaluated.result, url: evaluated.url, title: evaluated.title },
        Date.now() - start,
        { captureMode },
      );
      const ir = buildSpecIrFromEvidence(evidence, { ...(name ? { name } : {}) });
      const asset = store.createFromSpecIr(ir, {
        tags: ["对话提取", "浏览器提取"],
        note: `对话中从浏览器实时会话提取 (${evaluated.url})`,
        ...(coverImageUrl ? { coverImageUrl, previewImages: [coverImageUrl] } : {}),
      });
      return call.finish({
        ok: true,
        savedTo: "我的提取",
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          coverImageUrl: asset.coverImageUrl,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          markdown: asset.markdown,
        },
      });
    }

    if (action === "import_markdown") {
      const markdown = cleanOptionalString(call.args.markdown);
      if (!markdown) {
        return call.finish({ error: "markdown is required for import_markdown." });
      }
      const name = cleanOptionalString(call.args.name);
      const asset = store.importMarkdown({
        markdown,
        ...(name ? { name } : {}),
        tags: ["对话导入"],
      });
      return call.finish({
        ok: true,
        savedTo: "我的提取",
        asset: {
          id: asset.id,
          name: asset.name,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
        },
      });
    }

    if (action === "patch") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) {
        return call.finish({ error: "asset_id is required for patch." });
      }
      const name = cleanOptionalString(call.args.name);
      const description = cleanOptionalString(call.args.description);
      const markdown = cleanOptionalString(call.args.markdown);
      const updated = store.patch(assetId, {
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        ...(markdown ? { markdown } : {}),
        note: "对话中 AI 更新",
      });
      if (!updated) {
        return call.finish({ error: `Design system '${assetId}' not found.` });
      }
      return call.finish({
        ok: true,
        asset: {
          id: updated.id,
          name: updated.name,
          versionCount: updated.versionCount,
          auditScore: updated.audit.totalScore,
          allGatesPassed: updated.audit.gates.allPassed,
        },
      });
    }

    return call.finish({ error: `Unsupported loom_design_system action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomDesignSystemToolHandlers: ToolHandlers = {
  loom_design_system: loomDesignSystem,
};
