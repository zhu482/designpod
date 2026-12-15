import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import type {
  Actor,
  LocalAgentImportId,
  LocalAgentImportReadInput,
  LocalAgentImportReadOutput,
  LocalAgentImportSource,
} from "@designpod/contracts";
import {
  AGENT_IMPORT_ASSISTANTS,
  AGENT_IMPORT_NOT_FOUND,
  AgentImportArchiveError,
  agentImportFolder,
  agentImportSkillFiles,
  agentImportUpload,
  chooseAgentImportFiles,
  hasAgentImportSecrets,
} from "@designpod/core";
import { ORPCError } from "@orpc/server";
import type { AgentImportServices } from "./agent-import.js";
import { previewAgentImport } from "./agent-import.js";

const MAX_SCAN_ENTRIES = 5000;
const MAX_SCAN_DEPTH = 6;
const IGNORED_DIRS = new Set(["node_modules", ".git"]);

interface LocalAssistantFolderSpec {
  id: LocalAgentImportId;
  name: string;
  folderName: string;
  displayPath: string;
}

const LOCAL_ASSISTANT_SPECS: readonly LocalAssistantFolderSpec[] = AGENT_IMPORT_ASSISTANTS.flatMap(
  (assistant) => {
    if ((assistant.id !== "hermes" && assistant.id !== "openclaw") || !assistant.home) return [];
    const folderName = assistant.home.replace(/^~\//, "");
    return [
      {
        id: assistant.id,
        name: assistant.name,
        folderName,
        displayPath: assistant.home,
      },
    ];
  },
);

interface ScannedLocalFolder {
  paths: string[];
  diskPaths: Map<string, string>;
  sizes: Map<string, number>;
}

function isWithinRoot(candidateRealPath: string, realRoot: string): boolean {
  return candidateRealPath === realRoot || candidateRealPath.startsWith(`${realRoot}${sep}`);
}

async function scanLocalAgentDirectory(
  targetRoot: string,
  folderName: string,
): Promise<ScannedLocalFolder | null> {
  let realRoot: string;
  try {
    const rootStats = await stat(targetRoot);
    if (!rootStats.isDirectory()) return null;
    realRoot = await realpath(targetRoot);
  } catch {
    return null;
  }

  const paths: string[] = [];
  const diskPaths = new Map<string, string>();
  const sizes = new Map<string, number>();
  const visitedDirs = new Set<string>([realRoot]);
  let scannedEntries = 0;

  async function walk(currentDir: string, relPrefix: string, depth: number): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || scannedEntries >= MAX_SCAN_ENTRIES) return;
    let dirEntries;
    try {
      dirEntries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    dirEntries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of dirEntries) {
      if (scannedEntries >= MAX_SCAN_ENTRIES) break;
      scannedEntries += 1;
      if (IGNORED_DIRS.has(entry.name)) continue;

      const diskPath = join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      let entryStats;
      let realEntryPath: string;
      try {
        const linkStats = await lstat(diskPath);
        if (linkStats.isSymbolicLink()) {
          realEntryPath = await realpath(diskPath);
          if (!isWithinRoot(realEntryPath, realRoot)) continue;
          entryStats = await stat(realEntryPath);
        } else {
          realEntryPath = join(currentDir, entry.name);
          entryStats = linkStats;
        }
      } catch {
        continue;
      }

      if (entryStats.isDirectory()) {
        if (visitedDirs.has(realEntryPath)) continue;
        visitedDirs.add(realEntryPath);
        await walk(diskPath, relPath, depth + 1);
      } else if (entryStats.isFile()) {
        paths.push(relPath);
        diskPaths.set(relPath, realEntryPath);
        sizes.set(relPath, entryStats.size);
      }
    }
  }

  await walk(targetRoot, folderName, 0);
  return { paths, diskPaths, sizes };
}

/**
 * Lists local assistant folders (`~/.hermes`, `~/.openclaw`) that exist on this device and
 * contain importable agent files.
 */
export async function detectLocalAgentImportSources(options?: {
  enabled?: boolean;
  homeDir?: string;
}): Promise<LocalAgentImportSource[]> {
  if (!options?.enabled) return [];
  const homeDir = options.homeDir ?? homedir();
  const found: LocalAgentImportSource[] = [];

  for (const spec of LOCAL_ASSISTANT_SPECS) {
    const scan = await scanLocalAgentDirectory(join(homeDir, spec.folderName), spec.folderName);
    if (!scan || scan.paths.length === 0) continue;
    if (agentImportFolder(scan.paths).files.size === 0) continue;
    found.push({
      id: spec.id,
      name: spec.name,
      displayPath: spec.displayPath,
    });
  }

  return found;
}

/**
 * Reads and previews a detected local assistant folder on this device without asking the user to
 * browse hidden dotfiles via a browser picker.
 */
export async function readLocalAgentImportSource(
  services: AgentImportServices,
  actor: Actor,
  input: LocalAgentImportReadInput,
  options?: {
    enabled?: boolean;
    homeDir?: string;
  },
): Promise<LocalAgentImportReadOutput> {
  if (!options?.enabled) {
    throw new ORPCError("FORBIDDEN", {
      message: "Local agent import is only available on this device.",
    });
  }
  const spec = LOCAL_ASSISTANT_SPECS.find((item) => item.id === input.id);
  if (!spec) {
    throw new ORPCError("NOT_FOUND", { message: AGENT_IMPORT_NOT_FOUND });
  }

  const homeDir = options.homeDir ?? homedir();
  const scan = await scanLocalAgentDirectory(join(homeDir, spec.folderName), spec.folderName);
  if (!scan || scan.paths.length === 0) {
    throw new ORPCError("NOT_FOUND", { message: AGENT_IMPORT_NOT_FOUND });
  }

  let chosen;
  try {
    chosen = await chooseAgentImportFiles(
      scan.paths,
      async (relPath) => {
        const diskPath = scan.diskPaths.get(relPath);
        if (!diskPath) throw new Error(`Missing local file: ${relPath}`);
        return readFile(diskPath, "utf8");
      },
      {
        includeSecrets: input.includeSecrets,
        size: (relPath) => scan.sizes.get(relPath),
      },
    );
  } catch (error) {
    if (error instanceof AgentImportArchiveError) {
      throw new ORPCError("BAD_REQUEST", { message: "The folder is too large to import." });
    }
    throw error;
  }

  const files = agentImportUpload(chosen.entries, { includeSecrets: input.includeSecrets });
  if (files.length === 0) {
    throw new ORPCError("UNPROCESSABLE_CONTENT", { message: AGENT_IMPORT_NOT_FOUND });
  }

  const used = new Map(chosen.entries.map((entry) => [entry.path, entry.home]));
  const skillFiles = agentImportSkillFiles(scan.paths, used);
  const secretsAvailable =
    chosen.hasSecretFiles ||
    chosen.entries.some(({ home, content }) => hasAgentImportSecrets(home, content));

  const plan = await previewAgentImport(services, actor, {
    files,
    includeSecrets: input.includeSecrets,
    skillFiles,
  });

  return {
    files,
    skillFiles,
    secretsAvailable,
    plan,
  };
}
