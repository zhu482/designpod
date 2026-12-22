import type {
  LoomWorkflowEdge,
  LoomWorkflowNode,
} from "@designpod/canvas-contracts/workflow-graph";
import {
  normalizeWorkflowApprovalQuestions,
  WORKFLOW_ARTIFACT_BATCH_MAX,
  WORKFLOW_ARTIFACT_BATCH_MIN,
} from "@designpod/canvas-contracts/workflow-graph";
import {
  normalizeWorkflowScheduleFreq,
  WORKFLOW_APPROVAL_MODES,
  WORKFLOW_APPROVAL_QUESTION_TYPES,
  WORKFLOW_ARTIFACT_COUNT_MODES,
  WORKFLOW_ARTIFACT_KINDS,
  WORKFLOW_BROWSER_ACTIONS,
  WORKFLOW_DETAIL_LEVELS,
  WORKFLOW_IMAGE_ASPECTS,
  WORKFLOW_IMAGE_BACKGROUNDS,
  WORKFLOW_IMAGE_RESOLUTIONS,
  WORKFLOW_LLM_EXECUTION_MODES,
  WORKFLOW_NOTIFY_TARGETS,
  WORKFLOW_REASONING_LEVELS,
  WORKFLOW_REFERENCE_STRATEGIES,
  WORKFLOW_TRIGGER_TYPES,
  WORKFLOW_VIDEO_ASPECTS,
  WORKFLOW_VIDEO_LENGTHS,
} from "@designpod/canvas-contracts/workflow-node-specs";
import { findBackEdgeIds } from "@designpod/studio-engine/workflows/workflow-runner";

export interface WorkflowLintIssue {
  readonly nodeId: string;
  readonly field: string;
  readonly message: string;
  readonly suggestion?: string | undefined;
}

export interface WorkflowLintEnvironment {
  readonly currentWorkflowId?: string | undefined;
  readonly savedWorkflowIds?: ReadonlySet<string> | undefined;
  readonly assetIds?: ReadonlySet<string> | undefined;
  readonly channelIds?: ReadonlySet<string> | undefined;
  readonly agentIds?: ReadonlySet<string> | undefined;
  readonly imageModelIds?: ReadonlySet<string> | undefined;
  readonly videoModelIds?: ReadonlySet<string> | undefined;
  readonly installedSkills?: ReadonlySet<string> | undefined;
}

export interface WorkflowLintResult {
  readonly nodes: LoomWorkflowNode[];
  readonly errors: WorkflowLintIssue[];
  readonly warnings: string[];
  readonly autoFixes: string[];
}

const TEMPLATE_NODE_OUTPUT_RE = /\{\{\s*([a-zA-Z0-9_-]+)\.output\s*\}\}/g;
const TEMPLATE_ANY_RE = /\{\{[^}]+\}\}/;
const HTTP_URL_RE = /^https?:\/\/.+/i;

const TRIGGER_TYPE_SET = new Set<string>(WORKFLOW_TRIGGER_TYPES);
const LLM_MODE_SET = new Set<string>(WORKFLOW_LLM_EXECUTION_MODES);
const REASONING_SET = new Set<string>(WORKFLOW_REASONING_LEVELS);
const APPROVAL_MODE_SET = new Set<string>(WORKFLOW_APPROVAL_MODES);
const APPROVAL_TYPE_SET = new Set<string>(WORKFLOW_APPROVAL_QUESTION_TYPES);
const ARTIFACT_KIND_SET = new Set<string>(WORKFLOW_ARTIFACT_KINDS);
const COUNT_MODE_SET = new Set<string>(WORKFLOW_ARTIFACT_COUNT_MODES);
const REF_STRATEGY_SET = new Set<string>(WORKFLOW_REFERENCE_STRATEGIES);
const DETAIL_LEVEL_SET = new Set<string>(WORKFLOW_DETAIL_LEVELS);
const IMAGE_ASPECT_SET = new Set<string>(WORKFLOW_IMAGE_ASPECTS);
const VIDEO_ASPECT_SET = new Set<string>(WORKFLOW_VIDEO_ASPECTS);
const IMAGE_RES_SET = new Set<string>(WORKFLOW_IMAGE_RESOLUTIONS);
const IMAGE_BG_SET = new Set<string>(WORKFLOW_IMAGE_BACKGROUNDS);
const VIDEO_LENGTH_SET = new Set<number>(WORKFLOW_VIDEO_LENGTHS);
const NOTIFY_TARGET_SET = new Set<string>(WORKFLOW_NOTIFY_TARGETS);
const BROWSER_ACTION_SET = new Set<string>(WORKFLOW_BROWSER_ACTIONS);

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function collectStringFields(config: Readonly<Record<string, unknown>>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [key, val] of Object.entries(config)) {
    if (typeof val === "string" && val.trim()) {
      out.push([key, val]);
    }
  }
  return out;
}

function normalizeNodeConfig(node: LoomWorkflowNode, autoFixes: string[]): LoomWorkflowNode {
  let kind = node.kind;
  const config: Record<string, unknown> = { ...node.config };

  if (kind === "media") {
    kind = "artifact";
    const inferredKind =
      nonEmptyString(config.kind) ||
      nonEmptyString(config.mediaType) ||
      (config.length !== undefined || config.duration !== undefined ? "video" : "image");
    config.kind = ARTIFACT_KIND_SET.has(inferredKind) ? inferredKind : "image";
    autoFixes.push(
      `Normalized legacy media node "${node.id}" to artifact(kind="${String(config.kind)}").`,
    );
  }

  if (kind === "trigger" && typeof config.scheduleFreq === "string" && config.scheduleFreq.trim()) {
    const normalized = normalizeWorkflowScheduleFreq(config.scheduleFreq);
    if (normalized && normalized !== config.scheduleFreq) {
      config.scheduleFreq = normalized;
      autoFixes.push(`Normalized trigger "${node.id}" scheduleFreq to "${normalized}".`);
    }
  }

  if (kind === "artifact") {
    if (config.designSystemId === undefined && typeof config.design_system_id === "string") {
      config.designSystemId = config.design_system_id;
      delete config.design_system_id;
      autoFixes.push(`Normalized artifact "${node.id}" design_system_id to designSystemId.`);
    }
    if (config.referenceStrategy === undefined && typeof config.reference_strategy === "string") {
      config.referenceStrategy = config.reference_strategy;
      delete config.reference_strategy;
      autoFixes.push(`Normalized artifact "${node.id}" reference_strategy to referenceStrategy.`);
    }
  }

  if (kind === "notify" && nonEmptyString(config.target) === "workspace") {
    config.target = "notify";
    autoFixes.push(`Normalized notify "${node.id}" legacy target="workspace" to "notify".`);
  }

  if (
    kind === "subworkflow" &&
    !nonEmptyString(config.inputTemplate) &&
    nonEmptyString(config.triggerInput)
  ) {
    config.inputTemplate = nonEmptyString(config.triggerInput);
    autoFixes.push(`Normalized subworkflow "${node.id}" triggerInput to inputTemplate.`);
  }

  return { ...node, kind, config };
}

function buildUpstreamAncestorsMap(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): Map<string, Set<string>> {
  const backEdges = findBackEdgeIds(nodes, edges);
  const parents = new Map<string, string[]>();
  for (const node of nodes) parents.set(node.id, []);
  for (const edge of edges) {
    if (backEdges.has(edge.id)) continue;
    parents.get(edge.target)?.push(edge.source);
  }

  const ancestors = new Map<string, Set<string>>();
  const visit = (id: string, stack: Set<string>): Set<string> => {
    const cached = ancestors.get(id);
    if (cached) return cached;
    const set = new Set<string>();
    if (stack.has(id)) return set;
    stack.add(id);
    for (const parentId of parents.get(id) ?? []) {
      set.add(parentId);
      for (const grand of visit(parentId, stack)) {
        set.add(grand);
      }
    }
    stack.delete(id);
    ancestors.set(id, set);
    return set;
  };
  for (const node of nodes) {
    visit(node.id, new Set());
  }
  return ancestors;
}

/**
 * Static pre-save compiler for Loom workflows.
 * Performs safe deterministic normalizations first, then validates template variable
 * reachability, per-node field enums/required fields (from WORKFLOW_NODE_SPECS),
 * condition branch completeness, and real workspace resource IDs.
 */
export function lintAndNormalizeWorkflowGraph(
  rawNodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
  env: WorkflowLintEnvironment = {},
): WorkflowLintResult {
  const autoFixes: string[] = [];
  const errors: WorkflowLintIssue[] = [];
  const warnings: string[] = [];

  const nodes = rawNodes.map((n) => normalizeNodeConfig(n, autoFixes));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const ancestorsByNode = buildUpstreamAncestorsMap(nodes, edges);

  const incomingCount = new Map<string, number>();
  const outgoingEdges = new Map<string, LoomWorkflowEdge[]>();
  for (const node of nodes) {
    incomingCount.set(node.id, 0);
    outgoingEdges.set(node.id, []);
  }
  for (const edge of edges) {
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    outgoingEdges.get(edge.source)?.push(edge);
  }

  for (const node of nodes) {
    const cfg = node.config;
    const upstreamSet = ancestorsByNode.get(node.id) ?? new Set<string>();
    const upstreamList = Array.from(upstreamSet);

    // 1. Validate all {{nodeId.output}} template references across string config fields
    for (const [field, value] of collectStringFields(cfg)) {
      TEMPLATE_NODE_OUTPUT_RE.lastIndex = 0;
      let match = TEMPLATE_NODE_OUTPUT_RE.exec(value);
      while (match !== null) {
        const refId = match[1] ?? "";
        if (!nodeById.has(refId)) {
          errors.push({
            nodeId: node.id,
            field,
            message: `Template reference "{{${refId}.output}}" points to unknown node "${refId}".`,
            suggestion:
              upstreamList.length > 0
                ? `Use {{input}} or one of the real upstream node IDs: ${upstreamList.join(", ")}.`
                : "Use {{input}} or connect an upstream node first.",
          });
        } else if (!upstreamSet.has(refId)) {
          errors.push({
            nodeId: node.id,
            field,
            message: `Template reference "{{${refId}.output}}" points to "${refId}", which is not upstream of "${node.id}" and will resolve empty at runtime.`,
            suggestion:
              upstreamList.length > 0
                ? `Connect "${refId}" -> "${node.id}" or reference an actual upstream node: ${upstreamList.join(", ")}.`
                : `Connect "${refId}" -> "${node.id}" or use {{input}}.`,
          });
        }
        match = TEMPLATE_NODE_OUTPUT_RE.exec(value);
      }
    }

    // 2. Disconnected executable node warning
    if (
      nodes.length > 1 &&
      node.kind !== "trigger" &&
      node.kind !== "asset" &&
      node.kind !== "note" &&
      (incomingCount.get(node.id) ?? 0) === 0
    ) {
      warnings.push(
        `Node "${node.title}" (${node.id}) has no incoming edge and will not receive upstream input.`,
      );
    }

    // 3. Per-node schema, enum, and real workspace resource validation
    switch (node.kind) {
      case "trigger": {
        const triggerType = nonEmptyString(cfg.triggerType) || "manual";
        if (!TRIGGER_TYPE_SET.has(triggerType)) {
          errors.push({
            nodeId: node.id,
            field: "triggerType",
            message: `Invalid triggerType "${triggerType}".`,
            suggestion: `Use one of: ${WORKFLOW_TRIGGER_TYPES.join(", ")}.`,
          });
        }
        if (triggerType === "schedule" && cfg.scheduleFreq !== undefined) {
          const parsedFreq = normalizeWorkflowScheduleFreq(cfg.scheduleFreq);
          if (!parsedFreq) {
            errors.push({
              nodeId: node.id,
              field: "scheduleFreq",
              message: `Invalid scheduleFreq "${String(cfg.scheduleFreq)}".`,
              suggestion: "Use one of: daily, weekly, monthly, hourly, once, cron.",
            });
          }
        }
        break;
      }

      case "asset": {
        if (Array.isArray(cfg.assetIds) && env.assetIds) {
          for (const rawId of cfg.assetIds) {
            const id = nonEmptyString(rawId);
            if (id && !env.assetIds.has(id)) {
              errors.push({
                nodeId: node.id,
                field: "assetIds",
                message: `Asset ID "${id}" does not exist in Personal Asset Library.`,
                suggestion:
                  "Never fabricate assetIds; query capabilities or loom_library(search) for real IDs, or put inline rules in config.text.",
              });
            }
          }
        }
        break;
      }

      case "llm": {
        const executionMode = nonEmptyString(cfg.executionMode) || "model";
        if (!LLM_MODE_SET.has(executionMode)) {
          errors.push({
            nodeId: node.id,
            field: "executionMode",
            message: `Invalid executionMode "${executionMode}".`,
            suggestion: `Use one of: ${WORKFLOW_LLM_EXECUTION_MODES.join(", ")}.`,
          });
        }
        if (cfg.reasoning !== undefined && nonEmptyString(cfg.reasoning)) {
          const reasoning = nonEmptyString(cfg.reasoning);
          if (!REASONING_SET.has(reasoning)) {
            errors.push({
              nodeId: node.id,
              field: "reasoning",
              message: `Invalid reasoning level "${reasoning}".`,
              suggestion: `Use one of: ${WORKFLOW_REASONING_LEVELS.join(", ")}.`,
            });
          }
        }
        const agentId = nonEmptyString(cfg.agentId);
        if (agentId && agentId !== "default" && env.agentIds && env.agentIds.size > 0) {
          if (!env.agentIds.has(agentId)) {
            errors.push({
              nodeId: node.id,
              field: "agentId",
              message: `Assistant ID "${agentId}" was not found in this workspace.`,
              suggestion: `Pick from capabilities.availableAgents (${Array.from(env.agentIds).slice(0, 5).join(", ")}) or omit agentId.`,
            });
          }
        }
        if (Array.isArray(cfg.assetIds) && env.assetIds) {
          for (const rawId of cfg.assetIds) {
            const id = nonEmptyString(rawId);
            if (id && !env.assetIds.has(id)) {
              errors.push({
                nodeId: node.id,
                field: "assetIds",
                message: `Asset ID "${id}" does not exist in Personal Asset Library.`,
                suggestion: "Remove invalid assetIds or query real IDs from loom_library(search).",
              });
            }
          }
        }
        if (Array.isArray(cfg.skills) && env.installedSkills && env.installedSkills.size > 0) {
          for (const rawSkill of cfg.skills) {
            const name = nonEmptyString(rawSkill);
            if (name && !env.installedSkills.has(name.toLowerCase())) {
              warnings.push(
                `LLM node "${node.title}" (${node.id}) references skill "${name}" which is not currently installed.`,
              );
            }
          }
        }
        const directDownstream = (outgoingEdges.get(node.id) ?? [])
          .map((e) => nodeById.get(e.target))
          .filter((n): n is LoomWorkflowNode => Boolean(n));
        const feedsStructuredConsumer = directDownstream.some(
          (target) =>
            target.kind === "condition" ||
            (target.kind === "artifact" && nonEmptyString(target.config.countMode) === "auto"),
        );
        if (feedsStructuredConsumer && nonEmptyString(cfg.prompt).length < 35) {
          warnings.push(
            `LLM node "${node.title}" (${node.id}) feeds a condition or auto-batch artifact with a very brief prompt. Add an explicit structured output contract (numbered sections or pass/revise verdict) so downstream routing stays reliable.`,
          );
        }
        break;
      }

      case "condition": {
        if (cfg.reasoning !== undefined && nonEmptyString(cfg.reasoning)) {
          const reasoning = nonEmptyString(cfg.reasoning);
          if (!REASONING_SET.has(reasoning)) {
            errors.push({
              nodeId: node.id,
              field: "reasoning",
              message: `Invalid reasoning level "${reasoning}".`,
              suggestion: `Use one of: ${WORKFLOW_REASONING_LEVELS.join(", ")}.`,
            });
          }
        }
        if (cfg.maxLoops !== undefined) {
          const n = Number(cfg.maxLoops);
          if (!Number.isFinite(n) || n < 1 || n > 5) {
            errors.push({
              nodeId: node.id,
              field: "maxLoops",
              message: `Invalid maxLoops "${String(cfg.maxLoops)}".`,
              suggestion: "Set maxLoops to an integer between 1 and 5.",
            });
          }
        }
        const out = outgoingEdges.get(node.id) ?? [];
        const wiredBranches = new Set(out.map((e) => nonEmptyString(e.branch)).filter(Boolean));
        if (Array.isArray(cfg.routes)) {
          const routeIds = cfg.routes
            .map((r) =>
              r && typeof r === "object" ? nonEmptyString((r as { id?: unknown }).id) : "",
            )
            .filter(Boolean);
          if (routeIds.length < 2) {
            errors.push({
              nodeId: node.id,
              field: "routes",
              message: `Condition node "${node.title}" defines fewer than 2 valid routes.`,
              suggestion:
                'Provide at least 2 routes like [{ id: "yes", label: "通过" }, { id: "no", label: "退回" }].',
            });
          } else {
            const missingRoutes = routeIds.filter((id) => !wiredBranches.has(id));
            if (missingRoutes.length > 0) {
              errors.push({
                nodeId: node.id,
                field: "routes",
                message: `Condition node "${node.title}" declares route(s) [${missingRoutes.join(", ")}] with no matching outgoing edge.`,
                suggestion: `Add outgoing edge(s) from "${node.id}" with branch matching each route id, or remove unused routes.`,
              });
            }
          }
        }
        break;
      }

      case "approval": {
        const mode = nonEmptyString(cfg.mode) || "ai";
        if (!APPROVAL_MODE_SET.has(mode)) {
          errors.push({
            nodeId: node.id,
            field: "mode",
            message: `Invalid approval mode "${mode}".`,
            suggestion: `Use one of: ${WORKFLOW_APPROVAL_MODES.join(", ")}.`,
          });
        }
        if (Array.isArray(cfg.allowedTypes)) {
          for (const item of cfg.allowedTypes) {
            const t = nonEmptyString(item);
            if (t && !APPROVAL_TYPE_SET.has(t)) {
              errors.push({
                nodeId: node.id,
                field: "allowedTypes",
                message: `Invalid approval question type "${t}".`,
                suggestion: `Use only: ${WORKFLOW_APPROVAL_QUESTION_TYPES.join(", ")}.`,
              });
            }
          }
        }
        if (mode === "custom") {
          const validQuestions = normalizeWorkflowApprovalQuestions(cfg.questions);
          if (validQuestions.length === 0) {
            errors.push({
              nodeId: node.id,
              field: "questions",
              message: `Approval node "${node.title}" uses mode="custom" without any valid questions.`,
              suggestion:
                'Provide non-empty questions [{ id, title, type: "single"|"multiple"|"text", options: [...] }] or switch to mode="ai".',
            });
          }
        }
        break;
      }

      case "artifact": {
        const artifactKind = nonEmptyString(cfg.kind);
        if (!artifactKind || !ARTIFACT_KIND_SET.has(artifactKind)) {
          errors.push({
            nodeId: node.id,
            field: "kind",
            message: `Artifact node "${node.title}" has missing or invalid kind "${artifactKind}".`,
            suggestion: `Set config.kind to one of: ${WORKFLOW_ARTIFACT_KINDS.join(", ")}.`,
          });
        }
        if (cfg.countMode !== undefined) {
          const countMode = nonEmptyString(cfg.countMode);
          if (!COUNT_MODE_SET.has(countMode)) {
            errors.push({
              nodeId: node.id,
              field: "countMode",
              message: `Invalid countMode "${countMode}".`,
              suggestion: `Use one of: ${WORKFLOW_ARTIFACT_COUNT_MODES.join(", ")}.`,
            });
          }
        }
        for (const numField of ["count", "maxCount"] as const) {
          if (cfg[numField] !== undefined && cfg[numField] !== "auto") {
            const val = Number(cfg[numField]);
            if (
              !Number.isFinite(val) ||
              val < WORKFLOW_ARTIFACT_BATCH_MIN ||
              val > WORKFLOW_ARTIFACT_BATCH_MAX
            ) {
              errors.push({
                nodeId: node.id,
                field: numField,
                message: `Invalid ${numField} "${String(cfg[numField])}".`,
                suggestion: `Set ${numField} between ${WORKFLOW_ARTIFACT_BATCH_MIN} and ${WORKFLOW_ARTIFACT_BATCH_MAX}.`,
              });
            }
          }
        }
        if (cfg.referenceStrategy !== undefined && nonEmptyString(cfg.referenceStrategy)) {
          const strategy = nonEmptyString(cfg.referenceStrategy).toLowerCase();
          if (!REF_STRATEGY_SET.has(strategy)) {
            errors.push({
              nodeId: node.id,
              field: "referenceStrategy",
              message: `Invalid referenceStrategy "${strategy}".`,
              suggestion: `Use one of: ${WORKFLOW_REFERENCE_STRATEGIES.join(", ")}.`,
            });
          }
        }
        if (cfg.detailLevel !== undefined && nonEmptyString(cfg.detailLevel)) {
          const detail = nonEmptyString(cfg.detailLevel);
          if (!DETAIL_LEVEL_SET.has(detail)) {
            errors.push({
              nodeId: node.id,
              field: "detailLevel",
              message: `Invalid detailLevel "${detail}".`,
              suggestion: `Use one of: ${WORKFLOW_DETAIL_LEVELS.join(", ")}.`,
            });
          }
        }
        if (artifactKind === "image") {
          const aspect = nonEmptyString(cfg.aspect);
          if (aspect && !IMAGE_ASPECT_SET.has(aspect)) {
            errors.push({
              nodeId: node.id,
              field: "aspect",
              message: `Invalid image aspect ratio "${aspect}".`,
              suggestion: `Use one of: ${WORKFLOW_IMAGE_ASPECTS.join(", ")}.`,
            });
          }
          const res = nonEmptyString(cfg.resolution);
          if (res && !IMAGE_RES_SET.has(res)) {
            errors.push({
              nodeId: node.id,
              field: "resolution",
              message: `Invalid image resolution "${res}".`,
              suggestion: `Use one of: ${WORKFLOW_IMAGE_RESOLUTIONS.join(", ")}.`,
            });
          }
          const bg = nonEmptyString(cfg.background);
          if (bg && !IMAGE_BG_SET.has(bg)) {
            errors.push({
              nodeId: node.id,
              field: "background",
              message: `Invalid image background "${bg}".`,
              suggestion: `Use one of: ${WORKFLOW_IMAGE_BACKGROUNDS.join(", ")}.`,
            });
          }
          const modelId = nonEmptyString(cfg.model);
          if (
            modelId &&
            env.imageModelIds &&
            env.imageModelIds.size > 0 &&
            !env.imageModelIds.has(modelId)
          ) {
            errors.push({
              nodeId: node.id,
              field: "model",
              message: `Image model "${modelId}" is not configured in this workspace.`,
              suggestion: `Pick one of [${Array.from(env.imageModelIds).slice(0, 8).join(", ")}] or omit config.model to use the workspace default.`,
            });
          }
        }
        if (artifactKind === "video") {
          const aspect = nonEmptyString(cfg.aspect);
          if (aspect && !VIDEO_ASPECT_SET.has(aspect)) {
            errors.push({
              nodeId: node.id,
              field: "aspect",
              message: `Invalid video aspect ratio "${aspect}".`,
              suggestion: `Use one of: ${WORKFLOW_VIDEO_ASPECTS.join(", ")}.`,
            });
          }
          if (cfg.length !== undefined) {
            const len = Number(cfg.length);
            if (!VIDEO_LENGTH_SET.has(len)) {
              errors.push({
                nodeId: node.id,
                field: "length",
                message: `Invalid video length "${String(cfg.length)}".`,
                suggestion: `Use one of: ${WORKFLOW_VIDEO_LENGTHS.join(", ")} seconds.`,
              });
            }
          }
          const modelId = nonEmptyString(cfg.model);
          if (
            modelId &&
            env.videoModelIds &&
            env.videoModelIds.size > 0 &&
            !env.videoModelIds.has(modelId)
          ) {
            errors.push({
              nodeId: node.id,
              field: "model",
              message: `Video model "${modelId}" is not configured in this workspace.`,
              suggestion: `Pick one of [${Array.from(env.videoModelIds).slice(0, 8).join(", ")}] or omit config.model to use the workspace default.`,
            });
          }
        }
        const dsId = nonEmptyString(cfg.designSystemId);
        if (dsId && env.assetIds && !env.assetIds.has(dsId)) {
          errors.push({
            nodeId: node.id,
            field: "designSystemId",
            message: `designSystemId "${dsId}" does not exist in Personal Asset Library.`,
            suggestion:
              "Use a real ID from capabilities.designSystems or omit designSystemId to auto-match.",
          });
        }
        if (artifactKind && artifactKind !== "document" && !nonEmptyString(cfg.prompt)) {
          warnings.push(
            `Artifact node "${node.title}" (${node.id}) has no config.prompt; it will fall back to raw upstream text.`,
          );
        }
        break;
      }

      case "notify": {
        const target = nonEmptyString(cfg.target) || "notify";
        if (!NOTIFY_TARGET_SET.has(target)) {
          errors.push({
            nodeId: node.id,
            field: "target",
            message: `Invalid notify target "${target}".`,
            suggestion: `Use one of: ${WORKFLOW_NOTIFY_TARGETS.join(", ")}.`,
          });
        }
        if (target === "webhook") {
          const url = nonEmptyString(cfg.webhookUrl);
          if (!url || (!TEMPLATE_ANY_RE.test(url) && !HTTP_URL_RE.test(url))) {
            errors.push({
              nodeId: node.id,
              field: "webhookUrl",
              message: `Notify node "${node.title}" uses target="webhook" without a valid http(s) webhookUrl.`,
              suggestion: "Provide a real https:// webhook URL or switch target to 'notify'.",
            });
          }
        }
        if (target === "messaging" && env.channelIds) {
          const ids = Array.isArray(cfg.channelIds)
            ? cfg.channelIds.map((v) => nonEmptyString(v)).filter(Boolean)
            : [];
          if (ids.length === 0) {
            errors.push({
              nodeId: node.id,
              field: "channelIds",
              message: `Notify node "${node.title}" uses target="messaging" with no channelIds.`,
              suggestion:
                env.channelIds.size > 0
                  ? `Select real channel IDs from capabilities.notificationChannels: ${Array.from(env.channelIds).join(", ")}.`
                  : "No external messaging channels are configured; switch target to 'notify' or 'channel'.",
            });
          } else {
            const invalid = ids.filter((id) => !env.channelIds!.has(id));
            if (invalid.length > 0) {
              errors.push({
                nodeId: node.id,
                field: "channelIds",
                message: `Notify node "${node.title}" references unknown messaging channel ID(s): ${invalid.join(", ")}.`,
                suggestion:
                  env.channelIds.size > 0
                    ? `Use real IDs from capabilities.notificationChannels: ${Array.from(env.channelIds).join(", ")}.`
                    : "No external messaging channels are configured; switch target to 'notify'.",
              });
            }
          }
        }
        if (target === "file") {
          const directParents = edges
            .filter((e) => e.target === node.id)
            .map((e) => nodeById.get(e.source));
          if (directParents.some((p) => p?.kind === "artifact")) {
            warnings.push(
              `Notify(file) node "${node.title}" (${node.id}) sits directly after an artifact node. Artifacts already save to workspace and canvas automatically.`,
            );
          }
        }
        break;
      }

      case "browser": {
        const action = nonEmptyString(cfg.action) || "extract";
        if (!BROWSER_ACTION_SET.has(action)) {
          errors.push({
            nodeId: node.id,
            field: "action",
            message: `Invalid browser action "${action}".`,
            suggestion: `Use one of: ${WORKFLOW_BROWSER_ACTIONS.join(", ")}.`,
          });
        }
        const url = nonEmptyString(cfg.url);
        if (!url) {
          errors.push({
            nodeId: node.id,
            field: "url",
            message: `Browser node "${node.title}" is missing config.url.`,
            suggestion: "Provide a target https:// URL or a template like {{input}}.",
          });
        } else if (!TEMPLATE_ANY_RE.test(url) && !HTTP_URL_RE.test(url)) {
          errors.push({
            nodeId: node.id,
            field: "url",
            message: `Browser node "${node.title}" has invalid URL "${url}".`,
            suggestion: "Provide a full http(s):// URL or a {{...}} template.",
          });
        }
        break;
      }

      case "subworkflow": {
        const targetWorkflowId = nonEmptyString(cfg.workflowId || cfg.targetWorkflowId);
        if (!targetWorkflowId) {
          errors.push({
            nodeId: node.id,
            field: "workflowId",
            message: `Subworkflow node "${node.title}" is missing config.workflowId.`,
            suggestion: "Pick a real saved workflow ID from capabilities.reusableSubworkflows.",
          });
        } else if (env.currentWorkflowId && targetWorkflowId === env.currentWorkflowId) {
          errors.push({
            nodeId: node.id,
            field: "workflowId",
            message: `Subworkflow node "${node.title}" cannot recursively call itself (${targetWorkflowId}).`,
            suggestion: "Reference a different saved workflow ID.",
          });
        } else if (env.savedWorkflowIds && !env.savedWorkflowIds.has(targetWorkflowId)) {
          errors.push({
            nodeId: node.id,
            field: "workflowId",
            message: `Subworkflow "${targetWorkflowId}" does not exist in this workspace.`,
            suggestion:
              env.savedWorkflowIds.size > 0
                ? `Use one of: ${Array.from(env.savedWorkflowIds).slice(0, 8).join(", ")}.`
                : "No saved workflows exist to call as a subworkflow.",
          });
        }
        break;
      }

      default:
        break;
    }
  }

  const executableNodeCount = nodes.filter(
    (n) => n.kind !== "trigger" && n.kind !== "asset" && n.kind !== "note",
  ).length;
  if (executableNodeCount > 9) {
    warnings.push(
      `Workflow has ${executableNodeCount} processing nodes (>9). Consider modularizing an independent reusable stage into a subworkflow node for clarity and reuse.`,
    );
  }

  return { nodes, errors, warnings, autoFixes };
}
