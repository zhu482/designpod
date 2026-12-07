import { deferred } from "@opendesignbot/core/test-async";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateUiLocale,
  getActiveUiLocale,
  i18n,
  setCatalogLoadersForTests,
  setUiLocale,
  UI_LOCALE_CHANGED_EVENT,
} from "./i18n";
import type { UiLocale } from "./ui-locale";
import { UI_LOCALE_STORAGE_KEY, UI_LOCALES } from "./ui-locale";

vi.mock("./apply-ui-direction", () => ({
  applyUiDirection: vi.fn(),
}));

function stubLocaleStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: () => null,
    length: 0,
  });
  return store;
}

describe("activateUiLocale", () => {
  beforeEach(() => {
    setCatalogLoadersForTests(null);
    i18n.load("en", {});
    i18n.activate("en");
    vi.unstubAllGlobals();
  });

  it("falls back to English when the preferred catalog fails to load", async () => {
    setCatalogLoadersForTests({
      en: async () => ({ messages: { Settings: "Settings" } }),
      "zh-CN": async () => {
        throw new Error("zh-CN catalog missing");
      },
    });

    const locale = await activateUiLocale("zh-CN");
    expect(locale).toBe("en");
    expect(getActiveUiLocale()).toBe("en");
    expect(i18n.locale).toBe("en");
    expect(i18n._({ id: "Settings", message: "Settings" })).toBe("Settings");
  });

  it("falls back to empty English when every catalog fails", async () => {
    setCatalogLoadersForTests({
      en: async () => {
        throw new Error("en missing");
      },
      "zh-CN": async () => {
        throw new Error("zh-CN missing");
      },
    });

    const locale = await activateUiLocale("zh-CN");
    expect(locale).toBe("en");
    expect(i18n.locale).toBe("en");
  });

  it("lets the latest locale selection win under concurrency", async () => {
    const zh = deferred<{ messages: Record<string, string> }>();

    setCatalogLoadersForTests({
      en: async () => ({ messages: { Settings: "Settings" } }),
      "zh-CN": async () => zh.promise,
    });

    const first = activateUiLocale("zh-CN");
    const second = activateUiLocale("en");
    zh.resolve({ messages: { Settings: "设置" } });

    await expect(first).resolves.toBe("en");
    await expect(second).resolves.toBe("en");
    expect(getActiveUiLocale()).toBe("en");
    expect(i18n._({ id: "Settings", message: "Settings" })).toBe("Settings");
  });

  it("cancels a pending activation when re-selecting the already-active locale", async () => {
    const zh = deferred<{ messages: Record<string, string> }>();

    setCatalogLoadersForTests({
      en: async () => ({ messages: { Settings: "Settings" } }),
      "zh-CN": async () => zh.promise,
    });

    await activateUiLocale("en");
    expect(getActiveUiLocale()).toBe("en");

    const pendingZh = activateUiLocale("zh-CN");
    const backToEn = activateUiLocale("en");
    zh.resolve({ messages: { Settings: "设置" } });

    await expect(pendingZh).resolves.toBe("en");
    await expect(backToEn).resolves.toBe("en");
    expect(getActiveUiLocale()).toBe("en");
    expect(i18n.locale).toBe("en");
    expect(i18n._({ id: "Settings", message: "Settings" })).toBe("Settings");
  });

  it("does not let a stale setUiLocale fallback overwrite the latest stored locale", async () => {
    const store = stubLocaleStorage();
    const zh = deferred<{ messages: Record<string, string> }>();

    setCatalogLoadersForTests({
      en: async () => ({ messages: { Settings: "Settings" } }),
      "zh-CN": async () => zh.promise,
    });

    await activateUiLocale("en");
    const pendingZh = setUiLocale("zh-CN");
    const pendingEn = setUiLocale("en");
    expect(store.get(UI_LOCALE_STORAGE_KEY)).toBe("en");

    zh.reject(new Error("zh-CN missing"));
    await expect(pendingZh).resolves.toBe("en");
    await expect(pendingEn).resolves.toBe("en");
    expect(getActiveUiLocale()).toBe("en");
    expect(store.get(UI_LOCALE_STORAGE_KEY)).toBe("en");
  });

  it("tells the desktop app the language it activated, even when the desktop refuses", async () => {
    const loaders = Object.fromEntries(
      UI_LOCALES.map((locale) => [locale, async () => ({ messages: {} })]),
    ) as Record<UiLocale, () => Promise<{ messages: Record<string, string> }>>;
    setCatalogLoadersForTests(loaders);
    const set = vi.fn(async (_locale: string) => {
      throw new Error("refused");
    });
    vi.stubGlobal("window", { odbDesktop: { locale: { set } } });

    await expect(activateUiLocale("zh-CN")).resolves.toBe("zh-CN");
    expect(set).toHaveBeenCalledWith("zh-CN");

    // Older desktop releases have no locale bridge.
    vi.stubGlobal("window", { odbDesktop: {} });
    await expect(activateUiLocale("en")).resolves.toBe("en");
    vi.unstubAllGlobals();
  });

  it("dispatches odb:locale-changed when activating a locale in a browser window", async () => {
    const loaders = Object.fromEntries(
      UI_LOCALES.map((locale) => [locale, async () => ({ messages: {} })]),
    ) as Record<UiLocale, () => Promise<{ messages: Record<string, string> }>>;
    setCatalogLoadersForTests(loaders);
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent });
    vi.stubGlobal(
      "CustomEvent",
      class MockCustomEvent {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    );

    await activateUiLocale("zh-CN");
    expect(dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: UI_LOCALE_CHANGED_EVENT,
        detail: { locale: "zh-CN" },
      }),
    );
  });
});
