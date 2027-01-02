import { describe, expect, it } from "vitest";
import type { CanvasMediaSnapshot } from "../platform/media-catalog";
import { configuredCanvasModels } from "../platform/media-catalog";
import {
  buildAnnotationRegeneratePatch,
  buildAnnotationRegenerateTarget,
} from "./annotation-regenerate";
import {
  isVisualModelEnabled,
  normalizeVisualModelId,
  resolveDraftVisualModel,
  resolveImageEditVisualModel,
  visualModelToNativeMediaModel,
} from "./visual-model-routing";

const SAMPLE_CATALOG: CanvasMediaSnapshot = {
  ready: true,
  video: [],
  image: [
    {
      id: "codex-gpt2",
      label: "gpt-image-2 (Codex CLI)",
      provider: "codex",
      caps: ["t2i", "i2i"],
      imageCapabilities: { imageEdit: true, transparentBackground: true },
    },
    {
      id: "grok-cli-imagine",
      label: "Grok Imagine (Grok CLI)",
      provider: "grok-cli",
      caps: ["t2i", "i2i"],
      imageCapabilities: { imageEdit: true, transparentBackground: false },
    },
    {
      id: "doubao-seedream-3-0-t2i-250415",
      label: "Seedream 3.0",
      provider: "volcengine",
      caps: ["t2i"],
    },
  ],
};

describe("annotation-regenerate & visual model routing", () => {
  it("normalizes native codex-gpt-image-2 ID to canvas alias codex-gpt2", () => {
    expect(normalizeVisualModelId("codex-gpt-image-2")).toBe("codex-gpt2");
    expect(normalizeVisualModelId("  codex-gpt-image-2  ")).toBe("codex-gpt2");
    expect(isVisualModelEnabled("codex-gpt-image-2")).toBe(true);
    expect(visualModelToNativeMediaModel("codex-gpt-image-2")).toBe("codex-gpt-image-2");
  });

  it("resolves enabled image-edit model for native IDs, uploaded images, disabled models, and t2i-only models", () => {
    expect(resolveImageEditVisualModel("codex-gpt-image-2", SAMPLE_CATALOG)).toBe("codex-gpt2");
    expect(resolveImageEditVisualModel("grok-cli-imagine", SAMPLE_CATALOG)).toBe(
      "grok-cli-imagine",
    );
    expect(resolveImageEditVisualModel("upload", SAMPLE_CATALOG)).toBe("codex-gpt2");
    expect(resolveImageEditVisualModel("video-editor", SAMPLE_CATALOG)).toBe("codex-gpt2");
    expect(resolveImageEditVisualModel("gpt2", SAMPLE_CATALOG)).toBe("codex-gpt2");
    expect(resolveImageEditVisualModel("doubao-seedream-3-0-t2i-250415", SAMPLE_CATALOG)).toBe(
      "codex-gpt2",
    );

    const withDefaultGrok: CanvasMediaSnapshot = {
      ...SAMPLE_CATALOG,
      image: SAMPLE_CATALOG.image.map((item) => ({
        ...item,
        default: item.id === "grok-cli-imagine",
      })),
    };
    expect(resolveImageEditVisualModel("upload", withDefaultGrok)).toBe("grok-cli-imagine");
  });

  it("normalizes source model and honors resolved model override in buildAnnotationRegenerateTarget", () => {
    const patchFromNative = buildAnnotationRegeneratePatch(
      { model: "codex-gpt-image-2", ratio: "1:1", resolution: "2K" },
      { name: "dog-annotated.png", path: "uploads/dog-annotated.png" },
      "换成猫头",
    );
    expect(patchFromNative.models).toEqual(["codex-gpt2"]);

    const target = buildAnnotationRegenerateTarget({
      source: { id: "img-1", model: "upload", ratio: "1:1", resolution: "2K" },
      annotated: { name: "dog-annotated.png", path: "uploads/dog-annotated.png" },
      instruction: "换成猫头",
      model: "grok-cli-imagine",
      targetId: "visual-annotation-1",
      targetX: 500,
      targetY: 120,
      edgeId: "edge-1",
    });
    expect(target.draft.models).toEqual(["grok-cli-imagine"]);
    expect(target.draft.attachments).toHaveLength(1);
    expect(target.edge.source).toBe("img-1");
    expect(target.edge.target).toBe("visual-annotation-1");
  });

  it("deprioritizes degraded providers in catalog ordering and avoids picking degraded models for edits", () => {
    const snapshot = configuredCanvasModels(
      {
        providers: [
          { id: "nanobanana", integrated: true, capabilities: ["image"] },
          { id: "codex", integrated: true, capabilities: ["image"] },
          { id: "grok-cli", integrated: true, capabilities: ["image"] },
        ],
        image: [
          {
            id: "gemini-3.1-flash-image-preview",
            label: "Nano Banana 2",
            provider: "nanobanana",
            transport: "api",
            caps: ["t2i", "i2i"],
            imageCapabilities: { imageEdit: true },
          },
          {
            id: "codex-gpt-image-2",
            label: "gpt-image-2 (Codex CLI)",
            provider: "codex",
            transport: "cli",
            caps: ["t2i", "i2i"],
            imageCapabilities: { imageEdit: true, transparentBackground: true },
          },
          {
            id: "grok-cli-imagine",
            label: "Grok Imagine (Grok CLI)",
            provider: "grok-cli",
            transport: "cli",
            caps: ["t2i", "i2i"],
            imageCapabilities: { imageEdit: true },
          },
        ],
      },
      {
        defaultImageModel: "gemini-3.1-flash-image-preview",
        providers: {
          nanobanana: {
            configured: true,
            health: { status: "degraded", kind: "auth", reason: "API Key 无效" },
          },
          codex: { configured: true },
          "grok-cli": { configured: true },
        },
      },
      true,
    );

    // Healthy providers come first; degraded nanobanana moves to the bottom and loses default flag.
    expect(snapshot.image.map((m) => m.id)).toEqual([
      "codex-gpt2",
      "grok-cli-imagine",
      "gemini-3.1-flash-image-preview",
    ]);
    expect(snapshot.image.find((m) => m.id === "gemini-3.1-flash-image-preview")?.default).toBe(
      false,
    );
    expect(resolveImageEditVisualModel("gemini-3.1-flash-image-preview", snapshot)).toBe(
      "codex-gpt2",
    );
  });

  it("switches implicit t2i-only default to an image-edit model when references exist, while preserving explicit user choices", () => {
    const t2iDefaultCatalog: CanvasMediaSnapshot = {
      ...SAMPLE_CATALOG,
      image: SAMPLE_CATALOG.image.map((item) => ({
        ...item,
        default: item.id === "doubao-seedream-3-0-t2i-250415",
      })),
    };
    // Fresh card (or auto-filled with default t2i-only model) + reference image -> switches to i2i.
    expect(
      resolveDraftVisualModel({
        draftModel: undefined,
        hasReferenceImages: true,
        catalog: t2iDefaultCatalog,
      }),
    ).toBe("codex-gpt2");
    expect(
      resolveDraftVisualModel({
        draftModel: "doubao-seedream-3-0-t2i-250415",
        explicit: false,
        hasReferenceImages: true,
        catalog: t2iDefaultCatalog,
      }),
    ).toBe("codex-gpt2");
    // Explicit user choice of a t2i-only model is preserved verbatim so the backend reports incompatibility.
    expect(
      resolveDraftVisualModel({
        draftModel: "doubao-seedream-3-0-t2i-250415",
        explicit: true,
        hasReferenceImages: true,
        catalog: t2iDefaultCatalog,
      }),
    ).toBe("doubao-seedream-3-0-t2i-250415");
    // Without reference images, keep the default t2i-only model.
    expect(
      resolveDraftVisualModel({
        draftModel: "doubao-seedream-3-0-t2i-250415",
        hasReferenceImages: false,
        catalog: t2iDefaultCatalog,
      }),
    ).toBe("doubao-seedream-3-0-t2i-250415");
  });
});
