import { existsSync } from "node:fs";
import type { LoomCanvasStore } from "../../canvas-store.js";
import { pickLoomText } from "../../locale-utils.js";
import type { LoomWorkflowCanvasCardInfo } from "./types.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readWorkflowCanvasContext(params: {
  canvasStore: LoomCanvasStore;
  compositeKey: string;
  projectId?: string | undefined;
  locale?: string | null | undefined;
}): Promise<string | null> {
  const { canvasStore, compositeKey, projectId, locale } = params;
  const snap = await canvasStore.getCanvasState(compositeKey, projectId).catch(() => null);
  const state = snap?.state ?? {};
  const lines: string[] = [];

  const basicNodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
    : [];
  for (const node of basicNodes.slice(0, 12)) {
    if (!isPlainRecord(node)) continue;
    const kindLabel = typeof node.kind === "string" && node.kind ? node.kind : "card";
    const label =
      (typeof node.title === "string" && node.title.trim()) ||
      pickLoomText(locale, `画布${kindLabel}卡`, `Canvas ${kindLabel} card`);
    const snippet =
      typeof node.text === "string" && node.text.trim()
        ? node.text.trim().slice(0, 160)
        : typeof node.projectFilePath === "string" && node.projectFilePath.trim()
          ? pickLoomText(
              locale,
              `文件：${node.projectFilePath.trim()}`,
              `File: ${node.projectFilePath.trim()}`,
            )
          : "";
    lines.push(`- [${kindLabel}] ${label}${snippet ? `: ${snippet}` : ""}`);
  }

  const wbImages = Array.isArray(state.workbenchImages)
    ? (state.workbenchImages as Array<Record<string, unknown>>)
    : [];
  for (const img of wbImages.slice(0, 8)) {
    if (!isPlainRecord(img)) continue;
    const name =
      (typeof img.name === "string" && img.name.trim()) ||
      pickLoomText(locale, "画布图片", "Canvas image");
    const prompt = typeof img.prompt === "string" ? img.prompt.trim().slice(0, 120) : "";
    const filePath = typeof img.path === "string" ? img.path.trim() : "";
    const detail = [
      prompt,
      filePath ? pickLoomText(locale, `文件：${filePath}`, `File: ${filePath}`) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(`- [image] ${name}${detail ? `: ${detail}` : ""}`);
  }

  const rawNodes = lines.length === 0 && Array.isArray(state.nodes) ? state.nodes : [];
  for (const rawNode of rawNodes.slice(0, 15)) {
    if (!isPlainRecord(rawNode)) continue;
    const data = isPlainRecord(rawNode.data) ? rawNode.data : null;
    const label =
      (typeof data?.title === "string" && data.title.trim()) ||
      (typeof data?.label === "string" && data.label.trim()) ||
      (typeof rawNode.type === "string"
        ? rawNode.type
        : pickLoomText(locale, "画布卡片", "Canvas card"));
    const kindLabel =
      (typeof data?.kind === "string" && data.kind) ||
      (typeof rawNode.type === "string" && rawNode.type) ||
      "card";
    const snippet =
      typeof data?.text === "string" && data.text.trim()
        ? data.text.trim().slice(0, 140)
        : typeof data?.content === "string" && data.content.trim()
          ? data.content.trim().slice(0, 140)
          : typeof data?.path === "string" && data.path.trim()
            ? pickLoomText(locale, `文件：${data.path.trim()}`, `File: ${data.path.trim()}`)
            : "";
    lines.push(`- [${kindLabel}] ${label}${snippet ? `: ${snippet}` : ""}`);
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

export async function readWorkflowCanvasCards(params: {
  canvasStore: LoomCanvasStore;
  compositeKey: string;
  projectId?: string | undefined;
  cardIds: readonly string[];
}): Promise<readonly LoomWorkflowCanvasCardInfo[]> {
  const wanted = new Set(params.cardIds.map((id) => id.trim()).filter(Boolean));
  if (wanted.size === 0) return [];
  const snap = await params.canvasStore
    .getCanvasState(params.compositeKey, params.projectId)
    .catch(() => null);
  const state = snap?.state ?? {};
  const out: LoomWorkflowCanvasCardInfo[] = [];
  const resolveAbs = async (rel: string | undefined): Promise<string | undefined> => {
    const trimmed = rel?.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith("/")) return existsSync(trimmed) ? trimmed : undefined;
    try {
      const abs = await params.canvasStore.resolveSafeFilePath(params.compositeKey, trimmed);
      return existsSync(abs) ? abs : undefined;
    } catch {
      return undefined;
    }
  };
  const basicNodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
    : [];
  for (const node of basicNodes) {
    if (!isPlainRecord(node) || typeof node.id !== "string" || !wanted.has(node.id)) continue;
    const text =
      (typeof node.text === "string" && node.text.trim()) ||
      (typeof node.textInstruction === "string" && node.textInstruction.trim()) ||
      undefined;
    const filePath =
      typeof node.projectFilePath === "string" && node.projectFilePath.trim()
        ? node.projectFilePath.trim()
        : undefined;
    out.push({
      id: node.id,
      kind: typeof node.kind === "string" && node.kind ? node.kind : "card",
      title: (typeof node.title === "string" && node.title.trim()) || node.id,
      ...(text ? { text } : {}),
      ...(filePath ? { filePath } : {}),
    });
  }
  const wbImages = Array.isArray(state.workbenchImages)
    ? (state.workbenchImages as Array<Record<string, unknown>>)
    : [];
  for (const img of wbImages) {
    if (!isPlainRecord(img) || typeof img.id !== "string" || !wanted.has(img.id)) continue;
    const relPath = typeof img.path === "string" ? img.path.trim() : "";
    const imagePath = await resolveAbs(relPath);
    const prompt =
      typeof img.prompt === "string" && img.prompt.trim() ? img.prompt.trim() : undefined;
    out.push({
      id: img.id,
      kind: "image",
      title: (typeof img.name === "string" && img.name.trim()) || img.id,
      ...(prompt ? { text: prompt } : {}),
      ...(imagePath ? { imagePath } : {}),
      ...(relPath ? { filePath: relPath } : {}),
    });
  }
  return out;
}
