// Canvas add-node copy. This directory is outside the hardcoded-Chinese scan.
// The host passes the active locale; omitting it keeps the historical Chinese UI.

export type CanvasNodeKind = 'image' | 'text' | 'sketch' | 'storyboard' | 'video' | 'clip' | 'page' | 'presentation' | 'browser';

export type CanvasNodeCopy = {
  label: string;
  description: string;
  defaultTitle: string;
};

const EN: Record<CanvasNodeKind, CanvasNodeCopy> = {
  image: { label: 'Image', description: 'Create an image component', defaultTitle: 'Image' },
  text: { label: 'Text', description: 'Start a document draft', defaultTitle: 'Text' },
  sketch: { label: 'Whiteboard', description: 'Mindmap, notes, links & sketch board. Double-click to edit', defaultTitle: 'Whiteboard' },
  storyboard: { label: 'Storyboard', description: 'Arrange shots and connect image generation', defaultTitle: 'Storyboard' },
  video: { label: 'Video', description: 'Generate a video from text', defaultTitle: 'Video' },
  clip: { label: 'Timeline', description: 'Arrange images, video, and audio on a timeline', defaultTitle: 'Timeline' },
  page: { label: 'Web page', description: 'Generate an editable HTML page', defaultTitle: 'Web page' },
  presentation: { label: 'Slides', description: 'Generate an HTML presentation', defaultTitle: 'Slides' },
  browser: { label: 'Browser', description: 'Live interactive browser co-controlled by you and AI', defaultTitle: 'Browser' },
};

const ZH: Record<CanvasNodeKind, CanvasNodeCopy> = {
  image: { label: '图片', description: '创建生图组件', defaultTitle: '图片' },
  text: { label: '文本', description: '创建文档草稿', defaultTitle: '文本' },
  sketch: { label: '白板', description: '导图、便签、链接与草图白板，双击沉浸编辑', defaultTitle: '白板' },
  storyboard: { label: '分镜', description: '编排镜头并连接生图', defaultTitle: '镜头脚本' },
  video: { label: '视频', description: '根据文本生成视频', defaultTitle: '视频' },
  clip: { label: '时间轴', description: '编排图片、视频与音频时间轴', defaultTitle: '时间轴' },
  page: { label: '网页', description: '生成可编辑 HTML 页面', defaultTitle: '网页' },
  presentation: { label: '演示文稿', description: '生成 HTML 演示文稿', defaultTitle: '演示文稿' },
  browser: { label: '浏览器', description: '人机双控实时网页浏览器，支持采集与 AI 操作', defaultTitle: '浏览器' },
};

export function resolveCanvasLocale(locale?: string | null): 'en' | 'zh-CN' {
  if (locale == null || locale === '') return 'zh-CN';
  return locale === 'zh-CN' || locale === 'zh-TW' || locale.startsWith('zh') ? 'zh-CN' : 'en';
}

export function canvasNodeCopy(locale?: string | null): Record<CanvasNodeKind, CanvasNodeCopy> {
  return resolveCanvasLocale(locale) === 'zh-CN' ? ZH : EN;
}

export function canvasAddNodeChrome(locale?: string | null) {
  if (resolveCanvasLocale(locale) === 'zh-CN') {
    return {
      addNode: '添加节点',
      addNodeHint: '点击添加节点，拖拽连接已有节点',
      startWorkflow: '启动工作流',
    };
  }
  return {
    addNode: 'Add node',
    addNodeHint: 'Click to add a node, or drag to connect an existing node',
    startWorkflow: 'Start a workflow',
  };
}
