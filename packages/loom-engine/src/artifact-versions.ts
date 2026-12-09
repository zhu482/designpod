import { createHash } from "node:crypto";
import { extname } from "node:path";
import type { LoomCanvasStore } from "./canvas-store.js";

export type ArtifactVersionSource =
  | "initial"
  | "auto-polish"
  | "surgical-patch"
  | "rewrite"
  | "restore";

export interface ArtifactVersionRecord {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly summary?: string | undefined;
  readonly source: ArtifactVersionSource;
  readonly snapshotPath: string;
  readonly targetPath: string;
  readonly contentHash: string;
  readonly visualScore?: number | undefined;
  readonly fixedCount?: number | undefined;
  readonly createdAt: number;
}

export interface ArtifactVersionManifest {
  readonly cardId: string;
  readonly activeVersionId?: string | undefined;
  readonly versions: readonly ArtifactVersionRecord[];
}

export interface ArtifactVersionCanvasSnapshot {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly summary?: string | undefined;
  readonly source: ArtifactVersionSource;
  readonly projectFilePath: string;
  readonly targetPath: string;
  readonly createdAt: number;
}

const MAX_VERSIONS_PER_CARD = 20;

export function sanitizeArtifactCardId(rawCardId: string): string {
  const cleaned = rawCardId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return cleaned || "card";
}

function versionDirForCard(cardId: string): string {
  return `.loom/versions/${sanitizeArtifactCardId(cardId)}`;
}

function manifestPathForCard(cardId: string): string {
  return `${versionDirForCard(cardId)}/manifest.json`;
}

function computeContentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex").slice(0, 16);
}

function normalizeSnapshotExt(targetPath: string): string {
  const raw = extname(targetPath).toLowerCase();
  if (raw === ".html" || raw === ".htm" || raw === ".md" || raw === ".txt" || raw === ".json") {
    return raw;
  }
  return ".html";
}

function parseManifest(raw: string, fallbackCardId: string): ArtifactVersionManifest {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { cardId: fallbackCardId, versions: [] };
    }
    const rec = parsed as Record<string, unknown>;
    const rawVersions = Array.isArray(rec.versions) ? rec.versions : [];
    const versions: ArtifactVersionRecord[] = [];
    for (const item of rawVersions) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      if (
        typeof entry.id !== "string" ||
        typeof entry.version !== "number" ||
        typeof entry.label !== "string" ||
        typeof entry.snapshotPath !== "string" ||
        typeof entry.targetPath !== "string"
      ) {
        continue;
      }
      const source =
        entry.source === "initial" ||
        entry.source === "auto-polish" ||
        entry.source === "surgical-patch" ||
        entry.source === "rewrite" ||
        entry.source === "restore"
          ? entry.source
          : "initial";
      versions.push({
        id: entry.id,
        version: entry.version,
        label: entry.label,
        ...(typeof entry.summary === "string" && entry.summary.trim()
          ? { summary: entry.summary.trim() }
          : {}),
        source,
        snapshotPath: entry.snapshotPath,
        targetPath: entry.targetPath,
        contentHash: typeof entry.contentHash === "string" ? entry.contentHash : "",
        ...(typeof entry.visualScore === "number" && Number.isFinite(entry.visualScore)
          ? { visualScore: entry.visualScore }
          : {}),
        ...(typeof entry.fixedCount === "number" && Number.isFinite(entry.fixedCount)
          ? { fixedCount: entry.fixedCount }
          : {}),
        createdAt:
          typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt)
            ? entry.createdAt
            : Date.now(),
      });
    }
    return {
      cardId: typeof rec.cardId === "string" && rec.cardId.trim() ? rec.cardId : fallbackCardId,
      ...(typeof rec.activeVersionId === "string" && rec.activeVersionId.trim()
        ? { activeVersionId: rec.activeVersionId }
        : {}),
      versions,
    };
  } catch {
    return { cardId: fallbackCardId, versions: [] };
  }
}

export function toCanvasVersionSnapshot(
  record: ArtifactVersionRecord,
): ArtifactVersionCanvasSnapshot {
  return {
    id: record.id,
    version: record.version,
    label: record.label,
    ...(record.summary ? { summary: record.summary } : {}),
    source: record.source,
    projectFilePath: record.snapshotPath,
    targetPath: record.targetPath,
    createdAt: record.createdAt,
  };
}

export async function listArtifactVersions(
  canvasStore: LoomCanvasStore,
  agentKey: string,
  cardId: string,
): Promise<ArtifactVersionManifest> {
  const safeId = sanitizeArtifactCardId(cardId);
  try {
    const read = await canvasStore.readTextFile(agentKey, manifestPathForCard(safeId));
    return parseManifest(read.content, cardId);
  } catch {
    return { cardId, versions: [] };
  }
}

export async function recordArtifactVersion(
  canvasStore: LoomCanvasStore,
  agentKey: string,
  input: {
    readonly cardId: string;
    readonly targetPath: string;
    readonly content: string;
    readonly source: ArtifactVersionSource;
    readonly label: string;
    readonly summary?: string | undefined;
    readonly visualScore?: number | undefined;
    readonly fixedCount?: number | undefined;
    readonly force?: boolean | undefined;
  },
): Promise<ArtifactVersionRecord> {
  const manifest = await listArtifactVersions(canvasStore, agentKey, input.cardId);
  const contentHash = computeContentHash(input.content);
  const latest = manifest.versions[manifest.versions.length - 1];
  if (!input.force && latest && latest.contentHash === contentHash) {
    if (manifest.activeVersionId !== latest.id) {
      await canvasStore.writeFile({
        agentId: agentKey,
        path: manifestPathForCard(input.cardId),
        text: JSON.stringify(
          {
            cardId: input.cardId,
            activeVersionId: latest.id,
            versions: manifest.versions,
          } satisfies ArtifactVersionManifest,
          null,
          2,
        ),
      });
    }
    return latest;
  }

  const nextVersionNumber = (latest?.version ?? 0) + 1;
  const id = `v${nextVersionNumber}`;
  const ext = normalizeSnapshotExt(input.targetPath);
  const snapshotPath = `${versionDirForCard(input.cardId)}/${id}${ext}`;

  await canvasStore.writeFile({
    agentId: agentKey,
    path: snapshotPath,
    text: input.content,
  });

  const record: ArtifactVersionRecord = {
    id,
    version: nextVersionNumber,
    label: input.label.trim() || `v${nextVersionNumber}`,
    ...(input.summary?.trim() ? { summary: input.summary.trim() } : {}),
    source: input.source,
    snapshotPath,
    targetPath: input.targetPath,
    contentHash,
    ...(typeof input.visualScore === "number" && Number.isFinite(input.visualScore)
      ? { visualScore: input.visualScore }
      : {}),
    ...(typeof input.fixedCount === "number" && Number.isFinite(input.fixedCount)
      ? { fixedCount: input.fixedCount }
      : {}),
    createdAt: Date.now(),
  };

  const trimmed = [...manifest.versions, record].slice(-MAX_VERSIONS_PER_CARD);
  await canvasStore.writeFile({
    agentId: agentKey,
    path: manifestPathForCard(input.cardId),
    text: JSON.stringify(
      {
        cardId: input.cardId,
        activeVersionId: record.id,
        versions: trimmed,
      } satisfies ArtifactVersionManifest,
      null,
      2,
    ),
  });

  return record;
}

export async function restoreArtifactVersion(
  canvasStore: LoomCanvasStore,
  agentKey: string,
  input: {
    readonly cardId: string;
    readonly versionId: string;
    readonly targetPath?: string | undefined;
  },
): Promise<{
  readonly version: ArtifactVersionRecord;
  readonly content: string;
  readonly savedPath: string;
}> {
  const manifest = await listArtifactVersions(canvasStore, agentKey, input.cardId);
  const target = manifest.versions.find(
    (entry) => entry.id === input.versionId || `v${entry.version}` === input.versionId,
  );
  if (!target) {
    throw new Error(`Version "${input.versionId}" not found for card "${input.cardId}".`);
  }

  const snapshot = await canvasStore.readTextFile(agentKey, target.snapshotPath);
  const destinationPath = input.targetPath?.trim() || target.targetPath;
  const saved = await canvasStore.writeFile({
    agentId: agentKey,
    path: destinationPath,
    text: snapshot.content,
  });

  await canvasStore.writeFile({
    agentId: agentKey,
    path: manifestPathForCard(input.cardId),
    text: JSON.stringify(
      {
        cardId: input.cardId,
        activeVersionId: target.id,
        versions: manifest.versions,
      } satisfies ArtifactVersionManifest,
      null,
      2,
    ),
  });

  return {
    version: target,
    content: snapshot.content,
    savedPath: saved.path,
  };
}
