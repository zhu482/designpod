import { createHash } from "node:crypto";
import type { AuthInteraction, OAuthCredential } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { createMiniMaxOAuth, resolveMiniMaxTokenExpiryMs } from "./pi-minimax-oauth.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("MiniMax OAuth", () => {
  it("normalizes unix-ms and TTL-seconds expiration values", () => {
    const nowMs = 1_780_000_000_000;
    expect(resolveMiniMaxTokenExpiryMs(nowMs + 900_000, nowMs)).toBe(nowMs + 900_000);
    expect(resolveMiniMaxTokenExpiryMs(900, nowMs)).toBe(nowMs + 900_000);
    expect(() => resolveMiniMaxTokenExpiryMs(0, nowMs)).toThrow(/invalid expiration/i);
  });

  it("completes the global MiniMax PKCE user-code flow and notifies device_code", async () => {
    let capturedVerifierChallenge = "";
    let capturedState = "";
    let tokenCalls = 0;

    const oauth = createMiniMaxOAuth("global", {
      fetch: async (url, init) => {
        const params = new URLSearchParams(String(init?.body ?? ""));
        if (String(url) === "https://api.minimax.io/oauth/code") {
          capturedVerifierChallenge = params.get("code_challenge") ?? "";
          capturedState = params.get("state") ?? "";
          expect(params.get("code_challenge_method")).toBe("S256");
          expect(params.get("scope")).toBe("group_id profile model.completion");
          return jsonResponse({
            user_code: "MMX-1234",
            verification_uri: "https://api.minimax.io/verify",
            expired_in: 600,
            interval: 10,
            state: capturedState,
          });
        }
        if (String(url) === "https://api.minimax.io/oauth/token") {
          tokenCalls += 1;
          expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:user_code");
          expect(params.get("user_code")).toBe("MMX-1234");
          const verifier = params.get("code_verifier") ?? "";
          expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
            capturedVerifierChallenge,
          );
          if (tokenCalls === 1) return jsonResponse({ status: "pending" });
          return jsonResponse({
            status: "success",
            access_token: "mm-access-1",
            refresh_token: "mm-refresh-1",
            expired_in: Date.now() + 900_000,
          });
        }
        throw new Error(`Unexpected URL: ${String(url)}`);
      },
    });

    const events: Parameters<AuthInteraction["notify"]>[0][] = [];
    const interaction: AuthInteraction = {
      signal: new AbortController().signal,
      prompt: async () => {
        throw new Error("unexpected prompt");
      },
      notify: (event) => events.push(event),
    };

    const cred = await oauth.login(interaction);
    expect(cred.access).toBe("mm-access-1");
    expect(cred.refresh).toBe("mm-refresh-1");
    expect(cred.expires).toBeGreaterThan(Date.now());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "device_code",
      userCode: "MMX-1234",
      verificationUri: "https://api.minimax.io/verify",
    });
    expect(await oauth.toAuth(cred)).toEqual({ apiKey: "mm-access-1" });
  });

  it("targets api.minimaxi.com for CN region and rejects state mismatch or error denial", async () => {
    const cnOauth = createMiniMaxOAuth("cn", {
      fetch: async (url) => {
        expect(String(url)).toBe("https://api.minimaxi.com/oauth/code");
        return jsonResponse({
          user_code: "CN-999",
          verification_uri: "https://api.minimaxi.com/verify",
          expired_in: 300,
          state: "wrong-state",
        });
      },
    });

    const interaction: AuthInteraction = {
      signal: new AbortController().signal,
      prompt: async () => "",
      notify: () => {},
    };
    await expect(cnOauth.login(interaction)).rejects.toThrow(/state mismatch/i);

    const deniedOauth = createMiniMaxOAuth("cn", {
      fetch: async (url, init) => {
        const params = new URLSearchParams(String(init?.body ?? ""));
        if (String(url).endsWith("/oauth/code")) {
          return jsonResponse({
            user_code: "CN-888",
            verification_uri: "https://api.minimaxi.com/verify",
            expired_in: 300,
            state: params.get("state"),
          });
        }
        return jsonResponse({
          status: "error",
          base_resp: { status_msg: "access_denied" },
        });
      },
    });
    await expect(deniedOauth.login(interaction)).rejects.toThrow(/denied/i);
  });

  it("refreshes rotating tokens and reports HTTP status + markers on terminal failures", async () => {
    const oauth = createMiniMaxOAuth("cn", {
      fetch: async (_url, init) => {
        const params = new URLSearchParams(String(init?.body ?? ""));
        if (params.get("refresh_token") === "old-refresh") {
          return jsonResponse({
            status: "success",
            access_token: "mm-access-2",
            refresh_token: "mm-refresh-2",
            expired_in: 1200,
          });
        }
        return jsonResponse(
          { base_resp: { status_msg: "invalid_refresh_token" } },
          401,
        );
      },
    });

    const initial: OAuthCredential = {
      type: "oauth",
      access: "mm-access-1",
      refresh: "old-refresh",
      expires: Date.now() - 1000,
    };
    const refreshed = await oauth.refresh(initial, new AbortController().signal);
    expect(refreshed.access).toBe("mm-access-2");
    expect(refreshed.refresh).toBe("mm-refresh-2");

    await expect(
      oauth.refresh(
        { ...initial, refresh: "spent-refresh" },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/HTTP 401.*invalid_refresh_token/);
  });
});
