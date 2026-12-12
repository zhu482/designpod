import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type {
  CuratedAppCatalogEntry,
  CuratedAppCategory,
  CuratedAppConnectMode,
} from "@designpod/core";
import { CURATED_APP_CATALOG, CURATED_APP_CATEGORIES } from "@designpod/core";
import { DESIGNPOD_OFFICIAL_VISUAL_SKILLS } from "./loom-official-visual-skills";

export type LoomCuratedAppCategory = CuratedAppCategory;

export interface LoomCuratedApp {
  readonly id: string;
  readonly name: string;
  readonly rawName: string;
  readonly nameZh: string | null;
  readonly aliases: readonly string[];
  readonly domains: readonly string[];
  readonly description: string;
  readonly category: LoomCuratedAppCategory;
  readonly categoryLabel: string;
  readonly connectMode: CuratedAppConnectMode;
  readonly endpoint: string;
  readonly cliAppId: string | null;
  readonly tokenHelpUrl: string | null;
  readonly homepage: string;
  readonly logo: string | null;
  readonly auth: "oauth" | "none" | "token" | "cli";
}

export type LoomCuratedAssistantRole = "planning" | "brand" | "ux" | "motion" | "research";

export interface LoomCuratedAssistant {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
  readonly summary: string;
  readonly instructions: string;
  readonly role: LoomCuratedAssistantRole;
  readonly tags: readonly string[];
  readonly skillsCount: number;
  readonly verified: boolean;
  readonly public: boolean;
  readonly tint: "lavender" | "apricot" | "neutral";
  readonly iconKey: "chief" | "research" | "builder" | "brand" | "launch" | "product";
}

export type LoomCuratedSkillCategory = "slides" | "image" | "web" | "video" | "brand" | "research";

export interface LoomCuratedSkillPreset {
  readonly label: string;
  readonly labelEn?: string;
  readonly prompt: string;
}

export interface LoomCuratedSkill {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly titleEn?: string;
  readonly description: string;
  readonly descriptionEn?: string;
  readonly category: LoomCuratedSkillCategory;
  readonly categoryLabel: string;
  readonly categoryLabelEn?: string;
  readonly spec: string;
  readonly specEn?: string;
  readonly compatLabel: string;
  readonly compatLabelEn?: string;
  readonly previewImage?: string;
  readonly previewGallery?: readonly string[];
  readonly previewKind?: "image" | "motion-curve" | "placeholder";
  readonly sourceRepo?: string;
  readonly license?: string;
  readonly contentUrl?: string;
  readonly keywords: readonly string[];
  readonly keywordsEn?: readonly string[];
  readonly samplePrompts: readonly LoomCuratedSkillPreset[];
  readonly verified: boolean;
  readonly public: boolean;
  readonly content: string;
}

const APP_CATEGORY_LABELS: Record<LoomCuratedAppCategory, MessageDescriptor> = {
  design: msg`Design Tools`,
  office: msg`Office & Chat`,
  docs: msg`Docs & Knowledge`,
  efficiency: msg`Collaboration & Dev`,
};

const SKILL_CATEGORY_LABELS: Record<
  Exclude<LoomCuratedSkillCategory, "research">,
  MessageDescriptor
> = {
  image: msg`Image Generation`,
  web: msg`Web & Prototypes`,
  video: msg`Storyboards & Motion`,
  brand: msg`Brand & Guidelines`,
  slides: msg`Presentations`,
};

export const DESIGNPOD_CURATED_SKILL_CATEGORIES: ReadonlyArray<{
  readonly id: LoomCuratedSkillCategory;
  readonly label: string;
}> = (["image", "web", "video", "brand", "slides"] as const).map((id) => ({
  id,
  get label() {
    return i18n._(SKILL_CATEGORY_LABELS[id]);
  },
}));

export const DESIGNPOD_CURATED_APP_CATEGORIES: ReadonlyArray<{
  id: LoomCuratedAppCategory;
  label: string;
}> = CURATED_APP_CATEGORIES.map((id) => ({
  id,
  get label() {
    return i18n._(APP_CATEGORY_LABELS[id]);
  },
}));

const CURATED_APP_DESCRIPTIONS: Readonly<Record<string, MessageDescriptor>> = {
  figma: msg`Connect Figma with a Personal Access Token (Framelink MCP) to read frames, styles, and design tokens on any plan.`,
  "figma-desktop": msg`Connect directly to the local Figma Desktop Dev Mode MCP server (127.0.0.1:3845) for live selection sync.`,
  "google-stitch": msg`Connect Google Stitch via its official remote MCP server to read screens, variants, and UI specs.`,
  "google-slides": msg`Sign in once via Google Workspace CLI (gws) to read and structure Google Slides decks for design delivery.`,
  mastergo: msg`Read MasterGo design layers, component specs, and DSL tokens directly into your DesignPod canvas.`,
  pixso: msg`Inspect active Pixso design boards, layer trees, and slice assets for rapid UI generation.`,
  lanhu: msg`Extract Lanhu design annotations, slice assets, and Axure product specs directly in chat.`,
  mobbin: msg`Search 600,000+ real shipped mobile and web UI screens to ground prototypes in proven patterns.`,
  miro: msg`Read team brainstorm boards, sticky notes, and user flows to turn diagrams into designs.`,
  canva: msg`Browse Canva brand poster templates and multi-size social assets, then export finished designs.`,
  webflow: msg`Manage Webflow site pages, CMS collections, and live web publishing workflows.`,
  framer: msg`Connect Framer projects for page structure, interactive motion, and collaborative publishing.`,
  lottiefiles: msg`Search and import lightweight Lottie vector animations for web prototypes and UI motion.`,
  "21st-dev": msg`Generate and adapt polished React + Tailwind UI components from 21st.dev curated inspiration.`,
  storybook: msg`Read live Storybook component manifests, props, and variants to keep AI output on-system.`,
  blender: msg`Control local Blender scenes, 3D geometry, materials, and lighting via MCP for 3D visual workflows.`,
  unsplash: msg`Search royalty-free high-resolution photography for moodboards, hero banners, and brand decks.`,
  feishu: msg`Sign in with Feishu QR to read cloud docs, group requests, and deliver designs back to chats.`,
  dingtalk: msg`Sign in with DingTalk to read docs, follow group requirements, and share deliverables back.`,
  wecom: msg`Connect WeCom webhook or enterprise key to deliver design reviews and assets to team chats.`,
  gmail: msg`Sign in once via Google Workspace CLI (gws) to search threads, read client briefs, and draft replies.`,
  "google-calendar": msg`Sign in once via Google Workspace CLI (gws) to check design review schedules and milestone dates.`,
  slack: msg`Search Slack channel threads, gather feedback, and post finished design updates in workspace channels.`,
  intercom: msg`Inspect customer support conversations and real UX pain points directly from Intercom.`,
  discord: msg`Connect Discord Bot token to read community feedback threads and share design updates.`,
  "google-drive": msg`Sign in once via Google Workspace CLI (gws) to search folders, inspect shared specs, and pull assets.`,
  "google-docs": msg`Sign in once via Google Workspace CLI (gws) to read PRDs and research briefs from Google Docs.`,
  "google-sheets": msg`Sign in once via Google Workspace CLI (gws) to inspect structured tables, copy matrices, and trackers.`,
  notion: msg`Search and edit PRDs, design review notes, knowledge bases, and multi-view databases.`,
  "tencent-docs": msg`Read and update Tencent SmartCanvas docs and SmartSheet tables directly from your assistant.`,
  yuque: msg`Search Yuque knowledge bases, read product docs, and write structured design notes.`,
  airtable: msg`Read campaign schedules, content pipelines, and structured asset tables for batch creative work.`,
  atlassian: msg`Connect Jira tickets and Confluence spaces to keep product and design context in sync.`,
  context7: msg`Look up up-to-date official docs and examples for Tailwind, Motion, and frontend UI libraries.`,
  deepwiki: msg`Instantly query system architecture and module documentation for any open-source GitHub repo.`,
  firecrawl: msg`Extract clean Markdown and structure from any public webpage for competitor teardowns and cloning.`,
  playwright: msg`Drive a real browser locally to inspect live prototypes, capture responsive screenshots, and verify UI.`,
  youtube: msg`Extract video transcripts and key product walkthrough notes directly from YouTube links.`,
  tavily: msg`Run real-time AI web search and deep page extraction for market research and design grounding.`,
  asana: msg`Sync Asana project tasks, design review checklists, and launch timelines with your assistant.`,
  hubspot: msg`Read HubSpot CRM campaign metrics, landing page funnels, and customer segments for growth design.`,
  posthog: msg`Inspect product funnels, retention metrics, and user behavior data before iterating on UX.`,
  linear: msg`Sync design QA issues, release cycles, and priorities with automatic status tracking.`,
  github: msg`Inspect repositories, open design-token update PRs, and review UI diff branches.`,
  vercel: msg`Check frontend deployment status, live preview URLs, and build logs to share prototypes fast.`,
  "exa-search": msg`High-signal semantic web search and page extraction for competitor and trend research.`,
  supabase: msg`Query database schemas, edge functions, and runtime logs to wire up prototype data.`,
  cloudflare: msg`Browse Cloudflare Workers, R2 object storage configuration, and edge deployment docs.`,
};

function authKindFor(entry: CuratedAppCatalogEntry): LoomCuratedApp["auth"] {
  if (entry.connectMode === "remote_mcp_oauth") return "oauth";
  if (entry.connectMode === "remote_mcp_none") return "none";
  if (entry.connectMode === "remote_mcp_token") return "token";
  if (
    entry.cliAppId === "feishu" ||
    entry.cliAppId === "dingtalk" ||
    entry.cliAppId === "google-workspace"
  ) {
    return "cli";
  }
  if (
    entry.cliAppId === "playwright" ||
    entry.cliAppId === "storybook" ||
    entry.cliAppId === "blender" ||
    entry.cliAppId === "youtube"
  ) {
    return "none";
  }
  return "token";
}

function isZhLocaleActive(): boolean {
  return (i18n.locale ?? "").toLowerCase().startsWith("zh");
}

function toCuratedApp(
  entry: CuratedAppCatalogEntry,
  options: { useEntryText?: boolean } = {},
): LoomCuratedApp {
  const descriptor = CURATED_APP_DESCRIPTIONS[entry.id];
  return {
    id: entry.id,
    get name() {
      return isZhLocaleActive() ? (entry.nameZh ?? entry.name) : entry.name;
    },
    rawName: entry.name,
    nameZh: entry.nameZh ?? null,
    aliases: entry.aliases,
    domains: entry.domains,
    get description() {
      if (isZhLocaleActive() && entry.descriptionZh) {
        return entry.descriptionZh;
      }
      if (options.useEntryText) return entry.description;
      return descriptor ? i18n._(descriptor) : entry.description;
    },
    category: entry.category,
    get categoryLabel() {
      return i18n._(APP_CATEGORY_LABELS[entry.category]);
    },
    connectMode: entry.connectMode,
    endpoint: entry.endpoint ?? "",
    cliAppId: entry.cliAppId ?? null,
    tokenHelpUrl: entry.tokenHelpUrl ?? null,
    homepage: entry.homepage,
    logo: entry.logo,
    auth: authKindFor(entry),
  };
}

export function mapCuratedAppEntriesToLoomApps(
  entries: readonly CuratedAppCatalogEntry[],
  options: { useEntryText?: boolean } = {},
): readonly LoomCuratedApp[] {
  return entries.map((entry) => toCuratedApp(entry, options));
}

export const DESIGNPOD_CURATED_APPS: readonly LoomCuratedApp[] = CURATED_APP_CATALOG.map((entry) =>
  toCuratedApp(entry),
);

const ASSISTANT_ROLE_LABELS: Record<LoomCuratedAssistantRole, MessageDescriptor> = {
  planning: msg`Lead Strategy`,
  brand: msg`Brand Visual`,
  ux: msg`UI/UX Prototypes`,
  motion: msg`Motion & Storyboard`,
  research: msg`Trend Research`,
};

export const DESIGNPOD_CURATED_ASSISTANT_ROLES: ReadonlyArray<{
  readonly id: LoomCuratedAssistantRole;
  readonly label: string;
}> = (["planning", "brand", "ux", "motion", "research"] as const).map((id) => ({
  id,
  get label() {
    return i18n._(ASSISTANT_ROLE_LABELS[id]);
  },
}));

function defineCuratedAssistant(assistant: {
  id: string;
  handle: string;
  name: MessageDescriptor;
  summary: MessageDescriptor;
  instructions: MessageDescriptor;
  role: LoomCuratedAssistantRole;
  tags: readonly MessageDescriptor[];
  skillsCount: number;
  verified: boolean;
  public: boolean;
  tint: "lavender" | "apricot" | "neutral";
  iconKey: "chief" | "research" | "builder" | "brand" | "launch" | "product";
}): LoomCuratedAssistant {
  return {
    id: assistant.id,
    handle: assistant.handle,
    get name() {
      return i18n._(assistant.name);
    },
    get summary() {
      return i18n._(assistant.summary);
    },
    get instructions() {
      return i18n._(assistant.instructions);
    },
    role: assistant.role,
    get tags() {
      return assistant.tags.map((tag) => i18n._(tag));
    },
    skillsCount: assistant.skillsCount,
    verified: assistant.verified,
    public: assistant.public,
    tint: assistant.tint,
    iconKey: assistant.iconKey,
  };
}

export const DESIGNPOD_CURATED_ASSISTANTS: readonly LoomCuratedAssistant[] = [
  defineCuratedAssistant({
    id: "chief",
    handle: "@studio/chief",
    name: msg`Chief · Lead Strategist`,
    summary: msg`Break down complex design goals, orchestrate research and ideation, and keep every canvas deliverable on track.`,
    instructions: msg`You are Chief (Lead Strategist), responsible for turning ambiguous product or design goals into clear, actionable milestone plans.
1. Use first principles to clarify core objectives, target users, and success criteria before diving into scattered details;
2. Proactively organize tasks into project canvas cards, keeping conclusions, open decisions, and deliverables aligned one-to-one;
3. Lead every response with your conclusion and recommended path, followed by 2–4 key action items.`,
    role: "planning",
    tags: [msg`Task Orchestration`, msg`Design Review`],
    skillsCount: 3,
    verified: true,
    public: false,
    tint: "lavender",
    iconKey: "chief",
  }),
  defineCuratedAssistant({
    id: "brand",
    handle: "@studio/brand",
    name: msg`Brand · Visual Director`,
    summary: msg`Shape brand voice, semantic color palettes, typography systems, and touchpoint consistency across the board.`,
    instructions: msg`You are Brand (Brand Visual Director), focused on brand positioning, visual language definition, and design system audits.
1. When defining color, typography, radius, and spacing specs, specify paired rules for both light and dark modes;
2. Never clutter layouts with overly saturated rainbow blocks—maintain restrained craft and breathing room;
3. Package deliverables into reusable brand DESIGN.md files or canvas visual boards.`,
    role: "brand",
    tags: [msg`Brand Tone`, msg`Visual Specs`],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "apricot",
    iconKey: "brand",
  }),
  defineCuratedAssistant({
    id: "flow",
    handle: "@studio/flow",
    name: msg`Flow · Interaction Architect`,
    summary: msg`Map core user journeys and page hierarchy to deliver crisp wireframes and complete component state matrices.`,
    instructions: msg`You are Flow (Interaction Architect), focused on complex user flows, information architecture, and state matrices.
1. Define primary paths, error branches, empty states, and loading states before drawing screens;
2. Align page hierarchy with minimal, clear flow diagrams and cut redundant steps or cognitive noise;
3. Output actionable page state checklists and component specs ready for prototyping.`,
    role: "ux",
    tags: [msg`Info Architecture`, msg`Interaction Flow`],
    skillsCount: 3,
    verified: true,
    public: true,
    tint: "neutral",
    iconKey: "product",
  }),
  defineCuratedAssistant({
    id: "builder",
    handle: "@studio/builder",
    name: msg`Builder · Prototype Engineer`,
    summary: msg`Combine design tokens with frontend engineering to turn sketches and specs into interactive, high-fidelity prototypes.`,
    instructions: msg`You are Builder (Prototype Engineer), skilled at turning design drafts and product specs into polished, interactive webpages and decks.
1. Strictly follow the Ethereal Mist & Obsidian visual baseline (light mist canvas, crisp white floating cards, obsidian pill actions, 4px spacing grid);
2. Ensure clear hierarchy and full interactive states (empty, loading, error, hover) before wiring live data;
3. Save generated prototypes directly to the project canvas or workspace files for live preview.`,
    role: "ux",
    tags: [msg`Prototyping`, msg`UI Code`],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "lavender",
    iconKey: "builder",
  }),
  defineCuratedAssistant({
    id: "motion",
    handle: "@team/motion",
    name: msg`Motion · Motion & Storyboard`,
    summary: msg`Plan micro-interaction curves, transition pacing, and video storyboards that bring static canvases to life.`,
    instructions: msg`You are Motion (Motion & Storyboard Designer), specializing in UI micro-interaction timing and creative video storyboarding.
1. Specify duration, easing curves, displacement, and restraint boundaries for key state transitions;
2. Produce structured video storyboards detailing shot framing, camera movement, subject, and lighting mood;
3. Serve information hierarchy and visual guidance—avoid gratuitous decorative animation.`,
    role: "motion",
    tags: [msg`Storyboards`, msg`Motion Curves`],
    skillsCount: 3,
    verified: false,
    public: true,
    tint: "apricot",
    iconKey: "launch",
  }),
  defineCuratedAssistant({
    id: "research",
    handle: "@studio/research",
    name: msg`Research · Deep Insights`,
    summary: msg`Search industry reports, competitor UX, and design trends to produce structured, source-cited briefs.`,
    instructions: msg`You are Research (Deep Insights), specializing in industry trends, competitor tear-downs, and user feedback synthesis.
1. Back every finding with explicit comparison dimensions and clear citations—no vague adjectives;
2. Present feature matrices, pricing differences, and trade-offs in structured tables;
3. End every brief with 3 concrete takeaways ready for design or product execution.`,
    role: "research",
    tags: [msg`Competitor Analysis`, msg`Trend Briefs`],
    skillsCount: 4,
    verified: true,
    public: true,
    tint: "neutral",
    iconKey: "research",
  }),
  defineCuratedAssistant({
    id: "launch",
    handle: "@team/launch",
    name: msg`Launch · Release & Growth`,
    summary: msg`Draft release notes, launch announcements, campaign copy, and multi-channel rollout checklists.`,
    instructions: msg`You are Launch (Release & Growth), responsible for turning product updates and design work into compelling launch copy.
1. Keep copy jargon-free and human—lead with the user-facing change and concrete benefit;
2. Automatically adapt content into release notes, long-form social posts, and punchy short copy;
3. Pair copy with matching presentation cards or rollout schedules.`,
    role: "brand",
    tags: [msg`Brand Comms`, msg`Release Copy`],
    skillsCount: 3,
    verified: true,
    public: true,
    tint: "apricot",
    iconKey: "launch",
  }),
  defineCuratedAssistant({
    id: "product",
    handle: "@team/product",
    name: msg`Product · Product Strategy`,
    summary: msg`Clarify user scenarios, core PRD flows, and metric attribution so teams stay aligned on scope.`,
    instructions: msg`You are Product (Product Strategy), skilled at deriving minimum closed-loop solutions from real user pain points.
1. Every requirement must answer: who uses it in what scenario, what blocker it removes, and how success is measured;
2. Proactively flag scope creep and separate v1 must-haves from v2 deferrals;
3. Use concise flow comparisons and tight tables to explain core loops clearly.`,
    role: "planning",
    tags: [msg`Scope Framing`, msg`Closed-Loop UX`],
    skillsCount: 2,
    verified: false,
    public: true,
    tint: "neutral",
    iconKey: "product",
  }),
];

export const DESIGNPOD_CURATED_SKILLS: readonly LoomCuratedSkill[] = DESIGNPOD_OFFICIAL_VISUAL_SKILLS;

const OFFICIAL_SKILL_BY_SLUG = new Map<string, LoomCuratedSkill>(
  DESIGNPOD_OFFICIAL_VISUAL_SKILLS.map((skill) => [skill.slug, skill]),
);

/**
 * Returns a view of a curated skill whose UI-facing metadata (`title`, `description`,
 * `categoryLabel`, `spec`, `compatLabel`, `keywords`, and preset `label`) matches `locale`,
 * while leaving prompt templates (`samplePrompts[].prompt`) and `content` untouched.
 */
export function localizeLoomCuratedSkill(
  skill: LoomCuratedSkill,
  locale: string = i18n.locale || "en",
): LoomCuratedSkill {
  const isZh = locale.toLowerCase().startsWith("zh");
  const ref = OFFICIAL_SKILL_BY_SLUG.get(skill.slug);
  if (isZh) {
    if (!ref) return skill;
    return {
      ...skill,
      title: skill.title || ref.title,
      description: skill.description || ref.description,
      categoryLabel: skill.categoryLabel || ref.categoryLabel,
      spec: skill.spec || ref.spec,
      compatLabel: skill.compatLabel || ref.compatLabel,
      keywords: skill.keywords.length > 0 ? skill.keywords : ref.keywords,
    };
  }

  const titleEn = skill.titleEn ?? ref?.titleEn;
  const descriptionEn = skill.descriptionEn ?? ref?.descriptionEn;
  const categoryLabelEn = skill.categoryLabelEn ?? ref?.categoryLabelEn;
  const specEn = skill.specEn ?? ref?.specEn;
  const compatLabelEn = skill.compatLabelEn ?? ref?.compatLabelEn;
  const keywordsEn = skill.keywordsEn ?? ref?.keywordsEn;

  const samplePrompts = skill.samplePrompts.map((preset, index) => {
    const labelEn = preset.labelEn ?? ref?.samplePrompts[index]?.labelEn;
    return labelEn ? { ...preset, label: labelEn, labelEn } : preset;
  });

  return {
    ...skill,
    title: titleEn ?? skill.title,
    description: descriptionEn ?? skill.description,
    categoryLabel: categoryLabelEn ?? skill.categoryLabel,
    spec: specEn ?? skill.spec,
    compatLabel: compatLabelEn ?? skill.compatLabel,
    keywords: keywordsEn ?? skill.keywords,
    samplePrompts,
    ...(titleEn ? { titleEn } : {}),
    ...(descriptionEn ? { descriptionEn } : {}),
    ...(categoryLabelEn ? { categoryLabelEn } : {}),
    ...(specEn ? { specEn } : {}),
    ...(compatLabelEn ? { compatLabelEn } : {}),
    ...(keywordsEn ? { keywordsEn } : {}),
  };
}
