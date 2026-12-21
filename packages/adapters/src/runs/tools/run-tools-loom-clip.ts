import { randomUUID } from "node:crypto";
import { basename, dirname } from "node:path";
import type { LoomCanvasRecord, LoomJsonValue } from "@designpod/canvas-contracts/ipc";
import { pickLoomText } from "@designpod/studio-engine";
import type {
  ClipTimelineDoc,
  EditClipTimelineInput,
} from "@designpod/studio-engine/surgical-edits";
import { editClipTimeline } from "@designpod/studio-engine/surgical-edits";
import { renderCodeAnimationToVideo } from "@designpod/studio-engine/video/code-video-renderer";
import type {
  StartVideoExportInput,
  VideoExportClipInput,
  VideoExportJobSnapshot,
  VideoExportTrackInput,
} from "@designpod/studio-engine/video-export";
import {
  FfmpegUnavailableError,
  LoomVideoExportManager,
} from "@designpod/studio-engine/video-export";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  applyCanvasOpOnProject,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveRunLocale,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readClipAddOrUpdateFields(source: Record<string, unknown>) {
  return {
    kind:
      source.kind === "audio" || source.kind === "image" || source.kind === "video"
        ? (source.kind as "video" | "image" | "audio")
        : undefined,
    name: optString(source.name),
    path: optString(source.path),
    mimeType: optString(source.mime_type) ?? optString(source.mimeType),
    start: optNumber(source.start),
    sourceIn: optNumber(source.source_in) ?? optNumber(source.sourceIn),
    duration: optNumber(source.duration),
    track: optNumber(source.track),
    volume: optNumber(source.volume),
    muted: typeof source.muted === "boolean" ? source.muted : undefined,
    fit:
      source.fit === "contain" || source.fit === "cover"
        ? (source.fit as "contain" | "cover")
        : undefined,
    fadeIn: optNumber(source.fade_in) ?? optNumber(source.fadeIn),
    fadeOut: optNumber(source.fade_out) ?? optNumber(source.fadeOut),
    playbackRate: optNumber(source.playback_rate) ?? optNumber(source.playbackRate),
    loop: typeof source.loop === "boolean" ? source.loop : undefined,
  };
}

const sharedExportManagers = new WeakMap<object, LoomVideoExportManager>();

function getSharedVideoExportManager(
  canvasStore: ConstructorParameters<typeof LoomVideoExportManager>[0]["canvasStore"],
): LoomVideoExportManager {
  let mgr = sharedExportManagers.get(canvasStore as object);
  if (!mgr) {
    mgr = new LoomVideoExportManager({ canvasStore });
    sharedExportManagers.set(canvasStore as object, mgr);
  }
  return mgr;
}

function computeClipExportKey(timeline: ClipTimelineDoc): string {
  const { playhead: _p, selectedClipId: _c, ...composition } = timeline;
  return JSON.stringify(composition);
}

function buildVideoExportSpecFromClipTimeline(
  timeline: ClipTimelineDoc,
  outputPath: string,
): StartVideoExportInput {
  const visualClips = timeline.clips.filter((c) => c.kind === "video" || c.kind === "image");
  if (visualClips.length === 0) {
    throw new Error("Clip timeline must contain at least one video or image clip before export.");
  }

  const width = timeline.width && timeline.width > 0 ? Math.round(timeline.width) : 1280;
  const height = timeline.height && timeline.height > 0 ? Math.round(timeline.height) : 720;
  const format: "mp4" | "webm" = timeline.exportFormat === "webm" ? "webm" : "mp4";

  const visualTrackIndices = [
    ...new Set(
      visualClips.map((c) => (typeof c.track === "number" ? Math.max(0, Math.trunc(c.track)) : 0)),
    ),
  ].sort((a, b) => b - a);
  const audioClips = timeline.clips.filter((c) => c.kind === "audio");
  const audioTrackIndices = [
    ...new Set(
      audioClips.map((c) => (typeof c.track === "number" ? Math.max(0, Math.trunc(c.track)) : 0)),
    ),
  ].sort((a, b) => a - b);

  type TrackStateFlags = { visible?: boolean; hidden?: boolean; muted?: boolean; solo?: boolean };
  const trackStateMap = new Map<string, TrackStateFlags>();
  if (Array.isArray(timeline.trackStates)) {
    for (const rawEntry of timeline.trackStates) {
      if (!rawEntry || typeof rawEntry !== "object") continue;
      const entry = rawEntry as Record<string, unknown>;
      const kind = entry.kind === "audio" ? "a" : "v";
      const idx =
        typeof entry.index === "number" && Number.isFinite(entry.index)
          ? Math.max(0, Math.trunc(entry.index))
          : 0;
      trackStateMap.set(`${kind}-${idx}`, {
        ...(typeof entry.visible === "boolean" ? { visible: entry.visible } : {}),
        ...(typeof entry.hidden === "boolean" ? { hidden: entry.hidden } : {}),
        ...(typeof entry.muted === "boolean" ? { muted: entry.muted } : {}),
        ...(typeof entry.solo === "boolean" ? { solo: entry.solo } : {}),
      });
    }
  } else if (timeline.trackStates && typeof timeline.trackStates === "object") {
    for (const [key, value] of Object.entries(
      timeline.trackStates as Record<string, TrackStateFlags>,
    )) {
      if (value && typeof value === "object") {
        trackStateMap.set(key, value);
      }
    }
  }

  const tracks: VideoExportTrackInput[] = [
    ...visualTrackIndices.map((idx) => {
      const state = trackStateMap.get(`v-${idx}`) ?? trackStateMap.get(`video-${idx}`);
      return {
        id: `v-${idx}`,
        kind: "video" as const,
        hidden: state?.visible === false || state?.hidden === true,
        muted: state?.muted === true,
        solo: state?.solo === true,
      };
    }),
    ...audioTrackIndices.map((idx) => {
      const state = trackStateMap.get(`a-${idx}`) ?? trackStateMap.get(`audio-${idx}`);
      return {
        id: `a-${idx}`,
        kind: "audio" as const,
        hidden: false,
        muted: state?.muted === true,
        solo: state?.solo === true,
      };
    }),
  ];

  const exportClips: VideoExportClipInput[] = timeline.clips.map((c) => {
    const idx = typeof c.track === "number" ? Math.max(0, Math.trunc(c.track)) : 0;
    const raw = c as unknown as Record<string, unknown>;
    const rawTransform =
      raw.transform && typeof raw.transform === "object"
        ? (raw.transform as VideoExportClipInput["transform"])
        : undefined;
    const rawCrop =
      raw.crop && typeof raw.crop === "object"
        ? (raw.crop as VideoExportClipInput["crop"])
        : undefined;
    const rawColor =
      raw.color && typeof raw.color === "object"
        ? (raw.color as VideoExportClipInput["color"])
        : undefined;
    return {
      id: c.id,
      trackId: c.kind === "audio" ? `a-${idx}` : `v-${idx}`,
      kind: c.kind,
      path: c.path,
      start: c.start,
      sourceIn: c.sourceIn,
      duration: c.duration,
      ...(typeof c.playbackRate === "number" ? { playbackRate: c.playbackRate } : {}),
      ...(typeof c.volume === "number" ? { volume: c.volume } : {}),
      ...(typeof c.muted === "boolean" ? { muted: c.muted } : {}),
      ...(typeof c.fadeIn === "number" ? { fadeIn: c.fadeIn } : {}),
      ...(typeof c.fadeOut === "number" ? { fadeOut: c.fadeOut } : {}),
      ...(typeof c.loop === "boolean" ? { loop: c.loop } : {}),
      transform: {
        ...rawTransform,
        fit: rawTransform?.fit ?? c.fit ?? "contain",
      },
      ...(rawCrop ? { crop: rawCrop } : {}),
      ...(rawColor ? { color: rawColor } : {}),
      ...(typeof raw.filterPreset === "string" ? { filterPreset: raw.filterPreset } : {}),
      ...(typeof raw.transitionIn === "string" ? { transitionIn: raw.transitionIn } : {}),
      ...(typeof raw.transitionInDuration === "number"
        ? { transitionInDuration: raw.transitionInDuration }
        : {}),
      ...(typeof raw.transitionOut === "string" ? { transitionOut: raw.transitionOut } : {}),
      ...(typeof raw.transitionOutDuration === "number"
        ? { transitionOutDuration: raw.transitionOutDuration }
        : {}),
    };
  });

  return {
    outputPath,
    options: {
      format,
      quality: "high",
      fps: 30,
      width,
      height,
      includeAudio: true,
    },
    project: {
      settings: { width, height, fps: 30, backgroundColor: "#000000" },
      tracks,
      clips: exportClips,
    },
  };
}

function findClipCardNode(
  state: LoomCanvasRecord,
  cardId: string,
): Record<string, unknown> | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const node of basicNodes) {
    if (node && typeof node === "object" && (node as { id?: unknown }).id === cardId) {
      return node as Record<string, unknown>;
    }
  }
  return undefined;
}

function slugifyTitle(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || `clip-${randomUUID().slice(0, 6)}`
  );
}

async function loomEditClip(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }

  const action = optString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required." });
  }

  const locale = await resolveRunLocale(ctx);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const projectId = await resolveTargetProjectId(
      canvasStore,
      scoped.key,
      optString(call.args.project_id),
    );
    if (action === "create") {
      const title =
        optString(call.args.title) || pickLoomText(locale, "视频剪辑工程", "Video Timeline");
      const filePath =
        optString(call.args.file_path) || `outputs/clips/${slugifyTitle(title)}.clip.json`;
      let doc: ClipTimelineDoc = {
        version: 1,
        clips: [],
        playhead: 0,
        ...(typeof call.args.width === "number" ? { width: Math.round(call.args.width) } : {}),
        ...(typeof call.args.height === "number" ? { height: Math.round(call.args.height) } : {}),
        ...(optString(call.args.export_format)
          ? { exportFormat: optString(call.args.export_format) as "mp4" | "webm" | "mov" }
          : { exportFormat: "mp4" }),
      };
      if (Array.isArray(call.args.clips)) {
        for (const rawItem of call.args.clips) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const item = rawItem as Record<string, unknown>;
          const fields = readClipAddOrUpdateFields(item);
          const res = editClipTimeline(doc, {
            action: "add_clip",
            ...fields,
            kind: fields.kind ?? "video",
          });
          doc = res.timeline;
        }
      }

      const jsonText = `${JSON.stringify(doc, null, 2)}\n`;
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: filePath,
        text: jsonText,
      });
      const created = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId: optString(call.args.card_id),
        title,
        kind: "clip",
        content: jsonText,
        filePath,
        status: "done",
        phase: "creating",
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: created.projectId,
        revision: created.revision,
        nodeIds: [created.nodeId],
        phase: "creating",
        kind: "clip",
        title,
        ...(created.delta ? { delta: created.delta } : {}),
      });
      const totalDurationSec = Number(
        doc.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0).toFixed(2),
      );
      return call.finish({
        ok: true,
        action,
        projectId: created.projectId,
        cardId: created.nodeId,
        filePath,
        clipCount: doc.clips.length,
        totalDurationSec,
        timeline: doc,
      });
    }

    if (action === "render_code_video") {
      const inlineHtml = typeof call.args.html === "string" ? call.args.html : undefined;
      const htmlRelPath = optString(call.args.html_path) ?? optString(call.args.htmlPath);
      if (!inlineHtml?.trim() && !htmlRelPath) {
        return call.finish({
          error: "Either `html` or `html_path` is required for action='render_code_video'.",
        });
      }
      const durationSec = optNumber(call.args.duration) ?? 5;
      const fps = optNumber(call.args.fps) ?? 30;
      const width = optNumber(call.args.width) ?? 1920;
      const height = optNumber(call.args.height) ?? 1080;
      const transparent = Boolean(call.args.transparent);
      const format: "mp4" | "webm" =
        transparent || call.args.export_format === "webm" ? "webm" : "mp4";
      const quality =
        call.args.quality === "low" ||
        call.args.quality === "medium" ||
        call.args.quality === "high" ||
        call.args.quality === "ultra"
          ? call.args.quality
          : "high";
      const title =
        optString(call.args.title) || pickLoomText(locale, "代码动效视频", "Code Motion Video");
      const stem = slugifyTitle(title);
      const outPath = optString(call.args.output_path) || `outputs/videos/${stem}.${format}`;
      const outputAbsPath = await canvasStore.resolveSafeFilePath(scoped.key, outPath);
      const workspaceRoot = dirname(
        await canvasStore.resolveSafeFilePath(scoped.key, ".loom-root-probe"),
      );

      let sourceHtmlPath = htmlRelPath;
      if (inlineHtml?.trim() && !sourceHtmlPath) {
        sourceHtmlPath = `outputs/videos/${stem}.motion.html`;
        await canvasStore.writeFile({
          agentId: scoped.key,
          path: sourceHtmlPath,
          text: inlineHtml,
        });
      }

      const audioRelPath = optString(call.args.audio_path) ?? optString(call.args.audioPath);
      const audioAbsPath = audioRelPath
        ? await canvasStore.resolveSafeFilePath(scoped.key, audioRelPath)
        : undefined;

      const rendered = await renderCodeAnimationToVideo({
        ...(inlineHtml?.trim() ? { html: inlineHtml } : { htmlPath: htmlRelPath }),
        workspaceRoot,
        outputPath: outputAbsPath,
        durationSec,
        fps,
        width,
        height,
        format,
        transparent,
        quality,
        ...(audioAbsPath ? { audioPath: audioAbsPath } : {}),
        audioOffsetSec: optNumber(call.args.audio_offset),
        audioVolume: optNumber(call.args.audio_volume),
        audioFadeInSec: optNumber(call.args.fade_in),
        audioFadeOutSec: optNumber(call.args.fade_out),
      });

      const placeOnCanvas = call.args.place_on_canvas !== false;
      let canvasCard: { nodeId: string; projectId: string } | undefined;
      if (placeOnCanvas) {
        const placed = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title,
          kind: "video",
          filePath: outPath,
          status: "done",
          phase: "creating",
        });
        await notifyLoomCanvasUpdated(ctx, {
          projectId: placed.projectId,
          revision: placed.revision,
          nodeIds: [placed.nodeId],
          phase: "creating",
          kind: "video",
          title,
          ...(placed.delta ? { delta: placed.delta } : {}),
        });
        canvasCard = { nodeId: placed.nodeId, projectId: placed.projectId };
      }

      // If a timeline card_id was also specified, append the rendered code clip onto that timeline.
      let timelineUpdated:
        | { cardId: string; clipCount: number; totalDurationSec: number }
        | undefined;
      const targetCardId = optString(call.args.card_id);
      if (targetCardId) {
        const snap = await canvasStore.getCanvasState(scoped.key, projectId);
        const node = findClipCardNode((snap.state ?? {}) as LoomCanvasRecord, targetCardId);
        if (node) {
          const tlFilePath =
            (typeof node.projectFilePath === "string" &&
            /\.json$/i.test(node.projectFilePath.trim())
              ? node.projectFilePath.trim()
              : undefined) || `outputs/clips/${targetCardId}.clip.json`;
          let existingTimeline: ClipTimelineDoc = { version: 1, clips: [], playhead: 0 };
          try {
            const readRes = await canvasStore.readTextFile(scoped.key, tlFilePath);
            const parsed = JSON.parse(readRes.content) as ClipTimelineDoc;
            if (parsed && Array.isArray(parsed.clips)) existingTimeline = parsed;
          } catch {
            if (node.clipTimeline && typeof node.clipTimeline === "object") {
              const fromNode = node.clipTimeline as ClipTimelineDoc;
              if (Array.isArray(fromNode.clips)) existingTimeline = fromNode;
            }
          }
          const edited = editClipTimeline(existingTimeline, {
            action: "add_clip",
            kind: "video",
            name: title,
            path: outPath,
            mimeType: format === "webm" ? "video/webm" : "video/mp4",
            duration: rendered.durationSec,
            start: optNumber(call.args.start),
            track: optNumber(call.args.track),
          });
          await canvasStore.writeFile({
            agentId: scoped.key,
            path: tlFilePath,
            text: `${JSON.stringify(edited.timeline, null, 2)}\n`,
          });
          const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, projectId, {
            type: "update-clip",
            id: targetCardId,
            file: tlFilePath,
            clipTimeline: edited.timeline as unknown as LoomJsonValue,
          });
          await notifyLoomCanvasUpdated(ctx, {
            projectId: applied.projectId,
            revision: applied.revision,
            nodeIds: [targetCardId],
            phase: "updated",
          });
          timelineUpdated = {
            cardId: targetCardId,
            clipCount: edited.clipCount,
            totalDurationSec: edited.totalDurationSec,
          };
        }
      }

      return call.finish({
        ok: true,
        action,
        projectId,
        outputPath: outPath,
        ...(sourceHtmlPath ? { sourceHtmlPath } : {}),
        format: rendered.format,
        width: rendered.width,
        height: rendered.height,
        fps: rendered.fps,
        durationSec: rendered.durationSec,
        totalFrames: rendered.totalFrames,
        bytes: rendered.bytes,
        driveMode: rendered.driveMode,
        transparent: rendered.transparent,
        renderMs: rendered.renderMs,
        downloadUrl: `/api/loom/files/agent/${encodeURIComponent(scoped.agentId)}/${outPath
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/")}`,
        ...(canvasCard ? { canvasCard } : {}),
        ...(timelineUpdated ? { timelineUpdated } : {}),
      });
    }

    const cardId = optString(call.args.card_id);
    if (!cardId) {
      return call.finish({ error: `card_id is required for action='${action}'.` });
    }
    const snap = await canvasStore.getCanvasState(scoped.key, projectId);
    const node = findClipCardNode((snap.state ?? {}) as LoomCanvasRecord, cardId);
    if (!node) {
      return call.finish({ error: `Clip card '${cardId}' not found on project '${projectId}'.` });
    }

    const legacyJsonPath =
      typeof node.projectFilePath === "string" && /\.json$/i.test(node.projectFilePath.trim())
        ? node.projectFilePath.trim()
        : undefined;
    const filePath =
      optString(call.args.file_path) ||
      (typeof node.timelineFilePath === "string" && node.timelineFilePath.trim()
        ? node.timelineFilePath.trim()
        : legacyJsonPath || `outputs/clips/${cardId}.clip.json`);

    let currentTimeline: unknown = node.clipTimeline;
    if (!currentTimeline && filePath) {
      try {
        const read = await canvasStore.readTextFile(scoped.key, filePath);
        currentTimeline = JSON.parse(read.content) as unknown;
      } catch {
        currentTimeline = { version: 1, clips: [], playhead: 0 };
      }
    }

    if (action === "export_video") {
      const normalized = editClipTimeline(currentTimeline, { action: "set_settings" }).timeline;
      const ext = normalized.exportFormat === "webm" ? "webm" : "mp4";
      const outPath =
        optString(call.args.output_path) ||
        `outputs/videos/${slugifyTitle(String(node.title || basename(filePath, ".clip.json")))}-export.${ext}`;
      const exportSpec = buildVideoExportSpecFromClipTimeline(normalized, outPath);
      const exportManager = getSharedVideoExportManager(canvasStore);
      let finished: VideoExportJobSnapshot | null = null;
      try {
        const started = await exportManager.startJob(scoped.key, exportSpec);
        finished = await exportManager.waitForJob(scoped.key, started.jobId, {
          signal: ctx.context?.signal,
          timeoutMs: 120_000,
        });
      } catch (err) {
        if (err instanceof FfmpegUnavailableError) {
          return call.finish({
            error: pickLoomText(
              locale,
              "未检测到 ffmpeg，无法在后台渲染导出剪辑成片；请在「剪辑详情编辑器」中直接导出，或安装 ffmpeg 后重试。",
              "ffmpeg was not found, so the video timeline cannot be rendered in the background. Export directly in the Clip Editor or install ffmpeg and retry.",
            ),
          });
        }
        throw err;
      }
      if (finished?.status !== "complete") {
        return call.finish({
          error:
            finished?.error ||
            pickLoomText(locale, "视频时间轴导出失败", "Video timeline export failed"),
        });
      }

      const appliedExport = await applyCanvasOpOnProject(canvasStore, scoped.key, projectId, {
        type: "update-clip",
        id: cardId,
        timelineFilePath: filePath,
        exportedFile: outPath,
        clipExportKey: computeClipExportKey(normalized),
      });

      let canvasCard: { nodeId: string; projectId: string } | undefined;
      if (call.args.place_on_canvas !== false) {
        const exportTitle =
          optString(call.args.title) ||
          pickLoomText(
            locale,
            `${String(node.title || "剪辑成片")}（导出）`,
            `${String(node.title || "Clip Export")} (Export)`,
          );
        const placed = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          title: exportTitle,
          kind: "video",
          filePath: outPath,
          status: "done",
          phase: "creating",
        });
        await notifyLoomCanvasUpdated(ctx, {
          projectId: placed.projectId,
          revision: placed.revision,
          nodeIds: [cardId, placed.nodeId],
          phase: "creating",
          kind: "video",
          title: exportTitle,
          ...(placed.delta ? { delta: placed.delta } : {}),
        });
        canvasCard = { nodeId: placed.nodeId, projectId: placed.projectId };
      } else {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: appliedExport.projectId,
          revision: appliedExport.revision,
          nodeIds: [cardId],
          phase: "updated",
        });
      }

      return call.finish({
        ok: true,
        action,
        projectId,
        cardId,
        outputPath: outPath,
        bytes: finished.size ?? 0,
        durationSec: Number((finished.duration ?? 0).toFixed(2)),
        downloadUrl: `/api/loom/files/agent/${encodeURIComponent(scoped.agentId)}/${outPath
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/")}`,
        ...(canvasCard ? { canvasCard } : {}),
      });
    }

    if (
      action !== "add_clip" &&
      action !== "update_clip" &&
      action !== "remove_clip" &&
      action !== "reorder_clips" &&
      action !== "add_marker" &&
      action !== "remove_marker" &&
      action !== "set_settings"
    ) {
      return call.finish({ error: `Unsupported loom_clip action: '${action}'.` });
    }

    const clipFields = readClipAddOrUpdateFields(call.args);
    const editInput: EditClipTimelineInput = {
      action,
      clipId: optString(call.args.clip_id) ?? optString(call.args.clipId),
      ...clipFields,
      clipIds: Array.isArray(call.args.clip_ids)
        ? call.args.clip_ids.filter((v): v is string => typeof v === "string")
        : undefined,
      markerId: optString(call.args.marker_id),
      time: optNumber(call.args.time),
      label: optString(call.args.label),
      width: optNumber(call.args.width),
      height: optNumber(call.args.height),
      exportFormat:
        call.args.export_format === "mp4" ||
        call.args.export_format === "webm" ||
        call.args.export_format === "mov"
          ? call.args.export_format
          : undefined,
      playhead: optNumber(call.args.playhead),
    };

    const edited = editClipTimeline(currentTimeline, editInput);
    const jsonText = `${JSON.stringify(edited.timeline, null, 2)}\n`;
    await canvasStore.writeFile({
      agentId: scoped.key,
      path: filePath,
      text: jsonText,
    });
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, projectId, {
      type: "update-clip",
      id: cardId,
      ...(optString(call.args.title) ? { title: optString(call.args.title)! } : {}),
      file: filePath,
      clipTimeline: edited.timeline as unknown as LoomJsonValue,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: [cardId],
      phase: "updated",
    });

    return call.finish({
      ok: true,
      action,
      projectId: applied.projectId,
      cardId,
      filePath,
      clipCount: edited.clipCount,
      totalDurationSec: edited.totalDurationSec,
      timeline: edited.timeline,
      revision: applied.revision,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomClipToolHandlers: ToolHandlers = {
  loom_clip: loomEditClip,
};
