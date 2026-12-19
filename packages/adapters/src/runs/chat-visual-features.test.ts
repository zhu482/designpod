import { describe, expect, it } from "vitest";
import { buildDesignPodStudioSystemPrompt } from "./assembly/run-instructions.prompt.js";
import {
  isAskOutlineBackendEnabled,
  isStreamingDiagramBackendEnabled,
} from "./chat-visual-features.js";

describe("chat-visual-features backend gates", () => {
  it("defaults both modular capabilities on when env is unset", () => {
    expect(isAskOutlineBackendEnabled({})).toBe(true);
    expect(isStreamingDiagramBackendEnabled({})).toBe(true);
  });

  it("cleanly disables ask-outline or streaming-diagram independently via env", () => {
    expect(isAskOutlineBackendEnabled({ DESIGNPOD_DISABLE_CHAT_FEATURES: "ask-outline" })).toBe(
      false,
    );
    expect(
      isStreamingDiagramBackendEnabled({ DESIGNPOD_DISABLE_CHAT_FEATURES: "ask-outline" }),
    ).toBe(true);

    expect(
      isStreamingDiagramBackendEnabled({ DESIGNPOD_DISABLE_CHAT_FEATURES: "streaming-diagram" }),
    ).toBe(false);
    expect(
      isAskOutlineBackendEnabled({ DESIGNPOD_DISABLE_CHAT_FEATURES: "streaming-diagram" }),
    ).toBe(true);

    const bothOff = { DESIGNPOD_DISABLE_CHAT_FEATURES: " ask-outline , streaming-diagram " };
    expect(isAskOutlineBackendEnabled(bothOff)).toBe(false);
    expect(isStreamingDiagramBackendEnabled(bothOff)).toBe(false);
  });

  it("strips outline and streaming diagram guidance cleanly from system prompt when disabled", () => {
    const enabled = buildDesignPodStudioSystemPrompt({
      askOutline: true,
      streamingDiagram: true,
    });
    expect(enabled).toContain("ask_user({ question, outline:");
    expect(enabled).toContain('Diagram("architecture"|"flow"');

    const disabled = buildDesignPodStudioSystemPrompt({
      askOutline: false,
      streamingDiagram: false,
    });
    expect(disabled).not.toContain("ask_user({ question, outline:");
    expect(disabled).not.toContain('Diagram("architecture"|"flow"');
  });
});
