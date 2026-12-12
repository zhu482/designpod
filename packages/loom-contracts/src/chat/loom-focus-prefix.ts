export interface ParsedLoomFocus {
  projectTitle: string;
  projectId: string;
  filePath?: string;
  fileLabel?: string;
  label: string;
}

const DESIGNPOD_FOCUS_PREFIX_RE =
  /^\[聚焦项目：([^\]]+?)\s*\(projectId:\s*([a-zA-Z0-9_-]{1,64})\)(?:\s*\/\s*作品：([^\]]+?))?\]\s*(?:\r?\n)?/;

export function formatLoomFocusFileLabel(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").trim();
  const lower = normalized.toLowerCase();
  const base = normalized.split("/").pop() || normalized;
  if (lower.includes("/presentations/") || /^canvas-ppt-[^/]+\.html$/i.test(base)) {
    return "演示文稿";
  }
  if (lower.includes("/pages/") || /^canvas-page-[^/]+\.html$/i.test(base)) {
    return "网页";
  }
  if (lower.endsWith(".reasoning.json") || lower.endsWith(".sketch.json")) {
    return "白板";
  }
  if (lower.endsWith(".canvas.json")) {
    return "画布";
  }
  const stem = base.replace(/\.[a-z0-9]{1,8}$/i, "");
  return stem || base;
}

export function parseLoomFocusPrefix(text: string): { focus: ParsedLoomFocus | null; body: string } {
  const match = DESIGNPOD_FOCUS_PREFIX_RE.exec(text);
  if (!match) {
    return { focus: null, body: text };
  }
  const projectTitle = (match[1] ?? "").trim();
  const projectId = (match[2] ?? "").trim();
  if (!projectTitle || !projectId) {
    return { focus: null, body: text };
  }
  const rawFilePath = match[3]?.trim();
  const fileLabel = rawFilePath ? formatLoomFocusFileLabel(rawFilePath) : undefined;
  const focus: ParsedLoomFocus = {
    projectTitle,
    projectId,
    ...(rawFilePath ? { filePath: rawFilePath } : {}),
    ...(fileLabel ? { fileLabel } : {}),
    label: fileLabel ? `${projectTitle} · ${fileLabel}` : projectTitle,
  };
  return {
    focus,
    body: text.slice(match[0].length),
  };
}

export function stripLoomFocusPrefix(text: string): string {
  return parseLoomFocusPrefix(text).body;
}
