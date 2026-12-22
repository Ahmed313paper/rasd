export interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  body?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

export type SemVerTuple = [number, number, number];

/**
 * Extracts a normalized [major, minor, patch] SemVer tuple from flexible tag or
 * release names such as "rasd-v1.0", "rasd-v1.0.1", "rasid-v1.2.0", "v2.0.0", or "1.4".
 */
export function parseSemVer(raw: string | null | undefined): SemVerTuple | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;

  // Prefer version following a "v" prefix (e.g. rasd-v1.0.1, v2.0), else first numeric X.Y(.Z)
  const vMatch = cleaned.match(/v(\d+)(?:\.(\d+))?(?:\.(\d+))?/i);
  const match = vMatch ?? cleaned.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;

  const major = Number.parseInt(match[1], 10);
  const minor = match[2] !== undefined ? Number.parseInt(match[2], 10) : 0;
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;

  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) {
    return null;
  }
  return [major, minor, patch];
}

export function normalizeVersionString(raw: string | null | undefined, fallback = '1.0.0'): string {
  const tuple = parseSemVer(raw);
  if (!tuple) return fallback;
  return `${tuple[0]}.${tuple[1]}.${tuple[2]}`;
}

/**
 * Compares two version strings numerically.
 * Returns 1 if a > b, -1 if a < b, 0 if equal (or unparseable).
 */
export function compareSemVer(a: string | null | undefined, b: string | null | undefined): number {
  const va = parseSemVer(a);
  const vb = parseSemVer(b);
  if (!va || !vb) return 0;

  for (let i = 0; i < 3; i += 1) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string | null | undefined, current: string | null | undefined): boolean {
  return compareSemVer(candidate, current) > 0;
}

/**
 * Deterministic monotonic Android versionCode: MAJOR * 10000 + MINOR * 100 + PATCH.
 */
export function computeVersionCode(raw: string | null | undefined): number {
  const tuple = parseSemVer(raw);
  if (!tuple) return 10000;
  return tuple[0] * 10000 + tuple[1] * 100 + tuple[2];
}

export function extractApkDownloadUrl(
  release: GitHubReleasePayload,
  fallbackUrl: string
): { url: string; isDirectApk: boolean } {
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const apkAsset = assets.find(
    (a) =>
      typeof a.browser_download_url === 'string' &&
      a.browser_download_url.length > 0 &&
      (a.name?.toLowerCase().endsWith('.apk') || a.browser_download_url.toLowerCase().endsWith('.apk'))
  );

  if (apkAsset?.browser_download_url) {
    return { url: apkAsset.browser_download_url, isDirectApk: true };
  }

  return {
    url: release.html_url || fallbackUrl,
    isDirectApk: false,
  };
}
