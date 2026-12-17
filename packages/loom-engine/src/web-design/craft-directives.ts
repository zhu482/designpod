import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyWebEntryChannel } from "./l1-entry-router.js";

const WEB_DESIGN_REFS_REL = join("skills", "dp-web-design", "references");
const APP_DESIGN_REFS_REL = join("skills", "dp-app-design", "references");
const APP_DESIGN_COMPONENTS_REL = join("skills", "dp-app-design", "components");
const HTML_CRAFT_CORE_FILE = "html-craft-core.md";
const WEB_ENGINEERING_FLOOR_FILE = "web-engineering-floor.md";
const APP_CRAFT_CORE_FILE = "app-craft-core.md";
const APP_PRESETS_CSS_FILE = "presets.css";
const PLAY_TACTILE_FILE = "play-and-tactile-interaction.md";

const PLAY_TACTILE_INTENT_RE =
  /(?:小游戏|抽奖|扭蛋|转盘|盲盒|开箱|刮刮乐|打卡养成|养成游戏|旋钮|拉杆|摇杆|合成器|鼓机|交互玩具|街机|mini-?game|gacha|slot\s*machine|lottery\s*wheel|tactile\s*(?:knob|lever|toy|synth)|arcade|playable\s*game)/i;

interface CachedFileEntry {
  readonly mtimeMs: number;
  readonly content: string;
}

const fileCache = new Map<string, CachedFileEntry>();
let resolvedRefsDirCache: string | null | undefined;
let resolvedAppRefsDirCache: string | null | undefined;
let resolvedAppComponentsDirCache: string | null | undefined;

/**
 * Resolves a skill's `references/` directory across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
function resolveSkillReferencesDir(relPath: string, explicitStartDir?: string): string | undefined {
  const startDirs = explicitStartDir
    ? [explicitStartDir]
    : [dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of startDirs) {
    let cur = resolve(start);
    for (let i = 0; i < 8; i += 1) {
      const candidate = join(cur, relPath);
      if (existsSync(candidate)) {
        return candidate;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return undefined;
}

/**
 * Resolves `skills/dp-web-design/references` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveWebDesignReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedRefsDirCache !== undefined) {
    return resolvedRefsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(WEB_DESIGN_REFS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedRefsDirCache = found ?? null;
  return found;
}

/**
 * Resolves `skills/dp-app-design/references` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveAppDesignReferencesDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedAppRefsDirCache !== undefined) {
    return resolvedAppRefsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(APP_DESIGN_REFS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedAppRefsDirCache = found ?? null;
  return found;
}

/**
 * Resolves `skills/dp-app-design/components` across local dev workspaces, Vitest runs,
 * and packaged Electron `odb-server/` bundles.
 */
export function resolveAppDesignComponentsDir(explicitStartDir?: string): string | undefined {
  if (!explicitStartDir && resolvedAppComponentsDirCache !== undefined) {
    return resolvedAppComponentsDirCache ?? undefined;
  }
  const found = resolveSkillReferencesDir(APP_DESIGN_COMPONENTS_REL, explicitStartDir);
  if (!explicitStartDir) resolvedAppComponentsDirCache = found ?? null;
  return found;
}

/**
 * Loads a Markdown handbook from `skills/dp-web-design/references/` with an `mtimeMs`-keyed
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
 * Loads the slim, conflict-free engineering & CJK floor (`skills/dp-web-design/references/web-engineering-floor.md`)
 * shared across both Route A (full v6 DESIGN.md) and Route B (visual/image fallback) without overriding
 * layout skeletons or native motion scripts.
 */
export function loadWebEngineeringFloorDirective(refsDirOverride?: string): string | undefined {
  return loadWebCraftReferenceMarkdown(WEB_ENGINEERING_FLOOR_FILE, refsDirOverride);
}

/**
 * Loads the legacy full HTML craft core (`skills/dp-web-design/references/html-craft-core.md`).
 */
export function loadHtmlCraftCoreDirective(refsDirOverride?: string): string | undefined {
  return loadWebCraftReferenceMarkdown(HTML_CRAFT_CORE_FILE, refsDirOverride);
}

/**
 * Loads the software/App UI craft core (`skills/dp-app-design/references/app-craft-core.md`).
 */
export function loadAppCraftCoreDirective(refsDirOverride?: string): string | undefined {
  const refsDir = refsDirOverride ?? resolveAppDesignReferencesDir();
  if (!refsDir) return undefined;
  return loadWebCraftReferenceMarkdown(APP_CRAFT_CORE_FILE, refsDir);
}

/**
 * Loads the official 8-style App UI token presets (`skills/dp-app-design/components/presets.css`)
 * so both Agent and Canvas Card generators inherit consistent surface tokens without tool reads.
 */
export function loadAppComponentPresetsCss(componentsDirOverride?: string): string | undefined {
  const dir = componentsDirOverride ?? resolveAppDesignComponentsDir();
  if (!dir) return undefined;
  return loadWebCraftReferenceMarkdown(APP_PRESETS_CSS_FILE, dir);
}

/**
 * Returns true when the prompt targets a software/App/dashboard/mobile workbench UI
 * rather than a marketing landing page or brand website.
 */
export function shouldAttachAppUiCraft(prompt: string, title?: string): boolean {
  return classifyWebEntryChannel(prompt, title).isAppUi;
}

/**
 * Returns true when the prompt requests a tactile playable experience (mini-game, gacha,
 * lottery wheel, knob/lever/synth toy) that benefits from the specialized play handbook.
 */
export function shouldAttachPlayTactileCraft(prompt: string, title?: string): boolean {
  return PLAY_TACTILE_INTENT_RE.test(`${title ?? ""}\n${prompt}`);
}

/**
 * Loads optional specialized craft handbooks on demand (e.g. App UI craft or tactile play) so normal
 * brand/landing pages pay zero extra context tokens while App or game requests get full craft rules.
 */
export function loadOptionalWebCraftAddons(
  prompt: string,
  title?: string,
  refsDirOverride?: string,
  options?: { readonly skipAppCraft?: boolean },
): string | undefined {
  const addons: string[] = [];
  if (!options?.skipAppCraft && shouldAttachAppUiCraft(prompt, title)) {
    const appDoc = loadAppCraftCoreDirective(refsDirOverride);
    if (appDoc) {
      addons.push(
        `[软件与 App UI 专项工艺核心（自动按需挂载自 skills/dp-app-design/references/${APP_CRAFT_CORE_FILE}）]\n${appDoc}`,
      );
    }
  }
  if (shouldAttachPlayTactileCraft(prompt, title)) {
    const playDoc = loadWebCraftReferenceMarkdown(PLAY_TACTILE_FILE, refsDirOverride);
    if (playDoc) {
      addons.push(
        `[专项玩法与强手感操控手册（自动按需挂载自 skills/dp-web-design/references/${PLAY_TACTILE_FILE}）]\n${playDoc}`,
      );
    }
  }
  return addons.length > 0 ? addons.join("\n\n") : undefined;
}

/**
 * Composes static system instructions for dedicated HTML webpage generator sub-models.
 * Mounts the slim, conflict-free `web-engineering-floor.md` (~1.5KB) in the static prefix so
 * Prompt Cache stays hot while Route A (full v6 DESIGN.md) and Route B (visual/image fallback)
 * orchestrate layout skeletons and motion dynamically in L3 without clashing.
 */
export function buildWebpageGeneratorInstructions(
  baseInstructions: string,
  refsDirOverride?: string,
): string {
  const floor =
    loadWebEngineeringFloorDirective(refsDirOverride) ??
    loadHtmlCraftCoreDirective(refsDirOverride);
  if (!floor) return baseInstructions;
  return `${baseInstructions}\n\n${floor}`;
}

/**
 * Composes static system instructions for dedicated Software / App UI generator sub-models.
 * Deliberately mounts `app-craft-core.md` INSTEAD of long-form marketing `html-craft-core.md`
 * so website rules (e.g. `>= 14px` minimum micro-meta, no muted captions) never bloat App UI
 * ticks, units, timestamps, or optical glass/aurora surfaces.
 */
export function buildAppGeneratorInstructions(
  baseInstructions: string,
  refsDirOverride?: string,
): string {
  const appCore = loadAppCraftCoreDirective(refsDirOverride);
  const presetsCss = refsDirOverride ? undefined : loadAppComponentPresetsCss();
  const parts = [baseInstructions];
  if (appCore) parts.push(appCore);
  if (presetsCss) {
    parts.push(
      `[官方 8 套应用视觉风格令牌预设（自动挂载自 skills/dp-app-design/components/${APP_PRESETS_CSS_FILE}；未绑定项目 DESIGN.md 时按需直接选用对应 data-preset 令牌）]\n\`\`\`css\n${presetsCss}\n\`\`\``,
    );
  }
  return parts.join("\n\n");
}
