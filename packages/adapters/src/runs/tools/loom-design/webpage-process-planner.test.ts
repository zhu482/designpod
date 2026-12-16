import { describe, expect, it, vi } from "vitest";
import {
  planWebpageProcessMilestones,
  shouldSkipWebpageProcessPlanner,
} from "./webpage-process-planner.js";

describe("webpage-process-planner", () => {
  it("keeps trivial single-component pages clean (0 process cards)", async () => {
    const runtime = {
      async *run() {
        const text = JSON.stringify({
          canvasMilestones: [],
          positioning: "极简 404 错误提示页",
          sections: [
            { title: "错误提示主视觉", role: "hero", layout: "居中单屏", copyHook: "页面未找到" },
          ],
        });
        yield { type: "text" as const, text };
        yield { type: "done" as const, text };
      },
    };
    const res = await planWebpageProcessMilestones({
      runtime: runtime as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "404 页面",
      prompt: "做一个极简 404 页面",
      hasBoundLibraryDesignSystem: false,
      enableInTests: true,
    });
    expect(res.canvasMilestones).toEqual([]);
    expect(res.designSpecMarkdown).toBeUndefined();
  });

  it("emits only blueprint when a Brand Design System card is already bound", async () => {
    const runtime = {
      async *run() {
        const text = JSON.stringify({
          canvasMilestones: ["moodboard", "design-spec", "blueprint"],
          positioning: "AI 工作台产品官网",
          sections: [
            {
              title: "首屏价值主张",
              role: "hero",
              layout: "左文右画布预览",
              copyHook: "画布即创作",
            },
            {
              title: "核心工作流",
              role: "features",
              layout: "非对称图文分栏",
              copyHook: "因果连线",
            },
            { title: "定价与对比", role: "pricing", layout: "双档对比栏", copyHook: "按需扩展" },
            { title: "底部行动号召", role: "cta", layout: "大留白收束", copyHook: "立即体验" },
          ],
          designSpecMarkdown: "# Should be dropped because Brand DS is bound",
        });
        yield { type: "text" as const, text };
        yield { type: "done" as const, text };
      },
    };
    const res = await planWebpageProcessMilestones({
      runtime: runtime as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "ODB 产品官网",
      prompt: "做一个完整的多区块产品官网",
      hasBoundLibraryDesignSystem: true,
      designSystemName: "Ethereal Mist",
      hydratedInspirationCount: 2,
      enableInTests: true,
    });
    expect(res.canvasMilestones).toEqual(["blueprint"]);
    expect(res.designSpecMarkdown).toBeUndefined();
    expect(res.blueprintMarkdown).toContain("# 网页架构蓝图 · ODB 产品官网");
    expect(res.blueprintMarkdown).toContain("引用设计规范");
    expect(res.promptBlock).toContain("<webpage-blueprint");
  });

  it("injects a strict user-language lock and trims long planner fields cleanly without chopping words", async () => {
    let seenInstructions = "";
    const longLayout =
      "非对称社论双栏首屏：左侧保留超大炭墨衬线主标题、极细发丝分隔线与克制行动按钮，右侧整幅展示暖金逆光幼犬摄影；下方衔接品牌哲学、产品矩阵与材质档案三大策展区块，严格遵守一页一焦点与大面积纸感留白规范。".repeat(
        4,
      );
    const runtime = {
      async *run(req: { instructions: string }) {
        seenInstructions = req.instructions;
        const text = JSON.stringify({
          canvasMilestones: ["blueprint"],
          positioning: "GOLDEN HOUR 静奢宠物生活方式官网，严格沿用暖亚麻浅底与炭墨衬线体系。",
          sections: [
            {
              title: "首屏 · 金色时刻",
              role: "hero",
              layout: longLayout,
              copyHook: "与它共度的每一个金色时刻。",
              imagePrompt:
                "Golden retriever puppy sitting on a warm sunlit wooden porch wearing a minimalist brushed brass paw tag collar, soft amber rim light, shallow depth of field, quiet luxury editorial film photography, natural linen tones and organic shadows across aged oak planks",
            },
          ],
        });
        yield { type: "text" as const, text };
        yield { type: "done" as const, text };
      },
    };
    const res = await planWebpageProcessMilestones({
      runtime: runtime as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "GOLDEN HOUR · 品牌官网",
      prompt: "同样的设计规范下做一个品牌官网",
      hasBoundLibraryDesignSystem: true,
      designSystemName: "静奢画册 · 视觉规范",
      enableInTests: true,
    });
    expect(seenInstructions).toContain("Language lock");
    expect(res.sections[0]?.layout.length).toBeLessThanOrEqual(361);
    expect(/[。！？；]$/.test(res.sections[0]?.layout ?? "")).toBe(true);
    expect(res.sections[0]?.imagePrompt).toContain("aged oak planks");
  });

  it("emits moodboard + design-spec + blueprint when no Brand DS is bound and preserves locked user edits", async () => {
    const generate = vi.fn(async function* () {
      const text = JSON.stringify({
        canvasMilestones: ["moodboard", "design-spec", "blueprint"],
        positioning: "建筑师作品集官网",
        sections: [
          { title: "画册封面", role: "hero", layout: "全幅留白", copyHook: "光与混凝土" },
          { title: "代表项目", role: "showcase", layout: "不对称双栏图版", copyHook: "2020-2026" },
          {
            title: "工作方法",
            role: "process",
            layout: "三段式发丝网格",
            copyHook: "从场地到构造",
          },
          { title: "联系与工作室", role: "footer", layout: "极简页脚", copyHook: "预约会谈" },
        ],
        designSpecMarkdown: "# Webpage DESIGN.md\n:root { --bg: #F6F4EF; --accent: #C84B31; }",
      });
      yield { type: "text" as const, text };
      yield { type: "done" as const, text };
    });

    const freshRes = await planWebpageProcessMilestones({
      runtime: { run: generate } as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "建筑工作室官网",
      prompt: "做一个极简建筑设计工作室官网",
      hasBoundLibraryDesignSystem: false,
      hydratedInspirationCount: 1,
      enableInTests: true,
    });
    expect(freshRes.canvasMilestones).toEqual(["moodboard", "design-spec", "blueprint"]);
    expect(freshRes.designSpecMarkdown).toContain("--bg: #F6F4EF");

    const lockedRes = await planWebpageProcessMilestones({
      runtime: { run: generate } as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "建筑工作室官网",
      prompt: "重生成",
      hasBoundLibraryDesignSystem: false,
      upstreamProcessState: {
        targetCardId: "web-1",
        hasBoundLibraryDesignSystem: false,
        hasAnyProcessNodes: true,
        hasAnyUserModification: true,
        blueprint: {
          nodeId: "bp-1",
          role: "blueprint",
          title: "蓝图",
          markdown: "# 网页架构蓝图\n\n## 1. 用户自定义首屏（hero）",
          lockedByUser: true,
          currentHash: "abc",
        },
      },
      enableInTests: true,
    });
    expect(generate).toHaveBeenCalledTimes(1); // Skips LLM when user locked blueprint!
    expect(lockedRes.promptBlock).toContain("用户自定义首屏");
  });

  it("fast-paths surgical/tiny tweaks and preserves unchanged sibling blueprint when user only edited design-spec", async () => {
    expect(
      shouldSkipWebpageProcessPlanner({
        prompt: "把按钮颜色改成深蓝色",
      }),
    ).toBe(true);
    expect(
      shouldSkipWebpageProcessPlanner({
        prompt: "调整底部联系方式文字",
        existingHtml: "<!DOCTYPE html><html><body><div>existing</div></body></html>",
      }),
    ).toBe(true);
    expect(
      shouldSkipWebpageProcessPlanner({
        prompt: "做一个建筑工作室数字特展官网首页",
      }),
    ).toBe(false);

    const generate = vi.fn(async function* () {
      yield { type: "done" as const, text: "{}" };
    });

    // User edited ONLY design-spec (blueprint stayed unchanged from AI) -> causal preservation MUST keep blueprint verbatim & inject insight!
    const causalRes = await planWebpageProcessMilestones({
      runtime: { run: generate } as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "建筑展官网",
      prompt: "按新配色重生成",
      hasBoundLibraryDesignSystem: false,
      upstreamProcessState: {
        targetCardId: "web-1",
        hasBoundLibraryDesignSystem: false,
        dismissedRoles: ["moodboard"],
        hasAnyProcessNodes: true,
        hasAnyUserModification: true,
        insight: {
          nodeId: "ins-1",
          role: "insight",
          title: "洞察",
          markdown: "# 核心洞察\n- 突出真实尺寸对照",
          lockedByUser: false,
          currentHash: "h-ins",
          aiSyncedHash: "h-ins",
        },
        designSpec: {
          nodeId: "ds-1",
          role: "design-spec",
          title: "视觉规范",
          markdown: "# Webpage DESIGN.md\n:root { --accent: #0055FF; }",
          lockedByUser: true,
          currentHash: "h-ds-edited",
          aiSyncedHash: "h-ds-old",
        },
        blueprint: {
          nodeId: "bp-1",
          role: "blueprint",
          title: "蓝图",
          markdown: "# 网页架构蓝图\n## 1. 保留的原版首页区块（hero）",
          lockedByUser: false,
          currentHash: "h-bp",
          aiSyncedHash: "h-bp",
        },
      },
      enableInTests: true,
    });
    expect(generate).not.toHaveBeenCalled();
    expect(causalRes.blueprintPreserved).toBe(true);
    expect(causalRes.designSpecMarkdown).toContain("#0055FF");
    expect(causalRes.promptBlock).toContain("保留的原版首页区块");
    expect(causalRes.promptBlock).toContain("突出真实尺寸对照");
  });

  it("forwards attached referenceImages to the planner model and parses heroImageSlot + reference DESIGN.md", async () => {
    let seenImagesCount = 0;
    const mockRun = vi.fn(async function* (req: { readonly currentTurnImages?: unknown[] }) {
      seenImagesCount = req.currentTurnImages?.length ?? 0;
      yield {
        type: "done" as const,
        text: JSON.stringify({
          canvasMilestones: ["blueprint", "design-spec"],
          positioning: "弥散柔光个人体征洞察工作台",
          sections: [
            {
              title: "左侧无框羽化人像主区",
              role: "hero",
              layout: "borderless-figure",
              copyHook: "体征浮标",
            },
            {
              title: "右侧 2x3 柔光指标卡矩阵",
              role: "metrics",
              layout: "bento-6",
              copyHook: "心率与睡眠",
            },
          ],
          heroImageSlot: {
            prompt:
              "Minimalist studio wellness side profile portrait on pale #FAF9FC background, zero text",
            aspectRatio: "3:4",
            bgHex: "#FAF9FC",
            treatment: "borderless-feathered",
          },
          designSpecMarkdown:
            "# Visual Fidelity DESIGN.md\n- Canvas: #FAF9FC\n- Do NOT invent bottom CRUD table.",
        }),
      };
    });

    const res = await planWebpageProcessMilestones({
      runtime: { run: mockRun } as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "chief",
      spaceId: "s",
      userId: "u",
      title: "Neka 健康洞察",
      prompt: "做一个弥散柔光健康体征工作台",
      track: "b-side-dashboard",
      hasBoundLibraryDesignSystem: false,
      referenceImages: [
        {
          name: "neka-ref.png",
          mimeType: "image/png",
          data: new Uint8Array([137, 80, 78, 71, 13, 10]),
        },
      ],
      enableInTests: true,
    });

    expect(seenImagesCount).toBe(1);
    expect(res.heroImageSlot).toEqual({
      prompt:
        "Minimalist studio wellness side profile portrait on pale #FAF9FC background, zero text",
      aspectRatio: "3:4",
      bgHex: "#FAF9FC",
      treatment: "borderless-feathered",
    });
    expect(res.designSpecMarkdown).toContain("Do NOT invent bottom CRUD table");
  });

  it("skips duplicate inner blueprint planner when main agent already provided a structured design_brief", () => {
    expect(
      shouldSkipWebpageProcessPlanner({
        prompt: "做一个独立咖啡品牌官网首页",
        designBrief:
          "1. 平台与形态：1440px 响应式品牌官网；2. 视觉锚点：暖纸白底 #F8F5F0 + 墨黑字 #181614 + 唯一焦糖强调色；3. 编号区块：顶栏导航 → 满幅手冲主视觉首屏 → 产地风味档案 → 线下烘焙馆预约 → 页脚；4. 交互：风味筛选 Tab 与预约抽屉。",
      }),
    ).toBe(true);
    expect(
      shouldSkipWebpageProcessPlanner({
        prompt: "做一个独立咖啡品牌官网首页",
        designBrief:
          "1. 平台与形态：1440px 响应式品牌官网；2. 视觉锚点：暖纸白底 #F8F5F0 + 墨黑字 #181614 + 唯一焦糖强调色；3. 编号区块：顶栏导航 → 满幅手冲主视觉首屏 → 产地风味档案 → 线下烘焙馆预约 → 页脚；4. 交互：风味筛选 Tab 与预约抽屉。",
        requirePlanForPause: true,
      }),
    ).toBe(false);
  });
});
