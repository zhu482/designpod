import type {
  DailyReport,
  DailyReportDeleteResult,
  DailyReportGetResult,
  DailyReportJobStatus,
  DailyReportKind,
  DailyReportKindSettings,
  DailyReportListEntry,
  DailyReportListResult,
  DailyReportMeta,
  DailyReportSelectionMeta,
  DailyReportSettings,
  DailyReportSourceInfo,
  DailyReportSourcesResponse,
  DailyReportSourceStatus,
  DailyReportTakeaway,
  DailyReportVersionEntry,
  InspirationDetail,
  InspirationImage,
  InspirationItem,
  LoomInspirationImageDataResult,
  PromptGalleryCollectSourceCount,
  PromptGalleryCollectStatus,
  PromptGalleryFacetValue,
  PromptGalleryFacetsResponse,
  PromptGalleryItem,
  PromptGalleryListItem,
  PromptGallerySafetyResponse,
  PromptGallerySearchResponse,
  PromptGallerySourceId,
  PromptGallerySourceInfo,
  PromptGallerySourcesResponse,
  ReportItem,
  ReportMetric,
  ReportNext,
  ReportSection,
  ReportSource,
} from "../inspiration.js";
import {
  DAILY_REPORT_KINDS,
  PROMPT_GALLERY_COLLECT_SOURCES,
  PROMPT_GALLERY_CURATED_SOURCES,
  PROMPT_GALLERY_LIVE_SOURCE,
} from "../inspiration.js";
import {
  type DynamicRecord,
  decodeRecord,
  isBoolean,
  isDynamicRecord,
  isNumber,
  isString,
  nullableNumber,
  nullableString,
  requiredBoolean,
  requiredNumber,
  requiredString,
} from "./wire-primitives.js";

function optStr(record: DynamicRecord, field: string): string | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (!isString(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

function optBool(record: DynamicRecord, field: string): boolean | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (!isBoolean(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

function optNum(record: DynamicRecord, field: string): number | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (!isNumber(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

function stringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`Invalid ${label}.`);
  return value.map((item) => {
    if (!isString(item)) throw new Error(`Invalid ${label} item.`);
    return item;
  });
}

function decodePromptGalleryListItem(value: unknown): PromptGalleryListItem {
  const r = decodeRecord(value, "prompt gallery list item");
  const purpose = optStr(r, "purpose");
  const style = optStr(r, "style");
  const origin = r.origin === "local" || r.origin === "jimeng" ? r.origin : undefined;
  const itemType = optNum(r, "itemType");
  return {
    id: requiredString(r, "id"),
    source: requiredString(r, "source"),
    url: requiredString(r, "url"),
    title: nullableString(r, "title"),
    prompt: nullableString(r, "prompt"),
    model: nullableString(r, "model"),
    tags: stringList(r.tags ?? [], "tags"),
    thumbnailUrl: nullableString(r, "thumbnailUrl"),
    author: nullableString(r, "author"),
    aspect: nullableString(r, "aspect"),
    ...(purpose !== undefined ? { purpose } : {}),
    ...(style !== undefined ? { style } : {}),
    ...(origin !== undefined ? { origin } : {}),
    ...(itemType !== undefined ? { itemType } : {}),
  };
}

export function decodePromptGallerySearchResponse(value: unknown): PromptGallerySearchResponse {
  const r = decodeRecord(value, "prompt gallery search response");
  if (!Array.isArray(r.items)) throw new Error("Invalid gallery search items.");
  return {
    items: r.items.map((item) => decodePromptGalleryListItem(item)),
    nextCursor: nullableString(r, "nextCursor"),
  };
}

export function decodeOptionalPromptGalleryItem(value: unknown): PromptGalleryItem | null {
  if (value === null || value === undefined) return null;
  const base = decodePromptGalleryListItem(value);
  const r = decodeRecord(value, "prompt gallery item");
  return {
    ...base,
    description: nullableString(r, "description"),
    params: isDynamicRecord(r.params) ? { ...r.params } : {},
    imageUrls: stringList(r.imageUrls ?? [], "imageUrls"),
    publishedAt: nullableString(r, "publishedAt"),
    fetchedAt: nullableString(r, "fetchedAt"),
  };
}

function decodeFacetList(value: unknown, label: string): PromptGalleryFacetValue[] {
  if (!Array.isArray(value)) throw new Error(`Invalid ${label}.`);
  return value.map((entry) => {
    const r = decodeRecord(entry, label);
    const id = optStr(r, "id");
    return {
      value: requiredString(r, "value"),
      count: requiredNumber(r, "count"),
      ...(id !== undefined ? { id } : {}),
    };
  });
}

export function decodePromptGalleryFacetsResponse(value: unknown): PromptGalleryFacetsResponse {
  const r = decodeRecord(value, "prompt gallery facets");
  const purposes = r.purposes !== undefined ? decodeFacetList(r.purposes, "purposes") : undefined;
  const styles = r.styles !== undefined ? decodeFacetList(r.styles, "styles") : undefined;
  const aspects = r.aspects !== undefined ? decodeFacetList(r.aspects, "aspects") : undefined;
  return {
    sources: decodeFacetList(r.sources ?? [], "sources"),
    models: decodeFacetList(r.models ?? [], "models"),
    tags: decodeFacetList(r.tags ?? [], "tags"),
    ...(purposes !== undefined ? { purposes } : {}),
    ...(styles !== undefined ? { styles } : {}),
    ...(aspects !== undefined ? { aspects } : {}),
  };
}

function isSourceId(value: unknown): value is PromptGallerySourceId {
  return (
    value === PROMPT_GALLERY_LIVE_SOURCE ||
    (typeof value === "string" &&
      ((PROMPT_GALLERY_COLLECT_SOURCES as readonly string[]).includes(value) ||
        (PROMPT_GALLERY_CURATED_SOURCES as readonly string[]).includes(value)))
  );
}

export function decodePromptGallerySourcesResponse(value: unknown): PromptGallerySourcesResponse {
  const r = decodeRecord(value, "prompt gallery sources");
  if (!Array.isArray(r.sources)) throw new Error("Invalid sources list.");
  const sources: PromptGallerySourceInfo[] = r.sources.map((entry) => {
    const s = decodeRecord(entry, "gallery source");
    if (!isSourceId(s.source)) throw new Error(`Invalid source: ${String(s.source)}`);
    const live = optBool(s, "live");
    return {
      source: s.source,
      label: requiredString(s, "label"),
      enabled: requiredBoolean(s, "enabled"),
      ...(live !== undefined ? { live } : {}),
      count: requiredNumber(s, "count"),
      lastCollectedAt: nullableString(s, "lastCollectedAt"),
    };
  });
  return { sources };
}

export function decodePromptGalleryCollectStatus(value: unknown): PromptGalleryCollectStatus {
  const r = decodeRecord(value, "prompt gallery collect status");
  const state = requiredString(r, "state");
  if (state !== "idle" && state !== "running" && state !== "done" && state !== "error") {
    throw new Error(`Invalid collect state: ${state}`);
  }
  const currentSource =
    r.currentSource === null
      ? null
      : typeof r.currentSource === "string" &&
          (PROMPT_GALLERY_COLLECT_SOURCES as readonly string[]).includes(r.currentSource)
        ? (r.currentSource as PromptGalleryCollectStatus["currentSource"])
        : null;
  if (!Array.isArray(r.sources)) throw new Error("Invalid collect sources.");
  const sources: PromptGalleryCollectSourceCount[] = r.sources.map((entry) => {
    const c = decodeRecord(entry, "collect source count");
    if (typeof c.source !== "string" || !(PROMPT_GALLERY_COLLECT_SOURCES as readonly string[]).includes(c.source)) {
      throw new Error(`Invalid collect source: ${String(c.source)}`);
    }
    const total = optNum(c, "total");
    const remaining = optNum(c, "remaining");
    const seconds = optNum(c, "seconds");
    return {
      source: c.source as PromptGalleryCollectSourceCount["source"],
      stored: requiredNumber(c, "stored"),
      errors: requiredNumber(c, "errors"),
      skipped: requiredNumber(c, "skipped"),
      ...(total !== undefined ? { total } : {}),
      ...(remaining !== undefined ? { remaining } : {}),
      ...(seconds !== undefined ? { seconds } : {}),
    };
  });
  const message = r.message === undefined ? undefined : r.message === null ? null : requiredString(r, "message");
  return {
    state,
    currentSource,
    sources,
    startedAt: nullableString(r, "startedAt"),
    finishedAt: nullableString(r, "finishedAt"),
    error: nullableString(r, "error"),
    ...(message !== undefined ? { message } : {}),
  };
}

export function decodePromptGallerySafetyResponse(value: unknown): PromptGallerySafetyResponse {
  const r = decodeRecord(value, "prompt gallery safety");
  return {
    showSensitive: requiredBoolean(r, "showSensitive"),
    hidden: stringList(r.hidden ?? [], "hidden"),
  };
}

function decodeInspirationImage(value: unknown): InspirationImage {
  const r = decodeRecord(value, "inspiration image");
  return {
    url: requiredString(r, "url"),
    width: nullableNumber(r, "width"),
    height: nullableNumber(r, "height"),
    expiresAt: nullableString(r, "expiresAt"),
  };
}

function decodeInspirationItem(value: unknown): InspirationItem {
  const r = decodeRecord(value, "inspiration item");
  const itemType = r.itemType === 109 ? 109 : 9;
  const authorRec = decodeRecord(r.author, "inspiration author");
  return {
    source: "jimeng",
    id: requiredString(r, "id"),
    itemType,
    sourceUrl: requiredString(r, "sourceUrl"),
    title: requiredString(r, "title"),
    author: {
      id: nullableString(authorRec, "id"),
      name: requiredString(authorRec, "name"),
    },
    thumbnailUrl: nullableString(r, "thumbnailUrl"),
    images: Array.isArray(r.images) ? r.images.map(decodeInspirationImage) : [],
    prompt: nullableString(r, "prompt"),
    model: nullableString(r, "model"),
    publishedAt: nullableString(r, "publishedAt"),
  };
}

export function decodeInspirationDetail(value: unknown): InspirationDetail {
  const r = decodeRecord(value, "inspiration detail");
  return {
    item: decodeInspirationItem(r.item),
    fetchedAt: requiredString(r, "fetchedAt"),
  };
}

export function decodeLoomInspirationImageDataResult(value: unknown): LoomInspirationImageDataResult {
  const r = decodeRecord(value, "inspiration image data");
  return {
    base64: requiredString(r, "base64"),
    contentType: requiredString(r, "contentType"),
  };
}

function decodeDailyReportKindValue(value: unknown): DailyReportKind | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" && (DAILY_REPORT_KINDS as readonly string[]).includes(value)) {
    return value as DailyReportKind;
  }
  throw new Error(`Invalid daily report kind: ${String(value)}`);
}

function decodeReportItem(value: unknown): ReportItem {
  const r = decodeRecord(value, "report item");
  const kicker = optStr(r, "kicker");
  const titleZh = optStr(r, "titleZh");
  const titleEn = optStr(r, "titleEn");
  const summary = optStr(r, "summary");
  const summaryZh = optStr(r, "summaryZh");
  const summaryEn = optStr(r, "summaryEn");
  const translated = optBool(r, "translated");
  const why = optStr(r, "why");
  const whyEn = optStr(r, "whyEn");
  const thumbnail = optStr(r, "thumbnail");
  const time = optStr(r, "time");
  const take = optStr(r, "take");
  const takeEn = optStr(r, "takeEn");
  const href = optStr(r, "href");
  return {
    id: requiredString(r, "id"),
    headline: requiredString(r, "headline"),
    source: requiredString(r, "source"),
    ...(kicker !== undefined ? { kicker } : {}),
    ...(titleZh !== undefined ? { titleZh } : {}),
    ...(titleEn !== undefined ? { titleEn } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(summaryZh !== undefined ? { summaryZh } : {}),
    ...(summaryEn !== undefined ? { summaryEn } : {}),
    ...(translated !== undefined ? { translated } : {}),
    ...(why !== undefined ? { why } : {}),
    ...(whyEn !== undefined ? { whyEn } : {}),
    ...(thumbnail !== undefined ? { thumbnail } : {}),
    ...(time !== undefined ? { time } : {}),
    ...(take !== undefined ? { take } : {}),
    ...(takeEn !== undefined ? { takeEn } : {}),
    ...(href !== undefined ? { href } : {}),
  };
}

function decodeReportMetric(value: unknown): ReportMetric {
  const r = decodeRecord(value, "report metric");
  const unit = optStr(r, "unit");
  const delta = optStr(r, "delta");
  const trend = r.trend === "up" || r.trend === "down" || r.trend === "flat" ? r.trend : undefined;
  return {
    label: requiredString(r, "label"),
    value: requiredString(r, "value"),
    ...(unit !== undefined ? { unit } : {}),
    ...(delta !== undefined ? { delta } : {}),
    ...(trend !== undefined ? { trend } : {}),
  };
}

function decodeReportSection(value: unknown): ReportSection {
  const r = decodeRecord(value, "report section");
  const layout = r.layout === "feature" || r.layout === "list" || r.layout === "ledger" ? r.layout : "list";
  const note = optStr(r, "note");
  return {
    id: requiredString(r, "id"),
    title: requiredString(r, "title"),
    label: requiredString(r, "label"),
    layout,
    items: Array.isArray(r.items) ? r.items.map(decodeReportItem) : [],
    ...(note !== undefined ? { note } : {}),
  };
}

function decodeReportNext(value: unknown): ReportNext {
  const r = decodeRecord(value, "report next");
  const when = optStr(r, "when");
  const done = optBool(r, "done");
  return {
    id: requiredString(r, "id"),
    text: requiredString(r, "text"),
    owner: r.owner === "you" ? "you" : "loom",
    ...(when !== undefined ? { when } : {}),
    ...(done !== undefined ? { done } : {}),
  };
}

function decodeReportSourceMap(value: unknown): Record<string, ReportSource> | undefined {
  if (!isDynamicRecord(value)) return undefined;
  const out: Record<string, ReportSource> = {};
  for (const [k, v] of Object.entries(value)) {
    const r = decodeRecord(v, "report source");
    const domain = optStr(r, "domain");
    const favicon = optStr(r, "favicon");
    out[k] = {
      name: requiredString(r, "name"),
      mark: requiredString(r, "mark"),
      bg: requiredString(r, "bg"),
      fg: requiredString(r, "fg"),
      ...(domain !== undefined ? { domain } : {}),
      ...(favicon !== undefined ? { favicon } : {}),
    };
  }
  return out;
}

function decodeDailyReportMeta(value: unknown): DailyReportMeta | undefined {
  if (value === undefined || value === null) return undefined;
  const r = decodeRecord(value, "daily report meta");
  const model = r.model === undefined ? undefined : nullableString(r, "model");
  const degradedReason = optStr(r, "degradedReason");
  const repeatDropped = optNum(r, "repeatDropped");
  const sourceStatus: DailyReportSourceStatus[] = Array.isArray(r.sourceStatus)
    ? r.sourceStatus.map((entry) => {
        const s = decodeRecord(entry, "source status");
        const category = decodeDailyReportKindValue(s.category);
        const error = optStr(s, "error");
        const fromFixture = optBool(s, "fromFixture");
        const skipped = optBool(s, "skipped");
        const userDisabled = optBool(s, "userDisabled");
        return {
          id: requiredString(s, "id"),
          name: requiredString(s, "name"),
          ok: requiredBoolean(s, "ok"),
          itemCount: requiredNumber(s, "itemCount"),
          ...(category !== undefined ? { category } : {}),
          ...(error !== undefined ? { error } : {}),
          ...(fromFixture !== undefined ? { fromFixture } : {}),
          ...(skipped !== undefined ? { skipped } : {}),
          ...(userDisabled !== undefined ? { userDisabled } : {}),
        };
      })
    : [];
  let selection: DailyReportSelectionMeta | undefined;
  if (isDynamicRecord(r.selection)) {
    const sel = r.selection;
    const classCounts: Record<string, number> = {};
    if (isDynamicRecord(sel.classCounts)) {
      for (const [ck, cv] of Object.entries(sel.classCounts)) {
        if (isNumber(cv)) classCounts[ck] = cv;
      }
    }
    selection = {
      classCounts,
      primaryCount: requiredNumber(sel, "primaryCount"),
      primaryTarget: requiredNumber(sel, "primaryTarget"),
      primaryShortfall: requiredNumber(sel, "primaryShortfall"),
      zhMediaCount: requiredNumber(sel, "zhMediaCount"),
      aiCount: requiredNumber(sel, "aiCount"),
    };
  }
  return {
    generatedAt: requiredString(r, "generatedAt"),
    sourcesScanned: requiredNumber(r, "sourcesScanned"),
    sourceStatus,
    degraded: requiredBoolean(r, "degraded"),
    ...(model !== undefined ? { model } : {}),
    ...(degradedReason !== undefined ? { degradedReason } : {}),
    ...(repeatDropped !== undefined ? { repeatDropped } : {}),
    ...(selection !== undefined ? { selection } : {}),
  };
}

function decodeDailyReport(value: unknown): DailyReport {
  const r = decodeRecord(value, "daily report");
  const version = optStr(r, "version");
  const kind = decodeDailyReportKindValue(r.kind);
  const isExample = optBool(r, "isExample");
  const headlineEn = optStr(r, "headlineEn");
  const ledeEn = optStr(r, "ledeEn");
  const takeaways: DailyReportTakeaway[] | undefined = Array.isArray(r.takeaways)
    ? r.takeaways.map((t) => {
        const tr = decodeRecord(t, "takeaway");
        const leadEn = optStr(tr, "leadEn");
        const textEn = optStr(tr, "textEn");
        return {
          lead: requiredString(tr, "lead"),
          text: requiredString(tr, "text"),
          ...(leadEn !== undefined ? { leadEn } : {}),
          ...(textEn !== undefined ? { textEn } : {}),
        };
      })
    : undefined;
  let cover: DailyReport["cover"] | undefined;
  if (isDynamicRecord(r.cover)) {
    cover = { src: requiredString(r.cover, "src"), caption: requiredString(r.cover, "caption") };
  }
  const worthALook = Array.isArray(r.worthALook) ? r.worthALook.map(decodeReportItem) : undefined;
  const sources = decodeReportSourceMap(r.sources);
  const meta = decodeDailyReportMeta(r.meta);
  return {
    id: requiredString(r, "id"),
    issue: requiredNumber(r, "issue"),
    date: requiredString(r, "date"),
    dateLabel: requiredString(r, "dateLabel"),
    weekday: requiredString(r, "weekday"),
    generatedAt: requiredString(r, "generatedAt"),
    readMinutes: requiredNumber(r, "readMinutes"),
    headline: requiredString(r, "headline"),
    lede: requiredString(r, "lede"),
    metrics: Array.isArray(r.metrics) ? r.metrics.map(decodeReportMetric) : [],
    highlights: Array.isArray(r.highlights) ? r.highlights.map(decodeReportItem) : [],
    sections: Array.isArray(r.sections) ? r.sections.map(decodeReportSection) : [],
    next: Array.isArray(r.next) ? r.next.map(decodeReportNext) : [],
    sourcesScanned: requiredNumber(r, "sourcesScanned"),
    nextIssue: requiredString(r, "nextIssue"),
    ...(version !== undefined ? { version } : {}),
    ...(kind !== undefined ? { kind } : {}),
    ...(isExample !== undefined ? { isExample } : {}),
    ...(headlineEn !== undefined ? { headlineEn } : {}),
    ...(ledeEn !== undefined ? { ledeEn } : {}),
    ...(takeaways !== undefined ? { takeaways } : {}),
    ...(cover !== undefined ? { cover } : {}),
    ...(worthALook !== undefined ? { worthALook } : {}),
    ...(sources !== undefined ? { sources } : {}),
    ...(meta !== undefined ? { meta } : {}),
  };
}

export function decodeDailyReportGetResult(value: unknown): DailyReportGetResult {
  const r = decodeRecord(value, "daily report get result");
  const latest = optStr(r, "latest");
  return {
    report: r.report === null || r.report === undefined ? null : decodeDailyReport(r.report),
    ...(latest !== undefined ? { latest } : {}),
  };
}

export function decodeDailyReportListResult(value: unknown): DailyReportListResult {
  const r = decodeRecord(value, "daily report list result");
  if (!Array.isArray(r.items)) throw new Error("Invalid daily report list items.");
  const items: DailyReportListEntry[] = r.items.map((entry) => {
    const e = decodeRecord(entry, "daily report list entry");
    const kind = decodeDailyReportKindValue(e.kind);
    const headlineEn = optStr(e, "headlineEn");
    const versions: DailyReportVersionEntry[] = Array.isArray(e.versions)
      ? e.versions.map((v) => {
          const vr = decodeRecord(v, "daily report version");
          const vEn = optStr(vr, "headlineEn");
          return {
            id: requiredString(vr, "id"),
            generatedAt: requiredString(vr, "generatedAt"),
            headline: requiredString(vr, "headline"),
            ...(vEn !== undefined ? { headlineEn: vEn } : {}),
          };
        })
      : [];
    const sourcesDisabled = Array.isArray(e.sourcesDisabled) ? stringList(e.sourcesDisabled, "sourcesDisabled") : undefined;
    return {
      date: requiredString(e, "date"),
      issue: requiredNumber(e, "issue"),
      headline: requiredString(e, "headline"),
      itemCount: requiredNumber(e, "itemCount"),
      degraded: requiredBoolean(e, "degraded"),
      versions,
      ...(kind !== undefined ? { kind } : {}),
      ...(headlineEn !== undefined ? { headlineEn } : {}),
      ...(sourcesDisabled !== undefined ? { sourcesDisabled } : {}),
    };
  });
  return { items };
}

export function decodeOptionalDailyReportDeleteResult(value: unknown): DailyReportDeleteResult | null {
  if (value === null || value === undefined) return null;
  const r = decodeRecord(value, "daily report delete result");
  const deleted = decodeRecord(r.deleted, "deleted");
  return {
    deleted: {
      reports: stringList(deleted.reports ?? [], "reports"),
      thumbs: stringList(deleted.thumbs ?? [], "thumbs"),
    },
  };
}

export function decodeDailyReportSourcesResponse(value: unknown): DailyReportSourcesResponse {
  const r = decodeRecord(value, "daily report sources response");
  const kind = decodeDailyReportKindValue(r.kind) ?? "design";
  if (!Array.isArray(r.sources)) throw new Error("Invalid daily report sources.");
  const sources: DailyReportSourceInfo[] = r.sources.map((entry) => {
    const s = decodeRecord(entry, "daily report source");
    const domain = optStr(s, "domain");
    const sourceClass = optStr(s, "sourceClass");
    const dailyCap = optNum(s, "dailyCap");
    const url = optStr(s, "url");
    const skipReason = optStr(s, "skipReason");
    return {
      id: requiredString(s, "id"),
      name: requiredString(s, "name"),
      mark: requiredString(s, "mark"),
      bg: requiredString(s, "bg"),
      fg: requiredString(s, "fg"),
      category: decodeDailyReportKindValue(s.category) ?? kind,
      weight: requiredNumber(s, "weight"),
      kind: requiredString(s, "kind"),
      enabled: requiredBoolean(s, "enabled"),
      defaultEnabled: requiredBoolean(s, "defaultEnabled"),
      userDisabled: requiredBoolean(s, "userDisabled"),
      fetchable: requiredBoolean(s, "fetchable"),
      ...(domain !== undefined ? { domain } : {}),
      ...(sourceClass !== undefined ? { sourceClass } : {}),
      ...(dailyCap !== undefined ? { dailyCap } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(skipReason !== undefined ? { skipReason } : {}),
    };
  });
  const optedIn = Array.isArray(r.optedIn) ? stringList(r.optedIn, "optedIn") : undefined;
  return {
    kind,
    sources,
    disabled: stringList(r.disabled ?? [], "disabled"),
    ...(optedIn !== undefined ? { optedIn } : {}),
  };
}

export function decodeDailyReportSettings(value: unknown): DailyReportSettings {
  const r = decodeRecord(value, "daily report settings");
  const byKind: Partial<Record<DailyReportKind, { enabled: boolean }>> = {};
  if (isDynamicRecord(r.byKind)) {
    for (const k of DAILY_REPORT_KINDS) {
      const entry = r.byKind[k];
      if (isDynamicRecord(entry)) {
        byKind[k] = { enabled: requiredBoolean(entry, "enabled") };
      }
    }
  }
  return {
    enabled: requiredBoolean(r, "enabled"),
    byKind,
  };
}

export function decodeDailyReportSettingsOrKind(value: unknown): DailyReportSettings | DailyReportKindSettings {
  const r = decodeRecord(value, "daily report settings update");
  if ("kind" in r && r.kind !== undefined) {
    const kind = decodeDailyReportKindValue(r.kind);
    if (!kind) throw new Error("Invalid daily report kind setting.");
    return { kind, enabled: requiredBoolean(r, "enabled") };
  }
  return decodeDailyReportSettings(r);
}

export function decodeDailyReportJobStatus(value: unknown): DailyReportJobStatus {
  const r = decodeRecord(value, "daily report job status");
  const status = requiredString(r, "status");
  if (status !== "running" && status !== "succeeded" && status !== "failed") {
    throw new Error(`Invalid job status: ${status}`);
  }
  const kind = decodeDailyReportKindValue(r.kind);
  const version = optStr(r, "version");
  const report = r.report !== undefined && r.report !== null ? decodeDailyReport(r.report) : undefined;
  const error = optStr(r, "error");
  return {
    jobId: requiredString(r, "jobId"),
    date: requiredString(r, "date"),
    status,
    ...(kind !== undefined ? { kind } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(report !== undefined ? { report } : {}),
    ...(error !== undefined ? { error } : {}),
  };
}

export function decodeOptionalDailyReportJobStatus(value: unknown): DailyReportJobStatus | null {
  if (value === null || value === undefined) return null;
  return decodeDailyReportJobStatus(value);
}
