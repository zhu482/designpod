// @vitest-environment jsdom
import type { LoomPersonalAsset, LoomPersonalAssetListResult } from "@designpod/canvas-contracts/ipc";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listMock = vi.fn<() => Promise<LoomPersonalAssetListResult>>();
const createMock = vi.fn();
const patchMock = vi.fn();
const saveFromWorkspaceMock = vi.fn();
const readWorkspaceTextFileMock = vi.fn();
const toastSuccessMock = vi.fn();

const stableT = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce(
    (acc, part, idx) => acc + part + (idx < values.length ? String(values[idx]) : ""),
    "",
  );

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: stableT,
    i18n: {
      locale: "en",
      _: (desc: string | { id?: string; message?: string }) =>
        typeof desc === "string" ? desc : (desc.message ?? desc.id ?? ""),
    },
  }),
}));

vi.mock("../../../components/IconTooltip", () => ({
  IconTooltip: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@designpod/ui-web", async () => {
  const actual =
    await vi.importActual<typeof import("@designpod/ui-web")>("@designpod/ui-web");
  return {
    ...actual,
    OptionSelect: ({
      value,
      options,
      onValueChange,
      "aria-label": ariaLabel,
    }: {
      value: string;
      options: readonly { value: string; label: string }[];
      onValueChange: (val: string) => void;
      "aria-label"?: string;
    }) => (
      <select aria-label={ariaLabel} value={value} onChange={(e) => onValueChange(e.target.value)}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    ),
    toast: {
      success: (...args: unknown[]) => toastSuccessMock(...args),
      error: vi.fn(),
    },
  };
});

vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomPersonalAssetsApi: {
    list: () => listMock(),
    create: (...args: unknown[]) => createMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
    saveFromWorkspace: (...args: unknown[]) => saveFromWorkspaceMock(...args),
    readWorkspaceTextFile: (...args: unknown[]) => readWorkspaceTextFileMock(...args),
  },
}));

import type { LoomLibrarySaveDraftRequest } from "./LoomLibrarySaveDraftModal";
import { LoomLibrarySaveDraftModal } from "./LoomLibrarySaveDraftModal";

function makeAsset(overrides: Partial<LoomPersonalAsset> = {}): LoomPersonalAsset {
  return {
    id: "pa_1",
    owner: "local-personal",
    kind: "image",
    name: "Puppy Hero",
    parentId: null,
    spaceId: "default",
    description: "",
    tags: [],
    favorite: false,
    source: {
      projectId: "agent-1",
      filename: "images/puppy.png",
      nodeId: "node-1",
    },
    versions: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    revision: 1,
    ...overrides,
  };
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("LoomLibrarySaveDraftModal", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    listMock.mockReset();
    createMock.mockReset();
    patchMock.mockReset();
    saveFromWorkspaceMock.mockReset();
    readWorkspaceTextFileMock.mockReset();
    toastSuccessMock.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    document.body.innerHTML = "";
  });

  it("renders image preview and spaces, submits saveFromWorkspace + patch with metadata, and closes with saved=true", async () => {
    listMock.mockResolvedValueOnce({
      assets: [],
      spaces: [{ id: "sp-brand", name: "Brand Assets", createdAt: 1 }],
      settings: { autoAnalyzeOnSave: true },
    });
    const savedAsset = makeAsset({ id: "pa_saved", revision: 1, name: "Golden Puppy" });
    saveFromWorkspaceMock.mockResolvedValueOnce(savedAsset);
    patchMock.mockResolvedValueOnce({
      ...savedAsset,
      revision: 2,
      spaceId: "sp-brand",
      style: "Warm 3D",
      usage: "Hero Banner",
      tags: ["puppy", "sunset"],
      description: "Cute dog in sunset meadow",
      rating: 4,
    });

    const onClose = vi.fn();
    const request: LoomLibrarySaveDraftRequest = {
      draftId: "draft-1",
      agentId: "agent-1",
      draft: {
        name: "Puppy Hero",
        filename: "puppy.png",
        kind: "image",
        mime: "image/png",
        size: 2048,
        sourcePath: "images/puppy.png",
        nodeId: "node-1",
        previewUrl: "/api/loom/files/workspace/agent-1/images/puppy.png",
      },
    };

    await act(async () => {
      root.render(<LoomLibrarySaveDraftModal request={request} onClose={onClose} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const img = document.body.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/api/loom/files/workspace/agent-1/images/puppy.png");

    const nameInput = document.body.querySelector<HTMLInputElement>("input[required]");
    expect(nameInput).not.toBeNull();
    const inputs = Array.from(
      document.body.querySelectorAll<HTMLInputElement>("input[type='text']"),
    );
    const styleInput = inputs[1]!;
    const usageInput = inputs[2]!;
    const tagsInput = inputs[3]!;
    const descTextarea = document.body.querySelector<HTMLTextAreaElement>("textarea")!;
    const spaceSelect = document.body.querySelector<HTMLSelectElement>(
      "select[aria-label='Save to Space']",
    )!;
    const star4 = document.body.querySelector<HTMLButtonElement>("button[aria-label='4 stars']")!;
    const checkbox = document.body.querySelector<HTMLElement>("[role='checkbox']")!;

    await act(async () => {
      setNativeValue(nameInput!, "Golden Puppy");
      setNativeValue(styleInput, "Warm 3D");
      setNativeValue(usageInput, "Hero Banner");
      setNativeValue(tagsInput, "puppy, sunset");
      setNativeValue(descTextarea, "Cute dog in sunset meadow");
      spaceSelect.value = "sp-brand";
      spaceSelect.dispatchEvent(new Event("change", { bubbles: true }));
      star4.click();
      checkbox.click();
    });

    const form = document.body.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveFromWorkspaceMock).toHaveBeenCalledWith({
      agentId: "agent-1",
      path: "images/puppy.png",
      name: "Golden Puppy",
      spaceId: "sp-brand",
      nodeId: "node-1",
      skipAutoAnalyze: true,
    });
    expect(patchMock).toHaveBeenCalledWith("pa_saved", {
      revision: 1,
      name: "Golden Puppy",
      spaceId: "sp-brand",
      style: "Warm 3D",
      usage: "Hero Banner",
      description: "Cute dog in sunset meadow",
      tags: ["puppy", "sunset"],
      rating: 4,
    });
    expect(onClose).toHaveBeenCalledWith(true);
    expect(toastSuccessMock).toHaveBeenCalledTimes(1);
  });

  it("calls onClose(false) without saving when Cancel is clicked", async () => {
    listMock.mockResolvedValueOnce({
      assets: [],
      spaces: [],
      settings: { autoAnalyzeOnSave: true },
    });
    const onClose = vi.fn();
    const request: LoomLibrarySaveDraftRequest = {
      draftId: "draft-2",
      agentId: "agent-1",
      draft: {
        name: "Doc Draft",
        filename: "doc.md",
        kind: "text",
        mime: "text/markdown",
        text: "# Hello",
      },
    };

    await act(async () => {
      root.render(<LoomLibrarySaveDraftModal request={request} onClose={onClose} />);
      await Promise.resolve();
    });

    const cancelBtn = Array.from(document.body.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Cancel"),
    );
    expect(cancelBtn).toBeDefined();

    await act(async () => {
      cancelBtn!.click();
    });

    expect(saveFromWorkspaceMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it("pre-fills metadata from an existing matching personal asset", async () => {
    listMock.mockResolvedValueOnce({
      assets: [
        makeAsset({
          id: "pa_existing",
          name: "Saved Sunset Dog",
          spaceId: "sp-team",
          style: "Storybook",
          usage: "Cover",
          tags: ["dog", "warm"],
          description: "Previously saved metadata",
          rating: 5,
          source: {
            projectId: "space-1::agent-1",
            filename: "images/puppy.png",
            nodeId: "node-1",
          },
        }),
      ],
      spaces: [{ id: "sp-team", name: "Team", createdAt: 1 }],
      settings: { autoAnalyzeOnSave: false },
    });

    const request: LoomLibrarySaveDraftRequest = {
      draftId: "draft-3",
      agentId: "agent-1",
      draft: {
        name: "Puppy Hero",
        filename: "puppy.png",
        kind: "image",
        mime: "image/png",
        sourcePath: "images/puppy.png",
        nodeId: "node-1",
        previewUrl: "/api/loom/files/workspace/agent-1/images/puppy.png",
      },
    };

    await act(async () => {
      root.render(<LoomLibrarySaveDraftModal request={request} onClose={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const inputs = Array.from(
      document.body.querySelectorAll<HTMLInputElement>("input[type='text']"),
    );
    expect(inputs[0]?.value).toBe("Saved Sunset Dog");
    expect(inputs[1]?.value).toBe("Storybook");
    expect(inputs[2]?.value).toBe("Cover");
    expect(inputs[3]?.value).toBe("dog, warm");
    expect(document.body.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe(
      "Previously saved metadata",
    );
    expect(document.body.querySelector<HTMLSelectElement>("select")?.value).toBe("sp-team");
  });
});
