import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as zlib from "node:zlib";
import type { LoomFigmaImportResult } from "@designpod/canvas-contracts/ipc";
import type { Actor } from "@designpod/contracts";
import type { KiwiSchema } from "@designpod/studio-engine/figma/kiwi-decode";
import { encodeKiwiMessage, KiwiByteBuffer } from "@designpod/studio-engine/figma/kiwi-decode";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isBlockedProxyIp } from "./loom-figma-routes.js";
import { mountLoomRoutes } from "./loom-routes.js";

const KIWI_TYPES = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
const KIWI_KINDS = ["ENUM", "STRUCT", "MESSAGE"];

function encodeBinarySchema(schema: KiwiSchema): Uint8Array {
  const indexByName = new Map<string, number>();
  schema.definitions.forEach((d, idx) => {
    indexByName.set(d.name, idx);
  });
  const bb = new KiwiByteBuffer();
  bb.writeVarUint(schema.definitions.length);
  for (const def of schema.definitions) {
    bb.writeString(def.name);
    bb.writeByte(KIWI_KINDS.indexOf(def.kind));
    bb.writeVarUint(def.fields.length);
    for (const field of def.fields) {
      bb.writeString(field.name);
      let rawType = 0;
      if (def.kind !== "ENUM" && field.type) {
        const primIdx = KIWI_TYPES.indexOf(field.type);
        rawType = primIdx >= 0 ? ~primIdx : (indexByName.get(field.type) ?? 0);
      }
      bb.writeVarInt(rawType);
      bb.writeByte(field.isArray ? 1 : 0);
      bb.writeVarUint(field.value);
    }
  }
  return bb.toUint8Array();
}

function buildClipboardPayloadBase64(): string {
  const schema: KiwiSchema = {
    definitions: [
      {
        name: "GUID",
        kind: "STRUCT",
        fields: [
          { name: "sessionID", type: "uint", isArray: false, value: 1 },
          { name: "localID", type: "uint", isArray: false, value: 2 },
        ],
      },
      {
        name: "ParentIndex",
        kind: "STRUCT",
        fields: [
          { name: "guid", type: "GUID", isArray: false, value: 1 },
          { name: "position", type: "string", isArray: false, value: 2 },
        ],
      },
      {
        name: "Vector",
        kind: "STRUCT",
        fields: [
          { name: "x", type: "float", isArray: false, value: 1 },
          { name: "y", type: "float", isArray: false, value: 2 },
        ],
      },
      {
        name: "Matrix",
        kind: "STRUCT",
        fields: [
          { name: "m00", type: "float", isArray: false, value: 1 },
          { name: "m01", type: "float", isArray: false, value: 2 },
          { name: "m02", type: "float", isArray: false, value: 3 },
          { name: "m10", type: "float", isArray: false, value: 4 },
          { name: "m11", type: "float", isArray: false, value: 5 },
          { name: "m12", type: "float", isArray: false, value: 6 },
        ],
      },
      {
        name: "NodeChange",
        kind: "MESSAGE",
        fields: [
          { name: "guid", type: "GUID", isArray: false, value: 1 },
          { name: "parentIndex", type: "ParentIndex", isArray: false, value: 2 },
          { name: "type", type: "string", isArray: false, value: 3 },
          { name: "name", type: "string", isArray: false, value: 4 },
          { name: "size", type: "Vector", isArray: false, value: 5 },
          { name: "transform", type: "Matrix", isArray: false, value: 6 },
          { name: "visible", type: "bool", isArray: false, value: 7 },
        ],
      },
      {
        name: "Message",
        kind: "MESSAGE",
        fields: [{ name: "nodeChanges", type: "NodeChange", isArray: true, value: 1 }],
      },
    ],
  };

  const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const msgBytes = encodeKiwiMessage(schema, "Message", {
    nodeChanges: [
      { guid: { sessionID: 0, localID: 0 }, type: "DOCUMENT", name: "Document", visible: true },
      {
        guid: { sessionID: 0, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 0 }, position: "!" },
        type: "CANVAS",
        name: "Page 1",
        visible: true,
      },
      {
        guid: { sessionID: 1, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 1 }, position: "!" },
        type: "FRAME",
        name: "Navbar Frame",
        size: { x: 1200, y: 80 },
        transform: identity,
        visible: true,
      },
    ],
  });

  const schemaComp = zlib.deflateRawSync(encodeBinarySchema(schema));
  const msgComp = zlib.deflateRawSync(msgBytes);
  const buf = Buffer.alloc(12 + 4 + schemaComp.length + 4 + msgComp.length);
  buf.write("fig-kiwi", 0, "ascii");
  buf.writeUInt32LE(20, 8);
  let pos = 12;
  buf.writeUInt32LE(schemaComp.length, pos);
  pos += 4;
  Buffer.from(schemaComp).copy(buf, pos);
  pos += schemaComp.length;
  buf.writeUInt32LE(msgComp.length, pos);
  pos += 4;
  Buffer.from(msgComp).copy(buf, pos);
  return buf.toString("base64");
}

describe("POST /api/loom/figma/import-file clipboard mode", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-api-figma-"));
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-figma",
      email: "designer@example.com",
      isDeploymentOwner: true,
    };
    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => actor,
    });
    closeLoom = mounted.close;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("imports raw clipboard fig-kiwi bytes, emits previewHtmlPath/designSystemMarkdown, and serves preview HTML", async () => {
    const res = await app.request("/api/loom/figma/import-file", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        agentId: "bot-1",
        filename: "figma-clipboard.fig",
        base64: buildClipboardPayloadBase64(),
        source: "clipboard",
        clipboardMeta: { fileKey: "abc123", dataType: "scene" },
      }),
    });

    expect(res.status).toBe(200);
    const result = (await res.json()) as LoomFigmaImportResult;
    expect(result.label).toBe("Navbar Frame");
    expect(result.source).toBe("clipboard");
    expect(result.frameSize).toEqual({ width: 1200, height: 80 });
    expect(result.previewHtmlPath).toBe("figma/Navbar-Frame/preview.html");
    expect(result.designSystemMarkdown).toContain("# Navbar Frame Design System");

    const fileRes = await app.request(`/api/loom/files/agent/bot-1/${result.previewHtmlPath!}`);
    expect(fileRes.status).toBe(200);
    const html = await fileRes.text();
    expect(html).toContain("Navbar Frame");
  });
});

describe("Figma token + official REST import routes", () => {
  const TOKEN = "figd_route_token_abcdefghijklmn9876";
  const SVG =
    '<svg width="640" height="360" viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="360" fill="#222"/></svg>';
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;
  let figmaMode: "ok" | "rate-limited" = "ok";
  const fetchCalls: string[] = [];
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    figmaMode = "ok";
    fetchCalls.length = 0;
    tmpDir = mkdtempSync(join(tmpdir(), "odb-api-figma-token-"));
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      fetchCalls.push(url);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (url.endsWith("/v1/me"))
        return json({ id: "7", handle: "designer", email: "d@example.com" });
      if (url.includes("/nodes?ids=")) {
        if (figmaMode === "rate-limited") return new Response("slow down", { status: 429 });
        return json({
          name: "File",
          lastModified: "2026-12-11T00:00:00Z",
          nodes: {
            "1:2": {
              document: {
                id: "1:2",
                name: "Landing",
                type: "FRAME",
                absoluteBoundingBox: { x: 0, y: 0, width: 640, height: 360 },
              },
            },
          },
        });
      }
      if (url.includes("/v1/images/")) return json({ images: { "1:2": "https://s3.test/r.svg" } });
      if (url === "https://s3.test/r.svg") return new Response(SVG, { status: 200 });
      return realFetch(input as RequestInfo);
    });
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-figma",
      email: "designer@example.com",
      isDeploymentOwner: true,
    };
    app = new Hono();
    closeLoom = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => actor,
    }).close;
  });

  afterEach(() => {
    closeLoom();
    vi.unstubAllGlobals();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("asks for a token before importing a link, then imports it officially once connected", async () => {
    const before = await post("/api/loom/figma/import-url", {
      agentId: "bot-1",
      url: "https://www.figma.com/design/AbC123/Landing?node-id=1-2",
    });
    expect(before.status).toBe(409);
    expect(await before.json()).toEqual(expect.objectContaining({ code: "FIGMA_TOKEN_REQUIRED" }));

    const saved = await post("/api/loom/figma/token", { token: TOKEN });
    expect(saved.status).toBe(200);
    const savedBody = (await saved.json()) as { status: Record<string, unknown> };
    expect(savedBody.status).toEqual(
      expect.objectContaining({
        configured: true,
        origin: "user",
        accountLabel: "designer (d@example.com)",
        maskedToken: "figd_••••9876",
      }),
    );
    // The secret never leaves the server in plaintext.
    expect(JSON.stringify(savedBody)).not.toContain(TOKEN);

    const apps = (await (await app.request("/api/loom/app-clis/status")).json()) as {
      items: Array<{ id: string; authenticated: boolean; accountLabel: string | null }>;
    };
    expect(apps.items.find((item) => item.id === "figma")).toEqual(
      expect.objectContaining({ authenticated: true, accountLabel: "designer (d@example.com)" }),
    );

    const imported = await post("/api/loom/figma/import-url", {
      agentId: "bot-1",
      url: "https://www.figma.com/design/AbC123/Landing?node-id=1-2",
    });
    expect(imported.status).toBe(200);
    const result = (await imported.json()) as LoomFigmaImportResult;
    expect(result.renderMode).toBe("official-rest-svg");
    expect(result.frameSize).toEqual({ width: 640, height: 360 });

    const removed = await app.request("/api/loom/figma/token", { method: "DELETE" });
    expect(((await removed.json()) as { status: { configured: boolean } }).status.configured).toBe(
      false,
    );
  });

  it("uses the official render for clipboard pastes and falls back offline on rate limits", async () => {
    await post("/api/loom/figma/token", { token: TOKEN });
    const paste = () =>
      post("/api/loom/figma/import-file", {
        agentId: "bot-1",
        filename: "figma-clipboard.fig",
        base64: buildClipboardPayloadBase64(),
        source: "clipboard",
        clipboardMeta: { fileKey: "AbC123", selectedNodeData: "1:2|4|0|0" },
      });

    const official = (await (await paste()).json()) as LoomFigmaImportResult;
    expect(official.renderMode).toBe("official-rest-svg");
    expect(official.label).toBe("Landing");

    figmaMode = "rate-limited";
    const offline = (await (await paste()).json()) as LoomFigmaImportResult;
    expect(offline.renderMode).toBe("offline-kiwi");
    expect(offline.label).toBe("Navbar Frame");
    expect(offline.fallbackReason).toContain("rate_limited");
  });

  it("stores a marketplace Figma token in the same place canvas paste reads it from", async () => {
    const res = await post("/api/loom/app-clis/figma/configure-token", { token: TOKEN });
    expect(res.status).toBe(200);
    const status = (await (await app.request("/api/loom/figma/token-status")).json()) as {
      status: { configured: boolean; accountLabel?: string };
    };
    expect(status.status).toEqual(
      expect.objectContaining({ configured: true, accountLabel: "designer (d@example.com)" }),
    );
    await post("/api/loom/app-clis/figma/disconnect", {});
    const after = (await (await app.request("/api/loom/figma/token-status")).json()) as {
      status: { configured: boolean };
    };
    expect(after.status.configured).toBe(false);
  });

  it("rejects an invalid token without saving it", async () => {
    vi.stubGlobal("fetch", async () => new Response("bad", { status: 403 }));
    const res = await post("/api/loom/figma/token", { token: TOKEN });
    expect(res.status).toBe(400);
    const status = (await (await app.request("/api/loom/figma/token-status")).json()) as {
      status: { configured: boolean };
    };
    expect(status.status.configured).toBe(false);
  });

  it("lets Space teammates inherit the owner's Figma token while isolating outsiders and keeping owner config intact", async () => {
    const owner: Actor = {
      userId: "owner-1",
      spaceId: "shared-space",
      email: "owner@example.com",
      isDeploymentOwner: true,
    };
    const teammate: Actor = {
      userId: "teammate-1",
      spaceId: "shared-space",
      email: "teammate@example.com",
    };
    const outsider: Actor = {
      userId: "outsider-1",
      spaceId: "other-space",
      email: "outsider@example.com",
    };
    let currentActor: Actor = owner;
    const sharedDir = mkdtempSync(join(tmpdir(), "odb-api-figma-shared-"));
    const sharedApp = new Hono();
    const mounted = mountLoomRoutes(sharedApp, {
      dataDir: sharedDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => currentActor,
      prisma: {
        spaceMember: {
          findMany: async ({ where }: { where: { spaceId: string } }) =>
            where.spaceId === "shared-space" ? [{ userId: "owner-1" }] : [{ userId: "outsider-1" }],
        },
      } as never,
    });

    const postAs = (actor: Actor, path: string, body: unknown) => {
      currentActor = actor;
      return sharedApp.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    };

    try {
      await postAs(owner, "/api/loom/figma/token", { token: TOKEN });

      currentActor = teammate;
      const teammateStatus = (await (
        await sharedApp.request("/api/loom/figma/token-status")
      ).json()) as {
        status: { configured: boolean; origin?: string; maskedToken?: string };
      };
      expect(teammateStatus.status).toEqual(
        expect.objectContaining({
          configured: true,
          origin: "space",
          maskedToken: "figd_••••9876",
        }),
      );
      expect(JSON.stringify(teammateStatus)).not.toContain(TOKEN);

      const imported = await postAs(teammate, "/api/loom/figma/import-url", {
        agentId: "bot-1",
        url: "https://www.figma.com/design/AbC123/Landing?node-id=1-2",
      });
      expect(imported.status).toBe(200);

      // Outsider in another Space never inherits owner's token.
      currentActor = outsider;
      const outsiderStatus = (await (
        await sharedApp.request("/api/loom/figma/token-status")
      ).json()) as {
        status: { configured: boolean };
      };
      expect(outsiderStatus.status.configured).toBe(false);

      // Teammate DELETE only clears their own personal override and leaves owner's token intact.
      currentActor = teammate;
      await sharedApp.request("/api/loom/figma/token", { method: "DELETE" });
      currentActor = owner;
      const ownerStatusAfter = (await (
        await sharedApp.request("/api/loom/figma/token-status")
      ).json()) as {
        status: { configured: boolean; origin?: string };
      };
      expect(ownerStatusAfter.status).toEqual(
        expect.objectContaining({ configured: true, origin: "user" }),
      );

      // Teammate saving a personal override shows origin=user and reverts to origin=space on DELETE.
      const memberToken = "figd_member_personal_override_1234";
      const overrideRes = await postAs(teammate, "/api/loom/figma/token", { token: memberToken });
      expect((await overrideRes.json()).status).toEqual(
        expect.objectContaining({ configured: true, origin: "user", maskedToken: "figd_••••1234" }),
      );
      currentActor = teammate;
      const reverted = (await (
        await sharedApp.request("/api/loom/figma/token", { method: "DELETE" })
      ).json()) as {
        status: { configured: boolean; origin?: string; maskedToken?: string };
      };
      expect(reverted.status).toEqual(
        expect.objectContaining({
          configured: true,
          origin: "space",
          maskedToken: "figd_••••9876",
        }),
      );
    } finally {
      mounted.close();
      rmSync(sharedDir, { recursive: true, force: true });
    }
  });

  it("blocks private/loopback SSRF targets and proxies valid external images safely", async () => {
    expect(isBlockedProxyIp("127.0.0.1")).toBe(true);
    expect(isBlockedProxyIp("10.0.0.1")).toBe(true);
    expect(isBlockedProxyIp("172.16.5.4")).toBe(true);
    expect(isBlockedProxyIp("192.168.1.1")).toBe(true);
    expect(isBlockedProxyIp("169.254.169.254")).toBe(true);
    expect(isBlockedProxyIp("100.64.0.1")).toBe(true);
    expect(isBlockedProxyIp("0.0.0.0")).toBe(true);
    expect(isBlockedProxyIp("::1")).toBe(true);
    expect(isBlockedProxyIp("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedProxyIp("fe80::1")).toBe(true);
    expect(isBlockedProxyIp("fc00::1")).toBe(true);
    expect(isBlockedProxyIp("93.184.216.34")).toBe(false);
    expect(isBlockedProxyIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);

    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://93.184.216.34/redir.png") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/secret.png" },
        });
      }
      if (url === "https://93.184.216.34/page.html") {
        return new Response("<html>not an image</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url === "https://93.184.216.34/photo.png") {
        return new Response(pngBytes, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return realFetch(input as RequestInfo);
    });

    const badScheme = await app.request(
      `/api/loom/figma/image-proxy?url=${encodeURIComponent("file:///etc/passwd")}`,
    );
    expect(badScheme.status).toBe(400);

    const localhostRes = await app.request(
      `/api/loom/figma/image-proxy?url=${encodeURIComponent("http://localhost:3100/x.png")}`,
    );
    expect(localhostRes.status).toBe(400);

    const metaRes = await app.request(
      `/api/loom/figma/image-proxy?url=${encodeURIComponent("http://169.254.169.254/latest/meta-data")}`,
    );
    expect(metaRes.status).toBe(400);

    const redirSsrf = await app.request(
      `/api/loom/figma/image-proxy?url=${encodeURIComponent("https://93.184.216.34/redir.png")}`,
    );
    expect(redirSsrf.status).toBe(400);

    const htmlRes = await app.request(
      `/api/loom/figma/image-proxy?url=${encodeURIComponent("https://93.184.216.34/page.html")}`,
    );
    expect(htmlRes.status).toBe(415);

    const okRes = await app.request(
      `/api/loom/figma/image-proxy?url=${encodeURIComponent("https://93.184.216.34/photo.png")}`,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await okRes.arrayBuffer())).toEqual(pngBytes);

    const anonDir = mkdtempSync(join(tmpdir(), "odb-api-figma-anon-"));
    const anonApp = new Hono();
    const anonHandle = mountLoomRoutes(anonApp, {
      dataDir: anonDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => null,
    });
    try {
      const unauth = await anonApp.request(
        `/api/loom/figma/image-proxy?url=${encodeURIComponent("https://93.184.216.34/photo.png")}`,
      );
      expect(unauth.status).toBe(401);
      const unauthBake = await anonApp.request("/api/loom/figma/bake-glyphs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ regularChars: ["A"] }),
      });
      expect(unauthBake.status).toBe(401);
    } finally {
      anonHandle.close();
      rmSync(anonDir, { recursive: true, force: true });
    }
  });

  it("bakes normalized glyph outlines for Figma clipboard derivedTextData", async () => {
    const res = await post("/api/loom/figma/bake-glyphs", {
      regularChars: ["A", "i", "世", " "],
      boldChars: ["A", "世"],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ascent: number;
      regular: Record<string, { b64: string; adv: number }>;
      bold: Record<string, { b64: string; adv: number }>;
    };
    expect(body.ok).toBe(true);
    expect(body.ascent).toBeGreaterThan(0.5);
    expect(body.ascent).toBeLessThanOrEqual(1.2);
    // On hosts with system TrueType fonts (macOS / Linux), outlines are non-empty.
    for (const entry of Object.values(body.regular)) {
      expect(typeof entry.b64).toBe("string");
      expect(entry.adv).toBeGreaterThan(0);
    }
    if (body.regular.A) {
      expect(Buffer.from(body.regular.A.b64, "base64").length).toBeGreaterThan(8);
    }
  });
});
