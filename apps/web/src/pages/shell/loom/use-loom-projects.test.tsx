// @vitest-environment jsdom
import type { LoomProjectSummary } from "@designpod/canvas-contracts/ipc";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceChanged } from "../../../lib/query/space-changes";
import type { UseLoomProjectsResult } from "./use-loom-projects";
import { useLoomProjects } from "./use-loom-projects";

const { listProjects, selectProject, createProject, renameProject, deleteProject, stableT } =
  vi.hoisted(() => ({
    listProjects: vi.fn(),
    selectProject: vi.fn(),
    createProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
    stableT: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }));

vi.mock("@lingui/core/macro", () => ({ t: stableT }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: stableT }),
}));
vi.mock("../../../lib/query/query", () => ({ queryClient: {} }));
vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomProjectsApi: {
    listProjects,
    selectProject,
    createProject,
    renameProject,
    deleteProject,
  },
  resolveInspirationImageUrl: (url: string) => url,
}));

function project(id: string, title: string): LoomProjectSummary {
  return {
    id,
    title,
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:00:00.000Z",
    cardCount: 0,
    isDefault: id === "default",
  };
}

let container: HTMLDivElement;
let root: Root;
let latest: UseLoomProjectsResult | null = null;

function Harness({
  agentId,
  spaceId,
  userId,
}: {
  agentId: string;
  spaceId?: string;
  userId?: string;
}) {
  latest = useLoomProjects(agentId, spaceId || userId ? { spaceId, userId } : undefined);
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  latest = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("useLoomProjects realtime sync", () => {
  it("refreshes projects on loomProjects signal while preserving viewer activeProjectId", async () => {
    listProjects.mockResolvedValueOnce({
      activeProjectId: "proj-local",
      projects: [project("default", "Default"), project("proj-local", "Local Board")],
    });

    await act(async () => {
      root.render(<Harness agentId="bot-1" />);
    });
    await vi.waitFor(() => expect(latest?.projects).toHaveLength(2));
    expect(latest?.activeProjectId).toBe("proj-local");

    // Teammate created a project and switched server activeProjectId to "proj-remote".
    listProjects.mockResolvedValueOnce({
      activeProjectId: "proj-remote",
      projects: [
        project("default", "Default"),
        project("proj-local", "Local Board (Updated)"),
        project("proj-remote", "Teammate Board"),
      ],
    });

    await act(async () => {
      await spaceChanged("loomProjects");
    });

    await vi.waitFor(() => expect(latest?.projects).toHaveLength(3));
    expect(latest?.projects.map((p) => p.title)).toEqual([
      "Default",
      "Local Board (Updated)",
      "Teammate Board",
    ]);
    // Preserves viewer's active board instead of yanking them to teammate's project.
    expect(latest?.activeProjectId).toBe("proj-local");
  });

  it("falls back cleanly when a remote delete removes the viewer's active project", async () => {
    listProjects.mockResolvedValueOnce({
      activeProjectId: "proj-removed",
      projects: [project("default", "Default"), project("proj-removed", "Old Board")],
    });

    await act(async () => {
      root.render(<Harness agentId="bot-1" />);
    });
    await vi.waitFor(() => expect(latest?.activeProjectId).toBe("proj-removed"));

    listProjects.mockResolvedValueOnce({
      activeProjectId: "default",
      projects: [project("default", "Default")],
    });

    await act(async () => {
      await spaceChanged("loomProjects");
    });

    await vi.waitFor(() => expect(latest?.projects).toHaveLength(1));
    expect(latest?.activeProjectId).toBe("default");
  });

  it("keeps viewer project selection local without mutating server activeProjectId and isolates per user", async () => {
    listProjects.mockResolvedValue({
      activeProjectId: "default",
      projects: [
        project("default", "Default"),
        project("proj-a", "Board A"),
        project("proj-b", "Board B"),
      ],
    });

    await act(async () => {
      root.render(<Harness agentId="bot-1" spaceId="space-1" userId="user-a" />);
    });
    await vi.waitFor(() => expect(latest?.projects).toHaveLength(3));

    await act(async () => {
      await latest!.selectProject("proj-a");
    });

    expect(selectProject).not.toHaveBeenCalled();
    expect(latest?.activeProjectId).toBe("proj-a");

    // Re-mounting for user-a after server activeProjectId changed elsewhere still restores proj-a.
    listProjects.mockResolvedValue({
      activeProjectId: "proj-b",
      projects: [
        project("default", "Default"),
        project("proj-a", "Board A"),
        project("proj-b", "Board B"),
      ],
    });
    await act(async () => {
      await latest!.refreshProjects();
    });
    expect(latest?.activeProjectId).toBe("proj-a");

    // Switching to user-b sees their own stored project (or server default "proj-b"), not user-a's.
    await act(async () => {
      root.render(<Harness agentId="bot-1" spaceId="space-1" userId="user-b" />);
    });
    await vi.waitFor(() => expect(latest?.activeProjectId).toBe("proj-b"));
  });

  it("selects newly created project locally and keeps active project when deleting another board", async () => {
    listProjects.mockResolvedValueOnce({
      activeProjectId: "default",
      projects: [project("default", "Default"), project("proj-other", "Other")],
    });

    await act(async () => {
      root.render(<Harness agentId="bot-1" spaceId="space-1" userId="user-a" />);
    });
    await vi.waitFor(() => expect(latest?.projects).toHaveLength(2));

    createProject.mockResolvedValueOnce(project("proj-new", "New Campaign"));
    listProjects.mockResolvedValueOnce({
      activeProjectId: "default",
      projects: [
        project("default", "Default"),
        project("proj-other", "Other"),
        project("proj-new", "New Campaign"),
      ],
    });

    await act(async () => {
      await latest!.createProject("New Campaign");
    });
    await vi.waitFor(() => expect(latest?.activeProjectId).toBe("proj-new"));

    deleteProject.mockResolvedValueOnce({
      activeProjectId: "default",
      projects: [project("default", "Default"), project("proj-new", "New Campaign")],
    });
    await act(async () => {
      await latest!.deleteProject("proj-other");
    });
    expect(latest?.activeProjectId).toBe("proj-new");

    deleteProject.mockResolvedValueOnce({
      activeProjectId: "default",
      projects: [project("default", "Default")],
    });
    await act(async () => {
      await latest!.deleteProject("proj-new");
    });
    expect(latest?.activeProjectId).toBe("default");
  });
});
