export interface CueEntry {
  startMs: number;
  endMs: number;
  text: string;
}

/**
 * Parses timestamps from WebVTT (00:01:02.340 or 01:02.340) or SRT (00:01:02,340).
 */
export function parseTimestampToMs(raw: string): number {
  const normalized = raw.trim().replace(',', '.').split(' ')[0];
  const parts = normalized.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;

  if (parts.length === 3) {
    const [hours, minutes, seconds] = parts;
    return Math.round(((hours * 3600) + (minutes * 60) + seconds) * 1000);
  }
  if (parts.length === 2) {
    const [minutes, seconds] = parts;
    return Math.round(((minutes * 60) + seconds) * 1000);
  }
  return Math.round(parts[0] * 1000);
}

/**
 * Formats milliseconds to LRC timestamp: [mm:ss.xx]
 */
export function formatMsToLrc(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalCentiseconds = Math.floor(safe / 10);
  const cs = totalCentiseconds % 100;
  const totalSeconds = Math.floor(totalCentiseconds / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
}

/**
 * Formats milliseconds to SRT timestamp: HH:MM:SS,mmm
 */
export function formatMsToSrt(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const millis = safe % 1000;
  const totalSeconds = Math.floor(safe / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function stripTagsAndEntities(input: string): string {
  return input
    .replace(/<\d{2}:\d{2}(?::\d{2})?[.,]\d{3}>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses raw WebVTT or SRT caption text into structured cues.
 */
export function parseCaptions(raw: string): CueEntry[] {
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const cues: CueEntry[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();

    if (
      !line ||
      line.startsWith('WEBVTT') ||
      line.startsWith('NOTE') ||
      line.startsWith('STYLE') ||
      line.startsWith('Kind:') ||
      line.startsWith('Language:')
    ) {
      i += 1;
      continue;
    }

    // Optional cue index number
    if (/^\d+$/.test(line) && i + 1 < lines.length && lines[i + 1].includes('-->')) {
      i += 1;
    }

    const timingLine = lines[i]?.trim() ?? '';
    if (!timingLine.includes('-->')) {
      i += 1;
      continue;
    }

    const [rawStart, rawEnd] = timingLine.split('-->');
    const startMs = parseTimestampToMs(rawStart);
    const endMs = parseTimestampToMs(rawEnd);
    i += 1;

    const textParts: string[] = [];
    while (i < lines.length && lines[i].trim() !== '') {
      const cleaned = stripTagsAndEntities(lines[i]);
      if (cleaned) textParts.push(cleaned);
      i += 1;
    }

    const joined = textParts.join(' ').trim();
    if (joined && endMs >= startMs) {
      cues.push({ startMs, endMs, text: joined });
    }
  }

  return cues;
}

/**
 * Deduplicates rolling / overlapping YouTube auto-generated caption lines
 * while preserving genuine repeated lyrics separated in time.
 */
export function deduplicateRollingCues(cues: CueEntry[]): CueEntry[] {
  if (cues.length === 0) return [];
  const result: CueEntry[] = [];

  for (const cue of cues) {
    const text = cue.text.trim();
    if (!text) continue;

    const prev = result[result.length - 1];
    if (!prev) {
      result.push({ ...cue, text });
      continue;
    }

    // Ignore micro-flicker duplicate lines that appear right after the previous cue
    const gapMs = cue.startMs - prev.endMs;
    const isClose = gapMs <= 1200;

    if (prev.text === text && isClose) {
      prev.endMs = Math.max(prev.endMs, cue.endMs);
      continue;
    }

    // YouTube rolling captions repeat the tail of the previous line at the start of the next
    if (isClose && text.startsWith(prev.text) && text.length > prev.text.length) {
      const addedPart = text.slice(prev.text.length).trim();
      if (addedPart) {
        result.push({ startMs: cue.startMs, endMs: cue.endMs, text: addedPart });
      }
      continue;
    }

    if (isClose && prev.text.startsWith(text)) {
      prev.endMs = Math.max(prev.endMs, cue.endMs);
      continue;
    }

    // Check word-level suffix/prefix overlap (e.g. "sky tonight" -> "tonight we rise")
    if (isClose) {
      const prevWords = prev.text.split(/\s+/);
      const currWords = text.split(/\s+/);
      const maxOverlap = Math.min(prevWords.length, currWords.length);
      let overlapCount = 0;

      for (let size = maxOverlap; size >= 2; size -= 1) {
        const suffix = prevWords.slice(prevWords.length - size).join(' ').toLowerCase();
        const prefix = currWords.slice(0, size).join(' ').toLowerCase();
        if (suffix === prefix) {
          overlapCount = size;
          break;
        }
      }

      if (overlapCount > 0) {
        const remaining = currWords.slice(overlapCount).join(' ').trim();
        if (!remaining) {
          prev.endMs = Math.max(prev.endMs, cue.endMs);
          continue;
        }
        result.push({ startMs: cue.startMs, endMs: cue.endMs, text: remaining });
        continue;
      }
    }

    result.push({ ...cue, text });
  }

  return result;
}

/**
 * Generates a clean synced .lrc string ready for Dual-Write sidecar + USLT embedding in MADA.
 */
export function convertToCleanLrc(
  rawCaptions: string,
  meta?: { title?: string; artist?: string }
): string {
  const cues = deduplicateRollingCues(parseCaptions(rawCaptions));
  const header: string[] = [];
  if (meta?.title) header.push(`[ti:${meta.title}]`);
  if (meta?.artist) header.push(`[ar:${meta.artist}]`);
  header.push('[by:RASID · MIRVA]');

  const body = cues.map((cue) => `${formatMsToLrc(cue.startMs)} ${cue.text}`);
  return [...header, ...body].join('\n');
}

/**
 * Generates a clean deduplicated .srt file from VTT/SRT captions.
 */
export function convertToCleanSrt(rawCaptions: string): string {
  const cues = deduplicateRollingCues(parseCaptions(rawCaptions));
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatMsToSrt(cue.startMs)} --> ${formatMsToSrt(cue.endMs)}\n${cue.text}`
    )
    .join('\n\n');
}
