import { createHash } from "node:crypto";
import type { LoomMediaGenerateInput, LoomMediaTaskRecord } from "@designpod/canvas-contracts/ipc";
import { isLoomMediaProviderReady } from "@designpod/canvas-contracts/ipc";
import type { PublicTask } from "@designpod/contracts";
import type { LoomLocale } from "@designpod/studio-engine";
import {
  readBoundedResponseBytes,
  safeFetchMedia,
} from "@designpod/studio-engine/media/api-providers";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import { matchWorkflowsByIntent } from "@designpod/studio-engine/workflows/workflow-match";
import type { BotAccess, BotCaller } from "../bot-access.js";
import type { McpToolResult } from "./mcp-helpers.js";
import {
  cleanStr,
  errResult,
  okResult,
  readWorkspaceImagePreview,
  resolveMcpScope,
  waitBrieflyUntil,
} from "./mcp-helpers.js";
import type { DesignPodMcpRuntime } from "./mcp-runtime.js";
import { DEFAULT_TOOL_WAIT_SECONDS } from "./mcp-tools.tool-definition.js";

export interface StudioHandlerContext {
  readonly access: BotAccess;
  readonly caller: BotCaller;
  readonly runtime: DesignPodMcpRuntime;
  readonly locale: LoomLocale;
  readonly signal: AbortSignal;
}

const TERMINAL_MEDIA_STATUSES = new Set(["done", "failed", "interrupted", "cancelled"]);
const TERMINAL_WORKFLOW_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "waiting_approval",
]);

const MAX_MCP_REFERENCE_IMAGE_BYTES = 20 * 1024 * 1024;
const MCP_REFERENCE_FETCH_TIMEOUT_MS = 30_000;

function detectImageExtFromMagic(bytes: Buffer): ".png" | ".jpg" | ".webp" | ".gif" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return ".png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return ".jpg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return ".webp";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return ".gif";
  }
  return null;
}

export async function stageMcpReferenceImageUrl(
  ctx: Pick<StudioHandlerContext, "runtime" | "signal">,
  compositeKey: string,
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(MCP_REFERENCE_FETCH_TIMEOUT_MS)]);
  const resp = await safeFetchMedia(fetchImpl, url, { signal });
  if (!resp.ok) {
    throw new Error(`Failed to download reference image URL (HTTP ${resp.status}).`);
  }
  const bytes = await readBoundedResponseBytes(
    resp,
    "mcp-reference-image",
    MAX_MCP_REFERENCE_IMAGE_BYTES,
  );
  const ext = detectImageExtFromMagic(bytes);
  if (!ext) {
    throw new Error(
      "Reference image URL did not return a supported PNG, JPEG, WEBP, or GIF image.",
    );
  }
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const relPath = `inputs/references/mcp-${hash}${ext}`;
  await ctx.runtime.canvasStore.writeFile({
    agentId: compositeKey,
    path: relPath,
    base64: bytes.toString("base64"),
  });
  return relPath;
}

function splitImageRefs(rawRefs: readonly string[]): {
  readonly paths: string[];
  readonly urls: string[];
} {
  const paths: string[] = [];
  const urls: string[] = [];
  for (const item of rawRefs) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (/^https?:\/\//i.test(trimmed)) urls.push(trimmed);
    else paths.push(trimmed);
  }
  return { paths, urls };
}

async function formatMediaTaskResult(
  ctx: StudioHandlerContext,
  action: string,
  spaceId: string,
  compositeKey: string,
  task: LoomMediaTaskRecord,
  includePreviewImage: boolean,
): Promise<McpToolResult> {
  const relPath = task.file?.path;
  const preview =
    includePreviewImage && task.status === "done" && relPath
      ? await readWorkspaceImagePreview(ctx.runtime.canvasStore, compositeKey, relPath)
      : {};
  return okResult(
    {
      ok: task.status !== "failed" && task.status !== "interrupted",
      action,
      spaceId,
      task,
      ...(preview.omittedReason ? { previewOmittedReason: preview.omittedReason } : {}),
    },
    preview.block ? [preview.block] : undefined,
  );
}

export async function handleMediaTool(
  ctx: StudioHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
    agentId: cleanStr(args.agent_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);

  await ctx.runtime.ensureMediaReady();

  if (action === "list_models") {
    const [catalog, config] = await Promise.all([
      Promise.resolve(getLoomMediaModelsCatalog()),
      ctx.runtime.mediaService.getConfig(),
    ]);
    const surface = cleanStr(args.surface, "all");
    const isReady = (providerId: string) => isLoomMediaProviderReady(config, providerId);
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      defaultImageModel: config.defaultImageModel ?? null,
      defaultVideoModel: config.defaultVideoModel ?? null,
      defaultMusicModel: config.defaultMusicModel ?? null,
      imageModels:
        surface === "all" || surface === "image"
          ? catalog.image
              .filter((m) => isReady(m.provider))
              .map((m) => ({ id: m.id, label: m.label, provider: m.provider }))
          : [],
      videoModels:
        surface === "all" || surface === "video"
          ? catalog.video
              .filter((m) => isReady(m.provider))
              .map((m) => ({ id: m.id, label: m.label, provider: m.provider }))
          : [],
      musicModels:
        surface === "all" || surface === "music"
          ? (catalog.music ?? [])
              .filter((m) => isReady(m.provider))
              .map((m) => ({ id: m.id, label: m.label, provider: m.provider }))
          : [],
    });
  }

  if (action === "list_tasks") {
    const listed = await ctx.runtime.mediaService.listTasks({
      agentId: scope.compositeKey,
      includeDone: true,
    });
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(40, Math.trunc(args.limit)))
        : 20;
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      total: listed.tasks.length,
      tasks: listed.tasks.slice(0, limit),
    });
  }

  if (action === "get_task") {
    const taskId = cleanStr(args.task_id);
    if (!taskId) {
      return errResult(
        "task_id is required for action='get_task'.",
        "Call designpod_media(action='list_tasks') to inspect recent media task IDs.",
      );
    }
    const waitSeconds =
      typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds)
        ? Math.max(0, Math.min(120, Math.trunc(args.wait_seconds)))
        : 0;
    const findTask = async (): Promise<LoomMediaTaskRecord | undefined> => {
      const listed = await ctx.runtime.mediaService.listTasks({
        agentId: scope.compositeKey,
        includeDone: true,
      });
      return listed.tasks.find((t) => t.taskId === taskId);
    };
    const settled =
      waitSeconds > 0
        ? await waitBrieflyUntil(
            async () => {
              const found = await findTask();
              if (!found || TERMINAL_MEDIA_STATUSES.has(found.status)) return found;
              return undefined;
            },
            waitSeconds,
            ctx.signal,
            800,
          )
        : undefined;
    const finalTask = settled ?? (await findTask());
    if (!finalTask) return errResult(`Media task not found: ${taskId}`);
    return formatMediaTaskResult(
      ctx,
      action,
      scope.spaceId,
      scope.compositeKey,
      finalTask,
      args.include_preview_image !== false,
    );
  }

  if (action === "generate_image" || action === "edit_image") {
    const prompt = cleanStr(args.prompt);
    const operation = cleanStr(args.operation) === "cutout" ? "cutout" : undefined;
    const rawRefs: string[] = [];
    if (cleanStr(args.reference_image)) rawRefs.push(cleanStr(args.reference_image));
    if (Array.isArray(args.reference_images)) {
      for (const item of args.reference_images) {
        if (typeof item === "string" && item.trim()) rawRefs.push(item.trim());
      }
    }
    if (action === "generate_image" && !prompt && operation !== "cutout") {
      return errResult("prompt is required for designpod_media(action='generate_image').");
    }
    if (action === "edit_image" && rawRefs.length === 0) {
      return errResult(
        "reference_image or reference_images is required for designpod_media(action='edit_image').",
      );
    }
    if (operation === "cutout" && rawRefs.length === 0 && !prompt) {
      return errResult(
        "reference_image (for background removal) or prompt (for cutout subject) is required when operation='cutout'.",
      );
    }

    const { paths, urls } = splitImageRefs(rawRefs);
    const stagedUrlPaths: string[] = [];
    for (const url of urls) {
      try {
        stagedUrlPaths.push(await stageMcpReferenceImageUrl(ctx, scope.compositeKey, url));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errResult(
          `Unable to stage reference image URL: ${message}`,
          "Verify the URL points to a public PNG, JPEG, WEBP, or GIF image, or pass a project-relative file path.",
        );
      }
    }
    const allPaths = [...paths, ...stagedUrlPaths];
    const generateInput: LoomMediaGenerateInput & { readonly locale?: string | null } = {
      agentId: scope.compositeKey,
      surface: "image",
      ...(cleanStr(args.project_id) ? { projectId: cleanStr(args.project_id) } : {}),
      ...(prompt ? { prompt } : {}),
      ...(cleanStr(args.model) ? { model: cleanStr(args.model) } : {}),
      ...(cleanStr(args.aspect) ? { aspect: cleanStr(args.aspect) } : {}),
      ...(cleanStr(args.resolution) ? { resolution: cleanStr(args.resolution) } : {}),
      ...(operation ? { operation } : {}),
      ...(allPaths.length === 1
        ? { image: allPaths[0] }
        : allPaths.length > 1
          ? { images: allPaths }
          : {}),
      ...(cleanStr(args.output_path) ? { output: cleanStr(args.output_path) } : {}),
      locale: ctx.locale,
    };

    const started = await ctx.runtime.mediaService.generate(generateInput, ctx.locale);
    const waitSeconds =
      typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds)
        ? Math.max(0, Math.min(120, Math.trunc(args.wait_seconds)))
        : 30;
    let latest = started;
    if (waitSeconds > 0 && !TERMINAL_MEDIA_STATUSES.has(started.status)) {
      const done = await waitBrieflyUntil(
        async () => {
          const listed = await ctx.runtime.mediaService.listTasks({
            agentId: scope.compositeKey,
            includeDone: true,
          });
          const found = listed.tasks.find((t) => t.taskId === started.taskId);
          if (found && TERMINAL_MEDIA_STATUSES.has(found.status)) return found;
          return undefined;
        },
        waitSeconds,
        ctx.signal,
        800,
      );
      if (done) latest = done;
    }

    return formatMediaTaskResult(
      ctx,
      action,
      scope.spaceId,
      scope.compositeKey,
      latest,
      args.include_preview_image !== false,
    );
  }

  return errResult(`Unsupported designpod_media action: ${action}`);
}

export async function handleWorkflowReadTool(
  ctx: StudioHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);
  const wfStore = ctx.runtime.getWorkflowStore(scope.spaceKey);

  if (action === "list") {
    const workflows = wfStore.list(ctx.locale).map((wf) => {
      const latestRun = wfStore.listRuns(wf.id, 1)[0];
      return {
        id: wf.id,
        name: wf.name,
        description: wf.description,
        nodeCount: wf.nodes.length,
        edgeCount: wf.edges.length,
        latestRunStatus: latestRun?.status ?? null,
      };
    });
    return okResult({ ok: true, action, spaceId: scope.spaceId, workflows });
  }

  if (action === "get") {
    const wfId = cleanStr(args.workflow_id);
    if (!wfId) {
      return errResult(
        "workflow_id is required for action='get'.",
        "Call designpod_workflow_read(action='list') first.",
      );
    }
    const wf = wfStore.get(wfId, ctx.locale);
    if (!wf) return errResult(`Workflow not found: ${wfId}`);
    return okResult({ ok: true, action, spaceId: scope.spaceId, workflow: wf });
  }

  if (action === "match_intent") {
    const intent = cleanStr(args.intent);
    if (!intent) return errResult("intent is required for action='match_intent'.");
    const matches = matchWorkflowsByIntent(wfStore.list(ctx.locale), intent);
    return okResult({ ok: true, action, spaceId: scope.spaceId, intent, matches });
  }

  if (action === "get_run") {
    const runId = cleanStr(args.run_id);
    if (!runId) return errResult("run_id is required for action='get_run'.");
    const run = wfStore.getRun(runId);
    if (!run) return errResult(`Workflow run not found: ${runId}`);
    return okResult({ ok: true, action, spaceId: scope.spaceId, run });
  }

  return errResult(`Unsupported designpod_workflow_read action: ${action}`);
}

export async function handleWorkflowRunTool(
  ctx: StudioHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
    agentId: cleanStr(args.agent_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);

  if (action === "run") {
    const workflowId = cleanStr(args.workflow_id);
    if (!workflowId) {
      return errResult(
        "workflow_id is required for action='run'.",
        "Call designpod_workflow_read(action='list') or match_intent first.",
      );
    }
    if (!ctx.runtime.startWorkflowRun) {
      return errResult(
        "Workflow execution runtime is not attached in this process.",
        "Start the DesignPod API server or delegate via designpod_delegate_task instead.",
      );
    }
    const started = ctx.runtime.startWorkflowRun({
      spaceId: scope.spaceId,
      userId: ctx.caller.userId,
      workflowId,
      ...(cleanStr(args.trigger_input) ? { triggerInput: cleanStr(args.trigger_input) } : {}),
      agentId: scope.agentId,
      origin: { kind: "chat" },
      locale: ctx.locale,
    });
    if (!started) {
      return errResult(
        `Workflow not found: ${workflowId}.`,
        "Call designpod_workflow_read(action='list') to verify the workflow_id.",
      );
    }

    const wfStore = ctx.runtime.getWorkflowStore(scope.spaceKey);
    const waitSeconds =
      typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds)
        ? Math.max(0, Math.min(120, Math.trunc(args.wait_seconds)))
        : 0;
    const settled =
      waitSeconds > 0
        ? await waitBrieflyUntil(
            async () => {
              const current = wfStore.getRun(started.id);
              if (current && TERMINAL_WORKFLOW_STATUSES.has(current.status)) return current;
              return undefined;
            },
            waitSeconds,
            ctx.signal,
            800,
          )
        : undefined;
    const run = settled ?? wfStore.getRun(started.id);
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      runId: started.id,
      workflowName: started.workflowName,
      status: run?.status ?? "running",
      ...(run ? { run } : {}),
    });
  }

  if (action === "cancel") {
    const runId = cleanStr(args.run_id);
    if (!runId) return errResult("run_id is required for action='cancel'.");
    if (!ctx.runtime.cancelWorkflowRun) {
      return errResult("Workflow cancellation runtime is not attached in this process.");
    }
    const cancelled = ctx.runtime.cancelWorkflowRun(scope.spaceId, runId);
    if (!cancelled) return errResult(`Workflow run not found: ${runId}`);
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      runId: cancelled.id,
      status: cancelled.status,
    });
  }

  return errResult(`Unsupported designpod_workflow_run action: ${action}`);
}

export async function handleDelegateTaskTool(
  ctx: StudioHandlerContext,
  input: { readonly bot: string; readonly message: string; readonly wait_seconds?: number },
): Promise<McpToolResult> {
  const waitSeconds = input.wait_seconds ?? DEFAULT_TOOL_WAIT_SECONDS;
  if (waitSeconds !== 0) ctx.access.assertCanFollow(ctx.caller);
  const started = await ctx.access.createTask(ctx.caller, {
    bot: input.bot,
    text: input.message,
  });
  const task: PublicTask = await ctx.access.waitForTask(
    ctx.caller,
    started,
    waitSeconds * 1000,
    ctx.signal,
  );
  return okResult(task as unknown as Record<string, unknown>);
}

export async function handleGetTaskTool(
  ctx: StudioHandlerContext,
  input: { readonly task_id: string; readonly wait_seconds?: number },
): Promise<McpToolResult> {
  const waitSeconds = input.wait_seconds ?? DEFAULT_TOOL_WAIT_SECONDS;
  const started = await ctx.access.getTask(ctx.caller, input.task_id);
  const task: PublicTask = await ctx.access.waitForTask(
    ctx.caller,
    started,
    waitSeconds * 1000,
    ctx.signal,
  );
  return okResult(task as unknown as Record<string, unknown>);
}

export async function handleReplyTaskTool(
  ctx: StudioHandlerContext,
  input: { readonly task_id: string; readonly message: string; readonly wait_seconds?: number },
): Promise<McpToolResult> {
  const waitSeconds = input.wait_seconds ?? DEFAULT_TOOL_WAIT_SECONDS;
  if (waitSeconds !== 0) ctx.access.assertCanFollow(ctx.caller);
  const started = await ctx.access.sendToTask(ctx.caller, input.task_id, input.message);
  const task: PublicTask = await ctx.access.waitForTask(
    ctx.caller,
    started,
    waitSeconds * 1000,
    ctx.signal,
  );
  return okResult(task as unknown as Record<string, unknown>);
}
