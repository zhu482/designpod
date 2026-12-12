import type { InspirationErrorCode, InspirationImage, InspirationItem } from "@designpod/canvas-contracts/inspiration";
import { extractScriptBodies } from "./html-xml.js";

export class JimengError extends Error {
  constructor(
    public readonly code: InspirationErrorCode,
    message: string,
    public readonly status = 502,
  ) {
    super(message);
  }
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export const string = (value: unknown): string => (typeof value === "string" ? value : "");
const positive = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
const field = (value: Record<string, unknown>, snake: string, camel: string): unknown => value[snake] ?? value[camel];

export function isJimengImageUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      /^p\d+-dreamina-sign\.byteimg\.com$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

function image(value: unknown): InspirationImage | null {
  const row = record(value);
  const url = string(field(row, "image_url", "imageUrl"));
  if (!isJimengImageUrl(url)) return null;
  const expires = Number(new URL(url).searchParams.get("x-expires"));
  return {
    url,
    width: positive(row.width),
    height: positive(row.height),
    expiresAt: expires > 0 && expires < 8_640_000_000_000 ? new Date(expires * 1000).toISOString() : null,
  };
}

export function normalizeJimengItem(value: unknown): InspirationItem | null {
  const row = record(value);
  const common = record(field(row, "common_attr", "commonAttr"));
  const id = string(common.id ?? row.id);
  const itemType = common.effect_type ?? common.effectType ?? row.effect_type ?? row.effectType;
  if (!/^\d{1,25}$/.test(id) || (itemType !== 9 && itemType !== 109)) return null;
  const rawImages = field(record(row.image), "large_images", "largeImages");
  const images = Array.isArray(rawImages)
    ? rawImages.map(image).filter((entry): entry is InspirationImage => !!entry)
    : [];
  const coverMap = record(field(common, "cover_url_map", "coverUrlMap"));
  const thumbnail =
    [coverMap["480"], coverMap["720"], coverMap["360"], field(common, "cover_url", "coverUrl")]
      .map(string)
      .find(isJimengImageUrl) ?? "";
  const params = record(field(row, "aigc_image_params", "aigcImageParams"));
  const textParams = record(field(params, "text2image_params", "text2imageParams"));
  const prompt =
    string(record(row.text2imageParams).prompt) ||
    string(field(params, "reference_prompt", "referencePrompt")) ||
    string(textParams.prompt);
  const hidden = params.hide_prompt === true || params.hidePrompt === true;
  const model = record(row.modelInfo ?? field(textParams, "model_config", "modelConfig"));
  const author = record(row.author);
  const created = positive(field(common, "create_time", "createTime"));
  return {
    source: "jimeng",
    id,
    itemType,
    sourceUrl: `https://jimeng.jianying.com/ai-tool/work-detail/${id}?itemType=${itemType}&workDetailType=Image`,
    title: string(common.title),
    author: { id: string(author.uid) || null, name: string(author.name) },
    thumbnailUrl: isJimengImageUrl(thumbnail) ? thumbnail : images[0]?.url ?? null,
    images,
    prompt: hidden ? null : prompt || null,
    model: string(field(model, "model_name", "modelName")) || null,
    publishedAt: created && created < 8_640_000_000_000 ? new Date(created * 1000).toISOString() : null,
  };
}

export function parseJimengDetail(html: string, expectedId: string): InspirationItem {
  const script = extractScriptBodies(html).find((text) => /^\s*window\._ROUTER_DATA\s*=/.test(text));
  if (!script) {
    throw new JimengError("UPSTREAM_CHANGED", "即梦详情未返回公开作品数据，可能已下架或页面结构已变化。");
  }
  let data: Record<string, unknown>;
  try {
    data = record(JSON.parse(script.replace(/^\s*window\._ROUTER_DATA\s*=\s*/, "").replace(/;\s*$/, "")));
  } catch {
    throw new JimengError("UPSTREAM_CHANGED", "即梦详情数据无法解析。");
  }
  const detail = Object.values(record(data.loaderData))
    .map(record)
    .map((row) => record(row.workDetail))
    .find((row) => row.ok === true);
  const result = normalizeJimengItem(detail?.value);
  if (!result || result.id !== expectedId) {
    throw new JimengError("NOT_FOUND", "未找到对应的公开图片作品。", 404);
  }
  return result;
}
