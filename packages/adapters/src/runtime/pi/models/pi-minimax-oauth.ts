import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AuthInteraction, OAuthAuth, OAuthCredential } from "@earendil-works/pi-ai";
import {
  deadlineSignal,
  pollUntil,
  ResponseBodyTooLargeError,
  readBoundedJsonResponse,
} from "@opendesignbot/core";

export const MINIMAX_OAUTH_PROVIDER = "minimax";
export const MINIMAX_CN_OAUTH_PROVIDER = "minimax-cn";

const MINIMAX_OAUTH_CLIENT_ID = "78257093-7e40-4613-99e0-527b14b39113";
const MINIMAX_OAUTH_SCOPE = "group_id profile model.completion";
const MINIMAX_OAUTH_USER_CODE_GRANT = "urn:ietf:params:oauth:grant-type:user_code";

const PORTAL_BASE_URLS = {
  global: "https://api.minimax.io",
  cn: "https://api.minimaxi.com",
} as const;

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const MIN_POLL_INTERVAL_MS = 2_000;
const MAX_DETAIL_CHARS = 512;

export type MiniMaxOAuthRegion = keyof typeof PORTAL_BASE_URLS;

type MiniMaxOAuthOptions = {
  fetch?: typeof fetch;
};

/** Resolve MiniMax `expired_in` (either unix ms epoch or TTL seconds) into unix ms. */
export function resolveMiniMaxTokenExpiryMs(expiredIn: number, nowMs: number = Date.now()): number {
  if (!Number.isFinite(expiredIn) || expiredIn <= 0) {
    throw new Error("MiniMax OAuth response returned an invalid expiration.");
  }
  // Upstream returns unix-ms timestamps in most flows and small TTL seconds in others.
  if (expiredIn > nowMs / 2) {
    return Math.trunc(expiredIn);
  }
  return nowMs + Math.max(1, Math.trunc(expiredIn)) * 1000;
}

function generatePkcePair(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(64).toString("base64url").slice(0, 96);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");
  return { verifier, challenge, state };
}

function httpsVerificationUri(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("MiniMax OAuth response missing verification URI.");
  }
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:") {
    throw new Error("MiniMax OAuth verification URI must use HTTPS.");
  }
  return parsed.toString();
}

async function readMiniMaxJson(
  response: Response,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  try {
    const json = await readBoundedJsonResponse<Record<string, unknown>>(
      response,
      MAX_RESPONSE_BYTES,
      signal,
    );
    return json && typeof json === "object" ? json : {};
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SyntaxError || error instanceof ResponseBodyTooLargeError) {
      return {};
    }
    throw error;
  }
}

function extractMiniMaxErrorDetail(json: Record<string, unknown>): string {
  const baseResp = json.base_resp;
  const statusMsg =
    baseResp && typeof baseResp === "object"
      ? (baseResp as { status_msg?: unknown }).status_msg
      : undefined;
  const raw =
    (typeof statusMsg === "string" && statusMsg.trim()) ||
    (typeof json.error_description === "string" && json.error_description.trim()) ||
    (typeof json.error === "string" && json.error.trim()) ||
    (typeof json.message === "string" && json.message.trim()) ||
    "";
  return raw ? raw.slice(0, MAX_DETAIL_CHARS) : "";
}

async function postMiniMaxForm(
  request: typeof fetch,
  url: string,
  fields: Record<string, string>,
  signal: AbortSignal,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  return request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      ...extraHeaders,
    },
    body: new URLSearchParams(fields).toString(),
    signal: deadlineSignal(REQUEST_TIMEOUT_MS, signal),
  });
}

export function createMiniMaxOAuth(
  region: MiniMaxOAuthRegion,
  options: MiniMaxOAuthOptions = {},
) {
  const request = options.fetch ?? fetch;
  const portalBaseUrl = PORTAL_BASE_URLS[region];
  const isCn = region === "cn";

  return {
    name: isCn ? "MiniMax CN (subscription)" : "MiniMax (subscription)",
    isSubscription: true,
    loginLabel: isCn ? "Sign in with MiniMax CN" : "Sign in with MiniMax",

    async login(interaction: AuthInteraction): Promise<OAuthCredential> {
      const signal = interaction.signal ?? new AbortController().signal;
      signal.throwIfAborted();

      const { verifier, challenge, state } = generatePkcePair();
      const codeResponse = await postMiniMaxForm(
        request,
        `${portalBaseUrl}/oauth/code`,
        {
          response_type: "code",
          client_id: MINIMAX_OAUTH_CLIENT_ID,
          scope: MINIMAX_OAUTH_SCOPE,
          code_challenge: challenge,
          code_challenge_method: "S256",
          state,
        },
        signal,
        { "x-request-id": randomUUID() },
      );

      const codeJson = await readMiniMaxJson(codeResponse, signal);
      if (!codeResponse.ok) {
        const detail = extractMiniMaxErrorDetail(codeJson);
        throw new Error(
          `MiniMax OAuth authorization failed (HTTP ${codeResponse.status})${detail ? `: ${detail}` : ""}`,
        );
      }

      if (codeJson.state !== state) {
        throw new Error("MiniMax OAuth state mismatch.");
      }

      const userCode = typeof codeJson.user_code === "string" ? codeJson.user_code.trim() : "";
      if (!userCode) {
        throw new Error("MiniMax OAuth response missing user_code.");
      }
      const verificationUri = httpsVerificationUri(codeJson.verification_uri);
      const expiredInRaw = Number(codeJson.expired_in);
      const nowMs = Date.now();
      const deadlineMs = resolveMiniMaxTokenExpiryMs(expiredInRaw, nowMs);
      const timeoutMs = Math.max(1_000, deadlineMs - nowMs);
      const intervalMsRaw = Number(codeJson.interval);
      const intervalMs =
        Number.isFinite(intervalMsRaw) && intervalMsRaw > 0
          ? Math.max(MIN_POLL_INTERVAL_MS, intervalMsRaw)
          : DEFAULT_POLL_INTERVAL_MS;

      interaction.notify({
        type: "device_code",
        userCode,
        verificationUri,
        intervalSeconds: intervalMs / 1000,
        expiresInSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
      });

      return pollUntil(
        async () => {
          const tokenResponse = await postMiniMaxForm(
            request,
            `${portalBaseUrl}/oauth/token`,
            {
              grant_type: MINIMAX_OAUTH_USER_CODE_GRANT,
              client_id: MINIMAX_OAUTH_CLIENT_ID,
              user_code: userCode,
              code_verifier: verifier,
            },
            signal,
          );
          const tokenJson = await readMiniMaxJson(tokenResponse, signal);
          if (!tokenResponse.ok) {
            const detail = extractMiniMaxErrorDetail(tokenJson);
            throw new Error(
              `MiniMax OAuth token request failed (HTTP ${tokenResponse.status})${detail ? `: ${detail}` : ""}`,
            );
          }

          if (tokenJson.status === "error") {
            const detail = extractMiniMaxErrorDetail(tokenJson);
            throw new Error(`MiniMax OAuth login denied${detail ? `: ${detail}` : "."}`);
          }
          if (tokenJson.status !== "success") {
            return undefined;
          }

          const access = typeof tokenJson.access_token === "string" ? tokenJson.access_token : "";
          const refresh =
            typeof tokenJson.refresh_token === "string" ? tokenJson.refresh_token : "";
          const expiresIn = Number(tokenJson.expired_in);
          if (!access || !refresh || !Number.isFinite(expiresIn) || expiresIn <= 0) {
            throw new Error("MiniMax OAuth returned an incomplete token response.");
          }
          return {
            type: "oauth",
            access,
            refresh,
            expires: resolveMiniMaxTokenExpiryMs(expiresIn),
          };
        },
        {
          intervalMs,
          timeoutMs,
          signal,
          onTimeout: () => {
            throw new Error("MiniMax OAuth timed out before authorization completed.");
          },
        },
      );
    },

    async refresh(credential: OAuthCredential, signal?: AbortSignal): Promise<OAuthCredential> {
      const effectiveSignal = signal ?? new AbortController().signal;
      effectiveSignal.throwIfAborted();
      if (!credential.refresh) {
        throw new Error(
          "MiniMax OAuth refresh failed (HTTP 400): invalid_refresh_token",
        );
      }

      const response = await postMiniMaxForm(
        request,
        `${portalBaseUrl}/oauth/token`,
        {
          grant_type: "refresh_token",
          client_id: MINIMAX_OAUTH_CLIENT_ID,
          refresh_token: credential.refresh,
        },
        effectiveSignal,
      );
      const json = await readMiniMaxJson(response, effectiveSignal);
      if (!response.ok) {
        const detail = extractMiniMaxErrorDetail(json);
        throw new Error(
          `MiniMax OAuth refresh failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
        );
      }
      if (json.status !== "success") {
        const detail = extractMiniMaxErrorDetail(json) || "invalid_grant";
        throw new Error(`MiniMax OAuth refresh failed (HTTP 400): ${detail}`);
      }

      const access = typeof json.access_token === "string" ? json.access_token : "";
      const refresh =
        typeof json.refresh_token === "string" && json.refresh_token
          ? json.refresh_token
          : credential.refresh;
      const expiresIn = Number(json.expired_in);
      if (!access || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        throw new Error("MiniMax OAuth refresh returned an invalid token payload.");
      }

      return {
        type: "oauth",
        access,
        refresh,
        expires: resolveMiniMaxTokenExpiryMs(expiresIn),
      };
    },

    async toAuth(credential: OAuthCredential) {
      return { apiKey: credential.access };
    },
  } satisfies OAuthAuth;
}

export const minimaxGlobalOAuth = createMiniMaxOAuth("global");
export const minimaxCnOAuth = createMiniMaxOAuth("cn");
