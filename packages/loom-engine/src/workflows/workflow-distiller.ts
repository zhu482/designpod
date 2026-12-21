import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import {
  convertCanvasStateToWorkflowGraph,
  normalizeCanvasAspect,
} from "@designpod/canvas-contracts/workflow-canvas-convert";
import type {
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
} from "@designpod/canvas-contracts/workflow-graph";
import { pickLoomText } from "../locale-utils.js";

export interface ChatTraceToolCall {
  readonly tool: string;
  readonly args?: Record<string, unknown> | undefined;
  readonly resultPreview?: string | undefined;
  readonly failed?: boolean | undefined;
}

export interface ChatTraceStepSummary {
  readonly label: string;
  readonly category?: string | undefined;
  readonly succeeded?: boolean | undefined;
  readonly failed?: boolean | undefined;
}

export interface ChatTraceMessage {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly hasImages?: boolean | undefined;
  readonly askQuestion?: string | undefined;
  readonly askOptions?: readonly string[] | undefined;
  readonly toolCalls?: readonly ChatTraceToolCall[] | undefined;
  readonly stepSummaries?: readonly ChatTraceStepSummary[] | undefined;
}

export interface WorkflowDistillOptions {
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly goal?: string | undefined;
  readonly parameterize?: boolean | undefined;
  readonly includeApprovalGates?: boolean | undefined;
  readonly locale?: string | null | undefined;
  readonly runLlmPrompt?: ((prompt: string) => Promise<string>) | undefined;
}

export interface WorkflowDistillCanvasOptions extends WorkflowDistillOptions {
  readonly nodeIds?: readonly string[] | undefined;
}

export interface WorkflowDistillResult {
  readonly name: string;
  readonly description: string;
  readonly nodes: LoomWorkflowNode[];
  readonly edges: LoomWorkflowEdge[];
  readonly source: "canvas" | "chat";
  readonly parameterized: boolean;
  readonly warnings: string[];
  readonly mappedCount: number;
  readonly cardIdByNodeId?: Record<string, string> | undefined;
  readonly extractedTraceCount?: number | undefined;
}

const IGNORED_TRACE_TOOLS = new Set([
  "find_tool",
  "search_history",
  "read_history",
  "search_messages",
  "list_threads",
  "read_thread",
  "list_bots",
  "list_routines",
  "get_routine",
  "schedule_list",
  "task_catalog",
  "board_tickets",
  "list_secrets",
  "list_integrations",
  "list_connectors",
  "list_skills",
  "read_skill",
  "skill_read",
  "remember",
  "save_memory",
  "recall_memory",
  "reflect_memory",
  "ask",
  "ask_user",
  "message_user",
  "request_takeover",
  "request_secret",
  "connect_app",
  "update_bot",
  "update_preferences",
  "end_call",
  "loom_canvas_query",
  "loom_inspiration",
  "loom_skills",
  "loom_habits",
  "list_files",
  "read_file",
  "search_files",
]);

function isIgnoredTraceTool(tool: string): boolean {
  return (
    IGNORED_TRACE_TOOLS.has(tool) ||
    tool.startsWith("memory_") ||
    tool.startsWith("scratchpad_") ||
    tool.startsWith("skill_")
  );
}

const IGNORED_LIBRARY_ACTIONS = new Set(["list", "search", "get", "query", "overview"]);
const IGNORED_CANVAS_ACTIONS = new Set([
  "list_projects",
  "select_project",
  "get_project_meta",
  "viewport",
  "view_settings",
  "list_card_history",
  "move",
  "resize",
  "align",
  "auto_layout",
]);

const PARAMETERIZABLE_CONFIG_KEYS: Readonly<Record<LoomWorkflowNodeKind, readonly string[]>> = {
  trigger: ["defaultInput"],
  asset: ["text"],
  llm: ["prompt"],
  media: ["prompt"],
  artifact: ["requirements", "prompt"],
  browser: ["instruction", "url"],
  approval: ["questionPrompt"],
  condition: ["rule"],
  notify: ["message"],
  subworkflow: ["inputTemplate"],
  tool: [],
  canvas_op: [],
  note: ["text"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function truncateText(value: string, maxChars: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function buildInputRef(prevNodeId: string | null): string {
  return prevNodeId ? `{{${prevNodeId}.output}}` : "{{input}}";
}

interface ExtractedStepDraft {
  readonly dedupeKey: string;
  readonly kind: LoomWorkflowNodeKind;
  readonly title: string;
  readonly subtitle: string;
  readonly config: Record<string, unknown>;
}

function extractDraftFromToolCall(
  call: ChatTraceToolCall,
  prevNodeId: string | null,
  locale?: string | null,
): ExtractedStepDraft | null {
  if (call.failed) return null;
  let tool = asString(call.tool);
  let args = isRecord(call.args) ? call.args : {};

  // Unwrap deferred tool bridge (`use_tool({ name, arguments })`) to the actual underlying tool
  if (tool === "use_tool") {
    const innerName = asString(args.name);
    if (!innerName) return null;
    tool = innerName;
    args = isRecord(args.arguments) ? args.arguments : {};
  }

  if (!tool || isIgnoredTraceTool(tool)) return null;
  const action = asString(args.action).toLowerCase();
  const title = asString(args.title) || asString(args.card_title) || asString(args.name);
  const inputRef = buildInputRef(prevNodeId);

  if (tool === "loom_workflow") {
    if (action === "start") {
      const targetWorkflowId = asString(args.workflow_id);
      if (!targetWorkflowId) return null;
      return {
        dedupeKey: `subworkflow:${targetWorkflowId}`,
        kind: "subworkflow",
        title: title || pickLoomText(locale, "调用子工作流", "Run Subworkflow"),
        subtitle: pickLoomText(locale, "子工作流", "Subworkflow"),
        config: {
          workflowId: targetWorkflowId,
          inputTemplate: asString(args.trigger_input) || inputRef,
        },
      };
    }
    return null;
  }

  if (tool === "loom_library") {
    if (!action || IGNORED_LIBRARY_ACTIONS.has(action)) return null;
    return {
      dedupeKey: `tool:loom_library:${action}:${title}`,
      kind: "tool",
      title: title || pickLoomText(locale, "归档素材库", "Save to Library"),
      subtitle: pickLoomText(locale, "素材库操作", "Library action"),
      config: { toolName: tool, args: { action, ...(title ? { title } : {}) } },
    };
  }

  if (tool === "loom_browser" || tool === "loom_user_chrome") {
    if (action === "act" || action === "close") return null;
    const url = asString(args.url);
    const mode = asString(args.mode);
    return {
      dedupeKey: `browser:${url || action}`,
      kind: "browser",
      title: title || pickLoomText(locale, "网页参考采集", "Web Reference Capture"),
      subtitle: pickLoomText(locale, "浏览器提取", "Browser capture"),
      config: {
        url: url || "{{input}}",
        action: mode === "screenshot" ? "screenshot" : "extract",
        instruction:
          asString(args.instruction) ||
          pickLoomText(
            locale,
            `访问目标网页并提取核心信息与设计要点（参考需求：${inputRef}）`,
            `Inspect target webpage and extract core content and design cues (brief: ${inputRef})`,
          ),
      },
    };
  }

  if (tool === "loom_media") {
    if (action === "list_models" || action === "list_tasks" || action === "get_task") return null;
    const mediaKind = asString(args.kind).toLowerCase();
    const surface = mediaKind === "video" ? "video" : "image";
    const prompt = asString(args.prompt);
    const aspect = normalizeCanvasAspect(asString(args.aspect_ratio) || asString(args.ratio));
    const model = asString(args.model);
    return {
      dedupeKey: `media:${surface}:${title || prompt.slice(0, 28)}`,
      kind: "media",
      title:
        title ||
        (surface === "video"
          ? pickLoomText(locale, "生成视频", "Generate Video")
          : pickLoomText(locale, "生成视觉主图", "Generate Visual")),
      subtitle:
        surface === "video"
          ? pickLoomText(locale, "视频生成", "Video generation")
          : pickLoomText(locale, "图片生成", "Image generation"),
      config: {
        surface,
        aspect,
        ...(model ? { model } : {}),
        prompt: prompt
          ? `${truncateText(prompt, 600)}\n\n${pickLoomText(locale, "结合输入要求：", "Apply brief: ")}${inputRef}`
          : pickLoomText(
              locale,
              `根据上游方案生成视觉画面：\n${inputRef}`,
              `Generate visual from upstream brief:\n${inputRef}`,
            ),
        deliverToCanvas: true,
      },
    };
  }

  if (tool === "loom_webpage") {
    const prompt = asString(args.prompt) || asString(args.requirements) || asString(args.brief);
    return {
      dedupeKey: `artifact:webpage:${title || "page"}`,
      kind: "artifact",
      title: title || pickLoomText(locale, "生成网页", "Build Webpage"),
      subtitle: pickLoomText(locale, "交互网页", "Webpage artifact"),
      config: {
        kind: "webpage",
        title: title || pickLoomText(locale, "落地页方案", "Webpage Deliverable"),
        requirements: prompt
          ? `${truncateText(prompt, 700)}\n\n${pickLoomText(locale, "上游输入：", "Upstream input: ")}${inputRef}`
          : pickLoomText(
              locale,
              `基于上游内容生成完整交互网页：\n${inputRef}`,
              `Generate interactive webpage from upstream content:\n${inputRef}`,
            ),
        deliverToCanvas: true,
      },
    };
  }

  if (tool === "loom_slides") {
    const prompt = asString(args.prompt) || asString(args.requirements) || asString(args.topic);
    return {
      dedupeKey: `artifact:slides:${title || "deck"}`,
      kind: "artifact",
      title: title || pickLoomText(locale, "生成演示文稿", "Build Slides"),
      subtitle: pickLoomText(locale, "演示文稿", "Presentation"),
      config: {
        kind: "slides",
        title: title || pickLoomText(locale, "提案演示", "Slide Deck"),
        requirements: prompt
          ? `${truncateText(prompt, 700)}\n\n${pickLoomText(locale, "上游输入：", "Upstream input: ")}${inputRef}`
          : pickLoomText(
              locale,
              `基于上游内容生成演示文稿：\n${inputRef}`,
              `Generate presentation slides from upstream content:\n${inputRef}`,
            ),
        deliverToCanvas: true,
      },
    };
  }

  if (tool === "loom_doc" || tool === "loom_storyboard") {
    const prompt = asString(args.prompt) || asString(args.content) || asString(args.requirements);
    return {
      dedupeKey: `artifact:document:${title || tool}`,
      kind: "artifact",
      title:
        title ||
        (tool === "loom_storyboard"
          ? pickLoomText(locale, "生成分镜脚本", "Build Storyboard")
          : pickLoomText(locale, "生成方案文档", "Write Document")),
      subtitle: pickLoomText(locale, "文档产物", "Document artifact"),
      config: {
        kind: "document",
        title: title || pickLoomText(locale, "创意文档", "Document"),
        requirements: prompt
          ? `${truncateText(prompt, 700)}\n\n${pickLoomText(locale, "上游输入：", "Upstream input: ")}${inputRef}`
          : pickLoomText(
              locale,
              `基于上游内容撰写结构化文档：\n${inputRef}`,
              `Write structured document from upstream content:\n${inputRef}`,
            ),
        deliverToCanvas: true,
      },
    };
  }

  if (tool === "loom_whiteboard") {
    const prompt = asString(args.prompt) || asString(args.content);
    return {
      dedupeKey: `artifact:whiteboard:${title || "board"}`,
      kind: "artifact",
      title: title || pickLoomText(locale, "生成架构白板", "Build Whiteboard"),
      subtitle: pickLoomText(locale, "白板图谱", "Whiteboard"),
      config: {
        kind: "whiteboard",
        title: title || pickLoomText(locale, "流程白板", "Whiteboard"),
        requirements: prompt
          ? `${truncateText(prompt, 600)}\n\n${pickLoomText(locale, "上游输入：", "Upstream input: ")}${inputRef}`
          : pickLoomText(
              locale,
              `根据上游要点梳理可视化白板：\n${inputRef}`,
              `Synthesize visual whiteboard from upstream points:\n${inputRef}`,
            ),
        deliverToCanvas: true,
      },
    };
  }

  if (tool === "loom_canvas") {
    if (!action || IGNORED_CANVAS_ACTIONS.has(action)) return null;
    if (action === "upsert_card" || action === "write_file") {
      const cardKind = asString(args.kind).toLowerCase();
      if (cardKind === "reasoning") return null;
      const content = asString(args.content) || asString(args.text);
      return {
        dedupeKey: `canvas-doc:${title || asString(args.path) || "card"}`,
        kind: "artifact",
        title: title || pickLoomText(locale, "输出画布文档", "Write Canvas Card"),
        subtitle: pickLoomText(locale, "画布落盘", "Canvas deliverable"),
        config: {
          kind: "document",
          title: title || pickLoomText(locale, "方案卡片", "Canvas Card"),
          requirements: content
            ? `${pickLoomText(locale, "按以下结构整理输出：", "Follow this structure:")}\n${truncateText(content, 500)}\n\n${pickLoomText(locale, "输入信息：", "Input: ")}${inputRef}`
            : pickLoomText(
                locale,
                `整理上游结果并写入画布卡片：\n${inputRef}`,
                `Summarize upstream result onto canvas card:\n${inputRef}`,
              ),
          deliverToCanvas: true,
        },
      };
    }
    return null;
  }

  if (tool === "loom_notification") {
    const channelId = asString(args.channel_id);
    return {
      dedupeKey: `notify:${channelId || "default"}`,
      kind: "notify",
      title: title || pickLoomText(locale, "同步交付结果", "Deliver Results"),
      subtitle: pickLoomText(locale, "结果通知", "Notification"),
      config: {
        target: channelId ? "messaging" : "notify",
        ...(channelId ? { channelId } : {}),
        message: asString(args.message) || inputRef,
      },
    };
  }

  // Other substantive tools (e.g. web search, MCP connector actions)
  const compactArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === "string") compactArgs[k] = truncateText(v, 240);
    else if (typeof v === "number" || typeof v === "boolean") compactArgs[k] = v;
  }
  return {
    dedupeKey: `tool:${tool}:${action}`,
    kind: "tool",
    title: title || pickLoomText(locale, `调用 ${tool}`, `Call ${tool}`),
    subtitle: pickLoomText(locale, "工具步骤", "Tool step"),
    config: {
      toolName: tool,
      args: compactArgs,
    },
  };
}

/**
 * Deterministically extracts an executable workflow DAG from a chat thread's real message & tool trace.
 */
export function convertChatTraceToWorkflowGraph(
  messages: readonly ChatTraceMessage[],
  options: Pick<
    WorkflowDistillOptions,
    "name" | "description" | "goal" | "includeApprovalGates" | "locale"
  > = {},
): {
  readonly name: string;
  readonly description: string;
  readonly nodes: LoomWorkflowNode[];
  readonly edges: LoomWorkflowEdge[];
  readonly extractedTraceCount: number;
} | null {
  const locale = options.locale;
  const includeApprovals = options.includeApprovalGates !== false;

  const userTexts: string[] = [];
  const botTexts: string[] = [];
  const rawSteps: ExtractedStepDraft[] = [];
  let extractedTraceCount = 0;

  for (const msg of messages) {
    const cleanText = msg.text.trim();
    if (msg.role === "user") {
      if (cleanText) userTexts.push(cleanText);
      continue;
    }

    if (cleanText) botTexts.push(cleanText);

    if (Array.isArray(msg.toolCalls)) {
      for (const call of msg.toolCalls) {
        const prevKeyId = rawSteps.length > 0 ? `n-step-${rawSteps.length}` : null;
        const draft = extractDraftFromToolCall(call, prevKeyId, locale);
        if (!draft) continue;
        extractedTraceCount += 1;
        // Deduplicate consecutive retries targeting the same logical artifact/action: keep the latest success.
        const last = rawSteps[rawSteps.length - 1];
        if (last && last.dedupeKey === draft.dedupeKey) {
          rawSteps[rawSteps.length - 1] = draft;
        } else {
          rawSteps.push(draft);
        }
      }
    }

    if (includeApprovals && msg.askQuestion?.trim()) {
      const optionsList = (msg.askOptions ?? [])
        .map((o) => o.trim())
        .filter(Boolean)
        .slice(0, 8);
      const approvalDraft: ExtractedStepDraft = {
        dedupeKey: `approval:${msg.id}`,
        kind: "approval",
        title: pickLoomText(locale, "人工确认方向", "Human Approval"),
        subtitle: pickLoomText(locale, "人工拍板", "Decision gate"),
        config: {
          mode: optionsList.length > 0 ? "custom" : "ai",
          confirmType: optionsList.length > 0 ? "pick" : "approve",
          questionPrompt: truncateText(msg.askQuestion, 300),
          ...(optionsList.length > 0
            ? {
                questions: [
                  {
                    id: "q-confirm",
                    title: truncateText(msg.askQuestion, 200),
                    type: "single",
                    options: optionsList,
                  },
                ],
              }
            : {}),
          allowRegenerate: true,
        },
      };
      // Avoid stacking two approval gates back-to-back
      if (rawSteps[rawSteps.length - 1]?.kind !== "approval") {
        rawSteps.push(approvalDraft);
        extractedTraceCount += 1;
      }
    }
  }

  // Cap overly long histories to the last 10 substantive steps to stay crisp & maintainable.
  const trimmedSteps = rawSteps.slice(-10);

  if (trimmedSteps.length === 0) {
    if (userTexts.length === 0 && !options.goal?.trim()) return null;
    const primaryAsk = options.goal?.trim() || userTexts[0] || "";
    const sampleReply = botTexts[botTexts.length - 1] || "";
    trimmedSteps.push({
      dedupeKey: "llm:synthesis",
      kind: "llm",
      title: pickLoomText(locale, "AI 方案生成", "AI Synthesis"),
      subtitle: pickLoomText(locale, "智能处理", "AI step"),
      config: {
        prompt: sampleReply
          ? pickLoomText(
              locale,
              `请根据用户输入完成任务：\n{{input}}\n\n参考本次对话产出的结构与风格要求：\n${truncateText(sampleReply, 500)}`,
              `Complete the task from user input:\n{{input}}\n\nFollow the output structure demonstrated in this conversation:\n${truncateText(sampleReply, 500)}`,
            )
          : pickLoomText(
              locale,
              `请根据输入需求输出完整方案：\n{{input}}`,
              `Generate a complete deliverable from the input:\n{{input}}`,
            ),
      },
    });
    if (primaryAsk) extractedTraceCount = Math.max(extractedTraceCount, 1);
  }

  const triggerId = "n-trigger";
  const defaultInput = truncateText(
    options.goal?.trim() ||
      userTexts[0] ||
      pickLoomText(locale, "输入本次主题与具体需求", "Enter topic and brief"),
    400,
  );

  const nodes: LoomWorkflowNode[] = [
    {
      id: triggerId,
      kind: "trigger",
      title: pickLoomText(locale, "需求输入", "Brief Input"),
      subtitle: pickLoomText(locale, "手动触发", "Manual trigger"),
      position: { x: 80, y: 220 },
      config: {
        triggerType: "manual",
        defaultInput,
      },
    },
  ];
  const edges: LoomWorkflowEdge[] = [];

  let prevId = triggerId;
  trimmedSteps.forEach((step, idx) => {
    const nodeId = `n-step-${idx + 1}`;
    // Rebind placeholder references to exact chronological nodeId
    const rewrittenConfig: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(step.config)) {
      if (typeof v === "string") {
        rewrittenConfig[k] = v.replace(/\{\{n-step-\d+\.output\}\}/g, `{{${prevId}.output}}`);
      } else {
        rewrittenConfig[k] = v;
      }
    }

    nodes.push({
      id: nodeId,
      kind: step.kind,
      title: step.title,
      subtitle: step.subtitle,
      position: { x: 80 + (idx + 1) * 420, y: 220 },
      config: rewrittenConfig,
    });
    edges.push({
      id: `e-${prevId}-${nodeId}`,
      source: prevId,
      target: nodeId,
    });
    prevId = nodeId;
  });

  const stepTitles = trimmedSteps.map((s) => s.title);
  const autoName =
    stepTitles.length >= 2
      ? `${stepTitles[0]!.slice(0, 14)} → ${stepTitles[stepTitles.length - 1]!.slice(0, 14)}`
      : stepTitles[0]
        ? pickLoomText(
            locale,
            `${stepTitles[0].slice(0, 18)} 工作流`,
            `${stepTitles[0].slice(0, 18)} Workflow`,
          )
        : pickLoomText(locale, "对话沉淀工作流", "Distilled Chat Workflow");

  return {
    name: options.name?.trim() || autoName,
    description:
      options.description?.trim() ||
      pickLoomText(
        locale,
        `从对话协作过程提炼的 ${trimmedSteps.length} 步可复用工作流`,
        `Reusable ${trimmedSteps.length}-step workflow distilled from conversation`,
      ),
    nodes,
    edges,
    extractedTraceCount,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() || trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function buildParameterizationPrompt(params: {
  source: "canvas" | "chat";
  name: string;
  description: string;
  goal?: string | undefined;
  nodes: readonly LoomWorkflowNode[];
  edges: readonly LoomWorkflowEdge[];
  locale?: string | null | undefined;
}): string {
  const compactNodes = params.nodes.map((node) => {
    const allowedKeys = PARAMETERIZABLE_CONFIG_KEYS[node.kind] ?? [];
    const fields: Record<string, string> = {};
    for (const key of allowedKeys) {
      const val = node.config[key];
      if (typeof val === "string" && val.trim()) {
        fields[key] = truncateText(val, 500);
      }
    }
    return {
      id: node.id,
      kind: node.kind,
      title: node.title,
      fields,
    };
  });

  const compactEdges = params.edges.map((e) => ({
    source: e.source,
    target: e.target,
    ...(e.branch ? { branch: e.branch } : {}),
  }));

  const isZh = !params.locale || params.locale.toLowerCase().startsWith("zh");

  return [
    isZh
      ? "你是 DesignPod 工作流模板架构师。请把下面的具体项目草稿参数化为可复用的标准工作流模板。"
      : "You are a DesignPod workflow template architect. Parameterize the concrete draft below into a reusable workflow template.",
    isZh ? "硬性要求：" : "Strict rules:",
    isZh
      ? "1. 必须保留原有全部节点 id，不得新增、删除节点或修改节点 kind。"
      : "1. Preserve all existing node ids verbatim; never add/remove nodes or change node kinds.",
    isZh
      ? "2. 把一次性具体项目名词/品牌/活动文案替换为通用模板占位符：入口输入用 {{input}}，引用上游节点输出用 {{上游节点id.output}}。"
      : "2. Replace one-off project nouns/copy with reusable placeholders: {{input}} for trigger input and {{upstreamNodeId.output}} for upstream outputs.",
    isZh
      ? "3. 提炼简洁、通用的工作流名称（name）、一句话说明（description）和清晰的步骤标题（title）。"
      : "3. Produce a concise reusable name, one-sentence description, and clear step titles.",
    isZh
      ? '4. 只输出合法 JSON，格式：{"name":"...","description":"...","nodes":[{"id":"...","title":"...","fields":{"prompt":"..."}}]}'
      : '4. Return ONLY valid JSON matching: {"name":"...","description":"...","nodes":[{"id":"...","title":"...","fields":{"prompt":"..."}}]}',
    params.goal?.trim() ? `Goal: ${truncateText(params.goal, 240)}` : "",
    `Draft:\n${JSON.stringify({ source: params.source, name: params.name, description: params.description, nodes: compactNodes, edges: compactEdges })}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Parameterizes a deterministic workflow graph in-place without mutating node IDs, kinds, or topology.
 * Guarantees 1:1 `cardIdByNodeId` preservation and safe fallback when LLM is unavailable or returns invalid output.
 */
export async function parameterizeWorkflowGraph(params: {
  source: "canvas" | "chat";
  name: string;
  description: string;
  nodes: readonly LoomWorkflowNode[];
  edges: readonly LoomWorkflowEdge[];
  explicitName?: string | undefined;
  explicitDescription?: string | undefined;
  goal?: string | undefined;
  locale?: string | null | undefined;
  runLlmPrompt?: ((prompt: string) => Promise<string>) | undefined;
}): Promise<{
  readonly name: string;
  readonly description: string;
  readonly nodes: LoomWorkflowNode[];
  readonly parameterized: boolean;
  readonly warnings: string[];
}> {
  const warnings: string[] = [];
  if (!params.runLlmPrompt) {
    warnings.push(
      pickLoomText(
        params.locale,
        "未配置文本模型，已使用确定性规则提取工作流结构。",
        "No text model configured; used deterministic workflow extraction.",
      ),
    );
    return {
      name: params.explicitName?.trim() || params.name,
      description: params.explicitDescription?.trim() || params.description,
      nodes: [...params.nodes],
      parameterized: false,
      warnings,
    };
  }

  let rawResponse: string;
  try {
    const prompt = buildParameterizationPrompt({
      source: params.source,
      name: params.name,
      description: params.description,
      goal: params.goal,
      nodes: params.nodes,
      edges: params.edges,
      locale: params.locale,
    });
    rawResponse = await params.runLlmPrompt(prompt);
  } catch (error) {
    warnings.push(
      pickLoomText(
        params.locale,
        `智能参数化暂时不可用，已降级为确定性提取（${error instanceof Error ? error.message : String(error)}）。`,
        `AI parameterization unavailable; fell back to deterministic extraction (${error instanceof Error ? error.message : String(error)}).`,
      ),
    );
    return {
      name: params.explicitName?.trim() || params.name,
      description: params.explicitDescription?.trim() || params.description,
      nodes: [...params.nodes],
      parameterized: false,
      warnings,
    };
  }

  const parsed = extractJsonObject(rawResponse);
  if (!parsed) {
    warnings.push(
      pickLoomText(
        params.locale,
        "智能参数化输出未能解析为 JSON，已保留确定性提取结果。",
        "AI parameterization output was not valid JSON; kept deterministic graph.",
      ),
    );
    return {
      name: params.explicitName?.trim() || params.name,
      description: params.explicitDescription?.trim() || params.description,
      nodes: [...params.nodes],
      parameterized: false,
      warnings,
    };
  }

  const patchById = new Map<string, { title?: string; fields?: Record<string, unknown> }>();
  if (Array.isArray(parsed.nodes)) {
    for (const item of parsed.nodes) {
      if (!isRecord(item)) continue;
      const id = asString(item.id);
      if (!id) continue;
      patchById.set(id, {
        ...(asString(item.title) ? { title: asString(item.title) } : {}),
        ...(isRecord(item.fields) ? { fields: item.fields } : {}),
      });
    }
  }

  let appliedAny = false;
  const nextNodes = params.nodes.map((node) => {
    const patch = patchById.get(node.id);
    if (!patch) return node;

    const allowedKeys = new Set(PARAMETERIZABLE_CONFIG_KEYS[node.kind] ?? []);
    const nextConfig = { ...node.config };
    let nodeChanged = false;

    if (patch.fields) {
      for (const [k, v] of Object.entries(patch.fields)) {
        if (!allowedKeys.has(k)) continue;
        if (typeof v === "string" && v.trim()) {
          nextConfig[k] = v.trim();
          nodeChanged = true;
        }
      }
    }

    const nextTitle = patch.title ? truncateText(patch.title, 60) : node.title;
    if (nextTitle !== node.title) nodeChanged = true;
    if (!nodeChanged) return node;
    appliedAny = true;

    return {
      ...node,
      title: nextTitle,
      config: nextConfig,
    };
  });

  const aiName = asString(parsed.name);
  const aiDesc = asString(parsed.description);
  if (aiName || aiDesc) appliedAny = true;

  return {
    name: params.explicitName?.trim() || (aiName ? truncateText(aiName, 80) : params.name),
    description:
      params.explicitDescription?.trim() ||
      (aiDesc ? truncateText(aiDesc, 240) : params.description),
    nodes: nextNodes,
    parameterized: appliedAny,
    warnings,
  };
}

/**
 * Distills a persisted Loom canvas project (or selected card subset) into a reusable workflow template.
 * Preserves exact 1:1 `cardIdByNodeId` mapping for in-place canvas workflow group binding.
 */
export async function distillWorkflowFromCanvas(
  canvasState: LoomCanvasRecord,
  options: WorkflowDistillCanvasOptions = {},
): Promise<WorkflowDistillResult | null> {
  const converted = convertCanvasStateToWorkflowGraph(canvasState, {
    ...(options.nodeIds?.length ? { nodeIds: options.nodeIds } : {}),
    ...(options.name ? { defaultTitle: options.name } : {}),
    locale: options.locale,
  });
  if (!converted) return null;

  const baseDescription =
    options.description?.trim() ||
    pickLoomText(
      options.locale,
      `从画布 ${converted.mappedCount} 张卡片提炼的可复用工作流`,
      `Reusable workflow distilled from ${converted.mappedCount} canvas cards`,
    );

  if (options.parameterize === false) {
    return {
      name: options.name?.trim() || converted.title,
      description: baseDescription,
      nodes: converted.nodes,
      edges: converted.edges,
      source: "canvas",
      parameterized: false,
      warnings: [],
      mappedCount: converted.mappedCount,
      cardIdByNodeId: converted.cardIdByNodeId,
    };
  }

  const paramResult = await parameterizeWorkflowGraph({
    source: "canvas",
    name: converted.title,
    description: baseDescription,
    nodes: converted.nodes,
    edges: converted.edges,
    explicitName: options.name,
    explicitDescription: options.description,
    goal: options.goal,
    locale: options.locale,
    runLlmPrompt: options.runLlmPrompt,
  });

  return {
    name: paramResult.name,
    description: paramResult.description,
    nodes: paramResult.nodes,
    edges: converted.edges,
    source: "canvas",
    parameterized: paramResult.parameterized,
    warnings: paramResult.warnings,
    mappedCount: converted.mappedCount,
    cardIdByNodeId: converted.cardIdByNodeId,
  };
}

/**
 * Distills a chat thread's real message & tool-call history into a reusable workflow template.
 */
export async function distillWorkflowFromChatTrace(
  messages: readonly ChatTraceMessage[],
  options: WorkflowDistillOptions = {},
): Promise<WorkflowDistillResult | null> {
  const converted = convertChatTraceToWorkflowGraph(messages, {
    name: options.name,
    description: options.description,
    goal: options.goal,
    includeApprovalGates: options.includeApprovalGates,
    locale: options.locale,
  });
  if (!converted) return null;

  const stepCount = Math.max(1, converted.nodes.filter((n) => n.kind !== "trigger").length);
  if (options.parameterize === false) {
    return {
      name: converted.name,
      description: converted.description,
      nodes: converted.nodes,
      edges: converted.edges,
      source: "chat",
      parameterized: false,
      warnings: [],
      mappedCount: stepCount,
      extractedTraceCount: converted.extractedTraceCount,
    };
  }

  const paramResult = await parameterizeWorkflowGraph({
    source: "chat",
    name: converted.name,
    description: converted.description,
    nodes: converted.nodes,
    edges: converted.edges,
    explicitName: options.name,
    explicitDescription: options.description,
    goal: options.goal,
    locale: options.locale,
    runLlmPrompt: options.runLlmPrompt,
  });

  return {
    name: paramResult.name,
    description: paramResult.description,
    nodes: paramResult.nodes,
    edges: converted.edges,
    source: "chat",
    parameterized: paramResult.parameterized,
    warnings: paramResult.warnings,
    mappedCount: stepCount,
    extractedTraceCount: converted.extractedTraceCount,
  };
}
