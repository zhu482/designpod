import type {
  LoomWorkflowDefinition,
  LoomWorkflowNode,
  LoomWorkflowReferenceStrategy,
  LoomWorkflowRun,
  LoomWorkflowRunStartInput,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import type { LoomWorkflowStore } from "../workflow-store.js";

export interface LoomWorkflowAssetInfo {
  readonly id: string;
  readonly name: string;
  readonly kind?: string | undefined;
  readonly description: string;
  readonly textContent?: string | undefined;
  readonly style?: string | undefined;
  readonly tags: readonly string[];
  readonly imagePath?: string | undefined;
}

export type LoomWorkflowArtifactModality =
  | "image"
  | "video"
  | "document"
  | "whiteboard"
  | "webpage"
  | "slides";

export interface LoomWorkflowCanonicalArtifactInput {
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly workflowId: string;
  readonly runId: string;
  readonly nodeId: string;
  readonly loopCount?: number | undefined;
  readonly batchIndex: number;
  readonly modality: LoomWorkflowArtifactModality;
  readonly title: string;
  readonly prompt: string;
  readonly detailLevel?: string | undefined;
  readonly slideCount?: number | undefined;
  readonly aspect?: string | undefined;
  readonly model?: string | undefined;
  readonly resolution?: string | undefined;
  readonly length?: number | undefined;
  readonly background?: string | undefined;
  readonly designSystemId?: string | undefined;
  readonly referenceStrategy?: LoomWorkflowReferenceStrategy | undefined;
  readonly upstreamImagePaths?: readonly string[] | undefined;
  readonly deliverToCanvas: boolean;
  readonly mappedCanvasCardId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface LoomWorkflowCanonicalArtifactResult {
  readonly text: string;
  readonly outputPath?: string | undefined;
  readonly previewUrl?: string | undefined;
  readonly cardId?: string | undefined;
  readonly assetId?: string | undefined;
  readonly matchedDesignSystemName?: string | undefined;
}

export interface LoomWorkflowCanvasCardInfo {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly text?: string | undefined;
  readonly imagePath?: string | undefined;
  readonly filePath?: string | undefined;
}

export type LoomWorkflowRunEvent =
  | {
      readonly type: "waiting_approval";
      readonly run: LoomWorkflowRun;
      readonly workflow: LoomWorkflowDefinition;
      readonly node: LoomWorkflowNode;
      readonly stepRun: LoomWorkflowStepRun;
    }
  | {
      readonly type: "completed";
      readonly run: LoomWorkflowRun;
      readonly workflow: LoomWorkflowDefinition;
    }
  | {
      readonly type: "failed";
      readonly run: LoomWorkflowRun;
      readonly workflow: LoomWorkflowDefinition;
      readonly error?: string | undefined;
    };

export interface LoomWorkflowRunnerDeps {
  readonly store: LoomWorkflowStore;
  readonly runLlmPrompt: (
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      agentId?: string | undefined;
      executionMode?: "model" | "agent" | undefined;
      reasoning?: "low" | "medium" | "high" | undefined;
      maxTokens?: number | undefined;
      timeoutMs?: number | undefined;
      signal?: AbortSignal | undefined;
    },
  ) => Promise<string>;
  readonly readCanvasContext?: (input: {
    agentId: string;
    projectId?: string;
    signal?: AbortSignal | undefined;
  }) => Promise<string | null>;
  /** Resolves explicit canvas card IDs passed at run start into text and/or image paths. */
  readonly readCanvasCards?: (input: {
    agentId: string;
    projectId?: string;
    cardIds: readonly string[];
    signal?: AbortSignal | undefined;
  }) => Promise<readonly LoomWorkflowCanvasCardInfo[]>;
  readonly generateMedia?: (input: {
    clientRequestId?: string;
    agentId: string;
    surface: "image" | "video";
    prompt: string;
    aspect?: string;
    model?: string;
    resolution?: string;
    length?: number;
    background?: string;
    images?: readonly string[];
    projectId?: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ id: string; outputPath?: string; previewUrl?: string }>;
  /**
   * Single-source canonical artifact pipeline delegate injected by composition roots so workflow
   * artifact nodes invoke the exact same webpage/slides/document/media/whiteboard engines as Chat
   * (including DESIGN.md, Personal Asset Library recall, Public Inspiration, and visual QA).
   */
  readonly generateCanonicalArtifact?: (
    input: LoomWorkflowCanonicalArtifactInput,
  ) => Promise<LoomWorkflowCanonicalArtifactResult>;
  readonly readAsset?: (assetId: string) => LoomWorkflowAssetInfo | null;
  readonly saveArtifactToCanvas?: (input: {
    agentId: string;
    projectId?: string;
    workflowId?: string;
    runId?: string;
    nodeId?: string;
    batchIndex?: number;
    title: string;
    content?: string;
    imagePath?: string;
    kind: LoomWorkflowArtifactModality;
    deliverToCanvas?: boolean;
    signal?: AbortSignal | undefined;
  }) => Promise<{ path?: string; assetId?: string; cardId?: string }>;
  readonly writeWorkspaceFile?: (input: {
    agentId: string;
    path: string;
    content: string;
    title?: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ path: string; assetId?: string }>;
  readonly deliverChannelMessage?: (input: {
    targetBotId: string;
    message: string;
    workflowName: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ delivered: boolean; summary?: string }>;
  readonly deliverNotificationChannels?: (input: {
    channelIds: readonly string[];
    title: string;
    message: string;
    workflowName: string;
    runId: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ deliveredCount: number; summary: string; errors?: readonly string[] }>;
  readonly sendWebhook?: (input: {
    url: string;
    payload: Record<string, unknown>;
    signal?: AbortSignal | undefined;
  }) => Promise<{ status: number }>;
  readonly runBrowserAction?: (input: {
    url?: string;
    action?: "open" | "snapshot" | "extract" | "screenshot";
    instruction?: string;
    agentId: string;
    projectId?: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ text: string; url?: string; screenshotPath?: string; cardId?: string }>;
  readonly invokeTool?: (input: {
    toolName: string;
    args: Record<string, unknown>;
    agentId: string;
    projectId?: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ text: string; data?: unknown }>;
  readonly executeCanvasOp?: (input: {
    operation: string;
    args: Record<string, unknown>;
    agentId: string;
    projectId?: string;
    signal?: AbortSignal | undefined;
  }) => Promise<{ text: string; cardId?: string; data?: unknown }>;
  /** Optional lookup of disabled skill names for a target bot so workflows honor `bot-skills.json`. */
  readonly getDisabledSkillsForAgent?: (agentId: string) => ReadonlySet<string>;
  /** Optional callback invoked when a run is cancelled so hosts can fan out cross-process aborts. */
  readonly onRunCancelled?: (runId: string) => void;
  /** Optional hook invoked after every persisted run state mutation so live canvases stay in sync. */
  readonly onRunUpdated?: (run: LoomWorkflowRun) => void;
  /** Optional lifecycle hook invoked after waiting_approval / completed / failed transitions commit. */
  readonly onRunEvent?: (event: LoomWorkflowRunEvent) => void | Promise<void>;
  /** Optional concurrency cap for parallel ready nodes in one wave (default 4). */
  readonly maxParallelNodes?: number | undefined;
  readonly getLocale?: (() => string | null | undefined) | undefined;
  readonly locale?: string | null | undefined;
}

export interface WorkflowUpstreamMediaItem {
  readonly sourceNodeTitle: string;
  readonly title: string;
  readonly kind: "image" | "video";
  readonly path: string;
  readonly url?: string | undefined;
  readonly placement?: string | undefined;
  readonly caption?: string | undefined;
}

export interface WorkflowUpstreamContext {
  readonly text: string;
  readonly rawText: string;
  readonly imagePaths: string[];
  readonly generatedMedia: WorkflowUpstreamMediaItem[];
  readonly assetIds: string[];
  readonly lastImageUrl?: string;
}

export interface WorkflowSubworkflowTrail {
  readonly depth: number;
  readonly visited: ReadonlySet<string>;
}

export interface WorkflowNodeExecutionContext {
  readonly deps: LoomWorkflowRunnerDeps;
  readonly node: LoomWorkflowNode;
  readonly workflow: LoomWorkflowDefinition;
  readonly run: LoomWorkflowRun;
  readonly stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>;
  readonly upstream: WorkflowUpstreamContext;
  readonly startedAt: number;
  readonly locale: string | null | undefined;
  readonly signal: AbortSignal;
  readonly shouldSkipCanvasDelivery: (runId: string) => boolean;
  readonly getSubworkflowTrail: (runId: string, workflowId: string) => WorkflowSubworkflowTrail;
  readonly startSubworkflowRun: (
    workflowId: string,
    input: LoomWorkflowRunStartInput,
    trail: WorkflowSubworkflowTrail,
    locale?: string | null,
  ) => LoomWorkflowRun;
  readonly trackChildRun: (parentRunId: string, childRunId: string) => () => void;
  readonly cancelRun: (runId: string) => void;
  readonly waitForIdle: (runId: string) => Promise<LoomWorkflowRun | null>;
}
