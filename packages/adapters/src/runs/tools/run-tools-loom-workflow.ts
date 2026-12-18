import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import type {
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { DESIGNPOD_WORKFLOW_NODE_KINDS } from "@designpod/canvas-contracts/workflow-graph";
import type { DiagramSpec, DiagramTreeNodeSpec } from "@designpod/core/diagram";
import {
  layoutDiagram,
  mergeDiagramIntoWhiteboardJson,
  parseDiagramSpec,
} from "@designpod/core/diagram";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { pickLoomText } from "@designpod/studio-engine";
import { getSharedLoomBrowserService } from "@designpod/studio-engine/browser/agent-browser-service";
import { buildLoomCanvasMapForPrompt } from "@designpod/studio-engine/canvas-context";
import { assertOutboundHttpUrl } from "@designpod/studio-engine/inspiration/public-fetch";
import { readLoomBotDisabledSkillsSync } from "@designpod/studio-engine/lifecycle-cleanup";
import { createLoomMcpServer } from "@designpod/studio-engine/mcp-server";
import {
  deliverToNotificationChannel,
  LoomNotificationChannelStore,
} from "@designpod/studio-engine/notification-channels";
import { convertCanvasStateToWorkflowGraph } from "@designpod/studio-engine/workflows/canvas-to-workflow";
import { matchWorkflowsByIntent } from "@designpod/studio-engine/workflows/workflow-match";
import { createDefaultPresetWorkflows } from "@designpod/studio-engine/workflows/workflow-presets";
import { LoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner";
import { runOneShotModelPrompt } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  applyCanvasOpOnProject,
  createAesSecretCipher,
  getLoomServices,
  getRunLocale,
  resolveLoomWorkspacePathForRun,
  resolveRunLocale,
  resolveTargetProjectId,
  sanitizeSegment,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const DEFAULT_WAIT_MS = 12_000;
const MAX_WAIT_MS = 25_000;
const activeRunnersByRunId = new Map<string, LoomWorkflowRunner>();

function buildTreeFromMarkdownOutline(title: string, rawMarkdown: string): DiagramTreeNodeSpec {
  let seq = 0;
  const nextId = () => `wf-tree-${++seq}`;
  const root: DiagramTreeNodeSpec = {
    id: nextId(),
    title: title.trim() || "思维白板",
    children: [],
  };
  const lines = rawMarkdown
    .split(/\r?\n/)
    .map((line) => line.replace(/\t/g, "  "))
    .filter((line) => line.trim().length > 0 && !/^\s*```/.test(line));

  let currentSection: DiagramTreeNodeSpec | null = null;
  const listStack: Array<{ indent: number; node: DiagramTreeNodeSpec }> = [];

  for (const line of lines) {
    const headingMatch = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (headingMatch?.[2]) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2].replace(/[*_`]/g, "").trim();
      if (!text) continue;
      if (level === 1 && root.children.length === 0) {
        root.title = text;
        currentSection = null;
        listStack.length = 0;
        continue;
      }
      const section: DiagramTreeNodeSpec = { id: nextId(), title: text, children: [] };
      if (level <= 2 || !currentSection) {
        root.children.push(section);
        currentSection = section;
      } else {
        currentSection.children.push(section);
      }
      listStack.length = 0;
      continue;
    }

    const bulletMatch = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.+)$/);
    if (bulletMatch?.[2]) {
      const indent = bulletMatch[1]?.length ?? 0;
      const text = bulletMatch[2].replace(/[*_`]/g, "").trim();
      if (!text) continue;
      const node: DiagramTreeNodeSpec = { id: nextId(), title: text, children: [] };
      while (listStack.length > 0 && listStack[listStack.length - 1]!.indent >= indent) {
        listStack.pop();
      }
      const parent = listStack[listStack.length - 1]?.node ?? currentSection ?? root;
      parent.children.push(node);
      listStack.push({ indent, node });
    }
  }

  if (root.children.length === 0) {
    const fallbackLines = lines
      .map((l) => l.replace(/^[#>*\-\d.\s]+/, "").trim())
      .filter(Boolean)
      .slice(0, 8);
    for (const item of fallbackLines) {
      root.children.push({ id: nextId(), title: item.slice(0, 48), children: [] });
    }
  }
  return root;
}

function compileWorkflowWhiteboardJson(title: string, rawContent: string): string {
  const trimmed = rawContent.trim();
  const fenced = trimmed.match(/```(?:diagram|json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? trimmed;
  const parsedSpec = parseDiagramSpec(fenced);
  const spec: DiagramSpec = parsedSpec ?? {
    type: "tree",
    direction: "LR",
    title: title.trim() || "思维白板",
    groups: [],
    nodes: [],
    edges: [],
    root: buildTreeFromMarkdownOutline(title, rawContent),
  };
  const layout = layoutDiagram(spec);
  return mergeDiagramIntoWhiteboardJson("", spec, layout, {
    replaceBoard: true,
    title: title.trim() || spec.title,
    markdown: rawContent,
  }).json;
}

function isTerminalRunStatus(status: LoomWorkflowRun["status"]): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

function formatRunSummary(run: LoomWorkflowRun) {
  const steps = Object.values(run.stepRuns).map((step: LoomWorkflowStepRun) => ({
    nodeId: step.nodeId,
    status: step.status,
    ...(typeof step.outputText === "string" && step.outputText
      ? { outputText: step.outputText.slice(0, 600) }
      : {}),
    ...(step.outputPath ? { outputPath: step.outputPath } : {}),
    ...(step.outputImageUrl ? { outputImageUrl: step.outputImageUrl } : {}),
    ...(step.outputAssetIds?.length ? { outputAssetIds: step.outputAssetIds } : {}),
    ...(step.approvalQuestions?.length ? { approvalQuestions: step.approvalQuestions } : {}),
    ...(step.approvalAnswers ? { approvalAnswers: step.approvalAnswers } : {}),
    ...(step.error ? { error: step.error } : {}),
  }));

  return {
    id: run.id,
    workflowId: run.workflowId,
    status: run.status,
    ...(run.projectId ? { projectId: run.projectId } : {}),
    waitingNodeId: run.waitingNodeId ?? null,
    startedAt: run.startedAt,
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
    steps,
  };
}

function buildWorkflowRunner(
  ctx: RunContext,
  spaceKey: string,
  explicitLocale?: string | null,
): LoomWorkflowRunner {
  const locale = explicitLocale ?? getRunLocale(ctx);
  const dataDir = ctx.deps.dataDir!;
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(spaceKey);
  const assetStore = services.getPersonalAssetStore(spaceKey);
  const engineDataRoot = join(resolve(dataDir), "loom-engine");
  const notificationChannelStore = new LoomNotificationChannelStore(
    engineDataRoot,
    createAesSecretCipher(resolveEncryptionKey(process.env)),
  );
  const imageCacheDir = join(engineDataRoot, "workflow-asset-cache", spaceKey);

  return new LoomWorkflowRunner({
    store,
    runLlmPrompt: async (prompt, imagePaths, options) => {
      if (!ctx.runModel) {
        throw new Error(
          pickLoomText(
            locale,
            "当前运行未配置可用文本模型，无法执行工作流 AI 节点。",
            "No text model is configured for this run to execute workflow AI nodes.",
          ),
        );
      }
      return runOneShotModelPrompt(ctx.runModel, {
        prompt,
        imagePaths,
        ...(typeof options?.maxTokens === "number" ? { maxTokens: options.maxTokens } : {}),
        ...(typeof options?.timeoutMs === "number" ? { timeoutMs: options.timeoutMs } : {}),
      });
    },
    readCanvasContext: async (input) => {
      const wsPath = resolveLoomWorkspacePathForRun(
        dataDir,
        ctx.run.spaceId,
        input.agentId || ctx.bot.id,
        ctx.thread.groupId,
      );
      if (!wsPath) return null;
      return buildLoomCanvasMapForPrompt(wsPath, input.projectId);
    },
    readAsset: (assetId) => {
      try {
        const asset = assetStore.read(assetId);
        if (asset.deletedAt) return null;
        const latestVer = asset.versions.at(-1);
        let textContent: string | undefined;
        let imagePath: string | undefined;
        const mime = (latestVer?.mime || "").toLowerCase();
        if (
          asset.kind === "text" ||
          asset.kind === "webpage" ||
          mime.startsWith("text/") ||
          mime === "application/json"
        ) {
          try {
            textContent = assetStore
              .content(asset.id, latestVer?.id)
              .bytes.toString("utf8")
              .slice(0, 4000);
          } catch {
            // Non-fatal if blob is missing
          }
        } else if (asset.kind === "image" && latestVer) {
          try {
            mkdirSync(imageCacheDir, { recursive: true });
            const ext = extname(latestVer.filename || "") || ".png";
            const cachedPath = join(imageCacheDir, `${asset.id}-${latestVer.hash}${ext}`);
            if (!existsSync(cachedPath)) {
              writeFileSync(cachedPath, assetStore.content(asset.id, latestVer.id).bytes);
            }
            imagePath = cachedPath;
          } catch {
            // Non-fatal if image blob is missing
          }
        }
        return {
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          description: asset.description,
          ...(textContent ? { textContent } : {}),
          style: asset.style,
          tags: [...asset.tags, ...(asset.aiTags ?? [])],
          ...(imagePath ? { imagePath } : {}),
        };
      } catch {
        return null;
      }
    },
    generateMedia: async (input) => {
      await services.mediaReady;
      const compositeKey = `${spaceKey}::${input.agentId || "default"}`;
      const task = await services.mediaService.generate({
        agentId: compositeKey,
        surface: input.surface,
        prompt: input.prompt,
        ...(input.aspect ? { aspect: input.aspect } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.resolution ? { resolution: input.resolution } : {}),
        ...(input.length ? { length: input.length } : {}),
        ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
        ...(input.projectId ? { projectId: input.projectId } : {}),
      });
      const done = await services.mediaService.waitForTask(task.taskId, 240_000);
      if (done.status === "failed" || done.status === "interrupted") {
        throw new Error(done.error || "Workflow media generation failed.");
      }
      if (done.status !== "done" || !done.file?.path) {
        throw new Error(done.error || "Workflow media generation timed out.");
      }
      const cleanAgent = input.agentId || "default";
      const outPath = done.file.path;
      return {
        id: done.taskId,
        outputPath: outPath,
        previewUrl: `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${outPath
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
      };
    },
    saveArtifactToCanvas: async (input) => {
      const cleanAgent = sanitizeSegment(input.agentId) ?? ctx.bot.id;
      const compositeKey = `${spaceKey}::${cleanAgent}`;
      const isHtml = input.kind === "webpage";
      const isWhiteboard = input.kind === "whiteboard";
      const safeSlug =
        input.title
          .replace(/[^\p{L}\p{N}_-]+/gu, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || "workflow-output";
      const relPath =
        input.imagePath?.trim() ||
        (isWhiteboard
          ? `outputs/whiteboards/${Date.now().toString(36)}-${safeSlug}.reasoning.json`
          : `workflows/outputs/${Date.now().toString(36)}-${safeSlug}.${isHtml ? "html" : "md"}`);
      if (!input.imagePath && typeof input.content === "string") {
        const textToWrite = isWhiteboard
          ? compileWorkflowWhiteboardJson(input.title, input.content)
          : input.content;
        await services.canvasStore.writeFile({
          agentId: compositeKey,
          path: relPath,
          text: textToWrite,
        });
      }
      const savedLib = await assetStore
        .saveFromWorkspaceFile(services.canvasStore, {
          agentId: compositeKey,
          path: relPath,
          name: input.title || basename(relPath),
        })
        .catch(() => null);
      let cardId: string | undefined;
      if (input.deliverToCanvas !== false) {
        const targetProjectId =
          input.projectId || (await resolveTargetProjectId(services.canvasStore, compositeKey));
        const nodeKind =
          input.kind === "image"
            ? "image"
            : input.kind === "video"
              ? "video"
              : input.kind === "slides"
                ? "presentation"
                : input.kind === "webpage"
                  ? "webpage"
                  : isWhiteboard
                    ? "reasoning"
                    : "document";
        const upserted = await upsertNodeOnCanvas(services.canvasStore, compositeKey, {
          projectId: targetProjectId,
          kind: nodeKind,
          title: input.title,
          filePath: relPath,
          ...(typeof input.content === "string" && !isHtml && !isWhiteboard
            ? { content: input.content.slice(0, 2000) }
            : {}),
        }).catch(() => null);
        cardId = upserted?.nodeId;
      }
      return {
        path: relPath,
        ...(savedLib?.id ? { assetId: savedLib.id } : {}),
        ...(cardId ? { cardId } : {}),
      };
    },
    writeWorkspaceFile: async (input) => {
      const cleanAgent = sanitizeSegment(input.agentId) ?? ctx.bot.id;
      const compositeKey = `${spaceKey}::${cleanAgent}`;
      await services.canvasStore.writeFile({
        agentId: compositeKey,
        path: input.path,
        text: input.content,
      });
      const savedLib = await assetStore
        .saveFromWorkspaceFile(services.canvasStore, {
          agentId: compositeKey,
          path: input.path,
          name: input.title || basename(input.path),
        })
        .catch(() => null);
      return { path: input.path, ...(savedLib?.id ? { assetId: savedLib.id } : {}) };
    },
    deliverChannelMessage: async (input) => {
      const cleanAgent = sanitizeSegment(input.targetBotId) ?? ctx.bot.id;
      const compositeKey = `${spaceKey}::${cleanAgent}`;
      const logRel = `workflows/channel-inbox-${Date.now().toString(36)}.md`;
      await services.canvasStore.writeFile({
        agentId: compositeKey,
        path: logRel,
        text: pickLoomText(
          locale,
          `# 来自工作流「${input.workflowName}」的同步消息\n\n${input.message}`,
          `# Message from workflow "${input.workflowName}"\n\n${input.message}`,
        ),
      });
      return {
        delivered: true,
        summary: pickLoomText(
          locale,
          `已同步发送给助手「${cleanAgent}」（留档：${logRel}）`,
          `Delivered to assistant "${cleanAgent}" (logged at ${logRel})`,
        ),
      };
    },
    deliverNotificationChannels: async (input) => {
      const summaries: string[] = [];
      const errors: string[] = [];
      for (const channelId of input.channelIds) {
        const channel = notificationChannelStore.getDecrypted(spaceKey, channelId);
        if (!channel) {
          errors.push(
            pickLoomText(locale, `找不到渠道 ${channelId}`, `Channel not found: ${channelId}`),
          );
          continue;
        }
        if (!channel.enabled) {
          errors.push(
            pickLoomText(
              locale,
              `渠道「${channel.name}」已停用`,
              `Channel "${channel.name}" is disabled`,
            ),
          );
          continue;
        }
        try {
          const res = await deliverToNotificationChannel(channel, {
            title: input.title,
            message: input.message,
            workflowName: input.workflowName,
            runId: input.runId,
          });
          summaries.push(res.summary);
        } catch (err) {
          const errText = err instanceof Error ? err.message : String(err);
          errors.push(
            pickLoomText(locale, `${channel.name}：${errText}`, `${channel.name}: ${errText}`),
          );
        }
      }
      const summaryParts = [...summaries];
      const sep = pickLoomText(locale, "；", "; ");
      if (errors.length > 0 && summaries.length > 0) {
        summaryParts.push(
          pickLoomText(
            locale,
            `部分失败（${errors.join("；")}）`,
            `Partial failure (${errors.join("; ")})`,
          ),
        );
      }
      return {
        deliveredCount: summaries.length,
        summary:
          summaryParts.join(sep) ||
          errors.join(sep) ||
          pickLoomText(locale, "未发送任何消息", "No messages delivered"),
        ...(errors.length > 0 ? { errors } : {}),
      };
    },
    sendWebhook: async (input) => {
      const parsed = await assertOutboundHttpUrl(input.url);
      const res = await fetch(parsed.toString(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input.payload),
        signal: AbortSignal.timeout(15_000),
      });
      return { status: res.status };
    },
    getDisabledSkillsForAgent: (agentId) =>
      readLoomBotDisabledSkillsSync(dataDir, ctx.run.spaceId, agentId),
    runBrowserAction: async (input) => {
      const browserService = getSharedLoomBrowserService(engineDataRoot);
      const sessionId = `wf-browser-${randomUUID().slice(0, 8)}`;
      try {
        if (input.url) {
          await browserService.navigate(
            sessionId,
            { action: "load", url: input.url },
            "desktop",
            ctx.run.spaceId,
            { actor: "ai" },
          );
        }
        const action = input.action ?? "extract";
        if (action === "snapshot") {
          const snap = await browserService.snapshot(sessionId, { actor: "ai" });
          const text =
            snap.snapshot ||
            pickLoomText(
              locale,
              `已打开 ${snap.url} (${Object.keys(snap.refs).length} 个交互元素)`,
              `Opened ${snap.url} (${Object.keys(snap.refs).length} interactive elements)`,
            );
          return { text, url: snap.url };
        }
        if (action === "screenshot") {
          const shot = await browserService.captureScreenshot(sessionId, { actor: "ai" });
          const cleanAgent = sanitizeSegment(input.agentId) ?? ctx.bot.id;
          const compositeKey = `${spaceKey}::${cleanAgent}`;
          const relPath = `workflows/screenshots/wf-shot-${Date.now().toString(36)}.png`;
          await services.canvasStore.writeFile({
            agentId: compositeKey,
            path: relPath,
            base64: shot.bytes.toString("base64"),
          });
          return {
            text: pickLoomText(
              locale,
              `已截取网页画面：${shot.title} (${shot.url})`,
              `Captured webpage screenshot: ${shot.title} (${shot.url})`,
            ),
            url: shot.url,
            screenshotPath: relPath,
          };
        }
        if (action === "open") {
          return {
            text: input.url
              ? pickLoomText(locale, `已打开网页：${input.url}`, `Opened webpage: ${input.url}`)
              : pickLoomText(locale, "浏览器会话已就绪", "Browser session ready"),
            ...(input.url ? { url: input.url } : {}),
          };
        }
        const page = await browserService.extractPageContent(sessionId, { actor: "ai" });
        return {
          text: `# ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 4000)}`,
          url: page.url,
        };
      } finally {
        await browserService.closeSession(sessionId).catch(() => undefined);
      }
    },
    invokeTool: async (input) => {
      if (input.toolName === "loom_workflow") {
        throw new Error(
          pickLoomText(
            locale,
            "工作流 tool 节点禁止调用 loom_workflow，请改用 subworkflow 节点。",
            "Workflow tool nodes cannot invoke loom_workflow; use a subworkflow node instead.",
          ),
        );
      }
      const mcp = createLoomMcpServer({
        dataDir,
        spaceId: ctx.run.spaceId,
        agentId: sanitizeSegment(input.agentId) ?? ctx.bot.id,
      });
      const res = await mcp.callTool(input.toolName, input.args);
      const text = res.content
        .map((c) => c.text)
        .join("\n")
        .trim();
      if (res.isError) {
        throw new Error(
          text ||
            pickLoomText(
              locale,
              `工具 ${input.toolName} 执行失败`,
              `Tool ${input.toolName} failed`,
            ),
        );
      }
      return {
        text:
          text ||
          pickLoomText(
            locale,
            `工具 ${input.toolName} 执行完成`,
            `Tool ${input.toolName} completed`,
          ),
        data: res.structuredContent,
      };
    },
    executeCanvasOp: async (input) => {
      const cleanAgent = sanitizeSegment(input.agentId) ?? ctx.bot.id;
      const compositeKey = `${spaceKey}::${cleanAgent}`;
      const projectId =
        input.projectId || (await resolveTargetProjectId(services.canvasStore, compositeKey));
      if (input.operation === "touch_card") {
        const cardId = typeof input.args.cardId === "string" ? input.args.cardId : "";
        if (!cardId) {
          throw new Error(
            pickLoomText(locale, "touch_card 需要提供 cardId", "touch_card requires cardId"),
          );
        }
        const applied = await applyCanvasOpOnProject(
          services.canvasStore,
          compositeKey,
          projectId,
          {
            type: "touch-card",
            id: cardId,
            ...(typeof input.args.note === "string" ? { note: input.args.note } : {}),
          },
        );
        return {
          text: pickLoomText(locale, `已刷新画布卡片 ${cardId}`, `Refreshed canvas card ${cardId}`),
          cardId,
          data: applied,
        };
      }
      const title =
        (typeof input.args.title === "string" && input.args.title.trim()) ||
        pickLoomText(locale, "工作流画布卡片", "Workflow Canvas Card");
      const kind = (typeof input.args.kind === "string" && input.args.kind.trim()) || "document";
      const upserted = await upsertNodeOnCanvas(services.canvasStore, compositeKey, {
        projectId,
        ...(typeof input.args.cardId === "string" && input.args.cardId.trim()
          ? { cardId: input.args.cardId.trim() }
          : {}),
        kind: kind as never,
        title,
        ...(typeof input.args.content === "string" ? { content: input.args.content } : {}),
        ...(typeof input.args.filePath === "string" ? { filePath: input.args.filePath } : {}),
      });
      return {
        text: pickLoomText(
          locale,
          `已更新画布卡片「${title}」(${upserted.nodeId})`,
          `Updated canvas card "${title}" (${upserted.nodeId})`,
        ),
        cardId: upserted.nodeId,
        data: upserted,
      };
    },
  });
}

async function buildWorkflowCapabilitiesPayload(
  ctx: RunContext,
  spaceKey: string,
  locale: string | null,
) {
  const dataDir = ctx.deps.dataDir!;
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(spaceKey);
  const assetStore = services.getPersonalAssetStore(spaceKey);
  const engineDataRoot = join(resolve(dataDir), "loom-engine");

  let mediaModels: {
    imageModels?: readonly { id: string; label?: string; provider?: string }[];
    videoModels?: readonly { id: string; label?: string; provider?: string }[];
  } = {};
  try {
    await services.mediaReady;
    const raw = services.mediaService.getModels(locale ?? undefined) as {
      imageModels?: { id: string; label?: string; provider?: string }[];
      videoModels?: { id: string; label?: string; provider?: string }[];
    };
    mediaModels = {
      imageModels: (raw.imageModels ?? []).slice(0, 30).map((m) => ({
        id: m.id,
        ...(m.label ? { label: m.label } : {}),
        ...(m.provider ? { provider: m.provider } : {}),
      })),
      videoModels: (raw.videoModels ?? []).slice(0, 30).map((m) => ({
        id: m.id,
        ...(m.label ? { label: m.label } : {}),
        ...(m.provider ? { provider: m.provider } : {}),
      })),
    };
  } catch {
    // Non-fatal if media bridge is unavailable
  }

  let notificationChannels: Array<{
    id: string;
    name: string;
    provider: string;
    enabled: boolean;
  }> = [];
  try {
    const channelStore = new LoomNotificationChannelStore(
      engineDataRoot,
      createAesSecretCipher(resolveEncryptionKey(process.env)),
    );
    notificationChannels = channelStore.list(spaceKey, locale).map((ch) => ({
      id: ch.id,
      name: ch.name,
      provider: ch.provider,
      enabled: ch.enabled,
    }));
  } catch {
    // Non-fatal if channel store cannot be opened
  }

  let recentAssets: Array<{ id: string; name: string; kind: string }> = [];
  let totalAssets = 0;
  try {
    const listed = assetStore.list({});
    const items = Array.isArray(listed)
      ? listed
      : Array.isArray((listed as { items?: unknown[] })?.items)
        ? (listed as { items: Array<{ id: string; name: string; kind: string }> }).items
        : [];
    totalAssets = items.length;
    recentAssets = items.slice(0, 15).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
    }));
  } catch {
    // Non-fatal if asset store fails
  }

  const nodeCatalog = [
    {
      kind: "trigger",
      category: "input",
      summary: "Workflow entry point: manual brief, chat intent match, cron schedule, or webhook.",
      keyConfig: {
        triggerType: ["manual", "chat", "schedule", "webhook"],
        defaultInput: "Default brief when started manually",
        includeCanvasContext: "Boolean — read cards from active canvas project",
        scenario: "Natural-language trigger scenario for chat-triggered workflows",
        scheduleFreq: ["每天", "每周", "每月", "每小时"],
        scheduleTime: "Time string e.g. '09:00'",
      },
    },
    {
      kind: "asset",
      category: "input",
      summary:
        "Inject personal library assets (reference images, docs, brand guidelines) or fixed text.",
      keyConfig: {
        assetIds: "Array of personal asset IDs",
        text: "Optional inline reference text or brand/style constraints",
      },
    },
    {
      kind: "llm",
      category: "ai",
      summary: "AI reasoning / copywriting / prompt-engineering step with template variables.",
      keyConfig: {
        executionMode: ["model", "agent"],
        model: "Optional text model override (provider::modelId)",
        agentId: "Optional specialized assistant ID when executionMode='agent'",
        prompt: "Prompt template supporting {{input}} and {{<nodeId>.output}}",
        system: "Optional system role instruction",
        skills: "Optional skill names array",
        assetIds: "Optional personal asset IDs",
      },
    },
    {
      kind: "condition",
      category: "condition",
      summary:
        "AI or rule-based branching node routing downstream edges by branch ID (e.g. yes / no).",
      keyConfig: {
        rule: "Evaluation criterion for routing",
        routes: "Array of { id, label, condition? } matched against outgoing edge.branch",
        maxLoops: "1-5 (default 2) for bounded rewrite loops",
      },
    },
    {
      kind: "approval",
      category: "condition",
      summary:
        "Human-in-the-loop pause node presenting interactive choices or feedback before continuing.",
      keyConfig: {
        mode: ["ai", "custom"],
        questionPrompt: "Instruction for AI to generate structured review questions",
        maxQuestions: "1-5 (default 2)",
        questions: "Static [{ id, title, type, options }] list when mode='custom'",
      },
    },
    {
      kind: "artifact",
      category: "output",
      summary:
        "Generate rich creative outputs (document, webpage, slides, whiteboard, image, video) and deliver to canvas.",
      keyConfig: {
        kind: ["document", "webpage", "slides", "whiteboard", "image", "video"],
        title: "Deliverable title shown on canvas card",
        prompt: "Generation prompt template ({{input}} / {{<nodeId>.output}})",
        model: "Optional configured image/video model ID from mediaModels",
        aspect: "Aspect ratio (e.g. '1:1', '3:4', '16:9', '9:16')",
        resolution: "Image quality ('1K', '2K', '4K')",
        deliverToCanvas: "Boolean (default true) to place output card on canvas",
      },
    },
    {
      kind: "notify",
      category: "output",
      summary:
        "Send completion alerts, save files, post to chat, or push to external IM channels / webhooks.",
      keyConfig: {
        target: ["notify", "file", "channel", "messaging", "webhook"],
        title: "Notification title",
        message: "Notification body supporting {{input}} and {{<nodeId>.output}}",
        channelIds: "Array of configured channel IDs when target='messaging'",
        filePath: "Workspace file path when target='file'",
      },
    },
    {
      kind: "browser",
      category: "advanced",
      summary:
        "Open URL, inspect page DOM/snapshot, or capture reference screenshot inside workflow.",
      keyConfig: { action: ["open", "snapshot", "screenshot"], url: "Target URL" },
    },
    {
      kind: "tool",
      category: "advanced",
      summary: "Invoke a Loom MCP tool directly inside a deterministic step.",
      keyConfig: { toolName: "Registered Loom tool name", args: "JSON tool arguments" },
    },
    {
      kind: "canvas_op",
      category: "advanced",
      summary: "Read or mutate cards on a target canvas project.",
      keyConfig: { operation: "Canvas operation type", projectId: "Target project ID" },
    },
    {
      kind: "subworkflow",
      category: "advanced",
      summary: "Invoke another saved workflow as a reusable modular step.",
      keyConfig: { workflowId: "Child workflow ID", inputTemplate: "Prompt forwarded to child" },
    },
    {
      kind: "note",
      category: "annotation",
      summary: "Non-executable sticky note explaining workflow sections or team conventions.",
      keyConfig: { text: "Annotation text" },
    },
  ];

  return {
    ok: true,
    action: "capabilities",
    nodeCatalog,
    templateVariables: [
      "{{input}} — combined output from upstream connected nodes (or trigger input)",
      "{{node_id}} — exact text output from a specific upstream node ID",
    ],
    mediaModels,
    notificationChannels,
    librarySummary: {
      totalAssets,
      recentAssets,
    },
    savedWorkflowCount: store.list().length,
    presetCount: createDefaultPresetWorkflows().length,
  };
}

async function loomListWorkflows(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { getWorkflowStore } = getLoomServices(ctx.deps.dataDir);
  const store = getWorkflowStore(scoped.spaceKey);
  const workflowId =
    typeof call.args.workflow_id === "string" && call.args.workflow_id.trim()
      ? call.args.workflow_id.trim()
      : undefined;
  const intentText =
    typeof call.args.intent === "string" && call.args.intent.trim() ? call.args.intent.trim() : "";
  const explicitAction =
    typeof call.args.action === "string" && call.args.action.trim()
      ? call.args.action.trim()
      : undefined;
  const action = explicitAction ?? (workflowId ? "get" : intentText ? "match_intent" : "list");

  try {
    if (action === "capabilities") {
      const locale = await resolveRunLocale(ctx);
      return call.finish(await buildWorkflowCapabilitiesPayload(ctx, scoped.spaceKey, locale));
    }

    if (action === "match_intent") {
      if (!intentText) {
        return call.finish({ error: "intent is required when action='match_intent'." });
      }
      const matches = matchWorkflowsByIntent(store.list(), intentText);
      return call.finish({ ok: true, action: "match_intent", intent: intentText, matches });
    }

    if (action === "list_presets") {
      const existingNames = new Set(store.list().map((wf) => wf.name.trim().toLowerCase()));
      const presets = createDefaultPresetWorkflows().map((preset, index) => ({
        index: index + 1,
        name: preset.name,
        description: preset.description ?? "",
        nodeCount: preset.nodes.length,
        edgeCount: preset.edges.length,
        alreadyInSpace: existingNames.has(preset.name.trim().toLowerCase()),
        nodes: preset.nodes.map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          config: n.config,
        })),
        edges: preset.edges,
      }));
      return call.finish({ ok: true, action: "list_presets", presets });
    }

    if (action === "get" || workflowId) {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='get'." });
      }
      const wf = store.get(workflowId);
      if (!wf) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      const runs = store.listRuns(wf.id, 10).map(formatRunSummary);
      return call.finish({
        ok: true,
        workflow: {
          id: wf.id,
          name: wf.name,
          description: wf.description,
          nodes: wf.nodes.map((node) => ({
            id: node.id,
            kind: node.kind,
            title: node.title,
            ...(node.subtitle ? { subtitle: node.subtitle } : {}),
            position: node.position,
            config: node.config,
          })),
          edges: wf.edges,
        },
        recentRuns: runs,
      });
    }

    if (action !== "list") {
      return call.finish({ error: `Unsupported loom_workflow query action: ${action}` });
    }

    const workflows = store.list().map((wf) => {
      const latestRun = store.listRuns(wf.id, 1)[0];
      return {
        id: wf.id,
        name: wf.name,
        description: wf.description,
        nodeCount: wf.nodes.length,
        edgeCount: wf.edges.length,
        ...(latestRun
          ? {
              latestRun: {
                id: latestRun.id,
                status: latestRun.status,
                startedAt: latestRun.startedAt,
              },
            }
          : {}),
      };
    });
    return call.finish({ ok: true, workflows });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function waitForWorkflowWindow(
  runner: LoomWorkflowRunner,
  store: ReturnType<ReturnType<typeof getLoomServices>["getWorkflowStore"]>,
  runId: string,
  waitMs: number,
  fallbackRun: LoomWorkflowRun,
): Promise<LoomWorkflowRun> {
  // Always auto-evict the cached runner once the workflow settles so RunContext / credentials cannot leak.
  void runner.waitForIdle(runId).finally(() => {
    const current = store.getRun(runId);
    if (!current || isTerminalRunStatus(current.status)) {
      if (activeRunnersByRunId.get(runId) === runner) {
        activeRunnersByRunId.delete(runId);
      }
    }
  });
  if (waitMs > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        runner.waitForIdle(runId),
        new Promise<void>((resolveTimer) => {
          timer = setTimeout(resolveTimer, waitMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const latest = store.getRun(runId) ?? fallbackRun;
  if (isTerminalRunStatus(latest.status)) {
    activeRunnersByRunId.delete(runId);
  }
  return latest;
}

async function loomRunWorkflow(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const rawAction =
    typeof call.args.action === "string" && call.args.action.trim()
      ? call.args.action.trim()
      : "start";
  const action = rawAction === "status" ? "get_status" : rawAction;
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getWorkflowStore(scoped.spaceKey);
  const locale = await resolveRunLocale(ctx);

  const rawWait =
    typeof call.args.wait_ms === "number" && Number.isFinite(call.args.wait_ms)
      ? Math.trunc(call.args.wait_ms)
      : DEFAULT_WAIT_MS;
  const waitMs = Math.max(0, Math.min(MAX_WAIT_MS, rawWait));

  try {
    if (action === "get_status") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId)
        return call.finish({ error: "run_id is required when inspecting workflow status." });
      const run = store.getRun(runId);
      if (!run) return call.finish({ error: `Workflow run not found: ${runId}` });
      return call.finish({ ok: true, run: formatRunSummary(run) });
    }

    if (action === "approve_step") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='approve_step'." });
      const existingRun = store.getRun(runId);
      if (!existingRun) return call.finish({ error: `Workflow run not found: ${runId}` });

      const requestedNodeId =
        typeof call.args.node_id === "string" && call.args.node_id.trim()
          ? call.args.node_id.trim()
          : (existingRun.waitingNodeId ?? "");
      if (!requestedNodeId) {
        return call.finish({
          error: "node_id is required when the run does not currently have a waitingNodeId.",
        });
      }

      const rawAnswers = isRecord(call.args.answers) ? call.args.answers : undefined;
      const answers = rawAnswers
        ? Object.fromEntries(
            Object.entries(rawAnswers).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined;
      const rawMulti = isRecord(call.args.multi_answers) ? call.args.multi_answers : undefined;
      const multiAnswers = rawMulti
        ? Object.fromEntries(
            Object.entries(rawMulti)
              .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
              .map(([k, arr]) => [k, arr.filter((v): v is string => typeof v === "string")]),
          )
        : undefined;

      const approvalInput: LoomWorkflowApprovalSubmitInput = {
        ...(answers ? { answers } : {}),
        ...(multiAnswers ? { multiAnswers } : {}),
        ...(typeof call.args.skipped === "boolean" ? { skipped: call.args.skipped } : {}),
        ...(typeof call.args.regenerate === "boolean" ? { regenerate: call.args.regenerate } : {}),
        ...(typeof call.args.custom_note === "string" ? { customNote: call.args.custom_note } : {}),
      };

      const runner =
        activeRunnersByRunId.get(runId) ?? buildWorkflowRunner(ctx, scoped.spaceKey, locale);
      activeRunnersByRunId.set(runId, runner);
      const updated = runner.submitApproval(runId, requestedNodeId, approvalInput);
      const latest = await waitForWorkflowWindow(runner, store, runId, waitMs, updated);
      return call.finish({
        ok: true,
        action: "approve_step",
        completed: isTerminalRunStatus(latest.status),
        run: formatRunSummary(latest),
      });
    }

    if (action === "rerun_step") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='rerun_step'." });
      const nodeId = typeof call.args.node_id === "string" ? call.args.node_id.trim() : "";
      if (!nodeId) return call.finish({ error: "node_id is required when action='rerun_step'." });
      const cascade = call.args.cascade !== false;

      const runner =
        activeRunnersByRunId.get(runId) ?? buildWorkflowRunner(ctx, scoped.spaceKey, locale);
      activeRunnersByRunId.set(runId, runner);
      const updated = runner.rerunStep(runId, nodeId, cascade);
      const latest = await waitForWorkflowWindow(runner, store, runId, waitMs, updated);
      return call.finish({
        ok: true,
        action: "rerun_step",
        completed: isTerminalRunStatus(latest.status),
        run: formatRunSummary(latest),
      });
    }

    if (action === "cancel") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='cancel'." });
      const runner =
        activeRunnersByRunId.get(runId) ?? buildWorkflowRunner(ctx, scoped.spaceKey, locale);
      const cancelled = runner.cancelRun(runId);
      activeRunnersByRunId.delete(runId);
      return call.finish({
        ok: true,
        action: "cancel",
        cancelled: true,
        run: formatRunSummary(cancelled),
      });
    }

    if (action !== "start") {
      return call.finish({ error: `Unsupported loom_workflow run action: ${rawAction}` });
    }

    const workflowId =
      typeof call.args.workflow_id === "string" ? call.args.workflow_id.trim() : "";
    if (!workflowId) return call.finish({ error: "workflow_id is required when action='start'." });
    const wf = store.get(workflowId);
    if (!wf) return call.finish({ error: `Workflow not found: ${workflowId}` });

    const requestedProjectId =
      typeof call.args.project_id === "string" && call.args.project_id.trim()
        ? call.args.project_id.trim()
        : undefined;
    const projectId = requestedProjectId
      ? await resolveTargetProjectId(services.canvasStore, scoped.key, requestedProjectId)
      : undefined;
    const triggerInput =
      typeof call.args.trigger_input === "string" ? call.args.trigger_input : undefined;

    const runner = buildWorkflowRunner(ctx, scoped.spaceKey, locale);
    const started = runner.startRun(workflowId, {
      ...(triggerInput !== undefined ? { triggerInput } : {}),
      agentId: scoped.agentId,
      ...(projectId ? { projectId } : {}),
    });
    activeRunnersByRunId.set(started.id, runner);

    const latest = await waitForWorkflowWindow(runner, store, started.id, waitMs, started);
    return call.finish({
      ok: true,
      completed: isTerminalRunStatus(latest.status),
      run: formatRunSummary(latest),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

const VALID_NODE_KINDS = new Set<string>(DESIGNPOD_WORKFLOW_NODE_KINDS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function estimateNodeHeight(node: LoomWorkflowNode): number {
  if (node.kind === "approval") return 460;
  if (node.kind === "artifact" || node.kind === "media") {
    const kind = typeof node.config.kind === "string" ? node.config.kind : "";
    return kind === "image" || kind === "video" ? 500 : 420;
  }
  if (node.kind === "llm") return 380;
  if (node.kind === "condition") return 400;
  if (node.kind === "trigger" || node.kind === "asset") return 340;
  return 280;
}

function findBackEdges(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): Set<string> {
  const outBySource = new Map<string, LoomWorkflowEdge[]>();
  for (const e of edges) {
    const list = outBySource.get(e.source) ?? [];
    list.push(e);
    outBySource.set(e.source, list);
  }
  const color = new Map<string, 0 | 1 | 2>();
  const back = new Set<string>();
  const visit = (id: string) => {
    color.set(id, 1);
    for (const edge of outBySource.get(id) ?? []) {
      const c = color.get(edge.target) ?? 0;
      if (c === 1) {
        back.add(edge.id);
      } else if (c === 0) {
        visit(edge.target);
      }
    }
    color.set(id, 2);
  };
  for (const n of nodes) {
    if ((color.get(n.id) ?? 0) === 0) visit(n.id);
  }
  return back;
}

function computeCleanWorkflowLayout(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): LoomWorkflowNode[] {
  if (nodes.length === 0) return [];
  const backEdges = findBackEdges(nodes, edges);
  const forwardEdges = edges.filter((e) => !backEdges.has(e.id));

  const depth = new Map<string, number>();
  for (const n of nodes) depth.set(n.id, 0);
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of forwardEdges) {
      const sd = depth.get(edge.source) ?? 0;
      const td = depth.get(edge.target) ?? 0;
      if (sd + 1 > td) {
        depth.set(edge.target, sd + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const columns = new Map<number, LoomWorkflowNode[]>();
  for (const n of nodes) {
    const col = depth.get(n.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(n);
    columns.set(col, list);
  }

  const colWidth = 460;
  const rowGap = 56;
  const startX = 60;
  const centerY = 360;
  const posById = new Map<string, { x: number; y: number }>();

  for (const [colIdx, colNodes] of Array.from(columns.entries()).sort((a, b) => a[0] - b[0])) {
    const heights = colNodes.map(estimateNodeHeight);
    const totalHeight =
      heights.reduce((sum, h) => sum + h, 0) + Math.max(0, colNodes.length - 1) * rowGap;
    let cursorY = Math.round(centerY - totalHeight / 2);
    if (colNodes.length === 1) {
      cursorY = Math.max(80, Math.round(centerY - heights[0]! / 2));
    }
    const x = startX + colIdx * colWidth;
    for (let i = 0; i < colNodes.length; i++) {
      const node = colNodes[i]!;
      posById.set(node.id, { x, y: cursorY });
      cursorY += heights[i]! + rowGap;
    }
  }

  // Shift entire graph down if any node went above y=40
  let minY = Infinity;
  for (const pos of posById.values()) {
    if (pos.y < minY) minY = pos.y;
  }
  const shiftY = minY < 40 ? 40 - minY : 0;

  return nodes.map((n) => {
    const pos = posById.get(n.id) ?? { x: 60, y: 120 };
    return {
      ...n,
      position: { x: pos.x, y: pos.y + shiftY },
    };
  });
}

function normalizeAndValidateGraph(
  rawNodes: unknown,
  rawEdges: unknown,
  autoLayout: boolean,
):
  | { nodes: LoomWorkflowNode[]; edges: LoomWorkflowEdge[]; warnings: string[] }
  | { error: string } {
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    return { error: "nodes must be a non-empty array of workflow nodes." };
  }
  const seenIds = new Set<string>();
  const nodes: LoomWorkflowNode[] = [];
  let missingAnyPosition = false;

  for (let i = 0; i < rawNodes.length; i++) {
    const item = rawNodes[i];
    if (!isRecord(item)) {
      return { error: `nodes[${i}] must be an object.` };
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return { error: `nodes[${i}].id must be a non-empty string.` };
    if (seenIds.has(id)) return { error: `Duplicate node id: "${id}".` };
    seenIds.add(id);

    const kindRaw = typeof item.kind === "string" ? item.kind.trim() : "";
    if (!VALID_NODE_KINDS.has(kindRaw)) {
      return {
        error: `nodes[${i}].kind "${kindRaw}" is invalid. Allowed kinds: ${DESIGNPOD_WORKFLOW_NODE_KINDS.join(", ")}.`,
      };
    }
    const kind = kindRaw as LoomWorkflowNodeKind;

    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title) return { error: `nodes[${i}].title must be a non-empty string.` };

    const subtitle =
      typeof item.subtitle === "string" && item.subtitle.trim() ? item.subtitle.trim() : undefined;
    const rawPos = isRecord(item.position) ? item.position : null;
    const hasValidPos =
      rawPos !== null &&
      typeof rawPos.x === "number" &&
      Number.isFinite(rawPos.x) &&
      typeof rawPos.y === "number" &&
      Number.isFinite(rawPos.y);
    if (!hasValidPos) missingAnyPosition = true;

    const config = isRecord(item.config) ? { ...item.config } : {};

    nodes.push({
      id,
      kind,
      title,
      ...(subtitle ? { subtitle } : {}),
      position: hasValidPos
        ? { x: Math.round(rawPos!.x as number), y: Math.round(rawPos!.y as number) }
        : { x: 60 + i * 420, y: 180 },
      config,
    });
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edges: LoomWorkflowEdge[] = [];
  const seenEdgeKey = new Set<string>();
  const seenEdgeId = new Set<string>();
  const warnings: string[] = [];

  if (rawEdges !== undefined) {
    if (!Array.isArray(rawEdges)) {
      return { error: "edges must be an array." };
    }
    for (let i = 0; i < rawEdges.length; i++) {
      const item = rawEdges[i];
      if (!isRecord(item)) return { error: `edges[${i}] must be an object.` };
      const source = typeof item.source === "string" ? item.source.trim() : "";
      const target = typeof item.target === "string" ? item.target.trim() : "";
      if (!source || !target) {
        return { error: `edges[${i}] requires non-empty source and target node IDs.` };
      }
      if (source === target) {
        return { error: `edges[${i}] cannot connect node "${source}" to itself.` };
      }
      const srcNode = nodeById.get(source);
      const dstNode = nodeById.get(target);
      if (!srcNode) return { error: `edges[${i}].source "${source}" does not exist in nodes.` };
      if (!dstNode) return { error: `edges[${i}].target "${target}" does not exist in nodes.` };
      if (dstNode.kind === "trigger" || dstNode.kind === "note") {
        return {
          error: `edges[${i}].target "${target}" (${dstNode.kind}) cannot receive incoming edges.`,
        };
      }
      if (srcNode.kind === "note") {
        return {
          error: `edges[${i}].source "${source}" (note) cannot emit outgoing edges.`,
        };
      }

      let branch =
        typeof item.branch === "string" && item.branch.trim() ? item.branch.trim() : undefined;
      let label =
        typeof item.label === "string" && item.label.trim() ? item.label.trim() : undefined;

      if (srcNode.kind === "condition") {
        const routes = Array.isArray(srcNode.config.routes)
          ? (srcNode.config.routes as Array<{ id?: unknown; label?: unknown }>).filter(
              (r) => r && typeof r.id === "string" && r.id.trim().length > 0,
            )
          : [];
        if (!branch) {
          branch = routes[0]?.id ? String(routes[0].id).trim() : "yes";
          warnings.push(
            `Edge ${source} -> ${target} from condition node had no branch; defaulted to "${branch}".`,
          );
        }
        if (!label && routes.length > 0) {
          const matchedRoute = routes.find((r) => String(r.id).trim() === branch);
          if (matchedRoute && typeof matchedRoute.label === "string" && matchedRoute.label.trim()) {
            label = matchedRoute.label.trim();
          }
        }
      }

      const dedupeKey = `${source}->${target}:${branch ?? ""}`;
      if (seenEdgeKey.has(dedupeKey)) continue;
      seenEdgeKey.add(dedupeKey);

      let edgeId =
        typeof item.id === "string" && item.id.trim()
          ? item.id.trim()
          : `e-${source}-${target}${branch ? `-${branch}` : ""}`;
      if (seenEdgeId.has(edgeId)) {
        edgeId = `${edgeId}-${i + 1}`;
      }
      seenEdgeId.add(edgeId);

      edges.push({
        id: edgeId,
        source,
        target,
        ...(branch ? { branch } : {}),
        ...(label ? { label } : {}),
      });
    }
  }

  // Helpful structural warnings (non-blocking)
  const triggerNode = nodes.find((n) => n.kind === "trigger");
  const hasApproval = nodes.some((n) => n.kind === "approval");
  if (
    triggerNode &&
    (triggerNode.config.triggerType === "schedule" ||
      triggerNode.config.triggerType === "webhook") &&
    hasApproval
  ) {
    warnings.push(
      "This workflow combines an unattended schedule/webhook trigger with an approval node, which will pause runs until a human approves.",
    );
  }
  for (const cond of nodes.filter((n) => n.kind === "condition")) {
    const outBranches = new Set(edges.filter((e) => e.source === cond.id).map((e) => e.branch));
    if (outBranches.size < 2) {
      warnings.push(
        `Condition node "${cond.title}" (${cond.id}) has fewer than 2 wired outgoing branches; consider adding a fallback branch.`,
      );
    }
  }

  const finalNodes =
    autoLayout || missingAnyPosition ? computeCleanWorkflowLayout(nodes, edges) : nodes;

  return { nodes: finalNodes, edges, warnings };
}

async function loomSaveWorkflow(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getWorkflowStore(scoped.spaceKey);
  const locale = await resolveRunLocale(ctx);

  const explicitAction =
    typeof call.args.action === "string" && call.args.action.trim()
      ? call.args.action.trim()
      : undefined;
  const workflowId =
    typeof call.args.workflow_id === "string" && call.args.workflow_id.trim()
      ? call.args.workflow_id.trim()
      : undefined;
  const fromCanvasProject =
    typeof call.args.from_canvas_project === "string" && call.args.from_canvas_project.trim()
      ? call.args.from_canvas_project.trim()
      : undefined;
  const nodeIdsFilter = Array.isArray(call.args.node_ids)
    ? call.args.node_ids.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const name = typeof call.args.name === "string" ? call.args.name.trim() : undefined;
  const description =
    typeof call.args.description === "string" ? call.args.description.trim() : undefined;
  const icon =
    typeof call.args.icon === "string" && call.args.icon.trim() ? call.args.icon.trim() : undefined;
  const hasExplicitAutoLayout = typeof call.args.auto_layout === "boolean";
  const autoLayout = call.args.auto_layout !== false;

  const patchNodesArg = Array.isArray(call.args.patch_nodes) ? call.args.patch_nodes : undefined;
  const addNodesArg = Array.isArray(call.args.add_nodes) ? call.args.add_nodes : undefined;
  const removeNodeIdsArg = Array.isArray(call.args.remove_node_ids)
    ? call.args.remove_node_ids.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const addEdgesArg = Array.isArray(call.args.add_edges) ? call.args.add_edges : undefined;
  const removeEdgeIdsArg = Array.isArray(call.args.remove_edge_ids)
    ? call.args.remove_edge_ids.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const hasIncrementalOps = Boolean(
    patchNodesArg?.length ||
      addNodesArg?.length ||
      removeNodeIdsArg?.length ||
      addEdgesArg?.length ||
      removeEdgeIdsArg?.length,
  );
  const resolvedAction = explicitAction ?? (workflowId && hasIncrementalOps ? "patch" : "save");

  try {
    if (resolvedAction === "delete") {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='delete'." });
      }
      const deleted = store.delete(workflowId);
      if (!deleted) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      return call.finish({ ok: true, action: "deleted", workflowId });
    }

    if (resolvedAction === "duplicate") {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='duplicate'." });
      }
      const existing = store.get(workflowId);
      if (!existing) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      const copyName =
        name || pickLoomText(locale, `${existing.name}（副本）`, `${existing.name} (Copy)`);
      const cloned = store.create({
        name: copyName,
        description: description !== undefined ? description : existing.description,
        ...(icon || existing.icon ? { icon: icon ?? existing.icon } : {}),
        nodes: existing.nodes.map((n) => ({
          ...n,
          position: { ...n.position },
          config: { ...n.config },
        })),
        edges: existing.edges.map((e) => ({ ...e })),
      });
      return call.finish({
        ok: true,
        action: "duplicated",
        sourceWorkflowId: workflowId,
        workflow: {
          id: cloned.id,
          name: cloned.name,
          description: cloned.description,
          nodeCount: cloned.nodes.length,
          edgeCount: cloned.edges.length,
          nodes: cloned.nodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            position: n.position,
          })),
          edges: cloned.edges,
        },
      });
    }

    if (resolvedAction === "patch") {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='patch'." });
      }
      const existing = store.get(workflowId);
      if (!existing) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }

      const removeNodeSet = new Set((removeNodeIdsArg ?? []).map((id) => id.trim()));
      const patchedNodeIds: string[] = [];
      const addedNodeIds: string[] = [];
      const removedNodeIds: string[] = [];

      const workingNodes: LoomWorkflowNode[] = [];
      const patchById = new Map<string, Record<string, unknown>>();
      for (const rawPatch of patchNodesArg ?? []) {
        if (!isRecord(rawPatch) || typeof rawPatch.id !== "string" || !rawPatch.id.trim()) {
          continue;
        }
        patchById.set(rawPatch.id.trim(), rawPatch);
      }

      for (const node of existing.nodes) {
        if (removeNodeSet.has(node.id)) {
          removedNodeIds.push(node.id);
          continue;
        }
        const patch = patchById.get(node.id);
        if (!patch) {
          workingNodes.push(node);
          continue;
        }
        const nextKind =
          typeof patch.kind === "string" &&
          (DESIGNPOD_WORKFLOW_NODE_KINDS as readonly string[]).includes(patch.kind)
            ? (patch.kind as LoomWorkflowNodeKind)
            : node.kind;
        const nextTitle =
          typeof patch.title === "string" && patch.title.trim() ? patch.title.trim() : node.title;
        const nextSubtitle =
          typeof patch.subtitle === "string" ? patch.subtitle.trim() : node.subtitle;
        const nextPos =
          isRecord(patch.position) &&
          typeof patch.position.x === "number" &&
          typeof patch.position.y === "number"
            ? { x: Math.round(patch.position.x), y: Math.round(patch.position.y) }
            : node.position;
        const patchConfig = isRecord(patch.config) ? patch.config : undefined;
        const nextConfig = patchConfig
          ? patch.replace_config === true
            ? { ...patchConfig }
            : { ...node.config, ...patchConfig }
          : node.config;

        workingNodes.push({
          ...node,
          kind: nextKind,
          title: nextTitle,
          ...(nextSubtitle !== undefined ? { subtitle: nextSubtitle } : {}),
          position: nextPos,
          config: nextConfig,
        });
        patchedNodeIds.push(node.id);
      }

      const existingIds = new Set(workingNodes.map((n) => n.id));
      for (const rawAdd of addNodesArg ?? []) {
        if (!isRecord(rawAdd)) continue;
        const id = typeof rawAdd.id === "string" && rawAdd.id.trim() ? rawAdd.id.trim() : "";
        if (!id || existingIds.has(id)) continue;
        existingIds.add(id);
        addedNodeIds.push(id);
        workingNodes.push(rawAdd as unknown as LoomWorkflowNode);
      }

      const removeEdgeSet = new Set((removeEdgeIdsArg ?? []).map((id) => id.trim()));
      const workingEdges: LoomWorkflowEdge[] = existing.edges.filter((edge) => {
        if (removeNodeSet.has(edge.source) || removeNodeSet.has(edge.target)) return false;
        if (removeEdgeSet.has(edge.id) || removeEdgeSet.has(`${edge.source}->${edge.target}`)) {
          return false;
        }
        return true;
      });

      const edgeSigSet = new Set(
        workingEdges.map((e) => `${e.source}->${e.target}::${e.branch ?? ""}`),
      );
      for (const rawEdge of addEdgesArg ?? []) {
        if (!isRecord(rawEdge)) continue;
        const source = typeof rawEdge.source === "string" ? rawEdge.source.trim() : "";
        const target = typeof rawEdge.target === "string" ? rawEdge.target.trim() : "";
        const branch =
          typeof rawEdge.branch === "string" && rawEdge.branch.trim()
            ? rawEdge.branch.trim()
            : undefined;
        const sig = `${source}->${target}::${branch ?? ""}`;
        if (!source || !target || edgeSigSet.has(sig)) continue;
        edgeSigSet.add(sig);
        workingEdges.push({
          id:
            typeof rawEdge.id === "string" && rawEdge.id.trim()
              ? rawEdge.id.trim()
              : `e-${source}-${target}-${workingEdges.length + 1}`,
          source,
          target,
          ...(branch ? { branch } : {}),
          ...(typeof rawEdge.label === "string" && rawEdge.label.trim()
            ? { label: rawEdge.label.trim() }
            : {}),
        });
      }

      const shouldRelayout = hasExplicitAutoLayout
        ? autoLayout
        : addedNodeIds.length > 0 &&
          (addNodesArg ?? []).some((n) => !isRecord(n) || !isRecord(n.position));
      const validated = normalizeAndValidateGraph(workingNodes, workingEdges, shouldRelayout);
      if ("error" in validated) {
        return call.finish({ error: validated.error });
      }

      const updated = store.update(workflowId, {
        ...(name ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(icon ? { icon } : {}),
        nodes: validated.nodes,
        edges: validated.edges,
      });

      return call.finish({
        ok: true,
        action: "patched",
        patchedNodeIds,
        addedNodeIds,
        removedNodeIds,
        workflow: {
          id: updated.id,
          name: updated.name,
          description: updated.description,
          nodeCount: updated.nodes.length,
          edgeCount: updated.edges.length,
          nodes: updated.nodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            position: n.position,
          })),
          edges: updated.edges,
        },
        ...(validated.warnings.length > 0 ? { warnings: validated.warnings } : {}),
      });
    }

    if (resolvedAction !== "save") {
      return call.finish({ error: `Unsupported loom_workflow save action: ${resolvedAction}` });
    }
    let rawNodesArg = call.args.nodes;
    let rawEdgesArg = call.args.edges;
    let convertedProjectId: string | undefined;
    let convertedTitle: string | undefined;
    let mappedCardCount: number | undefined;

    if (fromCanvasProject && rawNodesArg === undefined) {
      convertedProjectId = await resolveTargetProjectId(
        services.canvasStore,
        scoped.key,
        fromCanvasProject === "active" ? undefined : fromCanvasProject,
      );
      const snap = await services.canvasStore.getCanvasState(scoped.key, convertedProjectId);
      const converted = convertCanvasStateToWorkflowGraph(snap.state, {
        ...(nodeIdsFilter?.length ? { nodeIds: nodeIdsFilter } : {}),
        ...(name ? { defaultTitle: name } : {}),
      });
      if (!converted) {
        return call.finish({
          error: `No convertible canvas cards found in project: ${convertedProjectId}`,
        });
      }
      rawNodesArg = converted.nodes;
      rawEdgesArg = converted.edges;
      convertedTitle = converted.title;
      mappedCardCount = converted.mappedCount;
    }

    if (workflowId) {
      const existing = store.get(workflowId);
      if (!existing) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      let nextNodes = existing.nodes;
      let nextEdges = existing.edges;
      let warnings: string[] = [];

      if (rawNodesArg !== undefined || rawEdgesArg !== undefined) {
        const validated = normalizeAndValidateGraph(
          rawNodesArg !== undefined ? rawNodesArg : existing.nodes,
          rawEdgesArg !== undefined ? rawEdgesArg : existing.edges,
          autoLayout,
        );
        if ("error" in validated) {
          return call.finish({ error: validated.error });
        }
        nextNodes = validated.nodes;
        nextEdges = validated.edges;
        warnings = validated.warnings;
      }

      const updated = store.update(workflowId, {
        ...(name ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(icon ? { icon } : {}),
        nodes: nextNodes,
        edges: nextEdges,
      });

      return call.finish({
        ok: true,
        action: "updated",
        ...(convertedProjectId ? { convertedFromCanvasProject: convertedProjectId } : {}),
        ...(mappedCardCount !== undefined ? { mappedCardCount } : {}),
        workflow: {
          id: updated.id,
          name: updated.name,
          description: updated.description,
          nodeCount: updated.nodes.length,
          edgeCount: updated.edges.length,
          nodes: updated.nodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            position: n.position,
          })),
          edges: updated.edges,
        },
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    }

    const finalName = name || convertedTitle;
    if (!finalName) {
      return call.finish({ error: "name is required when creating a new workflow." });
    }
    const validated = normalizeAndValidateGraph(rawNodesArg, rawEdgesArg ?? [], autoLayout);
    if ("error" in validated) {
      return call.finish({ error: validated.error });
    }

    const created = store.create({
      name: finalName,
      ...(description !== undefined
        ? { description }
        : convertedProjectId
          ? {
              description: pickLoomText(
                locale,
                `由画布项目（${convertedProjectId}）的 ${mappedCardCount ?? validated.nodes.length} 张卡片自动转化。`,
                `Converted automatically from ${mappedCardCount ?? validated.nodes.length} card(s) in canvas project (${convertedProjectId}).`,
              ),
            }
          : {}),
      ...(icon ? { icon } : {}),
      nodes: validated.nodes,
      edges: validated.edges,
    });

    return call.finish({
      ok: true,
      action: "created",
      ...(convertedProjectId ? { convertedFromCanvasProject: convertedProjectId } : {}),
      ...(mappedCardCount !== undefined ? { mappedCardCount } : {}),
      workflow: {
        id: created.id,
        name: created.name,
        description: created.description,
        nodeCount: created.nodes.length,
        edgeCount: created.edges.length,
        nodes: created.nodes.map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          position: n.position,
        })),
        edges: created.edges,
      },
      ...(validated.warnings.length > 0 ? { warnings: validated.warnings } : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

const WORKFLOW_QUERY_ACTIONS = new Set([
  "list",
  "get",
  "match_intent",
  "list_presets",
  "capabilities",
]);
const WORKFLOW_SAVE_ACTIONS = new Set(["save", "patch", "duplicate", "delete"]);
const WORKFLOW_RUN_ACTIONS = new Set([
  "start",
  "get_status",
  "status",
  "approve_step",
  "rerun_step",
  "cancel",
]);

async function loomWorkflow(ctx: RunContext, call: ToolCall) {
  const action =
    typeof call.args.action === "string" && call.args.action.trim() ? call.args.action.trim() : "";
  if (WORKFLOW_QUERY_ACTIONS.has(action)) {
    return loomListWorkflows(ctx, call);
  }
  if (WORKFLOW_SAVE_ACTIONS.has(action)) {
    return loomSaveWorkflow(ctx, call);
  }
  if (WORKFLOW_RUN_ACTIONS.has(action)) {
    return loomRunWorkflow(ctx, call);
  }
  return call.finish({
    error: `Unsupported loom_workflow action: "${action || "(empty)"}". Use list, get, match_intent, list_presets, capabilities, save, patch, duplicate, delete, start, get_status, status, approve_step, rerun_step, or cancel.`,
  });
}

export const loomWorkflowToolHandlers: ToolHandlers = {
  loom_workflow: loomWorkflow,
};
