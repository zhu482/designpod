import type { LoomWorkflowNodeKind } from "./workflow-graph.js";

/**
 * Single source of truth for user-facing and AI-authorable workflow node kinds.
 * Legacy/developer kinds (`media`, `tool`, `canvas_op`) remain supported by the runtime
 * for backward compatibility with older saved flows, but are never advertised to AI builders.
 */
export const WORKFLOW_PUBLIC_NODE_KINDS = [
  "trigger",
  "asset",
  "llm",
  "condition",
  "approval",
  "artifact",
  "notify",
  "browser",
  "subworkflow",
  "note",
] as const satisfies readonly LoomWorkflowNodeKind[];

export type LoomWorkflowPublicNodeKind = (typeof WORKFLOW_PUBLIC_NODE_KINDS)[number];

export const WORKFLOW_LEGACY_NODE_KINDS = [
  "media",
  "tool",
  "canvas_op",
] as const satisfies readonly LoomWorkflowNodeKind[];

export const WORKFLOW_TRIGGER_TYPES = ["manual", "chat", "schedule", "webhook"] as const;
export const WORKFLOW_SCHEDULE_FREQS = [
  "daily",
  "weekly",
  "monthly",
  "hourly",
  "once",
  "cron",
] as const;
export const WORKFLOW_LLM_EXECUTION_MODES = ["model", "agent"] as const;
export const WORKFLOW_REASONING_LEVELS = ["low", "medium", "high"] as const;
export const WORKFLOW_APPROVAL_MODES = ["ai", "custom"] as const;
export const WORKFLOW_APPROVAL_QUESTION_TYPES = ["single", "multiple", "text"] as const;
export const WORKFLOW_ARTIFACT_KINDS = [
  "document",
  "webpage",
  "slides",
  "whiteboard",
  "image",
  "video",
] as const;
export const WORKFLOW_ARTIFACT_COUNT_MODES = ["single", "fixed", "auto"] as const;
export const WORKFLOW_REFERENCE_STRATEGIES = [
  "auto",
  "library_first",
  "library_only",
  "inspiration_only",
  "off",
] as const;
export const WORKFLOW_DETAIL_LEVELS = ["compact", "standard", "detailed"] as const;
export const WORKFLOW_IMAGE_ASPECTS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "2:3",
  "3:2",
  "4:5",
  "5:4",
  "21:9",
] as const;
export const WORKFLOW_IMAGE_RESOLUTIONS = ["1K", "2K", "4K"] as const;
export const WORKFLOW_IMAGE_BACKGROUNDS = ["opaque", "transparent"] as const;
export const WORKFLOW_VIDEO_ASPECTS = ["16:9", "9:16", "1:1"] as const;
export const WORKFLOW_VIDEO_LENGTHS = [5, 6, 8, 10] as const;
export const WORKFLOW_NOTIFY_TARGETS = [
  "notify",
  "file",
  "channel",
  "messaging",
  "webhook",
] as const;
export const WORKFLOW_BROWSER_ACTIONS = ["open", "snapshot", "extract", "screenshot"] as const;

const SCHEDULE_FREQ_ALIASES: Readonly<Record<string, (typeof WORKFLOW_SCHEDULE_FREQS)[number]>> = {
  daily: "daily",
  每天: "daily",
  每日: "daily",
  weekly: "weekly",
  每周: "weekly",
  monthly: "monthly",
  每月: "monthly",
  hourly: "hourly",
  每小时: "hourly",
  once: "once",
  仅一次: "once",
  单次: "once",
  cron: "cron",
};

export function normalizeWorkflowScheduleFreq(
  raw: unknown,
): (typeof WORKFLOW_SCHEDULE_FREQS)[number] | undefined {
  if (typeof raw !== "string") return undefined;
  const clean = raw.trim();
  if (!clean) return undefined;
  return SCHEDULE_FREQ_ALIASES[clean] ?? SCHEDULE_FREQ_ALIASES[clean.toLowerCase()];
}

export type WorkflowNodeFieldType =
  | "string"
  | "number"
  | "boolean"
  | "enum"
  | "string[]"
  | "object[]";

export interface WorkflowNodeFieldSpec {
  readonly name: string;
  readonly type: WorkflowNodeFieldType;
  readonly required?: boolean | undefined;
  readonly enum?: readonly (string | number)[] | undefined;
  readonly default?: string | number | boolean | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly when?: string | undefined;
  readonly description: string;
}

export interface WorkflowNodeSpec {
  readonly kind: LoomWorkflowPublicNodeKind;
  readonly category: "input" | "ai" | "condition" | "output" | "advanced" | "annotation";
  readonly summary: string;
  readonly acceptsUpstream: boolean;
  readonly emitsOutgoing: boolean;
  readonly outputModality: "text" | "asset" | "route" | "approval" | "artifact" | "none";
  readonly fields: readonly WorkflowNodeFieldSpec[];
  readonly bestPractices?: readonly string[] | undefined;
}

export const WORKFLOW_NODE_SPECS: Readonly<Record<LoomWorkflowPublicNodeKind, WorkflowNodeSpec>> = {
  trigger: {
    kind: "trigger",
    category: "input",
    summary: "Workflow entry point: manual brief, chat intent match, cron schedule, or webhook.",
    acceptsUpstream: false,
    emitsOutgoing: true,
    outputModality: "text",
    fields: [
      {
        name: "triggerType",
        type: "enum",
        enum: WORKFLOW_TRIGGER_TYPES,
        default: "manual",
        description: "How this workflow starts.",
      },
      {
        name: "defaultInput",
        type: "string",
        description: "Realistic default brief so users can test-run in one click.",
      },
      {
        name: "includeCanvasContext",
        type: "boolean",
        default: false,
        description: "Read active canvas project cards and bound DESIGN.md into trigger output.",
      },
      {
        name: "scenario",
        type: "string",
        when: "triggerType='chat'",
        description: "Natural-language trigger scenario matched in main chat.",
      },
      {
        name: "scheduleFreq",
        type: "enum",
        enum: WORKFLOW_SCHEDULE_FREQS,
        when: "triggerType='schedule'",
        description:
          "Schedule frequency (canonical English values: daily/weekly/monthly/hourly/once/cron).",
      },
      {
        name: "scheduleTime",
        type: "string",
        when: "triggerType='schedule'",
        description: "24h local time string e.g. '09:00'.",
      },
      {
        name: "scheduleSubfreq",
        type: "string",
        when: "triggerType='schedule'",
        description: "Weekday or day-of-month specifier e.g. 'Mon' / '周一' / '1'.",
      },
      {
        name: "webhookSecret",
        type: "string",
        when: "triggerType='webhook'",
        description: "Optional HMAC/shared secret verifying external webhook requests.",
      },
    ],
  },
  asset: {
    kind: "asset",
    category: "input",
    summary:
      "Inject personal library assets (reference images, docs, brand guidelines, DESIGN.md) or fixed style constraints.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "asset",
    fields: [
      {
        name: "assetIds",
        type: "string[]",
        description:
          "Real Personal Asset Library IDs only (resolved automatically as @图1 / @文件1).",
      },
      {
        name: "text",
        type: "string",
        description: "Inline brand guidelines, visual style spec, or fixed reference constraints.",
      },
    ],
  },
  llm: {
    kind: "llm",
    category: "ai",
    summary:
      "AI reasoning, planning, copywriting, or storyboard step with upstream template variables.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "text",
    fields: [
      {
        name: "executionMode",
        type: "enum",
        enum: WORKFLOW_LLM_EXECUTION_MODES,
        default: "model",
        description:
          "'model' for fast single-pass LLM; 'agent' to invoke a specialized assistant with tools/skills.",
      },
      {
        name: "prompt",
        type: "string",
        required: true,
        description:
          "Concrete instruction with explicit output structure; reference upstream via {{input}} or {{<nodeId>.output}}.",
      },
      {
        name: "system",
        type: "string",
        description: "Optional role & quality bar system instruction.",
      },
      {
        name: "model",
        type: "string",
        description:
          "Optional text model override (provider::modelId from capabilities.textModels); omit to inherit workspace default.",
      },
      {
        name: "reasoning",
        type: "enum",
        enum: WORKFLOW_REASONING_LEVELS,
        description: "Optional thinking effort override for reasoning models.",
      },
      {
        name: "agentId",
        type: "string",
        when: "executionMode='agent'",
        description: "Real assistant ID from capabilities.availableAgents.",
      },
      {
        name: "skills",
        type: "string[]",
        description: "Real installed skill names from capabilities.installedSkills.",
      },
      {
        name: "assetIds",
        type: "string[]",
        description: "Optional Personal Asset Library IDs injected directly into this step.",
      },
    ],
    bestPractices: [
      "When feeding a downstream condition or multi-output artifact, declare an explicit numbered or sectioned output format so downstream parsing never drifts.",
    ],
  },
  condition: {
    kind: "condition",
    category: "condition",
    summary:
      "AI or rule-based branching router supporting multi-way routes and bounded quality rewrite loops.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "route",
    fields: [
      {
        name: "rule",
        type: "string",
        required: true,
        description: "Unambiguous evaluation criterion matched against upstream output.",
      },
      {
        name: "routes",
        type: "object[]",
        description:
          "Array of { id, label, condition? } (at least 2 routes; default yes/no). Every outgoing edge must set branch matching a route id.",
      },
      {
        name: "maxLoops",
        type: "number",
        min: 1,
        max: 5,
        default: 2,
        description: "Maximum rewrite iterations allowed on a loop-back branch.",
      },
      {
        name: "model",
        type: "string",
        description: "Optional text model override (provider::modelId).",
      },
      {
        name: "reasoning",
        type: "enum",
        enum: WORKFLOW_REASONING_LEVELS,
        description: "Optional reasoning depth for routing judgment.",
      },
    ],
    bestPractices: [
      "Wire every declared route id (at least 2 outgoing edges) so no branch silently dead-ends.",
    ],
  },
  approval: {
    kind: "approval",
    category: "condition",
    summary:
      "Human-in-the-loop pause gate presenting interactive choices or custom feedback before continuing.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "approval",
    fields: [
      {
        name: "mode",
        type: "enum",
        enum: WORKFLOW_APPROVAL_MODES,
        default: "ai",
        description:
          "'ai' extracts structured choices dynamically from upstream output; 'custom' uses static questions.",
      },
      {
        name: "questionPrompt",
        type: "string",
        when: "mode='ai'",
        description: "Guidance telling AI what decision points to surface to the user.",
      },
      {
        name: "maxQuestions",
        type: "number",
        min: 1,
        max: 5,
        default: 2,
        when: "mode='ai'",
        description: "Maximum number of review questions generated.",
      },
      {
        name: "allowedTypes",
        type: "string[]",
        enum: WORKFLOW_APPROVAL_QUESTION_TYPES,
        when: "mode='ai'",
        description: "Allowed question types: single, multiple, text.",
      },
      {
        name: "allowOther",
        type: "boolean",
        default: true,
        description: "Allow the user to attach custom feedback notes or pick an 'Other' option.",
      },
      {
        name: "questions",
        type: "object[]",
        when: "mode='custom'",
        description:
          "Static [{ id, title, type: 'single'|'multiple'|'text', options: string[] }] list.",
      },
    ],
    bestPractices: [
      "Never place an approval node inside an unattended schedule or webhook flow unless the user explicitly asks for manual pausing.",
    ],
  },
  artifact: {
    kind: "artifact",
    category: "output",
    summary:
      "Canonical multi-modal deliverable generator (document, webpage, slides, whiteboard, image, video) with automatic canvas & library sync.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "artifact",
    fields: [
      {
        name: "kind",
        type: "enum",
        enum: WORKFLOW_ARTIFACT_KINDS,
        required: true,
        description: "Output deliverable modality.",
      },
      {
        name: "title",
        type: "string",
        description: "Concise deliverable title shown on the generated canvas card.",
      },
      {
        name: "prompt",
        type: "string",
        required: true,
        description:
          "Generation brief referencing {{input}} or {{<nodeId>.output}}. Upstream generated images auto-embed into downstream webpage/slides/document cards.",
      },
      {
        name: "countMode",
        type: "enum",
        enum: WORKFLOW_ARTIFACT_COUNT_MODES,
        default: "single",
        description:
          "'single' (1 output), 'fixed' (exact count 1-12), or 'auto' (AI dynamically plans 1..maxCount items from upstream content).",
      },
      {
        name: "count",
        type: "number",
        min: 1,
        max: 12,
        when: "countMode='fixed'",
        description: "Exact number of distinct deliverables to generate.",
      },
      {
        name: "maxCount",
        type: "number",
        min: 1,
        max: 12,
        when: "countMode='auto'",
        description: "Maximum item ceiling when countMode='auto'.",
      },
      {
        name: "referenceStrategy",
        type: "enum",
        enum: WORKFLOW_REFERENCE_STRATEGIES,
        default: "auto",
        description:
          "Reference grounding policy shared with Main Chat: auto (Canvas DESIGN.md + Personal Library + Public Inspiration), library_first, library_only, inspiration_only, or off.",
      },
      {
        name: "designSystemId",
        type: "string",
        description:
          "Optional explicit DESIGN.md asset ID from capabilities.designSystems (auto-inherits canvas DESIGN.md when omitted).",
      },
      {
        name: "deliverToCanvas",
        type: "boolean",
        default: true,
        description: "Place generated deliverables directly on the canvas.",
      },
      {
        name: "detailLevel",
        type: "enum",
        enum: WORKFLOW_DETAIL_LEVELS,
        when: "kind in ['document','webpage','slides','whiteboard']",
        description: "Content density for textual/visual layout artifacts.",
      },
      {
        name: "slideCount",
        type: "string",
        when: "kind='slides'",
        description: "Target slide count ('auto' or integer 2-24) for 16:9 HTML presentations.",
      },
      {
        name: "model",
        type: "string",
        when: "kind in ['image','video']",
        description:
          "Optional configured model ID from capabilities.mediaModels; omit to use the space default media model.",
      },
      {
        name: "aspect",
        type: "enum",
        enum: WORKFLOW_IMAGE_ASPECTS,
        when: "kind in ['image','video']",
        description:
          "Aspect ratio (video supports 16:9, 9:16, 1:1; image supports all 10 standard ratios).",
      },
      {
        name: "resolution",
        type: "enum",
        enum: WORKFLOW_IMAGE_RESOLUTIONS,
        default: "2K",
        when: "kind='image'",
        description: "Output image resolution tier.",
      },
      {
        name: "background",
        type: "enum",
        enum: WORKFLOW_IMAGE_BACKGROUNDS,
        default: "opaque",
        when: "kind='image'",
        description: "Use 'transparent' for isolated stickers, icons, or product cutouts.",
      },
      {
        name: "length",
        type: "enum",
        enum: WORKFLOW_VIDEO_LENGTHS,
        default: 5,
        when: "kind='video'",
        description: "Video clip duration in seconds.",
      },
    ],
    bestPractices: [
      "Artifacts automatically save to workspace and place native cards on canvas — never append a notify(file) node just for archiving.",
    ],
  },
  notify: {
    kind: "notify",
    category: "output",
    summary:
      "Send completion alerts, export workspace files, post to chat, or push to external IM channels / webhooks.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "text",
    fields: [
      {
        name: "target",
        type: "enum",
        enum: WORKFLOW_NOTIFY_TARGETS,
        default: "notify",
        description:
          "Delivery channel: notify (in-app), file, channel (chat), messaging (external IM), or webhook.",
      },
      {
        name: "title",
        type: "string",
        description: "Short notification heading.",
      },
      {
        name: "message",
        type: "string",
        description: "Notification body supporting {{input}} and {{<nodeId>.output}}.",
      },
      {
        name: "filePath",
        type: "string",
        when: "target='file'",
        description: "Workspace relative path e.g. 'outputs/weekly-report.md'.",
      },
      {
        name: "targetBotId",
        type: "string",
        when: "target='channel'",
        description: "Optional assistant ID from capabilities.availableAgents.",
      },
      {
        name: "channelIds",
        type: "string[]",
        when: "target='messaging'",
        description: "Real configured channel IDs from capabilities.notificationChannels.",
      },
      {
        name: "webhookUrl",
        type: "string",
        when: "target='webhook'",
        description: "Valid HTTP(S) webhook URL provided by the user.",
      },
    ],
  },
  browser: {
    kind: "browser",
    category: "advanced",
    summary:
      "Fetch live web pages, capture reference screenshots, or extract AI-distilled insights from a URL.",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "text",
    fields: [
      {
        name: "action",
        type: "enum",
        enum: WORKFLOW_BROWSER_ACTIONS,
        default: "extract",
        description:
          "Browser action: extract (recommended for research), snapshot, screenshot, or open.",
      },
      {
        name: "url",
        type: "string",
        required: true,
        description: "Target URL (supports {{input}} / {{<nodeId>.output}} templates).",
      },
      {
        name: "instruction",
        type: "string",
        when: "action='extract'",
        description:
          "AI extraction prompt telling the browser node exactly what to distill from the fetched page.",
      },
    ],
  },
  subworkflow: {
    kind: "subworkflow",
    category: "advanced",
    summary:
      "Invoke another saved workflow as a reusable modular step (guards cycles & max depth 3).",
    acceptsUpstream: true,
    emitsOutgoing: true,
    outputModality: "text",
    fields: [
      {
        name: "workflowId",
        type: "string",
        required: true,
        description: "Real saved workflow ID from capabilities.reusableSubworkflows.",
      },
      {
        name: "inputTemplate",
        type: "string",
        default: "{{input}}",
        description: "Template forwarded as the child workflow's trigger input.",
      },
    ],
  },
  note: {
    kind: "note",
    category: "annotation",
    summary: "Non-executable sticky note explaining workflow stages or team conventions.",
    acceptsUpstream: false,
    emitsOutgoing: false,
    outputModality: "none",
    fields: [
      {
        name: "text",
        type: "string",
        required: true,
        description: "Annotation text shown on the canvas.",
      },
    ],
  },
};

export interface WorkflowAiNodeCatalogEntry {
  readonly kind: LoomWorkflowPublicNodeKind;
  readonly category: WorkflowNodeSpec["category"];
  readonly summary: string;
  readonly io: {
    readonly acceptsUpstream: boolean;
    readonly emitsOutgoing: boolean;
    readonly outputModality: WorkflowNodeSpec["outputModality"];
  };
  readonly fields: readonly WorkflowNodeFieldSpec[];
  readonly bestPractices?: readonly string[] | undefined;
}

/**
 * Projects `WORKFLOW_NODE_SPECS` into the exact structured payload returned by
 * `loom_workflow(action: "capabilities")` so AI discovery never drifts from validation.
 */
export function buildWorkflowNodeCatalogForAi(): WorkflowAiNodeCatalogEntry[] {
  return WORKFLOW_PUBLIC_NODE_KINDS.map((kind) => {
    const spec = WORKFLOW_NODE_SPECS[kind];
    return {
      kind: spec.kind,
      category: spec.category,
      summary: spec.summary,
      io: {
        acceptsUpstream: spec.acceptsUpstream,
        emitsOutgoing: spec.emitsOutgoing,
        outputModality: spec.outputModality,
      },
      fields: spec.fields,
      ...(spec.bestPractices?.length ? { bestPractices: spec.bestPractices } : {}),
    };
  });
}
