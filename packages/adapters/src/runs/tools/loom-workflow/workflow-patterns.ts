export interface WorkflowCompositionPattern {
  readonly id: string;
  readonly name: string;
  readonly whenToApply: string;
  readonly nodeSequence: string;
  readonly contractRule: string;
  readonly failureBoundary: string;
}

/**
 * Five orthogonal workflow engineering primitives distilled from production agentic
 * workflow systems (Anthropic Building Effective Agents, AFlow, n8n Builder, MetaGPT,
 * and modular subgraph canvases). Used to compose novel cross-domain workflows or
 * adapt domain SOPs cleanly without bloat.
 */
export const WORKFLOW_COMPOSITION_PATTERNS: readonly WorkflowCompositionPattern[] = [
  {
    id: "pat-staged-chain",
    name: "多段专业拆解（Staged Chain）",
    whenToApply:
      "任务同时包含「洞察/策略」「结构/分镜」「最终撰稿/生成」多个认知阶段时，拆成 2~3 个职责单一的 AI 步骤，禁止一个节点大锅炖。",
    nodeSequence: "trigger (+ asset) → llm(策略/结构契约) → llm(专项执行) → artifact",
    contractRule:
      "上游节点必须用明确的一级编号标题或固定槽位标记输出，下游显式引用 {{<nodeId>.output}}。",
    failureBoundary: "每步聚焦单一目标，避免单步思考过长截断或风格漂移。",
  },
  {
    id: "pat-signal-routing",
    name: "分流与降噪路由（Routing & Noise Gate）",
    whenToApply:
      "入口输入存在多种类型需要差异化处理，或定时监控/巡检存在「无重要变化则静默跳过」需求时。",
    nodeSequence: "upstream → condition(明确判据 + ≥2 routes) → [主业务分支 | 静默记录/兜底分支]",
    contractRule:
      "每条声明的 route id 必须有对应 branch 出边；上游输出应包含清晰事实信号供条件节点判定。",
    failureBoundary: "绝不留悬空分支，非主路径必须有静默记录或友好兜底出口。",
  },
  {
    id: "pat-parallel-fanout",
    name: "并行分工与汇合（Parallel Fan-Out & Synthesis）",
    whenToApply:
      "存在相互独立的子任务（如双源采集：浏览器抓页 + 助手查公开口碑；或多画幅/多形态并行产出：正文 + 封面 + 系列配图）时并行执行，再汇合到下游总装节点。",
    nodeSequence: "upstream → [branch A || branch B || branch C] → synthesis(llm / webpage)",
    contractRule:
      "汇合节点通过 {{nodeA.output}} / {{nodeB.output}} 与 {{input}} 清晰区分各路来料；上游生成的真实图片会自动注入下游网页/PPT/文档。",
    failureBoundary: "某一路辅助采集缺失时，汇合节点按已有事实继续并显式标注信息盲区，不编造事实。",
  },
  {
    id: "pat-eval-optimize",
    name: "生成-评审打回闭环（Evaluator-Optimizer）",
    whenToApply:
      "对高标准文案、汇报逻辑、调研证据充分度或分镜连贯性要求严格，且初稿容易空泛或漏项，值得在昂贵出图/出片前做自动质检时。",
    nodeSequence:
      "llm(撰稿/按意见修订) → condition(硬指标评审, maxLoops=2) → pass 走产出 / revise 回路打回 llm",
    contractRule:
      "被评审的 llm 提示词必须显式声明「若上游包含审校打回意见则逐条修正并输出完整新版」；condition 必须给出可判定真假的 3 条硬指标。",
    failureBoundary: "必须设 maxLoops (1~3) 防止死循环，达上限后自动收敛交付。",
  },
  {
    id: "pat-hitl-and-subworkflow",
    name: "高杠杆人工拍板与子流模块化（HITL Gate & Subworkflow）",
    whenToApply:
      "在进入高成本多模态批量生产（多图/视频/全套品牌页）前需用户定方向时插入 approval；当单个流程超过 8~9 个执行节点或包含可复用工序时，将独立工序拆为 subworkflow。",
    nodeSequence:
      "strategy(双方向/大纲) → approval(mode='ai', 2题单选) → production | master → subworkflow",
    contractRule:
      "定时/Webhook 无人值守流严禁插 approval；subworkflow 必须传递清晰的 inputTemplate 且禁止自递归。",
    failureBoundary: "approval 永远允许用户补充自定义备注（allowOther=true）或打回重生成上游。",
  },
];

export const WORKFLOW_COMPOSITION_DECISION_MATRIX = [
  "1. 是否需要外部真实事实？→ 是：叠加「浏览器提取」和/或「助手联网检索」并行采集原语（pat-parallel-fanout）。",
  "2. 是否高成本出图/出片/全案交付且允许人工交互？→ 是：在策略定调后叠加「高杠杆人工拍板」（pat-hitl-and-subworkflow）；若是定时/Webhook 无人值守则禁用审批。",
  "3. 产出是否有明确客观硬标准（逻辑完备、证据充分、去空泛、分镜连贯）？→ 是：在最终交付前叠加「生成-评审打回闭环」（pat-eval-optimize，maxLoops=2）。",
  "4. 是否定时巡检/监控类场景？→ 是：必加「信号降噪路由」（pat-signal-routing：有变化才生成与推送，无变化静默记录）。",
  "5. 节点是否超过 8~9 个或含可复用工序？→ 是：优先封装高频独立子工序为 subworkflow，保持主流程一眼清晰。",
] as const;
