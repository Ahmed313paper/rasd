/**
 * Pure parser for Instagram /embed/captioned/ HTML & embedded JSON payloads.
 * Mirrored 1:1 in Kotlin (InstagramEmbedExtractor.kt) and covered by unit tests.
 */

export interface InstagramEmbedSlide {
  kind: 'video' | 'photo';
  url: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
}

export interface InstagramEmbedParseResult {
  status: 'ok' | 'private_or_login' | 'not_found';
  title?: string;
  author?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  width?: number;
  height?: number;
  slides: InstagramEmbedSlide[];
}

export function unescapeEmbedUrl(raw: string): string {
  return raw
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .trim();
}

export function parseInstagramEmbedHtml(html: string): InstagramEmbedParseResult {
  if (!html || !html.trim()) {
    return { status: 'not_found', slides: [] };
  }

  // Normalize multi-level escaped JSON (\" -> ", \\/ -> /) so stringified JSON payloads match cleanly
  const norm = html
    .replace(/\\"/g, '"')
    .replace(/\\\\\//g, '/')
    .replace(/\\\//g, '/');

  const lower = norm.toLowerCase();
  const hasMediaHint =
    norm.includes('video_url') ||
    norm.includes('video_versions') ||
    norm.includes('playback_url') ||
    norm.includes('<video') ||
    norm.includes('og:video') ||
    norm.includes('edge_sidecar_to_children') ||
    norm.includes('carousel_media') ||
    norm.includes('display_url');

  if (
    !hasMediaHint &&
    (lower.includes('this account is private') ||
      lower.includes('watch on instagram') ||
      lower.includes('log in to instagram') ||
      lower.includes('brokenlink'))
  ) {
    return { status: 'private_or_login', slides: [] };
  }

  // Extract caption/title
  const captionMatch =
    norm.match(/"edge_media_to_caption"\s*:\s*\{\s*"edges"\s*:\s*\[\s*\{\s*"node"\s*:\s*\{\s*"text"\s*:\s*"([^"]+)"/) ??
    norm.match(/class="Caption"[^>]*>([\s\S]*?)<\/div>/i);
  const rawCaption = captionMatch?.[1]
    ? captionMatch[1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/\\n/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim()
    : '';

  const authorMatch =
    norm.match(/"username"\s*:\s*"([^"]+)"/) ??
    norm.match(/class="UsernameText"[^>]*>([^<]+)</i);
  const author = authorMatch?.[1]?.trim();

  // Dimensions
  const widthMatch = norm.match(/"dimensions"\s*:\s*\{\s*"height"\s*:\s*(\d+)\s*,\s*"width"\s*:\s*(\d+)/);
  const width = widthMatch ? Number.parseInt(widthMatch[2], 10) : undefined;
  const height = widthMatch ? Number.parseInt(widthMatch[1], 10) : undefined;

  // Video URL from JSON (video_url / playback_url / contentUrl / video_versions) or HTML fallbacks
  const videoJsonMatch =
    norm.match(/"video_url"\s*:\s*"(https?:[^"]+)"/) ??
    norm.match(/"playback_url"\s*:\s*"(https?:[^"]+)"/) ??
    norm.match(/"contentUrl"\s*:\s*"(https?:[^"]+)"/) ??
    norm.match(/"video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"(https?:[^"]+)"/);
  const videoTagMatch = norm.match(/<video[^>]+src="(https?:[^"]+)"/i);
  const ogVideoMatch = norm.match(/property="og:video(?::secure_url)?"[^>]+content="(https?:[^"]+)"/i);
  const rawVideo = videoJsonMatch?.[1] ?? videoTagMatch?.[1] ?? ogVideoMatch?.[1];
  const videoUrl = rawVideo ? unescapeEmbedUrl(rawVideo) : undefined;

  // Thumbnail / display_url
  const thumbJsonMatch =
    norm.match(/"display_url"\s*:\s*"(https?:[^"]+)"/) ??
    norm.match(/"thumbnail_src"\s*:\s*"(https?:[^"]+)"/);
  const ogImageMatch = norm.match(/property="og:image"[^>]+content="(https?:[^"]+)"/i);
  const rawThumb = thumbJsonMatch?.[1] ?? ogImageMatch?.[1];
  const thumbnailUrl = rawThumb ? unescapeEmbedUrl(rawThumb) : undefined;

  // Carousel slides (edge_sidecar_to_children)
  const slides: InstagramEmbedSlide[] = [];
  if (norm.includes('edge_sidecar_to_children')) {
    const nodeRegex = /"is_video"\s*:\s*(true|false)[^}]{0,600}?"display_url"\s*:\s*"(https?:[^"]+)"(?:[^}]{0,400}?"video_url"\s*:\s*"(https?:[^"]+)")?/g;
    let m: RegExpExecArray | null;
    while ((m = nodeRegex.exec(norm)) !== null) {
      const isVid = m[1] === 'true';
      const disp = unescapeEmbedUrl(m[2]);
      const vid = m[3] ? unescapeEmbedUrl(m[3]) : undefined;
      if (isVid && vid) {
        slides.push({ kind: 'video', url: vid, thumbnailUrl: disp });
      } else {
        slides.push({ kind: 'photo', url: disp, thumbnailUrl: disp });
      }
    }
  }

  if (slides.length === 0 && videoUrl) {
    slides.push({ kind: 'video', url: videoUrl, thumbnailUrl, width, height });
  } else if (slides.length === 0 && thumbnailUrl) {
    slides.push({ kind: 'photo', url: thumbnailUrl, thumbnailUrl, width, height });
  }

  if (slides.length === 0) {
    return { status: 'not_found', slides: [] };
  }

  const title =
    rawCaption && !rawCaption.toLowerCase().startsWith('video by ')
      ? rawCaption.slice(0, 96)
      : author
      ? `Instagram · @${author}`
      : 'Instagram Media';

  return {
    status: 'ok',
    title,
    author,
    thumbnailUrl,
    videoUrl,
    width,
    height,
    slides,
  };
}
