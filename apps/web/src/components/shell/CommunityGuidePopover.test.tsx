// @vitest-environment jsdom

import { flush } from "@designpod/core/test-async";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommunityGuideCard } from "./CommunityGuidePopover";
import { COMMUNITY_LINKS } from "./community-links";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    i18n,
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));

describe("CommunityGuideCard", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    window.localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    queryClient.clear();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  async function renderCard(node: ReactNode) {
    await act(async () => {
      root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
    });
    await flush();
  }

  it("displays live GitHub star count when the repository API responds", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ stargazers_count: 2840 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await renderCard(<CommunityGuideCard open version="0.16.9" />);

    await vi.waitFor(() => {
      const badge = document.querySelector('[data-testid="community-star-count"]');
      expect(badge?.textContent).toContain("2,840");
    });
    expect(document.querySelector('[data-testid="community-version-label"]')?.textContent).toBe(
      "v0.16.9",
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://api.github.com/repos/${COMMUNITY_LINKS.githubRepo}`,
      expect.objectContaining({
        headers: { Accept: "application/vnd.github+json" },
      }),
    );
  });

  it("omits the star count badge gracefully when the GitHub API is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    await renderCard(<CommunityGuideCard open />);

    expect(document.querySelector('[data-testid="community-star-count"]')).toBeNull();
    expect(document.querySelector('[data-testid="community-version-label"]')).toBeNull();
  });

  it("links the Star CTA directly to GitHub without flipping into a fake starred state", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ stargazers_count: 12 }), { status: 200 }),
    );

    await renderCard(<CommunityGuideCard open />);

    const starLink = document.querySelector<HTMLAnchorElement>(
      '[data-testid="community-github-star-btn"]',
    );
    expect(starLink?.href).toBe(COMMUNITY_LINKS.githubUrl);
    expect(starLink?.target).toBe("_blank");
    expect(starLink?.rel).toContain("noopener");
    expect(starLink?.textContent).toContain("Star on GitHub");
  });

  it("toggles the WeChat QR panel and updates aria-expanded", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));

    await renderCard(<CommunityGuideCard open />);

    const toggle = document.querySelector<HTMLButtonElement>(
      '[data-testid="community-wechat-toggle"]',
    );
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-testid="community-wechat-panel"]')).toBeNull();

    await act(async () => {
      toggle?.click();
    });

    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-testid="community-wechat-panel"]')).not.toBeNull();
    const qrImg = document.querySelector<HTMLImageElement>(
      '[data-testid="community-wechat-qr-img"]',
    );
    expect(qrImg?.src).toBe(COMMUNITY_LINKS.wechatQrImageUrl);

    await act(async () => {
      toggle?.click();
    });

    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-testid="community-wechat-panel"]')).toBeNull();
  });

  it("wires X, changelog, and feedback external links without keyboard shortcuts", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));

    await renderCard(<CommunityGuideCard open />);

    const xLink = document.querySelector<HTMLAnchorElement>('[data-testid="community-x-link"]');
    const changelog = document.querySelector<HTMLAnchorElement>(
      '[data-testid="community-changelog-link"]',
    );
    const feedback = document.querySelector<HTMLAnchorElement>(
      '[data-testid="community-feedback-link"]',
    );
    expect(xLink?.href).toBe(COMMUNITY_LINKS.xUrl);
    expect(changelog?.href).toBe(COMMUNITY_LINKS.releasesUrl);
    expect(feedback?.href).toBe(COMMUNITY_LINKS.feedbackUrl);
    expect(document.querySelector('[data-testid="community-shortcuts-btn"]')).toBeNull();
  });
});
