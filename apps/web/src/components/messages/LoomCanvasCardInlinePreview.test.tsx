// @vitest-environment jsdom

import { DESIGNPOD_REASONING_SAVED_EVENT } from "@designpod/canvas-host/html-thumbnail";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loomProjectsApi } from "../../lib/loom/loom-api-client";
import { LoomCanvasNavigationProvider } from "../../lib/loom/loom-canvas-navigation";
import { DESIGNPOD_QUERY_KEYS } from "../../lib/loom/loom-query-keys";
import { CanvasCardRefLightbox } from "./canvas-card/CanvasCardLightboxes";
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
          storyboard: {
            version: 1,
            aspectRatio: "9:16",
            shots: [{ id: "1" }, { id: "2" }, { id: "3" }],
          },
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
          storyboard: {
            version: 1,
            aspectRatio: "16:9",
            shots: [
              {
                id: "shot-1",
                imageNodeId: "sb-shot-img-1",
                selectedImagePath: "outputs/images/shot-1.png",
              },
              { id: "shot-2" },
            ],
          },
        },
        {
          id: "sb-with-linked-img",
          kind: "storyboard",
          title: "关联图片分镜",
          storyboard: {
            version: 1,
            aspectRatio: "3:4",
            shots: [{ id: "shot-a", imageNodeId: "sb-shot-img-a" }],
          },
        },
      ],
      workbenchImages: [
        { id: "img-row-1", sourceInstanceId: "sb-shot-img-a", path: "outputs/images/shot-a.png" },
      ],
    };
    expect(resolveCanvasCardPreview(state, "sb-with-shot", "bot-1")).toMatchObject({
      kind: "storyboard",
      aspectRatio: "16:9",
      snippet: "2 shots",
      thumbnailUrl: "/api/loom/files/agent/bot-1/outputs/images/shot-1.png",
    });
    expect(resolveCanvasCardPreview(state, "sb-with-linked-img", "bot-1")).toMatchObject({
      kind: "storyboard",
      aspectRatio: "3:4",
      snippet: "1 shots",
      thumbnailUrl: "/api/loom/files/agent/bot-1/outputs/images/shot-a.png",
    });
  });

  it("renders a full-width whiteboard diagram preview card with lightbox zoom and canvas locate", async () => {
    const onOpenCanvasCard = vi.fn();
    const boardJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "2026 年终述职逻辑图",
      updatedAt: "2026-12-18T12:00:00.000Z",
      children: [
        {
          id: "n1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [80, 80],
            [240, 140],
          ],
          fill: "#ffffff",
          strokeColor: "#18181b",
          text: { children: [{ text: "底层方法支撑" }] },
        },
        {
          id: "a1",
          type: "arrow-line",
          strokeColor: "#78716c",
          points: [
            [240, 110],
            [320, 110],
          ],
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 1,
        connectors: 1,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 3,
      state: {
        workbenchBasicNodes: [
          {
            id: "sketch-1",
            kind: "sketch",
            title: "2026 年终述职逻辑图",
            projectFilePath: "outputs/whiteboards/review.reasoning.json",
            updatedAt: "2026-12-18T12:00:00.000Z",
          },
        ],
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(boardJson, { status: 200, headers: { "content-type": "application/json" } }),
    );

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
              cardRef={{ projectId: "proj-1", cardId: "sketch-1" }}
              label="2026 年终述职逻辑图"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const img = await vi.waitFor(() => {
      const el = container.querySelector<HTMLImageElement>("img");
      if (!el?.getAttribute("src")?.startsWith("data:image/svg+xml")) {
        throw new Error("waiting for whiteboard vector SVG preview");
      }
      return el;
    });
    expect(img).toBeTruthy();

    const card = container.querySelector<HTMLElement>('[data-testid="loom-canvas-inline-card"]');
    expect(card?.dataset.cardKind).toBe("sketch");
    expect(card?.textContent).toContain("2026 年终述职逻辑图");

    // Clicking the preview stage opens WhiteboardLightbox with white paper stage and zoom controls
    act(() => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Preview 2026 年终述职逻辑图"]')
        ?.click();
    });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const stage = dialog?.querySelector<HTMLElement>(
      '[data-testid="loom-whiteboard-lightbox-stage"]',
    );
    expect(stage?.className).toContain("bg-white");
    expect(dialog?.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(dialog?.querySelector<HTMLAnchorElement>("a[download]")?.getAttribute("download")).toBe(
      "2026 年终述职逻辑图.svg",
    );

    const readout = dialog?.querySelector<HTMLButtonElement>(
      '[data-testid="loom-whiteboard-lightbox-zoom-readout"]',
    );
    expect(readout?.textContent).toBe("100%");
    act(() => {
      dialog?.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')?.click();
    });
    expect(readout?.textContent).toBe("125%");
    act(() => {
      dialog?.querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')?.click();
    });
    expect(readout?.textContent).toBe("100%");
    act(() => {
      stage?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(readout?.textContent).toBe("180%");
    const fitButton = [...dialog!.querySelectorAll("button")].find(
      (btn) => btn.textContent?.trim() === "Fit to view",
    );
    act(() => fitButton?.click());
    expect(readout?.textContent).toBe("100%");

    // Close dialog via View on canvas
    const locateButton = [...dialog!.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("View on canvas"),
    );
    act(() => locateButton?.click());
    expect(onOpenCanvasCard).toHaveBeenCalledWith({ projectId: "proj-1", cardId: "sketch-1" });
  });

  it("refreshes chat whiteboard preview on manual editor save and clears when emptied", async () => {
    const boardPath = "outputs/whiteboards/review.reasoning.json";
    let currentBoardJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "手动编辑白板",
      updatedAt: "2026-12-18T12:00:00.000Z",
      previewPngPath: ".loom/reasoning-cache/review.png",
      children: [
        {
          id: "n1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [80, 80],
            [240, 140],
          ],
          text: { children: [{ text: "旧内容" }] },
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 1,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 3,
      state: {
        workbenchBasicNodes: [
          {
            id: "sketch-edit",
            kind: "sketch",
            title: "手动编辑白板",
            projectFilePath: boardPath,
            previewPngPath: ".loom/reasoning-cache/review.png",
          },
        ],
      },
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(currentBoardJson, {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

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
              cardRef={{ projectId: "proj-1", cardId: "sketch-edit" }}
              label="手动编辑白板"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const initialImg = await vi.waitFor(() => {
      const el = container.querySelector<HTMLImageElement>("img");
      if (!el?.getAttribute("src")?.includes("?rev=")) {
        throw new Error("waiting for cache-busted png preview");
      }
      return el;
    });
    const initialSrc = initialImg.getAttribute("src")!;

    // 1. User manually edits whiteboard in PlaitWhiteboard and saves a new PNG
    currentBoardJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "手动编辑白板",
      updatedAt: "2026-12-18T12:05:00.000Z",
      previewPngPath: ".loom/reasoning-cache/review.png",
      children: [
        {
          id: "n1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [80, 80],
            [240, 140],
          ],
          text: { children: [{ text: "新内容" }] },
        },
        {
          id: "n2",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [300, 80],
            [440, 140],
          ],
          text: { children: [{ text: "新增节点" }] },
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 2,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DESIGNPOD_REASONING_SAVED_EVENT, {
          detail: {
            agentId: "bot-chief",
            path: boardPath,
            previewPngPath: ".loom/reasoning-cache/review.png",
            previewUpdated: true,
            previewCleared: false,
            isEmpty: false,
            aiContextPath: ".loom/reasoning-cache/review.md",
            updatedAt: "2026-12-18T12:05:00.000Z",
            stats: {
              notes: 0,
              mindmaps: 0,
              shapes: 2,
              connectors: 0,
              frames: 0,
              links: 0,
              attachments: 0,
              drawings: 0,
            },
          },
        }),
      );
    });

    await vi.waitFor(() => {
      const nextSrc = container.querySelector<HTMLImageElement>("img")?.getAttribute("src");
      expect(nextSrc).toBeTruthy();
      expect(nextSrc).not.toBe(initialSrc);
    });

    // 2. User clears all elements inside PlaitWhiteboard -> chat card must drop stale preview
    currentBoardJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "手动编辑白板",
      updatedAt: "2026-12-18T12:06:00.000Z",
      children: [],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 0,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DESIGNPOD_REASONING_SAVED_EVENT, {
          detail: {
            agentId: "bot-chief",
            path: boardPath,
            previewPngPath: "",
            previewUpdated: false,
            previewCleared: true,
            isEmpty: true,
            aiContextPath: ".loom/reasoning-cache/review.md",
            updatedAt: "2026-12-18T12:06:00.000Z",
            stats: {
              notes: 0,
              mindmaps: 0,
              shapes: 0,
              connectors: 0,
              frames: 0,
              links: 0,
              attachments: 0,
              drawings: 0,
            },
          },
        }),
      );
    });

    await vi.waitFor(() => {
      expect(container.querySelector("img")).toBeNull();
    });
  });

  it("ignores loom:canvas-refresh-now events for other projects or unrelated nodeIds", async () => {
    const getCanvasStateSpy = vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 1,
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
            onOpenCanvasCard={vi.fn()}
          >
            <LoomCanvasCardInlinePreview
              cardRef={{ projectId: "proj-1", cardId: "img-1" }}
              label="一只狗"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    await vi.waitFor(() => {
      expect(getCanvasStateSpy).toHaveBeenCalledTimes(1);
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent("loom:canvas-refresh-now", {
          detail: { projectId: "proj-other", nodeIds: ["img-1"] },
        }),
      );
      window.dispatchEvent(
        new CustomEvent("loom:canvas-refresh-now", {
          detail: { projectId: "proj-1", nodeIds: ["img-other"] },
        }),
      );
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(getCanvasStateSpy).toHaveBeenCalledTimes(1);
  });

  it("opens webpage preview in lightweight lightbox with download while Canvas button still navigates", async () => {
    const onOpenCanvasCard = vi.fn();
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 1,
      state: {
        workbenchBasicNodes: [
          {
            id: "web-1",
            kind: "page",
            artifactFormat: "webpage",
            title: "AIR PULSE Landing",
            projectFilePath: "outputs/pages/air-pulse.html",
            updatedAt: 42,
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
              cardRef={{ projectId: "proj-1", cardId: "web-1" }}
              label="AIR PULSE Landing"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const previewBtn = await vi.waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Preview AIR PULSE Landing"]',
      );
      if (!btn) throw new Error("waiting for webpage preview button");
      return btn;
    });

    // Inline card exposes direct HTML download link
    const inlineDownload = container.querySelector<HTMLAnchorElement>("a[download]");
    expect(inlineDownload?.getAttribute("href")).toBe(
      "/api/loom/files/agent/bot-chief/outputs/pages/air-pulse.html",
    );

    // Clicking card preview opens lightweight lightbox without jumping to canvas
    act(() => previewBtn.click());
    expect(onOpenCanvasCard).not.toHaveBeenCalled();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const iframe = dialog?.querySelector<HTMLIFrameElement>(
      '[data-testid="loom-webpage-lightbox-stage"] iframe',
    );
    expect(iframe?.getAttribute("src")).toContain(
      "/api/loom/files/agent/bot-chief/outputs/pages/air-pulse.html",
    );

    // Clicking View on canvas inside lightbox closes dialog and navigates
    const locateButton = [...dialog!.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("View on canvas"),
    );
    act(() => locateButton?.click());
    expect(onOpenCanvasCard).toHaveBeenCalledWith({ projectId: "proj-1", cardId: "web-1" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("paginates multi-slide presentations inside the lightbox without inline pagination", async () => {
    const onOpenCanvasCard = vi.fn();
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 1,
      state: {
        workbenchBasicNodes: [
          {
            id: "ppt-2",
            kind: "page",
            artifactFormat: "presentation",
            title: "Launch Deck",
            projectFilePath: "outputs/presentations/launch.html",
            updatedAt: 100,
          },
        ],
      },
    });
    const deckHtml = `<!doctype html><html><head><style>.loom-slide{padding:24px}</style></head><body>
      <section class="loom-slide" data-loom-slide="1"><h1>Slide One</h1></section>
      <section class="loom-slide" data-loom-slide="2"><h1>Slide Two</h1></section>
    </body></html>`;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(deckHtml, { status: 200, headers: { "content-type": "text/html" } }),
    );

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
              cardRef={{ projectId: "proj-1", cardId: "ppt-2" }}
              label="Launch Deck"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const previewBtn = await vi.waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Preview Launch Deck"]',
      );
      if (!btn) throw new Error("waiting for presentation preview button");
      return btn;
    });

    // No pagination controls inside inline card
    expect(
      container.querySelector('[data-testid="loom-presentation-lightbox-counter"]'),
    ).toBeNull();

    // Open lightbox and verify slide counter + next slide button
    act(() => previewBtn.click());
    const counter = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-testid="loom-presentation-lightbox-counter"]',
      );
      if (!el) throw new Error("waiting for presentation slide counter");
      return el;
    });
    expect(counter.textContent?.trim()).toBe("1 / 2");
    const slideIframe = document.querySelector<HTMLIFrameElement>('[role="dialog"] iframe');
    expect(slideIframe?.getAttribute("srcdoc")).toContain("dp-slide-scaler");
    expect(slideIframe?.getAttribute("srcdoc")).toContain("overflow:hidden!important");

    const nextBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Next slide"]');
    act(() => nextBtn?.click());
    expect(counter.textContent?.trim()).toBe("2 / 2");
  });

  it("renders compact table preview inline and opens full multi-sheet table in lightbox", async () => {
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 1,
      state: {
        workbenchBasicNodes: [
          {
            id: "tbl-multi",
            kind: "table",
            title: "Launch Schedule",
            tableData: {
              columns: ["Phase", "Owner"],
              rows: [
                ["Teaser", "Design"],
                ["Launch", "Growth"],
              ],
              sheets: [
                { name: "Q1", columns: ["Phase", "Owner"], rows: [["Teaser", "Design"]] },
                { name: "Q2", columns: ["Phase", "Owner"], rows: [["Review", "Analytics"]] },
              ],
            },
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
              cardRef={{ projectId: "proj-1", cardId: "tbl-multi" }}
              label="Launch Schedule"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const previewBtn = await vi.waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Preview Launch Schedule"]',
      );
      if (!btn) throw new Error("waiting for table preview button");
      return btn;
    });
    expect(container.textContent).toContain("Teaser");

    act(() => previewBtn.click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Design");

    const q2Btn = [...dialog!.querySelectorAll("button")].find(
      (btn) => btn.textContent?.trim() === "Q2",
    );
    act(() => q2Btn?.click());
    expect(dialog?.textContent).toContain("Analytics");
  });

  it("renders zoomable WhiteboardLightbox (not raw JSON) for workflow whiteboard deliverables", async () => {
    const boardJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "Workflow Architecture",
      updatedAt: "2026-12-24T04:00:00.000Z",
      children: [
        {
          id: "n1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [40, 40],
            [200, 100],
          ],
          text: { children: [{ text: "Node A" }] },
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 1,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 1,
      state: {
        workbenchBasicNodes: [
          {
            id: "wb-wf-1",
            kind: "sketch",
            title: "Workflow Architecture",
            projectFilePath: "outputs/whiteboards/wf.reasoning.json",
          },
        ],
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(boardJson, { status: 200, headers: { "content-type": "application/json" } }),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <CanvasCardRefLightbox
            agentId="bot-chief"
            cardRef={{ projectId: "proj-1", cardId: "wb-wf-1" }}
            fallbackTitle="Workflow Architecture"
            kindLabel="Whiteboard"
            onOpenCanvas={vi.fn()}
            onClose={vi.fn()}
          />
        </QueryClientProvider>,
      ),
    );

    const stage = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-testid="loom-whiteboard-lightbox-stage"]',
      );
      if (!el) throw new Error("waiting for WhiteboardLightbox stage");
      return el;
    });
    expect(stage.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(document.body.textContent).not.toContain('"loom-whiteboard-v3"');
  });

  it("allows previewing a generating webpage draft and hot-refreshes iframe on loom:canvas-refresh-now", async () => {
    vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 1,
      state: {
        workbenchBasicNodes: [
          {
            id: "web-gen-draft",
            kind: "page",
            artifactFormat: "webpage",
            title: "AIR PULSE Draft",
            updatedAt: 10,
            generation: {
              status: "running",
              detail: "正在设计网页…",
              previewPath: "outputs/pages/air-draft.html",
            },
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
              cardRef={{ projectId: "proj-1", cardId: "web-gen-draft" }}
              label="AIR PULSE Draft"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    const previewBtn = await vi.waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Preview AIR PULSE Draft"]',
      );
      if (!btn) throw new Error("waiting for generating draft preview button");
      return btn;
    });

    act(() => previewBtn.click());
    const initialSrc = document
      .querySelector<HTMLIFrameElement>('[data-testid="loom-webpage-lightbox-stage"] iframe')
      ?.getAttribute("src");
    expect(initialSrc).toContain("outputs/pages/air-draft.html");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("loom:canvas-refresh-now", {
          detail: { projectId: "proj-1", nodeIds: ["web-gen-draft"] },
        }),
      );
    });

    await vi.waitFor(() => {
      const nextSrc = document
        .querySelector<HTMLIFrameElement>('[data-testid="loom-webpage-lightbox-stage"] iframe')
        ?.getAttribute("src");
      expect(nextSrc).toBeTruthy();
      expect(nextSrc).not.toBe(initialSrc);
    });
  });

  it("never reports 'Removed from canvas' when cached canvas state is null or fetch fails", async () => {
    vi.spyOn(loomProjectsApi, "getCanvasState").mockRejectedValue(
      new Error("Service connection temporarily interrupted (502)"),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Simulate a poisoned null entry in the shared cache.
    client.setQueryData(DESIGNPOD_QUERY_KEYS.canvasState("bot-chief", "proj-1", null), null);

    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <LoomCanvasNavigationProvider
            agentId="bot-chief"
            activeProjectId="proj-1"
            onOpenCanvasCard={vi.fn()}
          >
            <LoomCanvasCardInlinePreview
              cardRef={{ projectId: "proj-1", cardId: "basic-page-bbbf6b4d" }}
              label="苹果 50 年：从车库到空间计算"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    await vi.waitFor(() => {
      const chip = container.querySelector<HTMLButtonElement>(".rk-chat-canvas-chip");
      if (!chip) throw new Error("waiting for fallback chip");
      return chip;
    });
    expect(container.querySelector('[data-card-status="deleted"]')).toBeNull();
    expect(container.textContent).not.toContain("Removed from canvas");
  });

  it("verifies a stale pre-existing cache snapshot instead of falsely showing 'Removed from canvas'", async () => {
    const getCanvasStateSpy = vi.spyOn(loomProjectsApi, "getCanvasState").mockResolvedValue({
      revision: 4,
      state: {
        workbenchBasicNodes: [
          {
            id: "basic-page-bbbf6b4d",
            kind: "page",
            artifactFormat: "presentation",
            title: "苹果 50 年：从车库到空间计算",
            projectFilePath: "outputs/presentations/apple-50.html",
            artifact: { status: "ready" },
          },
        ],
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Pre-populate cache with an older snapshot (before this card existed) and a timestamp strictly older than mount.
    client.setQueryData(
      DESIGNPOD_QUERY_KEYS.canvasState("bot-chief", "proj-1", null),
      { revision: 1, state: { workbenchBasicNodes: [] } },
      { updatedAt: Date.now() - 5_000 },
    );

    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <LoomCanvasNavigationProvider
            agentId="bot-chief"
            activeProjectId="proj-1"
            onOpenCanvasCard={vi.fn()}
          >
            <LoomCanvasCardInlinePreview
              cardRef={{ projectId: "proj-1", cardId: "basic-page-bbbf6b4d" }}
              label="苹果 50 年：从车库到空间计算"
            />
          </LoomCanvasNavigationProvider>
        </QueryClientProvider>,
      ),
    );

    // Must never show deleted status while re-verifying; must settle into the real ready card.
    expect(container.querySelector('[data-card-status="deleted"]')).toBeNull();
    const readyCard = await vi.waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-testid="loom-canvas-inline-card"]');
      if (el?.dataset.cardStatus !== "ready") throw new Error("waiting for verified ready card");
      return el;
    });
    expect(readyCard.dataset.cardKind).toBe("presentation");
    expect(getCanvasStateSpy).toHaveBeenCalledTimes(1);
  });
});
