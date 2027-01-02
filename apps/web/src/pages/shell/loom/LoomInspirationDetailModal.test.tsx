// @vitest-environment jsdom
import { attachInspirationReference } from "@designpod/canvas-host/workspace";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { InspirationActionPayload } from "./LoomInspirationDetailModal";
import { LoomInspirationDetailModal } from "./LoomInspirationDetailModal";

vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomInspirationApi: {
    getGalleryItem: async () => ({ item: { imageUrls: ["https://example.invalid/full.jpg"] } }),
    similarGallery: async () => ({ items: [] }),
  },
  resolveInspirationImageUrl: (src: string) => src,
}));
it("keeps Remix distinct from Add to canvas and publishes style context only after acceptance", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  i18n.load("zh-CN", {});
  i18n.activate("zh-CN");
  const root = createRoot(document.createElement("div"));
  const context = vi.fn();
  const add = vi.fn();
  const attach = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const onRemix = vi.fn(async (payload: InspirationActionPayload) => {
    const file = new File(["image"], "tea.jpg", { type: "image/jpeg" });
    await attachInspirationReference(
      payload,
      "春茶",
      { path: "assets/inspiration-100-tea.jpg", file },
      attach,
    );
  });
  window.addEventListener("loom:stage-composer-context", context);
  try {
    await act(async () =>
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomInspirationDetailModal
            item={{
              id: "tea",
              title: "春茶海报",
              source: "local",
              url: "",
              thumbnailUrl: "/thumb.jpg",
              tags: [],
              prompt: "春茶",
              author: null,
              model: null,
              aspect: "3:4",
            }}
            onClose={vi.fn()}
            onHide={vi.fn()}
            onNext={vi.fn()}
            onPrev={vi.fn()}
            onRemix={onRemix}
            onAddToCanvas={add}
            onSaveToLibrary={vi.fn()}
          />
        </I18nProvider>,
      ),
    );
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="用于聊天"]')!;
    expect(button).toBeTruthy();
    await act(async () => button.click());
    expect(onRemix).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tea", originalUrl: "https://example.invalid/full.jpg" }),
    );
    expect(context).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(attach).toHaveBeenCalledTimes(2);
    expect(add).not.toHaveBeenCalled();
    expect(context).toHaveBeenCalledTimes(1);
    const detail = context.mock.calls[0]![0].detail;
    expect(detail.id).toBe("inspiration:tea");
    expect(detail.hiddenContext).toContain("assets/inspiration-100-tea.jpg");
    expect(detail.hiddenContext).toContain("reference_roles 为 style");
  } finally {
    window.removeEventListener("loom:stage-composer-context", context);
    act(() => root.unmount());
  }
});
