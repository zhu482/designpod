import type {
  HistoryToolStep,
  MessageBlock,
  ThreadMessage,
  ToolHistory,
  ToolStepCall,
} from "@designpod/contracts";
import { preserveIdentitySource } from "../bots/identity-source.js";
import { cloudAgentBlockFromPayload } from "../integrations/cloud-agent.js";
import { sliceWellFormed } from "../primitives/slice-well-formed.js";
import { modelFallbackFailure, parseModelFallbackFailure } from "../runs/run-error.js";
import { payloadAuthor } from "./message-replies.js";
import { isFeedbackReceiptMessage } from "./message-text.js";
import type { SecretMatcher } from "./secret-matcher.js";
import { createSecretMatcher } from "./secret-matcher.js";

export function projectMessages(
  events: Array<{
    seq: number;
    type: string;
    payload: unknown;
    runId?: string | null;
    createdAt: Date | string;
    id: string;
    threadId: string;
    botId?: string | null;
  }>,
  runs?: readonly { id: string; status: string }[],
): ThreadMessage[] {
  const messages: ThreadMessage[] = [];
  type LiveProjection = {
    blocks: MessageBlock[];
    meta: {
      id: string;
      threadId: string;
      seq: number;
      botId?: string;
      runId?: string;
      createdAt: string;
    };
  };
  const liveById = new Map<string, LiveProjection>();
  const liveSubagents = new Map<string, ThreadMessage>();
  const durableSubagents = new Set<string>();
  const liveProjection = (event: (typeof events)[number], createdAt: string): LiveProjection => {
    const id = progressMessageId(event);
    const existing = liveById.get(id);
    if (existing) return existing;
    const projection: LiveProjection = {
      blocks: [],
      meta: {
        id,
        threadId: event.threadId,
        seq: event.seq,
        botId: event.botId ?? undefined,
        runId: event.runId ?? undefined,
        createdAt,
      },
    };
    liveById.set(id, projection);
    return projection;
  };
  const clearLive = (event: (typeof events)[number]) => {
    if (event.runId) liveById.delete(progressMessageId(event));
    else liveById.clear();
  };
  for (const event of events) {
    if (stopsRunHelpers(event)) {
      const settled = settleRunSubagents([...liveSubagents.values()], event.runId);
      for (const message of settled) {
        const block = message.blocks[0];
        if (block?.kind === "subagent") liveSubagents.set(block.agentId, message);
      }
    }
    const payload = asRecord(event.payload);
    const createdAt =
      typeof event.createdAt === "string" ? event.createdAt : event.createdAt.toISOString();
    if (event.type === "thread.message.created") {
      const role = (payload.role as ThreadMessage["role"]) ?? "bot";
      const blocks = (payload.blocks as MessageBlock[]) ?? [];
      if (!isFeedbackReceiptMessage(blocks)) clearLive(event);
      for (const block of blocks) {
        if (block.kind === "subagent") {
          durableSubagents.add(block.agentId);
          liveSubagents.delete(block.agentId);
        }
      }
      messages.push({
        id: (payload.messageId as string) ?? event.id,
        threadId: event.threadId,
        seq: event.seq,
        role,
        blocks,
        botId: event.botId ?? undefined,
        ...payloadAuthor(payload),
        runId: event.runId ?? undefined,
        createdAt,
      });
      continue;
    }
    if (event.type === "thread.cloud_agent") {
      const block = cloudAgentBlockFromPayload(payload);
      for (const message of messages) {
        if (message.id === payload.messageId)
          message.blocks = message.blocks.map((old) =>
            old.kind === "cloud_agent" && old.agentId === block.agentId ? block : old,
          );
      }
      continue;
    }
    if (event.type === "thread.progress") {
      const live = liveProjection(event, createdAt);
      live.blocks = reduceLiveMessageBlocks(live.blocks, { type: "progress", payload });
      live.meta = {
        ...live.meta,
        seq: event.seq,
        botId: event.botId ?? undefined,
        createdAt,
      };
      continue;
    }
    if (event.type === "agent.tool.called") {
      if (!showsAsLiveStep(payload.name)) continue;
      const live = liveProjection(event, createdAt);
      live.blocks = reduceLiveMessageBlocks(live.blocks, {
        type: "tool",
        name: String(payload.name ?? ""),
      });
      live.meta = {
        ...live.meta,
        seq: event.seq,
        botId: event.botId ?? undefined,
        createdAt,
      };
      continue;
    }
    if (event.type === "thread.cleared") {
      messages.length = 0;
      liveById.clear();
      liveSubagents.clear();
      durableSubagents.clear();
      continue;
    }
    if (event.type === "thread.subagent") {
      const block = subagentBlockFromPayload(payload);
      if (durableSubagents.has(block.agentId)) continue;
      liveSubagents.set(block.agentId, {
        id: `subagent:${block.agentId}`,
        threadId: event.threadId,
        seq: event.seq,
        role: "bot",
        blocks: [block],
        botId: event.botId ?? undefined,
        runId: event.runId ?? undefined,
        createdAt,
      });
      continue;
    }
    // A run that ends or pauses for input or takeover is no longer working, as in the live reducer.
    if (stopsRunHelpers(event)) clearLive(event);
  }
  let helpers = [...liveSubagents.values()];
  if (runs) {
    const running = new Set(runs.filter((run) => run.status === "running").map((run) => run.id));
    for (const runId of new Set(helpers.map((message) => message.runId))) {
      if (runId && !running.has(runId)) helpers = settleRunSubagents(helpers, runId);
    }
  }
  for (const live of helpers) messages.push(live);
  for (const live of liveById.values()) {
    if (live.blocks.length > 0) {
      messages.push({
        id: live.meta.id,
        threadId: live.meta.threadId,
        seq: live.meta.seq,
        role: "bot",
        blocks: live.blocks,
        botId: live.meta.botId,
        runId: live.meta.runId,
        createdAt: live.meta.createdAt,
      });
    }
  }
  return messages;
}

/** A pause ends the current helper execution, even when the run later resumes. */
/**
 * A question shows as its own card, and its call can be recorded after the run has already
 * paused for the answer, so it never adds to the live "working" line.
 */
export function showsAsLiveStep(toolName: unknown): boolean {
  return toolName !== "ask_user";
}

export function stopsRunHelpers(event: { type: string }): boolean {
  return (
    isRunTerminalEvent(event) ||
    event.type === "run.waiting_input" ||
    event.type === "computer.takeover.requested"
  );
}

export function settleRunSubagents<T extends { runId?: string; blocks: readonly unknown[] }>(
  messages: T[],
  runId: string | null | undefined,
): T[] {
  if (!runId) return messages;
  let changed = false;
  const next = messages.map((message) => {
    if (message.runId !== runId) return message;
    let settled = false;
    const blocks = message.blocks.map((value) => {
      const block = asRecord(value);
      if (block.kind !== "subagent" || block.status !== "running") return value;
      settled = true;
      return { ...block, status: "failed", result: "stopped" };
    });
    if (!settled) return message;
    changed = true;
    return { ...message, blocks };
  });
  return changed ? next : messages;
}

export function progressMessageId(event: { runId?: string | null; id?: string }): string {
  return `progress:${event.runId ?? event.id ?? "live"}`;
}

export function isRunTerminalEvent(event: { type: string }): boolean {
  return (
    event.type === "run.completed" || event.type === "run.failed" || event.type === "run.cancelled"
  );
}

export const RESPONSE_STREAMING_STORAGE_KEY = "odb.responseStreaming";
export type ResponseStreamingPreference = "on" | "off";

/** Missing and unknown values stay off; only an explicit "on" enables streaming. */
export function normalizeResponseStreamingPreference(
  raw: string | null | undefined,
): ResponseStreamingPreference {
  return raw?.trim().toLowerCase() === "on" ? "on" : "off";
}

export function responseStreamingEnabled(preference: ResponseStreamingPreference = "off"): boolean {
  return preference === "on";
}

/** Hide assistant token text on synthetic progress rows. Tool activity stays. */
export function stripLiveStreamingProgress<
  T extends { id: string; blocks: readonly MessageBlock[] },
>(messages: readonly T[]): T[] {
  let changed = false;
  const next: T[] = [];
  for (const message of messages) {
    if (!message.id.startsWith("progress:")) {
      next.push(message);
      continue;
    }
    const blocks = message.blocks.filter(
      (block) => block.kind !== "text" && (block.kind !== "progress" || block.activity === true),
    );
    if (blocks.length === message.blocks.length) {
      next.push(message);
      continue;
    }
    changed = true;
    if (blocks.length === 0) continue;
    next.push({ ...message, blocks });
  }
  return changed ? next : (messages as T[]);
}

export function withLiveStreamingProgress<
  T extends { messages: readonly U[] },
  U extends { id: string; blocks: readonly MessageBlock[] },
>(snapshot: T | null, streamResponses: boolean): T | null {
  if (!snapshot || streamResponses) return snapshot;
  const messages = stripLiveStreamingProgress(snapshot.messages);
  if (messages === snapshot.messages) return snapshot;
  return { ...snapshot, messages };
}

const RUN_FAILURE_ERROR_MAX = 300;

/** Active readers re-read the snapshot after lifecycle signals that can change the chat. */
export function needsThreadSnapshotAfterEvent(event: {
  type: string;
  payload?: Record<string, unknown>;
}): boolean {
  return (
    isRunTerminalEvent(event) ||
    event.type === "run.waiting_input" ||
    (event.type === "thread.meta" && event.payload?.retryQueued === true)
  );
}

/** Reason a run failed, clamped for display, or null when there is no usable error to show. */
export function runFailureError(event: {
  type: string;
  payload?: Record<string, unknown>;
}): string | null {
  if (event.type !== "run.failed") return null;
  const error = event.payload?.error;
  if (typeof error !== "string" || !error.trim()) return null;
  const message = error.trim();
  // Clamp each model's diagnostic so a fallback summary stays parseable for display.
  const fallback = parseModelFallbackFailure(message);
  if (fallback) {
    return modelFallbackFailure(
      clampRunFailure(fallback.primaryError),
      fallback.backups.map((item) => ({ ...item, reason: clampRunFailure(item.reason) })),
    );
  }
  return clampRunFailure(message);
}

// A provider can fail with a stack or a whole response body; the run record keeps the full
// text while the UI shows a bounded first line.
function clampRunFailure(message: string): string {
  return message.length > RUN_FAILURE_ERROR_MAX
    ? `${sliceWellFormed(message, RUN_FAILURE_ERROR_MAX)}…`
    : message;
}

export type LiveMessageUpdate =
  | { type: "progress"; payload: Record<string, unknown> | undefined }
  | { type: "tool"; name: string };

export function reduceLiveMessageBlocks(
  current: readonly MessageBlock[],
  update: LiveMessageUpdate,
): MessageBlock[] {
  // A reset drops the text streamed so far (it will not be in the reply) and keeps the steps,
  // including tools still waiting on that text to finish its sentence.
  let blocks = current;
  if (update.type === "progress" && update.payload?.reset === true) {
    const waiting = current.at(-1)?.kind === "progress" ? current.at(-1) : undefined;
    blocks = current.filter((block) => block.kind !== "text" && block.kind !== "progress");
    for (const name of waiting?.kind === "progress" ? (waiting.pendingToolNames ?? []) : []) {
      blocks = appendToolCallSegment(blocks, name);
    }
  }
  const tail = blocks.at(-1);
  const segments = tail?.kind === "progress" ? blocks.slice(0, -1) : blocks;
  const priorText = liveMessageText(blocks);
  const flushedLength =
    tail?.kind === "progress" ? priorText.length - tail.text.length : priorText.length;
  const tailText =
    update.type === "progress"
      ? progressMessageText(update.payload, priorText).slice(flushedLength)
      : tail?.kind === "progress"
        ? tail.text
        : "";
  const pendingToolNames = [
    ...(tail?.kind === "progress" ? (tail.pendingToolNames ?? []) : []),
    ...(update.type === "tool" ? [update.name] : []),
  ];
  const activity =
    update.type === "progress"
      ? update.payload?.activity === true
      : tail?.kind === "progress" && tail.activity === true;
  const shown =
    update.type === "progress"
      ? update.payload?.shown === true
      : tail?.kind === "progress" && tail.shown === true;

  if (pendingToolNames.length > 0 && endsSentence(tailText)) {
    let next = activity ? [...segments] : appendTextSegment(segments, tailText);
    for (const name of pendingToolNames) next = appendToolCallSegment(next, name);
    return next;
  }
  if (!tailText) return [...segments];
  return [
    ...segments,
    {
      kind: "progress",
      text: tailText,
      ...(activity ? { activity: true as const } : {}),
      ...(shown ? { shown: true as const } : {}),
      ...(pendingToolNames.length > 0 ? { pendingToolNames } : {}),
    },
  ];
}

function liveMessageText(blocks: readonly MessageBlock[]): string {
  return blocks
    .filter((block) => block.kind === "text" || block.kind === "progress")
    .map((block) => block.text)
    .join("");
}

/**
 * Whether a live message is writing reply text right now: its newest block is the bot's
 * own narration, with no tool waiting to run. Tool status lines don't count.
 */
export function liveMessageComposing(blocks: readonly MessageBlock[]): boolean {
  const tail = blocks.at(-1);
  return (
    tail?.kind === "progress" &&
    !tail.activity &&
    !tail.pendingToolNames?.length &&
    tail.text.trim().length > 0
  );
}

/** The tool status line the newest live message is showing ("Searching the web: …"), if any. */
export function liveActivityLine(
  messages: readonly { id: string; blocks: readonly MessageBlock[] }[],
): string | undefined {
  const live = messages.findLast((message) => message.id.startsWith("progress:"));
  const tail = live?.blocks.at(-1);
  return (tail?.kind === "progress" && tail.activity && tail.text.trim()) || undefined;
}

export type ToolStepOutcome = "succeeded" | "failed" | "stopped";
export type ToolStep = Extract<MessageBlock, { kind: "steps" }>["steps"][number];
type StepCategory = NonNullable<ToolStep["category"]>;

/**
 * Classifies a tool invocation into a high-level user-facing category and optional source label
 * (such as the skill name or MCP connector name) so step rows and receipts need no fragile regexes.
 */
const DESIGNPOD_SKILL_TOOLS = new Set(["loom_bot_skills", "loom_skill_marketplace"]);
const DESIGNPOD_WEB_TOOLS = new Set([
  "loom_browser",
  "loom_browser_open",
  "loom_browser_snapshot",
  "loom_browser_act",
  "loom_browser_collect",
  "loom_user_chrome",
  "loom_inspiration",
]);
const DESIGNPOD_WORKFLOW_TOOLS = new Set([
  "loom_app_cli",
  "loom_list_workflows",
  "loom_save_workflow",
  "loom_run_workflow",
  "loom_notification",
]);
const DESIGNPOD_FILE_TOOLS = new Set([
  "loom_export_artifact",
  "loom_read_file",
  "loom_write_file",
  "loom_manage_library",
  "loom_search_library_assets",
  "loom_use_library_asset",
  "loom_save_library_asset",
]);
const DESIGNPOD_CANVAS_TOOLS = new Set([
  "loom_design_system",
  "loom_edit_clip",
  "loom_card_tools",
  "loom_import_figma",
  "loom_generate_media",
  "loom_media_tasks",
  "loom_web_design_kit",
  "loom_whiteboard",
  "loom_habits",
  "loom_manage_project",
  "loom_list_projects",
  "loom_generate_artifact",
  "loom_edit_canvas",
  "loom_upsert_canvas_card",
  "loom_read_canvas",
  "loom_list_media_models",
]);

function readLoomArgString(
  args: Record<string, unknown> | undefined,
  ...keys: readonly string[]
): string | undefined {
  if (!args) return undefined;
  for (const key of keys) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return undefined;
}

const DESIGNPOD_ACTION_SUFFIX: Readonly<Record<string, Record<string, string>>> = {
  loom_design_system: {
    list: "列表",
    get: "读取",
    extract_url: "从网页提取",
    extract_browser: "从浏览器提取",
    extract_image: "从图片提取",
    extract_video: "从视频提取",
    import_markdown: "导入规范",
    patch: "局部修改",
    rollback: "版本回滚",
    delete: "删除",
    audit: "对比度审计",
    export_tokens: "导出 Token",
  },
  loom_inspiration: {
    gallery_search: "广场检索",
    gallery_facets: "筛选维度",
    gallery_item: "详情查看",
    web_search: "网页灵感检索",
    brand_search: "品牌风格检索",
    add_to_canvas: "上画布",
    news: "前沿资讯",
    news_digest: "今日热点简报",
    daily_report_get: "查看灵感日报",
    daily_report_list: "历史日报",
    daily_report_generate: "生成灵感日报",
    daily_report_delete: "删除灵感日报",
  },
  loom_bot_skills: {
    list: "查看已安装技能",
    assign: "启用技能",
    unassign: "停用技能",
  },
  loom_skill_marketplace: {
    search: "检索技能广场",
    detail: "查看技能详情",
    install: "安装到本地",
  },
  loom_notification: {
    list_channels: "查看渠道",
    send: "推送通知",
    test_channel: "测试渠道",
  },
  loom_habits: {
    list: "查看偏好",
    propose: "记录习惯",
    confirm: "确认生效",
    reject: "拒绝规则",
    delete: "删除规则",
  },
  loom_manage_library: {
    list: "列表",
    update_asset: "更新素材",
    delete_asset: "删除素材",
    create_folder: "新建文件夹",
    move_asset: "移动分组",
    analyze: "智能解析",
    lineage: "追踪谱系",
  },
  loom_manage_project: {
    create: "新建项目",
    select: "切换项目",
    rename: "重命名",
    delete: "删除项目",
    get_meta: "读取元信息",
    update_meta: "更新元信息",
  },
  loom_web_design_kit: {
    list_fonts: "字体搭配",
    list_icons: "图标检索",
    check_image_capability: "检查生图能力",
    audit_webpage: "网页视觉审计",
  },
  loom_whiteboard: {
    inspect: "查看白板元素",
    draw_flowchart: "绘制流程图",
    draw_mindmap: "绘制思维导图",
    add_elements: "添加白板元素",
    update_element: "修改白板元素",
    delete_elements: "删除白板元素",
    clear: "清空白板",
  },
  loom_user_chrome: {
    status: "连接状态",
    tabs: "标签页列表",
    switch_tab: "切换标签页",
    close_tab: "关闭标签页",
    open: "打开网址",
    snapshot: "页面快照",
    act: "页面交互",
    text: "提取正文",
    screenshot: "页面截图",
    eval: "执行脚本",
  },
  loom_browser: {
    open: "打开网页",
    snapshot: "页面快照",
    act: "页面交互",
    collect: "采集回画布",
  },
  loom_edit_canvas: {
    update_slide: "修改幻灯片",
    patch_webpage: "局部修改网页",
    add_storyboard: "新增分镜",
    update_storyboard: "修改分镜",
    update_visual: "修改视觉卡",
    update_reasoning: "更新推理卡",
    move: "移动卡片",
    delete: "删除卡片",
    align: "对齐卡片",
    auto_layout: "自动排版",
    group: "编组",
    connect: "连接卡片",
    disconnect: "断开连线",
  },
  loom_edit_clip: {
    create: "新建剪辑时间轴",
    add_clip: "添加片段",
    trim: "裁剪片段",
    reorder: "调整顺序",
    remove: "移除片段",
    set_audio: "设置配乐",
    inspect: "查看时间轴",
  },
  loom_card_tools: {
    remove_bg: "一键抠图",
    upscale: "高清放大",
    crop: "裁切构图",
    adjust: "调色修正",
    rotate: "旋转",
    extract_frame: "抽取关键帧",
  },
};

const DESIGNPOD_BASE_LABELS: Readonly<Record<string, string>> = {
  loom_list_projects: "项目管理 · 列表",
  loom_manage_project: "项目管理",
  loom_read_canvas: "画布读取",
  loom_read_file: "工作区读取文件",
  loom_write_file: "工作区写入文件",
  loom_upsert_canvas_card: "画布卡片写入",
  loom_edit_canvas: "画布编辑",
  loom_generate_artifact: "画布作品生成",
  loom_generate_media: "媒体生成",
  loom_list_media_models: "工作区诊断与模型检查",
  loom_media_tasks: "媒体任务查询",
  loom_search_library_assets: "个人资料库 · 检索",
  loom_use_library_asset: "个人资料库 · 载入",
  loom_save_library_asset: "个人资料库 · 存入",
  loom_manage_library: "个人资料库",
  loom_design_system: "设计规范",
  loom_web_design_kit: "网页设计工具箱",
  loom_whiteboard: "思维白板",
  loom_list_workflows: "工作流 · 列表",
  loom_save_workflow: "工作流 · 保存",
  loom_run_workflow: "工作流 · 运行",
  loom_browser: "画布浏览器",
  loom_browser_open: "画布浏览器 · 打开网页",
  loom_browser_snapshot: "画布浏览器 · 页面快照",
  loom_browser_act: "画布浏览器 · 页面交互",
  loom_browser_collect: "画布浏览器 · 采集回画布",
  loom_user_chrome: "我的 Chrome",
  loom_export_artifact: "导出交付产物",
  loom_edit_clip: "视频剪辑",
  loom_card_tools: "画布卡片智能处理",
  loom_inspiration: "灵感发现",
  loom_bot_skills: "本地技能",
  loom_skill_marketplace: "技能广场",
  loom_import_figma: "导入 Figma 设计稿",
  loom_notification: "消息渠道",
  loom_habits: "审美习惯",
  loom_app_cli: "本地应用 CLI",
};

/**
 * Formats a Loom built-in tool name and optional call arguments into a concise Chinese step label
 * for chat activity rows without breaking outcome-matching on non-Loom tools.
 */
export function formatLoomToolStepLabel(
  toolName: string,
  args?: Record<string, unknown>,
): string | null {
  const lower = toolName.trim().toLowerCase();
  if (!lower.startsWith("loom_")) return null;

  const base = DESIGNPOD_BASE_LABELS[lower];
  const action = readLoomArgString(args, "action", "operation", "mode")?.toLowerCase();
  if (base) {
    if (action) {
      const actionMap = DESIGNPOD_ACTION_SUFFIX[lower];
      const suffix = actionMap?.[action];
      if (suffix) return `${base} · ${suffix}`;
    }
    if (lower === "loom_generate_media") {
      const kind = readLoomArgString(args, "kind")?.toLowerCase();
      if (kind === "image") return "媒体生成 · 图片";
      if (kind === "video") return "媒体生成 · 视频";
      if (kind === "music" || kind === "audio") return "媒体生成 · 配乐";
    }
    if (lower === "loom_generate_artifact") {
      const format = readLoomArgString(args, "format")?.toLowerCase();
      if (format === "webpage") return "画布作品生成 · 网页";
      if (format === "presentation") return "画布作品生成 · 演示文稿";
      if (format === "document") return "画布作品生成 · 文档";
    }
    if (lower === "loom_export_artifact") {
      const format = readLoomArgString(args, "format")?.toUpperCase();
      if (format) return `导出交付产物 · ${format}`;
    }
    if (lower === "loom_app_cli") {
      const app = readLoomArgString(args, "app")?.toLowerCase();
      if (app === "feishu") return "调用飞书 CLI";
      if (app === "dingtalk") return "调用钉钉 CLI";
      if (app === "google-workspace") return "调用 Google Workspace CLI";
      return "调用本地应用 CLI";
    }
    return base;
  }

  return `DesignPod · ${lower.slice(5).replace(/_/g, " ")}`;
}

export function classifyToolStep(
  toolName: string,
  args?: Record<string, unknown>,
  connectorLabel?: string,
): { category: StepCategory; source?: string } {
  const raw = toolName.trim();
  const lower = raw.toLowerCase();
  if (lower === "skill_read" || lower.startsWith("skill_")) {
    const name = typeof args?.name === "string" && args.name.trim() ? args.name.trim() : undefined;
    return { category: "skill", ...(name ? { source: name } : {}) };
  }
  if (DESIGNPOD_SKILL_TOOLS.has(lower)) {
    const source = readLoomArgString(args, "skill_name", "slug", "query");
    return { category: "skill", ...(source ? { source } : {}) };
  }
  if (DESIGNPOD_WORKFLOW_TOOLS.has(lower)) {
    const source = readLoomArgString(args, "name", "workflow_name", "channel_id", "intent");
    return { category: "workflow", ...(source ? { source } : {}) };
  }
  if (DESIGNPOD_WEB_TOOLS.has(lower)) {
    return { category: "web" };
  }
  if (DESIGNPOD_FILE_TOOLS.has(lower)) {
    return { category: "file" };
  }
  if (DESIGNPOD_CANVAS_TOOLS.has(lower) || lower.startsWith("loom_")) {
    return { category: "canvas" };
  }
  if (connectorLabel?.trim() || lower.startsWith("mcp__") || lower.startsWith("mcp_")) {
    const inferred =
      connectorLabel?.trim() ||
      (lower.startsWith("mcp__") ? raw.split("__")[1]?.replace(/[_-]+/g, " ").trim() : undefined);
    return { category: "mcp", ...(inferred ? { source: inferred } : {}) };
  }
  if (lower.includes("workflow") || lower.startsWith("schedule_") || lower.startsWith("routine_")) {
    const name = typeof args?.name === "string" && args.name.trim() ? args.name.trim() : undefined;
    return { category: "workflow", ...(name ? { source: name } : {}) };
  }
  if (
    lower.includes("canvas") ||
    lower.includes("design_system") ||
    lower.includes("presentation") ||
    lower.includes("storyboard") ||
    lower.includes("webpage") ||
    lower.startsWith("page_") ||
    lower.startsWith("generate_image") ||
    lower.startsWith("generate_video")
  ) {
    return { category: "canvas" };
  }
  if (
    lower.startsWith("web_") ||
    lower.startsWith("browser_") ||
    lower.includes("fetch") ||
    lower.includes("search")
  ) {
    return { category: "web" };
  }
  if (
    lower.includes("file") ||
    lower.includes("artifact") ||
    lower.includes("library") ||
    lower.includes("personal_asset")
  ) {
    return { category: "file" };
  }
  return { category: "tool" };
}

/**
 * Records how each call ended on the step it shows as. `calls` lists every step a call made, in
 * call order (a connector call can make several). If they stop lining up with the steps, the
 * steps are returned as they were rather than credited to the wrong step.
 */
export function withToolStepOutcomes(
  segments: readonly MessageBlock[],
  calls: readonly {
    label: string;
    outcome: ToolStepOutcome | undefined;
    /** The tool the call ran, and what it kept, when the call shows as its own step. */
    tool?: string;
    call?: ToolStepCall;
    category?: StepCategory;
    source?: string;
  }[],
): MessageBlock[] {
  let next = 0;
  const annotated: MessageBlock[] = [];
  for (const block of segments) {
    if (block.kind !== "steps") {
      annotated.push(block);
      continue;
    }
    const steps: HistoryToolStep[] = [];
    for (const step of block.steps as HistoryToolStep[]) {
      const outcomes: NonNullable<ToolStep["outcomes"]> = {};
      const own = calls.slice(next, next + step.count);
      next += step.count;
      if (own.length < step.count || own.some((call) => call.label !== step.label))
        return [...segments];
      for (const call of own)
        if (call.outcome) outcomes[call.outcome] = (outcomes[call.outcome] ?? 0) + 1;
      const { outcomes: _previous, tool: _tool, calls: _calls, ...rest } = step;
      // Calls are kept for a step only when every one of them was, all of the same tool.
      const tool = own[0]?.tool;
      const category = own.find((call) => call.category)?.category;
      const source = own.find((call) => call.source)?.source;
      const kept = own.flatMap((call) => (call.call ? [call.call] : []));
      const replayable =
        tool !== undefined &&
        next <= TOOL_STEP_CALLS_KEPT &&
        kept.length === step.count &&
        own.every((call) => call.tool === tool);
      steps.push({
        ...rest,
        ...(category ? { category } : {}),
        ...(source ? { source } : {}),
        ...(replayable ? { tool, calls: kept } : {}),
        ...(Object.keys(outcomes).length > 0 ? { outcomes } : {}),
      });
    }
    annotated.push({ ...block, steps });
  }
  return annotated;
}

/** Calls a reply keeps arguments and results for; a later turn replays no more than these. */
export const TOOL_STEP_CALLS_KEPT = 40;

/**
 * Splits a reply's kept tool calls off its blocks: the blocks keep only what the UI shows, and
 * the history (one entry per step, in order) is stored beside the message for later runs.
 * Every message write goes through this, so no tool output reaches a client in the blocks.
 */
export function splitToolHistory(blocks: readonly MessageBlock[]): {
  blocks: MessageBlock[];
  toolHistory: ToolHistory | undefined;
} {
  const steps: ToolHistory["steps"] = [];
  const shown = blocks.map((block): MessageBlock => {
    if (block.kind !== "steps") return block;
    return {
      ...block,
      steps: (block.steps as HistoryToolStep[]).map(({ tool, calls, ...step }) => {
        steps.push(tool && calls?.length ? { tool, calls } : null);
        return step;
      }),
    };
  });
  return { blocks: shown, toolHistory: steps.some(Boolean) ? { steps } : undefined };
}

/** The message's steps with the tool and calls its stored history keeps for them, for replay. */
export function withToolHistory(
  blocks: readonly MessageBlock[],
  history: ToolHistory | undefined,
): MessageBlock[] {
  if (!history) return [...blocks];
  let index = 0;
  return blocks.map((block) =>
    block.kind === "steps"
      ? {
          ...block,
          steps: block.steps.map((step): HistoryToolStep => {
            const kept = history.steps[index++];
            return kept ? { ...step, tool: kept.tool, calls: kept.calls } : step;
          }),
        }
      : block,
  );
}

export function appendToolStep(steps: readonly ToolStep[], toolName: string): ToolStep[] {
  // Preserve already-localized display labels (e.g. non-ASCII Loom labels) verbatim so
  // `withToolStepOutcomes` label matching never diverges on ASCII casing inside localized labels.
  const label = /[^\u0000-\u007F]/.test(toolName) ? toolName : humanizeToolName(toolName);
  const last = steps.at(-1);
  if (last && last.label === label) {
    return [...steps.slice(0, -1), { ...last, count: last.count + 1 }];
  }
  return [...steps, { label, count: 1 }];
}

/** Puts a note on the newest step, splitting it off a run of the same step so it stays in order. */
export function noteLastToolStep(segments: readonly MessageBlock[], note: string): MessageBlock[] {
  const index = segments.findLastIndex((block) => block.kind === "steps");
  const block = segments[index];
  const last = block?.kind === "steps" ? block.steps.at(-1) : undefined;
  if (block?.kind !== "steps" || !last) return [...segments];
  const steps = block.steps.slice(0, -1);
  if (last.count > 1)
    steps.push({ ...last, count: last.count - 1 }, { label: last.label, count: 1, note });
  else steps.push({ ...last, note: last.note ? `${last.note}\n\n${note}` : note });
  const next = [...segments];
  next[index] = { ...block, steps };
  return next;
}

/** Removes the newest `count` notes from the steps. */
export function withoutLastToolStepNotes(
  segments: readonly MessageBlock[],
  count: number,
): MessageBlock[] {
  let left = count;
  const next = [...segments];
  for (let index = next.length - 1; index >= 0 && left > 0; index -= 1) {
    const block = next[index];
    if (block?.kind !== "steps") continue;
    const steps = [...block.steps];
    for (let step = steps.length - 1; step >= 0 && left > 0; step -= 1) {
      const { note, ...rest } = steps[step]!;
      if (note === undefined) continue;
      steps[step] = rest;
      left -= 1;
    }
    next[index] = { ...block, steps };
  }
  return next;
}

/** `shape` is the call with the digits in its text arguments blanked, so `echo n-1`, `echo n-2` match. */
export type ToolCallStreak = {
  key: string | undefined;
  count: number;
  shape?: string;
  shapeCount?: number;
};

export function trackToolCallStreak(
  streak: ToolCallStreak,
  name: string,
  args: unknown,
): ToolCallStreak {
  const key = `${name}:${JSON.stringify(args)}`;
  const shape = `${name}:${JSON.stringify(args, (_, value) => (typeof value === "string" ? value.replace(/\d+/g, "#") : value))}`;
  return {
    key,
    count: key === streak.key ? streak.count + 1 : 1,
    shape,
    shapeCount: shape === streak.shape ? (streak.shapeCount ?? 0) + 1 : 1,
  };
}

export type ToolNameStreak = { name: string | undefined; count: number };

export function trackToolNameStreak(streak: ToolNameStreak, name: string): ToolNameStreak {
  return name === streak.name ? { name, count: streak.count + 1 } : { name, count: 1 };
}

const SENTENCE_END_RE = /[.!?]["'”’)\]]*\s*$/;

/** True once `text` ends at a sentence boundary (or is empty) — safe to flush without cutting a clause. */
export function endsSentence(text: string): boolean {
  return text.trim() === "" || SENTENCE_END_RE.test(text);
}

export function appendTextSegment(segments: readonly MessageBlock[], text: string): MessageBlock[] {
  if (!text) return [...segments];
  const last = segments.at(-1);
  if (last?.kind === "text") {
    return [...segments.slice(0, -1), { kind: "text", text: last.text + text }];
  }
  return [...segments, { kind: "text", text }];
}

export function appendToolCallSegment(
  segments: readonly MessageBlock[],
  toolName: string,
): MessageBlock[] {
  const last = segments.at(-1);
  const priorSteps = last?.kind === "steps" ? last.steps : [];
  const steps = appendToolStep(priorSteps, toolName);
  if (last?.kind === "steps") {
    return [...segments.slice(0, -1), { kind: "steps", steps }];
  }
  return [...segments, { kind: "steps", steps }];
}

export function humanizeToolName(name: string): string {
  const loomLabel = formatLoomToolStepLabel(name);
  if (loomLabel) return loomLabel;
  const spaced = name.replace(/_/g, " ").trim();
  if (!spaced) return name;
  const lower = spaced.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** "GMAIL_SEND_EMAIL" on Gmail's page reads as "Send email": the app is already the page title. */
export function appToolLabel(name: string, appSlug: string): string {
  const prefix = `${appSlug}_`.toLowerCase();
  return humanizeToolName(name.toLowerCase().startsWith(prefix) ? name.slice(prefix.length) : name);
}

/** Reverses humanizeToolName for a typed name; rules match tool names ignoring case. */
export function toolNameFromLabel(label: string): string {
  return label.trim().replace(/\s+/g, "_");
}

export function progressMessageText(
  payload: Record<string, unknown> | undefined,
  previousText = "",
): string {
  return typeof payload?.delta === "string"
    ? previousText + payload.delta
    : String(payload?.text ?? "");
}

export function subagentBlockFromPayload(
  payload: Record<string, unknown>,
): Extract<MessageBlock, { kind: "subagent" }> {
  const status = payload.status;
  return preserveIdentitySource(
    payload,
    {
      kind: "subagent",
      agentId: String(payload.agentId ?? ""),
      name: String(payload.name ?? ""),
      task: String(payload.task ?? ""),
      status: status === "completed" || status === "failed" ? status : "running",
      progress: payload.progress ? String(payload.progress) : undefined,
      result: payload.result ? String(payload.result) : undefined,
    },
    ["name"],
  );
}

/** What redaction writes in place of a secret. */
export const REDACTED_MARKER = "[redacted]";

/** Shorter lines, or lines with spaces such as a key's BEGIN header, also appear in ordinary text. */
const MIN_SECRET_LINE_LENGTH = 16;

/**
 * The values to hide for `secrets`: each value, and each long unspaced line of a multi-line value
 * such as a private key's body, since output that prints only some lines or joins them with
 * spaces (an unquoted `echo $KEY`) never contains the whole value.
 */
function protectedValues(secrets: Iterable<string>): string[] {
  const values = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    values.add(secret);
    if (!/[\r\n]/.test(secret)) continue;
    for (const line of secret.split(/\r\n?|\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= MIN_SECRET_LINE_LENGTH && !/\s/.test(trimmed)) values.add(trimmed);
    }
  }
  return [...values];
}

/** The matcher for `secrets` and the values it was built from, for each array asked about. */
const matchers = new WeakMap<object, { from: string[]; matcher: SecretMatcher }>();

/**
 * One matcher per secrets array, rebuilt whenever the array's values differ from those it was
 * built from: a run's list grows as values are added, and a stale matcher would miss one. Held
 * weakly, so it goes with the array. Other iterables build a new one each time.
 */
function matcherFor(secrets: Iterable<string>): SecretMatcher {
  if (!Array.isArray(secrets)) return createSecretMatcher(protectedValues(secrets));
  const cached = matchers.get(secrets);
  if (
    cached &&
    cached.from.length === secrets.length &&
    cached.from.every((value, index) => value === secrets[index])
  )
    return cached.matcher;
  const matcher = createSecretMatcher(protectedValues(secrets));
  matchers.set(secrets, { from: [...secrets], matcher });
  return matcher;
}

/**
 * The stretches protected values cover in `value`, in order, as [start, end). Matches that
 * overlap make one stretch, so a shorter value inside or across a longer one can't cut it and
 * leave the rest readable; matches that only touch stay separate.
 */
export function redactedRanges(value: string, secrets: Iterable<string>): Array<[number, number]> {
  return matcherFor(secrets).ranges(value);
}

export function redactSecrets(value: string, secrets: readonly string[]): string {
  let output = "";
  let offset = 0;
  for (const [start, end] of redactedRanges(value, secrets)) {
    output += `${value.slice(offset, start)}${REDACTED_MARKER}`;
    offset = end;
  }
  return output + value.slice(offset);
}

/** Redacts `text` as the continuation of `before`, so a value split across the two is hidden too. */
export function redactSecretsAfter(before: string, text: string, secrets: string[]): string {
  const value = before + text;
  let output = "";
  let offset = before.length;
  for (const [start, end] of redactedRanges(value, secrets)) {
    if (end <= offset) continue;
    output += `${value.slice(offset, Math.max(start, offset))}${REDACTED_MARKER}`;
    offset = end;
  }
  return output + value.slice(offset);
}

export function containsSecret(value: unknown, secrets: string[]): boolean {
  const matcher = matcherFor(secrets);
  if (matcher.empty) return false;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return false;
  const pending: unknown[] = [JSON.parse(serialized)];
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current === "string") {
      if (matcher.test(current)) return true;
      continue;
    }
    if (current === null || typeof current === "number" || typeof current === "boolean") {
      if (matcher.test(String(current))) return true;
      continue;
    }
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    if (current && typeof current === "object") {
      for (const [key, nested] of Object.entries(current)) {
        if (matcher.test(key)) return true;
        pending.push(nested);
      }
    }
  }
  return false;
}

/** UTF-16 high surrogates (0xD800–0xDBFF) must be paired with a low surrogate for valid JSON. */
const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;

function isHighSurrogate(code: number): boolean {
  return code >= HIGH_SURROGATE_START && code <= HIGH_SURROGATE_END;
}

function endsWithHighSurrogate(value: string): boolean {
  return value.length > 0 && isHighSurrogate(value.charCodeAt(value.length - 1));
}

/**
 * Replace unpaired UTF-16 surrogates and NUL characters, which Postgres rejects
 * in json and text columns (command output and binary-ish tool results carry both).
 */
export function sanitizeUtf16ForJson(value: string): string {
  return value.replace(UNSAFE_UTF16, "\uFFFD");
}

/** NUL, a high surrogate with no low after it, or a low surrogate with no high before it. */
const UNSAFE_UTF16 = /\0|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Deep-sanitize string leaves and keys so event payloads always persist in Postgres. */
export function sanitizeJsonValue<T>(value: T): T {
  if (typeof value === "string") return sanitizeUtf16ForJson(value) as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeJsonValue(item)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    const used = new Map<string, number>();
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      let safeKey = sanitizeUtf16ForJson(key);
      const seen = used.get(safeKey) ?? 0;
      used.set(safeKey, seen + 1);
      // Deterministic collision handling when sanitizing collapses distinct keys.
      if (seen > 0) safeKey = `${safeKey}#${seen + 1}`;
      // An own property, so a parsed "__proto__" key stays data instead of setting the prototype.
      Object.defineProperty(out, safeKey, {
        value: sanitizeJsonValue(nested),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out as T;
  }
  return value;
}

export function createStreamingRedactor(secrets: string[]) {
  const values = protectedValues(secrets);
  const matcher = createSecretMatcher(values);
  // A loop, not a spread: a Vault of many-line values can pass more lengths than a call takes.
  const maxLength = values.reduce((longest, value) => Math.max(longest, value.length), 0);
  let buffer = "";
  let covered = 0;

  const drain = (final: boolean) => {
    let output: string;
    if (values.length === 0) {
      output = buffer;
      buffer = "";
    } else {
      // A match a later chunk completes starts in the last maxLength - 1 units, so text before
      // that is final. A stretch reaching past it is shown now and its rest kept as `covered`: a
      // later match starting inside it extends the same placeholder, so nothing is held for long.
      const cut = final ? buffer.length : Math.max(0, buffer.length - maxLength + 1);
      let offset = covered;
      output = "";
      for (const [start, end] of matcher.ranges(buffer)) {
        if (start >= cut) break;
        if (start >= offset) output += `${buffer.slice(offset, start)}${REDACTED_MARKER}`;
        offset = Math.max(offset, end);
      }
      output += buffer.slice(Math.min(offset, cut), cut);
      covered = Math.max(0, offset - cut);
      buffer = buffer.slice(cut);
    }
    // No-secret path emits the whole buffer; hold a trailing high until the next chunk.
    if (!final && endsWithHighSurrogate(output)) {
      buffer = output.slice(-1) + buffer;
      output = output.slice(0, -1);
    }
    return sanitizeUtf16ForJson(output);
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      return drain(false);
    },
    finish() {
      return drain(true);
    },
    /**
     * Drops what is held back without showing it, but keeps matching against it, so a value
     * split between the dropped text and the next chunk is still hidden.
     */
    skip() {
      covered = buffer.length;
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
