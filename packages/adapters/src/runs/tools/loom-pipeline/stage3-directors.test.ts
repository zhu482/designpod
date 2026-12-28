import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import type { AutoMotionCastService } from "../loom-design/motion-library-ops.js";
import {
  extractDeclaredSvgSlotsFromHtml,
  extractEnrichedImageSlotsFromHtml,
  extractRootCssTokensBlock,
  extractSignatureMotionSectionsFromHtml,
  injectResolvedSvgSlotsIntoHtml,
  parseEmbeddedHtmlDesignSpec,
  replaceMotionSectionSafely,
  resolveStage3MotionTargets,
} from "./html-design-spec.js";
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
        if (req.runId.includes("stage3-motion")) {
          yield {
            type: "done",
            text: JSON.stringify({
              upgrades: [
                {
                  sectionId: "sec-03",
                  html: '<section id="sec-03" data-loom-section="acoustics" data-loom-motion-tier="signature" data-motion-upgraded="true"><h2>双单元迷宫腔体，38Hz 真实下潜</h2><div data-loom-svg-slot="svg-acoustics" data-loom-aspect="16:9"></div></section>',
                  css: "#sec-03[data-motion-upgraded] { transition: opacity 280ms cubic-bezier(0.22,1,0.36,1); }",
                  js: 'document.getElementById("sec-03")?.dataset && (document.getElementById("sec-03").dataset.kinetic = "on");',
                },
              ],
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

    expect(result.stage3Directors).toEqual({
      visualDirectorUsed: true,
      visualRefinedSlotCount: 2,
      motionUpgradedSections: ["sec-03"],
      motionBlockIds: ["mb-card-flip-3d-reveal"],
      svgHydratedSlots: ["svg-acoustics"],
    });
    // Hero image ran first and anchored slot 2 to its workspace path.
    expect(generatedPrompts).toHaveLength(2);
    expect(generatedPrompts[0]?.prompt).toContain("85mm prime");
    expect(generatedPrompts[1]?.prompt).toContain("100mm extreme macro");
    expect(generatedPrompts[1]?.images).toEqual(["/tmp/workspace/outputs/media/task-1.jpg"]);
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
    expect(injected).toContain('40kHz 曲线">\n<svg data-loom-svg-slot="svg-01"');
  });
});
