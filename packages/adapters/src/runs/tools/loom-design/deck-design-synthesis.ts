/**
 * L2 Deck Style Anchor Recall & Bespoke `Deck DESIGN.md` Vision Synthesis.
 *
 * Extracted cleanly from `presentation-pipeline.ts` so Track B (real semantic anchor recall +
 * vision synthesis of a topic-tailored `Deck DESIGN.md`) runs in parallel with Track A (Slide
 * Outline), with zero canned-template lock-in and zero cheap AI neon fallback colors.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { getLogger } from "@designpod/logging";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "@designpod/studio-engine/reference-hub";
import { buildCompactFontMenuPrompt } from "@designpod/studio-engine/web-design";
import { detectImageMimeType } from "../../../media/image-mime-type.js";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import type { CanonicalDeckAesthetic, SlideOutline } from "./slide-outline.js";
import { loadInspirationItemImageBytes } from "./visual-tool-results.js";

export const MAX_STYLE_ANCHOR_IMAGES = 3;

interface AestheticFallbackPreset {
  readonly aesthetic: CanonicalDeckAesthetic;
  readonly defaultTone: "light" | "dark";
  readonly lightBg: string;
  readonly darkBg: string;
  readonly surface: string;
  readonly surface2: string;
  readonly darkSurface: string;
  readonly darkSurface2: string;
  readonly ink: string;
  readonly ink2: string;
  readonly line: string;
  readonly outlineLight: string;
  readonly outlineDark: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly displayFont: string;
  readonly bodyFont: string;
  readonly monoFont: string;
  readonly displayFallback: string;
  readonly bodyFallback: string;
  readonly archetype: string;
  readonly radiusCard: string;
  readonly artDirection: string;
  readonly surfaceCraft: string;
}

/**
 * Fallback palettes used ONLY when vision synthesis is unavailable/timed out.
 * All accents strictly obey Achromatic-First low-glare discipline (zero banned cyber/Tailwind neons).
 */
const AESTHETIC_FALLBACK_PRESETS: Readonly<
  Record<CanonicalDeckAesthetic, AestheticFallbackPreset>
> = {
  国际瑞士网格: {
    aesthetic: "国际瑞士网格",
    defaultTone: "light",
    lightBg: "#F7F8FA",
    darkBg: "#0D0E10",
    surface: "#FFFFFF",
    surface2: "#EEF0F3",
    darkSurface: "#15171A",
    darkSurface2: "#1E2126",
    ink: "#111318",
    ink2: "#525866",
    line: "rgba(17,19,24,0.12)",
    outlineLight: "#D8DDE6",
    outlineDark: "#2A2E35",
    accent: "#4A6FA5",
    onAccent: "#FFFFFF",
    displayFont: "Space Grotesk",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    displayFallback: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    bodyFallback: "LXGW Neo XiHei, Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    archetype: "swiss-grid-editorial",
    radiusCard: "2px",
    artDirection:
      "clean architectural studio photography, crisp daylight, neutral light stone backdrop, razor-sharp geometry, zero text or watermarks",
    surfaceCraft: "12 栏精密网格、1px 极细发丝分割线、无冗余装饰框、强字阶反差与克制呼吸留白。",
  },
  当代编辑社论: {
    aesthetic: "当代编辑社论",
    defaultTone: "light",
    lightBg: "#FAF8F4",
    darkBg: "#121110",
    surface: "#FFFFFF",
    surface2: "#F2EFE9",
    darkSurface: "#1B1917",
    darkSurface2: "#262320",
    ink: "#171614",
    ink2: "#635E57",
    line: "rgba(23,22,20,0.13)",
    outlineLight: "#E2DDD4",
    outlineDark: "#332F2B",
    accent: "#C83E2B",
    onAccent: "#FAF8F4",
    displayFont: "Playfair Display",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    displayFallback: "KingHwaOldSong, Noto Serif SC, Songti SC, serif",
    bodyFallback: "Noto Serif SC, Songti SC, PingFang SC, serif",
    archetype: "editorial-magazine",
    radiusCard: "0px",
    artDirection:
      "museum exhibition catalog still-life photography, soft north window daylight, warm limestone plinth, matte editorial texture, zero text or watermarks",
    surfaceCraft:
      "无边框编辑画册语言（严禁圆角白卡片墙）：暖纸白底配深墨黑极强字号对比、大面积 ≥40% 呼吸留白、1px 发丝线分栏与实拍静物图版。",
  },
  科技发布会: {
    aesthetic: "科技发布会",
    defaultTone: "dark",
    lightBg: "#F7F6F2",
    darkBg: "#0A0A0B",
    surface: "#FFFFFF",
    surface2: "#EFECE6",
    darkSurface: "#141416",
    darkSurface2: "#1C1C1F",
    ink: "#141413",
    ink2: "#5C5C60",
    line: "rgba(255,255,255,0.10)",
    outlineLight: "#E2DFD9",
    outlineDark: "#242428",
    accent: "#D4845A",
    onAccent: "#0A0A0B",
    displayFont: "Space Grotesk",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    displayFallback: "Chill G Sans, Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    bodyFallback: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    archetype: "obsidian-keynote",
    radiusCard: "2px",
    artDirection:
      "Apple and Polestar flagship keynote studio photography, pure pitch-black obsidian void, sculpted soft titanium rim lighting, precision matte anodized metal and glass, generous negative space, zero text or watermarks",
    surfaceCraft:
      "纯黑深空（#0A0A0B 无色偏纯黑），靠 ≥50% 纯净留白、120–180px 巨型字阶反差、大片感主体摄影与暖钛铜单点聚焦营造旗舰质感。",
  },
  先锋品牌视觉: {
    aesthetic: "先锋品牌视觉",
    defaultTone: "light",
    lightBg: "#FAFAF7",
    darkBg: "#101012",
    surface: "#FFFFFF",
    surface2: "#F2F1EC",
    darkSurface: "#18181B",
    darkSurface2: "#242429",
    ink: "#101014",
    ink2: "#575761",
    line: "rgba(16,16,20,0.14)",
    outlineLight: "#DFDDD6",
    outlineDark: "#2E2E35",
    accent: "#D94A2B",
    onAccent: "#FFFFFF",
    displayFont: "Syne",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    displayFallback: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    bodyFallback: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    archetype: "avant-garde-brand",
    radiusCard: "2px",
    artDirection:
      "bold contemporary brand campaign photography, directional studio light, sculpted geometric props, rich tactile contrast, zero text or watermarks",
    surfaceCraft: "破版展示大字配高张力品牌色锚点与非对称跨栏构图，拒绝平庸 B2B 卡片网格。",
  },
  静奢画册: {
    aesthetic: "静奢画册",
    defaultTone: "light",
    lightBg: "#F7F4EE",
    darkBg: "#161412",
    surface: "#FCFBF8",
    surface2: "#EFEAE0",
    darkSurface: "#1F1C19",
    darkSurface2: "#2B2723",
    ink: "#1E1B18",
    ink2: "#6F675E",
    line: "rgba(30,27,24,0.12)",
    outlineLight: "#E2DBD0",
    outlineDark: "#38322C",
    accent: "#8C6A4A",
    onAccent: "#FCFBF8",
    displayFont: "Cormorant Garamond",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    displayFallback: "Zhuque Fangsong, Noto Serif SC, Songti SC, serif",
    bodyFallback: "Noto Serif SC, Songti SC, PingFang SC, serif",
    archetype: "quiet-luxury-gallery",
    radiusCard: "2px",
    artDirection:
      "quiet luxury editorial photography, warm diffused natural light, travertine stone, brushed bronze and linen textures, refined negative space, zero text or watermarks",
    surfaceCraft:
      "无边框暖砂石与象牙白层次叠色，大面积精致留白（≥45%）与极细香槟古铜分割线，严禁厚边框与圆角卡片墙。",
  },
  工程蓝图: {
    aesthetic: "工程蓝图",
    defaultTone: "dark",
    lightBg: "#F6F7F8",
    darkBg: "#0D0E10",
    surface: "#FFFFFF",
    surface2: "#ECEFF2",
    darkSurface: "#15171A",
    darkSurface2: "#1E2126",
    ink: "#121417",
    ink2: "#5A606A",
    line: "rgba(255,255,255,0.12)",
    outlineLight: "#D8DCE2",
    outlineDark: "#282C33",
    accent: "#6B92B9",
    onAccent: "#0D0E10",
    displayFont: "IBM Plex Sans",
    bodyFont: "IBM Plex Sans",
    monoFont: "IBM Plex Mono",
    displayFallback: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    bodyFallback: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
    archetype: "dark-technical-blueprint",
    radiusCard: "2px",
    artDirection:
      "precision industrial technical photography, cool studio rim light, matte slate aluminum hardware, schematic clarity, zero text or watermarks",
    surfaceCraft:
      "建筑石墨灰阶配低饱和岩灰蓝单点聚焦，大留白与精确对齐建构工程秩序，零荧光霓虹与背景格子网。",
  },
};

function sanitizeHexColor(raw: string | undefined, fallback: string): string {
  const clean = (raw ?? "").trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(clean)) return fallback.toUpperCase();
  return clean;
}

/** Deterministic fallback aesthetic & polarity mapper (used when no vision anchors lock an aesthetic). */
export function inferDeckAestheticAndTone(input: {
  readonly title: string;
  readonly prompt: string;
  readonly designBrief?: string | undefined;
  readonly outline?: SlideOutline | undefined;
  readonly lockedTone?: "light" | "dark" | undefined;
}): { readonly aesthetic: CanonicalDeckAesthetic; readonly tone: "light" | "dark" } {
  const fromOutline = input.outline?.visualDirection;
  const combined = `${input.title}\n${input.prompt}\n${input.designBrief ?? ""}`;

  let aesthetic: CanonicalDeckAesthetic | undefined = fromOutline?.deckAesthetic;
  if (!aesthetic) {
    if (
      /设计史|艺术|博物馆|画册|展览|建筑|文化|历史|社论|杂志|美学|策展|editorial|museum/i.test(
        combined,
      )
    ) {
      aesthetic = "当代编辑社论";
    } else if (/发布会|keynote|新品发布|年度发布|暗黑|曜石|apple|linear/i.test(combined)) {
      aesthetic = "科技发布会";
    } else if (/奢华|高定|珠宝|香氛|酒店|生活方式|美学空间|luxury|boutique/i.test(combined)) {
      aesthetic = "静奢画册";
    } else if (
      /架构|系统设计|技术方案|工程|协议|芯片|基础设施|蓝图|devops|blueprint|architecture/i.test(
        combined,
      )
    ) {
      aesthetic = "工程蓝图";
    } else if (/品牌|营销|campaign|潮牌|创意提案|品牌升级|视觉焕新/i.test(combined)) {
      aesthetic = "先锋品牌视觉";
    } else {
      aesthetic = "国际瑞士网格";
    }
  }

  let tone: "light" | "dark" | undefined = input.lockedTone ?? fromOutline?.tone;
  if (!tone) {
    if (/深色|暗黑|黑底|暗底|夜景|曜石|发布会|keynote|\bdark\b|\bobsidian\b/i.test(combined)) {
      tone = "dark";
    } else if (/浅色|白底|纸白|暖白|画册|编辑|明快|\blight\b/i.test(combined)) {
      tone = "light";
    } else {
      tone = AESTHETIC_FALLBACK_PRESETS[aesthetic].defaultTone;
    }
  }

  return { aesthetic, tone };
}

export function deckSpecPathFor(
  workspacePath: string | undefined,
  outputPath: string | undefined,
  title: string,
): string | undefined {
  if (!workspacePath) return undefined;
  const base = outputPath ? path.basename(outputPath, path.extname(outputPath)) : title;
  const clean =
    base
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "deck";
  return path.join(workspacePath, ".loom", "deck-specs", `${clean}.design.md`);
}

export function tryReadPersistedDeckDesign(specPath: string | undefined): string | undefined {
  if (!specPath || !existsSync(specPath)) return undefined;
  try {
    const content = readFileSync(specPath, "utf8").trim();
    return content.length >= 80 ? content : undefined;
  } catch {
    return undefined;
  }
}

export function tryPersistDeckDesign(
  specPath: string | undefined,
  markdown: string,
): string | undefined {
  if (!specPath || !markdown.trim()) return undefined;
  try {
    mkdirSync(path.dirname(specPath), { recursive: true });
    writeFileSync(specPath, `${markdown.trim()}\n`, "utf8");
    return specPath;
  } catch {
    return undefined;
  }
}

export async function loadNormalizedLibraryImage(
  inspSvc: LoomInspirationService,
  kind: "slides" | "dataviz",
  item: WebInspirationItem,
  namePrefix: string,
): Promise<AgentInputImage | null> {
  try {
    const raw = await loadInspirationItemImageBytes(inspSvc, {
      kind,
      id: item.id,
      imagePath: item.imagePath,
      thumbnailUrl: item.thumbnailUrl,
    });
    if (!raw || raw.byteLength === 0) return null;
    const mime = detectImageMimeType(raw);
    if (!mime) return null;
    const normalized = await normalizeReferenceImageForModel(raw, mime, 1024);
    const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
    return {
      name: `${namePrefix}.${ext}`,
      mimeType: normalized.mimeType,
      data: normalized.data,
    };
  } catch {
    return null;
  }
}

export interface RecalledDeckAnchors {
  readonly items: readonly WebInspirationItem[];
  readonly images: readonly AgentInputImage[];
  readonly labels: readonly string[];
  readonly origins: readonly ReferenceOrigin[];
  readonly resolvedAesthetic?: string | undefined;
}

/**
 * Recalls 2-3 theme-matched style anchor slides (Personal Library first -> real semantic search
 * across the 1,079-item slides catalog).
 */
export async function recallDeckStyleAnchors(input: {
  readonly title: string;
  readonly prompt: string;
  readonly visualSearchQuery: string;
  readonly tone: "light" | "dark";
  readonly referenceStrategy: ReferenceStrategy;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly inspirationService?: LoomInspirationService | undefined;
}): Promise<RecalledDeckAnchors> {
  const items: WebInspirationItem[] = [];
  const images: AgentInputImage[] = [];
  const labels: string[] = [];
  const origins: ReferenceOrigin[] = [];
  let resolvedAesthetic: string | undefined;

  const initialPlan = planLayeredReferenceCounts(
    input.referenceStrategy,
    MAX_STYLE_ANCHOR_IMAGES,
    0,
  );
  if (initialPlan.allowPersonal && initialPlan.personalCap > 0 && input.personalAssetStore) {
    try {
      const personalAnchors = await recallPersonalStyleReferences({
        store: input.personalAssetStore,
        modality: "slides",
        query: `${input.title} ${input.prompt}`.slice(0, 240),
        maxRefs: initialPlan.personalCap,
        strategy: input.referenceStrategy,
      });
      for (const hit of personalAnchors) {
        if (images.length >= initialPlan.personalCap) break;
        const bytes = hit.readBytes();
        if (!bytes) continue;
        const mime = detectImageMimeType(bytes);
        if (!mime) continue;
        const normalized = await normalizeReferenceImageForModel(bytes, mime, 1024).catch(
          () => null,
        );
        if (!normalized) continue;
        const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
        images.push({
          name: `slides-personal-anchor-${hit.assetId.slice(0, 12)}.${ext}`,
          mimeType: normalized.mimeType,
          data: normalized.data,
        });
        labels.push(`个人资产 · ${hit.title}`);
        origins.push("personal-library");
        items.push({
          id: hit.id,
          sourceId: "personal-library",
          sourceName: "personal-library",
          title: hit.title,
          category: "个人资产库演示参考",
          scope: "module",
          carrier: "screenshot",
          styles: hit.style ? [hit.style] : [],
          tags: [],
          description: hit.usage ?? "",
          thumbnailUrl: "",
          fetchedAt: Date.now(),
        });
      }
    } catch {
      // Non-blocking: fall through to public semantic search
    }
  }

  const { allowPublic, publicNeeded } = planLayeredReferenceCounts(
    input.referenceStrategy,
    MAX_STYLE_ANCHOR_IMAGES,
    images.length,
  );
  if (allowPublic && publicNeeded > 0 && input.inspirationService) {
    try {
      // Pass real semantic query `q` WITHOUT locking a rigid 1-of-6 style bucket so diverse topics
      // pull genuinely topic-tailored high-score anchors!
      const anchorArgs = {
        tone: input.tone,
        q: input.visualSearchQuery || `${input.title} ${input.prompt}`.slice(0, 180),
      };
      const anchorSet =
        typeof input.inspirationService.pickSlidesAnchorSetAsync === "function"
          ? await input.inspirationService.pickSlidesAnchorSetAsync(anchorArgs)
          : input.inspirationService.pickSlidesAnchorSet(anchorArgs);
      if (anchorSet.aesthetic) resolvedAesthetic = anchorSet.aesthetic;
      const pickedPublic = anchorSet.items.slice(0, publicNeeded);
      const loaded = await Promise.all(
        pickedPublic.map((item, idx) =>
          loadNormalizedLibraryImage(
            input.inspirationService!,
            "slides",
            item,
            `slides-anchor-${idx === 0 ? "cover" : idx === 1 ? "metrics" : "content"}`,
          ),
        ),
      );
      for (let idx = 0; idx < pickedPublic.length; idx += 1) {
        const item = pickedPublic[idx]!;
        items.push(item);
        const img = loaded[idx];
        if (img) {
          images.push(img);
          labels.push(item.title || `风格锚点 ${images.length}`);
          origins.push("public-inspiration");
        }
      }
    } catch {
      // Non-blocking: proceed with fallback Deck DESIGN.md if inspiration service unavailable
    }
  }

  return { items, images, labels, origins, resolvedAesthetic };
}

/** Deterministic ODB-standard Deck DESIGN.md fallback (100% compatible with parseDesignSystemMarkdown). */
export function buildFallbackDeckDesignMarkdown(input: {
  readonly title: string;
  readonly aesthetic: CanonicalDeckAesthetic;
  readonly tone: "light" | "dark";
  readonly outline?: SlideOutline | undefined;
  readonly anchorItems: readonly WebInspirationItem[];
}): string {
  const preset = AESTHETIC_FALLBACK_PRESETS[input.aesthetic];
  const dir = input.outline?.visualDirection;
  const lightBg = sanitizeHexColor(dir?.lightBg, preset.lightBg);
  const darkBg = sanitizeHexColor(dir?.darkBg, preset.darkBg);
  const accent = sanitizeHexColor(dir?.accent, preset.accent);
  const isDark = input.tone === "dark";
  const bg = isDark ? darkBg : lightBg;
  const surface = isDark ? preset.darkSurface : preset.surface;
  const surface2 = isDark ? preset.darkSurface2 : preset.surface2;
  const ink = isDark ? "#F5F7FA" : preset.ink;
  const ink2 = isDark ? "#98A2B3" : preset.ink2;
  const line = isDark ? "rgba(255,255,255,0.14)" : preset.line;
  const iconFamily = dir?.iconFamily ?? "lucide";
  const anchorLines = input.anchorItems
    .slice(0, 3)
    .map(
      (it, idx) =>
        `- 锚点 ${idx + 1}（${it.category}）：${it.title}${it.description ? ` — ${it.description.slice(0, 120)}` : ""}`,
    );

  return [
    "---",
    `name: ${JSON.stringify(`${input.aesthetic} · ${input.title}`)}`,
    `description: ${JSON.stringify(`为「${input.title}」锁定的 16:9 演示视觉规范（${input.aesthetic} · ${isDark ? "深色" : "浅色"}基调）`)}`,
    'source: "loom-deck-synthesis"',
    'modality: "presentation"',
    'captureMode: "curated-anchors"',
    'density: "comfortable"',
    `polarity: ${JSON.stringify(input.tone)}`,
    "confidence: 0.92",
    "---",
    "",
    `# Deck DESIGN.md · ${input.title}`,
    "",
    "## Overview",
    "",
    `整套演示锁定单一视觉语言 **${input.aesthetic}**（主基调：${isDark ? "深色" : "浅色"}，封面与呼吸页可做极性翻转），以 1280×720 固定舞台呈现出版级版式节奏与高对比信息层级。${preset.surfaceCraft}`,
    "",
    "## Colors",
    "",
    `主底色占比 60–75%、主墨字色占 20–30%、单一强调色 \`${accent}\` 严格控制在 5–10% 用于核心数字与视觉焦点。`,
    "",
    "```yaml",
    "colors:",
    `  accent: "${accent}"`,
    "  light:",
    `    primary: "${accent}"`,
    `    on-primary: "${preset.onAccent}"`,
    `    secondary: "${preset.ink2}"`,
    `    on-secondary: "#FFFFFF"`,
    `    background: "${lightBg}"`,
    `    on-background: "${preset.ink}"`,
    `    surface: "${preset.surface}"`,
    `    surface-container: "${preset.surface2}"`,
    `    on-surface: "${preset.ink}"`,
    `    on-surface-variant: "${preset.ink2}"`,
    `    outline-variant: "${preset.outlineLight}"`,
    "  dark:",
    `    primary: "${accent}"`,
    `    on-primary: "${preset.onAccent}"`,
    `    secondary: "#98A2B3"`,
    `    on-secondary: "#0A0A0B"`,
    `    background: "${darkBg}"`,
    `    on-background: "#F5F7FA"`,
    `    surface: "${preset.darkSurface}"`,
    `    surface-container: "${preset.darkSurface2}"`,
    `    on-surface: "#F5F7FA"`,
    `    on-surface-variant: "#98A2B3"`,
    `    outline-variant: "${preset.outlineDark}"`,
    "```",
    "",
    "```css",
    ":root {",
    `  --bg: ${bg};`,
    `  --bg-flip: ${isDark ? lightBg : darkBg};`,
    `  --surface: ${surface};`,
    `  --surface-2: ${surface2};`,
    `  --ink: ${ink};`,
    `  --ink-2: ${ink2};`,
    `  --line: ${line};`,
    `  --accent: ${accent};`,
    `  --on-accent: ${preset.onAccent};`,
    "}",
    "```",
    "",
    "## Typography",
    "",
    `全套锁定 2 组字体（展示标题 \`${preset.displayFont}\` + 正文 \`${preset.bodyFont}\`）与 1 组等宽数字字体（\`${preset.monoFont}\`），严格收口为 5 档字号。`,
    "",
    "```yaml",
    "typography:",
    "  display-xl:",
    `    fontFamily: "${preset.displayFont}"`,
    `    substitute: "${preset.displayFont}"`,
    `    fallback: "${preset.displayFallback}"`,
    "    fontSize: 68px",
    "    fontWeight: 500",
    "    lineHeight: 78px",
    "    letterSpacing: -0.025em",
    "  headline-lg:",
    `    fontFamily: "${preset.displayFont}"`,
    `    substitute: "${preset.displayFont}"`,
    `    fallback: "${preset.displayFallback}"`,
    "    fontSize: 44px",
    "    fontWeight: 500",
    "    lineHeight: 54px",
    "    letterSpacing: -0.02em",
    "  title-md:",
    `    fontFamily: "${preset.bodyFont}"`,
    `    substitute: "${preset.bodyFont}"`,
    `    fallback: "${preset.bodyFallback}"`,
    "    fontSize: 22px",
    "    fontWeight: 500",
    "    lineHeight: 30px",
    "    letterSpacing: -0.01em",
    "  body-md:",
    `    fontFamily: "${preset.bodyFont}"`,
    `    substitute: "${preset.bodyFont}"`,
    `    fallback: "${preset.bodyFallback}"`,
    "    fontSize: 18px",
    "    fontWeight: 400",
    "    lineHeight: 28px",
    "    letterSpacing: 0px",
    "  mono-sm:",
    `    fontFamily: "${preset.monoFont}"`,
    `    substitute: "${preset.monoFont}"`,
    '    fallback: "ui-monospace, SFMono-Regular, Menlo, monospace"',
    "    fontSize: 14px",
    "    fontWeight: 500",
    "    lineHeight: 20px",
    "    letterSpacing: 0.04em",
    "```",
    "",
    "## Layout & Spacing",
    "",
    "- 舞台固定 **1280×720（16:9）**，隐形 12 列网格，左右安全边距 `64px`、上下安全边距 `56px`，底栏页脚统一 `28px` 高。",
    "- 每页保持 ≥40% 呼吸留白，相邻页切换构图骨架，严禁圆角卡片墙。",
    "",
    "```yaml",
    "spacing:",
    "  stage-margin-x: 64px",
    "  stage-margin-y: 56px",
    "  grid-gutter: 24px",
    "  block-gap: 32px",
    "  footer-height: 28px",
    "```",
    "",
    "## Materials & Surface Craft",
    "",
    preset.surfaceCraft,
    "",
    "```yaml",
    "materials:",
    `  archetype: "${preset.archetype}"`,
    `  ground-texture: "${isDark ? "matte-obsidian-fine-grain" : "matte-paper-surface"}"`,
    `  edge-specular: "1px hairline rule (${line})"`,
    '  shadow-craft: "flat-tonal-planes-no-drop-shadow-clutter"',
    `  asset-icon-finish: "${iconFamily} 1.75px monochrome stroke icons"`,
    "```",
    "",
    "## Shapes",
    "",
    "克制几何轮廓，优先用留白与 1px 发丝线建构层级，严禁磨砂卡墙与框套框。",
    "",
    "```yaml",
    "rounded:",
    `  sm: "${preset.radiusCard}"`,
    `  md: "${preset.radiusCard}"`,
    '  lg: "4px"',
    '  full: "9999px"',
    "```",
    "",
    "## Imagery & Iconography",
    "",
    `- **配图统一美术指导**：${preset.artDirection}。`,
    "- 所有配图画内零文字、零水印；个人品牌 Logo/产品实拍图优先原样使用。",
    `- **图标规范**：整套统一使用 \`${iconFamily}\` 线框图标，严禁 Emoji。`,
    "- **跨库图表收色规则**：参考图仅借几何骨架，色彩 100% 映射到本规范 `:root`。",
    "",
    "## Do's & Don'ts",
    "",
    "### Do",
    "- 严格使用本规范锁定的色板、5 档字阶与 1280×720 边距，靠留白和字号反差立层级。",
    "- 数据页与架构页使用无框内联 `<svg>` 图表/流程图，100% 收色到 `:root`。",
    "- 封面与关键页配同世界观的高质感实拍/静物图版或清晰视觉锚点。",
    "",
    "### Don't",
    "- 严禁廉价磨砂玻璃、半透明脏灰暗卡、卡片彩色竖条/顶条、荧光霓虹色与发蓝深底。",
    "- 严禁缩小正文到 16px 以下、严禁中文大标题砸成 700 粗黑体或照抄英文装饰眉标。",
    ...(anchorLines.length > 0 ? ["", "## 同主题参考锚点", ...anchorLines] : []),
  ].join("\n");
}

/** Focused, style-neutral Art Director instructions for live vision-to-DESIGN.md synthesis. */
const DECK_DESIGN_SYNTHESIS_INSTRUCTIONS = [
  "You are a Principal Presentation Art Director (Pentagram / Apple Keynote). You have NO tools.",
  "Inspect the attached 2-3 real presentation anchor images to synthesize ONE complete, ODB-standard `DESIGN.md` in Chinese that faithfully captures their REAL visual soul — actual palette, bold color blocks or editorial quietness, typography weight tension, corner radius, surface materiality (matte, paper, glass, bold solid planes, or structured grids), and art direction. NEVER flatten expressive, colorful, playful, or high-contrast anchors into generic monochrome minimalism.",
  "Output ONLY clean Markdown starting with YAML frontmatter `---` (no outer code fence, no preamble).",
  "REQUIRED STRUCTURE (valid YAML + CSS blocks):",
  '0. YAML Frontmatter: `name`, `description`, `source: "loom-deck-synthesis"`, `modality: "presentation"`, `density: "comfortable"`, `polarity: "light"|"dark"`, `confidence: 0.92`.',
  "1. `# Deck DESIGN.md · <Title>` + `## Overview`: name the authentic visual direction extracted directly from the anchor images (never force a canned bucket name), base polarity, planned polarity-flip / color-block moments, and signature visual motifs.",
  "2. `## Colors`: extract the REAL color hierarchy directly from the anchor images (neutral + brand/accent proportions true to the anchors; guarantee WCAG >=4.5:1 for body text and >=3:1 for large display). Include BOTH a ```yaml `colors:` block (`accent`, `light:`, `dark:` with exact 6-digit hex) AND a ```css `:root` block (`--bg`, `--bg-flip`, `--surface`, `--surface-2`, `--ink`, `--ink-2`, `--line`, `--accent`, `--on-accent`).",
  "3. `## Typography`: ```yaml `typography:` locking 2 font families + 1 mono family across 5 stops calibrated strictly to 1280×720 (`display-xl` 60–78px, `headline-lg` 38–50px, `title-md` 20–24px, `body-md` 17–19px, `mono-sm` 13–14px), matching the anchor images' real display weight (regular/medium for refined editorial, bold 600–700 when anchors use bold poster typography). Choose fonts strictly from the DesignPod curated commercial-free library below (include both Latin + Chinese faces).",
  buildCompactFontMenuPrompt("presentation"),
  "4. `## Layout & Spacing`: 1280×720 invisible 12-column grid (`64px` X / `56px` Y / `28px` footer), breathing whitespace & alignment rhythm faithful to the anchors, plus ```yaml `spacing:` block.",
  "5. `## Materials & Surface Craft` + `## Shapes`: describe the exact surface materiality & corner radius observed in the anchors (borderless editorial, solid color blocks, crisp bento cards, or refined glass — whatever the anchors genuinely use; only forbid unmotivated muddy AI clutter), with ```yaml `materials:` and `rounded:` blocks.",
  "6. `## Imagery & Iconography`: unified photography/plate art direction matching the anchors, 1 icon family, and strict cross-library chart recoloring into `:root`.",
  "7. `## Do's & Don'ts`: 3 crisp `### Do` + 3 crisp `### Don't` bullets tailored to this specific visual system (always forbidding copied English HUD eyebrows on Chinese decks and unreadable low-contrast text).",
].join("\n");

function ensureStandardDeckDesignMarkdown(rawMd: string, fallbackMd: string): string {
  const trimmed = rawMd.trim();
  const hasYamlColors =
    /```yaml[\s\S]*?\bcolors\s*:[\s\S]*?(?:\blight\s*:|\bdark\s*:)[\s\S]*?```/i.test(trimmed);
  const hasRootCss = /:root\s*\{[\s\S]*?--bg\s*:[\s\S]*?--accent\s*:[\s\S]*?\}/i.test(trimmed);
  const hasTypographyYaml =
    /```yaml[\s\S]*?\btypography\s*:[\s\S]*?(?:fontFamily|families|display_font|body_font|display-xl|scale)\s*:[\s\S]*?```/i.test(
      trimmed,
    );
  const hasTypographyHeading = /^##\s+Typography\b/im.test(trimmed);
  if (hasYamlColors && hasRootCss && (hasTypographyYaml || hasTypographyHeading)) {
    return trimmed;
  }
  if (trimmed.length >= 160 && hasRootCss) {
    const fallbackColorsMatch = /## Colors[\s\S]*?(?=\n## |$)/i.exec(fallbackMd);
    const fallbackTypoMatch = /## Typography[\s\S]*?(?=\n## |$)/i.exec(fallbackMd);
    const fallbackMaterialsMatch = /## Materials & Surface Craft[\s\S]*?(?=\n## |$)/i.exec(
      fallbackMd,
    );
    const fallbackShapesMatch = /## Shapes[\s\S]*?(?=\n## |$)/i.exec(fallbackMd);
    const supplements: string[] = [];
    if (!hasYamlColors && !/^##\s+Colors\b/im.test(trimmed) && fallbackColorsMatch) {
      supplements.push(fallbackColorsMatch[0].trim());
    }
    if (!hasTypographyYaml && !hasTypographyHeading && fallbackTypoMatch) {
      supplements.push(fallbackTypoMatch[0].trim());
    }
    if (
      !/```yaml[\s\S]*?\bmaterials\s*:/i.test(trimmed) &&
      !/^##\s+Materials\b/im.test(trimmed) &&
      fallbackMaterialsMatch
    ) {
      supplements.push(fallbackMaterialsMatch[0].trim());
    }
    if (
      !/```yaml[\s\S]*?\brounded\s*:/i.test(trimmed) &&
      !/^##\s+Shapes\b/im.test(trimmed) &&
      fallbackShapesMatch
    ) {
      supplements.push(fallbackShapesMatch[0].trim());
    }
    return supplements.length > 0 ? `${trimmed}\n\n${supplements.join("\n\n")}` : trimmed;
  }
  return fallbackMd;
}

export async function synthesizeDeckDesignMarkdown(input: {
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly aesthetic: CanonicalDeckAesthetic;
  readonly tone: "light" | "dark";
  readonly outline?: SlideOutline | undefined;
  readonly anchorItems: readonly WebInspirationItem[];
  readonly anchorImages: readonly AgentInputImage[];
  readonly allowVisionInput: boolean;
  readonly signal?: AbortSignal | undefined;
  readonly enableInTests?: boolean | undefined;
}): Promise<string> {
  const fallback = buildFallbackDeckDesignMarkdown({
    title: input.title,
    aesthetic: input.aesthetic,
    tone: input.tone,
    outline: input.outline,
    anchorItems: input.anchorItems,
  });
  if (
    !input.runtime ||
    !input.runModel ||
    (process.env.VITEST && !input.enableInTests) ||
    input.signal?.aborted
  ) {
    return fallback;
  }

  const runId = `loom-deck-design-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = (): void => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });

  const anchorMeta = input.anchorItems
    .slice(0, MAX_STYLE_ANCHOR_IMAGES)
    .map(
      (it, i) =>
        `- 风格锚点 ${i + 1}（${it.category}）：${it.title}${it.description ? ` — ${it.description}` : ""}`,
    )
    .join("\n");
  const promptText = [
    `演示标题：${input.title}`,
    `锁定明暗基调：${input.tone === "dark" ? "暗色（纯黑/石墨底）" : "浅色（暖白/画册纸底）"}`,
    `用户需求：${input.prompt.trim().slice(0, 900)}`,
    input.outline?.storyline ? `故事线：${input.outline.storyline}` : "",
    anchorMeta ? `本次按主题检索到的真实参考锚点：\n${anchorMeta}` : "",
    input.anchorImages.length > 0 && input.allowVisionInput
      ? "请直接观察附带的真实参考图，提炼出贴合本次主题、整套 100% 统一的专属 Deck DESIGN.md。"
      : "请结合主题氛围与锚点摘要，输出整套 100% 统一的专属 Deck DESIGN.md。",
  ]
    .filter(Boolean)
    .join("\n\n");

  const effectiveModel: AgentRunModel =
    input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;

  const runSynthesisPass = async (withVision: boolean, suffix: string): Promise<string> => {
    const passRunId = `${runId}${suffix}`;
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: passRunId,
        runId: passRunId,
        model: effectiveModel,
        instructions: DECK_DESIGN_SYNTHESIS_INSTRUCTIONS,
        prompt: promptText,
        ...(withVision && input.anchorImages.length > 0
          ? { currentTurnImages: [...input.anchorImages.slice(0, MAX_STYLE_ANCHOR_IMAGES)] }
          : {}),
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: passRunId,
        traceId: input.traceId ?? passRunId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId: passRunId,
        signal: controller.signal,
      },
    )) {
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    return (chunks.join("").trim() || doneText || "").trim();
  };

  try {
    const canTryVision = input.allowVisionInput && input.anchorImages.length > 0;
    let raw: string;
    try {
      raw = await runSynthesisPass(canTryVision, "");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (canTryVision && !controller.signal.aborted && /cannot read images|image/i.test(msg)) {
        raw = await runSynthesisPass(false, "-text");
      } else {
        throw err;
      }
    }
    const cleaned = raw
      .replace(/^```(?:markdown|md)?\s*\r?\n/i, "")
      .replace(/\r?\n```$/i, "")
      .trim();
    if (cleaned.length >= 120 && /--bg\s*:|#\s*Deck|##\s*Colors/i.test(cleaned)) {
      return ensureStandardDeckDesignMarkdown(cleaned, fallback);
    }
    return fallback;
  } catch (err) {
    getLogger().warn("loom_presentation.deck_design_synthesis_fallback", {
      aesthetic: input.aesthetic,
      error: err instanceof Error ? err.message : String(err),
    });
    return fallback;
  } finally {
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}
