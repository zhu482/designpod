import type { ConnectedModelChoice } from "@designpod/core";
import { describe, expect, it } from "vitest";
import { resolveWorkflowModelDisplay } from "./LoomWorkflowModelPopover";

const CONNECTED: ConnectedModelChoice[] = [
  {
    key: "google::gemini-4-hydrogen",
    provider: "google",
    modelId: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    modelLabel: "Gemini 4 Hydrogen",
    providerLabel: "Google",
    images: true,
  },
  {
    key: "anthropic::claude-sonnet-4-6",
    provider: "anthropic",
    modelId: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    modelLabel: "Claude Sonnet 4.6",
    providerLabel: "Anthropic",
    images: true,
  },
];

describe("resolveWorkflowModelDisplay", () => {
  it("shows the user's current default model when a card has no explicit override", () => {
    const res = resolveWorkflowModelDisplay(CONNECTED, "", {
      defaultModelKey: "google::gemini-4-hydrogen",
      modelsLoaded: true,
    });
    expect(res.isDefault).toBe(true);
    expect(res.fellBackFromDeleted).toBe(false);
    expect(res.label).toBe("Gemini 4 Hydrogen");
    expect(res.mark).toBeDefined();
  });

  it("remembers a card's pinned model while that model remains connected", () => {
    const res = resolveWorkflowModelDisplay(CONNECTED, "anthropic::claude-sonnet-4-6", {
      defaultModelKey: "google::gemini-4-hydrogen",
      modelsLoaded: true,
    });
    expect(res.isDefault).toBe(false);
    expect(res.fellBackFromDeleted).toBe(false);
    expect(res.label).toBe("Claude Sonnet 4.6");
  });

  it("falls back to the current default model when the card's previously remembered model was deleted", () => {
    const res = resolveWorkflowModelDisplay(CONNECTED, "grok-cli::grok-4.7-build-fast", {
      defaultModelKey: "google::gemini-4-hydrogen",
      modelsLoaded: true,
    });
    expect(res.isDefault).toBe(true);
    expect(res.fellBackFromDeleted).toBe(true);
    expect(res.label).toBe("Gemini 4 Hydrogen");
    expect(res.mark).toBeDefined();
  });
});
