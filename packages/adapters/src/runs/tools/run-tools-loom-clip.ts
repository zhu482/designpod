import { pickLoomText } from "@designpod/studio-engine";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { promisify } from "node:util";
import type { LoomCanvasRecord, LoomJsonValue } from "@designpod/canvas-contracts/ipc";
import {
  type ClipTimelineDoc,
  type EditClipTimelineInput,
  editClipTimeline,
} from "@designpod/studio-engine/surgical-edits";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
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

const execFileAsync = promisify(execFile);

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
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

async function renderClipTimelineVideo(options: {
  ffmpegBin: string;
  timeline: ClipTimelineDoc;
  outputPath: string;
  resolvePath: (relPath: string) => Promise<string>;
  signal?: AbortSignal | undefined;
}): Promise<{ bytes: number; durationSec: number }> {
  const visualClips = options.timeline.clips
    .filter((c) => c.kind === "video" || c.kind === "image")
    .sort((a, b) => a.start - b.start);
  const audioClips = options.timeline.clips
    .filter((c) => c.kind === "audio" && !c.muted)
    .sort((a, b) => a.start - b.start);

  if (visualClips.length === 0) {
    throw new Error("Clip timeline must contain at least one video or image clip before export.");
  }

  const width =
    options.timeline.width && options.timeline.width > 0 ? options.timeline.width : 1280;
  const height =
    options.timeline.height && options.timeline.height > 0 ? options.timeline.height : 720;

  const args: string[] = ["-y"];
  const filterSteps: string[] = [];
  let inputIdx = 0;
  const concatVisualLabels: string[] = [];

  for (const clip of visualClips) {
    const absPath = await options.resolvePath(clip.path);
    if (!existsSync(absPath)) {
      throw new Error(`Missing media asset for clip '${clip.name}': ${clip.path}`);
    }
    if (clip.kind === "image") {
      args.push("-loop", "1", "-t", String(clip.duration), "-i", absPath);
    } else {
      args.push("-ss", String(clip.sourceIn), "-t", String(clip.duration), "-i", absPath);
    }
    const label = `v${inputIdx}`;
    filterSteps.push(
      `[${inputIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[${label}]`,
    );
    concatVisualLabels.push(`[${label}]`);
    inputIdx += 1;
  }

  filterSteps.push(`${concatVisualLabels.join("")}concat=n=${visualClips.length}:v=1:a=0[vout]`);

  const firstAudio = audioClips[0];
  let hasAudioOutput = false;
  if (firstAudio) {
    const absAudio = await options.resolvePath(firstAudio.path);
    if (existsSync(absAudio)) {
      args.push("-ss", String(firstAudio.sourceIn), "-i", absAudio);
      const totalVisualDur = visualClips.reduce((acc, c) => acc + c.duration, 0);
      const vol = typeof firstAudio.volume === "number" ? firstAudio.volume : 1;
      filterSteps.push(
        `[${inputIdx}:a]atrim=0:${totalVisualDur},asetpts=PTS-STARTPTS,volume=${vol}[aout]`,
      );
      hasAudioOutput = true;
    }
  }

  mkdirSync(dirname(options.outputPath), { recursive: true });
  args.push(
    "-filter_complex",
    filterSteps.join(";"),
    "-map",
    "[vout]",
    ...(hasAudioOutput ? ["-map", "[aout]", "-c:a", "aac", "-shortest"] : []),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-movflags",
    "+faststart",
    options.outputPath,
  );

  await execFileAsync(options.ffmpegBin, args, {
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const stat = statSync(options.outputPath);
  const durationSec = Number(visualClips.reduce((acc, c) => acc + c.duration, 0).toFixed(2));
  return { bytes: stat.size, durationSec };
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
          const res = editClipTimeline(doc, {
            action: "add_clip",
            kind:
              item.kind === "audio" || item.kind === "image"
                ? (item.kind as "audio" | "image")
                : "video",
            name: optString(item.name),
            path: optString(item.path),
            duration: typeof item.duration === "number" ? item.duration : undefined,
            start: typeof item.start === "number" ? item.start : undefined,
            sourceIn: typeof item.sourceIn === "number" ? item.sourceIn : undefined,
            track: typeof item.track === "number" ? item.track : undefined,
            volume: typeof item.volume === "number" ? item.volume : undefined,
            muted: typeof item.muted === "boolean" ? item.muted : undefined,
            fit: item.fit === "contain" || item.fit === "cover" ? item.fit : undefined,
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

    const cardId = optString(call.args.card_id);
    if (!cardId) {
      return call.finish({ error: `card_id is required for action='${action}'.` });
    }
    const snap = await canvasStore.getCanvasState(scoped.key, projectId);
    const node = findClipCardNode((snap.state ?? {}) as LoomCanvasRecord, cardId);
    if (!node) {
      return call.finish({ error: `Clip card '${cardId}' not found on project '${projectId}'.` });
    }

    const filePath =
      optString(call.args.file_path) ||
      (typeof node.projectFilePath === "string" && node.projectFilePath.trim()
        ? node.projectFilePath.trim()
        : `outputs/clips/${cardId}.clip.json`);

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
      const ffmpegBin = await resolveFfmpegBinary();
      if (!ffmpegBin) {
        return call.finish({
          error: pickLoomText(
            locale,
            "未检测到 ffmpeg，无法在后台渲染导出剪辑成片；请在「剪辑详情编辑器」中直接导出，或安装 ffmpeg 后重试。",
            "ffmpeg was not found, so the video timeline cannot be rendered in the background. Export directly in the Clip Editor or install ffmpeg and retry.",
          ),
        });
      }
      const ext = normalized.exportFormat ?? "mp4";
      const outPath =
        optString(call.args.output_path) ||
        `outputs/videos/${slugifyTitle(String(node.title || basename(filePath, ".clip.json")))}-export.${ext}`;
      const absOut = await canvasStore.resolveSafeFilePath(scoped.key, outPath);
      const rendered = await renderClipTimelineVideo({
        ffmpegBin,
        timeline: normalized,
        outputPath: absOut,
        resolvePath: (rel) => canvasStore.resolveSafeFilePath(scoped.key, rel),
        signal: ctx.context?.signal,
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
          nodeIds: [placed.nodeId],
          phase: "creating",
          kind: "video",
          title: exportTitle,
          ...(placed.delta ? { delta: placed.delta } : {}),
        });
        canvasCard = { nodeId: placed.nodeId, projectId: placed.projectId };
      }

      return call.finish({
        ok: true,
        action,
        projectId,
        cardId,
        outputPath: outPath,
        bytes: rendered.bytes,
        durationSec: rendered.durationSec,
        downloadUrl: `/api/loom/files/agent/${scoped.agentId}/${outPath}`,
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
      return call.finish({ error: `Unsupported loom_edit_clip action: '${action}'.` });
    }

    const editInput: EditClipTimelineInput = {
      action,
      clipId: optString(call.args.clip_id),
      kind:
        call.args.kind === "audio" || call.args.kind === "image" || call.args.kind === "video"
          ? call.args.kind
          : undefined,
      name: optString(call.args.name),
      path: optString(call.args.path),
      mimeType: optString(call.args.mime_type),
      start: typeof call.args.start === "number" ? call.args.start : undefined,
      sourceIn: typeof call.args.source_in === "number" ? call.args.source_in : undefined,
      duration: typeof call.args.duration === "number" ? call.args.duration : undefined,
      track: typeof call.args.track === "number" ? call.args.track : undefined,
      volume: typeof call.args.volume === "number" ? call.args.volume : undefined,
      muted: typeof call.args.muted === "boolean" ? call.args.muted : undefined,
      fit: call.args.fit === "contain" || call.args.fit === "cover" ? call.args.fit : undefined,
      fadeIn: typeof call.args.fade_in === "number" ? call.args.fade_in : undefined,
      fadeOut: typeof call.args.fade_out === "number" ? call.args.fade_out : undefined,
      playbackRate:
        typeof call.args.playback_rate === "number" ? call.args.playback_rate : undefined,
      loop: typeof call.args.loop === "boolean" ? call.args.loop : undefined,
      clipIds: Array.isArray(call.args.clip_ids)
        ? call.args.clip_ids.filter((v): v is string => typeof v === "string")
        : undefined,
      markerId: optString(call.args.marker_id),
      time: typeof call.args.time === "number" ? call.args.time : undefined,
      label: optString(call.args.label),
      width: typeof call.args.width === "number" ? call.args.width : undefined,
      height: typeof call.args.height === "number" ? call.args.height : undefined,
      exportFormat:
        call.args.export_format === "mp4" ||
        call.args.export_format === "webm" ||
        call.args.export_format === "mov"
          ? call.args.export_format
          : undefined,
      playhead: typeof call.args.playhead === "number" ? call.args.playhead : undefined,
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
  loom_edit_clip: loomEditClip,
};
