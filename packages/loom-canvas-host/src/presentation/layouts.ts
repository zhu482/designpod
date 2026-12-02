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
}

export const PRESENTATION_LAYOUTS: readonly LoomPresentationLayoutOption[] = [
  { id: "cover", name: "封面标题", nameEn: "Title Cover", description: "大标题 + 副标题 + 汇报元信息" },
  { id: "section", name: "章节过渡", nameEn: "Section Break", description: "章节号 + 聚焦主题标题" },
  { id: "title-bullets", name: "标题与要点", nameEn: "Title & Bullets", description: "顶部主标题 + 清晰结构化要点" },
  { id: "split-media", name: "左文右图", nameEn: "Split Media", description: "左侧核心观点 + 右侧视觉配图" },
  { id: "metrics", name: "核心数据", nameEn: "Key Metrics", description: "3 组大字指标卡 + 解读" },
  { id: "three-cards", name: "三栏卡片", nameEn: "Three Columns", description: "三列并行观点对比卡片" },
  { id: "blank", name: "空白画布", nameEn: "Blank Slide", description: "纯白净画布自由排版" },
];

export function buildLayoutSlideBody(
  layoutId: LoomPresentationLayoutId,
  aspectRatio?: LoomPresentationAspectRatioId,
): string {
  const theme = DEFAULT_SLIDE_PALETTE;
  const { width, height } = getPresentationAspectRatio(aspectRatio);
  const pad = width < 900 ? "48px 44px" : "64px 72px";
  const baseStyle = `width:${width}px;height:${height}px;box-sizing:border-box;overflow:hidden;padding:${pad};display:flex;flex-direction:column;justify-content:space-between;background-color:${theme.bg};color:${theme.fg};font-family:${theme.fontFamily};`;

  switch (layoutId) {
    case "cover":
      return `<div data-loom-slide-root="1" style="${baseStyle}justify-content:center;gap:28px;">
  <div data-slide-accent="1" style="display:inline-flex;align-self:flex-start;padding:7px 16px;border-radius:999px;font-size:13px;font-weight:600;letter-spacing:0.08em;background-color:${theme.accent};color:${theme.accentFg};">KEYNOTE PRESENTATION</div>
  <h1 data-slide-fg="1" style="margin:0;font-size:64px;font-weight:700;line-height:1.12;letter-spacing:-0.025em;max-width:960px;color:${theme.fg};">在这里输入演示文稿主标题</h1>
  <p data-slide-muted="1" style="margin:0;font-size:24px;line-height:1.55;max-width:820px;color:${theme.muted};">副标题：用一句话交代本次汇报的核心判断与价值结论</p>
  <div data-slide-muted="1" style="margin-top:28px;display:flex;align-items:center;gap:24px;font-size:16px;color:${theme.muted};">
    <span>汇报人</span>
    <span>·</span>
    <span>2026 年 11 月</span>
  </div>
</div>`;

    case "section":
      return `<div data-loom-slide-root="1" style="${baseStyle}justify-content:center;gap:20px;">
  <div data-slide-accent-text="1" style="font-size:18px;font-weight:700;letter-spacing:0.14em;color:${theme.accent};">PART 01</div>
  <h2 data-slide-fg="1" style="margin:0;font-size:56px;font-weight:700;line-height:1.15;letter-spacing:-0.02em;max-width:900px;color:${theme.fg};">章节主题标题</h2>
  <p data-slide-muted="1" style="margin:0;font-size:22px;line-height:1.6;max-width:740px;color:${theme.muted};">简短交代这一章要重点解决的问题或拆解路径。</p>
</div>`;

    case "title-bullets":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">CORE INSIGHTS</div>
    <h2 data-slide-fg="1" style="margin:10px 0 0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">关键结论与落地要点</h2>
  </div>
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:20px;margin-top:24px;">
    <div data-slide-card="1" style="padding:24px 28px;border-radius:16px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <h3 data-slide-fg="1" style="margin:0 0 6px;font-size:22px;font-weight:600;color:${theme.fg};">01 · 第一项核心判断</h3>
      <p data-slide-muted="1" style="margin:0;font-size:17px;line-height:1.6;color:${theme.muted};">用两三句话讲清支撑这条判断的事实依据与行动建议。</p>
    </div>
    <div data-slide-card="1" style="padding:24px 28px;border-radius:16px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <h3 data-slide-fg="1" style="margin:0 0 6px;font-size:22px;font-weight:600;color:${theme.fg};">02 · 第二项推进方向</h3>
      <p data-slide-muted="1" style="margin:0;font-size:17px;line-height:1.6;color:${theme.muted};">说明下一步里程碑、预期收益或需要拍板的资源投入。</p>
    </div>
    <div data-slide-card="1" style="padding:24px 28px;border-radius:16px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <h3 data-slide-fg="1" style="margin:0 0 6px;font-size:22px;font-weight:600;color:${theme.fg};">03 · 第三项风险与对策</h3>
      <p data-slide-muted="1" style="margin:0;font-size:17px;line-height:1.6;color:${theme.muted};">提前点出潜在卡点以及对应的兜底方案。</p>
    </div>
  </div>
</div>`;

    case "split-media":
      return `<div data-loom-slide-root="1" style="${baseStyle}flex-direction:row;align-items:center;gap:56px;">
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:20px;">
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">FEATURE SPOTLIGHT</div>
    <h2 data-slide-fg="1" style="margin:0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">左文右图重点展示</h2>
    <p data-slide-muted="1" style="margin:0;font-size:20px;line-height:1.65;color:${theme.muted};">左侧用简明扼要的文字讲清核心亮点，右侧配一张高清截图、产品图或概念视觉图（可直接拖拽本地图片替换）。</p>
    <div data-slide-card="1" style="margin-top:8px;padding:18px 22px;border-radius:14px;border:1px solid ${theme.border};background-color:${theme.surface};">
      <div data-slide-fg="1" style="font-size:17px;font-weight:600;color:${theme.fg};">一句话总结收益</div>
      <div data-slide-muted="1" style="margin-top:4px;font-size:15px;color:${theme.muted};">支持直接选中右侧图片替换成你的本地素材</div>
    </div>
  </div>
  <img src="https://images.unsplash.com/photo-1557683316-973673baf926?auto=format&fit=crop&w=960&q=80" alt="展示配图" style="flex:0 0 540px;width:540px;height:520px;object-fit:cover;border-radius:20px;" />
</div>`;

    case "metrics":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">KEY RESULTS</div>
    <h2 data-slide-fg="1" style="margin:10px 0 0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">核心业务数据概览</h2>
  </div>
  <div style="display:flex;gap:28px;flex:1;align-items:stretch;margin-top:36px;">
    <div data-slide-card="1" style="flex:1;padding:34px 30px;border-radius:20px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:15px;font-weight:600;color:${theme.muted};">核心转化率</span>
      <div data-slide-accent-text="1" style="font-size:68px;font-weight:700;line-height:1.05;color:${theme.accent};">98.6%</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.6;color:${theme.muted};">较上季度提升 14.2 个百分点，达到年度最高水位。</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:34px 30px;border-radius:20px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:15px;font-weight:600;color:${theme.muted};">效率提升</span>
      <div data-slide-fg="1" style="font-size:68px;font-weight:700;line-height:1.05;color:${theme.fg};">3.4x</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.6;color:${theme.muted};">从方案起草到终稿交付的平均周期压缩至原来的三分之一。</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:34px 30px;border-radius:20px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;justify-content:space-between;">
      <span data-slide-muted="1" style="font-size:15px;font-weight:600;color:${theme.muted};">年度活跃规模</span>
      <div data-slide-fg="1" style="font-size:68px;font-weight:700;line-height:1.05;color:${theme.fg};">120万+</div>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.6;color:${theme.muted};">连续四个季度保持双位数健康增长。</p>
    </div>
  </div>
</div>`;

    case "three-cards":
      return `<div data-loom-slide-root="1" style="${baseStyle}">
  <div>
    <div data-slide-accent-text="1" style="font-size:13px;font-weight:700;letter-spacing:0.1em;color:${theme.accent};">COMPARISON</div>
    <h2 data-slide-fg="1" style="margin:10px 0 0;font-size:44px;font-weight:700;line-height:1.18;color:${theme.fg};">三大核心支柱对比</h2>
  </div>
  <div style="display:flex;gap:24px;flex:1;margin-top:32px;">
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-radius:18px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;gap:14px;">
      <div data-slide-accent-text="1" style="font-size:15px;font-weight:700;color:${theme.accent};">01 / 维度一</div>
      <h3 data-slide-fg="1" style="margin:0;font-size:24px;font-weight:700;color:${theme.fg};">体验更直观</h3>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.7;color:${theme.muted};">把复杂概念转化成一眼看懂的页面结构与清晰层次。</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-radius:18px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;gap:14px;">
      <div data-slide-accent-text="1" style="font-size:15px;font-weight:700;color:${theme.accent};">02 / 维度二</div>
      <h3 data-slide-fg="1" style="margin:0;font-size:24px;font-weight:700;color:${theme.fg};">协同更顺手</h3>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.7;color:${theme.muted};">AI 生成骨架后直接点选精修，省去反复返工的沟通成本。</p>
    </div>
    <div data-slide-card="1" style="flex:1;padding:32px 28px;border-radius:18px;border:1px solid ${theme.border};background-color:${theme.surface};display:flex;flex-direction:column;gap:14px;">
      <div data-slide-accent-text="1" style="font-size:15px;font-weight:700;color:${theme.accent};">03 / 维度三</div>
      <h3 data-slide-fg="1" style="margin:0;font-size:24px;font-weight:700;color:${theme.fg};">交付更稳妥</h3>
      <p data-slide-muted="1" style="margin:0;font-size:16px;line-height:1.7;color:${theme.muted};">支持高清 PDF 存档和可编辑 PPTX 导出，适应不同汇报场景。</p>
    </div>
  </div>
</div>`;

    case "blank":
      return `<div data-loom-slide-root="1" style="${baseStyle}justify-content:center;align-items:center;text-align:center;">
  <h2 data-slide-fg="1" style="margin:0;font-size:40px;font-weight:700;color:${theme.fg};">空白幻灯片</h2>
  <p data-slide-muted="1" style="margin:14px 0 0;font-size:18px;color:${theme.muted};">从上方插入图形、文字、区块或直接拖入本地图片开始搭建这一页</p>
</div>`;
  }
}
