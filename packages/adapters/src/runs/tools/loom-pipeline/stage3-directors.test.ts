import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import type { AutoMotionCastService } from "../loom-design/motion-library-ops.js";
import {
  extractDeclaredSvgSlotsFromHtml,
  extractEnrichedImageSlotsFromHtml,
  extractFullPageSectionMap,
  extractRootCssTokensBlock,
  extractSignatureMotionSectionsFromHtml,
  injectResolvedSvgSlotsIntoHtml,
  parseEmbeddedHtmlDesignSpec,
  replaceMotionSectionSafely,
  resolveStage3MotionTargets,
  upgradeImageSlotToVideoInHtml,
} from "./html-design-spec.js";
import type { RunStage3WebpageDirectorsInput } from "./stage3-directors.js";
import {
  loadExternalDirectorSkillGuidance,
  runStage3WebpageDirectors,
} from "./stage3-directors.js";
import { executeUnifiedArtifactProduction } from "./unified-artifact-pipeline.js";

const STUB_MODEL: AgentRunModel = {
  provider: "openai",
  id: "gpt-5",
  api: "openai-responses",
  baseUrl: "https://example.invalid/v1",
  apiKey: "test-key",
} as unknown as AgentRunModel;

const SAMPLE_FLAGSHIP_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <!-- DP_DESIGN_PLAN
  风格基调: 瑞士精密声学仪器 × 暗房建筑画册（深曜石底 #0A0A0C，暖琥珀点缀 #E8A849）
  绝对忌讳: 禁电商白底感、禁赛博霓虹发光、禁三列卡片墙
  节奏分工:
    - sec-01 首屏亮相（画面主导）
    - sec-02 整铝工艺（安静呼吸 · 静止）
    - sec-03 声学腔体（全场唯一高潮）
  派出导演: visual=true, motion=true, svg=true
  -->
  <meta charset="UTF-8" />
  <title>声匣 SONICBOX SB-01</title>
  <style>
    :root {
      --bg: #0A0A0C;
      --surface: #141519;
      --ink: #F2F3F5;
      --accent: #E8A849;
    }
    body { background: var(--bg); color: var(--ink); }
  </style>
</head>
<body>
  <section id="sec-01" data-loom-section="hero" data-loom-motion-tier="subtle">
    <h1>一整块铝，装下录音棚</h1>
    <img data-loom-img-slot="stream-slot-1" data-loom-image-prompt="matte black cnc speaker" data-loom-aspect="16:9" data-loom-bg-hex="#0A0A0C" data-loom-placement="居中悬浮" data-loom-fusion="transparent-or-bleed:#0A0A0C" data-loom-safe-zone="left-50" data-loom-intent="首屏雕塑主体" />
  </section>
  <section id="sec-02" data-loom-section="craft" data-loom-motion-tier="static">
    <h2>6mm 航空铝一体掏空</h2>
    <img data-loom-img-slot="stream-slot-2" data-loom-image-prompt="cnc aluminum chamfer detail" data-loom-aspect="4:5" data-loom-bg-hex="#0A0A0C" data-loom-placement="右侧出血" data-loom-safe-zone="top-40" />
  </section>
  <section id="sec-03" data-loom-section="acoustics" data-loom-motion-tier="signature">
    <h2>双单元迷宫腔体，38Hz 真实下潜</h2>
    <p>高音丝膜球顶与 4.5 寸长冲程低音协同共振抑制。</p>
    <div data-loom-svg-slot="svg-acoustics" data-loom-aspect="16:9" data-loom-svg-brief="双单元声学腔体与迷宫导相管工程剖面图"></div>
  </section>
</body>
</html>`;

const VALID_4LAYER_SVG = `<svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E2026"/><stop offset="100%" stop-color="#0A0A0C"/></linearGradient>
    <marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#E8A849"/></marker>
  </defs>
  <g id="layer-grid">
    <line x1="80" y1="60" x2="880" y2="60" stroke="#2A2C34" stroke-width="1"/>
    <line x1="80" y1="180" x2="880" y2="180" stroke="#2A2C34" stroke-width="1"/>
    <line x1="80" y1="300" x2="880" y2="300" stroke="#2A2C34" stroke-width="1"/>
    <line x1="80" y1="420" x2="880" y2="420" stroke="#2A2C34" stroke-width="1"/>
  </g>
  <g id="layer-geometry">
    <rect id="part-shell" x="140" y="90" width="420" height="320" rx="18" fill="url(#g1)" stroke="#8E94A0" stroke-width="2"/>
    <circle id="part-tweeter" cx="270" cy="185" r="46" fill="none" stroke="#E8A849" stroke-width="2"/>
    <circle cx="270" cy="185" r="22" fill="#E8A849" fill-opacity="0.18"/>
    <circle id="part-woofer" cx="270" cy="315" r="68" fill="none" stroke="#F2F3F5" stroke-width="2"/>
    <circle cx="270" cy="315" r="30" fill="#F2F3F5" fill-opacity="0.12"/>
    <path id="part-duct" d="M360,150 L500,150 L500,260 L410,260 L410,360 L515,360" fill="none" stroke="#E8A849" stroke-width="3" marker-end="url(#ar)"/>
    <path id="part-wave" d="M600,320 C650,240 710,240 760,290 C800,330 840,260 870,220" fill="none" stroke="#E8A849" stroke-width="2"/>
  </g>
  <g id="layer-accents">
    <line x1="270" y1="139" x2="620" y2="139" stroke="#8E94A0" stroke-dasharray="3 3"/>
    <line x1="270" y1="315" x2="620" y2="315" stroke="#8E94A0" stroke-dasharray="3 3"/>
    <circle cx="620" cy="139" r="4" fill="#E8A849"/>
    <circle cx="620" cy="315" r="4" fill="#F2F3F5"/>
  </g>
  <g id="layer-annotations">
    <text x="636" y="144" fill="#F2F3F5" font-size="13">丝膜球顶高音单元</text>
    <text x="636" y="320" fill="#F2F3F5" font-size="13">4.5寸长冲程低音</text>
    <text x="600" y="390" fill="#E8A849" font-size="13">38Hz 迷宫导相低频曲线</text>
  </g>
</svg>`;

describe("html-design-spec & stage3-directors", () => {
  it("parses embedded DP_DESIGN_PLAN, :root tokens, enriched image slots, SVG slots, and signature motion slices from one HTML file", () => {
    const spec = parseEmbeddedHtmlDesignSpec(SAMPLE_FLAGSHIP_HTML);
    expect(spec).toBeDefined();
    expect(spec?.tone).toContain("瑞士精密声学仪器");
    expect(spec?.antiGoals).toContain("禁三列卡片墙");
    expect(spec?.rhythmLines).toHaveLength(3);
    expect(spec?.directors).toEqual({ visual: true, motion: true, svg: true });

    const rootCss = extractRootCssTokensBlock(SAMPLE_FLAGSHIP_HTML);
    expect(rootCss).toContain("--bg: #0A0A0C");
    expect(rootCss).toContain("--accent: #E8A849");

    const imageSlots = extractEnrichedImageSlotsFromHtml(SAMPLE_FLAGSHIP_HTML);
    expect(imageSlots).toHaveLength(2);
    expect(imageSlots[0]?.placement).toBe("居中悬浮");
    expect(imageSlots[0]?.fusion).toBe("transparent-or-bleed:#0A0A0C");
    expect(imageSlots[0]?.sectionHeading).toBe("一整块铝，装下录音棚");

    const svgSlots = extractDeclaredSvgSlotsFromHtml(SAMPLE_FLAGSHIP_HTML);
    expect(svgSlots).toHaveLength(1);
    expect(svgSlots[0]?.slot).toBe("svg-acoustics");
    expect(svgSlots[0]?.aspectRatio).toBe("16:9");

    const motionSlices = extractSignatureMotionSectionsFromHtml(SAMPLE_FLAGSHIP_HTML);
    expect(motionSlices).toHaveLength(1);
    expect(motionSlices[0]?.sectionId).toBe("sec-03");
    expect(motionSlices[0]?.requiredSvgSlotIds).toEqual(["svg-acoustics"]);
  });

  it("rejects motion upgrades that drop required child image/SVG slots and rolls back cleanly", () => {
    const rejected = replaceMotionSectionSafely({
      html: SAMPLE_FLAGSHIP_HTML,
      sectionId: "sec-03",
      upgradedSectionHtml:
        '<section id="sec-03" data-loom-motion-tier="signature"><h2>Missing SVG slot</h2></section>',
    });
    expect(rejected.applied).toBe(false);
    expect(rejected.reason).toContain("svg-acoustics");
    expect(rejected.html).toBe(SAMPLE_FLAGSHIP_HTML);

    const accepted = replaceMotionSectionSafely({
      html: SAMPLE_FLAGSHIP_HTML,
      sectionId: "sec-03",
      upgradedSectionHtml:
        '<section id="sec-03" data-loom-motion-tier="signature" class="dp-acoustics-live"><h2>双单元迷宫腔体</h2><div data-loom-svg-slot="svg-acoustics" data-loom-aspect="16:9"></div></section>',
      css: "#sec-03.dp-acoustics-live { position: relative; }",
      js: 'document.getElementById("sec-03")?.setAttribute("data-ready", "1");',
    });
    expect(accepted.applied).toBe(true);
    expect(accepted.html).toContain("dp-acoustics-live");
    expect(accepted.html).toContain('data-dp-motion-section="sec-03"');

    const withSvg = injectResolvedSvgSlotsIntoHtml(
      accepted.html,
      new Map([["svg-acoustics", VALID_4LAYER_SVG]]),
    );
    expect(withSvg).toContain('id="part-duct"');
    expect(withSvg).toContain('data-loom-svg-slot="svg-acoustics"');
  });

  it("runs Stage 3 Visual, Motion (169-block library), and Precision SVG directors in parallel and merges cleanly without losing any slots", async () => {
    const generatedPrompts: Array<{
      readonly prompt: string;
      readonly images?: readonly string[];
    }> = [];
    let taskCounter = 0;

    const directorRuntime = {
      async *run(req: { readonly runId: string }) {
        if (req.runId.includes("stage3-visual")) {
          yield {
            type: "done",
            text: JSON.stringify({
              lightingAnchor:
                "Upper-left 45deg crisp architectural studio key light on matte obsidian",
              shots: [
                {
                  slot: "stream-slot-1",
                  shotRole: "establishing",
                  aspectRatio: "16:9",
                  treatment: "seamless-bleed",
                  cutout: false,
                  safeZone: "left-50",
                  prompt:
                    "Sculptural matte anodized black CNC aluminum studio monitor speaker on obsidian slate, 85mm prime, crisp rim highlight, calm dark negative space left",
                },
                {
                  slot: "stream-slot-2",
                  shotRole: "macro",
                  aspectRatio: "4:5",
                  treatment: "framed",
                  cutout: false,
                  safeZone: "top-40",
                  prompt:
                    "100mm extreme macro diagonal shot of CNC milled aluminum bevel meeting dark basalt stone, razor silver edge highlight, shallow depth of field",
                },
              ],
            }),
          };
          return;
        }
        if (req.runId.includes("stage3-motion-planner")) {
          yield {
            type: "done",
            text: JSON.stringify({
              motionVerb: "精密阻尼落锁",
              sectionPlan: [
                {
                  sectionId: "sec-03",
                  role: "signature",
                  brief: "双单元迷宫腔体声学高潮展示",
                },
              ],
            }),
          };
          return;
        }
        if (req.runId.includes("stage3-motion-block-")) {
          yield {
            type: "done",
            text: JSON.stringify({
              sectionId: "sec-03",
              html: '<section id="sec-03" data-loom-section="acoustics" data-loom-motion-tier="signature" data-motion-upgraded="true"><h2>双单元迷宫腔体，38Hz 真实下潜</h2><div data-loom-svg-slot="svg-acoustics" data-loom-aspect="16:9"></div></section>',
              css: "#sec-03[data-motion-upgraded] { transition: opacity 280ms cubic-bezier(0.22,1,0.36,1); }",
              js: 'document.getElementById("sec-03")?.dataset && (document.getElementById("sec-03").dataset.kinetic = "on");',
            }),
          };
          return;
        }
        if (req.runId.includes("stage3-svg")) {
          yield { type: "done", text: VALID_4LAYER_SVG };
          return;
        }
        yield { type: "done", text: "" };
      },
    } as unknown as AgentRuntime;

    const fakeInspiration: AutoMotionCastService = {
      planMotionCast: vi.fn(() => ({
        summary: { assigned: 1, keepStatic: 0, total: 1 },
        assignments: [
          {
            section: "acoustics",
            decision: "assigned" as const,
            reason: "signature match",
            block: {
              id: "mb-card-flip-3d-reveal",
              title: "3D Flip Reveal",
              energy_role: "signature",
              feel: "crisp",
              driver: "scroll",
              engine: "vanilla-js",
            },
          },
        ],
      })) as unknown as AutoMotionCastService["planMotionCast"],
      getMotionItem: vi.fn((id: string) => ({
        origin: "official" as const,
        hasDemo: true,
        requestedTarget: "html" as const,
        meta: {
          id,
          name: "3D Flip Reveal",
          energy_role: "signature",
          feel: "crisp",
          drivers: ["scroll", "click"],
          summary: "Crisp physical reveal kernel",
          runtime: { engine: "vanilla-js" },
        },
        templateHtml: `<section class="mb-demo"><style>.mb-demo{opacity:1}</style></section>`,
        adaptationContract: "de-shell",
      })) as unknown as AutoMotionCastService["getMotionItem"],
    };

    const result = await executeUnifiedArtifactProduction({
      source: "canvas-new",
      format: "webpage",
      runtime: directorRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      cardId: "card-sonicbox",
      title: "声匣 SONICBOX SB-01",
      prompt: "打造桌面监听音箱旗舰官网",
      builtPrompt: "BASE_WEBPAGE_PROMPT",
      enableStage3Motion: true,
      enableStage3DirectorsInTests: true,
      inspirationService: fakeInspiration,
      mediaCapabilities: {
        hasImage: true,
        hasVideo: false,
        hasNativeTransparent: true,
      },
      effectiveMediaTier: "image-only",
      mediaHost: {
        mediaService: {
          generate: vi.fn(async (args) => {
            taskCounter += 1;
            generatedPrompts.push({ prompt: args.prompt, images: args.images });
            return { taskId: `task-${taskCounter}` } as never;
          }),
          waitForTask: vi.fn(async (taskId: string) => ({
            status: "done",
            file: { name: `outputs/media/${taskId}.jpg` },
          })) as never,
        },
        scopedKey: "space-1::chief",
        agentId: "chief",
        outputPath: "outputs/pages/sonicbox.html",
        canvasStore: {
          resolveSafeFilePath: async (_scopedKey, rel) => `/tmp/workspace/${rel}`,
          readTextFile: async () => ({ content: "" }),
          writeFile: async (args) => ({ path: args.path, mtimeMs: 1, size: 100 }),
          writeThumbnail: async () => "",
        },
      },
      strategies: {
        assembler: async (asmInput) => {
          expect(asmInput.builtPrompt).toContain("DP_DESIGN_PLAN");
          expect(asmInput.deferMultiSlotImagesForVisualDirector).toBe(true);
          return {
            html: SAMPLE_FLAGSHIP_HTML,
            rawExtractedHtml: SAMPLE_FLAGSHIP_HTML,
            resolvedImages: new Map(),
            launchedImageTasks: [],
            effectiveMediaImageRefs: [],
            refinedMediaDna: {
              surfaceMode: "dark",
              visualMedium: "photography",
              groundHex: "#0A0A0C",
              accentHexes: ["#E8A849"],
              styleAnchor: "Obsidian hardware",
            },
          };
        },
      },
    });

    expect(result.stage3Directors).toMatchObject({
      visualDirectorUsed: true,
      visualRefinedSlotCount: 2,
      motionUpgradedSections: ["sec-03"],
      motionBlockIds: ["mb-card-flip-3d-reveal"],
      svgHydratedSlots: ["svg-acoustics"],
    });
    expect(result.stage3Directors?.timings?.totalMs).toBeGreaterThanOrEqual(0);
    expect(result.stage3Directors?.timings?.visual?.slots).toHaveLength(2);
    expect(result.stage3Directors?.timings?.motion?.blocks).toHaveLength(1);
    expect(result.stage3Directors?.timings?.svg?.slots).toHaveLength(1);
    // Hero image ran first and anchored slot 2 to its workspace path.
    expect(generatedPrompts).toHaveLength(2);
    expect(generatedPrompts[0]?.prompt).toContain("85mm prime");
    expect(generatedPrompts[1]?.prompt).toContain("100mm extreme macro");
    expect(generatedPrompts[1]?.images).toEqual(["outputs/media/task-1.jpg"]);
    // All 3 directors' outputs coexist cleanly in the final single HTML file.
    expect(result.html).toContain('data-motion-upgraded="true"');
    expect(result.html).toContain('data-dp-motion-section="sec-03"');
    expect(result.html).toContain('id="part-duct"');
    expect(result.html).toContain("/api/loom/files/agent/chief/outputs/media/task-1.jpg");
    expect(result.html).toContain("/api/loom/files/agent/chief/outputs/media/task-2.jpg");
    // Breathing static section stayed completely untouched.
    expect(result.html).toContain(
      'id="sec-02" data-loom-section="craft" data-loom-motion-tier="static"',
    );
  });

  it("gracefully falls back when directors fail and skips Stage 3 entirely for App UI", async () => {
    const failingRuntime = {
      run() {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: async () => {
                throw new Error("simulated director timeout");
              },
            };
          },
        };
      },
    } as unknown as AgentRuntime;
    const fallbackGenerate = vi.fn(async () => ({ taskId: "fallback-1" }) as never);

    const fallbackRes = await executeUnifiedArtifactProduction({
      source: "chat",
      format: "webpage",
      runtime: failingRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      cardId: "card-fallback",
      title: "Fallback Test",
      prompt: "官网测试",
      builtPrompt: "BASE",
      enableStage3DirectorsInTests: true,
      mediaCapabilities: { hasImage: true, hasVideo: false },
      effectiveMediaTier: "image-only",
      mediaHost: {
        mediaService: {
          generate: fallbackGenerate,
          waitForTask: vi.fn(async () => ({
            status: "done",
            file: { name: "outputs/media/fb.jpg" },
          })) as never,
        },
        scopedKey: "space-1::chief",
        agentId: "chief",
        outputPath: "outputs/pages/fb.html",
        canvasStore: {
          resolveSafeFilePath: async (_k, rel) => `/tmp/${rel}`,
          readTextFile: async () => ({ content: "" }),
          writeFile: async (args) => ({ path: args.path, mtimeMs: 1, size: 10 }),
          writeThumbnail: async () => "",
        },
      },
      strategies: {
        assembler: async () => ({
          html: SAMPLE_FLAGSHIP_HTML,
          rawExtractedHtml: SAMPLE_FLAGSHIP_HTML,
          resolvedImages: new Map(),
          launchedImageTasks: [],
          effectiveMediaImageRefs: [],
          refinedMediaDna: {
            surfaceMode: "dark",
            visualMedium: "photography",
            groundHex: "#0A0A0C",
            accentHexes: [],
            styleAnchor: "dark",
          },
        }),
      },
    });

    // Visual director failed gracefully -> fell back to skeleton's own image slots!
    expect(fallbackGenerate).toHaveBeenCalledTimes(2);
    expect(fallbackRes.stage3Directors?.visualDirectorUsed).toBe(false);
    expect(fallbackRes.stage3Directors?.motionUpgradedSections).toEqual([]);
    expect(fallbackRes.stage3Directors?.svgHydratedSlots).toEqual([]);
    expect(fallbackRes.html).toContain("/api/loom/files/agent/chief/outputs/media/fb.jpg");

    // App UI must skip Stage 3 directors and NOT inject DP_DESIGN_PLAN protocol.
    let appBuiltPrompt = "";
    const appRes = await executeUnifiedArtifactProduction({
      source: "canvas-new",
      format: "webpage",
      isAppUi: true,
      runtime: failingRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      cardId: "card-app",
      title: "Ops Dashboard",
      prompt: "做一个订单监控后台",
      builtPrompt: "APP_BASE",
      enableStage3DirectorsInTests: true,
      strategies: {
        assembler: async (asmInput) => {
          appBuiltPrompt = asmInput.builtPrompt;
          expect(asmInput.deferMultiSlotImagesForVisualDirector).toBeUndefined();
          return {
            html: "<!DOCTYPE html><html><body><main>App</main></body></html>",
            rawExtractedHtml: "<!DOCTYPE html><html><body><main>App</main></body></html>",
            resolvedImages: new Map(),
            launchedImageTasks: [],
            effectiveMediaImageRefs: [],
            refinedMediaDna: {
              surfaceMode: "light",
              visualMedium: "photography",
              groundHex: "#F5F5F5",
              accentHexes: [],
              styleAnchor: "clean",
            },
          };
        },
      },
    });
    expect(appBuiltPrompt).not.toContain("DP_DESIGN_PLAN");
    expect(appRes.stage3Directors).toBeUndefined();
  });

  it("deterministically picks one eligible middle climax section when signature tags were omitted, while honoring motion=false", () => {
    const untaggedMultiSectionHtml = `<!DOCTYPE html><html><body>
      <section id="hero"><h1>Hero</h1></section>
      <section id="craft"><h2>CNC 整铝工艺</h2><p>${"精密工艺说明".repeat(80)}</p></section>
      <section id="specs"><h2>规格参数</h2><p>${"参数细节".repeat(80)}</p></section>
      <section id="order"><h2>立即预约</h2></section>
    </body></html>`;

    const resolved = resolveStage3MotionTargets(untaggedMultiSectionHtml, undefined);
    expect(resolved.slices).toHaveLength(1);
    expect(resolved.slices[0]?.sectionId).toBe("craft");
    expect(resolved.html).toContain('data-loom-motion-tier="signature"');

    const optedOut = resolveStage3MotionTargets(untaggedMultiSectionHtml, {
      rawComment: "",
      tone: "",
      antiGoals: "",
      rhythmLines: [],
      directors: { motion: false },
    });
    expect(optedOut.slices).toEqual([]);
  });

  it("extracts and injects SVG slots cleanly even when data-loom-svg-brief contains '>' characters inside quoted attributes", () => {
    const htmlWithAngleBracketsInAttr = `<!DOCTYPE html><html><body>
      <section id="sec-03">
        <h2>声学剖面</h2>
        <div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="严格分 4 层：<g data-layer='grid'> → <g data-layer='geometry'> → <g data-layer='annotations'>，含 38Hz -> 40kHz 曲线"></div>
      </section>
    </body></html>`;

    const slots = extractDeclaredSvgSlotsFromHtml(htmlWithAngleBracketsInAttr);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.slot).toBe("svg-01");
    expect(slots[0]?.brief).toContain("<g data-layer='grid'>");

    const injected = injectResolvedSvgSlotsIntoHtml(
      htmlWithAngleBracketsInAttr,
      new Map([["svg-01", VALID_4LAYER_SVG]]),
    );
    expect(injected).toContain('id="part-duct"');
    expect(injected).not.toContain("<g data-layer='grid'> → <svg");
    expect(injected).toContain(
      '40kHz 曲线" data-loom-svg-hydrated="true">\n<svg data-loom-svg-slot="svg-01"',
    );
  });

  it("dynamically loads all 3 external Stage 3 director SKILL files from workspace skills/ with zero truncation", () => {
    const visual = loadExternalDirectorSkillGuidance("dp-visual-director");
    const motion = loadExternalDirectorSkillGuidance("dp-motion-director", {
      motionWebRefs: ["01", "02"],
    });
    const svg = loadExternalDirectorSkillGuidance("dp-svg-craft");

    expect(visual.length).toBeGreaterThan(200);
    expect(motion.length).toBeGreaterThan(18_000);
    expect(svg.length).toBeGreaterThan(200);
    expect(visual.startsWith("---")).toBe(false);
    expect(visual).toContain("paired-state");
    // Verifies full SKILL.md (past old 4200 cap) + full 01 + full 02 handbooks load intact.
    expect(motion).toContain("Step 5 · 交付前总导演 5 问自检");
    expect(motion).toContain("速度耦合");
    expect(motion).toContain("现代媒体舞台暗号");
    expect(svg).toContain("能不画就绝不画");
  });

  it("pins stage-matched 177-library king blocks with full template source, preserves video slots, and rejects invalid motion JS syntax", async () => {
    const pairedHtml = `<!DOCTYPE html><html><head><style>:root{--bg:#000;--ink:#fff;}</style></head><body>
      <section id="sec-compare" data-loom-motion-tier="signature" data-loom-media-stage="paired-state">
        <h2>外壳与内腔对照</h2>
        <img data-loom-img-slot="shell-a" data-loom-layer="state-a" data-loom-image-prompt="closed speaker" />
        <img data-loom-img-slot="shell-b" data-loom-layer="state-b" data-loom-ref-slot="shell-a" data-loom-image-prompt="open speaker" />
      </section>
    </body></html>`;

    const longScriptMarker = "END_OF_LONG_PHYSICS_KERNEL_SCRIPT_VERIFY_NO_TRUNCATION";
    const longTemplateHtml = `<div class="demo">${"x".repeat(4500)}</div><script>// ${longScriptMarker}</script>`;
    let capturedMotionInstructions = "";
    let capturedMotionPrompt = "";

    const fakeInspiration = {
      planMotionCast: vi.fn(() => ({
        assignments: [],
      })) as unknown as AutoMotionCastService["planMotionCast"],
      getMotionItem: vi.fn((id: string) =>
        id === "mb-spring-before-after-compare"
          ? {
              origin: "official" as const,
              hasDemo: true,
              requestedTarget: "html" as const,
              meta: {
                id,
                name: "弹簧阻尼前后对比拉杆",
                energy_role: "choreographed",
                feel: "heavy",
                drivers: ["pointer", "scroll"],
                summary: "Spring-damped dual-image wipe",
                runtime: { engine: "vanilla-js" },
              },
              templateHtml: longTemplateHtml,
              adaptationContract: "de-shell",
            }
          : undefined,
      ) as unknown as AutoMotionCastService["getMotionItem"],
    };

    const motionRuntime = {
      async *run(runInput: {
        readonly runId: string;
        readonly instructions: string;
        readonly prompt: string;
      }) {
        if (runInput.runId.includes("motion-planner")) {
          yield {
            type: "done",
            text: JSON.stringify({
              motionVerb: "丝绒博物馆减速",
              sectionPlan: [
                {
                  sectionId: "sec-compare",
                  role: "signature",
                  stageHint: "paired-state",
                  brief: "外壳与内腔弹簧阻尼对比",
                },
              ],
            }),
          };
          return;
        }
        capturedMotionInstructions = runInput.instructions;
        capturedMotionPrompt = runInput.prompt;
        yield {
          type: "done",
          text: JSON.stringify({
            sectionId: "sec-compare",
            html: `<section id="sec-compare" data-loom-motion-tier="signature" data-loom-media-stage="paired-state">
              <h2>外壳与内腔对照</h2>
              <img data-loom-img-slot="shell-a" data-loom-layer="state-a" data-loom-image-prompt="closed speaker" />
              <img data-loom-img-slot="shell-b" data-loom-layer="state-b" data-loom-ref-slot="shell-a" data-loom-image-prompt="open speaker" />
            </section>`,
            css: "#sec-compare{position:relative;}",
            js: "const root = document.getElementById('sec-compare'); if (root) root.dataset.ready = '1';",
          }),
        };
      },
    } as unknown as AgentRuntime;

    const res = await runStage3WebpageDirectors({
      html: pairedHtml,
      title: "声匣",
      prompt: "对比外壳与内腔",
      designSystemMarkdown:
        "---\nmotion_feel: velvet-expo-out-museum-deceleration\nmotion_tier: css-expo\n---",
      runtime: motionRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      resolvedImages: new Map([
        ["shell-a", "/a.jpg"],
        ["shell-b", "/b.jpg"],
      ]),
      launchedImageTasks: [],
      inspirationService: fakeInspiration,
      enableMotionDirector: true,
      enableInTests: true,
    });

    expect(res.motionBlockIds).toEqual(["mb-spring-before-after-compare"]);
    expect(res.motionUpgradedSections).toEqual(["sec-compare"]);
    // Full template HTML (>4500 chars) + full 01/02/03 handbooks + DESIGN.md motion_feel arrived intact!
    expect(capturedMotionPrompt).toContain(longScriptMarker);
    expect(capturedMotionPrompt).toContain("velvet-expo-out-museum-deceleration");
    expect(capturedMotionInstructions).toContain("01 · 物理曲线");
    expect(capturedMotionInstructions).toContain("02 · 卷轴叙事");
    expect(capturedMotionInstructions).toContain("03 · 光学材质");

    // Static syntax gate rejects broken JS cleanly.
    const badJs = replaceMotionSectionSafely({
      html: pairedHtml,
      sectionId: "sec-compare",
      upgradedSectionHtml: pairedHtml.match(/<section[\s\S]*<\/section>/)![0],
      js: "function broken( { return ;",
    });
    expect(badJs.applied).toBe(false);
    expect(badJs.reason).toContain("invalid_motion_js_syntax");

    // Video slot preservation gate rejects dropped video slot.
    const videoHtml = `<!DOCTYPE html><html><body><section id="sec-vid" data-loom-motion-tier="signature"><video data-loom-video-slot="v1" data-loom-video-prompt="slow turn"></video></section></body></html>`;
    const droppedVideo = replaceMotionSectionSafely({
      html: videoHtml,
      sectionId: "sec-vid",
      upgradedSectionHtml: `<section id="sec-vid" data-loom-motion-tier="signature"><div>replaced</div></section>`,
    });
    expect(droppedVideo.applied).toBe(false);
    expect(droppedVideo.reason).toContain("video slot");
  });

  it("extracts mediaStage/layerRole/refSlot, degrades cutout cleanly when model is opaque, and chains refSlot image-to-image", async () => {
    const stagedHtml = `<!DOCTYPE html><html><head><style>:root{--bg:#0A0A0C;}</style></head><body>
      <section id="sec-01" data-loom-media-stage="layered-25d">
        <h1>SONICBOX</h1>
        <img data-loom-img-slot="slot-fg" data-loom-layer="fg" data-loom-treatment="layered-depth" data-loom-cutout="true" data-loom-bg-hex="#0A0A0C" data-loom-image-prompt="matte black speaker foreground" />
      </section>
      <section id="sec-02" data-loom-media-stage="paired-state">
        <h2>外壳与内腔</h2>
        <img data-loom-img-slot="state-a" data-loom-layer="state-a" data-loom-image-prompt="closed anodized aluminum speaker" />
        <img data-loom-img-slot="state-b" data-loom-layer="state-b" data-loom-ref-slot="state-a" data-loom-image-prompt="same angle open internal acoustic labyrinth" />
      </section>
    </body></html>`;

    const extracted = extractEnrichedImageSlotsFromHtml(stagedHtml);
    expect(extracted.map((e) => [e.slotSpec.slot, e.mediaStage, e.layerRole, e.refSlot])).toEqual([
      ["slot-fg", "layered-25d", "fg", undefined],
      ["state-a", "paired-state", "state-a", undefined],
      ["state-b", "paired-state", "state-b", "state-a"],
    ]);

    const calls: Array<{ prompt: string; images?: readonly string[] | undefined }> = [];
    let counter = 0;
    const directorRuntime = {
      async *run(runInput: { readonly prompt: string }) {
        expect(runInput.prompt).toContain("Mock Opaque Model");
        expect(runInput.prompt).toContain("paired-state");
        yield {
          type: "done",
          text: JSON.stringify({
            lightingAnchor: "45deg side key light",
            shots: [
              {
                slot: "slot-fg",
                shotRole: "establishing",
                treatment: "layered-depth",
                cutout: true,
                prompt: "brushed aluminum speaker",
              },
              {
                slot: "state-a",
                shotRole: "angle",
                treatment: "framed",
                cutout: false,
                prompt: "closed aluminum speaker front three-quarter",
              },
              {
                slot: "state-b",
                shotRole: "angle",
                treatment: "framed",
                cutout: false,
                refSlot: "state-a",
                prompt: "identical angle showing internal acoustic labyrinth",
              },
            ],
          }),
        };
      },
    } as unknown as AgentRuntime;

    const stage3 = await runStage3WebpageDirectors({
      html: stagedHtml,
      title: "声匣测试",
      prompt: "测试双态与能力自知",
      runtime: directorRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      resolvedImages: new Map(),
      launchedImageTasks: [],
      mediaCapabilities: {
        hasImage: true,
        hasVideo: false,
        hasNativeTransparent: false,
        supportsReferenceImages: true,
        activeImageModelId: "mock-opaque",
        activeImageModelLabel: "Mock Opaque Model",
      },
      effectiveMediaTier: "image-only",
      enableInTests: true,
      mediaHost: {
        mediaService: {
          generate: vi.fn(async (args) => {
            counter += 1;
            calls.push({ prompt: args.prompt, images: args.images });
            return { taskId: `t-${counter}` } as never;
          }),
          waitForTask: vi.fn(async (taskId: string) => ({
            status: "done",
            file: { name: `outputs/media/${taskId}.jpg` },
          })) as never,
        },
        scopedKey: "space-1::chief",
        agentId: "chief",
        resolveSafeFilePath: (rel) => `/tmp/ws/${rel}`,
      },
    });

    expect(calls).toHaveLength(3);
    // Opaque model degrades layered-depth/cutout cleanly to seamless-bleed (no RGBA alpha prompt).
    expect(calls[0]?.prompt).toContain("Seamless background-melted framing");
    expect(calls[0]?.prompt).not.toContain("true RGBA alpha=0");
    // state-b received state-a's workspace-relative file path first for angle-locked i2i consistency.
    expect(calls[2]?.images?.[0]).toBe("outputs/media/t-2.jpg");
    expect(stage3.resolvedImageFilePaths?.get("state-a")).toBe("outputs/media/t-2.jpg");
  });

  it("feeds full-page section map to both directors, plans Media Director video upgrades, and injects Track-1 pageMediaMotion", async () => {
    const multiActHtml = `<!DOCTYPE html><html><head><style>:root{--bg:#000;--ink:#fff;}</style></head><body>
      <section id="sec-hero"><h1>声匣 SB-01</h1><img id="heroImg" class="hero-photo" data-loom-img-slot="hero-01" data-loom-image-prompt="dark studio aluminum speaker" /></section>
      <section id="sec-manifesto" data-loom-motion-tier="static"><p>安静阅读宣言段落</p></section>
      <section id="sec-gallery"><h2>实景图集</h2><img data-loom-img-slot="plate-01" data-loom-image-prompt="architectural room" /></section>
    </body></html>`;

    const map = extractFullPageSectionMap(multiActHtml);
    expect(map).toHaveLength(3);
    expect(map[0]?.imageSlotIds).toEqual(["hero-01"]);

    let visualPrompt = "";
    let motionPrompt = "";
    const dualRuntime = {
      async *run(runInput: { readonly runId: string; readonly prompt: string }) {
        if (runInput.runId.includes("stage3-visual")) {
          visualPrompt = runInput.prompt;
          yield {
            type: "done",
            text: JSON.stringify({
              analysis: {
                visualArc: "Hero cinemagraph -> calm architectural plate",
                lightingAnchor: "45deg obsidian studio rim light",
                videoDecision: "Upgrade hero-01 to subtle ambient-loop cinemagraph",
              },
              lightingAnchor: "45deg obsidian studio rim light",
              shots: [
                {
                  slot: "hero-01",
                  shotRole: "establishing",
                  treatment: "framed",
                  cutout: false,
                  videoUpgrade: {
                    role: "ambient-loop",
                    prompt: "Subtle slow studio rim light sweeping across brushed CNC aluminum",
                    duration: 5,
                  },
                  prompt: "Sculptural dark aluminum studio speaker hero",
                },
                {
                  slot: "plate-01",
                  shotRole: "scene",
                  treatment: "framed",
                  cutout: false,
                  prompt: "Minimal concrete studio desk listening room",
                },
              ],
            }),
          };
          return;
        }
        motionPrompt = runInput.prompt;
        yield {
          type: "done",
          text: JSON.stringify({
            pageAnalysis: {
              motionVerb: "沉稳精密落锁",
              sectionRoles: [
                { sectionId: "sec-hero", role: "hero-depth", reason: "首屏纵深" },
                { sectionId: "sec-manifesto", role: "keep-static", reason: "安静阅读" },
                { sectionId: "sec-gallery", role: "media-kinetic", reason: "摄影视差" },
              ],
            },
            pageMediaMotion: {
              css: "#sec-gallery img{will-change:transform;}",
              js: "const imgs = document.querySelectorAll('#sec-gallery img'); if (imgs.length) imgs[0].dataset.kinetic = '1';",
            },
            upgrades: [],
          }),
        };
      },
    } as unknown as AgentRuntime;

    let count = 0;
    const fakeInspiration = {
      planMotionCast: vi.fn(() => ({
        assignments: [],
      })) as unknown as AutoMotionCastService["planMotionCast"],
      getMotionItem: vi.fn(() => undefined) as unknown as AutoMotionCastService["getMotionItem"],
    };

    const res = await runStage3WebpageDirectors({
      html: multiActHtml,
      title: "声匣 SB-01",
      prompt: "旗舰官网",
      runtime: dualRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      resolvedImages: new Map(),
      launchedImageTasks: [],
      mediaCapabilities: {
        hasImage: true,
        hasVideo: true,
        supportsImageToVideo: true,
        activeImageModelLabel: "GPT-Image-2",
        activeVideoModelLabel: "Veo 3.1",
      },
      effectiveMediaTier: "full-media",
      inspirationService: fakeInspiration,
      enableMotionDirector: true,
      enableInTests: true,
      mediaHost: {
        mediaService: {
          generate: vi.fn(async () => {
            count += 1;
            return { taskId: `v-t-${count}` } as never;
          }),
          waitForTask: vi.fn(async (id: string) => ({
            status: "done",
            file: { name: `outputs/images/${id}.png` },
          })) as never,
        },
        scopedKey: "space-1::chief",
        agentId: "chief",
      },
    });

    expect(visualPrompt).toContain("整页完整分幕结构地图");
    expect(motionPrompt).toContain("整页完整分幕结构地图");
    expect(res.pageMediaMotionApplied).toBe(true);
    expect(res.html).toContain('data-dp-motion-layer="page-media"');
    expect(res.plannedVideoUpgrades).toHaveLength(1);
    expect(res.plannedVideoUpgrades?.[0]).toMatchObject({
      slot: "hero-01",
      role: "ambient-loop",
      keyframeRelPath: "outputs/images/v-t-1.png",
    });

    // Upgrading the resolved <img> slot to <video> preserves id/class and sets instant keyframe poster.
    const upgradedVideoHtml = upgradeImageSlotToVideoInHtml({
      html: res.html,
      slot: "hero-01",
      videoUrl: "/api/loom/files/agent/chief/outputs/videos/hero.mp4",
      posterUrl: res.plannedVideoUpgrades?.[0]?.keyframeUrl,
      role: "ambient-loop",
    });
    expect(upgradedVideoHtml).toContain('<video id="heroImg" class="hero-photo"');
    expect(upgradedVideoHtml).toContain(
      'poster="/api/loom/files/agent/chief/outputs/images/v-t-1.png"',
    );
    expect(upgradedVideoHtml).toContain(
      'src="/api/loom/files/agent/chief/outputs/videos/hero.mp4"',
    );
    expect(upgradedVideoHtml).toContain("autoplay loop");
  });

  it("splits Motion Director into Step-1 full-page per-block planner and Step-2 parallel per-block workers", async () => {
    const html = `<!DOCTYPE html><html><head><style>:root{--bg:#000;--ink:#fff;}</style></head><body>
      <section id="sec-hero"><h1>Hero</h1><img data-loom-img-slot="h1" data-loom-image-prompt="hero" /></section>
      <section id="sec-compare" data-loom-media-stage="paired-state">
        <h2>双饰面</h2>
        <img data-loom-img-slot="s1" data-loom-image-prompt="silver" />
        <img data-loom-img-slot="s2" data-loom-ref-slot="s1" data-loom-image-prompt="black" />
      </section>
      <section id="sec-gallery">
        <h2>建筑实景</h2>
        <img data-loom-img-slot="g1" data-loom-image-prompt="room 1" />
        <img data-loom-img-slot="g2" data-loom-image-prompt="room 2" />
      </section>
    </body></html>`;

    const seenRunIds: string[] = [];
    const blockPrompts = new Map<string, string>();
    const fakeInspiration = {
      planMotionCast: vi.fn(() => ({
        assignments: [
          {
            section: "sec-gallery",
            decision: "assigned" as const,
            reason: "gallery",
            block: { id: "mb-velocity-horizontal-reel" },
          },
        ],
      })) as unknown as AutoMotionCastService["planMotionCast"],
      getMotionItem: vi.fn((id: string) => ({
        origin: "official" as const,
        hasDemo: true,
        requestedTarget: "html" as const,
        meta: {
          id,
          name: id,
          energy_role: "signature",
          feel: "heavy",
          drivers: ["scroll", "pointer"],
          summary: `Kernel for ${id}`,
          runtime: { engine: "vanilla-js" },
        },
        templateHtml: `<div>TEMPLATE_${id}</div>`,
        adaptationContract: "de-shell",
      })) as unknown as AutoMotionCastService["getMotionItem"],
    };

    const twoStepRuntime = {
      async *run(runInput: { readonly runId: string; readonly prompt: string }) {
        seenRunIds.push(runInput.runId);
        if (runInput.runId.includes("motion-planner")) {
          yield {
            type: "done",
            text: JSON.stringify({
              motionVerb: "沉稳精密落锁",
              sectionPlan: [
                { sectionId: "sec-hero", role: "hero-depth", brief: "首屏纵深" },
                {
                  sectionId: "sec-compare",
                  role: "signature",
                  stageHint: "paired-state",
                  brief: "弹簧阻尼双饰面对比拉杆",
                },
                {
                  sectionId: "sec-gallery",
                  role: "signature",
                  stageHint: "velocity-gallery",
                  brief: "滚速惯性斜切实景画廊",
                },
              ],
              pageMediaMotion: {
                css: "#sec-hero img{will-change:transform;}",
                js: "window.__heroDepth = true;",
              },
            }),
          };
          return;
        }
        if (runInput.runId.includes("motion-block-sec-compare")) {
          blockPrompts.set("sec-compare", runInput.prompt);
          yield {
            type: "done",
            text: JSON.stringify({
              sectionId: "sec-compare",
              html: `<section id="sec-compare" data-loom-media-stage="paired-state" data-upgraded="compare">
                <h2>双饰面</h2>
                <img data-loom-img-slot="s1" data-loom-image-prompt="silver" />
                <img data-loom-img-slot="s2" data-loom-ref-slot="s1" data-loom-image-prompt="black" />
              </section>`,
              css: "#sec-compare{position:relative;}",
              js: "window.__compareBlock = 1;",
            }),
          };
          return;
        }
        if (runInput.runId.includes("motion-block-sec-gallery")) {
          blockPrompts.set("sec-gallery", runInput.prompt);
          yield {
            type: "done",
            text: JSON.stringify({
              sectionId: "sec-gallery",
              html: `<section id="sec-gallery" data-upgraded="gallery">
                <h2>建筑实景</h2>
                <img data-loom-img-slot="g1" data-loom-image-prompt="room 1" />
                <img data-loom-img-slot="g2" data-loom-image-prompt="room 2" />
              </section>`,
              css: "#sec-gallery{overflow:hidden;}",
              js: "window.__galleryBlock = 1;",
            }),
          };
        }
      },
    } as unknown as AgentRuntime;

    const res = await runStage3WebpageDirectors({
      html,
      title: "声匣",
      prompt: "测试按块并发精装",
      runtime: twoStepRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      resolvedImages: new Map([
        ["h1", "/h1.jpg"],
        ["s1", "/s1.jpg"],
        ["s2", "/s2.jpg"],
        ["g1", "/g1.jpg"],
        ["g2", "/g2.jpg"],
      ]),
      launchedImageTasks: [],
      inspirationService: fakeInspiration,
      enableMotionDirector: true,
      enableInTests: true,
    });

    expect(seenRunIds.some((id) => id.includes("motion-planner"))).toBe(true);
    expect(seenRunIds.some((id) => id.includes("motion-block-sec-compare"))).toBe(true);
    expect(seenRunIds.some((id) => id.includes("motion-block-sec-gallery"))).toBe(true);
    expect(blockPrompts.get("sec-compare")).toContain("TEMPLATE_mb-spring-before-after-compare");
    expect(blockPrompts.get("sec-compare")).toContain("沉稳精密落锁");
    expect(blockPrompts.get("sec-gallery")).toContain("TEMPLATE_mb-velocity-horizontal-reel");
    expect(res.pageMediaMotionApplied).toBe(true);
    expect(res.motionUpgradedSections).toEqual(["sec-compare", "sec-gallery"]);
    expect(res.html).toContain('data-upgraded="compare"');
    expect(res.html).toContain('data-upgraded="gallery"');
    expect(res.html).toContain("window.__heroDepth = true;");
  });

  it("closes the webpage SVG loop: detects local light card polarity on a dark page, fetches dataviz reference, retries once on static gate failure, and hands real part IDs to the Motion Worker", async () => {
    const darkPageWithWhiteBlueprintCard = `<!DOCTYPE html><html><head><style>
      :root { --bg: #000000; --ink: #F5F5F7; --accent: #A0A0A8; }
      .blueprint-plate { background: #FFFFFF; color: #111111; }
    </style></head><body>
      <section id="sec-blueprint" data-loom-motion-tier="signature">
        <h2>声学迷宫内部剖面</h2>
        <div class="blueprint-plate">
          <div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="双单元折叠迷宫声腔剖面蓝图，标出 38Hz 低频导管与 6mm 铝壳"></div>
        </div>
      </section>
    </body></html>`;

    const extracted = extractDeclaredSvgSlotsFromHtml(darkPageWithWhiteBlueprintCard);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.sectionId).toBe("sec-blueprint");
    expect(extracted[0]?.surfacePolarity).toBe("light");
    expect(extracted[0]?.surfaceColorHint).toContain("#FFFFFF");
    expect(extracted[0]?.sectionHtml).toContain("声学迷宫内部剖面");

    const bareFramedSvg = `<svg viewBox="0 0 960 540"><rect x="4" y="4" width="952" height="532" stroke="#111" fill="none"/><rect x="80" y="80" width="100" height="40"/></svg>`;
    const richWebSvg = [
      '<svg viewBox="0 0 960 540">',
      '<defs><linearGradient id="svg1-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#111111" stop-opacity="0.12"/><stop offset="100%" stop-color="#111111" stop-opacity="0.02"/></linearGradient></defs>',
      '<g data-layer="grid"><line x1="60" y1="100" x2="900" y2="100" stroke="#DDD"/><line x1="60" y1="260" x2="900" y2="260" stroke="#DDD"/><line x1="60" y1="420" x2="900" y2="420" stroke="#DDD"/></g>',
      '<g data-layer="geometry">',
      '<g id="part-chassis" data-part="chassis"><rect x="120" y="120" width="720" height="300" fill="url(#svg1-grad)" stroke="#111" stroke-width="1.5" data-draw-path="1"/><rect x="132" y="132" width="696" height="276" fill="none" stroke="#555" stroke-width="0.75"/></g>',
      '<g id="part-labyrinth" data-part="labyrinth"><path d="M 180 180 L 520 180 L 520 260 L 260 260 L 260 350 L 760 350" fill="none" stroke="#111" stroke-width="2" data-draw-path="1"/><path d="M 200 220 C 320 220 420 310 700 310" fill="none" stroke="#444" stroke-width="1.2" data-draw-path="1"/><circle cx="720" cy="240" r="56" fill="none" stroke="#111" stroke-width="1.5"/><circle cx="720" cy="240" r="24" fill="none" stroke="#333" stroke-width="1"/><circle cx="320" cy="240" r="40" fill="none" stroke="#111" stroke-width="1.5"/></g>',
      "</g>",
      '<g data-layer="accents"><circle cx="760" cy="350" r="9" fill="#111" fill-opacity="0.15"/><circle cx="760" cy="350" r="4" fill="#111"/></g>',
      '<g data-layer="annotations"><line x1="760" y1="350" x2="820" y2="395" stroke="#111"/><rect x="780" y="395" width="90" height="22" fill="#FFFFFF"/><text x="825" y="410" font-size="12" text-anchor="middle" fill="#111">38Hz 出口</text></g>',
      "</svg>",
    ].join("");

    const searchDatavizAsync = vi.fn(async () => ({
      items: [
        {
          id: "dv-acoustic-01",
          title: "极简建筑剖面蓝图",
          category: "结构剖面",
          description: "细线维度标注与多层解剖结构",
        },
      ],
      total: 1,
    }));

    const svgPrompts: string[] = [];
    let motionBlueprintPrompt = "";

    const closedLoopRuntime = {
      async *run(runInput: { readonly runId: string; readonly prompt: string }) {
        if (runInput.runId.includes("svg-1-retry")) {
          svgPrompts.push(runInput.prompt);
          yield { type: "done", text: richWebSvg };
          return;
        }
        if (runInput.runId.includes("svg-1")) {
          svgPrompts.push(runInput.prompt);
          yield { type: "done", text: bareFramedSvg };
          return;
        }
        if (runInput.runId.includes("motion-planner")) {
          yield {
            type: "done",
            text: JSON.stringify({
              motionVerb: "机械阻尼描边落锁",
              sectionPlan: [
                {
                  sectionId: "sec-blueprint",
                  role: "signature",
                  brief: "声学蓝图按路径描边画出并高亮迷宫通道",
                },
              ],
            }),
          };
          return;
        }
        if (runInput.runId.includes("motion-block-sec-blueprint")) {
          motionBlueprintPrompt = runInput.prompt;
          yield {
            type: "done",
            text: JSON.stringify({
              sectionId: "sec-blueprint",
              html: `<section id="sec-blueprint" data-loom-motion-tier="signature">
                <h2>声学迷宫内部剖面</h2>
                <div class="blueprint-plate">
                  <div data-loom-svg-slot="svg-01" data-loom-aspect="16:9"></div>
                </div>
              </section>`,
              css: "#sec-blueprint #part-labyrinth{transition:opacity .3s ease;}",
              js: "window.__svgMotionBound = Boolean(document.querySelector('#part-labyrinth'));",
            }),
          };
        }
      },
    } as unknown as AgentRuntime;

    const fakeInspiration = {
      planMotionCast: vi.fn(() => ({ assignments: [] })),
      getMotionItem: vi.fn(() => undefined),
      searchDatavizInspirationAsync: searchDatavizAsync,
    } as unknown as RunStage3WebpageDirectorsInput["inspirationService"];

    const res = await runStage3WebpageDirectors({
      html: darkPageWithWhiteBlueprintCard,
      title: "声匣",
      prompt: "测试网页矢量闭环与动效联动",
      designSystemMarkdown: "## 配色\n- 背景 `#000000`\n- 蓝图反转卡 `#FFFFFF`",
      runtime: closedLoopRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      resolvedImages: new Map(),
      launchedImageTasks: [],
      inspirationService: fakeInspiration,
      enableMotionDirector: true,
      enableInTests: true,
    });

    expect(searchDatavizAsync).toHaveBeenCalledTimes(1);
    expect(svgPrompts).toHaveLength(2);
    expect(svgPrompts[0]).toContain("局部浅色底面硬约束");
    expect(svgPrompts[0]).toContain("<dataviz-reference-craft-transfer>");
    expect(svgPrompts[0]).toContain("极简建筑剖面蓝图");
    expect(svgPrompts[1]).toContain("<precision-gate-retry>");
    expect(motionBlueprintPrompt).toContain("<authored-svg-parts-handoff>");
    expect(motionBlueprintPrompt).toContain("#part-chassis");
    expect(motionBlueprintPrompt).toContain("#part-labyrinth");
    expect(motionBlueprintPrompt).toContain('描边路径 [data-draw-path="1"] 共 3 条');
    expect(res.svgHydratedSlots).toEqual(["svg-01"]);
    expect(res.motionUpgradedSections).toEqual(["sec-blueprint"]);
    expect(res.html).toContain('id="part-labyrinth"');
    expect(res.html).toContain('data-loom-svg-slot="svg-01"');
    expect(res.html).toContain("window.__svgMotionBound");
    // Webpage SVGs stay clean without PPT-only data-loom-diagram stamping
    expect(res.html).not.toContain('data-loom-diagram="1"');
  });

  it("keeps Stage 3 Motion Director OFF by default while running Visual + SVG Directors with uncapped image slots and cleaning SVG placeholder labels", async () => {
    const fourteenImgTags = Array.from(
      { length: 14 },
      (_, idx) =>
        `<img data-loom-img-slot="slot-${idx + 1}" data-loom-aspect="4:3" data-loom-image-prompt="Editorial photograph #${idx + 1}" />`,
    ).join("\n");
    const htmlWith14SlotsAndLabeledSvg = `<!DOCTYPE html><html><head><style>:root{--bg:#FFF;--ink:#111;}</style></head><body>
      <section id="sec-01" data-loom-motion-tier="signature">
        <h1>多图旗舰官网</h1>
        ${fourteenImgTags}
        <div class="svg-box" data-loom-svg-slot="svg-cutaway" data-slot-label="工程剖面占位标签" data-slot-placeholder="由矢量导演精雕" data-loom-aspect="16:9" data-loom-svg-brief="精密结构剖面图"></div>
      </section>
    </body></html>`;

    const seenRunIds: string[] = [];
    const richSvg =
      '<svg viewBox="0 0 960 540"><g data-layer="grid"><line x1="0" y1="100" x2="960" y2="100" stroke="#DDD"/></g><g data-layer="geometry">' +
      Array.from(
        { length: 12 },
        (_, i) => `<rect x="${i * 40}" y="120" width="24" height="80" fill="#111"/>`,
      ).join("") +
      '</g><g data-layer="annotations"><text x="40" y="60" font-size="14">剖面标注</text></g></svg>';

    const defaultRuntime = {
      async *run(runInput: { readonly runId: string }) {
        seenRunIds.push(runInput.runId);
        if (runInput.runId.includes("stage3-visual")) {
          yield {
            type: "done",
            text: JSON.stringify({
              lightingAnchor: "5200K left daylight",
              shots: Array.from({ length: 14 }, (_, idx) => ({
                slot: `slot-${idx + 1}`,
                prompt: `Unified editorial photograph #${idx + 1}`,
              })),
            }),
          };
          return;
        }
        if (runInput.runId.includes("stage3-svg")) {
          yield { type: "done", text: richSvg };
        }
      },
    } as unknown as AgentRuntime;

    let imgCount = 0;
    const res = await runStage3WebpageDirectors({
      html: htmlWith14SlotsAndLabeledSvg,
      title: "多图测试站",
      prompt: "测试默认关闭动效导演与不限生图数量",
      runtime: defaultRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      resolvedImages: new Map(),
      launchedImageTasks: [],
      mediaCapabilities: { hasImage: true, hasVideo: false },
      effectiveMediaTier: "image-only",
      mediaHost: {
        mediaService: {
          generate: vi.fn(async () => {
            imgCount += 1;
            return { taskId: `img-${imgCount}` } as never;
          }),
          waitForTask: vi.fn(async (taskId: string) => ({
            status: "done",
            file: { name: `outputs/media/${taskId}.png` },
          })) as never,
        },
        scopedKey: "space-1::chief",
        agentId: "chief",
      },
      enableInTests: true,
    });

    // Motion Director did NOT run by default.
    expect(seenRunIds.some((id) => id.includes("motion"))).toBe(false);
    expect(res.motionUpgradedSections).toEqual([]);
    expect(res.motionBlockIds).toEqual([]);
    // All 14 declared image slots were hydrated with ZERO 6/8/10 truncation.
    expect(imgCount).toBe(14);
    expect(res.visualRefinedSlotCount).toBe(14);
    expect(res.html).toContain("/api/loom/files/agent/chief/outputs/media/img-14.png");
    // SVG injected cleanly AND stripped leftover placeholder label attributes + pseudo-elements.
    expect(res.svgHydratedSlots).toEqual(["svg-cutaway"]);
    expect(res.html).toContain('data-loom-svg-hydrated="true"');
    expect(res.html).not.toContain("data-slot-label=");
    expect(res.html).not.toContain("data-slot-placeholder=");
    expect(res.html).toContain('[data-loom-svg-hydrated="true"]::after');
  });
});
