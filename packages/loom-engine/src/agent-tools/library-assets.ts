import type {
  LoomPersonalAsset,
  LoomPersonalAssetGraphLink,
  LoomPersonalAssetKind,
} from "@designpod/canvas-contracts/ipc";
import { Effect } from "effect";
import type { PersonalAssetRecallResult, WorkflowLineageReader } from "../personal-asset-recall.js";
import { collectWorkflowLineage, searchPersonalAssetsWithGraph } from "../personal-asset-recall.js";

/** Kinds an agent can search. Folders are containers, not recall cards. */
export const LIBRARY_ASSET_KINDS = [
  "text",
  "script",
  "image",
  "video",
  "audio",
  "slides",
  "webpage",
  "motion",
  "file",
] as const satisfies readonly Exclude<LoomPersonalAssetKind, "folder">[];

export type SearchableLibraryAssetKind = (typeof LIBRARY_ASSET_KINDS)[number];

export const LIBRARY_ASSET_TOOL_LIMITS = {
  queryMaxChars: 300,
  tagMinChars: 1,
  tagMaxChars: 64,
  tagsMaxItems: 8,
  limitMin: 1,
  limitMax: 20,
  limitDefault: 5,
  defaultAssetIdMaxChars: 128,
} as const;

export const LIBRARY_ASSET_TOOL_DESCRIPTIONS = {
  query:
    "Keywords, concepts, or a style. Chinese and English both match, for example 咖啡杯 胡桃木 极简静物.",
  tags: "Entity or user tags to boost.",
  onlyCurrentAgent: "When true, only assets whose project is this assistant.",
  limit: "How many cards to return. Default 5.",
} as const;

export interface LibraryAssetSearchArguments {
  query?: string | undefined;
  tags?: readonly string[] | undefined;
  kind?: SearchableLibraryAssetKind | undefined;
  folder_id?: string | undefined;
  space_id?: string | undefined;
  only_current_agent?: boolean | undefined;
  limit?: number | undefined;
  preference_terms?: readonly string[] | undefined;
  avoid_terms?: readonly string[] | undefined;
}

export interface UseLibraryAssetArguments {
  asset_id: string;
  stage_to_workspace?: boolean | undefined;
  include_prompt?: boolean | undefined;
}

export interface StagedLibraryAssetFile {
  stagedPath: string;
  mime: string;
  filename: string;
}

export interface UseLibraryAssetResult {
  asset_id: string;
  name: string;
  kind: LoomPersonalAssetKind;
  tags?: string[];
  style?: string;
  description?: string;
  usage?: string;
  prompt?: { text: string; zh?: string; en?: string };
  ocrText?: string;
  stagedPath?: string;
  stagedFilePath?: string;
  mime?: string;
  filename?: string;
}

export interface LibraryAssetSearchDependencies {
  listAssets(): readonly LoomPersonalAsset[];
  /** Read when a search runs. The workflow runtime may be built after the agent service. */
  workflows(): WorkflowLineageReader | null;
  /** Optional persisted manual/canvas/workflow graph links from personal_asset_links. */
  graphLinks?: (() => readonly LoomPersonalAssetGraphLink[]) | undefined;
  /** Optional reuse counts from personal_asset_uses for adoption-weighted ranking. */
  useCounts?:
    | (() => ReadonlyMap<
        string,
        { readonly count: number; readonly lastUsedAt?: number | null | undefined }
      >)
    | undefined;
}

export interface LibraryAssetOpenDependencies {
  readAsset(assetId: string): LoomPersonalAsset;
  useInWorkspace(input: { assetId: string; agentId: string }): Promise<StagedLibraryAssetFile>;
}

export interface AgentLibraryAssets {
  search(
    agentId: string,
    args: LibraryAssetSearchArguments,
  ): Effect.Effect<PersonalAssetRecallResult, Error>;
  useAsset(
    agentId: string,
    args: UseLibraryAssetArguments,
  ): Effect.Effect<UseLibraryAssetResult, Error>;
}

export interface AgentLibraryAssetsDependencies
  extends LibraryAssetSearchDependencies,
    LibraryAssetOpenDependencies {}

const OCR_CAP = 2000;

export function libraryAssetFailure(cause: unknown, fallback: string): Error {
  if (
    cause instanceof Error &&
    cause.message.length > 0 &&
    cause.message.length < 240 &&
    !cause.message.includes("/")
  ) {
    return cause;
  }
  return new Error(fallback);
}

function promptFields(
  asset: LoomPersonalAsset,
): { text: string; zh?: string; en?: string } | undefined {
  const prompt = asset.prompt;
  if (!prompt?.text.trim()) return undefined;
  const extra = prompt as { zh?: unknown; en?: unknown };
  const zh = typeof extra.zh === "string" && extra.zh.trim() ? extra.zh : undefined;
  const en = typeof extra.en === "string" && extra.en.trim() ? extra.en : undefined;
  return { text: prompt.text, ...(zh ? { zh } : {}), ...(en ? { en } : {}) };
}

function mergedTags(asset: LoomPersonalAsset): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of [...asset.tags, ...(asset.aiTags ?? [])]) {
    const clean = tag.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    tags.push(clean);
  }
  return tags;
}

/** Local search. Lineage is included when a workflow reader is available. */
export async function searchLibraryAssets(
  agentId: string,
  args: LibraryAssetSearchArguments,
  deps: LibraryAssetSearchDependencies,
): Promise<PersonalAssetRecallResult> {
  const assets = deps.listAssets();
  let workflows: Awaited<ReturnType<typeof collectWorkflowLineage>> = [];
  try {
    const reader = deps.workflows();
    if (reader) workflows = await collectWorkflowLineage(reader);
  } catch {
    workflows = [];
  }
  const graphLinks = deps.graphLinks ? deps.graphLinks() : [];
  const useCounts = deps.useCounts ? deps.useCounts() : undefined;
  return searchPersonalAssetsWithGraph(
    assets,
    {
      query: args.query,
      tags: args.tags,
      kind: args.kind,
      folderId: args.folder_id,
      spaceId: args.space_id,
      currentAgentId: agentId,
      onlyCurrentAgent: args.only_current_agent === true,
      limit: args.limit,
      includeLineage: true,
      ...(args.preference_terms?.length ? { preferenceTerms: args.preference_terms } : {}),
      ...(args.avoid_terms?.length ? { avoidTerms: args.avoid_terms } : {}),
    },
    { workflows, graphLinks, useCounts },
  );
}

/**
 * One asset chosen from search. Copies the file into the calling workspace unless staging is off.
 */
export async function openLibraryAsset(
  agentId: string,
  args: UseLibraryAssetArguments,
  deps: LibraryAssetOpenDependencies,
): Promise<UseLibraryAssetResult> {
  let asset: LoomPersonalAsset;
  try {
    asset = deps.readAsset(args.asset_id);
  } catch (cause) {
    throw libraryAssetFailure(
      cause,
      `No library asset has the id "${args.asset_id}". search_library_assets returns asset_id values.`,
    );
  }
  if (asset.deletedAt !== null) {
    throw new Error(
      `The library asset "${args.asset_id}" was deleted. Search again for a current asset_id.`,
    );
  }
  const stage = args.stage_to_workspace !== false;
  const includePrompt = args.include_prompt !== false;
  const staged = stage ? await deps.useInWorkspace({ assetId: asset.id, agentId }) : undefined;
  const ocr = asset.ocrText?.trim() ? asset.ocrText.slice(0, OCR_CAP) : undefined;
  const prompt = includePrompt ? promptFields(asset) : undefined;
  return {
    asset_id: asset.id,
    name: asset.name,
    kind: asset.kind,
    ...(includePrompt
      ? {
          tags: mergedTags(asset),
          style: asset.style ?? "",
          description: asset.description,
          usage: asset.usage ?? "",
          ...(prompt ? { prompt } : {}),
          ...(ocr ? { ocrText: ocr } : {}),
        }
      : {}),
    ...(staged
      ? {
          stagedPath: staged.stagedPath,
          stagedFilePath: staged.stagedPath,
          mime: staged.mime,
          filename: staged.filename,
        }
      : {}),
  };
}

/**
 * Personal-library Effect service bound to any host dependency implementation.
 */
export function createAgentLibraryAssets(deps: AgentLibraryAssetsDependencies): AgentLibraryAssets {
  const search = (agentId: string, args: LibraryAssetSearchArguments) =>
    Effect.tryPromise({
      try: () =>
        searchLibraryAssets(agentId, args, {
          listAssets: () => deps.listAssets(),
          workflows: () => deps.workflows(),
        }),
      catch: (cause) =>
        libraryAssetFailure(cause, "Personal library assets could not be searched."),
    });

  const useAsset = (agentId: string, args: UseLibraryAssetArguments) =>
    Effect.tryPromise({
      try: () =>
        openLibraryAsset(agentId, args, {
          readAsset: (assetId) => deps.readAsset(assetId),
          useInWorkspace: (input) => deps.useInWorkspace(input),
        }),
      catch: (cause) =>
        libraryAssetFailure(cause, `The library asset "${args.asset_id}" could not be opened.`),
    });

  return { search, useAsset };
}
