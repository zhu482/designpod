import type {
  InspirationCategories,
  InspirationDetail,
  InspirationFeed,
  InspirationFeedQuery,
} from "@designpod/canvas-contracts/inspiration";
import { isJimengImageUrl, JimengError, normalizeJimengItem, parseJimengDetail, record, string } from "./jimeng-parser.js";
import { fetchPublicResource, type PublicResource } from "./public-fetch.js";


const ORIGIN = "https://jimeng.jianying.com";
const WEB_QUERY = "web_entry=aigc-hub&aid=513695&web_version=7.5.0&da_version=3.3.28&aigc_features=app_lip_sync";
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT = 3;
const MAX_CACHE_ENTRIES = 128;

export interface JimengService {
  categories(): Promise<InspirationCategories>;
  feed(query: InspirationFeedQuery): Promise<InspirationFeed>;
  detail(id: string, itemType?: number): Promise<InspirationDetail>;
  image(id: string, itemType?: number, index?: number): Promise<PublicResource>;
}

function invalid(message: string): never {
  throw new JimengError("INVALID_INPUT", message, 400);
}
function checkId(id: string): void {
  if (!/^\d{1,25}$/.test(id)) invalid("作品 ID 必须是数字字符串。");
}
function checkType(type: number): void {
  if (type !== 9 && type !== 109) invalid("仅支持图片作品类型 9 或 109。");
}

function readCursor(query: InspirationFeedQuery): number {
  if (!query.cursor) return 0;
  try {
    if (query.cursor.length > 512 || !/^[\w-]+$/.test(query.cursor)) throw new Error();
    const cursor = record(JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")));
    if (
      cursor.v !== 1 ||
      cursor.categoryId !== query.categoryId ||
      !Number.isSafeInteger(cursor.offset) ||
      Number(cursor.offset) < 0 ||
      Number(cursor.offset) > 1_000_000
    ) {
      throw new Error();
    }
    return Number(cursor.offset);
  } catch {
    return invalid("游标无效或与当前分类不匹配，请从第一页重新加载。");
  }
}

async function readBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new JimengError("UPSTREAM_CHANGED", "即梦返回了空响应。");
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BYTES) throw new JimengError("UPSTREAM_CHANGED", "即梦响应超过大小限制。");
      chunks.push(Buffer.from(part.value));
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createJimengService(
  options: {
    fetcher?: typeof fetch | undefined;
    now?: (() => number) | undefined;
    fetchImage?: typeof fetchPublicResource | undefined;
  } = {},
): JimengService {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expires: number; value: unknown }>();
  const pending = new Map<string, Promise<unknown>>();
  let active = 0;

  async function cached<T>(key: string, ttl: number, work: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.value as T;
    if (pending.has(key)) return pending.get(key) as Promise<T>;
    if (active >= MAX_CONCURRENT) throw new JimengError("BUSY", "采集请求较多，请稍后重试。", 503);
    active++;
    const task = (async () => {
      try {
        const value = await work();
        if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
        cache.set(key, { expires: now() + ttl, value });
        return value;
      } finally {
        active--;
        pending.delete(key);
      }
    })();
    pending.set(key, task);
    return task;
  }

  async function request(path: string, body?: unknown): Promise<string> {
    try {
      const response = await fetcher(`${ORIGIN}${path}`, {
        method: body === undefined ? "GET" : "POST",
        credentials: "omit",
        redirect: "error",
        headers: { "content-type": "application/json", referer: `${ORIGIN}/ai-tool/explore` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new JimengError("UPSTREAM_REJECTED", `即梦返回 HTTP ${response.status}。`);
      }
      return await readBody(response);
    } catch (error) {
      if (error instanceof JimengError) throw error;
      throw new JimengError("UPSTREAM_UNAVAILABLE", "即梦请求失败或超时，请稍后重试。");
    }
  }

  async function api(name: string, body: unknown): Promise<Record<string, unknown>> {
    const text = await request(`/mweb/v1/${name}?${WEB_QUERY}`, body);
    let result: Record<string, unknown>;
    try {
      result = record(JSON.parse(text));
    } catch {
      throw new JimengError("UPSTREAM_CHANGED", "即梦未返回有效 JSON。");
    }
    if (result.ret !== "0" && result.ret !== 0) throw new JimengError("UPSTREAM_REJECTED", "即梦拒绝了匿名请求。");
    return record(result.data);
  }

  const service: JimengService = {
    categories: () =>
      cached("categories", 300_000, async () => {
        const data = await api("get_explore_category_list", { page: "explore" });
        if (!Array.isArray(data.category_list)) throw new JimengError("UPSTREAM_CHANGED", "即梦分类结构已变化。");
        const categories = data.category_list
          .map((value) => {
            const row = record(value);
            const scenes = (Array.isArray(row.scene_list) ? row.scene_list : [])
              .map(record)
              .filter(
                (scene) =>
                  Array.isArray(scene.item_type_list) &&
                  scene.item_type_list.some((type) => type === 9 || type === 109),
              )
              .map((scene) => ({ id: String(scene.id), name: string(scene.scene_name) }));
            return { id: String(row.id), name: string(row.category_name), scenes };
          })
          .filter((row) => row.scenes.length);
        if (
          !categories.length ||
          categories.some((row) => row.scenes.some((scene) => !/^\d+$/.test(scene.id) || !scene.name))
        ) {
          throw new JimengError("UPSTREAM_CHANGED", "即梦未返回有效图片分类。");
        }
        return { source: "jimeng", categories, fetchedAt: new Date(now()).toISOString() };
      }),
    async feed(query) {
      const offset = readCursor(query);
      const limit = query.limit ?? 20;
      if (!/^\d{1,16}$/.test(query.categoryId) || !Number.isSafeInteger(Number(query.categoryId))) {
        invalid("分类 ID 无效。");
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 40) invalid("limit 必须是 1–40 的整数。");
      const cats = await service.categories();
      if (!cats.categories.some((category) => category.scenes.some((scene) => scene.id === query.categoryId))) {
        invalid("请选择分类接口返回的图片子分类。");
      }
      return cached(`feed:${query.categoryId}:${offset}:${limit}`, 30_000, async () => {
        const data = await api("get_explore", {
          category_id: Number(query.categoryId),
          offset,
          count: limit,
          feed_refer: offset ? "feed_loadmore" : "feed_enterauto",
        });
        if (
          !Array.isArray(data.item_list) ||
          typeof data.has_more !== "boolean" ||
          data.item_list.length > limit ||
          (data.category_id !== undefined && data.category_id !== 0)
        ) {
          throw new JimengError("UPSTREAM_CHANGED", "即梦列表结构或分类路由已变化。");
        }
        const next = data.next_offset;
        if (data.has_more && (!Number.isSafeInteger(next) || Number(next) <= offset || Number(next) > 1_000_000)) {
          throw new JimengError("UPSTREAM_CHANGED", "即梦翻页位置无效，已停止继续加载。");
        }
        const mapped = data.item_list.map(normalizeJimengItem);
        const items = [...new Map(mapped.filter((item) => item !== null).map((item) => [item.id, item])).values()];
        return {
          source: "jimeng",
          categoryId: query.categoryId,
          items,
          hasMore: data.has_more,
          skippedCount: mapped.filter((item) => item === null).length,
          nextCursor: data.has_more
            ? Buffer.from(JSON.stringify({ v: 1, categoryId: query.categoryId, offset: next })).toString("base64url")
            : null,
          fetchedAt: new Date(now()).toISOString(),
        };
      });
    },
    async detail(id, itemType = 9) {
      checkId(id);
      checkType(itemType);
      return cached(`detail:${id}:${itemType}`, 60_000, async () => ({
        item: parseJimengDetail(
          await request(`/ai-tool/work-detail/${id}?itemType=${itemType}&workDetailType=Image`),
          id,
        ),
        fetchedAt: new Date(now()).toISOString(),
      }));
    },
    async image(id, itemType = 9, index = 0) {
      if (!Number.isInteger(index) || index < 0 || index > 99) invalid("图片序号必须是 0–99 的整数。");
      const { item } = await service.detail(id, itemType);
      const img = item.images[index];
      if (!img) throw new JimengError("NOT_FOUND", "该作品没有对应的公开高清图片。", 404);
      if (active >= MAX_CONCURRENT) throw new JimengError("BUSY", "图片请求较多，请稍后重试。", 503);
      active++;
      try {
        return await (options.fetchImage ?? fetchPublicResource)(img.url, {
          maxBytes: 32 * 1024 * 1024,
          timeoutMs: 30_000,
          allowedMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/avif"],
          authorizeUrl: isJimengImageUrl,
        });
      } catch {
        throw new JimengError("UPSTREAM_UNAVAILABLE", "高清图片读取失败，请稍后重新获取作品详情。");
      } finally {
        active--;
      }
    },
  };
  return service;
}
