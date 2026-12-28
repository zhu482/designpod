// @vitest-environment jsdom

import type { MotionInspirationSearchResponse } from "@designpod/canvas-contracts/inspiration";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const searchMotionMock = vi.fn();
const getMotionItemMock = vi.fn();
const getMotionPreviewUrlMock = vi.fn(
  (id: string, opts?: { theme?: string; mode?: string; nonce?: number }) =>
    `/api/loom/inspiration/motion/preview/${id}?theme=${opts?.theme ?? "paper"}&mode=${opts?.mode ?? "card"}${opts?.nonce !== undefined ? `&v=${opts.nonce}` : ""}`,
);
const getMotionPosterUrlMock = vi.fn(
  (id: string, theme?: string) =>
    `/api/loom/inspiration/motion/poster/${id}?theme=${theme ?? "paper"}`,
);

vi.mock("../../../lib/loom/loom-api-client", () => ({
  loomInspirationApi: {
    searchMotion: (...args: unknown[]) => searchMotionMock(...args),
    getMotionItem: (...args: unknown[]) => getMotionItemMock(...args),
    getMotionPreviewUrl: (
      id: string,
      opts?: { theme?: string; mode?: string; autoplay?: boolean; nonce?: number },
    ) => getMotionPreviewUrlMock(id, opts),
    getMotionPosterUrl: (id: string, theme?: string) => getMotionPosterUrlMock(id, theme),
  },
}));

import { LoomMotionInspirationView } from "./LoomMotionInspirationView";

const MOCK_RESPONSE: MotionInspirationSearchResponse = {
  ok: true,
  total: 2,
  items: [
    {
      id: "mb-card-flip-3d-reveal",
      name: "3D Card Flip Reveal",
      name_en: "3D Card Flip Reveal",
      category: "transitions",
      content_shape: "feature-to-metric-pair",
      narrative_jobs: ["reveal-payoff", "prove-contrast"],
      energy_role: "signature",
      footprint: "section-block",
      tags: ["3d-flip", "specular"],
      mediums: ["web", "slides", "video"],
      drivers: ["timeline", "click"],
      requires_assets: ["none"],
      feel: "crisp",
      quality_score: 9.5,
      risk_tier: "safe",
      summary: "3D card flip reveal with spring overshoot and 90-degree specular sweep.",
      use_when: ["Feature-to-outcome comparison grids"],
      engine: "vanilla-js",
      dependencies: [],
      supports_progress_t: true,
      slot_keys: ["headline", "cards"],
    },
    {
      id: "mb-sliding-mechanical-number",
      name: "Mechanical Odometer",
      name_en: "Mechanical Odometer",
      category: "data-callouts",
      content_shape: "single-kpi-number",
      narrative_jobs: ["elevate-number"],
      energy_role: "micro",
      footprint: "card-unit",
      tags: ["odometer", "pricing"],
      mediums: ["web", "app"],
      drivers: ["timeline", "click"],
      requires_assets: ["none"],
      feel: "crisp",
      quality_score: 9.1,
      risk_tier: "safe",
      summary: "Circular shortest-path spring odometer for pricing switches.",
      use_when: ["Monthly/annual pricing toggles"],
      engine: "vanilla-js",
      dependencies: [],
      supports_progress_t: true,
      slot_keys: ["value"],
    },
  ],
  facets: {
    total: 18,
    categories: [
      { value: "transitions", count: 3 },
      { value: "data-callouts", count: 2 },
    ],
    content_shapes: [],
    narrative_jobs: [],
    energy_roles: [
      { value: "signature", count: 3 },
      { value: "micro", count: 8 },
    ],
    footprints: [],
    mediums: [],
    drivers: [],
    feels: [{ value: "crisp", count: 7 }],
    requires_assets: [],
  },
};

describe("LoomMotionInspirationView", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    i18n.load("en", {});
    i18n.activate("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    searchMotionMock.mockReset();
    getMotionItemMock.mockReset();
    getMotionPreviewUrlMock.mockClear();
    searchMotionMock.mockResolvedValue(MOCK_RESPONSE);
    getMotionItemMock.mockResolvedValue({
      ok: true,
      meta: {
        ...MOCK_RESPONSE.items[0],
        runtime: {
          engine: "vanilla-js",
          dependencies: [],
          supports_progress_t: true,
          fallback: "static cards",
        },
        tokens_contract: ["--bg", "--ink"],
      },
      templateHtml: `<div data-motion-id="mb-card-flip-3d-reveal"></div>`,
      origin: "bundled",
      requestedTarget: "html",
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders the Motion channel with count, live preview cards, filters, and detail inspect modal", async () => {
    const onSwitchChannel = vi.fn();
    const onUseMotion = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <LoomMotionInspirationView
            visualGalleryEnabled
            channelCounts={{ visual: 23048, web: 8301, slides: 2978, motion: 18 }}
            searchQuery=""
            onSwitchChannel={onSwitchChannel}
            onUseMotion={onUseMotion}
          />
        </I18nProvider>,
      );
    });

    await vi.waitFor(() => {
      expect(
        container.querySelector('[data-testid="gallery-channel-motion-count"]')?.textContent,
      ).toBe("18");
      expect(
        container.querySelector('[data-testid="motion-card-mb-card-flip-3d-reveal"]'),
      ).toBeTruthy();
      expect(
        container.querySelector('[data-testid="motion-card-mb-sliding-mechanical-number"]'),
      ).toBeTruthy();
      // Zero idle iframes on initial grid load — all cards render lightweight static posters
      expect(container.querySelectorAll("iframe").length).toBe(0);
      expect(container.querySelectorAll("img").length).toBe(2);
    });

    // Filtering by energy role passes energyRole to searchMotion
    const signatureBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Signature",
    );
    expect(signatureBtn).toBeTruthy();
    await act(async () => {
      signatureBtn?.click();
    });
    await vi.waitFor(() => {
      expect(searchMotionMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ energyRole: "signature" }),
      );
    });

    // Clicking a card opens the interactive detail modal and lets the user attach it to chat
    const cardBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="3D Card Flip Reveal"]',
    );
    expect(cardBtn).toBeTruthy();
    await act(async () => {
      cardBtn?.click();
    });
    await vi.waitFor(() => {
      expect(getMotionItemMock).toHaveBeenCalledWith("mb-card-flip-3d-reveal");
    });

    const useButtons = Array.from(document.body.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Use in chat"),
    );
    expect(useButtons.length).toBeGreaterThan(0);
    await act(async () => {
      useButtons[useButtons.length - 1]?.click();
    });
    expect(onUseMotion).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "mb-card-flip-3d-reveal",
        name: "3D Card Flip Reveal",
      }),
    );
  });
});
