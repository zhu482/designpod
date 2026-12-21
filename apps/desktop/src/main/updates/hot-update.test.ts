import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  compareSemver,
  HotUpdateManager,
  parseShellFeedVersion,
  signHotUpdateManifest,
  verifyHotUpdateManifestSignature,
} from "./hot-update.js";

const DEPS_HASH = "a".repeat(64);
const ALT_DEPS_HASH = "b".repeat(64);

function sha512Base64(data: Buffer): string {
  return crypto.createHash("sha512").update(data).digest("base64");
}

async function createFakeServerTree(
  baseDir: string,
  version: string,
  depsHash: string,
  withNodeModules = false,
): Promise<void> {
  const files = [
    "apps/api/dist/index.js",
    "apps/worker/dist/index.js",
    "apps/web/dist-server/index.js",
    "apps/api/dist/cli/migrate-database.js",
    "web/index.html",
  ];
  for (const rel of files) {
    const full = path.join(baseDir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, `// ${version} ${rel}\n`, "utf8");
  }
  await writeFile(
    path.join(baseDir, "manifest.json"),
    JSON.stringify({
      version,
      depsHash,
      entrypoints: {
        api: "apps/api/dist/index.js",
        worker: "apps/worker/dist/index.js",
        web: "apps/web/dist-server/index.js",
        migrate: "apps/api/dist/cli/migrate-database.js",
      },
    }),
    "utf8",
  );
  if (withNodeModules) {
    await mkdir(path.join(baseDir, "node_modules", ".pnpm"), { recursive: true });
    await mkdir(path.join(baseDir, "infra"), { recursive: true });
  }
}

async function createHotTarGz(
  workDir: string,
  version: string,
  depsHash: string,
): Promise<{ archivePath: string; bytes: Buffer; sha512: string }> {
  const stage = path.join(workDir, `tar-stage-${version}`);
  await createFakeServerTree(stage, version, depsHash, false);
  const archivePath = path.join(workDir, `hot-update-${version}.tar.gz`);
  execFileSync("tar", ["-C", stage, "-czf", archivePath, "."]);
  const bytes = await readFile(archivePath);
  return { archivePath, bytes, sha512: sha512Base64(bytes) };
}

describe("HotUpdateManager", () => {
  let workDir: string;
  let bundledServerDir: string;
  let bundledWebDir: string;
  let hotUpdatesDir: string;
  let privateKeyPem: string;
  let publicKeyPem: string;
  let servers: http.Server[];

  beforeEach(async () => {
    workDir = await mkdtemp(path.join(tmpdir(), "designpod-hot-test-"));
    bundledServerDir = path.join(workDir, "app", "Resources", "designpod-server");
    bundledWebDir = path.join(workDir, "app", "Resources", "web");
    hotUpdatesDir = path.join(workDir, "userData", "hot-updates");
    await createFakeServerTree(bundledServerDir, "0.16.1", DEPS_HASH, true);
    await mkdir(bundledWebDir, { recursive: true });
    await writeFile(path.join(bundledWebDir, "index.html"), "<html>bundled</html>");

    const pair = crypto.generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    privateKeyPem = pair.privateKey;
    publicKeyPem = pair.publicKey;
    servers = [];
  });

  afterEach(async () => {
    await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
    await rm(workDir, { recursive: true, force: true });
  });

  async function startHotServer(
    routes: Record<
      string,
      Buffer | string | ((req: http.IncomingMessage, res: http.ServerResponse) => void)
    >,
  ) {
    const server = http.createServer((req, res) => {
      const handler = routes[req.url ?? "/"];
      if (!handler) {
        res.writeHead(404).end();
        return;
      }
      if (typeof handler === "function") {
        handler(req, res);
        return;
      }
      if (typeof handler === "string") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(handler);
        return;
      }
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const end = match[2]
            ? Math.min(handler.length - 1, Number(match[2]))
            : handler.length - 1;
          const slice = handler.subarray(start, end + 1);
          res.writeHead(206, {
            "Content-Type": "application/gzip",
            "Accept-Ranges": "bytes",
            "Content-Length": String(slice.length),
            "Content-Range": `bytes ${start}-${end}/${handler.length}`,
          });
          res.end(slice);
          return;
        }
      }
      res.writeHead(200, {
        "Content-Type": "application/gzip",
        "Accept-Ranges": "bytes",
        "Content-Length": String(handler.length),
      });
      res.end(handler);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    servers.push(server);
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
    return `http://127.0.0.1:${addr.port}`;
  }

  function makeManager(
    feedUrl: string,
    shellVersion = "0.16.1",
    bundledDepsHash: string | null = DEPS_HASH,
  ) {
    return new HotUpdateManager({
      hotUpdatesDir,
      shellVersion,
      bundledDepsHash,
      bundledServerDir,
      bundledWebDir,
      feedUrl,
      publicKeyPem,
      allowLocalhostHttp: true,
    });
  }

  it("compares strict semver triples and rejects tampered Ed25519 manifests", () => {
    expect(compareSemver("0.16.2", "0.16.1")).toBe(1);
    expect(compareSemver("0.16.1", "0.16.1")).toBe(0);
    expect(compareSemver("0.16.0", "0.16.1")).toBe(-1);
    expect(compareSemver("0.16.1-beta.1", "0.16.1")).toBeNull();

    const signed = signHotUpdateManifest(
      {
        version: "0.16.2",
        minShellVersion: "0.16.1",
        depsHash: DEPS_HASH,
        url: "https://assets.bezier.top/releases/desktop/hot-update-0.16.2.tar.gz",
        sha512: "abc",
        size: 123,
        releaseDate: "2026-12-15T00:00:00.000Z",
      },
      privateKeyPem,
    );
    expect(verifyHotUpdateManifestSignature(signed, publicKeyPem)).toBe(true);
    expect(
      verifyHotUpdateManifestSignature(
        { ...signed, url: "https://evil.example/payload.tar.gz" },
        publicKeyPem,
      ),
    ).toBe(false);
    expect(verifyHotUpdateManifestSignature({ ...signed, sha512: "tampered" }, publicKeyPem)).toBe(
      false,
    );
    expect(verifyHotUpdateManifestSignature({ ...signed, version: "0.16.9" }, publicKeyPem)).toBe(
      false,
    );
    expect(
      verifyHotUpdateManifestSignature({ ...signed, depsHash: ALT_DEPS_HASH }, publicKeyPem),
    ).toBe(false);
  });

  it("returns shell-required when depsHash or minShellVersion is incompatible", async () => {
    const manifestDepsMismatch = signHotUpdateManifest(
      {
        version: "0.16.2",
        minShellVersion: "0.16.1",
        depsHash: ALT_DEPS_HASH,
        url: "http://127.0.0.1:9999/hot.tar.gz",
        sha512: "abc",
        size: 100,
        releaseDate: "2026-12-15T00:00:00.000Z",
      },
      privateKeyPem,
    );
    const url1 = await startHotServer({
      "/hot-update-mac.json": JSON.stringify(manifestDepsMismatch),
    });
    expect(await makeManager(url1).checkForHotUpdate()).toEqual({ kind: "shell-required" });

    const manifestShellTooOld = signHotUpdateManifest(
      {
        version: "0.17.0",
        minShellVersion: "0.17.0",
        depsHash: DEPS_HASH,
        url: "http://127.0.0.1:9999/hot.tar.gz",
        sha512: "abc",
        size: 100,
        releaseDate: "2026-12-15T00:00:00.000Z",
      },
      privateKeyPem,
    );
    const url2 = await startHotServer({
      "/hot-update-mac.json": JSON.stringify(manifestShellTooOld),
    });
    expect(await makeManager(url2, "0.16.1").checkForHotUpdate()).toEqual({
      kind: "shell-required",
    });
  });

  it("parses strict top-level version values from latest-mac.yml", () => {
    expect(parseShellFeedVersion("version: 0.16.23\nfiles:\n  - version: 9.9.9\n")).toBe("0.16.23");
    expect(parseShellFeedVersion('version: "0.16.23"\n')).toBe("0.16.23");
    expect(parseShellFeedVersion("version: '0.16.23'\n")).toBe("0.16.23");
    expect(parseShellFeedVersion("# version: 0.16.23\nversion: 0.16.23-beta.1\n")).toBeNull();
    expect(parseShellFeedVersion("  version: 0.16.23\n")).toBeNull();
  });

  it("returns shell-required when live latest-mac.yml is newer than the hot manifest", async () => {
    const manifest = signHotUpdateManifest(
      {
        version: "0.16.20",
        minShellVersion: "0.16.14",
        depsHash: DEPS_HASH,
        url: "http://127.0.0.1:9999/hot-update-0.16.20.tar.gz",
        sha512: "abc",
        size: 100,
        releaseDate: "2026-12-18T00:00:00.000Z",
      },
      privateKeyPem,
    );
    const url = await startHotServer({
      "/hot-update-mac.json": JSON.stringify(manifest),
      "/latest-mac.yml": "version: 0.16.23\npath: DesignPod-0.16.23-arm64-mac.zip\n",
    });
    expect(await makeManager(url, "0.16.14").checkForHotUpdate()).toEqual({
      kind: "shell-required",
    });
  });

  it("allows hot updates when live latest-mac.yml matches or trails the hot manifest", async () => {
    const manifest = signHotUpdateManifest(
      {
        version: "0.16.23",
        minShellVersion: "0.16.14",
        depsHash: DEPS_HASH,
        url: "http://127.0.0.1:9999/hot-update-0.16.23.tar.gz",
        sha512: "abc",
        size: 100,
        releaseDate: "2026-12-19T00:00:00.000Z",
      },
      privateKeyPem,
    );
    const sameUrl = await startHotServer({
      "/hot-update-mac.json": JSON.stringify(manifest),
      "/latest-mac.yml": "version: 0.16.23\n",
    });
    expect(await makeManager(sameUrl, "0.16.14").checkForHotUpdate()).toMatchObject({
      kind: "hot",
      version: "0.16.23",
    });

    const olderUrl = await startHotServer({
      "/hot-update-mac.json": JSON.stringify(manifest),
      "/latest-mac.yml": "version: 0.16.22\n",
    });
    expect(await makeManager(olderUrl, "0.16.14").checkForHotUpdate()).toMatchObject({
      kind: "hot",
      version: "0.16.23",
    });
  });

  it("downloads, unpacks, links node_modules/infra, activates, and marks healthy", async () => {
    const tar = await createHotTarGz(workDir, "0.16.2", DEPS_HASH);
    let baseUrl = "";
    const unsigned = {
      version: "0.16.2",
      minShellVersion: "0.16.1",
      depsHash: DEPS_HASH,
      sha512: tar.sha512,
      size: tar.bytes.length,
      releaseDate: "2026-12-15T00:00:00.000Z",
    };

    const routes: Record<string, Buffer | string> = {
      "/hot-update-0.16.2.tar.gz": tar.bytes,
    };
    baseUrl = await startHotServer({
      "/hot-update-mac.json": (_req, res) => {
        const signed = signHotUpdateManifest(
          { ...unsigned, url: `${baseUrl}/hot-update-0.16.2.tar.gz` },
          privateKeyPem,
        );
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(signed));
      },
      ...routes,
    });

    const mgr = makeManager(baseUrl);
    expect((await mgr.resolveBootRuntime()).isHot).toBe(false);

    const check = await mgr.checkForHotUpdate();
    expect(check).toMatchObject({ kind: "hot", version: "0.16.2" });
    if (!check || check.kind !== "hot") throw new Error("Expected hot check");

    const pcts: number[] = [];
    await mgr.downloadAndStageHotUpdate(check.manifest, (p) => pcts.push(p));
    expect(pcts[pcts.length - 1]).toBe(100);

    const stagedDir = path.join(hotUpdatesDir, "0.16.2");
    expect((await lstat(path.join(stagedDir, "node_modules"))).isSymbolicLink()).toBe(true);
    expect(await readlink(path.join(stagedDir, "node_modules"))).toBe(
      path.join(bundledServerDir, "node_modules"),
    );
    expect((await lstat(path.join(stagedDir, "infra"))).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(hotUpdatesDir, "archives", "hot-update-0.16.2.tar.gz"))).toBe(
      false,
    );

    const active = await mgr.activateHotUpdate("0.16.2");
    expect(active).toEqual({
      version: "0.16.2",
      serverDir: stagedDir,
      webDir: path.join(stagedDir, "web"),
      isHot: true,
    });
    expect(mgr.effectiveVersion()).toBe("0.16.2");

    const stateBeforeHealthy = JSON.parse(
      await readFile(path.join(hotUpdatesDir, "state.json"), "utf8"),
    );
    expect(stateBeforeHealthy.pendingBootVerification).toBe(true);

    await mgr.markBootHealthy();
    const stateAfterHealthy = JSON.parse(
      await readFile(path.join(hotUpdatesDir, "state.json"), "utf8"),
    );
    expect(stateAfterHealthy.pendingBootVerification).toBe(false);
    expect(stateAfterHealthy.activeVersion).toBe("0.16.2");
  });

  it("auto-rolls back on next boot when pendingBootVerification was never cleared", async () => {
    const v2Dir = path.join(hotUpdatesDir, "0.16.2");
    await createFakeServerTree(v2Dir, "0.16.2", DEPS_HASH, false);
    await mkdir(hotUpdatesDir, { recursive: true });
    await writeFile(
      path.join(hotUpdatesDir, "state.json"),
      JSON.stringify({
        activeVersion: "0.16.2",
        previousVersion: null,
        pendingBootVerification: true,
        failedVersions: [],
      }),
    );

    const mgr = makeManager("http://127.0.0.1:1");
    const boot = await mgr.resolveBootRuntime();
    expect(boot).toEqual({
      version: "0.16.1",
      serverDir: bundledServerDir,
      webDir: bundledWebDir,
      isHot: false,
    });

    const state = JSON.parse(await readFile(path.join(hotUpdatesDir, "state.json"), "utf8"));
    expect(state.failedVersions).toContain("0.16.2");
    expect(state.activeVersion).toBeNull();
    expect(state.pendingBootVerification).toBe(false);
    // Prunes failed hot directory after rolling back.
    expect(existsSync(v2Dir)).toBe(false);
  });

  it("clears and prunes stale hot updates when shellVersion is upgraded past them", async () => {
    const v2Dir = path.join(hotUpdatesDir, "0.16.2");
    await createFakeServerTree(v2Dir, "0.16.2", DEPS_HASH, false);
    await mkdir(hotUpdatesDir, { recursive: true });
    await writeFile(
      path.join(hotUpdatesDir, "state.json"),
      JSON.stringify({
        activeVersion: "0.16.2",
        previousVersion: null,
        pendingBootVerification: false,
        failedVersions: [],
      }),
    );

    // User installed full v0.17.0 shell.
    const mgr = makeManager("http://127.0.0.1:1", "0.17.0");
    const boot = await mgr.resolveBootRuntime();
    expect(boot.isHot).toBe(false);
    expect(boot.version).toBe("0.17.0");
    expect(existsSync(v2Dir)).toBe(false);
  });
});
