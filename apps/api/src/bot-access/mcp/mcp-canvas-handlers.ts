import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { isLoomMediaProviderReady } from "@designpod/canvas-contracts/ipc";
import { bestEffort } from "@designpod/logging";
import type { LoomLocale } from "@designpod/studio-engine";
import {
  collectCanvasReferencedFilePaths,
  normalizeCanvasRelPath,
} from "@designpod/studio-engine/canvas-context";
import { applyQueuedOp } from "@designpod/studio-engine/canvas-store";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import {
  readWorkspaceBotDefaults,
  readWorkspaceBrowserProfiles,
  readWorkspaceMediaOverrides,
} from "@designpod/studio-engine/workspace-settings-reader";
import type { BotAccess, BotCaller } from "../bot-access.js";
import type { McpToolResult } from "./mcp-helpers.js";
import {
  cleanStr,
  errResult,
  isRecord,
  MAX_READ_FILE_CHARS,
  okResult,
  readWorkspaceImagePreview,
  resolveMcpScope,
} from "./mcp-helpers.js";
import type { DesignPodMcpRuntime } from "./mcp-runtime.js";

export interface DesignHandlerContext {
  readonly access: BotAccess;
  readonly caller: BotCaller;
  readonly runtime: DesignPodMcpRuntime;
  readonly locale: LoomLocale;
}

export async function handleWorkspaceTool(
  ctx: DesignHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
    agentId: cleanStr(args.agent_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);

  if (action === "list_spaces") {
    return okResult({
      ok: true,
      action,
      defaultSpaceId: scope.spaceId,
      spaces: scope.spaces,
    });
  }
  if (action === "list_bots") {
    const requestedSpace = cleanStr(args.space_id);
    const bots = (
      requestedSpace ? scope.bots.filter((b) => b.space?.id === requestedSpace) : scope.bots
    ).map(({ id, name, space }) => ({ id, name, space }));
    return okResult({ ok: true, action, spaceId: scope.spaceId, bots });
  }
  if (action === "list_projects") {
    const listed = await ctx.runtime.canvasStore.listProjects(scope.compositeKey, ctx.locale);
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      agentId: scope.agentId,
      activeProjectId: listed.activeProjectId,
      projects: listed.projects,
    });
  }
  if (action === "diagnostics") {
    await ctx.runtime.ensureMediaReady();
    const [catalog, mediaConfig] = await Promise.all([
      Promise.resolve(getLoomMediaModelsCatalog()),
      ctx.runtime.mediaService.getConfig(),
    ]);
    const isReady = (providerId: string) => isLoomMediaProviderReady(mediaConfig, providerId);
    const dsCount = ctx.runtime.getDesignSystemStore(scope.spaceKey).list().assets.length;
    const wfCount = ctx.runtime.getWorkflowStore(scope.spaceKey).list(ctx.locale).length;
    const assetCount = ctx.runtime
      .getPersonalAssetStore(scope.spaceKey)
      .list()
      .filter((i) => !i.deletedAt && i.kind !== "folder").length;
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      agentId: scope.agentId,
      defaultImageModel: mediaConfig.defaultImageModel ?? null,
      defaultVideoModel: mediaConfig.defaultVideoModel ?? null,
      defaultMusicModel: mediaConfig.defaultMusicModel ?? null,
      readyModels: {
        image: catalog.image.filter((m) => isReady(m.provider)).map((m) => m.id),
        video: catalog.video.filter((m) => isReady(m.provider)).map((m) => m.id),
        music: (catalog.music ?? []).filter((m) => isReady(m.provider)).map((m) => m.id),
      },
      mediaOverrides: readWorkspaceMediaOverrides(ctx.runtime.dataDir, scope.spaceKey),
      botDefaults: readWorkspaceBotDefaults(ctx.runtime.dataDir, scope.spaceKey),
      browserDefault: readWorkspaceBrowserProfiles(ctx.runtime.dataDir, scope.spaceKey)
        .defaultBrowser,
      counts: {
        personalAssets: assetCount,
        designSystems: dsCount,
        workflows: wfCount,
      },
    });
  }
  return errResult(`Unsupported designpod_workspace action: ${action}`);
}

export async function handleCanvasReadTool(
  ctx: DesignHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
    agentId: cleanStr(args.agent_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);

  if (action === "read_file") {
    const path = cleanStr(args.path);
    if (!path) {
      return errResult(
        "path is required for action='read_file'.",
        "Call designpod_canvas_read(action='overview') first to list workspace files.",
      );
    }
    const file = await ctx.runtime.canvasStore.readTextFile(scope.compositeKey, path, ctx.locale);
    const offset = typeof args.offset === "number" && args.offset > 0 ? Math.trunc(args.offset) : 0;
    const maxChars =
      typeof args.max_chars === "number" && args.max_chars >= 500
        ? Math.min(MAX_READ_FILE_CHARS, Math.trunc(args.max_chars))
        : MAX_READ_FILE_CHARS;
    const slice = file.content.slice(offset, offset + maxChars);
    const truncated = offset + slice.length < file.content.length;
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      agentId: scope.agentId,
      path,
      size: file.size,
      totalChars: file.content.length,
      offset,
      truncated,
      ...(truncated ? { nextOffset: offset + slice.length } : {}),
      content: slice,
    });
  }

  const list = await ctx.runtime.canvasStore.listProjects(scope.compositeKey, ctx.locale);
  const projectId = cleanStr(args.project_id, list.activeProjectId);
  const [snapshot, listedFiles] = await Promise.all([
    ctx.runtime.canvasStore.getCanvasState(scope.compositeKey, projectId, ctx.locale),
    bestEffort("mcp canvas listFiles", ctx.runtime.canvasStore.listFiles(scope.compositeKey)),
  ]);
  const files = listedFiles ?? [];
  const state: Record<string, unknown> = isRecord(snapshot.state) ? snapshot.state : {};
  const basicNodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as unknown[]).filter(isRecord)
    : [];
  const imageNodes = Array.isArray(state.workbenchImages)
    ? (state.workbenchImages as unknown[]).filter(isRecord)
    : [];

  if (action === "overview") {
    const kindFilter = cleanStr(args.kind).toLowerCase();
    const queryNeedle = cleanStr(args.query).toLowerCase();
    const cards = [
      ...basicNodes.map((n) => ({
        id: cleanStr(n.id),
        kind: cleanStr(n.kind, "card"),
        title: cleanStr(n.title) || cleanStr(n.id),
        ...(cleanStr(n.projectFilePath) || cleanStr(n.filePath)
          ? { filePath: cleanStr(n.projectFilePath) || cleanStr(n.filePath) }
          : {}),
        ...(cleanStr(n.designSystemId) ? { designSystemId: cleanStr(n.designSystemId) } : {}),
      })),
      ...imageNodes.map((img) => {
        const imgPath =
          cleanStr(img.imageFilePath) ||
          cleanStr(img.filePath) ||
          cleanStr(img.path) ||
          cleanStr(img.src);
        return {
          id: cleanStr(img.id),
          kind: "image",
          title:
            cleanStr(img.title) || cleanStr(img.name) || cleanStr(img.caption) || cleanStr(img.id),
          ...(imgPath ? { filePath: imgPath } : {}),
        };
      }),
    ].filter((c) => {
      if (!c.id) return false;
      if (kindFilter && kindFilter !== "all" && c.kind !== kindFilter) return false;
      if (
        queryNeedle &&
        !`${c.id} ${c.title} ${c.filePath ?? ""}`.toLowerCase().includes(queryNeedle)
      ) {
        return false;
      }
      return true;
    });

    const orgGroups = Array.isArray(state.workbenchOrganizationGroups)
      ? (state.workbenchOrganizationGroups as unknown[]).filter(isRecord)
      : [];
    const groups = orgGroups
      .map((g) => {
        const id = cleanStr(g.id);
        const name = cleanStr(g.name);
        const layoutMode = cleanStr(g.layoutMode) === "table" ? "table" : "free";
        const memberIds = Array.isArray(g.memberIds)
          ? g.memberIds.filter((item): item is string => typeof item === "string" && Boolean(item))
          : [];
        const rows = Array.isArray(g.rows)
          ? g.rows
              .map((row, idx) => {
                if (!isRecord(row)) return null;
                const ids = Array.isArray(row.memberIds)
                  ? row.memberIds.filter(
                      (item): item is string => typeof item === "string" && Boolean(item),
                    )
                  : [];
                return { id: cleanStr(row.id) || `row-${idx + 1}`, memberIds: ids };
              })
              .filter((row): row is { id: string; memberIds: string[] } => Boolean(row))
          : undefined;
        return { id, name, layoutMode, memberIds, ...(rows && rows.length > 0 ? { rows } : {}) };
      })
      .filter((g) => Boolean(g.id));

    const referencedPaths = collectCanvasReferencedFilePaths(state);
    const projectFiles = files.filter((entry) =>
      referencedPaths.has(normalizeCanvasRelPath(entry.path)),
    );
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      agentId: scope.agentId,
      projectId,
      revision: snapshot.revision,
      cards: cards.slice(0, 120),
      totalCards: cards.length,
      groups,
      files: projectFiles.slice(0, 100),
      ...(args.include_raw_state === true ? { state: snapshot.state } : {}),
    });
  }

  if (action === "get_card") {
    const cardId = cleanStr(args.card_id);
    const dsId = cleanStr(args.design_system_id);
    if (!cardId && !dsId) {
      return errResult(
        "card_id or design_system_id is required for action='get_card'.",
        "Call designpod_canvas_read(action='overview') first to get card IDs.",
      );
    }
    const includeContent = args.include_content !== false;
    const matchedBasic = basicNodes.find((n) => {
      const nid = cleanStr(n.id);
      const nodeDsId = cleanStr(n.designSystemId);
      return (cardId && nid === cardId) || (dsId && (nodeDsId === dsId || nid === dsId));
    });
    if (matchedBasic) {
      const filePath = cleanStr(matchedBasic.projectFilePath) || cleanStr(matchedBasic.filePath);
      let content = typeof matchedBasic.text === "string" ? matchedBasic.text : undefined;
      let truncated = false;
      if (includeContent && filePath) {
        try {
          const read = await ctx.runtime.canvasStore.readTextFile(
            scope.compositeKey,
            filePath,
            ctx.locale,
          );
          if (read.content.length > MAX_READ_FILE_CHARS) {
            content = read.content.slice(0, MAX_READ_FILE_CHARS);
            truncated = true;
          } else {
            content = read.content;
          }
        } catch {
          // Fall back to inline text if linked file cannot be read as UTF-8.
        }
      }
      return okResult({
        ok: true,
        action,
        spaceId: scope.spaceId,
        agentId: scope.agentId,
        projectId,
        revision: snapshot.revision,
        card: {
          id: cleanStr(matchedBasic.id),
          kind: cleanStr(matchedBasic.kind, "card"),
          title: cleanStr(matchedBasic.title) || cleanStr(matchedBasic.id),
          ...(filePath ? { filePath } : {}),
          ...(includeContent && content !== undefined ? { content, truncated } : {}),
        },
      });
    }

    const matchedImg = cardId ? imageNodes.find((img) => cleanStr(img.id) === cardId) : undefined;
    if (matchedImg) {
      const imgPath =
        cleanStr(matchedImg.imageFilePath) ||
        cleanStr(matchedImg.filePath) ||
        cleanStr(matchedImg.path) ||
        cleanStr(matchedImg.src);
      const preview =
        args.include_preview_image === true && imgPath
          ? await readWorkspaceImagePreview(ctx.runtime.canvasStore, scope.compositeKey, imgPath)
          : {};
      return okResult(
        {
          ok: true,
          action,
          spaceId: scope.spaceId,
          agentId: scope.agentId,
          projectId,
          revision: snapshot.revision,
          card: {
            id: cleanStr(matchedImg.id),
            kind: "image",
            title:
              cleanStr(matchedImg.title) ||
              cleanStr(matchedImg.name) ||
              cleanStr(matchedImg.caption) ||
              cleanStr(matchedImg.id),
            ...(imgPath ? { filePath: imgPath } : {}),
            ...(cleanStr(matchedImg.prompt) ? { prompt: cleanStr(matchedImg.prompt) } : {}),
            ...(preview.omittedReason ? { previewOmittedReason: preview.omittedReason } : {}),
          },
        },
        preview.block ? [preview.block] : undefined,
      );
    }

    return errResult(
      `Canvas card not found (${cardId || dsId}) in project "${projectId}".`,
      "Call designpod_canvas_read(action='overview') to list available cards.",
    );
  }

  return errResult(`Unsupported designpod_canvas_read action: ${action}`);
}

export async function handleCanvasWriteTool(
  ctx: DesignHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
    agentId: cleanStr(args.agent_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);

  if (action === "write_file") {
    const path = cleanStr(args.path) || cleanStr(args.file_path);
    if (!path)
      return errResult("path is required for designpod_canvas_write(action='write_file').");
    const text =
      typeof args.text === "string"
        ? args.text
        : typeof args.content === "string"
          ? args.content
          : "";
    const saved = await ctx.runtime.canvasStore.writeFile({
      agentId: scope.compositeKey,
      path,
      text,
    });
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      agentId: scope.agentId,
      file: saved,
    });
  }

  const list = await ctx.runtime.canvasStore.listProjects(scope.compositeKey, ctx.locale);
  const projectId = cleanStr(args.project_id, list.activeProjectId);
  const snap = await ctx.runtime.canvasStore.getCanvasState(
    scope.compositeKey,
    projectId,
    ctx.locale,
  );
  const base = (snap.state ?? {}) as LoomCanvasRecord;

  if (action === "upsert_card") {
    const title = cleanStr(args.title);
    if (!title) {
      return errResult("title is required for designpod_canvas_write(action='upsert_card').");
    }
    const kind = cleanStr(args.kind, "note");
    const filePath = cleanStr(args.file_path);
    const content = typeof args.content === "string" ? args.content : "";
    const op: LoomCanvasRecord =
      kind === "table"
        ? {
            type: "add-table",
            title,
            ...(content ? { text: content } : {}),
            ...(filePath ? { file: filePath } : {}),
          }
        : kind === "webpage" || kind === "presentation"
          ? {
              type: "add-page",
              format: kind === "presentation" ? "presentation" : "html",
              title,
              ...(filePath ? { file: filePath } : {}),
              ...(content ? { text: content } : {}),
            }
          : {
              type: "add-text",
              title,
              text: content,
              ...(filePath ? { file: filePath } : {}),
            };
    const nextState = applyQueuedOp(base, op, ctx.locale);
    if (!nextState) return errResult(`Failed to place card of kind "${kind}".`);
    const patched = await ctx.runtime.canvasStore.patchCanvasState({
      agentId: scope.compositeKey,
      projectId,
      changes: nextState,
      base,
      expectedRevision: snap.revision,
      locale: ctx.locale,
    });
    const touched = nextState.loomLastAiEdit as { nodeIds?: string[] } | undefined;
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      agentId: scope.agentId,
      projectId,
      revision: patched.revision,
      nodeId: touched?.nodeIds?.[0] ?? null,
    });
  }

  if (action === "group") {
    const rawRows = Array.isArray(args.rows)
      ? args.rows
          .filter((row): row is unknown[] => Array.isArray(row))
          .map((row) =>
            row.filter((id): id is string => typeof id === "string" && id.trim().length > 0),
          )
          .filter((row) => row.length > 0)
      : undefined;
    const rawCardIds = Array.isArray(args.card_ids)
      ? args.card_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : undefined;
    const memberIds =
      rawCardIds && rawCardIds.length > 0
        ? rawCardIds
        : rawRows
          ? [...new Set(rawRows.flat())]
          : [];
    if (memberIds.length === 0) {
      return errResult("card_ids or rows is required for designpod_canvas_write(action='group').");
    }
    const groupLayout =
      cleanStr(args.group_layout) === "table" || (rawRows && rawRows.length > 0)
        ? "table"
        : undefined;
    const op: LoomCanvasRecord = {
      type: "group",
      ...(cleanStr(args.group_id) ? { id: cleanStr(args.group_id) } : {}),
      ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
      ...(groupLayout ? { layoutMode: groupLayout } : {}),
      ...(rawRows ? { rows: rawRows } : {}),
      memberIds,
    };
    const nextState = applyQueuedOp(base, op, ctx.locale);
    if (!nextState) return errResult("Failed to create or update group on canvas.");
    const patched = await ctx.runtime.canvasStore.patchCanvasState({
      agentId: scope.compositeKey,
      projectId,
      changes: nextState,
      base,
      expectedRevision: snap.revision,
      locale: ctx.locale,
    });
    const orgGroups = Array.isArray(nextState.workbenchOrganizationGroups)
      ? (nextState.workbenchOrganizationGroups as Record<string, unknown>[])
      : [];
    const savedGroup = orgGroups.at(-1);
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      projectId,
      revision: patched.revision,
      groupId: savedGroup ? cleanStr(savedGroup.id) : null,
      layoutMode: groupLayout ?? "free",
    });
  }

  if (action === "ungroup") {
    const groupId = cleanStr(args.group_id);
    if (!groupId) {
      return errResult("group_id is required for designpod_canvas_write(action='ungroup').");
    }
    const nextState = applyQueuedOp(base, { type: "ungroup", id: groupId }, ctx.locale);
    if (!nextState) return errResult(`Group not found (${groupId}).`);
    const patched = await ctx.runtime.canvasStore.patchCanvasState({
      agentId: scope.compositeKey,
      projectId,
      changes: nextState,
      base,
      expectedRevision: snap.revision,
      locale: ctx.locale,
    });
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      projectId,
      revision: patched.revision,
      groupId,
    });
  }

  return errResult(`Unsupported designpod_canvas_write action: ${action}`);
}
