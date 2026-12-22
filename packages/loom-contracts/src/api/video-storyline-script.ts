import type { VideoStorylineProject } from "./video-storyline.js";

export interface ParsedScriptShot {
  readonly index: number;
  readonly code: string;
  readonly beatLabel: string;
  readonly durationSec?: number;
  readonly story: string;
  readonly subtitle: string;
  readonly nextFlow: string;
}

const HEADING_SHOT_RE =
  /^#{2,4}\s*(?:(?:镜头|分镜|第|Shot|Scene)\s*)?(\d{1,2})\s*(?:幕|镜)?\s*(?:[·•:：\-—.|]\s*)?(.*)$/i;

const LIST_SHOT_RE =
  /^\d{1,2}\.\s*\*{0,2}\s*(?:(?:镜头|分镜|Shot|Scene)\s*)?(\d{1,2})\s*(?:幕|镜)?\s*(?:[·•:：\-—.|]\s*)?(.*?)\*{0,2}\s*$/i;

const DURATION_RE = /[（(]\s*(\d+(?:\.\d+)?)\s*(?:s|sec|秒)(?:[^)）]*)[)）]/i;

const SUBTITLE_LINE_RE =
  /^(?:[-*]\s*)?(?:\*{0,2})(?:旁白|字幕|台词|口播|旁白\/字幕|Voiceover|Subtitle|VO)(?:\*{0,2})\s*[:：]\s*(.+)$/i;

const TRANSITION_LINE_RE =
  /^(?:[-*]\s*)?(?:\*{0,2})(?:过渡|转场|衔接|下一镜|下一帧|Transition|Next(?:\s+shot)?)(?:\*{0,2})\s*[:：]\s*(.+)$/i;

const STORY_LABEL_RE =
  /^(?:[-*]\s*)?(?:\*{0,2})(?:画面故事|画面|故事|内容|景别|Story|Visual)(?:\*{0,2})\s*[:：]\s*(.+)$/i;

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("「") && trimmed.endsWith("」")) ||
    (trimmed.startsWith("“") && trimmed.endsWith("”")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function cleanBeatLabel(rawHeadingRest: string): { beatLabel: string; durationSec?: number } {
  const cleaned = rawHeadingRest.replace(/\*{1,2}/g, "").trim();
  let durationSec: number | undefined;
  const durMatch = DURATION_RE.exec(cleaned);
  if (durMatch) {
    const parsed = Number.parseFloat(durMatch[1] ?? "");
    if (Number.isFinite(parsed) && parsed >= 0.4 && parsed <= 120) {
      durationSec = Math.round(parsed * 100) / 100;
    }
  }
  const withoutParens = cleaned
    .replace(/[（(][^()（）]*[)）]/g, "")
    .replace(/^(?:[\s·•:：—.|]+|-\s+)|(?:[\s·•:：—.|]+|\s+-)$/g, "")
    .trim();
  return {
    beatLabel: withoutParens,
    ...(durationSec !== undefined ? { durationSec } : {}),
  };
}

/**
 * Parses a structured video script Markdown card into ordered per-shot entries.
 * Accepts both heading style (`## 镜头 01 · 标题（3.0s）`) and numbered list style
 * (`1. **01 · 标题（3.0s）**`) so human-written and AI-authored scripts both sync cleanly.
 */
export function parseShotScriptMarkdown(markdown: string): ParsedScriptShot[] {
  if (!markdown?.trim()) return [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  type RawBucket = {
    codeNum: number;
    code: string;
    beatLabel: string;
    durationSec?: number;
    bodyLines: string[];
  };

  const buckets: RawBucket[] = [];
  let current: RawBucket | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const headingMatch = HEADING_SHOT_RE.exec(trimmed);
    const listMatch = !headingMatch ? LIST_SHOT_RE.exec(trimmed) : null;
    const match = headingMatch ?? listMatch;

    if (match) {
      const codeNum = Number.parseInt(match[1] ?? "", 10);
      if (Number.isFinite(codeNum) && codeNum >= 1 && codeNum <= 99) {
        const { beatLabel, durationSec } = cleanBeatLabel(match[2] ?? "");
        current = {
          codeNum,
          code: String(codeNum).padStart(2, "0"),
          beatLabel: beatLabel || `镜头 ${String(codeNum).padStart(2, "0")}`,
          ...(durationSec !== undefined ? { durationSec } : {}),
          bodyLines: [],
        };
        buckets.push(current);
        continue;
      }
    }

    if (current) {
      // Stop collecting if a new top-level non-shot section starts (e.g. `## 备注`).
      if (/^#{1,2}\s+/.test(trimmed)) {
        current = null;
        continue;
      }
      current.bodyLines.push(trimmed);
    }
  }

  return buckets.map((bucket, idx) => {
    const storyParts: string[] = [];
    let subtitle = "";
    let nextFlow = "";

    for (const line of bucket.bodyLines) {
      if (!line) continue;
      const subMatch = SUBTITLE_LINE_RE.exec(line);
      if (subMatch) {
        subtitle = stripOuterQuotes(subMatch[1] ?? "");
        continue;
      }
      const transMatch = TRANSITION_LINE_RE.exec(line);
      if (transMatch) {
        nextFlow = stripOuterQuotes(transMatch[1] ?? "");
        continue;
      }
      const storyMatch = STORY_LABEL_RE.exec(line);
      if (storyMatch) {
        storyParts.push((storyMatch[1] ?? "").trim());
        continue;
      }
      // Strip leading bullet markers from ordinary prose lines.
      const plain = line.replace(/^[-*]\s+/, "").trim();
      if (plain) storyParts.push(plain);
    }

    return {
      index: idx,
      code: bucket.code,
      beatLabel: bucket.beatLabel,
      ...(bucket.durationSec !== undefined ? { durationSec: bucket.durationSec } : {}),
      story: storyParts.join("\n").trim(),
      subtitle,
      nextFlow,
    };
  });
}

function formatDurationBadge(seconds: number): string {
  const rounded = Math.round(Math.max(0.4, seconds) * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded.toFixed(1)}s` : `${rounded}s`;
}

/**
 * Serializes a VideoStorylineProject into canonical human-readable Markdown so edits
 * made inside Timeline Detail Mode write back cleanly to the linked canvas Script card.
 */
export function serializeStorylineToScriptMarkdown(
  project: Pick<VideoStorylineProject, "title" | "segments" | "music">,
): string {
  const title = project.title?.trim() || "视频脚本";
  const lines: string[] = [`# ${title}`];

  const metaParts: string[] = [];
  const totalSec = project.segments.reduce((sum, seg) => sum + Math.max(0, seg.durationSec), 0);
  if (totalSec > 0) metaParts.push(`总时长：${formatDurationBadge(totalSec)}`);
  if (project.music?.bpm) {
    metaParts.push(`节奏：${Math.round(project.music.bpm)} BPM`);
  }
  if (project.music?.name?.trim()) {
    metaParts.push(`配乐：${project.music.name.trim()}`);
  }
  if (metaParts.length > 0) {
    lines.push("", metaParts.join(" · "));
  }

  for (let i = 0; i < project.segments.length; i += 1) {
    const seg = project.segments[i]!;
    const code = seg.code?.trim() || String(i + 1).padStart(2, "0");
    const label = seg.beatLabel?.trim() || `镜头 ${code}`;
    lines.push("", `## 镜头 ${code} · ${label}（${formatDurationBadge(seg.durationSec)}）`);
    if (seg.story?.trim()) {
      lines.push(seg.story.trim());
    }
    if (seg.subtitle?.trim()) {
      lines.push(`旁白：${seg.subtitle.trim()}`);
    }
    if (seg.nextFlow?.trim()) {
      lines.push(`过渡：${seg.nextFlow.trim()}`);
    }
  }

  return `${lines.join("\n").trim()}\n`;
}
