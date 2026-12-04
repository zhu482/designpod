export interface StreamableLoomCardPreview {
  readonly kind:
    | "webpage"
    | "presentation"
    | "document"
    | "note"
    | "image"
    | "video"
    | "storyboard"
    | "reasoning"
    | "table"
    | "audio"
    | "clip";
  readonly title: string;
  readonly cardId?: string;
  readonly projectId?: string;
  readonly filePath?: string;
  readonly aspectRatio?: string;
  readonly prompt?: string;
  readonly statusText: string;
}

const VALID_PREVIEW_KINDS = new Set([
  "note",
  "document",
  "webpage",
  "presentation",
  "image",
  "video",
  "storyboard",
  "reasoning",
  "table",
  "audio",
  "clip",
]);

/**
 * Infer Loom canvas card kind from a workspace relative path (and optional file content).
 */
export function inferArtifactKind(filePath: string, content?: string): string {
  const lower = filePath.toLowerCase();
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return "reasoning";
  if (/\.storyboard\.json$/i.test(lower)) return "storyboard";
  if (/\.(?:timeline|opencut)\.json$/i.test(lower)) return "clip";
  if (/\.(?:csv|tsv|xlsx|xlsm|xls)$/i.test(lower)) return "table";
  if (/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(lower)) return "audio";
  if (/\.(mp4|webm|mov|m4v)$/i.test(lower)) return "video";
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower)) return "image";
  if (/\.html?$/i.test(lower)) {
    if (
      (content && /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(content)) ||
      /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(lower) ||
      /canvas-ppt-/i.test(lower)
    ) {
      return "presentation";
    }
    return "webpage";
  }
  return "document";
}

/**
 * Default Chinese status copy displayed on a generating Loom canvas card.
 */
export function defaultGeneratingStatusText(kind: string): string {
  switch (kind) {
    case "webpage":
      return "正在设计网页…";
    case "presentation":
      return "正在制作演示文稿…";
    case "image":
      return "正在生成图片…";
    case "video":
      return "正在生成视频…";
    case "storyboard":
      return "正在规划分镜脚本…";
    case "reasoning":
      return "正在绘制思考白板…";
    case "table":
      return "正在整理数据表格…";
    case "audio":
      return "正在准备音频素材…";
    case "clip":
      return "正在整理剪辑工程…";
    case "note":
    case "document":
    default:
      return "正在撰写文档…";
  }
}

/**
 * Check whether a string property inside a partial JSON object buffer has reached its closing quote
 * followed by a comma or closing brace, ensuring the streamed value will not keep mutating.
 */
export function isJsonStringPropClosed(rawJson: string, key: string): boolean {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`"${escapedKey}"\\s*:\\s*"(?:\\\\.|[^"\\\\])*"\\s*[,}]`);
  return pattern.test(rawJson);
}

function hasJsonPropStarted(rawJson: string, key: string): boolean {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`"${escapedKey}"\\s*:`).test(rawJson);
}

function trimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function unwrapStreamToolCall(
  toolName: string,
  partialArgs: Record<string, unknown>,
  rawArgsJson: string,
): { name: string; args: Record<string, unknown>; rawJson: string } | null {
  if (toolName !== "use_tool") {
    return { name: toolName, args: partialArgs, rawJson: rawArgsJson };
  }
  const innerName = trimmedString(partialArgs.name);
  if (!innerName || !innerName.startsWith("loom_") || !isJsonStringPropClosed(rawArgsJson, "name")) {
    return null;
  }
  if (!isObjectRecord(partialArgs.arguments)) return null;
  const argMatch = rawArgsJson.match(/"arguments"\s*:\s*/);
  const innerRaw =
    argMatch && argMatch.index !== undefined
      ? rawArgsJson.slice(argMatch.index + argMatch[0].length)
      : rawArgsJson;
  return { name: innerName, args: partialArgs.arguments, rawJson: innerRaw };
}

/**
 * Inspect partial streaming arguments of Loom canvas tool calls and emit an early card preview
 * as soon as card identity (kind / path / title) has lexically closed, before the full payload finishes.
 */
export interface StreamableLoomCardDelta {
  readonly statusText?: string;
  readonly partialText?: string;
  readonly partialTableData?: {
    readonly columns: readonly string[];
    readonly rows: readonly (readonly string[])[];
  };
  readonly charsGenerated?: number;
}

function formatApproxSize(chars: number): string {
  if (chars < 1000) return `${chars} 字`;
  return `${(chars / 1000).toFixed(1)}k 字`;
}

function formatApproxKb(chars: number): string {
  if (chars < 1024) return `${chars} B`;
  return `${(chars / 1024).toFixed(1)} KB`;
}

function parseStreamingCsvPreview(raw: string): {
  columns: string[];
  rows: string[][];
  rowCount: number;
} | null {
  const normalized = raw.replace(/^\uFEFF/, "");
  const lastNewline = normalized.lastIndexOf("\n");
  const completeSlice = lastNewline > 0 ? normalized.slice(0, lastNewline) : normalized;
  const lines = completeSlice
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const delim = (lines[0]!.match(/\t/g) ?? []).length > (lines[0]!.match(/,/g) ?? []).length ? "\t" : ",";
  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length && out.length < 30; i += 1) {
      const ch = line[i]!;
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (out.length < 30) out.push(cur.trim());
    return out;
  };
  const header = splitLine(lines[0]!);
  if (header.length === 0) return null;
  const colCount = header.length;
  const bodyLines = lines.slice(1, 121);
  const rows = bodyLines.map((line) => {
    const cells = splitLine(line);
    return Array.from({ length: colCount }, (_, idx) => cells[idx] ?? "");
  });
  return {
    columns: header.map((c, idx) => c || `列 ${idx + 1}`),
    rows: rows.length > 0 ? rows : [Array.from({ length: colCount }, () => "")],
    rowCount: Math.max(0, lines.length - 1),
  };
}

function buildHtmlStreamStatus(html: string, isPresentation: boolean): string {
  const len = html.length;
  if (isPresentation) {
    const slideMatches = [...html.matchAll(/<section\b([^>]*)>/gi)].filter((m) =>
      /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(m[1] ?? ""),
    );
    const count = slideMatches.length;
    if (count > 0) {
      const lastAttrs = slideMatches[count - 1]?.[1] ?? "";
      const titleMatch = /data-slide-title=["']([^"']{1,24})["']/i.exec(lastAttrs);
      const slideTitle = titleMatch?.[1]?.trim();
      return slideTitle
        ? `正在制作第 ${count} 页：${slideTitle}…`
        : `正在制作第 ${count} 页幻灯片…`;
    }
    if (/<style\b/i.test(html)) return "正在设定演示版式与主题…";
    return "正在规划演示文稿结构…";
  }

  if (/<script\b/i.test(html)) {
    return `正在完善交互脚本 · ${formatApproxKb(len)}`;
  }
  const bodyIdx = html.search(/<body\b/i);
  if (bodyIdx >= 0) {
    const bodyChars = len - bodyIdx;
    const sectionCount = (html.slice(bodyIdx).match(/<(?:section|header|main|footer|article)\b/gi) ?? []).length;
    if (sectionCount >= 2) {
      return `正在搭建第 ${sectionCount} 个页面区块 · ${formatApproxKb(len)}`;
    }
    if (bodyChars > 300) {
      return `正在构建首屏内容 · ${formatApproxKb(len)}`;
    }
    return "正在搭建页面主体结构…";
  }
  if (/<style\b/i.test(html)) {
    return `正在设计视觉样式与配色 · ${formatApproxKb(len)}`;
  }
  return "正在构思网页结构…";
}

/**
 * Extract live incremental streaming progress/content while a Loom card tool is mid-generation.
 * Pure in-memory (<0.2ms), zero disk I/O, throttled by the runtime caller.
 */
export function extractStreamingLoomCardDelta(
  toolName: string,
  partialArgs: Record<string, unknown>,
  rawArgsJson: string,
): StreamableLoomCardDelta | null {
  const unwrapped = unwrapStreamToolCall(toolName, partialArgs, rawArgsJson);
  if (!unwrapped) return null;
  const { name, args } = unwrapped;

  if (name === "loom_write_file") {
    if (args.add_to_canvas === false) return null;
    const path = trimmedString(args.path);
    const text = typeof args.text === "string" ? args.text : "";
    if (!path || text.length < 24) return null;
    const kind = inferArtifactKind(path, text);

    if (kind === "webpage" || kind === "presentation") {
      return {
        statusText: buildHtmlStreamStatus(text, kind === "presentation"),
        charsGenerated: text.length,
      };
    }
    if (kind === "table") {
      const parsed = parseStreamingCsvPreview(text);
      return {
        statusText: parsed && parsed.rowCount > 0
          ? `正在整理数据表格 · 已写入 ${parsed.rowCount} 行…`
          : "正在整理数据表格…",
        ...(parsed ? { partialTableData: { columns: parsed.columns, rows: parsed.rows } } : {}),
        charsGenerated: text.length,
      };
    }
    if (kind === "storyboard") {
      const shotCount = (text.match(/"description"\s*:/g) ?? []).length;
      return {
        statusText: shotCount > 0 ? `正在规划第 ${shotCount} 个分镜镜头…` : "正在规划分镜脚本…",
        charsGenerated: text.length,
      };
    }
    if (kind === "reasoning") {
      return {
        statusText: `正在绘制思考白板 · ${formatApproxKb(text.length)}`,
        charsGenerated: text.length,
      };
    }
    // Document / Note: stream live readable text onto the card!
    const safeText = text.length > 24_000 ? `${text.slice(0, 24_000)}…` : text;
    return {
      statusText: `正在撰写文档 · ${formatApproxSize(text.length)}`,
      partialText: safeText,
      charsGenerated: text.length,
    };
  }

  if (name === "loom_upsert_canvas_card") {
    const content = typeof args.content === "string" ? args.content : "";
    if (content.length < 24) return null;
    const filePath = trimmedString(args.file_path);
    const explicitKind = trimmedString(args.kind);
    const kind = explicitKind || (filePath ? inferArtifactKind(filePath, content) : "note");
    if (kind === "table") {
      const parsed = parseStreamingCsvPreview(content);
      return {
        statusText: parsed && parsed.rowCount > 0
          ? `正在整理数据表格 · 已写入 ${parsed.rowCount} 行…`
          : "正在整理数据表格…",
        ...(parsed ? { partialTableData: { columns: parsed.columns, rows: parsed.rows } } : {}),
        charsGenerated: content.length,
      };
    }
    if (kind === "webpage" || kind === "presentation") {
      return {
        statusText: buildHtmlStreamStatus(content, kind === "presentation"),
        charsGenerated: content.length,
      };
    }
    const safeText = content.length > 24_000 ? `${content.slice(0, 24_000)}…` : content;
    return {
      statusText: `正在撰写内容 · ${formatApproxSize(content.length)}`,
      partialText: safeText,
      charsGenerated: content.length,
    };
  }

  if (name === "loom_edit_canvas" && args.action === "add_storyboard") {
    const shots = Array.isArray(args.shots) ? args.shots.length : 0;
    if (shots <= 0) return null;
    return {
      statusText: `正在规划第 ${shots} 个分镜镜头…`,
    };
  }

  return null;
}

export function extractStreamableLoomCardPreview(
  toolName: string,
  partialArgs: Record<string, unknown>,
  rawArgsJson: string,
): StreamableLoomCardPreview | null {
  const unwrapped = unwrapStreamToolCall(toolName, partialArgs, rawArgsJson);
  if (!unwrapped) return null;

  const { name, args, rawJson } = unwrapped;
  const projectId = trimmedString(args.project_id);
  const cardId = trimmedString(args.card_id);

  if (name === "loom_write_file") {
    if (args.add_to_canvas === false) return null;
    const path = trimmedString(args.path);
    const pathClosed = Boolean(path && isJsonStringPropClosed(rawJson, "path"));
    const titleClosed = isJsonStringPropClosed(rawJson, "card_title");
    const textStarted = hasJsonPropStarted(rawJson, "text");
    const partialText = typeof args.text === "string" ? args.text : "";

    // Trigger as soon as path + (card_title | text) arrive, OR when the model emits text before path
    // (skipping JSON-prefixed payloads until path closes so storyboard/sketch/clip keep exact node kinds).
    const trimmedBody = partialText.trim();
    const looksLikeJsonPayload = trimmedBody.startsWith("{") || trimmedBody.startsWith("[");
    const readyByPath = pathClosed && (titleClosed || textStarted);
    const readyByEarlyBody =
      !pathClosed && textStarted && !looksLikeJsonPayload && trimmedBody.length >= 16;
    if (!readyByPath && !readyByEarlyBody) return null;

    const inferredKindRaw = path
      ? inferArtifactKind(path, partialText)
      : /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(partialText)
        ? "presentation"
        : /^\s*(?:<!doctype\s+html|<html\b)/i.test(partialText)
          ? "webpage"
          : "document";
    const kind = VALID_PREVIEW_KINDS.has(inferredKindRaw)
      ? (inferredKindRaw as StreamableLoomCardPreview["kind"])
      : "document";

    let title = trimmedString(args.card_title);
    if (!title && path) {
      const rawLeaf = path.split("/").at(-1) ?? path;
      const cleanedLeaf = rawLeaf
        .replace(/^\d{10,14}[-_]+/, "")
        .replace(
          /\.(?:reasoning\.json|sketch\.json|storyboard\.json|timeline\.json|opencut\.json|deck\.html?|slides\.html?|ppt\.html?|html?|markdown|md|txt|csv|tsv)$/i,
          "",
        )
        .trim();
      title = cleanedLeaf || rawLeaf;
    }
    if (!title && partialText) {
      const heading = partialText.match(/^\s*#{1,3}\s+([^\r\n]{1,48})/)?.[1]?.trim();
      const htmlTitle = partialText.match(/<title[^>]*>([^<]{1,48})<\/title>/i)?.[1]?.trim();
      title = heading || htmlTitle || undefined;
    }
    if (!title) {
      title =
        kind === "webpage"
          ? "网页成果"
          : kind === "presentation"
            ? "演示文稿"
            : "文档";
    }
    return {
      kind,
      title,
      ...(cardId ? { cardId } : {}),
      ...(projectId ? { projectId } : {}),
      ...(pathClosed && path ? { filePath: path } : {}),
      statusText: defaultGeneratingStatusText(kind),
    };
  }

  if (name === "loom_upsert_canvas_card") {
    const title = trimmedString(args.title);
    if (!title || !isJsonStringPropClosed(rawJson, "title")) return null;
    const ready =
      isJsonStringPropClosed(rawJson, "kind") ||
      isJsonStringPropClosed(rawJson, "file_path") ||
      hasJsonPropStarted(rawJson, "content");
    if (!ready) return null;

    const filePath = trimmedString(args.file_path);
    const explicitKind = trimmedString(args.kind);
    const resolvedKind = explicitKind
      ? explicitKind
      : filePath
        ? inferArtifactKind(filePath)
        : "note";
    const kind = VALID_PREVIEW_KINDS.has(resolvedKind)
      ? (resolvedKind as StreamableLoomCardPreview["kind"])
      : "note";
    return {
      kind,
      title,
      ...(cardId ? { cardId } : {}),
      ...(projectId ? { projectId } : {}),
      ...(filePath ? { filePath } : {}),
      statusText: trimmedString(args.status_text) ?? defaultGeneratingStatusText(kind),
    };
  }

  if (name === "loom_edit_canvas") {
    if (args.action !== "add_storyboard" || !isJsonStringPropClosed(rawJson, "action")) {
      return null;
    }
    const ready =
      isJsonStringPropClosed(rawJson, "title") ||
      hasJsonPropStarted(rawJson, "shots") ||
      hasJsonPropStarted(rawJson, "visual_style");
    if (!ready) return null;
    const title = trimmedString(args.title) ?? "分镜脚本";
    return {
      kind: "storyboard",
      title,
      ...(cardId ? { cardId } : {}),
      ...(projectId ? { projectId } : {}),
      statusText: defaultGeneratingStatusText("storyboard"),
    };
  }

  if (name === "loom_generate_artifact") {
    const rawFormat = trimmedString(args.format)?.toLowerCase();
    if (!rawFormat || !isJsonStringPropClosed(rawJson, "format")) return null;
    const ready =
      isJsonStringPropClosed(rawJson, "title") ||
      hasJsonPropStarted(rawJson, "prompt");
    if (!ready) return null;
    const kind: StreamableLoomCardPreview["kind"] =
      rawFormat === "presentation" || rawFormat === "ppt" || rawFormat === "slides"
        ? "presentation"
        : rawFormat === "document" || rawFormat === "doc" || rawFormat === "story" || rawFormat === "markdown"
          ? "document"
          : "webpage";
    const prompt = trimmedString(args.prompt);
    const title =
      trimmedString(args.title) ??
      (prompt
        ? prompt.slice(0, 24)
        : kind === "presentation"
          ? "演示文稿"
          : kind === "document"
            ? "文档"
            : "网页成果");
    const outputPath = trimmedString(args.output_path);
    return {
      kind,
      title,
      ...(cardId ? { cardId } : {}),
      ...(projectId ? { projectId } : {}),
      ...(outputPath ? { filePath: outputPath } : {}),
      statusText: defaultGeneratingStatusText(kind),
    };
  }

  if (name === "loom_generate_media") {
    if (args.place_on_canvas === false) return null;
    const mediaKind = args.kind === "video" ? "video" : args.kind === "image" ? "image" : null;
    if (!mediaKind || !isJsonStringPropClosed(rawJson, "kind")) return null;
    const ready =
      isJsonStringPropClosed(rawJson, "title") ||
      isJsonStringPropClosed(rawJson, "prompt") ||
      hasJsonPropStarted(rawJson, "prompt");
    if (!ready) return null;
    const prompt = trimmedString(args.prompt);
    const title =
      trimmedString(args.title) ??
      (prompt ? prompt.slice(0, 24) : mediaKind === "video" ? "生成视频" : "生成图片");
    const aspectRatio = trimmedString(args.aspect_ratio);
    return {
      kind: mediaKind,
      title,
      ...(projectId ? { projectId } : {}),
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(prompt ? { prompt } : {}),
      statusText: defaultGeneratingStatusText(mediaKind),
    };
  }

  return null;
}
