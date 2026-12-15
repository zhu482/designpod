import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ChecksumMismatchError,
  createGenericDownloadStager,
  downloadFileResumable,
  parseAppUpdateConfig,
  resolveResumableUpdateTarget,
  resolveUpdaterCacheDir,
  sha512FileBase64,
} from "./resumable-downloader.js";

function sha512Base64(data: Buffer): string {
  return createHash("sha512").update(data).digest("base64");
}

function parseByteRange(rangeHeader: string | undefined, total: number): { start: number; end: number } | null {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
  if (!Number.isFinite(start) || start < 0 || start >= total || start > end) return null;
  return { start, end };
}

async function startRangeServer(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    requestIndex: number,
  ) => void | Promise<void>,
): Promise<{ baseUrl: string; close: () => Promise<void>; requests: { url: string; range?: string; ifRange?: string }[] }> {
  let count = 0;
  const requests: { url: string; range?: string; ifRange?: string }[] = [];
  const server = http.createServer((req, res) => {
    const idx = ++count;
    requests.push({
      url: req.url ?? "/",
      range: typeof req.headers.range === "string" ? req.headers.range : undefined,
      ifRange: typeof req.headers["if-range"] === "string" ? req.headers["if-range"] : undefined,
    });
    void handler(req, res, idx);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP server address");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

function servePayloadWithRange(payload: Buffer, req: http.IncomingMessage, res: http.ServerResponse, etag = '"v1"') {
  const range = parseByteRange(req.headers.range as string | undefined, payload.length);
  if (req.headers.range && !range) {
    res.writeHead(416, { "Content-Range": `bytes */${payload.length}` });
    res.end();
    return;
  }
  if (range) {
    const slice = payload.subarray(range.start, range.end + 1);
    res.writeHead(206, {
      "Content-Type": "application/octet-stream",
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Content-Length": String(slice.length),
      "Content-Range": `bytes ${range.start}-${range.end}/${payload.length}`,
    });
    res.end(slice);
    return;
  }
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Accept-Ranges": "bytes",
    ETag: etag,
    "Content-Length": String(payload.length),
  });
  res.end(payload);
}

describe("resumable-downloader", () => {
  let workDir: string;
  let servers: { close: () => Promise<void> }[];

  beforeEach(async () => {
    workDir = await mkdtemp(path.join(tmpdir(), "designpod-resume-"));
    servers = [];
  });

  afterEach(async () => {
    await Promise.all(servers.map((s) => s.close().catch(() => undefined)));
    await rm(workDir, { recursive: true, force: true });
  });

  it("downloads cleanly, verifies sha512, reports monotonic progress, and leaves no .part files", async () => {
    const payload = randomBytes(256 * 1024);
    const expectedSha512 = sha512Base64(payload);
    const server = await startRangeServer((req, res) => servePayloadWithRange(payload, req, res));
    servers.push(server);

    const dest = path.join(workDir, "DesignPod-0.16.2-arm64-mac.zip");
    const progress: number[] = [];
    const result = await downloadFileResumable({
      url: `${server.baseUrl}/DesignPod-0.16.2-arm64-mac.zip`,
      destinationPath: dest,
      expectedSha512,
      expectedSize: payload.length,
      onProgress: (pct) => progress.push(pct),
    });

    expect(result).toEqual({
      filePath: dest,
      bytesDownloaded: payload.length,
      resumedFromBytes: 0,
    });
    expect(await sha512FileBase64(dest)).toBe(expectedSha512);
    expect(progress[progress.length - 1]).toBe(100);
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i]!).toBeGreaterThanOrEqual(progress[i - 1]!);
    }
    expect(existsSync(`${dest}.part`)).toBe(false);
    expect(existsSync(`${dest}.part.json`)).toBe(false);
  });

  it("automatically resumes via HTTP 206 Range after a mid-stream socket disconnect", async () => {
    const payload = randomBytes(300 * 1024);
    const expectedSha512 = sha512Base64(payload);
    const cutoff = Math.floor(payload.length * 0.4);

    const server = await startRangeServer((req, res, idx) => {
      if (idx === 1) {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Accept-Ranges": "bytes",
          ETag: '"etag-1"',
          "Content-Length": String(payload.length),
        });
        res.flushHeaders();
        res.write(payload.subarray(0, cutoff), () => {
          // Give the client event loop a moment to receive & flush the first chunk, then drop TCP.
          setTimeout(() => res.socket?.destroy(), 20);
        });
        return;
      }
      servePayloadWithRange(payload, req, res, '"etag-1"');
    });
    servers.push(server);

    const dest = path.join(workDir, "bundle.zip");
    const progress: number[] = [];
    const result = await downloadFileResumable({
      url: `${server.baseUrl}/bundle.zip`,
      destinationPath: dest,
      expectedSha512,
      expectedSize: payload.length,
      sleep: async () => undefined,
      onProgress: (pct) => progress.push(pct),
    });

    expect(server.requests.length).toBe(2);
    expect(server.requests[0]!.range).toBeUndefined();
    expect(server.requests[1]!.range).toBe(`bytes=${cutoff}-`);
    expect(server.requests[1]!.ifRange).toBe('"etag-1"');
    expect(await sha512FileBase64(dest)).toBe(expectedSha512);
    expect(result.bytesDownloaded).toBe(payload.length);
    expect(progress[progress.length - 1]).toBe(100);
    expect(existsSync(`${dest}.part`)).toBe(false);
    expect(existsSync(`${dest}.part.json`)).toBe(false);
  });

  it("resumes from the persisted .part file across restarts when the first download aborts midway", async () => {
    const payload = randomBytes(400 * 1024);
    const expectedSha512 = sha512Base64(payload);
    const firstController = new AbortController();
    const half = Math.floor(payload.length * 0.5);

    const server = await startRangeServer((req, res, idx) => {
      if (idx === 1) {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Accept-Ranges": "bytes",
          ETag: '"restart-etag"',
          "Content-Length": String(payload.length),
        });
        res.write(payload.subarray(0, half));
        // Hold stream open until test aborts once the first chunk hits disk.
        return;
      }
      servePayloadWithRange(payload, req, res, '"restart-etag"');
    });
    servers.push(server);

    const dest = path.join(workDir, "restart.zip");
    const firstAttempt = downloadFileResumable({
      url: `${server.baseUrl}/restart.zip`,
      destinationPath: dest,
      expectedSha512,
      expectedSize: payload.length,
      signal: firstController.signal,
      onProgress: (pct) => {
        if (pct >= 45 && !firstController.signal.aborted) {
          firstController.abort(new Error("App quit mid-download"));
        }
      },
    });

    await expect(firstAttempt).rejects.toThrow("App quit mid-download");
    expect(existsSync(`${dest}.part`)).toBe(true);
    expect(existsSync(`${dest}.part.json`)).toBe(true);
    expect(existsSync(dest)).toBe(false);

    const secondResult = await downloadFileResumable({
      url: `${server.baseUrl}/restart.zip`,
      destinationPath: dest,
      expectedSha512,
      expectedSize: payload.length,
    });

    expect(secondResult.resumedFromBytes).toBeGreaterThan(0);
    expect(secondResult.resumedFromBytes).toBeLessThanOrEqual(half);
    expect(secondResult.resumedFromBytes + secondResult.bytesDownloaded).toBe(payload.length);
    expect(server.requests[1]!.range).toBe(`bytes=${secondResult.resumedFromBytes}-`);
    expect(await sha512FileBase64(dest)).toBe(expectedSha512);
    expect(existsSync(`${dest}.part`)).toBe(false);
    expect(existsSync(`${dest}.part.json`)).toBe(false);
  });

  it("discards a stale .part when expectedSha512 changes for a newer version", async () => {
    const newPayload = randomBytes(128 * 1024);
    const newSha = sha512Base64(newPayload);
    const server = await startRangeServer((req, res) => servePayloadWithRange(newPayload, req, res));
    servers.push(server);

    const dest = path.join(workDir, "update.zip");
    await writeFile(`${dest}.part`, randomBytes(64 * 1024));
    await writeFile(
      `${dest}.part.json`,
      JSON.stringify({ url: `${server.baseUrl}/old.zip`, expectedSha512: "old-sha", expectedSize: 99999 }),
    );

    const result = await downloadFileResumable({
      url: `${server.baseUrl}/update.zip`,
      destinationPath: dest,
      expectedSha512: newSha,
      expectedSize: newPayload.length,
    });

    expect(result.resumedFromBytes).toBe(0);
    expect(result.bytesDownloaded).toBe(newPayload.length);
    expect(server.requests[0]!.range).toBeUndefined();
    expect(await sha512FileBase64(dest)).toBe(newSha);
  });

  it("throws ChecksumMismatchError and removes corrupted .part artifacts without promoting", async () => {
    const payload = randomBytes(64 * 1024);
    const server = await startRangeServer((req, res) => servePayloadWithRange(payload, req, res));
    servers.push(server);

    const dest = path.join(workDir, "corrupt.zip");
    await expect(
      downloadFileResumable({
        url: `${server.baseUrl}/corrupt.zip`,
        destinationPath: dest,
        expectedSha512: "definitely-wrong-sha512",
        expectedSize: payload.length,
      }),
    ).rejects.toBeInstanceOf(ChecksumMismatchError);

    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
    expect(existsSync(`${dest}.part.json`)).toBe(false);
  });

  it("parses app-update.yml, resolves cache dirs, and selects architecture-matching targets", () => {
    const cfg = parseAppUpdateConfig(
      "provider: generic\nurl: https://assets.bezier.top/releases/desktop\nupdaterCacheDirName: odb-updater\n",
    );
    expect(cfg).toEqual({
      provider: "generic",
      url: "https://assets.bezier.top/releases/desktop",
      updaterCacheDirName: "odb-updater",
    });

    expect(resolveUpdaterCacheDir("odb-updater", "darwin", {}, "/Users/demo")).toBe(
      "/Users/demo/Library/Caches/odb-updater",
    );
    expect(
      resolveUpdaterCacheDir("odb-updater", "win32", { LOCALAPPDATA: "C:\\Local" }, "C:\\Users\\d"),
    ).toBe(path.join("C:\\Local", "odb-updater"));

    const payload = {
      version: "0.16.2",
      files: [
        { url: "DesignPod-0.16.2-arm64.dmg", sha512: "dmgsha", size: 10 },
        { url: "DesignPod-0.16.2-arm64-mac.zip", sha512: "zipsha", size: 20 },
      ],
    };
    expect(resolveResumableUpdateTarget(cfg!, payload, "darwin", "arm64")).toEqual({
      url: "https://assets.bezier.top/releases/desktop/DesignPod-0.16.2-arm64-mac.zip",
      fileName: "DesignPod-0.16.2-arm64-mac.zip",
      sha512: "zipsha",
      size: 20,
    });
  });

  it("stages pending cache via resumable download when no update.zip baseline exists, and delegates otherwise", async () => {
    const payload = randomBytes(96 * 1024);
    const expectedSha512 = sha512Base64(payload);
    const server = await startRangeServer((req, res) => servePayloadWithRange(payload, req, res));
    servers.push(server);

    const cacheDir = path.join(workDir, "odb-updater");
    const appUpdatePath = path.join(workDir, "app-update.yml");
    await writeFile(
      appUpdatePath,
      `provider: generic\nurl: ${server.baseUrl}\nupdaterCacheDirName: odb-updater\n`,
      "utf8",
    );

    const stager = createGenericDownloadStager({
      appUpdateConfigPath: appUpdatePath,
      platform: "darwin",
      arch: "arm64",
      cacheDirOverride: cacheDir,
      allowLocalhostHttp: true,
    });

    const updateInfo = {
      version: "0.16.2",
      files: [
        { url: "DesignPod-0.16.2-arm64-mac.zip", sha512: expectedSha512, size: payload.length },
      ],
    };

    // 1. Fresh install (no cached update.zip) -> staged via resumable downloader + update-info.json.
    const seenPct: number[] = [];
    expect(await stager(updateInfo, (p) => seenPct.push(p))).toBe("staged");
    const stagedZip = path.join(cacheDir, "pending", "DesignPod-0.16.2-arm64-mac.zip");
    expect(await sha512FileBase64(stagedZip)).toBe(expectedSha512);
    expect(
      JSON.parse(await readFile(path.join(cacheDir, "pending", "update-info.json"), "utf8")),
    ).toEqual({
      fileName: "DesignPod-0.16.2-arm64-mac.zip",
      sha512: expectedSha512,
      isAdminRightsRequired: false,
    });
    expect(seenPct[seenPct.length - 1]).toBe(100);

    // 2. Clean pending and simulate an existing cached update.zip baseline -> use-updater (blockmap diff).
    await rm(path.join(cacheDir, "pending"), { recursive: true, force: true });
    await writeFile(path.join(cacheDir, "update.zip"), "previous-zip");
    expect(await stager(updateInfo, () => undefined)).toBe("use-updater");

    // 3. With a partial download already on disk OR forceResumable=true -> staged directly.
    await mkdir(path.join(cacheDir, "pending"), { recursive: true });
    expect(await stager(updateInfo, () => undefined, { forceResumable: true })).toBe("staged");
  });
});
