#!/usr/bin/env node
/**
 * Loom Design System v4 Batch Pipeline — Stage 1:
 * Ground-truth live brand URL resolution (via refero API `site.domain` / `data.id` + local overrides)
 * + Real HTTP liveness, parked-domain, bot-challenge, and duplicate-domain classification.
 *
 * Non-destructive & 100% resumable: writes only to `batch-v4-stage1-manifest.json`.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const ITEMS_DIR = join(DS_ROOT, "f9fdc5523575b91995814a0e6dff5543/items");
const REPLACED_PATH = join(DS_ROOT, "replaced-market-covers.json");
const MANIFEST_PATH = join(DS_ROOT, "batch-v4-stage1-manifest.json");

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const PARKED_PATTERNS = [
  /this domain (?:is|may be) for sale/i,
  /buy this domain/i,
  /domain is parked/i,
  /sedoparking|parkingcrew|bodis\.com|hugedomains|afternic|dan\.com\/buy-domain|godaddy\.com\/domainsearch/i,
  /domain has expired|expired domain/i,
  /inquire about this domain/i,
  /forsale\.godaddy/i,
];

const CHALLENGE_PATTERNS = [
  /<title>\s*Just a moment\.\.\.\s*<\/title>/i,
  /cf-browser-verification|challenge-platform|_cf_chl_opt/i,
  /verify you are human|attention required! \| cloudflare/i,
  /enable javascript and cookies to continue/i,
  /perimeterx|px-captcha|datadome|akamai bot manager/i,
];

function extractUuid(source) {
  const m = /refero\.design\/styles\/([0-9a-f-]{36})/i.exec(String(source || ""));
  return m ? m[1] : null;
}

function normalizeDomain(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  s = s.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "").toLowerCase();
  if (!s || !s.includes(".") || s.includes("refero.design")) return null;
  return s;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 12000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveReferoDomain(uuid, attempt = 0) {
  const apiUrl = `https://api.refero.design/v1/styles/${uuid}`;
  try {
    const res = await fetchWithTimeout(
      apiUrl,
      { headers: { Accept: "application/json", "User-Agent": UA } },
      10000,
    );
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      return resolveReferoDomain(uuid, attempt + 1);
    }
    if (!res.ok) return { domain: null, error: `refero_http_${res.status}` };
    const json = await res.json();
    const dom = normalizeDomain(json?.site?.domain || json?.data?.id);
    return {
      domain: dom,
      referoName: json?.site?.name || null,
      error: dom ? null : "refero_no_domain",
    };
  } catch (err) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      return resolveReferoDomain(uuid, attempt + 1);
    }
    return { domain: null, error: `refero_fetch_${err?.name || "err"}` };
  }
}

async function probeWebsite(domain) {
  const candidates = [`https://${domain}/`, ...(domain.startsWith("www.") ? [] : [`https://www.${domain}/`])];
  let lastResult = null;

  for (const url of candidates) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          redirect: "follow",
          headers: {
            "User-Agent": UA,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
          },
        },
        12000,
      );

      const finalUrl = res.url || url;
      const status = res.status;
      const ct = (res.headers.get("content-type") || "").toLowerCase();

      // Read up to 64KB safely
      let text = "";
      try {
        const reader = res.body?.getReader();
        if (reader) {
          const chunks = [];
          let total = 0;
          while (total < 65536) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            total += value.byteLength;
          }
          reader.cancel().catch(() => {});
          text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
        }
      } catch {
        // ignore body read error
      }

      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
      const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 120) : "";

      // Check parked domain first
      if (PARKED_PATTERNS.some((rx) => rx.test(text) || rx.test(finalUrl))) {
        return {
          status: "parked_or_for_sale",
          httpStatus: status,
          liveUrl: finalUrl,
          pageTitle,
          reason: "parked_or_for_sale_signature",
        };
      }

      // Check bot challenge
      if (
        CHALLENGE_PATTERNS.some((rx) => rx.test(text)) ||
        ((status === 403 || status === 429 || status === 503) &&
          (res.headers.get("cf-mitigated") ||
            /cloudflare|akamai|datadome|imperva|fastly/i.test(res.headers.get("server") || "") ||
            text.length > 0))
      ) {
        lastResult = {
          status: "bot_challenge",
          httpStatus: status,
          liveUrl: finalUrl,
          pageTitle,
          reason: `http_${status}_challenge_or_waf`,
        };
        if (status === 403 || status === 429 || status === 503) continue;
        return lastResult;
      }

      if (status >= 200 && status < 400) {
        if (ct.includes("html") && text.trim().length < 250) {
          lastResult = {
            status: "bot_challenge",
            httpStatus: status,
            liveUrl: finalUrl,
            pageTitle,
            reason: "thin_html_needs_browser_verify",
          };
          continue;
        }
        return {
          status: "alive",
          httpStatus: status,
          liveUrl: finalUrl,
          pageTitle,
          reason: null,
        };
      }

      lastResult = {
        status: "dead",
        httpStatus: status,
        liveUrl: finalUrl,
        pageTitle,
        reason: `http_${status}`,
      };
    } catch (err) {
      const code = err?.cause?.code || err?.code || err?.name || "fetch_error";
      lastResult = {
        status: "dead",
        httpStatus: null,
        liveUrl: url,
        pageTitle: "",
        reason: String(code),
      };
    }
  }

  return lastResult || { status: "dead", httpStatus: null, liveUrl: `https://${domain}/`, pageTitle: "", reason: "unreachable" };
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

// 1. Load existing replaced-market-covers URL hints
const replacedHints = new Map();
if (existsSync(REPLACED_PATH)) {
  try {
    const arr = JSON.parse(readFileSync(REPLACED_PATH, "utf8"));
    for (const r of arr) {
      if (r?.id && r?.sourceUrl) replacedHints.set(r.id, r.sourceUrl);
    }
  } catch {}
}

// 2. Load previous resumable manifest if exists
let existingMap = new Map();
if (existsSync(MANIFEST_PATH)) {
  try {
    const prev = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
    for (const rec of prev.items || []) {
      if (rec?.id && rec?.stage1Done) existingMap.set(rec.id, rec);
    }
  } catch {}
}

// 3. Read all ref-*.json records
const files = readdirSync(ITEMS_DIR).filter((f) => f.startsWith("ref-") && f.endsWith(".json")).sort();
const records = [];
for (const file of files) {
  const fullPath = join(ITEMS_DIR, file);
  const d = JSON.parse(readFileSync(fullPath, "utf8"));
  const prev = existingMap.get(d.id);
  if (prev) {
    records.push(prev);
    continue;
  }
  // Check existing non-refero URL in JSON/markdown/replacedHints
  let presetDomain = normalizeDomain(replacedHints.get(d.id)) || normalizeDomain(d.source);
  if (!presetDomain && typeof d.markdown === "string") {
    const m = /liveUrl:\s*["']?(https?:\/\/[^\s"']+)/i.exec(d.markdown);
    if (m) presetDomain = normalizeDomain(m[1]);
  }
  records.push({
    id: d.id,
    file,
    name: d.name || d.id,
    schemaVersion: d.schemaVersion || "legacy",
    referoUrl: typeof d.source === "string" && d.source.includes("refero.design") ? d.source : null,
    referoUuid: extractUuid(d.source),
    domain: presetDomain,
    liveUrl: presetDomain ? `https://${presetDomain}/` : null,
    status: "pending",
    httpStatus: null,
    pageTitle: "",
    reason: null,
    stage1Done: false,
  });
}

function saveManifest() {
  // Compute duplicate hostnames among alive/bot_challenge records
  const hostCounts = new Map();
  for (const r of records) {
    const host = normalizeDomain(r.liveUrl || r.domain)?.replace(/^www\./, "");
    if (host && (r.status === "alive" || r.status === "bot_challenge")) {
      hostCounts.set(host, (hostCounts.get(host) || 0) + 1);
    }
  }
  const summary = {
    total: records.length,
    done: records.filter((r) => r.stage1Done).length,
    alive: records.filter((r) => r.status === "alive").length,
    bot_challenge: records.filter((r) => r.status === "bot_challenge").length,
    parked_or_for_sale: records.filter((r) => r.status === "parked_or_for_sale").length,
    dead: records.filter((r) => r.status === "dead").length,
    unresolved_url: records.filter((r) => r.status === "unresolved_url").length,
    duplicate_live_domains: [...hostCounts.entries()].filter(([, c]) => c > 1).length,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(MANIFEST_PATH, JSON.stringify({ summary, items: records }, null, 2));
  return summary;
}

const pending = records.filter((r) => !r.stage1Done);
console.log(`Stage 1 starting: total=${records.length}, resumed=${records.length - pending.length}, pending=${pending.length}`);

// Phase 1A: Resolve all missing domains from api.refero.design (concurrency 10)
const needResolve = pending.filter((r) => !r.domain && r.referoUuid);
let resolvedCount = 0;
await runPool(needResolve, 10, async (rec) => {
  const res = await resolveReferoDomain(rec.referoUuid);
  if (res.domain) {
    rec.domain = res.domain;
    rec.liveUrl = `https://${res.domain}/`;
  } else {
    rec.status = "unresolved_url";
    rec.reason = res.error;
    rec.stage1Done = true;
  }
  resolvedCount++;
  if (resolvedCount % 100 === 0 || resolvedCount === needResolve.length) {
    console.log(`[1A URL Resolve] ${resolvedCount}/${needResolve.length}`);
    saveManifest();
  }
});

// Phase 1B: Probe all resolved websites for real HTTP health (concurrency 18)
const needProbe = pending.filter((r) => !r.stage1Done && r.domain);
let probedCount = 0;
await runPool(needProbe, 18, async (rec) => {
  const probe = await probeWebsite(rec.domain);
  rec.status = probe.status;
  rec.httpStatus = probe.httpStatus;
  rec.liveUrl = probe.liveUrl;
  rec.pageTitle = probe.pageTitle;
  rec.reason = probe.reason;
  rec.stage1Done = true;
  probedCount++;
  if (probedCount % 50 === 0 || probedCount === needProbe.length) {
    const s = saveManifest();
    console.log(
      `[1B Live Probe] ${probedCount}/${needProbe.length} | alive=${s.alive} waf=${s.bot_challenge} parked=${s.parked_or_for_sale} dead=${s.dead}`,
    );
  }
});

// Mark any remaining no-domain records
for (const rec of pending) {
  if (!rec.stage1Done) {
    rec.status = "unresolved_url";
    rec.reason = "no_source_url";
    rec.stage1Done = true;
  }
}

const finalSummary = saveManifest();
console.log("\n=== STAGE 1 COMPLETE ===");
console.log(JSON.stringify(finalSummary, null, 2));
