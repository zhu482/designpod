import { assertSafeBrowserHttpUrl } from "@designpod/adapters/browser-protocol";
import type { OdbDesktopBrowserFetchedImage } from "@designpod/contracts";
import type { WebContents } from "electron";

function imageExtensionForMime(mime: string): string {
  if (mime.includes("jpeg") || mime.includes("jpg")) return ".jpg";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("gif")) return ".gif";
  return ".png";
}

export async function fetchImageViaWebContents(
  webContents: WebContents,
  refererUrl: string,
  imageUrl: string,
  locale: string,
): Promise<OdbDesktopBrowserFetchedImage> {
  const isZh = locale.startsWith("zh");
  const dl = (en: string, zh: string) => (isZh ? zh : en);

  const trimmed = imageUrl.trim();
  if (trimmed.startsWith("data:image/")) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(trimmed);
    if (!match?.[1] || !match[2]) {
      throw new Error(dl("Invalid image data", "无效的图片数据"));
    }
    const mime = match[1].toLowerCase();
    return { base64: match[2], mime, ext: imageExtensionForMime(mime) };
  }

  const safeUrl = assertSafeBrowserHttpUrl(trimmed, locale);
  const resp = await webContents.session.fetch(safeUrl, {
    headers: {
      referer: refererUrl || safeUrl,
    },
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(
      dl(`Failed to fetch image (HTTP ${resp.status})`, `抓取图片失败（HTTP ${resp.status}）`),
    );
  }
  const contentLength = Number.parseInt(resp.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(contentLength) && contentLength > 25 * 1024 * 1024) {
    throw new Error(dl("Image exceeds the 25 MB limit", "图片超过 25 MB 限制"));
  }
  const contentType = (resp.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
  if (
    contentType &&
    !contentType.startsWith("image/") &&
    contentType !== "application/octet-stream"
  ) {
    throw new Error(
      dl(`URL did not return an image (${contentType})`, `该地址未返回图片内容（${contentType}）`),
    );
  }
  const bytes = Buffer.from(await resp.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error(dl("Fetched image is empty", "抓取到的图片为空"));
  }
  if (bytes.length > 25 * 1024 * 1024) {
    throw new Error(dl("Image exceeds the 25 MB limit", "图片超过 25 MB 限制"));
  }
  const mime = contentType.startsWith("image/") ? contentType : "image/png";
  return {
    base64: bytes.toString("base64"),
    mime,
    ext: imageExtensionForMime(mime),
  };
}
