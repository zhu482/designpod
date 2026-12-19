import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { LoomAppCliManager } from "../app-cli-manager.js";
import type { LoomCanvasStore } from "../canvas-store.js";
import type { ExternalDocAppId, ExternalDocLinkRecord } from "./external-doc-bridge.js";
import {
  normalizeWorkspaceDocKey,
  parseFeishuDocOutput,
  prepareMarkdownForFeishuPublish,
  readExternalDocLink,
  writeExternalDocLink,
} from "./external-doc-bridge.js";

export interface ExternalDocImportResult {
  readonly ok: boolean;
  readonly app: ExternalDocAppId;
  readonly filePath?: string;
  readonly title?: string;
  readonly content?: string;
  readonly link?: ExternalDocLinkRecord;
  readonly needsConnect?: boolean;
  readonly error?: string;
}

export interface ExternalDocPublishResult {
  readonly ok: boolean;
  readonly app: ExternalDocAppId;
  readonly mode: "create" | "update";
  readonly docId?: string;
  readonly url?: string;
  readonly title?: string;
  readonly embeddedImages: number;
  readonly coverUpdated: boolean;
  readonly link?: ExternalDocLinkRecord;
  readonly needsConnect?: boolean;
  readonly error?: string;
}

function slugifyDocFileName(rawTitle: string): string {
  const clean = rawTitle
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || `feishu-doc-${randomUUID().slice(0, 6)}`;
}

/**
 * Fetches an external Feishu cloud document via authenticated `lark-cli`, writes it into the
 * agent's Loom workspace as a clean Markdown file, and records its sidecar link metadata.
 */
export async function importExternalFeishuDoc(params: {
  readonly appCliManager: LoomAppCliManager;
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly workspaceRoot: string;
  readonly docUrl: string;
  readonly targetPath?: string;
}): Promise<ExternalDocImportResult> {
  const docUrl = params.docUrl.trim();
  if (!docUrl) {
    return { ok: false, app: "feishu", error: "Feishu document URL or token is required." };
  }

  const fetched = await params.appCliManager.runCommand("feishu", [
    "docs",
    "+fetch",
    "--doc",
    docUrl,
    "--doc-format",
    "markdown",
  ]);
  if (!fetched.ok) {
    return {
      ok: false,
      app: "feishu",
      ...(fetched.needsConnect ? { needsConnect: true } : {}),
      error: fetched.error || fetched.stderr || "Failed to fetch Feishu document.",
    };
  }

  const parsed = parseFeishuDocOutput(fetched.stdout);
  const rawBody = (parsed.markdown ?? fetched.stdout).trim();
  if (!rawBody) {
    return { ok: false, app: "feishu", error: "Fetched Feishu document was empty." };
  }

  const title = parsed.title?.trim() || "Feishu Document";
  const hasH1 = /^\s*#\s+/m.test(rawBody.split("\n")[0] ?? "");
  const fullMarkdown = hasH1 ? rawBody : `# ${title}\n\n${rawBody}`;

  const relPath = params.targetPath
    ? normalizeWorkspaceDocKey(params.targetPath)
    : `sources/text/${slugifyDocFileName(title)}-${randomUUID().slice(0, 6)}.md`;

  const saved = await params.canvasStore.writeFile({
    agentId: params.agentKey,
    path: relPath,
    text: fullMarkdown,
  });

  const urlFromInput = /^https?:\/\//i.test(docUrl) ? docUrl : undefined;
  const link: ExternalDocLinkRecord = {
    app: "feishu",
    ...(parsed.docId ? { docId: parsed.docId } : {}),
    ...((parsed.url ?? urlFromInput) ? { url: parsed.url ?? urlFromInput } : {}),
    title,
    syncedAt: new Date().toISOString(),
  };
  writeExternalDocLink(params.workspaceRoot, saved.path, link);

  return {
    ok: true,
    app: "feishu",
    filePath: saved.path,
    title,
    content: fullMarkdown,
    link,
  };
}

/**
 * Publishes (creates or updates) a DesignPod workspace Markdown document to Feishu via `lark-cli`:
 * - Rewrites workspace-local images into `@./...` refs so Feishu uploads & embeds them natively
 * - Runs `lark-cli` with `cwd: workspaceRoot` using a workspace-local temp `.md` file
 * - Optionally uploads a full-width Feishu Cover Banner via `docs +resource-update --type cover`
 * - Persists the Feishu URL/docId link in `.loom/external-doc-links.json`.
 */
export async function publishExternalFeishuDoc(params: {
  readonly appCliManager: LoomAppCliManager;
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly workspaceRoot: string;
  readonly filePath: string;
  readonly title?: string;
  readonly mode?: "create" | "update";
  readonly targetDocUrl?: string;
  readonly coverImagePath?: string;
  readonly parentToken?: string;
}): Promise<ExternalDocPublishResult> {
  const normalizedPath = normalizeWorkspaceDocKey(params.filePath);
  if (!normalizedPath) {
    return {
      ok: false,
      app: "feishu",
      mode: params.mode ?? "create",
      embeddedImages: 0,
      coverUpdated: false,
      error: "filePath is required.",
    };
  }

  const file = await params.canvasStore.readTextFile(params.agentKey, normalizedPath);
  const existingLink = readExternalDocLink(params.workspaceRoot, normalizedPath);
  const resolvedTargetDoc =
    params.targetDocUrl?.trim() || existingLink?.docId || existingLink?.url || undefined;
  const mode: "create" | "update" =
    params.mode === "update" || (params.mode === undefined && Boolean(resolvedTargetDoc))
      ? resolvedTargetDoc
        ? "update"
        : "create"
      : "create";

  const prepared = prepareMarkdownForFeishuPublish(file.content, {
    workspaceRoot: params.workspaceRoot,
    explicitTitle: params.title,
    explicitCoverPath: params.coverImagePath,
    fallbackTitle:
      normalizedPath
        .split("/")
        .at(-1)
        ?.replace(/\.[^.]+$/, "") || "Document",
  });

  const tmpRelDir = ".loom";
  const tmpRelFile = `${tmpRelDir}/_feishu-publish-${randomUUID().slice(0, 8)}.md`;
  const tmpAbsFile = join(resolve(params.workspaceRoot), tmpRelFile);
  mkdirSync(join(resolve(params.workspaceRoot), tmpRelDir), { recursive: true });
  writeFileSync(tmpAbsFile, prepared.markdown || prepared.title, "utf8");

  try {
    const cliArgs =
      mode === "update" && resolvedTargetDoc
        ? [
            "docs",
            "+update",
            "--doc",
            resolvedTargetDoc,
            "--command",
            "overwrite",
            "--doc-format",
            "markdown",
            "--content",
            `@./${tmpRelFile}`,
          ]
        : [
            "docs",
            "+create",
            "--title",
            prepared.title,
            "--doc-format",
            "markdown",
            "--content",
            `@./${tmpRelFile}`,
            ...(params.parentToken?.trim() ? ["--parent-token", params.parentToken.trim()] : []),
          ];

    const res = await params.appCliManager.runCommand("feishu", cliArgs, {
      allowWrite: true,
      cwd: resolve(params.workspaceRoot),
      timeoutMs: 45_000,
    });

    if (!res.ok) {
      return {
        ok: false,
        app: "feishu",
        mode,
        embeddedImages: prepared.localImageCount,
        coverUpdated: false,
        ...(res.needsConnect ? { needsConnect: true } : {}),
        error: res.error || res.stderr || "Failed to publish document to Feishu.",
      };
    }

    const parsed = parseFeishuDocOutput(res.stdout);
    const docId = parsed.docId ?? existingLink?.docId;
    const url = parsed.url ?? (mode === "update" ? existingLink?.url : undefined);
    const targetForCover = docId ?? url ?? resolvedTargetDoc;

    let coverUpdated = false;
    if (prepared.coverImageRelPath && targetForCover) {
      const coverRel = `./${prepared.coverImageRelPath.replace(/^\.\//u, "")}`;
      const coverRes = await params.appCliManager.runCommand(
        "feishu",
        [
          "docs",
          "+resource-update",
          "--doc",
          targetForCover,
          "--type",
          "cover",
          "--file",
          coverRel,
        ],
        {
          allowWrite: true,
          cwd: resolve(params.workspaceRoot),
          timeoutMs: 30_000,
        },
      );
      coverUpdated = coverRes.ok;
    }

    const link: ExternalDocLinkRecord = {
      app: "feishu",
      ...(docId ? { docId } : {}),
      ...(url ? { url } : {}),
      title: prepared.title,
      syncedAt: new Date().toISOString(),
    };
    writeExternalDocLink(params.workspaceRoot, normalizedPath, link);

    return {
      ok: true,
      app: "feishu",
      mode,
      ...(docId ? { docId } : {}),
      ...(url ? { url } : {}),
      title: prepared.title,
      embeddedImages: prepared.localImageCount,
      coverUpdated,
      link,
    };
  } finally {
    try {
      rmSync(tmpAbsFile, { force: true });
    } catch {
      // Ignore temp file cleanup error.
    }
  }
}

export async function getExternalDocStatus(params: {
  readonly appCliManager: LoomAppCliManager;
  readonly workspaceRoot: string;
  readonly filePath: string;
}): Promise<{
  readonly link: ExternalDocLinkRecord | null;
  readonly feishuConnected: boolean;
}> {
  const link = readExternalDocLink(params.workspaceRoot, params.filePath);
  const status = await params.appCliManager.getStatus("feishu").catch(() => null);
  return {
    link,
    feishuConnected: Boolean(status?.installed && status?.authenticated),
  };
}
