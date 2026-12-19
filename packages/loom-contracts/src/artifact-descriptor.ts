import type { JsonValue } from "./common.js";

export type ResultRenderer =
  | "structured"
  | "document"
  | "html"
  | "image"
  | "video"
  | "audio"
  | "file"
  | "code";

export type ResultCapability =
  | "select"
  | "edit"
  | "comment"
  | "regenerate"
  | "evaluate"
  | "download"
  | "export"
  | "publish"
  | "continue";

export type ArtifactDescriptorStatus = "generating" | "ready" | "failed";

export type ArtifactResource =
  | {
      kind: "project-file";
      path: string;
      mimeType?: string;
    }
  | {
      kind: "live-artifact";
      artifactId: string;
    };

/**
 * A durable final output shown on the canvas.
 */
export interface ArtifactDescriptor {
  id: string;
  projectId: string;
  title: string;
  summary?: string;
  renderer: ResultRenderer;
  resource: ArtifactResource;
  thumbnail?: {
    path?: string;
    url?: string;
  };
  /** Renderer-specific, JSON-safe summary data used only on the canvas card. */
  preview?: JsonValue;
  capabilities: Array<Extract<ResultCapability, "edit" | "download" | "export" | "publish">>;
  status: ArtifactDescriptorStatus;
  updatedAt: string;
  source?: {
    workflowRunId?: string;
    stepRunId?: string;
    parentArtifactId?: string;
  };
}
