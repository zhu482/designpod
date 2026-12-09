// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loomProjectsApi } from "../../lib/loom/loom-api-client";
import { LoomCanvasNavigationProvider } from "../../lib/loom/loom-canvas-navigation";
import {
  humanizeCanvasCardError,
  LoomCanvasCardInlinePreview,
  resolveCanvasCardPreview,
} from "./LoomCanvasCardInlinePreview";

describe("resolveCanvasCardPreview", () => {
  it("resolves ready, generating, and failed workbenchImages cards", () => {
    const state = {
      workbenchImages: [
        {
          id: "img-ready",
          title: "一只金毛犬",
          path: "media/dog 1.png",
          status: "ready",
        },
        {
          id: "img-gen",
          title: "生成中的图",
          path: "",
          status: "generating",
          statusText: "正在绘制…",
        },
        {
          id: "img-fail",
          title: "失败的图",
          path: "",
          status: "failed",
          error: "模型限流",
        },
      ],
    };

    expect(resolveCanvasCardPreview(state, "img-ready", "bot-1")).toMatchObject({
      cardId: "img-ready",
      kind: "image",
      status: "ready",
      title: "一只金毛犬",
      mediaUrl: "/api/loom/files/agent/bot-1/media/dog%201.png",
    });
    expect(resolveCanvasCardPreview(state, "img-gen", "bot-1")).toMatchObject({
      cardId: "img-gen",
      kind: "image",
      status: "generating",
      statusText: "正在绘制…",
    });
    expect(resolveCanvasCardPreview(state, "img-fail", "bot-1")).toMatchObject({
      cardId: "img-fail",
      kind: "image",
      status: "failed",
      error: "模型限流",
    });
  });

  it("resolves video, webpage, presentation, and storyboard basic nodes", () => {
    const state = {
      workbenchBasicNodes: [
        {
          id: "vid-1",
          kind: "video",
          title: "宣传片",
          status: "done",
          videoResults: [{ path: "media/clip.mp4" }],
        },
        {
          id: "page-1",
          kind: "page",
          format: "presentation",
          title: "融资路演",
          text: "十页演示文稿概览",
        },
        {
          id: "sb-1",
          kind: "storyboard",
          title: "30秒广告分镜",
          storyboardShots: [{ id: "1" }, { id: "2" }, { id: "3" }],
        },
      ],
    };

    expect(resolveCanvasCardPreview(state, "vid-1", "bot-1")).toMatchObject({
      kind: "video",
      status: "ready",
      mediaUrl: "/api/loom/files/agent/bot-1/media/clip.mp4",
    });
    expect(resolveCanvasCardPreview(state, "page-1", "bot-1")).toMatchObject({
      kind: "presentation",
      status: "ready",
      title: "融资路演",
      snippet: "十页演示文稿概览",
    });
    expect(resolveCanvasCardPreview(state, "sb-1", "bot-1")).toMatchObject({
      kind: "storyboard",
      status: "ready",
      snippet: "3 shots",
    });
    expect(resolveCanvasCardPreview(state, "missing", "bot-1")).toBeNull();
  });

  it("maps artifactFormat presentation and nested generation.running status accurately", () => {
    const state = {
      workbenchBasicNodes: [
        {
          id: "ppt-1",
          kind: "page",
          artifactFormat: "presentation",
          title: "慢屿咖啡｜品牌介绍 PPT",
          projectFilePath: "outputs/presentations/deck.html",
        },
        {
          id: "web-gen",
          kind: "page",
          artifactFormat: "html",
          title: "生成中的网页",
          generation: {
            status: "running",
            detail: "正在设计网页…",
            previewPath: "outputs/pages/home.html",
          },
        },
      ],
    };

    expect(resolveCanvasCardPreview(state, "ppt-1", "bot-1")).toMatchObject({
      kind: "presentation",
      status: "ready",
      mediaUrl: "/api/loom/files/agent/bot-1/outputs/presentations/deck.html",
    });
    expect(resolveCanvasCardPreview(state, "web-gen", "bot-1")).toMatchObject({
      kind: "webpage",
      status: "generating",
      statusText: "正在设计网页…",
      mediaUrl: "/api/loom/files/agent/bot-1/outputs/pages/home.html",
    });
  });
});

describe("LoomCanvasCardInlinePreview", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders inline image thumbnail with lightbox & canvas locate, and updates on loom:canvas-refresh-now", async () => {
    const onOpenCanvasCard = vi.fn();
    const getCanvasStateSpy = vi
      .spyOn(loomProjectsApi, "getCanvasState")
      .mockResolvedValueOnce({
        revision: 1,
        state: {
          workbenchImages: [
            {
              id: "img-1",
              title: "一只狗",
              path: "",
              status: "generating",
              statusText: "正在生图…",
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        revision: 2,
        state: {
          workbenchImages: [
            { id: "img-1", title: "一只狗", path: "outputs/dog.png", status: "ready" },
          ],
        },
      });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <LoomCanvasNavigationProvider
            agentId="bot-chief"
            activeProjectId="proj-1"
            onOpenCanvasCard={onOpenCanvasCard}
          >
            <LoomCanvasCardInlinePreview
              cardRef={{ projectId: "proj-1", cardId: "img-1" }}
              label="一只狗"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const generatingCard = await vi.waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-testid="loom-canvas-inline-card"]');
      if (el?.dataset.cardStatus !== "generating") throw new Error("not generating");
      return el;
    });
    expect(generatingCard.textContent).toContain("正在生图…");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("loom:canvas-refresh-now", {
          detail: { projectId: "proj-1", nodeIds: ["img-1"] },
        }),
      );
    });

    const img = await vi.waitFor(() => {
      const el = container.querySelector<HTMLImageElement>("img");
      if (!el) throw new Error("image not ready");
      return el;
    });
    expect(getCanvasStateSpy).toHaveBeenCalledWith("bot-chief", "proj-1");
    expect(img.getAttribute("src")).toBe("/api/loom/files/agent/bot-chief/outputs/dog.png");

    // Click thumbnail/card opens lightbox dialog with borderless preview, download, and locate
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Preview 一只狗"]')?.click();
    });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector("img")?.getAttribute("src")).toBe(
      "/api/loom/files/agent/bot-chief/outputs/dog.png",
    );
    const downloadLink = dialog?.querySelector<HTMLAnchorElement>("a[download]");
    expect(downloadLink?.getAttribute("href")).toBe(
      "/api/loom/files/agent/bot-chief/outputs/dog.png",
    );

    // Click "View on canvas" inside lightbox calls onOpenCanvasCard
    const locateButton = [...dialog!.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("View on canvas"),
    );
    act(() => locateButton?.click());
    expect(onOpenCanvasCard).toHaveBeenCalledWith({ projectId: "proj-1", cardId: "img-1" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // Click card right "Canvas" button calls onOpenCanvasCard directly without opening lightbox
    const cardCanvasBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent?.trim() === "Canvas",
    );
    expect(cardCanvasBtn).toBeTruthy();
    act(() => cardCanvasBtn?.click());
    expect(onOpenCanvasCard).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("humanizes noisy CLI/provider failure reasons and renders a calm failed card", async () => {
    expect(humanizeCanvasCardError("Codex CLI 生图退出码 null: Reading...")).toBe(
      "Generation timed out. Retry on canvas.",
    );
    expect(humanizeCanvasCardError("429 Too Many Requests")).toBe(
      "Rate limit or quota exceeded. Try again later.",
    );
    expect(humanizeCanvasCardError("401 Unauthorized")).toBe(
      "Provider not signed in or invalid credentials",
    );

    const onOpenCanvasCard = vi.fn();
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValueOnce({
      revision: 1,
      state: {
        workbenchImages: [
          {
            id: "img-fail",
            title: "一只猫",
            path: "",
            status: "failed",
            error: "Codex CLI 生图退出码 null: Reading prompt...",
          },
        ],
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <LoomCanvasNavigationProvider
            agentId="bot-chief"
            activeProjectId="proj-1"
            onOpenCanvasCard={onOpenCanvasCard}
          >
            <LoomCanvasCardInlinePreview
              cardRef={{ projectId: "proj-1", cardId: "img-fail" }}
              label="一只猫"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );
    const failedCard = await vi.waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-testid="loom-canvas-inline-card"]');
      if (el?.dataset.cardStatus !== "failed") throw new Error("not failed");
      return el;
    });
    expect(failedCard.textContent).toContain("Generation timed out. Retry on canvas.");
    expect(failedCard.textContent).toContain("Regenerate");
    expect(failedCard.textContent).not.toContain("生成失败");
    expect(failedCard.getAttribute("title")).toBe("Codex CLI 生图退出码 null: Reading prompt...");

    const retryBtn = [...failedCard.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Regenerate"),
    );
    act(() => retryBtn?.click());
    expect(onOpenCanvasCard).toHaveBeenCalledWith({ projectId: "proj-1", cardId: "img-fail" });
  });

  it("invokes onRetryCanvasCard directly when provided and shows deleted state with restore for missing chat cards", async () => {
    const onOpenCanvasCard = vi.fn();
    const onRetryCanvasCard = vi.fn();
    const onRestoreCanvasCard = vi.fn().mockResolvedValue(true);

    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 2,
      state: {
        workbenchImages: [
          {
            id: "img-fail-direct",
            title: "海报草稿",
            path: "",
            status: "failed",
            error: "429 Too Many Requests",
          },
        ],
        workbenchBasicNodes: [
          {
            id: "tbl-1",
            kind: "table",
            title: "销售汇总",
            tableData: {
              columns: ["地区", "销售额"],
              rows: [
                ["华东", "100"],
                ["华南", "80"],
              ],
            },
          },
          {
            id: "pdf-1",
            kind: "text",
            title: "产品手册.pdf",
            projectFilePath: "chat-sync/outputs/pdf-1.pdf",
            sourceMime: "application/pdf",
          },
        ],
      },
    });

    const tablePreview = resolveCanvasCardPreview(
      {
        workbenchBasicNodes: [
          {
            id: "tbl-1",
            kind: "table",
            title: "销售汇总",
            tableData: { columns: ["地区", "销售额"], rows: [["华东", "100"]] },
          },
          {
            id: "chart-1",
            kind: "chart",
            title: "趋势图",
          },
          {
            id: "audio-1",
            kind: "audio",
            title: "配音.mp3",
          },
          {
            id: "pdf-1",
            kind: "text",
            title: "产品手册",
            projectFilePath: "docs/guide.pdf",
            sourceMime: "application/pdf",
          },
        ],
      },
      "tbl-1",
      "bot-chief",
    );
    expect(tablePreview).toMatchObject({ kind: "table", snippet: "1 rows · 2 cols" });
    expect(
      resolveCanvasCardPreview(
        { workbenchBasicNodes: [{ id: "pdf-1", kind: "text", sourceMime: "application/pdf" }] },
        "pdf-1",
        "bot-chief",
      ),
    ).toMatchObject({ kind: "text", snippet: "PDF document" });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <LoomCanvasNavigationProvider
            agentId="bot-chief"
            activeProjectId="proj-1"
            onOpenCanvasCard={onOpenCanvasCard}
            onRetryCanvasCard={onRetryCanvasCard}
            onRestoreCanvasCard={onRestoreCanvasCard}
          >
            <div>
              <LoomCanvasCardInlinePreview
                cardRef={{ projectId: "proj-1", cardId: "img-fail-direct" }}
                label="海报草稿"
              />
              <LoomCanvasCardInlinePreview
                cardRef={{ projectId: "proj-1", cardId: "chat-text-deleted-1" }}
                label="已删文档"
              />
            </div>
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const cards = await vi.waitFor(() => {
      const els = [
        ...container.querySelectorAll<HTMLElement>('[data-testid="loom-canvas-inline-card"]'),
      ];
      if (els.length < 2) throw new Error("waiting for cards");
      return els;
    });

    const failedCard = cards.find((el) => el.dataset.cardStatus === "failed")!;
    const retryBtn = [...failedCard.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Regenerate"),
    );
    await act(async () => {
      retryBtn?.click();
    });
    expect(onRetryCanvasCard).toHaveBeenCalledWith({
      projectId: "proj-1",
      cardId: "img-fail-direct",
      title: "海报草稿",
      kind: "image",
    });

    const deletedCard = cards.find((el) => el.dataset.cardStatus === "deleted")!;
    expect(deletedCard.textContent).toContain("Removed from canvas");
    const restoreBtn = [...deletedCard.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Restore to canvas"),
    );
    await act(async () => {
      restoreBtn?.click();
    });
    expect(onRestoreCanvasCard).toHaveBeenCalledWith({
      projectId: "proj-1",
      cardId: "chat-text-deleted-1",
    });
  });

  it("localizes known default Chinese generating status strings", async () => {
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValueOnce({
      revision: 1,
      state: {
        workbenchBasicNodes: [
          {
            id: "page-gen-1",
            kind: "page",
            format: "webpage",
            title: "Landing Page",
            status: "generating",
            statusText: "正在设计网页…",
          },
        ],
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <LoomCanvasNavigationProvider
            agentId="bot-chief"
            activeProjectId="proj-1"
            onOpenCanvasCard={undefined}
          >
            <LoomCanvasCardInlinePreview
              cardRef={{ projectId: "proj-1", cardId: "page-gen-1" }}
              label="Landing Page"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const card = await vi.waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-testid="loom-canvas-inline-card"]');
      if (el?.dataset.cardStatus !== "generating") throw new Error("not generating");
      return el;
    });
    expect(card.textContent).toContain("Designing webpage…");
  });

  it("backfills live thumbnail for ready webpage and presentation cards via desktop bridge", async () => {
    const captureHtml = vi.fn().mockResolvedValue({
      ok: true,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    });
    (window as unknown as { odbDesktop?: unknown }).odbDesktop = {
      thumbnail: { captureHtml },
    };
    const originalIo = globalThis.IntersectionObserver;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private readonly cb: IntersectionObserverCallback;
        constructor(cb: IntersectionObserverCallback) {
          this.cb = cb;
        }
        observe(target: Element) {
          this.cb(
            [{ isIntersecting: true, target } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return [];
        }
      },
    );
    try {
      vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValueOnce({
        revision: 2,
        state: {
          workbenchBasicNodes: [
            {
              id: "ppt-ready-1",
              kind: "page",
              artifactFormat: "presentation",
              title: "慢屿咖啡 PPT",
              projectFilePath: "outputs/presentations/slow-isle.html",
              updatedAt: 123456,
            },
          ],
        },
      });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <LoomCanvasNavigationProvider
              agentId="bot-chief"
              activeProjectId="proj-1"
              onOpenCanvasCard={vi.fn()}
            >
              <LoomCanvasCardInlinePreview
                cardRef={{ projectId: "proj-1", cardId: "ppt-ready-1" }}
                label="慢屿咖啡 PPT"
              />
            </LoomCanvasNavigationProvider>
          </QueryClientProvider>,
        ),
      );

      const img = await vi.waitFor(() => {
        const el = container.querySelector<HTMLImageElement>(
          'img[src="data:image/png;base64,iVBORw0KGgo="]',
        );
        if (!el) throw new Error("waiting for backfilled thumbnail img");
        return el;
      });
      expect(img).toBeTruthy();
      expect(captureHtml).toHaveBeenCalledWith(
        expect.objectContaining({
          isPresentation: true,
        }),
      );
      const card = container.querySelector<HTMLElement>('[data-testid="loom-canvas-inline-card"]');
      expect(card?.dataset.cardKind).toBe("presentation");
    } finally {
      delete (window as unknown as { odbDesktop?: unknown }).odbDesktop;
      if (originalIo) vi.stubGlobal("IntersectionObserver", originalIo);
      else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
  });

  it("falls back to server-rendered hero thumbnail for webpage cards when desktop bridge is absent", async () => {
    const originalIo = globalThis.IntersectionObserver;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private cb: IntersectionObserverCallback;
        constructor(cb: IntersectionObserverCallback) {
          this.cb = cb;
        }
        observe() {
          this.cb(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
        disconnect() {}
      },
    );
    try {
      vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
        revision: 1,
        state: {
          workbenchBasicNodes: [
            {
              id: "web-ready-browser",
              kind: "page",
              artifactFormat: "webpage",
              title: "AI 发展史",
              projectFilePath: "outputs/pages/ai-history.html",
              updatedAt: 987654,
            },
          ],
        },
      });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <LoomCanvasNavigationProvider
              agentId="bot-chief"
              activeProjectId="proj-1"
              onOpenCanvasCard={vi.fn()}
            >
              <LoomCanvasCardInlinePreview
                cardRef={{ projectId: "proj-1", cardId: "web-ready-browser" }}
                label="AI 发展史"
              />
            </LoomCanvasNavigationProvider>
          </QueryClientProvider>,
        ),
      );

      const img = await vi.waitFor(() => {
        const el = container.querySelector<HTMLImageElement>(
          'img[src="/api/loom/agents/bot-chief/thumbnails/render?path=outputs%2Fpages%2Fai-history.html&mode=hero&w=1280&rev=987654"]',
        );
        if (!el) throw new Error("waiting for server-rendered webpage thumbnail");
        return el;
      });
      expect(img).toBeTruthy();
    } finally {
      if (originalIo) vi.stubGlobal("IntersectionObserver", originalIo);
      else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
  });

  it("resolves first rendered shot thumbnail for storyboard inline cards", () => {
    const state = {
      workbenchBasicNodes: [
        {
          id: "sb-with-shot",
          kind: "storyboard",
          title: "品牌短片分镜",
          storyboardShots: [
            { id: "shot-1", imagePath: "outputs/images/shot-1.png" },
            { id: "shot-2" },
          ],
        },
      ],
    };
    expect(resolveCanvasCardPreview(state, "sb-with-shot", "bot-1")).toMatchObject({
      kind: "storyboard",
      thumbnailUrl: "/api/loom/files/agent/bot-1/outputs/images/shot-1.png",
    });
  });
});
