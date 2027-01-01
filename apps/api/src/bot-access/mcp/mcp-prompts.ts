import type { LoomLocale } from "@designpod/studio-engine";
import { pickLoomText } from "@designpod/studio-engine";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";

export function registerDesignPodPrompts(server: McpServer, locale: LoomLocale): void {
  server.registerPrompt(
    "designpod-build-with-spec",
    {
      description: pickLoomText(
        locale,
        "结合 V7.7 DESIGN.md、工艺手册、动效库与真实生图，打造高质感页面或组件。",
        "Build a high-craft webpage or UI using a V7.7 DESIGN.md spec, craft handbooks, Motion Library block, and real generated imagery.",
      ),
      argsSchema: {
        topic: z.string().describe("Page or component goal"),
        design_system_id: z.string().optional().describe("Optional DESIGN.md ID"),
      },
    },
    async ({ topic, design_system_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: pickLoomText(
              locale,
              `请围绕「${topic}」打造高质感页面：1) 先读 designpod://craft/dp-web-design/web-engineering-floor.md 与 designpod://habits 对齐工艺与审美红线；2) ${
                design_system_id
                  ? `读取 designpod://design-systems/${design_system_id} 与 designpod://design-systems/${design_system_id}/tokens.css`
                  : `调用 designpod_design_system(action="list") 选定一套 V7.7 DESIGN.md 规范并读取其 tokens.css`
              }；3) 用 designpod_inspiration(action="search_motion", medium="web") 挑 1 个标志性动效块并用 get_motion 拿完整代码；4) 用 designpod_media(action="generate_image") 生成核心视觉配图替代占位图；5) 完成后同步写入 DesignPod 画布（designpod_canvas_write）。`,
              `Build a high-craft UI for "${topic}": 1) Read designpod://craft/dp-web-design/web-engineering-floor.md and designpod://habits to lock craft and taste guardrails; 2) ${
                design_system_id
                  ? `Read designpod://design-systems/${design_system_id} and designpod://design-systems/${design_system_id}/tokens.css`
                  : `Pick a fitting V7.7 DESIGN.md via designpod_design_system(action="list") and read its tokens.css`
              }; 3) Pick 1 signature motion block via designpod_inspiration(action="search_motion", medium="web") + get_motion; 4) Generate real hero visuals via designpod_media(action="generate_image"); 5) Place the finished artifact onto the live canvas with designpod_canvas_write.`,
            ),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "designpod-extract-brand-spec",
    {
      description: pickLoomText(
        locale,
        "从参考网站 URL 提取完整 V7.7 DESIGN.md 设计规范并保存到当前空间。",
        "Extract a complete V7.7 DESIGN.md design system from a reference website URL and save it to your Space.",
      ),
      argsSchema: {
        url: z.string().describe("Reference http(s) website URL"),
        name: z.string().optional().describe("Optional display name for the saved spec"),
      },
    },
    async ({ url, name }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: pickLoomText(
              locale,
              `请调用 designpod_design_system(action="extract_from_url", url="${url}"${
                name ? `, name="${name}"` : ""
              }) 提取完整 V7.7 DESIGN.md 设计规范，并读取生成的 tokens.css 总结色彩、字体、圆角与版式 Token。`,
              `Call designpod_design_system(action="extract_from_url", url="${url}"${
                name ? `, name="${name}"` : ""
              }) to extract a complete V7.7 DESIGN.md spec, then inspect its generated tokens.css and summarize the key color, typography, radius, and layout tokens.`,
            ),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "designpod-generate-visuals",
    {
      description: pickLoomText(
        locale,
        "先检查可用生图模型、创作习惯与品牌资产，再生成真实视觉素材或透明底抠图。",
        "Inspect ready image models, taste habits, and brand assets, then generate real visuals or transparent PNG cutouts.",
      ),
      argsSchema: {
        brief: z.string().describe("Visual subject, mood, and usage context"),
        aspect: z.string().optional().describe("Optional aspect ratio such as 16:9 or 1:1"),
      },
    },
    async ({ brief, aspect }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: pickLoomText(
              locale,
              `请先读取 designpod://habits，并调用 designpod_media(action="list_models", surface="image") 与 designpod_library(action="search") 检查可用模型和参考素材，再用 designpod_media(action="generate_image", prompt=..., aspect="${
                aspect || "16:9"
              }") 为「${brief}」生成视觉成品并附上预览与文件路径。`,
              `Read designpod://habits, check ready models via designpod_media(action="list_models", surface="image") and brand references via designpod_library(action="search"), then call designpod_media(action="generate_image", aspect="${
                aspect || "16:9"
              }") for "${brief}" and report the preview and output path.`,
            ),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "designpod-delegate-deliverable",
    {
      description: pickLoomText(
        locale,
        "将整站网页、16:9 PPT 或复杂多模态创作委派给 DesignPod 专职设计助手。",
        "Delegate a full interactive webpage, 16:9 slide deck, or campaign deliverable to a DesignPod design assistant.",
      ),
      argsSchema: {
        goal: z.string().describe("Deliverable brief for the DesignPod assistant"),
      },
    },
    async ({ goal }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: pickLoomText(
              locale,
              `请先调用 designpod_workspace(action="list_bots") 选择最合适的设计助手，再用 designpod_delegate_task 将「${goal}」委派给该助手，并用 designpod_get_task 跟进直至交付或需要人工补充信息。`,
              `Call designpod_workspace(action="list_bots") to choose the right design assistant, delegate "${goal}" via designpod_delegate_task, and follow up with designpod_get_task until delivery or user input is needed.`,
            ),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "designpod-workspace-brief",
    {
      description: pickLoomText(
        locale,
        "快速同步 DesignPod 当前空间的画布、项目决策账本、习惯、规范与模型就绪状态。",
        "Pull a concise briefing of DesignPod's active canvas, project meta/decisions, habits, design systems, and model readiness.",
      ),
    },
    async () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: pickLoomText(
              locale,
              `请读取 designpod://spaces、designpod://project/meta、designpod://habits、designpod://diagnostics 与 designpod_canvas_read(action="overview")，输出当前 DesignPod 工作区的简明就绪报告。`,
              `Read designpod://spaces, designpod://project/meta, designpod://habits, designpod://diagnostics, and designpod_canvas_read(action="overview") to produce a concise workspace readiness briefing.`,
            ),
          },
        },
      ],
    }),
  );
}
