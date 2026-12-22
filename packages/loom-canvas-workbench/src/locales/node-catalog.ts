// Canvas add-node copy. This directory is outside the hardcoded-Chinese scan.
// The host passes the active locale; omitting it keeps the historical Chinese UI.

export type CanvasNodeKind =
  | "image"
  | "text"
  | "sketch"
  | "storyboard"
  | "video"
  | "clip"
  | "page"
  | "presentation"
  | "browser"
  | "design-system"
  | "brief"
  | "table"
  | "chart"
  | "audio";

export type CanvasNodeCopy = {
  label: string;
  description: string;
  defaultTitle: string;
};

const EN: Record<CanvasNodeKind, CanvasNodeCopy> = {
  image: { label: "Image", description: "Create an image component", defaultTitle: "Image" },
  text: { label: "Text", description: "Start a document draft", defaultTitle: "Text" },
  sketch: {
    label: "Whiteboard",
    description: "Mindmap, notes, links & sketch board. Double-click to edit",
    defaultTitle: "Whiteboard",
  },
  storyboard: {
    label: "Storyboard",
    description: "Arrange shots and connect image generation",
    defaultTitle: "Storyboard",
  },
  video: { label: "Video", description: "Generate a video from text", defaultTitle: "Video" },
  clip: {
    label: "Timeline",
    description: "Arrange storyline, images, video, webpages, and audio on a timeline",
    defaultTitle: "Timeline",
  },
  page: {
    label: "Web page",
    description: "Generate an editable HTML page",
    defaultTitle: "Web page",
  },
  presentation: {
    label: "Slides",
    description: "Generate an HTML presentation",
    defaultTitle: "Slides",
  },
  browser: {
    label: "Browser",
    description: "Live interactive browser co-controlled by you and AI",
    defaultTitle: "Browser",
  },
  "design-system": {
    label: "Design System",
    description: "Interactive design tokens & DESIGN.md specification card",
    defaultTitle: "Design System",
  },
  table: {
    label: "Table",
    description: "Sortable & filterable data table card",
    defaultTitle: "Table",
  },
  brief: {
    label: "Visual Brief",
    description: "Structured visual brief card with preset diagrams and inline edits",
    defaultTitle: "Visual Brief",
  },
  chart: { label: "Chart", description: "Vector data visualization card", defaultTitle: "Chart" },
  audio: {
    label: "Audio",
    description: "Generate music, sound effects, or voiceovers and wire to timeline",
    defaultTitle: "Audio",
  },
};

const ZH: Record<CanvasNodeKind, CanvasNodeCopy> = {
  image: { label: "图片", description: "创建生图组件", defaultTitle: "图片" },
  text: { label: "文本", description: "创建文档草稿", defaultTitle: "文本" },
  sketch: {
    label: "白板",
    description: "导图、便签、链接与草图白板，双击沉浸编辑",
    defaultTitle: "白板",
  },
  storyboard: { label: "分镜", description: "编排镜头并连接生图", defaultTitle: "镜头脚本" },
  video: { label: "视频", description: "根据文本生成视频", defaultTitle: "视频" },
  clip: {
    label: "时间轴",
    description: "编排故事线、图片、视频、网页与音频时间轴",
    defaultTitle: "时间轴",
  },
  page: { label: "网页", description: "生成可编辑 HTML 页面", defaultTitle: "网页" },
  presentation: { label: "演示文稿", description: "生成 HTML 演示文稿", defaultTitle: "演示文稿" },
  browser: {
    label: "浏览器",
    description: "人机双控实时网页浏览器，支持采集与 AI 操作",
    defaultTitle: "浏览器",
  },
  "design-system": {
    label: "设计规范",
    description: "可交互设计系统与 DESIGN.md 规范卡片，连线给网页或演示文稿自动套用",
    defaultTitle: "设计规范",
  },
  table: {
    label: "数据表",
    description: "可排序筛选、支持复制与 CSV 导出的数据表格卡",
    defaultTitle: "数据表",
  },
  brief: {
    label: "视觉简报",
    description: "结构化积木简报卡，内置情绪曲线、流程图、架构分层与一键确认",
    defaultTitle: "视觉简报",
  },
  chart: {
    label: "图表",
    description: "矢量数据图表卡片，支持导出 SVG / PNG",
    defaultTitle: "图表",
  },
  audio: {
    label: "音频",
    description: "生成配乐、音效或人声配音，支持试听与连入时间轴",
    defaultTitle: "音频",
  },
};

export function resolveCanvasLocale(locale?: string | null): "en" | "zh-CN" {
  if (locale == null || locale === "") return "zh-CN";
  return locale === "zh-CN" || locale === "zh-TW" || locale.startsWith("zh") ? "zh-CN" : "en";
}

export function canvasNodeCopy(locale?: string | null): Record<CanvasNodeKind, CanvasNodeCopy> {
  return resolveCanvasLocale(locale) === "zh-CN" ? ZH : EN;
}

export function canvasAddNodeChrome(locale?: string | null) {
  if (resolveCanvasLocale(locale) === "zh-CN") {
    return {
      addNode: "添加节点",
      addNodeHint: "点击添加节点，拖拽连接已有节点",
      startWorkflow: "启动工作流",
    };
  }
  return {
    addNode: "Add node",
    addNodeHint: "Click to add a node, or drag to connect an existing node",
    startWorkflow: "Start a workflow",
  };
}
