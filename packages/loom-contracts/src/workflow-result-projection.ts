import type { WorkflowResultArtifact, WorkflowResultSurface } from './api/workflows.js';

export function workflowResultSupportsSurface(
  artifact: Pick<WorkflowResultArtifact, 'surfaces'>,
  surface: WorkflowResultSurface,
): boolean {
  return artifact.surfaces === undefined || artifact.surfaces.includes(surface);
}
