import type { WorkflowBlueprint } from "./workflow-blueprint-types.js";

export const EDITORIAL_SOP_BLUEPRINTS: readonly WorkflowBlueprint[] = [
  // 1. 深度内容与多平台图文全案流水线
  {
    id: "sop-content-multichannel",
    name: "深度内容与多平台图文全案流水线",
    category: "content",
    tags: [
      "公众号",
      "小红书",
      "长文",
      "图文",
      "配图",
      "排版",
      "组图",
      "专栏",
      "wechat",
      "xiaohongshu",
      "article",
      "content",
    ],
    whenToUse:
      "通用图文与长文内容生产母版（适配公众号深度长文、小红书 3:4 干货组图、知乎/海外专栏）：串联受众选题 → 拍板 → 正文与视觉分镜并行 → 文案硬标准质检打回 → 封面+多图并行 → 一键复制发布预览页。",
    patternsUsed: [
      "pat-staged-chain",
      "pat-hitl-and-subworkflow",
      "pat-parallel-fanout",
      "pat-eval-optimize",
    ],
    dataContractSummary:
      "选题策划输出 3 套角度 → 拍板锁定主线 → 正文（带 `[配图 01..N]` 占位）与视觉分镜并行 → 正文过硬标准质检（不达标打回≤2轮）→ 封面+系列配图并行生成 → 汇入可一键复制的发布预览页。",
    nodeContracts: [
      {
        nodeId: "n-strategy",
        produces: "3 套差异化选题切入角、主备标题矩阵与目标读者痛点",
        consumes: "n-trigger.output + n-style.output",
      },
      {
        nodeId: "n-writer",
        produces: "带 `[配图 01..N]` 占位标记的完整成稿（支持按质检意见修订）",
        consumes: "n-strategy.output + n-approval.output (+ 打回意见)",
      },
      {
        nodeId: "n-visual-plan",
        produces: "【封面主图】+【系列配图 01..N】逐张画面描述与统一视觉规范",
        consumes: "n-strategy.output + n-approval.output + n-style.output",
      },
      {
        nodeId: "n-preview",
        produces: "嵌入全部真实生成图片且带「一键复制」按钮的发布预览页",
        consumes: "n-writer.output + n-cover + n-series",
      },
    ],
    adaptationGuide: {
      coreNodeIds: [
        "n-trigger",
        "n-strategy",
        "n-writer",
        "n-visual-plan",
        "n-series",
        "n-preview",
      ],
      optionalNodeRules: [
        "用户要求「全自动不打断」时：摘除 n-approval，将 n-strategy 直接连向 n-writer 与 n-visual-plan。",
        "做纯小红书 3:4 组图时：可合并 n-cover 与 n-series 为单张 3:4 自动多图卡（maxCount=5），并在 n-preview 切换为仿小红书双栏预览布局。",
        "用户无需排版预览页时：将 n-preview 替换为 artifact(document) 交付最终稿。",
      ],
      parameterSlots: [
        "目标平台画幅：公众号用 16:9，小红书用 3:4，社媒方形用 1:1。",
        "配图数量上限：n-series.config.maxCount 按文章长度在 3~6 之间调整。",
        "视觉规范：将 n-style.config.text 替换为用户的品牌调性或绑定真实 Personal Library assetIds。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "输入创作选题与目标平台",
        subtitle: "主题 / 平台 / 受众",
        position: { x: 60, y: 120 },
        config: {
          triggerType: "manual",
          defaultInput:
            "目标平台：公众号长文｜主题：AI 时代普通人如何搭一套真正能用起来的个人知识库",
        },
      },
      {
        id: "n-style",
        kind: "asset",
        title: "品牌调性与视觉规范",
        subtitle: "文风与画风锚点",
        position: { x: 60, y: 440 },
        config: {
          text: "【内容与视觉锚点】\n1. 文风：讲人话、有反差洞察、有具体案例，拒绝空洞套话与 AI 腔。\n2. 视觉：高留白极简编辑风，色调统一克制，画面干净无多余文字水印。",
        },
      },
      {
        id: "n-strategy",
        kind: "llm",
        title: "受众洞察与选题策划",
        subtitle: "3 套切入角度",
        position: { x: 480, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是资深内容主编，擅长从真实读者痛点切入，输出高打开率与高收藏率的差异化选题策划。",
          prompt:
            "结合以下选题与品牌规范，输出结构化策划：\n\n【输入】\n{{n-trigger.output}}\n\n【品牌规范】\n{{n-style.output}}\n\n请严格输出：\n### 1. 目标读者与核心痛点（3 句内）\n### 2. 3 套差异化切入方向（方向 A 反常识痛点 / 方向 B 实战方法论 / 方向 C 案例拆解），每套给出主标题（22字内）与核心论点\n### 3. 建议文章骨架（开篇钩子 + 3~4 递进小节 + 结尾互动）",
        },
      },
      {
        id: "n-approval",
        kind: "approval",
        title: "拍板选题方向与口吻",
        subtitle: "高杠杆人工决策",
        position: { x: 900, y: 280 },
        config: {
          mode: "ai",
          maxQuestions: 2,
          allowedTypes: ["single"],
          allowOther: true,
          questionPrompt:
            "基于上游 3 套选题方向生成 2 个简洁单选决策：1）选定方向 A / B / C；2）内容表达倾向（犀利观点 / 干货手册 / 故事案例）。",
        },
      },
      {
        id: "n-writer",
        kind: "llm",
        title: "深度正文撰写与精修",
        subtitle: "支持打回修订",
        position: { x: 1320, y: 100 },
        config: {
          executionMode: "model",
          system:
            "你是资深专栏主笔。若输入中包含审校打回意见，请逐条修正并输出完整的新版成稿，不要解释修改过程。",
          prompt:
            "严格依据选定方向撰写可直接发布的完整正文（若含审校打回意见则针对性重写）：\n\n【策划与拍板】\n{{n-strategy.output}}\n\n{{n-approval.output}}\n\n【最新上下文/修订意见】\n{{input}}\n\n强制输出契约：\n1. 顶部给出最终主标题；\n2. 段落短小有呼吸感，每节包含具体案例或对比，严禁空泛说教；\n3. 在对应小节插入 `[配图 01]` / `[配图 02]` / `[配图 03]` 槽位标记；\n4. 结尾附 1 个自然引导评论互动的提问。",
        },
      },
      {
        id: "n-visual-plan",
        kind: "llm",
        title: "视觉分镜与配图槽位拆解",
        subtitle: "封面 + 系列画面契约",
        position: { x: 1320, y: 460 },
        config: {
          executionMode: "model",
          system: "你是资深视觉编辑与信息图策划，擅长把文字逻辑转译为风格高度统一的视觉分镜描述。",
          prompt:
            "依据选定方向与视觉规范，输出清晰的配图分镜清单：\n\n【策划与拍板】\n{{n-strategy.output}}\n\n{{n-approval.output}}\n\n【视觉规范】\n{{n-style.output}}\n\n严格按以下两节输出：\n### 【封面主图】\n写明构图焦点、光影情绪、色彩主次与留白区域（无文字水印）。\n### 【系列配图清单】（3~4 张）\n按 `配图 01`、`配图 02`、`配图 03` 编号，逐张写清对应正文观点、视觉隐喻、构图元素与统一色调。",
        },
      },
      {
        id: "n-qa",
        kind: "condition",
        title: "正文质量硬指标自检",
        subtitle: "不达标打回重写≤2轮",
        position: { x: 1740, y: 100 },
        config: {
          rule: "检查正文是否同时满足 3 条硬标准：1）开篇前 3 句有明确钩子无废话；2）至少包含 2 个具体案例/细节对比且无明显 AI 套话；3）完整保留了 `[配图 01]` 等配图槽位。全部达标走 pass，否则走 revise 并写明具体缺陷。",
          maxLoops: 2,
          routes: [
            { id: "pass", label: "通过排版", condition: "满足全部 3 条质量硬标准" },
            { id: "revise", label: "打回精修", condition: "存在空泛套话、缺例证或漏配图槽位" },
          ],
        },
      },
      {
        id: "n-cover",
        kind: "artifact",
        title: "生成主视觉封面图",
        subtitle: "单张高质感封面",
        position: { x: 1740, y: 380 },
        config: {
          kind: "image",
          title: "文章封面主图",
          aspect: "16:9",
          resolution: "2K",
          countMode: "single",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "提取并执行以下视觉分镜中的【封面主图】描述，生成风格统一、构图高级的封面图（无文字水印）：\n\n{{n-visual-plan.output}}",
        },
      },
      {
        id: "n-series",
        kind: "artifact",
        title: "生成系列内文配图",
        subtitle: "自动按分镜出多张",
        position: { x: 1740, y: 660 },
        config: {
          kind: "image",
          title: "正文系列配图",
          aspect: "16:9",
          resolution: "2K",
          countMode: "auto",
          maxCount: 4,
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格按以下【系列配图清单】逐张生成画风高度统一的系列配图（每张对应一个编号槽位，无文字水印）：\n\n{{n-visual-plan.output}}",
        },
      },
      {
        id: "n-preview",
        kind: "artifact",
        title: "生成一键复制发布预览页",
        subtitle: "正文与真图总装",
        position: { x: 2180, y: 340 },
        config: {
          kind: "webpage",
          title: "图文发布排版预览页",
          detailLevel: "detailed",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "制作高审美、移动端阅读友好、顶部带「一键复制标题」「一键复制富文本正文」按钮的发布预览页：\n\n【质检通过的正文】\n{{n-writer.output}}\n\n【生成的封面与配图资源】\n{{input}}\n\n要求：文首置入封面图，按 `[配图 01/02/03]` 位置精准嵌入真实配图，使用内联样式确保粘贴进目标平台编辑器不丢排版。",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-strategy" },
      { id: "e-2", source: "n-style", target: "n-strategy" },
      { id: "e-3", source: "n-strategy", target: "n-approval" },
      { id: "e-4", source: "n-approval", target: "n-writer" },
      { id: "e-5", source: "n-approval", target: "n-visual-plan" },
      { id: "e-6", source: "n-writer", target: "n-qa" },
      { id: "e-7", source: "n-qa", target: "n-writer", branch: "revise", label: "打回精修" },
      { id: "e-8", source: "n-qa", target: "n-preview", branch: "pass", label: "通过排版" },
      { id: "e-9", source: "n-visual-plan", target: "n-cover" },
      { id: "e-10", source: "n-visual-plan", target: "n-series" },
      { id: "e-11", source: "n-cover", target: "n-preview" },
      { id: "e-12", source: "n-series", target: "n-preview" },
    ],
  },

  // 2. 品牌与产品落地页全案提案流水线
  {
    id: "sop-brand-landing-suite",
    name: "品牌与产品落地页全案提案流水线",
    category: "brand",
    tags: [
      "品牌",
      "落地页",
      "官网",
      "提案",
      "产品页",
      "主视觉",
      "brand",
      "landing",
      "website",
      "proposal",
    ],
    whenToUse:
      "新品官网、品牌重塑或 SaaS 落地页提案母版：融合画布上下文与品牌素材 → 拆解页面信息架构 IA → 双方向美学提案 → 主理人拍板 → 并行交付交互落地页、主视觉与场景图组、策略提案书与架构白板。",
    patternsUsed: ["pat-staged-chain", "pat-hitl-and-subworkflow", "pat-parallel-fanout"],
    dataContractSummary:
      "需求+品牌规范 → IA 卖点与转化路径 → 方向 A/B 美学企划 → 拍板定调 → 4 件套并行交付（落地页 / 主视觉图组 / 提案书 / 架构白板）。",
    nodeContracts: [
      {
        nodeId: "n-ia",
        produces: "目标客群、核心价值主张、5~7 个页面板块结构与转化漏斗",
        consumes: "n-trigger.output + n-brand.output",
      },
      {
        nodeId: "n-art-dir",
        produces: "方向 A / 方向 B 两套完整美学系统（色调、字体气质、光影与摄影方向）",
        consumes: "n-ia.output + n-brand.output",
      },
      {
        nodeId: "n-webpage",
        produces: "高定响应式交互落地页",
        consumes: "n-ia.output + n-art-dir.output + n-approval.output",
      },
    ],
    adaptationGuide: {
      coreNodeIds: ["n-trigger", "n-ia", "n-art-dir", "n-approval", "n-webpage"],
      optionalNodeRules: [
        "用户提供了参考/竞品网址时：在 n-trigger 与 n-ia 之间并行插入一个 browser(action='extract') 节点采集对标结构。",
        "用户只需要落地页不需要提案书/白板时：裁减 n-doc 与 n-whiteboard。",
        "全自动快速出稿时：摘除 n-approval，在 n-art-dir 直接输出唯一最优方向。",
      ],
      parameterSlots: [
        "画布上下文：n-trigger.config.includeCanvasContext 默认 true，自动继承项目画布资产与 DESIGN.md。",
        "配图数量：n-kv-set.config.maxCount 可按页面板块数设 2~4 张。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "输入产品定位与提案目标",
        subtitle: "自动附带画布上下文",
        position: { x: 60, y: 140 },
        config: {
          triggerType: "manual",
          includeCanvasContext: true,
          defaultInput:
            "为一款主打「极简工业美学」的智能桌面产品策划新品发布官网落地页与品牌主视觉提案",
        },
      },
      {
        id: "n-brand",
        kind: "asset",
        title: "品牌资产与风格约束",
        subtitle: "调性 / 禁忌 / 受众",
        position: { x: 60, y: 440 },
        config: {
          text: "【品牌约束】\n克制、高级、重真实材质与留白秩序，拒绝廉价霓虹渐变与堆砌营销弹窗。",
        },
      },
      {
        id: "n-ia",
        kind: "llm",
        title: "卖点提炼与页面信息架构",
        subtitle: "转化叙事与板块 IA",
        position: { x: 480, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是资深产品策略与官网信息架构师，擅长把复杂卖点组织成高转化、节奏清晰的页面叙事。",
          prompt:
            "基于以下产品目标与品牌约束，输出完整的页面信息架构（IA）：\n\n【目标】\n{{n-trigger.output}}\n\n【品牌约束】\n{{n-brand.output}}\n\n请按 3 部分输出：\n### 1. 一句话定位与核心受众画像\n### 2. 6 个页面核心板块规划（Hero 首屏 / 核心痛点对比 / 3 大特性拆解 / 真实使用场景 / 信任背书 / 底部转化 CTA），每块给出具体标题、文案要点与交互形式\n### 3. 需要配套的视觉摄影清单（主视觉 KV + 2 个场景图）",
        },
      },
      {
        id: "n-art-dir",
        kind: "llm",
        title: "策划双方向视觉美学方案",
        subtitle: "方向 A / B 差异对比",
        position: { x: 900, y: 280 },
        config: {
          executionMode: "model",
          system: "你是顶级品牌创意总监，擅长输出有鲜明气质区隔的视觉美学方向提案。",
          prompt:
            "基于以下页面信息架构，提出 2 套差异鲜明的视觉美学方向（方向 A 与方向 B）：\n\n{{n-ia.output}}\n\n每套必须明确：\n1. 美学关键词与参考气质；\n2. 主底色、强调色、表面材质与光影逻辑；\n3. 字体排版节奏与摄影氛围。",
        },
      },
      {
        id: "n-approval",
        kind: "approval",
        title: "主理人拍板视觉方向",
        subtitle: "定调后再批量产出",
        position: { x: 1320, y: 280 },
        config: {
          mode: "ai",
          maxQuestions: 2,
          allowedTypes: ["single"],
          allowOther: true,
          questionPrompt:
            "从上游两套视觉美学方案中提炼 2 个简洁单选：1）选定方向 A 还是方向 B；2）整体页面气质偏极简画册风还是科技交互风。",
        },
      },
      {
        id: "n-webpage",
        kind: "artifact",
        title: "生成高定交互落地页",
        subtitle: "响应式网页产物",
        position: { x: 1760, y: 40 },
        config: {
          kind: "webpage",
          title: "新品品牌落地页",
          detailLevel: "detailed",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格执行以下页面信息架构与主理人拍板的视觉方向，构建高审美、响应式、微交互克制的品牌官网落地页：\n\n【页面 IA】\n{{n-ia.output}}\n\n【视觉方向】\n{{n-art-dir.output}}\n\n【拍板决策】\n{{n-approval.output}}",
        },
      },
      {
        id: "n-kv-set",
        kind: "artifact",
        title: "生成主视觉与场景图组",
        subtitle: "自动出 3 张品牌视觉",
        position: { x: 1760, y: 300 },
        config: {
          kind: "image",
          title: "品牌主视觉与场景图",
          aspect: "16:9",
          resolution: "2K",
          countMode: "auto",
          maxCount: 3,
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格按拍板选定的视觉方向与光影逻辑，执行页面 IA 中的视觉摄影清单（主视觉 KV + 场景图，无多余文字水印）：\n\n{{n-ia.output}}\n\n{{n-art-dir.output}}\n\n{{n-approval.output}}",
        },
      },
      {
        id: "n-doc",
        kind: "artifact",
        title: "输出品牌视觉提案书",
        subtitle: "完整评审文档",
        position: { x: 1760, y: 560 },
        config: {
          kind: "document",
          title: "品牌视觉与落地页提案书",
          detailLevel: "standard",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "整理一份可直接用于管理层/客户评审的《品牌视觉与落地页提案书》，聚焦拍板选定方向，列清定位、美学系统、页面板块与核心文案：\n\n{{n-ia.output}}\n\n{{n-art-dir.output}}\n\n{{n-approval.output}}",
        },
      },
      {
        id: "n-whiteboard",
        kind: "artifact",
        title: "生成页面架构逻辑白板",
        subtitle: "可视化 IA 白板",
        position: { x: 1760, y: 820 },
        config: {
          kind: "whiteboard",
          title: "官网信息架构与转化白板",
          detailLevel: "standard",
          deliverToCanvas: true,
          prompt:
            "将以下页面信息架构、受众路径与核心卖点关系整理为清晰的架构白板图：\n\n{{n-ia.output}}",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-ia" },
      { id: "e-2", source: "n-brand", target: "n-ia" },
      { id: "e-3", source: "n-ia", target: "n-art-dir" },
      { id: "e-4", source: "n-art-dir", target: "n-approval" },
      { id: "e-5", source: "n-approval", target: "n-webpage" },
      { id: "e-6", source: "n-approval", target: "n-kv-set" },
      { id: "e-7", source: "n-approval", target: "n-doc" },
      { id: "e-8", source: "n-approval", target: "n-whiteboard" },
    ],
  },

  // 3. 商业汇报与演示文稿（Deck）流水线
  {
    id: "sop-executive-deck",
    name: "商业汇报与演示文稿（Deck）流水线",
    category: "deck",
    tags: [
      "PPT",
      "演示文稿",
      "汇报",
      "述职",
      "BP",
      "方案",
      "复盘",
      "slides",
      "deck",
      "presentation",
      "pitch",
    ],
    whenToUse:
      "通用高质量商业汇报母版（年终述职、融资 BP、季度复盘、咨询方案）：原料汇总 → 提炼金字塔叙事主线 → 拆解逐页断言标题与版式 → 逻辑完备性质检打回 → 人工拍板风格重心 → 并行交付 16:9 多页 PPT 与逐页演讲口播稿。",
    patternsUsed: [
      "pat-staged-chain",
      "pat-eval-optimize",
      "pat-hitl-and-subworkflow",
      "pat-parallel-fanout",
    ],
    dataContractSummary:
      "汇报背景+原始材料 → 核心论点叙事线 → 逐页大纲（Slide 1..N 断言标题+要点+版式）→ 逻辑自检打回≤2轮 → 人工拍板 → 并行输出 16:9 PPT + 逐页演讲口播稿与 Q&A。",
    nodeContracts: [
      {
        nodeId: "n-thesis",
        produces: "听众最关心的 3 个决策问题 + 全篇核心主张（SCQA 叙事线）",
        consumes: "n-trigger.output + n-data.output",
      },
      {
        nodeId: "n-outline",
        produces: "逐页大纲（每页含 Slide 编号、断言式结论标题、≤3 条论据、建议图表版式）",
        consumes: "n-thesis.output (+ 质检打回意见)",
      },
      {
        nodeId: "n-slides",
        produces: "16:9 多页高定 HTML 演示文稿",
        consumes: "n-outline.output + n-approval.output",
      },
      {
        nodeId: "n-speaker-notes",
        produces: "逐页演讲口播稿 + 5 个高频犀利 Q&A 应对建议",
        consumes: "n-outline.output + n-approval.output",
      },
    ],
    adaptationGuide: {
      coreNodeIds: ["n-trigger", "n-thesis", "n-outline", "n-qa", "n-slides"],
      optionalNodeRules: [
        "用户不需要演讲口播稿时：裁减 n-speaker-notes。",
        "用户要求直接出片不中途确认时：摘除 n-approval，将 n-qa 的 pass 出口直接连向 n-slides 与 n-speaker-notes。",
      ],
      parameterSlots: [
        "页数控制：若用户指定具体页数（如 12 页），把 n-slides.config.slideCount 设为具体数字并在 n-outline 提示词中锁定页数。",
        "参考素材：有现成财报/文档时绑定 n-data.config.assetIds。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "输入汇报主题与听众",
        subtitle: "目标 / 听众 / 时长",
        position: { x: 60, y: 140 },
        config: {
          triggerType: "manual",
          defaultInput: "年度产品增长复盘与明年 AI 工作流核心路线图（面向管理层，10 分钟汇报）",
        },
      },
      {
        id: "n-data",
        kind: "asset",
        title: "原始数据与背景材料",
        subtitle: "可挂载资料库文档",
        position: { x: 60, y: 440 },
        config: {
          text: "【补充约束】结论先行，每页只讲一个核心判断；禁止大段文字堆砌，用量化指标、对比结构与清晰路线图说话。",
        },
      },
      {
        id: "n-thesis",
        kind: "llm",
        title: "提炼核心论点与叙事线",
        subtitle: "金字塔 SCQA 骨架",
        position: { x: 480, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是麦肯锡背景的商业战略顾问，擅长帮汇报者理清听众真正关心的核心问题与严密论证主线。",
          prompt:
            "基于以下汇报任务与原始材料，提炼整场演示的战略叙事骨架：\n\n【汇报任务】\n{{n-trigger.output}}\n\n【材料与约束】\n{{n-data.output}}\n\n输出：\n1. 听众最关心的 3 个核心问题；\n2. 一句话总主张（汇报结束希望听众记住的唯一结论）；\n3. 4~5 个递进章节的逻辑串联（现状/痛点 → 关键动作/成果 → 根因与教训 → 下一阶段打法与资源诉求）。",
        },
      },
      {
        id: "n-outline",
        kind: "llm",
        title: "拆解逐页大纲与版式规划",
        subtitle: "支持按质检意见补强",
        position: { x: 900, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是演示文稿结构设计师。若输入包含审校打回意见，请逐条修补逻辑漏洞并输出完整的修订后逐页大纲。",
          prompt:
            "基于以下叙事骨架输出完整的逐页 PPT 大纲（建议 8~12 页）：\n\n【叙事骨架】\n{{n-thesis.output}}\n\n【最新上下文/修订意见】\n{{input}}\n\n每页严格按格式输出：\n- `Slide N`｜页面角色（封面/结论/痛点/方案/数据/路线图/行动）\n- 断言式主标题（一句话讲明本页结论，禁写「项目背景」类空标题）\n- 3 条以内的精炼论据或指标\n- 建议视觉版式（如三栏指标卡、左右对比、阶段时间轴、架构图）",
        },
      },
      {
        id: "n-qa",
        kind: "condition",
        title: "逻辑与信息完备性自检",
        subtitle: "空泛或跳步打回≤2轮",
        position: { x: 1320, y: 280 },
        config: {
          rule: "检查逐页大纲是否同时满足：1）每一页主标题都是明确结论而非泛泛名词；2）页间逻辑递进无断层，论据具体不空洞；3）页数适中且每页标明了视觉版式。全部达标走 pass，否则走 revise 并指明哪几页需补强。",
          maxLoops: 2,
          routes: [
            { id: "pass", label: "通过大纲", condition: "逻辑严密、结论先行且版式规划清晰" },
            { id: "revise", label: "打回补强", condition: "存在空标题、论据空泛或逻辑跳跃" },
          ],
        },
      },
      {
        id: "n-approval",
        kind: "approval",
        title: "拍板叙事重点与视觉基调",
        subtitle: "人工审核大纲",
        position: { x: 1740, y: 280 },
        config: {
          mode: "ai",
          maxQuestions: 2,
          allowedTypes: ["single"],
          allowOther: true,
          questionPrompt:
            "针对当前已通过逻辑校验的逐页大纲提出 2 个简洁单选：1）汇报重心倾斜（偏结果与战略 vs 偏执行细节）；2）视觉风格偏好（浅色极简咨询风 / 深色科技发布风 / 暖白编辑风）。",
        },
      },
      {
        id: "n-slides",
        kind: "artifact",
        title: "生成 16:9 多页演示文稿",
        subtitle: "高定可演示 PPT",
        position: { x: 2180, y: 140 },
        config: {
          kind: "slides",
          title: "商业汇报演示文稿",
          slideCount: "auto",
          detailLevel: "standard",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格按以下逐页大纲与确认偏好，生成一套高设计水准、版式富于变化、视觉呼吸感极佳的 16:9 多页演示文稿：\n\n【逐页大纲】\n{{n-outline.output}}\n\n【确认偏好】\n{{n-approval.output}}",
        },
      },
      {
        id: "n-speaker-notes",
        kind: "artifact",
        title: "生成逐页口播稿与 Q&A",
        subtitle: "配套演讲备忘文档",
        position: { x: 2180, y: 440 },
        config: {
          kind: "document",
          title: "逐页演讲口播稿与 Q&A 预案",
          detailLevel: "standard",
          deliverToCanvas: true,
          prompt:
            "对照以下逐页大纲与听众特征，撰写可直接上台讲的逐页口播提示（每页 30~60 秒自然口语）+ 文末附 5 个听众最可能追问的犀利问题与高情商回答思路：\n\n{{n-outline.output}}\n\n{{n-approval.output}}",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-thesis" },
      { id: "e-2", source: "n-data", target: "n-thesis" },
      { id: "e-3", source: "n-thesis", target: "n-outline" },
      { id: "e-4", source: "n-outline", target: "n-qa" },
      { id: "e-5", source: "n-qa", target: "n-outline", branch: "revise", label: "打回补强" },
      { id: "e-6", source: "n-qa", target: "n-approval", branch: "pass", label: "通过大纲" },
      { id: "e-7", source: "n-approval", target: "n-slides" },
      { id: "e-8", source: "n-approval", target: "n-speaker-notes" },
    ],
  },

  // 4. 竞品与市场深度调研决策流水线
  {
    id: "sop-competitor-research",
    name: "竞品与市场深度调研决策流水线",
    category: "research",
    tags: [
      "竞品",
      "调研",
      "市场",
      "网页",
      "采集",
      "拆解",
      "白板",
      "competitor",
      "research",
      "browser",
      "teardown",
    ],
    whenToUse:
      "竞品官网拆解、行业研究或产品对标母版：浏览器抓一手页面 + 助手检索公开口碑双源并行 → 交叉核验拆解 → 证据充分度质检打回 → 并行交付对比架构白板、战略调研报告与管理层一页速览页。",
    patternsUsed: ["pat-parallel-fanout", "pat-staged-chain", "pat-eval-optimize"],
    dataContractSummary:
      "调研目标/URL → [浏览器一手提取 || 助手公开口碑检索] → 交叉核验优劣与差异化机会 → 证据充分度自检≤2轮 → 三形态并行交付（白板图 / 战略报告 / 一页速览页）。",
    nodeContracts: [
      {
        nodeId: "n-browser",
        produces: "6 维一手页面事实（定位、客群、卖点、定价/CTA、视觉风格、信息盲区）",
        consumes: "n-trigger.output",
      },
      {
        nodeId: "n-web-intel",
        produces: "公开评价、行业定位与近期动态补充（带来源依据）",
        consumes: "n-trigger.output",
      },
      {
        nodeId: "n-synthesis",
        produces: "带证据边界标注的优劣势拆解 + 3 条可执行差异化打法",
        consumes: "n-browser.output + n-web-intel.output (+ 审校打回意见)",
      },
    ],
    adaptationGuide: {
      coreNodeIds: ["n-trigger", "n-browser", "n-synthesis", "n-whiteboard", "n-report"],
      optionalNodeRules: [
        "用户只给了产品名没给网址时：裁减 n-browser，保留 n-web-intel 作为主采集节点。",
        "用户只要轻量快速拆解时：裁减 n-web-intel、n-qa 与 n-onepager，保留 5 节点轻快版。",
      ],
      parameterSlots: [
        "提取维度：n-browser.config.instruction 可按行业切换（SaaS 偏定价与集成、消费品牌偏视觉与卖点、内容产品偏留存与社区）。",
        "输入格式：支持直接传竞品官网 URL（触发器写入 defaultInput）或品牌名+URL 组合，自动同步到两路采集。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "输入竞品链接与调研目标",
        subtitle: "URL / 关注维度",
        position: { x: 60, y: 280 },
        config: {
          triggerType: "manual",
          defaultInput: "https://example.com",
        },
      },
      {
        id: "n-browser",
        kind: "browser",
        title: "一手页面实时抓取提炼",
        subtitle: "浏览器 6 维定向提取",
        position: { x: 480, y: 120 },
        config: {
          action: "extract",
          url: "{{n-trigger.output}}",
          instruction:
            "严格基于页面真实文本按 6 个维度提取（缺项明确写未披露，严禁臆测）：1）核心定位与 Hero 主张；2）目标客群与场景；3）核心功能与卖点；4）定价与 CTA 转化路径；5）信任背书与视觉叙事；6）页面信息盲区。",
        },
      },
      {
        id: "n-web-intel",
        kind: "llm",
        title: "公开情报与用户口碑检索",
        subtitle: "助手联网补充",
        position: { x: 480, y: 440 },
        config: {
          executionMode: "agent",
          system: "你是严谨的市场情报研究员，只记录可核实的公开事实与真实用户反馈，严禁编造数据。",
          prompt:
            "围绕以下竞品对象检索公开信息，补充其市场定位、真实用户高频好评与吐槽痛点、以及近期主要动作（若该链接仅为示例域名无外部公开情报，请如实说明）：\n\n{{n-trigger.output}}",
        },
      },
      {
        id: "n-synthesis",
        kind: "llm",
        title: "交叉核验与差异化推演",
        subtitle: "支持打回补强论证",
        position: { x: 920, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是资深产品战略分析师，坚持「事实归事实、推演归推演」。若包含审校打回意见，请针对性补强证据链并输出完整新版。",
          prompt:
            "交叉比对以下两路采集信息，输出可直接支撑团队决策的深度竞品拆解：\n\n【一手页面提取】\n{{n-browser.output}}\n\n【公开情报补充】\n{{n-web-intel.output}}\n\n【最新上下文/修订意见】\n{{input}}\n\n请按 4 部分输出：\n1. 核心定位与商业模式画布；\n2. 竞品核心优势与可借鉴设计；\n3. 明显短板、用户摩擦点与信息盲区；\n4. 我方可切入的 3 条具体差异化打法（每条给动作+预期效果+验证方式）。",
        },
      },
      {
        id: "n-qa",
        kind: "condition",
        title: "结论证据充分度自检",
        subtitle: "空泛臆测打回≤2轮",
        position: { x: 1360, y: 280 },
        config: {
          rule: "检查拆解结论是否同时满足：1）所有判断均有上游采集证据支撑，无明显凭空编造；2）明确标注了信息盲区；3）给出了 3 条可落地的具体差异化打法而非泛泛口号。全部达标走 pass，否则走 revise 指出问题。",
          maxLoops: 2,
          routes: [
            { id: "pass", label: "通过输出", condition: "证据严谨、盲区透明且策略可执行" },
            { id: "revise", label: "打回补强", condition: "存在臆测数据、笼统建议或结构缺失" },
          ],
        },
      },
      {
        id: "n-whiteboard",
        kind: "artifact",
        title: "生成竞品对比架构白板",
        subtitle: "可视化结构白板图",
        position: { x: 1800, y: 60 },
        config: {
          kind: "whiteboard",
          title: "竞品结构与差异化机会白板",
          detailLevel: "standard",
          deliverToCanvas: true,
          prompt:
            "将以下竞品拆解整理为清晰的层级架构白板图（涵盖定位、核心能力、摩擦短板与我方差异化切入点）：\n\n{{n-synthesis.output}}",
        },
      },
      {
        id: "n-report",
        kind: "artifact",
        title: "生成可执行战略调研报告",
        subtitle: "完整深度文档",
        position: { x: 1800, y: 300 },
        config: {
          kind: "document",
          title: "竞品与市场深度拆解报告",
          detailLevel: "detailed",
          deliverToCanvas: true,
          prompt:
            "整理成一份结构严谨、可直接用于评审会的《竞品与市场深度拆解报告》：\n\n{{n-synthesis.output}}",
        },
      },
      {
        id: "n-onepager",
        kind: "artifact",
        title: "生成管理层一页速览页",
        subtitle: "高可读性决策看板",
        position: { x: 1800, y: 540 },
        config: {
          kind: "webpage",
          title: "竞品拆解一页决策速览",
          detailLevel: "compact",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "将以下竞品核心结论浓缩为一页极简清爽的管理层决策速览页（含核心定位卡、优劣势双栏对比、3 条优先动作建议与信息盲区提示）：\n\n{{n-synthesis.output}}",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-browser" },
      { id: "e-2", source: "n-trigger", target: "n-web-intel" },
      { id: "e-3", source: "n-browser", target: "n-synthesis" },
      { id: "e-4", source: "n-web-intel", target: "n-synthesis" },
      { id: "e-5", source: "n-synthesis", target: "n-qa" },
      { id: "e-6", source: "n-qa", target: "n-synthesis", branch: "revise", label: "打回补强" },
      { id: "e-7", source: "n-qa", target: "n-whiteboard", branch: "pass", label: "通过输出" },
      { id: "e-8", source: "n-qa", target: "n-report", branch: "pass", label: "通过输出" },
      { id: "e-9", source: "n-qa", target: "n-onepager", branch: "pass", label: "通过输出" },
    ],
  },
];
