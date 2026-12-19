import type {
  LoomWorkflowApprovalQuestion,
  LoomWorkflowBranch,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { pickLoomText } from "../../../locale-utils.js";
import {
  asString,
  parseCanvasFormPayload,
  parseJsonObject,
  resolveWorkflowTemplate,
} from "../graph-utils.js";
import type { WorkflowNodeExecutionContext } from "../types.js";

export async function executeTriggerNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, run, startedAt, locale, signal } = ctx;
  const canvasPayload = parseCanvasFormPayload(run.triggerInput);
  const baseText =
    (canvasPayload ? canvasPayload.brief : run.triggerInput?.trim()) ||
    asString(node.config.defaultInput).trim() ||
    pickLoomText(locale, "手动触发工作流", "Manual workflow trigger");
  let fullText = baseText;
  if (node.config.includeCanvasContext === true && deps.readCanvasContext) {
    const canvasCtx = await deps
      .readCanvasContext({
        agentId: run.agentId || "default",
        ...(run.projectId ? { projectId: run.projectId } : {}),
        signal,
      })
      .catch(() => null);
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    if (canvasCtx && canvasCtx.trim()) {
      fullText = `${baseText}\n\n【当前项目画布上下文】\n${canvasCtx.trim()}`;
    }
  }
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: fullText,
  };
}

export function executeAssetNode(ctx: WorkflowNodeExecutionContext): LoomWorkflowStepRun {
  const { deps, node, run, startedAt, locale } = ctx;
  const assetIds = Array.isArray(node.config.assetIds)
    ? node.config.assetIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : [];
  const textParts: string[] = [];
  const imagePaths: string[] = [];
  const resolvedIds: string[] = [];
  const aliasToName = new Map<string, string>();
  let imageIdx = 0;
  let fileIdx = 0;

  for (const assetId of assetIds) {
    const info = deps.readAsset?.(assetId);
    if (!info) continue;
    resolvedIds.push(info.id);
    const isImg = info.kind === "image" || Boolean(info.imagePath);
    const nextIdx = isImg ? ++imageIdx : ++fileIdx;
    const alias = isImg ? `图${nextIdx}` : `文件${nextIdx}`;
    aliasToName.set(alias, info.name);
    aliasToName.set(isImg ? `图片${nextIdx}` : `文档${nextIdx}`, info.name);
    aliasToName.set(isImg ? `Image${nextIdx}` : `File${nextIdx}`, info.name);

    const meta = [
      `[${alias}] ${info.name}`,
      info.style ? `风格：${info.style}` : "",
      info.tags.length > 0 ? `标签：${info.tags.join(", ")}` : "",
      info.description ? `摘要：${info.description}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    textParts.push(meta);
    if (info.textContent?.trim()) {
      textParts.push(`【${alias}（${info.name}）正文内容】\n${info.textContent.trim()}`);
    }
    if (info.imagePath) imagePaths.push(info.imagePath);
  }

  const canvasPayload = parseCanvasFormPayload(run.triggerInput);
  const canvasFieldText = canvasPayload?.fields[node.id]?.trim();
  if (canvasFieldText) {
    textParts.push(canvasFieldText);
  }

  let inlineText = asString(node.config.text).trim();
  if (inlineText) {
    for (const [alias, name] of aliasToName.entries()) {
      inlineText = inlineText.replaceAll(`@${alias}`, `@${alias}（${name}）`);
    }
    textParts.push(inlineText);
  }

  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText:
      textParts.join("\n") ||
      pickLoomText(locale, "参考素材节点已就绪", "Reference asset node ready"),
    ...(resolvedIds.length > 0 ? { outputAssetIds: resolvedIds } : {}),
    ...(imagePaths[0] ? { outputPath: imagePaths[0] } : {}),
  };
}

export async function executeLlmNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, workflow, run, stepRuns, upstream, startedAt, signal } = ctx;
  const sys = asString(node.config.system).trim();
  const executionMode = node.config.executionMode === "agent" ? "agent" : "model";
  const targetAgentId = asString(node.config.agentId).trim() || run.agentId;
  const targetModel = asString(node.config.model).trim() || undefined;
  const disabledSkillSet =
    targetAgentId && deps.getDisabledSkillsForAgent
      ? deps.getDisabledSkillsForAgent(targetAgentId)
      : null;
  const mountedSkills = Array.isArray(node.config.skills)
    ? node.config.skills.filter(
        (s): s is string =>
          typeof s === "string" &&
          s.trim().length > 0 &&
          !(disabledSkillSet && disabledSkillSet.has(s.trim())),
      )
    : [];
  const mountedAssetIds = Array.isArray(node.config.assetIds)
    ? node.config.assetIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : [];

  const mountedNotes: string[] = [];
  const mountedImagePaths: string[] = [];
  const mountedResolvedIds: string[] = [];
  for (const assetId of mountedAssetIds) {
    const info = deps.readAsset?.(assetId);
    if (!info) continue;
    mountedResolvedIds.push(info.id);
    const meta = [info.name, info.style ? `风格：${info.style}` : "", info.description]
      .filter(Boolean)
      .join(" · ");
    mountedNotes.push(`- ${meta}`);
    if (info.textContent?.trim()) {
      mountedNotes.push(info.textContent.trim());
    }
    if (info.imagePath) mountedImagePaths.push(info.imagePath);
  }

  const rawTpl = asString(node.config.prompt).trim() || "请基于上游内容继续创作：\n{{input}}";
  const fallbackInput = upstream.text || run.triggerInput || "";
  const resolvedTpl = resolveWorkflowTemplate(rawTpl, workflow, stepRuns, fallbackInput);
  const promptBody =
    rawTpl.includes("{{input}}") || rawTpl.includes("{{prev}}")
      ? resolvedTpl
      : [resolvedTpl, upstream.text].filter(Boolean).join("\n\n");

  const rerunFeedback =
    stepRuns[node.id]?.status === "running" && stepRuns[node.id]?.outputText?.trim()
      ? stepRuns[node.id]!.outputText!.trim()
      : "";

  const sections: string[] = [];
  if (sys) sections.push(sys);
  if (mountedSkills.length > 0) {
    sections.push(`【已挂载技能与方法论】\n${mountedSkills.map((s) => `- ${s}`).join("\n")}`);
  }
  if (mountedNotes.length > 0) {
    sections.push(`【已指定参考资料】\n${mountedNotes.join("\n")}`);
  }
  if (rerunFeedback) {
    sections.push(rerunFeedback);
  }
  sections.push(promptBody);
  const fullPrompt = sections.join("\n\n");

  const allImages = Array.from(new Set([...upstream.imagePaths, ...mountedImagePaths]));
  const allAssetIds = Array.from(new Set([...upstream.assetIds, ...mountedResolvedIds]));
  const outputText = await deps.runLlmPrompt(
    fullPrompt,
    allImages.length > 0 ? allImages : undefined,
    {
      executionMode,
      ...(targetAgentId ? { agentId: targetAgentId } : {}),
      ...(targetModel ? { model: targetModel } : {}),
      maxTokens: 4096,
      signal,
    },
  );
  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText,
    ...(allAssetIds.length > 0 ? { outputAssetIds: allAssetIds } : {}),
  };
}

export async function executeConditionNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, upstream, startedAt, locale, signal } = ctx;
  const targetModel = asString(node.config.model).trim() || undefined;
  const reasoning: "low" | "medium" | "high" | undefined =
    node.config.reasoning === "low" ||
    node.config.reasoning === "medium" ||
    node.config.reasoning === "high"
      ? node.config.reasoning
      : undefined;
  const llmOpts =
    targetModel || reasoning
      ? {
          ...(targetModel ? { model: targetModel } : {}),
          ...(reasoning ? { reasoning } : {}),
        }
      : undefined;
  const customRoutes = Array.isArray(node.config.routes)
    ? (node.config.routes as Array<{ id?: unknown; label?: unknown; condition?: unknown }>)
        .filter((r) => r && typeof r.id === "string" && r.id.trim().length > 0)
        .map((r) => ({
          id: (r.id as string).trim(),
          label:
            typeof r.label === "string" && r.label.trim()
              ? r.label.trim()
              : (r.id as string).trim(),
          condition: typeof r.condition === "string" ? r.condition.trim() : "",
        }))
    : [];

  if (customRoutes.length >= 2) {
    const routeDesc = customRoutes
      .map((r) => `- "${r.id}"（${r.label}）：${r.condition || "按标签条件判断"}`)
      .join("\n");
    const rule = asString(node.config.rule).trim();
    const evalPrompt = [
      `请根据输入内容从以下候选路线中严格选择最匹配的一条，仅输出一行 JSON，格式为 {"branch":"${customRoutes[0]!.id}","reason":"一句话原因"}。`,
      rule ? `总体判断标准：${rule}` : "",
      `候选路线：\n${routeDesc}`,
      `输入内容：\n${upstream.text || "(空)"}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const raw = await deps.runLlmPrompt(evalPrompt, undefined, {
      ...(llmOpts ?? {}),
      signal,
    });
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    const parsed = parseJsonObject<{ branch?: string; reason?: string }>(raw);
    const matched = customRoutes.find((r) => r.id === parsed?.branch) ?? customRoutes[0]!;
    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      branchTaken: matched.id,
      outputText:
        parsed?.reason?.trim() ||
        pickLoomText(locale, `命中路线：${matched.label}`, `Matched route: ${matched.label}`),
    };
  }

  const rule = asString(node.config.rule).trim() || "内容是否满足继续执行的条件？";
  const evalPrompt = [
    '请根据给定输入内容严格判断条件是否成立，仅输出一行 JSON，格式为 {"branch":"yes","reason":"一句话原因"} 或 {"branch":"no","reason":"一句话原因"}。',
    `判断规则：${rule}`,
    `输入内容：\n${upstream.text || "(空)"}`,
  ].join("\n\n");
  const raw = await deps.runLlmPrompt(evalPrompt, undefined, {
    ...(llmOpts ?? {}),
    signal,
  });
  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  const parsed = parseJsonObject<{ branch?: string; reason?: string }>(raw);
  const branchTaken: LoomWorkflowBranch = parsed?.branch === "no" ? "no" : "yes";
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    branchTaken,
    outputText:
      parsed?.reason?.trim() ||
      pickLoomText(locale, `分支结果：${branchTaken}`, `Branch result: ${branchTaken}`),
  };
}

export async function executeApprovalNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, upstream, startedAt, locale, signal } = ctx;
  const mode = node.config.mode === "custom" ? "custom" : "ai";
  const maxQuestions =
    typeof node.config.maxQuestions === "number"
      ? Math.max(1, Math.min(5, Math.round(node.config.maxQuestions)))
      : 3;
  const allowOther = node.config.allowOther !== false;
  const allowedTypes = Array.isArray(node.config.allowedTypes)
    ? (node.config.allowedTypes as unknown[]).filter(
        (x): x is "single" | "multiple" | "text" =>
          x === "single" || x === "multiple" || x === "text",
      )
    : (["single", "multiple", "text"] as const);
  const typeList =
    allowedTypes.length > 0 ? allowedTypes : (["single", "multiple", "text"] as const);

  let questions: LoomWorkflowApprovalQuestion[] = Array.isArray(node.config.questions)
    ? (node.config.questions as LoomWorkflowApprovalQuestion[])
        .filter((q) => q && typeof q.title === "string" && Array.isArray(q.options))
        .map((q) => {
          const resolvedAllowOther = q.allowOther ?? allowOther;
          return {
            ...q,
            ...(resolvedAllowOther ? { allowOther: true } : { allowOther: false }),
          };
        })
    : [];

  if (mode === "ai" && upstream.text) {
    const genPrompt = [
      `你是一个工作流人工拍板助手。请根据上游产出的内容，生成最多 ${maxQuestions} 个精炼的问题让用户拍板决策。`,
      `允许题型：${typeList.join(" / ")}。严格只输出 JSON 数组，例如：[{"id":"q1","title":"1. 主方向选哪套？","type":"single","options":["方向 A","方向 B","方向 C"]}]`,
      `参考要求：${asString(node.config.questionPrompt).trim() || "提炼关键视觉/内容拍板点"}`,
      `上游内容：\n${upstream.text}`,
    ].join("\n\n");
    try {
      const rawQ = await deps.runLlmPrompt(genPrompt, undefined, { signal });
      if (signal.aborted) {
        return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
      }
      const parsed =
        parseJsonObject<Array<{ id?: string; title?: string; type?: string; options?: unknown[] }>>(
          rawQ,
        );
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed
          .filter((q) => typeof q?.title === "string")
          .slice(0, maxQuestions)
          .map((q, idx) => {
            const rawType =
              q.type === "multiple" || q.type === "text" || q.type === "single"
                ? q.type
                : typeList[0]!;
            const opts = Array.isArray(q.options)
              ? q.options
                  .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
                  .slice(0, 6)
              : [];
            return {
              id: q.id?.trim() || `q-${idx + 1}`,
              title: q.title!.trim(),
              type: rawType,
              options: opts,
              ...(allowOther ? { allowOther: true } : {}),
            };
          })
          .filter((q) => q.type === "text" || q.options.length > 0);
        if (valid.length > 0) questions = valid;
      }
    } catch {
      // Keep preset/fallback questions if LLM generation fails.
    }
  }

  if (questions.length === 0) {
    questions = [
      {
        id: "q-confirm",
        title: pickLoomText(
          locale,
          "是否确认按当前上游方案继续下游产出？",
          "Confirm continuing downstream generation with the current upstream proposal?",
        ),
        type: typeList[0],
        options:
          typeList[0] === "text"
            ? []
            : pickLoomText(
                locale,
                ["确认继续", "微调风格后继续"],
                ["Confirm & Continue", "Adjust Style & Continue"],
              ),
        ...(allowOther ? { allowOther: true } : {}),
      },
    ];
  }

  return {
    nodeId: node.id,
    status: "waiting",
    startedAt,
    approvalQuestions: questions,
    ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
  };
}
