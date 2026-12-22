import type { WorkflowBlueprint } from "./workflow-blueprint-types.js";

export const PRODUCTION_SOP_BLUEPRINTS: readonly WorkflowBlueprint[] = [
  // 5. 影视短片全链路制片流水线
  {
    id: "sop-video-production",
    name: "影视短片全链路制片流水线",
    category: "video",
    tags: [
      "视频",
      "宣传片",
      "短片",
      "分镜",
      "广告",
      "TVC",
      "短视频",
      "video",
      "storyboard",
      "film",
    ],
    whenToUse:
      "商业宣传片、品牌短片或爆款短视频制片母版：创意故事脚本 → 导演拍板定调 → 逐镜视听分镜表 → 连贯性质检打回 → 高一致性分镜静帧 → 动态视频片段 + 完整配音字幕制片稿。",
    patternsUsed: [
      "pat-staged-chain",
      "pat-hitl-and-subworkflow",
      "pat-eval-optimize",
      "pat-parallel-fanout",
    ],
    dataContractSummary:
      "创意+参考素材 → 故事脚本 → 导演拍板 → `## 镜头 01..04` 视听分镜表 → 连贯性质检≤2轮 → 分镜静帧图 → 动态视频镜头 + 配音字幕脚本并行交付。",
    nodeContracts: [
      {
        nodeId: "n-story",
        produces: "核心创意概念、情绪弧线、完整口播/字幕文案与整体节奏",
        consumes: "n-trigger.output + n-ref.output",
      },
      {
        nodeId: "n-storyboard",
        produces: "`## 镜头 01..04` 标准视听分镜表（景别/运镜/主体/光线/转场/旁白/音效）",
        consumes: "n-story.output + n-approval.output (+ 质检意见)",
      },
      {
        nodeId: "n-frames",
        produces: "4 张光影色调高度一致的 16:9 分镜静帧图",
        consumes: "n-storyboard.output + n-ref.output",
      },
    ],
    adaptationGuide: {
      coreNodeIds: ["n-trigger", "n-story", "n-storyboard", "n-frames", "n-clips"],
      optionalNodeRules: [
        "用户只要分镜脚本和静帧图、暂不生成视频时：裁减 n-clips。",
        "做抖音/小红书竖屏短视频时：将 n-frames 与 n-clips 的 aspect 统一改为 9:16。",
      ],
      parameterSlots: [
        "镜头数与片长：根据总片长调整 n-frames / n-clips 的 maxCount（3~6）与 length（5/8/10s）。",
        "画面比例：横屏宣传片用 16:9，短视频平台（抖音/Reels/Shorts）改 n-frames 与 n-clips 的 aspect 为 9:16。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "输入视频创意需求与片长",
        subtitle: "卖点 / 情绪 / 时长",
        position: { x: 60, y: 140 },
        config: {
          triggerType: "manual",
          defaultInput: "20 秒极简工业风新品宣传短片：突出材质质感、轻量便携与晨间使用仪式感",
        },
      },
      {
        id: "n-ref",
        kind: "asset",
        title: "产品参考与影像基调",
        subtitle: "画风 / 色彩 / 材质锚点",
        position: { x: 60, y: 440 },
        config: {
          text: "【影像基调】自然晨光与克制电影感，色彩低饱和高级，镜头运动平稳流畅，画面严禁出现水印或杂乱字幕。",
        },
      },
      {
        id: "n-story",
        kind: "llm",
        title: "撰写创意概念与故事脚本",
        subtitle: "叙事弧线与核心口播",
        position: { x: 480, y: 280 },
        config: {
          executionMode: "model",
          system: "你是资深商业广告导演，擅长在 15~30 秒内用极简强烈的视听反差立住产品记忆点。",
          prompt:
            "围绕以下需求与影像基调，写出核心创意概念与完整脚本：\n\n【需求】\n{{n-trigger.output}}\n\n【基调】\n{{n-ref.output}}\n\n输出：\n1. 核心创意一句总结；\n2. 情绪节奏（开篇 3 秒钩子 → 中段产品高光 → 结尾品牌落版）；\n3. 完整口播/字幕文案与配乐情绪建议。",
        },
      },
      {
        id: "n-approval",
        kind: "approval",
        title: "导演拍板故事线与节奏",
        subtitle: "制片前方向确认",
        position: { x: 900, y: 280 },
        config: {
          mode: "ai",
          maxQuestions: 2,
          allowedTypes: ["single"],
          allowOther: true,
          questionPrompt:
            "基于创意脚本生成 2 个导演决策：1）整体节奏倾向（舒缓电影质感 / 利落快切）；2）镜头视角偏好（主观第一人称代入 / 客观美学静物）。",
        },
      },
      {
        id: "n-storyboard",
        kind: "llm",
        title: "拆解逐镜视听分镜表",
        subtitle: "支持打回优化连贯性",
        position: { x: 1320, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是影视分镜指导。若输入包含审校打回意见，请逐条修正镜头连贯性并输出完整新版分镜表。",
          prompt:
            "按以下脚本与导演确认，拆解 4 镜头（每镜约 5 秒）的可执行视听分镜表：\n\n【脚本与确认】\n{{n-story.output}}\n\n{{n-approval.output}}\n\n【最新上下文/修订意见】\n{{input}}\n\n严格按 `## 镜头 01` ~ `## 镜头 04` 输出，每镜必须写清：\n- 景别与运镜（如特写慢推/微距平移/环绕）\n- 画面主体、环境光线与色彩延续\n- 对应旁白/字幕与音效\n- 与下一镜头的转场衔接点",
        },
      },
      {
        id: "n-qa",
        kind: "condition",
        title: "分镜连贯性与可拍性质检",
        subtitle: "不连贯打回优化≤2轮",
        position: { x: 1740, y: 280 },
        config: {
          rule: "检查分镜表是否满足：1）严格按 `## 镜头 01..04` 结构清晰拆解；2）相邻镜头光线色调与动作转场连贯；3）每镜主体明确、适合 AI 静帧与图生视频生成（无无法表现的复杂多人动作）。达标走 pass，否则走 revise 写明需调整的镜号。",
          maxLoops: 2,
          routes: [
            { id: "pass", label: "通过制片", condition: "分镜连贯、画面描述具体可执行" },
            { id: "revise", label: "打回优化", condition: "镜头跳脱、描述抽象或缺少镜号结构" },
          ],
        },
      },
      {
        id: "n-frames",
        kind: "artifact",
        title: "生成高一致分镜静帧组图",
        subtitle: "自动按镜号出 4 张",
        position: { x: 2160, y: 140 },
        config: {
          kind: "image",
          title: "视频分镜静帧",
          aspect: "16:9",
          resolution: "2K",
          countMode: "auto",
          maxCount: 4,
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格按以下分镜表的 4 个镜号与影像基调，逐镜生成电影级 16:9 分镜静帧图（光影与材质高度连贯、无文字水印）：\n\n{{n-ref.output}}\n\n{{n-storyboard.output}}",
        },
      },
      {
        id: "n-clips",
        kind: "artifact",
        title: "生成动态视频镜头片段",
        subtitle: "按静帧出 5s 动态镜头",
        position: { x: 2600, y: 140 },
        config: {
          kind: "video",
          title: "动态视频分镜片段",
          aspect: "16:9",
          length: 5,
          countMode: "auto",
          maxCount: 4,
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "基于上游分镜静帧与对应镜头的运镜指令，生成运动克制自然、质感连贯的 5 秒动态视频镜头：\n\n{{n-storyboard.output}}\n\n{{n-frames.output}}",
        },
      },
      {
        id: "n-script-doc",
        kind: "artifact",
        title: "输出制片分镜与配音稿",
        subtitle: "剪辑与配音执行文档",
        position: { x: 2160, y: 460 },
        config: {
          kind: "document",
          title: "完整制片分镜与配音字幕表",
          detailLevel: "detailed",
          deliverToCanvas: true,
          prompt:
            "整理成可直接交给剪辑与配音使用的《完整制片分镜与时间码字幕表》：\n\n{{n-story.output}}\n\n{{n-storyboard.output}}",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-story" },
      { id: "e-2", source: "n-ref", target: "n-story" },
      { id: "e-3", source: "n-story", target: "n-approval" },
      { id: "e-4", source: "n-approval", target: "n-storyboard" },
      { id: "e-5", source: "n-storyboard", target: "n-qa" },
      { id: "e-6", source: "n-qa", target: "n-storyboard", branch: "revise", label: "打回优化" },
      { id: "e-7", source: "n-qa", target: "n-frames", branch: "pass", label: "通过制片" },
      { id: "e-8", source: "n-qa", target: "n-script-doc", branch: "pass", label: "通过制片" },
      { id: "e-9", source: "n-frames", target: "n-clips" },
    ],
  },

  // 6. 营销多规格视觉物料批量生产流水线
  {
    id: "sop-marketing-visual-batch",
    name: "营销多规格视觉物料批量生产流水线",
    category: "marketing",
    tags: [
      "电商",
      "海报",
      "物料",
      "banner",
      "主图",
      "营销",
      "投放",
      "多尺寸",
      "marketing",
      "ecommerce",
      "campaign",
    ],
    whenToUse:
      "电商大促、新品投放或多渠道营销物料批量生产母版：商品卖点与规范锚定 → 卖点矩阵与多规格构图规划 → 人工拍板主推方向 → 1:1 主图组 + 9:16 竖屏信息流 + 16:9 活动横幅三规格并行出图 → 汇总物料交付页。",
    patternsUsed: ["pat-staged-chain", "pat-hitl-and-subworkflow", "pat-parallel-fanout"],
    dataContractSummary:
      "卖点+商品规范 → 多规格构图与文案规划（1:1 / 9:16 / 16:9 分栏契约）→ 拍板风格 → 3 组不同画幅并行批产 → 汇总为活动物料总览与投放文案页。",
    nodeContracts: [
      {
        nodeId: "n-plan",
        produces:
          "分栏规划：【1:1 商品主图与卖点图(3张)】【9:16 竖屏信息流海报(2张)】【16:9 活动横幅 KV(1张)】及配套投放文案",
        consumes: "n-trigger.output + n-product.output",
      },
      {
        nodeId: "n-delivery",
        produces: "嵌入全部 3 种画幅真实生成素材与配套投放标题/卖点文案的总览交付页",
        consumes: "n-plan.output + n-square + n-vertical + n-banner",
      },
    ],
    adaptationGuide: {
      coreNodeIds: ["n-trigger", "n-plan", "n-square", "n-delivery"],
      optionalNodeRules: [
        "只投放单一渠道时：按需保留对应画幅节点，裁减不需要的画幅分支。",
        "用户需要透明底产品抠图/贴纸时：为对应 image 节点设置 background='transparent'。",
      ],
      parameterSlots: [
        "商品真图参考：将 n-product.config.assetIds 绑定用户资料库中的真实商品图 ID，保证视觉一致性。",
        "尺寸与张数：按渠道需求保留/增减 1:1、9:16、16:9 三条视觉分支，或调整每条分支的 count（1~4）。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "输入活动主题与核心卖点",
        subtitle: "商品 / 节点 / 促销钩子",
        position: { x: 60, y: 140 },
        config: {
          triggerType: "manual",
          defaultInput:
            "秋季新品「超轻钛金属保温杯」首发营销物料包：核心卖点为 160g 超轻、12 小时锁温、纯钛不串味",
        },
      },
      {
        id: "n-product",
        kind: "asset",
        title: "商品资产与品牌视觉规范",
        subtitle: "可挂载商品实拍图",
        position: { x: 60, y: 440 },
        config: {
          text: "【视觉基调】高级生活美学商业摄影，主体干净突出，色彩克制统一，画面留出清晰构图呼吸感，不出现杂乱水印。",
        },
      },
      {
        id: "n-plan",
        kind: "llm",
        title: "卖点分层与多规格视觉规划",
        subtitle: "1:1 / 9:16 / 16:9 分栏契约",
        position: { x: 480, y: 280 },
        config: {
          executionMode: "model",
          system:
            "你是资深电商品牌视觉策划与投放优化师，擅长把同一套商品卖点精准适配到不同比例的广告位。",
          prompt:
            "围绕以下商品卖点与规范，输出一套可直接投产的多规格视觉与投放文案方案：\n\n【活动与卖点】\n{{n-trigger.output}}\n\n【商品规范】\n{{n-product.output}}\n\n请严格按 4 个模块输出：\n### 1. 卖点金字塔与 5 条高点击投放短文案\n### 2. 【1:1 主图与场景图组】（3 张：纯色质感主图 / 细节工艺特写 / 日常使用场景）\n### 3. 【9:16 竖屏信息流海报】（2 张：痛点反差场景 / 核心卖点视觉冲击）\n### 4. 【16:9 活动横幅 KV】（1 张：横版留白大片构图）",
        },
      },
      {
        id: "n-approval",
        kind: "approval",
        title: "拍板主推视觉方向",
        subtitle: "批量出图前确认",
        position: { x: 900, y: 280 },
        config: {
          mode: "ai",
          maxQuestions: 2,
          allowedTypes: ["single"],
          allowOther: true,
          questionPrompt:
            "围绕多规格方案提出 2 个简洁确认：1）主色调氛围偏好（冷调极简金属感 / 暖调晨光生活感）；2）场景重心（户外通勤 / 桌面办公）。",
        },
      },
      {
        id: "n-square",
        kind: "artifact",
        title: "生成 1:1 电商主图组",
        subtitle: "自动出 3 张方图",
        position: { x: 1340, y: 60 },
        config: {
          kind: "image",
          title: "1:1 商品主图与场景组",
          aspect: "1:1",
          resolution: "2K",
          countMode: "auto",
          maxCount: 3,
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格执行以下【1:1 主图与场景图组】规划与确认后的色调氛围，生成 3 张风格高度统一的商业摄影方图（无文字水印）：\n\n{{n-plan.output}}\n\n{{n-approval.output}}",
        },
      },
      {
        id: "n-vertical",
        kind: "artifact",
        title: "生成 9:16 竖屏信息流图",
        subtitle: "自动出 2 张竖图",
        position: { x: 1340, y: 340 },
        config: {
          kind: "image",
          title: "9:16 竖屏种草与信息流海报",
          aspect: "9:16",
          resolution: "2K",
          countMode: "auto",
          maxCount: 2,
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格执行以下【9:16 竖屏信息流海报】规划与确认后的氛围，生成 2 张竖屏构图视觉大片（无杂乱文字水印）：\n\n{{n-plan.output}}\n\n{{n-approval.output}}",
        },
      },
      {
        id: "n-banner",
        kind: "artifact",
        title: "生成 16:9 活动横幅 KV",
        subtitle: "横版专题头图",
        position: { x: 1340, y: 620 },
        config: {
          kind: "image",
          title: "16:9 活动横幅 KV",
          aspect: "16:9",
          resolution: "2K",
          countMode: "single",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "严格执行以下【16:9 活动横幅 KV】规划与确认后的光影氛围，生成 1 张高级横版大片构图（主体居中偏右、左侧留白，无文字水印）：\n\n{{n-plan.output}}\n\n{{n-approval.output}}",
        },
      },
      {
        id: "n-delivery",
        kind: "artifact",
        title: "生成全套物料总览交付页",
        subtitle: "多尺寸预览 + 文案一键复制",
        position: { x: 1800, y: 340 },
        config: {
          kind: "webpage",
          title: "营销全套物料总览与投放文案页",
          detailLevel: "standard",
          referenceStrategy: "auto",
          deliverToCanvas: true,
          prompt:
            "制作清爽的《营销多规格视觉物料总览交付页》：按 1:1 主图、9:16 竖屏、16:9 横幅分区展示上游全部真实生成图片，并附带投放短文案与一键复制按钮：\n\n【方案与投放文案】\n{{n-plan.output}}\n\n【全部生成物料】\n{{input}}",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-plan" },
      { id: "e-2", source: "n-product", target: "n-plan" },
      { id: "e-3", source: "n-plan", target: "n-approval" },
      { id: "e-4", source: "n-approval", target: "n-square" },
      { id: "e-5", source: "n-approval", target: "n-vertical" },
      { id: "e-6", source: "n-approval", target: "n-banner" },
      { id: "e-7", source: "n-square", target: "n-delivery" },
      { id: "e-8", source: "n-vertical", target: "n-delivery" },
      { id: "e-9", source: "n-banner", target: "n-delivery" },
    ],
  },

  // 7. 定时监控与降噪分发流水线
  {
    id: "sop-scheduled-intel-monitor",
    name: "定时监控与降噪分发流水线",
    category: "ops",
    tags: [
      "定时",
      "监控",
      "巡检",
      "日报",
      "降噪",
      "推送",
      "webhook",
      "schedule",
      "monitor",
      "digest",
      "briefing",
    ],
    whenToUse:
      "无人值守定时巡检、竞品动态监控或自动化资讯日报母版：定时/Webhook 触发 → 目标站点抓取与全网动态检索双源并行 → 信号降噪条件分流（有实质变化才生成深度日报并多端推送，无重要变化走静默记录，零人工审批阻塞）。",
    patternsUsed: ["pat-parallel-fanout", "pat-signal-routing", "pat-staged-chain"],
    dataContractSummary:
      "定时触发 → [浏览器抓重点站点 || 助手联网检动态] → 信号降噪判断 → active 走深度摘要 + 日报文档 + 多端推送 / quiet 走静默日志（全程无审批阻塞）。",
    nodeContracts: [
      {
        nodeId: "n-signal-gate",
        produces: "二元降噪路由：active（存在值得关注的新发布/变更/机会）vs quiet（无实质变化）",
        consumes: "n-site-check.output + n-web-scan.output",
      },
      {
        nodeId: "n-brief",
        produces: "去重后的 Top 5 高信噪比动态 + 每条一句可执行判断",
        consumes: "n-site-check.output + n-web-scan.output",
      },
    ],
    adaptationGuide: {
      coreNodeIds: ["n-trigger", "n-web-scan", "n-signal-gate", "n-brief", "n-doc", "n-notify"],
      optionalNodeRules: [
        "用户不需要盯固定网址时：裁减 n-site-check，只保留 n-web-scan。",
        "用户配置了飞书/钉钉/企微渠道（查 capabilities.notificationChannels）时：将 n-notify.config.target 改为 'messaging' 并填入真实 channelIds。",
        "严禁在定时/Webhook 无人值守流中添加 approval 节点。",
      ],
      parameterSlots: [
        "频率与时间：n-trigger.config.scheduleFreq（daily/weekly/hourly）与 scheduleTime（如 '09:00'）。",
        "监控目标 URL：将 n-site-check.config.url 替换为用户指定的真实监控网页。",
      ],
    },
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "每日定时巡检触发",
        subtitle: "每天 09:00 自动跑",
        position: { x: 60, y: 280 },
        config: {
          triggerType: "schedule",
          scheduleFreq: "daily",
          scheduleTime: "09:00",
          defaultInput: "AI 设计工具与多模态工作流过去 24 小时重要发布与更新",
        },
      },
      {
        id: "n-site-check",
        kind: "browser",
        title: "重点监控站点抓取",
        subtitle: "浏览器定向查变更",
        position: { x: 480, y: 120 },
        config: {
          action: "extract",
          url: "https://example.com",
          instruction:
            "提取页面最新公告、版本更新或核心变化；若仅为静态说明无新动态请明确写「无实质更新」。",
        },
      },
      {
        id: "n-web-scan",
        kind: "llm",
        title: "全网最新动态检索",
        subtitle: "助手联网巡检",
        position: { x: 480, y: 440 },
        config: {
          executionMode: "agent",
          system:
            "你是高信噪比情报员，过滤营销软文与重复搬运，只保留一手发布、重要产品变更与行业趋势。",
          prompt:
            "围绕以下监控主题检索近期一手动态，整理关键事实与来源（若无值得关注的新进展请如实写「近期无重大更新」）：\n\n{{n-trigger.output}}",
        },
      },
      {
        id: "n-signal-gate",
        kind: "condition",
        title: "高价值信号降噪判断",
        subtitle: "无变化不打扰",
        position: { x: 920, y: 280 },
        config: {
          rule: "判断两路采集结果中是否包含至少 1 条值得关注的新发布、功能更新或实质动态。有实质动态走 active 生成日报并推送，均无实质变化走 quiet 静默记录。",
          routes: [
            { id: "active", label: "有重要动态", condition: "存在至少 1 条值得跟进的新动态或变化" },
            { id: "quiet", label: "无变化静默", condition: "两路均无实质新进展，避免打扰" },
          ],
        },
      },
      {
        id: "n-brief",
        kind: "llm",
        title: "去重提炼与行动建议",
        subtitle: "Top 5 结构化日报",
        position: { x: 1360, y: 140 },
        config: {
          executionMode: "model",
          system:
            "你是高效的情报主编，每条动态只保留「事实 + 影响判断 + 建议动作」，让读者 1 分钟看完。",
          prompt:
            "整合以下两路信息，去重筛选 Top 5 最重要进展：\n\n【站点抓取】\n{{n-site-check.output}}\n\n【全网检索】\n{{n-web-scan.output}}\n\n每条严格按以下结构输出：\n- **标题与来源**\n- **核心事实**（1~2 句）\n- **对我们的启发/动作建议**（1 句）",
        },
      },
      {
        id: "n-doc",
        kind: "artifact",
        title: "归档行业监控日报",
        subtitle: "沉淀至画布与资料库",
        position: { x: 1780, y: 140 },
        config: {
          kind: "document",
          title: "自动化监控情报日报",
          detailLevel: "standard",
          deliverToCanvas: true,
          prompt: "整理为结构清爽的今日《自动化监控情报日报》：\n\n{{n-brief.output}}",
        },
      },
      {
        id: "n-notify",
        kind: "notify",
        title: "推送日报摘要提醒",
        subtitle: "可切外部 IM 渠道",
        position: { x: 2200, y: 140 },
        config: {
          target: "notify",
          title: "监控情报日报已送达",
          message: "今日巡检发现重要动态，核心摘要如下：\n\n{{n-brief.output}}",
        },
      },
      {
        id: "n-quiet-log",
        kind: "notify",
        title: "静默巡检日志",
        subtitle: "无重要更新记录",
        position: { x: 1360, y: 440 },
        config: {
          target: "notify",
          title: "定时巡检完成（无重大更新）",
          message: "本次巡检正常完成，目标站点与全网暂未发现需要立即跟进的重要变化。",
        },
      },
    ],
    edges: [
      { id: "e-1", source: "n-trigger", target: "n-site-check" },
      { id: "e-2", source: "n-trigger", target: "n-web-scan" },
      { id: "e-3", source: "n-site-check", target: "n-signal-gate" },
      { id: "e-4", source: "n-web-scan", target: "n-signal-gate" },
      {
        id: "e-5",
        source: "n-signal-gate",
        target: "n-brief",
        branch: "active",
        label: "有重要动态",
      },
      { id: "e-6", source: "n-brief", target: "n-doc" },
      { id: "e-7", source: "n-doc", target: "n-notify" },
      {
        id: "e-8",
        source: "n-signal-gate",
        target: "n-quiet-log",
        branch: "quiet",
        label: "无变化静默",
      },
    ],
  },
];
