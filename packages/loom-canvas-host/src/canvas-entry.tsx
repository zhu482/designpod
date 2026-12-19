export { PROJECT_FILE_ADD_TO_CANVAS_EVENT } from "@designpod/canvas-contracts";
export { buildLoomFileUrl } from "./ipc-transport";
export { LoomCanvasHost } from "./LoomCanvasHost";
export type { LoomFigmaMcpServerLike } from "./panels/FigmaImportModal";
export { LoomFigmaImportModalView } from "./panels/FigmaImportModal";
export type { LoomTableDetailWorkspaceProps } from "./panels/TableDetailWorkspace";
export { LoomTableDetailWorkspace } from "./panels/TableDetailWorkspace";
export * from "./types";
export { isTimelineManifestPath } from "./video/runtime";

export function isReasoningFilePath(filePath: string): boolean {
  return /\.(?:reasoning|sketch)\.json$/i.test(filePath.trim());
}
