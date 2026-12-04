#!/usr/bin/env node
/**
 * Sync official plugin marketplace registries (Cursor + xAI) into Loom's
 * self-hosted plugin marketplace mirror:
 *   - Local fallback: data/loom-engine/plugin-marketplace/{index.json, packages/, icons/}
 *   - Cloud mirror (--sync-cloud): zz-tencent-lh:/srv/loom-gallery/plugin-marketplace/
 *
 * Uses `git clone --depth 1` so syncing never hits GitHub REST API 60-req/hr rate limits,
 * and bundles both catalog metadata + native plugin icons + pinned package files so
 * browsing, previewing, and installing work at 0ms without touching GitHub at runtime.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const MIRROR_DIR = path.join(REPO_ROOT, "data/loom-engine/plugin-marketplace");
const PACKAGES_DIR = path.join(MIRROR_DIR, "packages");
const ICONS_DIR = path.join(MIRROR_DIR, "icons");
const INDEX_PATH = path.join(MIRROR_DIR, "index.json");
const DEFAULT_CLOUD_HOST = process.env.LOOM_GALLERY_CLOUD_HOST || "zz-tencent-lh";
const DEFAULT_CLOUD_DIR = "/srv/loom-gallery/plugin-marketplace";

const MAX_FILE_BYTES = 100_000;
const UNSUPPORTED_DIRS = new Set(["rules", "hooks", "automations"]);
const UNSUPPORTED_FILES = new Set([".lsp.json"]);
const SKILL_TEXT_FILE = /\.(md|mdx|txt|json|ya?ml|csv)$/i;
const IMAGE_EXT = /\.(svg|png|jpe?g|webp)$/i;

const REGISTRIES = [
  {
    name: "Cursor",
    repository: "https://github.com/cursor/plugins",
    marketplacePath: ".cursor-plugin/marketplace.json",
    manifestPath: ".cursor-plugin/plugin.json",
    componentIndexPath: null,
  },
  {
    name: "xAI",
    repository: "https://github.com/xai-org/plugin-marketplace",
    marketplacePath: ".grok-plugin/marketplace.json",
    manifestPath: ".grok-plugin/plugin.json",
    componentIndexPath: ".grok-plugin/plugin-index.json",
  },
];

function sha1Short(input) {
  return createHash("sha1").update(input).digest("hex").slice(0, 20);
}

function displayNameFromSlug(name) {
  return String(name || "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function normalizeInstalledSource(raw) {
  return raw.replace(/@[a-f0-9]{40}(?=#|$)/i, "").replace(/\/+$/, "");
}

function walkFiles(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).split(path.sep).join("/");
      const stat = fs.statSync(full);
      out.push({ rel, full, size: stat.size });
    }
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function hasRemoteMcpServer(mcpText) {
  if (!mcpText) return { ok: false, count: 0 };
  let parsed;
  try {
    parsed = JSON.parse(mcpText);
  } catch {
    return { ok: false, count: 0 };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, count: 0 };
  const servers = parsed.mcpServers && typeof parsed.mcpServers === "object"
    ? parsed.mcpServers
    : parsed;
  let remoteCount = 0;
  for (const [, cfg] of Object.entries(servers)) {
    if (!cfg || typeof cfg !== "object") continue;
    if (typeof cfg.command === "string" && !cfg.url) {
      // stdio-only server is not supported in remote plugin installer
      return { ok: false, count: 0 };
    }
    const url = typeof cfg.url === "string" ? cfg.url.trim() : "";
    if (/^https:\/\//i.test(url)) {
      remoteCount += 1;
    } else if (url) {
      return { ok: false, count: 0 };
    }
  }
  return { ok: remoteCount > 0, count: remoteCount };
}

function classifyVendoredPlugin(files, mcpText) {
  let skillCount = 0;
  for (const f of files) {
    const first = f.rel.split("/")[0];
    if (UNSUPPORTED_DIRS.has(first) || UNSUPPORTED_FILES.has(f.rel)) {
      return null;
    }
    if (
      /^skills\/[^/]+\/SKILL\.md$/i.test(f.rel) ||
      /^agents\/[^/]+\.md$/i.test(f.rel) ||
      /^commands\/[^/_][^/]*\.md$/i.test(f.rel)
    ) {
      skillCount += 1;
    }
  }
  const hasMcpFile = files.some((f) => f.rel === "mcp.json" || f.rel === ".mcp.json");
  const mcp = hasMcpFile ? hasRemoteMcpServer(mcpText) : { ok: false, count: 0 };
  if (hasMcpFile && !mcp.ok) return null;
  if (!mcp.ok && skillCount === 0) return null;
  return { hasConnector: mcp.ok, skillCount };
}

function isIncludedPackageFile(rel) {
  if (rel === "plugin.json" || /^\.[^/]+-plugin\/plugin\.json$/.test(rel)) return true;
  if (rel === "mcp.json" || rel === ".mcp.json") return true;
  if (/^agents\/[^/]+\.md$/.test(rel)) return true;
  if (/^commands\/[^/_][^/]*\.md$/.test(rel)) return true;
  if (/^skills\/[^/]+\/SKILL\.md$/i.test(rel)) return true;
  if (/^skills\/[^/]+\/.+/.test(rel) && SKILL_TEXT_FILE.test(rel)) return true;
  return false;
}

function cloneRepo(repoUrl, targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  execFileSync("git", ["clone", "--depth", "1", "--quiet", repoUrl, targetDir], {
    stdio: "inherit",
    timeout: 60_000,
  });
  return execFileSync("git", ["-C", targetDir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
}

function extractLocalLogo(pluginDir, manifestLogo, iconKey) {
  if (!manifestLogo || typeof manifestLogo !== "string") return null;
  const cleaned = manifestLogo.replace(/^\.\//, "");
  if (!IMAGE_EXT.test(cleaned) || cleaned.includes("..")) return null;
  const srcPath = path.join(pluginDir, cleaned);
  if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) return null;
  const ext = path.extname(cleaned).toLowerCase().replace(".", "") || "png";
  const filename = `${iconKey}.${ext}`;
  fs.copyFileSync(srcPath, path.join(ICONS_DIR, filename));
  return filename;
}

function processVendoredRegistry(registry, repoDir, sha) {
  const mpPath = path.join(repoDir, registry.marketplacePath);
  if (!fs.existsSync(mpPath)) {
    throw new Error(`Missing marketplace index: ${mpPath}`);
  }
  const mp = JSON.parse(fs.readFileSync(mpPath, "utf8"));
  const plugins = Array.isArray(mp.plugins) ? mp.plugins : [];

  const entries = [];
  const packages = new Map();
  let skipped = 0;

  for (const item of plugins) {
    if (!item || typeof item !== "object" || typeof item.name !== "string") {
      skipped += 1;
      continue;
    }

    let subdir = null;
    if (typeof item.source === "string") {
      if (item.source.startsWith("https://")) {
        // External repo pointer (handled separately if needed)
        skipped += 1;
        continue;
      }
      subdir = item.source.replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
    } else if (item.source && typeof item.source === "object" && item.source.type === "local") {
      subdir = String(item.source.path || "").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
    } else {
      skipped += 1;
      continue;
    }

    if (!subdir) {
      skipped += 1;
      continue;
    }

    const pluginDir = path.join(repoDir, subdir);
    if (!fs.existsSync(pluginDir) || !fs.statSync(pluginDir).isDirectory()) {
      skipped += 1;
      continue;
    }

    const files = walkFiles(pluginDir);
    const mcpFile = files.find((f) => f.rel === ".mcp.json" || f.rel === "mcp.json");
    const mcpText =
      mcpFile && mcpFile.size <= MAX_FILE_BYTES ? fs.readFileSync(mcpFile.full, "utf8") : "";

    const classified = classifyVendoredPlugin(files, mcpText);
    if (!classified) {
      skipped += 1;
      continue;
    }

    const manifestFile =
      files.find((f) => f.rel === registry.manifestPath) ||
      files.find((f) => f.rel === "plugin.json");
    let manifest = null;
    if (manifestFile && manifestFile.size <= MAX_FILE_BYTES) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestFile.full, "utf8"));
      } catch {
        manifest = null;
      }
    }

    const installedSource = `${registry.repository}#${subdir}`;
    const pinnedSource = `${registry.repository}@${sha}#${subdir}`;
    const pkgKey = sha1Short(normalizeInstalledSource(installedSource));
    const logoFile = extractLocalLogo(pluginDir, manifest?.logo, pkgKey);

    const pkgFiles = [];
    for (const f of files) {
      if (!isIncludedPackageFile(f.rel) || f.size > MAX_FILE_BYTES) continue;
      pkgFiles.push({
        path: f.rel,
        content: fs.readFileSync(f.full, "utf8"),
      });
    }

    const entry = {
      id: `${registry.name}:${pinnedSource}`,
      name: item.name,
      displayName:
        (typeof manifest?.displayName === "string" && manifest.displayName.trim()) ||
        displayNameFromSlug(item.name),
      description:
        (typeof item.description === "string" && item.description.trim()) ||
        (typeof manifest?.description === "string" && manifest.description.trim()) ||
        "",
      keywords: Array.isArray(item.keywords)
        ? item.keywords.filter((k) => typeof k === "string")
        : [],
      category:
        (typeof item.category === "string" && item.category.trim().toLowerCase()) ||
        (typeof manifest?.category === "string" && manifest.category.trim().toLowerCase()) ||
        null,
      logo: null,
      logoFile,
      homepage:
        (typeof item.homepage === "string" && /^https?:\/\//i.test(item.homepage)
          ? item.homepage
          : null) ||
        (typeof manifest?.homepage === "string" && /^https?:\/\//i.test(manifest.homepage)
          ? manifest.homepage
          : null),
      domains: Array.isArray(item.domains) ? item.domains.filter((d) => typeof d === "string") : [],
      registry: registry.name,
      source: pinnedSource,
      installedSource,
      hasConnector: classified.hasConnector,
      skillCount: classified.skillCount,
      packageFile: `${pkgKey}.json`,
    };

    entries.push(entry);
    packages.set(`${pkgKey}.json`, {
      installedSource,
      source: pinnedSource,
      resolvedSha: sha,
      files: pkgFiles,
    });
  }

  return { entries, packages, skipped };
}

function runWithRetry(label, fn, retries = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        console.warn(`[retry ${attempt}/${retries}] ${label} failed: ${err.message}`);
      }
    }
  }
  throw lastErr;
}

function syncToCloud() {
  console.log(`\nUploading plugin-marketplace mirror -> ${DEFAULT_CLOUD_HOST}:${DEFAULT_CLOUD_DIR}`);
  runWithRetry("upload plugin-marketplace tar", () => {
    const tar = spawnSync("tar", ["-czf", "-", "-C", MIRROR_DIR, "."], {
      maxBuffer: 64 * 1024 * 1024,
    });
    if (tar.status !== 0) {
      throw new Error(`tar failed: ${tar.stderr?.toString()}`);
    }
    const remoteCmd = [
      `mkdir -p ${DEFAULT_CLOUD_DIR}.staging`,
      `rm -rf ${DEFAULT_CLOUD_DIR}.staging/*`,
      `tar -xzf - -C ${DEFAULT_CLOUD_DIR}.staging`,
      `rm -rf ${DEFAULT_CLOUD_DIR}.old`,
      `if [ -d ${DEFAULT_CLOUD_DIR} ]; then mv ${DEFAULT_CLOUD_DIR} ${DEFAULT_CLOUD_DIR}.old; fi`,
      `mv ${DEFAULT_CLOUD_DIR}.staging ${DEFAULT_CLOUD_DIR}`,
      `rm -rf ${DEFAULT_CLOUD_DIR}.old`,
      `chmod -R a+rX ${DEFAULT_CLOUD_DIR}`,
      `curl -fsS -o /dev/null -w "HTTP %{http_code} %{size_download}B\\n" http://127.0.0.1/gallery/plugin-marketplace/index.json`,
    ].join(" && ");
    const ssh = spawnSync(
      "ssh",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", DEFAULT_CLOUD_HOST, remoteCmd],
      {
        input: tar.stdout,
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    if (ssh.status !== 0) {
      throw new Error(`ssh upload failed (${ssh.status}): ${ssh.stderr || ssh.stdout}`);
    }
    console.log("Cloud verify:", (ssh.stdout || "").trim());
  });
}

async function main() {
  const args = process.argv.slice(2);
  const syncCloud = args.includes("--sync-cloud");
  const reuseTmp = args.includes("--reuse-tmp");

  fs.mkdirSync(PACKAGES_DIR, { recursive: true });
  fs.mkdirSync(ICONS_DIR, { recursive: true });

  // Clean stale generated package/icon files before writing fresh snapshot
  for (const dir of [PACKAGES_DIR, ICONS_DIR]) {
    for (const f of fs.readdirSync(dir)) {
      fs.rmSync(path.join(dir, f), { force: true });
    }
  }

  const tmpRoot = reuseTmp
    ? "/tmp/loom-plugin-sync-test"
    : fs.mkdtempSync(path.join(os.tmpdir(), "loom-plugin-sync-"));

  const allEntries = [];
  const seenInstalled = new Set();
  const allPackages = new Map();
  let totalSkipped = 0;

  try {
    for (const registry of REGISTRIES) {
      const slug = registry.name.toLowerCase();
      const repoDir = path.join(tmpRoot, slug);
      let sha;
      if (reuseTmp && fs.existsSync(path.join(repoDir, ".git"))) {
        sha = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
          encoding: "utf8",
        }).trim();
      } else {
        console.log(`Cloning ${registry.name} (${registry.repository})...`);
        sha = cloneRepo(registry.repository, repoDir);
      }
      const res = processVendoredRegistry(registry, repoDir, sha);
      console.log(
        `  ${registry.name}: ${res.entries.length} plugins kept (${res.entries.filter((e) => e.hasConnector).length} connectors, ${res.entries.filter((e) => !e.hasConnector).length} skills-only, ${res.skipped} skipped)`,
      );
      totalSkipped += res.skipped;
      for (const entry of res.entries) {
        const key = normalizeInstalledSource(entry.installedSource);
        if (seenInstalled.has(key)) continue;
        seenInstalled.add(key);
        allEntries.push(entry);
      }
      for (const [pkgFile, pkgData] of res.packages.entries()) {
        allPackages.set(pkgFile, pkgData);
      }
    }
  } finally {
    if (!reuseTmp) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }

  for (const [pkgFile, pkgData] of allPackages.entries()) {
    fs.writeFileSync(path.join(PACKAGES_DIR, pkgFile), JSON.stringify(pkgData), "utf8");
  }

  const stats = {
    total: allEntries.length,
    withConnector: allEntries.filter((e) => e.hasConnector).length,
    skillsOnly: allEntries.filter((e) => !e.hasConnector).length,
    withLogo: allEntries.filter((e) => Boolean(e.logoFile)).length,
    skipped: totalSkipped,
  };

  const manifest = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    stats,
    entries: allEntries,
  };

  const tmpIndex = `${INDEX_PATH}.tmp`;
  fs.writeFileSync(tmpIndex, JSON.stringify(manifest, null, 2), "utf8");
  fs.renameSync(tmpIndex, INDEX_PATH);

  const dirSizeKb = Math.round(
    walkFiles(MIRROR_DIR).reduce((acc, f) => acc + f.size, 0) / 1024,
  );
  console.log(`\n=== PLUGIN MARKETPLACE MIRROR BUILT ===`);
  console.log(`Local path: ${MIRROR_DIR} (~${dirSizeKb} KB total)`);
  console.log("Stats:", JSON.stringify(stats));

  if (syncCloud) {
    syncToCloud();
  }
}

main().catch((err) => {
  console.error("sync-plugin-marketplace failed:", err);
  process.exit(1);
});
