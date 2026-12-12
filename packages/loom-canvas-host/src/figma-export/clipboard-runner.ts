import { stabilizeLiveCanvasIframeDocument } from "../LoomCanvasUiHost";
import type { ConvertDomToFigmaResult } from "./dom-to-figma";
import { convertDocumentToFigmaClipboard } from "./dom-to-figma";
import { writeFigmaHtmlToSystemClipboard } from "./kiwi-writer";

export interface CopyWebpageToFigmaInput {
  readonly title: string;
  readonly viewportWidth?: number;
  readonly frame?: HTMLIFrameElement | null;
  readonly previewUrl?: string;
  readonly html?: string;
  readonly loadHtml?: () => Promise<string | undefined>;
  readonly apiBaseUrl?: string;
  readonly plainText?: string;
}

async function waitForDocumentAssetsReady(doc: Document): Promise<void> {
  try {
    if (doc.fonts?.ready) {
      await Promise.race([doc.fonts.ready, new Promise((resolve) => setTimeout(resolve, 2000))]);
    }
  } catch {
    /* ignore font readiness timeout */
  }
  const imgs = Array.from(doc.querySelectorAll("img"));
  await Promise.race([
    Promise.all(
      imgs.map(async (img) => {
        try {
          if (typeof (img as HTMLImageElement).decode === "function") {
            await (img as HTMLImageElement).decode();
          }
        } catch {
          /* broken/external images are handled during blob loading */
        }
      }),
    ),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
}

async function renderHtmlInOffscreenIframe(
  input: { rawHtml?: string; url?: string; viewportWidth: number },
  task: (doc: Document) => Promise<ConvertDomToFigmaResult>,
): Promise<ConvertDomToFigmaResult> {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = `position:fixed;left:-100000px;top:0;width:${input.viewportWidth}px;height:900px;opacity:0;pointer-events:none;border:0;`;
  document.body.appendChild(iframe);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out loading webpage for Figma export")),
        10_000,
      );
      iframe.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      iframe.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Failed to load webpage for Figma export"));
      };
      if (input.url) {
        iframe.src = input.url;
      } else if (input.rawHtml !== undefined) {
        iframe.srcdoc = input.rawHtml;
      } else {
        clearTimeout(timer);
        reject(new Error("No webpage source provided"));
      }
    });
    const doc = iframe.contentDocument;
    if (!doc) {
      throw new Error("Could not access rendered webpage document");
    }
    stabilizeLiveCanvasIframeDocument(doc, 900);
    await waitForDocumentAssetsReady(doc);
    return await task(doc);
  } finally {
    iframe.remove();
  }
}

export async function copyWebpageToFigmaClipboard(
  input: CopyWebpageToFigmaInput,
): Promise<{ nodeCount: number; imageCount: number }> {
  const viewportWidth = Math.max(320, Math.round(input.viewportWidth || 1440));
  const holder: { value: ConvertDomToFigmaResult | null } = { value: null };

  const htmlPromise = (async () => {
    const liveDoc = input.frame?.contentDocument;
    const liveReady =
      Boolean(liveDoc?.body) &&
      (liveDoc?.body?.childElementCount ?? 0) > 0 &&
      liveDoc?.readyState === "complete" &&
      liveDoc?.location?.href !== "about:blank";
    if (liveDoc?.body && liveReady) {
      await waitForDocumentAssetsReady(liveDoc);
      const result = await convertDocumentToFigmaClipboard(liveDoc, {
        title: input.title,
        viewportWidth,
        ...(input.previewUrl ? { baseUrl: input.previewUrl } : {}),
        ...(input.apiBaseUrl ? { apiBaseUrl: input.apiBaseUrl } : {}),
      });
      holder.value = result;
      return result.html;
    }

    const resolvedRawHtml =
      input.html ?? (!input.previewUrl && input.loadHtml ? await input.loadHtml() : undefined);

    if (input.previewUrl || resolvedRawHtml) {
      const result = await renderHtmlInOffscreenIframe(
        {
          ...(input.previewUrl ? { url: input.previewUrl } : { rawHtml: resolvedRawHtml }),
          viewportWidth,
        },
        (doc) =>
          convertDocumentToFigmaClipboard(doc, {
            title: input.title,
            viewportWidth,
            ...(input.previewUrl ? { baseUrl: input.previewUrl } : {}),
            ...(input.apiBaseUrl ? { apiBaseUrl: input.apiBaseUrl } : {}),
          }),
      );
      holder.value = result;
      return result.html;
    }

    throw new Error("No webpage document or HTML source is ready to export");
  })();

  await writeFigmaHtmlToSystemClipboard(
    htmlPromise,
    input.plainText !== undefined ? { plainText: input.plainText } : undefined,
  );
  return {
    nodeCount: holder.value?.nodeCount ?? 0,
    imageCount: holder.value?.imageCount ?? 0,
  };
}
