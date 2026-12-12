import { isZhLocale } from "../locale-utils";
import type { LoomPresentationAspectRatioId } from "./deck-codec";
import { getPresentationAspectRatio } from "./deck-codec";

const DEFAULT_SLIDE_PALETTE = {
  bg: "#fafaf8",
  surface: "#f1f2f4",
  border: "#e2e4e9",
  fg: "#141518",
  muted: "#525866",
  accent: "#1d4ed8",
  accentFg: "#ffffff",
  fontFamily: 'Inter, "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
} as const;

/**
 * Self-contained architectural visual frame (zero external stock URLs) that stays a real `<img>`
 * element so users can click-to-replace it with any local asset in the presentation editor.
 */
function buildSplitMediaPlaceholderDataUri(zh: boolean): string {
  const caption = zh ? "点击替换本地视觉素材" : "Click to replace visual";
  const sub = zh ? "推荐 1:1 或 4:3 高清图" : "Recommended 1:1 or 4:3 image";
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="540" height="520" viewBox="0 0 540 520">',
    "<defs>",
    '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0%" stop-color="#eceef2"/>',
    '<stop offset="100%" stop-color="#dfe4ec"/>',
    "</linearGradient>",
    "</defs>",
    '<rect width="540" height="520" fill="url(#g)"/>',
    '<g stroke="#cbd2de" stroke-width="1" fill="none">',
    '<line x1="0" y1="130" x2="540" y2="130"/>',
    '<line x1="0" y1="260" x2="540" y2="260"/>',
    '<line x1="0" y1="390" x2="540" y2="390"/>',
    '<line x1="180" y1="0" x2="180" y2="520"/>',
    '<line x1="360" y1="0" x2="360" y2="520"/>',
    "</g>",
    '<rect x="72" y="88" width="248" height="220" rx="6" fill="#fafaf8" stroke="#d1d6e0" stroke-width="1.5"/>',
    '<rect x="212" y="180" width="256" height="200" rx="6" fill="#141518"/>',
    '<rect x="240" y="212" width="56" height="4" fill="#60a5fa"/>',
    '<rect x="240" y="236" width="176" height="10" rx="2" fill="#fafaf8" opacity="0.9"/>',
    '<rect x="240" y="258" width="132" height="8" rx="2" fill="#a1a7b3" opacity="0.7"/>',
    '<circle cx="132" cy="152" r="24" fill="#1d4ed8" opacity="0.16"/>',
    '<circle cx="132" cy="152" r="10" fill="#1d4ed8"/>',
    `<text x="270" y="438" text-anchor="middle" font-family="Inter, PingFang SC, sans-serif" font-size="16" font-weight="600" fill="#141518">${caption}</text>`,
    `<text x="270" y="464" text-anchor="middle" font-family="Inter, PingFang SC, sans-serif" font-size="14" fill="#525866">${sub}</text>`,
    "</svg>",
  ].join("");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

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
  {
    id: "cover",
    name: "封面标题",
    nameEn: "Title Cover",
    description: "大标题 + 副标题 + 汇报元信息",
    descriptionEn: "Headline + subtitle + metadata",
  },
  {
    id: "section",
    name: "章节过渡",
    nameEn: "Section Break",
    description: "章节号 + 聚焦主题标题",
    descriptionEn: "Part number + focused section title",
  },
  {
    id: "title-bullets",
    name: "标题与要点",
    nameEn: "Title & Bullets",
    description: "顶部主标题 + 清晰结构化要点",
    descriptionEn: "Top title + structured key takeaways",
  },
  {
    id: "split-media",
    name: "左文右图",
    nameEn: "Split Media",
    description: "左侧核心观点 + 右侧视觉配图",
    descriptionEn: "Left copy + right visual media",
  },
  {
    id: "metrics",
    name: "核心数据",
    nameEn: "Key Metrics",
    description: "3 组大字指标卡 + 解读",
    descriptionEn: "3 key metric cards + insights",
  },
  {
    id: "three-cards",
    name: "三栏卡片",
    nameEn: "Three Columns",
    description: "三列并行观点对比卡片",
    descriptionEn: "Three parallel comparison cards",
  },
  {
    id: "blank",
    name: "空白画布",
    nameEn: "Blank Slide",
    description: "纯白净画布自由排版",
    descriptionEn: "Clean canvas for freeform layout",
  },
];

export function buildLayoutSlideBody(
  layoutId: LoomPresentationLayoutId,
  aspectRatio?: LoomPresentationAspectRatioId,
  locale?: string | null,
): string {
  const zh = isZhLocale(locale);
  const theme = DEFAULT_SLIDE_PALETTE;
  const { width, height } = getPresentationAspectRatio(aspectRatio);
  const pad = width < 900 ? "48px 44px" : "56px 64px";
  const baseStyle = `width:${width}px;height:${height}px;box-sizing:border-box;overflow:hidden;padding:${pad};display:flex;flex-direction:column;justify-content:space-between;background-color:${theme.bg};color:${theme.fg};font-family:${theme.fontFamily};`;

  switch (layoutId) {
    case "cover":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div style="display:flex;align-items:center;gap:14px;">
    <span data-slide-accent="1" style="display:inline-block;width:32px;height:3px;background-color:${theme.accent};"></span>
    <span data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:${theme.accent};">KEYNOTE PRESENTATION</span>
  </div>
  <div style="max-width:960px;">
    <h1 data-slide-fg="1" style="margin:0;font-size:60px;font-weight:700;line-height:1.12;letter-spacing:-0.025em;color:${theme.fg};">${zh ? "你的演示文稿核心主标题" : "Your Presentation Headline"}</h1>
    <p data-slide-muted="1" style="margin:24px 0 0;font-size:22px;line-height:1.55;max-width:780px;color:${theme.muted};">${zh ? "用一句话交代本次汇报的核心判断与价值结论" : "Summarize the core thesis and key takeaway in one line"}</p>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid ${theme.border};padding-top:16px;font-size:14px;color:${theme.muted};">
    <span>${zh ? "汇报人 · 产品与设计团队" : "Presenter · Product & Design"}</span>
    <span>${zh ? "2026 年 12 月" : "December 2026"}</span>
  </div>
</div>`;

    case "section":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div style="display:flex;align-items:center;gap:14px;">
    <span data-slide-accent="1" style="display:inline-block;width:32px;height:3px;background-color:${theme.accent};"></span>
    <span data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.14em;color:${theme.accent};">PART 01</span>
  </div>
  <div style="border-left:4px solid ${theme.fg};padding-left:32px;max-width:920px;">
    <h2 data-slide-fg="1" style="margin:0;font-size:60px;font-weight:700;line-height:1.14;letter-spacing:-0.025em;color:${theme.fg};">${zh ? "章节主题标题" : "Section Title"}</h2>
    <p data-slide-muted="1" style="margin:20px 0 0;font-size:22px;line-height:1.58;max-width:740px;color:${theme.muted};">${zh ? "简短交代这一章要重点解决的问题或拆解路径。" : "Briefly introduce the key question or breakdown covered next."}</p>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid ${theme.border};padding-top:16px;font-size:14px;color:${theme.muted};">
    <span>${zh ? "章节过渡" : "Section Break"}</span>
    <span style="font-variant-numeric:tabular-nums;">01</span>
  </div>
</div>`;

    case "title-bullets":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:${theme.accent};">CORE INSIGHTS</div>
    <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:${theme.fg};">${zh ? "关键结论与落地要点" : "Key Conclusions & Actions"}</h2>
  </div>
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;margin:28px 0 20px;">
    <div style="display:flex;align-items:flex-start;gap:32px;padding:24px 0;border-top:1px solid ${theme.border};">
      <div data-slide-accent-text="1" style="flex:0 0 64px;font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;color:${theme.accent};">01</div>
      <div style="flex:1;min-width:0;">
        <h3 data-slide-fg="1" style="margin:0 0 8px;font-size:22px;font-weight:700;line-height:1.3;color:${theme.fg};">${zh ? "第一项核心判断" : "First Key Finding"}</h3>
        <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.62;color:${theme.muted};">${zh ? "用一两句话讲清支撑这条判断的事实依据与行动建议。" : "State the supporting evidence and recommended action concisely."}</p>
      </div>
    </div>
    <div style="display:flex;align-items:flex-start;gap:32px;padding:24px 0;border-top:1px solid ${theme.border};">
      <div data-slide-muted="1" style="flex:0 0 64px;font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;color:${theme.muted};">02</div>
      <div style="flex:1;min-width:0;">
        <h3 data-slide-fg="1" style="margin:0 0 8px;font-size:22px;font-weight:700;line-height:1.3;color:${theme.fg};">${zh ? "第二项推进方向" : "Second Priority"}</h3>
        <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.62;color:${theme.muted};">${zh ? "说明下一步里程碑、预期收益或需要拍板的资源投入。" : "Outline next milestones, expected impact, and key decisions."}</p>
      </div>
    </div>
    <div style="display:flex;align-items:flex-start;gap:32px;padding:24px 0;border-top:1px solid ${theme.border};border-bottom:1px solid ${theme.border};">
      <div data-slide-muted="1" style="flex:0 0 64px;font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;color:${theme.muted};">03</div>
      <div style="flex:1;min-width:0;">
        <h3 data-slide-fg="1" style="margin:0 0 8px;font-size:22px;font-weight:700;line-height:1.3;color:${theme.fg};">${zh ? "第三项风险与对策" : "Risks & Mitigations"}</h3>
        <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.62;color:${theme.muted};">${zh ? "提前点出潜在卡点以及对应的兜底方案。" : "Call out bottlenecks early alongside concrete fallback plans."}</p>
      </div>
    </div>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;font-size:14px;color:${theme.muted};">
    <span>${zh ? "核心要点" : "Key Takeaways"}</span>
    <span>Open DesignBot</span>
  </div>
</div>`;

    case "split-media": {
      const visualWidth = width < 900 ? 280 : 520;
      const visualHeight = width < 900 ? 320 : 500;
      const mediaSrc = buildSplitMediaPlaceholderDataUri(zh);
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div style="flex:1;min-height:0;display:flex;align-items:center;gap:52px;">
    <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:20px;">
      <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:${theme.accent};">FEATURE SPOTLIGHT</div>
      <h2 data-slide-fg="1" style="margin:0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:${theme.fg};">${zh ? "左文右图重点展示" : "Feature Spotlight"}</h2>
      <p data-slide-muted="1" style="margin:0;font-size:22px;line-height:1.58;color:${theme.muted};">${zh ? "左侧用简明文字讲清核心判断，右侧搭配产品截图、界面原型或概念主视觉。" : "Frame the core argument on the left and pair with a crisp product visual on the right."}</p>
      <div data-slide-card="1" style="margin-top:8px;padding:20px 24px;border-left:3px solid ${theme.accent};background-color:${theme.surface};">
        <div data-slide-fg="1" style="font-size:16px;font-weight:700;color:${theme.fg};">${zh ? "一句话总结收益" : "Key Benefit Summary"}</div>
        <div data-slide-muted="1" style="margin-top:6px;font-size:16px;line-height:1.55;color:${theme.muted};">${zh ? "直接点击右侧画面即可替换成你的本地图片素材" : "Select the right visual to swap in your local asset"}</div>
      </div>
    </div>
    <img src="${mediaSrc}" alt="${zh ? "展示配图" : "Showcase visual"}" style="flex:0 0 ${visualWidth}px;width:${visualWidth}px;height:${visualHeight}px;object-fit:cover;border-radius:12px;" />
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid ${theme.border};padding-top:16px;font-size:14px;color:${theme.muted};">
    <span>${zh ? "图文聚焦" : "Split Visual"}</span>
    <span>Open DesignBot</span>
  </div>
</div>`;
    }

    case "metrics":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:${theme.accent};">KEY RESULTS</div>
    <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:${theme.fg};">${zh ? "核心业务指标与对比基线" : "Key Metrics & Baseline"}</h2>
  </div>
  <div style="display:flex;gap:32px;flex:1;align-items:stretch;margin:36px 0 28px;">
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-top:3px solid ${theme.accent};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:14px;font-weight:600;color:${theme.muted};">${zh ? "核心流程转化率" : "Primary Conversion"}</span>
      <div data-slide-accent-text="1" style="font-size:60px;font-weight:700;line-height:1.05;font-variant-numeric:tabular-nums;color:${theme.accent};">42%</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.62;color:${theme.muted};">${zh ? "较上季度基线提升 8.4 个百分点，来自首屏路径精简。" : "Up 8.4 pts QoQ after streamlining onboarding."}</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-top:3px solid ${theme.fg};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:14px;font-weight:600;color:${theme.muted};">${zh ? "交付周期提速" : "Delivery Speedup"}</span>
      <div data-slide-fg="1" style="font-size:60px;font-weight:700;line-height:1.05;font-variant-numeric:tabular-nums;color:${theme.fg};">2.4×</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.62;color:${theme.muted};">${zh ? "从初稿到评审定稿的平均周期由 5 天缩至 2 天。" : "Draft-to-signoff turnaround fell from 5 to 2 days."}</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-top:3px solid ${theme.fg};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:14px;font-weight:600;color:${theme.muted};">${zh ? "团队采纳周期" : "Team Adoption"}</span>
      <div data-slide-fg="1" style="font-size:60px;font-weight:700;line-height:1.05;font-variant-numeric:tabular-nums;color:${theme.fg};">${zh ? "14 天" : "14d"}</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.62;color:${theme.muted};">${zh ? "核心业务组两周内完成全量切换，留存达 86%。" : "Core teams migrated in two weeks with 86% retention."}</p>
    </div>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid ${theme.border};padding-top:16px;font-size:14px;color:${theme.muted};">
    <span>${zh ? "参考口径 · 请替换为实际业务数据与来源" : "Sample figures · Replace with verified data"}</span>
    <span>Open DesignBot</span>
  </div>
</div>`;

    case "three-cards":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;letter-spacing:0.12em;color:${theme.accent};">COMPARISON</div>
    <h2 data-slide-fg="1" style="margin:12px 0 0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:${theme.fg};">${zh ? "三大核心支柱对比" : "Three Core Pillars"}</h2>
  </div>
  <div style="display:flex;gap:32px;flex:1;align-items:stretch;margin:36px 0 28px;">
    <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid ${theme.accent};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <div>
        <div data-slide-accent-text="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:${theme.accent};">${zh ? "01 / 维度一" : "01 / Pillar One"}</div>
        <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:${theme.fg};">${zh ? "体验更直观" : "Clearer Hierarchy"}</h3>
        <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:${theme.muted};">${zh ? "把复杂概念转化成一眼看懂的页面结构与清晰层次。" : "Turn complex ideas into scannable structure with clear hierarchy."}</p>
      </div>
      <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:${theme.muted};">${zh ? "主次分明" : "Visual clarity"}</div>
    </div>
    <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid ${theme.fg};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <div>
        <div data-slide-muted="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:${theme.muted};">${zh ? "02 / 维度二" : "02 / Pillar Two"}</div>
        <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:${theme.fg};">${zh ? "协同更顺手" : "Direct Co-Editing"}</h3>
        <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:${theme.muted};">${zh ? "AI 生成骨架后直接点选精修，省去反复返工成本。" : "Refine AI drafts directly on canvas without endless back-and-forth."}</p>
      </div>
      <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:${theme.muted};">${zh ? "人机共创" : "Fast iteration"}</div>
    </div>
    <div data-slide-card="1" style="flex:1;padding:30px 28px;border-top:3px solid ${theme.fg};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <div>
        <div data-slide-muted="1" style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;color:${theme.muted};">${zh ? "03 / 维度三" : "03 / Pillar Three"}</div>
        <h3 data-slide-fg="1" style="margin:16px 0 12px;font-size:22px;font-weight:700;line-height:1.3;color:${theme.fg};">${zh ? "交付更稳妥" : "Reliable Delivery"}</h3>
        <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.68;color:${theme.muted};">${zh ? "支持高清 PDF 存档和可编辑 PPTX 导出，适配大屏汇报。" : "Export crisp PDF archives or editable PPTX for any meeting."}</p>
      </div>
      <div data-slide-muted="1" style="font-size:14px;font-weight:600;color:${theme.muted};">${zh ? "全场景兼容" : "Export ready"}</div>
    </div>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid ${theme.border};padding-top:16px;font-size:14px;color:${theme.muted};">
    <span>${zh ? "三栏支柱" : "Three Pillars"}</span>
    <span>Open DesignBot</span>
  </div>
</div>`;

    case "blank":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div style="display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:600;letter-spacing:0.1em;color:${theme.muted};">
    <span style="display:inline-flex;align-items:center;gap:12px;"><span data-slide-accent="1" style="display:inline-block;width:24px;height:2px;background-color:${theme.fg};"></span>LOOM STUDIO</span>
    <span>${aspectRatio ?? "16:9"}</span>
  </div>
  <div style="max-width:840px;">
    <h2 data-slide-fg="1" style="margin:0;font-size:44px;font-weight:700;line-height:1.16;letter-spacing:-0.02em;color:${theme.fg};">${zh ? "空白幻灯片" : "Blank Slide"}</h2>
    <p data-slide-muted="1" style="margin:18px 0 0;font-size:22px;line-height:1.58;color:${theme.muted};">${zh ? "从上方插入图形、文字、区块或拖入本地图片开始搭建这一页。" : "Insert shapes, text, or drop local images to start building this slide."}</p>
  </div>
  <div data-slide-footer="1" data-slide-muted="1" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid ${theme.border};padding-top:16px;font-size:14px;color:${theme.muted};">
    <span>${zh ? "自由画布" : "Freeform Canvas"}</span>
    <span>Open DesignBot</span>
  </div>
</div>`;
  }
}
