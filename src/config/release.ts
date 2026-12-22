import type { ReleaseInfo } from '../types/rasid';
import {
  extractApkDownloadUrl,
  isNewerVersion,
  normalizeVersionString,
  parseSemVer,
  type GitHubReleasePayload,
} from '../utils/versionCompare';

/**
 * GitHub-only distribution & release configuration for راصد — RASID.
 * No Vercel hosting is used — APKs are built and distributed strictly via
 * GitHub Actions & GitHub Releases.
 *
 * Set `VITE_GITHUB_REPO` in your local `.env` or GitHub Repository Variables
 * before cutting a release (format: "owner/repo").
 */
const DEFAULT_PLACEHOLDER_REPO = 'OWNER/rasid';
const DEFAULT_GITHUB_REPO = 'Ahmed313paper/rasd';

const envRepo =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env !== 'undefined' &&
  typeof import.meta.env.VITE_GITHUB_REPO === 'string' &&
  import.meta.env.VITE_GITHUB_REPO.trim().length > 0
    ? import.meta.env.VITE_GITHUB_REPO.trim().replace(/^\/+|\/+$/g, '')
    : DEFAULT_GITHUB_REPO;

export const GITHUB_REPO: string = envRepo;
export const IS_REPO_CONFIGURED: boolean =
  GITHUB_REPO !== DEFAULT_PLACEHOLDER_REPO && GITHUB_REPO.includes('/');

export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
export const GITHUB_LATEST_RELEASE_PAGE = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_LIST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`;
export const APP_PACKAGE_ID = 'app.mirva.rasid';
export const APP_VERSION = '1.0.0';
export const APP_BUILD_SHA: string =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env !== 'undefined' &&
  typeof import.meta.env.VITE_BUILD_SHA === 'string' &&
  import.meta.env.VITE_BUILD_SHA.trim().length > 0
    ? import.meta.env.VITE_BUILD_SHA.trim()
    : 'local';

const RELEASE_CACHE_KEY = 'rasid.v1.releaseCache';
const RELEASE_CACHE_TTL_MS = 90 * 60 * 1000; // 90 minutes to respect GitHub unauthenticated rate limits

interface CachedReleaseEntry {
  checkedAt: number;
  release: ReleaseInfo;
}

function readCachedRelease(currentVersion: string): ReleaseInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedReleaseEntry;
    if (
      !parsed ||
      typeof parsed.checkedAt !== 'number' ||
      !parsed.release ||
      Date.now() - parsed.checkedAt > RELEASE_CACHE_TTL_MS
    ) {
      return null;
    }
    const normalizedCurrent = normalizeVersionString(currentVersion, APP_VERSION);
    return {
      ...parsed.release,
      currentVersion: normalizedCurrent,
      hasUpdate: isNewerVersion(parsed.release.latestVersion, normalizedCurrent),
    };
  } catch {
    return null;
  }
}

function writeCachedRelease(release: ReleaseInfo): void {
  if (typeof window === 'undefined') return;
  try {
    const entry: CachedReleaseEntry = { checkedAt: Date.now(), release };
    window.localStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage quota errors
  }
}

async function fetchLatestStableReleasePayload(): Promise<GitHubReleasePayload | null> {
  const headers = { Accept: 'application/vnd.github+json' };

  try {
    const latestRes = await fetch(GITHUB_RELEASES_API, { headers });
    if (latestRes.ok) {
      const payload = (await latestRes.json()) as GitHubReleasePayload;
      if (payload && !payload.draft && !payload.prerelease) {
        return payload;
      }
    }
  } catch {
    // Fall through to releases list fallback
  }

  try {
    const listRes = await fetch(GITHUB_RELEASES_LIST_API, { headers });
    if (!listRes.ok) return null;
    const list = (await listRes.json()) as GitHubReleasePayload[];
    if (!Array.isArray(list)) return null;
    return list.find((r) => r && !r.draft && !r.prerelease) ?? null;
  } catch {
    return null;
  }
}

export async function checkLatestGitHubRelease(options: {
  currentVersion: string;
  force?: boolean;
}): Promise<ReleaseInfo> {
  const currentNormalized = normalizeVersionString(options.currentVersion, APP_VERSION);

  if (!options.force) {
    const cached = readCachedRelease(currentNormalized);
    if (cached) return cached;
  }

  const fallbackInfo: ReleaseInfo = {
    currentVersion: currentNormalized,
    latestVersion: currentNormalized,
    tagName: `v${currentNormalized}`,
    hasUpdate: false,
    publishedAt: new Date().toISOString(),
    notesAr: 'أنت تستخدم أحدث إصدار متاح من راصد عبر GitHub Releases.',
    notesEn: 'You are running the latest available RASID release on GitHub Releases.',
    downloadUrl: GITHUB_LATEST_RELEASE_PAGE,
    isDirectApk: false,
    releasePageUrl: GITHUB_LATEST_RELEASE_PAGE,
  };

  if (!IS_REPO_CONFIGURED || typeof fetch === 'undefined') {
    return fallbackInfo;
  }

  const payload = await fetchLatestStableReleasePayload();
  if (!payload) {
    return fallbackInfo;
  }

  const rawTag = (payload.tag_name ?? '').trim();
  const rawName = (payload.name ?? '').trim();
  const versionSource = parseSemVer(rawTag) ? rawTag : rawName || rawTag;
  const latestNormalized = normalizeVersionString(versionSource, currentNormalized);
  const tagName = rawTag || rawName || `v${latestNormalized}`;
  const hasUpdate = isNewerVersion(latestNormalized, currentNormalized);
  const { url: downloadUrl, isDirectApk } = extractApkDownloadUrl(payload, GITHUB_LATEST_RELEASE_PAGE);
  const bodySnippet = (payload.body ?? '').trim().slice(0, 280);

  const info: ReleaseInfo = {
    currentVersion: currentNormalized,
    latestVersion: latestNormalized,
    tagName,
    hasUpdate,
    publishedAt: payload.published_at ?? new Date().toISOString(),
    notesAr:
      bodySnippet ||
      (hasUpdate
        ? `يتوفر إصدار جديد (${tagName}) جاهز للتثبيت المباشر على أندرويد.`
        : 'أنت تستخدم أحدث إصدار من راصد.'),
    notesEn:
      bodySnippet ||
      (hasUpdate
        ? `New release ${tagName} is ready to install on Android.`
        : 'You are on the latest RASID release.'),
    downloadUrl,
    isDirectApk,
    releasePageUrl: payload.html_url || GITHUB_LATEST_RELEASE_PAGE,
  };

  writeCachedRelease(info);
  return info;
}
