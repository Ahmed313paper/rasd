import type { PlatformKind } from '../types/rasid';

export interface SanitizedLinkResult {
  originalUrl: string;
  cleanUrl: string;
  isValid: boolean;
  removedTrackers: string[];
  platform: PlatformKind;
  videoId: string | null;
}

const EXACT_TRACKING_PARAMS = new Set([
  'si',
  'igsh',
  'igshid',
  'fbclid',
  'feature',
  'pp',
  'ref',
  'ref_src',
  'ref_url',
  's',
  't',
  'gclid',
  'mc_cid',
  'mc_eid',
  'yclid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'spm',
  'share_id',
  'sender_device',
  'sender_web_id',
]);

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower.startsWith('utm_')) return true;
  if (lower.startsWith('fb_')) return true;
  return EXACT_TRACKING_PARAMS.has(lower);
}

export function detectPlatform(hostname: string): PlatformKind {
  const host = hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be' || host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    return 'youtube';
  }
  if (host.endsWith('instagram.com') || host === 'instagr.am') {
    return 'instagram';
  }
  if (host.endsWith('facebook.com') || host === 'fb.watch' || host.endsWith('fb.com')) {
    return 'facebook';
  }
  if (host.endsWith('tiktok.com')) {
    return 'tiktok';
  }
  if (host === 'x.com' || host.endsWith('twitter.com') || host === 't.co') {
    return 'x';
  }
  return 'other';
}

export function extractVideoId(url: URL, platform: PlatformKind): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const parts = url.pathname.split('/').filter(Boolean);

  if (platform === 'youtube') {
    if (host === 'youtu.be' && parts[0]) {
      return `yt_${parts[0]}`;
    }
    const v = url.searchParams.get('v');
    if (v) return `yt_${v}`;
    if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
      return `yt_${parts[1]}`;
    }
  }

  if (platform === 'instagram') {
    if ((parts[0] === 'reel' || parts[0] === 'reels' || parts[0] === 'p' || parts[0] === 'tv') && parts[1]) {
      return `ig_${parts[1]}`;
    }
  }

  if (platform === 'tiktok') {
    const videoIdx = parts.indexOf('video');
    if (videoIdx >= 0 && parts[videoIdx + 1]) {
      return `tt_${parts[videoIdx + 1]}`;
    }
  }

  if (platform === 'facebook') {
    const v = url.searchParams.get('v');
    if (v) return `fb_${v}`;
    if (parts[0] === 'reel' && parts[1]) return `fb_${parts[1]}`;
    if (parts[0]) return `fb_${parts[parts.length - 1]}`;
  }

  if (platform === 'x') {
    const statusIdx = parts.indexOf('status');
    if (statusIdx >= 0 && parts[statusIdx + 1]) {
      return `x_${parts[statusIdx + 1]}`;
    }
  }

  return null;
}

/**
 * Cleans tracking parameters (si, igsh, igshid, fbclid, utm_*, feature, etc.)
 * from shared URLs while preserving canonical media identifiers.
 */
export function sanitizeLink(rawInput: string): SanitizedLinkResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      originalUrl: rawInput,
      cleanUrl: '',
      isValid: false,
      removedTrackers: [],
      platform: 'other',
      videoId: null,
    };
  }

  // Extract first http(s) URL if the user pasted a share snippet containing extra text
  const urlMatch = trimmed.match(/https?:\/\/[^\s<>'"]+/i);
  const candidate = urlMatch ? urlMatch[0] : /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmed) ? `https://${trimmed}` : trimmed;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Unsupported protocol');
    }
  } catch {
    return {
      originalUrl: rawInput,
      cleanUrl: trimmed,
      isValid: false,
      removedTrackers: [],
      platform: 'other',
      videoId: null,
    };
  }

  const platform = detectPlatform(parsed.hostname);
  const removedTrackers: string[] = [];

  // Instagram rotates random 4-letter query params (?jplx=, ?hvrq=, etc.):
  // for /reel/, /reels/, /p/, and /tv/ URLs, strip ALL query params to canonical form.
  if (platform === 'instagram') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    const kind = parts[0]?.toLowerCase();
    const code = parts[1];
    if ((kind === 'reel' || kind === 'reels' || kind === 'p' || kind === 'tv') && code) {
      for (const [key] of parsed.searchParams.entries()) {
        if (!removedTrackers.includes(key)) {
          removedTrackers.push(key);
        }
      }
      const canonicalKind = kind === 'reels' ? 'reel' : kind;
      return {
        originalUrl: trimmed,
        cleanUrl: `https://www.instagram.com/${canonicalKind}/${code}/`,
        isValid: true,
        removedTrackers,
        platform,
        videoId: `ig_${code}`,
      };
    }
  }

  const keysToDelete: string[] = [];

  for (const [key] of parsed.searchParams.entries()) {
    if (isTrackingParam(key)) {
      keysToDelete.push(key);
      if (!removedTrackers.includes(key)) {
        removedTrackers.push(key);
      }
    }
  }

  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  // Keep timestamp only on clean check; strip fragment clutter if empty
  if (parsed.hash === '#') {
    parsed.hash = '';
  }

  const videoId = extractVideoId(parsed, platform);
  const cleanUrl = parsed.toString().replace(/\?$/, '');

  return {
    originalUrl: trimmed,
    cleanUrl,
    isValid: true,
    removedTrackers,
    platform,
    videoId,
  };
}

/**
 * Normalizes YouTube Shorts / youtu.be / mobile Shorts URLs into canonical watch?v=<ID>.
 */
export function normalizeYouTubeWatchUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        return `https://www.youtube.com/watch?v=${id}`;
      }
    }
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) {
        return `https://www.youtube.com/watch?v=${v}`;
      }
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1] && /^[A-Za-z0-9_-]{11}$/.test(parts[1])) {
        return `https://www.youtube.com/watch?v=${parts[1]}`;
      }
    }
  } catch {
    // keep rawUrl if not parseable
  }
  return rawUrl;
}
