import type { AuthCapabilities } from "@designpod/contracts";
import { authCapabilitiesSchema, legacyAuthCapabilitiesSchema } from "@designpod/contracts";
import { ResponseBodyTooLargeError, readBoundedJsonResponse } from "@designpod/core";

export type { AuthCapabilities } from "@designpod/contracts";

const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

const capabilitiesRequests = new Map<string, Promise<AuthCapabilities>>();

function normalizeInviteQuery(inviteNext?: string | null): string {
  const trimmed = inviteNext?.trim();
  if (!trimmed) return "";
  return trimmed.startsWith("/join/") || trimmed.startsWith("/invite/") ? trimmed : "";
}

export function fetchAuthCapabilities(inviteNext?: string | null): Promise<AuthCapabilities> {
  const inviteKey = normalizeInviteQuery(inviteNext);
  let pending = capabilitiesRequests.get(inviteKey);
  if (!pending) {
    // Auth can briefly remount during session refresh; key by invite path so a locked default
    // view never caches a closed registration result over an invited signup link.
    pending = loadAuthCapabilities(inviteKey).then(
      (capabilities) => {
        if (
          capabilities.registrationOpen !== undefined ||
          (capabilities.sso && capabilities.sso.availability !== "available")
        ) {
          capabilitiesRequests.delete(inviteKey);
        }
        return capabilities;
      },
      (error: unknown) => {
        capabilitiesRequests.delete(inviteKey);
        throw error;
      },
    );
    capabilitiesRequests.set(inviteKey, pending);
  }
  return pending;
}

/** Public deployment capabilities, bounded in time and size so a stalled API cannot hang the UI. */
async function loadAuthCapabilities(invitePath = ""): Promise<AuthCapabilities> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const endpoint = invitePath
    ? `/api/auth/capabilities?invite=${encodeURIComponent(invitePath)}`
    : "/api/auth/capabilities";
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    if (!response.ok) throw new Error("Could not load authentication capabilities");
    const length = Number(response.headers.get("content-length") ?? Number.NaN);
    let body: unknown;
    if (
      response.type === "basic" &&
      !response.headers.has("content-encoding") &&
      Number.isSafeInteger(length) &&
      length >= 0 &&
      length <= MAX_RESPONSE_BYTES
    ) {
      // For an uncompressed same-origin fetch, HTTP framing bounds the body by Content-Length.
      // Native consumption avoids Chromium cancelling a completed manually read response stream.
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_RESPONSE_BYTES) {
        throw new ResponseBodyTooLargeError(MAX_RESPONSE_BYTES);
      }
      body = JSON.parse(new TextDecoder().decode(bytes));
    } else {
      body = await readBoundedJsonResponse<unknown>(
        response,
        MAX_RESPONSE_BYTES,
        controller.signal,
      );
    }
    return authCapabilitiesSchema.or(legacyAuthCapabilitiesSchema).parse(body);
  } finally {
    clearTimeout(timer);
  }
}
