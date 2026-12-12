import { randomUUID } from "node:crypto";
import type { WebpageTrack } from "@designpod/studio-engine/web-design";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { getLogger } from "@designpod/logging";
import type {
  ProcessArtifactRole,
  ProcessMilestonePayload,
  TargetUpstreamProcessState,
} from "./canvas-process-artifacts.js";
import {
  PROCESS_ARTIFACT_SURFACING_CHARTER,
  sanitizeProcessMilestoneRoles,
} from "./canvas-process-artifacts.js";

const WEBPAGE_PROCESS_TIMEOUT_MS = 45_000;

export interface WebpagePlannedSection {
  readonly title: string;
  readonly role: string;
  readonly layout: string;
  readonly copyHook: string;
  readonly imagePrompt?: string | undefined;
}

export interface WebpageProcessPlanResult {
  readonly canvasMilestones: readonly ProcessArtifactRole[];
  readonly positioning: string;
  readonly sections: readonly WebpagePlannedSection[];
  readonly insightMarkdown?: string | undefined;
  readonly designSpecMarkdown?: string | undefined;
  readonly blueprintMarkdown?: string | undefined;
  readonly blueprintPreserved?: boolean | undefined;
  readonly promptBlock?: string | undefined;
}

export interface PlanWebpageProcessInput {
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly existingHtml?: string | undefined;
  readonly editMode?: string | undefined;
  readonly track?: WebpageTrack | undefined;
  readonly hasBoundLibraryDesignSystem: boolean;
  readonly designSystemName?: string | undefined;
  readonly hydratedInspirationCount?: number | undefined;
  readonly upstreamProcessState?: TargetUpstreamProcessState | undefined;
  readonly preserveUnchangedUpstream?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly enableInTests?: boolean | undefined;
}

const TINY_WIDGET_RE =
  /(?:404|弹窗|modal|dialog|按钮|button|badge|toast|tooltip|spinner|loader|图标|icon|改颜色|改字号|改文案|微调|局部修改)/i;
const SITE_SCOPE_RE =
  /(?:官网|落地页|首页|landing|website|homepage|多区块|多模块|专题页|画廊|展厅|仪表盘|dashboard|portfolio|作品集)/i;

/**
 * Deterministic zero-latency gate: skips calling the webpage blueprint planner LLM on local
 * surgical HTML edits or tiny single-widget tweaks where upstream milestones are unnecessary.
 */
export function shouldSkipWebpageProcessPlanner(input: {
  readonly prompt: string;
  readonly existingHtml?: string | undefined;
  readonly editMode?: string | undefined;
  readonly upstreamProcessState?: TargetUpstreamProcessState | undefined;
}): boolean {
  const upstream = input.upstreamProcessState;
  if (
    input.existingHtml?.trim() &&
    input.editMode !== "rewrite" &&
    !upstream?.hasAnyUserModification &&
    !upstream?.hasAnyProcessNodes
  ) {
    return true;
  }
  const clean = input.prompt.trim();
  if (
    !upstream?.hasAnyProcessNodes &&
    clean.length > 0 &&
    clean.length < 70 &&
    TINY_WIDGET_RE.test(clean) &&
    !SITE_SCOPE_RE.test(clean)
  ) {
    return true;
  }
  return false;
}

const WEBPAGE_PROCESS_INSTRUCTIONS = [
  "You are a Principal Product & Web Architect planning the key milestones for a webpage BEFORE streaming HTML. You have NO tools.",
  "Output ONLY one crisp JSON object and nothing else (no markdown fences, no commentary):",
  '{"canvasMilestones":["insight"|"moodboard"|"design-spec"|"blueprint"],"positioning":string,"sections":[{"title":string,"role":string,"layout":string,"copyHook":string,"imagePrompt":string}],"insightMarkdown":string,"designSpecMarkdown":string}',
  PROCESS_ARTIFACT_SURFACING_CHARTER,
  "Webpage-specific discipline:",
  "- When `hasBoundLibraryDesignSystem=true`: NEVER include `moodboard` or `design-spec` in `canvasMilestones`, and leave `designSpecMarkdown` empty (avoid duplicate color specs colliding with the bound Brand Design System card!).",
  "- When the prompt is a tiny single-screen widget/404/modal/badge tweak or local patch, set `canvasMilestones: []` and keep `sections` minimal (1–2).",
  "- For a real multi-section landing page, showcase, or web app, plan 4–7 coherent sections (`sections[]`) naming real layout structures (never generic '3-column feature cards' on every block!) and concise `copyHook`.",
  "- Only include `designSpecMarkdown` (`# Webpage DESIGN.md` with `:root` hex palette + typography + anti-template rules, <= 25 lines) when `hasBoundLibraryDesignSystem=false` AND `design-spec` is selected.",
  "- Only include `insightMarkdown` (`# 核心洞察提炼`, 3–5 bullets) when distilling long >=900-char source material.",
].join("\n");

function extractJsonPayload(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fence = /```(?:json)?\s*\r?\n([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fence?.[1] ?? trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function formatWebpageBlueprintMarkdown(input: {
  readonly title: string;
  readonly track?: WebpageTrack | undefined;
  readonly designSystemName?: string | undefined;
  readonly positioning: string;
  readonly sections: readonly WebpagePlannedSection[];
}): string {
  const lines: string[] = [
    `# 网页架构蓝图 · ${input.title}`,
    "",
    input.positioning ? `- **整站定位**：${input.positioning}` : "",
    input.designSystemName
      ? `- **引用设计规范**：${input.designSystemName}（色彩与排版令牌以上游规范卡为准，本蓝图只管区块结构与动线）`
      : input.track
        ? `- **页面轨道**：${input.track}`
        : "",
    `- **区块规划（共 ${input.sections.length} 区）**（直接改写任意区块，点击右侧成品「重新生成」即按新结构重排）`,
  ].filter(Boolean);

  input.sections.forEach((sec, idx) => {
    lines.push(
      "",
      `## ${idx + 1}. ${sec.title}（${sec.role}）`,
      sec.layout ? `- **版式结构**：${sec.layout}` : "",
      sec.copyHook ? `- **核心信息**：${sec.copyHook}` : "",
      sec.imagePrompt ? `- **视觉配图**：${sec.imagePrompt}` : "",
    );
  });

  return lines.filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
}

export function formatWebpageBlueprintPromptBlock(
  markdown: string,
  title?: string,
  insightMarkdown?: string,
): string {
  const parts: string[] = [];
  if (insightMarkdown?.trim()) {
    parts.push(
      "<upstream-insight>",
      insightMarkdown.trim().slice(0, 2400),
      "严格围绕上述核心洞察提炼构建网页主叙事与首屏重点。",
      "</upstream-insight>",
    );
  }
  if (markdown.trim()) {
    parts.push(
      `<webpage-blueprint${title ? ` title="${title.replaceAll('"', "")}"` : ""}>`,
      markdown.trim(),
      "严格按上述用户确认的区块顺序、版式结构与信息钩子流式输出整站 HTML。",
      "</webpage-blueprint>",
    );
  }
  return parts.join("\n");
}

/**
 * Fast, adaptive upstream planner for webpage creation/regeneration:
 * - Honors causal preservation (editing style/colors keeps unchanged blueprint; editing blueprint keeps unchanged design-spec).
 * - Feeds upstream `insight` into both planning and final HTML generation.
 * - Uses the 3-Question Design Director Test + dismissed-role tombstones.
 */
export async function planWebpageProcessMilestones(
  input: PlanWebpageProcessInput,
): Promise<WebpageProcessPlanResult> {
  const upstream = input.upstreamProcessState;
  const dismissedRoles = upstream?.dismissedRoles ?? [];
  const hasUpstreamInsightEdit = Boolean(upstream?.insight?.lockedByUser);
  const hasUpstreamMoodboardEdit = Boolean(upstream?.moodboard?.lockedByUser);
  const keepUnchangedSiblings = Boolean(
    upstream?.hasAnyUserModification || input.preserveUnchangedUpstream,
  );
  const activeUpstreamInsight =
    upstream?.insight?.markdown.trim() && !dismissedRoles.includes("insight")
      ? upstream.insight.markdown.trim()
      : undefined;

  if (shouldSkipWebpageProcessPlanner(input)) {
    return {
      canvasMilestones: [],
      positioning: "",
      sections: [],
      ...(activeUpstreamInsight
        ? {
            insightMarkdown: activeUpstreamInsight,
            promptBlock: formatWebpageBlueprintPromptBlock("", input.title, activeUpstreamInsight),
          }
        : {}),
    };
  }

  const canReuseBlueprint = Boolean(
    upstream?.blueprint?.markdown.trim() &&
      (upstream.blueprint.lockedByUser || (keepUnchangedSiblings && !hasUpstreamInsightEdit)),
  );
  const canReuseDesignSpec = Boolean(
    !input.hasBoundLibraryDesignSystem &&
      upstream?.designSpec?.markdown.trim() &&
      (upstream.designSpec.lockedByUser || (!hasUpstreamMoodboardEdit && keepUnchangedSiblings)),
  );
  const needsMoodboardDesignResynthesis = Boolean(
    hasUpstreamMoodboardEdit &&
      !input.hasBoundLibraryDesignSystem &&
      !upstream?.designSpec?.lockedByUser &&
      !dismissedRoles.includes("design-spec"),
  );

  if (canReuseBlueprint && !needsMoodboardDesignResynthesis && upstream?.blueprint) {
    const keptBp = upstream.blueprint.markdown.trim();
    const keptDs = canReuseDesignSpec ? upstream.designSpec?.markdown.trim() : undefined;
    return {
      canvasMilestones: [],
      positioning: "",
      sections: [],
      ...(activeUpstreamInsight ? { insightMarkdown: activeUpstreamInsight } : {}),
      ...(keptDs ? { designSpecMarkdown: keptDs } : {}),
      blueprintMarkdown: keptBp,
      blueprintPreserved: true,
      promptBlock: formatWebpageBlueprintPromptBlock(keptBp, input.title, activeUpstreamInsight),
    };
  }

  if (
    !input.runtime ||
    !input.runModel ||
    (process.env.VITEST && !input.enableInTests) ||
    input.signal?.aborted
  ) {
    if (canReuseBlueprint && upstream?.blueprint) {
      const keptBp = upstream.blueprint.markdown.trim();
      return {
        canvasMilestones: [],
        positioning: "",
        sections: [],
        ...(activeUpstreamInsight ? { insightMarkdown: activeUpstreamInsight } : {}),
        blueprintMarkdown: keptBp,
        blueprintPreserved: true,
        promptBlock: formatWebpageBlueprintPromptBlock(keptBp, input.title, activeUpstreamInsight),
      };
    }
    return {
      canvasMilestones: [],
      positioning: "",
      sections: [],
      ...(activeUpstreamInsight
        ? {
            insightMarkdown: activeUpstreamInsight,
            promptBlock: formatWebpageBlueprintPromptBlock("", input.title, activeUpstreamInsight),
          }
        : {}),
    };
  }

  const runId = `loom-web-process-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = (): void => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), WEBPAGE_PROCESS_TIMEOUT_MS);

  const effectiveModel: AgentRunModel =
    (input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel) ||
    (input.runModel.reasoning &&
      input.runModel.thinkingLevel &&
      input.runModel.thinkingLevel !== "off" &&
      input.runModel.thinkingLevel !== "minimal" &&
      input.runModel.thinkingLevel !== "low")
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;

  const plannerPromptParts = [
    `Webpage title: ${input.title}`,
    `Track: ${input.track ?? "auto"}`,
    `hasBoundLibraryDesignSystem: ${input.hasBoundLibraryDesignSystem ? "true" : "false"}${input.designSystemName ? ` (${input.designSystemName})` : ""}`,
    `hydratedInspirationCount: ${input.hydratedInspirationCount ?? 0}`,
    `upstreamUserProvidedMoodboard: ${upstream?.moodboard?.lockedByUser ? "true" : "false"}`,
    `upstreamUserProvidedDesignSpec: ${upstream?.designSpec?.lockedByUser ? "true" : "false"}`,
    ...(activeUpstreamInsight
      ? [
          `<upstream-insight>\n${activeUpstreamInsight.slice(0, 2400)}\n</upstream-insight>\nStrictly base section planning and copyHooks on the insight above.`,
        ]
      : []),
    `User request (${input.prompt.trim().length} chars):\n${input.prompt.trim().slice(0, 3200)}`,
  ];
  const plannerPrompt = plannerPromptParts.join("\n\n");

  try {
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: runId,
        runId,
        model: effectiveModel,
        instructions: WEBPAGE_PROCESS_INSTRUCTIONS,
        prompt: plannerPrompt,
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: runId,
        traceId: input.traceId ?? runId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId,
        signal: controller.signal,
      },
    )) {
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }

    const parsed = extractJsonPayload((doneText ?? chunks.join("")).trim());
    if (!parsed) {
      if (canReuseBlueprint && upstream?.blueprint) {
        const keptBp = upstream.blueprint.markdown.trim();
        return {
          canvasMilestones: [],
          positioning: "",
          sections: [],
          ...(activeUpstreamInsight ? { insightMarkdown: activeUpstreamInsight } : {}),
          blueprintMarkdown: keptBp,
          blueprintPreserved: true,
          promptBlock: formatWebpageBlueprintPromptBlock(
            keptBp,
            input.title,
            activeUpstreamInsight,
          ),
        };
      }
      return {
        canvasMilestones: [],
        positioning: "",
        sections: [],
        ...(activeUpstreamInsight
          ? {
              insightMarkdown: activeUpstreamInsight,
              promptBlock: formatWebpageBlueprintPromptBlock(
                "",
                input.title,
                activeUpstreamInsight,
              ),
            }
          : {}),
      };
    }

    const hasEffectiveDs = Boolean(input.hasBoundLibraryDesignSystem || canReuseDesignSpec);
    let milestones = sanitizeProcessMilestoneRoles(parsed.canvasMilestones, {
      hasBoundLibraryDesignSystem: hasEffectiveDs,
      dismissedRoles,
      maxMilestones: 3,
    });
    if (canReuseUpstreamOrLocked(upstream?.moodboard, keepUnchangedSiblings)) {
      milestones = milestones.filter((r) => r !== "moodboard");
    }
    if (!input.hydratedInspirationCount && !upstream?.moodboard?.lockedByUser) {
      milestones = milestones.filter((r) => r !== "moodboard");
    }

    const positioning =
      typeof parsed.positioning === "string" ? parsed.positioning.trim().slice(0, 240) : "";
    const sections: WebpagePlannedSection[] = Array.isArray(parsed.sections)
      ? parsed.sections
          .filter(
            (s): s is Record<string, unknown> =>
              Boolean(s) && typeof s === "object" && !Array.isArray(s),
          )
          .slice(0, 8)
          .map((s, idx) => ({
            title:
              typeof s.title === "string" && s.title.trim() ? s.title.trim() : `区块 ${idx + 1}`,
            role: typeof s.role === "string" && s.role.trim() ? s.role.trim() : "section",
            layout: typeof s.layout === "string" ? s.layout.trim().slice(0, 160) : "",
            copyHook: typeof s.copyHook === "string" ? s.copyHook.trim().slice(0, 180) : "",
            ...(typeof s.imagePrompt === "string" && s.imagePrompt.trim()
              ? { imagePrompt: s.imagePrompt.trim().slice(0, 160) }
              : {}),
          }))
      : [];

    const generatedInsight =
      !activeUpstreamInsight &&
      milestones.includes("insight") &&
      typeof parsed.insightMarkdown === "string" &&
      parsed.insightMarkdown.trim()
        ? parsed.insightMarkdown.trim().slice(0, 2400)
        : undefined;
    const effectiveInsight = activeUpstreamInsight ?? generatedInsight;

    const designSpecMarkdown = canReuseDesignSpec
      ? upstream?.designSpec?.markdown.trim()
      : !hasEffectiveDs &&
          (milestones.includes("design-spec") || needsMoodboardDesignResynthesis) &&
          typeof parsed.designSpecMarkdown === "string" &&
          parsed.designSpecMarkdown.trim()
        ? parsed.designSpecMarkdown.trim().slice(0, 3200)
        : undefined;

    const blueprintMarkdown =
      canReuseBlueprint && upstream?.blueprint
        ? upstream.blueprint.markdown.trim()
        : sections.length >= 2
          ? formatWebpageBlueprintMarkdown({
              title: input.title,
              track: input.track,
              designSystemName: input.designSystemName,
              positioning,
              sections,
            })
          : undefined;

    const filteredMilestones = milestones.filter((role) => {
      if (role === "insight") return Boolean(generatedInsight);
      if (role === "design-spec") return Boolean(designSpecMarkdown) && !canReuseDesignSpec;
      if (role === "blueprint") return Boolean(blueprintMarkdown) && !canReuseBlueprint;
      return true;
    });
    if (
      needsMoodboardDesignResynthesis &&
      designSpecMarkdown &&
      !filteredMilestones.includes("design-spec")
    ) {
      filteredMilestones.push("design-spec");
    }

    return {
      canvasMilestones: filteredMilestones,
      positioning,
      sections,
      ...(effectiveInsight ? { insightMarkdown: effectiveInsight } : {}),
      ...(designSpecMarkdown ? { designSpecMarkdown } : {}),
      ...(blueprintMarkdown ? { blueprintMarkdown } : {}),
      ...(canReuseBlueprint ? { blueprintPreserved: true } : {}),
      ...(blueprintMarkdown || effectiveInsight
        ? {
            promptBlock: formatWebpageBlueprintPromptBlock(
              blueprintMarkdown ?? "",
              input.title,
              effectiveInsight,
            ),
          }
        : {}),
    };
  } catch (err) {
    getLogger().warn("loom_webpage.process_planner_fallback", {
      title: input.title,
      error: err instanceof Error ? err.message : String(err),
    });
    if (canReuseBlueprint && upstream?.blueprint) {
      const keptBp = upstream.blueprint.markdown.trim();
      return {
        canvasMilestones: [],
        positioning: "",
        sections: [],
        ...(activeUpstreamInsight ? { insightMarkdown: activeUpstreamInsight } : {}),
        blueprintMarkdown: keptBp,
        blueprintPreserved: true,
        promptBlock: formatWebpageBlueprintPromptBlock(keptBp, input.title, activeUpstreamInsight),
      };
    }
    return {
      canvasMilestones: [],
      positioning: "",
      sections: [],
      ...(activeUpstreamInsight
        ? {
            insightMarkdown: activeUpstreamInsight,
            promptBlock: formatWebpageBlueprintPromptBlock("", input.title, activeUpstreamInsight),
          }
        : {}),
    };
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}

function canReuseUpstreamOrLocked(
  milestone: TargetUpstreamProcessState["moodboard"] | undefined,
  keepUnchangedSiblings: boolean,
): boolean {
  if (!milestone) return false;
  return Boolean(milestone.lockedByUser || keepUnchangedSiblings);
}

export interface OrchestrateWebpageProcessInput
  extends Omit<PlanWebpageProcessInput, "hydratedInspirationCount"> {
  readonly designSystem?: { readonly name: string; readonly markdown: string } | undefined;
  readonly hydratedInspirationImages: ReadonlyArray<{
    readonly image: AgentInputImage;
    readonly label: string;
  }>;
  readonly shouldEmitProcessMilestones: boolean;
  readonly emitMilestone?:
    | ((milestone: ProcessMilestonePayload) => Promise<{ readonly nodeId?: string } | undefined>)
    | undefined;
}

export interface OrchestrateWebpageProcessResult {
  readonly plan: WebpageProcessPlanResult;
  readonly designSystem?: { readonly name: string; readonly markdown: string } | undefined;
  readonly promptBlock?: string | undefined;
  readonly emittedCount: number;
}

/**
 * Unified webpage process-milestone orchestrator shared by Main Chat and Canvas Card jobs
 * so surgical fast-path, causal preservation, `insight` injection, and milestone emission
 * stay 100% consistent across entrypoints.
 */
export async function orchestrateWebpageProcessMilestones(
  input: OrchestrateWebpageProcessInput,
): Promise<OrchestrateWebpageProcessResult> {
  const upstream = input.upstreamProcessState;
  const dismissed = new Set<ProcessArtifactRole>(upstream?.dismissedRoles ?? []);
  const plan = await planWebpageProcessMilestones({
    ...input,
    hydratedInspirationCount: input.hydratedInspirationImages.length,
  });

  let effectiveDesignSystem = input.designSystem;
  const shouldApplySynthesizedDs =
    Boolean(plan.designSpecMarkdown) &&
    !input.hasBoundLibraryDesignSystem &&
    (!effectiveDesignSystem ||
      Boolean(upstream?.moodboard?.lockedByUser && !upstream?.designSpec?.lockedByUser));
  if (shouldApplySynthesizedDs && plan.designSpecMarkdown) {
    effectiveDesignSystem = {
      name: `${input.title} · 视觉规范`,
      markdown: plan.designSpecMarkdown,
    };
  }

  let emittedCount = 0;
  if (
    input.shouldEmitProcessMilestones &&
    input.emitMilestone &&
    plan.canvasMilestones.length > 0
  ) {
    let webInsightId = upstream?.insight?.nodeId;
    if (
      plan.canvasMilestones.includes("insight") &&
      plan.insightMarkdown &&
      !upstream?.insight?.lockedByUser &&
      !dismissed.has("insight")
    ) {
      const res = await input.emitMilestone({
        role: "insight",
        title: `${input.title} · 核心洞察`,
        markdown: plan.insightMarkdown,
        plannedRoles: plan.canvasMilestones,
      });
      if (res?.nodeId) {
        webInsightId = res.nodeId;
        emittedCount += 1;
      }
    }

    let webMoodboardId = upstream?.moodboard?.nodeId;
    if (
      plan.canvasMilestones.includes("moodboard") &&
      !input.hasBoundLibraryDesignSystem &&
      !upstream?.moodboard?.lockedByUser &&
      !dismissed.has("moodboard") &&
      input.hydratedInspirationImages.length > 0
    ) {
      const res = await input.emitMilestone({
        role: "moodboard",
        title: `风格参考 · ${input.title}`,
        images: input.hydratedInspirationImages.slice(0, 3),
        plannedRoles: plan.canvasMilestones,
      });
      if (res?.nodeId) {
        webMoodboardId = res.nodeId;
        emittedCount += 1;
      }
    }

    if (
      plan.canvasMilestones.includes("design-spec") &&
      !input.hasBoundLibraryDesignSystem &&
      !upstream?.designSpec?.lockedByUser &&
      !dismissed.has("design-spec") &&
      plan.designSpecMarkdown
    ) {
      const res = await input.emitMilestone({
        role: "design-spec",
        title: `${input.title} · 视觉规范`,
        markdown: plan.designSpecMarkdown,
        ...(webMoodboardId ? { derivedFromNodeId: webMoodboardId } : {}),
        plannedRoles: plan.canvasMilestones,
      });
      if (res?.nodeId) emittedCount += 1;
    }

    if (
      plan.canvasMilestones.includes("blueprint") &&
      !plan.blueprintPreserved &&
      plan.blueprintMarkdown &&
      !upstream?.blueprint?.lockedByUser &&
      !dismissed.has("blueprint")
    ) {
      const res = await input.emitMilestone({
        role: "blueprint",
        title: `${input.title} · 网页架构蓝图`,
        markdown: plan.blueprintMarkdown,
        ...(webInsightId ? { derivedFromNodeId: webInsightId } : {}),
        plannedRoles: plan.canvasMilestones,
      });
      if (res?.nodeId) emittedCount += 1;
    }
  }

  return {
    plan,
    ...(effectiveDesignSystem ? { designSystem: effectiveDesignSystem } : {}),
    ...(plan.promptBlock ? { promptBlock: plan.promptBlock } : {}),
    emittedCount,
  };
}
