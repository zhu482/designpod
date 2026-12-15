import type { LoomProjectCoverPreview, LoomProjectSummary } from "@designpod/canvas-contracts/ipc";
import { t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loomProjectsApi, resolveInspirationImageUrl } from "../../../lib/loom/loom-api-client";
import { subscribeLoomProjectsChanged } from "../../../lib/query/space-changes";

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
    coverPreview: resolvedUrl
      ? { ...project.coverPreview, imageUrl: resolvedUrl }
      : project.coverPreview,
  };
}

export interface LoomProjectViewerScope {
  readonly spaceId?: string | null | undefined;
  readonly userId?: string | null | undefined;
}

function projectSelectionStorageKey(agentId: string, scope?: LoomProjectViewerScope): string {
  const spacePart = scope?.spaceId?.trim() || "default";
  const userPart = scope?.userId?.trim() || "anon";
  return `designpod:loom-active-project:${spacePart}:${userPart}:${agentId}`;
}

function readStoredProjectId(key: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key)?.trim();
    return raw || null;
  } catch {
    return null;
  }
}

function writeStoredProjectId(key: string, projectId: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(key, projectId);
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function resolvePreferredProjectId(
  projects: readonly LoomProjectSummary[],
  preferredId: string | null | undefined,
  serverActiveId: string | null | undefined,
): string {
  if (preferredId && projects.some((p) => p.id === preferredId)) {
    return preferredId;
  }
  if (serverActiveId && projects.some((p) => p.id === serverActiveId)) {
    return serverActiveId;
  }
  return projects[0]?.id || "default";
}

export function useLoomProjects(
  agentId: string,
  scope?: LoomProjectViewerScope,
): UseLoomProjectsResult {
  const { t } = useLingui();
  const storageKey = projectSelectionStorageKey(agentId, scope);
  const [projects, setProjects] = useState<readonly LoomProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => readStoredProjectId(storageKey) ?? "default",
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentAgentIdRef = useRef(agentId);
  currentAgentIdRef.current = agentId;
  const storageKeyRef = useRef(storageKey);
  storageKeyRef.current = storageKey;
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;

  useEffect(() => {
    const stored = readStoredProjectId(storageKey);
    setActiveProjectId(stored ?? "default");
  }, [storageKey]);

  const refreshProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    const activeKey = storageKey;
    try {
      const res = await loomProjectsApi.listProjects(agentId);
      if (currentAgentIdRef.current !== agentId || storageKeyRef.current !== activeKey) return;
      const normalized = res.projects.map((p) => normalizeProject(p, agentId));
      setProjects(normalized);
      const storedId = readStoredProjectId(activeKey);
      const resolvedId = resolvePreferredProjectId(normalized, storedId, res.activeProjectId);
      setActiveProjectId(resolvedId);
      if (storedId && storedId !== resolvedId) {
        writeStoredProjectId(activeKey, resolvedId);
      }
    } catch (err) {
      if (currentAgentIdRef.current !== agentId || storageKeyRef.current !== activeKey) return;
      setError(err instanceof Error ? err.message : t`Failed to load canvas projects`);
    } finally {
      if (currentAgentIdRef.current === agentId && storageKeyRef.current === activeKey) {
        setLoading(false);
      }
    }
  }, [agentId, storageKey, t]);

  const syncProjectsFromSignal = useCallback(async () => {
    const activeKey = storageKey;
    try {
      const res = await loomProjectsApi.listProjects(agentId);
      if (currentAgentIdRef.current !== agentId || storageKeyRef.current !== activeKey) return;
      const normalized = res.projects.map((p) => normalizeProject(p, agentId));
      setProjects(normalized);
      // Keep the viewer's own selected project unless a teammate deleted it.
      setActiveProjectId((current) => {
        const storedId = readStoredProjectId(activeKey);
        const preferred = normalized.some((p) => p.id === current) ? current : storedId;
        const resolved = resolvePreferredProjectId(normalized, preferred, res.activeProjectId);
        if (resolved !== current || (storedId && storedId !== resolved)) {
          writeStoredProjectId(activeKey, resolved);
        }
        return resolved;
      });
    } catch {
      // Background sync on remote project signal: retain the current project list.
    }
  }, [agentId, storageKey]);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  useEffect(
    () =>
      subscribeLoomProjectsChanged(() => {
        void syncProjectsFromSignal();
      }),
    [syncProjectsFromSignal],
  );

  const selectProject = useCallback(async (projectId: string) => {
    // Keep each teammate's viewed project local so switching boards never yanks other members.
    setActiveProjectId(projectId);
    writeStoredProjectId(storageKeyRef.current, projectId);
  }, []);

  const createProject = useCallback(
    async (title?: string): Promise<LoomProjectSummary | null> => {
      const activeKey = storageKeyRef.current;
      try {
        const created = normalizeProject(
          await loomProjectsApi.createProject(agentId, title),
          agentId,
        );
        writeStoredProjectId(activeKey, created.id);
        setActiveProjectId(created.id);
        await refreshProjects();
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
      const activeKey = storageKeyRef.current;
      try {
        const res = await loomProjectsApi.deleteProject(agentId, projectId);
        const normalized = res.projects.map((p) => normalizeProject(p, agentId));
        setProjects(normalized);
        const current = activeProjectIdRef.current;
        if (current === projectId || !normalized.some((p) => p.id === current)) {
          const fallback = resolvePreferredProjectId(normalized, null, res.activeProjectId);
          setActiveProjectId(fallback);
          writeStoredProjectId(activeKey, fallback);
        }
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
