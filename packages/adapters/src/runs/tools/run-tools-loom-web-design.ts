import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { getLoomMediaModelsCatalog } from "@loom/engine/media/models";
import {
  LOOM_FONT_PAIRINGS,
  LOOM_ICON_FAMILIES,
  auditRenderedWebpageHtml,
  searchFontCatalog,
  type FontMood,
} from "@loom/engine/web-design";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { getLoomServices, scopedKeyForRun } from "./run-tools-loom-shared.js";

function cleanStr(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

async function loomWebDesignKit(ctx: RunContext, call: ToolCall) {
  const action = cleanStr(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required (list_fonts | list_icons | check_image_capability | audit_webpage)." });
  }

  try {
    if (action === "list_fonts") {
      const query = cleanStr(call.args.query);
      const mood = cleanStr(call.args.mood) as FontMood | undefined;
      const language = cleanStr(call.args.language) as "zh-CN" | "latin" | "mono" | undefined;
      const fonts = searchFontCatalog({ query, mood, language });
      return call.finish({
        ok: true,
        pairings: LOOM_FONT_PAIRINGS.map((p) => ({
          id: p.id,
          label: p.label,
          mood: p.mood,
          description: p.description,
          display: p.display.name,
          body: p.body.name,
          mono: p.mono.name,
        })),
        fonts: fonts.map((f) => ({
          id: f.id,
          name: f.name,
          cssFamily: f.cssFamily,
          language: f.language,
          category: f.category,
          license: f.license,
          traits: f.traits,
          stylesheetUrl: f.stylesheetUrl,
        })),
        note: "Open DesignBot 自动为生成的 HTML 注入在线 WOFF2 字体链接及本地安全兜底栈；页面 CSS 可直接使用 var(--loom-font-display) / var(--loom-font-body) / var(--loom-font-mono)。",
      });
    }

    if (action === "list_icons") {
      return call.finish({
        ok: true,
        rule: "单个网页只锁定 1 套图标家族与统一线宽，严禁混搭。在 HTML 中写 <i data-loom-icon=\"family:name\" data-size=\"18\" data-stroke=\"1.5\"></i>，Open DesignBot 会在保存前自动无损替换为精准内联 SVG。",
        families: LOOM_ICON_FAMILIES,
      });
    }

    if (action === "check_image_capability") {
      if (!ctx.deps.dataDir) {
        return call.finish({ ok: true, imageGenerationReady: false, fallbackSkill: "ODB SVG Craft" });
      }
      const { mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);
      await mediaReady;
      const [catalog, config] = await Promise.all([
        Promise.resolve(getLoomMediaModelsCatalog()),
        mediaService.getConfig(),
      ]);
      const isProviderReady = (providerId: string): boolean => {
        if (providerId === "codex" || providerId === "codex-cli") {
          return config.cliStatus.codex.available;
        }
        if (providerId === "grok-cli") {
          return config.cliStatus.grok.available;
        }
        return Boolean(config.providers[providerId]?.configured);
      };
      const readyImageModels = catalog.image.filter((m) => isProviderReady(m.provider));
      return call.finish({
        ok: true,
        imageGenerationReady: readyImageModels.length > 0,
        readyModels: readyImageModels.map((m) => ({ id: m.id, label: m.label, provider: m.provider })),
        recommendation:
          readyImageModels.length > 0
            ? "当前已配置真实生图模型：需要摄影或高精主视觉时可直接并行调用 loom_generate_media(kind='image', place_on_canvas=false) 并将生成图片嵌入网页。"
            : "当前未配置真实生图模型：需要主视觉插画、产品硬件或生活场景时，请激活 ODB SVG Craft 技能绘制高精度矢量视觉，绝不留空或画粗糙占位框。",
      });
    }

    if (action === "audit_webpage") {
      const scoped = scopedKeyForRun(ctx);
      if (!scoped || !ctx.deps.dataDir) {
        return call.finish({ error: "Unable to resolve Loom workspace for webpage audit." });
      }
      const filePath = cleanStr(call.args.file_path);
      if (!filePath) {
        return call.finish({ error: "file_path is required for action='audit_webpage'." });
      }
      const { canvasStore } = getLoomServices(ctx.deps.dataDir);
      const read = await canvasStore.readTextFile(scoped.key, filePath);
      if (!read.content.trim()) {
        return call.finish({ error: `Target HTML file is empty: ${filePath}` });
      }

      const captureScreenshots = call.args.capture_screenshots !== false;
      const checkTablet = call.args.check_tablet !== false;
      const checkMobile = call.args.check_mobile !== false;
      let desktopShot: string | undefined;
      let tabletShot: string | undefined;
      let mobileShot: string | undefined;
      if (captureScreenshots) {
        const auditDir = join(ctx.deps.dataDir, "loom-engine", "web-audits", scoped.spaceKey);
        mkdirSync(auditDir, { recursive: true });
        const stamp = Date.now().toString(36);
        desktopShot = join(auditDir, `audit-${stamp}-desktop.png`);
        if (checkTablet) {
          tabletShot = join(auditDir, `audit-${stamp}-tablet.png`);
        }
        if (checkMobile) {
          mobileShot = join(auditDir, `audit-${stamp}-mobile.png`);
        }
      }

      const report = await auditRenderedWebpageHtml(read.content, {
        desktopScreenshotPath: desktopShot,
        tabletScreenshotPath: tabletShot,
        mobileScreenshotPath: mobileShot,
        checkTablet,
        checkMobile,
      });
      return call.finish({
        ok: true,
        filePath,
        ...report,
      });
    }

    return call.finish({ error: `Unsupported loom_web_design_kit action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomWebDesignToolHandlers: ToolHandlers = {
  loom_web_design_kit: loomWebDesignKit,
};
