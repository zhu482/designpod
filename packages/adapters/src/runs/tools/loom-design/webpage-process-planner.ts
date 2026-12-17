import { randomUUID } from "node:crypto";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { getLogger } from "@designpod/logging";
import type { DesignSystemDepth } from "@designpod/canvas-contracts/design-system";
import type { WebpageTrack } from "@designpod/studio-engine/web-design";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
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
const WEBPAGE_VISION_PROCESS_TIMEOUT_MS = 95_000;

export interface WebpageHeroImageSlot {
  readonly prompt: string;
  readonly aspectRatio: string;
  readonly bgHex?: string | undefined;
  readonly treatment?: "borderless-feathered" | "full-bleed-editorial" | "framed-card" | undefined;
}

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
  readonly heroImageSlot?: WebpageHeroImageSlot | undefined;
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
  readonly designBrief?: string | undefined;
  readonly requirePlanForPause?: boolean | undefined;
  readonly existingHtml?: string | undefined;
  readonly editMode?: string | undefined;
  readonly track?: WebpageTrack | undefined;
  readonly resolvedDesignSystemDepth?: DesignSystemDepth | undefined;
  readonly hasBoundLibraryDesignSystem: boolean;
  readonly designSystemName?: string | undefined;
  readonly hydratedInspirationCount?: number | undefined;
  readonly referenceImages?: readonly AgentInputImage[] | undefined;
  readonly allowVisionInput?: boolean | undefined;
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
  readonly designBrief?: string | undefined;
  readonly requirePlanForPause?: boolean | undefined;
  readonly existingHtml?: string | undefined;
  readonly editMode?: string | undefined;
  readonly resolvedDesignSystemDepth?: DesignSystemDepth | undefined;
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
  // Route A (`depth: "full"`) complete design systems already carry full multi-act architecture
  // and native motion scripts — never launch a competing 45-95s blind planner unless the user
  // explicitly requested pause-for-confirmation or edited upstream process cards.
  if (
    input.resolvedDesignSystemDepth === "full" &&
    !input.requirePlanForPause &&
    !upstream?.hasAnyUserModification
  ) {
    return true;
  }
  // When the main assistant already authored a structured `design_brief`, do not launch a
  // second blind planner LLM to invent a competing blueprint unless pause-for-confirmation or
  // user-modified upstream process cards explicitly require planning.
  if (
    !input.requirePlanForPause &&
    !upstream?.hasAnyUserModification &&
    !upstream?.hasAnyProcessNodes &&
    (input.designBrief?.trim().length ?? 0) >= 120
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
  "You are a Principal Product & Visual Systems Architect planning the visual fidelity spec, layout blueprint, and optional hero image slot BEFORE streaming HTML. You have NO tools.",
  "Output ONLY one crisp JSON object and nothing else (no markdown fences, no commentary):",
  '{"canvasMilestones":["insight"|"moodboard"|"design-spec"|"blueprint"],"positioning":string,"sections":[{"title":string,"role":string,"layout":string,"copyHook":string,"imagePrompt":string}],"heroImageSlot":{"prompt":string,"aspectRatio":"3:4"|"2:3"|"16:9"|"4:3"|"1:1","bgHex":string,"treatment":"borderless-feathered"|"full-bleed-editorial"|"framed-card"}|null,"insightMarkdown":string,"designSpecMarkdown":string}',
  PROCESS_ARTIFACT_SURFACING_CHARTER,
  "Webpage & App UI visual fidelity discipline:",
  "- When `hasBoundLibraryDesignSystem=true`: NEVER include `moodboard` or `design-spec` in `canvasMilestones`, and leave `designSpecMarkdown` empty (avoid duplicate color specs colliding with the bound Brand Design System card!).",
  "- When `hasReferenceImages=true` AND `hasBoundLibraryDesignSystem=false`: STARE DIRECTLY AT THE ATTACHED REFERENCE IMAGE(S) and extract a pixel-accurate `designSpecMarkdown` (`# Visual Fidelity DESIGN.md`, <= 35 lines) grounded in what you actually see: (1) exact canvas background hex & surface polarity; (2) exact card materiality (e.g., borderless luminous pastel radial washes vs 1px dark hairline panels vs floating transparent liquid-glass circles directly over photography — NEVER invent muddy gray outer dock boxes); (3) hero visual integration (borderless radial-feathered portrait on canvas with 1px leader pins vs full-bleed edge-to-edge photo vs no photo); (4) KPI numeral alignment & scale (left-aligned display numerals vs right-aligned table numbers); (5) micro-chart stroke delicacy (1.25px curves/pulses vs heavy bars); (6) an explicit 'Do NOT invent' list of elements absent in the reference (e.g., no unrequested CRUD data tables, checkbox bulk bars, or solid green CTA buttons).",
  "- `heroImageSlot`: When the planned App/Webpage genuinely features a hero photograph, portrait, editorial artwork, or full-bleed mobile background (e.g., wellness portrait, spatial audio backdrop, editorial hero), output ONE clean English photography prompt in `heroImageSlot` (zero text, zero UI chrome, matching `aspectRatio` and `bgHex`) so the pipeline generates the real image BEFORE HTML layout. For pure data/admin consoles without photography, set `heroImageSlot: null`.",
  "- When the prompt is a tiny single-screen widget/404/modal/badge tweak or local patch, set `canvasMilestones: []`, `heroImageSlot: null`, and keep `sections` minimal (1–2).",
  "- For a real multi-section landing page, showcase, or software/App workbench, plan 3–7 coherent zones (`sections[]`) matching the reference's real structure (never generic '3-column feature cards' or unrequested CRUD tables!).",
  "- Only include `insightMarkdown` (`# 核心洞察提炼`, 3–5 bullets) when distilling long >=900-char source material.",
  "- Language lock: Write `positioning`, `sections[].title`, `sections[].layout`, `sections[].copyHook`, and `insightMarkdown` STRICTLY in the same language as the user's request (when the user writes in Chinese, write crisp natural Chinese — NEVER drift into English even if a bound design system is in English). Keep ONLY `imagePrompt` and `heroImageSlot.prompt` in concise English photography terms.",
].join("\n");

const VALID_HERO_ASPECTS = new Set(["3:4", "2:3", "16:9", "4:3", "1:1", "3:2", "9:16"]);
const VALID_HERO_TREATMENTS = new Set([
  "borderless-feathered",
  "full-bleed-editorial",
  "framed-card",
]);

function trimCleanly(raw: string, maxChars: number): string {
  const clean = raw.trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const sentenceBreak = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf("；"),
    slice.lastIndexOf(". "),
    slice.lastIndexOf("; "),
  );
  if (sentenceBreak >= Math.floor(maxChars * 0.6)) {
    return slice.slice(0, sentenceBreak + 1).trim();
  }
  const spaceBreak = slice.lastIndexOf(" ");
  if (spaceBreak >= Math.floor(maxChars * 0.7) && /[A-Za-z0-9]$/.test(slice)) {
    return `${slice.slice(0, spaceBreak).trimEnd()}…`;
  }
  return `${slice.trimEnd()}…`;
}

function parseHeroImageSlot(raw: unknown): WebpageHeroImageSlot | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const prompt = typeof obj.prompt === "string" ? obj.prompt.trim().slice(0, 600) : "";
  if (prompt.length < 12) return undefined;
  const rawAspect = typeof obj.aspectRatio === "string" ? obj.aspectRatio.trim() : "3:4";
  const aspectRatio = VALID_HERO_ASPECTS.has(rawAspect) ? rawAspect : "3:4";
  const rawBg = typeof obj.bgHex === "string" ? obj.bgHex.trim() : "";
  const bgHex = /^#[0-9a-f]{6}$/i.test(rawBg) ? rawBg : undefined;
  const rawTreat = typeof obj.treatment === "string" ? obj.treatment.trim() : "";
  const treatment = VALID_HERO_TREATMENTS.has(rawTreat)
    ? (rawTreat as WebpageHeroImageSlot["treatment"])
    : undefined;
  return {
    prompt,
    aspectRatio,
    ...(bgHex ? { bgHex } : {}),
    ...(treatment ? { treatment } : {}),
  };
}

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
      "按上述区块顺序、版式结构与信息钩子流式输出整站 HTML（如与用户本轮明确要求冲突，以用户要求为准）。",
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
  const plannerTimeoutMs =
    input.allowVisionInput !== false && (input.referenceImages?.length ?? 0) > 0
      ? WEBPAGE_VISION_PROCESS_TIMEOUT_MS
      : WEBPAGE_PROCESS_TIMEOUT_MS;
  const timeout = setTimeout(() => controller.abort(), plannerTimeoutMs);

  const effectiveModel: AgentRunModel =
    (input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel) ||
    (input.runModel.reasoning &&
      input.runModel.thinkingLevel &&
      input.runModel.thinkingLevel !== "off" &&
      input.runModel.thinkingLevel !== "minimal" &&
      input.runModel.thinkingLevel !== "low")
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;

  const rawRefImages =
    input.allowVisionInput !== false ? (input.referenceImages ?? []).slice(0, 2) : [];
  const normalizedRefImages: AgentInputImage[] = [];
  for (const img of rawRefImages) {
    try {
      const normalized = await normalizeReferenceImageForModel(img.data, img.mimeType, 1024);
      const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
      normalizedRefImages.push({
        name: img.name.replace(/\.(webp|gif)$/i, `.${ext}`),
        mimeType: normalized.mimeType,
        data: normalized.data,
      });
    } catch {
      if (img.data.byteLength > 0) {
        normalizedRefImages.push(img);
      }
    }
  }

  const plannerPromptParts = [
    `Webpage title: ${input.title}`,
    `Track: ${input.track ?? "auto"}`,
    `hasBoundLibraryDesignSystem: ${input.hasBoundLibraryDesignSystem ? "true" : "false"}${input.designSystemName ? ` (${input.designSystemName})` : ""}`,
    `hasReferenceImages: ${normalizedRefImages.length > 0 ? `true (${normalizedRefImages.length} attached — inspect carefully!)` : "false"}`,
    `hydratedInspirationCount: ${input.hydratedInspirationCount ?? normalizedRefImages.length}`,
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

  const runPlannerPass = async (withImages: readonly AgentInputImage[]): Promise<string> => {
    const passRunId = withImages.length > 0 ? runId : `${runId}-textfallback`;
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime!.run(
      {
        botId: input.botId,
        threadId: passRunId,
        runId: passRunId,
        model: effectiveModel,
        instructions: WEBPAGE_PROCESS_INSTRUCTIONS,
        prompt: plannerPrompt,
        ...(withImages.length > 0 ? { currentTurnImages: [...withImages] } : {}),
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: passRunId,
        traceId: input.traceId ?? passRunId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId: passRunId,
        signal: controller.signal,
      },
    )) {
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    return (doneText ?? chunks.join("")).trim();
  };

  try {
    let rawPlannerText = "";
    try {
      rawPlannerText = await runPlannerPass(normalizedRefImages);
    } catch (visionErr) {
      if (normalizedRefImages.length > 0 && !controller.signal.aborted) {
        rawPlannerText = await runPlannerPass([]);
      } else {
        throw visionErr;
      }
    }

    let parsed = extractJsonPayload(rawPlannerText);
    if (!parsed && normalizedRefImages.length > 0 && !controller.signal.aborted) {
      const retryText = await runPlannerPass([]);
      parsed = extractJsonPayload(retryText);
    }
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
      typeof parsed.positioning === "string" ? trimCleanly(parsed.positioning, 400) : "";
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
            layout: typeof s.layout === "string" ? trimCleanly(s.layout, 360) : "",
            copyHook: typeof s.copyHook === "string" ? trimCleanly(s.copyHook, 300) : "",
            ...(typeof s.imagePrompt === "string" && s.imagePrompt.trim()
              ? { imagePrompt: trimCleanly(s.imagePrompt, 420) }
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
          (milestones.includes("design-spec") ||
            needsMoodboardDesignResynthesis ||
            normalizedRefImages.length > 0) &&
          typeof parsed.designSpecMarkdown === "string" &&
          parsed.designSpecMarkdown.trim()
        ? parsed.designSpecMarkdown.trim().slice(0, 3600)
        : undefined;
    const heroImageSlot = parseHeroImageSlot(parsed.heroImageSlot);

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
      ...(heroImageSlot ? { heroImageSlot } : {}),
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
  readonly heroImageSlot?: WebpageHeroImageSlot | undefined;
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
  const combinedRefImages: AgentInputImage[] = [];
  const seenImgNames = new Set<string>();
  const pushRefImg = (img: AgentInputImage | undefined): void => {
    if (!img || img.data.byteLength === 0 || combinedRefImages.length >= 2) return;
    const key = `${img.name}:${img.data.byteLength}`;
    if (seenImgNames.has(key)) return;
    seenImgNames.add(key);
    combinedRefImages.push(img);
  };
  for (const img of input.referenceImages ?? []) pushRefImg(img);
  for (const entry of input.hydratedInspirationImages) pushRefImg(entry.image);

  const plan = await planWebpageProcessMilestones({
    ...input,
    hydratedInspirationCount: Math.max(
      input.hydratedInspirationImages.length,
      combinedRefImages.length,
    ),
    ...(combinedRefImages.length > 0 ? { referenceImages: combinedRefImages } : {}),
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
    ...(plan.heroImageSlot ? { heroImageSlot: plan.heroImageSlot } : {}),
    ...(plan.promptBlock ? { promptBlock: plan.promptBlock } : {}),
    emittedCount,
  };
}
