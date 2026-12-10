export interface CanvasTextGenerationBinding {
  requestId: string;
  nodeId: string;
  outputKind?: 'storyboard' | 'text';
}

export interface CanvasArtifactGenerationBinding {
  requestId: string;
  nodeId: string;
  format: 'html' | 'presentation';
  outputPath?: string;
  sourcePath?: string;
  upstreamCardIds?: readonly string[];
}

export interface SkillSummary {
  userFacing?: boolean;
  id: string;
  name: string;
  displayName?: Record<string, string>;
  description: string;
  descriptionI18n?: Record<string, string>;
  triggers: string[];
  tags?: string[];
  style?: string;
  category?: string;
  previewType?: 'html' | 'none';
  hasExamplePreview?: boolean;
  bakedPreview?: {
    poster?: string;
    video?: string;
  };
}
