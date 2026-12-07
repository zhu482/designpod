import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { LOOM_OFFICIAL_VISUAL_SKILLS } from "./loom-official-visual-skills";

export type LoomCuratedAppCategory = "design" | "docs" | "efficiency";

export interface LoomCuratedApp {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: LoomCuratedAppCategory;
  readonly categoryLabel: string;
  readonly endpoint: string;
  readonly homepage: string;
  readonly logo: string;
  readonly auth: "oauth" | "none";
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

export type LoomCuratedSkillCategory =
  | "slides"
  | "image"
  | "web"
  | "video"
  | "brand"
  | "research";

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
  docs: msg`Docs & Knowledge`,
  efficiency: msg`Collaboration & Dev`,
};

const SKILL_CATEGORY_LABELS: Record<Exclude<LoomCuratedSkillCategory, "research">, MessageDescriptor> = {
  image: msg`Image Generation`,
  web: msg`Web & Prototypes`,
  video: msg`Storyboards & Motion`,
  brand: msg`Brand & Guidelines`,
  slides: msg`Presentations`,
};

export const LOOM_CURATED_SKILL_CATEGORIES: ReadonlyArray<{
  readonly id: LoomCuratedSkillCategory;
  readonly label: string;
}> = (
  ["image", "web", "video", "brand", "slides"] as const
).map((id) => ({
  id,
  get label() {
    return i18n._(SKILL_CATEGORY_LABELS[id]);
  },
}));

export const LOOM_CURATED_APP_CATEGORIES: ReadonlyArray<{
  id: LoomCuratedAppCategory;
  label: string;
}> = (
  ["design", "docs", "efficiency"] as const
).map((id) => ({
  id,
  get label() {
    return i18n._(APP_CATEGORY_LABELS[id]);
  },
}));

function defineCuratedApp(app: {
  id: string;
  name: string;
  description: MessageDescriptor;
  category: LoomCuratedAppCategory;
  endpoint: string;
  homepage: string;
  logo: string;
  auth: "oauth" | "none";
}): LoomCuratedApp {
  return {
    id: app.id,
    name: app.name,
    get description() {
      return i18n._(app.description);
    },
    category: app.category,
    get categoryLabel() {
      return i18n._(APP_CATEGORY_LABELS[app.category]);
    },
    endpoint: app.endpoint,
    homepage: app.homepage,
    logo: app.logo,
    auth: app.auth,
  };
}

export const LOOM_CURATED_APPS: readonly LoomCuratedApp[] = [
  // Design
  defineCuratedApp({
    id: "figma",
    name: "Figma",
    description: msg`Read canvas layers, design tokens, and component variables via Figma's official MCP server.`,
    category: "design",
    endpoint: "https://mcp.figma.com/mcp",
    homepage: "https://figma.com",
    logo: "/loom/apps/figma.png",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "canva",
    name: "Canva",
    description: msg`Browse Canva brand poster templates and multi-size social assets, then export finished designs.`,
    category: "design",
    endpoint: "https://mcp.canva.com/mcp",
    homepage: "https://canva.com",
    logo: "/loom/apps/canva.jpg",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "webflow",
    name: "Webflow",
    description: msg`Manage Webflow site pages, CMS collections, and live web publishing workflows.`,
    category: "design",
    endpoint: "https://mcp.webflow.com/mcp",
    homepage: "https://webflow.com",
    logo: "/loom/apps/webflow.png",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "framer",
    name: "Framer",
    description: msg`Connect Framer projects for page structure, interactive motion, and collaborative publishing.`,
    category: "design",
    endpoint: "https://mcp.framer.com/mcp",
    homepage: "https://framer.com",
    logo: "/loom/apps/framer.jpg",
    auth: "oauth",
  }),

  // Docs
  defineCuratedApp({
    id: "notion",
    name: "Notion",
    description: msg`Search and edit PRDs, design review notes, knowledge bases, and multi-view databases.`,
    category: "docs",
    endpoint: "https://mcp.notion.com/mcp",
    homepage: "https://notion.so",
    logo: "/loom/apps/notion.png",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "atlassian",
    name: "Atlassian",
    description: msg`Connect Jira tickets and Confluence spaces to keep product and design context in sync.`,
    category: "docs",
    endpoint: "https://mcp.atlassian.com/v1/mcp",
    homepage: "https://atlassian.com",
    logo: "/loom/apps/atlassian.svg",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "context7",
    name: "Context7",
    description: msg`Look up up-to-date official docs and examples for Tailwind, Motion, and frontend UI libraries.`,
    category: "docs",
    endpoint: "https://mcp.context7.com/mcp",
    homepage: "https://context7.com",
    logo: "/loom/apps/context7.png",
    auth: "none",
  }),
  defineCuratedApp({
    id: "deepwiki",
    name: "DeepWiki",
    description: msg`Instantly query system architecture and module documentation for any open-source GitHub repo.`,
    category: "docs",
    endpoint: "https://mcp.deepwiki.com/mcp",
    homepage: "https://deepwiki.com",
    logo: "/loom/apps/deepwiki.png",
    auth: "none",
  }),

  // Efficiency & Dev
  defineCuratedApp({
    id: "linear",
    name: "Linear",
    description: msg`Sync design QA issues, release cycles, and priorities with automatic status tracking.`,
    category: "efficiency",
    endpoint: "https://mcp.linear.app/mcp",
    homepage: "https://linear.app",
    logo: "/loom/apps/linear.jpg",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "github",
    name: "GitHub",
    description: msg`Inspect repositories, open design-token update PRs, and review UI diff branches.`,
    category: "efficiency",
    endpoint: "https://api.githubcopilot.com/mcp/",
    homepage: "https://github.com",
    logo: "/loom/apps/github.svg",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "vercel",
    name: "Vercel",
    description: msg`Check frontend deployment status, live preview URLs, and build logs to share prototypes fast.`,
    category: "efficiency",
    endpoint: "https://mcp.vercel.com",
    homepage: "https://vercel.com",
    logo: "/loom/apps/vercel.png",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "exa-search",
    name: "Exa Search",
    description: msg`High-signal semantic web search and page extraction for competitor and trend research.`,
    category: "efficiency",
    endpoint: "https://mcp.exa.ai/mcp",
    homepage: "https://exa.ai",
    logo: "/loom/apps/exa-search.png",
    auth: "none",
  }),
  defineCuratedApp({
    id: "supabase",
    name: "Supabase",
    description: msg`Query database schemas, edge functions, and runtime logs to wire up prototype data.`,
    category: "efficiency",
    endpoint: "https://mcp.supabase.com/mcp",
    homepage: "https://supabase.com",
    logo: "/loom/apps/supabase.png",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "cloudflare",
    name: "Cloudflare",
    description: msg`Browse Cloudflare Workers, R2 object storage configuration, and edge deployment docs.`,
    category: "efficiency",
    endpoint: "https://docs.mcp.cloudflare.com/mcp",
    homepage: "https://cloudflare.com",
    logo: "/loom/apps/cloudflare.png",
    auth: "none",
  }),
  defineCuratedApp({
    id: "stripe",
    name: "Stripe",
    description: msg`Inspect product subscriptions, billing plans, customer records, and payment status.`,
    category: "efficiency",
    endpoint: "https://mcp.stripe.com",
    homepage: "https://stripe.com",
    logo: "/loom/apps/stripe.png",
    auth: "oauth",
  }),
  defineCuratedApp({
    id: "sentry",
    name: "Sentry",
    description: msg`Track production errors, stack traces, and frontend interaction performance issues.`,
    category: "efficiency",
    endpoint: "https://mcp.sentry.dev/mcp",
    homepage: "https://sentry.io",
    logo: "/loom/apps/sentry.svg",
    auth: "oauth",
  }),
];

const ASSISTANT_ROLE_LABELS: Record<LoomCuratedAssistantRole, MessageDescriptor> = {
  planning: msg`Lead Strategy`,
  brand: msg`Brand Visual`,
  ux: msg`UI/UX Prototypes`,
  motion: msg`Motion & Storyboard`,
  research: msg`Trend Research`,
};

export const LOOM_CURATED_ASSISTANT_ROLES: ReadonlyArray<{
  readonly id: LoomCuratedAssistantRole;
  readonly label: string;
}> = (
  ["planning", "brand", "ux", "motion", "research"] as const
).map((id) => ({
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

export const LOOM_CURATED_ASSISTANTS: readonly LoomCuratedAssistant[] = [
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

export const LOOM_CURATED_SKILLS: readonly LoomCuratedSkill[] = LOOM_OFFICIAL_VISUAL_SKILLS;

const OFFICIAL_SKILL_BY_SLUG = new Map<string, LoomCuratedSkill>(
  LOOM_OFFICIAL_VISUAL_SKILLS.map((skill) => [skill.slug, skill]),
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
