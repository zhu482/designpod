import { describe, expect, it } from "vitest";
import { parseTeamInviteInput } from "./JoinTeamDialog";

describe("parseTeamInviteInput", () => {
  it("resolves same-origin invite URLs, relative paths, and raw IDs as internal routes", () => {
    expect(
      parseTeamInviteInput(
        "http://127.0.0.1:5173/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
        "http://127.0.0.1:5173",
      ),
    ).toEqual({
      kind: "internal",
      path: "/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
    });

    expect(parseTeamInviteInput("/join/abc12345", "http://127.0.0.1:5173")).toEqual({
      kind: "internal",
      path: "/join/abc12345",
    });

    expect(
      parseTeamInviteInput("074e90e8-8a68-4e2d-a074-a30ec23dab13", "http://127.0.0.1:5173"),
    ).toEqual({
      kind: "internal",
      path: "/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
    });
  });

  it("resolves cross-origin LAN and tunnel invite URLs as external navigations", () => {
    expect(
      parseTeamInviteInput(
        "https://cool-demo.trycloudflare.com/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
        "http://127.0.0.1:5173",
      ),
    ).toEqual({
      kind: "external",
      url: "https://cool-demo.trycloudflare.com/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
    });

    expect(
      parseTeamInviteInput(
        "http://172.16.88.102:5173/invite/token_123456/",
        "http://127.0.0.1:5173",
      ),
    ).toEqual({
      kind: "external",
      url: "http://172.16.88.102:5173/invite/token_123456",
    });
  });

  it("rejects non-invite URLs, javascript schemes, and garbage input", () => {
    expect(parseTeamInviteInput("javascript:alert(1)", "http://127.0.0.1:5173")).toBeNull();
    expect(parseTeamInviteInput("https://evil.example/app/bot-1", "http://127.0.0.1:5173")).toBeNull();
    expect(parseTeamInviteInput("   ", "http://127.0.0.1:5173")).toBeNull();
  });
});
