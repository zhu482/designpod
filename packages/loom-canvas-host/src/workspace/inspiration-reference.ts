import type { LoomCanvasBackend } from "../types";

interface InspirationSelection {
  readonly id: string;
  readonly title: string;
  readonly sourceLabel: string;
  readonly prompt?: string | undefined;
  readonly description?: string | undefined;
  readonly aspect?: string | undefined;
  readonly liveUrl?: string | undefined;
}

interface StagedImage {
  readonly file: File;
  readonly path: string;
}

async function validateImage(file: File) {
  if (!file.size || !file.type.startsWith("image/")) throw new Error("Invalid reference image");
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    bitmap.close();
  }
}

// Both entry points publish context only after the chat composer accepts the
// attachment. The relative path stays usable even if the chat renames uploads.
export async function attachInspirationReference(
  selection: InspirationSelection,
  label: string,
  image: StagedImage,
  attach: (files: File[]) => boolean | void | Promise<void>,
) {
  if (!image.path) throw new Error("Missing reference path");
  await validateImage(image.file);
  if ((await attach([image.file])) === false) throw new Error("Attachment rejected");
  const hiddenContext = [
    "参考灵感「" +
      selection.title +
      "」（来源：" +
      selection.sourceLabel +
      (selection.aspect ? `，比例：${selection.aspect}` : "") +
      "）",
    `工作区参考图路径：${image.path}`,
    "此图用于风格参考。调用 loom_media 时将该路径加入 reference_images，对应 reference_roles 为 style。用户明确指定用途时以其要求为准。",
    selection.liveUrl ? `线上地址：${selection.liveUrl}` : "",
    selection.prompt
      ? `原始提示词：${selection.prompt}`
      : selection.description
        ? `说明：${selection.description}`
        : "",
  ]
    .filter(Boolean)
    .join("\n");
  window.dispatchEvent(
    new CustomEvent("loom:stage-composer-context", {
      detail: { id: `inspiration:${selection.id}`, kind: "canvas", label, hiddenContext },
    }),
  );
}

// Citation only: stage a workspace file without creating a canvas node.
export async function stageDrawerReference(
  backend: LoomCanvasBackend,
  agentId: string,
  item: {
    id: string;
    channel: string;
    originalUrl: string;
    itemId?: string | undefined;
    itemType?: number | undefined;
  },
): Promise<StagedImage> {
  if (!backend.fetchInspirationOriginalImage) throw new Error("Image reader unavailable");
  const original =
    item.channel === "visual"
      ? await backend.getInspirationOriginalUrl?.(item.id).catch(() => undefined)
      : undefined;
  const read = (url: string) =>
    backend.fetchInspirationOriginalImage!({ url, itemId: item.itemId, itemType: item.itemType });
  const image =
    original && original !== item.originalUrl
      ? await read(original).catch(() => read(item.originalUrl))
      : await read(item.originalUrl);
  const bytes = Uint8Array.from(atob(image.base64), (c) => c.charCodeAt(0));
  const ext = image.contentType.split("/")[1]?.split(";")[0]?.toLowerCase();
  if (!ext || !/^(png|jpeg|jpg|webp|gif|avif)$/.test(ext) || !bytes.length)
    throw new Error("Invalid reference image");
  const filename = `insp-${item.channel}-${crypto.randomUUID()}.${ext}`;
  const file = new File([bytes], filename, { type: image.contentType });
  const { path } = await backend.writeFile({
    agentId,
    path: `inputs/references/${filename}`,
    base64: image.base64,
  });
  return { path, file };
}
