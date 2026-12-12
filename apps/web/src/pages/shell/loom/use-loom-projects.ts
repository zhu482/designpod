import type { LoomProjectCoverPreview, LoomProjectSummary } from "@designpod/canvas-contracts/ipc";
import { t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useMemo, useState } from "react";
import { loomProjectsApi, resolveInspirationImageUrl } from "../../../lib/loom/loom-api-client";

export interface UseLoomProjectsResult {
  agentId: string;
  projects: readonly LoomProjectSummary[];
  activeProjectId: string;
  activeProject: LoomProjectSummary | null;
  loading: boolean;
  error: string | null;
  refreshProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  createProject: (title?: string) => Promise<LoomProjectSummary | null>;
  renameProject: (projectId: string, title: string) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
}

function encodeAgentFileUrl(agentId: string, relPath: string): string {
  const encodedPath = relPath
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

function resolveProjectCoverUrl(
  agentId: string,
  preview: LoomProjectCoverPreview | undefined,
): string | undefined {
  if (!preview) return undefined;
  if (preview.imagePath) {
    return encodeAgentFileUrl(agentId, preview.imagePath);
  }
  if (preview.imageUrl) {
    if (preview.imageUrl.startsWith("loom-file://agent/")) {
      const rawRest = preview.imageUrl.slice("loom-file://agent/".length);
      const slash = rawRest.indexOf("/");
      if (slash > 0) {
        const aid = decodeURIComponent(rawRest.slice(0, slash));
        const rel = rawRest
          .slice(slash + 1)
          .split("/")
          .map((seg) => decodeURIComponent(seg))
          .join("/");
        return encodeAgentFileUrl(aid, rel);
      }
    }
    if (preview.imageUrl.startsWith("loom-file://")) {
      return resolveInspirationImageUrl(preview.imageUrl);
    }
    return preview.imageUrl;
  }
  return undefined;
}

function normalizeProject(project: LoomProjectSummary, agentId: string): LoomProjectSummary {
  const title =
    project.id === "default" && project.title === "当前主画布"
      ? translate`Default Project`
      : project.title;
  if (!project.coverPreview) {
    return title === project.title ? project : { ...project, title };
  }
  const resolvedUrl = resolveProjectCoverUrl(agentId, project.coverPreview);
  return {
    ...project,
    title,
    coverPreview: resolvedUrl ? { ...project.coverPreview, imageUrl: resolvedUrl } : project.coverPreview,
  };
}

export function useLoomProjects(agentId: string): UseLoomProjectsResult {
  const { t } = useLingui();
  const [projects, setProjects] = useState<readonly LoomProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("default");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await loomProjectsApi.listProjects(agentId);
      setProjects(res.projects.map((p) => normalizeProject(p, agentId)));
      setActiveProjectId(res.activeProjectId || res.projects[0]?.id || "default");
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to load canvas projects`);
    } finally {
      setLoading(false);
    }
  }, [agentId, t]);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  const selectProject = useCallback(
    async (projectId: string) => {
      setActiveProjectId(projectId);
      try {
        const res = await loomProjectsApi.selectProject(agentId, projectId);
        setProjects(res.projects.map((p) => normalizeProject(p, agentId)));
        setActiveProjectId(res.activeProjectId || projectId);
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to switch project`);
      }
    },
    [agentId, t],
  );

  const createProject = useCallback(
    async (title?: string): Promise<LoomProjectSummary | null> => {
      try {
        const created = normalizeProject(await loomProjectsApi.createProject(agentId, title), agentId);
        await refreshProjects();
        setActiveProjectId(created.id);
        return created;
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to create project`);
        return null;
      }
    },
    [agentId, refreshProjects, t],
  );

  const renameProject = useCallback(
    async (projectId: string, title: string) => {
      const next = title.trim();
      if (!next) return;
      try {
        await loomProjectsApi.renameProject(agentId, projectId, next);
        await refreshProjects();
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to rename project`);
      }
    },
    [agentId, refreshProjects, t],
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      try {
        const res = await loomProjectsApi.deleteProject(agentId, projectId);
        setProjects(res.projects.map((p) => normalizeProject(p, agentId)));
        setActiveProjectId(res.activeProjectId || res.projects[0]?.id || "default");
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to delete project`);
      }
    },
    [agentId, t],
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [activeProjectId, projects],
  );

  return useMemo(
    () => ({
      agentId,
      projects,
      activeProjectId,
      activeProject,
      loading,
      error,
      refreshProjects,
      selectProject,
      createProject,
      renameProject,
      deleteProject,
    }),
    [
      activeProject,
      activeProjectId,
      agentId,
      createProject,
      deleteProject,
      error,
      loading,
      projects,
      refreshProjects,
      renameProject,
      selectProject,
    ],
  );
}
