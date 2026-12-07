import { describe, expect, it } from "vitest";
import { buildModelConnectPlaintext } from "../model-connect.js";
import { listPiCatalog } from "../../runtime/pi/models/pi-models.js";
import { resolveRuntimeModel } from "../../runtime/pi/pi-runtime-models.js";
import { parseModelSecret } from "../model-secret.js";
import { azureRoutingForConnect, resolveAzureBaseUrlFromRouting } from "./azure-openai-routing.js";

const AZURE_KEY = "azure-test-api-key-1234";

describe("Azure OpenAI routing", () => {
  it("resolves resource names and Azure HTTPS endpoint URLs cleanly", () => {
    expect(resolveAzureBaseUrlFromRouting("my-azure-resource")).toBe(
      "https://my-azure-resource.openai.azure.com/openai/v1",
    );
    expect(
      resolveAzureBaseUrlFromRouting("https://my-azure-resource.cognitiveservices.azure.com"),
    ).toBe("https://my-azure-resource.cognitiveservices.azure.com/openai/v1");
    expect(
      resolveAzureBaseUrlFromRouting("https://my-azure-resource.openai.azure.com/openai/v1/"),
    ).toBe("https://my-azure-resource.openai.azure.com/openai/v1");
  });

  it("persists resourceName in the stored secret and populates runtime baseUrl", () => {
    const plaintext = buildModelConnectPlaintext({
      provider: "azure",
      apiKey: AZURE_KEY,
      resourceName: "studio-eastus",
    });
    expect(parseModelSecret(plaintext)).toMatchObject({
      kind: "api_key",
      key: AZURE_KEY,
      resourceName: "studio-eastus",
    });

    const resolved = resolveRuntimeModel({
      provider: "azure",
      id: "gpt-4o",
      apiKey: AZURE_KEY,
      resourceName: "studio-eastus",
    });
    expect(resolved.model?.baseUrl).toBe("https://studio-eastus.openai.azure.com/openai/v1");
  });

  it("rejects non-Azure URLs and keeps legacy env-based key-only connections working", () => {
    expect(() =>
      azureRoutingForConnect({ provider: "azure", resourceName: "https://evil.example.com" }),
    ).toThrow(/valid Azure/i);

    const legacy = buildModelConnectPlaintext({
      provider: "azure",
      apiKey: AZURE_KEY,
    });
    expect(parseModelSecret(legacy)).toEqual({ kind: "api_key", key: AZURE_KEY });
  });

  it("advertises resourceName routingField on azure catalog entries", () => {
    const entry = listPiCatalog().find((item) => item.provider === "azure");
    expect(entry?.routingFields).toEqual(["resourceName"]);
  });
});
