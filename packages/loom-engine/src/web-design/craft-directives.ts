import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB_DESIGN_REFS_REL = join("skills", "loom-web-design", "references");
const HTML_CRAFT_CORE_FILE = "html-craft-core.md";
const PLAY_TACTILE_FILE = "play-and-tactile-interaction.md";

const PLAY_TACTILE_INTENT_RE =
  /(?:小游戏|抽奖|扭蛋|转盘|盲盒|开箱|刮刮乐|打卡养成|养成游戏|旋钮|拉杆|摇杆|合成器|鼓机|交互玩具|街机|mini-?game|gacha|slot\s*machine|lottery\s*wheel|tactile\s*(?:knob|lever|toy|synth)|arcade|playable\s*game)/i;

interface CachedFileEntry {
  readonly mtimeMs: number;
  readonly content: string;
}

const fileCache = new Map<string, CachedFileEntry>();
let resolvedRefsDirCache: string | null | undefined;

/**
 * Resolves `skills/loom-web-design/references` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveWebDesignReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedRefsDirCache !== undefined) {
    return resolvedRefsDirCache ?? undefined;
  }
  const startDirs = explicitStartDir
    ? [explicitStartDir]
    : [dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of startDirs) {
    let cur = resolve(start);
    for (let i = 0; i < 8; i += 1) {
      const candidate = join(cur, WEB_DESIGN_REFS_REL);
      if (existsSync(candidate)) {
        if (!explicitStartDir) resolvedRefsDirCache = candidate;
        return candidate;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  if (!explicitStartDir) resolvedRefsDirCache = null;
  return undefined;
}

/**
 * Loads a Markdown handbook from `skills/loom-web-design/references/` with an `mtimeMs`-keyed
 * cache so runtime reads are instant while live edits to the Skill take effect immediately
 * without restarting the server.
 */
export function loadWebCraftReferenceMarkdown(
  filename: string,
  refsDirOverride?: string,
): string | undefined {
  const refsDir = refsDirOverride ?? resolveWebDesignReferencesDir();
  if (!refsDir) return undefined;
  const absPath = join(refsDir, filename);
  try {
    const stat = statSync(absPath);
    if (!stat.isFile()) return undefined;
    const cached = fileCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.content;
    }
    const content = readFileSync(absPath, "utf8").trim();
    if (!content) return undefined;
    fileCache.set(absPath, { mtimeMs: stat.mtimeMs, content });
    return content;
  } catch {
    return undefined;
  }
}

/**
 * Loads the single-source-of-truth HTML craft core (`skills/loom-web-design/references/html-craft-core.md`)
 * shared across main chat skill, `loom_generate_artifact`, and canvas background HTML jobs.
 */
export function loadHtmlCraftCoreDirective(refsDirOverride?: string): string | undefined {
  return loadWebCraftReferenceMarkdown(HTML_CRAFT_CORE_FILE, refsDirOverride);
}

/**
 * Returns true when the prompt requests a tactile playable experience (mini-game, gacha,
 * lottery wheel, knob/lever/synth toy) that benefits from the specialized play handbook.
 */
export function shouldAttachPlayTactileCraft(prompt: string, title?: string): boolean {
  return PLAY_TACTILE_INTENT_RE.test(`${title ?? ""}\n${prompt}`);
}

/**
 * Loads optional specialized craft handbooks on demand (e.g. tactile play handbook) so normal
 * brand/SaaS pages pay zero extra context tokens while game/toy requests get full craft rules.
 */
export function loadOptionalWebCraftAddons(
  prompt: string,
  title?: string,
  refsDirOverride?: string,
): string | undefined {
  if (!shouldAttachPlayTactileCraft(prompt, title)) return undefined;
  const playDoc = loadWebCraftReferenceMarkdown(PLAY_TACTILE_FILE, refsDirOverride);
  if (!playDoc) return undefined;
  return `[专项玩法与强手感操控手册（自动按需挂载自 skills/loom-web-design/references/${PLAY_TACTILE_FILE}）]\n${playDoc}`;
}

/**
 * Composes static system instructions for dedicated HTML webpage generator sub-models.
 * Keeping `html-craft-core.md` inside the static prefix preserves Prompt Cache hits
 * while eliminating drift between Skill docs and code generation.
 */
export function buildWebpageGeneratorInstructions(
  baseInstructions: string,
  refsDirOverride?: string,
): string {
  const craftCore = loadHtmlCraftCoreDirective(refsDirOverride);
  if (!craftCore) return baseInstructions;
  return `${baseInstructions}\n\n${craftCore}`;
}
