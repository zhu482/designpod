import { describe, expect, it } from "vitest";
import { renderApiImage } from "./api-providers.js";
import { DESIGNPOD_IMAGE_MODELS } from "./models.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8l8AAAAASUVORK5CYII=",
  "base64",
);
const TINY_PNG_B64 = TINY_PNG.toString("base64");
const TINY_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;

async function serializeRequestBody(body: RequestInit["body"]): Promise<string> {
  if (!body) return "";
  if (typeof body === "string") return body;
  if (body instanceof FormData) {
    const parts: string[] = [];
    for (const [k, v] of body.entries()) {
      if (typeof v === "string") {
        parts.push(`${k}=${v}`);
      } else {
        const buf = Buffer.from(await v.arrayBuffer());
        parts.push(`${k}=<file:${v.name}:${buf.toString("base64")}>`);
      }
    }
    return parts.join("&");
  }
  if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
    return Buffer.from(body).toString("utf8");
  }
  return String(body);
}

describe("DESIGNPOD_IMAGE_MODELS capability contract", () => {
  const apiModelsClaimingImageEdit = DESIGNPOD_IMAGE_MODELS.filter(
    (model) =>
      model.transport === "api" &&
      (model.caps.includes("i2i") || model.imageCapabilities?.imageEdit === true),
  );

  it("keeps caps.includes('i2i') and imageCapabilities.imageEdit consistent across all image models", () => {
    for (const model of DESIGNPOD_IMAGE_MODELS) {
      const hasI2iCap = model.caps.includes("i2i");
      const hasImageEditFlag = model.imageCapabilities?.imageEdit === true;
      expect(
        hasI2iCap,
        `${model.id}: caps("i2i")=${String(hasI2iCap)} disagrees with imageCapabilities.imageEdit=${String(hasImageEditFlag)}`,
      ).toBe(hasImageEditFlag);
    }
  });

  it("every API model declaring imageEdit/i2i genuinely forwards referenceImages in its outgoing HTTP request", async () => {
    expect(apiModelsClaimingImageEdit.length).toBeGreaterThan(15);

    for (const model of apiModelsClaimingImageEdit) {
      const capturedBodies: string[] = [];
      const capturedUrls: string[] = [];

      const fetchImpl: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        capturedUrls.push(url);
        capturedBodies.push(await serializeRequestBody(init?.body));
        // Stop right after inspecting the first outgoing POST payload; we only verify
        // that the provider actually serialized the reference image instead of dropping it.
        return new Response(JSON.stringify({ error: { message: "contract-probe-stop" } }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      };

      await renderApiImage({
        model,
        credentials: {
          provider: model.provider,
          apiKey: "test-api-key",
          secretKey: "test-secret-key",
          baseUrl: "https://mock-provider.local/v1",
          model: model.id,
          source: "vault",
        },
        prompt: "Replace the dog head with a cat head",
        aspect: "1:1",
        resolution: "2K",
        referenceImages: [
          {
            path: "/tmp/annotated-ref.png",
            mime: "image/png",
            bytes: TINY_PNG,
            dataUrl: TINY_DATA_URL,
          },
        ],
        fetchImpl,
      }).catch(() => undefined);

      expect(
        capturedUrls.length,
        `${model.id} (${model.provider}) made no outgoing HTTP request`,
      ).toBeGreaterThan(0);

      const combinedPayload = capturedBodies.join("\n");
      const forwardsImage =
        combinedPayload.includes(TINY_PNG_B64) ||
        combinedPayload.includes("annotated-ref.png") ||
        combinedPayload.includes("data:image/png;base64,");
      expect(
        forwardsImage,
        `${model.id} (${model.provider}) claims i2i/imageEdit but did NOT include referenceImages in outgoing request to ${capturedUrls[0]}`,
      ).toBe(true);
    }
  });
});
