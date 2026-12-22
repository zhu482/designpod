import { DEFAULT_MODEL_CONTEXT_WINDOW } from "@designpod/contracts";
import type { Api, Model, Models } from "@earendil-works/pi-ai";

/** Models endpoints often mix chat models with tools and media endpoints. */
export function isChatModelId(id: string): boolean {
  return (
    /^[\x21-\x7e]{1,1024}$/.test(id) &&
    !/(embed|(?:^|[-/_])tts(?:[-/_]|$)|whisper|transcrib|audio|realtime|dall-e|gpt-image|imagen|nano-banana|moderation|rerank|stable-diffusion|\bflux\b|image|text-to-speech|speech-to-text|\bsora\b|\bveo\b|video|\bocr\b|davinci|babbage|turbo-instruct|computer-use)/i.test(
      id,
    )
  );
}

/**
 * The account catalog's image answer replaces whatever modalities were guessed.
 * An absent answer leaves them alone, including the text-only cross-family fallback.
 */
export function withLiveImageInput(
  model: Model<Api>,
  supportsImages: boolean | undefined,
): Model<Api> {
  if (supportsImages === undefined) return model;
  const input: Model<Api>["input"] = supportsImages ? ["text", "image"] : ["text"];
  if (
    model.input.length === input.length &&
    input.every((modality, index) => model.input[index] === modality)
  ) {
    return model;
  }
  return { ...model, input };
}

/** A model the catalog does not list runs with the image input and thinking saved for it. */
export function withModelCapabilities(
  model: Model<Api>,
  settings: { acceptsImages?: boolean; reasoning?: boolean },
): Model<Api> {
  const withImages = withLiveImageInput(model, settings.acceptsImages);
  if (settings.reasoning === undefined || settings.reasoning === withImages.reasoning)
    return withImages;
  return { ...withImages, reasoning: settings.reasoning };
}

const OPENAI_LIVE_SIBLING_APIS = new Set([
  "openai-completions",
  "openai-responses",
  "openai-codex-responses",
]);

const LIVE_SIBLING_APIS = new Set([
  ...OPENAI_LIVE_SIBLING_APIS,
  "anthropic-messages",
  "google-generative-ai",
  "mistral-conversations",
]);

function parsedSafeHttpsOrigin(baseUrl: string | undefined): string | undefined {
  if (!baseUrl || /[{}]/.test(baseUrl)) return undefined;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/** A deterministic fallback shared by listing and execution; never changes provider or host. */
export function liveModelSibling(
  models: Models,
  provider: string,
  id: string,
): Model<Api> | undefined {
  if (!isChatModelId(id)) return undefined;
  const allCandidates =
    models
      .getProvider?.(provider)
      ?.getModels()
      .filter((model) => LIVE_SIBLING_APIS.has(model.api)) ?? [];
  if (allCandidates.length === 0) return undefined;
  const origins = new Set<string>();
  for (const candidate of allCandidates) {
    const origin = parsedSafeHttpsOrigin(candidate.baseUrl);
    if (!origin) return undefined;
    origins.add(origin);
  }
  if (origins.size !== 1) return undefined;
  const urls = new Set(allCandidates.map((model) => model.baseUrl));
  let siblings = allCandidates;
  if (urls.size > 1) {
    // Multi-path gateways (e.g. OpenRouter, Fireworks) expose every live-listed id on their
    // OpenAI-compatible path; narrow to that path when it is uniquely defined.
    const openAiSiblings = allCandidates.filter((model) => OPENAI_LIVE_SIBLING_APIS.has(model.api));
    const openAiUrls = new Set(openAiSiblings.map((model) => model.baseUrl));
    if (openAiSiblings.length === 0 || openAiUrls.size !== 1) return undefined;
    siblings = openAiSiblings;
  }
  // A slash-prefixed aggregator id (e.g. "openai/gpt-...") does not belong on a first-party provider.
  if (id.includes("/") && !siblings.some((sibling) => sibling.id.includes("/"))) return undefined;
  const prefixLength = (other: string) => {
    let n = 0;
    while (n < id.length && id[n] === other[n]) n++;
    return n;
  };
  const sibling = [...siblings].sort((a, b) => prefixLength(b.id) - prefixLength(a.id))[0]!;
  // Only a date/alias variant proves the same family and its capabilities.
  const family = (value: string) => value.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{4,8}|latest)$/, "");
  const sameFamily = family(id) === family(sibling.id);
  return {
    ...sibling,
    id,
    name: id,
    reasoning: sameFamily && sibling.reasoning,
    input: sameFamily ? [...sibling.input] : ["text"],
    // An unrelated sibling's window says nothing about this model's.
    contextWindow: sameFamily ? sibling.contextWindow : DEFAULT_MODEL_CONTEXT_WINDOW,
  };
}
