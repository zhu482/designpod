const HTML_FENCE_LANGUAGES = new Set(["html", "htm", "html-preview"]);
const FULL_DOCUMENT_RE = /<!doctype\s+html|<html[\s>]/i;
const STRUCTURAL_HTML_TAG_RE =
  /<(?:style|section|main|article|header|footer|nav|form|table|canvas|svg|div|button|ul|ol|figure)\b[^>]*>/i;
const CLOSING_HTML_TAG_RE = /<\/[a-z][a-z0-9-]*>/i;
const MIN_PREVIEWABLE_LENGTH = 40;

/** Returns true when a fenced code block language tag denotes HTML preview content. */
export function isHtmlPreviewFence(language: string): boolean {
  return HTML_FENCE_LANGUAGES.has(language.trim().toLowerCase());
}

/**
 * Only promote real self-contained HTML snippets/documents into a live preview frame,
 * keeping tiny inline documentation examples (like `<div>hello</div>`) as readable code blocks.
 */
export function isPreviewableHtmlDocument(source: string): boolean {
  const trimmed = source.trim();
  if (trimmed.length < MIN_PREVIEWABLE_LENGTH) return false;
  if (FULL_DOCUMENT_RE.test(trimmed)) return true;
  return STRUCTURAL_HTML_TAG_RE.test(trimmed) && CLOSING_HTML_TAG_RE.test(trimmed);
}

/** Wraps partial HTML fragments in a clean standalone HTML5 document for sandboxed iframe `srcDoc`. */
export function buildPreviewSrcDoc(source: string): string {
  const trimmed = source.trim();
  if (FULL_DOCUMENT_RE.test(trimmed)) return source;
  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<style>",
    'html,body{margin:0;padding:16px;box-sizing:border-box;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#141518;background:#ffffff;overflow-x:hidden;}',
    "*,*::before,*::after{box-sizing:border-box;}",
    "</style>",
    "</head>",
    "<body>",
    source,
    "</body>",
    "</html>",
  ].join("\n");
}
