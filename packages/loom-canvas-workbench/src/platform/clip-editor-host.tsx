import React from 'react';

export interface TimelineOpenRequest {
  nodeId: string;
  title: string;
  timeline: import('../workbench/clip-timeline').CanvasClipTimeline;
  autoAction?: 'export' | 'saveToCanvas';
}

export interface ClipEditorHost {
  nodeId?: string | null;
  onOpen?: (nodeId: string) => void;
  onOpenTimeline?: (request: TimelineOpenRequest) => void | Promise<void>;
  onBack?: () => void;
}
export const ClipEditorHostContext = React.createContext<ClipEditorHost>({});

export const clipEditorTabId = (nodeId: string): string => `clip-editor:${encodeURIComponent(nodeId)}`;
export function clipNodeIdFromTab(tabId: string): string | null {
  if (!tabId.startsWith('clip-editor:')) return null;
  try { return decodeURIComponent(tabId.slice('clip-editor:'.length)) || null; } catch { return null; }
}
