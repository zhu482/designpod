#!/usr/bin/env npx tsx
/**
 * Unified DesignPod V7.7 Extraction CLI (Thin Shell over `@designpod/studio-engine/design-system`).
 *
 * Single Source of Truth: zero duplicated browser probes, prompts, frame filters, or validators.
 * Every command invokes the EXACT same TS engine used by Built-in Browser, Design System Studio,
 * Inspiration Gallery, Chat `extract_design_system`, and MCP.
 *
 * Quota Iron Rule:
 * - Defaults strictly to `--provider agy` (local Antigravity CLI `agy -p` using AGY subscription quota).
 * - External paid APIs are HARD-BLOCKED unless `--allow-paid-api` is explicitly passed.
 *
 * Subcommands:
 *   npx tsx scripts/v7-extract.ts capture --url <URL> --out <DIR> [--label <LABEL>]
 *   npx tsx scripts/v7-extract.ts prepare --dir <DIR> [--archetype <ARCHETYPE>]
 *   npx tsx scripts/v7-extract.ts verify  --dir <DIR> [--ban <tok1,tok2>]
 *   npx tsx scripts/v7-extract.ts run     --url <URL> --out <DIR> [--label <L>] [--archetype <A>]
 *                                         [--provider agy|prepare] [--model <M>] [--effort high]
 *                                         [--ingest dry-run|append|none]
 *   npx tsx scripts/v7-extract.ts batch   --manifest <JSON> [--concurrency 3] [--skip-existing]
 */

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { WebDeepStructureBundle } from "../packages/loom-engine/src/design-system/index.js";
import {
  auditDesignSystemMarkdown,
  buildV7FullDistillationPrompt,
  buildV7RepairPrompt,
  extractWebDeepCaptureViaAgentBrowser,
  renderDesignSystemV6VisualMarkdown,
  validateDistilledFullMarkdown,
} from "../packages/loom-engine/src/design-system/index.js";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, "..");
const INGEST_SCRIPT = join(REPO_ROOT, "scripts", "ingest-v7-design-systems.ts");

function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx < 0 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function hasFlag(args: readonly string[], name: string): boolean {
  return args.includes(name);
}

function listKeyframes(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^kf_\d+\.(?:webp|png|jpg)$/i.test(f))
    .sort();
}

function cleanupStaleKeyframes(dir: string): void {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    if (/^(?:kf_\d+|__raw_\d+)\.(?:webp|png|jpg)$/i.test(f)) {
      rmSync(join(dir, f), { force: true });
    }
  }
}

async function cmdCapture(url: string, outDir: string, label?: string) {
  const absOut = resolve(outDir);
  mkdirSync(absOut, { recursive: true });
  cleanupStaleKeyframes(absOut);
  const res = await extractWebDeepCaptureViaAgentBrowser(url, {
    captureMode: "deep",
    deepFramesDir: absOut,
    writeCaptureArtifacts: true,
  });
  const s = res.structure;
  // Also persist baseline visual markdown so `prepare` / `distill` reuse exact measured frontmatter.
  const baselineMd = renderDesignSystemV6VisualMarkdown(res.evidence, {
    ...(label ? { name: label } : {}),
    liveUrl: s?.finalUrl ?? url,
  });
  writeFileSync(join(absOut, "v7_baseline.md"), baselineMd, "utf8");
  return {
    ok: true,
    label: label || basename(absOut),
    url: s?.finalUrl ?? url,
    out: absOut,
    heightVh: s?.heightVh ?? 0,
    tone: s?.palette?.tone ?? res.evidence.polarity,
    keptFrames: res.framePaths.length,
    skippedBlank: s?.captureStats?.skippedBlank ?? 0,
    skippedDup: s?.captureStats?.skippedStickyDup ?? 0,
    videos: s?.videos?.length ?? 0,
    canvases: s?.canvases?.length ?? 0,
    layeredStages: s?.layeredDepthStages?.length ?? 0,
    visualModules: s?.visualModules?.length ?? 0,
    motionPrimitives: s?.motionPrimitives ?? [],
    hoverCount: s?.hoverMicroInteractions?.length ?? 0,
    elapsedSec: s?.captureStats?.elapsedSec ?? 0,
  };
}

function cmdPrepare(captureDir: string, archetypeHint = "") {
  const absDir = resolve(captureDir);
  const probePath = join(absDir, "v7_probe.json");
  if (!existsSync(probePath)) {
    throw new Error(`Missing v7_probe.json in ${absDir}`);
  }
  const probe = JSON.parse(readFileSync(probePath, "utf8")) as WebDeepStructureBundle;
  const kfs = listKeyframes(absDir);
  if (kfs.length === 0) {
    throw new Error(`No keyframes found in ${absDir}`);
  }
  const baselinePath = join(absDir, "v7_baseline.md");
  const baselineMd = existsSync(baselinePath) ? readFileSync(baselinePath, "utf8") : "";
  const frameSummary = kfs.map((file, idx) => {
    const meta = probe.keyframes?.[idx];
    return {
      file,
      yVh: meta?.yVh ?? idx,
      label: idx === 0 ? "hero" : idx === kfs.length - 1 ? "footer" : `screen-${idx}`,
    };
  });
  const basePrompt = buildV7FullDistillationPrompt({
    baselineVisualMarkdown: baselineMd,
    structure: probe,
    sourceUrl: probe.finalUrl ?? probe.url,
    frameSummary,
    frameCount: kfs.length,
  });
  const promptText = archetypeHint
    ? `Curated \`page_archetype\` hint: \`${archetypeHint}\`.\n\n${basePrompt}`
    : basePrompt;

  const promptPath = join(absDir, "v7_distill_prompt.txt");
  writeFileSync(promptPath, promptText, "utf8");

  const packet = {
    schema: "v7.7-unified-distill-packet",
    captureDir: absDir,
    probePath,
    promptPath,
    outputMdPath: join(absDir, "v7_design.md"),
    archetypeHint,
    keyframePaths: kfs.map((f) => join(absDir, f)),
    fullpagePreview: existsSync(join(absDir, "fullpage_clean.webp"))
      ? join(absDir, "fullpage_clean.webp")
      : null,
    contactSheet: existsSync(join(absDir, "keyframes_sheet.jpg"))
      ? join(absDir, "keyframes_sheet.jpg")
      : null,
    summary: {
      url: probe.finalUrl ?? probe.url,
      heightVh: probe.heightVh,
      tone: probe.palette?.tone,
      keyframes: kfs.length,
      videos: probe.videos?.length ?? 0,
      canvases: probe.canvases?.length ?? 0,
      layeredDepthStages: probe.layeredDepthStages?.length ?? 0,
      visualModules: probe.visualModules?.length ?? 0,
      motionPrimitives: probe.motionPrimitives ?? [],
    },
  };
  const packetPath = join(absDir, "v7_distill_packet.json");
  writeFileSync(packetPath, JSON.stringify(packet, null, 2), "utf8");
  return { ok: true, packet: packetPath, promptPath, summary: packet.summary };
}

function cmdVerify(captureDir: string, extraBan: readonly string[] = []) {
  const absDir = resolve(captureDir);
  const mdPath = join(absDir, "v7_design.md");
  const probePath = join(absDir, "v7_probe.json");
  if (!existsSync(mdPath)) {
    return { ok: false, dir: absDir, reasons: ["missing v7_design.md"], warnings: [], stats: {} };
  }
  const md = readFileSync(mdPath, "utf8");
  const probe = existsSync(probePath)
    ? (JSON.parse(readFileSync(probePath, "utf8")) as WebDeepStructureBundle)
    : undefined;
  const qa = validateDistilledFullMarkdown(md, {
    sourceUrl: probe?.finalUrl ?? probe?.url,
    structure: probe,
    extraBanTokens: extraBan,
    enforceCodeDensity: true,
  });
  const compiler = auditDesignSystemMarkdown(md);
  return {
    ok: qa.valid && compiler.audit.gates.allPassed,
    dir: absDir,
    schemaVersion: qa.schemaVersion,
    compilerScore: compiler.audit.totalScore,
    compilerAllPassed: compiler.audit.gates.allPassed,
    reasons: qa.reasons,
    warnings: qa.warnings,
    stats: qa.stats,
  };
}

async function runAgyCliDistill(input: {
  readonly captureDir: string;
  readonly packetPath: string;
  readonly promptPath: string;
  readonly model?: string;
  readonly effort?: string;
  readonly repairPromptPath?: string;
}): Promise<void> {
  const absOutMd = join(input.captureDir, "v7_design.md");
  const agyPrompt = input.repairPromptPath
    ? [
        `Read ONLY the repair prompt at \`${input.repairPromptPath}\` and update \`${absOutMd}\` (Overwrite: true) to fix EVERY listed QA failure.`,
        "SCOPE LOCK: Do NOT read or search any other files in this repository. Write the complete repaired V7.7 Markdown starting on line 1 with `---` and reply with one-line confirmation.",
      ].join("\n")
    : [
        `You are executing a focused DesignPod V7.7 distillation task using \`${input.packetPath}\`.`,
        "SCOPE LOCK (CRITICAL FOR SPEED): ONLY read files listed in the packet (`promptPath`, `contactSheet`, and `keyframePaths`). Do NOT search or inspect any other files in this repository.",
        `1. Read \`${input.packetPath}\` and \`${input.promptPath}\` (it already contains the complete V7.7 specification, measured baseline frontmatter, and untruncated browser probe JSON).`,
        "2. Visually inspect `contactSheet` and the crisp `keyframePaths` images so every gradient, border, video slot, and visual module is verified pixel-by-pixel.",
        `3. Write the complete, brand-free, code-first V7.7 Markdown starting on line 1 with \`---\` directly to \`${absOutMd}\` (Overwrite: true).`,
        "4. Stop immediately after writing and reply with one concise line.",
      ].join("\n");

  const args = [
    "-p",
    agyPrompt,
    "--mode",
    "auto",
    "--dangerously-skip-permissions",
    "--add-dir",
    input.captureDir,
  ];
  if (input.model) args.push("--model", input.model);
  if (input.effort) args.push("--effort", input.effort);

  await execFileAsync("agy", args, {
    cwd: REPO_ROOT,
    timeout: 900_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function runIngestSingle(input: {
  readonly captureDir: string;
  readonly id: string;
  readonly label: string;
  readonly url: string;
  readonly archetype: string;
  readonly mode: "dry-run" | "append";
}) {
  const manifestPath = join(tmpdir(), `v7-ingest-${Date.now().toString(36)}.json`);
  const entry = [
    {
      id: input.id,
      label: input.label,
      sourceBatch: "v77-unified-ts-cli",
      status: "keep",
      archetype: input.archetype,
      url: input.url,
      out: resolve(input.captureDir),
    },
  ];
  writeFileSync(manifestPath, JSON.stringify(entry, null, 2), "utf8");
  try {
    const flag = input.mode === "append" ? "--append" : "--dry-run";
    const stdout = execFileSync("npx", ["tsx", INGEST_SCRIPT, "--manifest", manifestPath, flag], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 180_000,
    });
    return { ok: true, stdout: stdout.trim() };
  } finally {
    rmSync(manifestPath, { force: true });
  }
}

async function cmdRun(argv: readonly string[]) {
  const url = readFlag(argv, "--url");
  const out = readFlag(argv, "--out");
  if (!url || !out) throw new Error("--url and --out are required for `run`");
  const label = readFlag(argv, "--label") || basename(resolve(out));
  const archetype = readFlag(argv, "--archetype") || "product-flagship";
  const provider = (readFlag(argv, "--provider") || "agy").toLowerCase();
  const model = readFlag(argv, "--model");
  const effort = readFlag(argv, "--effort") || "high";
  const ingestMode = (readFlag(argv, "--ingest") || "dry-run") as "dry-run" | "append" | "none";
  const maxRepairs = Number(readFlag(argv, "--max-repairs") ?? "2");

  // Quota Iron Rule: hard-block any external paid provider unless explicitly allowed.
  if (provider !== "agy" && provider !== "prepare") {
    if (!hasFlag(argv, "--allow-paid-api")) {
      throw new Error(
        `External provider '${provider}' is BLOCKED by DesignPod quota policy (default is '--provider agy'). Pass '--allow-paid-api' only when explicitly authorized by the user.`,
      );
    }
    throw new Error(
      `Unsupported external provider '${provider}' in unified CLI; use '--provider agy' or '--provider prepare'.`,
    );
  }

  const cap = await cmdCapture(url, out, label);
  const prep = cmdPrepare(out, archetype);
  if (provider === "prepare") {
    return { ok: true, stage: "prepared", capture: cap, prepare: prep };
  }

  await runAgyCliDistill({
    captureDir: resolve(out),
    packetPath: prep.packet,
    promptPath: prep.promptPath,
    ...(model ? { model } : {}),
    effort,
  });

  let verify = cmdVerify(out);
  let repairs = 0;
  while (!verify.ok && repairs < maxRepairs) {
    repairs += 1;
    const draftPath = join(resolve(out), "v7_design.md");
    const draft = existsSync(draftPath) ? readFileSync(draftPath, "utf8") : "";
    const repairText = buildV7RepairPrompt({
      draftMarkdown: draft,
      reasons: verify.reasons,
      sourceUrl: cap.url,
    });
    const repairPromptPath = join(resolve(out), `v7_repair_${repairs}.txt`);
    writeFileSync(repairPromptPath, repairText, "utf8");
    await runAgyCliDistill({
      captureDir: resolve(out),
      packetPath: prep.packet,
      promptPath: prep.promptPath,
      repairPromptPath,
      ...(model ? { model } : {}),
      effort,
    });
    verify = cmdVerify(out);
  }

  let ingest: { ok: boolean; stdout: string } | undefined;
  if (verify.ok && ingestMode !== "none") {
    ingest = runIngestSingle({
      captureDir: out,
      id: label.toLowerCase().replace(/[^a-z0-9_-]+/g, "-"),
      label,
      url: cap.url,
      archetype,
      mode: ingestMode,
    });
  }

  return { ok: verify.ok, capture: cap, repairs, verify, ...(ingest ? { ingest } : {}) };
}

async function cmdBatch(argv: readonly string[]) {
  const manifestPath = readFlag(argv, "--manifest");
  if (!manifestPath) throw new Error("--manifest is required for `batch`");
  const concurrency = Math.max(1, Number(readFlag(argv, "--concurrency") ?? "3"));
  const skipExisting = hasFlag(argv, "--skip-existing");
  const entries = JSON.parse(readFileSync(resolve(manifestPath), "utf8")) as Array<{
    readonly url: string;
    readonly out: string;
    readonly label?: string;
    readonly archetype?: string;
  }>;
  const results: Array<Record<string, unknown>> = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
    while (cursor < entries.length) {
      const entry = entries[cursor++]!;
      const probePath = join(resolve(entry.out), "v7_probe.json");
      if (skipExisting && existsSync(probePath)) {
        results.push({
          ok: true,
          cached: true,
          label: entry.label ?? basename(entry.out),
          out: entry.out,
        });
        continue;
      }
      try {
        const cap = await cmdCapture(entry.url, entry.out, entry.label);
        cmdPrepare(entry.out, entry.archetype ?? "");
        results.push(cap);
      } catch (err) {
        results.push({
          ok: false,
          label: entry.label ?? basename(entry.out),
          url: entry.url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });
  await Promise.all(workers);
  return { ok: results.every((r) => r.ok === true), total: results.length, results };
}

async function main(): Promise<void> {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === "-h" || cmd === "--help") {
    process.stdout.write(
      "Usage: npx tsx scripts/v7-extract.ts <capture|prepare|verify|run|batch> [options]\n",
    );
    return;
  }
  if (cmd === "capture") {
    const url = readFlag(rest, "--url");
    const out = readFlag(rest, "--out");
    if (!url || !out) throw new Error("--url and --out are required");
    const res = await cmdCapture(url, out, readFlag(rest, "--label"));
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }
  if (cmd === "prepare") {
    const dir = readFlag(rest, "--dir");
    if (!dir) throw new Error("--dir is required");
    const res = cmdPrepare(dir, readFlag(rest, "--archetype") ?? "");
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }
  if (cmd === "verify") {
    const dir = readFlag(rest, "--dir");
    if (!dir) throw new Error("--dir is required");
    const banRaw = readFlag(rest, "--ban");
    const ban = banRaw
      ? banRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const res = cmdVerify(dir, ban);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }
  if (cmd === "run") {
    const res = await cmdRun(rest);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }
  if (cmd === "batch") {
    const res = await cmdBatch(rest);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }
  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
