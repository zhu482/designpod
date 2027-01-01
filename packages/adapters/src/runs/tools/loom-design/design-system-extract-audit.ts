import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { scopedBrowserSessionId } from "@designpod/canvas-contracts/browser-protocol";
import type { DesignSystemExtractInput } from "@designpod/canvas-contracts/design-system";
import { pickLoomText } from "@designpod/studio-engine";
import type {
  DesignSystemMultimodalRunner,
  LoomDesignSystemStore,
} from "@designpod/studio-engine/design-system";
import {
  auditDesignSystemMarkdown,
  extractDesignSystemAsset,
  resolveDefaultCaptureMode,
  V7_DISTILL_SYSTEM_INSTRUCTIONS,
} from "@designpod/studio-engine/design-system";
import type { RunContext } from "../../assembly/run-context.js";
import type { getLoomServices, scopedKeyForRun } from "../run-tools-loom-shared.js";

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

async function resolveInputMediaFile(
  ctx: RunContext,
  services: ReturnType<typeof getLoomServices>,
  scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>,
  rawPath: string,
): Promise<{ absPath: string; relPath: string }> {
  const trimmed = rawPath.trim();
  let relPath = trimmed;
  if (trimmed.startsWith("personal-asset:")) {
    const assetId = trimmed.slice("personal-asset:".length).trim();
    if (!assetId) {
      throw new Error(`Invalid personal asset reference: "${rawPath}"`);
    }
    const personalStore = services.getPersonalAssetStore(ctx.run.spaceId);
    const { file } = await personalStore.useInWorkspace(services.canvasStore, {
      agentId: scoped.key,
      assetId,
    });
    relPath = file.path;
  }
  const absPath = await services.canvasStore.resolveSafeFilePath(scoped.key, relPath);
  if (!existsSync(absPath)) {
    throw new Error(`File not found in workspace: "${rawPath}"`);
  }
  return { absPath, relPath };
}

function buildChatMultimodalRunner(ctx: RunContext): DesignSystemMultimodalRunner | undefined {
  const runtime = ctx.deps?.runtime;
  const runModel = ctx.runModel;
  if (!runtime || !runModel) return undefined;
  return async (prompt, imagePaths, options) => {
    const images = (imagePaths ?? [])
      .filter((p) => existsSync(p))
      .map((p, idx) => {
        const ext = extname(p).toLowerCase();
        const mimeType =
          ext === ".jpg" || ext === ".jpeg"
            ? ("image/jpeg" as const)
            : ext === ".webp"
              ? ("image/webp" as const)
              : ("image/png" as const);
        return {
          name: `frame-${idx + 1}${ext || ".png"}`,
          mimeType,
          data: new Uint8Array(readFileSync(p)),
        };
      });
    const chunks: string[] = [];
    let doneText = "";
    const subRunId = `ds-extract-${Date.now().toString(36)}`;
    const effectiveModel = options?.reasoning
      ? { ...runModel, thinkingLevel: options.reasoning }
      : runModel;
    for await (const event of runtime.run(
      {
        botId: ctx.run.botId,
        threadId: subRunId,
        runId: subRunId,
        model: effectiveModel,
        instructions: V7_DISTILL_SYSTEM_INSTRUCTIONS,
        prompt,
        ...(images.length > 0 ? { currentTurnImages: images } : {}),
        history: [],
        tools: [],
        allowSilentEmpty: true,
        usageOperationKind: "answer",
      },
      {
        operationId: subRunId,
        traceId: subRunId,
        spaceId: ctx.run.spaceId,
        userId: ctx.run.userId,
        botId: ctx.run.botId,
        runId: subRunId,
      },
    )) {
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    return chunks.join("").trim() || doneText;
  };
}

export async function extractCustomDesignSystem(input: {
  readonly ctx: RunContext;
  readonly services: ReturnType<typeof getLoomServices>;
  readonly scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>;
  readonly store: LoomDesignSystemStore;
  readonly locale?: string;
  readonly args: Record<string, unknown>;
}) {
  const { ctx, services, scoped, store, locale, args } = input;
  const explicitFrom = cleanOptionalString(args.extract_from)?.toLowerCase();
  const url = cleanOptionalString(args.url);
  const sessionId = cleanOptionalString(args.session_id);
  const filePathRaw = cleanOptionalString(args.file_path) ?? cleanOptionalString(args.path);
  const inlineHtml = cleanOptionalString(args.html);
  const explicitCaptureMode =
    args.capture_mode === "quick" || args.capture_mode === "deep" ? args.capture_mode : undefined;
  const name = cleanOptionalString(args.name);

  let mode = explicitFrom;
  if (!mode) {
    if (url) mode = "url";
    else if (sessionId) mode = "browser";
    else if (inlineHtml) mode = "html";
    else if (filePathRaw) {
      const ext = extname(filePathRaw).toLowerCase();
      if ([".html", ".htm"].includes(ext)) mode = "html";
      else if ([".mp4", ".mov", ".webm", ".mkv"].includes(ext)) mode = "video";
      else mode = "image";
    }
  }
  const canonicalMode: DesignSystemExtractInput["mode"] =
    mode === "browser" ? "browser-session" : ((mode as DesignSystemExtractInput["mode"]) ?? "url");
  const captureMode = resolveDefaultCaptureMode(canonicalMode, explicitCaptureMode);

  let extractInput: DesignSystemExtractInput;
  let localFilePath: string | undefined;
  let sourceOverride: string | undefined;
  let scopedSessionId: string | undefined;

  if (mode === "url") {
    if (!url || !/^https?:\/\//i.test(url)) {
      return { error: "A valid http(s) url is required to extract a design system from URL." };
    }
    extractInput = {
      mode: "url",
      url,
      captureMode,
      ...(name ? { name } : {}),
    };
  } else if (mode === "browser") {
    if (!sessionId) {
      return { error: "session_id is required to extract a design system from browser." };
    }
    scopedSessionId = scopedBrowserSessionId(scoped.spaceKey, sessionId);
    extractInput = {
      mode: "browser-session",
      sessionId,
      captureMode,
      ...(name ? { name } : {}),
    };
  } else if (mode === "html") {
    if (!inlineHtml && !filePathRaw) {
      return { error: "html content or file_path (.html) is required to extract from HTML." };
    }
    if (filePathRaw) {
      const resolved = await resolveInputMediaFile(ctx, services, scoped, filePathRaw);
      localFilePath = resolved.absPath;
      sourceOverride = resolved.relPath;
    }
    extractInput = {
      mode: "html",
      ...(inlineHtml ? { html: inlineHtml } : {}),
      ...(sourceOverride ? { sourceLabel: sourceOverride } : {}),
      captureMode,
      ...(name ? { name } : {}),
    };
  } else if (mode === "image" || mode === "video") {
    if (!filePathRaw) {
      return { error: `file_path is required to extract a design system from ${mode}.` };
    }
    const resolved = await resolveInputMediaFile(ctx, services, scoped, filePathRaw);
    localFilePath = resolved.absPath;
    sourceOverride = resolved.relPath;
    extractInput = {
      mode,
      captureMode,
      ...(name ? { name } : {}),
    };
  } else {
    return {
      error:
        "Specify extract_from ('url' | 'browser' | 'image' | 'video' | 'html') with url, session_id, file_path, or html.",
    };
  }

  const runMultimodalPrompt = captureMode === "deep" ? buildChatMultimodalRunner(ctx) : undefined;
  const result = await extractDesignSystemAsset({
    store,
    engineDataRoot: services.engineDataRoot,
    spaceKey: scoped.spaceKey,
    input: extractInput,
    ...(locale ? { locale } : {}),
    ...(localFilePath ? { localFilePath } : {}),
    ...(sourceOverride ? { sourceOverride } : {}),
    ...(scopedSessionId ? { scopedBrowserSessionId: scopedSessionId } : {}),
    browserActor: "ai",
    extraTags: [pickLoomText(locale, "对话提取", "Chat Extract")],
    ...(runMultimodalPrompt ? { runMultimodalPrompt } : {}),
  });

  const { asset, evidence, extractedDepth, fallbackReason } = result;
  return {
    ok: true,
    savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
    extractedDepth,
    ...(fallbackReason ? { fallbackReason } : {}),
    asset: {
      id: asset.id,
      name: asset.name,
      description: asset.description,
      schemaVersion: asset.schemaVersion,
      depth: asset.depth,
      granularity: asset.granularity,
      ...(asset.liveUrl ? { liveUrl: asset.liveUrl } : {}),
      ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
      auditScore: asset.audit.totalScore,
      allGatesPassed: asset.audit.gates.allPassed,
      polarity: evidence.polarity,
      palette: evidence.palette.slice(0, 6),
      provenanceNote: evidence.provenanceNote,
      markdown: asset.markdown,
    },
  };
}

export async function auditDesignSystemSpec(
  store: LoomDesignSystemStore,
  args: Record<string, unknown>,
  locale?: string,
) {
  const assetId = cleanOptionalString(args.asset_id);
  const rawMarkdown = cleanOptionalString(args.markdown);
  if (!assetId && !rawMarkdown) {
    return { error: "Provide asset_id or markdown for action='audit_design_system'." };
  }
  const asset = assetId ? await store.getWithMirror(assetId) : null;
  if (assetId && !asset) {
    return { error: `Design system '${assetId}' not found.` };
  }
  const targetMarkdown = rawMarkdown ?? asset!.markdown;
  const { audit } = auditDesignSystemMarkdown(targetMarkdown);
  const g = audit.gates;
  const recommendations: string[] = [];
  if (!g.yamlParsedOk) {
    recommendations.push(
      g.yamlError ||
        pickLoomText(
          locale,
          "补充完整规范化的 YAML token 区块",
          "Add a complete, valid YAML token block",
        ),
    );
  }
  if (!g.frontmatterOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "补充 YAML frontmatter 中的 name 与 description 字段",
        "Add name and description fields in YAML frontmatter",
      ),
    );
  }
  if (!g.symmetryOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "确保 light/dark 双极色彩 token 键集合对称完整（>=20 个键）",
        "Ensure symmetric and complete light/dark color token key sets (>=20 keys)",
      ),
    );
  }
  if (!g.contrastOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "提升前景 ink 与背景/主色之间的 WCAG AA 对比度（>=4.5:1）",
        "Improve WCAG AA contrast between foreground ink and background/primary colors (>=4.5:1)",
      ),
    );
  }
  if (!g.typoCompleteOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "补齐字体族、替代字体与中文回退链（如 PingFang SC）",
        "Complete font families, fallbacks, and CJK/system fallback stacks",
      ),
    );
  }
  if (!g.motionCleanOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "补充动效时长、缓动曲线与动效性格描述",
        "Add motion durations, easing curves, and motion personality notes",
      ),
    );
  }
  if (!g.sigComponentsOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "补充圆角层级定义（>=3 类组件）或生图美学 DNA",
        "Add radius scale definitions (>=3 component types) or visual generation DNA",
      ),
    );
  }
  if (!g.dosDontsOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "补充至少 2 条 Do 与 2 条 Don't 设计禁忌清单",
        "Add at least 2 Do and 2 Don't design guidelines",
      ),
    );
  }
  if (!g.elementRadiiOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "补齐卡片、按钮、输入框等元素的圆角约束",
        "Complete corner radius rules for cards, buttons, inputs, and other elements",
      ),
    );
  }
  if (!g.proseYamlConsistentOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "保持正文陈述的颜色十六进制值与 YAML token 定义一致",
        "Keep hex color values referenced in prose consistent with YAML token definitions",
      ),
    );
  }
  if (!g.materialsCraftOk) {
    recommendations.push(
      pickLoomText(
        locale,
        "完善材质质感、表面光影与美学签名要素",
        "Refine surface materials, lighting cues, and signature aesthetic details",
      ),
    );
  }
  if (g.strayProseHexes.length > 0) {
    const hexPreview = g.strayProseHexes.slice(0, 5).join(", ");
    recommendations.push(
      pickLoomText(
        locale,
        `将正文中游离色值 (${hexPreview}) 收敛到正式色彩 token`,
        `Consolidate stray hex values (${hexPreview}) in prose into formal color tokens`,
      ),
    );
  }
  for (const fix of audit.lightAudit.fixes.slice(0, 4)) {
    recommendations.push(
      pickLoomText(locale, `Light 模式修复建议：${fix}`, `Light mode fix: ${fix}`),
    );
  }
  for (const fix of audit.darkAudit.fixes.slice(0, 4)) {
    recommendations.push(
      pickLoomText(locale, `Dark 模式修复建议：${fix}`, `Dark mode fix: ${fix}`),
    );
  }

  return {
    ok: true,
    action: "audit_design_system",
    ...(asset ? { assetId: asset.id, name: asset.name } : {}),
    totalScore: audit.totalScore,
    allGatesPassed: g.allPassed,
    scoreBreakdown: audit.scoreBreakdown,
    gates: g,
    contrastAudit: { light: audit.lightAudit, dark: audit.darkAudit },
    recommendations,
  };
}
