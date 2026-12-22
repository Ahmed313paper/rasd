/**
 * Pure media metadata, codec, 3-tier size estimation, and clipboard URL helpers.
 * Mirrored in Kotlin (RasidEngine.kt) so web & native behavior match 1:1.
 */

export function computeVerticalResolutionTier(
  width?: number | null,
  height?: number | null
): number | null {
  const w = typeof width === 'number' && Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
  const h = typeof height === 'number' && Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
  if (w > 0 && h > 0) return Math.min(w, h);
  if (h > 0) return h;
  if (w > 0) return w;
  return null;
}

export function formatResolutionLabel(width?: number | null, height?: number | null): string | null {
  const tier = computeVerticalResolutionTier(width, height);
  return tier ? `${tier}p` : null;
}

export type NormalizedCodec = 'H.264' | 'VP9' | 'AV1' | 'HEVC' | 'AAC' | 'OPUS' | 'MP3' | 'Unknown';

export function parseCodecLabel(rawCodec?: string | null): NormalizedCodec {
  if (!rawCodec || typeof rawCodec !== 'string') return 'Unknown';
  const c = rawCodec.trim().toLowerCase();
  if (!c || c === 'none') return 'Unknown';
  if (c.startsWith('avc') || c.includes('h264') || c.includes('h.264')) return 'H.264';
  if (c.startsWith('vp09') || c.startsWith('vp9')) return 'VP9';
  if (c.startsWith('av01') || c.startsWith('av1')) return 'AV1';
  if (c.startsWith('hev') || c.startsWith('hvc') || c.includes('h265') || c.includes('hevc')) return 'HEVC';
  if (c.startsWith('mp4a') || c.includes('aac')) return 'AAC';
  if (c.includes('opus')) return 'OPUS';
  if (c.includes('mp3') || c.startsWith('mp4a.6b')) return 'MP3';
  return 'Unknown';
}

export interface SizeEstimateInput {
  fileSize?: number | null;
  fileSizeApprox?: number | null;
  tbrKbps?: number | null;
  vbrKbps?: number | null;
  abrKbps?: number | null;
  durationSec?: number | null;
  audioBytes?: number | null;
}

export interface SizeEstimateResult {
  bytes: number | null;
  isApproximate: boolean;
}

/**
 * 3-tier file size estimator:
 * 1. Exact filesize (+ audioBytes if video-only)
 * 2. filesize_approx (+ audioBytes if video-only)
 * 3. Bitrate math: ((tbr || (vbr + abr)) * 1000 / 8) * durationSec
 * 4. null if unavailable (UI displays "يُحسب أثناء التحميل", NEVER "0 MB").
 */
export function estimateFileSizeBytes(input: SizeEstimateInput): SizeEstimateResult {
  const audio = typeof input.audioBytes === 'number' && input.audioBytes > 0 ? input.audioBytes : 0;

  if (typeof input.fileSize === 'number' && input.fileSize > 0) {
    return { bytes: Math.round(input.fileSize + audio), isApproximate: false };
  }

  if (typeof input.fileSizeApprox === 'number' && input.fileSizeApprox > 0) {
    return { bytes: Math.round(input.fileSizeApprox + audio), isApproximate: true };
  }

  const dur = typeof input.durationSec === 'number' && input.durationSec > 0 ? input.durationSec : 0;
  const tbr = typeof input.tbrKbps === 'number' && input.tbrKbps > 0 ? input.tbrKbps : 0;
  const vbr = typeof input.vbrKbps === 'number' && input.vbrKbps > 0 ? input.vbrKbps : 0;
  const abr = typeof input.abrKbps === 'number' && input.abrKbps > 0 ? input.abrKbps : 0;
  const effectiveKbps = tbr > 0 ? tbr : vbr + abr;

  if (dur > 0 && effectiveKbps > 0) {
    const estimated = Math.round(((effectiveKbps * 1000) / 8) * dur + (tbr > 0 ? 0 : audio));
    if (estimated > 0) {
      return { bytes: estimated, isApproximate: true };
    }
  }

  return { bytes: null, isApproximate: true };
}

export function formatEstimatedSize(
  bytes: number | null | undefined,
  isApproximate: boolean | undefined,
  lang: 'ar' | 'en' = 'ar'
): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return lang === 'ar' ? 'يُحسب أثناء التحميل' : 'Calculating during download';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u += 1;
  }
  const formatted = `${val.toFixed(u >= 2 ? 1 : 0)} ${units[u]}`;
  return isApproximate ? `~${formatted}` : formatted;
}

/**
 * Extracts the first http(s) URL from surrounding Arabic or English share text.
 */
export function extractUrlFromClipboardText(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.match(/https?:\/\/[^\s<>'"\u200B-\u200D\uFEFF]+/i);
  if (!match) return null;
  return match[0].replace(/[),.;!؟]+$/, '');
}

export interface FfmpegMuxOptions {
  videoPath: string;
  audioPath: string;
  outputPath: string;
  videoCodec?: string;
  audioCodec?: string;
  editorSafeTranscode?: boolean;
}

/**
 * Builds fast stream-copy FFmpeg mux arguments (`-c copy -movflags +faststart`) by default.
 * Only enables ultrafast software transcoding when `editorSafeTranscode` is explicitly ON
 * and the input stream is not already H.264 / AAC.
 */
export function buildFfmpegMuxArgs(opts: FfmpegMuxOptions): string[] {
  const base = ['-nostdin', '-y', '-i', opts.videoPath, '-i', opts.audioPath];
  if (!opts.editorSafeTranscode) {
    return [...base, '-c', 'copy', '-movflags', '+faststart', opts.outputPath];
  }
  const vCodec = (opts.videoCodec ?? '').toUpperCase();
  const aCodec = (opts.audioCodec ?? '').toUpperCase();
  const vAlreadyH264 = vCodec === 'H.264' || vCodec.startsWith('AVC');
  const aAlreadyAac = aCodec === 'AAC' || aCodec.startsWith('MP4A');

  if (vAlreadyH264 && aAlreadyAac) {
    return [...base, '-c', 'copy', '-movflags', '+faststart', opts.outputPath];
  }

  const args = [...base];
  if (vAlreadyH264) {
    args.push('-c:v', 'copy');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '0');
  }
  if (aAlreadyAac) {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', 'aac', '-b:a', '192k');
  }
  args.push('-movflags', '+faststart', opts.outputPath);
  return args;
}
