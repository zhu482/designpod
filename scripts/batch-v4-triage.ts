#!/usr/bin/env tsx
/**
 * Loom Design System v4 — Final A / B / C Quality Triage & Discard Ledger.
 *
 * Combines:
 * - batch-v4-stage1-manifest.json (all 959 resolved sites)
 * - batch-v4-stage2-state.json
 * - quality-audit-pre.json
 * - rescue-state.json
 * - quality-audit-post.json
 * - visual-audit.json (from Antigravity multimodal flash inspection)
 *
 * Emits:
 * - batch-v4-stage3/quality-triage.json (exact 959 accounting: A + B + C + excludedStage12 == 959)
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE1_PATH = join(DS_ROOT, "batch-v4-stage1-manifest.json");
const STAGE2_STATE_PATH = join(DS_ROOT, "batch-v4-stage2", "batch-v4-stage2-state.json");
const RESCUE_STATE_PATH = join(DS_ROOT, "batch-v4-stage2", "rescue-state.json");
const AUDIT_PRE_PATH = join(DS_ROOT, "batch-v4-stage3", "quality-audit-pre.json");
const AUDIT_POST_PATH = join(DS_ROOT, "batch-v4-stage3", "quality-audit-post.json");
const VISUAL_AUDIT_PATH = join(DS_ROOT, "batch-v4-stage3", "visual-audit.json");
const OUT_PATH = join(DS_ROOT, "batch-v4-stage3", "quality-triage.json");

interface AuditSite {
  id: string;
  name: string;
  slug: string;
  liveUrl: string;
  coverBytes: number;
  coverKB: number;
  coverDomRatio: number;
  coverStd: number;
  coverBad: boolean;
  fullpageBytes: number;
  fullpageKB: number;
  fullOrigHeight: number;
  nBands: number;
  blankBands: number;
  maxConsecBlank: number;
  blankRatio: number;
  fullBad: boolean;
  needsRescue: boolean;
}

interface VisualDefect {
  id: string;
  name: string;
  slot: number;
  sheet: string;
  category: "blank_or_empty" | "modal_blocked" | "error_or_login" | "broken_layout";
  note: string;
}

const VISUAL_REASON_ZH: Record<VisualDefect["category"], string> = {
  blank_or_empty: "首屏白屏/纯底色无主体内容",
  modal_blocked: "弹窗遮挡无法关闭",
  error_or_login: "404/错误/登录墙拦截",
  broken_layout: "页面样式加载损坏",
};

function main() {
  const stage1 = JSON.parse(readFileSync(STAGE1_PATH, "utf8")) as {
    items: Array<{ id: string; name: string; domain: string | null; liveUrl: string | null; status: string }>;
  };
  const s2State = JSON.parse(readFileSync(STAGE2_STATE_PATH, "utf8")) as {
    records: Array<{ id: string; name: string; liveUrl: string; status: string; error?: string }>;
  };
  const auditPre = JSON.parse(readFileSync(AUDIT_PRE_PATH, "utf8")) as { sites: Record<string, AuditSite> };
  const auditPost = JSON.parse(readFileSync(AUDIT_POST_PATH, "utf8")) as { sites: Record<string, AuditSite> };

  const rescueById = new Map<string, any>();
  if (existsSync(RESCUE_STATE_PATH)) {
    const r = JSON.parse(readFileSync(RESCUE_STATE_PATH, "utf8")) as { records?: any[] };
    for (const rec of r.records || []) {
      if (rec?.id) rescueById.set(rec.id, rec);
    }
  }

  const visualById = new Map<string, VisualDefect>();
  if (existsSync(VISUAL_AUDIT_PATH)) {
    const v = JSON.parse(readFileSync(VISUAL_AUDIT_PATH, "utf8")) as {
      byId?: Record<string, VisualDefect>;
    };
    for (const [id, def] of Object.entries(v.byId || {})) {
      visualById.set(id, def);
    }
  }

  const s2ById = new Map(s2State.records.map((r) => [r.id, r]));

  const records: Array<{
    id: string;
    name: string;
    liveUrl: string;
    grade: "A" | "B" | "C";
    disposition: "keep_full" | "keep_cover_only" | "discard";
    useCover: boolean;
    useFullpage: boolean;
    discarded: boolean;
    reason: string;
    visualCategory?: string;
    rescuedCover: boolean;
    rescuedFullpage: boolean;
    coverUpgradedFromBlank: boolean;
    preCoverBad: boolean;
    postCoverBad: boolean;
    preFullBad: boolean;
    postFullBad: boolean;
    preBlankRatio: number;
    postBlankRatio: number;
    fullOrigHeight: number;
  }> = [];

  const excludedStage12: Array<{
    id: string;
    name: string;
    liveUrl: string;
    stage: "stage1_bot" | "stage1_dead" | "stage2_gated" | "stage2_dead" | "stage2_failed";
    reason: string;
  }> = [];

  for (const item of stage1.items) {
    const s2 = s2ById.get(item.id);
    if (!s2 || s2.status !== "done") {
      let stage: "stage1_bot" | "stage1_dead" | "stage2_gated" | "stage2_dead" | "stage2_failed" = "stage1_dead";
      let reason = item.status === "bot_challenge" ? "Stage 1 反爬挑战" : "Stage 1 域名失效/不可达";
      if (item.status === "bot_challenge") {
        stage = "stage1_bot";
      } else if (s2) {
        if (s2.status === "gated_skip") {
          stage = "stage2_gated";
          reason = `Stage 2 反爬拦截 (${s2.error || "gated"})`;
        } else if (s2.status === "dead_browser") {
          stage = "stage2_dead";
          reason = `Stage 2 页面错误 (${s2.error || "http_err"})`;
        } else {
          stage = "stage2_failed";
          reason = `Stage 2 抓取失败 (${s2.error || "network"})`;
        }
      }
      excludedStage12.push({
        id: item.id,
        name: item.name,
        liveUrl: s2?.liveUrl || item.liveUrl || "",
        stage,
        reason,
      });
      continue;
    }

    const post = auditPost.sites[item.id];
    const pre = auditPre.sites[item.id] || post;
    if (!post) continue;

    const rescue = rescueById.get(item.id);
    const vDef = visualById.get(item.id);

    const rescuedCover = Boolean(rescue?.coverReplaced);
    const rescuedFullpage = Boolean(rescue?.fullpageReplaced);
    const pixelCoverTrulyBlank = Boolean(post.coverDomRatio >= 0.985 && post.coverStd < 5.0);
    const coverUpgradedFromBlank = Boolean(
      pre.coverBad && !pixelCoverTrulyBlank && !vDef && rescuedCover,
    );

    let grade: "A" | "B" | "C" = "A";
    let disposition: "keep_full" | "keep_cover_only" | "discard" = "keep_full";
    let useCover = true;
    let useFullpage = true;
    let discarded = false;
    let reason = "首屏与全站长图均完整清晰";

    if (rescue?.status === "gated_skip") {
      grade = "C";
      disposition = "discard";
      useCover = false;
      useFullpage = false;
      discarded = true;
      reason = "反爬拦截 (Cloudflare/Checkpoint)";
    } else if (vDef) {
      grade = "C";
      disposition = "discard";
      useCover = false;
      useFullpage = false;
      discarded = true;
      const baseMsg = VISUAL_REASON_ZH[vDef.category] || "视觉质检未通过";
      reason = vDef.note ? `${baseMsg}: ${vDef.note}` : baseMsg;
    } else if (pixelCoverTrulyBlank) {
      grade = "C";
      disposition = "discard";
      useCover = false;
      useFullpage = false;
      discarded = true;
      reason =
        post.coverKB < 8
          ? `首屏极小/无内容 (${post.coverKB}KB)`
          : `首屏纯色/空白 (占比 ${(post.coverDomRatio * 100).toFixed(1)}%, std=${post.coverStd})`;
    } else if (post.fullBad || post.fullOrigHeight < 1100) {
      grade = "B";
      disposition = "keep_cover_only";
      useCover = true;
      useFullpage = false;
      discarded = false;
      reason =
        post.fullOrigHeight < 1100
          ? `单屏站点/无有效长图 (高 ${post.fullOrigHeight}px)，导入仅保留首屏封面`
          : `全站长图含大面积动效空白 (空白占比 ${Math.round(post.blankRatio * 100)}%, 连续 ${post.maxConsecBlank} 屏)，导入时剔除长图仅保留封面`;
    }

    records.push({
      id: item.id,
      name: item.name,
      liveUrl: post.liveUrl,
      grade,
      disposition,
      useCover,
      useFullpage,
      discarded,
      reason,
      visualCategory: vDef?.category,
      rescuedCover,
      rescuedFullpage,
      coverUpgradedFromBlank,
      preCoverBad: Boolean(pre.coverBad),
      postCoverBad: Boolean(post.coverBad),
      preFullBad: Boolean(pre.fullBad),
      postFullBad: Boolean(post.fullBad),
      preBlankRatio: pre.blankRatio,
      postBlankRatio: post.blankRatio,
      fullOrigHeight: post.fullOrigHeight,
    });
  }

  const gradeA = records.filter((r) => r.grade === "A");
  const gradeB = records.filter((r) => r.grade === "B");
  const gradeC = records.filter((r) => r.grade === "C");
  const rescuedAny = records.filter((r) => r.rescuedCover || r.rescuedFullpage);
  const coverUpgradedIds = records.filter((r) => r.coverUpgradedFromBlank && !r.discarded).map((r) => r.id);

  const payload = {
    summary: {
      stage1Total: stage1.items.length,
      stage2Done: records.length,
      excludedStage12Count: excludedStage12.length,
      gradeACount: gradeA.length,
      gradeBCount: gradeB.length,
      usableCount: gradeA.length + gradeB.length,
      gradeCCount: gradeC.length,
      rescuedAnyCount: rescuedAny.length,
      rescuedCoverCount: records.filter((r) => r.rescuedCover).length,
      rescuedFullpageCount: records.filter((r) => r.rescuedFullpage).length,
      coverUpgradedFromBlankCount: coverUpgradedIds.length,
      updatedAt: new Date().toISOString(),
    },
    coverUpgradedFromBlankIds: coverUpgradedIds,
    records,
    excludedStage12,
  };

  const tmp = `${OUT_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2));
  renameSync(tmp, OUT_PATH);

  console.log("=== QUALITY TRIAGE SUMMARY ===");
  console.log(JSON.stringify(payload.summary, null, 2));
}

main();
