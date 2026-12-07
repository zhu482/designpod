#!/usr/bin/env tsx
/**
 * Loom Design System v4 Batch Pipeline — Stage 3 (VLM Multimodal Enrichment):
 * Reads Stage 2 full-page WebP + 16:9 cover WebP + DOM telemetry captures,
 * slices the full-page screenshot into crisp visual bands via Python Pillow,
 * invokes Volcengine Ark multimodal VLM to write an authentic Google `version: "alpha"`
 * + Loom `loom.design-system/v4` 11-section DESIGN.md, and validates against
 * `auditDesignSystemMarkdown` (`allPassed === true && totalScore >= 95`, auto-repair up to 2x).
 *
 * Non-destructive & resumable: writes only to `batch-v4-stage3/`.
 *
 * Usage:
 *   npx tsx scripts/batch-v4-stage3-enrich.ts --ids ref-linear-3affd07f,ref-stripe-13ed6122
 *   npx tsx scripts/batch-v4-stage3-enrich.ts --all --concurrency 4
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  auditDesignSystemMarkdown,
  contrastHex,
} from "../packages/loom-engine/src/design-system/compiler.js";

const execFileAsync = promisify(execFile);

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE2_DIR = join(DS_ROOT, "batch-v4-stage2");
const MEDIA_DIR = join(STAGE2_DIR, "media");
const CAPTURES_DIR = join(STAGE2_DIR, "captures");
const STAGE2_STATE_PATH = join(STAGE2_DIR, "batch-v4-stage2-state.json");

const STAGE3_DIR = join(DS_ROOT, "batch-v4-stage3");
const ENRICHED_DIR = join(STAGE3_DIR, "enriched-v4");
const FAILED_RAW_DIR = join(STAGE3_DIR, "failed-raw");
const STATE_PATH = join(STAGE3_DIR, "batch-v4-stage3-state.json");

mkdirSync(ENRICHED_DIR, { recursive: true });
mkdirSync(FAILED_RAW_DIR, { recursive: true });

interface Stage2Capture {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly liveUrl: string;
  readonly coverFile: string;
  readonly fullpageFile: string;
  readonly coverBytes?: number;
  readonly fullpageBytes?: number;
  readonly cadence?: {
    readonly title?: string;
    readonly finalUrl?: string;
    readonly scrollHeight?: number;
    readonly bodyTextLen?: number;
    readonly bodySample?: string;
    readonly loadedFonts?: readonly string[];
    readonly sections?: ReadonlyArray<{
      readonly tag: string;
      readonly top: number;
      readonly height: number;
      readonly bg?: string;
      readonly heading?: string;
    }>;
    readonly imgStats?: { readonly total?: number; readonly loaded?: number };
  };
  readonly domPayload?: Record<string, unknown>;
  readonly evidenceSummary?: {
    readonly polarity?: "light" | "dark";
    readonly canvasColor?: string;
    readonly surfaceColor?: string;
    readonly primaryColor?: string;
    readonly displayFont?: string;
    readonly bodyFont?: string;
    readonly monoFont?: string;
  };
}

interface Stage3Entry {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: "enriched" | "failed";
  readonly score?: number;
  readonly allPassed?: boolean;
  readonly polarity?: string;
  readonly displayFont?: string;
  readonly sliceCount?: number;
  readonly attempts?: number;
  readonly elapsedMs?: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
  readonly outFile?: string;
  readonly error?: string;
  readonly updatedAt: string;
}

interface VisualSlice {
  readonly label: string;
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

function parseCliArgs() {
  const args = process.argv.slice(2);
  let ids: string[] | null = null;
  let runAll = false;
  let force = false;
  let concurrency = 3;
  let limit: number | null = null;
  let baseUrl = "https://ark.cn-beijing.volces.com/api/v3/chat/completions";
  let modelOverride: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--all") runAll = true;
    else if (a === "--force") force = true;
    else if (a === "--ids" && args[i + 1]) {
      ids = args[++i]!.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--concurrency" && args[i + 1]) {
      concurrency = Math.max(1, Math.min(12, Number(args[++i]!) || 3));
    } else if (a === "--limit" && args[i + 1]) {
      limit = Math.max(1, Number(args[++i]!) || 0) || null;
    } else if (a === "--base-url" && args[i + 1]) {
      baseUrl = args[++i]!;
    } else if (a === "--model" && args[i + 1]) {
      modelOverride = args[++i]!;
    }
  }
  return { ids, runAll, force, concurrency, limit, baseUrl, modelOverride };
}

function loadArkCredentials(modelOverride: string | null): { apiKey: string; model: string } {
  let apiKey = (process.env.ARK_API_KEY || "").trim();
  let model = (modelOverride || process.env.ARK_ENDPOINT_ID || "").trim();

  const arkCfgPath = join(homedir(), ".arkcli", "config.yaml");
  if ((!apiKey || !model) && existsSync(arkCfgPath)) {
    const yaml = readFileSync(arkCfgPath, "utf8");
    if (!apiKey) {
      const m = /available_api_key:\s*([a-zA-Z0-9_-]+)/i.exec(yaml) ||
        /api_key:\s*([a-zA-Z0-9_-]+)/i.exec(yaml);
      if (m?.[1]) apiKey = m[1].trim();
    }
    if (!model) {
      const m = /default:\s*(ep-[a-zA-Z0-9_-]+)/i.exec(yaml);
      if (m?.[1]) model = m[1].trim();
    }
  }

  if (!apiKey) throw new Error("Missing ARK_API_KEY and ~/.arkcli/config.yaml available_api_key");
  if (!model) throw new Error("Missing --model, ARK_ENDPOINT_ID, and ~/.arkcli/config.yaml default endpoint");
  return { apiKey, model };
}

async function prepareVisualSlices(coverPath: string, fullpagePath: string): Promise<VisualSlice[]> {
  const py = [
    "import base64, io, json, sys",
    "from PIL import Image",
    "Image.MAX_IMAGE_PIXELS = None",
    "cover_p, full_p = sys.argv[1], sys.argv[2]",
    "slices = []",
    "def to_b64_jpeg(im, max_w=1080):",
    "  if im.mode != 'RGB': im = im.convert('RGB')",
    "  w, h = im.size",
    "  if w > max_w:",
    "    nh = max(64, int(round(h * max_w / w)))",
    "    im = im.resize((max_w, nh), Image.Resampling.LANCZOS)",
    "  w, h = im.size",
    "  if w < 16 or h < 16: return None",
    "  buf = io.BytesIO()",
    "  im.save(buf, format='JPEG', quality=82, optimize=True)",
    "  return {'dataUrl': 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode('ascii'), 'width': w, 'height': h}",
    "with Image.open(cover_p) as cov:",
    "  d = to_b64_jpeg(cov, 1080)",
    "  if d: slices.append({'label': '16:9 Hero Cover', **d})",
    "with Image.open(full_p) as fp:",
    "  fw, fh = fp.size",
    "  if fh <= 2400:",
    "    d = to_b64_jpeg(fp, 1080)",
    "    if d: slices.append({'label': f'Full Page ({fw}x{fh})', **d})",
    "  else:",
    "    band = min(1350, max(900, int(fh * 0.18)))",
    "    y1 = min(max(700, int(fh * 0.22)), max(0, fh - band))",
    "    y2 = min(max(y1 + 400, int(fh * 0.56)), max(0, fh - band))",
    "    y3 = max(0, fh - band)",
    "    for lbl, top in [(f'Upper-Mid Folds (y={y1}..{y1+band} of {fh}px)', y1), (f'Lower-Mid Folds (y={y2}..{y2+band} of {fh}px)', y2), (f'Bottom & Footer (y={y3}..{fh}px)', y3)]:",
    "      crop = fp.crop((0, top, fw, min(fh, top + band)))",
    "      d = to_b64_jpeg(crop, 1080)",
    "      if d: slices.append({'label': lbl, **d})",
    "print(json.dumps(slices))",
  ].join("\n");

  const { stdout } = await execFileAsync("python3", ["-c", py, coverPath, fullpagePath], {
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(stdout) as VisualSlice[];
}

function buildSystemPrompt(): string {
  return `You are a Principal Brand Design Architect & Design Systems Author writing an authoritative \`DESIGN.md\` specification aligned strictly with Google Stitch's \`version: "alpha"\` + Loom's \`loom.design-system/v4\` 11-section standard.

Your output MUST be **raw Markdown only**, beginning on line 1 with \`---\` (NO surrounding \`\`\`markdown\`\`\` code fence!).

Follow EVERY structural and quality contract strictly:
1. **YAML Frontmatter (Single Source of Truth)**:
   - \`version: "alpha"\`
   - \`schema: "loom.design-system/v4"\`
   - \`name\`: Exact brand/site name.
   - \`description\`: Crisp, vivid 1-sentence English architectural summary naming real canvas hex, surface feel, typography personality, hero media character, and layout rhythm.
   - \`liveUrl\`: Exact URL from telemetry.
   - \`polarity\`: \`"dark"\` or \`"light"\` (strictly truthful to observed site).
   - \`motionTier\`: integer \`0\`, \`1\`, \`2\`, or \`3\`.
   - \`facets\`: 5 controlled Chinese taxonomy lists:
     - \`domain\`: 1–3 Chinese domain terms (e.g. "开发者工具", "金融科技", "硬件官网", "设计工具", "AI 产品", "电商零售", "创意机构")
     - \`style\`: 1–3 Chinese visual styles (e.g. "暗黑光影", "精密工程", "编辑杂志", "极简留白", "液态玻璃", "流体渐变", "纸感有机")
     - \`layout\`: 1–3 Chinese layout archetypes (e.g. "居中聚焦", "Bento 网格", "分栏聚焦", "全幅叙事", "编辑单栏")
     - \`mood\`: 1–3 Chinese mood tags (e.g. "暗黑", "浅色纯净", "暖调松弛", "科技精密", "建筑克制")
     - \`pageType\`: 1–2 items (e.g. "产品落地页", "品牌官网", "开发者官网")
   - \`tags\`: 5–8 Chinese searchable tags matching facets & visual DNA.
   - \`colors\`: Flat key-value map. MUST define AT LEAST:
     - \`background\`, \`on-background\`, \`surface\`, \`surface-container-low\`, \`surface-container\`, \`surface-container-high\`, \`on-surface\`, \`on-surface-variant\`, \`primary\`, \`on-primary\`, \`secondary\`, \`on-secondary\`, \`outline\`, \`outline-variant\`
     - Plus observed site-specific \`accent-*\` hex tokens (e.g. \`accent-cobalt\`, \`accent-crimson\`, \`accent-amber\`) and \`hero-gradient\` if present.
     - **CRITICAL WCAG GATE**: Use 6-digit \`#RRGGBB\` hex for \`background\`, \`on-background\`, \`surface\`, \`on-surface\`, \`primary\`, \`on-primary\`, \`secondary\`, \`on-secondary\`. Ensure contrast(\`on-background\`, \`background\`) >= 4.5:1 AND contrast(\`on-primary\`, \`primary\`) >= 4.5:1! For bright or high-luminance \`primary\` colors (yellow, amber, orange, lime, cyan, bright green, light pastel), set \`on-primary\` to dark ink (\`#0A0B0E\` or \`#141518\`) instead of \`#FFFFFF\` so contrast passes on the first try.
   - \`typography\`: 6–8 semantic tiers (**MUST include \`display-xl\`, \`headline-lg\`, \`headline-sm\`, \`body-lg\`, \`body-md\`, \`label-sm\`**, plus \`mono-xs\` if mono exists). Each tier MUST have flat scalar fields: \`fontFamily\`, \`fontSize\`, \`fontWeight\`, \`lineHeight\`, \`letterSpacing\`. Put a clean font stack in \`fontFamily\` starting with the real measured primary font face (never quote inside the string weirdly).
   - \`fonts\`: 3-layer provenance object:
     - \`roles\`: \`display\`, \`body\`, optional \`mono\`
     - \`faces\`: each observed primary face with \`scripts\`, \`evidence\`, \`distribution\` (\`"public"\` | \`"commercial-webfont"\` | \`"proprietary"\`), \`note\`, \`substitutes\` (always include \`han-hans\` CJK substitute with \`family\`, \`provider: "google"\`, \`label: "substitute — not the brand face"\`)
     - \`safeDefaults\`: \`latin\`, \`han-hans\`
   - \`typesetting\`: \`han-hans\` block with \`wordBreak: "normal"\`, \`lineBreak: "strict"\`, \`punctuation\`, \`interScriptSpacing: "autospace"\`, \`tracking\`, \`leading\`, \`numerals\`, \`writingMode: "horizontal-tb"\`.
   - \`rounded\`: >= 4 keys (\`none\`, \`sm\`, \`md\`, \`lg\`, \`xl\`, \`full\`).
   - \`spacing\`: \`unit\`, \`container-max\`, \`margin-desktop\`, \`margin-mobile\`, \`gutter\`, \`section-gap\`, \`touch-min\`.
   - \`motion\`: >= 2 keys (\`micro\`, \`reveal\`, etc.) each with \`duration\`, \`delay\`, \`timingFunction\`.
   - \`components\`: >= 8 components (MUST include \`button-primary\`), using ONLY valid \`{colors.KEY}\`, \`{typography.TIER}\`, \`{rounded.KEY}\` references whose keys actually exist in \`colors\`, \`typography\`, \`rounded\` above! Never invent dangling \`{...}\` references!

2. **Exact 11 Prose Sections (Authentic Visual + DOM Grounding, ZERO Generic Boilerplate)**:
   Write crisp, high-signal Chinese design engineering prose (matching Raycast v4 depth):
   - \`## 1. Brand, Style & Voice\` (visual thesis paragraph + \`- **Voice & Tone**: ...\` + \`- **Content Rules**: ...\`)
   - \`## 2. Colors & Surfaces\` (ratio quote \`“XX% ... + YY% ...”\` + surface ladder + ink hierarchy + primary CTA + scoped accents grounded in screenshots & telemetry)
   - \`## 3. Typography & CJK Typesetting\` (\`### Font Family, Substitutes & Safe Defaults\` table + \`### Hierarchy\` table with Latin/CJK sizes + \`### Typographic Composition & Principles\` + \`### CJK Typesetting & OpenType\` CSS block)
   - \`## 4. Layout & Full-Site Cadence\` (\`### Spacing System, Grid & Whitespace Philosophy\` including \`- **导航栏形态**: ...\`, \`- **首屏构图范式**: ...\`, \`- **留白哲学**: ...\` + \`### Full-Site Section Anatomy\` with **at least 3 hyphen bullets literally prefixed \`- **Section 1 · ...**: ...\`, \`- **Section 2 · ...**: ...\`** tracing the ACTUAL sections you see in the 4 visual slices and \`cadence.sections\`!)
   - \`## 5. Elevation, Textures & Micro-Craft\` (\`### Depth & Elevation Scale\` table + \`### Textures, Effects & Decorative Depth\` + \`### Micro-Craft Fingerprints\` **numbered list literally prefixed \`1. **...**: ...\`, \`2. **...**: ...\`, \`3. **...**: ...\`** of >= 3 crisp real visual craft details you observed in the screenshots!)
   - \`## 6. Shapes & Media Geometry\` (\`### Border Radius Scale\` table + \`### Photography, UI Mockup & Icon Geometry\`)
   - \`## 7. Components & States\` (subheadings describing header, primary button, cards, inputs, footer with exact states & measurements)
   - \`## 8. Imagery, Edge Framing & Prompt DNA\` (\`- **视觉介质**: ...\`, \`- **边界与出血规则（Edge & Bleed）**: ...\`, and a **single-line blockquote** literally formatted \`> \`...\`\` with a rich, **de-branded English AI image-generation prompt** capturing this site's exact hero/visual medium, lighting, material texture, color palette hex codes, composition, and edge falloff — NEVER name the brand or put readable text!)
   - \`## 9. Motion\` (MUST include literal \`- **动效档位**: Tier X — ...\`, \`- **Durations & Easings**: ...\`, \`- **Choreography**: ...\`)
   - \`## 10. Responsive & Accessibility\` (\`### Breakpoints\` table, \`### Touch Targets\`, \`### Collapsing Strategy\`, \`### Image Behavior\`, \`### Accessibility\` with real computed contrast ratios)
   - \`## 11. Known Gaps\` (MUST use \`- \` hyphen bullets, at least 2 items — NOT numbered lists, noting single-polarity limitation and any UI states/components absent from the landing page — NEVER fabricate an opposite light/dark theme or unseen dashboard tables!)

Every sentence must feel written specifically for THIS exact brand after closely inspecting its screenshots and DOM measurements.`;
}

function buildUserPrompt(capture: Stage2Capture, slices: VisualSlice[]): string {
  const dom = capture.domPayload || {};
  const compactTelemetry = {
    name: capture.name,
    liveUrl: capture.liveUrl,
    pageTitle: capture.cadence?.title,
    scrollHeight: capture.cadence?.scrollHeight,
    loadedFonts: capture.cadence?.loadedFonts,
    evidenceSummary: capture.evidenceSummary,
    sections: capture.cadence?.sections?.slice(0, 14),
    bodySample: capture.cadence?.bodySample?.slice(0, 500),
    domMeasurements: {
      bodyBg: dom.bodyBg,
      backgrounds: Array.isArray(dom.backgrounds) ? dom.backgrounds.slice(0, 10) : dom.backgrounds,
      texts: Array.isArray(dom.texts) ? dom.texts.slice(0, 10) : dom.texts,
      ctas: dom.ctas,
      borders: Array.isArray(dom.borders) ? dom.borders.slice(0, 8) : dom.borders,
      displayFonts: dom.displayFonts,
      bodyFonts: dom.bodyFonts,
      monoFonts: dom.monoFonts,
      measuredTypography: dom.measuredTypography,
      radii: dom.radii,
      shadows: Array.isArray(dom.shadows) ? dom.shadows.slice(0, 6) : dom.shadows,
      heroGradients: Array.isArray(dom.heroGradients) ? dom.heroGradients.slice(0, 4) : dom.heroGradients,
      hasBackdropBlur: dom.hasBackdropBlur,
      motionMs: dom.motionMs,
      motionCurve: dom.motionCurve,
      motionSignals: dom.motionSignals,
      heroMediaRole: dom.heroMediaRole,
      composition: dom.composition,
    },
  };

  return `Analyze **${capture.name}** (${capture.liveUrl}) using the attached ${slices.length} visual slices (${slices.map((s) => s.label).join(" | ")}) together with the live Chromium DOM telemetry below, and produce the complete \`DESIGN.md\` v4 specification.

Remember:
- Output RAW Markdown only starting immediately with \`---\`.
- Keep all \`{colors.KEY}\`, \`{typography.TIER}\`, \`{rounded.KEY}\` references strictly valid against the keys you define in YAML frontmatter.
- Guarantee WCAG >= 4.5:1 contrast for \`on-background\` on \`background\` and \`on-primary\` on \`primary\`.
- Ground Section 4 (Full-Site Section Anatomy), Section 5 (Micro-Craft Fingerprints), and Section 8 (AI Prompt DNA) deeply in the real screenshots you are looking at right now.

### Measured DOM Telemetry (Ground Truth)
\`\`\`json
${JSON.stringify(compactTelemetry, null, 2)}
\`\`\``;
}

function stripOuterMarkdownFence(raw: string): string {
  let s = raw.replace(/^\uFEFF/, "").trim();
  // Strip outer markdown fence wrapper even if preceded by whitespace
  if (/^```(?:markdown|md)?[ \t]*\r?\n/i.test(s)) {
    s = s.replace(/^```(?:markdown|md)?[ \t]*\r?\n/i, "");
    if (/\r?\n```[ \t]*$/.test(s)) {
      s = s.replace(/\r?\n```[ \t]*$/, "");
    }
    s = s.trim();
  }
  // Normalize frontmatter delimiter lines with stray spaces
  s = s.replace(/^[ \t]*---[ \t]*$/gm, "---");

  // Case A: model wrapped frontmatter in ```yaml ... ``` before ## 1.
  if (!/^---\r?\n/.test(s)) {
    const yamlFm = /^```yaml[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*\r?\n([\s\S]*)$/i.exec(s);
    if (yamlFm && /schema:\s*["']?loom\.design-system\/v4/i.test(yamlFm[1]!)) {
      s = `---\n${yamlFm[1]!.trim()}\n---\n\n${yamlFm[2]!.trim()}`;
    } else if (/^(?:version|schema):/m.test(s.slice(0, 120))) {
      // Case B: bare YAML header followed by ## 1.
      const bodyMatch = /\r?\n(##\s+1\.\s+[\s\S]*)$/.exec(s);
      if (bodyMatch && bodyMatch.index !== undefined) {
        const head = s.slice(0, bodyMatch.index).trim().replace(/\n---$/, "").trim();
        s = `---\n${head}\n---\n\n${bodyMatch[1]!.trim()}`;
      }
    } else {
      // Case C: short preamble before standalone --- line followed by version:/schema:
      const startMatch = /(?:^|\r?\n)---\r?\n(?=[\s\S]{0,400}(?:version|schema):)/m.exec(s.slice(0, 700));
      if (startMatch) {
        const offset = s[startMatch.index] === "-" ? startMatch.index : startMatch.index + 1;
        s = s.slice(offset).trim();
      }
    }
  }
  return s.trim() + "\n";
}

function validateEnrichedV4(md: string): {
  ok: boolean;
  score: number;
  polarity?: string;
  displayFont?: string;
  reasons: string[];
} {
  const { parsed, audit } = auditDesignSystemMarkdown(md);
  const reasons: string[] = [];

  if (parsed.v3?.schema !== "loom.design-system/v4") {
    reasons.push(`schema is "${parsed.v3?.schema ?? "missing"}" instead of "loom.design-system/v4"`);
  }
  if (!audit.gates.yamlParsedOk) {
    reasons.push(`yamlParsedOk failed (${audit.gates.yamlError || "check colors/typography(>=4)/rounded(>=3)/motion/tokenRefs"})`);
  }
  if ((parsed.v3?.tokenRefErrors?.length ?? 0) > 0) {
    reasons.push(`Unresolved token refs in frontmatter components: ${parsed.v3!.tokenRefErrors!.join(", ")}`);
  }
  if (!audit.gates.frontmatterOk) reasons.push("frontmatterOk failed (missing name or description)");
  if (!audit.gates.contrastOk) {
    const pol = parsed.v3?.polarity === "dark" ? parsed.colors.dark : parsed.colors.light;
    const bgC = contrastHex(pol["on-background"] || "#FFFFFF", pol.background || "#07080A").toFixed(2);
    const priC = contrastHex(pol["on-primary"] || "#FFFFFF", pol.primary || "#141518").toFixed(2);
    reasons.push(`contrastOk failed (on-background/background=${bgC}:1, on-primary/primary=${priC}:1 — both must be >= 4.50:1)`);
  }
  if (!audit.gates.typoCompleteOk) reasons.push("typoCompleteOk failed (need >= 4 typography tiers)");
  if (!audit.gates.motionCleanOk) {
    reasons.push("motionCleanOk failed (need motion YAML + `- **动效档位**: Tier X ...` bullet in ## 9. Motion)");
  }
  if (!audit.gates.sigComponentsOk) {
    reasons.push("sigComponentsOk failed (need rounded >= 3 keys + blockquote ``> `prompt` `` in ## 8. Imagery)");
  }
  if (!audit.gates.dosDontsOk) {
    reasons.push("dosDontsOk failed (need >= 1 bullet in `## 11. Known Gaps`)");
  }
  if (!audit.gates.materialsCraftOk) {
    reasons.push(
      `materialsCraftOk failed (sectionCadence=${parsed.v3?.sectionCadence.length ?? 0} [need >=2 bullets matching '- **Section N ...' in ## 4], microCraft=${parsed.v3?.microCraft?.length ?? 0} [need >=2 numbered '1. **...' items in ## 5])`,
    );
  }
  if (Object.keys(parsed.materials).length < 4) reasons.push("parsed.materials synthesized < 4 entries");
  if (!parsed.composition) reasons.push("parsed.composition missing");
  if (audit.totalScore < 95) reasons.push(`totalScore=${audit.totalScore} < 95 (check >= 3 tags & all gates)`);

  const displayFont =
    parsed.typography["display-xl"]?.fontFamily ||
    parsed.typography["display-md"]?.fontFamily ||
    Object.values(parsed.typography)[0]?.fontFamily;

  return {
    ok: audit.gates.allPassed && audit.totalScore >= 95 && reasons.length === 0,
    score: audit.totalScore,
    polarity: parsed.v3?.polarity,
    displayFont,
    reasons,
  };
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function callArkChat(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: unknown[],
): Promise<{
  content: string;
  finishReason: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}> {
  const backoffMs = [4000, 10000, 22000];
  let lastErr: Error = new Error("Unknown Ark error");

  for (let retry = 0; retry <= backoffMs.length; retry++) {
    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          max_tokens: 16384,
          temperature: 0.3,
          messages,
        }),
        signal: AbortSignal.timeout(180_000),
      });

      const rawText = await res.text();
      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        lastErr = new Error(`Ark HTTP ${res.status}: ${rawText.slice(0, 400)}`);
        if (retryable && retry < backoffMs.length) {
          const wait = backoffMs[retry]! + Math.round(Math.random() * 1500);
          console.warn(`[Ark retry ${retry + 1}/${backoffMs.length}] HTTP ${res.status}, sleeping ${wait}ms`);
          await sleepMs(wait);
          continue;
        }
        throw lastErr;
      }

      const data = JSON.parse(rawText) as {
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: string };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };
      const choice = data.choices?.[0];
      const content = choice?.message?.content ?? "";
      const finishReason = choice?.finish_reason ?? "unknown";
      if (!content.trim()) {
        throw new Error(`Empty Ark response (finish_reason=${finishReason})`);
      }
      const promptTokens = Number(data.usage?.prompt_tokens || 0);
      const completionTokens = Number(data.usage?.completion_tokens || 0);
      const totalTokens = Number(data.usage?.total_tokens || promptTokens + completionTokens);
      return { content, finishReason, promptTokens, completionTokens, totalTokens };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      const msg = lastErr.message;
      const isHttpNonRetry = /^Ark HTTP 4\d\d:/.test(msg) && !/^Ark HTTP 429:/.test(msg);
      if (!isHttpNonRetry && retry < backoffMs.length) {
        const wait = backoffMs[retry]! + Math.round(Math.random() * 1500);
        console.warn(`[Ark retry ${retry + 1}/${backoffMs.length}] ${msg.slice(0, 120)}, sleeping ${wait}ms`);
        await sleepMs(wait);
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

async function enrichOne(
  capture: Stage2Capture,
  cfg: { baseUrl: string; apiKey: string; model: string },
): Promise<Stage3Entry> {
  const started = Date.now();
  const coverPath = join(MEDIA_DIR, capture.coverFile);
  const fullpagePath = join(MEDIA_DIR, capture.fullpageFile);
  if (!existsSync(coverPath) || !existsSync(fullpagePath)) {
    throw new Error(`Missing media files for ${capture.id}`);
  }

  const slices = await prepareVisualSlices(coverPath, fullpagePath);
  if (slices.length === 0) throw new Error("No visual slices prepared");

  const userContent = [
    ...slices.map((s) => ({
      type: "image_url",
      image_url: { url: s.dataUrl },
    })),
    { type: "text", text: buildUserPrompt(capture, slices) },
  ];

  const messages: unknown[] = [
    { role: "system", content: buildSystemPrompt() },
    { role: "user", content: userContent },
  ];

  let lastMd = "";
  let lastValidation: ReturnType<typeof validateEnrichedV4> = {
    ok: false,
    score: 0,
    reasons: ["not_run"],
  };
  let attempts = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;

  for (let attempt = 1; attempt <= 3; attempt++) {
    attempts = attempt;
    const {
      content,
      finishReason,
      promptTokens: pTok,
      completionTokens: cTok,
      totalTokens: tTok,
    } = await callArkChat(cfg.baseUrl, cfg.apiKey, cfg.model, messages);
    promptTokens += pTok;
    completionTokens += cTok;
    totalTokens += tTok;
    if (finishReason === "length") {
      throw new Error(`Ark response truncated by max_tokens (attempt ${attempt})`);
    }
    lastMd = stripOuterMarkdownFence(content);
    lastValidation = validateEnrichedV4(lastMd);
    if (lastValidation.ok) break;

    writeFileSync(
      join(FAILED_RAW_DIR, `${capture.id}-attempt${attempt}.txt`),
      `VALIDATION: ${lastValidation.reasons.join(" | ")}\n=== RAW RESPONSE ===\n${content}`,
      "utf8",
    );

    if (attempt < 3) {
      messages.push({ role: "assistant", content: lastMd });
      messages.push({
        role: "user",
        content: `Your generated DESIGN.md failed deterministic compiler validation checks:\n- ${lastValidation.reasons.join("\n- ")}\n\nEnsure line 1 is literally "---" and frontmatter closes with literally "---" immediately before "## 1. Brand, Style & Voice" (do NOT use \`\`\`yaml fences for frontmatter). Fix ONLY those issues while preserving all site-specific depth, 11 sections, and authentic measurements. Output the complete corrected raw Markdown starting with \`---\`.`,
      });
    }
  }

  if (!lastValidation.ok) {
    throw new Error(
      `Validation failed after ${attempts} attempts (score=${lastValidation.score}): ${lastValidation.reasons.join(" | ")}`,
    );
  }

  const outFile = join(ENRICHED_DIR, `${capture.id}.design.md`);
  writeFileSync(outFile, lastMd, "utf8");

  return {
    id: capture.id,
    name: capture.name,
    slug: capture.slug,
    status: "enriched",
    score: lastValidation.score,
    allPassed: true,
    polarity: lastValidation.polarity,
    displayFont: lastValidation.displayFont,
    sliceCount: slices.length,
    attempts,
    elapsedMs: Date.now() - started,
    promptTokens,
    completionTokens,
    totalTokens,
    outFile,
    updatedAt: new Date().toISOString(),
  };
}

function loadState(): Record<string, Stage3Entry> {
  if (!existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(STATE_PATH, "utf8")) as Record<string, Stage3Entry>;
  } catch {
    return {};
  }
}

function saveState(state: Record<string, Stage3Entry>): void {
  const tmpPath = `${STATE_PATH}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmpPath, STATE_PATH);
}

async function main() {
  const { ids, runAll, force, concurrency, limit, baseUrl, modelOverride } = parseCliArgs();
  if (!ids && !runAll) {
    console.error("Specify --ids <comma-list> or --all");
    process.exit(1);
  }
  const { apiKey, model } = loadArkCredentials(modelOverride);
  const stage2Raw = existsSync(STAGE2_STATE_PATH)
    ? (JSON.parse(readFileSync(STAGE2_STATE_PATH, "utf8")) as {
        records?: Array<{ id: string; status: string }>;
        [k: string]: unknown;
      })
    : {};

  let targetIds: string[];
  if (ids) {
    targetIds = ids;
  } else if (Array.isArray(stage2Raw.records)) {
    targetIds = stage2Raw.records.filter((r) => r.status === "done").map((r) => r.id);
  } else {
    targetIds = Object.entries(stage2Raw)
      .filter(([, v]) => Boolean(v && typeof v === "object" && (v as { status?: string }).status === "done"))
      .map(([k]) => k);
  }
  if (limit) targetIds = targetIds.slice(0, limit);

  const state = loadState();
  const queue = targetIds.filter((id) => {
    if (force) return true;
    return state[id]?.status !== "enriched" || !existsSync(join(ENRICHED_DIR, `${id}.design.md`));
  });

  console.log(
    `[Stage 3] Model=${model} | Targets=${targetIds.length} | Pending=${queue.length} | Concurrency=${concurrency}`,
  );
  if (queue.length === 0) return;

  let cursor = 0;
  let fatalBillingError: string | null = null;
  async function worker(workerId: number) {
    while (cursor < queue.length && !fatalBillingError) {
      const id = queue[cursor++]!;
      const capPath = join(CAPTURES_DIR, `${id}.json`);
      if (!existsSync(capPath)) {
        state[id] = {
          id,
          name: id,
          slug: id,
          status: "failed",
          error: `Missing Stage 2 capture: ${capPath}`,
          updatedAt: new Date().toISOString(),
        };
        saveState(state);
        continue;
      }
      const capture = JSON.parse(readFileSync(capPath, "utf8")) as Stage2Capture;
      try {
        const entry = await enrichOne(capture, { baseUrl, apiKey, model });
        state[id] = entry;
        saveState(state);
        console.log(
          `[w${workerId}] OK   ${entry.name.padEnd(14)} | ${entry.polarity?.padEnd(5)} | score=${entry.score}/100 | slices=${entry.sliceCount} | attempts=${entry.attempts} | ${Math.round((entry.elapsedMs || 0) / 1000)}s`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        state[id] = {
          id: capture.id,
          name: capture.name,
          slug: capture.slug,
          status: "failed",
          error: msg,
          updatedAt: new Date().toISOString(),
        };
        saveState(state);
        console.error(`[w${workerId}] FAIL ${capture.name}: ${msg}`);
        if (/AccountOverdueError|InsufficientBalance|Arrearage/i.test(msg)) {
          fatalBillingError = msg;
          console.error(`[ABORT] Billing/quota exhausted (${capture.name}) — stopping remaining queue cleanly.`);
          break;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, (_, i) => worker(i + 1)));

  const okEntries = targetIds
    .map((id) => state[id])
    .filter((e): e is Stage3Entry => e?.status === "enriched");
  const failCount = targetIds.filter((id) => state[id]?.status === "failed").length;
  const withTok = okEntries.filter((e) => (e.totalTokens || 0) > 0);
  const sumPrompt = withTok.reduce((a, e) => a + (e.promptTokens || 0), 0);
  const sumCompletion = withTok.reduce((a, e) => a + (e.completionTokens || 0), 0);
  const sumTotal = withTok.reduce((a, e) => a + (e.totalTokens || 0), 0);
  const avgSec =
    okEntries.length > 0
      ? Math.round(okEntries.reduce((a, e) => a + (e.elapsedMs || 0), 0) / okEntries.length / 1000)
      : 0;
  console.log(
    `[Stage 3 DONE] enriched=${okEntries.length}/${targetIds.length} failed=${failCount} avgElapsed=${avgSec}s | tokenMeasured=${withTok.length} prompt=${sumPrompt} completion=${sumCompletion} total=${sumTotal} avgTotalPerSite=${withTok.length ? Math.round(sumTotal / withTok.length) : 0}`,
  );
  if (failCount > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
