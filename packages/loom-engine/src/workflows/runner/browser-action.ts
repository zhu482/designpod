import { randomUUID } from "node:crypto";
import { getSharedLoomBrowserService } from "../../browser/agent-browser-service.js";
import type { LoomCanvasStore } from "../../canvas-store.js";
import { assertOutboundHttpUrl } from "../../inspiration/public-fetch.js";
import type { LoomLocale } from "../../locale-utils.js";
import { pickLoomText } from "../../locale-utils.js";

const HTML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

export function extractReadableTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = (titleMatch?.[1] ?? "").replace(/<[^>]+>/g, "").trim();
  const body = html
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|main)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const decode = (s: string) =>
    s.replace(/&(amp|lt|gt|quot|nbsp|#39);/gi, (m) => HTML_ENTITY_MAP[m.toLowerCase()] ?? m);
  const title = decode(rawTitle).replace(/\s+/g, " ").trim();
  const text = decode(body)
    .replace(/[ \t\r]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  return { title, text };
}

async function fetchWebpageTextFallback(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<{ title: string; url: string; text: string }> {
  const safeUrl = (await assertOutboundHttpUrl(rawUrl)).toString();
  const timeoutSignal = AbortSignal.timeout(15_000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const res = await fetch(safeUrl, {
    method: "GET",
    redirect: "follow",
    signal: combinedSignal,
    headers: {
      "User-Agent": "DesignPod-Workflow/1.0 (+https://designpod.cc)",
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const finalUrl = res.url || safeUrl;
  await assertOutboundHttpUrl(finalUrl);
  const contentType = res.headers.get("content-type") ?? "";
  const rawBody = await res.text();
  if (contentType.includes("text/plain") || contentType.includes("application/json")) {
    return { title: finalUrl, url: finalUrl, text: rawBody.trim() };
  }
  const parsed = extractReadableTextFromHtml(rawBody);
  return {
    title: parsed.title || finalUrl,
    url: finalUrl,
    text: parsed.text,
  };
}

export interface WorkflowBrowserActionHost {
  readonly engineDataRoot: string;
  readonly spaceId: string;
  readonly spaceKey: string;
  readonly defaultAgent: string;
  readonly canvasStore: LoomCanvasStore;
  readonly getLocale: () => LoomLocale;
  readonly sanitizeSegment: (raw: string | undefined | null) => string | null;
  readonly runLlmPrompt: (
    prompt: string,
    imagePaths?: string[],
    options?: {
      agentId?: string;
      maxTokens?: number;
      signal?: AbortSignal;
    },
  ) => Promise<string>;
}

export interface WorkflowBrowserActionInput {
  readonly url?: string | undefined;
  readonly action: "open" | "snapshot" | "extract" | "screenshot";
  readonly instruction?: string | undefined;
  readonly agentId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

export async function runWorkflowBrowserAction(
  host: WorkflowBrowserActionHost,
  input: WorkflowBrowserActionInput,
): Promise<{ text: string; url?: string; screenshotPath?: string }> {
  const browserService = getSharedLoomBrowserService(host.engineDataRoot);
  const sessionId = `wf-browser-${randomUUID().slice(0, 8)}`;
  try {
    const locale = host.getLocale();
    const action = input.action ?? "extract";
    let navLoadError: string | null = null;
    let navActive = false;

    if (input.url) {
      const navState = await browserService.navigate(
        sessionId,
        { action: "load", url: input.url },
        "desktop",
        host.spaceId,
        { actor: "ai", locale },
      );
      navLoadError = navState.loadError ?? null;
      navActive = Boolean(navState.active);
    }

    if (input.url && (navLoadError || !navActive)) {
      if (action === "extract") {
        // Fallback to SSRF-safe direct HTTP fetch for read-only extraction when headless browser fails.
        const fallbackPage = await fetchWebpageTextFallback(input.url, input.signal).catch(
          (fallbackErr) => {
            const detail =
              navLoadError ||
              (fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr));
            throw new Error(
              pickLoomText(locale, `网页抓取失败：${detail}`, `Webpage fetch failed: ${detail}`),
            );
          },
        );
        return await distillExtractedPage(host, locale, fallbackPage, input);
      }
      throw new Error(
        navLoadError || pickLoomText(locale, "网页打开失败", "Failed to open webpage"),
      );
    }

    if (action === "snapshot") {
      const snap = await browserService.snapshot(sessionId, { actor: "ai", locale });
      return {
        text:
          snap.snapshot ||
          pickLoomText(
            locale,
            `已打开 ${snap.url} (${Object.keys(snap.refs).length} 个交互元素)`,
            `Opened ${snap.url} (${Object.keys(snap.refs).length} interactive elements)`,
          ),
        url: snap.url,
      };
    }

    if (action === "screenshot") {
      const shot = await browserService.captureScreenshot(sessionId, { actor: "ai", locale });
      const cleanAgent = host.sanitizeSegment(input.agentId) ?? host.defaultAgent;
      const compositeKey = `${host.spaceKey}::${cleanAgent}`;
      const relPath = `workflows/screenshots/wf-shot-${Date.now().toString(36)}.png`;
      await host.canvasStore.writeFile({
        agentId: compositeKey,
        path: relPath,
        base64: shot.bytes.toString("base64"),
      });
      return {
        text: pickLoomText(
          locale,
          `已截取网页画面：${shot.title} (${shot.url})`,
          `Captured webpage screenshot: ${shot.title} (${shot.url})`,
        ),
        url: shot.url,
        screenshotPath: relPath,
      };
    }

    if (action === "open") {
      return {
        text: input.url
          ? pickLoomText(locale, `已打开网页：${input.url}`, `Opened webpage: ${input.url}`)
          : pickLoomText(locale, "浏览器会话已就绪", "Browser session ready"),
        ...(input.url ? { url: input.url } : {}),
      };
    }

    const page = await browserService.extractPageContent(sessionId, { actor: "ai", locale });
    return await distillExtractedPage(host, locale, page, input);
  } finally {
    await browserService.closeSession(sessionId).catch(() => undefined);
  }
}

async function distillExtractedPage(
  host: WorkflowBrowserActionHost,
  locale: LoomLocale,
  page: { title: string; url: string; text: string },
  input: WorkflowBrowserActionInput,
): Promise<{ text: string; url: string }> {
  const rawExtracted = `# ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 6000)}`;
  const guidance = input.instruction?.trim();
  if (guidance) {
    try {
      const distilled = await host.runLlmPrompt(
        pickLoomText(
          locale,
          `请根据以下提取要求，从抓取到的网页正文中提炼关键信息（保留核心事实与数据，直接输出整理结果）：\n\n提取要求：${guidance}\n\n网页内容：\n${rawExtracted}`,
          `Extract key information from the captured webpage according to the guidance below (keep core facts and data, output cleanly):\n\nGuidance: ${guidance}\n\nWebpage content:\n${rawExtracted}`,
        ),
        undefined,
        {
          agentId: host.sanitizeSegment(input.agentId) ?? host.defaultAgent,
          maxTokens: 2048,
          signal: input.signal,
        },
      );
      if (distilled.trim()) {
        return { text: distilled.trim(), url: page.url };
      }
    } catch (err) {
      if (input.signal?.aborted) throw err;
      // Non-fatal fallback to raw extracted text if LLM distillation fails.
    }
  }
  return {
    text: `# ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 4000)}`,
    url: page.url,
  };
}
