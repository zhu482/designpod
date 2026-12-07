import { isZhLocale } from "../locale-utils";
import { getPresentationAspectRatio, type LoomPresentationAspectRatioId } from "./deck-codec";

const DEFAULT_SLIDE_PALETTE = {
  bg: "#ffffff",
  surface: "#f8fafc",
  border: "#e2e8f0",
  fg: "#0f172a",
  muted: "#64748b",
  accent: "#111827",
  accentFg: "#ffffff",
  fontFamily: 'Inter, "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
} as const;

export type LoomPresentationLayoutId =
  | "cover"
  | "section"
  | "title-bullets"
  | "split-media"
  | "metrics"
  | "three-cards"
  | "blank";

export interface LoomPresentationLayoutOption {
  id: LoomPresentationLayoutId;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
}

export const PRESENTATION_LAYOUTS: readonly LoomPresentationLayoutOption[] = [
  { id: "cover", name: "封面标题", nameEn: "Title Cover", description: "大标题 + 副标题 + 汇报元信息", descriptionEn: "Headline + subtitle + metadata" },
  { id: "section", name: "章节过渡", nameEn: "Section Break", description: "章节号 + 聚焦主题标题", descriptionEn: "Part number + focused section title" },
  { id: "title-bullets", name: "标题与要点", nameEn: "Title & Bullets", description: "顶部主标题 + 清晰结构化要点", descriptionEn: "Top title + structured key takeaways" },
  { id: "split-media", name: "左文右图", nameEn: "Split Media", description: "左侧核心观点 + 右侧视觉配图", descriptionEn: "Left copy + right visual media" },
  { id: "metrics", name: "核心数据", nameEn: "Key Metrics", description: "3 组大字指标卡 + 解读", descriptionEn: "3 key metric cards + insights" },
  { id: "three-cards", name: "三栏卡片", nameEn: "Three Columns", description: "三列并行观点对比卡片", descriptionEn: "Three parallel comparison cards" },
  { id: "blank", name: "空白画布", nameEn: "Blank Slide", description: "纯白净画布自由排版", descriptionEn: "Clean canvas for freeform layout" },
];

export function buildLayoutSlideBody(
  layoutId: LoomPresentationLayoutId,
  aspectRatio?: LoomPresentationAspectRatioId,
  locale?: string | null,
): string {
  const zh = isZhLocale(locale);
  const theme = DEFAULT_SLIDE_PALETTE;
  const { width, height } = getPresentationAspectRatio(aspectRatio);
  const pad = width < 900 ? "48px 44px" : "64px 72px";
  const baseStyle = `width:${width}px;height:${height}px;box-sizing:border-box;overflow:hidden;padding:${pad};display:flex;flex-direction:column;justify-content:space-between;background-color:${theme.bg};color:${theme.fg};font-family:${theme.fontFamily};`;

  switch (layoutId) {
    case "cover":
      return `<div data-loom-slide-root="1" style="${baseStyle}justify-content:center;gap:28px;">
  <div data-slide-accent="1" style="display:inline-flex;align-self:flex-start;padding:7px 16px;border-radius:999px;font-size:13px;font-weight:600;letter-spacing:0.08em;background-color:${theme.accent};color:${theme.accentFg};">KEYNOTE PRESENTATION</div>
  <h1 data-slide-fg="1" style="margin:0;font-size:64px;font-weight:700;line-height:1.12;letter-spacing:-0.025em;max-width:960px;color:${theme.fg};">${zh ? "在这里输入演示文稿主标题" : "Enter presentation title here"}</h1>
  <p data-slide-muted="1" style="margin:0;font-size:24px;line-height:1.55;max-width:820px;color:${theme.muted};">${zh ? "副标题：用一句话交代本次汇报的核心判断与价值结论" : "Subtitle: summarize the core thesis and key takeaway in one line"}</p>
  <div data-slide-muted="1" style="margin-top:28px;display:flex;align-items:center;gap:24px;font-size:16px;color:${theme.muted};">
    <span>${zh ? "汇报人" : "Presenter"}</span>
    <span>·</span>
    <span>${zh ? "2026 年 11 月" : "November 2026"}</span>
  </div>
</div>`;

    case "section":
      return `<div data-loom-slide-root="1" style="${baseStyle}justify-content:center;gap:20px;">
  <div data-slide-accent-text="1" style="font-size:18px;font-weight:700;letter-spacing:0.14em;color:${theme.accent};">PART 01</div>
  <h2 data-slide-fg="1" style="margin:0;font-size:56px;font-weight:700;line-height:1.15;letter-spacing:-0.02em;max-width:900px;color:${theme.fg};">${zh ? "章节主题标题" : "Section Title"}</h2>
  <p data-slide-muted="1" style="margin:0;font-size:22px;line-height:1.6;max-width:740px;color:${theme.muted};">${zh ? "简短交代这一章要重点解决的问题或拆解路径。" : "Briefly introduce the key question or breakdown covered in this section."}</p>
</div>`;

    case "title-bullets":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">CORE INSIGHTS</div>
    <h2 data-slide-fg="1" style="margin:10px 0 0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">${zh ? "关键结论与落地要点" : "Key Conclusions & Action Items"}</h2>
  </div>
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:20px;margin-top:24px;">
    <div data-slide-card="1" style="padding:24px 28px;border-radius:16px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <h3 data-slide-fg="1" style="margin:0 0 6px;font-size:22px;font-weight:600;color:${theme.fg};">${zh ? "01 · 第一项核心判断" : "01 · First Key Finding"}</h3>
      <p data-slide-muted="1" style="margin:0;font-size:17px;line-height:1.6;color:${theme.muted};">${zh ? "用两三句话讲清支撑这条判断的事实依据与行动建议。" : "Explain the supporting evidence and recommended action in two or three sentences."}</p>
    </div>
    <div data-slide-card="1" style="padding:24px 28px;border-radius:16px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <h3 data-slide-fg="1" style="margin:0 0 6px;font-size:22px;font-weight:600;color:${theme.fg};">${zh ? "02 · 第二项推进方向" : "02 · Second Priority"}</h3>
      <p data-slide-muted="1" style="margin:0;font-size:17px;line-height:1.6;color:${theme.muted};">${zh ? "说明下一步里程碑、预期收益或需要拍板的资源投入。" : "Outline next milestones, expected impact, or required resource decisions."}</p>
    </div>
    <div data-slide-card="1" style="padding:24px 28px;border-radius:16px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <h3 data-slide-fg="1" style="margin:0 0 6px;font-size:22px;font-weight:600;color:${theme.fg};">${zh ? "03 · 第三项风险与对策" : "03 · Risks & Mitigations"}</h3>
      <p data-slide-muted="1" style="margin:0;font-size:17px;line-height:1.6;color:${theme.muted};">${zh ? "提前点出潜在卡点以及对应的兜底方案。" : "Highlight potential bottlenecks early along with concrete fallback plans."}</p>
    </div>
  </div>
</div>`;

    case "split-media":
      return `<div data-loom-slide-root="1" style="${baseStyle}flex-direction:row;align-items:center;gap:56px;">
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:20px;">
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">FEATURE SPOTLIGHT</div>
    <h2 data-slide-fg="1" style="margin:0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">${zh ? "左文右图重点展示" : "Feature Spotlight"}</h2>
    <p data-slide-muted="1" style="margin:0;font-size:20px;line-height:1.65;color:${theme.muted};">${zh ? "左侧用简明扼要的文字讲清核心亮点，右侧配一张高清截图、产品图或概念视觉图（可直接拖拽本地图片替换）。" : "Summarize key highlights on the left and pair with a crisp screenshot, product visual, or concept image on the right."}</p>
    <div data-slide-card="1" style="margin-top:8px;padding:18px 22px;border-radius:14px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <div data-slide-fg="1" style="font-size:17px;font-weight:600;color:${theme.fg};">${zh ? "一句话总结收益" : "Key Benefit Summary"}</div>
      <div data-slide-muted="1" style="margin-top:4px;font-size:15px;color:${theme.muted};">${zh ? "支持直接选中右侧图片替换成你的本地素材" : "Select the image on the right to replace it with your own asset"}</div>
    </div>
  </div>
  <img src="https://images.unsplash.com/photo-1557683316-973673baf926?auto=format&fit=crop&w=960&q=80" alt="${zh ? "展示配图" : "Showcase visual"}" style="flex:0 0 540px;width:540px;height:520px;object-fit:cover;border-radius:20px;" />
</div>`;

    case "metrics":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">KEY RESULTS</div>
    <h2 data-slide-fg="1" style="margin:10px 0 0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">${zh ? "核心业务数据概览" : "Key Business Metrics"}</h2>
  </div>
  <div style="display:flex;gap:28px;flex:1;align-items:stretch;margin-top:36px;">
    <div data-slide-card="1" style="flex:1;padding:34px 30px;border-radius:20px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:15px;font-weight:600;color:${theme.muted};">${zh ? "核心转化率" : "Conversion Rate"}</span>
      <div data-slide-accent-text="1" style="font-size:68px;font-weight:700;line-height:1.05;color:${theme.accent};">98.6%</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.6;color:${theme.muted};">${zh ? "较上季度提升 14.2 个百分点，达到年度最高水位。" : "Up 14.2 percentage points QoQ, reaching an annual high."}</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:34px 30px;border-radius:20px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:15px;font-weight:600;color:${theme.muted};">${zh ? "效率提升" : "Efficiency Gain"}</span>
      <div data-slide-fg="1" style="font-size:68px;font-weight:700;line-height:1.05;color:${theme.fg};">3.4x</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.6;color:${theme.muted};">${zh ? "从方案起草到终稿交付的平均周期压缩至原来的三分之一。" : "Average turnaround from first draft to final delivery cut to one third."}</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:34px 30px;border-radius:20px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:15px;font-weight:600;color:${theme.muted};">${zh ? "年度活跃规模" : "Annual Active Users"}</span>
      <div data-slide-fg="1" style="font-size:68px;font-weight:700;line-height:1.05;color:${theme.fg};">${zh ? "120万+" : "1.2M+"}</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.6;color:${theme.muted};">${zh ? "连续四个季度保持双位数健康增长。" : "Sustained double-digit growth across four consecutive quarters."}</p>
    </div>
  </div>
</div>`;

    case "three-cards":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">COMPARISON</div>
    <h2 data-slide-fg="1" style="margin:10px 0 0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">${zh ? "三大核心支柱对比" : "Three Core Pillars"}</h2>
  </div>
  <div style="display:flex;gap:24px;flex:1;margin-top:32px;">
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-radius:18px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;gap:14px;">
      <div data-slide-accent-text="1" style="font-size:15px;font-weight:700;color:${theme.accent};">${zh ? "01 / 维度一" : "01 / Pillar One"}</div>
      <h3 data-slide-fg="1" style="margin:0;font-size:24px;font-weight:700;color:${theme.fg};">${zh ? "体验更直观" : "Clearer Experience"}</h3>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.7;color:${theme.muted};">${zh ? "把复杂概念转化成一眼看懂的页面结构与清晰层次。" : "Turn complex ideas into scannable page structure and clear visual hierarchy."}</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-radius:18px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;gap:14px;">
      <div data-slide-accent-text="1" style="font-size:15px;font-weight:700;color:${theme.accent};">${zh ? "02 / 维度二" : "02 / Pillar Two"}</div>
      <h3 data-slide-fg="1" style="margin:0;font-size:24px;font-weight:700;color:${theme.fg};">${zh ? "协同更顺手" : "Seamless Collaboration"}</h3>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.7;color:${theme.muted};">${zh ? "AI 生成骨架后直接点选精修，省去反复返工的沟通成本。" : "Refine AI-generated drafts directly by clicking elements instead of endless back-and-forth."}</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-radius:18px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;gap:14px;">
      <div data-slide-accent-text="1" style="font-size:15px;font-weight:700;color:${theme.accent};">${zh ? "03 / 维度三" : "03 / Pillar Three"}</div>
      <h3 data-slide-fg="1" style="margin:0;font-size:24px;font-weight:700;color:${theme.fg};">${zh ? "交付更稳妥" : "Reliable Delivery"}</h3>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.7;color:${theme.muted};">${zh ? "支持高清 PDF 存档和可编辑 PPTX 导出，适应不同汇报场景。" : "Export high-resolution PDF archives or editable PPTX decks for any presentation setting."}</p>
    </div>
  </div>
</div>`;

    case "blank":
      return `<div data-loom-slide-root="1" style="${baseStyle}justify-content:center;align-items:center;text-align:center;">
  <h2 data-slide-fg="1" style="margin:0;font-size:40px;font-weight:700;color:${theme.fg};">${zh ? "空白幻灯片" : "Blank Slide"}</h2>
  <p data-slide-muted="1" style="margin:14px 0 0;font-size:18px;color:${theme.muted};">${zh ? "从上方插入图形、文字、区块或直接拖入本地图片开始搭建这一页" : "Insert shapes, text, blocks from above or drop local images to start building this slide"}</p>
</div>`;
  }
}
