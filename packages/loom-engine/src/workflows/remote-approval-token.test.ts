import { describe, expect, it } from "vitest";
import {
  createRemoteApprovalToken,
  renderRemoteApprovalHtml,
  verifyRemoteApprovalToken,
} from "./remote-approval-token.js";

describe("remote-approval-token (HMAC signed tokens & XSS-safe page)", () => {
  const key = "test-secret-key-32-bytes-minimum";

  it("mints and verifies valid tokens and rejects tampered or expired tokens", () => {
    const now = 1_700_000_000_000;
    const token = createRemoteApprovalToken(key, {
      spaceId: "space-1",
      runId: "wfr-123",
      nodeId: "ap-1",
      ttlMs: 300_000,
      nowMs: now,
    });

    const ok = verifyRemoteApprovalToken(key, token, now + 60_000);
    expect(ok).toEqual({
      ok: true,
      payload: { spaceId: "space-1", runId: "wfr-123", nodeId: "ap-1", exp: now + 300_000 },
    });

    // Wrong key rejected
    expect(verifyRemoteApprovalToken("wrong-key", token, now + 60_000)).toEqual({
      ok: false,
      reason: "invalid_signature",
    });

    // Tampered payload rejected
    const [ver, payloadB64, sig] = token.split(".");
    const tampered = `${ver}.${payloadB64}x.${sig}`;
    expect(verifyRemoteApprovalToken(key, tampered, now + 60_000)).toEqual({
      ok: false,
      reason: "invalid_signature",
    });

    // Expired token rejected
    expect(verifyRemoteApprovalToken(key, token, now + 400_000)).toEqual({
      ok: false,
      reason: "expired",
    });

    // Malformed token rejected
    expect(verifyRemoteApprovalToken(key, "not-a-valid-token")).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("escapes untrusted workflow/question text when rendering remote approval HTML", () => {
    const html = renderRemoteApprovalHtml({
      state: "waiting",
      locale: "zh-CN",
      workflowName: '<script>alert("xss")</script>发布流',
      nodeTitle: "拍板<img src=x onerror=alert(1)>",
      questions: [
        {
          id: "q1",
          title: "选哪个方案？",
          type: "single",
          options: ["方案 A", "<b>方案 B</b>"],
        },
      ],
      actionUrl: "/api/loom/public/workflow-approval/tok123",
    });

    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain("方案 A");
    expect(html).toContain("&lt;b&gt;方案 B&lt;/b&gt;");
    expect(html).toContain('value="approve"');
    expect(html).toContain('value="regenerate"');
  });
});
