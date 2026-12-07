import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { ConnectionSetupError } from "@opendesignbot/contracts";
import { describe, expect, it } from "vitest";
import { ANTIGRAVITY_CLI_PROVIDER_ID } from "../providers/agent-cli/antigravity/provider-id.js";
import { OPENCODE_CLI_PROVIDER_ID } from "../providers/agent-cli/opencode/provider-id.js";
import { CLAUDE_CODE_PROVIDER_ID } from "../providers/cli-model/claude-code/provider-id.js";
import { LOCAL_PROVIDER_ID } from "../runtime/pi/models/pi-local-provider-id.js";
import { applyPiModelCompatibility } from "../runtime/pi/models/pi-model-compat.js";
import {
  catalogModelServesAgents,
  isRecommendedCatalogModel,
  listPiCatalog,
  verifyCatalogProviderApiKey,
} from "../runtime/pi/models/pi-models.js";
import {
  loadProviderOAuth,
  resolveModelAuth,
  SUBSCRIPTION_SIGN_IN_PROVIDERS,
} from "../runtime/pi/models/pi-oauth.js";
import { resolveDeploymentModel } from "./deployment-model.js";
import type { ModelProviderDefinition } from "./model-provider-registry.js";
import { modelProviders } from "./model-provider-registry.js";
import { serializeModelSecret } from "./model-secret.js";

type ProviderId = keyof typeof modelProviders;
type KeyCheckedProvider = {
  [K in ProviderId]: (typeof modelProviders)[K] extends { keyCheck: object } ? K : never;
}[ProviderId];

/** Providers the model registry does not list, because Open DesignBot runs them itself. */
const outsideCatalog: readonly string[] = [
  CLAUDE_CODE_PROVIDER_ID,
  OPENCODE_CLI_PROVIDER_ID,
  ANTIGRAVITY_CLI_PROVIDER_ID,
  "gemini-cli",
  "grok-cli",
  "kimi-cli",
  "hermes-cli",
  "trae-cli",
  "devin-cli",
  "codex-cli",
  "cursor-agent-cli",
  "deepseek-cli",
  LOCAL_PROVIDER_ID,
];

/** How each provider answers a key it rejects, offline. */
const rejections = {
  openrouter: () => new Response("{}", { status: 401 }),
  deepseek: () => new Response("{}", { status: 403 }),
  google: () =>
    new Response(JSON.stringify({ error: { details: [{ reason: "API_KEY_INVALID" }] } }), {
      status: 400,
    }),
} satisfies Record<KeyCheckedProvider, () => Response>;

const entries = Object.entries(modelProviders) as [ProviderId, ModelProviderDefinition][];
const catalog = listPiCatalog();

function catalogIds(provider: string) {
  return catalog.filter((entry) => entry.provider === provider).map((entry) => entry.id);
}

/** Hosts the bundled model registry sends this provider's requests to, read apart from Open DesignBot's own entry. */
function catalogHosts(provider: string) {
  const models = builtinModels()
    .getProviders()
    .find((entry) => entry.id === provider)
    ?.getModels();
  return new Set(
    (models ?? []).flatMap((model) => (model.baseUrl ? [new URL(model.baseUrl).host] : [])),
  );
}

describe.each(entries)("%s model provider", (id, definition) => {
  it("is a provider the model registry lists, or one Open DesignBot runs itself", () => {
    expect(catalogIds(id).length > 0 || outsideCatalog.includes(id)).toBe(true);
  });

  if (definition.displayName) {
    it("keeps its display name in the catalog", () => {
      const names = new Set(
        catalog.filter((entry) => entry.provider === id).map((entry) => entry.providerName),
      );
      expect([...names]).toEqual([definition.displayName]);
    });
  }

  if (definition.recommendedModel) {
    const recommended = definition.recommendedModel;
    it("recommends one catalog model agents can run", () => {
      expect(catalogIds(id)).toContain(recommended);
      expect(catalogModelServesAgents({ provider: id, id: recommended })).toBe(true);
      expect(
        catalog.filter((entry) => entry.provider === id && entry.recommended).map((e) => e.id),
      ).toEqual([recommended]);
      expect(isRecommendedCatalogModel(id, recommended)).toBe(true);
    });
  }

  if (definition.unservedModels) {
    const unserved = definition.unservedModels;
    it("keeps the models it refuses out of agent runs", () => {
      for (const model of unserved) {
        expect(catalogModelServesAgents({ provider: id, id: model })).toBe(false);
      }
    });
  }

  if (definition.deployment) {
    const { keyEnv, defaultModel } = definition.deployment;
    it("runs a catalog model agents can run as the deployment default", () => {
      expect(catalogIds(id)).toContain(defaultModel);
      expect(catalogModelServesAgents({ provider: id, id: defaultModel })).toBe(true);
    });

    it("runs the deployment default from its own key alone", () => {
      const model = resolveDeploymentModel({ PI_DEFAULT_PROVIDER: id, [keyEnv]: "test-key" });
      expect(model).toMatchObject({ provider: id, model: defaultModel, key: "test-key" });
      expect(model.configured).toBe(true);
      expect(resolveDeploymentModel({ PI_DEFAULT_PROVIDER: id }).configured).toBe(false);
    });
  }

  if (definition.signIn) {
    it("offers sign-in only where the model registry has it", () => {
      expect(loadProviderOAuth(id)).toBeDefined();
    });
  }

  if (definition.keyCheck) {
    const check = definition.keyCheck;
    const rejection = rejections[id as KeyCheckedProvider];
    const verify = (answer: () => Promise<Response>) => {
      const sent: Request[] = [];
      const fetchImpl = (async (url: string, init: RequestInit) => {
        sent.push(new Request(url, init));
        return answer();
      }) as typeof fetch;
      return {
        sent,
        result: verifyCatalogProviderApiKey({ provider: id, apiKey: " test-key " }, fetchImpl),
      };
    };

    it("checks keys on a host the catalog sends this provider's requests to", () => {
      expect(new URL(check.url).protocol).toBe("https:");
      expect([...catalogHosts(id)]).toContain(new URL(check.url).host);
    });

    it("refuses a key the provider rejects, sending it only to its own endpoint", async () => {
      const { sent, result } = verify(async () => rejection());
      await expect(result).rejects.toBeInstanceOf(ConnectionSetupError);
      expect(sent.map((request) => request.url)).toEqual([check.url]);
      expect([...sent[0]!.headers.values()].some((value) => value.includes("test-key"))).toBe(true);
    });

    it("accepts a key the provider answers for, and one it cannot reach", async () => {
      await expect(verify(async () => new Response("{}")).result).resolves.toBeUndefined();
      await expect(
        verify(async () => new Response("{}", { status: 500 })).result,
      ).resolves.toBeUndefined();
      await expect(
        verify(async () => {
          throw new TypeError("network down");
        }).result,
      ).resolves.toBeUndefined();
    });
  }
});

describe("all 43 built-in Pi providers audit", () => {
  const compatibleRegistry = applyPiModelCompatibility(builtinModels());
  const builtInProviders = compatibleRegistry.getProviders();

  it("audits all 43 built-in providers", () => {
    expect(builtInProviders.length).toBeGreaterThanOrEqual(43);
  });

  it("exposes every non-empty provider in the catalog with at least one agent-runnable model", () => {
    for (const provider of builtInProviders) {
      const models = provider.getModels();
      if (models.length === 0) {
        // `typesafe` is a classifier-only provider with 0 chat models in Pi.
        expect(provider.id).toBe("typesafe");
        continue;
      }
      const entriesForProvider = catalog.filter((entry) => entry.provider === provider.id);
      expect(entriesForProvider.length, `${provider.id} missing from catalog`).toBeGreaterThan(0);
      expect(
        entriesForProvider.some((entry) =>
          catalogModelServesAgents({ provider: entry.provider, id: entry.id }),
        ),
        `${provider.id} has zero agent-runnable models`,
      ).toBe(true);
    }
  });

  it("declares routingFields or hostCredentials for every provider needing endpoint routing", () => {
    for (const provider of builtInProviders) {
      const models = provider.getModels();
      const needsRouting = models.some(
        (model) => !model.baseUrl || /\{[^}]+\}/.test(model.baseUrl),
      );
      if (!needsRouting) continue;
      const definition = modelProviders[provider.id as keyof typeof modelProviders] as
        | ModelProviderDefinition
        | undefined;
      const catalogEntry = catalog.find((entry) => entry.provider === provider.id);
      const hasRouting = Boolean(
        definition?.routingFields?.length || catalogEntry?.routingFields?.length,
      );
      const hasHostCreds = Boolean(definition?.hostCredentials);
      expect(
        hasRouting || hasHostCreds,
        `${provider.id} needs routingFields or hostCredentials for empty/templated baseUrl`,
      ).toBe(true);
    }
  });

  it("wires all 10 subscription OAuth sign-in providers through toAuth cleanly", async () => {
    const signInIds = Object.keys(SUBSCRIPTION_SIGN_IN_PROVIDERS).sort();
    expect(signInIds).toEqual([
      "anthropic",
      "github-copilot",
      "kimi-coding",
      "meta",
      "minimax",
      "minimax-cn",
      "openai-codex",
      "openrouter",
      "radius",
      "xai",
    ]);
    for (const id of signInIds) {
      expect(loadProviderOAuth(id), `${id} missing loadProviderOAuth handler`).toBeDefined();
      const plaintext = serializeModelSecret({
        kind: "oauth",
        credential: {
          type: "oauth",
          access: "synthetic-access-token",
          refresh: "synthetic-refresh-token",
          expires: Date.now() + 3_600_000,
        },
      });
      const resolved = await resolveModelAuth(plaintext, id);
      expect(resolved.apiKey, `${id} failed resolveModelAuth`).toBe("synthetic-access-token");
    }
  });

  it("disables developer role on non-OpenAI/Azure/OpenRouter reasoning openai-completions models", () => {
    const allowed = new Set(["openai", "azure", "openrouter"]);
    for (const provider of builtInProviders) {
      if (allowed.has(provider.id)) continue;
      for (const model of provider.getModels()) {
        if (model.api !== "openai-completions" || !model.reasoning) continue;
        const compat = model.compat as { supportsDeveloperRole?: boolean } | undefined;
        expect(
          compat?.supportsDeveloperRole,
          `${provider.id}/${model.id} should not send developer role`,
        ).toBe(false);
      }
    }
  });

  it("clamps Google and Vertex thinking levels to sendable efforts", () => {
    const googleEfforts = new Set(["minimal", "low", "medium", "high"]);
    for (const provider of builtInProviders) {
      for (const model of provider.getModels()) {
        if (model.api !== "google-generative-ai" && model.api !== "google-vertex") continue;
        for (const effort of Object.values(model.thinkingLevelMap ?? {})) {
          if (typeof effort === "string") {
            expect(
              googleEfforts.has(effort.toLowerCase()),
              `${provider.id}/${model.id} has invalid Google thinking effort "${effort}"`,
            ).toBe(true);
          }
        }
      }
    }
  });
});
