#!/usr/bin/env npx tsx
/**
 * Pure-engineering batch upgrader for legacy `v4` / unversioned Design Systems.
 *
 * Upgrades existing `items/*.json` + `index.json` in place (zero LLM cost, <5s for 1,090+ items):
 * 1. Normalizes frontmatter to `schema: "loom.design-system/v6"`, `schema_version: "6.0"`,
 *    `depth: "visual"`, `granularity: "site"`, and populates clean `aesthetic_summary`.
 * 2. Detoxes legacy Section 4 hardcoded boilerplate ("多栏不对称 Bento 卡片网格...",
 *    "左对齐非对称分栏构图...") so Route B never injects rigid cookie-cutter layouts.
 * 3. Re-parses, re-audits, and re-summarizes every asset via ODB's canonical compiler so
 *    Canvas 6-Tab cards stay 100% compatible and `index.json` carries exact 2x2 L2 metadata.
 *
 * Usage:
 *   npx tsx scripts/upgrade-legacy-design-systems-v6-visual.ts --dir <design-systems-dir> [--dry-run]
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DesignSystemAsset } from "../packages/loom-contracts/src/design-system.js";
import {
  auditDesignSystemMarkdown,
  buildTokensCss,
  parseDesignSystemMarkdown,
} from "../packages/loom-engine/src/design-system/compiler.js";
import { summarizeAsset } from "../packages/loom-engine/src/design-system/store.js";

const TOXIC_SEC4_BOILERPLATE_RE =
  /(?:多栏不对称\s*Bento\s*卡片网格|左对齐非对称分栏构图|精选细节特写或证明带收束|顶部吸顶半透明单行导航栏)/;

function yamlQuote(val: string): string {
  const clean = val.replace(/\s+/g, " ").trim().slice(0, 260);
  return `"${clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function upgradeLegacyMarkdownToV6Visual(
  markdown: string,
  meta: {
    readonly aestheticSummary?: string | undefined;
    readonly spacingBase?: string | undefined;
  },
): { readonly markdown: string; readonly detoxedSection4: boolean } {
  let out = markdown;

  // 1. Upgrade YAML frontmatter header cleanly while keeping all colors/typography/facets/tags intact
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(out);
  if (fmMatch) {
    let fm = fmMatch[1] ?? "";
    if (/^schema\s*:/m.test(fm)) {
      fm = fm.replace(/^schema\s*:.*$/m, 'schema: "loom.design-system/v6"');
    } else {
      fm = `schema: "loom.design-system/v6"\n${fm}`;
    }
    if (/^schema_version\s*:/m.test(fm)) {
      fm = fm.replace(/^schema_version\s*:.*$/m, 'schema_version: "6.0"');
    } else {
      fm = fm.replace(/^(schema\s*:.*)$/m, '$1\nschema_version: "6.0"');
    }
    if (/^depth\s*:/m.test(fm)) {
      fm = fm.replace(/^depth\s*:.*$/m, 'depth: "visual"');
    } else {
      fm = fm.replace(/^(schema_version\s*:.*)$/m, '$1\ndepth: "visual"');
    }
    if (/^granularity\s*:/m.test(fm)) {
      fm = fm.replace(/^granularity\s*:.*$/m, 'granularity: "site"');
    } else {
      fm = fm.replace(/^(depth\s*:.*)$/m, '$1\ngranularity: "site"');
    }
    const cleanSummary = meta.aestheticSummary?.trim();
    if (cleanSummary && !/^aesthetic_summary\s*:/m.test(fm)) {
      fm = fm.replace(
        /^(granularity\s*:.*)$/m,
        `$1\naesthetic_summary: ${yamlQuote(cleanSummary)}`,
      );
    }
    out = `---\n${fm}\n---${out.slice(fmMatch[0].length)}`;
  }

  // 2. Detox legacy Section 4 hardcoded Bento / left-right boilerplate
  let detoxedSection4 = false;
  const sec4Re = /(##\s*4\.\s*[^\n]*\r?\n)([\s\S]*?)(?=\r?\n##\s*5\.|\s*$)/;
  const sec4Match = sec4Re.exec(out);
  if (sec4Match && TOXIC_SEC4_BOILERPLATE_RE.test(sec4Match[2] ?? "")) {
    detoxedSection4 = true;
    const spacingNote =
      /采用\s*`([^`]+)`\s*基础间距与\s*`([^`]+)`\s*最大版心/.exec(sec4Match[2] ?? "");
    const baseUnit = spacingNote?.[1] ?? meta.spacingBase ?? "8px";
    const maxW = spacingNote?.[2] ?? "1280px";
    const cleanSec4Body = [
      "",
      `- **留白哲学**: 采用 \`${baseUnit}\` 间距基准与 \`${maxW}\` 版心尺度，保留呼吸感留白与清晰阅读节奏。`,
      "- **空间极性与层次**: 严格遵循本规范的明暗极性、色彩角色与字体层级；用大面积底色面与精准间距分界，避免机械套壳边框。",
      "- **布局还原指引（视觉精简版）**: 本规范聚焦视觉皮肤与材质工艺，不预设固定幕次模板；落地时由 L3 结合参考图与业务内容自由编排首屏 Hero 与多幕节奏，并保持 390px 移动端自然重排。",
      "",
    ].join("\n");
    out = out.replace(sec4Re, `## 4. Layout & Visual Guidance\n${cleanSec4Body}`);
  }

  return { markdown: out, detoxedSection4 };
}

function main(): void {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const dirFlagIdx = args.indexOf("--dir");
  const targetDir = resolve(
    dirFlagIdx >= 0 && args[dirFlagIdx + 1]
      ? args[dirFlagIdx + 1]!
      : "data/loom-engine/design-systems/f9fdc5523575b91995814a0e6dff5543",
  );
  const itemsDir = join(targetDir, "items");
  const indexPath = join(targetDir, "index.json");
  if (!existsSync(itemsDir) || !existsSync(indexPath)) {
    throw new Error(`Missing items/ or index.json in ${targetDir}`);
  }

  const startedAt = Date.now();
  const rawIndex = JSON.parse(readFileSync(indexPath, "utf8")) as {
    schemaVersion: number;
    seededPresets?: string[];
    summaries: unknown[];
  };
  const files = readdirSync(itemsDir).filter((f) => f.endsWith(".json")).sort();

  let upgradedCount = 0;
  let skippedFullCount = 0;
  let detoxedSec4Count = 0;
  let auditPassedCount = 0;
  let auditFailedCount = 0;
  const failedSamples: Array<{ id: string; score: number; issues: string[] }> = [];
  const nextSummaries = new Map<string, ReturnType<typeof summarizeAsset>>();

  for (const file of files) {
    const filePath = join(itemsDir, file);
    const asset = JSON.parse(readFileSync(filePath, "utf8")) as DesignSystemAsset;
    // Never downgrade an already `depth: "full"` complete v6 spec!
    if (asset.depth === "full" || asset.parsed?.v3?.depth === "full") {
      skippedFullCount += 1;
      nextSummaries.set(asset.id, summarizeAsset(asset));
      continue;
    }

    const summaryText =
      asset.aestheticSummary ||
      asset.taxonomy?.visualSummary ||
      asset.description ||
      "";
    const { markdown: nextMarkdown, detoxedSection4 } = upgradeLegacyMarkdownToV6Visual(
      asset.markdown,
      { aestheticSummary: summaryText },
    );
    if (detoxedSection4) detoxedSec4Count += 1;

    const { parsed, audit } = auditDesignSystemMarkdown(nextMarkdown);
    const tokensCss = buildTokensCss(parsed);
    if (audit.gates.allPassed) {
      auditPassedCount += 1;
    } else {
      auditFailedCount += 1;
      if (failedSamples.length < 5) {
        failedSamples.push({
          id: asset.id,
          score: audit.score,
          issues: (audit.warnings ?? []).slice(0, 4),
        });
      }
    }

    const nextAsset: DesignSystemAsset = {
      ...asset,
      schemaVersion: "6.0",
      depth: "visual",
      granularity: asset.granularity ?? "site",
      ...(summaryText ? { aestheticSummary: summaryText } : {}),
      markdown: nextMarkdown,
      tokensCss,
      parsed,
      audit,
      versions: Array.isArray(asset.versions)
        ? asset.versions.map((v, idx) =>
            idx === asset.versions.length - 1
              ? { ...v, markdown: nextMarkdown, tokensCss, parsed, audit }
              : v,
          )
        : asset.versions,
    };

    if (!dryRun) {
      writeFileSync(filePath, JSON.stringify(nextAsset), "utf8");
    }
    nextSummaries.set(nextAsset.id, summarizeAsset(nextAsset));
    upgradedCount += 1;
  }

  // Preserve original index ordering while replacing every summary with its upgraded 2x2 summary
  const orderedSummaries: ReturnType<typeof summarizeAsset>[] = [];
  const seen = new Set<string>();
  for (const prev of rawIndex.summaries as Array<{ id: string }>) {
    const updated = nextSummaries.get(prev.id);
    if (updated) {
      orderedSummaries.push(updated);
      seen.add(prev.id);
    }
  }
  for (const [id, sum] of nextSummaries) {
    if (!seen.has(id)) orderedSummaries.push(sum);
  }

  if (!dryRun) {
    writeFileSync(
      indexPath,
      JSON.stringify({
        schemaVersion: rawIndex.schemaVersion ?? 2,
        ...(rawIndex.seededPresets ? { seededPresets: rawIndex.seededPresets } : {}),
        summaries: orderedSummaries,
      }),
      "utf8",
    );
  }

  console.log(
    JSON.stringify(
      {
        targetDir,
        dryRun,
        elapsedMs: Date.now() - startedAt,
        totalItems: files.length,
        upgradedCount,
        skippedFullCount,
        detoxedSec4Count,
        auditPassedCount,
        auditFailedCount,
        failedSamples,
      },
      null,
      2,
    ),
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
