import { describe, expect, it } from "vitest";
import { applyResolvedAppearance, readSystemAppearance } from "./ui-appearance";

describe("ui-appearance", () => {
  it("treats matching light media as light", () => {
    expect(readSystemAppearance({ matches: true })).toBe("light");
    expect(readSystemAppearance({ matches: false })).toBe("dark");
  });

  it("writes data-theme, .dark class, and color-scheme on the root", () => {
    const classes = new Set<string>();
    const root = {
      dataset: {} as DOMStringMap,
      style: { colorScheme: "" },
      classList: {
        toggle: (token: string, force?: boolean) => {
          const next = force ?? !classes.has(token);
          if (next) classes.add(token);
          else classes.delete(token);
          return next;
        },
      },
    };
    applyResolvedAppearance("dark", root as unknown as HTMLElement);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
    expect(classes.has("dark")).toBe(true);

    applyResolvedAppearance("light", root as unknown as HTMLElement);
    expect(root.dataset.theme).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    expect(classes.has("dark")).toBe(false);
  });
});
