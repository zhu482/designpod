import type { CanvasTransport } from "@designpod/canvas-workbench";
import { pickLocaleText } from "./locale-utils";
import { buildLoomFileUrl, sanitizeRelativeTarget } from "./loom-file-url";
import type { LoomCanvasBackend, LoomCanvasJsonValue, LoomCanvasStateRecord } from "./types";
import { parseReasoningFileEnvelope } from "./whiteboard/codec";
import { isReasoningFilePath } from "./whiteboard/paths";

export { buildLoomFileUrl };

function jsonResponse(payload: LoomCanvasJsonValue, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function isPlainRecord(value: unknown): value is { [key: string]: LoomCanvasJsonValue } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toJsonValue(value: unknown): LoomCanvasJsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }
  if (typeof value === "object") {
    const out: { [key: string]: LoomCanvasJsonValue } = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = toJsonValue(item);
    }
    return out;
  }
  return String(value);
}

function toStateRecord(value: unknown): LoomCanvasStateRecord {
  if (!isPlainRecord(value)) return {};
  const out: LoomCanvasStateRecord = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) out[key] = toJsonValue(item);
  }
  return out;
}

function safeFileSegment(name: string): string {
  const leaf = name.split(/[/\\]/).pop() ?? "file";
  const cleaned = leaf.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, "_").replace(/^\.+/, "");
  return cleaned || "upload.bin";
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(""));
}

function inferProjectFileKind(filePath: string, mimeType: string) {
  const lower = filePath.toLowerCase();
  if (mimeType.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)$/i.test(lower)) return "image";
  if (mimeType.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(lower)) return "video";
  if (mimeType.startsWith("audio/") || /\.(mp3|wav|m4a|ogg)$/i.test(lower)) return "audio";
  if (/\.html?$/i.test(lower)) return "html";
  if (/\.(reasoning|sketch)\.json$/i.test(lower)) return "sketch";
  if (/\.(md|markdown|txt)$/i.test(lower)) return "text";
  if (/\.(ts|tsx|js|jsx|json|css)$/i.test(lower)) return "code";
  return "document";
}

function parseJsonBody(
  raw: BodyInit | null | undefined,
): { [key: string]: LoomCanvasJsonValue } | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return isPlainRecord(parsed) ? toStateRecord(parsed) : null;
  } catch {
    return null;
  }
}

export function createIpcCanvasTransport(
  backend: LoomCanvasBackend,
  projectId?: string,
  serverId?: string,
  locale?: string | null,
): CanvasTransport {
  const stage4PendingMessage = pickLocaleText(
    locale,
    "生图与生视频服务将在接入模型密钥后开启；当前可先使用文字卡、网页卡、演示稿卡或通过左侧对话协同创作。",
    "Image and video generation require a configured media provider key. Meanwhile you can use text, webpage, or presentation cards, or collaborate in chat.",
  );
  return {
    fileUrl: (agentId, relativePath) => buildLoomFileUrl(agentId, relativePath, serverId),

    request: async (agentId, rawPath, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const [pathWithoutQuery = "/", queryString = ""] = rawPath.split("?");
      const cleanPath = pathWithoutQuery.replace(/^\/api(?=\/)/, "") || "/";

      if (cleanPath === "/canvas/state") {
        if (method === "GET") {
          const snapshot = await backend.getCanvasState(agentId, projectId);
          return jsonResponse({ ok: true, state: snapshot.state, revision: snapshot.revision });
        }
        if (method === "PATCH" || method === "POST") {
          const body = parseJsonBody(init?.body);
          const changes = toStateRecord(body?.changes);
          const base = toStateRecord(body?.base);
          const expectedRevision =
            typeof body?.expectedRevision === "number" ? body.expectedRevision : 0;
          const result = await backend.patchCanvasState({
            agentId,
            ...(projectId !== undefined ? { projectId } : {}),
            changes,
            base,
            expectedRevision,
          });
          return jsonResponse({ ok: true, state: result.state, revision: result.revision });
        }
      }

      if (cleanPath === "/canvas/revision" && method === "GET") {
        const result = await backend.getCanvasRevision(agentId, projectId);
        return jsonResponse({ ok: true, revision: result.revision });
      }

      if (cleanPath === "/files" && method === "GET") {
        const rows = await backend.listFiles(agentId);
        return jsonResponse({
          ok: true,
          files: rows.map((row) => ({
            name: row.path,
            path: row.path,
            size: row.size,
            mime: row.mimeType,
            kind: inferProjectFileKind(row.path, row.mimeType),
            updatedAt: row.mtimeMs,
          })),
        });
      }

      if (cleanPath === "/upload" && method === "POST") {
        if (!(init?.body instanceof FormData)) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "INVALID_UPLOAD",
                message: pickLocaleText(locale, "上传格式不正确", "Invalid upload format"),
              },
            },
            400,
          );
        }
        const dirRaw = init.body.get("dir");
        const dir =
          sanitizeRelativeTarget(typeof dirRaw === "string" ? dirRaw : "inputs/uploads") ??
          "inputs/uploads";
        const uploadedFiles: Array<{ path: string; size: number; name: string; mime: string }> = [];
        for (const [field, value] of init.body.entries()) {
          if ((field === "files" || field === "file") && value instanceof File) {
            const targetPath = `${dir}/${Date.now()}-${safeFileSegment(value.name)}`;
            const base64 = await fileToBase64(value);
            const saved = await backend.writeFile({ agentId, path: targetPath, base64 });
            uploadedFiles.push({
              path: saved.path,
              size: saved.size,
              name: value.name,
              mime: saved.mimeType,
            });
          }
        }
        return jsonResponse({ ok: true, files: uploadedFiles });
      }

      if (cleanPath === "/files" && method === "POST") {
        if (init?.body instanceof FormData) {
          const nameRaw = init.body.get("name");
          const fileValue = init.body.get("file");
          if (!(fileValue instanceof File)) {
            return jsonResponse(
              {
                ok: false,
                error: {
                  code: "INVALID_FILE",
                  message: pickLocaleText(locale, "缺少上传文件", "Missing uploaded file"),
                },
              },
              400,
            );
          }
          const targetPath =
            (typeof nameRaw === "string" ? sanitizeRelativeTarget(nameRaw) : null) ??
            `inputs/uploads/${Date.now()}-${safeFileSegment(fileValue.name)}`;
          const base64 = await fileToBase64(fileValue);
          const saved = await backend.writeFile({ agentId, path: targetPath, base64 });
          return jsonResponse({
            ok: true,
            file: {
              name: saved.path,
              path: saved.path,
              size: saved.size,
              mime: saved.mimeType,
              kind: inferProjectFileKind(saved.path, saved.mimeType),
              updatedAt: saved.mtimeMs,
            },
          });
        }
        const body = parseJsonBody(init?.body);
        const nameRaw =
          typeof body?.name === "string"
            ? body.name
            : typeof body?.path === "string"
              ? body.path
              : "";
        const targetPath = sanitizeRelativeTarget(nameRaw);
        const content = typeof body?.content === "string" ? body.content : null;
        if (!targetPath || content === null) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "INVALID_FILE",
                message: pickLocaleText(
                  locale,
                  "文件路径或内容无效",
                  "Invalid file path or content",
                ),
              },
            },
            400,
          );
        }
        const saved = await backend.writeFile({ agentId, path: targetPath, text: content });
        return jsonResponse({
          ok: true,
          file: {
            name: saved.path,
            path: saved.path,
            size: saved.size,
            mime: saved.mimeType,
            kind: inferProjectFileKind(saved.path, saved.mimeType),
            updatedAt: saved.mtimeMs,
          },
        });
      }

      if (cleanPath.startsWith("/raw/")) {
        const rawTarget = cleanPath
          .slice("/raw/".length)
          .split("/")
          .map((segment) => decodeURIComponent(segment))
          .join("/");
        const targetPath = sanitizeRelativeTarget(rawTarget);
        if (!targetPath) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "FORBIDDEN",
                message: pickLocaleText(
                  locale,
                  "路径越界，已拦截",
                  "Path outside workspace is forbidden",
                ),
              },
            },
            403,
          );
        }
        if (method === "GET") {
          const result = await backend.readTextFile(agentId, targetPath);
          return new Response(result.content, {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }
        if (method === "DELETE") {
          await backend.deleteFile(agentId, targetPath);
          return jsonResponse({ ok: true });
        }
      }

      if (cleanPath.startsWith("/text-preview/") && method === "GET") {
        const rawTarget = cleanPath
          .slice("/text-preview/".length)
          .split("/")
          .map((segment) => decodeURIComponent(segment))
          .join("/");
        const targetPath = sanitizeRelativeTarget(rawTarget);
        if (!targetPath) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "FORBIDDEN",
                message: pickLocaleText(
                  locale,
                  "路径越界，已拦截",
                  "Path outside workspace is forbidden",
                ),
              },
            },
            403,
          );
        }
        const params = new URLSearchParams(queryString);
        const parsedLimit = Number(params.get("limit"));
        const limit =
          Number.isFinite(parsedLimit) && parsedLimit > 0
            ? Math.min(parsedLimit, 500_000)
            : 120_000;
        const result = await backend.readTextFile(agentId, targetPath);
        let sourceText = result.content;
        if (isReasoningFilePath(targetPath)) {
          const envelope = parseReasoningFileEnvelope(result.content, targetPath);
          if (envelope?.aiContextMarkdown) {
            sourceText = envelope.aiContextMarkdown;
          }
        }
        const text = sourceText.slice(0, limit);
        return jsonResponse({ ok: true, text, truncated: sourceText.length > limit });
      }

      if (cleanPath === "/media/generate") {
        if (!backend.generateMedia) {
          return jsonResponse(
            { ok: false, error: { code: "STAGE_4_PENDING", message: stage4PendingMessage } },
            400,
          );
        }
        try {
          const body = parseJsonBody(init?.body) ?? {};
          const payload: LoomCanvasStateRecord = {
            ...body,
            agentId,
            ...(projectId !== undefined && body.projectId === undefined ? { projectId } : {}),
          };
          const task = await backend.generateMedia(payload);
          return jsonResponse(toJsonValue(task), 202);
        } catch (error) {
          const status = error instanceof Error && "status" in error ? Number(error.status) : 0;
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "MEDIA_GENERATE_FAILED",
                message: error instanceof Error ? error.message : String(error),
              },
            },
            Number.isInteger(status) && status >= 400 && status <= 599 ? status : 503,
          );
        }
      }

      const cancelMediaMatch = cleanPath.match(/^\/media\/tasks\/([^/]+)\/cancel$/);
      if (cancelMediaMatch && method === "POST") {
        if (!backend.cancelMediaTask) {
          return jsonResponse(
            { ok: false, error: { code: "NOT_IMPLEMENTED", message: "Cancel not supported" } },
            501,
          );
        }
        try {
          const taskId = decodeURIComponent(cancelMediaMatch[1] ?? "");
          const result = await backend.cancelMediaTask({ agentId, taskId });
          return jsonResponse(toJsonValue(result), 200);
        } catch (error) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "MEDIA_CANCEL_FAILED",
                message: error instanceof Error ? error.message : String(error),
              },
            },
            400,
          );
        }
      }

      if (cleanPath === "/media/tasks" && method === "GET") {
        if (!backend.listMediaTasks) {
          return jsonResponse({ ok: true, tasks: [] });
        }
        const params = new URLSearchParams(queryString);
        const rawTaskIds = params.get("taskIds") ?? "";
        const taskIds = rawTaskIds
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        const includeDone = params.get("includeDone") !== "0";
        const result = await backend.listMediaTasks({
          agentId,
          ...(taskIds.length > 0 ? { taskIds } : {}),
          includeDone,
        });
        return jsonResponse({ ok: true, tasks: result.tasks.map((task) => toJsonValue(task)) });
      }

      if (cleanPath === "/video/bake-html" && method === "POST") {
        if (!backend.bakeHtmlVideo) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "NOT_IMPLEMENTED",
                message: pickLocaleText(
                  locale,
                  "当前环境暂不支持网页自动渲染为视频",
                  "HTML-to-video baking is unavailable in this host",
                ),
              },
            },
            501,
          );
        }
        const body = parseJsonBody(init?.body);
        const htmlPath = typeof body?.htmlPath === "string" ? body.htmlPath.trim() : "";
        if (!htmlPath) {
          return jsonResponse(
            { ok: false, error: { code: "INVALID_INPUT", message: "htmlPath is required" } },
            400,
          );
        }
        try {
          const result = await backend.bakeHtmlVideo({
            agentId,
            htmlPath,
            ...(typeof body?.durationSec === "number" ? { durationSec: body.durationSec } : {}),
            ...(typeof body?.fps === "number" ? { fps: body.fps } : {}),
            ...(typeof body?.width === "number" ? { width: body.width } : {}),
            ...(typeof body?.height === "number" ? { height: body.height } : {}),
            ...(typeof body?.transparent === "boolean" ? { transparent: body.transparent } : {}),
            ...(init?.signal ? { signal: init.signal } : {}),
          });
          return jsonResponse(toJsonValue(result));
        } catch (err) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "BAKE_HTML_FAILED",
                message: err instanceof Error ? err.message : String(err),
              },
            },
            500,
          );
        }
      }

      if (cleanPath === "/system/open-external" && method === "POST") {
        const body = parseJsonBody(init?.body);
        const url = typeof body?.url === "string" ? body.url : "";
        if (url) await backend.openExternalUrl(url);
        return jsonResponse({ ok: true });
      }

      return jsonResponse(
        {
          ok: false,
          error: {
            code: "NOT_IMPLEMENTED",
            message: pickLocaleText(
              locale,
              `暂未接入端点：${cleanPath}`,
              `Endpoint not implemented: ${cleanPath}`,
            ),
          },
        },
        404,
      );
    },

    platformRequest: async (rawPath, init) => {
      const [pathWithoutQuery = "/"] = rawPath.split("?");
      const cleanPath = pathWithoutQuery.startsWith("/")
        ? pathWithoutQuery
        : `/${pathWithoutQuery}`;

      if (cleanPath === "/api/system/open-external") {
        const body = parseJsonBody(init?.body);
        const url = typeof body?.url === "string" ? body.url : "";
        if (url) await backend.openExternalUrl(url);
        return jsonResponse({ ok: true });
      }

      if (cleanPath === "/api/media/models") {
        if (backend.getMediaModels) {
          return jsonResponse(toJsonValue(await backend.getMediaModels()));
        }
        return jsonResponse({
          aspects: ["1:1", "3:4", "4:3", "9:16", "16:9"],
          image: [],
          video: [],
          providers: [],
        });
      }
      if (cleanPath === "/api/media/config") {
        if (backend.getMediaConfig) {
          return jsonResponse(toJsonValue(await backend.getMediaConfig()));
        }
        return jsonResponse({ providers: {} });
      }
      if (cleanPath === "/api/agents") {
        if (backend.getMediaConfig) {
          const config = toStateRecord(await backend.getMediaConfig());
          const cliStatus = isPlainRecord(config.cliStatus) ? config.cliStatus : {};
          const codex = isPlainRecord(cliStatus.codex) ? cliStatus.codex : {};
          const grok = isPlainRecord(cliStatus.grok) ? cliStatus.grok : {};
          return jsonResponse({
            agents: [
              { id: "codex", available: codex.available === true },
              { id: "grok", available: grok.available === true },
            ],
          });
        }
        return jsonResponse({ agents: [] });
      }
      if (cleanPath === "/api/design-templates") {
        return jsonResponse({ designTemplates: [] });
      }
      if (cleanPath === "/api/image-library-templates") {
        return jsonResponse({ ok: true, templates: [] });
      }
      if (cleanPath === "/api/skills") {
        return jsonResponse({ skills: [] });
      }
      if (cleanPath.startsWith("/api/knowledge-base/")) {
        return jsonResponse({ provider: "local", wikis: [], directories: [], files: [] });
      }

      return jsonResponse(
        {
          ok: false,
          error: {
            code: "NOT_IMPLEMENTED",
            message: pickLocaleText(
              locale,
              `暂未接入平台端点：${cleanPath}`,
              `Platform endpoint not implemented: ${cleanPath}`,
            ),
          },
        },
        404,
      );
    },
  };
}
