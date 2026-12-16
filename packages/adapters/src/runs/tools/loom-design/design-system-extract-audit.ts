import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import { pickLoomText } from "@designpod/studio-engine";
import {
  getSharedLoomBrowserService,
  sanitizeBrowserSessionId,
} from "@designpod/studio-engine/browser/agent-browser-service";
import type { LoomDesignSystemStore, WebEvalPayload } from "@designpod/studio-engine/design-system";
import {
  auditDesignSystemMarkdown,
  evidenceFromWebPayload,
  extractImageEvidence,
  extractVideoEvidence,
  extractWebViaAgentBrowser,
  renderDesignSystemV3Markdown,
  renderDesignSystemV4Markdown,
  WEB_EXTRACTION_DOM_SCRIPT,
} from "@designpod/studio-engine/design-system";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import type { RunContext } from "../../assembly/run-context.js";
import type { getLoomServices, scopedKeyForRun } from "../run-tools-loom-shared.js";

const execFileAsync = promisify(execFile);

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

function copyImageToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  absImagePath: string,
): string | undefined {
  try {
    const mediaDir = join(engineDataRoot, "design-systems", spaceKey, "media");
    mkdirSync(mediaDir, { recursive: true });
    const rawExt = extname(absImagePath).toLowerCase();
    const ext = rawExt && [".png", ".jpg", ".jpeg", ".webp"].includes(rawExt) ? rawExt : ".png";
    const filename = `ds-cover-${randomUUID().slice(0, 10)}${ext}`;
    copyFileSync(absImagePath, join(mediaDir, filename));
    return `/api/loom/design-systems/media/${filename}`;
  } catch {
    return undefined;
  }
}

async function extractVideoCoverToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  absVideoPath: string,
): Promise<string | undefined> {
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const mediaDir = join(engineDataRoot, "design-systems", spaceKey, "media");
    mkdirSync(mediaDir, { recursive: true });
    const filename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
    const outPath = join(mediaDir, filename);
    await execFileAsync(
      ffmpegBin,
      ["-v", "error", "-y", "-i", absVideoPath, "-frames:v", "1", outPath],
      { timeout: 15_000 },
    );
    return existsSync(outPath) ? `/api/loom/design-systems/media/${filename}` : undefined;
  } catch {
    return undefined;
  }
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
  const captureMode = args.capture_mode === "deep" ? "deep" : "quick";
  const name = cleanOptionalString(args.name);

  let mode = explicitFrom;
  if (!mode) {
    if (url) mode = "url";
    else if (sessionId) mode = "browser";
    else if (filePathRaw) {
      const ext = extname(filePathRaw).toLowerCase();
      mode = [".mp4", ".mov", ".webm", ".mkv"].includes(ext) ? "video" : "image";
    }
  }

  if (mode === "url") {
    if (!url || !/^https?:\/\//i.test(url)) {
      return { error: "A valid http(s) url is required to extract a design system from URL." };
    }
    const mediaDir = join(services.engineDataRoot, "design-systems", scoped.spaceKey, "media");
    mkdirSync(mediaDir, { recursive: true });
    const shotFilename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
    const shotPath = join(mediaDir, shotFilename);
    const evidence = await extractWebViaAgentBrowser(url, {
      captureMode,
      screenshotPath: shotPath,
    });
    const coverImageUrl = existsSync(shotPath)
      ? `/api/loom/design-systems/media/${shotFilename}`
      : undefined;
    const webTags = [
      pickLoomText(locale, "对话提取", "Chat Extract"),
      pickLoomText(locale, "网页提取", "Web Extract"),
    ];
    const v4Markdown = renderDesignSystemV4Markdown(evidence, {
      ...(name ? { name } : {}),
      liveUrl: url,
      tags: webTags,
    });
    const asset = store.importMarkdown({
      markdown: v4Markdown,
      ...(name ? { name } : {}),
      source: url,
      liveUrl: url,
      tags: webTags,
      ...(coverImageUrl
        ? {
            coverImageUrl,
            previewFrames: [
              {
                url: coverImageUrl,
                label: pickLoomText(locale, "网页首屏视觉", "Webpage Hero Visual"),
                scrollRatio: 0,
              },
            ],
          }
        : {}),
    });
    return {
      ok: true,
      savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
      asset: {
        id: asset.id,
        name: asset.name,
        description: asset.description,
        schemaVersion: asset.schemaVersion,
        liveUrl: asset.liveUrl,
        coverImageUrl: asset.coverImageUrl,
        auditScore: asset.audit.totalScore,
        allGatesPassed: asset.audit.gates.allPassed,
        polarity: evidence.polarity,
        palette: evidence.palette.slice(0, 6),
        markdown: asset.markdown,
      },
    };
  }

  if (mode === "browser") {
    if (!sessionId) {
      return { error: "session_id is required to extract a design system from browser." };
    }
    const start = Date.now();
    const browserService = getSharedLoomBrowserService(services.engineDataRoot);
    const scopedSessionId = `${sanitizeBrowserSessionId(scoped.spaceKey).slice(0, 16)}-${sanitizeBrowserSessionId(sessionId)}`;
    const evaluated = await browserService.evaluateReadOnly<WebEvalPayload>(
      scopedSessionId,
      `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`,
      locale,
    );
    let coverImageUrl: string | undefined;
    try {
      const shot = await browserService.captureScreenshot(scopedSessionId, {
        fullPage: false,
        actor: "ai",
        locale,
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
    const browserTags = [
      pickLoomText(locale, "对话提取", "Chat Extract"),
      pickLoomText(locale, "浏览器提取", "Browser Extract"),
    ];
    const v4Markdown = renderDesignSystemV4Markdown(evidence, {
      ...(name ? { name } : {}),
      ...(evaluated.url ? { liveUrl: evaluated.url } : {}),
      tags: browserTags,
    });
    const asset = store.importMarkdown({
      markdown: v4Markdown,
      ...(name ? { name } : {}),
      ...(evaluated.url ? { source: evaluated.url, liveUrl: evaluated.url } : {}),
      tags: browserTags,
      ...(coverImageUrl
        ? {
            coverImageUrl,
            previewFrames: [
              {
                url: coverImageUrl,
                label: pickLoomText(locale, "浏览器视觉", "Browser Visual"),
                scrollRatio: 0,
              },
            ],
          }
        : {}),
    });
    return {
      ok: true,
      savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
      asset: {
        id: asset.id,
        name: asset.name,
        description: asset.description,
        schemaVersion: asset.schemaVersion,
        liveUrl: asset.liveUrl,
        coverImageUrl: asset.coverImageUrl,
        auditScore: asset.audit.totalScore,
        allGatesPassed: asset.audit.gates.allPassed,
        polarity: evidence.polarity,
        palette: evidence.palette.slice(0, 6),
        markdown: asset.markdown,
      },
    };
  }

  if (mode === "image") {
    if (!filePathRaw) {
      return { error: "file_path is required to extract a design system from image." };
    }
    const { absPath, relPath } = await resolveInputMediaFile(ctx, services, scoped, filePathRaw);
    const evidence = await extractImageEvidence(absPath, {
      sourceLabel: basename(absPath),
      captureMode,
    });
    const imageTags = [
      pickLoomText(locale, "对话提取", "Chat Extract"),
      pickLoomText(locale, "图片提取", "Image Extract"),
    ];
    const v3Markdown = renderDesignSystemV3Markdown(evidence, {
      ...(name ? { name } : {}),
      tags: imageTags,
    });
    const coverImageUrl = copyImageToDesignSystemMedia(
      services.engineDataRoot,
      scoped.spaceKey,
      absPath,
    );
    const asset = store.importMarkdown({
      markdown: v3Markdown,
      ...(name ? { name } : {}),
      source: relPath,
      tags: imageTags,
      ...(coverImageUrl
        ? {
            coverImageUrl,
            previewFrames: [
              {
                url: coverImageUrl,
                label: pickLoomText(locale, "参考视觉", "Reference Visual"),
                scrollRatio: 0,
              },
            ],
          }
        : {}),
    });
    return {
      ok: true,
      savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
      asset: {
        id: asset.id,
        name: asset.name,
        description: asset.description,
        coverImageUrl: asset.coverImageUrl,
        auditScore: asset.audit.totalScore,
        allGatesPassed: asset.audit.gates.allPassed,
        polarity: evidence.polarity,
        palette: evidence.palette.slice(0, 6),
        provenanceNote: evidence.provenanceNote,
        markdown: asset.markdown,
      },
    };
  }

  if (mode === "video") {
    if (!filePathRaw) {
      return { error: "file_path is required to extract a design system from video." };
    }
    const { absPath, relPath } = await resolveInputMediaFile(ctx, services, scoped, filePathRaw);
    const evidence = await extractVideoEvidence(absPath, {
      sourceLabel: basename(absPath),
      captureMode,
    });
    const videoTags = [
      pickLoomText(locale, "对话提取", "Chat Extract"),
      pickLoomText(locale, "视频提取", "Video Extract"),
    ];
    const v3Markdown = renderDesignSystemV3Markdown(evidence, {
      ...(name ? { name } : {}),
      tags: videoTags,
    });
    const coverImageUrl = await extractVideoCoverToDesignSystemMedia(
      services.engineDataRoot,
      scoped.spaceKey,
      absPath,
    );
    const asset = store.importMarkdown({
      markdown: v3Markdown,
      ...(name ? { name } : {}),
      source: relPath,
      tags: videoTags,
      ...(coverImageUrl
        ? {
            coverImageUrl,
            previewFrames: [
              {
                url: coverImageUrl,
                label: pickLoomText(locale, "关键帧视觉", "Keyframe Visual"),
                scrollRatio: 0,
              },
            ],
          }
        : {}),
    });
    return {
      ok: true,
      savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
      asset: {
        id: asset.id,
        name: asset.name,
        description: asset.description,
        coverImageUrl: asset.coverImageUrl,
        auditScore: asset.audit.totalScore,
        allGatesPassed: asset.audit.gates.allPassed,
        polarity: evidence.polarity,
        palette: evidence.palette.slice(0, 6),
        provenanceNote: evidence.provenanceNote,
        markdown: asset.markdown,
      },
    };
  }

  return {
    error:
      "Specify extract_from ('url' | 'browser' | 'image' | 'video') with url, session_id, or file_path.",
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
