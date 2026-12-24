import type {
  CanonicalCanvasCardKind,
  CanvasTableData,
  CanvasVisualBriefData,
} from "@designpod/canvas-contracts";
import { normalizeCanvasCardKind } from "@designpod/canvas-contracts";
import { t as coreT } from "@lingui/core/macro";
import { encodeLoomAgentFileUrl } from "../../../lib/loom/loom-api-client";

export type ResolvedCanvasCardKind = CanonicalCanvasCardKind;

export type ResolvedCanvasCardStatus = "generating" | "ready" | "failed";

export interface ResolvedStoryboardShot {
  readonly id: string;
  readonly index: number;
  readonly title?: string | undefined;
  readonly shotType?: string | undefined;
  readonly duration?: string | undefined;
  readonly description?: string | undefined;
  readonly dialogue?: string | undefined;
  readonly imageUrl?: string | undefined;
}

export interface ResolvedClipItem {
  readonly id: string;
  readonly title: string;
  readonly durationSec?: number | undefined;
  readonly mediaUrl?: string | undefined;
}

export interface ResolvedChartPayload {
  readonly name?: string | undefined;
  readonly svgMarkup?: string | undefined;
  readonly spec?: Record<string, unknown> | undefined;
  readonly data?: readonly unknown[] | undefined;
}

export interface ResolvedCanvasCardPreview {
  readonly cardId: string;
  readonly kind: ResolvedCanvasCardKind;
  readonly status: ResolvedCanvasCardStatus;
  readonly title: string;
  readonly mediaUrl?: string | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly cacheVersion?: string | undefined;
  readonly aspectRatio?: string | undefined;
  readonly statusText?: string | undefined;
  readonly error?: string | undefined;
  readonly snippet?: string | undefined;
  readonly rawText?: string | undefined;
  readonly sourceMime?: string | undefined;
  readonly projectFilePath?: string | undefined;
  readonly tableData?: CanvasTableData | undefined;
  readonly chartData?: ResolvedChartPayload | undefined;
  readonly storyboardShots?: readonly ResolvedStoryboardShot[] | undefined;
  readonly clipItems?: readonly ResolvedClipItem[] | undefined;
  readonly browserUrl?: string | undefined;
  readonly designSystemId?: string | undefined;
  readonly briefData?: CanvasVisualBriefData | undefined;
}

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RawRecord) : null;
}

function asArray(value: unknown): RawRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is RawRecord => item !== null);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function compactSnippet(text: string | undefined, maxChars = 64): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(^|\n)\s*#{1,6}\s+/g, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

function extractFirstEmbeddedImage(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const mdMatch = text.match(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/);
  if (mdMatch?.[1]) return mdMatch[1].trim();
  const htmlMatch = text.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  if (htmlMatch?.[1]) return htmlMatch[1].trim();
  return undefined;
}

function resolveMediaUrl(agentId: string, candidate: unknown): string | undefined {
  const raw = nonEmptyString(candidate);
  if (!raw || !agentId) return undefined;
  return encodeLoomAgentFileUrl(agentId, raw);
}

function parseTableData(raw: unknown): CanvasTableData | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const columns = Array.isArray(rec.columns)
    ? rec.columns.map((col) => (typeof col === "string" ? col : String(col ?? "")))
    : [];
  const rows = Array.isArray(rec.rows)
    ? rec.rows
        .filter(Array.isArray)
        .map((row) =>
          (row as unknown[]).map((cell) => (typeof cell === "string" ? cell : String(cell ?? ""))),
        )
    : [];
  const sheetsRaw = Array.isArray(rec.sheets) ? rec.sheets : undefined;
  const sheets = sheetsRaw
    ?.map((sheet, index) => {
      const sheetRec = asRecord(sheet);
      if (!sheetRec) return null;
      const sheetCols = Array.isArray(sheetRec.columns)
        ? sheetRec.columns.map((col) => (typeof col === "string" ? col : String(col ?? "")))
        : [];
      const sheetRows = Array.isArray(sheetRec.rows)
        ? sheetRec.rows
            .filter(Array.isArray)
            .map((row) =>
              (row as unknown[]).map((cell) =>
                typeof cell === "string" ? cell : String(cell ?? ""),
              ),
            )
        : [];
      return {
        name: nonEmptyString(sheetRec.name) ?? `Sheet ${index + 1}`,
        columns: sheetCols,
        rows: sheetRows,
        totalRows: finiteNumber(sheetRec.totalRows),
        truncated: typeof sheetRec.truncated === "boolean" ? sheetRec.truncated : undefined,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  if (columns.length === 0 && rows.length === 0 && (!sheets || sheets.length === 0)) {
    return undefined;
  }
  return {
    columns,
    rows,
    totalRows: finiteNumber(rec.totalRows),
    truncated: typeof rec.truncated === "boolean" ? rec.truncated : undefined,
    sheets,
    activeSheetIndex: finiteNumber(rec.activeSheetIndex),
  };
}

function parseChartData(raw: unknown): ResolvedChartPayload | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const svgMarkup = nonEmptyString(rec.svgMarkup) ?? nonEmptyString(rec.svg);
  const spec = asRecord(rec.spec) ?? undefined;
  const data = Array.isArray(rec.data) ? rec.data : undefined;
  if (!svgMarkup && !spec) return undefined;
  return {
    name: nonEmptyString(rec.name),
    svgMarkup,
    spec,
    data,
  };
}

function parseStoryboardShots(
  rawShots: readonly unknown[],
  images: readonly RawRecord[],
  agentId: string,
): ResolvedStoryboardShot[] {
  const shots: ResolvedStoryboardShot[] = [];
  for (let i = 0; i < rawShots.length; i += 1) {
    const shot = asRecord(rawShots[i]);
    if (!shot) continue;
    let rawImagePath =
      nonEmptyString(shot.selectedImagePath) ??
      nonEmptyString(shot.imagePath) ??
      nonEmptyString(shot.imageUrl) ??
      nonEmptyString(shot.previewUrl) ??
      nonEmptyString(shot.resultPath) ??
      nonEmptyString(shot.path);
    if (!rawImagePath) {
      const candidateIds = [
        ...(nonEmptyString(shot.imageNodeId) ? [nonEmptyString(shot.imageNodeId)!] : []),
        ...(Array.isArray(shot.imageNodeHistoryIds)
          ? [...shot.imageNodeHistoryIds]
              .reverse()
              .map((id) => nonEmptyString(id))
              .filter((id): id is string => Boolean(id))
          : []),
      ];
      for (const candidateId of candidateIds) {
        const linked = images.find(
          (img) =>
            img.status !== "generating" &&
            img.status !== "failed" &&
            (nonEmptyString(img.sourceInstanceId) === candidateId ||
              nonEmptyString(img.id) === candidateId),
        );
        const linkedPath =
          nonEmptyString(linked?.dataUrl) ??
          nonEmptyString(linked?.url) ??
          nonEmptyString(linked?.path);
        if (linkedPath) {
          rawImagePath = linkedPath;
          break;
        }
      }
    }
    const rawDuration = finiteNumber(shot.durationSec) ?? finiteNumber(shot.duration);
    const duration =
      rawDuration !== undefined
        ? `${rawDuration}s`
        : (nonEmptyString(shot.duration) ?? nonEmptyString(shot.timeRange));
    shots.push({
      id: nonEmptyString(shot.id) ?? `shot-${i + 1}`,
      index: i + 1,
      title: nonEmptyString(shot.title) ?? nonEmptyString(shot.name),
      shotType:
        nonEmptyString(shot.shotType) ??
        nonEmptyString(shot.camera) ??
        nonEmptyString(shot.framing),
      duration,
      description:
        nonEmptyString(shot.visualPrompt) ??
        nonEmptyString(shot.visual) ??
        nonEmptyString(shot.description) ??
        nonEmptyString(shot.action) ??
        nonEmptyString(shot.prompt),
      dialogue:
        nonEmptyString(shot.dialogue) ??
        nonEmptyString(shot.voiceover) ??
        nonEmptyString(shot.narration) ??
        nonEmptyString(shot.audio),
      imageUrl: resolveMediaUrl(agentId, rawImagePath),
    });
  }
  return shots;
}

function parseClipItems(rawTimeline: unknown, agentId: string): ResolvedClipItem[] | undefined {
  const timeline = asRecord(rawTimeline);
  if (!timeline || !Array.isArray(timeline.clips)) return undefined;
  const items: ResolvedClipItem[] = [];
  for (let i = 0; i < timeline.clips.length; i += 1) {
    const clip = asRecord(timeline.clips[i]);
    if (!clip) continue;
    const durationSec = finiteNumber(clip.durationSec) ?? finiteNumber(clip.duration);
    items.push({
      id: nonEmptyString(clip.id) ?? `clip-${i + 1}`,
      title: nonEmptyString(clip.title) ?? nonEmptyString(clip.name) ?? `Clip ${i + 1}`,
      durationSec,
      mediaUrl: resolveMediaUrl(agentId, clip.path ?? clip.filePath ?? clip.url),
    });
  }
  return items.length > 0 ? items : undefined;
}

function parseBriefData(raw: unknown): CanvasVisualBriefData | undefined {
  const rec = asRecord(raw);
  if (!rec || !Array.isArray(rec.blocks)) return undefined;
  return rec as unknown as CanvasVisualBriefData;
}

/**
 * Turn verbose CLI / provider failure strings into calm, concise user-facing explanations.
 */
export function humanizeCanvasCardError(rawError?: string): string {
  const raw = rawError?.trim();
  if (!raw) return coreT`Generation didn't finish. Retry on canvas.`;
  if (/超时|timeout|timed out|退出码\s*null|sigterm|killed/i.test(raw)) {
    return coreT`Generation timed out. Retry on canvas.`;
  }
  if (/429|rate\s*limit|限流|quota|额度/i.test(raw)) {
    return coreT`Rate limit or quota exceeded. Try again later.`;
  }
  if (/401|403|unauthorized|unauth|登录|凭证|api\s*key/i.test(raw)) {
    return coreT`Provider not signed in or invalid credentials`;
  }
  const stripped = raw
    .replace(/^.*?(?:退出码\s*\S+\s*[:：]\s*|error\s*[:：]\s*)/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return coreT`Generation didn't finish. Retry on canvas.`;
  return stripped.length > 40 ? `${stripped.slice(0, 39)}…` : stripped;
}

/**
 * Resolve a canvas card snapshot entry into a displayable inline preview descriptor.
 */
export function resolveCanvasCardPreview(
  state: Record<string, unknown> | null | undefined,
  cardId: string,
  agentId: string,
): ResolvedCanvasCardPreview | null {
  const root = asRecord(state);
  if (!root || !cardId) return null;

  const images = asArray(root.workbenchImages);
  const matchedImage = images.find((item) => nonEmptyString(item.id) === cardId);
  if (matchedImage) {
    const rawStatus = nonEmptyString(matchedImage.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" ? "generating" : rawStatus === "failed" ? "failed" : "ready";
    const mediaUrl =
      nonEmptyString(matchedImage.dataUrl) ??
      nonEmptyString(matchedImage.url) ??
      resolveMediaUrl(agentId, matchedImage.path);
    return {
      cardId,
      kind: "image",
      status,
      title: nonEmptyString(matchedImage.title) ?? nonEmptyString(matchedImage.name) ?? "",
      mediaUrl,
      aspectRatio: nonEmptyString(matchedImage.ratio) ?? nonEmptyString(matchedImage.aspectRatio),
      statusText: nonEmptyString(matchedImage.statusText),
      error: nonEmptyString(matchedImage.error),
      snippet: compactSnippet(nonEmptyString(matchedImage.prompt), 48),
      projectFilePath: nonEmptyString(matchedImage.path),
    };
  }

  const basicNodes = asArray(root.workbenchBasicNodes);
  const matchedBasic = basicNodes.find((item) => nonEmptyString(item.id) === cardId);
  if (matchedBasic) {
    const kind = normalizeCanvasCardKind(
      nonEmptyString(matchedBasic.kind),
      nonEmptyString(matchedBasic.artifactFormat) ?? nonEmptyString(matchedBasic.format),
    );
    const videoTask = asRecord(matchedBasic.videoTask);
    const videoTaskStatus = nonEmptyString(videoTask?.status);
    const gen = asRecord(matchedBasic.generation);
    const genStatus = nonEmptyString(gen?.status);
    const rawStatus = nonEmptyString(matchedBasic.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" ||
      videoTaskStatus === "running" ||
      genStatus === "running" ||
      genStatus === "generating"
        ? "generating"
        : rawStatus === "failed" || videoTaskStatus === "failed" || genStatus === "failed"
          ? "failed"
          : "ready";

    const videoResults = asArray(matchedBasic.videoResults);
    const rawMediaCandidate =
      kind === "video"
        ? (videoResults[0]?.path ?? matchedBasic.projectFilePath ?? matchedBasic.filePath)
        : (matchedBasic.dataUrl ??
          matchedBasic.url ??
          matchedBasic.projectFilePath ??
          matchedBasic.filePath ??
          gen?.previewPath ??
          matchedBasic.path);

    const taskProgress = Array.isArray(videoTask?.progress)
      ? nonEmptyString(videoTask.progress[0])
      : undefined;
    const rawVersion = matchedBasic.updatedAt ?? gen?.updatedAt;
    const cacheVersion =
      typeof rawVersion === "number" || typeof rawVersion === "string"
        ? String(rawVersion)
        : undefined;

    const storyboardRec = asRecord(matchedBasic.storyboard);
    const rawStoryboardShots = Array.isArray(storyboardRec?.shots)
      ? storyboardRec.shots
      : Array.isArray(matchedBasic.storyboardShots)
        ? matchedBasic.storyboardShots
        : null;
    const storyboardShots =
      kind === "storyboard" && rawStoryboardShots
        ? parseStoryboardShots(rawStoryboardShots, images, agentId)
        : undefined;
    const tableData = parseTableData(matchedBasic.tableData);
    const chartData = parseChartData(matchedBasic.chartData);
    const clipItems =
      kind === "clip" ? parseClipItems(matchedBasic.clipTimeline, agentId) : undefined;
    const briefData = kind === "brief" ? parseBriefData(matchedBasic.briefData) : undefined;
    const rawTextBody = nonEmptyString(matchedBasic.text) ?? nonEmptyString(matchedBasic.content);
    const sourceMime = nonEmptyString(matchedBasic.sourceMime);
    const projectFilePath =
      nonEmptyString(matchedBasic.projectFilePath) ?? nonEmptyString(matchedBasic.filePath);
    const browserUrl = nonEmptyString(matchedBasic.browserUrl);
    const designSystemId = nonEmptyString(matchedBasic.designSystemId);

    let snippet: string | undefined;
    if (kind === "storyboard" && storyboardShots) {
      const shotCount = storyboardShots.length;
      snippet = coreT`${shotCount} shots`;
    } else if (kind === "clip") {
      const clipCount = clipItems?.length ?? 0;
      snippet = clipCount > 0 ? coreT`${clipCount} clips` : coreT`Timeline`;
    } else if (kind === "table") {
      const cols = tableData?.columns.length ?? 0;
      const rows = tableData?.totalRows ?? tableData?.rows.length ?? 0;
      snippet = cols > 0 ? coreT`${rows} rows · ${cols} cols` : coreT`Data table`;
    } else if (kind === "chart") {
      snippet = chartData?.name ?? coreT`Chart`;
    } else if (kind === "audio") {
      snippet = coreT`Audio`;
    } else if (kind === "browser" && browserUrl) {
      try {
        snippet = new URL(browserUrl).hostname.replace(/^www\./, "");
      } catch {
        snippet = browserUrl;
      }
    } else if (
      kind === "text" &&
      (sourceMime?.toLowerCase() === "application/pdf" || /\.pdf$/i.test(projectFilePath ?? ""))
    ) {
      snippet = coreT`PDF document`;
    } else if (
      kind === "text" ||
      kind === "webpage" ||
      kind === "presentation" ||
      kind === "brief"
    ) {
      snippet = compactSnippet(rawTextBody, 48);
    }

    const extractedTextImage = kind === "text" ? extractFirstEmbeddedImage(rawTextBody) : undefined;
    const storyboardFirstShotImage = storyboardShots?.find((shot) => shot.imageUrl)?.imageUrl;
    const thumbnailCandidate = matchedBasic.previewPngPath ?? extractedTextImage;
    const resolvedThumb = resolveMediaUrl(agentId, thumbnailCandidate) ?? storyboardFirstShotImage;

    return {
      cardId,
      kind,
      status,
      title: nonEmptyString(matchedBasic.title) ?? nonEmptyString(matchedBasic.name) ?? "",
      mediaUrl: resolveMediaUrl(agentId, rawMediaCandidate),
      thumbnailUrl: resolvedThumb,
      cacheVersion,
      aspectRatio:
        nonEmptyString(matchedBasic.videoAspect) ??
        nonEmptyString(storyboardRec?.aspectRatio) ??
        nonEmptyString(matchedBasic.aspectRatio),
      statusText:
        nonEmptyString(matchedBasic.statusText) ?? taskProgress ?? nonEmptyString(gen?.detail),
      error:
        nonEmptyString(matchedBasic.error) ??
        nonEmptyString(videoTask?.error) ??
        nonEmptyString(gen?.error),
      snippet,
      rawText: rawTextBody,
      sourceMime,
      projectFilePath,
      tableData,
      chartData,
      storyboardShots,
      clipItems,
      browserUrl,
      designSystemId,
      briefData,
    };
  }

  const instances = asArray(root.workbenchInstances);
  const matchedInstance = instances.find((item) => nonEmptyString(item.id) === cardId);
  if (matchedInstance) {
    const rawStatus = nonEmptyString(matchedInstance.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" ? "generating" : rawStatus === "failed" ? "failed" : "ready";
    return {
      cardId,
      kind: normalizeCanvasCardKind(
        nonEmptyString(matchedInstance.kind),
        nonEmptyString(matchedInstance.format),
      ),
      status,
      title: nonEmptyString(matchedInstance.title) ?? nonEmptyString(matchedInstance.label) ?? "",
      mediaUrl: resolveMediaUrl(
        agentId,
        matchedInstance.filePath ?? matchedInstance.projectFilePath ?? matchedInstance.path,
      ),
      statusText: nonEmptyString(matchedInstance.statusText),
      error: nonEmptyString(matchedInstance.error),
      projectFilePath:
        nonEmptyString(matchedInstance.filePath) ??
        nonEmptyString(matchedInstance.projectFilePath) ??
        nonEmptyString(matchedInstance.path),
    };
  }

  return null;
}

export function isPdfPreview(preview: ResolvedCanvasCardPreview): boolean {
  return (
    preview.sourceMime?.toLowerCase() === "application/pdf" ||
    /\.pdf(?:\?|$)/i.test(preview.projectFilePath ?? preview.mediaUrl ?? "")
  );
}

export function buildTableCsv(
  columns: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const escapeCell = (cell: string) => {
    if (/[",\r\n]/.test(cell)) return `"${cell.replace(/"/g, '""')}"`;
    return cell;
  };
  return [
    columns.map(escapeCell).join(","),
    ...rows.map((row) => columns.map((_, idx) => escapeCell(row[idx] ?? "")).join(",")),
  ].join("\n");
}

export function buildStoryboardMarkdown(
  title: string,
  shots: readonly ResolvedStoryboardShot[],
): string {
  const lines: string[] = [`# ${title}`, ""];
  for (const shot of shots) {
    const meta = [shot.shotType, shot.duration].filter(Boolean).join(" · ");
    lines.push(
      `## Shot ${shot.index}${shot.title ? `: ${shot.title}` : ""}${meta ? ` (${meta})` : ""}`,
    );
    if (shot.description) lines.push(shot.description);
    if (shot.dialogue) lines.push(`> ${shot.dialogue}`);
    lines.push("");
  }
  return lines.join("\n").trim();
}

export function resolveCanvasCardDownloadFilename(
  title: string,
  preview: Pick<ResolvedCanvasCardPreview, "kind" | "mediaUrl" | "projectFilePath" | "sourceMime">,
): string {
  const safeBase = title.replace(/[\\/:*?"<>|]+/g, "").trim() || preview.kind;
  const candidateUrl = preview.projectFilePath ?? preview.mediaUrl ?? "";
  if (/^data:image\/svg\+xml/i.test(candidateUrl)) {
    return safeBase.toLowerCase().endsWith(".svg") ? safeBase : `${safeBase}.svg`;
  }
  const cleanPath = candidateUrl.split("?")[0] ?? "";
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(cleanPath);
  if (extMatch?.[1]) {
    const ext = extMatch[1].toLowerCase();
    return safeBase.toLowerCase().endsWith(`.${ext}`) ? safeBase : `${safeBase}.${ext}`;
  }
  const fallbackExt: Record<ResolvedCanvasCardKind, string> = {
    image: "png",
    video: "mp4",
    clip: "mp4",
    webpage: "html",
    presentation: "html",
    storyboard: "md",
    sketch: "svg",
    text: preview.sourceMime === "application/pdf" ? "pdf" : "md",
    brief: "md",
    table: "csv",
    chart: "svg",
    audio: "mp3",
    browser: "png",
    "design-system": "md",
    other: "txt",
  };
  const ext = fallbackExt[preview.kind] ?? "txt";
  return safeBase.toLowerCase().endsWith(`.${ext}`) ? safeBase : `${safeBase}.${ext}`;
}
