import fs from "node:fs";
import path from "node:path";

export const NSFW_SCORE_THRESHOLD = 0.5;

const EN =
  /\b(nude|nudes|nudity|nsfw|naked|topless|bottomless|nipples?|areola|erotic|erotica|sexy|sexual|lingerie|boudoir|porn\w*|hentai|bdsm|fetish|genitals?|undress(ed|ing)?|see-?through)\b/i;
const ZH = /(裸|色情|性感|情色|露点|走光|内衣|比基尼|成人内容|涩图|黄图|诱惑|胸部|乳)/;

export function isNsfwText(...parts: Array<string | null | undefined | readonly string[]>): boolean {
  for (const p of parts) {
    if (!p) continue;
    const s = typeof p === "string" ? p : p.join(" ");
    if (EN.test(s) || ZH.test(s)) return true;
  }
  return false;
}

export interface SafetySettings {
  showSensitive: boolean;
  hidden: string[];
}

export function safetyPath(inspirationDir: string): string {
  return path.join(inspirationDir, "safety.json");
}

export function loadSafety(inspirationDir: string | undefined): SafetySettings {
  if (!inspirationDir) return { showSensitive: false, hidden: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(safetyPath(inspirationDir), "utf8")) as Partial<SafetySettings>;
    return {
      showSensitive: raw.showSensitive === true,
      hidden: Array.isArray(raw.hidden)
        ? raw.hidden.filter((x): x is string => typeof x === "string").slice(0, 5000)
        : [],
    };
  } catch {
    return { showSensitive: false, hidden: [] };
  }
}

export function saveSafety(inspirationDir: string, s: SafetySettings): SafetySettings {
  const file = safetyPath(inspirationDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out: SafetySettings = { showSensitive: !!s.showSensitive, hidden: [...new Set(s.hidden)].slice(-5000) };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, ...out }, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return out;
}
