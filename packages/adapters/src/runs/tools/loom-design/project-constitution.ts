import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  createDefaultProjectMeta,
  LOOM_PROJECT_STAGE_LABELS,
  normalizeProjectMeta,
  projectMetaFilePath,
} from "@loom/engine/project-meta";

export interface ProjectConstitutionDeliverable {
  readonly title: string;
  readonly kind: string;
  readonly filePath?: string;
}

export interface ProjectConstitutionAnchorPreview {
  readonly cardId: string;
  readonly title: string;
  readonly kind: string;
  readonly previewPath: string;
}

export interface ProjectConstitution {
  readonly projectId: string;
  readonly stage: string;
  readonly designSystemId?: string;
  readonly designSystemName?: string;
  readonly briefSummary?: string;
  readonly activeDecisions: readonly string[];
  readonly deliverables: readonly ProjectConstitutionDeliverable[];
  readonly anchorPreview?: ProjectConstitutionAnchorPreview;
}

function cleanString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Loads the Stitch-Loop Project Constitution (bound DESIGN.md, brief, active decisions,
 * and anchor deliverables) from `.loom/.../project-meta.json` so every card in a project
 * inherits the same visual rules and context.
 */
export function loadProjectConstitution(
  workspacePath: string | null | undefined,
  projectId: string,
): ProjectConstitution | undefined {
  if (!workspacePath || !existsSync(workspacePath)) return undefined;
  const metaPath = projectMetaFilePath(workspacePath, projectId);
  if (!existsSync(metaPath)) return undefined;
  try {
    const rawObj = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, unknown>;
    const meta = normalizeProjectMeta(rawObj, projectId);
    const designSystemId = cleanString(rawObj.designSystemId);
    const designSystemName = cleanString(rawObj.designSystemName);
    const briefBits: string[] = [];
    if (meta.brief.goal) briefBits.push(`目标：${meta.brief.goal}`);
    if (meta.brief.audience) briefBits.push(`受众：${meta.brief.audience}`);
    if (meta.brief.styleNotes) briefBits.push(`风格要求：${meta.brief.styleNotes}`);
    const activeDecisions = meta.decisions
      .filter((d) => d.status !== "deprecated")
      .slice(-5)
      .map((d) => d.summary);
    const deliverables = meta.deliverables.slice(-6).map((d) => ({
      title: d.title,
      kind: d.kind,
      ...(d.filePath ? { filePath: d.filePath } : {}),
    }));
    const rawAnchor =
      rawObj.anchorPreview && typeof rawObj.anchorPreview === "object"
        ? (rawObj.anchorPreview as Record<string, unknown>)
        : undefined;
    const anchorCardId = cleanString(rawAnchor?.cardId);
    const anchorTitle = cleanString(rawAnchor?.title);
    const anchorKind = cleanString(rawAnchor?.kind);
    const anchorPreviewPath = cleanString(rawAnchor?.previewPath);
    const anchorPreview: ProjectConstitutionAnchorPreview | undefined =
      anchorCardId && anchorPreviewPath && existsSync(anchorPreviewPath)
        ? {
            cardId: anchorCardId,
            title: anchorTitle ?? anchorCardId,
            kind: anchorKind ?? "webpage",
            previewPath: anchorPreviewPath,
          }
        : undefined;
    const hasMeaningfulContent =
      Boolean(designSystemId || designSystemName || anchorPreview) ||
      briefBits.length > 0 ||
      activeDecisions.length > 0 ||
      deliverables.length > 0;
    if (!hasMeaningfulContent) return undefined;
    return {
      projectId,
      stage: LOOM_PROJECT_STAGE_LABELS[meta.stage] ?? meta.stage,
      ...(designSystemId ? { designSystemId } : {}),
      ...(designSystemName ? { designSystemName } : {}),
      ...(briefBits.length > 0 ? { briefSummary: briefBits.join("；") } : {}),
      activeDecisions,
      deliverables,
      ...(anchorPreview ? { anchorPreview } : {}),
    };
  } catch {
    return undefined;
  }
}

/**
 * Persists a locked or auto-matched DESIGN.md onto the project constitution so subsequent cards
 * stay visually cohesive. By default only writes when unset; pass `{ overwrite: true }` when the
 * user/agent explicitly binds a new Design System so stale previous-topic anchors are cleared.
 */
export function persistProjectDesignSystemIfUnset(
  workspacePath: string | null | undefined,
  projectId: string,
  ds: { readonly id: string; readonly name: string },
  options?: { readonly overwrite?: boolean },
): boolean {
  if (!workspacePath || !ds.id.trim()) return false;
  const metaPath = projectMetaFilePath(workspacePath, projectId);
  try {
    let rawObj: Record<string, unknown> = {};
    if (existsSync(metaPath)) {
      const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        rawObj = parsed as Record<string, unknown>;
      }
    } else {
      rawObj = createDefaultProjectMeta(projectId) as unknown as Record<string, unknown>;
    }
    const existingDsId = cleanString(rawObj.designSystemId);
    const nextDsId = ds.id.trim();
    if (existingDsId && !options?.overwrite) {
      return false;
    }
    const switchingDs = Boolean(existingDsId && existingDsId !== nextDsId);
    const nextObj: Record<string, unknown> = {
      ...rawObj,
      designSystemId: nextDsId,
      designSystemName: ds.name.trim() || nextDsId,
      updatedAt: new Date().toISOString(),
    };
    if (switchingDs) {
      delete nextObj.anchorPreview;
    }
    const dir = dirname(metaPath);
    mkdirSync(dir, { recursive: true });
    const tmp = `${metaPath}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(nextObj, null, 2)}\n`, "utf8");
    renameSync(tmp, metaPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Persists the rendered primary screenshot of the project's flagship anchor card so subsequent
 * cards (PPTs, secondary pages, etc.) visually inherit the exact look & feel in the Stitch Loop.
 * Writes when no valid anchor exists yet OR when updating the existing anchor card itself.
 */
export function persistProjectAnchorPreview(
  workspacePath: string | null | undefined,
  projectId: string,
  anchor: ProjectConstitutionAnchorPreview,
): boolean {
  if (!workspacePath || !anchor.cardId.trim() || !anchor.previewPath.trim()) return false;
  if (!existsSync(anchor.previewPath)) return false;
  const metaPath = projectMetaFilePath(workspacePath, projectId);
  try {
    let rawObj: Record<string, unknown> = {};
    if (existsSync(metaPath)) {
      const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        rawObj = parsed as Record<string, unknown>;
      }
    } else {
      rawObj = createDefaultProjectMeta(projectId) as unknown as Record<string, unknown>;
    }
    const existingAnchor =
      rawObj.anchorPreview && typeof rawObj.anchorPreview === "object"
        ? (rawObj.anchorPreview as Record<string, unknown>)
        : undefined;
    const existingCardId = cleanString(existingAnchor?.cardId);
    const existingPath = cleanString(existingAnchor?.previewPath);
    if (
      existingCardId &&
      existingCardId !== anchor.cardId.trim() &&
      existingPath &&
      existsSync(existingPath)
    ) {
      return false;
    }
    const nextObj: Record<string, unknown> = {
      ...rawObj,
      anchorPreview: {
        cardId: anchor.cardId.trim(),
        title: anchor.title.trim() || anchor.cardId.trim(),
        kind: anchor.kind.trim() || "webpage",
        previewPath: anchor.previewPath.trim(),
      },
      updatedAt: new Date().toISOString(),
    };
    const dir = dirname(metaPath);
    mkdirSync(dir, { recursive: true });
    const tmp = `${metaPath}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(nextObj, null, 2)}\n`, "utf8");
    renameSync(tmp, metaPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Formats the Project Constitution into a compact prompt block for artifact and media generators.
 */
export function formatProjectConstitutionPromptBlock(
  constitution: ProjectConstitution | undefined,
): string | undefined {
  if (!constitution) return undefined;
  const lines: string[] = [`[项目视觉宪法 · Project Constitution (${constitution.projectId})]`];
  if (constitution.designSystemName || constitution.designSystemId) {
    lines.push(
      `- 锁定设计系统：${constitution.designSystemName ?? constitution.designSystemId}${constitution.designSystemId ? ` (${constitution.designSystemId})` : ""}`,
    );
  }
  if (constitution.briefSummary) {
    lines.push(`- 项目简报：${constitution.briefSummary}`);
  }
  if (constitution.activeDecisions.length > 0) {
    lines.push(`- 已定决策：${constitution.activeDecisions.join("；")}`);
  }
  if (constitution.deliverables.length > 0) {
    const items = constitution.deliverables.map((d) => `${d.title}(${d.kind})`).join("、");
    lines.push(`- 已有锚点产出：${items}（请保持同一套视觉气质与品牌一致性）`);
  }
  if (constitution.anchorPreview) {
    lines.push(
      `- 旗舰视觉锚点卡片：「${constitution.anchorPreview.title}」(${constitution.anchorPreview.kind}) — 已附带其实机首屏截图，请保持同一套色彩层次、字体气质、留白节奏与表面工艺`,
    );
  }
  return lines.length > 1 ? lines.join("\n") : undefined;
}
