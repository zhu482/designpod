const TRAILING_PARENTHETICAL_RE = /(?:\s*[（(][^()（）]*[）)])+\s*$/u;
const LAST_PARENTHETICAL_CAPTURE_RE = /[（(]([^()（）]+)[）)]\s*$/u;

/**
 * Strips trailing parenthetical annotations (e.g. `(Codex CLI)`, `(Grok CLI)`, `(火山方舟)`,
 * `(OpenRouter)`, `(官方)`) from model display names so triggers and pickers show clean names.
 */
export function formatCleanModelLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "";
  const cleaned = trimmed.replace(TRAILING_PARENTHETICAL_RE, "").trim();
  return cleaned || trimmed;
}

/**
 * Extracts the trailing parenthetical channel hint (e.g. `Codex CLI`, `OpenRouter`, `FAL`)
 * when a list needs subtle disambiguation between duplicate cleaned model names.
 */
export function extractModelLabelChannel(label: string): string | undefined {
  const match = label.trim().match(LAST_PARENTHETICAL_CAPTURE_RE);
  const inner = match?.[1]?.trim();
  return inner || undefined;
}
