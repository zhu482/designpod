import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EncryptedSecretStore,
  FakeSandboxProvider,
  serializeModelSecret,
} from "@designpod/adapters";
import { INVITE_SIGNUP_HEADER } from "@designpod/contracts";
import { LOCAL_SIGNUP_COOKIE, localSignupKey } from "@designpod/core/node/local-signup";
import { asSystem, runAsSystem, runAsTenant } from "@designpod/db";
import { describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../../../../packages/testkit/src/index.js";
import { createApp } from "../app.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;
const webOrigin = "http://127.0.0.1:5173";
const stackToken = "ef".repeat(32);
const encryptionKey = "22".repeat(32);
const appCookie = `${LOCAL_SIGNUP_COOKIE}=${localSignupKey(stackToken)}`;

describe.skipIf(!databaseUrl)("Team Host Mode multiplayer end-to-end (PostgreSQL)", () => {
  it("supports invited signup, shared host model fallback, stop guards, and admin boundaries", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "odb-team-host-e2e-"));
    const handles = await createApp({
      databaseUrl: databaseUrl!,
      dataDir,
      encryptionKey,
      sandboxProvider: "docker",
      sandbox: new FakeSandboxProvider(),
      desktopStackToken: stackToken,
      agentRuntime: "pi",
      deploymentModelConfigured: false,
      wakeupDriver: "memory",
      signupsEnabled: "true",
      signupAllowlist: "",
      webOrigin,
      authUrl: webOrigin,
    });
    const system = asSystem(handles.prisma, "team-host-e2e");
    const secretStore = new EncryptedSecretStore(encryptionKey);
    const suffix = randomUUID().slice(0, 8);
    const createdEmails: string[] = [];

    const capabilities = async (invitePath?: string, cookie?: string) => {
      const url = invitePath
        ? `/api/auth/capabilities?invite=${encodeURIComponent(invitePath)}`
        : "/api/auth/capabilities";
      const response = await handles.app.request(url, {
        headers: cookie ? { cookie } : {},
      });
      expect(response.status).toBe(200);
      return (await response.json()) as { registrationOpen?: boolean };
    };

    const signUp = async (
      account: { email: string; password: string; name: string },
      headers: Record<string, string> = {},
    ) => {
      createdEmails.push(account.email);
      return handles.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: webOrigin, ...headers },
        body: JSON.stringify(account),
      });
    };

    const rpcCall = async (
      cookie: string,
      path: string,
      input: Record<string, unknown> = {},
      spaceId?: string,
    ) => {
      const response = await handles.app.request(`/rpc/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: webOrigin,
          cookie,
          ...(spaceId ? { "x-odb-space-id": spaceId } : {}),
        },
        body: JSON.stringify({ json: input }),
      });
      const payload = (await response.json().catch(() => null)) as { json?: unknown } | null;
      return {
        status: response.status,
        json: (payload?.json ?? payload) as Record<string, unknown>,
      };
    };

    try {
      // 1. Uninvited strangers remain blocked on a Desktop Team Host.
      expect((await capabilities()).registrationOpen).toBe(false);
      expect((await capabilities(undefined, appCookie)).registrationOpen).toBe(true);
      const stranger = {
        email: `stranger-${suffix}@example.test`,
        password: "test-password-123",
        name: "Stranger",
      };
      const refusedStranger = await signUp(stranger);
      expect(refusedStranger.status).toBe(400);
      expect(await refusedStranger.json()).toMatchObject({ code: "REGISTRATION_CLOSED" });

      // 2. Host owner registers from the local Electron window (carrying appCookie).
      const ownerAccount = {
        email: `owner-${suffix}@example.test`,
        password: "test-password-123",
        name: "Host Owner",
      };
      const ownerRes = await signUp(ownerAccount, { cookie: appCookie });
      expect(ownerRes.status).toBe(200);
      const ownerCookie = sessionCookieHeader(ownerRes);
      const ownerMe = await rpcCall(ownerCookie, "me");
      expect(ownerMe.status).toBe(200);
      const ownerUserId = ownerMe.json.userId as string;
      const sharedSpaceId = ownerMe.json.spaceId as string;
      const orgsRes = await rpcCall(ownerCookie, "organizations/list");
      expect(orgsRes.status).toBe(200);
      const organizationId = (orgsRes.json.organizations as Array<{ id: string }>)[0]!.id;

      // Owner configures ONLY a personal API key + main model (no OrganizationModelConnection).
      const hostSecretText = serializeModelSecret({
        kind: "api_key",
        key: "sk-host-owner-shared-secret",
      });
      const hostSecretId = `host-model-${suffix}`;
      const sealed = await secretStore.put(
        hostSecretText,
        {
          operationId: "team-host-test",
          traceId: "team-host-test",
          spaceId: sharedSpaceId,
          userId: ownerUserId,
          signal: new AbortController().signal,
        },
        { recordId: hostSecretId },
      );
      await system.secret.create({
        data: {
          id: hostSecretId,
          userId: ownerUserId,
          spaceId: null,
          kind: "model:openai",
          ciphertext: sealed.ciphertext,
        },
      });
      const ownerCred = await system.userModelCredential.create({
        data: {
          userId: ownerUserId,
          provider: "openai",
          label: "Host OpenAI",
          secretId: hostSecretId,
        },
      });
      await system.userModelRoleChoice.create({
        data: {
          userId: ownerUserId,
          role: "main",
          position: 0,
          provider: "openai",
          modelId: "gpt-4o",
          credentialId: ownerCred.id,
        },
      });

      // Create a shared Bot in Host Owner's default Space.
      const createdBot = await rpcCall(
        ownerCookie,
        "bots/create",
        { name: "Chief", instructions: "Design teammate" },
        sharedSpaceId,
      );
      expect(createdBot.status).toBe(200);
      const botId = createdBot.json.id as string;

      // Host Owner generates a reusable open organization invite link (`/join/:id`).
      const openInviteRes = await rpcCall(
        ownerCookie,
        "organizations/invitations/create",
        { organizationId },
        sharedSpaceId,
      );
      expect(openInviteRes.status).toBe(200);
      const openInvitePath = new URL(openInviteRes.json.url as string).pathname;
      expect(openInvitePath.startsWith("/join/")).toBe(true);

      // 3. Brand-new teammate WITHOUT appCookie sees registrationOpen=true for the live invite,
      //    registers with the invite header, and joins Host Owner's shared Space.
      expect((await capabilities(openInvitePath)).registrationOpen).toBe(true);
      expect((await capabilities("/join/does-not-exist")).registrationOpen).toBe(false);

      const teammateAccount = {
        email: `teammate-${suffix}@example.test`,
        password: "test-password-123",
        name: "Teammate B",
      };
      const teammateSignUp = await signUp(teammateAccount, {
        [INVITE_SIGNUP_HEADER]: openInvitePath,
      });
      expect(teammateSignUp.status).toBe(200);
      const teammateCookie = sessionCookieHeader(teammateSignUp);
      const teammateMeBefore = await rpcCall(teammateCookie, "me");
      const teammateUserId = teammateMeBefore.json.userId as string;

      const invitationId = openInvitePath.split("/").at(-1)!;
      const accepted = await rpcCall(teammateCookie, "organizations/invitations/accept", {
        invitationId,
      });
      expect(accepted.status).toBe(200);
      expect(accepted.json.spaceId).toBe(sharedSpaceId);

      // 4. Shared host model fallback: Teammate B has NO personal API key and NO org model,
      //    yet inherits Host Owner's model on `rpc.me()`, can send to `Chief`, and `resolveModel`
      //    decrypts Host Owner's key server-side without exposing it in Teammate B's `models.list`.
      const teammateMe = await rpcCall(teammateCookie, "me", {}, sharedSpaceId);
      expect(teammateMe.status).toBe(200);
      expect(teammateMe.json.needsModel).toBe(false);
      expect(teammateMe.json.defaultProvider).toBe("openai");
      expect(teammateMe.json.defaultModel).toBe("gpt-4o");

      const teammateModels = await rpcCall(teammateCookie, "models/list", {}, sharedSpaceId);
      expect(teammateModels.status).toBe(200);
      expect(JSON.stringify(teammateModels.json)).not.toContain("sk-host-owner-shared-secret");
      expect(teammateModels.json.credentials ?? []).toEqual([]);

      const resolvedForTeammate = await runAsTenant(
        { userId: teammateUserId, spaceId: sharedSpaceId },
        () =>
          handles.executor.resolveModel({
            userId: teammateUserId,
            spaceId: sharedSpaceId,
            botId,
          }),
      );
      expect(resolvedForTeammate.provider).toBe("openai");
      expect(resolvedForTeammate.id).toBe("gpt-4o");
      expect(resolvedForTeammate.apiKey).toBe("sk-host-owner-shared-secret");

      const sendRes = await rpcCall(
        teammateCookie,
        "threads/send",
        { botId, text: "Hello Chief from Teammate B", clientNonce: randomUUID() },
        sharedSpaceId,
      );
      expect(sendRes.status).toBe(200);

      // Cancel any queued run from the send above before testing Stop guards explicitly.
      const thread = await system.thread.findFirstOrThrow({ where: { botId } });
      await system.run.updateMany({
        where: { threadId: thread.id },
        data: { status: "completed", completedAt: new Date() },
      });

      // 5. Stop-button guard: non-owner teammate cannot cancel Host Owner's active run,
      //    while Host Owner can stop both their own run and a teammate's run.
      const ownerTask = await system.task.create({
        data: {
          spaceId: sharedSpaceId,
          botId,
          threadId: thread.id,
          userId: ownerUserId,
          prompt: "owner work",
          status: "queued",
        },
      });
      const ownerRun = await system.run.create({
        data: {
          spaceId: sharedSpaceId,
          botId,
          threadId: thread.id,
          userId: ownerUserId,
          taskId: ownerTask.id,
          status: "running",
          trigger: "user",
        },
      });

      const blockedStop = await rpcCall(teammateCookie, "threads/stop", { botId }, sharedSpaceId);
      expect(blockedStop.status).toBe(403);
      expect((await system.run.findUniqueOrThrow({ where: { id: ownerRun.id } })).status).toBe(
        "running",
      );

      const ownerSelfStop = await rpcCall(ownerCookie, "threads/stop", { botId }, sharedSpaceId);
      expect(ownerSelfStop.status).toBe(200);
      expect((await system.run.findUniqueOrThrow({ where: { id: ownerRun.id } })).status).toBe(
        "cancelled",
      );

      const teammateTask = await system.task.create({
        data: {
          spaceId: sharedSpaceId,
          botId,
          threadId: thread.id,
          userId: teammateUserId,
          prompt: "teammate work",
          status: "queued",
        },
      });
      const teammateRun = await system.run.create({
        data: {
          spaceId: sharedSpaceId,
          botId,
          threadId: thread.id,
          userId: teammateUserId,
          taskId: teammateTask.id,
          status: "running",
          trigger: "user",
        },
      });
      const ownerOverrideStop = await rpcCall(
        ownerCookie,
        "threads/stop",
        { botId },
        sharedSpaceId,
      );
      expect(ownerOverrideStop.status).toBe(200);
      expect((await system.run.findUniqueOrThrow({ where: { id: teammateRun.id } })).status).toBe(
        "cancelled",
      );

      // 6. Host admin boundaries: regular teammate gets 403 on local-share mode & host media config,
      //    while Host Owner (space/org owner) is authorized.
      const memberShareResp = await handles.app.request("/api/loom/local-share/mode", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: webOrigin,
          cookie: teammateCookie,
          "x-odb-space-id": sharedSpaceId,
        },
        body: JSON.stringify({ mode: "lan" }),
      });
      expect(memberShareResp.status).toBe(403);

      const ownerShareResp = await handles.app.request("/api/loom/local-share/mode", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: webOrigin,
          cookie: ownerCookie,
          "x-odb-space-id": sharedSpaceId,
        },
        body: JSON.stringify({ mode: "lan" }),
      });
      expect(ownerShareResp.status).toBe(200);

      const memberMediaResp = await handles.app.request("/api/loom/media/config", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: webOrigin,
          cookie: teammateCookie,
          "x-odb-space-id": sharedSpaceId,
        },
        body: JSON.stringify({}),
      });
      expect(memberMediaResp.status).toBe(403);

      const ownerMediaResp = await handles.app.request("/api/loom/media/config", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: webOrigin,
          cookie: ownerCookie,
          "x-odb-space-id": sharedSpaceId,
        },
        body: JSON.stringify({}),
      });
      expect(ownerMediaResp.status).not.toBe(403);

      // 7. Email-targeted org invite admits ONLY the invited address.
      const aliceEmail = `alice-${suffix}@example.test`;
      const emailInviteRes = await rpcCall(
        ownerCookie,
        "organizations/invitations/create",
        { organizationId, email: aliceEmail },
        sharedSpaceId,
      );
      expect(emailInviteRes.status).toBe(200);
      const emailInvitePath = new URL(emailInviteRes.json.url as string).pathname;
      expect((await capabilities(emailInvitePath)).registrationOpen).toBe(true);

      const wrongEmailSignup = await signUp(
        { email: `mallory-${suffix}@example.test`, password: "test-password-123", name: "Mallory" },
        { [INVITE_SIGNUP_HEADER]: emailInvitePath },
      );
      expect(wrongEmailSignup.status).toBe(400);

      const rightEmailSignup = await signUp(
        { email: aliceEmail, password: "test-password-123", name: "Alice" },
        { [INVITE_SIGNUP_HEADER]: emailInvitePath },
      );
      expect(rightEmailSignup.status).toBe(200);

      // 8. One-time Space invite admits signup before acceptance and closes once consumed.
      const spaceInviteRes = await rpcCall(
        ownerCookie,
        "spaces/invites/create",
        { spaceId: sharedSpaceId },
        sharedSpaceId,
      );
      expect(spaceInviteRes.status).toBe(200);
      const spaceInvitePath = new URL(spaceInviteRes.json.url as string).pathname;
      const spaceInviteToken = spaceInvitePath.split("/").at(-1)!;
      expect((await capabilities(spaceInvitePath)).registrationOpen).toBe(true);

      const guestSignup = await signUp(
        { email: `guest-${suffix}@example.test`, password: "test-password-123", name: "Guest" },
        { [INVITE_SIGNUP_HEADER]: spaceInvitePath },
      );
      expect(guestSignup.status).toBe(200);
      const guestCookie = sessionCookieHeader(guestSignup);
      const guestAccept = await rpcCall(guestCookie, "spaces/invites/accept", {
        token: spaceInviteToken,
      });
      expect(guestAccept.status).toBe(200);

      // Consumed one-time space invite no longer admits new signups.
      expect((await capabilities(spaceInvitePath)).registrationOpen).toBe(false);
      const postConsumeSignup = await signUp(
        { email: `late-${suffix}@example.test`, password: "test-password-123", name: "Late" },
        { [INVITE_SIGNUP_HEADER]: spaceInvitePath },
      );
      expect(postConsumeSignup.status).toBe(400);

      // 9. Host Owner's Figma token is shared with teammates via real PostgreSQL SpaceMember lookup
      //    without revealing secrets or letting teammates delete the owner's token.
      const figmaDir = join(dataDir, "loom-engine");
      mkdirSync(figmaDir, { recursive: true });
      const figmaAesKey = createHash("sha256").update(encryptionKey).digest();
      const figmaIv = randomBytes(12);
      const figmaCipher = createCipheriv("aes-256-gcm", figmaAesKey, figmaIv);
      const figmaPlain = "figd_team_host_owner_secret_token_9999";
      const figmaEnc = Buffer.concat([figmaCipher.update(figmaPlain, "utf8"), figmaCipher.final()]);
      const figmaCiphertext = Buffer.concat([figmaIv, figmaCipher.getAuthTag(), figmaEnc]).toString(
        "base64",
      );
      writeFileSync(
        join(figmaDir, "figma-tokens.json"),
        JSON.stringify({
          version: 1,
          users: {
            [ownerUserId]: {
              ciphertext: figmaCiphertext,
              accountLabel: "Host Designer",
              maskedToken: "figd_••••9999",
              configuredAt: new Date().toISOString(),
            },
          },
        }),
        "utf8",
      );

      const teammateFigmaStatusRes = await handles.app.request("/api/loom/figma/token-status", {
        headers: { cookie: teammateCookie, "x-odb-space-id": sharedSpaceId },
      });
      expect(teammateFigmaStatusRes.status).toBe(200);
      const teammateFigmaStatus = (await teammateFigmaStatusRes.json()) as {
        status: {
          configured: boolean;
          origin?: string;
          maskedToken?: string;
          accountLabel?: string;
        };
      };
      expect(teammateFigmaStatus.status).toEqual(
        expect.objectContaining({
          configured: true,
          origin: "space",
          maskedToken: "figd_••••9999",
          accountLabel: "Host Designer",
        }),
      );
      expect(JSON.stringify(teammateFigmaStatus)).not.toContain(figmaPlain);

      // Teammate DELETE leaves owner's shared Figma token intact.
      const teammateDeleteFigma = await handles.app.request("/api/loom/figma/token", {
        method: "DELETE",
        headers: { cookie: teammateCookie, "x-odb-space-id": sharedSpaceId },
      });
      expect(teammateDeleteFigma.status).toBe(200);
      const ownerFigmaStatusRes = await handles.app.request("/api/loom/figma/token-status", {
        headers: { cookie: ownerCookie, "x-odb-space-id": sharedSpaceId },
      });
      const ownerFigmaStatus = (await ownerFigmaStatusRes.json()) as {
        status: { configured: boolean; origin?: string };
      };
      expect(ownerFigmaStatus.status).toEqual(
        expect.objectContaining({ configured: true, origin: "user" }),
      );
    } finally {
      await runAsSystem("cleanup team-host-e2e users", async () => {
        const users = await handles.prisma.user.findMany({
          where: { email: { in: createdEmails } },
          select: { id: true },
        });
        const userIds = users.map((user) => user.id);
        if (userIds.length > 0) {
          await handles.prisma.organization.deleteMany({
            where: { members: { some: { userId: { in: userIds }, role: "owner" } } },
          });
          await handles.prisma.user.deleteMany({ where: { id: { in: userIds } } });
        }
      });
      await handles.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
