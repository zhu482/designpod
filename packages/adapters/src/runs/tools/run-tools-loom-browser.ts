import { resolve } from "node:path";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import type {
  LoomBrowserAiAction,
  LoomBrowserViewportMode,
} from "@loom/engine/browser/agent-browser-service";
import {
  getSharedLoomBrowserService,
  sanitizeBrowserSessionId,
} from "@loom/engine/browser/agent-browser-service";
import { imageSizeOfBytes } from "@loom/engine/image-size";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
  withCanvasProjectLock,
} from "./run-tools-loom-shared.js";

function scopedBrowserSessionId(spaceId: string, rawSessionId: string): string {
  const cleanSpace = sanitizeBrowserSessionId(spaceId).slice(0, 16);
  const cleanSession = sanitizeBrowserSessionId(rawSessionId);
  if (cleanSession.startsWith(`${cleanSpace}-`)) {
    return cleanSession;
  }
  return `${cleanSpace}-${cleanSession}`;
}

function browserSessionKeyForNodeId(nodeId: string): string {
  return `node-${nodeId.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 48)}`;
}

function slugTitle(raw: string, fallback: string): string {
  const clean = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return clean || fallback;
}

function resolveSessionArg(call: ToolCall): { rawSessionId: string; nodeId?: string } {
  const explicitSession =
    typeof call.args.session_id === "string" ? call.args.session_id.trim() : "";
  const nodeId = typeof call.args.node_id === "string" ? call.args.node_id.trim() : "";
  if (explicitSession) return { rawSessionId: explicitSession, ...(nodeId ? { nodeId } : {}) };
  if (nodeId) return { rawSessionId: browserSessionKeyForNodeId(nodeId), nodeId };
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
      let maxRight = 140;
      for (const n of existingNodes) {
        const nx = typeof n.x === "number" ? n.x : 0;
        const nw = typeof n.width === "number" ? n.width : 420;
        if (nx + nw + 80 > maxRight) maxRight = nx + nw + 80;
      }
      const newNode: LoomCanvasRecord = {
        id: targetId,
        kind: "browser",
        x: Math.min(maxRight, 1800),
        y: 120,
        width: 640,
        height: 460,
        title: (options.title || "浏览器").slice(0, 48),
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

  const mode: LoomBrowserViewportMode = call.args.mode === "mobile" ? "mobile" : "desktop";
  const projectId =
    typeof call.args.project_id === "string" ? call.args.project_id.trim() || undefined : undefined;
  const requestedNodeId =
    typeof call.args.node_id === "string" ? call.args.node_id.trim() || undefined : undefined;
  const placeOnCanvas = call.args.place_on_canvas !== false;

  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);

  try {
    let nodeId = requestedNodeId;
    if (placeOnCanvas && !nodeId) {
      nodeId = `basic-browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    }
    const rawSessionId =
      typeof call.args.session_id === "string" && call.args.session_id.trim()
        ? call.args.session_id.trim()
        : nodeId
          ? browserSessionKeyForNodeId(nodeId)
          : "collector";

    if (placeOnCanvas && nodeId && /^https?:\/\//i.test(url)) {
      await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
        projectId,
        nodeId,
        url,
        title: "AI 正在打开网页…",
        mode,
      }).catch(() => undefined);
    }

    const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
    const state = await browser.navigate(
      scopedSession,
      { action: "load", url, mode },
      mode,
      scoped.spaceKey,
      { actor: "ai" },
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
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);

  try {
    const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
    const snap = await browser.snapshot(scopedSession, { interactive, actor: "ai" });
    return call.finish({
      ok: true,
      session_id: rawSessionId,
      ...(nodeId ? { node_id: nodeId } : {}),
      url: snap.url,
      title: snap.title,
      snapshot: snap.snapshot.slice(0, 12_000),
      ref_count: Object.keys(snap.refs).length,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomBrowserAct(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const kind = typeof call.args.action === "string" ? call.args.action.trim() : "";
  const { rawSessionId, nodeId } = resolveSessionArg(call);
  const projectId =
    typeof call.args.project_id === "string" ? call.args.project_id.trim() || undefined : undefined;
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);

  let action: LoomBrowserAiAction;
  if (kind === "click") {
    const target = typeof call.args.target === "string" ? call.args.target.trim() : "";
    if (!target)
      return call.finish({ error: "target (e.g. '@e1' or CSS selector) is required for click." });
    action = { kind: "click", target };
  } else if (kind === "fill" || kind === "type") {
    const target = typeof call.args.target === "string" ? call.args.target.trim() : "";
    const text = typeof call.args.text === "string" ? call.args.text : "";
    if (!target) return call.finish({ error: `target is required for ${kind}.` });
    action = { kind, target, text };
  } else if (kind === "press") {
    const key = typeof call.args.key === "string" ? call.args.key.trim() : "";
    if (!key) return call.finish({ error: "key (e.g. 'Enter') is required for press." });
    action = { kind: "press", key };
  } else if (kind === "scroll") {
    const dir = call.args.direction;
    const direction =
      dir === "up" || dir === "down" || dir === "left" || dir === "right" ? dir : "down";
    const amount = typeof call.args.amount === "number" ? call.args.amount : 600;
    action = { kind: "scroll", direction, amount };
  } else if (kind === "wait") {
    action = {
      kind: "wait",
      ...(typeof call.args.ms === "number" ? { ms: call.args.ms } : {}),
      ...(typeof call.args.target === "string" && call.args.target.trim()
        ? { selector: call.args.target.trim() }
        : {}),
    };
  } else {
    return call.finish({
      error: `Unsupported action '${kind}'. Use click, fill, type, press, scroll, or wait.`,
    });
  }

  try {
    const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);
    const state = await browser.act(scopedSession, action);
    if (nodeId && state.url) {
      await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
        projectId,
        nodeId,
        url: state.url,
        title: state.title || state.url,
        mode: state.viewportMode,
      }).catch(() => undefined);
    }
    return call.finish({
      ok: true,
      session_id: rawSessionId,
      ...(nodeId ? { node_id: nodeId } : {}),
      url: state.url,
      title: state.title,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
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

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const engineDataRoot = resolve(ctx.deps.dataDir, "loom-engine");
  const browser = getSharedLoomBrowserService(engineDataRoot);
  const scopedSession = scopedBrowserSessionId(scoped.spaceKey, rawSessionId);

  try {
    if (mode === "screenshot") {
      const fullPage = call.args.full_page === true;
      const shot = await browser.captureScreenshot(scopedSession, { fullPage, actor: "ai" });
      const title =
        typeof call.args.title === "string" && call.args.title.trim()
          ? call.args.title.trim()
          : shot.title || "网页截屏";
      const relPath = `inputs/collected/${Date.now()}-${slugTitle(title, "browser-shot")}.png`;
      const saved = await canvasStore.writeFile({
        agentId: scoped.key,
        path: relPath,
        base64: shot.bytes.toString("base64"),
      });
      let card: { nodeId: string; revision: number; projectId: string } | undefined;
      if (addToCanvas) {
        const dims = imageSizeOfBytes(shot.bytes);
        card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title,
          kind: "image",
          filePath: saved.path,
          ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
        });
      }
      return call.finish({
        ok: true,
        mode: "screenshot",
        url: shot.url,
        title,
        path: saved.path,
        ...(card ? { card } : {}),
      });
    }

    if (mode === "text") {
      const content = await browser.extractPageContent(scopedSession, { actor: "ai" });
      const title =
        typeof call.args.title === "string" && call.args.title.trim()
          ? call.args.title.trim()
          : `${(content.title || "网页").slice(0, 28)} · 摘要`;
      const markdown = `# ${content.title || title}\n\n来源：${content.url}\n\n${content.text}`;
      let card: { nodeId: string; revision: number; projectId: string } | undefined;
      if (addToCanvas) {
        card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title,
          kind: "text",
          content: markdown.slice(0, 8000),
        });
      }
      if (nodeId) {
        await upsertBrowserNodeMetaOnCanvas(ctx, ctx.deps.dataDir, scoped.key, {
          projectId,
          nodeId,
          url: content.url,
          title: content.title,
          mode: "desktop",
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
      const content = await browser.extractPageContent(scopedSession, { actor: "ai" });
      const explicitUrls = Array.isArray(call.args.image_urls)
        ? call.args.image_urls.filter(
            (u): u is string => typeof u === "string" && u.trim().length > 0,
          )
        : [];
      const maxImages =
        typeof call.args.max_images === "number"
          ? Math.max(0, Math.min(8, Math.round(call.args.max_images)))
          : explicitUrls.length > 0
            ? explicitUrls.length
            : 0;

      const urlsToSave =
        explicitUrls.length > 0
          ? explicitUrls.slice(0, 8)
          : maxImages > 0
            ? content.images.slice(0, maxImages).map((img) => img.src)
            : [];

      const savedCards: Array<{ url: string; path: string; nodeId?: string }> = [];
      for (let i = 0; i < urlsToSave.length; i += 1) {
        const imgUrl = urlsToSave[i]!;
        try {
          const fetched = await browser.fetchImageBytes(scopedSession, imgUrl);
          const matched = content.images.find((item) => item.src === imgUrl);
          const label = matched?.alt || `${content.title || "网页图片"}-${i + 1}`;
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
      error: `Unsupported collect mode '${mode}'. Use screenshot, text, or images.`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomBrowserUnified(ctx: RunContext, call: ToolCall) {
  const rawAction = typeof call.args.action === "string" ? call.args.action.trim().toLowerCase() : "";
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

export const loomBrowserToolHandlers: ToolHandlers = {
  loom_browser: loomBrowserUnified,
  loom_browser_open: loomBrowserOpen,
  loom_browser_snapshot: loomBrowserSnapshot,
  loom_browser_act: loomBrowserAct,
  loom_browser_collect: loomBrowserCollect,
};
