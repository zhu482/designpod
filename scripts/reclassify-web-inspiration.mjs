#!/usr/bin/env node
/**
 * Re-classifies all web inspiration items into the expanded 12 full-site +
 * 10 module categories and 8 visual style buckets using tags, titles,
 * descriptions, and domain signals.
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "web-inspiration",
  "web-inspiration.json",
);

function extractHost(url) {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function classifyFullSiteCategory(item) {
  const tags = (item.tags || []).map((t) => String(t).toLowerCase().trim());
  const tagSet = new Set(tags);
  const host = extractHost(item.liveUrl);
  const titleLower = String(item.title || "").toLowerCase();
  const text = `${titleLower} ${item.description || ""} ${tags.join(" ")} ${host}`.toLowerCase();

  // Pass 1: Explicit source & curated tags take highest priority
  if (
    item.sourceId === "modulify-templates" ||
    tagSet.has("template") ||
    /\b(template|templates)\b/.test(titleLower) ||
    /\b(webflow|framer|html|website|landing page|portfolio)\s+template\b/.test(text)
  ) {
    return "建站模板";
  }
  if (tagSet.has("ai")) return "AI 产品";
  if (tagSet.has("finance") || tagSet.has("fintech") || tagSet.has("crypto") || tagSet.has("web3")) {
    return "金融与 Web3";
  }
  if (tagSet.has("e commerce") || tagSet.has("ecommerce") || tagSet.has("fashion") || tagSet.has("retail")) {
    return "电商与消费";
  }
  if (
    tagSet.has("health wellness") ||
    tagSet.has("health") ||
    tagSet.has("wellness") ||
    tagSet.has("food drinks") ||
    tagSet.has("fitness") ||
    tagSet.has("travel")
  ) {
    return "健康与生活";
  }
  if (tagSet.has("architecture") || tagSet.has("interior") || tagSet.has("real estate")) {
    return "建筑与空间";
  }
  if (tagSet.has("education") || tagSet.has("media") || tagSet.has("events") || tagSet.has("music")) {
    return "教育与内容";
  }
  if (tagSet.has("portfolio") || tagSet.has("photography")) {
    return "个人作品集";
  }
  if (tagSet.has("agency") || tagSet.has("advertising") || tagSet.has("studio")) {
    return "创意机构";
  }
  if (tagSet.has("saas")) return "SaaS 工具";

  // Pass 2: Semantic matching on title + description + domain
  if (
    host.endsWith(".ai") ||
    /\b(ai|llm|gpt|agent|agents|agentic|copilot|neural|generative|openai|anthropic|diffusion|inference|prompt|machine learning|voice ai|foundation model|deep learning)\b/.test(
      text,
    )
  ) {
    return "AI 产品";
  }

  if (
    /\b(finance|fintech|bank|banking|crypto|web3|defi|wallet|trading|invest|investment|investor|payment|payments|billing|payroll|treasury|credit card|debit card|insurance|wealth|venture capital|vc fund|exchange|blockchain|token|stablecoin|accounting|mortgage|brokerage|equity)\b/.test(
      text,
    )
  ) {
    return "金融与 Web3";
  }

  if (
    /\b(health|healthcare|wellness|medical|medicine|clinic|hospital|therapy|therapist|mental health|fitness|gym|yoga|pilates|sleep|nutrition|vitamin|supplement|dental|doctor|biotech|longevity|pharma|restaurant|bistro|cafe|coffee|bakery|recipe|dining|wine|spirits|cocktail|beverage|hotel|resort|travel|hospitality|spa|veterinary|cycling|outdoor|golf)\b/.test(
      text,
    )
  ) {
    return "健康与生活";
  }

  if (
    /\b(ecommerce|e-commerce|online store|storefront|checkout|sneaker|sneakers|shoes|fashion|apparel|clothing|menswear|womenswear|streetwear|skincare|beauty|cosmetic|cosmetics|fragrance|perfume|jewelry|jewellery|wristwatches|timepiece|eyewear|sunglasses|luggage|handbag|furniture|homeware|mattress|ceramic|ceramics|chocolate|matcha|retail|merch|consumer brand|dtc|bicycle|ebike|scooter|headphone|headphones|speaker)\b/.test(
      text,
    )
  ) {
    return "电商与消费";
  }

  if (
    /\b(architecture|architect|architects|architectural|interior design|interiors|spatial design|real estate|property|properties|housing|residential|urban design|landscape design|industrial design|lighting design|pavilion|construction)\b/.test(
      text,
    )
  ) {
    return "建筑与空间";
  }

  if (
    /\b(education|educational|learning|course|courses|academy|school|university|college|bootcamp|tutorial|cohort|scholarship|podcast|magazine|newsletter|editorial|journal|publication|publishing|media|press|book|books|library|conference|summit|festival|event|events|museum|exhibition|theatre|theater|film|cinema|documentary|music|record label|radio|streaming|gaming|esports|community)\b/.test(
      text,
    )
  ) {
    return "教育与内容";
  }

  if (
    /\b(portfolio|photographer|photography|freelance|freelancer|personal site|product designer|visual designer|brand designer|web designer|graphic designer|creative director|art director|software engineer|frontend engineer|illustrator|filmmaker|type designer|sculptor|composer)\b/.test(
      text,
    )
  ) {
    return "个人作品集";
  }

  if (
    /\b(agency|studio|studios|branding|brand design|design partner|design team|digital studio|production|collective|consultancy|consulting|advisory|atelier|bureau|foundry|marketing agency|advertising|experiential|motion studio|vfx)\b/.test(
      text,
    )
  ) {
    return "创意机构";
  }

  if (
    /\b(saas|crm|erp|analytics|dashboard|workspace|workflow|workflows|automation|automate|productivity|collaboration|collaborate|project management|notes|calendar|inbox|messaging|helpdesk|ticketing|onboarding|survey|scheduling|spreadsheet|wiki|kanban|task management|recruiting|hiring|revenue|marketing|seo|cms|no-code|nocode|low-code|video call|changelog|enterprise|logistics|supply chain|compliance)\b/.test(
      text,
    )
  ) {
    return "SaaS 工具";
  }

  if (
    tagSet.has("technology") ||
    tagSet.has("tech") ||
    tagSet.has("design") ||
    host.endsWith(".dev") ||
    host.endsWith(".tech") ||
    host.endsWith(".cloud") ||
    host.endsWith(".sh") ||
    host.endsWith(".io") ||
    /\b(dev|developer|developers|devtools|api|apis|sdk|cli|cloud|infra|infrastructure|database|postgres|sql|redis|server|serverless|hosting|deploy|deployment|git|github|coding|editor|ide|terminal|security|cyber|cybersecurity|auth|identity|privacy|encryption|observability|monitoring|telemetry|open source|opensource|protocol|hardware|robotics|robot|drone|chip|semiconductor|compute|quantum|energy|climate|solar|battery|autonomous|aerospace|satellite|defense|technology|software|platform|engine|framework|browser|wireless|design system|ui kit|icons|fonts|typography)\b/.test(
      text,
    )
  ) {
    return "开发与科技";
  }

  return "产品落地页";
}

function inferStyles(item) {
  const tags = (item.tags || []).map((t) => String(t).toLowerCase());
  const hay = `${item.title || ""} ${item.description || ""} ${item.category || ""} ${tags.join(" ")}`.toLowerCase();
  const out = new Set();

  if (/(dark|night|black|noir|cyber|neon|glow|midnight|obsidian|void|shadow)/.test(hay)) {
    out.add("暗黑科技");
  }
  if (/(minimal|clean|simple|mono|monochrome|monochromatic|white|light|calm|flat|swiss|whitespace)/.test(hay)) {
    out.add("极简留白");
  }
  if (/(3d|webgl|three\.js|threejs|spline|shader|orb|sphere|metal|metallic|chrome|sculpture|spatial|isometric|depth)/.test(hay)) {
    out.add("3D 立体");
  }
  if (/(motion|animat|kinetic|interactive|scroll|parallax|gsap|fluid|liquid|wave|ripple|swirl|dynamic|shader)/.test(hay)) {
    out.add("创意动效");
  }
  if (/(editorial|magazine|serif|type|typographic|typography|large type|small type|grid|publication|journal|print|book)/.test(hay)) {
    out.add("编辑杂志");
  }
  if (/(glass|blur|frosted|aurora|mesh|gradient|pastel|holographic|iridescent|dreamy|mist|soft|glow)/.test(hay)) {
    out.add("毛玻璃");
  }
  if (/(color|colorful|vibrant|bright|bold|playful|fun|pop|vivid|saturated|rainbow|illustration|illustrative)/.test(hay)) {
    out.add("色彩鲜明");
  }
  if (/(retro|vintage|brutal|brutalist|pixel|ascii|halftone|dither|grain|film|analog|nostalgia|y2k|punk|collage|unusual layout)/.test(hay)) {
    out.add("复古排版");
  }

  if (out.size === 0) {
    if (item.category === "动态 Shader") out.add("创意动效");
    else if (item.category === "背景纹理") out.add("毛玻璃");
    else out.add("极简留白");
  }

  return [...out].slice(0, 4);
}

function main() {
  if (!fs.existsSync(CATALOG_PATH)) {
    throw new Error(`Catalog not found: ${CATALOG_PATH}`);
  }
  const data = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const items = Array.isArray(data.items) ? data.items : [];

  const fullCats = {};
  const modCats = {};
  const styleCounts = {};

  const updatedItems = items.map((item) => {
    const category =
      item.scope === "module" ? item.category : classifyFullSiteCategory(item);
    const styles = inferStyles({ ...item, category });

    if (item.scope === "module") {
      modCats[category] = (modCats[category] || 0) + 1;
    } else {
      fullCats[category] = (fullCats[category] || 0) + 1;
    }
    for (const s of styles) {
      styleCounts[s] = (styleCounts[s] || 0) + 1;
    }

    return {
      ...item,
      category,
      styles,
    };
  });

  const next = {
    ...data,
    updatedAt: new Date().toISOString(),
    items: updatedItems,
  };

  const tmp = `${CATALOG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, CATALOG_PATH);

  const sortDesc = (obj) =>
    Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]));

  console.log(`Reclassified ${updatedItems.length} items successfully.`);
  console.log("Full-site categories (12):", JSON.stringify(sortDesc(fullCats), null, 2));
  console.log("Module categories:", JSON.stringify(sortDesc(modCats), null, 2));
  console.log("Style buckets (8):", JSON.stringify(sortDesc(styleCounts), null, 2));
}

main();
