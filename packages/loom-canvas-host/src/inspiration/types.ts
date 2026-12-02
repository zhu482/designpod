import type {
  DailyReportDeleteInput,
  DailyReportDeleteResult,
  DailyReportGenerateInput,
  DailyReportGetInput,
  DailyReportGetResult,
  DailyReportJobStatus,
  DailyReportKind,
  DailyReportKindSettings,
  DailyReportListInput,
  DailyReportListResult,
  DailyReportSettings,
  DailyReportSourcesResponse,
  DailyReportUpdateSettingsInput,
  DailyReportUpdateSourcesInput,
  InspirationDetail,
  LoomInspirationFetchImageInput,
  LoomInspirationImageDataResult,
  PromptGalleryCollectStatus,
  PromptGalleryFacetsInput,
  PromptGalleryFacetsResponse,
  PromptGalleryItem,
  PromptGallerySafetyResponse,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  PromptGallerySourcesResponse,
  UpdatePromptGallerySafetyInput,
  UpdatePromptGallerySourcesInput,
} from "@loom/contracts";

export interface LoomInspirationCreateSimilarInput {
  title: string;
  prompt: string;
  sourceName: string;
  style?: string | undefined;
  aspect?: string | undefined;
  imageUrl?: string | undefined;
  itemId?: string | undefined;
  itemType?: number | undefined;
  index?: number | undefined;
  mode?: "similar" | "discuss" | undefined;
  preferCachedThumb?: boolean | undefined;
}

export interface LoomInspirationSaveAssetInput {
  name: string;
  description?: string | undefined;
  prompt?: string | undefined;
  tags?: string[] | undefined;
  sourceUrl?: string | undefined;
  imageUrl?: string | undefined;
  itemId?: string | undefined;
  itemType?: number | undefined;
  index?: number | undefined;
}

export interface LoomInspirationBridge {
  searchGallery: (input: PromptGallerySearchInput) => Promise<PromptGallerySearchResponse>;
  getGalleryItem: (id: string) => Promise<PromptGalleryItem | null>;
  getGalleryFacets: (input: PromptGalleryFacetsInput) => Promise<PromptGalleryFacetsResponse>;
  getGallerySources: () => Promise<PromptGallerySourcesResponse>;
  setGallerySources: (input: UpdatePromptGallerySourcesInput) => Promise<PromptGallerySourcesResponse>;
  startGalleryCollect: () => Promise<PromptGalleryCollectStatus>;
  pauseGalleryCollect: () => Promise<PromptGalleryCollectStatus>;
  getGalleryCollectStatus: () => Promise<PromptGalleryCollectStatus>;
  getGallerySafety: () => Promise<PromptGallerySafetyResponse>;
  updateGallerySafety: (input: UpdatePromptGallerySafetyInput) => Promise<PromptGallerySafetyResponse>;
  getJimengDetail: (id: string, itemType?: number) => Promise<InspirationDetail>;
  fetchInspirationImage: (input: LoomInspirationFetchImageInput) => Promise<LoomInspirationImageDataResult>;
  getDailyReport: (input: DailyReportGetInput) => Promise<DailyReportGetResult>;
  listDailyReports: (input: DailyReportListInput) => Promise<DailyReportListResult>;
  deleteDailyReport: (input: DailyReportDeleteInput) => Promise<DailyReportDeleteResult | null>;
  getDailyReportSources: (kind: DailyReportKind) => Promise<DailyReportSourcesResponse>;
  setDailyReportSources: (input: DailyReportUpdateSourcesInput) => Promise<DailyReportSourcesResponse>;
  getDailyReportSettings: () => Promise<DailyReportSettings>;
  updateDailyReportSettings: (
    input: DailyReportUpdateSettingsInput,
  ) => Promise<DailyReportSettings | DailyReportKindSettings>;
  generateDailyReport: (input: DailyReportGenerateInput) => Promise<DailyReportJobStatus>;
  getDailyReportJobStatus: (jobId: string) => Promise<DailyReportJobStatus | null>;
  openExternalUrl: (url: string) => Promise<void> | void;
  saveToPersonalAssets: (input: LoomInspirationSaveAssetInput) => Promise<{ ok: boolean; message?: string }>;
  createSimilarInChat: (input: LoomInspirationCreateSimilarInput) => Promise<{ ok: boolean; message?: string }>;
  onReportViewed?:
    | ((info: { date: string; version?: string | undefined; kind?: DailyReportKind | undefined }) => void)
    | undefined;
}

export type InspirationHubSection = "report" | "gallery";

export interface LoomInspirationHubProps {
  bridge: LoomInspirationBridge;
  theme?: "light" | "dark" | undefined;
  initialSection?: InspirationHubSection | undefined;
  onSectionChange?: ((section: InspirationHubSection) => void) | undefined;
  onClose?: (() => void) | undefined;
}

export interface LoomInspirationHubHandle {
  update: (nextProps: LoomInspirationHubProps) => void;
  unmount: () => void;
}
