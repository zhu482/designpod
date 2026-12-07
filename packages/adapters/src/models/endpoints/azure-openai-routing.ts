import type { Api, Model } from "@earendil-works/pi-ai";
import type { ModelConnectInput } from "@opendesignbot/contracts";
import { azureResourceTarget, canonicalPiProviderId } from "@opendesignbot/contracts";

type AzureRouting = { resourceName?: string };

/** Keep legacy env-based Azure connections working; explicit routing must be a valid resource name or Azure HTTPS URL. */
export function azureRoutingForConnect(
  input: Pick<ModelConnectInput, "provider" | "resourceName">,
  previous?: AzureRouting,
): AzureRouting | undefined {
  if (canonicalPiProviderId(input.provider) !== "azure") return undefined;
  const resourceName = input.resourceName ?? previous?.resourceName;
  if (resourceName === undefined) return undefined;
  const validated = azureResourceTarget(resourceName);
  if (!validated) {
    throw new Error("Enter a valid Azure resource name or endpoint URL.");
  }
  return { resourceName: validated };
}

export function resolveAzureBaseUrlFromRouting(resourceName: string): string {
  const validated = azureResourceTarget(resourceName);
  if (!validated) {
    throw new Error("Enter a valid Azure resource name or endpoint URL.");
  }
  if (/^https:\/\//i.test(validated)) {
    const url = new URL(validated);
    const normalizedPath = url.pathname.replace(/\/+$/, "");
    if (
      normalizedPath === "" ||
      normalizedPath === "/" ||
      normalizedPath === "/openai" ||
      normalizedPath === "/openai/v1/responses"
    ) {
      url.pathname = "/openai/v1";
      url.search = "";
    }
    return url.toString().replace(/\/+$/, "");
  }
  return `https://${validated}.openai.azure.com/openai/v1`;
}

export function withAzureRouting<T extends Model<Api>>(model: T, config: AzureRouting): T {
  if (canonicalPiProviderId(model.provider) !== "azure") return model;
  if (config.resourceName === undefined) return model;
  return {
    ...model,
    baseUrl: resolveAzureBaseUrlFromRouting(config.resourceName),
  };
}
