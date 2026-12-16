export interface CommunityLinksConfig {
  readonly githubRepo: string;
  readonly githubUrl: string;
  readonly releasesUrl: string;
  readonly feedbackUrl: string;
  readonly xUrl: string;
  readonly licenseLabel: string;
  /** Primary hot-swappable QR image URL (R2 CDN) for the expandable WeChat panel. */
  readonly wechatQrImageUrl: string | null;
  /** Bundled local fallback QR image used when the CDN is unreachable. */
  readonly wechatQrFallbackUrl?: string | null;
}

const DEFAULT_GITHUB_REPO = "zhu482/designpod";
const GITHUB_BASE_URL = `https://github.com/${DEFAULT_GITHUB_REPO}`;
const STAR_CACHE_STORAGE_KEY = "designpod:community:github-stars-v1";
const STAR_CACHE_TTL_MS = 30 * 60_000;

export const COMMUNITY_LINKS: CommunityLinksConfig = {
  githubRepo: DEFAULT_GITHUB_REPO,
  githubUrl: GITHUB_BASE_URL,
  releasesUrl: `${GITHUB_BASE_URL}/releases`,
  feedbackUrl: `${GITHUB_BASE_URL}/issues`,
  xUrl: "https://x.com/bezier_zhu",
  licenseLabel: "Apache 2.0",
  wechatQrImageUrl: "https://assets.bezier.top/community/wechat-official-qr.jpg",
  wechatQrFallbackUrl: "/community/wechat-official-qr.jpg",
};

interface CachedStarCount {
  repo: string;
  count: number;
  cachedAt: number;
}

function readCachedStarCount(repo: string): CachedStarCount | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STAR_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "repo" in parsed &&
      "count" in parsed &&
      "cachedAt" in parsed &&
      parsed.repo === repo &&
      typeof parsed.count === "number" &&
      Number.isFinite(parsed.count) &&
      parsed.count >= 0 &&
      typeof parsed.cachedAt === "number"
    ) {
      return { repo, count: Math.floor(parsed.count), cachedAt: parsed.cachedAt };
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedStarCount(repo: string, count: number): void {
  if (typeof window === "undefined") return;
  try {
    const entry: CachedStarCount = { repo, count, cachedAt: Date.now() };
    window.localStorage.setItem(STAR_CACHE_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export async function fetchGitHubStarCount(
  repo: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const cached = readCachedStarCount(repo);
  if (cached && Date.now() - cached.cachedAt < STAR_CACHE_TTL_MS) {
    return cached.count;
  }
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: { Accept: "application/vnd.github+json" },
      signal,
    });
    if (!response.ok) return cached?.count ?? null;
    const payload: unknown = await response.json();
    if (
      typeof payload === "object" &&
      payload !== null &&
      "stargazers_count" in payload &&
      typeof payload.stargazers_count === "number" &&
      Number.isFinite(payload.stargazers_count) &&
      payload.stargazers_count >= 0
    ) {
      const count = Math.floor(payload.stargazers_count);
      writeCachedStarCount(repo, count);
      return count;
    }
    return cached?.count ?? null;
  } catch {
    return cached?.count ?? null;
  }
}
