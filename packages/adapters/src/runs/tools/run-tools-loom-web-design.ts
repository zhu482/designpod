import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isLoomMediaProviderReady } from "@designpod/canvas-contracts/ipc";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import type { FontMood, ReferenceFidelityTarget } from "@designpod/studio-engine/web-design";
import {
  auditRenderedWebpageHtml,
  DESIGNPOD_FONT_PAIRINGS,
  DESIGNPOD_ICON_FAMILIES,
  searchFontCatalog,
} from "@designpod/studio-engine/web-design";
import type { MultiToolImageInput } from "../../media/tool-result-image.js";
import { multiImageToolResult } from "../../media/tool-result-image.js";
import type { RunContext } from "../assembly/run-context.js";
import { loadLocalImageFileBytes } from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveLoomWorkspacePathForRun,
  resolveTargetProjectId,
  scopedKeyForRun,
} from "./run-tools-loom-shared.js";

function cleanStr(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

async function loomWebDesignKit(ctx: RunContext, call: ToolCall) {
  const action = cleanStr(call.args.action);
  if (!action) {
    return call.finish({
      error:
        "action is required (list_fonts | list_icons | check_image_capability | audit_webpage).",
    });
  }

  try {
    if (action === "list_fonts") {
      const query = cleanStr(call.args.query);
      const mood = cleanStr(call.args.mood) as FontMood | undefined;
      const language = cleanStr(call.args.language) as "zh-CN" | "latin" | "mono" | undefined;
      const fonts = searchFontCatalog({ query, mood, language });
      return call.finish({
        ok: true,
        pairings: DESIGNPOD_FONT_PAIRINGS.map((p) => ({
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
          loadedFamily: f.loadedFamily,
          ...(f.aliases ? { aliases: f.aliases } : {}),
          language: f.language,
          category: f.category,
          license: f.license,
          traits: f.traits,
          ...(f.displayOnly ? { displayOnly: true } : {}),
          stylesheetUrl: f.stylesheetUrl,
          ...(f.stylesheetUrls ? { stylesheetUrls: f.stylesheetUrls } : {}),
        })),
        note: "DesignPod 内置 33 款免费商用中英/等宽字体：只要在 CSS（`--loom-font-display`/`--loom-font-body`/`--loom-font-mono` 或 `font-family`）或 `DESIGN.md` 中写到任意库内字体名，保存前会自动按需注入高速在线 WOFF2 切片及本地安全兜底栈，无需手写外链。",
      });
    }

    if (action === "list_icons") {
      return call.finish({
        ok: true,
        rule: '单个网页只锁定 1 套图标家族与统一线宽，严禁混搭。在 HTML 中写 <i data-loom-icon="family:name" data-size="18" data-stroke="1.5"></i>，DesignPod 会在保存前自动无损替换为精准内联 SVG。',
        families: DESIGNPOD_ICON_FAMILIES,
      });
    }

    if (action === "check_image_capability") {
      if (!ctx.deps.dataDir) {
        return call.finish({
          ok: true,
          imageGenerationReady: false,
          fallbackSkill: "DesignPod SVG Craft",
        });
      }
      const { mediaService, mediaReady } = getLoomServices(ctx.deps.dataDir);
      await mediaReady;
      const [catalog, config] = await Promise.all([
        Promise.resolve(getLoomMediaModelsCatalog()),
        mediaService.getConfig(),
      ]);
      const readyImageModels = catalog.image.filter((m) =>
        isLoomMediaProviderReady(config, m.provider),
      );
      return call.finish({
        ok: true,
        imageGenerationReady: readyImageModels.length > 0,
        readyModels: readyImageModels.map((m) => ({
          id: m.id,
          label: m.label,
          provider: m.provider,
        })),
        recommendation:
          readyImageModels.length > 0
            ? "当前已配置真实生图模型：需要摄影、产品或主视觉插画时直接使用真实生图（或个人库真图）嵌入网页，普通图标用 data-loom-icon，严禁手绘大段装饰性/场景 SVG。"
            : "当前未配置真实生图模型：优先使用强字阶排版、真实可交互 UI 演示或结构化规格表撑场面，避免手绘粗糙 SVG 插画；仅在用户明确要求矢量图/数据图表时使用精简 SVG。",
      });
    }

    if (action === "audit_webpage") {
      const scoped = scopedKeyForRun(ctx);
      if (!scoped || !ctx.deps.dataDir) {
        return call.finish({ error: "Unable to resolve Loom workspace for webpage audit." });
      }
      const services = getLoomServices(ctx.deps.dataDir);
      const { canvasStore } = services;
      let filePath = cleanStr(call.args.file_path);
      if (!filePath) {
        const cardId = cleanStr(call.args.card_id);
        if (cardId) {
          const projectId = await resolveTargetProjectId(
            canvasStore,
            scoped.key,
            cleanStr(call.args.project_id),
          ).catch(() => "default");
          const snap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
          const basicNodes = Array.isArray(snap?.state?.workbenchBasicNodes)
            ? (snap!.state!.workbenchBasicNodes as Array<Record<string, unknown>>)
            : [];
          const hit = basicNodes.find((n) => n && typeof n === "object" && n.id === cardId);
          const resolved =
            typeof hit?.projectFilePath === "string" && hit.projectFilePath.trim()
              ? hit.projectFilePath.trim()
              : undefined;
          if (resolved) filePath = resolved;
        }
      }
      if (!filePath) {
        return call.finish({
          error: "file_path or card_id is required for action='audit_webpage'.",
        });
      }
      const read = await canvasStore.readTextFile(scoped.key, filePath);
      if (!read.content.trim()) {
        return call.finish({ error: `Target HTML file is empty: ${filePath}` });
      }

      const workspacePath = resolveLoomWorkspacePathForRun(
        ctx.deps.dataDir,
        ctx.run.spaceId,
        ctx.run.botId,
        ctx.thread?.groupId ?? null,
      );

      // Resolve reference-fidelity target strictly from explicit design_system_id (never hidden project locks)
      let referenceTarget: ReferenceFidelityTarget | undefined;
      let checkedReference: { readonly id: string; readonly name: string } | undefined;
      try {
        const resolvedDsId = cleanStr(call.args.design_system_id);
        if (resolvedDsId) {
          const dsStore = services.getDesignSystemStore(scoped.spaceKey);
          const ds = await dsStore.getWithMirror(resolvedDsId);
          if (ds) {
            checkedReference = { id: ds.id, name: ds.name };
            const tax = ds.taxonomy;
            if (tax && (tax.kind === "design-system" || tax.kind === "web")) {
              const tone = tax.tone === "light" || tax.tone === "dark" ? tax.tone : undefined;
              if (tone || tax.fontStyle || tax.surfaceCraft || tax.surfaceScope) {
                referenceTarget = {
                  referenceName: ds.name,
                  ...(tone ? { tone } : {}),
                  ...(tax.fontStyle ? { fontStyle: tax.fontStyle } : {}),
                  ...(tax.surfaceCraft ? { surfaceCraft: tax.surfaceCraft } : {}),
                  ...(tax.surfaceScope ? { surfaceScope: tax.surfaceScope } : {}),
                };
              }
            }
          }
        }
      } catch {
        // Non-blocking: proceed with standard DOM & AI-slop audit if reference lookup fails.
      }

      const captureScreenshots = call.args.capture_screenshots !== false;
      const checkTablet = call.args.check_tablet !== false;
      const checkMobile = call.args.check_mobile !== false;
      let desktopShot: string | undefined;
      let tabletShot: string | undefined;
      let mobileShot: string | undefined;
      let screenshotFiles:
        | { readonly desktop?: string; readonly tablet?: string; readonly mobile?: string }
        | undefined;
      if (captureScreenshots) {
        // Save screenshots INSIDE workspace (`outputs/audits/`) so `loom_canvas_query(action: "read_file")` can inspect them
        // directly without hitting outside-workspace access restrictions.
        const auditDir = workspacePath
          ? join(workspacePath, "outputs", "audits")
          : join(ctx.deps.dataDir, "loom-engine", "web-audits", scoped.spaceKey);
        mkdirSync(auditDir, { recursive: true });
        const stamp = Date.now().toString(36);
        const desktopRel = `outputs/audits/audit-${stamp}-desktop.png`;
        const tabletRel = `outputs/audits/audit-${stamp}-tablet.png`;
        const mobileRel = `outputs/audits/audit-${stamp}-mobile.png`;
        desktopShot = join(auditDir, `audit-${stamp}-desktop.png`);
        if (checkTablet) {
          tabletShot = join(auditDir, `audit-${stamp}-tablet.png`);
        }
        if (checkMobile) {
          mobileShot = join(auditDir, `audit-${stamp}-mobile.png`);
        }
        if (workspacePath) {
          screenshotFiles = {
            desktop: desktopRel,
            ...(checkTablet ? { tablet: tabletRel } : {}),
            ...(checkMobile ? { mobile: mobileRel } : {}),
          };
        }
      }

      // Resolve the HTML file's actual directory as baseDir so relative assets like `../images/*.png`
      // resolve natively inside the headless browser audit without false broken-image errors.
      const htmlFileDir = workspacePath ? dirname(join(workspacePath, filePath)) : undefined;

      const report = await auditRenderedWebpageHtml(read.content, {
        desktopScreenshotPath: desktopShot,
        tabletScreenshotPath: tabletShot,
        mobileScreenshotPath: mobileShot,
        checkTablet,
        checkMobile,
        ...(htmlFileDir ? { baseDir: htmlFileDir } : {}),
        ...(workspacePath ? { workspaceDir: workspacePath } : {}),
        ...(referenceTarget ? { referenceTarget } : {}),
      });
      const previewImages: MultiToolImageInput[] = [];
      if (ctx.computer?.modelSeesImages) {
        const shots: Array<{ label: string; path: string | undefined }> = [
          { label: "Desktop 1440x900", path: report.desktopScreenshotPath },
          { label: "Mobile 390x844", path: report.mobileScreenshotPath },
          { label: "Tablet 768x1024", path: report.tabletScreenshotPath },
        ];
        for (const shot of shots) {
          const bytes = loadLocalImageFileBytes(shot.path);
          if (bytes) {
            previewImages.push({ label: shot.label, bytes });
          }
        }
      }
      return call.finish(
        await multiImageToolResult(
          previewImages,
          {
            ok: true,
            filePath,
            ...(checkedReference ? { checkedReference } : {}),
            ...(screenshotFiles ? { screenshotFiles } : {}),
            ...report,
          },
          Boolean(ctx.computer?.modelSeesImages),
          { maxImages: 3, maxEdge: 1280 },
        ),
      );
    }

    return call.finish({ error: `Unsupported loom_webpage toolkit action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export { loomWebDesignKit };
