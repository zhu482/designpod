#!/usr/bin/env node
/**
 * Fetches/validates crisp brand icons for all curated apps into:
 *   1. `apps/web/public/loom/apps/` (bundled local fallback)
 *   2. `data/loom-engine/curated-apps/icons/` (Cloudflare R2 CDN source)
 *
 * Run:
 *   node scripts/cloud/fetch-curated-app-icons.mjs [--force]
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PUBLIC_ICONS_DIR = path.join(REPO_ROOT, "apps", "web", "public", "loom", "apps");
const R2_ICONS_DIR = path.join(REPO_ROOT, "data", "loom-engine", "curated-apps", "icons");
const FORCE = process.argv.includes("--force");

/**
 * Icon fetch specifications for all 33 apps missing local assets.
 * (`figma`, `figma-desktop`, `canva`, `webflow`, `framer`, `notion`, `atlassian`,
 *  `context7`, `deepwiki`, `linear`, `github`, `vercel`, `exa-search`, `supabase`,
 *  `cloudflare` already exist in `apps/web/public/loom/apps/`.)
 */
const FETCH_SPECS = [
  // Google Workspace + Stitch
  {
    id: "google-drive",
    filename: "google-drive.svg",
    urls: ["https://cdn.simpleicons.org/googledrive/4285F4"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#0066DA" d="M12 48L24 26h16L28 48z"/><path fill="#00AC47" d="M24 26L34 8l18 32-10 8z"/><path fill="#EA4335" d="M34 8H20L6 34l10 14z"/></svg>`,
  },
  {
    id: "google-docs",
    filename: "google-docs.svg",
    urls: ["https://cdn.simpleicons.org/googledocs/4285F4"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="40" height="52" x="12" y="6" rx="6" fill="#4285F4"/><path fill="#fff" d="M20 22h24v4H20zm0 10h24v4H20zm0 10h16v4H20z"/></svg>`,
  },
  {
    id: "google-sheets",
    filename: "google-sheets.svg",
    urls: ["https://cdn.simpleicons.org/googlesheets/34A853"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="40" height="52" x="12" y="6" rx="6" fill="#34A853"/><path fill="none" stroke="#fff" stroke-width="3" d="M20 22h24v22H20zm0 8h24M20 37h24M32 22v22"/></svg>`,
  },
  {
    id: "google-slides",
    filename: "google-slides.svg",
    urls: ["https://cdn.simpleicons.org/googleslides/FBBC04"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="40" height="52" x="12" y="6" rx="6" fill="#FBBC04"/><rect width="24" height="16" x="20" y="24" rx="2" fill="#fff"/></svg>`,
  },
  {
    id: "gmail",
    filename: "gmail.svg",
    urls: ["https://cdn.simpleicons.org/gmail/EA4335"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="52" height="38" x="6" y="13" rx="5" fill="#fff" stroke="#EA4335" stroke-width="4"/><path fill="none" stroke="#EA4335" stroke-width="4" d="M8 16l24 18 24-18"/></svg>`,
  },
  {
    id: "google-calendar",
    filename: "google-calendar.svg",
    urls: ["https://cdn.simpleicons.org/googlecalendar/4285F4"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="48" height="48" x="8" y="8" rx="8" fill="#4285F4"/><rect width="36" height="30" x="14" y="20" rx="3" fill="#fff"/><text x="32" y="41" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="#1A73E8">31</text></svg>`,
  },
  {
    id: "google-stitch",
    filename: "google-stitch.svg",
    urls: [],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="st" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="50%" stop-color="#A142F4"/><stop offset="100%" stop-color="#34A853"/></linearGradient></defs><rect width="52" height="52" x="6" y="6" rx="14" fill="url(#st)"/><path fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" d="M22 22h18a4 4 0 0 1 0 8H24a4 4 0 0 0 0 8h18M20 44h24"/></svg>`,
  },

  // Global Design / Office / Dev via Simple Icons
  {
    id: "miro",
    filename: "miro.svg",
    urls: ["https://cdn.simpleicons.org/miro/050038"],
  },
  {
    id: "lottiefiles",
    filename: "lottiefiles.svg",
    urls: ["https://cdn.simpleicons.org/lottiefiles/00DDB3"],
  },
  {
    id: "storybook",
    filename: "storybook.svg",
    urls: ["https://cdn.simpleicons.org/storybook/FF4785"],
  },
  {
    id: "blender",
    filename: "blender.svg",
    urls: ["https://cdn.simpleicons.org/blender/E87D0D"],
  },
  {
    id: "unsplash",
    filename: "unsplash.svg",
    urls: ["https://cdn.simpleicons.org/unsplash/111111"],
  },
  {
    id: "slack",
    filename: "slack.svg",
    urls: [
      "https://cdn.simpleicons.org/slack/4A154B",
      "https://www.google.com/s2/favicons?domain=slack.com&sz=128",
    ],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#4A154B"/><g fill="#fff"><rect x="16" y="25" width="12" height="6" rx="3"/><rect x="25" y="16" width="6" height="12" rx="3"/><rect x="33" y="16" width="6" height="12" rx="3"/><rect x="36" y="25" width="12" height="6" rx="3"/><rect x="36" y="33" width="12" height="6" rx="3"/><rect x="33" y="36" width="6" height="12" rx="3"/><rect x="25" y="36" width="6" height="12" rx="3"/><rect x="16" y="33" width="12" height="6" rx="3"/></g></svg>`,
  },
  {
    id: "intercom",
    filename: "intercom.svg",
    urls: ["https://cdn.simpleicons.org/intercom/1F8DED"],
  },
  {
    id: "discord",
    filename: "discord.svg",
    urls: ["https://cdn.simpleicons.org/discord/5865F2"],
  },
  {
    id: "airtable",
    filename: "airtable.svg",
    urls: ["https://cdn.simpleicons.org/airtable/18BFFF"],
  },
  {
    id: "posthog",
    filename: "posthog.svg",
    urls: ["https://cdn.simpleicons.org/posthog/1D4AFF"],
  },
  {
    id: "youtube",
    filename: "youtube.svg",
    urls: ["https://cdn.simpleicons.org/youtube/FF0000"],
  },
  {
    id: "asana",
    filename: "asana.svg",
    urls: ["https://cdn.simpleicons.org/asana/F06A6A"],
  },
  {
    id: "hubspot",
    filename: "hubspot.svg",
    urls: ["https://cdn.simpleicons.org/hubspot/FF7A59"],
  },

  // Domestic & newer brands via high-res favicons + Simple Icons / official fallbacks
  {
    id: "feishu",
    filename: "feishu.png",
    urls: [
      "https://www.google.com/s2/favicons?domain=feishu.cn&sz=128",
      "https://www.feishu.cn/favicon.ico",
    ],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#EFF4FF"/><path fill="#00D6B9" d="M14 20l22 14-12 12-10-16z"/><path fill="#3370FF" d="M36 34l14-16-6 26-20 2z"/></svg>`,
  },
  {
    id: "dingtalk",
    filename: "dingtalk.png",
    urls: [
      "https://www.google.com/s2/favicons?domain=dingtalk.com&sz=128",
      "https://www.dingtalk.com/favicon.ico",
    ],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#0089FF"/><path fill="#fff" d="M18 18c8 4 21 9 29 11-2 4-6 7-11 8l5 3-13 11 2-9-8-2c5-3 7-7 8-10-5-2-9-6-12-12z"/></svg>`,
  },
  {
    id: "wecom",
    filename: "wecom.png",
    urls: [
      "https://www.google.com/s2/favicons?domain=work.weixin.qq.com&sz=128",
      "https://cdn.simpleicons.org/wechat/07C160",
    ],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#2A7EFB"/><circle cx="32" cy="30" r="14" fill="#fff"/><path fill="#2A7EFB" d="M26 27h12v6H26z"/></svg>`,
  },
  {
    id: "mastergo",
    filename: "mastergo.png",
    urls: ["https://www.google.com/s2/favicons?domain=mastergo.com&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#4C4DFF"/><path fill="#fff" d="M17 44V20h7l8 12 8-12h7v24h-6V30l-7 10h-4l-7-10v14z"/></svg>`,
  },
  {
    id: "pixso",
    filename: "pixso.png",
    urls: ["https://www.google.com/s2/favicons?domain=pixso.cn&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#6D4AFF"/><path fill="#fff" d="M22 46V18h13a10 10 0 0 1 0 20h-6v8zm7-14h5.5a4 4 0 0 0 0-8H29z"/></svg>`,
  },
  {
    id: "lanhu",
    filename: "lanhu.png",
    urls: ["https://www.google.com/s2/favicons?domain=lanhuapp.com&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#296BFF"/><path fill="#fff" d="M22 18h8v20h14v8H22z"/></svg>`,
  },
  {
    id: "mobbin",
    filename: "mobbin.png",
    urls: ["https://www.google.com/s2/favicons?domain=mobbin.com&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#111111"/><circle cx="25" cy="32" r="9" fill="#fff"/><circle cx="40" cy="32" r="7" fill="#fff"/></svg>`,
  },
  {
    id: "21st-dev",
    filename: "21st-dev.png",
    urls: ["https://www.google.com/s2/favicons?domain=21st.dev&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#18181B"/><text x="32" y="39" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" font-weight="700" fill="#fff">21</text></svg>`,
  },
  {
    id: "tencent-docs",
    filename: "tencent-docs.png",
    urls: ["https://www.google.com/s2/favicons?domain=docs.qq.com&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#1E6FFF"/><path fill="#fff" d="M20 22h24v5H20zm0 9h24v5H20zm0 9h16v5H20z"/></svg>`,
  },
  {
    id: "yuque",
    filename: "yuque.png",
    urls: ["https://www.google.com/s2/favicons?domain=yuque.com&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#25B864"/><path fill="#fff" d="M18 22c10-4 21-2 27 6-4 10-14 16-24 16 3-7 2-15-3-22z"/></svg>`,
  },
  {
    id: "firecrawl",
    filename: "firecrawl.png",
    urls: ["https://www.google.com/s2/favicons?domain=firecrawl.dev&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#FF6B2B"/><path fill="#fff" d="M33 14c7 8 11 14 11 21a12 12 0 1 1-24 0c0-5 3-10 7-14 0 5 3 8 6 9-1-6 0-11 0-16z"/></svg>`,
  },
  {
    id: "playwright",
    filename: "playwright.svg",
    urls: [
      "https://cdn.simpleicons.org/playwright/2EAD33",
      "https://www.google.com/s2/favicons?domain=playwright.dev&sz=128",
    ],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#2EAD33"/><path fill="#fff" d="M16 22l14-4v18c-8 1-14-5-14-14zm18-3l14 4c0 9-6 15-14 14V19z"/></svg>`,
  },
  {
    id: "tavily",
    filename: "tavily.png",
    urls: ["https://www.google.com/s2/favicons?domain=tavily.com&sz=128"],
    fallbackSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="56" height="56" x="4" y="4" rx="14" fill="#2563EB"/><path fill="#fff" d="M20 20h24v6H35v18h-6V26H20z"/></svg>`,
  },
];

function isValidImageBuffer(buf, ext) {
  if (!buf || buf.length < 150) return false;
  if (ext === ".svg") {
    const text = buf.toString("utf8").trimStart();
    return text.includes("<svg") && text.includes("</svg>");
  }
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp =
    buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WEBP";
  const isSvgText = buf.toString("utf8").trimStart().startsWith("<svg");
  if (!isPng && !isJpg && !isWebp && !isSvgText) return false;
  if (isPng && buf.length >= 24) {
    const width = buf.readUInt32BE(16);
    if (width < 32) return false;
  }
  return true;
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12_000),
    headers: {
      "user-agent": "OpenDesignBot-IconFetcher/1.0",
      accept: "image/svg+xml,image/png,image/webp,image/*,*/*;q=0.8",
    },
  });
  if (!res.ok) return null;
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

async function main() {
  fs.mkdirSync(PUBLIC_ICONS_DIR, { recursive: true });
  fs.mkdirSync(R2_ICONS_DIR, { recursive: true });

  const results = [];
  for (const spec of FETCH_SPECS) {
    const targetPublic = path.join(PUBLIC_ICONS_DIR, spec.filename);
    const ext = path.extname(spec.filename).toLowerCase();
    let finalPath = targetPublic;
    let sourceLabel = "existing";

    if (FORCE || !fs.existsSync(targetPublic)) {
      let saved = false;
      for (const url of spec.urls) {
        try {
          const buf = await fetchBuffer(url);
          if (buf && isValidImageBuffer(buf, ext)) {
            const isSvgContent = buf.toString("utf8").trimStart().startsWith("<svg");
            finalPath =
              isSvgContent && ext !== ".svg"
                ? path.join(PUBLIC_ICONS_DIR, `${spec.id}.svg`)
                : targetPublic;
            fs.writeFileSync(finalPath, buf);
            sourceLabel = url;
            saved = true;
            break;
          }
        } catch {
          // Try next candidate URL.
        }
      }
      if (!saved && spec.fallbackSvg) {
        finalPath = path.join(PUBLIC_ICONS_DIR, `${spec.id}.svg`);
        fs.writeFileSync(finalPath, `${spec.fallbackSvg}\n`, "utf8");
        sourceLabel = "fallback-svg";
        saved = true;
      }
      if (!saved) {
        throw new Error(`Could not obtain icon for ${spec.id}`);
      }
    }
    results.push({ id: spec.id, file: path.basename(finalPath), source: sourceLabel });
  }

  // Copy all icons from apps/web/public/loom/apps/ into data/loom-engine/curated-apps/icons/
  for (const name of fs.readdirSync(PUBLIC_ICONS_DIR)) {
    const src = path.join(PUBLIC_ICONS_DIR, name);
    if (!fs.statSync(src).isFile()) continue;
    fs.copyFileSync(src, path.join(R2_ICONS_DIR, name));
  }

  for (const row of results) {
    process.stdout.write(`${row.id.padEnd(18)} -> ${row.file.padEnd(22)} (${row.source})\n`);
  }
  process.stdout.write(
    `Total icon files in public & R2 staging: ${fs.readdirSync(R2_ICONS_DIR).length}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`fetch-curated-app-icons failed: ${err?.message ?? String(err)}\n`);
  process.exit(1);
});
