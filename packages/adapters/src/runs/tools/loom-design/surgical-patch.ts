import type { StagedExistingAsset } from "./design-packet.js";

export type ArtifactEditMode = "auto" | "patch" | "rewrite";

export interface SurgicalPatchBlock {
  readonly search: string;
  readonly replace: string;
}

export interface ApplySurgicalPatchesResult {
  readonly content: string;
  readonly appliedCount: number;
  readonly failedCount: number;
  readonly changed: boolean;
  readonly failureReason?: string | undefined;
}

const FULL_REDESIGN_RE =
  /(?:推倒重做|全部重写|彻底重构|从头重新生成|重新设计整页|换一套全新|彻底换风格|整页重做|redesign from scratch|rewrite (?:the )?(?:entire|whole)|start over|completely redesign)/i;

const SELECTION_CONTEXT_RE =
  /(?:data-loom-id|CSS Selector|css_selector|outerHTML|选中元素|所选元素|选中区块|当前选中|target_selector|<[a-z]+[^>]*\bclass=)/i;

export function parseArtifactEditMode(raw: unknown): ArtifactEditMode {
  if (raw === "patch" || raw === "rewrite" || raw === "auto") return raw;
  return "auto";
}

/**
 * Decides whether editing an existing artifact should use surgical patch mode
 * (preserving untouched DOM/sections 100%) instead of a full-page rewrite.
 */
export function shouldUseSurgicalPatch(input: {
  readonly existingContent?: string | undefined;
  readonly editMode?: ArtifactEditMode | undefined;
  readonly prompt: string;
  readonly targetSelector?: string | undefined;
  readonly format: "webpage" | "presentation" | "document";
}): boolean {
  const existing = input.existingContent?.trim() ?? "";
  if (existing.length < 40) return false;

  const mode = input.editMode ?? "auto";
  if (mode === "rewrite") return false;
  if (mode === "patch") return true;

  if (FULL_REDESIGN_RE.test(input.prompt)) return false;
  if (input.targetSelector?.trim()) return true;
  if (SELECTION_CONTEXT_RE.test(input.prompt)) return true;

  // In `auto` mode, any revision against an existing card defaults to surgical patch
  // so untouched sections, copy, layout, and embedded assets stay rock-solid.
  return true;
}

export const SURGICAL_PATCH_INSTRUCTIONS = [
  "You are a precision frontend & design surgical editor.",
  "Your job is to apply ONLY the requested changes to the existing file without disturbing any untouched sections, CSS tokens, layouts, images, or scripts.",
  "Output one or more patch blocks using this EXACT format (no prose before or after unless brief):",
  "<<<SEARCH",
  "<exact contiguous snippet from the existing file>",
  "===",
  "<replacement snippet>",
  ">>>REPLACE",
  "Rules:",
  "1. Every <<<SEARCH snippet MUST be copied verbatim from the existing file with enough surrounding lines (2-5 lines) to match uniquely.",
  "2. Keep patches minimal and focused strictly on what the user asked to change.",
  "3. Never omit, summarize, or use '...' placeholders inside <<<SEARCH or === blocks.",
  "4. Preserve all existing image URLs, design tokens, and responsive behavior unless explicitly asked to change them.",
  "5. When editing inside an <svg>, prefer patching ONLY the inner <text>/<rect>/<path> lines without touching the outer <svg ...> or </svg> tags. If you must touch <svg>, <defs>, <section>, or <style> boundaries, ALWAYS include the complete matching opening and closing tags (never leave orphaned </defs>, <g>, <text>, or </svg> fragments).",
  "6. Strictly close EVERY <<<SEARCH block with ONE === separator and ONE >>>REPLACE terminator — NEVER omit >>>REPLACE between two patch blocks or leak raw === lines into the replacement HTML.",
].join("\n");

const LOCAL_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#][^\s"'`)]*)?$/i;

/**
 * Extract existing local/workspace image URLs embedded in an HTML document (from `<img src>`,
 * CSS `url(...)`, or JS string literals) so surgical edits and auto-polish never drop or break
 * existing page photography.
 */
export function extractPreservedImageUrlsFromHtml(html: string): string[] {
  if (!html) return [];
  const seen = new Set<string>();
  const add = (raw: string | undefined) => {
    const val = raw?.trim();
    if (
      !val ||
      val.startsWith("data:") ||
      val.startsWith("blob:") ||
      val.startsWith("http://") ||
      val.startsWith("https://")
    ) {
      return;
    }
    if (
      val.startsWith("/api/loom/files/") ||
      (LOCAL_IMAGE_EXT_RE.test(val) &&
        (val.startsWith("../") ||
          val.startsWith("./") ||
          val.startsWith("/") ||
          val.startsWith("outputs/") ||
          val.startsWith("inputs/") ||
          val.startsWith("assets/")))
    ) {
      seen.add(val);
    }
  };

  for (const m of html.matchAll(/\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    add(m[1]);
  }
  for (const m of html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
    add(m[1]);
  }
  for (const m of html.matchAll(
    /["']((?:\/api\/loom\/files\/[^"']+)|(?:\.\.?\/[^"']+\.(?:png|jpe?g|webp|gif|avif)(?:[?#][^"']*)?))["']/gi,
  )) {
    add(m[1]);
  }
  return [...seen].slice(0, 24);
}

const MAX_SURGICAL_SOURCE_CHARS = 140_000;

const GLOBAL_DECK_EDIT_RE =
  /(?:所有页|全部页|每一页|每页都|整套|整份\s*ppt|全部幻灯片|全局配色|统一字体|全篇风格|all slides|every slide|entire deck|whole presentation)/i;

/**
 * Extracts a compact `:root { ... }` custom-property summary from `<head>` so sliced single-slide
 * or single-section surgical patches keep 100% consistent design tokens without passing the whole file.
 */
export function extractRootCssVarsSummary(html: string): string {
  const blocks: string[] = [];
  for (const m of html.matchAll(/:root\s*\{([^}]{1,3500})\}/gi)) {
    const body = (m[1] ?? "").trim();
    if (body) blocks.push(`:root {\n${body}\n}`);
  }
  return blocks.join("\n").slice(0, 3_500);
}

function extractAnchorSnippetsFromPrompt(prompt: string, targetSelector?: string): string[] {
  const anchors: string[] = [];
  const push = (raw: string | undefined) => {
    const cleaned = raw?.replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length < 3 || cleaned.length > 260) return;
    if (!anchors.includes(cleaned)) anchors.push(cleaned);
  };

  if (targetSelector?.trim()) {
    for (const idMatch of targetSelector.matchAll(/#([a-zA-Z][\w-]{2,})/g)) {
      push(`id="${idMatch[1]}"`);
      push(`id='${idMatch[1]}'`);
    }
    for (const loomIdMatch of targetSelector.matchAll(/data-loom-id=["']([^"']+)["']/gi)) {
      push(`data-loom-id="${loomIdMatch[1]}"`);
    }
    for (const clsMatch of targetSelector.matchAll(/\.([a-zA-Z][\w-]{2,})/g)) {
      push(clsMatch[1]);
    }
  }

  for (const attrMatch of prompt.matchAll(/data-loom-id\s*=\s*["']([^"']+)["']/gi)) {
    push(`data-loom-id="${attrMatch[1]}"`);
  }
  // Support Canvas BasicCanvasNode (`[元素 1] <tag> (selector)`) & Detail Workspace (`DOM 路径：...`)
  for (const selMatch of prompt.matchAll(
    /(?:\[(?:元素|Element)\s*\d+\]\s*<[a-z0-9-]+>\s*\(([^)\n]{2,200})\)|(?:DOM\s*路径|DOM\s*path)\s*[：:]\s*([^\n）)]{2,200}))/gi,
  )) {
    const rawSel = (selMatch[1] ?? selMatch[2] ?? "").trim();
    if (!rawSel || rawSel === "root") continue;
    for (const idMatch of rawSel.matchAll(/#([a-zA-Z][\w-]{2,})/g)) {
      push(`id="${idMatch[1]}"`);
      push(`id='${idMatch[1]}'`);
    }
    for (const clsMatch of rawSel.matchAll(/\.([a-zA-Z][\w-]{2,})/g)) {
      push(clsMatch[1]);
    }
  }
  for (const htmlBlock of prompt.matchAll(/```(?:html)?\s*\r?\n([\s\S]{8,600}?)\r?\n```/gi)) {
    const inner = htmlBlock[1]?.trim();
    if (inner) {
      push(inner.slice(0, 180));
      const textOnly = inner
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (textOnly.length >= 4) push(textOnly.slice(0, 120));
    }
  }
  // Support unfenced `HTML：\n<...>` emitted by BasicCanvasNode element anchors
  for (const rawHtml of prompt.matchAll(/HTML\s*[：:]\s*\r?\n(<[^\n]{6,260}>)/gi)) {
    const inner = rawHtml[1]?.trim();
    if (inner) {
      push(inner.slice(0, 180));
      const textOnly = inner
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (textOnly.length >= 4) push(textOnly.slice(0, 120));
    }
  }
  for (const textLine of prompt.matchAll(
    /^(?:文本|元素文本|区块文本|Text|Element text|Block text)\s*[：:]\s*(.{4,140})$/gim,
  )) {
    push(textLine[1]);
  }
  for (const quoted of prompt.matchAll(/[「"『]([^」"』]{3,80})[」"』]/g)) {
    push(quoted[1]);
  }
  return anchors.slice(0, 16);
}

/**
 * Resolves a single target 1-based slide number for surgical PPT edits so untouched slides stay
 * physically isolated and byte-for-byte locked. Returns `null` for multi-slide or deck-wide edits.
 */
export function resolveTargetPresentationSlideNumber(
  fullHtml: string,
  prompt: string,
  targetSelector?: string,
): number | null {
  if (!fullHtml || GLOBAL_DECK_EDIT_RE.test(prompt)) return null;

  // Locate top-level slide sections (matching `data-loom-slide` or `.loom-slide`).
  const slideRegex = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  const slides: Array<{ readonly num: number; readonly raw: string }> = [];
  let seq = 0;
  for (const m of fullHtml.matchAll(slideRegex)) {
    const attrs = m[1] ?? "";
    if (!/data-loom-slide|loom-slide|data-slide/i.test(attrs)) continue;
    seq += 1;
    const explicitNum =
      /\bdata-loom-slide\s*=\s*["']?(\d+)["']?/i.exec(attrs)?.[1] ??
      /\bdata-slide\s*=\s*["']?(\d+)["']?/i.exec(attrs)?.[1];
    const num = explicitNum ? Number(explicitNum) : seq;
    slides.push({ num: Number.isFinite(num) && num >= 1 ? num : seq, raw: m[0] });
  }
  if (slides.length < 2) return null;

  const totalSlides = slides.length;
  const validNums = new Set(slides.map((s) => s.num));
  const mentioned = new Set<number>();
  const combinedHint = `${targetSelector ?? ""}\n${prompt}`;

  for (const m of combinedHint.matchAll(/data-(?:loom-)?slide\s*=\s*["']?(\d+)["']?/gi)) {
    const n = Number(m[1]);
    if (validNums.has(n)) mentioned.add(n);
  }
  for (const m of prompt.matchAll(/第\s*(\d{1,2})(?:\s*\/\s*\d{1,2})?\s*(?:页|张|屏|张幻灯片)/g)) {
    const n = Number(m[1]);
    if (validNums.has(n)) mentioned.add(n);
  }
  for (const m of prompt.matchAll(/\bslide\s*#?\s*(\d{1,2})(?:\s*\/\s*\d{1,2})?\b/gi)) {
    const n = Number(m[1]);
    if (validNums.has(n)) mentioned.add(n);
  }
  if (mentioned.size === 0) {
    if (/(?:封面|第一页|第1页|首页|cover\s+slide)/i.test(prompt) && validNums.has(1)) {
      mentioned.add(1);
    }
    if (/(?:最后一页|尾页|末页|ending\s+slide|closing\s+slide)/i.test(prompt)) {
      const last = slides[totalSlides - 1]?.num;
      if (last) mentioned.add(last);
    }
  }

  if (mentioned.size === 1) {
    return [...mentioned][0] ?? null;
  }
  if (mentioned.size > 1) {
    return null;
  }

  // Fallback: match selected outerHTML / quoted text anchor uniquely to a single slide.
  const anchors = extractAnchorSnippetsFromPrompt(prompt, targetSelector);
  for (const anchor of anchors) {
    const hits = slides.filter((s) => s.raw.includes(anchor));
    if (hits.length === 1) {
      return hits[0]!.num;
    }
  }
  return null;
}

export interface WebpageTargetSlice {
  readonly slice: string;
  readonly sliceStart: number;
  readonly sliceEnd: number;
  readonly headCssSummary: string;
  readonly label: string;
}

/**
 * Locates the smallest top-level semantic block (`<header>`, `<nav>`, `<section>`, `<article>`,
 * `<footer>`) inside a webpage matching `targetSelector` or selected HTML/text anchors in `prompt`.
 * Lets surgical patching edit ONLY that 4–24 KB slice while locking the rest of the page byte-for-byte.
 */
export function extractWebpageTargetSlice(
  fullHtml: string,
  prompt: string,
  targetSelector?: string,
): WebpageTargetSlice | null {
  if (!fullHtml || fullHtml.length < 1_500) return null;
  if (
    /(?:整页|全站|全部区块|所有区块|全局配色|统一字体|entire page|whole page|all sections)/i.test(
      prompt,
    )
  ) {
    return null;
  }

  const anchors = extractAnchorSnippetsFromPrompt(prompt, targetSelector);
  if (anchors.length === 0) return null;

  const bodyStart = fullHtml.search(/<body\b[^>]*>/i);
  if (bodyStart < 0) return null;
  // Mask `<script>`, `<style>`, and HTML comments with equal-length spaces so string literals
  // containing `<section>` tags never corrupt depth tracking while UTF-16 slice offsets stay exact.
  const searchArea = fullHtml
    .slice(bodyStart)
    .replace(
      /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi,
      (m) => " ".repeat(m.length),
    );

  // Collect balanced `<section>`, `<header>`, `<nav>`, `<footer>`, `<article>` blocks.
  const blockTagNames = ["section", "header", "footer", "nav", "article"] as const;
  const candidates: Array<{
    readonly tag: string;
    readonly start: number;
    readonly end: number;
    readonly raw: string;
  }> = [];

  for (const tag of blockTagNames) {
    const openRe = new RegExp(`<${tag}(?=[\\s>])[^>]*>`, "gi");
    const closeRe = new RegExp(`<\\/${tag}\\s*>`, "gi");
    const events: Array<{ pos: number; end: number; kind: "open" | "close" }> = [];
    for (const m of searchArea.matchAll(openRe)) {
      if (m.index !== undefined) {
        events.push({ pos: m.index, end: m.index + m[0].length, kind: "open" });
      }
    }
    for (const m of searchArea.matchAll(closeRe)) {
      if (m.index !== undefined) {
        events.push({ pos: m.index, end: m.index + m[0].length, kind: "close" });
      }
    }
    events.sort((a, b) => a.pos - b.pos);
    let depth = 0;
    let blockStart = -1;
    for (const ev of events) {
      if (ev.kind === "open") {
        if (depth === 0) blockStart = ev.pos;
        depth += 1;
      } else if (depth > 0) {
        depth -= 1;
        if (depth === 0 && blockStart >= 0) {
          const absStart = bodyStart + blockStart;
          const absEnd = bodyStart + ev.end;
          const raw = fullHtml.slice(absStart, absEnd);
          if (raw.length >= 40 && raw.length < fullHtml.length * 0.78) {
            candidates.push({ tag, start: absStart, end: absEnd, raw });
          }
          blockStart = -1;
        }
      }
    }
  }

  if (candidates.length === 0) return null;

  for (const anchor of anchors) {
    const hits = candidates.filter((c) => c.raw.includes(anchor));
    if (hits.length === 1) {
      const hit = hits[0]!;
      return {
        slice: hit.raw,
        sliceStart: hit.start,
        sliceEnd: hit.end,
        headCssSummary: extractRootCssVarsSummary(fullHtml),
        label: `<${hit.tag}>`,
      };
    }
    if (hits.length > 1) {
      // Pick the innermost (smallest) block if they are strictly nested inside one parent.
      const sorted = [...hits].sort((a, b) => a.raw.length - b.raw.length);
      const smallest = sorted[0]!;
      const allContainSmallest = sorted.every(
        (other) => other.start <= smallest.start && other.end >= smallest.end,
      );
      if (allContainSmallest) {
        return {
          slice: smallest.raw,
          sliceStart: smallest.start,
          sliceEnd: smallest.end,
          headCssSummary: extractRootCssVarsSummary(fullHtml),
          label: `<${smallest.tag}>`,
        };
      }
    }
  }

  return null;
}

export function buildSurgicalPatchPrompt(input: {
  readonly format: "webpage" | "presentation" | "document";
  readonly existingContent: string;
  readonly prompt: string;
  readonly targetSelector?: string | undefined;
  readonly scopedSliceNote?: string | undefined;
  readonly headCssSummary?: string | undefined;
  readonly retryFailureReason?: string | undefined;
  readonly designBriefText?: string | undefined;
  readonly projectConstitutionBlock?: string | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly referenceCraftChecklist?: string | undefined;
  readonly hasCurrentPreviewImage?: boolean | undefined;
  readonly hasReferenceImages?: boolean | undefined;
  readonly existingAssets?: readonly StagedExistingAsset[] | undefined;
  readonly preservedImageUrls?: readonly string[] | undefined;
}): string {
  const lines: string[] = [];
  const fenceLang = input.format === "document" ? "markdown" : "html";
  lines.push(`[局部修改指令（仅改动要求的部分，其余内容 100% 保持原样）]\n${input.prompt.trim()}`);

  if (input.hasCurrentPreviewImage || input.hasReferenceImages) {
    const visualHints: string[] = [];
    if (input.hasCurrentPreviewImage) {
      visualHints.push(
        "第 1 张附图为当前卡片的实机渲染截图（请先对照画面定位问题与间距比例再下刀）",
      );
    }
    if (input.hasReferenceImages) {
      visualHints.push(
        input.hasCurrentPreviewImage
          ? "后续附图为目标设计系统/视觉参考图（局部修改时严禁破坏既有的明暗极性、字体气质与表面工艺）"
          : "附图为目标设计系统/视觉参考图（局部修改时严禁破坏既有的明暗极性、字体气质与表面工艺）",
      );
    }
    lines.push(`[视觉参考上下文]\n${visualHints.join("；")}。`);
  }
  if (input.targetSelector?.trim()) {
    lines.push(`[目标元素/区域选择器]\n${input.targetSelector.trim()}`);
  }
  if (input.scopedSliceNote?.trim()) {
    lines.push(`[精准切片隔离范围]\n${input.scopedSliceNote.trim()}`);
  }
  if (input.headCssSummary?.trim()) {
    lines.push(
      `[共享设计变量摘要（只读参考，严禁覆盖全局主题）]\n\`\`\`css\n${input.headCssSummary.trim()}\n\`\`\``,
    );
  }
  if (input.retryFailureReason?.trim()) {
    lines.push(
      `[上一次补丁未命中原因 — 请严格逐字复制下方源码中的 3-6 行上下文作为 <<<SEARCH 块]\n${input.retryFailureReason.trim()}`,
    );
  }
  if (input.projectConstitutionBlock?.trim()) {
    lines.push(input.projectConstitutionBlock.trim());
  }
  if (input.referenceCraftChecklist?.trim()) {
    lines.push(`[目标工艺与反模式红线（修改时不可违背）]\n${input.referenceCraftChecklist.trim()}`);
  }
  if (input.designSystemMarkdown?.trim()) {
    lines.push(
      `[绑定设计系统核心规范（DESIGN.md 摘要，保持 Token 与风格一致）]\n${input.designSystemMarkdown.trim().slice(0, 3200)}`,
    );
  }
  if (input.designBriefText?.trim()) {
    lines.push(`[补充设计摘要]\n${input.designBriefText.trim()}`);
  }
  if (input.existingAssets?.length) {
    const assetLines = input.existingAssets.map(
      (asset, idx) =>
        `${idx + 1}. [${asset.slot}] URL: \`${asset.url}\`（${asset.label}${asset.usage ? ` — ${asset.usage}` : ""}）`,
    );
    lines.push(`[可直接使用的新增/替换真实资产]\n${assetLines.join("\n")}`);
  }
  if (input.preservedImageUrls?.length) {
    const keepLines = input.preservedImageUrls.map((url, idx) => `${idx + 1}. \`${url}\``);
    lines.push(
      `[原页面已有真实图片路径（除非用户明确要求替换，否则必须原样保留，严禁改写路径或删图）]\n${keepLines.join("\n")}`,
    );
  }

  const source =
    input.existingContent.length > MAX_SURGICAL_SOURCE_CHARS
      ? `${input.existingContent.slice(0, MAX_SURGICAL_SOURCE_CHARS)}\n<!-- truncated -->`
      : input.existingContent;
  lines.push(
    `[${input.scopedSliceNote ? "目标切片源码（仅允许在此范围内做最小修改）" : "当前完整源文件"}]\n\`\`\`${fenceLang}\n${source}\n\`\`\``,
  );
  lines.push("请严格按 <<<SEARCH / === / >>>REPLACE 格式输出最小精准补丁，禁止重写未涉及的区块。");
  return lines.join("\n\n");
}

export function parseSurgicalPatchBlocks(rawOutput: string): SurgicalPatchBlock[] {
  const normalized = rawOutput.replace(/\r\n/g, "\n");
  const blocks: SurgicalPatchBlock[] = [];
  const pattern = /<<<SEARCH[ \t]*\n([\s\S]*?)\n===[ \t]*\n([\s\S]*?)\n>>>REPLACE/g;
  let match = pattern.exec(normalized);
  while (match !== null) {
    const search = match[1] ?? "";
    const replace = match[2] ?? "";
    if (search.trim().length > 0) {
      blocks.push({ search, replace });
    }
    match = pattern.exec(normalized);
  }
  return blocks;
}

function findTrimmedLineMatchSpan(
  content: string,
  search: string,
): { readonly start: number; readonly end: number } | null {
  const contentLines = content.split("\n");
  const searchLines = search.split("\n");
  if (searchLines.length === 0 || searchLines.length > contentLines.length) return null;

  const trimmedSearch = searchLines.map((line) => line.trim());
  if (trimmedSearch.every((line) => line.length === 0)) return null;

  for (let i = 0; i <= contentLines.length - searchLines.length; i += 1) {
    let allMatch = true;
    for (let j = 0; j < searchLines.length; j += 1) {
      if (contentLines[i + j]!.trim() !== trimmedSearch[j]!) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      let start = 0;
      for (let k = 0; k < i; k += 1) {
        start += contentLines[k]!.length + 1;
      }
      let end = start;
      for (let k = 0; k < searchLines.length; k += 1) {
        end += contentLines[i + k]!.length + (k < searchLines.length - 1 ? 1 : 0);
      }
      return { start, end };
    }
  }
  return null;
}

const BALANCED_CONTAINER_TAGS = ["svg", "defs", "style", "script", "section"] as const;

function countTagBalance(html: string, tag: string): { open: number; close: number } {
  const openRe = new RegExp(`<${tag}(?=[\\s>/])[^>]*>`, "gi");
  const closeRe = new RegExp(`<\\/${tag}\\s*>`, "gi");
  let open = 0;
  for (const m of html.matchAll(openRe)) {
    // Ignore self-closing tags like <svg .../>
    if (!/\/\s*>$/.test(m[0])) open += 1;
  }
  const close = (html.match(closeRe) ?? []).length;
  return { open, close };
}

function hasOrphanedSvgChildOutsideSvg(html: string): boolean {
  const withoutSvgs = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<svg(?:\s[^>]*)?>[\s\S]*?<\/svg\s*>/gi, "");
  return /<\/(?:svg|defs|g|text|tspan)\s*>|<(?:defs|pattern|linearGradient|radialGradient|g|text|rect|circle|ellipse|polyline|polygon|path)(?=[\s>])/i.test(
    withoutSvgs,
  );
}

const LEAKED_PATCH_MARKER_RE = /^[ \t]*(?:<<<SEARCH|===|>>>REPLACE)[ \t]*$/m;

/**
 * Returns a non-null reason if applying a patch introduces structural HTML/SVG corruption
 * (such as chopping off the opening `<svg><defs>` while leaving `</defs><g><text>...</svg>`
 * orphaned outside `<svg>` as raw text).
 */
function detectStructuralTagCorruption(before: string, after: string): string | null {
  for (const tag of BALANCED_CONTAINER_TAGS) {
    const prev = countTagBalance(before, tag);
    const next = countTagBalance(after, tag);
    const prevBalanced = prev.open === prev.close;
    const nextBalanced = next.open === next.close;
    if (
      !nextBalanced &&
      (prevBalanced || Math.abs(next.open - next.close) > Math.abs(prev.open - prev.close))
    ) {
      return `Patched HTML broke <${tag}> tag balance (open=${next.open}, close=${next.close}).`;
    }
  }
  if (!hasOrphanedSvgChildOutsideSvg(before) && hasOrphanedSvgChildOutsideSvg(after)) {
    return "Patched HTML left orphaned SVG elements (</defs>, <pattern>, or </svg>) outside <svg>.";
  }
  return null;
}

export function applySurgicalPatches(
  original: string,
  blocks: readonly SurgicalPatchBlock[],
  format: "webpage" | "presentation" | "document",
): ApplySurgicalPatchesResult {
  if (blocks.length === 0) {
    return {
      content: original,
      appliedCount: 0,
      failedCount: 0,
      changed: false,
      failureReason: "No surgical patch blocks found.",
    };
  }

  let current = original.replace(/\r\n/g, "\n");
  let appliedCount = 0;
  let failedCount = 0;
  let lastCorruptionReason: string | undefined;

  for (const block of blocks) {
    if (LEAKED_PATCH_MARKER_RE.test(block.search) || LEAKED_PATCH_MARKER_RE.test(block.replace)) {
      lastCorruptionReason = "Patched block contained leaked <<<SEARCH / === / >>>REPLACE marker.";
      failedCount += 1;
      continue;
    }
    let candidate: string | null = null;
    const exactIdx = current.indexOf(block.search);
    if (exactIdx !== -1) {
      candidate = `${current.slice(0, exactIdx)}${block.replace}${current.slice(exactIdx + block.search.length)}`;
    } else {
      const fuzzySpan = findTrimmedLineMatchSpan(current, block.search);
      if (fuzzySpan) {
        candidate = `${current.slice(0, fuzzySpan.start)}${block.replace}${current.slice(fuzzySpan.end)}`;
      }
    }

    if (candidate === null) {
      failedCount += 1;
      continue;
    }

    if (format !== "document") {
      const corruption = detectStructuralTagCorruption(current, candidate);
      if (corruption) {
        lastCorruptionReason = corruption;
        failedCount += 1;
        continue;
      }
    }

    current = candidate;
    appliedCount += 1;
  }

  if (appliedCount === 0) {
    return {
      content: original,
      appliedCount: 0,
      failedCount,
      changed: false,
      failureReason: lastCorruptionReason ?? "None of the SEARCH blocks matched the existing file.",
    };
  }

  // Structural safety guard: never accept corrupted HTML or accidental massive truncation.
  if (format !== "document") {
    const origHadClose = /<\/html>/i.test(original) && /<\/body>/i.test(original);
    const nextHasClose = /<\/html>/i.test(current) && /<\/body>/i.test(current);
    if (origHadClose && !nextHasClose) {
      return {
        content: original,
        appliedCount: 0,
        failedCount: blocks.length,
        changed: false,
        failureReason: "Patched HTML lost closing </body> or </html> structure.",
      };
    }
    if (original.length >= 400 && current.length < original.length * 0.3) {
      return {
        content: original,
        appliedCount: 0,
        failedCount: blocks.length,
        changed: false,
        failureReason: "Patched HTML shrank unexpectedly by more than 70%.",
      };
    }
  }

  return {
    content: current,
    appliedCount,
    failedCount,
    changed: current !== original.replace(/\r\n/g, "\n"),
  };
}
