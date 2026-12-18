import type { OdbDesktopBrowserCollectEvent } from "@designpod/contracts";
import type { BrowserWindow, ContextMenuParams, WebContents } from "electron";
import { clipboard, Menu } from "electron";

export function showEmbeddedBrowserContextMenu(options: {
  readonly owner: BrowserWindow;
  readonly webContents: WebContents;
  readonly params: ContextMenuParams;
  readonly sessionId: string;
  readonly url: string;
  readonly title: string;
  readonly locale: string;
  readonly onCollectImage: (target: "canvas" | "library", srcUrl: string) => void;
  readonly onCollectSelection: (event: OdbDesktopBrowserCollectEvent) => void;
}): void {
  const { owner, webContents: wc, params, sessionId, url, title, locale } = options;
  if (owner.isDestroyed() || wc.isDestroyed()) return;
  const isZh = locale.startsWith("zh");
  const dl = (en: string, zh: string) => (isZh ? zh : en);
  const selectionText = params.selectionText.trim();
  const template: Electron.MenuItemConstructorOptions[] = [];

  if (params.mediaType === "image" && params.srcURL) {
    const srcUrl = params.srcURL;
    template.push(
      {
        label: dl("Add Image to Canvas", "图片入画布"),
        click: () => options.onCollectImage("canvas", srcUrl),
      },
      {
        label: dl("Save Image to Library…", "保存图片到资料库…"),
        click: () => options.onCollectImage("library", srcUrl),
      },
      { type: "separator" },
      {
        label: dl("Copy Image", "复制图片"),
        click: () => wc.copyImageAt(params.x, params.y),
      },
      {
        label: dl("Copy Image Address", "复制图片地址"),
        click: () => clipboard.writeText(srcUrl),
      },
    );
  } else if (selectionText) {
    const cleanTitle = selectionText.replace(/\s+/g, " ").slice(0, 32);
    const cleanText = selectionText.slice(0, 12000);
    template.push(
      {
        label: dl("Save Selection to Library…", "保存选中文字到资料库…"),
        click: () =>
          options.onCollectSelection({
            sessionId,
            kind: "selection",
            target: "library",
            pageUrl: url,
            pageTitle: title || url,
            title: cleanTitle,
            text: cleanText,
          }),
      },
      {
        label: dl("Add Selection to Canvas", "选中文字采回画布"),
        click: () =>
          options.onCollectSelection({
            sessionId,
            kind: "selection",
            target: "canvas",
            pageUrl: url,
            pageTitle: title || url,
            title: cleanTitle,
            text: cleanText,
          }),
      },
      { type: "separator" },
      { label: dl("Copy", "复制"), click: () => wc.copy() },
    );
  } else {
    template.push(
      {
        label: dl("Back", "后退"),
        enabled: Boolean(wc.navigationHistory?.canGoBack()),
        click: () => wc.navigationHistory?.goBack(),
      },
      {
        label: dl("Forward", "前进"),
        enabled: Boolean(wc.navigationHistory?.canGoForward()),
        click: () => wc.navigationHistory?.goForward(),
      },
      {
        label: dl("Reload", "刷新"),
        enabled: Boolean(url),
        click: () => wc.reload(),
      },
    );
  }

  if (template.length > 0) {
    Menu.buildFromTemplate(template).popup({ window: owner });
  }
}
