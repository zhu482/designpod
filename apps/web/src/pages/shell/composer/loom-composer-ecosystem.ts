import type { LoomPersonalAsset } from "@designpod/canvas-contracts";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type { LoomWorkflowSummary } from "@designpod/canvas-contracts/workflow-graph";
import type { ComposerMention } from "@designpod/core";
import type { MessageDescriptor } from "@lingui/core";
import { i18n as coreI18n } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { encodeLoomAgentFileUrl, loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";

export type ComposerLoomCommandGroup = "create" | "ecosystem";

export type ComposerLoomCommandIcon =
  | "image"
  | "video"
  | "webpage"
  | "presentation"
  | "storyboard"
  | "design-system"
  | "save-library"
  | "workflow"
  | "schedule"
  | "inspiration"
  | "library";

export interface ComposerLoomCommand {
  readonly id: string;
  readonly group: ComposerLoomCommandGroup;
  readonly command: string;
  readonly label: string;
  readonly description: string;
  readonly icon: ComposerLoomCommandIcon;
  readonly aliases: readonly string[];
  readonly mode: "prompt" | "action";
  readonly placeholder?: string | undefined;
  readonly allowEmptySubmit?: boolean | undefined;
  readonly buildPrompt?: ((draft: string) => string) | undefined;
}

function wrapCommandPrompt(header: string, draft: string, fallbackTask?: string): string {
  const body = draft.trim();
  if (body) return `${header}\n${body}`;
  return fallbackTask ? `${header}\n${fallbackTask}` : header;
}

interface LoomSlashCommandDef {
  readonly id: string;
  readonly group: ComposerLoomCommandGroup;
  readonly command: string;
  readonly labelMsg: MessageDescriptor;
  readonly descriptionMsg: MessageDescriptor;
  readonly icon: ComposerLoomCommandIcon;
  readonly aliases: readonly string[];
  readonly mode: "prompt" | "action";
  readonly placeholderMsg?: MessageDescriptor | undefined;
  readonly allowEmptySubmit?: boolean | undefined;
  readonly buildPrompt?: ((draft: string) => string) | undefined;
}

const DESIGNPOD_SLASH_COMMAND_DEFS: readonly LoomSlashCommandDef[] = [
  {
    id: "create-image",
    group: "create",
    command: "/image",
    labelMsg: msg`Canvas image`,
    descriptionMsg: msg`Generate an image card on the current canvas with live preview`,
    icon: "image",
    aliases: ["image", "img", "tu", "生图", "画图", "图片"],
    mode: "prompt",
    placeholderMsg: msg`Describe the scene, composition, lighting, or aspect ratio…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成一张图片卡片并同步展示]", draft),
  },
  {
    id: "create-video",
    group: "create",
    command: "/video",
    labelMsg: msg`Canvas video`,
    descriptionMsg: msg`Generate a dynamic video or storyboard clip card on the canvas`,
    icon: "video",
    aliases: ["video", "shipin", "视频", "短片"],
    mode: "prompt",
    placeholderMsg: msg`Describe the video shot, subject motion, and camera movement…`,
    buildPrompt: (draft) => wrapCommandPrompt("[创作指令：请在当前画布生成一段视频卡片]", draft),
  },
  {
    id: "create-webpage",
    group: "create",
    command: "/web",
    labelMsg: msg`Interactive webpage`,
    descriptionMsg: msg`Generate an interactive webpage or prototype card on the canvas`,
    icon: "webpage",
    aliases: ["web", "webpage", "html", "ui", "网页", "原型"],
    mode: "prompt",
    placeholderMsg: msg`Describe the page structure, visual style, or core interactions…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成可交互网页/原型卡片]", draft),
  },
  {
    id: "create-presentation",
    group: "create",
    command: "/slides",
    labelMsg: msg`Presentation`,
    descriptionMsg: msg`Generate a structured multi-slide presentation deck on the canvas`,
    icon: "presentation",
    aliases: ["ppt", "slides", "deck", "presentation", "演示", "演示文稿", "幻灯片"],
    mode: "prompt",
    placeholderMsg: msg`Enter presentation topic, slide count, or target audience…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成多页演示文稿卡片]", draft),
  },
  {
    id: "create-storyboard",
    group: "create",
    command: "/storyboard",
    labelMsg: msg`Storyboard`,
    descriptionMsg: msg`Break down narrative shots into a canvas storyboard script card`,
    icon: "storyboard",
    aliases: ["storyboard", "fenjing", "分镜", "脚本"],
    mode: "prompt",
    placeholderMsg: msg`Enter story synopsis, shot count, or duration…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成镜头分镜脚本卡片]", draft),
  },
  {
    id: "pick-design-system",
    group: "ecosystem",
    command: "/design-system",
    labelMsg: msg`Choose design system`,
    descriptionMsg: msg`Attach a DESIGN.md from curated presets or your extractions`,
    icon: "design-system",
    aliases: [
      "design",
      "design-system",
      "ds",
      "style",
      "token",
      "设计规范",
      "设计系统",
      "规范",
      "配色",
    ],
    mode: "action",
  },
  {
    id: "save-to-library",
    group: "ecosystem",
    command: "/save",
    labelMsg: msg`Save to library`,
    descriptionMsg: msg`Save current chat conclusions or canvas deliverables to your personal library`,
    icon: "save-library",
    aliases: ["save", "ruku", "入库", "沉淀", "存到资料库", "library"],
    mode: "prompt",
    allowEmptySubmit: true,
    placeholderMsg: msg`Optional: add asset title, tags, or specify cards to save…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt(
        "[生态指令：请将当前对话的核心结论或最新画布产物整理并沉淀保存到个人资料库]",
        draft,
      ),
  },
  {
    id: "open-workflows",
    group: "ecosystem",
    command: "/workflows",
    labelMsg: msg`Workflows`,
    descriptionMsg: msg`Open and run automated multi-step creative workflows`,
    icon: "workflow",
    aliases: ["workflow", "wf", "flow", "工作流", "自动化"],
    mode: "action",
  },
  {
    id: "open-schedule",
    group: "ecosystem",
    command: "/schedule",
    labelMsg: msg`Scheduled tasks`,
    descriptionMsg: msg`View or create recurring scheduled tasks`,
    icon: "schedule",
    aliases: ["schedule", "cron", "routine", "定时", "定时任务", "日程"],
    mode: "action",
  },
  {
    id: "open-inspiration",
    group: "ecosystem",
    command: "/inspiration",
    labelMsg: msg`Inspiration`,
    descriptionMsg: msg`Browse the inspiration gallery and remix references onto the canvas`,
    icon: "inspiration",
    aliases: ["inspiration", "inspo", "灵感", "找灵感", "参考"],
    mode: "action",
  },
  {
    id: "open-library",
    group: "ecosystem",
    command: "/library",
    labelMsg: msg`Personal library`,
    descriptionMsg: msg`Manage saved brand specs, documents, and visual assets`,
    icon: "library",
    aliases: ["assets", "knowledge", "lib", "资料库", "素材"],
    mode: "action",
  },
  {
    id: "import-figma",
    group: "create",
    command: "/figma",
    labelMsg: msg`Import Figma`,
    descriptionMsg: msg`Parse a Figma file into editable canvas components or design systems`,
    icon: "design-system",
    aliases: ["figma", "fig", "导入figma", "设计稿"],
    mode: "prompt",
    placeholderMsg: msg`Enter workspace .fig file path or describe frames to import…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt('[创作指令：请调用 loom_canvas(action="import_figma") 导入并解析 Figma 设计稿]', draft),
  },
  {
    id: "edit-clip",
    group: "create",
    command: "/clip",
    labelMsg: msg`Video clip editor`,
    descriptionMsg: msg`Arrange video clips, trim duration, and add music to the canvas timeline`,
    icon: "video",
    aliases: ["clip", "cut", "剪辑", "时间轴", "配乐"],
    mode: "prompt",
    placeholderMsg: msg`Describe clip order, trim points, or background music mood…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请使用 loom_clip 编排并更新视频剪辑时间轴]", draft),
  },
  {
    id: "export-artifact",
    group: "ecosystem",
    command: "/export",
    labelMsg: msg`Export artifact`,
    descriptionMsg: msg`Export canvas webpages, slides, documents, or images as PDF / PPTX / PNG`,
    icon: "save-library",
    aliases: ["export", "pdf", "pptx", "png", "导出", "打包"],
    mode: "prompt",
    allowEmptySubmit: true,
    placeholderMsg: msg`Specify canvas cards and export format (e.g. PDF / PPTX / PNG / ZIP)…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt(
        "[生态指令：请使用对应 App 工具的 action='export'（loom_slides / loom_webpage / loom_doc）将当前画布成果导出为可交付文件]",
        draft,
        "请导出当前聚焦的画布成品（默认自适应最佳交付格式）。",
      ),
  },
  {
    id: "browser-collect",
    group: "ecosystem",
    command: "/browse",
    labelMsg: msg`Web / Chrome capture`,
    descriptionMsg: msg`Visit pages via built-in browser or Chrome to capture visual references onto the canvas`,
    icon: "webpage",
    aliases: ["browser", "chrome", "采集", "网页采集", "浏览器采集", "竞品"],
    mode: "prompt",
    placeholderMsg: msg`Enter target URL or open tab notes and what to capture…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt(
        "[生态指令：请用画布浏览器（或我的 Chrome）打开并采集页面视觉参考到当前画布]",
        draft,
      ),
  },
  {
    id: "workspace-diagnostics",
    group: "ecosystem",
    command: "/doctor",
    labelMsg: msg`Workspace diagnostics`,
    descriptionMsg: msg`Check image/video models, CLI tools, browser policy, and readiness status`,
    icon: "workflow",
    aliases: ["doctor", "diag", "status", "诊断", "排查", "模型状态"],
    mode: "prompt",
    allowEmptySubmit: true,
    placeholderMsg: msg`Optional: describe the module or error you hit…`,
    buildPrompt: (draft) =>
      wrapCommandPrompt(
        "[诊断指令：请调用 loom_media(action='list_models', include_diagnostics=true) 检查工作区各能力就绪状态与模型配置并给出明确结论]",
        draft,
        "请全面体检当前工作区的生图/生视频模型、CLI 与浏览器就绪状态。",
      ),
  },
];

export function getLoomSlashCommands(
  translate: (descriptor: MessageDescriptor) => string = (descriptor) => coreI18n._(descriptor),
): ComposerLoomCommand[] {
  return DESIGNPOD_SLASH_COMMAND_DEFS.map((def) => ({
    id: def.id,
    group: def.group,
    command: def.command,
    label: translate(def.labelMsg),
    description: translate(def.descriptionMsg),
    icon: def.icon,
    aliases: def.aliases,
    mode: def.mode,
    placeholder: def.placeholderMsg ? translate(def.placeholderMsg) : undefined,
    allowEmptySubmit: def.allowEmptySubmit,
    buildPrompt: def.buildPrompt,
  }));
}

export const DESIGNPOD_SLASH_COMMANDS: readonly ComposerLoomCommand[] =
  DESIGNPOD_SLASH_COMMAND_DEFS.map((def) => ({
    id: def.id,
    group: def.group,
    command: def.command,
    get label() {
      return coreI18n._(def.labelMsg);
    },
    get description() {
      return coreI18n._(def.descriptionMsg);
    },
    icon: def.icon,
    aliases: def.aliases,
    mode: def.mode,
    get placeholder() {
      return def.placeholderMsg ? coreI18n._(def.placeholderMsg) : undefined;
    },
    allowEmptySubmit: def.allowEmptySubmit,
    buildPrompt: def.buildPrompt,
  }));

export function filterLoomSlashCommands(
  query: { start: number; query: string },
  commands: readonly ComposerLoomCommand[],
): ComposerLoomCommand[] {
  const raw = query.query.trim().toLowerCase();
  const needle = raw.startsWith("/") ? raw.slice(1) : raw;
  const atStart = query.start === 0;
  if (!needle) return [...commands];
  return commands.filter((cmd) => {
    const cmdText = cmd.command.replace(/^\//, "").toLowerCase();
    return (
      cmdText.includes(needle) ||
      cmd.label.toLowerCase().includes(needle) ||
      cmd.aliases.some((alias) => alias.toLowerCase().includes(needle)) ||
      (atStart && cmd.description.toLowerCase().includes(needle))
    );
  });
}

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RawRecord) : null;
}

function asArray(value: unknown): RawRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is RawRecord => item !== null);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function compactSummary(value: unknown, max = 72): string | undefined {
  const raw = nonEmpty(value)?.replace(/\s+/g, " ");
  if (!raw) return undefined;
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

function canvasKindDisplay(
  rawKind: string | undefined,
  rawFormat: string | undefined,
): { cardKind: string; label: string; aliases: readonly string[] } {
  const kind = rawKind?.toLowerCase() ?? "";
  const format = rawFormat?.toLowerCase() ?? "";
  if (kind === "video") {
    return { cardKind: "video", label: coreT`Video`, aliases: ["视频", "短片", "video", "画布"] };
  }
  if (kind === "presentation" || (kind === "page" && format === "presentation")) {
    return {
      cardKind: "presentation",
      label: coreT`Slides`,
      aliases: ["演示", "演示文稿", "ppt", "slides", "画布"],
    };
  }
  if (kind === "webpage" || kind === "page") {
    return {
      cardKind: "webpage",
      label: coreT`Webpage`,
      aliases: ["网页", "html", "web", "画布"],
    };
  }
  if (kind === "storyboard") {
    return {
      cardKind: "storyboard",
      label: coreT`Storyboard`,
      aliases: ["分镜", "storyboard", "画布"],
    };
  }
  if (kind === "sketch" || kind === "reasoning") {
    return {
      cardKind: "sketch",
      label: coreT`Whiteboard`,
      aliases: ["白板", "草图", "sketch", "画布"],
    };
  }
  if (kind === "design-system") {
    return {
      cardKind: "design-system",
      label: coreT`Design System`,
      aliases: ["设计规范", "设计系统", "design", "规范", "配色", "画布"],
    };
  }
  if (kind === "text" || kind === "document" || kind === "note" || kind === "markdown") {
    return {
      cardKind: "text",
      label: coreT`Document`,
      aliases: ["文档", "笔记", "doc", "画布"],
    };
  }
  return { cardKind: kind || "other", label: coreT`Canvas card`, aliases: ["卡片", "画布"] };
}

/**
 * Extracts live cards from a Loom canvas snapshot into `@` mention candidates.
 */
export function extractCanvasCardMentions(
  state: Record<string, unknown> | null | undefined,
  projectId: string,
  agentId: string,
): ComposerMention[] {
  const root = asRecord(state);
  if (!root || !agentId) return [];

  const mentions: ComposerMention[] = [];
  const seenIds = new Set<string>();

  for (const item of asArray(root.workbenchImages)) {
    const id = nonEmpty(item.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const title = nonEmpty(item.title) ?? nonEmpty(item.name) ?? coreT`Untitled image`;
    const status = nonEmpty(item.status);
    const ratio = nonEmpty(item.ratio) ?? nonEmpty(item.aspectRatio);
    const rawPath = nonEmpty(item.path);
    const rawUrl = nonEmpty(item.url);
    const previewUrl =
      status !== "failed"
        ? (nonEmpty(item.dataUrl) ??
          (rawPath ? encodeLoomAgentFileUrl(agentId, rawPath) : undefined) ??
          (rawUrl ? encodeLoomAgentFileUrl(agentId, rawUrl) : undefined))
        : undefined;
    mentions.push({
      kind: "canvas_card",
      id,
      name: title,
      projectId,
      cardKind: "image",
      previewUrl,
      filePath: rawPath,
      summary: compactSummary(item.prompt),
      subtitle: ratio ? coreT`Current canvas · Image · ${ratio}` : coreT`Current canvas · Image`,
      aliases: ["图", "图片", "image", "画布"],
    });
  }

  for (const item of asArray(root.workbenchBasicNodes)) {
    const id = nonEmpty(item.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const meta = canvasKindDisplay(nonEmpty(item.kind), nonEmpty(item.format));
    const title = nonEmpty(item.title) ?? nonEmpty(item.name) ?? coreT`Untitled ${meta.label}`;
    const designSystemId = nonEmpty(item.designSystemId);
    const snapshot = asRecord(item.designSystemSnapshot);
    const rawPath =
      meta.cardKind === "design-system" && designSystemId
        ? `design-system:${designSystemId}`
        : (nonEmpty(item.projectFilePath) ?? nonEmpty(item.filePath) ?? nonEmpty(item.path));
    const previewUrl =
      meta.cardKind === "image" && rawPath
        ? encodeLoomAgentFileUrl(agentId, rawPath)
        : meta.cardKind === "design-system"
          ? (nonEmpty(snapshot?.coverImageUrl) ?? nonEmpty(snapshot?.brandIconUrl))
          : undefined;
    mentions.push({
      kind: "canvas_card",
      id,
      name: title,
      projectId,
      cardKind: meta.cardKind,
      previewUrl,
      filePath: rawPath,
      summary: compactSummary(snapshot?.description ?? item.text ?? item.content),
      subtitle: coreT`Current canvas · ${meta.label}`,
      aliases: meta.aliases,
    });
  }

  for (const item of asArray(root.workbenchInstances)) {
    const id = nonEmpty(item.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const meta = canvasKindDisplay(nonEmpty(item.kind), nonEmpty(item.format));
    const title = nonEmpty(item.title) ?? nonEmpty(item.label) ?? coreT`Untitled ${meta.label}`;
    const rawPath =
      nonEmpty(item.filePath) ?? nonEmpty(item.projectFilePath) ?? nonEmpty(item.path);
    mentions.push({
      kind: "canvas_card",
      id,
      name: title,
      projectId,
      cardKind: meta.cardKind,
      filePath: rawPath,
      subtitle: coreT`Current canvas · ${meta.label}`,
      aliases: meta.aliases,
    });
  }

  return mentions;
}

function libraryKindLabel(kind: LoomPersonalAsset["kind"]): {
  label: string;
  aliases: readonly string[];
} {
  switch (kind) {
    case "image":
      return { label: coreT`Image`, aliases: ["资料库", "资料", "素材", "图片", "image"] };
    case "video":
      return { label: coreT`Video`, aliases: ["资料库", "资料", "素材", "视频", "video"] };
    case "audio":
      return { label: coreT`Audio`, aliases: ["资料库", "资料", "音频", "audio"] };
    case "slides":
      return { label: coreT`Slides`, aliases: ["资料库", "资料", "演示", "ppt", "slides"] };
    case "webpage":
      return {
        label: coreT`Web style`,
        aliases: ["资料库", "资料", "网页", "html", "规范"],
      };
    case "script":
      return { label: coreT`Script`, aliases: ["资料库", "资料", "脚本", "script"] };
    case "text":
      return { label: coreT`Document`, aliases: ["资料库", "资料", "文档", "规范", "doc"] };
    case "motion":
      return { label: coreT`Motion`, aliases: ["资料库", "资料", "动效", "motion"] };
    default:
      return { label: coreT`Asset`, aliases: ["资料库", "资料", "素材", "资产"] };
  }
}

/**
 * Converts personal library assets into `@` mention candidates.
 */
export function buildLibraryAssetMentions(assets: readonly LoomPersonalAsset[]): ComposerMention[] {
  const mentions: ComposerMention[] = [];
  for (const asset of assets) {
    if (asset.deletedAt !== null || asset.kind === "folder") continue;
    const latestVersion = asset.versions.at(-1);
    const meta = libraryKindLabel(asset.kind);
    const previewUrl =
      asset.kind === "image"
        ? loomPersonalAssetsApi.fileUrl(asset.id, latestVersion?.id)
        : undefined;
    mentions.push({
      kind: "library_asset",
      id: asset.id,
      name: asset.name,
      cardKind: asset.kind,
      previewUrl,
      summary: compactSummary(asset.description || asset.usage || asset.prompt?.text),
      subtitle: coreT`Library · ${meta.label}`,
      aliases: meta.aliases,
    });
  }
  return mentions;
}

export const DESIGN_SYSTEM_MENTION_ID_PREFIX = "ds:";

/**
 * Extracts the underlying DesignSystemAsset ID when a `@` mention refers to a design system
 * (either from the library catalog or from a canvas `design-system` card).
 */
export function extractMentionDesignSystemId(mention: ComposerMention): string | null {
  if (mention.kind === "library_asset" && mention.id.startsWith(DESIGN_SYSTEM_MENTION_ID_PREFIX)) {
    const id = mention.id.slice(DESIGN_SYSTEM_MENTION_ID_PREFIX.length).trim();
    return id || null;
  }
  if (
    mention.kind === "canvas_card" &&
    mention.cardKind === "design-system" &&
    mention.filePath?.startsWith("design-system:")
  ) {
    const id = mention.filePath.slice("design-system:".length).trim();
    return id || null;
  }
  return null;
}

/**
 * Converts Loom Design Assets (「我的提取」 + 「官方精选」) into `@` mention candidates.
 */
export function buildDesignSystemMentions(
  assets: readonly DesignSystemAssetSummary[],
): ComposerMention[] {
  const custom = assets.filter((item) => !item.isPreset);
  const presets = assets.filter((item) => item.isPreset);
  const ordered = [...custom, ...presets];
  return ordered.map((item) => ({
    kind: "library_asset",
    id: `${DESIGN_SYSTEM_MENTION_ID_PREFIX}${item.id}`,
    name: item.name,
    cardKind: "design-system",
    previewUrl: item.coverImageUrl || item.brandIconUrl,
    summary: compactSummary(item.description),
    subtitle: item.isPreset
      ? coreT`Design System · Official · ${item.displayFont}`
      : coreT`Design System · Extracted · ${item.displayFont}`,
    aliases: [
      "设计规范",
      "设计系统",
      "规范",
      "配色",
      "design",
      item.isPreset ? "官方精选" : "我的提取",
      item.displayFont,
      ...item.tags,
    ],
  }));
}

/**
 * Converts Loom workflow summaries into `@` mention candidates.
 */
export function buildWorkflowMentions(
  workflows: readonly LoomWorkflowSummary[],
): ComposerMention[] {
  return workflows.map((entry) => {
    const stepCount = entry.workflow.nodes.length;
    return {
      kind: "workflow",
      id: entry.workflow.id,
      name: entry.workflow.name,
      summary: compactSummary(entry.workflow.description),
      subtitle: stepCount > 0 ? coreT`Workflow · ${stepCount} nodes` : coreT`Workflow`,
      aliases: ["工作流", "自动化", "workflow", "flow"],
    };
  });
}

/**
 * Formats selected Loom ecosystem `@` mentions into structured prompt context for the agent.
 */
export function buildLoomMentionContextBlock(
  mentions: readonly ComposerMention[],
  stagedLibraryPaths?: ReadonlyMap<string, string>,
  designSystemMarkdowns?: ReadonlyMap<string, { readonly name: string; readonly markdown: string }>,
): string {
  const lines: string[] = [];
  const seen = new Set<string>();

  for (const mention of mentions) {
    const key = `${mention.kind}:${mention.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const dsId = extractMentionDesignSystemId(mention);
    if (dsId) {
      const resolved = designSystemMarkdowns?.get(dsId);
      if (resolved?.markdown?.trim()) {
        const clipped = resolved.markdown.trim().slice(0, 24_000);
        lines.push(
          `[引用设计规范：${resolved.name}（id: ${dsId}）]\n请严格遵循以下 DESIGN.md 中的配色、字体、圆角与材质工艺规范：\n\`\`\`markdown\n${clipped}\n\`\`\``,
        );
      } else {
        lines.push(
          `[引用设计规范：name: ${mention.name}, design_system_id: ${dsId}${mention.summary ? `, summary: ${mention.summary}` : ""}（自建规范调 loom_library(action="get_design_system", asset_id="${dsId}")，官方规范调 loom_inspiration(action="get_design_system", asset_id="${dsId}") 读取完整 DESIGN.md）]`,
        );
      }
      continue;
    }

    if (mention.kind === "canvas_card") {
      const parts = [
        `title: ${mention.name}`,
        `card_id: ${mention.id}`,
        mention.cardKind ? `kind: ${mention.cardKind}` : "",
        mention.projectId ? `project_id: ${mention.projectId}` : "",
        mention.filePath ? `file: ${mention.filePath}` : "",
        mention.summary ? `summary: ${mention.summary}` : "",
      ].filter(Boolean);
      lines.push(`[引用画布卡片：${parts.join(", ")}]`);
      continue;
    }

    if (mention.kind === "library_asset") {
      const stagedPath = stagedLibraryPaths?.get(mention.id);
      const parts = [
        `name: ${mention.name}`,
        `asset_id: ${mention.id}`,
        mention.cardKind ? `kind: ${mention.cardKind}` : "",
        stagedPath ? `workspace_file: ${stagedPath}` : "",
        mention.summary ? `summary: ${mention.summary}` : "",
      ].filter(Boolean);
      lines.push(`[引用资料库资产：${parts.join(", ")}]`);
      continue;
    }

    if (mention.kind === "workflow") {
      const parts = [
        `name: ${mention.name}`,
        `workflow_id: ${mention.id}`,
        mention.summary ? `description: ${mention.summary}` : "",
      ].filter(Boolean);
      lines.push(`[引用工作流：${parts.join(", ")}]`);
    }
  }

  return lines.join("\n");
}
