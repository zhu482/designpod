import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeWorkspaceMode, WORKSPACE_MODE_STORAGE_KEY } from "./workspace-mode-pref";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadPreference() {
  return (await import("./workspace-mode-pref")).workspaceModePreference;
}

describe("workspaceModePreference", () => {
  it("normalizes empty or unknown values to chat and recognizes canvas", async () => {
    expect(WORKSPACE_MODE_STORAGE_KEY).toBe("loom.workspaceMode");
    expect(normalizeWorkspaceMode(null)).toBe("chat");
    expect(normalizeWorkspaceMode(undefined)).toBe("chat");
    expect(normalizeWorkspaceMode("")).toBe("chat");
    expect(normalizeWorkspaceMode("unknown")).toBe("chat");
    expect(normalizeWorkspaceMode("CHAT")).toBe("chat");
    expect(normalizeWorkspaceMode("canvas")).toBe("canvas");
    expect(normalizeWorkspaceMode("  CANVAS  ")).toBe("canvas");
    vi.stubGlobal("localStorage", undefined);
    expect((await loadPreference()).get()).toBe("chat");
  });

  it.each([
    ["canvas", "canvas"],
    ["chat", "chat"],
    ["unexpected", "chat"],
  ] as const)("reads saved %s as %s", async (saved, expected) => {
    vi.stubGlobal("localStorage", { getItem: () => saved, setItem: () => undefined });
    expect((await loadPreference()).get()).toBe(expected);
  });

  it("persists workspace mode in localStorage across updates", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
    const preference = await loadPreference();
    const listener = vi.fn();
    const unsubscribe = preference.subscribe(listener);

    expect(preference.get()).toBe("chat");
    expect(preference.set("canvas")).toBe("canvas");
    expect(store.get(WORKSPACE_MODE_STORAGE_KEY)).toBe("canvas");
    expect(preference.get()).toBe("canvas");
    expect(listener).toHaveBeenCalledTimes(1);

    expect(preference.set("chat")).toBe("chat");
    expect(store.get(WORKSPACE_MODE_STORAGE_KEY)).toBe("chat");
    expect(preference.get()).toBe("chat");
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
  });
});
