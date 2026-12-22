import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeLink, normalizeYouTubeWatchUrl } from './linkSanitizer';
import { parseCaptions, deduplicateRollingCues, convertToCleanLrc, convertToCleanSrt } from './lyricsCleaner';
import {
  computeSelectionActions,
  buildTargetPath,
  formatBytes,
  formatCompactProgress,
  formatDuration,
  formatEta,
  resolveCardMediaStyle,
  resolvePlayerAction,
  validateLocalMediaPath,
} from './selectionLogic';
import {
  compareSemVer,
  computeVersionCode,
  extractApkDownloadUrl,
  isNewerVersion,
  normalizeVersionString,
  parseSemVer,
} from './versionCompare';
import {
  buildFfmpegMuxArgs,
  computeVerticalResolutionTier,
  estimateFileSizeBytes,
  extractUrlFromClipboardText,
  formatEstimatedSize,
  formatResolutionLabel,
  parseCodecLabel,
} from './formatMetadata';
import { parseInstagramEmbedHtml, unescapeEmbedUrl } from './instagramEmbedParser';

test('linkSanitizer removes YouTube and Instagram tracking params while preserving video id', () => {
  const yt = sanitizeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc123&utm_source=share&feature=youtu.be');
  assert.equal(yt.isValid, true);
  assert.equal(yt.platform, 'youtube');
  assert.equal(yt.videoId, 'yt_dQw4w9WgXcQ');
  assert.equal(yt.cleanUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.deepEqual(yt.removedTrackers.sort(), ['feature', 'si', 'utm_source']);

  const ig = sanitizeLink('https://www.instagram.com/reel/C9xYz12345/?igsh=MzRlODBiNWFlZA==&fbclid=IwAR0123');
  assert.equal(ig.isValid, true);
  assert.equal(ig.platform, 'instagram');
  assert.equal(ig.videoId, 'ig_C9xYz12345');
  assert.equal(ig.cleanUrl, 'https://www.instagram.com/reel/C9xYz12345/');
  assert.deepEqual(ig.removedTrackers.sort(), ['fbclid', 'igsh']);

  // Instagram rotating 4-letter query params (?jplx=, ?hvrq=) must ALL be stripped
  const igJplx = sanitizeLink('https://www.instagram.com/reel/DhOB7pQxZzq/?jplx=MXBlMTIzNA==&hvrq=xyz999');
  assert.equal(igJplx.isValid, true);
  assert.equal(igJplx.cleanUrl, 'https://www.instagram.com/reel/DhOB7pQxZzq/');
  assert.deepEqual(igJplx.removedTrackers.sort(), ['hvrq', 'jplx']);

  const igPost = sanitizeLink('https://instagram.com/p/AbCd12345?hvrq=test123');
  assert.equal(igPost.cleanUrl, 'https://www.instagram.com/p/AbCd12345/');
});

test('linkSanitizer extracts URL from share snippet text and rejects invalid input', () => {
  const snippet = sanitizeLink('Check this reel https://youtu.be/AbCdEfGh123?si=9988&utm_medium=social');
  assert.equal(snippet.isValid, true);
  assert.equal(snippet.cleanUrl, 'https://youtu.be/AbCdEfGh123');
  assert.equal(snippet.videoId, 'yt_AbCdEfGh123');

  const invalid = sanitizeLink('not a url at all');
  assert.equal(invalid.isValid, false);
});

test('lyricsCleaner deduplicates rolling YouTube auto-captions and formats clean LRC/SRT', () => {
  const rawVtt = `WEBVTT
Kind: captions
Language: en

00:00:01.000 --> 00:00:02.500
<c>Walking through the</c>

00:00:02.500 --> 00:00:04.200
Walking through the golden desert sky

00:00:04.200 --> 00:00:06.000
golden desert sky before the dawn
`;

  const parsed = parseCaptions(rawVtt);
  assert.equal(parsed.length, 3);

  const deduped = deduplicateRollingCues(parsed);
  assert.equal(deduped.length, 3);
  assert.equal(deduped[0].text, 'Walking through the');
  assert.equal(deduped[1].text, 'golden desert sky');
  assert.equal(deduped[2].text, 'before the dawn');

  const lrc = convertToCleanLrc(rawVtt, { title: 'Golden Horizon', artist: 'MIRVA Session' });
  assert.ok(lrc.includes('[ti:Golden Horizon]'));
  assert.ok(lrc.includes('[00:01.00] Walking through the'));
  assert.ok(lrc.includes('[00:02.50] golden desert sky'));
  assert.ok(lrc.includes('[00:04.20] before the dawn'));

  const srt = convertToCleanSrt(rawVtt);
  assert.ok(srt.includes('00:00:01,000 --> 00:00:02,500'));
  assert.ok(srt.includes('before the dawn'));
});

test('selectionLogic gates pause and resume accurately for active, muxing, paused, failed, completed items', () => {
  const items = [
    { id: '1', status: 'downloading' as const },
    { id: '2', status: 'muxing' as const },
    { id: '3', status: 'paused' as const },
    { id: '4', status: 'failed' as const },
    { id: '5', status: 'completed' as const },
  ];

  // Only muxing selected: cannot pause, cannot resume, can delete
  const onlyMuxing = computeSelectionActions(items, new Set(['2']));
  assert.equal(onlyMuxing.canDelete, true);
  assert.equal(onlyMuxing.canPause, false);
  assert.equal(onlyMuxing.canResume, false);

  // Downloading + paused: both enabled
  const mixed = computeSelectionActions(items, new Set(['1', '3']));
  assert.equal(mixed.count, 2);
  assert.equal(mixed.canPause, true);
  assert.equal(mixed.canResume, true);

  // Only completed: only delete
  const doneOnly = computeSelectionActions(items, new Set(['5']));
  assert.equal(doneOnly.canDelete, true);
  assert.equal(doneOnly.canPause, false);
  assert.equal(doneOnly.canResume, false);

  // Failed enables resume
  const failedOnly = computeSelectionActions(items, new Set(['4']));
  assert.equal(failedOnly.canResume, true);
  assert.equal(failedOnly.canPause, false);

  // Empty selection
  const empty = computeSelectionActions(items, new Set());
  assert.equal(empty.count, 0);
  assert.equal(empty.canDelete, false);
  assert.equal(empty.canPause, false);
  assert.equal(empty.canResume, false);
});

test('selectionLogic helpers build paths and format sizes and durations', () => {
  assert.equal(
    buildTargetPath('/storage/emulated/0/Download/RASID', 'audio', true),
    '/storage/emulated/0/Download/RASID/Audio'
  );
  assert.equal(
    buildTargetPath('/storage/emulated/0/Download/RASID/', 'carousel', true),
    '/storage/emulated/0/Download/RASID/Carousel'
  );
  assert.equal(
    buildTargetPath('/storage/emulated/0/Download/RASID', 'video', false),
    '/storage/emulated/0/Download/RASID'
  );
  assert.equal(formatBytes(1024 * 1024 * 42.5), '42.5 MB');
  assert.equal(formatDuration(185), '03:05');
  assert.equal(formatDuration(3725), '1:02:05');
});

test('versionCompare parses rasd/rasid/v tags, compares SemVer numerically, and computes monotonic versionCode', () => {
  assert.deepEqual(parseSemVer('rasd-v1.0'), [1, 0, 0]);
  assert.deepEqual(parseSemVer('rasd-v1.0.1'), [1, 0, 1]);
  assert.deepEqual(parseSemVer('rasid-v1.1'), [1, 1, 0]);
  assert.deepEqual(parseSemVer('v2.0.0'), [2, 0, 0]);
  assert.equal(normalizeVersionString('rasd-v1.0'), '1.0.0');

  assert.equal(isNewerVersion('rasd-v1.0.1', 'rasd-v1.0'), true);
  assert.equal(isNewerVersion('rasd-v1.1', 'rasd-v1.0.1'), true);
  assert.equal(isNewerVersion('v2.0.0', 'rasd-v1.1'), true);
  assert.equal(compareSemVer('rasd-v1.0', '1.0.0'), 0);
  assert.equal(isNewerVersion('rasd-v1.0', '1.0.0'), false);
  assert.equal(isNewerVersion('rasd-v1.0', '1.0.1'), false);
  assert.equal(isNewerVersion('rasd-v1.0.1', 'v2.0.0'), false);

  assert.equal(computeVersionCode('rasd-v1.0'), 10000);
  assert.equal(computeVersionCode('rasd-v1.0.1'), 10001);
  assert.equal(computeVersionCode('rasd-v1.1'), 10100);
  assert.equal(computeVersionCode('v2.0.0'), 20000);

  const direct = extractApkDownloadUrl(
    {
      html_url: 'https://github.com/Ahmed313paper/rasd/releases/tag/rasd-v1.1',
      assets: [
        { name: 'checksums.txt', browser_download_url: 'https://example.com/checksums.txt' },
        { name: 'rasd-v1.1.apk', browser_download_url: 'https://example.com/rasd-v1.1.apk' },
      ],
    },
    'https://github.com/Ahmed313paper/rasd/releases/latest'
  );
  assert.equal(direct.isDirectApk, true);
  assert.equal(direct.url, 'https://example.com/rasd-v1.1.apk');

  const fallback = extractApkDownloadUrl(
    { html_url: 'https://github.com/Ahmed313paper/rasd/releases/tag/rasd-v1.1', assets: [] },
    'https://github.com/Ahmed313paper/rasd/releases/latest'
  );
  assert.equal(fallback.isDirectApk, false);
  assert.equal(fallback.url, 'https://github.com/Ahmed313paper/rasd/releases/tag/rasd-v1.1');
});

test('formatMetadata normalizes vertical resolutions, real codec labels, 3-tier size estimation, and clipboard URL extraction', () => {
  // Vertical resolution normalization
  assert.equal(computeVerticalResolutionTier(1080, 1920), 1080);
  assert.equal(formatResolutionLabel(1080, 1920), '1080p');
  assert.equal(formatResolutionLabel(720, 1280), '720p');
  assert.equal(formatResolutionLabel(540, 960), '540p');
  assert.equal(formatResolutionLabel(1920, 1080), '1080p');
  assert.equal(formatResolutionLabel(0, 720), '720p');

  // Real codec label parsing
  assert.equal(parseCodecLabel('vp09.00.40.08'), 'VP9');
  assert.equal(parseCodecLabel('avc1.640028'), 'H.264');
  assert.equal(parseCodecLabel('av01.0.08M.08'), 'AV1');
  assert.equal(parseCodecLabel('hev1.1.6.L120.90'), 'HEVC');

  // 3-tier size estimation (never returns 0 MB)
  const tier1 = estimateFileSizeBytes({ fileSize: 10 * 1024 * 1024, audioBytes: 2 * 1024 * 1024 });
  assert.equal(tier1.isApproximate, false);
  assert.equal(formatEstimatedSize(tier1.bytes, tier1.isApproximate, 'ar'), '12.0 MB');

  const tier2 = estimateFileSizeBytes({ fileSizeApprox: 14.2 * 1024 * 1024 });
  assert.equal(tier2.isApproximate, true);
  assert.equal(formatEstimatedSize(tier2.bytes, tier2.isApproximate, 'ar'), '~14.2 MB');

  const tier3 = estimateFileSizeBytes({ tbrKbps: 2000, durationSec: 60 });
  assert.equal(tier3.isApproximate, true);
  assert.equal(tier3.bytes, 15_000_000);
  assert.equal(formatEstimatedSize(tier3.bytes, tier3.isApproximate, 'ar'), '~14.3 MB');

  const tier4 = estimateFileSizeBytes({});
  assert.equal(tier4.bytes, null);
  assert.equal(formatEstimatedSize(tier4.bytes, tier4.isApproximate, 'ar'), 'يُحسب أثناء التحميل');
  assert.equal(formatEstimatedSize(0, false, 'en'), 'Calculating during download');

  // Clipboard URL extraction from Arabic & English share snippets
  assert.equal(
    extractUrlFromClipboardText('شاهد هذا الفيديو الرائع https://youtu.be/RIHM54J6HgM?si=abc123 الآن!'),
    'https://youtu.be/RIHM54J6HgM?si=abc123'
  );
  assert.equal(
    extractUrlFromClipboardText('Check out this reel: https://www.instagram.com/reel/ABC123/?igsh=xyz.'),
    'https://www.instagram.com/reel/ABC123/?igsh=xyz'
  );
  assert.equal(extractUrlFromClipboardText('لا يوجد رابط هنا'), null);
});

test('instagramEmbedParser extracts Reel video URL with unescaping, handles missing size, and detects private/login walls', () => {
  const reelHtml = `
    <html>
      <script>
        window.__additionalDataLoaded('extra', {"gql_data":{"shortcode_media":{
          "dimensions":{"height":1920,"width":1080},
          "owner":{"username":"mirva_studio"},
          "edge_media_to_caption":{"edges":[{"node":{"text":"Desert sunset reel shot in 4K"}}]},
          "display_url":"https:\\/\\/scontent.cdninstagram.com\\/thumb.jpg?oh=1\\u0026oe=2",
          "video_url":"https:\\/\\/scontent.cdninstagram.com\\/v\\/reel.mp4?efg=1\\u0026_nc_ht=scontent&amp;oe=99"
        }}});
      </script>
    </html>
  `;
  const parsed = parseInstagramEmbedHtml(reelHtml);
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.title, 'Desert sunset reel shot in 4K');
  assert.equal(parsed.author, 'mirva_studio');
  assert.equal(parsed.width, 1080);
  assert.equal(parsed.height, 1920);
  assert.equal(
    parsed.videoUrl,
    'https://scontent.cdninstagram.com/v/reel.mp4?efg=1&_nc_ht=scontent&oe=99'
  );
  assert.equal(formatResolutionLabel(parsed.width, parsed.height), '1080p');
  assert.equal(formatEstimatedSize(null, true, 'ar'), 'يُحسب أثناء التحميل');

  const unescaped = unescapeEmbedUrl('https:\\/\\/cdn.example.com\\/a.mp4?x=1\\u0026y=2&amp;z=3');
  assert.equal(unescaped, 'https://cdn.example.com/a.mp4?x=1&y=2&z=3');

  const privateHtml = `<html><body><div>This account is private. Log in to Instagram to see photos and videos.</div></body></html>`;
  const privateRes = parseInstagramEmbedHtml(privateHtml);
  assert.equal(privateRes.status, 'private_or_login');
  assert.equal(privateRes.slides.length, 0);
});

test('selectionLogic formats compact progress, ETA, and resolves distinct Audio/Video/Image card styles', () => {
  const MB = 1024 * 1024;
  const KB = 1024;

  // Same unit avoids duplicating "MB"
  assert.equal(formatCompactProgress(8.1 * MB, 120.7 * MB), '8.1 / 120.7 MB');
  // Different units keep both units
  assert.equal(formatCompactProgress(776 * KB, 20.7 * MB), '776 KB / 20.7 MB');
  // Zero downloaded / unknown total
  assert.equal(formatCompactProgress(0, 20.7 * MB), '0 / 20.7 MB');
  assert.equal(formatCompactProgress(4.5 * MB, 0), '4.5 MB');
  assert.equal(formatCompactProgress(0, 0), '…');

  // ETA formatting
  assert.equal(formatEta(0), '--:--');
  assert.equal(formatEta(45), '45s');
  assert.equal(formatEta(631), '10:31');
  assert.equal(formatEta(3665), '1:01:05');

  // Distinct Audio / Video / Image card styles
  const audioStyle = resolveCardMediaStyle(
    { kind: 'audio', container: 'm4a', bitrate: '128 kbps', formatLabel: 'Audio M4A (128 kbps)' },
    'ar'
  );
  assert.equal(audioStyle.kind, 'audio');
  assert.equal(audioStyle.shape, 'square');
  assert.equal(audioStyle.accentTone, 'audio');
  assert.equal(audioStyle.pillText, 'صوت · M4A 128k');

  const videoStyle = resolveCardMediaStyle(
    { kind: 'video', container: 'mp4', resolution: '1080p', formatLabel: '1080p MP4 (H.264)' },
    'ar'
  );
  assert.equal(videoStyle.kind, 'video');
  assert.equal(videoStyle.shape, 'landscape');
  assert.equal(videoStyle.accentTone, 'video');
  assert.equal(videoStyle.pillText, 'فيديو · 1080p');

  const imageStyle = resolveCardMediaStyle(
    { kind: 'image', container: 'jpg', formatLabel: 'Photo', slideCount: 5 },
    'ar'
  );
  assert.equal(imageStyle.kind, 'image');
  assert.equal(imageStyle.shape, 'square');
  assert.equal(imageStyle.accentTone, 'image');
  assert.equal(imageStyle.pillText, 'معرض (5)');
});

test('normalizeYouTubeWatchUrl converts Shorts and youtu.be URLs to canonical watch?v= URLs', () => {
  assert.equal(
    normalizeYouTubeWatchUrl('https://www.youtube.com/shorts/E4FgF4LFIiw?feature=share'),
    'https://www.youtube.com/watch?v=E4FgF4LFIiw'
  );
  assert.equal(
    normalizeYouTubeWatchUrl('https://m.youtube.com/shorts/AbCdEfGh123'),
    'https://www.youtube.com/watch?v=AbCdEfGh123'
  );
  assert.equal(
    normalizeYouTubeWatchUrl('https://youtu.be/dQw4w9WgXcQ?si=xyz'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.equal(
    normalizeYouTubeWatchUrl('https://www.instagram.com/reel/DhIlfmShE9A/'),
    'https://www.instagram.com/reel/DhIlfmShE9A/'
  );
});

test('instagramEmbedParser handles multi-escaped JSON video_versions and edge_sidecar_to_children carousels', () => {
  const escapedVersions = `
    <script>
      var data = "{\\"video_versions\\":[{\\"url\\":\\"https:\\\\\\/\\\\\\/scontent.cdninstagram.com\\\\\\/v\\\\\\/reel99.mp4?efg=1\\u0026oe=9\\"}],\\"username\\":\\"studio_ar\\"}";
    </script>
  `;
  const vParsed = parseInstagramEmbedHtml(escapedVersions);
  assert.equal(vParsed.status, 'ok');
  assert.equal(vParsed.videoUrl, 'https://scontent.cdninstagram.com/v/reel99.mp4?efg=1&oe=9');
  assert.equal(vParsed.author, 'studio_ar');

  const escapedCarousel = `
    <script>
      var payload = "{\\"edge_sidecar_to_children\\":{\\"edges\\":[{\\"node\\":{\\"is_video\\":false,\\"display_url\\":\\"https:\\\\\\/\\\\\\/scontent.cdninstagram.com\\\\\\/p1.jpg\\"}},{\\"node\\":{\\"is_video\\":true,\\"display_url\\":\\"https:\\\\\\/\\\\\\/scontent.cdninstagram.com\\\\\\/p2.jpg\\",\\"video_url\\":\\"https:\\\\\\/\\\\\\/scontent.cdninstagram.com\\\\\\/v2.mp4\\"}}]}}";
    </script>
  `;
  const cParsed = parseInstagramEmbedHtml(escapedCarousel);
  assert.equal(cParsed.status, 'ok');
  assert.equal(cParsed.slides.length, 2);
  assert.equal(cParsed.slides[0].kind, 'photo');
  assert.equal(cParsed.slides[0].url, 'https://scontent.cdninstagram.com/p1.jpg');
  assert.equal(cParsed.slides[1].kind, 'video');
  assert.equal(cParsed.slides[1].url, 'https://scontent.cdninstagram.com/v2.mp4');
});

test('buildFfmpegMuxArgs defaults to -c copy and only transcodes when Editor-Safe is explicitly enabled', () => {
  const fastCopy = buildFfmpegMuxArgs({
    videoPath: '/tmp/v.mp4',
    audioPath: '/tmp/a.m4a',
    outputPath: '/out/final.mp4',
    videoCodec: 'VP9',
    audioCodec: 'Opus',
    editorSafeTranscode: false,
  });
  assert.ok(fastCopy.includes('-nostdin'));
  assert.ok(fastCopy.includes('-c'));
  assert.ok(fastCopy.includes('copy'));
  assert.ok(!fastCopy.includes('libx264'));

  const editorSafeH264 = buildFfmpegMuxArgs({
    videoPath: '/tmp/v.mp4',
    audioPath: '/tmp/a.opus',
    outputPath: '/out/final.mp4',
    videoCodec: 'H.264',
    audioCodec: 'Opus',
    editorSafeTranscode: true,
  });
  assert.ok(editorSafeH264.includes('-c:v'));
  assert.equal(editorSafeH264[editorSafeH264.indexOf('-c:v') + 1], 'copy');
  assert.equal(editorSafeH264[editorSafeH264.indexOf('-c:a') + 1], 'aac');

  const editorSafeVp9 = buildFfmpegMuxArgs({
    videoPath: '/tmp/v.webm',
    audioPath: '/tmp/a.opus',
    outputPath: '/out/final.mp4',
    videoCodec: 'VP9',
    audioCodec: 'Opus',
    editorSafeTranscode: true,
  });
  assert.equal(editorSafeVp9[editorSafeVp9.indexOf('-c:v') + 1], 'libx264');
  assert.ok(editorSafeVp9.includes('ultrafast'));
});

test('validateLocalMediaPath rejects remote http/https URLs and resolvePlayerAction handles ask/mada/system', () => {
  assert.deepEqual(validateLocalMediaPath('/storage/emulated/0/Download/RASID/Videos/clip.mp4'), { ok: true });
  assert.deepEqual(validateLocalMediaPath('https://www.youtube.com/watch?v=abc123'), { ok: false, reason: 'remote_url' });
  assert.deepEqual(validateLocalMediaPath('http://cdn.example.com/v.mp4'), { ok: false, reason: 'remote_url' });
  assert.deepEqual(validateLocalMediaPath('   '), { ok: false, reason: 'empty' });
  assert.deepEqual(validateLocalMediaPath(null), { ok: false, reason: 'empty' });

  assert.deepEqual(resolvePlayerAction('ask', true), { action: 'prompt' });
  assert.deepEqual(resolvePlayerAction('ask', false), { action: 'prompt' });
  assert.deepEqual(resolvePlayerAction('mada', true), { action: 'launch', target: 'mada' });
  assert.deepEqual(resolvePlayerAction('mada', false), { action: 'launch', target: 'system' });
  assert.deepEqual(resolvePlayerAction('system', true), { action: 'launch', target: 'system' });
});
