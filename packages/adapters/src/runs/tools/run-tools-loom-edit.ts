import type {
  LoomCanvasRecord,
  LoomJsonValue,
  LoomProjectDecisionSource,
  LoomProjectMetaPatchInput,
  LoomProjectStage,
} from "@loom/contracts/ipc";
import {
  editPresentationSlide,
  patchWebpageHtml,
  updateReasoningWhiteboard,
} from "@loom/engine/surgical-edits";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  applyCanvasOpOnProject,
  claimPrecreatedCanvasCard,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function rawString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  return items.length > 0 ? items : undefined;
}

function findCardFilePath(state: LoomCanvasRecord, cardId: string): string | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const node of basicNodes) {
    if (!node || typeof node !== "object") continue;
    const rec = node as Record<string, unknown>;
    if (
      rec.id === cardId &&
      typeof rec.projectFilePath === "string" &&
      rec.projectFilePath.trim()
    ) {
      return rec.projectFilePath.trim();
    }
  }
  return undefined;
}

async function resolveCardFile(
  ctx: RunContext,
  scopedKey: string,
  projectId: string | undefined,
  cardId: string | undefined,
  explicitPath: string | undefined,
): Promise<{ projectId: string; cardId: string; filePath: string }> {
  const id = cardId?.trim() ?? "";
  if (!id) throw new Error("card_id is required.");
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  const targetProjectId = await resolveTargetProjectId(canvasStore, scopedKey, projectId);
  let filePath = explicitPath?.trim();
  if (!filePath) {
    const snap = await canvasStore.getCanvasState(scopedKey, targetProjectId);
    filePath = findCardFilePath((snap.state ?? {}) as LoomCanvasRecord, id);
  }
  if (!filePath) {
    throw new Error(`Card "${id}" has no linked file and file_path was not provided.`);
  }
  return { projectId: targetProjectId, cardId: id, filePath };
}

function buildQueuedCanvasOp(args: Record<string, unknown>): LoomCanvasRecord {
  const action = optString(args.action) ?? "";
  const cardId = optString(args.card_id);
  const title = optString(args.title);

  switch (action) {
    case "add_storyboard": {
      const plan: Record<string, unknown> = {
        ...(optString(args.aspect_ratio) ? { aspectRatio: optString(args.aspect_ratio) } : {}),
        ...(rawString(args.visual_style) !== undefined
          ? { visualStyle: rawString(args.visual_style) }
          : {}),
        ...(Array.isArray(args.shots) ? { shots: args.shots } : {}),
        ...(Array.isArray(args.assets) ? { assets: args.assets } : {}),
      };
      return {
        type: "add-storyboard",
        ...(cardId ? { id: cardId } : {}),
        ...(title ? { title } : {}),
        plan: plan as LoomJsonValue,
        ...(typeof args.x === "number" ? { x: args.x } : {}),
        ...(typeof args.y === "number" ? { y: args.y } : {}),
      };
    }

    case "update_storyboard": {
      if (!cardId) throw new Error("card_id is required for action='update_storyboard'.");
      return {
        type: "update-storyboard",
        id: cardId,
        action: optString(args.storyboard_action) ?? "update",
        ...(title ? { title } : {}),
        ...(optString(args.aspect_ratio) ? { aspectRatio: optString(args.aspect_ratio) } : {}),
        ...(rawString(args.visual_style) !== undefined
          ? { visualStyle: rawString(args.visual_style) }
          : {}),
        ...(typeof args.shot_index === "number" ? { shotIndex: args.shot_index } : {}),
        ...(optString(args.shot_id) ? { shotId: optString(args.shot_id) } : {}),
        ...(args.shot && typeof args.shot === "object" ? { shot: args.shot as LoomJsonValue } : {}),
        ...(args.asset && typeof args.asset === "object"
          ? { asset: args.asset as LoomJsonValue }
          : {}),
      };
    }

    case "update_visual": {
      if (!cardId) throw new Error("card_id is required for action='update_visual'.");
      const models = stringList(args.models);
      return {
        type: "update-visual",
        id: cardId,
        ...(title ? { title } : {}),
        ...(rawString(args.prompt) !== undefined ? { prompt: rawString(args.prompt) } : {}),
        ...(rawString(args.negative_prompt) !== undefined
          ? { negativePrompt: rawString(args.negative_prompt) }
          : {}),
        ...(models ? { models } : {}),
        ...(optString(args.ratio) ? { ratio: optString(args.ratio) } : {}),
        ...(optString(args.resolution) ? { resolution: optString(args.resolution) } : {}),
        ...(typeof args.image_count === "number" ? { imageCount: args.image_count } : {}),
        ...(typeof args.run === "boolean" ? { run: args.run } : {}),
      };
    }

    case "move": {
      if (!cardId || typeof args.x !== "number" || typeof args.y !== "number") {
        throw new Error("card_id, x, and y are required for action='move'.");
      }
      return { type: "move", id: cardId, x: args.x, y: args.y };
    }

    case "delete": {
      if (!cardId) throw new Error("card_id is required for action='delete'.");
      return { type: "delete", id: cardId };
    }

    case "align": {
      const ids = stringList(args.card_ids);
      const mode = optString(args.align_mode);
      if (!ids || ids.length < 2 || !mode) {
        throw new Error("card_ids (>=2) and align_mode are required for action='align'.");
      }
      return { type: "align", ids, mode };
    }

    case "auto_layout":
      return { type: "auto-layout" };

    case "group": {
      const memberIds = stringList(args.card_ids);
      if (!memberIds || memberIds.length === 0) {
        throw new Error("card_ids is required for action='group'.");
      }
      return {
        type: "group",
        ...(optString(args.group_id) ? { id: optString(args.group_id) } : {}),
        ...(optString(args.name) ? { name: optString(args.name) } : {}),
        memberIds,
      };
    }

    case "rename_group": {
      const id = optString(args.group_id) ?? cardId;
      const name = optString(args.name);
      if (!id || !name)
        throw new Error("group_id and name are required for action='rename_group'.");
      return { type: "rename-group", id, name };
    }

    case "ungroup": {
      const id = optString(args.group_id) ?? cardId;
      if (!id) throw new Error("group_id is required for action='ungroup'.");
      return { type: "ungroup", id };
    }

    case "connect":
    case "disconnect": {
      const from = optString(args.from_card_id);
      const to = optString(args.to_card_id);
      if (!from || !to) {
        throw new Error(`from_card_id and to_card_id are required for action='${action}'.`);
      }
      return { type: action, from, to };
    }

    case "pause_edge":
    case "resume_edge": {
      const id = optString(args.edge_id);
      const from = optString(args.from_card_id);
      const to = optString(args.to_card_id);
      if (!id && (!from || !to)) {
        throw new Error(`Provide edge_id or from_card_id + to_card_id for action='${action}'.`);
      }
      return {
        type: action === "pause_edge" ? "pause-edge" : "resume-edge",
        ...(id ? { id } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      };
    }

    case "refresh_downstream": {
      if (!cardId) throw new Error("card_id is required for action='refresh_downstream'.");
      return {
        type: "refresh-downstream",
        id: cardId,
        onlyStale: args.only_stale !== false,
      };
    }

    default:
      throw new Error(`Unsupported loom_edit_canvas action: "${action}".`);
  }
}

async function loomEditCanvas(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const action = optString(call.args.action);
  if (!action) {
    if (pre && !pre.existedBefore) {
      const { canvasStore } = getLoomServices(ctx.deps.dataDir);
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "action is required." });
  }

  const requestedProjectId = optString(call.args.project_id) ?? pre?.projectId;
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);

  try {
    if (action === "update_slide") {
      const target = await resolveCardFile(
        ctx,
        scoped.key,
        requestedProjectId,
        optString(call.args.card_id),
        optString(call.args.file_path),
      );
      const file = await canvasStore.readTextFile(scoped.key, target.filePath);
      const slideActionRaw = optString(call.args.slide_action);
      const slideAction =
        slideActionRaw === "add" || slideActionRaw === "delete" ? slideActionRaw : "update";
      const edited = editPresentationSlide(file.content, {
        action: slideAction,
        slideIndex: typeof call.args.slide_index === "number" ? call.args.slide_index : undefined,
        title: rawString(call.args.title),
        bodyHtml: rawString(call.args.body_html),
        speakerNotes: rawString(call.args.speaker_notes),
      });
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: target.filePath,
        text: edited.html,
      });
      const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, target.projectId, {
        type: "touch-card",
        id: target.cardId,
        note: `slide:${edited.action}:${edited.slideIndex}`,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: applied.projectId,
        revision: applied.revision,
        nodeIds: [target.cardId],
        phase: "updated",
      });
      return call.finish({
        ok: true,
        action,
        projectId: applied.projectId,
        cardId: target.cardId,
        filePath: target.filePath,
        slideIndex: edited.slideIndex,
        slideCount: edited.slideCount,
        revision: applied.revision,
      });
    }

    if (action === "patch_webpage") {
      const target = await resolveCardFile(
        ctx,
        scoped.key,
        requestedProjectId,
        optString(call.args.card_id),
        optString(call.args.file_path),
      );
      const file = await canvasStore.readTextFile(scoped.key, target.filePath);
      const patched = patchWebpageHtml(file.content, {
        find: rawString(call.args.find),
        replace: rawString(call.args.replace),
        appendBody: rawString(call.args.append_body),
      });
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: target.filePath,
        text: patched.html,
      });
      const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, target.projectId, {
        type: "touch-card",
        id: target.cardId,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: applied.projectId,
        revision: applied.revision,
        nodeIds: [target.cardId],
        phase: "updated",
      });
      return call.finish({
        ok: true,
        action,
        mode: patched.mode,
        projectId: applied.projectId,
        cardId: target.cardId,
        filePath: target.filePath,
        revision: applied.revision,
      });
    }

    if (action === "update_reasoning") {
      const target = await resolveCardFile(
        ctx,
        scoped.key,
        requestedProjectId,
        optString(call.args.card_id),
        optString(call.args.file_path),
      );
      const file = await canvasStore.readTextFile(scoped.key, target.filePath);
      const updated = updateReasoningWhiteboard(file.content, {
        addNote: rawString(call.args.add_note),
        markdown: rawString(call.args.markdown),
        title: optString(call.args.title),
      });
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: target.filePath,
        text: updated.json,
      });
      const title = optString(call.args.title);
      const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, target.projectId, {
        type: title ? "update-card" : "touch-card",
        id: target.cardId,
        ...(title ? { title } : {}),
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: applied.projectId,
        revision: applied.revision,
        nodeIds: [target.cardId],
        phase: "updated",
      });
      return call.finish({
        ok: true,
        action,
        projectId: applied.projectId,
        cardId: target.cardId,
        filePath: target.filePath,
        notesCount: updated.notesCount,
        revision: applied.revision,
      });
    }

    const op = buildQueuedCanvasOp(call.args);
    if (action === "add_storyboard" && pre && !op.id) {
      op.id = pre.cardId;
      op.phase = "updated";
      op.status = "done";
    }
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, requestedProjectId, op);
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: applied.touchedNodeIds,
      phase: action === "add_storyboard" && !pre ? "creating" : "updated",
    });
    return call.finish({
      ok: true,
      action,
      ...applied,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title: optString(call.args.title) ?? pre.title,
        kind: pre.kind,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: pre.kind,
            title: pre.title,
          }),
        )
        .catch(() => undefined);
    }
    return call.finish({ error: message });
  }
}

async function loomManageProject(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = optString(call.args.action);
  if (!action) return call.finish({ error: "action is required." });

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const projectId = optString(call.args.project_id);
  const title = optString(call.args.title);

  try {
    switch (action) {
      case "create": {
        const created = await canvasStore.createProject(scoped.key, title);
        return call.finish({ ok: true, action, project: created });
      }
      case "select": {
        if (!projectId)
          return call.finish({ error: "project_id is required for action='select'." });
        const result = await canvasStore.selectProject(scoped.key, projectId);
        return call.finish({ ok: true, action, ...result });
      }
      case "rename": {
        if (!projectId || !title) {
          return call.finish({ error: "project_id and title are required for action='rename'." });
        }
        const project = await canvasStore.renameProject(scoped.key, projectId, title);
        return call.finish({ ok: true, action, project });
      }
      case "delete": {
        if (!projectId)
          return call.finish({ error: "project_id is required for action='delete'." });
        const result = await canvasStore.deleteProject(scoped.key, projectId);
        return call.finish({ ok: true, action, ...result });
      }
      case "get_meta": {
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const meta = await canvasStore.getProjectMeta(scoped.key, targetId);
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "update_meta": {
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const briefPatch: Record<string, unknown> = {};
        if (rawString(call.args.goal) !== undefined) briefPatch.goal = rawString(call.args.goal);
        if (rawString(call.args.audience) !== undefined) {
          briefPatch.audience = rawString(call.args.audience);
        }
        if (rawString(call.args.style_notes) !== undefined) {
          briefPatch.styleNotes = rawString(call.args.style_notes);
        }
        const targetDeliverables = stringList(call.args.target_deliverables);
        if (targetDeliverables) briefPatch.targetDeliverables = targetDeliverables;

        const addDecisionRaw =
          call.args.add_decision && typeof call.args.add_decision === "object"
            ? (call.args.add_decision as Record<string, unknown>)
            : undefined;
        const updateDecisionRaw =
          call.args.update_decision_status && typeof call.args.update_decision_status === "object"
            ? (call.args.update_decision_status as Record<string, unknown>)
            : undefined;

        const stageRaw = optString(call.args.stage);
        const stage =
          stageRaw === "brief" ||
          stageRaw === "explore" ||
          stageRaw === "review" ||
          stageRaw === "deliver" ||
          stageRaw === "archived"
            ? (stageRaw as LoomProjectStage)
            : undefined;

        const addDecisionSummary = addDecisionRaw ? optString(addDecisionRaw.summary) : undefined;
        const decisionKind = addDecisionRaw ? optString(addDecisionRaw.kind) : undefined;
        const decisionSource = addDecisionRaw ? optString(addDecisionRaw.source) : undefined;

        const patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId"> = {
          ...(stage ? { stage } : {}),
          ...(Object.keys(briefPatch).length > 0 ? { brief: briefPatch } : {}),
          ...(optString(call.args.add_todo)
            ? { addTodo: { text: optString(call.args.add_todo)! } }
            : {}),
          ...(optString(call.args.toggle_todo_id)
            ? { toggleTodoId: optString(call.args.toggle_todo_id) }
            : {}),
          ...(optString(call.args.remove_todo_id)
            ? { removeTodoId: optString(call.args.remove_todo_id) }
            : {}),
          ...(addDecisionSummary
            ? {
                addDecision: {
                  summary: addDecisionSummary,
                  ...(decisionKind === "decision" ||
                  decisionKind === "conclusion" ||
                  decisionKind === "avoid"
                    ? { kind: decisionKind }
                    : {}),
                  ...(decisionSource === "conversation" ||
                  decisionSource === "canvas" ||
                  decisionSource === "doc" ||
                  decisionSource === "feedback" ||
                  decisionSource === "manual"
                    ? { source: decisionSource as LoomProjectDecisionSource }
                    : {}),
                  ...(addDecisionRaw && optString(addDecisionRaw.evidence_card_id)
                    ? { evidenceCardId: optString(addDecisionRaw.evidence_card_id) }
                    : {}),
                },
              }
            : {}),
          ...(updateDecisionRaw &&
          optString(updateDecisionRaw.id) &&
          (updateDecisionRaw.status === "active" || updateDecisionRaw.status === "deprecated")
            ? {
                updateDecisionStatus: {
                  id: optString(updateDecisionRaw.id)!,
                  status: updateDecisionRaw.status,
                },
              }
            : {}),
        };
        const meta = await canvasStore.updateProjectMeta(scoped.key, targetId, patch);
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "mark_deliverable": {
        const cardId = optString(call.args.card_id);
        if (!cardId) {
          return call.finish({ error: "card_id is required for action='mark_deliverable'." });
        }
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const note = rawString(call.args.deliverable_note);
        const meta = await canvasStore.updateProjectMeta(scoped.key, targetId, {
          upsertDeliverable: {
            cardId,
            title: optString(call.args.title) ?? "",
            kind: "other",
            ...(note !== undefined ? { note } : {}),
          },
        });
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "unmark_deliverable": {
        const cardId = optString(call.args.card_id);
        if (!cardId) {
          return call.finish({ error: "card_id is required for action='unmark_deliverable'." });
        }
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const meta = await canvasStore.updateProjectMeta(scoped.key, targetId, {
          removeDeliverableCardId: cardId,
        });
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      default:
        return call.finish({ error: `Unsupported loom_manage_project action: "${action}".` });
    }
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomEditToolHandlers: ToolHandlers = {
  loom_edit_canvas: loomEditCanvas,
  loom_manage_project: loomManageProject,
};
