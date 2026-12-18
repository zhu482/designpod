// @vitest-environment jsdom

import type {
  DesignPreflightPayload,
  OpenUiAuditComparePayload,
  OpenUiInspirationWallPayload,
  OpenUiOutlineEditorPayload,
  OpenUiQuickTweakPayload,
} from "@designpod/core/openui";
import {
  buildAuditCompareOpenUi,
  buildInspirationWallOpenUi,
  buildOutlineEditorOpenUi,
  buildQuickTweakOpenUi,
  buildWebpagePreflightOpenUi,
} from "@designpod/core/openui";
import { deferred } from "@designpod/core/test-async";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loomCanvasAiApi } from "../../lib/loom/loom-api-client";
import type { OpenUiBlock } from "./OpenUiBlockCard";
import { OpenUiBlockCard } from "./OpenUiBlockCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

i18n.load("en", {});
i18n.activate("en");

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@lingui/core/macro", () => ({
  t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
}));

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomCanvasAiApi: {
    startGenerateArtifactJob: vi.fn(),
    recordPreflightState: vi.fn(),
  },
}));

const SAMPLE_PAYLOAD: DesignPreflightPayload = {
  schema: "designpod.preflight.v1",
  heading: "Confirm visual direction before generating",
  channel: "website",
  defaultDirectionId: "ds-mist",
  defaultViewport: "desktop",
  defaultTone: "light",
  directions: [
    {
      id: "ds-mist",
      name: "Ethereal Mist",
      source: "official",
      subtitle: "Inter · Light",
      palette: ["#F5F5F7", "#FFFFFF", "#141518"],
      tone: "light",
      recommended: true,
    },
    {
      id: "ds-obsidian",
      name: "Obsidian Grid",
      source: "custom",
      subtitle: "Space Grotesk · Dark",
      palette: ["#121316", "#1F2229", "#F5F5F7"],
      tone: "dark",
    },
  ],
  assets: [
    {
      id: "asset-logo",
      title: "Studio Logo",
      kind: "image",
      selectedByDefault: true,
    },
  ],
  execution: {
    agentId: "bot-1",
    projectId: "proj-1",
    outputPath: "outputs/pages/studio-home.html",
    prompt: "Build a design studio homepage",
    title: "Studio Home",
    channel: "website",
  },
};

function makeOpenUiBlock(overrides: Partial<OpenUiBlock> = {}): OpenUiBlock {
  return {
    kind: "openui",
    source: buildWebpagePreflightOpenUi(SAMPLE_PAYLOAD),
    data: SAMPLE_PAYLOAD as unknown as Record<string, unknown>,
    status: "pending",
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

function mountCard(block: OpenUiBlock, messageId = "msg-1") {
  const queryClient = new QueryClient();
  act(() => {
    root.render(
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <OpenUiBlockCard block={block} messageId={messageId} />
        </QueryClientProvider>
      </I18nProvider>,
    );
  });
}

function findButtonByText(text: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes(text),
  );
  if (!match) throw new Error(`Button containing "${text}" not found`);
  return match;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe("OpenUiBlockCard", () => {
  it("renders direction options, switches direction, and dispatches directly with locked designSystemId", async () => {
    vi.mocked(loomCanvasAiApi.startGenerateArtifactJob).mockResolvedValue({
      job: {
        id: "job-1",
        agentId: "bot-1",
        cardId: "card-99",
        format: "html",
        outputPath: "outputs/pages/studio-home.html",
        status: "running",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    vi.mocked(loomCanvasAiApi.recordPreflightState).mockResolvedValue({
      ok: true,
      persisted: true,
    });

    mountCard(makeOpenUiBlock());

    expect(container.querySelector('[data-testid="openui-preflight-card"]')).not.toBeNull();
    expect(container.textContent).toContain("Ethereal Mist");
    expect(container.textContent).toContain("Obsidian Grid");

    // Switch to the second direction (automatically switches tone to Dark)
    act(() => {
      findButtonByText("Obsidian Grid").click();
    });
    act(() => {
      findButtonByText("Generate with direction").click();
    });

    await vi.waitFor(() => {
      expect(loomCanvasAiApi.startGenerateArtifactJob).toHaveBeenCalledTimes(1);
    });
    expect(loomCanvasAiApi.startGenerateArtifactJob).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "bot-1",
        designSystemId: "ds-obsidian",
        projectId: "proj-1",
        outputPath: "outputs/pages/studio-home.html",
        prompt: expect.stringContaining("Color polarity: dark theme."),
      }),
    );

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="openui-preflight-receipt"]')).not.toBeNull();
    });
    expect(loomCanvasAiApi.recordPreflightState).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "bot-1",
        messageId: "msg-1",
        status: "submitted",
        resultCardId: "card-99",
      }),
    );
  });

  it("persists dismissed state when the user clicks Skip", async () => {
    vi.mocked(loomCanvasAiApi.recordPreflightState).mockResolvedValue({
      ok: true,
      persisted: true,
    });

    mountCard(makeOpenUiBlock());
    act(() => {
      findButtonByText("Skip").click();
    });

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="openui-preflight-receipt"]')).not.toBeNull();
    });
    expect(loomCanvasAiApi.startGenerateArtifactJob).not.toHaveBeenCalled();
    expect(loomCanvasAiApi.recordPreflightState).toHaveBeenCalledWith(
      expect.objectContaining({
        messageId: "msg-1",
        status: "dismissed",
      }),
    );
  });

  it("prevents duplicate canvas jobs when user rapidly clicks Generate 5 times", async () => {
    const jobDeferred = deferred<{
      job: {
        id: string;
        agentId: string;
        cardId: string;
        format: "html";
        outputPath: string;
        status: "running";
        createdAt: string;
        updatedAt: string;
      };
    }>();
    vi.mocked(loomCanvasAiApi.startGenerateArtifactJob).mockReturnValue(jobDeferred.promise);
    vi.mocked(loomCanvasAiApi.recordPreflightState).mockResolvedValue({
      ok: true,
      persisted: true,
    });

    mountCard(makeOpenUiBlock());
    const btn = findButtonByText("Generate with direction");
    act(() => {
      for (let i = 0; i < 5; i++) btn.click();
    });

    expect(loomCanvasAiApi.startGenerateArtifactJob).toHaveBeenCalledTimes(1);
    act(() => {
      jobDeferred.resolve({
        job: {
          id: "job-dedup",
          agentId: "bot-1",
          cardId: "card-dedup",
          format: "html",
          outputPath: "outputs/pages/studio-home.html",
          status: "running",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      });
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="openui-preflight-receipt"]')).not.toBeNull();
    });
  });

  it("renders all 4 companion OpenUI cards (Inspiration Wall, Audit Compare, Quick Tweak, Outline Editor)", () => {
    const insPayload: OpenUiInspirationWallPayload = {
      schema: "designpod.inspiration-wall.v1",
      heading: "Pick inspiration",
      agentId: "bot-1",
      items: [
        {
          id: "i1",
          title: "Mist Ref",
          tag: "Minimal",
          tone: "light",
          kind: "inspiration",
          selectedByDefault: true,
        },
        { id: "i2", title: "Noir Ref", tag: "Dark", tone: "dark", kind: "design-system" },
      ],
    };
    mountCard({
      kind: "openui",
      source: buildInspirationWallOpenUi(insPayload),
      data: insPayload as unknown as Record<string, unknown>,
    });
    expect(container.querySelector('[data-testid="openui-inspiration-card"]')).not.toBeNull();

    const auditPayload: OpenUiAuditComparePayload = {
      schema: "designpod.audit-compare.v1",
      heading: "Audit results",
      agentId: "bot-1",
      defaultWinnerId: "v2",
      versions: [
        { id: "v1", label: "Version A", score: 82 },
        { id: "v2", label: "Version B", score: 94, recommended: true },
      ],
      issues: [
        {
          id: "q1",
          title: "Contrast too low",
          category: "Contrast",
          severity: "high",
          selectedByDefault: true,
        },
      ],
    };
    mountCard({
      kind: "openui",
      source: buildAuditCompareOpenUi(auditPayload),
      data: auditPayload as unknown as Record<string, unknown>,
    });
    expect(container.querySelector('[data-testid="openui-audit-card"]')).not.toBeNull();

    const tweakPayload: OpenUiQuickTweakPayload = {
      schema: "designpod.quick-tweak.v1",
      title: "Studio Home",
      kindLabel: "Webpage",
      agentId: "bot-1",
      outputPath: "outputs/pages/home.html",
      prompt: "Studio home",
      defaultTone: "light",
      defaultAccent: "#141518",
      accents: ["#141518", "#2563EB"],
      defaultRatio: "16:9",
      ratios: ["16:9", "3:4"],
    };
    mountCard({
      kind: "openui",
      source: buildQuickTweakOpenUi(tweakPayload),
      data: tweakPayload as unknown as Record<string, unknown>,
    });
    expect(container.querySelector('[data-testid="openui-tweak-card"]')).not.toBeNull();

    const outlinePayload: OpenUiOutlineEditorPayload = {
      schema: "designpod.outline-editor.v1",
      heading: "Confirm outline",
      format: "presentation",
      agentId: "bot-1",
      outputPath: "outputs/presentations/deck.html",
      prompt: "Pitch deck",
      title: "Pitch Deck",
      slides: [
        { id: "s1", title: "Cover", enabled: true },
        { id: "s2", title: "Problem", enabled: true },
      ],
    };
    mountCard({
      kind: "openui",
      source: buildOutlineEditorOpenUi(outlinePayload),
      data: outlinePayload as unknown as Record<string, unknown>,
    });
    expect(container.querySelector('[data-testid="openui-outline-card"]')).not.toBeNull();
  });

  it("degrades calmly to a fallback card on unknown or malformed OpenUI blocks", () => {
    mountCard({
      kind: "openui",
      source: 'root = UnknownFutureCard("x")',
      summary: "Future widget summary",
    });
    expect(container.querySelector('[data-testid="openui-fallback-card"]')?.textContent).toContain(
      "Future widget summary",
    );
  });
});
