export const DESIGNPOD_HABIT_TYPES = ["image", "slides", "webpage", "text"] as const;
export type LoomHabitRuleType = (typeof DESIGNPOD_HABIT_TYPES)[number];

export function isLoomHabitRuleType(value: unknown): value is LoomHabitRuleType {
  return typeof value === "string" && (DESIGNPOD_HABIT_TYPES as readonly string[]).includes(value);
}

export const DESIGNPOD_HABIT_LIMITS = {
  maxVisualBoards: 6,
  maxAnchorsPerBoard: 5,
  maxSceneLength: 40,
  maxSummaryLength: 160,
  maxAvoidLength: 140,
  maxStyleRulesPerType: 6,
  maxStyleRuleLength: 240,
  maxStyleRuleBudgetChars: 1000,
  minNewCertifiedImagesToSuggest: 3,
  minNewMessagesToSuggest: 5,
  maxToolboxSkills: 8,
  maxToolboxTemplates: 8,
  maxPreviewThumbnails: 4,
} as const;

export type LoomHabitStatus = "confirmed" | "pending";
export type LoomHabitSource = "auto" | "manual";
export type LoomHabitToolKind = "skill" | "template";
export type LoomHabitDecisionAction = "approve" | "ignore" | "deprecate";

export interface LoomHabitToolItem {
  readonly id: string;
  readonly label: string;
  readonly kind: LoomHabitToolKind;
  readonly assetKind?: string | null;
  readonly score: number;
  readonly useCount: number;
  readonly savedCount: number;
  readonly lastUsedAt: number | null;
  readonly pinned: boolean;
  readonly muted: boolean;
}

export interface LoomHabitDefaults {
  readonly imageRatio: string | null;
  readonly exportFormat: string | null;
}

export interface LoomHabitToolbox {
  readonly skills: readonly LoomHabitToolItem[];
  readonly templates: readonly LoomHabitToolItem[];
  readonly mutedSkills: readonly LoomHabitToolItem[];
  readonly mutedTemplates: readonly LoomHabitToolItem[];
  readonly defaults: LoomHabitDefaults;
}

export interface LoomHabitAnchorAsset {
  readonly assetId: string;
  readonly versionId?: string | null;
  readonly name: string;
  readonly contentUrl: string;
  readonly tags?: readonly string[];
}

export interface LoomHabitVisualBoard {
  readonly id: string;
  readonly scene: string;
  readonly summary: string;
  readonly avoid: string;
  readonly anchorAssets: readonly LoomHabitAnchorAsset[];
  readonly status: LoomHabitStatus;
  readonly source: LoomHabitSource;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LoomHabitStyleRuleEvidence {
  readonly messageId?: string | null;
  readonly quote?: string | null;
  readonly at?: number | null;
}

export interface LoomHabitStyleRule {
  readonly id: string;
  readonly type: LoomHabitRuleType;
  readonly scene: string;
  readonly text: string;
  readonly status: LoomHabitStatus;
  readonly source: LoomHabitSource;
  readonly evidence?: LoomHabitStyleRuleEvidence | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LoomBotHabitsSummary {
  readonly pendingCount: number;
  readonly pendingBoardsCount: number;
  readonly pendingRulesCount: number;
  readonly confirmedBoardsCount: number;
  readonly confirmedRulesCount: number;
  readonly topSkillsCount: number;
  readonly topTemplatesCount: number;
  readonly certifiedImageCount: number;
  readonly newCertifiedImagesSinceSync: number;
  readonly newMessagesSinceSync: number;
  readonly refreshSuggested: boolean;
  readonly lastSynthesizedAt: number | null;
  readonly previewThumbnails: readonly string[];
}

export interface LoomBotHabitsOverview {
  readonly botId: string;
  readonly spaceId: string;
  readonly revision: number;
  readonly updatedAt: number;
  readonly toolbox: LoomHabitToolbox;
  readonly visualBoards: readonly LoomHabitVisualBoard[];
  readonly styleRules: readonly LoomHabitStyleRule[];
  readonly summary: LoomBotHabitsSummary;
}

export interface LoomHabitToolboxActionInput {
  readonly kind?: LoomHabitToolKind;
  readonly id?: string;
  readonly label?: string;
  readonly action?: "pin" | "unpin" | "mute" | "unmute";
  readonly defaults?: Partial<LoomHabitDefaults>;
}

export interface LoomHabitVisualBoardUpsertInput {
  readonly id?: string;
  readonly scene: string;
  readonly summary: string;
  readonly avoid?: string;
  readonly anchorAssetIds: readonly string[];
}

export interface LoomHabitStyleRuleUpsertInput {
  readonly id?: string;
  readonly type: LoomHabitRuleType;
  readonly scene?: string;
  readonly text: string;
  readonly evidence?: LoomHabitStyleRuleEvidence | null;
}

export interface LoomHabitDecisionInput {
  readonly action: LoomHabitDecisionAction;
  readonly scene?: string;
  readonly summary?: string;
  readonly avoid?: string;
  readonly text?: string;
  readonly anchorAssetIds?: readonly string[];
}

export interface LoomHabitSynthesizeInput {
  readonly includeVisual?: boolean;
  readonly includeRules?: boolean;
}

export interface LoomHabitSynthesizeResult {
  readonly overview: LoomBotHabitsOverview;
  readonly createdBoards: number;
  readonly createdRules: number;
  readonly skippedReason?: string | null;
}

export interface LoomHabitCertifiedImage {
  readonly assetId: string;
  readonly versionId?: string | null;
  readonly name: string;
  readonly contentUrl: string;
  readonly tags: readonly string[];
  readonly style?: string | null;
  readonly usage?: string | null;
  readonly favorite: boolean;
  readonly rating: number | null;
  readonly updatedAt: number;
}
