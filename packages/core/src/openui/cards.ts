/**
 * Shared OpenUI contracts & builders for the 4 companion studio cards:
 * 1. InspirationWallCard (灵感与规范速选墙)
 * 2. AuditCompareCard (多版对比 + 视觉体检修复卡)
 * 3. QuickTweakCard (产物轻调条)
 * 4. OutlineEditorCard (大纲骨架编排卡)
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function esc(value: string): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// 1. Inspiration & Design System Picker Wall
// ---------------------------------------------------------------------------

export interface OpenUiInspirationItem {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly tone: "light" | "dark";
  readonly kind: "inspiration" | "design-system" | "asset";
  readonly thumbnailUrl?: string | undefined;
  readonly palette?: readonly string[] | undefined;
  readonly selectedByDefault?: boolean | undefined;
}

export interface OpenUiInspirationWallPayload {
  readonly schema: "designpod.inspiration-wall.v1";
  readonly heading: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly items: readonly OpenUiInspirationItem[];
}

export function buildInspirationWallOpenUi(payload: OpenUiInspirationWallPayload): string {
  const lines = ["root = InspirationWallCard(items, footer)"];
  const refs: string[] = [];
  payload.items.forEach((item, idx) => {
    const id = `i${idx + 1}`;
    refs.push(id);
    lines.push(
      `${id} = InspirationItem(${esc(item.id)}, ${esc(item.title)}, ${esc(item.tone)}, ${esc(item.kind)})`,
    );
  });
  lines.push(`items = [${refs.join(", ")}]`);
  lines.push(
    `footer = ActionFooter(ActionButton("canvas", @PushToCanvas()), ActionButton("ref", @UseAsReference()))`,
  );
  return lines.join("\n");
}

export function parseInspirationWallPayload(raw: unknown): OpenUiInspirationWallPayload | null {
  if (!isRecord(raw) || raw.schema !== "designpod.inspiration-wall.v1") return null;
  const heading = nonEmptyString(raw.heading);
  const agentId = nonEmptyString(raw.agentId);
  if (!heading || !agentId || !Array.isArray(raw.items) || raw.items.length === 0) return null;
  const items: OpenUiInspirationItem[] = [];
  for (const entry of raw.items) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    const title = nonEmptyString(entry.title);
    const tag = nonEmptyString(entry.tag) ?? "";
    if (!id || !title) continue;
    const tone = entry.tone === "dark" ? "dark" : "light";
    const kind =
      entry.kind === "design-system" || entry.kind === "asset" ? entry.kind : "inspiration";
    const palette = Array.isArray(entry.palette)
      ? entry.palette
          .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
          .slice(0, 4)
      : undefined;
    items.push({
      id,
      title,
      tag,
      tone,
      kind,
      thumbnailUrl: nonEmptyString(entry.thumbnailUrl),
      ...(palette && palette.length > 0 ? { palette } : {}),
      selectedByDefault: entry.selectedByDefault === true,
    });
  }
  if (items.length === 0) return null;
  return {
    schema: "designpod.inspiration-wall.v1",
    heading,
    agentId,
    projectId: nonEmptyString(raw.projectId),
    items,
  };
}

// ---------------------------------------------------------------------------
// 2. Multi-Version Compare & Visual Audit Fix Checklist
// ---------------------------------------------------------------------------

export interface OpenUiVersionCandidate {
  readonly id: string;
  readonly label: string;
  readonly score?: number | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly recommended?: boolean | undefined;
}

export interface OpenUiAuditIssueItem {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly severity: "high" | "medium" | "low";
  readonly selectedByDefault: boolean;
}

export interface OpenUiAuditComparePayload {
  readonly schema: "designpod.audit-compare.v1";
  readonly heading: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly cardId?: string | undefined;
  readonly outputPath?: string | undefined;
  readonly versions: readonly OpenUiVersionCandidate[];
  readonly defaultWinnerId: string;
  readonly issues: readonly OpenUiAuditIssueItem[];
}

export function buildAuditCompareOpenUi(payload: OpenUiAuditComparePayload): string {
  const lines = ["root = AuditCompareCard(versions, issues, footer)"];
  const vRefs: string[] = [];
  payload.versions.forEach((v, idx) => {
    const id = `v${idx + 1}`;
    vRefs.push(id);
    lines.push(`${id} = VersionOption(${esc(v.id)}, ${esc(v.label)}, ${v.score ?? 0})`);
  });
  const iRefs: string[] = [];
  payload.issues.forEach((issue, idx) => {
    const id = `q${idx + 1}`;
    iRefs.push(id);
    lines.push(
      `${id} = AuditIssue(${esc(issue.id)}, ${esc(issue.severity)}, ${issue.selectedByDefault})`,
    );
  });
  lines.push(`versions = [${vRefs.join(", ")}]`);
  lines.push(`issues = [${iRefs.join(", ")}]`);
  lines.push(`footer = ActionFooter(ActionButton("fix", @ApplyAuditFixes()))`);
  return lines.join("\n");
}

export function parseAuditComparePayload(raw: unknown): OpenUiAuditComparePayload | null {
  if (!isRecord(raw) || raw.schema !== "designpod.audit-compare.v1") return null;
  const heading = nonEmptyString(raw.heading);
  const agentId = nonEmptyString(raw.agentId);
  const defaultWinnerId = nonEmptyString(raw.defaultWinnerId);
  if (!heading || !agentId || !defaultWinnerId) return null;
  if (!Array.isArray(raw.versions) || raw.versions.length === 0) return null;

  const versions: OpenUiVersionCandidate[] = [];
  for (const entry of raw.versions) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    const label = nonEmptyString(entry.label);
    if (!id || !label) continue;
    versions.push({
      id,
      label,
      score:
        typeof entry.score === "number" && Number.isFinite(entry.score)
          ? Math.round(entry.score)
          : undefined,
      thumbnailUrl: nonEmptyString(entry.thumbnailUrl),
      recommended: entry.recommended === true,
    });
  }
  if (versions.length === 0) return null;

  const issues: OpenUiAuditIssueItem[] = [];
  if (Array.isArray(raw.issues)) {
    for (const entry of raw.issues) {
      if (!isRecord(entry)) continue;
      const id = nonEmptyString(entry.id);
      const title = nonEmptyString(entry.title);
      if (!id || !title) continue;
      const severity =
        entry.severity === "high" || entry.severity === "low" ? entry.severity : "medium";
      issues.push({
        id,
        title,
        category: nonEmptyString(entry.category) ?? "",
        severity,
        selectedByDefault: entry.selectedByDefault !== false,
      });
    }
  }

  return {
    schema: "designpod.audit-compare.v1",
    heading,
    agentId,
    projectId: nonEmptyString(raw.projectId),
    cardId: nonEmptyString(raw.cardId),
    outputPath: nonEmptyString(raw.outputPath),
    versions,
    defaultWinnerId,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 3. Artifact Quick-Tweak Bar
// ---------------------------------------------------------------------------

export interface OpenUiQuickTweakPayload {
  readonly schema: "designpod.quick-tweak.v1";
  readonly title: string;
  readonly kindLabel: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly cardId?: string | undefined;
  readonly outputPath: string;
  readonly prompt: string;
  readonly thumbnailUrl?: string | undefined;
  readonly defaultTone: "light" | "dark";
  readonly defaultAccent: string;
  readonly accents: readonly string[];
  readonly defaultRatio: string;
  readonly ratios: readonly string[];
}

export function buildQuickTweakOpenUi(payload: OpenUiQuickTweakPayload): string {
  return [
    "root = QuickTweakCard(params, footer)",
    `params = ParamRow(${esc(payload.defaultTone)}, ${esc(payload.defaultAccent)}, ${esc(payload.defaultRatio)})`,
    `footer = ActionFooter(ActionButton("reroll", @RerollVariant()))`,
  ].join("\n");
}

export function parseQuickTweakPayload(raw: unknown): OpenUiQuickTweakPayload | null {
  if (!isRecord(raw) || raw.schema !== "designpod.quick-tweak.v1") return null;
  const title = nonEmptyString(raw.title);
  const kindLabel = nonEmptyString(raw.kindLabel);
  const agentId = nonEmptyString(raw.agentId);
  const outputPath = nonEmptyString(raw.outputPath);
  const prompt = nonEmptyString(raw.prompt);
  const defaultAccent = nonEmptyString(raw.defaultAccent);
  const defaultRatio = nonEmptyString(raw.defaultRatio);
  if (
    !title ||
    !kindLabel ||
    !agentId ||
    !outputPath ||
    !prompt ||
    !defaultAccent ||
    !defaultRatio
  ) {
    return null;
  }
  const accents = Array.isArray(raw.accents)
    ? raw.accents
        .filter((a): a is string => typeof a === "string" && a.trim().length > 0)
        .slice(0, 6)
    : [defaultAccent];
  const ratios = Array.isArray(raw.ratios)
    ? raw.ratios
        .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
        .slice(0, 4)
    : [defaultRatio];
  return {
    schema: "designpod.quick-tweak.v1",
    title,
    kindLabel,
    agentId,
    projectId: nonEmptyString(raw.projectId),
    cardId: nonEmptyString(raw.cardId),
    outputPath,
    prompt,
    thumbnailUrl: nonEmptyString(raw.thumbnailUrl),
    defaultTone: raw.defaultTone === "dark" ? "dark" : "light",
    defaultAccent,
    accents: accents.length > 0 ? accents : [defaultAccent],
    defaultRatio,
    ratios: ratios.length > 0 ? ratios : [defaultRatio],
  };
}

// ---------------------------------------------------------------------------
// 4. Outline Skeleton Editor (Slides / Multi-Section Webpage)
// ---------------------------------------------------------------------------

export interface OpenUiOutlineSlideItem {
  readonly id: string;
  readonly title: string;
  readonly enabled: boolean;
}

export interface OpenUiOutlineEditorPayload {
  readonly schema: "designpod.outline-editor.v1";
  readonly heading: string;
  readonly format: "presentation" | "webpage";
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly outputPath: string;
  readonly prompt: string;
  readonly title: string;
  readonly slides: readonly OpenUiOutlineSlideItem[];
}

export function buildOutlineEditorOpenUi(payload: OpenUiOutlineEditorPayload): string {
  const lines = ["root = OutlineEditorCard(slides, footer)"];
  const refs: string[] = [];
  payload.slides.forEach((slide, idx) => {
    const id = `s${idx + 1}`;
    refs.push(id);
    lines.push(`${id} = OutlineSlide(${esc(slide.id)}, ${esc(slide.title)}, ${slide.enabled})`);
  });
  lines.push(`slides = [${refs.join(", ")}]`);
  lines.push(`footer = ActionFooter(ActionButton("confirm", @ConfirmOutline()))`);
  return lines.join("\n");
}

export function parseOutlineEditorPayload(raw: unknown): OpenUiOutlineEditorPayload | null {
  if (!isRecord(raw) || raw.schema !== "designpod.outline-editor.v1") return null;
  const heading = nonEmptyString(raw.heading);
  const agentId = nonEmptyString(raw.agentId);
  const outputPath = nonEmptyString(raw.outputPath);
  const prompt = nonEmptyString(raw.prompt);
  const title = nonEmptyString(raw.title);
  if (!heading || !agentId || !outputPath || !prompt || !title) return null;
  if (!Array.isArray(raw.slides) || raw.slides.length === 0) return null;

  const slides: OpenUiOutlineSlideItem[] = [];
  for (const entry of raw.slides) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry.id);
    const slideTitle = nonEmptyString(entry.title);
    if (!id || !slideTitle) continue;
    slides.push({
      id,
      title: slideTitle,
      enabled: entry.enabled !== false,
    });
  }
  if (slides.length === 0) return null;

  return {
    schema: "designpod.outline-editor.v1",
    heading,
    format: raw.format === "webpage" ? "webpage" : "presentation",
    agentId,
    projectId: nonEmptyString(raw.projectId),
    outputPath,
    prompt,
    title,
    slides,
  };
}
