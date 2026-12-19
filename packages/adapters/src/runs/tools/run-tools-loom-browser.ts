import { resolve } from "node:path";
import type {
  BrowserDesignTokenSummary,
  BrowserSectionLandmark,
} from "@designpod/canvas-contracts/browser-protocol";
import {
  browserSessionIdForNode,
  normalizeBrowserViewportMode,
  scopedBrowserSessionId,
  slugifyBrowserTitle,
} from "@designpod/canvas-contracts/browser-protocol";
import {
  computeCreationZonePlacement,
  extractCanvasViewportHint,
} from "@designpod/canvas-contracts/canvas-layout";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { pickLoomText } from "@designpod/studio-engine";
import type {
  LoomBrowserAiAction,
  LoomBrowserViewportMode,
} from "@designpod/studio-engine/browser/agent-browser-service";
import {
  getSharedLoomBrowserService,
  releaseActiveLoomBrowserAiControl,
} from "@designpod/studio-engine/browser/agent-browser-service";
import type { UserChromeActionInput } from "@designpod/studio-engine/browser/user-chrome-service";
import { getSharedUserChromeService } from "@designpod/studio-engine/browser/user-chrome-service";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import { readWorkspaceBrowserProfiles } from "@designpod/studio-engine/workspace-settings-reader";
import { readWorkspaceBrowserPreference } from "../assembly/loom-turn-context.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveRunLocale,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
  withCanvasProjectLock,
} from "./run-tools-loom-shared.js";

const activeRunBrowserSessions = new Map<string, Set<string>>();

function trackRunBrowserSession(ctx: RunContext, scopedSessionId: string): void {
  const runId = ctx.run?.id;
  if (!runId) return;
  let set = activeRunBrowserSessions.get(runId);
  if (!set) {
    set = new Set();
    activeRunBrowserSessions.set(runId, set);
  }
  set.add(scopedSessionId);
}

/**
 * Releases native AI control on every browser session touched by `runId` when
 * the run finishes, fails, or is stopped — guaranteeing cards never stay locked
 * in "AI acting" once the chat turn ends.
 */
export async function releaseLoomBrowserAiForRun(runId: string): Promise<void> {
  const sessions = activeRunBrowserSessions.get(runId);
  if (!sessions || sessions.size === 0) return;
  activeRunBrowserSessions.delete(runId);
  await releaseActiveLoomBrowserAiControl(Array.from(sessions));
}

function slugTitle(raw: string, fallback: string): string {
  return slugifyBrowserTitle(raw, fallback);
}

function formatDesignTokensMarkdown(input: {
  readonly locale: string;
  readonly title: string;
  readonly url: string;
  readonly layoutSummary: string;
  readonly colors: readonly { readonly hex: string; readonly role: string }[];
  readonly fonts: readonly {
    readonly family: string;
    readonly role: string;
    readonly sizePx: number;
    readonly weight: string;
  }[];
  readonly designTokens?: BrowserDesignTokenSummary;
  readonly sections: readonly BrowserSectionLandmark[];
}): string {
  const { locale, title, url, layoutSummary, colors, fonts, designTokens, sections } = input;
  const mdLines: string[] = [
    `# ${title}`,
    "",
    `${pickLoomText(locale, "来源：", "Source: ")}${url}`,
    ...(layoutSummary ? [`${pickLoomText(locale, "布局：", "Layout: ")}${layoutSummary}`] : []),
  ];
  if (colors.length > 0) {
    mdLines.push(
      "",
      `## ${pickLoomText(locale, "色彩系统", "Palette")}`,
      ...colors.slice(0, 8).map((c) => `- \`${c.hex}\` (${c.role})`),
    );
  }
  if (fonts.length > 0) {
    mdLines.push(
      "",
      `## ${pickLoomText(locale, "字体排版", "Typography")}`,
      ...fonts.map((f) => `- **${f.role}**: ${f.family} ${f.sizePx}px / ${f.weight}`),
    );
  }
  if (designTokens && (designTokens.radii.length > 0 || designTokens.spacings.length > 0)) {
    mdLines.push(
      "",
      `## ${pickLoomText(locale, "圆角与间距", "Radii & Spacing")}`,
      ...(designTokens.radii.length > 0 ? [`- Radii: ${designTokens.radii.join(", ")}`] : []),
      ...(designTokens.spacings.length > 0
        ? [`- Spacing: ${designTokens.spacings.join(", ")}`]
        : []),
    );
  }
  if (sections.length > 0) {
    mdLines.push(
      "",
      `## ${pickLoomText(locale, "页面区块", "Sections")}`,
      ...sections
        .slice(0, 10)
        .map(
          (s) =>
            `- ${s.ref ? `\`@${s.ref}\` ` : ""}**${s.tag}** ${s.label} (${s.width ?? 0}×${s.height}px)`,
        ),
    );
  }
  return mdLines.join("\n").slice(0, 8000);
}

function resolveSessionArg(call: ToolCall): { rawSessionId: string; nodeId?: string } {
  const explicitSession =
    typeof call.args.session_id === "string" ? call.args.session_id.trim() : "";
  const nodeId = typeof call.args.node_id === "string" ? call.args.node_id.trim() : "";
  if (explicitSession) return { rawSessionId: explicitSession, ...(nodeId ? { nodeId } : {}) };
  if (nodeId) return { rawSessionId: browserSessionIdForNode(nodeId), nodeId };
  return { rawSessionId: "collector" };
}

async function upsertBrowserNodeMetaOnCanvas(
  ctx: RunContext,
  dataDir: string,
  scopedKey: string,
  options: {
    projectId?: string;
    nodeId?: string;
    url: string;
    title: string;
    mode: LoomBrowserViewportMode;
    text?: string;
  },
): Promise<{ nodeId: string; projectId: string }> {
  const locale = await resolveRunLocale(ctx);
  const { canvasStore } = getLoomServices(dataDir);
  const resolvedProjectId = await resolveTargetProjectId(canvasStore, scopedKey, options.projectId);
  return withCanvasProjectLock(scopedKey, resolvedProjectId, async () => {
    const snapshot = await canvasStore.getCanvasState(scopedKey, resolvedProjectId);
    const state = (snapshot.state ?? {}) as LoomCanvasRecord;
    const existingNodes = Array.isArray(state.workbenchBasicNodes)
      ? (state.workbenchBasicNodes as LoomCanvasRecord[])
      : [];

    let targetId = options.nodeId?.trim() || "";
    const existingIdx = targetId ? existingNodes.findIndex((n) => n.id === targetId) : -1;
    let nextNodes: LoomCanvasRecord[];

    if (existingIdx >= 0) {
      nextNodes = existingNodes.map((n, idx) =>
        idx === existingIdx
          ? {
              ...n,
              browserUrl: options.url,
              browserTitle: options.title,
              browserMode: options.mode,
              ...(options.title ? { title: options.title.slice(0, 48) } : {}),
              ...(options.text !== undefined ? { text: options.text } : {}),
            }
          : n,
      );
    } else {
      targetId =
        targetId ||
        `basic-browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const placement = computeCreationZonePlacement(
        {
          basicNodes: existingNodes,
          images: Array.isArray(state.workbenchImages)
            ? (state.workbenchImages as LoomCanvasRecord[])
            : [],
          instances: Array.isArray(state.workbenchInstances)
            ? (state.workbenchInstances as LoomCanvasRecord[])
            : [],
          edges: Array.isArray(state.workbenchEdges)
            ? (state.workbenchEdges as LoomCanvasRecord[])
            : [],
          organizationGroups: Array.isArray(state.workbenchOrganizationGroups)
            ? (state.workbenchOrganizationGroups as LoomCanvasRecord[])
            : [],
          imageGroups: Array.isArray(state.workbenchImageGroups)
            ? (state.workbenchImageGroups as LoomCanvasRecord[])
            : [],
          viewport: extractCanvasViewportHint(state.workbenchViewport),
        },
        { width: 640, height: 460 },
        { artifactGroup: "browser" },
      );
      const newNode: LoomCanvasRecord = {
        id: targetId,
        kind: "browser",
        x: placement.x,
        y: placement.y,
        width: 640,
        height: 460,
        title: (options.title || pickLoomText(locale, "浏览器", "Browser")).slice(0, 48),
        browserUrl: options.url,
        browserTitle: options.title,
        browserMode: options.mode,
        ...(options.text ? { text: options.text } : {}),
      };
      nextNodes = [...existingNodes, newNode];
    }

    await canvasStore.patchCanvasState({
      agentId: scopedKey,
      projectId: resolvedProjectId,
      changes: { workbenchBasicNodes: nextNodes },
      base: state,
      expectedRevision: snapshot.revision,
    });

    return { nodeId: targetId, projectId: resolvedProjectId };
  });
}

async function loomBrowserOpen(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const url = typeof call.args.url === "string" ? call.args.url.trim() : "";
  if (!url) return call.finish({ error: "url is required." });

  const mode: LoomBrowserViewportMode = normalizeBrowserViewportMode(call.args.mode, "desktop");
  const projectId =
    typeof call.args.project_id === "string" ? call.args.project_id.trim() || undefined : undefined;
  const requestedNodeId =
    typeof call.args.node_id === "string" ? call.args.node_id.trim() || undefined : undefined;
  const placeOnCanvas = call.args.place_on_canvas !== false;

  const locale = await resolveRunLocale(ctx);
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);
  browser.setPolicyResolver((spaceId) => readWorkspaceBrowserProfiles(ctx.deps.dataDir, spaceId));

  try {
    let nodeId = requestedNodeId;
    if (placeOnCanvas && !nodeId) {
      nodeId = `basic-browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    }
    const rawSessionId =
      typeof call.args.session_id === "string" && call.args.session_id.trim()
        ? call.args.session_id.trim()
        : nodeId
          ? browserSessionIdForNode(nodeId)
          : "collector";

    if (placeOnCanvas && nodeId && /^https?:\/\//i.test(url)) {
      await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
        projectId,
        nodeId,
        url,
        title: pickLoomText(locale, "AI 正在打开网页…", "Opening webpage…"),
        mode,
      }).catch(() => undefined);
    }

    const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
    trackRunBrowserSession(ctx, scopedSession);
    const state = await browser.navigate(
      scopedSession,
      { action: "load", url, mode },
      mode,
      scoped.spaceKey,
      { actor: "ai", locale },
    );
    if (state.loadError) {
      return call.finish({
        ok: false,
        error: state.loadError,
        session_id: rawSessionId,
        node_id: nodeId,
      });
    }

    let canvasPlacement: { nodeId: string; projectId: string } | undefined;
    if (placeOnCanvas && nodeId) {
      canvasPlacement = await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
        projectId,
        nodeId,
        url: state.url,
        title: state.title || url,
        mode: state.viewportMode,
      });
    }

    return call.finish({
      ok: true,
      session_id: rawSessionId,
      ...(canvasPlacement
        ? { node_id: canvasPlacement.nodeId, project_id: canvasPlacement.projectId }
        : {}),
      url: state.url,
      title: state.title,
      viewport: `${state.viewportWidth}x${state.viewportHeight}`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomBrowserSnapshot(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { rawSessionId, nodeId } = resolveSessionArg(call);
  const interactive = call.args.interactive !== false;
  const locale = await resolveRunLocale(ctx);
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);
  browser.setPolicyResolver((spaceId) => readWorkspaceBrowserProfiles(ctx.deps.dataDir, spaceId));

  try {
    const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
    trackRunBrowserSession(ctx, scopedSession);
    const snap = await browser.snapshot(scopedSession, { interactive, actor: "ai", locale });
    return call.finish({
      ok: true,
      session_id: rawSessionId,
      ...(nodeId ? { node_id: nodeId } : {}),
      url: snap.url,
      title: snap.title,
      snapshot: snap.snapshot.slice(0, 12_000),
      ref_count: Object.keys(snap.refs).length,
      ...(snap.designSnapshot
        ? {
            section_count: snap.designSnapshot.sections.length,
            ...(snap.designSnapshot.designTokens
              ? { design_tokens: snap.designSnapshot.designTokens }
              : {}),
          }
        : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

type ParsedBrowserStep =
  | { kind: "ai"; action: LoomBrowserAiAction }
  | { kind: "nav"; action: "back" | "forward" | "reload" };

function parseSingleBrowserStep(
  rawKind: string,
  item: Record<string, unknown>,
): ParsedBrowserStep | { error: string } {
  const kind = rawKind.trim().toLowerCase();
  if (kind === "back" || kind === "forward" || kind === "reload") {
    return { kind: "nav", action: kind };
  }
  if (kind === "click") {
    const target = typeof item.target === "string" ? item.target.trim() : "";
    if (!target) {
      return { error: "target (e.g. '@e1' or CSS selector) is required for click." };
    }
    return { kind: "ai", action: { kind: "click", target } };
  }
  if (kind === "hover") {
    const target = typeof item.target === "string" ? item.target.trim() : "";
    if (!target) {
      return { error: "target (e.g. '@e1' or CSS selector) is required for hover." };
    }
    return { kind: "ai", action: { kind: "hover", target } };
  }
  if (kind === "fill" || kind === "type") {
    const target = typeof item.target === "string" ? item.target.trim() : "";
    const text =
      typeof item.text === "string" ? item.text : typeof item.value === "string" ? item.value : "";
    if (!target) return { error: `target is required for ${kind}.` };
    return { kind: "ai", action: { kind, target, text } };
  }
  if (kind === "select") {
    const target = typeof item.target === "string" ? item.target.trim() : "";
    const value =
      typeof item.value === "string" ? item.value : typeof item.text === "string" ? item.text : "";
    if (!target) return { error: "target is required for select." };
    return { kind: "ai", action: { kind: "select", target, value } };
  }
  if (kind === "press") {
    const key = typeof item.key === "string" ? item.key.trim() : "";
    if (!key) return { error: "key (e.g. 'Enter') is required for press." };
    const target = typeof item.target === "string" ? item.target.trim() : "";
    return { kind: "ai", action: { kind: "press", key, ...(target ? { target } : {}) } };
  }
  if (kind === "scroll") {
    const dir = item.direction;
    const direction =
      dir === "up" || dir === "down" || dir === "left" || dir === "right" ? dir : "down";
    const amount = typeof item.amount === "number" ? item.amount : 600;
    const target = typeof item.target === "string" ? item.target.trim() : "";
    return {
      kind: "ai",
      action: { kind: "scroll", direction, amount, ...(target ? { target } : {}) },
    };
  }
  if (kind === "wait") {
    return {
      kind: "ai",
      action: {
        kind: "wait",
        ...(typeof item.ms === "number" ? { ms: item.ms } : {}),
        ...(typeof item.target === "string" && item.target.trim()
          ? { selector: item.target.trim() }
          : typeof item.selector === "string" && item.selector.trim()
            ? { selector: item.selector.trim() }
            : {}),
      },
    };
  }
  return {
    error: `Unsupported browser interaction '${kind || "(empty)"}'. Use click, hover, fill, type, select, press, scroll, wait, back, forward, or reload.`,
  };
}

async function loomBrowserAct(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { rawSessionId, nodeId } = resolveSessionArg(call);
  const projectId =
    typeof call.args.project_id === "string" ? call.args.project_id.trim() || undefined : undefined;
  const locale = await resolveRunLocale(ctx);
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);
  browser.setPolicyResolver((spaceId) => readWorkspaceBrowserProfiles(ctx.deps.dataDir, spaceId));

  const steps: ParsedBrowserStep[] = [];
  if (Array.isArray(call.args.actions) && call.args.actions.length > 0) {
    for (const rawItem of call.args.actions) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        return call.finish({ error: "Each item in actions[] must be an object." });
      }
      const item = rawItem as Record<string, unknown>;
      const stepKind =
        typeof item.kind === "string"
          ? item.kind
          : typeof item.action === "string"
            ? item.action
            : typeof item.type === "string"
              ? item.type
              : "";
      const parsed = parseSingleBrowserStep(stepKind, item);
      if ("error" in parsed) return call.finish({ error: parsed.error });
      steps.push(parsed);
    }
  } else {
    const rawKind =
      typeof call.args.interaction === "string" && call.args.interaction.trim()
        ? call.args.interaction
        : typeof call.args.kind === "string" && call.args.kind.trim()
          ? call.args.kind
          : typeof call.args.action === "string" && call.args.action.trim().toLowerCase() !== "act"
            ? call.args.action
            : "";
    const parsed = parseSingleBrowserStep(rawKind, call.args);
    if ("error" in parsed) return call.finish({ error: parsed.error });
    steps.push(parsed);
  }

  try {
    const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
    trackRunBrowserSession(ctx, scopedSession);
    const isBatchCall = Array.isArray(call.args.actions) && call.args.actions.length > 0;
    const snapshotAfter =
      typeof call.args.snapshot_after === "boolean" ? call.args.snapshot_after : isBatchCall;
    let lastState:
      | Awaited<ReturnType<typeof browser.act>>
      | Awaited<ReturnType<typeof browser.navigate>>
      | undefined;
    let finalSnapshot: Awaited<ReturnType<typeof browser.snapshot>> | undefined;
    let totalExecuted = 0;
    let failedStepIndex: number | undefined;
    let failedError: string | undefined;

    const currentState = browser.getState
      ? browser.getState(scopedSession, "desktop", scoped.spaceKey, locale)
      : undefined;
    const viewportMode = currentState?.viewportMode ?? "desktop";

    let idx = 0;
    while (idx < steps.length) {
      const step = steps[idx]!;
      if (step.kind === "nav") {
        lastState = await browser.navigate(
          scopedSession,
          { action: step.action },
          viewportMode,
          scoped.spaceKey,
          { actor: "ai", locale },
        );
        totalExecuted += 1;
        idx += 1;
        continue;
      }

      const chunkStart = idx;
      const aiChunk: LoomBrowserAiAction[] = [];
      while (idx < steps.length && steps[idx]?.kind === "ai") {
        aiChunk.push((steps[idx] as { kind: "ai"; action: LoomBrowserAiAction }).action);
        idx += 1;
      }
      const isFinalChunk = idx >= steps.length;

      if (typeof browser.actBatch === "function") {
        const batchRes = await browser.actBatch(scopedSession, aiChunk, {
          includeSnapshot: snapshotAfter && isFinalChunk,
          locale,
        });
        lastState = batchRes.state;
        totalExecuted += batchRes.completed;
        if (batchRes.snapshot) finalSnapshot = batchRes.snapshot;
        if (batchRes.failedStepIndex !== undefined) {
          failedStepIndex = chunkStart + batchRes.failedStepIndex;
          failedError = batchRes.error || "Browser batch step failed";
          break;
        }
      } else {
        for (const action of aiChunk) {
          lastState = await browser.act(scopedSession, action, { locale });
          totalExecuted += 1;
        }
      }
    }

    if (snapshotAfter && !finalSnapshot && failedStepIndex === undefined) {
      finalSnapshot = await browser
        .snapshot(scopedSession, { interactive: true, actor: "ai", locale })
        .catch(() => undefined);
    }

    if (nodeId && lastState?.url) {
      await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
        projectId,
        nodeId,
        url: lastState.url,
        title: lastState.title || lastState.url,
        mode: lastState.viewportMode,
      }).catch(() => undefined);
    }

    if (failedStepIndex !== undefined) {
      return call.finish({
        ok: false,
        error: failedError,
        session_id: rawSessionId,
        ...(nodeId ? { node_id: nodeId } : {}),
        stepsExecuted: totalExecuted,
        failedStepIndex,
        url: lastState?.url ?? "",
        title: lastState?.title ?? "",
        ...(finalSnapshot
          ? {
              snapshot: finalSnapshot.snapshot.slice(0, 12_000),
              ref_count: Object.keys(finalSnapshot.refs).length,
            }
          : {}),
      });
    }

    return call.finish({
      ok: true,
      session_id: rawSessionId,
      ...(nodeId ? { node_id: nodeId } : {}),
      stepsExecuted: totalExecuted,
      url: lastState?.url ?? "",
      title: lastState?.title ?? "",
      ...(finalSnapshot
        ? {
            snapshot: finalSnapshot.snapshot.slice(0, 12_000),
            ref_count: Object.keys(finalSnapshot.refs).length,
          }
        : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

function findMatchingBrowserNodeId(
  state: LoomCanvasRecord | undefined,
  rawSessionId: string,
  explicitNodeId?: string,
): string | undefined {
  if (explicitNodeId) return explicitNodeId;
  const nodes = Array.isArray(state?.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as LoomCanvasRecord[])
    : [];
  const browserNodes = nodes.filter((n) => n && typeof n === "object" && n.kind === "browser");
  if (browserNodes.length === 0) return undefined;
  const bySession = browserNodes.find(
    (n) => typeof n.id === "string" && browserSessionIdForNode(n.id) === rawSessionId,
  );
  if (bySession && typeof bySession.id === "string") return bySession.id;
  if (
    rawSessionId === "collector" &&
    browserNodes.length === 1 &&
    typeof browserNodes[0]?.id === "string"
  ) {
    return browserNodes[0].id;
  }
  return undefined;
}

async function resolveBrowserUpstreamNodeId(
  canvasStore: ReturnType<typeof getLoomServices>["canvasStore"],
  key: string,
  projectId: string | undefined,
  rawSessionId: string,
  explicitNodeId?: string,
): Promise<string | undefined> {
  if (explicitNodeId) return explicitNodeId;
  try {
    const targetProjectId = await resolveTargetProjectId(canvasStore, key, projectId);
    const snapshot = await canvasStore.getCanvasState(key, targetProjectId);
    return findMatchingBrowserNodeId(
      (snapshot.state ?? undefined) as LoomCanvasRecord | undefined,
      rawSessionId,
      explicitNodeId,
    );
  } catch {
    return undefined;
  }
}

async function loomBrowserCollect(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const mode = typeof call.args.mode === "string" ? call.args.mode.trim() : "screenshot";
  const { rawSessionId, nodeId } = resolveSessionArg(call);
  const projectId =
    typeof call.args.project_id === "string" ? call.args.project_id.trim() || undefined : undefined;
  const addToCanvas = call.args.add_to_canvas !== false;

  const locale = await resolveRunLocale(ctx);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const sourceBrowserNodeId = addToCanvas
    ? await resolveBrowserUpstreamNodeId(canvasStore, scoped.key, projectId, rawSessionId, nodeId)
    : nodeId;
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);
  browser.setPolicyResolver((spaceId) => readWorkspaceBrowserProfiles(ctx.deps.dataDir, spaceId));
  const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
  trackRunBrowserSession(ctx, scopedSession);

  try {
    if (mode === "screenshot") {
      const fullPage = call.args.full_page === true;
      const target =
        typeof call.args.target === "string" && call.args.target.trim()
          ? call.args.target.trim()
          : undefined;
      const padding =
        typeof call.args.padding === "number" && Number.isFinite(call.args.padding)
          ? Math.max(0, Math.min(80, Math.round(call.args.padding)))
          : undefined;
      const shot = await browser.captureScreenshot(scopedSession, {
        fullPage,
        ...(target ? { target } : {}),
        ...(padding !== undefined ? { padding } : {}),
        actor: "ai",
        locale,
      });
      const title =
        typeof call.args.title === "string" && call.args.title.trim()
          ? call.args.title.trim()
          : target
            ? `${shot.title || pickLoomText(locale, "网页区块", "Web Section")} (${target})`
            : shot.title || pickLoomText(locale, "网页截屏", "Web Screenshot");
      const relPath = `inputs/collected/${Date.now()}-${slugTitle(title, "browser-shot")}.png`;
      const saved = await canvasStore.writeFile({
        agentId: scoped.key,
        path: relPath,
        base64: shot.bytes.toString("base64"),
      });
      let card: { nodeId: string; revision: number; projectId: string } | undefined;
      const dims = imageSizeOfBytes(shot.bytes);
      if (addToCanvas) {
        card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title,
          kind: "image",
          filePath: saved.path,
          ...(sourceBrowserNodeId ? { upstreamNodeId: sourceBrowserNodeId } : {}),
          ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
        });
      }
      return call.finish({
        ok: true,
        mode: "screenshot",
        url: shot.url,
        title,
        ...(target ? { target } : {}),
        ...(dims ? { width: dims.width, height: dims.height } : {}),
        path: saved.path,
        ...(card ? { card } : {}),
      });
    }

    if (mode === "design_tokens") {
      const [content, snap] = await Promise.all([
        browser.extractPageContent(scopedSession, { actor: "ai", locale }),
        browser
          .snapshot(scopedSession, { interactive: false, actor: "ai", locale })
          .catch(() => null),
      ]);
      const colors = content.designSpecs?.colors ?? [];
      const fonts = content.designSpecs?.fonts ?? [];
      const layoutSummary = content.designSpecs?.layoutSummary ?? "";
      const designTokens = snap?.designSnapshot?.designTokens;
      const sections = snap?.designSnapshot?.sections ?? [];
      const title =
        typeof call.args.title === "string" && call.args.title.trim()
          ? call.args.title.trim()
          : pickLoomText(
              locale,
              `${(content.title || "网页").slice(0, 24)} · 设计规范`,
              `${(content.title || "Webpage").slice(0, 24)} · Design Tokens`,
            );
      const markdown = formatDesignTokensMarkdown({
        locale,
        title,
        url: content.url,
        layoutSummary,
        colors,
        fonts,
        ...(designTokens ? { designTokens } : {}),
        sections,
      });
      let card: { nodeId: string; revision: number; projectId: string } | undefined;
      if (addToCanvas) {
        card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title,
          kind: "text",
          content: markdown,
          ...(sourceBrowserNodeId ? { upstreamNodeId: sourceBrowserNodeId } : {}),
        });
      }
      return call.finish({
        ok: true,
        mode: "design_tokens",
        url: content.url,
        title,
        layout_summary: layoutSummary,
        colors,
        fonts,
        ...(designTokens ? { design_tokens: designTokens } : {}),
        sections,
        ...(card ? { card } : {}),
      });
    }

    if (mode === "text") {
      const content = await browser.extractPageContent(scopedSession, { actor: "ai", locale });
      const title =
        typeof call.args.title === "string" && call.args.title.trim()
          ? call.args.title.trim()
          : pickLoomText(
              locale,
              `${(content.title || "网页").slice(0, 28)} · 摘要`,
              `${(content.title || "Webpage").slice(0, 28)} · Summary`,
            );
      const markdown = `# ${content.title || title}\n\n${pickLoomText(locale, "来源：", "Source: ")}${content.url}\n\n${content.text}`;
      let card: { nodeId: string; revision: number; projectId: string } | undefined;
      if (addToCanvas) {
        card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title,
          kind: "text",
          content: markdown.slice(0, 8000),
          ...(sourceBrowserNodeId ? { upstreamNodeId: sourceBrowserNodeId } : {}),
        });
      }
      if (sourceBrowserNodeId) {
        const sessionState = browser.getState(scopedSession, "desktop", scoped.spaceKey, locale);
        await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
          projectId,
          nodeId: sourceBrowserNodeId,
          url: content.url,
          title: content.title,
          mode: sessionState.viewportMode,
          text: markdown.slice(0, 6000),
        }).catch(() => undefined);
      }
      return call.finish({
        ok: true,
        mode: "text",
        url: content.url,
        title: content.title,
        description: content.description,
        text: content.text.slice(0, 6000),
        image_count: content.images.length,
        ...(card ? { card } : {}),
      });
    }

    if (mode === "images") {
      const content = await browser.extractPageContent(scopedSession, { actor: "ai", locale });
      const explicitUrls = Array.isArray(call.args.image_urls)
        ? call.args.image_urls.filter(
            (u): u is string => typeof u === "string" && u.trim().length > 0,
          )
        : [];
      const maxImages =
        typeof call.args.max_images === "number"
          ? Math.max(0, Math.min(12, Math.round(call.args.max_images)))
          : explicitUrls.length;

      const urlsToSave =
        explicitUrls.length > 0
          ? explicitUrls.slice(0, 12)
          : maxImages > 0
            ? content.images.slice(0, maxImages).map((img) => img.src)
            : [];

      const savedCards: Array<{ url: string; path: string; nodeId?: string }> = [];
      for (let i = 0; i < urlsToSave.length; i += 1) {
        const imgUrl = urlsToSave[i]!;
        try {
          const fetched = await browser.fetchImageBytes(scopedSession, imgUrl, locale);
          const matched = content.images.find((item) => item.src === imgUrl);
          const label =
            matched?.alt ||
            `${content.title || pickLoomText(locale, "网页图片", "Web Image")}-${i + 1}`;
          const relPath = `inputs/collected/${Date.now()}-${i}-${slugTitle(label, "web-img")}${fetched.ext}`;
          const saved = await canvasStore.writeFile({
            agentId: scoped.key,
            path: relPath,
            base64: fetched.bytes.toString("base64"),
          });
          let cardId: string | undefined;
          if (addToCanvas) {
            const dims = imageSizeOfBytes(fetched.bytes);
            const card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
              projectId,
              title: label.slice(0, 40),
              kind: "image",
              filePath: saved.path,
              ...(sourceBrowserNodeId ? { upstreamNodeId: sourceBrowserNodeId } : {}),
              ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
            });
            cardId = card.nodeId;
          }
          savedCards.push({ url: imgUrl, path: saved.path, ...(cardId ? { nodeId: cardId } : {}) });
        } catch {
          // Skip individual image download failure
        }
      }

      return call.finish({
        ok: true,
        mode: "images",
        url: content.url,
        title: content.title,
        discovered_images: content.images.slice(0, 20),
        saved_images: savedCards,
      });
    }

    return call.finish({
      error: `Unsupported collect mode '${mode}'. Use screenshot, text, images, or design_tokens.`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomBrowserUnified(ctx: RunContext, call: ToolCall) {
  const rawAction =
    typeof call.args.action === "string" ? call.args.action.trim().toLowerCase() : "";
  switch (rawAction) {
    case "open":
    case "navigate":
      return loomBrowserOpen(ctx, call);
    case "snapshot":
    case "inspect":
      return loomBrowserSnapshot(ctx, call);
    case "act":
    case "interact":
      return loomBrowserAct(ctx, call);
    case "collect":
    case "capture":
      return loomBrowserCollect(ctx, call);
    default:
      return call.finish({
        error: `Unsupported loom_browser action '${rawAction || "(empty)"}'. Use 'open', 'snapshot', 'act', or 'collect'.`,
      });
  }
}

async function loomUserChrome(ctx: RunContext, call: ToolCall) {
  const action = typeof call.args.action === "string" ? call.args.action.trim().toLowerCase() : "";
  const explicitCdp =
    typeof call.args.cdp === "string" || typeof call.args.cdp === "number"
      ? call.args.cdp
      : undefined;
  const savedCdp =
    explicitCdp === undefined
      ? readWorkspaceBrowserPreference(ctx.deps.dataDir, ctx.run.spaceId).userChromeCdp
      : undefined;
  const cdp = explicitCdp ?? savedCdp;
  const chrome = getSharedUserChromeService();
  const conn = cdp !== undefined ? { cdp } : undefined;

  try {
    switch (action) {
      case "status": {
        const result = await chrome.status(conn);
        return call.finish({ ok: result.connected, ...result });
      }
      case "tabs": {
        const result = await chrome.listTabs(conn);
        return call.finish({ ok: true, count: result.tabs.length, tabs: result.tabs });
      }
      case "switch_tab": {
        const tabIndex = Number(call.args.tab_index);
        const result = await chrome.switchTab(tabIndex, conn);
        return call.finish({ ok: true, ...result });
      }
      case "close_tab": {
        const tabIndex = Number(call.args.tab_index);
        const result = await chrome.closeTab(tabIndex, conn);
        return call.finish({ ok: true, ...result });
      }
      case "open": {
        const url = typeof call.args.url === "string" ? call.args.url.trim() : "";
        const newTab = call.args.new_tab !== false;
        const result = await chrome.open(url, { ...conn, newTab });
        return call.finish({ ok: true, ...result });
      }
      case "snapshot": {
        const interactive = call.args.interactive !== false;
        const annotate = call.args.annotate === true;
        const result = await chrome.snapshot({ ...conn, interactive, annotate });
        const payload = {
          ok: true,
          url: result.url,
          title: result.title,
          truncated: result.truncated,
          snapshot: result.snapshot,
          ...(result.designSnapshot
            ? {
                section_count: result.designSnapshot.sections.length,
                ...(result.designSnapshot.designTokens
                  ? { design_tokens: result.designSnapshot.designTokens }
                  : {}),
              }
            : {}),
        };
        if (result.screenshot && ctx.computer.acceptsImages) {
          return call.finish({
            kind: "agent_tool_result",
            content: [
              { type: "text", text: JSON.stringify(payload) },
              {
                type: "image",
                data: result.screenshot.bytes.toString("base64"),
                mimeType: result.screenshot.mimeType,
              },
            ],
          });
        }
        return call.finish(payload);
      }
      case "act": {
        const rawActions = Array.isArray(call.args.actions)
          ? (call.args.actions as UserChromeActionInput[])
          : [];
        const snapshotAfter = call.args.snapshot_after !== false;
        const result = await chrome.act(rawActions, { ...conn, snapshotAfter });
        return call.finish({ ok: true, ...result });
      }
      case "text": {
        const result = await chrome.readText(conn);
        return call.finish({ ok: true, ...result });
      }
      case "screenshot": {
        const annotate = call.args.annotate === true;
        const fullPage = call.args.full_page === true;
        const target =
          typeof call.args.target === "string" && call.args.target.trim()
            ? call.args.target.trim()
            : undefined;
        const padding =
          typeof call.args.padding === "number" && Number.isFinite(call.args.padding)
            ? Math.max(0, Math.min(80, Math.round(call.args.padding)))
            : undefined;
        const saveToCanvas = call.args.save_to_canvas === true;
        const result = await chrome.screenshot({
          ...conn,
          annotate,
          fullPage,
          ...(target ? { target } : {}),
          ...(padding !== undefined ? { padding } : {}),
        });
        const dims = imageSizeOfBytes(result.bytes);
        let savedPath: string | undefined;
        let cardId: string | undefined;
        let projectId: string | undefined;
        if (saveToCanvas && ctx.deps.dataDir) {
          const scoped = scopedKeyForRun(ctx);
          if (scoped) {
            const { canvasStore } = getLoomServices(ctx.deps.dataDir);
            const requestedProjectId =
              typeof call.args.project_id === "string" ? call.args.project_id : undefined;
            projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
            const locale = await resolveRunLocale(ctx);
            const title =
              (typeof call.args.title === "string" && call.args.title.trim()) ||
              (target
                ? `${result.title || pickLoomText(locale, "浏览器区块", "Browser Section")} (${target})`
                : result.title || pickLoomText(locale, "Chrome 截图", "Chrome Screenshot"));
            const relPath = `inputs/collected/${Date.now()}-${slugTitle(title, "chrome-shot")}.png`;
            const saved = await canvasStore.writeFile({
              agentId: scoped.key,
              path: relPath,
              base64: result.bytes.toString("base64"),
            });
            savedPath = saved.path;
            const card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
              projectId,
              title: title.slice(0, 48),
              kind: "image",
              filePath: saved.path,
              ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
            });
            cardId = card.nodeId;
          }
        }
        const payload = {
          ok: true,
          url: result.url,
          title: result.title,
          ...(target ? { target } : {}),
          ...(dims ? { width: dims.width, height: dims.height } : {}),
          bytes: result.bytes.byteLength,
          ...(savedPath ? { path: savedPath } : {}),
          ...(cardId ? { card_id: cardId, project_id: projectId } : {}),
        };
        if (ctx.computer.acceptsImages) {
          return call.finish({
            kind: "agent_tool_result",
            content: [
              { type: "text", text: JSON.stringify(payload) },
              {
                type: "image",
                data: result.bytes.toString("base64"),
                mimeType: result.mimeType,
              },
            ],
          });
        }
        return call.finish(payload);
      }
      case "design_tokens": {
        const locale = await resolveRunLocale(ctx);
        const isZh = locale.toLowerCase().startsWith("zh");
        const { extracted, designSnapshot } = await chrome.extractDesign({ ...conn, isZh });
        const colors = extracted.designSpecs.colors;
        const fonts = extracted.designSpecs.fonts;
        const layoutSummary = extracted.designSpecs.layoutSummary;
        const designTokens = designSnapshot.designTokens;
        const sections = designSnapshot.sections;
        const title =
          (typeof call.args.title === "string" && call.args.title.trim()) ||
          pickLoomText(
            locale,
            `${(extracted.title || "网页").slice(0, 24)} · 设计规范`,
            `${(extracted.title || "Webpage").slice(0, 24)} · Design Tokens`,
          );
        const saveToCanvas = call.args.save_to_canvas !== false;
        let cardId: string | undefined;
        let projectId: string | undefined;
        if (saveToCanvas && ctx.deps.dataDir) {
          const scoped = scopedKeyForRun(ctx);
          if (scoped) {
            const { canvasStore } = getLoomServices(ctx.deps.dataDir);
            const requestedProjectId =
              typeof call.args.project_id === "string" ? call.args.project_id : undefined;
            projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
            const markdown = formatDesignTokensMarkdown({
              locale,
              title,
              url: extracted.url,
              layoutSummary,
              colors,
              fonts,
              ...(designTokens ? { designTokens } : {}),
              sections,
            });
            const card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
              projectId,
              title: title.slice(0, 48),
              kind: "text",
              content: markdown,
            });
            cardId = card.nodeId;
          }
        }
        return call.finish({
          ok: true,
          url: extracted.url,
          title,
          layout_summary: layoutSummary,
          colors,
          fonts,
          ...(designTokens ? { design_tokens: designTokens } : {}),
          sections,
          ...(cardId ? { card_id: cardId, project_id: projectId } : {}),
        });
      }
      case "eval": {
        const expression = typeof call.args.expression === "string" ? call.args.expression : "";
        const result = await chrome.evalJs(expression, conn);
        return call.finish({ ok: true, ...result });
      }
      default:
        return call.finish({
          error: `Unsupported loom_user_chrome action '${action || "(empty)"}'. Use status, tabs, switch_tab, close_tab, open, snapshot, act, text, screenshot, design_tokens, or eval.`,
        });
    }
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomBrowserToolHandlers: ToolHandlers = {
  loom_browser: loomBrowserUnified,
  loom_user_chrome: loomUserChrome,
};
