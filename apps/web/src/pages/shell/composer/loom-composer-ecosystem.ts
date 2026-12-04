import type { LoomPersonalAsset } from "@loom/contracts";
import type { DesignSystemAssetSummary } from "@loom/contracts/design-system";
import type { LoomWorkflowSummary } from "@loom/contracts/workflow-graph";
import type { ComposerMention } from "@opendesignbot/core";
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

export const LOOM_SLASH_COMMANDS: readonly ComposerLoomCommand[] = [
  {
    id: "create-image",
    group: "create",
    command: "/生图",
    label: "画布生图",
    description: "在当前画布生成一张图片卡片并同步回流预览",
    icon: "image",
    aliases: ["image", "img", "tu", "生图", "画图", "图片"],
    mode: "prompt",
    placeholder: "描述想生成的画面、构图、光线或比例…",
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成一张图片卡片并同步展示]", draft),
  },
  {
    id: "create-video",
    group: "create",
    command: "/视频",
    label: "画布视频",
    description: "在当前画布生成一段动态视频或分镜短片卡片",
    icon: "video",
    aliases: ["video", "shipin", "视频", "短片"],
    mode: "prompt",
    placeholder: "描述视频镜头、主体动作与运镜节奏…",
    buildPrompt: (draft) => wrapCommandPrompt("[创作指令：请在当前画布生成一段视频卡片]", draft),
  },
  {
    id: "create-webpage",
    group: "create",
    command: "/网页",
    label: "交互网页",
    description: "在当前画布生成可点击预览的网页 / 原型卡片",
    icon: "webpage",
    aliases: ["web", "webpage", "html", "ui", "网页", "原型"],
    mode: "prompt",
    placeholder: "描述网页结构、视觉风格或核心交互…",
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成可交互网页/原型卡片]", draft),
  },
  {
    id: "create-presentation",
    group: "create",
    command: "/演示文稿",
    label: "演示文稿",
    description: "在当前画布生成多页结构化幻灯片演示文稿",
    icon: "presentation",
    aliases: ["ppt", "slides", "deck", "presentation", "演示", "幻灯片"],
    mode: "prompt",
    placeholder: "输入演示主题、页数或目标受众…",
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成多页演示文稿卡片]", draft),
  },
  {
    id: "create-storyboard",
    group: "create",
    command: "/分镜",
    label: "镜头分镜",
    description: "拆分叙事镜头并落地为画布分镜脚本卡片",
    icon: "storyboard",
    aliases: ["storyboard", "fenjing", "分镜", "脚本"],
    mode: "prompt",
    placeholder: "输入故事梗概、镜头数量或片长…",
    buildPrompt: (draft) =>
      wrapCommandPrompt("[创作指令：请在当前画布生成镜头分镜脚本卡片]", draft),
  },
  {
    id: "pick-design-system",
    group: "ecosystem",
    command: "/设计规范",
    label: "选择设计规范",
    description: "从官方精选或我的提取中挑选一套 DESIGN.md 附入当前对话",
    icon: "design-system",
    aliases: ["design", "design-system", "ds", "style", "token", "设计规范", "设计系统", "规范", "配色"],
    mode: "action",
  },
  {
    id: "save-to-library",
    group: "ecosystem",
    command: "/存到资料库",
    label: "存到资料库",
    description: "把当前对话结论或画布产物沉淀保存至个人资料库",
    icon: "save-library",
    aliases: ["save", "ruku", "入库", "沉淀", "存到资料库", "library"],
    mode: "prompt",
    allowEmptySubmit: true,
    placeholder: "可选：补充资产标题、标签或指定要保存的卡片…",
    buildPrompt: (draft) =>
      wrapCommandPrompt(
        "[生态指令：请将当前对话的核心结论或最新画布产物整理并沉淀保存到个人资料库]",
        draft,
      ),
  },
  {
    id: "open-workflows",
    group: "ecosystem",
    command: "/工作流",
    label: "工作流编排",
    description: "打开并运行自动多步创作工作流",
    icon: "workflow",
    aliases: ["workflow", "wf", "flow", "工作流", "自动化"],
    mode: "action",
  },
  {
    id: "open-schedule",
    group: "ecosystem",
    command: "/定时任务",
    label: "定时任务",
    description: "查看或新建按周期自动执行的日程任务",
    icon: "schedule",
    aliases: ["schedule", "cron", "routine", "定时", "日程"],
    mode: "action",
  },
  {
    id: "open-inspiration",
    group: "ecosystem",
    command: "/找灵感",
    label: "灵感参考",
    description: "浏览灵感广场与爆款案例，一键导入画布二创",
    icon: "inspiration",
    aliases: ["inspiration", "inspo", "灵感", "参考"],
    mode: "action",
  },
  {
    id: "open-library",
    group: "ecosystem",
    command: "/资料库",
    label: "个人资料库",
    description: "管理已沉淀的品牌规范、文档与视觉素材资产",
    icon: "library",
    aliases: ["assets", "knowledge", "lib", "资料库", "素材"],
    mode: "action",
  },
] as const;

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
    return { cardKind: "video", label: "视频", aliases: ["视频", "短片", "video", "画布"] };
  }
  if (kind === "presentation" || (kind === "page" && format === "presentation")) {
    return {
      cardKind: "presentation",
      label: "演示文稿",
      aliases: ["演示", "演示文稿", "ppt", "slides", "画布"],
    };
  }
  if (kind === "webpage" || kind === "page") {
    return { cardKind: "webpage", label: "网页", aliases: ["网页", "html", "web", "画布"] };
  }
  if (kind === "storyboard") {
    return { cardKind: "storyboard", label: "分镜脚本", aliases: ["分镜", "storyboard", "画布"] };
  }
  if (kind === "sketch" || kind === "reasoning") {
    return { cardKind: "sketch", label: "思考白板", aliases: ["白板", "草图", "sketch", "画布"] };
  }
  if (kind === "design-system") {
    return {
      cardKind: "design-system",
      label: "设计规范",
      aliases: ["设计规范", "设计系统", "design", "规范", "配色", "画布"],
    };
  }
  if (kind === "text" || kind === "document" || kind === "note" || kind === "markdown") {
    return { cardKind: "text", label: "文档", aliases: ["文档", "笔记", "doc", "画布"] };
  }
  return { cardKind: kind || "other", label: "画布卡片", aliases: ["卡片", "画布"] };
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
    const title = nonEmpty(item.title) ?? nonEmpty(item.name) ?? "未命名图片";
    const status = nonEmpty(item.status);
    const ratio = nonEmpty(item.ratio) ?? nonEmpty(item.aspectRatio);
    const rawPath = nonEmpty(item.path);
    const previewUrl =
      status !== "failed"
        ? (nonEmpty(item.dataUrl) ??
          nonEmpty(item.url) ??
          (rawPath ? encodeLoomAgentFileUrl(agentId, rawPath) : undefined))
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
      subtitle: ratio ? `当前画布 · 图片 · ${ratio}` : "当前画布 · 图片",
      aliases: ["图", "图片", "image", "画布"],
    });
  }

  for (const item of asArray(root.workbenchBasicNodes)) {
    const id = nonEmpty(item.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const meta = canvasKindDisplay(nonEmpty(item.kind), nonEmpty(item.format));
    const title = nonEmpty(item.title) ?? nonEmpty(item.name) ?? `未命名${meta.label}`;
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
      subtitle: `当前画布 · ${meta.label}`,
      aliases: meta.aliases,
    });
  }

  for (const item of asArray(root.workbenchInstances)) {
    const id = nonEmpty(item.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const meta = canvasKindDisplay(nonEmpty(item.kind), nonEmpty(item.format));
    const title = nonEmpty(item.title) ?? nonEmpty(item.label) ?? `未命名${meta.label}`;
    const rawPath =
      nonEmpty(item.filePath) ?? nonEmpty(item.projectFilePath) ?? nonEmpty(item.path);
    mentions.push({
      kind: "canvas_card",
      id,
      name: title,
      projectId,
      cardKind: meta.cardKind,
      filePath: rawPath,
      subtitle: `当前画布 · ${meta.label}`,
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
      return { label: "图片", aliases: ["资料库", "资料", "素材", "图片", "image"] };
    case "video":
      return { label: "视频", aliases: ["资料库", "资料", "素材", "视频", "video"] };
    case "audio":
      return { label: "音频", aliases: ["资料库", "资料", "音频", "audio"] };
    case "slides":
      return { label: "演示文稿", aliases: ["资料库", "资料", "演示", "ppt", "slides"] };
    case "webpage":
      return { label: "网页规范", aliases: ["资料库", "资料", "网页", "html", "规范"] };
    case "script":
      return { label: "脚本", aliases: ["资料库", "资料", "脚本", "script"] };
    case "text":
      return { label: "文档", aliases: ["资料库", "资料", "文档", "规范", "doc"] };
    case "motion":
      return { label: "动效", aliases: ["资料库", "资料", "动效", "motion"] };
    default:
      return { label: "资产", aliases: ["资料库", "资料", "素材", "资产"] };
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
      subtitle: `资料库 · ${meta.label}`,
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
    subtitle: item.isPreset ? `设计规范 · 官方精选 · ${item.displayFont}` : `设计规范 · 我的提取 · ${item.displayFont}`,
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
      subtitle: stepCount > 0 ? `工作流 · ${stepCount} 个节点` : "工作流",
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
          `[引用设计规范：name: ${mention.name}, design_system_id: ${dsId}${mention.summary ? `, summary: ${mention.summary}` : ""}（可调用 loom_design_system(action="get", asset_id="${dsId}") 读取完整 DESIGN.md）]`,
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
