import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoomNotificationChannel,
  LoomNotificationChannelTestResult,
  LoomWorkflowDefinition,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import type { Actor } from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mountLoomRoutes } from "./loom-routes.js";

async function waitForRunStatus(
  probe: () => Promise<LoomWorkflowRun>,
  targetStatuses: readonly string[],
  timeoutMs = 2000,
): Promise<LoomWorkflowRun> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = await probe();
    if (targetStatuses.includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for run statuses: ${targetStatuses.join(", ")}`);
}

describe("Loom Notification & Messaging Channels (/api/loom/notification-channels)", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;
  let fetchCalls: Array<{
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }>;
  let nextResponseFactory: (url: string, body: Record<string, unknown>) => Response;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-loom-notify-ch-"));
    fetchCalls = [];
    nextResponseFactory = () =>
      new Response(JSON.stringify({ code: 0, errcode: 0, ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const actor: Actor = {
      userId: "user-notify",
      spaceId: "space-notify",
      email: "notify@example.com",
      isDeploymentOwner: true,
    };

    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => actor,
      notificationFetch: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const headers: Record<string, string> = {};
        if (init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers)) {
          for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
            headers[k.toLowerCase()] = String(v);
          }
        }
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        fetchCalls.push({ url, headers, body });
        return nextResponseFactory(url, body);
      },
    });
    closeLoom = mounted.close;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("encrypts channel secrets at rest and supports CRUD + Feishu test delivery with HMAC sign", async () => {
    const webhookUrl = "https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-9988";
    const secret = "feishu-sign-secret-xyz";

    const createRes = await app.request("/api/loom/notification-channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "feishu",
        name: "飞书研发群",
        webhookUrl,
        secret,
      }),
    });
    expect(createRes.status).toBe(201);
    const { channel } = (await createRes.json()) as { channel: LoomNotificationChannel };
    expect(channel.provider).toBe("feishu");
    expect(channel.name).toBe("飞书研发群");
    expect(channel.hasSecret).toBe(true);
    expect(channel.endpointPreview).not.toContain("secret-hook-9988");
    expect(channel.endpointPreview).toContain("9988");

    // Verify encrypted at rest on disk
    const storedRaw = readFileSync(
      join(tmpDir, "loom-engine", "notification-channels.json"),
      "utf8",
    );
    expect(storedRaw).not.toContain("secret-hook-9988");
    expect(storedRaw).not.toContain(secret);

    // Test delivery
    const testRes = await app.request(`/api/loom/notification-channels/${channel.id}/test`, {
      method: "POST",
    });
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as LoomNotificationChannelTestResult;
    expect(testJson.ok).toBe(true);
    expect(testJson.channel.lastTestStatus).toBe("ok");

    expect(fetchCalls).toHaveLength(1);
    const sent = fetchCalls[0]!;
    expect(sent.url).toBe(webhookUrl);
    expect(sent.body.msg_type).toBe("interactive");
    expect(typeof sent.body.timestamp).toBe("string");
    const expectedSign = createHmac("sha256", `${sent.body.timestamp}\n${secret}`)
      .update("")
      .digest("base64");
    expect(sent.body.sign).toBe(expectedSign);

    // Disable & delete
    const patchRes = await app.request(`/api/loom/notification-channels/${channel.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false, name: "飞书研发群-停用" }),
    });
    expect(patchRes.status).toBe(200);
    const patched = ((await patchRes.json()) as { channel: LoomNotificationChannel }).channel;
    expect(patched.enabled).toBe(false);
    expect(patched.name).toBe("飞书研发群-停用");

    const delRes = await app.request(`/api/loom/notification-channels/${channel.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);

    const listRes = await app.request("/api/loom/notification-channels");
    expect(((await listRes.json()) as { channels: LoomNotificationChannel[] }).channels).toHaveLength(0);
  });

  it("delivers DingTalk (signed query), WeCom, Slack, and Telegram protocols and records test failures", async () => {
    const dingRes = await app.request("/api/loom/notification-channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "dingtalk",
        name: "钉钉告警",
        webhookUrl: "https://oapi.dingtalk.com/robot/send?access_token=abc",
        secret: "SECding123",
      }),
    });
    const ding = ((await dingRes.json()) as { channel: LoomNotificationChannel }).channel;

    const wecomRes = await app.request("/api/loom/notification-channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "wecom",
        name: "企微群",
        webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k1",
      }),
    });
    const wecom = ((await wecomRes.json()) as { channel: LoomNotificationChannel }).channel;

    const slackRes = await app.request("/api/loom/notification-channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "slack",
        name: "Slack Launch",
        webhookUrl: "https://hooks.slack.com/services/T1/B1/S1",
      }),
    });
    const slack = ((await slackRes.json()) as { channel: LoomNotificationChannel }).channel;

    const tgRes = await app.request("/api/loom/notification-channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "telegram",
        name: "TG 频道",
        botToken: "123456:token",
        chatId: "-100999888",
      }),
    });
    const tg = ((await tgRes.json()) as { channel: LoomNotificationChannel }).channel;

    await app.request(`/api/loom/notification-channels/${ding.id}/test`, { method: "POST" });
    await app.request(`/api/loom/notification-channels/${wecom.id}/test`, { method: "POST" });
    await app.request(`/api/loom/notification-channels/${slack.id}/test`, { method: "POST" });
    await app.request(`/api/loom/notification-channels/${tg.id}/test`, { method: "POST" });

    expect(fetchCalls).toHaveLength(4);
    const dingUrl = new URL(fetchCalls[0]!.url);
    expect(dingUrl.searchParams.get("access_token")).toBe("abc");
    expect(dingUrl.searchParams.get("timestamp")).toBeTruthy();
    expect(dingUrl.searchParams.get("sign")).toBeTruthy();
    expect(fetchCalls[0]!.body.msgtype).toBe("markdown");

    expect(fetchCalls[1]!.body.msgtype).toBe("markdown");
    expect(Array.isArray(fetchCalls[2]!.body.blocks)).toBe(true);
    expect(fetchCalls[3]!.url).toContain("https://api.telegram.org/bot123456%3Atoken/sendMessage");
    expect(fetchCalls[3]!.body.chat_id).toBe("-100999888");

    // Simulate remote API error on Feishu/DingTalk errcode != 0
    nextResponseFactory = () =>
      new Response(JSON.stringify({ errcode: 310000, errmsg: "sign not match" }), { status: 200 });
    const failTest = await app.request(`/api/loom/notification-channels/${ding.id}/test`, {
      method: "POST",
    });
    const failJson = (await failTest.json()) as LoomNotificationChannelTestResult;
    expect(failJson.ok).toBe(false);
    expect(failJson.error).toContain("sign not match");
    expect(failJson.channel.lastTestStatus).toBe("error");
  });

  it("delivers workflow notify node (target=messaging) to connected Feishu channel end-to-end", async () => {
    const chRes = await app.request("/api/loom/notification-channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "feishu",
        name: "飞书发布群",
        webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/wf-hook-1",
      }),
    });
    const channel = ((await chRes.json()) as { channel: LoomNotificationChannel }).channel;

    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "飞书自动播报流",
        nodes: [
          {
            id: "n-trigger",
            kind: "trigger",
            title: "手动触发",
            position: { x: 80, y: 120 },
            config: { triggerType: "manual", defaultInput: "今日版本已发布" },
          },
          {
            id: "n-notify",
            kind: "notify",
            title: "同步飞书",
            position: { x: 460, y: 120 },
            config: {
              target: "messaging",
              channelIds: [channel.id],
              message: "上线通知",
            },
          },
        ],
        edges: [{ id: "e-1", source: "n-trigger", target: "n-notify" }],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const runRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ triggerInput: "v2.3.0 全量上线" }),
    });
    expect(runRes.status).toBe(201);
    const { run } = (await runRes.json()) as { run: LoomWorkflowRun };

    const finished = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);

    expect(finished.status).toBe("succeeded");
    expect(finished.stepRuns["n-notify"]?.status).toBe("succeeded");
    expect(finished.stepRuns["n-notify"]?.outputText).toContain("飞书发布群");
    expect(fetchCalls).toHaveLength(1);
    const cardStr = JSON.stringify(fetchCalls[0]!.body);
    expect(cardStr).toContain("上线通知");
    expect(cardStr).toContain("v2.3.0 全量上线");
  });
});
