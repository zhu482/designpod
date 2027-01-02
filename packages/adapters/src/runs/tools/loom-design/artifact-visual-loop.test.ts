import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposeThumbnailWorkers } from "@designpod/studio-engine/web-design";
import { afterAll, describe, expect, it } from "vitest";
import { auditAndPolishRenderedArtifact } from "./artifact-visual-loop.js";
import { SURGICAL_PATCH_INSTRUCTIONS } from "./surgical-patch.js";

afterAll(() => disposeThumbnailWorkers());

const STYLE = `<style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#141414}
.loom-deck-stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}
.loom-slide{display:none;width:1280px;height:720px;flex:none;overflow:hidden}
.loom-slide.is-active{display:block}
</style>`;

function deck(inner: string): string {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>t</title>${STYLE}</head><body><main class="loom-deck-stage">
<section class="loom-slide is-active" data-loom-slide="1" data-slide-title="封面" data-slide-role="cover" data-slide-archetype="mono-statement" data-slide-rhythm="anchor">
<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;position:relative;padding:56px 64px;background:#f7f9fc;color:#111827;font-family:sans-serif;">${inner}</div></section></main></body></html>`;
}

const COVER = `<h1 style="margin:200px 0 0;font-size:72px;font-weight:600">复购贡献了六成增长</h1>`;

function agentBrowserAvailable(): boolean {
  return (
    spawnSync("agent-browser", ["--version"], {
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` },
    }).status === 0
  );
}

function fakeRuntime(patches: string[]) {
  const calls = { evaluator: 0, repair: 0 };
  const runtime = {
    async *run(params: { instructions: string }) {
      let text: string;
      if (params.instructions === SURGICAL_PATCH_INSTRUCTIONS) {
        text = patches[calls.repair] ?? "";
        calls.repair += 1;
      } else {
        calls.evaluator += 1;
        text = JSON.stringify({
          passed: true,
          vetoed: false,
          score: 8,
          summary: "",
          keep: [],
          top_fixes: [],
        });
      }
      yield { type: "text", text };
      yield { type: "done", text };
    },
  };
  return { runtime, calls };
}

const baseInput = (html: string, workspacePath: string, runtime: unknown) => ({
  runtime: runtime as never,
  runModel: {} as never,
  botId: "b",
  spaceId: "s",
  userId: "u",
  format: "presentation" as const,
  html,
  title: "复购复盘",
  userPrompt: "做一份复购复盘",
  cardId: "card-1",
  workspacePath,
});

describe.skipIf(!agentBrowserAvailable())("auditAndPolishRenderedArtifact (decks)", () => {
  it("repairs a blocking deck defect in one merged pass", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "deck-loop-"));
    try {
      const html = deck(`${COVER}<p style="font-size:10px;margin:0">十像素的小字</p>`);
      const { runtime, calls } = fakeRuntime([
        '<<<SEARCH\n<p style="font-size:10px;margin:0">十像素的小字</p>\n===\n<p style="font-size:16px;margin:0">十像素的小字</p>\n>>>REPLACE',
      ]);
      const result = await auditAndPolishRenderedArtifact(baseInput(html, workspace, runtime));
      expect(result.repaired).toBe(true);
      expect(result.html).toContain("font-size:16px");
      expect(result.blockingErrors).toEqual([]);
      // Default converged L5 runs deterministic P0 gate only (0 subjective LLM evaluator calls)
      expect(calls).toEqual({ evaluator: 0, repair: 1 });
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 90_000);

  it("caps deck P0 repair at 1 targeted pass without recursive multi-round rewrites", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "deck-loop-"));
    try {
      const html = deck(
        `${COVER}<p style="font-size:10px;margin:0">十像素的小字</p>` +
          `<h2 style="position:absolute;left:64px;top:520px;margin:0;font-size:40px">叠在一起的标题</h2>` +
          `<p style="position:absolute;left:70px;top:526px;margin:0;font-size:30px">被盖住的另一行文字</p>`,
      );
      const { runtime, calls } = fakeRuntime([
        [
          '<<<SEARCH\n<p style="font-size:10px;margin:0">十像素的小字</p>\n===\n<p style="font-size:16px;margin:0">十像素的小字</p>\n>>>REPLACE',
          "<<<SEARCH\ntop:526px;margin:0;font-size:30px\n===\ntop:600px;margin:0;font-size:30px\n>>>REPLACE",
        ].join("\n\n"),
      ]);
      const result = await auditAndPolishRenderedArtifact(baseInput(html, workspace, runtime));
      expect(calls).toEqual({ evaluator: 0, repair: 1 });
      expect(result.html).toContain("font-size:16px");
      expect(result.html).toContain("top:600px");
      expect(result.blockingErrors).toEqual([]);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 120_000);

  it("returns a clean deck untouched with 0 LLM calls", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "deck-loop-"));
    try {
      const { runtime, calls } = fakeRuntime([]);
      const result = await auditAndPolishRenderedArtifact(
        baseInput(deck(COVER), workspace, runtime),
      );
      expect(result.passedWithoutRepair).toBe(true);
      expect(result.repaired).toBe(false);
      expect(calls).toEqual({ evaluator: 0, repair: 0 });
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 60_000);
});

describe.skipIf(!agentBrowserAvailable())("auditAndPolishRenderedArtifact (webpages)", () => {
  it("detects rendered text overlap and below-the-fold low contrast and repairs them", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "web-loop-"));
    try {
      const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>专题</title><style>
        body { margin: 0; background: #ffffff; color: #111111; font-family: sans-serif; }
        .stage { position: relative; height: 2600px; padding: 48px; }
        .title-a { position: absolute; left: 48px; top: 80px; font-size: 32px; margin: 0; }
        .title-b { position: absolute; left: 60px; top: 84px; font-size: 16px; margin: 0; }
        .deep-copy { position: absolute; left: 48px; top: 2520px; font-size: 15px; color: #cccccc; margin: 0; }
      </style></head><body><main class="stage">
        <h1 class="title-a">他的起点不是帝国</h1>
        <p class="title-b">重叠的注释文字</p>
        <p class="deep-copy">三屏以下发灰的正文段落</p>
      </main></body></html>`;
      const { runtime, calls } = fakeRuntime([
        [
          "<<<SEARCH",
          "        .title-b { position: absolute; left: 60px; top: 84px; font-size: 16px; margin: 0; }",
          "        .deep-copy { position: absolute; left: 48px; top: 2520px; font-size: 15px; color: #cccccc; margin: 0; }",
          "===",
          "        .title-b { position: absolute; left: 60px; top: 140px; font-size: 16px; margin: 0; }",
          "        .deep-copy { position: absolute; left: 48px; top: 2520px; font-size: 15px; color: #333333; margin: 0; }",
          ">>>REPLACE",
        ].join("\n"),
      ]);
      const result = await auditAndPolishRenderedArtifact({
        ...baseInput(html, workspace, runtime),
        format: "webpage",
      });
      expect(calls.repair).toBe(1);
      expect(result.repaired).toBe(true);
      expect(result.blockingErrors).toEqual([]);
      expect(result.html).toContain("top: 140px");
      expect(result.html).toContain("color: #333333");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 90_000);

  it("skips soft typography warnings by default (0 LLM calls) and only polishes them when subjective review is explicitly enabled", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "web-warn-loop-"));
    try {
      const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>看板</title><style>
        body { margin: 0; padding: 32px; background: #ffffff; color: #111111; font-family: sans-serif; }
        .actions { display: flex; gap: 12px; margin-bottom: 24px; }
        .cta { background: #1d4ed8; color: #ffffff; border: 0; padding: 10px 18px; font-size: 14px; }
        table td { padding: 8px 12px; font-size: 14px; }
      </style></head><body>
        <div class="actions">
          <button class="cta">立即开通</button>
          <button class="cta">预约演示</button>
          <button class="cta">下载报告</button>
        </div>
        <table><tbody>
          <tr><td>1,238</td><td>+12.4%</td><td>42ms</td><td>98.5%</td></tr>
        </tbody></table>
      </body></html>`;
      // 1. Default converged L5: 0 blocking P0 defects -> 0 LLM calls, file stays untouched
      const defaultRun = fakeRuntime([]);
      const defaultRes = await auditAndPolishRenderedArtifact({
        ...baseInput(html, workspace, defaultRun.runtime),
        format: "webpage",
      });
      expect(defaultRun.calls).toEqual({ evaluator: 0, repair: 0 });
      expect(defaultRes.passedWithoutRepair).toBe(true);
      expect(defaultRes.repaired).toBe(false);

      // 2. Opt-in subjective visual review explicitly enabled -> polishes actionable warnings
      const optInRun = fakeRuntime([
        [
          "<<<SEARCH",
          "        table td { padding: 8px 12px; font-size: 14px; }",
          "===",
          "        table td { padding: 8px 12px; font-size: 14px; font-variant-numeric: tabular-nums; text-align: right; }",
          ">>>REPLACE",
        ].join("\n"),
      ]);
      const optInRes = await auditAndPolishRenderedArtifact({
        ...baseInput(html, workspace, optInRun.runtime),
        format: "webpage",
        enableSubjectiveVisualReview: true,
      });
      expect(optInRun.calls.repair).toBe(1);
      expect(optInRes.repaired).toBe(true);
      expect(optInRes.html).toContain("font-variant-numeric: tabular-nums");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 90_000);
});
