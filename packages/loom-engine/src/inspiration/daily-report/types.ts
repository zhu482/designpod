export type DailyReportCategory = "ai" | "design";
export type DailyReportDesignTag = "design-ai" | "design-tools" | "design-editorial" | "design-cn";

export type DailyReportSourceKind =
  | "rss"
  | "atom"
  | "ai-news-radar"
  | "agents-radar"
  | "uisdc-hangye"
  | "zcool-article";

export type DailyReportSourceClass = "lab" | "research" | "researcher" | "media-en" | "community" | "media-zh";

export const SOURCE_CLASS_PRIORITY: Record<DailyReportSourceClass, number> = {
  lab: 0,
  research: 1,
  researcher: 2,
  "media-en": 3,
  community: 4,
  "media-zh": 5,
};

export const PRIMARY_SOURCE_CLASSES: readonly DailyReportSourceClass[] = ["lab", "research", "researcher"];

export interface DailyReportSourceDef {
  id: string;
  name: string;
  domain?: string;
  mark: string;
  bg: string;
  fg: string;
  category: DailyReportCategory;
  tag?: DailyReportDesignTag;
  weight: number;
  kind: DailyReportSourceKind;
  sourceClass?: DailyReportSourceClass;
  dailyCap?: number;
  url: string;
  enabled: boolean;
  defaultEnabled?: boolean;
  timeoutMs?: number;
  skipReason?: string;
}

export interface RawItem {
  id: string;
  title: string;
  url: string;
  canonUrl: string;
  source: string;
  originalSource?: string;
  lang: "zh" | "en" | "other";
  category: DailyReportCategory;
  tag?: DailyReportDesignTag;
  publishedAt: number | null;
  summary: string;
  image?: string;
  points?: number;
  comments?: number;
}

export interface SourceFetchResult {
  def: DailyReportSourceDef;
  ok: boolean;
  items: RawItem[];
  error?: string;
  fromCache?: boolean;
  fromFixture?: boolean;
  skipped?: boolean;
}

export interface ScoredItem extends RawItem {
  score: number;
  alsoFrom: string[];
}
