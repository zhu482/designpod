import { useLingui } from "@lingui/react/macro";
import type {
  AgentImportFile,
  AgentImportMemoryDestination,
  AgentImportPlan,
  Bot,
  LocalAgentImportId,
} from "@designpod/contracts";
import {
  AGENT_IMPORT_MAX_BATCH,
  BOT_INSTRUCTIONS_MAX_LENGTH,
  GROK_BOT_EXPORT_MAX_LENGTH,
  GROK_BOT_EXPORT_PATH,
  DESIGNPOD_BOT_EXPORT_PATH,
} from "@designpod/contracts";
import type { GrokBot } from "@designpod/core";
import {
  AGENT_IMPORT_ARCHIVE_LIMITS,
  AGENT_IMPORT_NOT_FOUND,
  AgentImportArchiveError,
  agentImportUncheckedByDefault,
  GROK_BOT_REPLY_MAX_LENGTH,
  GrokBotExportError,
  grokBotExportJson,
  importedInstructions,
  newClientId,
  openAgentImportArchive,
  parseGrokBotExport,
  readOdbBotExport,
  textHash,
} from "@designpod/core";
import { useEffect, useRef, useState } from "react";
import { readAgentDocument } from "../../../lib/bots/agent-document";
import {
  agentImportErrorText,
  grokBotErrorText,
  odbExportErrorText,
  odbImportErrorText,
} from "../../../lib/bots/agent-import-errors";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";

export type AgentImportSource = ReturnType<typeof useAgentImportSource>;

/** Listed Bots, by id: unticked, imported, and why one was not. */
export type ExportBatch = {
  unpicked: ReadonlySet<string>;
  created: ReadonlyMap<string, Bot>;
  reasons: ReadonlyMap<string, string>;
};
const EMPTY_EXPORT_BATCH: ExportBatch = {
  unpicked: new Set(),
  created: new Map(),
  reasons: new Map(),
};

/**
 * A Bot of an export, as its import sends it, known by `id` across reads; or, with `refusal`,
 * a chosen file that holds none, named by the file.
 */
export type ExportedBot = { id: string; name: string; content: string; refusal?: string };

/**
 * A chosen file's Bots, or those of each export inside a .zip of them. Another JSON file
 * in a .zip is skipped; a .zip with no export is not one.
 */
async function grokExportBots(file: File): Promise<GrokBot[]> {
  if (!file.name.toLowerCase().endsWith(".zip")) return parseGrokBotExport(await file.text());
  // A character can take four bytes, so the archive's byte limits follow the export's.
  const archive = openAgentImportArchive(new Uint8Array(await file.arrayBuffer()), {
    ...AGENT_IMPORT_ARCHIVE_LIMITS,
    fileBytes: GROK_BOT_EXPORT_MAX_LENGTH * 4,
    readBytes: GROK_BOT_REPLY_MAX_LENGTH * 4,
  });
  const bots = archive.paths
    .filter((path) => {
      const name = path.split("/").at(-1) ?? "";
      return (
        name.toLowerCase().endsWith(".json") && !name.startsWith(".") && !path.includes("__MACOSX/")
      );
    })
    .flatMap((path) => {
      try {
        return parseGrokBotExport(archive.read(path));
      } catch (err) {
        if (err instanceof GrokBotExportError && err.code === "not_export") return [];
        throw err;
      }
    });
  if (bots.length === 0) throw new GrokBotExportError("not_export");
  return bots;
}

// Keep each synchronous JSON parse bounded, including the workspace and history it drops.
const DESIGNPOD_EXPORT_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Reads a folder, backup, or agent document on this device, previews what it would import, and
 * holds the choices that preview starts with.
 */
export function useAgentImportSource() {
  const { t } = useLingui();
  const rpc = useSpaceRpc();
  const [files, setFiles] = useState<AgentImportFile[]>([]);
  const [localSourceId, setLocalSourceId] = useState<LocalAgentImportId | null>(null);
  const [localSecretsAvailable, setLocalSecretsAvailable] = useState(false);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  // One key per import, so a retried create returns the bot the first one made.
  const importKey = useRef<string | null>(null);
  // Names of the other files in each skill's folder; never their contents.
  const [skillFiles, setSkillFiles] = useState<Record<string, string[]>>({});
  const [plan, setPlan] = useState<AgentImportPlan | null>(null);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [destinations, setDestinations] = useState<Record<string, AgentImportMemoryDestination>>(
    {},
  );
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  // Bots in one Grok Bot reply, while the user picks which to import.
  const [grokBots, setGrokBots] = useState<GrokBot[]>([]);
  const [odbBots, setOdbBots] = useState<ExportedBot[]>([]);
  // Kept by each listed Bot's id, so a Bot read again after a review keeps its import key and
  // shows as imported.
  const [exportBatch, setExportBatch] = useState<ExportBatch>(EMPTY_EXPORT_BATCH);
  const exportKeys = useRef(new Map<string, string>());
  // Bumped by every new read, so a slower earlier one never lands over it.
  const latestRead = useRef(0);
  const [error, setError] = useState<string | null>(null);

  function clearBots() {
    setGrokBots([]);
    setOdbBots([]);
  }

  function failure(err: unknown, fallback: string) {
    const message = err instanceof Error ? err.message : "";
    setError(
      message === AGENT_IMPORT_NOT_FOUND
        ? notFound()
        : ((files[0]?.path === DESIGNPOD_BOT_EXPORT_PATH
            ? odbImportErrorText(err)
            : agentImportErrorText(err)) ?? errorText(err, fallback)),
    );
  }

  function notFound() {
    return t`No OpenClaw, Hermes or agent document found.`;
  }

  function applyPlan(
    found: AgentImportPlan,
    next: AgentImportFile[],
    { secrets = false, keepChoices = false } = {},
  ) {
    setFiles(next);
    setIncludeSecrets(secrets);
    const flagged = agentImportUncheckedByDefault(found);
    if (keepChoices && plan) {
      // Turning the API key opt-in on or off keeps every choice; only new items get defaults.
      const known = new Set(
        [
          ...plan.instructions,
          ...plan.memory,
          ...plan.skills,
          ...plan.mcpServers,
          ...plan.routines,
          ...plan.leftovers,
          ...plan.apiKeys,
          ...(plan.model ? [plan.model] : []),
        ].map((item) => item.id),
      );
      setUnchecked((current) => {
        const merged = new Set(current);
        for (const id of flagged) if (!known.has(id)) merged.add(id);
        return merged;
      });
    } else {
      setUnchecked(new Set(flagged));
      setDestinations({});
      setName(found.suggestedName);
      setDescription(found.suggestedDescription);
    }
    setPlan(found);
  }

  async function preview(
    read: number,
    next: AgentImportFile[],
    { secrets = false, keepChoices = false, siblings = skillFiles } = {},
  ) {
    setError(null);
    if (next.length === 0) {
      setError(notFound());
      setBusy(false);
      return;
    }
    setBusy(true);
    try {
      const found = await rpc.bots.importPreview({
        files: next,
        includeSecrets: secrets,
        skillFiles: siblings,
      });
      if (read !== latestRead.current) return;
      applyPlan(found, next, { secrets, keepChoices });
    } catch (err) {
      if (read === latestRead.current) {
        const path = next[0]?.path;
        const noExport = err instanceof Error && err.message === AGENT_IMPORT_NOT_FOUND;
        if (noExport && path === GROK_BOT_EXPORT_PATH) setError(grokBotErrorText("not_export"));
        else if (noExport && path === DESIGNPOD_BOT_EXPORT_PATH)
          setError(odbExportErrorText("not_export"));
        else failure(err, t`Could not read these files`);
      }
    } finally {
      if (read === latestRead.current) setBusy(false);
    }
  }

  function readError(err: unknown) {
    if (err instanceof AgentImportArchiveError) {
      return err.reason === "too_large"
        ? t`These files are too large to import.`
        : t`This backup could not be read.`;
    }
    return t`Could not read these files`;
  }

  /** Automatically scans a detected local assistant home (`~/.hermes` or `~/.openclaw`). */
  async function loadLocalSource(
    id: LocalAgentImportId,
    { secrets = false, keepChoices = false } = {},
  ) {
    const read = ++latestRead.current;
    setError(null);
    if (!keepChoices) {
      clearBots();
      importKey.current = newClientId();
    }
    setBusy(true);
    try {
      const result = await rpc.bots.importLocalRead({ id, includeSecrets: secrets });
      if (read !== latestRead.current) return false;
      setLocalSourceId(id);
      setLocalSecretsAvailable(result.secretsAvailable);
      setSkillFiles(result.skillFiles);
      applyPlan(result.plan, result.files, { secrets, keepChoices });
      return true;
    } catch (err) {
      if (read === latestRead.current) {
        failure(err, t`Could not read these files`);
      }
      return false;
    } finally {
      if (read === latestRead.current) setBusy(false);
    }
  }

  /** The opt-in re-reads local `.env`/`auth.json` entries when present. */
  async function toggleSecrets(checked: boolean) {
    if (!localSourceId) return;
    await loadLocalSource(localSourceId, { secrets: checked, keepChoices: true });
  }

  useEffect(
    () => () => {
      ++latestRead.current;
    },
    [],
  );

  const secretsAvailable = localSecretsAvailable;

  /** A pasted reply or one chosen file: no folder, so no secrets or skill siblings. */
  async function previewOne(read: number, file: AgentImportFile, key = newClientId()) {
    setLocalSourceId(null);
    setLocalSecretsAvailable(false);
    setSkillFiles({});
    importKey.current = key;
    await preview(read, [file], { siblings: {} });
  }

  async function previewDocument(content: string, read = ++latestRead.current) {
    await previewOne(read, { path: "agent.md", content });
  }

  /** One Bot previews at once; a reply with several asks which. */
  async function previewGrokReply(text: string, read = ++latestRead.current) {
    setError(null);
    clearBots();
    let bots: GrokBot[];
    try {
      bots = parseGrokBotExport(text);
    } catch (err) {
      if (!(err instanceof GrokBotExportError)) throw err;
      setError(grokBotErrorText(err.code));
      setBusy(false);
      return;
    }
    const [only] = bots;
    if (only && bots.length === 1) await previewGrokBot(only, read);
    else {
      setGrokBots(bots);
      setBusy(false);
    }
  }

  async function previewGrokBot(bot: GrokBot, read = ++latestRead.current) {
    const content = grokBotExportJson(bot);
    await previewExport({ id: content, name: bot.name, content }, GROK_BOT_EXPORT_PATH, read);
  }

  async function previewExport(bot: ExportedBot, path: string, read = ++latestRead.current) {
    const { id, content } = bot;
    if (content.length > GROK_BOT_EXPORT_MAX_LENGTH) {
      setError(grokBotErrorText("too_large"));
      setBusy(false);
      return;
    }
    // The key a batch used or will use for this Bot, so it can never be created twice.
    let key = exportKeys.current.get(id);
    if (!key) {
      key = newClientId();
      exportKeys.current.set(id, key);
    }
    await previewOne(read, { path, content }, key);
  }

  /** One chosen file as a bot, or, when it cannot come over, as a row saying why. */
  async function readOdbFile(file: File, alone: boolean): Promise<ExportedBot> {
    // A file never read is only told apart by what the browser says about it.
    let id = [file.name, file.size, file.lastModified].join("\n");
    try {
      if (file.size > DESIGNPOD_EXPORT_MAX_BYTES) throw new GrokBotExportError("too_large");
      const text = await file.text();
      // Known by its name and whole text, so choosing it again keeps its import key.
      id = `${file.name}\n${textHash(text)}`;
      const exported = readOdbBotExport(text);
      const content = JSON.stringify(exported);
      if (content.length > GROK_BOT_EXPORT_MAX_LENGTH) {
        throw new GrokBotExportError("too_large");
      }
      return { id, name: exported.bot.name.trim() || file.name, content };
    } catch (err) {
      // One file that cannot come over is listed with why; the others still import.
      const tooLarge = err instanceof GrokBotExportError && err.code === "too_large";
      if (alone && !tooLarge) throw err;
      const refusal =
        err instanceof GrokBotExportError ? odbExportErrorText(err.code) : readError(err);
      return { id, name: file.name, content: "", refusal };
    }
  }

  /**
   * Read on this device; only what the import uses is sent, never files or history. Each file is
   * its own bot, known by the file, so choosing it again keeps its import key.
   */
  async function pickOdbFiles(list: FileList | null) {
    const chosen = [...(list ?? [])];
    // Choosing nothing keeps the bots listed and what was imported.
    if (chosen.length === 0) return;
    const read = ++latestRead.current;
    clearBots();
    setError(null);
    const { archiveBytes } = AGENT_IMPORT_ARCHIVE_LIMITS;
    if (chosen.length > AGENT_IMPORT_MAX_BATCH) {
      const max = AGENT_IMPORT_MAX_BATCH;
      setError(t`Choose at most ${max} exports at a time.`);
      setBusy(false);
      return;
    }
    // A file too large on its own is listed as refused, so only the others count.
    const readable = chosen.filter((file) => file.size <= DESIGNPOD_EXPORT_MAX_BYTES);
    if (readable.reduce((sum, file) => sum + file.size, 0) > archiveBytes) {
      setError(t`These files are too large to import.`);
      setBusy(false);
      return;
    }
    setBusy(true);
    try {
      // One file at a time, so parsing a large export never blocks the page for all of them.
      const bots: ExportedBot[] = [];
      const occurrences = new Map<string, number>();
      for (const file of chosen) {
        const bot = await readOdbFile(file, chosen.length === 1);
        if (read !== latestRead.current) return;
        const occurrence = occurrences.get(bot.id) ?? 0;
        occurrences.set(bot.id, occurrence + 1);
        bots.push({ ...bot, id: JSON.stringify([bot.id, occurrence]) });
      }
      const [only] = bots;
      if (only && bots.length === 1 && only.refusal === undefined)
        await previewExport(only, DESIGNPOD_BOT_EXPORT_PATH, read);
      else {
        setOdbBots(bots);
        setBusy(false);
      }
    } catch (err) {
      if (read !== latestRead.current) return;
      setError(
        err instanceof GrokBotExportError ? odbExportErrorText(err.code) : readError(err),
      );
      setBusy(false);
    }
  }

  async function pickGrokFiles(list: FileList | null) {
    const read = ++latestRead.current;
    setBusy(true);
    clearBots();
    const chosen = [...(list ?? [])];
    if (chosen.length === 0) {
      setBusy(false);
      return;
    }
    if (chosen.reduce((sum, file) => sum + file.size, 0) > GROK_BOT_REPLY_MAX_LENGTH * 4) {
      setError(grokBotErrorText("too_large"));
      setBusy(false);
      return;
    }
    try {
      const bots = (await Promise.all(chosen.map(grokExportBots))).flat();
      if (read !== latestRead.current) return;
      const parts = bots.map(grokBotExportJson);
      await previewGrokReply(parts.join("\n\n"), read);
    } catch (err) {
      if (read !== latestRead.current) return;
      setError(err instanceof GrokBotExportError ? grokBotErrorText(err.code) : readError(err));
      setBusy(false);
    }
  }

  async function pickDocument(list: FileList | null) {
    const read = ++latestRead.current;
    clearBots();
    const file = list?.[0];
    if (!file) {
      setBusy(false);
      return;
    }
    try {
      const text = await readAgentDocument(file);
      if (read !== latestRead.current) return;
      if (text === null) {
        setError(t`These files are too large to import.`);
        setBusy(false);
        return;
      }
      await previewDocument(text, read);
    } catch (err) {
      if (read !== latestRead.current) return;
      setError(readError(err));
      setBusy(false);
    }
  }

  /** Stops a read in progress; the Bots an export listed stay. */
  function cancelRead() {
    ++latestRead.current;
    setBusy(false);
  }

  function stopReading() {
    cancelRead();
    clearBots();
  }

  function toggle(id: string, checked: boolean) {
    setUnchecked((current) => {
      const next = new Set(current);
      if (checked) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectedInstructions = plan?.instructions.filter((item) => !unchecked.has(item.id)) ?? [];
  const chosen = <T extends { id: string }>(items: T[] | undefined) =>
    (items ?? []).filter((item) => !unchecked.has(item.id));
  const keyedProviders = new Set(chosen(plan?.apiKeys).map((key) => key.provider));
  // A model needs a connection now, or its provider's key in this import.
  const modelUsable =
    plan?.model?.status === "ready" ||
    (plan?.model?.status === "needs_key" && keyedProviders.has(plan.model.provider));
  const tooLong =
    importedInstructions(plan?.source ?? "document", selectedInstructions).length >
    BOT_INSTRUCTIONS_MAX_LENGTH;

  const ready = Boolean(name.trim()) && !tooLong;

  return {
    files,
    includeSecrets,
    skillFiles,
    importKey,
    plan,
    setPlan,
    unchecked,
    toggle,
    destinations,
    setDestinations,
    name,
    setName,
    description,
    setDescription,
    busy,
    setBusy,
    error,
    setError,
    failure,
    secretsAvailable,
    toggleSecrets,
    loadLocalSource,
    previewDocument,
    pickDocument,
    grokBots,
    previewGrokReply,
    previewExport,
    pickGrokFiles,
    odbBots,
    pickOdbFiles,
    exportBatch,
    setExportBatch,
    exportKeys,
    cancelRead,
    stopReading,
    modelUsable,
    tooLong,
    ready,
  };
}
