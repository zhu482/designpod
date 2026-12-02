import type { LoomWorkflowCreateInput } from "@loom/contracts/workflow-graph";

/** Built-in Loom workflow starter templates seeded on first workspace launch. */
export function createDefaultPresetWorkflows(): LoomWorkflowCreateInput[] {
  return [
    {
      name: "新品主视觉海报",
      description: "从新品主题与参考素材出发，经 AI 创意策划、人工拍板，最终生成主视觉海报落入画布并发送完成提醒。",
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
            prompt: "基于以下新品需求与参考素材，输出 3 套差异化的主视觉创意方向（包含构图景别、光线色调与核心氛围词）：\n\n{{input}}",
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
            questionPrompt: "请根据上述创意方向，生成 2 个精炼的单选拍板问题（1. 主视觉方向选哪套；2. 光线氛围倾向），每题提供 2-3 个简短选项。",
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
          kind: "media",
          title: "画布产物 · 生图",
          subtitle: "主视觉生成",
          position: { x: 1476, y: 80 },
          config: {
            surface: "image",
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
            channel: "workspace",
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
            prompt: "围绕主题撰写一份结构紧凑的 30 秒短视频分镜脚本（含前 3 秒黄金钩子、景别画面、口播文案与字幕节奏）：\n\n{{input}}",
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
            channel: "workspace",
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
