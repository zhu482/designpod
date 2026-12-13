/**
 * Node 24 zero-dependency deterministic verifier for Loom `interface-design` software UIs.
 *
 * Usage:
 *   node <skill-root>/scripts/verify-app.ts check-spec <app-spec.json> [--json]
 *   node <skill-root>/scripts/verify-app.ts <target.html> [--spec <app-spec.json>] [--tokens <tokens.css>] [--baseline <before.html>] [--authorized-views <v1,v2>] [--browser] [--screenshots-dir <dir>] [--receipt <file.json>] [--json]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type VerifySeverity = 'P0' | 'P1';

export interface VerifyFinding {
  severity: VerifySeverity;
  id: string;
  message: string;
  fix: string;
  snippet?: string;
}

export interface VerifyDiffSummary {
  changedLines: number;
  structureChanged: boolean;
  scriptChanged: boolean;
}

export interface BrowserViewportCheck {
  width: number;
  height: number;
  scrollWidth: number;
  clientWidth: number;
  horizontalOverflow: boolean;
  screenshot?: string;
}

export interface BrowserVerifyResult {
  status: 'passed' | 'failed' | 'skipped';
  reason?: string;
  consoleErrors: string[];
  pageErrors: string[];
  probedControls: string[];
  desktop?: BrowserViewportCheck;
  desktopDrawer?: { screenshot?: string };
  mobile?: BrowserViewportCheck;
}

export interface ComponentRegistryEntry {
  id: string;
  category: string;
  zhName?: string;
  shadcnEquivalent?: string;
  variants: string[];
  slots: string[];
  densities?: string[];
  a11y?: string;
  tokensUsed?: string[];
}

export interface ComponentRegistry {
  schemaVersion: number;
  tokenContract: string;
  components: ComponentRegistryEntry[];
}

export interface AppSpecView {
  id: string;
  label: string;
  pattern: string;
}

export interface AppSpec {
  name: string;
  density: 'compact' | 'comfortable';
  views: AppSpecView[];
  entity: {
    name: string;
    fields: string[];
    statusEnum: string[];
  };
  actions: {
    primaryCta: string;
    destructive: Array<{
      action: string;
      guard: 'confirm-modal' | 'undo-toast';
    }>;
  };
  states: {
    populated: string;
    empty: string;
    loading: string;
    error: string;
  };
  components: {
    standard: Array<{ component: string; variants?: string[] }>;
    custom: Array<{ name: string; reason: string }>;
  };
}

export interface VerifyInventorySummary {
  present: boolean;
  density?: string;
  declaredStandard: string[];
  declaredCustom: string[];
  renderedComponents: string[];
  reconciled: boolean;
}

export interface VerifyFingerprints {
  htmlSha256: string;
  tokensSha256?: string;
  specSha256?: string;
  viewDigests: Record<string, string>;
}

export interface VerifyReport {
  ok: boolean;
  target?: string;
  summary: {
    p0Count: number;
    p1Count: number;
    tokenCheckedCount: number;
    browserStatus: 'not_requested' | 'passed' | 'failed' | 'skipped';
  };
  findings: VerifyFinding[];
  inventory?: VerifyInventorySummary;
  fingerprints?: VerifyFingerprints;
  diff?: VerifyDiffSummary;
  browser?: BrowserVerifyResult;
}

export interface VerifyOptions {
  tokensCss?: string;
  baselineHtml?: string;
  appSpec?: unknown;
  appSpecRaw?: string;
  authorizedViews?: string[];
  registry?: ComponentRegistry;
}

const PURPLE_HEXES = [
  '#a855f7', '#9333ea', '#7c3aed', '#6d28d9', '#581c87',
  '#8b5cf6', '#a78bfa', '#c4b5fd', '#ddd6fe', '#ede9fe',
  '#6366f1', '#4f46e5', '#4338ca', '#3730a3', '#312e81',
  '#818cf8', '#a5b4fc', '#c7d2fe', '#e0e7ff', '#eef2ff',
];

const BLUE_STOPS = [
  '#3b82f6', '#2563eb', '#1d4ed8', '#1e40af', '#1e3a8a', '#60a5fa',
  '#0ea5e9', '#0284c7', '#0369a1', '#38bdf8', 'blue',
];

const CYAN_STOPS = [
  '#06b6d4', '#0891b2', '#0e7490', '#155e75', '#22d3ee', '#67e8f9', 'cyan',
];

const UI_EMOJIS = ['✨', '🚀', '🎯', '⚡', '🔥', '💡', '📊', '🔒', '📁', '✅', '⭐', '🏆', '🎨'];

const FILLER_AND_UNWIRED_PATTERNS: RegExp[] = [
  /\blorem\s+ipsum\b/i,
  /\bplaceholder\s+text\b/i,
  /\bdemo\s+only\b/i,
  /\bnot\s+(?:yet\s+)?implemented\b/i,
  /按钮未接入/,
  /仅作示例/,
  /示例数据/,
];

let cachedDefaultRegistry: ComponentRegistry | null = null;

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Load the bundled 16-primitive component registry JSON asynchronously.
 */
export async function loadComponentRegistry(
  registryPath = path.resolve(new URL('../components/registry.json', import.meta.url).pathname),
): Promise<ComponentRegistry> {
  const raw = await readFile(registryPath, 'utf8');
  return JSON.parse(raw) as ComponentRegistry;
}

function getDefaultRegistrySync(): ComponentRegistry | null {
  if (cachedDefaultRegistry) return cachedDefaultRegistry;
  try {
    const registryPath = path.resolve(
      new URL('../components/registry.json', import.meta.url).pathname,
    );
    cachedDefaultRegistry = JSON.parse(readFileSync(registryPath, 'utf8')) as ComponentRegistry;
    return cachedDefaultRegistry;
  } catch {
    return null;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clip(value: string, max = 140): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function normalizeCssValue(value: string): string {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .toLowerCase();
}

function extractCssFromHtml(html: string): string {
  const blocks: string[] = [];
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    blocks.push(m[1] ?? '');
  }
  return blocks.join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractScriptsFromHtml(html: string): string {
  const blocks: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (/\btype\s*=\s*["']application\/json["']/i.test(attrs)) continue;
    blocks.push(m[2] ?? '');
  }
  return blocks.join('\n');
}

function extractInventoryScriptRaw(html: string): string | null {
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] ?? '';
    if (/\bid\s*=\s*(?:"loom-component-inventory"|'loom-component-inventory'|loom-component-inventory\b)/i.test(attrs)) {
      return (m[2] ?? '').trim();
    }
  }
  return null;
}

function stripScriptAndStyle(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

function extractRootRuleBodies(cssText: string): string[] {
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const bodies: string[] = [];
  const rootSelectorRe = /(^|[},;\s]):root(?:\[[^\]]*\])?(?=\s*\{)/g;
  let match: RegExpExecArray | null;
  while ((match = rootSelectorRe.exec(clean)) !== null) {
    const braceStart = clean.indexOf('{', match.index);
    if (braceStart < 0) continue;
    let depth = 0;
    let end = -1;
    for (let i = braceStart; i < clean.length; i++) {
      const ch = clean[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end > braceStart) {
      bodies.push(clean.slice(braceStart + 1, end));
    }
  }
  return bodies;
}

/**
 * Parse top-level CSS custom properties from `:root { ... }` blocks.
 */
export function parseRootTokens(cssText: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const body of extractRootRuleBodies(cssText)) {
    for (const decl of body.split(';')) {
      const colonIdx = decl.indexOf(':');
      if (colonIdx <= 0) continue;
      const prop = decl.slice(0, colonIdx).trim();
      if (!prop.startsWith('--')) continue;
      const value = decl.slice(colonIdx + 1).trim();
      if (value) tokens[prop] = value;
    }
  }
  return tokens;
}

function detectGradients(cssAndHtml: string): string | null {
  for (const hex of PURPLE_HEXES) {
    const re = new RegExp(`linear-gradient\\([^)]*${escapeRegExp(hex)}[^)]*\\)`, 'i');
    const m = re.exec(cssAndHtml);
    if (m) return m[0];
  }
  const kwMatch = /linear-gradient\([^)]*\b(purple|violet)\b[^)]*\)/i.exec(cssAndHtml);
  if (kwMatch) return kwMatch[0];

  for (const m of cssAndHtml.matchAll(/linear-gradient\(([^)]*)\)/gi)) {
    const inside = (m[1] ?? '').toLowerCase();
    const hasBlue = BLUE_STOPS.some((s) =>
      s === 'blue' ? /\bblue\b/.test(inside) : inside.includes(s),
    );
    const hasCyan = CYAN_STOPS.some((s) =>
      s === 'cyan' ? /\bcyan\b/.test(inside) : inside.includes(s),
    );
    if (hasBlue && hasCyan) return m[0];
  }
  return null;
}

function computeLineDiff(before: string, after: string): VerifyDiffSummary {
  const beforeLines = before.split(/\r?\n/);
  const afterLines = after.split(/\r?\n/);
  const maxLen = Math.max(beforeLines.length, afterLines.length);
  let changedLines = 0;
  for (let i = 0; i < maxLen; i++) {
    if (beforeLines[i] !== afterLines[i]) changedLines += 1;
  }
  const structureBefore = stripScriptAndStyle(before).replace(/>[^<]+</g, '><').replace(/\s+/g, ' ');
  const structureAfter = stripScriptAndStyle(after).replace(/>[^<]+</g, '><').replace(/\s+/g, ' ');
  const scriptBefore = extractScriptsFromHtml(before).trim();
  const scriptAfter = extractScriptsFromHtml(after).trim();
  return {
    changedLines,
    structureChanged: structureBefore !== structureAfter,
    scriptChanged: scriptBefore !== scriptAfter,
  };
}

/**
 * Extract balanced element hashes keyed by `data-view-panel="<id>"`.
 */
export function extractViewPanelDigests(markupOnly: string): Record<string, string> {
  const digests: Record<string, string> = {};
  const openRe = /<([a-z0-9-]+)\b[^>]*\bdata-view-panel\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(markupOnly)) !== null) {
    const tagName = m[1]!;
    const viewId = (m[2] ?? m[3] ?? '').trim();
    if (!viewId) continue;

    const startIdx = m.index;
    const tagTokenRe = new RegExp(`<(\\/)?${escapeRegExp(tagName)}\\b[^>]*>`, 'gi');
    tagTokenRe.lastIndex = startIdx;
    let depth = 0;
    let endIdx = markupOnly.length;
    let t: RegExpExecArray | null;
    while ((t = tagTokenRe.exec(markupOnly)) !== null) {
      const isClose = Boolean(t[1]);
      const selfClosing = !isClose && /\/>\s*$/.test(t[0]);
      if (isClose) {
        depth -= 1;
        if (depth <= 0) {
          endIdx = t.index + t[0].length;
          break;
        }
      } else if (!selfClosing) {
        depth += 1;
      }
    }
    const block = markupOnly.slice(startIdx, endIdx).replace(/\s+/g, ' ').trim();
    digests[viewId] = sha256(block);
  }
  return digests;
}

/**
 * Validate a pre-code AppSpec JSON structure against B2B discipline & component registry.
 */
export function validateAppSpec(
  rawSpec: unknown,
  registry: ComponentRegistry | null = getDefaultRegistrySync(),
): { ok: boolean; findings: VerifyFinding[]; spec?: AppSpec } {
  const findings: VerifyFinding[] = [];
  if (typeof rawSpec !== 'object' || rawSpec === null || Array.isArray(rawSpec)) {
    findings.push({
      severity: 'P0',
      id: 'invalid-app-spec',
      message: 'AppSpec must be a non-null JSON object.',
      fix: 'Author app-spec.json following references/app-spec-and-verification.md.',
    });
    return { ok: false, findings };
  }

  const s = rawSpec as Record<string, unknown>;
  if (typeof s.name !== 'string' || s.name.trim().length === 0) {
    findings.push({
      severity: 'P0',
      id: 'invalid-app-spec',
      message: 'AppSpec `name` must be a non-empty string.',
      fix: 'Set `name` to the concrete product/console title.',
    });
  }
  if (s.density !== 'compact' && s.density !== 'comfortable') {
    findings.push({
      severity: 'P0',
      id: 'invalid-app-spec',
      message: 'AppSpec `density` must be `"compact"` or `"comfortable"`.',
      fix: 'Pick `"compact"` for consoles/ops tools or `"comfortable"` for general SaaS.',
    });
  }

  // Views
  const viewIds = new Set<string>();
  if (!Array.isArray(s.views) || s.views.length === 0) {
    findings.push({
      severity: 'P0',
      id: 'invalid-app-spec',
      message: 'AppSpec `views` must list at least one concrete domain view.',
      fix: 'Add `{ "id": "...", "label": "...", "pattern": "..." }` entries to `views`.',
    });
  } else {
    for (const v of s.views) {
      if (
        typeof v !== 'object' ||
        v === null ||
        typeof (v as Record<string, unknown>).id !== 'string' ||
        typeof (v as Record<string, unknown>).label !== 'string' ||
        typeof (v as Record<string, unknown>).pattern !== 'string'
      ) {
        findings.push({
          severity: 'P0',
          id: 'invalid-app-spec',
          message: 'Every view entry must include string `id`, `label`, and `pattern`.',
          fix: 'Specify view id, concise domain noun label, and primary view pattern.',
        });
        break;
      }
      const viewObj = v as Record<string, string>;
      const id = viewObj.id.trim();
      const label = viewObj.label.trim();
      if (!id || !label || !viewObj.pattern.trim()) {
        findings.push({
          severity: 'P0',
          id: 'invalid-app-spec',
          message: 'View `id`, `label`, and `pattern` must be non-empty.',
          fix: 'Fill all required fields on every view entry.',
        });
      } else if (viewIds.has(id)) {
        findings.push({
          severity: 'P0',
          id: 'invalid-app-spec',
          message: `Duplicate view id "${id}" in AppSpec.`,
          fix: 'Use distinct ids for every sidebar/navigation view.',
        });
      } else {
        viewIds.add(id);
        if (/^(?:profile|help)$/i.test(label)) {
          findings.push({
            severity: 'P1',
            id: 'generic-view-label',
            message: `Generic nav placeholder label "${label}" in AppSpec views.`,
            fix: 'Name views using domain nouns (e.g., SLA Rules, Release Queue, Billing Ledger).',
          });
        }
      }
    }
  }

  // Entity schema
  const entity = s.entity as Record<string, unknown> | undefined;
  if (
    !entity ||
    typeof entity !== 'object' ||
    typeof entity.name !== 'string' ||
    !entity.name.trim() ||
    !Array.isArray(entity.fields) ||
    entity.fields.length < 4 ||
    !Array.isArray(entity.statusEnum) ||
    entity.statusEnum.length < 2
  ) {
    findings.push({
      severity: 'P0',
      id: 'invalid-app-spec',
      message: 'AppSpec `entity` must define `name`, >= 4 `fields`, and >= 2 `statusEnum` states.',
      fix: 'Specify the concrete business record schema before coding.',
    });
  }

  // Actions & destructive guardrails
  const actions = s.actions as Record<string, unknown> | undefined;
  if (
    !actions ||
    typeof actions !== 'object' ||
    typeof actions.primaryCta !== 'string' ||
    !actions.primaryCta.trim() ||
    !Array.isArray(actions.destructive) ||
    actions.destructive.length === 0
  ) {
    findings.push({
      severity: 'P0',
      id: 'missing-destructive-guard',
      message: 'AppSpec `actions` must declare `primaryCta` and at least one guarded `destructive` action.',
      fix: 'Specify `primaryCta` and destructive guards (`"confirm-modal"` or `"undo-toast"`).',
    });
  } else {
    for (const d of actions.destructive) {
      if (
        typeof d !== 'object' ||
        d === null ||
        typeof (d as Record<string, unknown>).action !== 'string' ||
        ((d as Record<string, unknown>).guard !== 'confirm-modal' &&
          (d as Record<string, unknown>).guard !== 'undo-toast')
      ) {
        findings.push({
          severity: 'P0',
          id: 'missing-destructive-guard',
          message: 'Every destructive action must declare `guard`: `"confirm-modal"` or `"undo-toast"`.',
          fix: 'Guard every delete/reject/revoke action explicitly.',
        });
        break;
      }
    }
  }

  // Four-state coverage plan
  const states = s.states as Record<string, unknown> | undefined;
  const requiredStates = ['populated', 'empty', 'loading', 'error'] as const;
  if (
    !states ||
    typeof states !== 'object' ||
    requiredStates.some((k) => typeof states[k] !== 'string' || String(states[k]).trim().length === 0)
  ) {
    findings.push({
      severity: 'P0',
      id: 'incomplete-state-plan',
      message: 'AppSpec `states` must define non-empty behaviors for `populated`, `empty`, `loading`, and `error`.',
      fix: 'Document all 4 runtime UI states in `states`.',
    });
  }

  // Component plan
  const comps = s.components as Record<string, unknown> | undefined;
  if (
    !comps ||
    typeof comps !== 'object' ||
    !Array.isArray(comps.standard) ||
    comps.standard.length === 0 ||
    !Array.isArray(comps.custom)
  ) {
    findings.push({
      severity: 'P0',
      id: 'invalid-app-spec',
      message: 'AppSpec `components` must provide non-empty `standard` array and `custom` array.',
      fix: 'Declare planned primitives from `components/registry.json` and any bespoke widgets.',
    });
  } else if (registry) {
    const regMap = new Map(registry.components.map((c) => [c.id, c]));
    for (const entry of comps.standard) {
      if (typeof entry !== 'object' || entry === null || typeof (entry as Record<string, unknown>).component !== 'string') {
        findings.push({
          severity: 'P0',
          id: 'invalid-app-spec',
          message: 'Every item in `components.standard` must have a string `component`.',
          fix: 'Use `{"component":"DataTable","variants":["sticky-header"]}`.',
        });
        break;
      }
      const rec = entry as { component: string; variants?: unknown[] };
      const spec = regMap.get(rec.component);
      if (!spec) {
        findings.push({
          severity: 'P0',
          id: 'unknown-standard-component',
          message: `AppSpec lists unknown standard component "${rec.component}".`,
          fix: 'Choose ids from `components/registry.json` or move bespoke widgets to `components.custom`.',
        });
        continue;
      }
      if (Array.isArray(rec.variants)) {
        for (const v of rec.variants) {
          if (typeof v !== 'string' || !spec.variants.includes(v)) {
            findings.push({
              severity: 'P0',
              id: 'unknown-component-variant',
              message: `AppSpec lists unsupported variant "${String(v)}" for "${rec.component}".`,
              fix: `Use allowed variants: ${spec.variants.join(', ')}.`,
            });
          }
        }
      }
    }
    for (const cust of comps.custom) {
      if (
        typeof cust !== 'object' ||
        cust === null ||
        typeof (cust as Record<string, unknown>).name !== 'string' ||
        typeof (cust as Record<string, unknown>).reason !== 'string' ||
        !(cust as Record<string, string>).reason.trim()
      ) {
        findings.push({
          severity: 'P0',
          id: 'invalid-app-spec',
          message: 'Every `components.custom` entry must specify non-empty `name` and `reason`.',
          fix: 'Explain why standard primitives cannot cover the custom widget.',
        });
        break;
      }
    }
  }

  const ok = !findings.some((f) => f.severity === 'P0');
  return {
    ok,
    findings,
    ...(ok ? { spec: rawSpec as AppSpec } : {}),
  };
}

interface ParsedDomComponentInstance {
  component: string;
  variants: string[];
  snippet: string;
}

function extractDomComponentInstances(markupOnly: string): ParsedDomComponentInstance[] {
  const instances: ParsedDomComponentInstance[] = [];
  for (const m of markupOnly.matchAll(/<[a-z0-9-]+\b[^>]*\bdata-component\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi)) {
    const tag = m[0];
    const component = (m[1] ?? m[2] ?? '').trim();
    if (!component) continue;
    const varMatch = /\bdata-variant\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const rawVariants = (varMatch?.[1] ?? varMatch?.[2] ?? '').trim();
    const variants = rawVariants ? rawVariants.split(/\s+/).filter(Boolean) : [];
    instances.push({ component, variants, snippet: clip(tag) });
  }
  return instances;
}

interface ParsedInventory {
  density?: string;
  standard: Array<{ component: string; variants: string[] }>;
  custom: Array<{ name: string }>;
}

function reconcileComponents(
  rawHtml: string,
  markupOnly: string,
  registry: ComponentRegistry | null,
  findings: VerifyFinding[],
): VerifyInventorySummary {
  const domInstances = extractDomComponentInstances(markupOnly);
  const renderedUnique = Array.from(new Set(domInstances.map((i) => i.component))).sort();
  const inventoryRaw = extractInventoryScriptRaw(rawHtml);

  const registryMap = new Map<string, ComponentRegistryEntry>();
  if (registry) {
    for (const entry of registry.components) {
      registryMap.set(entry.id, entry);
    }
  }

  let parsedInv: ParsedInventory | null = null;
  let hasInventoryError = false;

  if (inventoryRaw !== null) {
    try {
      const parsed = JSON.parse(inventoryRaw) as unknown;
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !Array.isArray((parsed as Record<string, unknown>).standard) ||
        !Array.isArray((parsed as Record<string, unknown>).custom)
      ) {
        hasInventoryError = true;
        findings.push({
          severity: 'P0',
          id: 'invalid-component-inventory',
          message: '#loom-component-inventory must be a JSON object with `standard` and `custom` arrays.',
          fix: 'Declare {"density":"...","standard":[...],"custom":[...]} matching components/CATALOG.md.',
        });
      } else {
        const rec = parsed as Record<string, unknown>;
        const standardEntries: Array<{ component: string; variants: string[] }> = [];
        const customEntries: Array<{ name: string }> = [];

        for (const item of rec.standard as unknown[]) {
          if (typeof item !== 'object' || item === null || typeof (item as Record<string, unknown>).component !== 'string') {
            hasInventoryError = true;
            findings.push({
              severity: 'P0',
              id: 'invalid-component-inventory',
              message: 'Every entry in `standard` must specify a string `component` name.',
              fix: 'Use {"component":"Button","variants":["primary"]} in `standard`.',
            });
            break;
          }
          const entryObj = item as Record<string, unknown>;
          const component = String(entryObj.component).trim();
          const variants = Array.isArray(entryObj.variants)
            ? entryObj.variants.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            : [];
          standardEntries.push({ component, variants });
        }

        for (const item of rec.custom as unknown[]) {
          if (typeof item !== 'object' || item === null || typeof (item as Record<string, unknown>).name !== 'string') {
            hasInventoryError = true;
            findings.push({
              severity: 'P0',
              id: 'invalid-component-inventory',
              message: 'Every entry in `custom` must specify a string `name`.',
              fix: 'Use {"name":"ApprovalTimeline","reason":"..."} in `custom`.',
            });
            break;
          }
          const rawName = String((item as Record<string, unknown>).name).trim();
          if (rawName) customEntries.push({ name: rawName });
        }

        parsedInv = {
          density: typeof rec.density === 'string' ? rec.density : undefined,
          standard: standardEntries,
          custom: customEntries,
        };
      }
    } catch (err) {
      hasInventoryError = true;
      findings.push({
        severity: 'P0',
        id: 'invalid-component-inventory',
        message: `#loom-component-inventory contains invalid JSON: ${err instanceof Error ? err.message : String(err)}.`,
        fix: 'Fix JSON syntax inside <script type="application/json" id="loom-component-inventory">.',
      });
    }
  }

  if (inventoryRaw === null && domInstances.length === 0) {
    findings.push({
      severity: 'P1',
      id: 'missing-component-inventory',
      message: 'No #loom-component-inventory manifest or `data-component` instances found.',
      fix: 'Instantiate controls from components/CATALOG.md with `data-component`/`data-variant` and embed #loom-component-inventory.',
    });
    return {
      present: false,
      declaredStandard: [],
      declaredCustom: [],
      renderedComponents: [],
      reconciled: false,
    };
  }

  if (registryMap.size > 0) {
    for (const inst of domInstances) {
      if (inst.component.startsWith('Custom:')) continue;
      const spec = registryMap.get(inst.component);
      if (!spec) {
        findings.push({
          severity: 'P0',
          id: 'unknown-standard-component',
          message: `DOM element declares unknown standard component "${inst.component}".`,
          fix: 'Use one of the 16 ids from components/registry.json or rename bespoke components to `Custom:<PascalCaseName>`.',
          snippet: inst.snippet,
        });
        continue;
      }
      for (const variant of inst.variants) {
        if (!spec.variants.includes(variant)) {
          findings.push({
            severity: 'P0',
            id: 'unknown-component-variant',
            message: `DOM element "${inst.component}" uses unsupported variant "${variant}" (allowed: ${spec.variants.join(', ')}).`,
            fix: 'Switch `data-variant` to an allowed variant in components/registry.json.',
            snippet: inst.snippet,
          });
        }
      }
    }
  }

  const declaredStandard = parsedInv ? parsedInv.standard.map((s) => s.component) : [];
  const declaredCustom = parsedInv
    ? parsedInv.custom.map((c) => (c.name.startsWith('Custom:') ? c.name : `Custom:${c.name}`))
    : [];

  if (parsedInv && !hasInventoryError) {
    if (registryMap.size > 0) {
      for (const entry of parsedInv.standard) {
        const spec = registryMap.get(entry.component);
        if (!spec) {
          findings.push({
            severity: 'P0',
            id: 'unknown-standard-component',
            message: `Inventory lists unknown standard component "${entry.component}".`,
            fix: 'Move bespoke widgets to `custom[]` (`Custom:<Name>`) or choose an id from components/registry.json.',
          });
          continue;
        }
        for (const variant of entry.variants) {
          if (!spec.variants.includes(variant)) {
            findings.push({
              severity: 'P0',
              id: 'unknown-component-variant',
              message: `Inventory declares unsupported variant "${variant}" for "${entry.component}" (allowed: ${spec.variants.join(', ')}).`,
              fix: 'Update inventory `variants` to match allowed variants in components/registry.json.',
            });
          }
        }
      }
    }

    const declaredAll = new Set<string>([...declaredStandard, ...declaredCustom]);
    const renderedSet = new Set<string>(renderedUnique);

    for (const declared of declaredAll) {
      if (!renderedSet.has(declared)) {
        findings.push({
          severity: 'P0',
          id: 'inventory-dom-mismatch',
          message: `Component "${declared}" is declared in #loom-component-inventory but has no rendered instance in DOM.`,
          fix: 'Render an instance with `data-component="..."` or remove the unused component from #loom-component-inventory.',
        });
      }
    }
    for (const rendered of renderedSet) {
      if (!declaredAll.has(rendered)) {
        findings.push({
          severity: 'P0',
          id: 'inventory-dom-mismatch',
          message: `DOM renders \`data-component="${rendered}"\` but it is missing from #loom-component-inventory.`,
          fix: 'Declare every rendered standard and `Custom:*` component in #loom-component-inventory.',
        });
      }
    }
  } else if (inventoryRaw === null && domInstances.length > 0) {
    findings.push({
      severity: 'P1',
      id: 'missing-component-inventory',
      message: 'DOM uses `data-component` attributes without an embedded #loom-component-inventory manifest.',
      fix: 'Add <script type="application/json" id="loom-component-inventory"> listing all standard and custom components.',
    });
  }

  if (parsedInv || domInstances.length > 0) {
    const renderedSet = new Set(renderedUnique);
    const tableTags = Array.from(markupOnly.matchAll(/<table\b([^>]*)>/gi));
    const dataTableCount = domInstances.filter((i) => i.component === 'DataTable').length;
    if (tableTags.length > 0 && (!renderedSet.has('DataTable') || tableTags.length > dataTableCount)) {
      findings.push({
        severity: 'P1',
        id: 'unregistered-primitive-drift',
        message: 'Raw <table> rendered without a matching `data-component="DataTable"` wrapper.',
        fix: 'Wrap every table in `<div data-component="DataTable" data-variant="sticky-header">`.',
      });
    }
    for (const m of markupOnly.matchAll(/<[a-z0-9-]+\b[^>]*\brole\s*=\s*["'](?:alert)?dialog["'][^>]*>/gi)) {
      const tag = m[0];
      const comp = /\bdata-component\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      if (comp !== 'SlideOverDrawer' && comp !== 'ConfirmModal') {
        findings.push({
          severity: 'P1',
          id: 'unregistered-primitive-drift',
          message: 'Dialog landmark rendered without `data-component="SlideOverDrawer"` or `"ConfirmModal"`.',
          fix: 'Instantiate overlays from SlideOverDrawer or ConfirmModal primitives.',
          snippet: clip(tag),
        });
        break;
      }
    }
  }

  const componentIssueIds = new Set([
    'invalid-component-inventory',
    'unknown-standard-component',
    'unknown-component-variant',
    'inventory-dom-mismatch',
  ]);
  const reconciled =
    parsedInv !== null &&
    !hasInventoryError &&
    !findings.some((f) => componentIssueIds.has(f.id));

  return {
    present: inventoryRaw !== null,
    ...(parsedInv?.density ? { density: parsedInv.density } : {}),
    declaredStandard: Array.from(new Set(declaredStandard)).sort(),
    declaredCustom: Array.from(new Set(declaredCustom)).sort(),
    renderedComponents: renderedUnique,
    reconciled,
  };
}

/**
 * Run deterministic Layer-1 static, spec cross-check, view lock, and component reconciliation gates.
 */
export function verifyAppHtml(rawHtml: string, options: VerifyOptions = {}): VerifyReport {
  const findings: VerifyFinding[] = [];
  let tokenCheckedCount = 0;

  if (typeof rawHtml !== 'string' || !/<body\b/i.test(rawHtml)) {
    findings.push({
      severity: 'P0',
      id: 'invalid-html',
      message: 'Target file is empty or missing a <body> element.',
      fix: 'Deliver a complete HTML document containing <html>, <head>, and <body>.',
    });
    return {
      ok: false,
      summary: { p0Count: 1, p1Count: 0, tokenCheckedCount: 0, browserStatus: 'not_requested' },
      findings,
    };
  }

  const htmlNoComments = rawHtml.replace(/<!--[\s\S]*?-->/g, '');
  const css = extractCssFromHtml(htmlNoComments);
  const scripts = extractScriptsFromHtml(htmlNoComments);
  const markupOnly = stripScriptAndStyle(rawHtml);
  const registry = options.registry ?? getDefaultRegistrySync();
  const viewDigests = extractViewPanelDigests(markupOnly);

  // 1. Software surface attribute advisory
  const hasSoftwareAttr =
    /<(?:html|body)\b[^>]*\bdata-ui-surface\s*=\s*(?:"software-app"|'software-app'|software-app\b)/i.test(
      htmlNoComments,
    );
  if (!hasSoftwareAttr) {
    findings.push({
      severity: 'P1',
      id: 'missing-software-surface-attr',
      message: 'Missing data-ui-surface="software-app" on <html> or <body>.',
      fix: 'Add data-ui-surface="software-app" to <html> so product sans headings do not trip marketing serif checks.',
    });
  }

  // 2. Design token fidelity against tokens.css
  if (options.tokensCss && options.tokensCss.trim().length > 0) {
    const expectedTokens = parseRootTokens(options.tokensCss);
    const actualTokens = parseRootTokens(css);
    const entries = Object.entries(expectedTokens);
    tokenCheckedCount = entries.length;
    for (const [prop, expectedVal] of entries) {
      const actualVal = actualTokens[prop];
      if (actualVal === undefined) {
        findings.push({
          severity: 'P0',
          id: 'token-missing',
          message: `Active design system token ${prop} (${expectedVal}) is missing from :root.`,
          fix: 'Paste the active design system :root block verbatim inside the first <style>.',
          snippet: `${prop}: ${expectedVal}`,
        });
      } else if (normalizeCssValue(actualVal) !== normalizeCssValue(expectedVal)) {
        findings.push({
          severity: 'P0',
          id: 'token-drift',
          message: `Token ${prop} drifted from "${expectedVal}" to "${actualVal}".`,
          fix: 'Restore the brand token value verbatim in :root; derive extra states in a separate rule.',
          snippet: `${prop}: ${actualVal}`,
        });
      }
    }
  }

  // 3. Component Registry & Inventory reconciliation
  const inventory = reconcileComponents(rawHtml, markupOnly, registry, findings);

  // 4. AppSpec pre-code blueprint cross-check (if provided)
  if (options.appSpec !== undefined) {
    const specCheck = validateAppSpec(options.appSpec, registry);
    findings.push(...specCheck.findings);
    if (specCheck.spec) {
      const spec = specCheck.spec;
      const densityRe = new RegExp(
        `<(?:html|body)\\b[^>]*\\bdata-density\\s*=\\s*(?:"${escapeRegExp(spec.density)}"|'${escapeRegExp(spec.density)}'|${escapeRegExp(spec.density)}\\b)`,
        'i',
      );
      if (!densityRe.test(htmlNoComments)) {
        findings.push({
          severity: 'P0',
          id: 'spec-density-mismatch',
          message: `HTML does not declare data-density="${spec.density}" required by AppSpec.`,
          fix: `Add data-density="${spec.density}" to <html>.`,
        });
      }

      for (const v of spec.views) {
        const idEsc = escapeRegExp(v.id);
        const viewHitRe = new RegExp(
          `\\bdata-(?:view|view-panel|tab)\\s*=\\s*(?:"${idEsc}"|'${idEsc}')`,
          'i',
        );
        if (!viewHitRe.test(markupOnly)) {
          findings.push({
            severity: 'P0',
            id: 'spec-view-missing',
            message: `AppSpec view "${v.id}" (${v.label}) is missing from HTML navigation/panels.`,
            fix: `Render view controls/panel with data-view="${v.id}" and data-view-panel="${v.id}".`,
          });
        }
      }

      if (inventory.present) {
        const specStd = new Set(spec.components.standard.map((c) => c.component));
        const specCust = new Set(
          spec.components.custom.map((c) => (c.name.startsWith('Custom:') ? c.name : `Custom:${c.name}`)),
        );
        const invAll = new Set([...inventory.declaredStandard, ...inventory.declaredCustom]);
        for (const c of [...specStd, ...specCust]) {
          if (!invAll.has(c)) {
            findings.push({
              severity: 'P0',
              id: 'spec-inventory-mismatch',
              message: `Component "${c}" in AppSpec is absent from #loom-component-inventory.`,
              fix: 'Keep AppSpec components and #loom-component-inventory synchronized.',
            });
          }
        }
        for (const c of invAll) {
          if (!specStd.has(c) && !specCust.has(c)) {
            findings.push({
              severity: 'P0',
              id: 'spec-inventory-mismatch',
              message: `Component "${c}" in #loom-component-inventory was not planned in AppSpec.`,
              fix: 'Update AppSpec or remove unplanned component drift.',
            });
          }
        }
      }
    }
  }

  // 5. Prototype leakage, filler copy, and alert() traps
  for (const re of FILLER_AND_UNWIRED_PATTERNS) {
    const m = re.exec(markupOnly);
    if (m) {
      findings.push({
        severity: 'P0',
        id: 'filler-or-unwired-copy',
        message: `Found placeholder or prototype-leakage copy: "${m[0]}".`,
        fix: 'Replace with realistic domain copy and wire real in-page interaction.',
        snippet: clip(m[0]),
      });
      break;
    }
  }
  const alertMatch = /\b(?:window\.)?alert\s*\([^)]*\)/i.exec(scripts);
  if (alertMatch) {
    findings.push({
      severity: 'P0',
      id: 'filler-or-unwired-copy',
      message: 'Blocking browser alert() found inside <script>.',
      fix: 'Replace alert() with an in-app toast, inline validation message, or confirmation modal.',
      snippet: clip(alertMatch[0]),
    });
  }

  // 6. B2B anti-slop tropes
  const gradHit = detectGradients(css + '\n' + markupOnly);
  if (gradHit) {
    findings.push({
      severity: 'P0',
      id: 'purple-or-trust-gradient',
      message: 'Found a violet/purple or blue→cyan decorative gradient.',
      fix: 'Replace with solid surface/accent tokens from the active palette.',
      snippet: clip(gradHit),
    });
  }

  for (const emoji of UI_EMOJIS) {
    if (!markupOnly.includes(emoji)) continue;
    const emojiRe = new RegExp(
      `<(?:button|h[1-6]|nav|li|th|span\\s+class="[^"]*icon[^"]*")[^>]*>[^<]*${escapeRegExp(emoji)}`,
      'i',
    );
    const m = emojiRe.exec(markupOnly);
    if (m) {
      findings.push({
        severity: 'P0',
        id: 'emoji-ui-icon',
        message: `Emoji "${emoji}" used as a UI chrome icon.`,
        fix: 'Replace UI emojis with crisp inline monoline SVG icons (16–18px).',
        snippet: clip(m[0]),
      });
      break;
    }
  }

  const leftStripeCssRe =
    /\.([a-z0-9_-]*(?:card|tile|kpi|stat|panel|row|item)[a-z0-9_-]*)\s*\{[^}]*border-left\s*:\s*[3-9](?:\.\d+)?px\s+solid\s+[^;]+;[^}]*border-radius\s*:\s*[1-9]/i;
  const leftStripeClassRe =
    /<[a-z0-9]+\b[^>]*class="[^"]*\bborder-l-(?:4|8)\b[^"]*\brounded-[^"]*"[^>]*>/i;
  const stripeCssHit = leftStripeCssRe.exec(css);
  const stripeClassHit = leftStripeClassRe.exec(markupOnly);
  if (stripeCssHit || stripeClassHit) {
    findings.push({
      severity: 'P0',
      id: 'left-stripe-card',
      message: 'Rounded card with thick colored left stripe detected.',
      fix: 'Remove decorative border-left stripes; reserve edge stripes strictly for active alerts or SLA urgency.',
      snippet: clip((stripeCssHit ?? stripeClassHit)![0]),
    });
  }

  if (/\.scrollIntoView\s*\(/i.test(scripts)) {
    findings.push({
      severity: 'P0',
      id: 'scroll-into-view',
      message: 'Element.scrollIntoView() detected — breaks host preview iframe scrolling.',
      fix: 'Use container.scrollTo({ top, behavior: "smooth" }) on the internal scroll container.',
    });
  }

  // 7. B2B architecture, accessibility, and interaction discipline
  const hasMain = /<main\b/i.test(markupOnly) || /role\s*=\s*["']main["']/i.test(markupOnly);
  const hasNav =
    /<(?:nav|aside)\b/i.test(markupOnly) || /role\s*=\s*["']navigation["']/i.test(markupOnly);
  if (!hasMain || !hasNav) {
    findings.push({
      severity: 'P0',
      id: 'missing-app-shell',
      message: `Missing required B2B app shell landmarks (${!hasNav ? '<nav>/<aside>' : ''}${!hasNav && !hasMain ? ' and ' : ''}${!hasMain ? '<main>' : ''}).`,
      fix: 'Wrap navigation in <aside>/<nav> and primary workspace content in <main>.',
    });
  }

  const meaningfulScript = scripts.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  if (meaningfulScript.length < 40) {
    findings.push({
      severity: 'P0',
      id: 'missing-interactive-script',
      message: 'Software app ships without working client-side state/interaction script.',
      fix: 'Wire real client-side state transitions (nav switching, search/filtering, record drawer, form submit, empty/error states).',
    });
  }

  if (/<table\b/i.test(markupOnly) && !/tabular-nums/i.test(css + '\n' + markupOnly)) {
    findings.push({
      severity: 'P1',
      id: 'missing-tabular-nums',
      message: 'Table detected without `font-variant-numeric: tabular-nums` for numeric columns.',
      fix: 'Add `.ui-num, [data-align="right"] { text-align: right; font-variant-numeric: tabular-nums; }` to align numbers cleanly.',
    });
  }

  const hasOverlayMarkup =
    /\b(?:role\s*=\s*["'](?:alert)?dialog["']|aria-modal|drawer|modal)\b/i.test(markupOnly + '\n' + scripts);
  if (hasOverlayMarkup && !/['"]Escape['"]/.test(scripts)) {
    findings.push({
      severity: 'P1',
      id: 'missing-escape-handler',
      message: 'Drawer/modal detected without an Escape key dismissal handler.',
      fix: 'Listen for `keydown` with `event.key === "Escape"` to close active drawers/modals/popovers.',
    });
  }

  if (!/@media\s*\(/i.test(css)) {
    findings.push({
      severity: 'P1',
      id: 'missing-responsive-breakpoint',
      message: 'No `@media` responsive breakpoint rules found in <style>.',
      fix: 'Add `@media (max-width: 1024px)` and `@media (max-width: 768px)` rules to collapse sidebars, stack filters, and avoid overflow.',
    });
  }

  if (!/:focus-visible\b/i.test(css)) {
    findings.push({
      severity: 'P1',
      id: 'missing-focus-visible',
      message: 'No `:focus-visible` keyboard focus ring styles declared.',
      fix: 'Declare clear `:focus-visible` focus rings for interactive controls.',
    });
  }

  for (const m of markupOnly.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const attrs = m[1] ?? '';
    const inner = m[2] ?? '';
    const hasSvg = /<svg\b/i.test(inner);
    const visibleText = inner.replace(/<[^>]+>/g, '').trim();
    const hasAccessibleLabel = /\b(?:aria-label|aria-labelledby|title)\s*=/i.test(attrs);
    if (hasSvg && visibleText.length === 0 && !hasAccessibleLabel) {
      findings.push({
        severity: 'P1',
        id: 'unlabeled-icon-button',
        message: 'Icon-only <button> found without `aria-label` or `title`.',
        fix: 'Add descriptive `aria-label="..."` (and optional `title`) to every icon-only button.',
        snippet: clip(m[0]),
      });
      break;
    }
  }

  const backdropHits = (css.match(/backdrop-filter\s*:/gi) ?? []).length;
  if (backdropHits >= 3) {
    findings.push({
      severity: 'P1',
      id: 'static-glassmorphism',
      message: `Excessive backdrop-filter usage (${backdropHits} occurrences) weakens contrast.`,
      fix: 'Use solid surface tokens for cards/panels and reserve blur for floating overlays if needed.',
    });
  }

  // 8. Local edit diff & unauthorized view drift check
  const diff = options.baselineHtml ? computeLineDiff(options.baselineHtml, rawHtml) : undefined;
  if (options.baselineHtml && Array.isArray(options.authorizedViews)) {
    const authorized = new Set(options.authorizedViews.map((v) => v.trim()).filter(Boolean));
    const beforeDigests = extractViewPanelDigests(stripScriptAndStyle(options.baselineHtml));
    const allViewIds = new Set([...Object.keys(beforeDigests), ...Object.keys(viewDigests)]);
    for (const vid of allViewIds) {
      if (authorized.has(vid)) continue;
      if (beforeDigests[vid] !== viewDigests[vid]) {
        findings.push({
          severity: 'P0',
          id: 'unauthorized-view-drift',
          message: `Local edit modified unauthorized view panel "${vid}" (authorized: ${Array.from(authorized).join(', ') || 'none'}).`,
          fix: 'Revert edits outside authorized view panels or declare all edited view ids in --authorized-views.',
        });
      }
    }
  }

  const fingerprints: VerifyFingerprints = {
    htmlSha256: sha256(rawHtml),
    ...(options.tokensCss ? { tokensSha256: sha256(options.tokensCss) } : {}),
    ...(options.appSpecRaw ? { specSha256: sha256(options.appSpecRaw) } : {}),
    viewDigests,
  };

  const p0Count = findings.filter((f) => f.severity === 'P0').length;
  const p1Count = findings.filter((f) => f.severity === 'P1').length;

  return {
    ok: p0Count === 0,
    summary: {
      p0Count,
      p1Count,
      tokenCheckedCount,
      browserStatus: 'not_requested',
    },
    findings,
    inventory,
    fingerprints,
    ...(diff ? { diff } : {}),
  };
}

async function loadPlaywright(): Promise<{ chromium: { launch: (opts: unknown) => Promise<unknown> } } | null> {
  const pkgNames = ['playwright', '@playwright/test', 'playwright-core'];
  for (const pkg of pkgNames) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium?.launch) return mod;
    } catch {
      // Try next resolution strategy
    }
  }

  const startRoots = [
    process.cwd(),
    path.dirname(fileURLToPath(import.meta.url)),
  ];
  const candidatePackageJsons: string[] = [];
  for (const startDir of startRoots) {
    let cur = path.resolve(startDir);
    for (let depth = 0; depth < 6; depth += 1) {
      candidatePackageJsons.push(path.join(cur, 'package.json'));
      candidatePackageJsons.push(path.join(cur, 'e2e', 'package.json'));
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  const seenPkgs = new Set<string>();
  for (const pkgJsonPath of candidatePackageJsons) {
    if (seenPkgs.has(pkgJsonPath) || !existsSync(pkgJsonPath)) continue;
    seenPkgs.add(pkgJsonPath);
    try {
      const req = createRequire(pkgJsonPath);
      for (const pkg of pkgNames) {
        try {
          const mod = req(pkg);
          if (mod?.chromium?.launch) return mod;
        } catch {
          // Try next package name in this directory
        }
      }
    } catch {
      // Ignore invalid package.json
    }
  }
  return null;
}

interface PlaywrightLocator {
  count: () => Promise<number>;
  first: () => PlaywrightLocator;
  nth: (index: number) => PlaywrightLocator;
  click: () => Promise<void>;
  focus: () => Promise<void>;
  fill: (val: string) => Promise<void>;
  isVisible: () => Promise<boolean>;
}

interface PlaywrightPage {
  on: (event: string, cb: (arg: unknown) => void) => void;
  goto: (url: string, opts: unknown) => Promise<void>;
  evaluate: <T>(fn: () => T) => Promise<T>;
  keyboard: { press: (key: string) => Promise<void> };
  locator: (sel: string) => PlaywrightLocator;
  screenshot: (opts: unknown) => Promise<void>;
  close: () => Promise<void>;
}

async function runBrowserCheck(
  absTargetPath: string,
  screenshotsDir?: string,
): Promise<{ result: BrowserVerifyResult; extraFindings: VerifyFinding[] }> {
  const pw = await loadPlaywright();
  if (!pw) {
    return {
      result: {
        status: 'skipped',
        reason: 'Playwright runtime unavailable in current environment.',
        consoleErrors: [],
        pageErrors: [],
        probedControls: [],
      },
      extraFindings: [],
    };
  }

  let browser: { newPage: (opts: unknown) => Promise<unknown>; close: () => Promise<void> } | null = null;
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const probedControls: string[] = [];
  const extraFindings: VerifyFinding[] = [];

  try {
    browser = (await pw.chromium.launch({ headless: true })) as {
      newPage: (opts: unknown) => Promise<unknown>;
      close: () => Promise<void>;
    };
    const fileUrl = pathToFileURL(absTargetPath).href;

    const attachErrorListeners = (page: PlaywrightPage) => {
      page.on('console', (msg: unknown) => {
        const m = msg as { type?: () => string; text?: () => string };
        if (m?.type?.() === 'error') consoleErrors.push(m.text?.() ?? 'console.error');
      });
      page.on('pageerror', (err: unknown) => {
        pageErrors.push(err instanceof Error ? err.message : String(err));
      });
    };

    // Desktop 1440x900 + 4-step interactive probe
    const desktopPage = (await browser.newPage({ viewport: { width: 1440, height: 900 } })) as PlaywrightPage;
    attachErrorListeners(desktopPage);
    await desktopPage.goto(fileUrl, { waitUntil: 'load' });

    const desktopDims = await desktopPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));

    let desktopShot: string | undefined;
    if (screenshotsDir) {
      await mkdir(screenshotsDir, { recursive: true });
      desktopShot = path.join(screenshotsDir, 'desktop-1440.png');
      await desktopPage.screenshot({ path: desktopShot, fullPage: true });
    }

    // Probe 1: Navigation view switch & return to primary view
    const navButtons = desktopPage.locator('[data-slot="sidebar-nav"] [data-view], aside [data-view], [role="tab"]');
    const navCount = await navButtons.count();
    if (navCount > 1) {
      try {
        await navButtons.nth(1).click();
        probedControls.push('nav-switch');
        await navButtons.first().click();
        probedControls.push('nav-return');
      } catch {
        // Best-effort probe; uncaught runtime errors tracked separately
      }
    }

    // Probe 2: Search input -> Empty state check -> Reset search
    const searchInput = desktopPage.locator('[data-component="FilterBar"] input[type="search"], input[type="search"]').first();
    if ((await desktopPage.locator('[data-component="FilterBar"] input[type="search"], input[type="search"]').count()) > 0) {
      try {
        await searchInput.focus();
        await searchInput.fill('__loom_no_match_probe__');
        probedControls.push('search-filter');
        const emptyKit = desktopPage.locator('[data-component="FeedbackKit"][data-variant="empty"]').first();
        if (
          (await desktopPage.locator('[data-component="FeedbackKit"][data-variant="empty"]').count()) > 0 &&
          (await emptyKit.isVisible())
        ) {
          probedControls.push('search-empty-state');
        }
        await searchInput.fill('');
        probedControls.push('search-reset');
      } catch {
        // Keep probe non-fatal unless JS errors occur
      }
    }

    // Probe 3: Drawer open + screenshot + Escape dismissal
    let drawerShot: string | undefined;
    const explicitTriggers = desktopPage.locator('[data-open-drawer]');
    const fallbackRows = desktopPage.locator('tbody tr[data-record-id]');
    const hasExplicitTrigger = (await explicitTriggers.count()) > 0;
    const rowTrigger = hasExplicitTrigger ? explicitTriggers.first() : fallbackRows.first();
    if (hasExplicitTrigger || (await fallbackRows.count()) > 0) {
      try {
        await rowTrigger.click();
        const drawer = desktopPage.locator('[data-component="SlideOverDrawer"]').first();
        if (
          (await desktopPage.locator('[data-component="SlideOverDrawer"]').count()) > 0 &&
          (await drawer.isVisible())
        ) {
          probedControls.push('drawer-open');
          if (screenshotsDir) {
            await mkdir(screenshotsDir, { recursive: true });
            drawerShot = path.join(screenshotsDir, 'desktop-drawer-1440.png');
            await desktopPage.screenshot({ path: drawerShot, fullPage: false });
          }
        }
      } catch {
        // Ignore click failures if trigger is hidden
      }
    }

    await desktopPage.keyboard.press('Escape');
    probedControls.push('escape-dismiss');
    await desktopPage.close();

    // Mobile 390x844 overflow check & screenshot
    const mobilePage = (await browser.newPage({ viewport: { width: 390, height: 844 } })) as PlaywrightPage;
    attachErrorListeners(mobilePage);
    await mobilePage.goto(fileUrl, { waitUntil: 'load' });
    const mobileDims = await mobilePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    let mobileShot: string | undefined;
    if (screenshotsDir) {
      await mkdir(screenshotsDir, { recursive: true });
      mobileShot = path.join(screenshotsDir, 'mobile-390.png');
      await mobilePage.screenshot({ path: mobileShot, fullPage: true });
    }
    await mobilePage.close();

    const desktop: BrowserViewportCheck = {
      width: 1440,
      height: 900,
      scrollWidth: desktopDims.scrollWidth,
      clientWidth: desktopDims.clientWidth,
      horizontalOverflow: desktopDims.scrollWidth > desktopDims.clientWidth + 1,
      ...(desktopShot ? { screenshot: desktopShot } : {}),
    };
    const mobile: BrowserViewportCheck = {
      width: 390,
      height: 844,
      scrollWidth: mobileDims.scrollWidth,
      clientWidth: mobileDims.clientWidth,
      horizontalOverflow: mobileDims.scrollWidth > mobileDims.clientWidth + 1,
      ...(mobileShot ? { screenshot: mobileShot } : {}),
    };

    if (desktop.horizontalOverflow) {
      extraFindings.push({
        severity: 'P0',
        id: 'desktop-horizontal-overflow',
        message: `Desktop viewport (1440px) overflows horizontally (${desktop.scrollWidth}px > ${desktop.clientWidth}px).`,
        fix: 'Fix wide containers or add min-width: 0 / overflow-x: auto around wide tables.',
      });
    }
    if (mobile.horizontalOverflow) {
      extraFindings.push({
        severity: 'P0',
        id: 'mobile-horizontal-overflow',
        message: `Mobile viewport (390px) overflows horizontally (${mobile.scrollWidth}px > ${mobile.clientWidth}px).`,
        fix: 'Collapse sidebar into a drawer, stack filter bars, and wrap tables in overflow-x: auto at <= 768px.',
      });
    }
    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      extraFindings.push({
        severity: 'P0',
        id: 'runtime-browser-error',
        message: `Browser reported ${consoleErrors.length} console error(s) and ${pageErrors.length} uncaught page error(s).`,
        fix: 'Fix client-side script/resource errors before delivering.',
        snippet: clip([...pageErrors, ...consoleErrors][0] ?? ''),
      });
    }

    return {
      result: {
        status: extraFindings.some((f) => f.severity === 'P0') ? 'failed' : 'passed',
        consoleErrors,
        pageErrors,
        probedControls,
        desktop,
        ...(drawerShot ? { desktopDrawer: { screenshot: drawerShot } } : {}),
        mobile,
      },
      extraFindings,
    };
  } catch (err) {
    return {
      result: {
        status: 'skipped',
        reason: `Browser launch failed: ${err instanceof Error ? err.message : String(err)}`,
        consoleErrors,
        pageErrors,
        probedControls,
      },
      extraFindings: [],
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export async function runVerifyCli(argv: string[]): Promise<number> {
  if (argv[0] === 'check-spec') {
    let specFile: string | undefined;
    let jsonOutput = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === '--json') jsonOutput = true;
      else if (!arg.startsWith('-') && !specFile) specFile = arg;
    }
    if (!specFile) {
      console.error('Usage: node verify-app.ts check-spec <app-spec.json> [--json]');
      return 2;
    }
    const raw = await readFile(path.resolve(specFile), 'utf8');
    const registry = await loadComponentRegistry();
    const res = validateAppSpec(JSON.parse(raw), registry);
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: res.ok, findings: res.findings }, null, 2));
    } else {
      console.log(`[verify-app check-spec] ${res.ok ? 'PASS' : 'FAIL'} (${res.findings.length} finding(s))`);
      for (const f of res.findings) console.log(`- [${f.severity}] ${f.id}: ${f.message}`);
    }
    return res.ok ? 0 : 1;
  }

  let targetFile: string | undefined;
  let specFile: string | undefined;
  let tokensFile: string | undefined;
  let baselineFile: string | undefined;
  let authorizedViewsRaw: string | undefined;
  let screenshotsDir: string | undefined;
  let receiptFile: string | undefined;
  let runBrowser = false;
  let jsonOutput = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--spec') specFile = argv[++i];
    else if (arg === '--tokens') tokensFile = argv[++i];
    else if (arg === '--baseline') baselineFile = argv[++i];
    else if (arg === '--authorized-views') authorizedViewsRaw = argv[++i];
    else if (arg === '--screenshots-dir') screenshotsDir = argv[++i];
    else if (arg === '--receipt') receiptFile = argv[++i];
    else if (arg === '--browser') runBrowser = true;
    else if (arg === '--json') jsonOutput = true;
    else if (!arg.startsWith('-') && !targetFile) targetFile = arg;
  }

  if (!targetFile) {
    console.error(
      'Usage: node verify-app.ts <target.html> [--spec <app-spec.json>] [--tokens <tokens.css>] [--baseline <before.html>] [--authorized-views <v1,v2>] [--browser] [--screenshots-dir <dir>] [--receipt <file.json>] [--json]',
    );
    return 2;
  }

  const absTarget = path.resolve(targetFile);
  const html = await readFile(absTarget, 'utf8');
  const tokensCss = tokensFile ? await readFile(path.resolve(tokensFile), 'utf8') : undefined;
  const baselineHtml = baselineFile ? await readFile(path.resolve(baselineFile), 'utf8') : undefined;
  const appSpecRaw = specFile ? await readFile(path.resolve(specFile), 'utf8') : undefined;
  const appSpec = appSpecRaw ? (JSON.parse(appSpecRaw) as unknown) : undefined;
  const authorizedViews = authorizedViewsRaw
    ? authorizedViewsRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const registry = await loadComponentRegistry();

  const report = verifyAppHtml(html, {
    tokensCss,
    baselineHtml,
    appSpec,
    appSpecRaw,
    authorizedViews,
    registry,
  });
  report.target = absTarget;

  if (runBrowser) {
    const resolvedShots = screenshotsDir ? path.resolve(screenshotsDir) : undefined;
    const { result, extraFindings } = await runBrowserCheck(absTarget, resolvedShots);
    report.browser = result;
    report.findings.push(...extraFindings);
    report.summary.p0Count = report.findings.filter((f) => f.severity === 'P0').length;
    report.summary.p1Count = report.findings.filter((f) => f.severity === 'P1').length;
    report.summary.browserStatus = result.status;
    report.ok = report.summary.p0Count === 0 && result.status !== 'failed';
  }

  if (receiptFile) {
    const absReceipt = path.resolve(receiptFile);
    await mkdir(path.dirname(absReceipt), { recursive: true });
    await writeFile(absReceipt, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const badge = report.ok ? 'PASS' : 'FAIL';
    console.log(
      `[verify-app] ${badge} (${report.summary.p0Count} P0, ${report.summary.p1Count} P1, tokens=${report.summary.tokenCheckedCount}, reconciled=${report.inventory?.reconciled ?? false}, browser=${report.summary.browserStatus})`,
    );
    for (const f of report.findings) {
      console.log(`- [${f.severity}] ${f.id}: ${f.message}`);
    }
  }

  return report.ok ? 0 : 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  runVerifyCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
