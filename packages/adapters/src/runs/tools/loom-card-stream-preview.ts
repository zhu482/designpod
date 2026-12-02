export interface StreamableLoomCardPreview {
  readonly kind:
    | "webpage"
    | "presentation"
    | "document"
    | "note"
    | "image"
    | "video"
    | "storyboard"
    | "reasoning";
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
]);

/**
 * Infer Loom canvas card kind from a workspace relative path (and optional file content).
 */
export function inferArtifactKind(filePath: string, content?: string): string {
  const lower = filePath.toLowerCase();
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return "reasoning";
  if (/\.storyboard\.json$/i.test(lower)) return "storyboard";
  if (/\.(mp4|webm|mov|m4v)$/i.test(lower)) return "video";
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower)) return "image";
  if (/\.html?$/i.test(lower)) {
    if (
      (content && /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(content)) ||
      /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(lower)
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
    if (!path || !isJsonStringPropClosed(rawJson, "path")) return null;
    const titleClosed = isJsonStringPropClosed(rawJson, "card_title");
    const textStarted = hasJsonPropStarted(rawJson, "text");
    if (!titleClosed && !textStarted) return null;

    const kindRaw = inferArtifactKind(path);
    const kind = VALID_PREVIEW_KINDS.has(kindRaw)
      ? (kindRaw as StreamableLoomCardPreview["kind"])
      : "document";
    const title = trimmedString(args.card_title) ?? path.split("/").at(-1) ?? path;
    return {
      kind,
      title,
      ...(cardId ? { cardId } : {}),
      ...(projectId ? { projectId } : {}),
      filePath: path,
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
