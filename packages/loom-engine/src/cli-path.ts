import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function isExistingDirectory(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function parseNodeVersionTuple(name: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(name.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareNodeVersionsDesc(a: string, b: string): number {
  const va = parseNodeVersionTuple(a);
  const vb = parseNodeVersionTuple(b);
  if (va && vb) {
    for (let i = 0; i < 3; i += 1) {
      if (vb[i]! !== va[i]!) return vb[i]! - va[i]!;
    }
    return b.localeCompare(a);
  }
  if (va) return -1;
  if (vb) return 1;
  return b.localeCompare(a);
}

function readNvmDefaultAlias(home: string): string | null {
  try {
    const raw = readFileSync(join(home, ".nvm", "alias", "default"), "utf8").trim();
    return raw || null;
  } catch {
    return null;
  }
}

function discoverNvmBinDirs(home: string): string[] {
  const versionsRoot = join(home, ".nvm", "versions", "node");
  if (!isExistingDirectory(versionsRoot)) return [];

  let entries: string[];
  try {
    entries = readdirSync(versionsRoot);
  } catch {
    return [];
  }

  const sorted = [...entries].sort(compareNodeVersionsDesc);
  const defaultAlias = readNvmDefaultAlias(home);
  if (defaultAlias) {
    const normalizedAlias = defaultAlias.replace(/^v/, "");
    const matchIndex = sorted.findIndex((entry) => {
      const normalizedEntry = entry.replace(/^v/, "");
      return (
        normalizedEntry === normalizedAlias || normalizedEntry.startsWith(`${normalizedAlias}.`)
      );
    });
    if (matchIndex > 0) {
      const [preferred] = sorted.splice(matchIndex, 1);
      if (preferred) sorted.unshift(preferred);
    }
  }

  const dirs: string[] = [];
  for (const version of sorted) {
    const binDir = join(versionsRoot, version, "bin");
    if (isExistingDirectory(binDir)) {
      dirs.push(binDir);
    }
  }
  return dirs;
}

/**
 * Discovers existing user-installed version-manager and package-manager bin directories
 * (nvm, fnm, volta, pnpm, bun, mise, asdf, cargo) that macOS/Linux GUI launches omit from PATH.
 * Only directories that actually exist on disk are returned so PATH stays clean and deterministic.
 */
export function discoverVersionManagerBinDirs(
  home: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (!home || platform === "win32") return [];

  const staticCandidates = [
    join(home, ".volta", "bin"),
    join(home, ".asdf", "shims"),
    join(home, ".local", "share", "mise", "shims"),
    join(home, ".bun", "bin"),
    ...(platform === "darwin"
      ? [
          join(home, "Library", "pnpm"),
          join(home, "Library", "Application Support", "fnm", "aliases", "default", "bin"),
        ]
      : []),
    join(home, ".local", "share", "pnpm"),
    join(home, ".local", "share", "fnm", "aliases", "default", "bin"),
    join(home, ".cargo", "bin"),
  ];

  const found: string[] = [];
  for (const candidate of staticCandidates) {
    if (isExistingDirectory(candidate)) {
      found.push(candidate);
    }
  }
  found.push(...discoverNvmBinDirs(home));
  return [...new Set(found)];
}
