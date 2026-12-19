export interface CanvasTextGenerationBinding {
  requestId: string;
  nodeId: string;
  outputKind?: "storyboard" | "text";
  instruction?: string;
  currentText?: string;
  length?: "auto" | "short" | "medium" | "long";
  outputPath?: string;
}

export interface CanvasArtifactGenerationBinding {
  requestId: string;
  nodeId: string;
  format: "html" | "presentation";
  outputPath?: string;
  sourcePath?: string;
  targetSelector?: string;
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
  previewType?: "html" | "none";
  hasExamplePreview?: boolean;
  bakedPreview?: {
    poster?: string;
    video?: string;
  };
}
