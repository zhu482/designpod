import type {
  LoomWorkflowCreateInput,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
} from "@designpod/canvas-contracts/workflow-graph";
import { isLoomZhLocale } from "../locale-utils.js";

function buildZhPresetWorkflows(): LoomWorkflowCreateInput[] {
  return [
    {
      presetId: "preset-key-visual-poster",
      name: "新品主视觉海报",
      description:
        "从新品主题与参考素材出发，经 AI 创意策划、人工拍板，最终生成主视觉海报落入画布并发送完成提醒。",
      icon: "hub",
      nodes: [
        {
          id: "node-trigger",
          kind: "trigger",
          title: "触发器",
          subtitle: "表单入口",
          position: { x: 80, y: 80 },
          config: {
            triggerType: "manual",
            defaultInput: "为新品极光随行咖啡杯生成主视觉与多场景海报",
          },
        },
        {
          id: "node-asset",
          kind: "asset",
          title: "参考素材",
          subtitle: "产品资料",
          position: { x: 80, y: 476 },
          config: {
            assetIds: [],
            text: "产品：极光随行咖啡杯\n材质与配色：哑光月岩白 + 浅胡桃木盖",
          },
        },
        {
          id: "node-llm",
          kind: "llm",
          title: "AI 创意策划",
          subtitle: "策略生成",
          position: { x: 512, y: 240 },
          config: {
            system: "你是一位资深品牌视觉总监，擅长提炼产品气质并输出清晰可拍摄的主视觉创意方向。",
            prompt:
              "基于以下新品需求与参考素材，输出 3 套差异化的主视觉创意方向（包含构图景别、光线色调与核心氛围词）：\n\n{{input}}",
          },
        },
        {
          id: "node-approval",
          kind: "approval",
          title: "用户确认",
          subtitle: "人工拍板节点",
          position: { x: 980, y: 180 },
          config: {
            mode: "ai",
            questionPrompt:
              "请根据上述创意方向，生成 2 个精炼的单选拍板问题（1. 主视觉方向选哪套；2. 光线氛围倾向），每题提供 2-3 个简短选项。",
            questions: [
              {
                id: "q-direction",
                title: "1. 主视觉方向先选哪套？",
                options: ["方向 A · 晨光窗台", "方向 B · 通勤切片", "方向 C · 夜色低温"],
              },
              {
                id: "q-lighting",
                title: "2. 光线氛围倾向？",
                options: ["晨窗软光 5200K", "阴天漫射"],
              },
            ],
          },
        },
        {
          id: "node-media",
          kind: "artifact",
          title: "画布产物 · 生图",
          subtitle: "主视觉生成",
          position: { x: 1476, y: 80 },
          config: {
            kind: "image",
            aspect: "1:1",
            prompt: "哑光月岩白极光随行咖啡杯与浅胡桃木盖，{{input}}",
          },
        },
        {
          id: "node-notify",
          kind: "notify",
          title: "通知与同步",
          subtitle: "完成提醒",
          position: { x: 1476, y: 520 },
          config: {
            target: "workspace",
            message: "「新品主视觉海报」工作流已执行完成，产出已同步至画布。",
          },
        },
      ],
      edges: [
        { id: "e-trigger-llm", source: "node-trigger", target: "node-llm" },
        { id: "e-asset-llm", source: "node-asset", target: "node-llm" },
        { id: "e-llm-approval", source: "node-llm", target: "node-approval" },
        { id: "e-approval-media", source: "node-approval", target: "node-media" },
        { id: "e-approval-notify", source: "node-approval", target: "node-notify" },
      ],
    },
    {
      presetId: "preset-short-video-script",
      name: "短视频脚本策划",
      description: "输入产品卖点自动拆解 3 段式短视频脚本，条件分流确认后直接落盘写入画布文档。",
      icon: "film",
      nodes: [
        {
          id: "s-trigger",
          kind: "trigger",
          title: "触发器",
          subtitle: "表单入口",
          position: { x: 80, y: 240 },
          config: {
            triggerType: "manual",
            defaultInput: "30 秒秋季新品咖啡杯种草短视频，突出保温与便携卖点",
          },
        },
        {
          id: "s-llm",
          kind: "llm",
          title: "AI 选题与分镜",
          subtitle: "脚本编写",
          position: { x: 512, y: 210 },
          config: {
            prompt:
              "围绕主题撰写一份结构紧凑的 30 秒短视频分镜脚本（含前 3 秒黄金钩子、景别画面、口播文案与字幕节奏）：\n\n{{input}}",
          },
        },
        {
          id: "s-condition",
          kind: "condition",
          title: "条件判断",
          subtitle: "完整度校验",
          position: { x: 980, y: 240 },
          config: {
            rule: "检查上游输出的脚本是否已经包含清晰的开场钩子、中段卖点演示和结尾行动号召；若是返回 yes，否则返回 no。",
          },
        },
        {
          id: "s-artifact",
          kind: "artifact",
          title: "画布产物 · 脚本落盘",
          subtitle: "Markdown 文档",
          position: { x: 1412, y: 80 },
          config: {
            kind: "document",
            title: "短视频分镜脚本",
          },
        },
        {
          id: "s-notify",
          kind: "notify",
          title: "通知与同步",
          subtitle: "补全提示",
          position: { x: 1412, y: 520 },
          config: {
            target: "workspace",
            message: "脚本尚缺少结构要素，请补充卖点后重新运行。",
          },
        },
      ],
      edges: [
        { id: "se-1", source: "s-trigger", target: "s-llm" },
        { id: "se-2", source: "s-llm", target: "s-condition" },
        { id: "se-3", source: "s-condition", target: "s-artifact", branch: "yes", label: "通过" },
        { id: "se-4", source: "s-condition", target: "s-notify", branch: "no", label: "待补全" },
      ],
    },
  ];
}

function buildEnPresetWorkflows(): LoomWorkflowCreateInput[] {
  return [
    {
      presetId: "preset-key-visual-poster",
      name: "Product Key Visual Poster",
      description:
        "Start from a product brief and reference assets, run AI creative direction and human approval, then generate the key visual poster onto the canvas and send a completion notice.",
      icon: "hub",
      nodes: [
        {
          id: "node-trigger",
          kind: "trigger",
          title: "Trigger",
          subtitle: "Form Input",
          position: { x: 80, y: 80 },
          config: {
            triggerType: "manual",
            defaultInput:
              "Generate key visual and multi-scene posters for the new Aurora Travel Coffee Tumbler",
          },
        },
        {
          id: "node-asset",
          kind: "asset",
          title: "Reference Assets",
          subtitle: "Product Brief",
          position: { x: 80, y: 476 },
          config: {
            assetIds: [],
            text: "Product: Aurora Travel Coffee Tumbler\nMaterial & Finish: Matte moonstone white + light walnut lid",
          },
        },
        {
          id: "node-llm",
          kind: "llm",
          title: "AI Creative Direction",
          subtitle: "Concept Strategy",
          position: { x: 512, y: 240 },
          config: {
            system:
              "You are a senior brand visual director skilled at distilling product character into clear, shoot-ready key visual directions.",
            prompt:
              "Based on the product brief and reference assets below, propose 3 distinct key visual directions (including framing, lighting/palette, and core mood keywords):\n\n{{input}}",
          },
        },
        {
          id: "node-approval",
          kind: "approval",
          title: "User Approval",
          subtitle: "Human Decision Gate",
          position: { x: 980, y: 180 },
          config: {
            mode: "ai",
            questionPrompt:
              "Based on the creative directions above, generate 2 concise single-choice approval questions (1. Which key visual direction to pursue; 2. Lighting mood preference), with 2–3 short options each.",
            questions: [
              {
                id: "q-direction",
                title: "1. Which key visual direction should we pick first?",
                options: [
                  "Direction A · Morning Window",
                  "Direction B · Commute Moment",
                  "Direction C · Cool Twilight",
                ],
              },
              {
                id: "q-lighting",
                title: "2. Lighting mood preference?",
                options: ["Soft Morning Window 5200K", "Overcast Diffused"],
              },
            ],
          },
        },
        {
          id: "node-media",
          kind: "artifact",
          title: "Canvas Output · Image",
          subtitle: "Key Visual Gen",
          position: { x: 1476, y: 80 },
          config: {
            kind: "image",
            aspect: "1:1",
            prompt:
              "Matte moonstone white Aurora travel coffee tumbler with light walnut lid, {{input}}",
          },
        },
        {
          id: "node-notify",
          kind: "notify",
          title: "Notify & Sync",
          subtitle: "Completion Notice",
          position: { x: 1476, y: 520 },
          config: {
            target: "workspace",
            message:
              '"Product Key Visual Poster" workflow completed and outputs are synced to the canvas.',
          },
        },
      ],
      edges: [
        { id: "e-trigger-llm", source: "node-trigger", target: "node-llm" },
        { id: "e-asset-llm", source: "node-asset", target: "node-llm" },
        { id: "e-llm-approval", source: "node-llm", target: "node-approval" },
        { id: "e-approval-media", source: "node-approval", target: "node-media" },
        { id: "e-approval-notify", source: "node-approval", target: "node-notify" },
      ],
    },
    {
      presetId: "preset-short-video-script",
      name: "Short-Video Script Planner",
      description:
        "Turn product highlights into a 3-part short-video script, validate completeness via conditional branching, and save directly to a canvas document.",
      icon: "film",
      nodes: [
        {
          id: "s-trigger",
          kind: "trigger",
          title: "Trigger",
          subtitle: "Form Input",
          position: { x: 80, y: 240 },
          config: {
            triggerType: "manual",
            defaultInput:
              "30-second autumn coffee tumbler promo short video highlighting heat retention and portability",
          },
        },
        {
          id: "s-llm",
          kind: "llm",
          title: "AI Topic & Storyboard",
          subtitle: "Script Writing",
          position: { x: 512, y: 210 },
          config: {
            prompt:
              "Write a tight 30-second short-video storyboard script around the topic (including a 3-second opening hook, shot framing, voiceover copy, and caption pacing):\n\n{{input}}",
          },
        },
        {
          id: "s-condition",
          kind: "condition",
          title: "Condition",
          subtitle: "Completeness Check",
          position: { x: 980, y: 240 },
          config: {
            rule: "Check whether the upstream script already includes a clear opening hook, middle feature demo, and closing call-to-action; return yes if complete, otherwise return no.",
          },
        },
        {
          id: "s-artifact",
          kind: "artifact",
          title: "Canvas Output · Save Script",
          subtitle: "Markdown Doc",
          position: { x: 1412, y: 80 },
          config: {
            kind: "document",
            title: "Short-Video Storyboard Script",
          },
        },
        {
          id: "s-notify",
          kind: "notify",
          title: "Notify & Sync",
          subtitle: "Completion Prompt",
          position: { x: 1412, y: 520 },
          config: {
            target: "workspace",
            message:
              "The script is missing key structural elements. Add more product highlights and run again.",
          },
        },
      ],
      edges: [
        { id: "se-1", source: "s-trigger", target: "s-llm" },
        { id: "se-2", source: "s-llm", target: "s-condition" },
        { id: "se-3", source: "s-condition", target: "s-artifact", branch: "yes", label: "Pass" },
        {
          id: "se-4",
          source: "s-condition",
          target: "s-notify",
          branch: "no",
          label: "Needs Details",
        },
      ],
    },
  ];
}

interface IndexedPresetEntry {
  readonly presetId: string;
  readonly zhPreset: LoomWorkflowCreateInput;
  readonly enPreset: LoomWorkflowCreateInput;
  readonly zhNodeMap: ReadonlyMap<string, LoomWorkflowNode>;
  readonly enNodeMap: ReadonlyMap<string, LoomWorkflowNode>;
  readonly zhEdgeMap: ReadonlyMap<string, LoomWorkflowEdge>;
  readonly enEdgeMap: ReadonlyMap<string, LoomWorkflowEdge>;
}

const ZH_PRESETS = buildZhPresetWorkflows();
const EN_PRESETS = buildEnPresetWorkflows();

const INDEXED_PRESETS: readonly IndexedPresetEntry[] = ZH_PRESETS.map((zhPreset, idx) => {
  const enPreset = EN_PRESETS[idx]!;
  return {
    presetId: zhPreset.presetId ?? `preset-${idx + 1}`,
    zhPreset,
    enPreset,
    zhNodeMap: new Map((zhPreset.nodes ?? []).map((n) => [n.id, n])),
    enNodeMap: new Map((enPreset.nodes ?? []).map((n) => [n.id, n])),
    zhEdgeMap: new Map((zhPreset.edges ?? []).map((e) => [e.id, e])),
    enEdgeMap: new Map((enPreset.edges ?? []).map((e) => [e.id, e])),
  };
});

const PRESET_BY_ID = new Map(INDEXED_PRESETS.map((entry) => [entry.presetId, entry]));

/** Built-in Loom workflow starter templates seeded on first workspace launch. */
export function createDefaultPresetWorkflows(locale?: string | null): LoomWorkflowCreateInput[] {
  const source = isLoomZhLocale(locale) ? ZH_PRESETS : EN_PRESETS;
  return source.map((preset) => ({
    ...preset,
    nodes: (preset.nodes ?? []).map((n) => ({
      ...n,
      position: { ...n.position },
      config: { ...n.config },
    })),
    edges: (preset.edges ?? []).map((e) => ({ ...e })),
  }));
}

const PRESET_LOCALIZABLE_CONFIG_KEYS = [
  "defaultInput",
  "text",
  "system",
  "prompt",
  "questionPrompt",
  "rule",
  "title",
  "message",
] as const;

function arrayEqualsString(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((v, idx) => typeof v === "string" && v === b[idx]);
}

interface PresetQuestionLike {
  id?: unknown;
  title?: unknown;
  options?: unknown;
}

function localizePresetNode(
  node: LoomWorkflowNode,
  zhNode: LoomWorkflowNode,
  enNode: LoomWorkflowNode,
  targetNode: LoomWorkflowNode,
): LoomWorkflowNode {
  const title =
    node.title === zhNode.title || node.title === enNode.title ? targetNode.title : node.title;
  const subtitle =
    node.subtitle === zhNode.subtitle || node.subtitle === enNode.subtitle
      ? targetNode.subtitle
      : node.subtitle;

  let configChanged = false;
  const nextConfig: Record<string, unknown> = { ...node.config };

  for (const key of PRESET_LOCALIZABLE_CONFIG_KEYS) {
    const curVal = node.config[key];
    const zhVal = zhNode.config[key];
    const enVal = enNode.config[key];
    const targetVal = targetNode.config[key];
    if (
      typeof curVal === "string" &&
      typeof targetVal === "string" &&
      (curVal === zhVal || curVal === enVal) &&
      curVal !== targetVal
    ) {
      nextConfig[key] = targetVal;
      configChanged = true;
    }
  }

  if (
    Array.isArray(node.config.questions) &&
    Array.isArray(zhNode.config.questions) &&
    Array.isArray(enNode.config.questions) &&
    Array.isArray(targetNode.config.questions)
  ) {
    const zhQMap = new Map(
      (zhNode.config.questions as PresetQuestionLike[])
        .filter((q) => typeof q.id === "string")
        .map((q) => [q.id as string, q]),
    );
    const enQMap = new Map(
      (enNode.config.questions as PresetQuestionLike[])
        .filter((q) => typeof q.id === "string")
        .map((q) => [q.id as string, q]),
    );
    const targetQMap = new Map(
      (targetNode.config.questions as PresetQuestionLike[])
        .filter((q) => typeof q.id === "string")
        .map((q) => [q.id as string, q]),
    );
    let questionsChanged = false;
    const nextQuestions = (node.config.questions as PresetQuestionLike[]).map((q) => {
      if (typeof q.id !== "string") return q;
      const zhQ = zhQMap.get(q.id);
      const enQ = enQMap.get(q.id);
      const targetQ = targetQMap.get(q.id);
      if (!zhQ || !enQ || !targetQ) return q;
      const nextTitle = q.title === zhQ.title || q.title === enQ.title ? targetQ.title : q.title;
      const nextOptions =
        arrayEqualsString(q.options, zhQ.options) || arrayEqualsString(q.options, enQ.options)
          ? targetQ.options
          : q.options;
      if (nextTitle !== q.title || nextOptions !== q.options) {
        questionsChanged = true;
        return { ...q, title: nextTitle, options: nextOptions };
      }
      return q;
    });
    if (questionsChanged) {
      nextConfig.questions = nextQuestions;
      configChanged = true;
    }
  }

  if (title === node.title && subtitle === node.subtitle && !configChanged) {
    return node;
  }
  return {
    ...node,
    title,
    ...(subtitle !== undefined ? { subtitle } : {}),
    config: nextConfig,
  };
}

function localizePresetEdge(
  edge: LoomWorkflowEdge,
  zhEdge: LoomWorkflowEdge,
  enEdge: LoomWorkflowEdge,
  targetEdge: LoomWorkflowEdge,
): LoomWorkflowEdge {
  if (
    targetEdge.label !== undefined &&
    (edge.label === zhEdge.label || edge.label === enEdge.label) &&
    edge.label !== targetEdge.label
  ) {
    return { ...edge, label: targetEdge.label };
  }
  return edge;
}

/**
 * Localize a built-in preset workflow definition (including records already seeded into SQLite)
 * while preserving any fields customized by the user.
 */
export function localizePresetWorkflow<T extends LoomWorkflowCreateInput | LoomWorkflowDefinition>(
  wf: T,
  locale?: string | null,
): T {
  const useZh = isLoomZhLocale(locale);
  const wfNodes = wf.nodes ?? [];

  let matched: IndexedPresetEntry | undefined = wf.presetId
    ? PRESET_BY_ID.get(wf.presetId)
    : undefined;

  if (!matched) {
    for (const entry of INDEXED_PRESETS) {
      const canonicalNodeHits = wfNodes.filter((n) => entry.zhNodeMap.has(n.id)).length;
      if (
        wf.name === entry.zhPreset.name ||
        wf.name === entry.enPreset.name ||
        wf.description === entry.zhPreset.description ||
        wf.description === entry.enPreset.description ||
        canonicalNodeHits >= 2
      ) {
        matched = entry;
        break;
      }
    }
  }

  if (!matched) return wf;

  const { zhPreset, enPreset, zhNodeMap, enNodeMap, zhEdgeMap, enEdgeMap } = matched;
  const targetPreset = useZh ? zhPreset : enPreset;
  const targetNodeMap = useZh ? zhNodeMap : enNodeMap;
  const targetEdgeMap = useZh ? zhEdgeMap : enEdgeMap;

  const nextName =
    wf.name === zhPreset.name || wf.name === enPreset.name ? targetPreset.name : wf.name;
  const nextDescription =
    wf.description === zhPreset.description || wf.description === enPreset.description
      ? (targetPreset.description ?? "")
      : wf.description;

  const nextNodes = wfNodes.map((node) => {
    const zhNode = zhNodeMap.get(node.id);
    const enNode = enNodeMap.get(node.id);
    const targetNode = targetNodeMap.get(node.id);
    if (!zhNode || !enNode || !targetNode) return node;
    return localizePresetNode(node, zhNode, enNode, targetNode);
  });

  const nextEdges = (wf.edges ?? []).map((edge) => {
    const zhEdge = zhEdgeMap.get(edge.id);
    const enEdge = enEdgeMap.get(edge.id);
    const targetEdge = targetEdgeMap.get(edge.id);
    if (!zhEdge || !enEdge || !targetEdge) return edge;
    return localizePresetEdge(edge, zhEdge, enEdge, targetEdge);
  });

  return {
    ...wf,
    ...(wf.presetId ? {} : { presetId: matched.presetId }),
    name: nextName,
    description: nextDescription,
    ...(wf.nodes !== undefined ? { nodes: nextNodes } : {}),
    ...(wf.edges !== undefined ? { edges: nextEdges } : {}),
  };
}
