import { afterEach, describe, expect, it } from "vitest";
import { persistUiLocale, resolveUiLocale, UI_LOCALE_STORAGE_KEY } from "./ui-locale";

describe("resolveUiLocale", () => {
  it("prefers the saved choice over env and navigator", () => {
    expect(
      resolveUiLocale({
        stored: "zh-CN",
        envDefault: "en",
        navigatorLanguage: "en-US",
      }),
    ).toBe("zh-CN");
  });

  it("uses the environment setting ahead of the browser language", () => {
    expect(
      resolveUiLocale({
        stored: null,
        env: { VITE_DEFAULT_UI_LOCALE: " zh-Hans-CN " },
        navigatorLanguage: "en-US",
      }),
    ).toBe("zh-CN");
  });

  it("uses the browser language when supported and English otherwise", () => {
    const stored = null;
    const envDefault = null;
    expect(
      resolveUiLocale({ stored, envDefault, navigator: { language: "zh-CN", languages: [] } }),
    ).toBe("zh-CN");
    expect(
      resolveUiLocale({ stored, envDefault, navigator: { language: "zh-Hant-HK", languages: [] } }),
    ).toBe("en");
    expect(
      resolveUiLocale({ stored, envDefault, navigator: { language: "pl-PL", languages: [] } }),
    ).toBe("en");
    expect(resolveUiLocale({ stored, envDefault, navigatorLanguage: null })).toBe("en");
  });

  it("reads localStorage via the storage helper", () => {
    const storage = {
      getItem: (key: string) => (key === UI_LOCALE_STORAGE_KEY ? "zh-CN" : null),
    };
    expect(resolveUiLocale({ storage, envDefault: null, navigatorLanguage: null })).toBe("zh-CN");
  });
});

describe("blocked storage", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("falls back to the browser language and skips saving when reading storage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Access is denied for this document.", "SecurityError");
      },
    });
    expect(resolveUiLocale({ envDefault: null, navigatorLanguage: "zh-CN" })).toBe("zh-CN");
    expect(() => persistUiLocale("zh-CN")).not.toThrow();
  });
});

describe("persistUiLocale", () => {
  it("writes the storage key", () => {
    const store = new Map<string, string>();
    persistUiLocale("zh-CN", {
      setItem: (key, value) => {
        store.set(key, value);
      },
    });
    expect(store.get(UI_LOCALE_STORAGE_KEY)).toBe("zh-CN");
  });
});
