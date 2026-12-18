/**
 * Shared OpenUI Design Preflight contract & line-DSL builder.
 * Supports Webpage / App UI, Presentations (PPT), and Image / Poster creation.
 */

export const OPENUI_ALLOWED_COMPONENTS: ReadonlySet<string> = new Set([
  "PreflightCard",
  "DirectionPicker",
  "DirectionOption",
  "ParamRow",
  "AssetStrip",
  "ActionFooter",
  "ActionButton",
  "InspirationWallCard",
  "InspirationItem",
  "AuditCompareCard",
  "VersionOption",
  "AuditIssue",
  "QuickTweakCard",
  "OutlineEditorCard",
  "OutlineSlide",
]);

export type DesignPreflightChannel = "website" | "app-ui" | "presentation" | "image";
export type DesignPreflightViewport = "desktop" | "mobile";
export type DesignPreflightTone = "light" | "dark";
export type DesignPreflightPptPace = "keynote" | "reading";

export interface DesignPreflightDirection {
  readonly id: string;
  readonly name: string;
  readonly source: "canvas" | "custom" | "official";
  readonly subtitle?: string | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly palette: readonly string[];
  readonly tone: DesignPreflightTone;
  readonly recommended?: boolean | undefined;
}

export interface DesignPreflightAsset {
  readonly id: string;
  readonly title: string;
  readonly kind: "image" | "video" | "document" | "other";
  readonly thumbnailUrl?: string | undefined;
  readonly workspacePath?: string | undefined;
  readonly selectedByDefault: boolean;
}

export interface DesignPreflightExecutionContext {
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly outputPath: string;
  readonly prompt: string;
  readonly title: string;
  readonly channel: DesignPreflightChannel;
}

export interface DesignPreflightPayload {
  readonly schema: "designpod.preflight.v1";
  readonly heading: string;
  readonly channel: DesignPreflightChannel;
  readonly defaultDirectionId: string;
  readonly defaultViewport: DesignPreflightViewport;
  readonly defaultTone: DesignPreflightTone;
  readonly defaultPptPace?: DesignPreflightPptPace | undefined;
  readonly defaultPptSlides?: number | undefined;
  readonly defaultImageAspect?: string | undefined;
  readonly defaultImageCount?: number | undefined;
  readonly directions: readonly DesignPreflightDirection[];
  readonly assets: readonly DesignPreflightAsset[];
  readonly execution: DesignPreflightExecutionContext;
}

export interface DesignPreflightSelection {
  readonly directionId: string;
  readonly viewport: DesignPreflightViewport;
  readonly tone: DesignPreflightTone;
  readonly pptPace?: DesignPreflightPptPace | undefined;
  readonly pptSlides?: number | undefined;
  readonly imageAspect?: string | undefined;
  readonly imageCount?: number | undefined;
  readonly selectedAssetIds: readonly string[];
  readonly customNote?: string | undefined;
}

function escapeOpenUiString(value: string): string {
  return JSON.stringify(value);
}

/** Compiles a verified DesignPreflightPayload into compact OpenUI line-DSL. */
export function buildWebpagePreflightOpenUi(payload: DesignPreflightPayload): string {
  const lines: string[] = [];
  lines.push("root = PreflightCard(dirs, params, assets, footer)");

  const dirIds: string[] = [];
  payload.directions.forEach((dir, idx) => {
    const id = `d${idx + 1}`;
    dirIds.push(id);
    lines.push(
      `${id} = DirectionOption(${escapeOpenUiString(dir.id)}, ${escapeOpenUiString(dir.name)}, ${escapeOpenUiString(dir.source)}, ${Boolean(dir.recommended)})`,
    );
  });
  lines.push(
    `dirs = DirectionPicker(${escapeOpenUiString(payload.defaultDirectionId)}, [${dirIds.join(", ")}])`,
  );
  lines.push(
    `params = ParamRow(${escapeOpenUiString(payload.defaultViewport)}, ${escapeOpenUiString(payload.defaultTone)})`,
  );
  const assetIds = payload.assets.map((a) => escapeOpenUiString(a.id)).join(", ");
  lines.push(`assets = AssetStrip([${assetIds}])`);
  lines.push(
    `footer = ActionFooter(ActionButton("confirm", @ConfirmPreflight()), ActionButton("skip", @SkipPreflight()))`,
  );
  return lines.join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parseChannel(value: unknown): DesignPreflightChannel | null {
  if (value === "website" || value === "app-ui" || value === "presentation" || value === "image") {
    return value;
  }
  return null;
}

/** Runtime type guard for `block.data` on `kind: "openui"` preflight cards. */
export function parseDesignPreflightPayload(raw: unknown): DesignPreflightPayload | null {
  if (!isRecord(raw) || raw.schema !== "designpod.preflight.v1") return null;
  const heading = nonEmptyString(raw.heading);
  const defaultDirectionId = nonEmptyString(raw.defaultDirectionId);
  const channel = parseChannel(raw.channel);
  const defaultViewport =
    raw.defaultViewport === "mobile"
      ? "mobile"
      : raw.defaultViewport === "desktop"
        ? "desktop"
        : null;
  const defaultTone =
    raw.defaultTone === "dark" ? "dark" : raw.defaultTone === "light" ? "light" : null;

  if (!heading || !defaultDirectionId || !channel || !defaultViewport || !defaultTone) return null;
  if (!Array.isArray(raw.directions) || raw.directions.length === 0) return null;

  const directions: DesignPreflightDirection[] = [];
  for (const item of raw.directions) {
    if (!isRecord(item)) continue;
    const id = nonEmptyString(item.id);
    const name = nonEmptyString(item.name);
    const source =
      item.source === "canvas" || item.source === "custom" || item.source === "official"
        ? item.source
        : "official";
    const tone = item.tone === "dark" ? "dark" : "light";
    if (!id || !name) continue;
    const palette = Array.isArray(item.palette)
      ? item.palette
          .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
          .slice(0, 5)
      : [];
    directions.push({
      id,
      name,
      source,
      subtitle: nonEmptyString(item.subtitle),
      thumbnailUrl: nonEmptyString(item.thumbnailUrl),
      palette,
      tone,
      recommended: item.recommended === true,
    });
  }
  if (directions.length === 0) return null;

  const assets: DesignPreflightAsset[] = [];
  if (Array.isArray(raw.assets)) {
    for (const item of raw.assets) {
      if (!isRecord(item)) continue;
      const id = nonEmptyString(item.id);
      const title = nonEmptyString(item.title);
      if (!id || !title) continue;
      const kind =
        item.kind === "image" || item.kind === "video" || item.kind === "document"
          ? item.kind
          : "other";
      assets.push({
        id,
        title,
        kind,
        thumbnailUrl: nonEmptyString(item.thumbnailUrl),
        workspacePath: nonEmptyString(item.workspacePath),
        selectedByDefault: item.selectedByDefault !== false,
      });
    }
  }

  if (!isRecord(raw.execution)) return null;
  const agentId = nonEmptyString(raw.execution.agentId);
  const outputPath = nonEmptyString(raw.execution.outputPath);
  const prompt = nonEmptyString(raw.execution.prompt);
  const title = nonEmptyString(raw.execution.title);
  if (!agentId || !outputPath || !prompt || !title) return null;

  const defaultPptPace =
    raw.defaultPptPace === "reading"
      ? "reading"
      : raw.defaultPptPace === "keynote"
        ? "keynote"
        : undefined;
  const defaultPptSlides =
    typeof raw.defaultPptSlides === "number" && Number.isFinite(raw.defaultPptSlides)
      ? Math.round(raw.defaultPptSlides)
      : undefined;
  const defaultImageAspect = nonEmptyString(raw.defaultImageAspect);
  const defaultImageCount =
    typeof raw.defaultImageCount === "number" && Number.isFinite(raw.defaultImageCount)
      ? Math.round(raw.defaultImageCount)
      : undefined;

  return {
    schema: "designpod.preflight.v1",
    heading,
    channel,
    defaultDirectionId,
    defaultViewport,
    defaultTone,
    ...(defaultPptPace ? { defaultPptPace } : {}),
    ...(defaultPptSlides ? { defaultPptSlides } : {}),
    ...(defaultImageAspect ? { defaultImageAspect } : {}),
    ...(defaultImageCount ? { defaultImageCount } : {}),
    directions,
    assets,
    execution: {
      agentId,
      projectId: nonEmptyString(raw.execution.projectId),
      outputPath,
      prompt,
      title,
      channel,
    },
  };
}

/** Compact plain-language summary saved onto the message block after submission. */
export function formatPreflightSummary(
  payload: DesignPreflightPayload,
  selection: DesignPreflightSelection,
): string {
  const dir = payload.directions.find((d) => d.id === selection.directionId);
  const parts: string[] = [];
  if (dir) parts.push(dir.name);
  if (payload.channel === "presentation") {
    parts.push(selection.pptPace === "reading" ? "Reading" : "Keynote");
    if (selection.pptSlides) parts.push(`${selection.pptSlides} slides`);
  } else if (payload.channel === "image") {
    if (selection.imageAspect) parts.push(selection.imageAspect);
    if (selection.imageCount) parts.push(`${selection.imageCount}x`);
  } else {
    parts.push(selection.viewport === "mobile" ? "Mobile" : "Desktop");
    parts.push(selection.tone === "dark" ? "Dark" : "Light");
  }
  if (selection.selectedAssetIds.length > 0) {
    parts.push(`${selection.selectedAssetIds.length} asset(s)`);
  }
  if (selection.customNote?.trim()) {
    parts.push(selection.customNote.trim().slice(0, 120));
  }
  return parts.join(" · ");
}
