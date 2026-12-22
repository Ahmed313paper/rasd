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

  const lower = html.toLowerCase();
  const hasMediaHint =
    html.includes('video_url') ||
    html.includes('<video') ||
    html.includes('og:video') ||
    html.includes('edge_sidecar_to_children') ||
    html.includes('display_url');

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
    html.match(/"edge_media_to_caption"\s*:\s*\{\s*"edges"\s*:\s*\[\s*\{\s*"node"\s*:\s*\{\s*"text"\s*:\s*"([^"]+)"/) ??
    html.match(/class="Caption"[^>]*>([\s\S]*?)<\/div>/i);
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
    html.match(/"username"\s*:\s*"([^"]+)"/) ??
    html.match(/class="UsernameText"[^>]*>([^<]+)</i);
  const author = authorMatch?.[1]?.trim();

  // Dimensions
  const widthMatch = html.match(/"dimensions"\s*:\s*\{\s*"height"\s*:\s*(\d+)\s*,\s*"width"\s*:\s*(\d+)/);
  const width = widthMatch ? Number.parseInt(widthMatch[2], 10) : undefined;
  const height = widthMatch ? Number.parseInt(widthMatch[1], 10) : undefined;

  // Video URL from JSON or HTML fallbacks
  const videoJsonMatch = html.match(/"video_url"\s*:\s*"(https?:[^"]+)"/);
  const videoTagMatch = html.match(/<video[^>]+src="(https?:[^"]+)"/i);
  const ogVideoMatch = html.match(/property="og:video(?::secure_url)?"[^>]+content="(https?:[^"]+)"/i);
  const rawVideo = videoJsonMatch?.[1] ?? videoTagMatch?.[1] ?? ogVideoMatch?.[1];
  const videoUrl = rawVideo ? unescapeEmbedUrl(rawVideo) : undefined;

  // Thumbnail / display_url
  const thumbJsonMatch = html.match(/"display_url"\s*:\s*"(https?:[^"]+)"/);
  const ogImageMatch = html.match(/property="og:image"[^>]+content="(https?:[^"]+)"/i);
  const rawThumb = thumbJsonMatch?.[1] ?? ogImageMatch?.[1];
  const thumbnailUrl = rawThumb ? unescapeEmbedUrl(rawThumb) : undefined;

  // Carousel slides (edge_sidecar_to_children)
  const slides: InstagramEmbedSlide[] = [];
  if (html.includes('edge_sidecar_to_children')) {
    const nodeRegex = /"is_video"\s*:\s*(true|false)[\s\S]{0,600}?"display_url"\s*:\s*"(https?:[^"]+)"(?:[\s\S]{0,400}?"video_url"\s*:\s*"(https?:[^"]+)")?/g;
    let m: RegExpExecArray | null;
    while ((m = nodeRegex.exec(html)) !== null) {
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
