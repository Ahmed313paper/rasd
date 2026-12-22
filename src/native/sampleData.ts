import { GITHUB_REPO_URL } from '../config/release';
import type {
  AppSettings,
  DownloadItem,
  MediaAnalysis,
  TrashItem,
} from '../types/rasid';

const SAMPLE_YOUTUBE_VTT = `WEBVTT
Kind: captions
Language: ar

00:00:00.800 --> 00:00:03.200
في عمق الصحراء العربية

00:00:03.200 --> 00:00:06.400
في عمق الصحراء العربية تتشكّل العمارة من الرمل والضوء

00:00:06.400 --> 00:00:09.800
تتشكّل العمارة من الرمل والضوء وتصنع ظلالاً هادئة

00:00:09.800 --> 00:00:13.400
هنا لا حاجة للضجيج البصري بل للنقاء الهندسي الدقيق
`;

const SAMPLE_MUSIC_VTT = `WEBVTT
Kind: captions
Language: en

00:00:01.200 --> 00:00:04.100
Quiet golden dunes beneath the night sky

00:00:04.100 --> 00:00:07.800
beneath the night sky we trace the silent horizon

00:00:07.800 --> 00:00:12.000
Every drifting echo finds a warm amber glow

00:00:12.000 --> 00:00:16.200
a warm amber glow calling us home
`;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'oled',
  language: 'ar',
  defaultResolution: '1080p',
  oneTapPreset: false,
  editorSafeDefault: true,
  defaultSubtitleLang: 'ar',
  autoDownloadCaptions: true,
  duplicateGuard: true,
  dualWriteLyricsDefault: true,
  downloadPath: '/storage/emulated/0/Download/RASID',
  autoSubfolders: true,
  sequentialCarouselNaming: true,
  defaultPlayer: 'ask',
  cookiesConfigured: {
    youtube: false,
    instagram: false,
    facebook: false,
  },
  ytDlpVersion: '2026.12.14',
  lastEngineCheckAt: null,
  githubRepoUrl: GITHUB_REPO_URL,
};

export const DEMO_URLS = {
  youtube: 'https://www.youtube.com/watch?v=mirvaArch4K&si=Xt9kP2LmN0q&utm_source=share&feature=youtu.be',
  reel: 'https://www.instagram.com/reel/DMirvaReel99/?igsh=MzRlODBiNWFlZA==&fbclid=IwAR9xK12',
  carousel: 'https://www.instagram.com/p/DMirvaGrid05/?igshid=NTc4MTIwNjQ2YQ==&utm_medium=copy_link',
  music: 'https://www.youtube.com/watch?v=mirvaSong01&si=Lq4vT8zW2x&pp=ygULbWlydmE%3D',
} as const;

export function buildDemoAnalysis(
  key: keyof typeof DEMO_URLS,
  rawUrl?: string
): MediaAnalysis {
  if (key === 'reel') {
    return {
      id: `an_reel_${Date.now()}`,
      videoId: 'ig_DMirvaReel99',
      sourceUrl: rawUrl ?? DEMO_URLS.reel,
      cleanUrl: 'https://www.instagram.com/reel/DMirvaReel99/',
      removedTrackers: ['igsh', 'fbclid'],
      platform: 'instagram',
      mediaType: 'reel',
      title: 'تفاصيل التصوير الليلي بالهاتف — إضاءة ذهبية متوازنة',
      channel: '@studio.sand',
      durationSec: 47,
      thumbTheme: 'reel',
      hasLyrics: false,
      formats: [
        {
          id: 'ig_1080p',
          label: '1080p ★',
          kind: 'video',
          resolution: '1080p',
          fps: 60,
          codec: 'H.264 + AAC',
          container: 'mp4',
          estimatedBytes: 24 * 1024 * 1024,
          recommended: true,
          editorSafeCompatible: true,
        },
        {
          id: 'ig_720p',
          label: '720p',
          kind: 'video',
          resolution: '720p',
          fps: 30,
          codec: 'H.264 + AAC',
          container: 'mp4',
          estimatedBytes: 13 * 1024 * 1024,
          editorSafeCompatible: true,
        },
        {
          id: 'ig_m4a',
          label: 'M4A · 128k',
          kind: 'audio',
          bitrate: '128 kbps',
          codec: 'AAC',
          container: 'm4a',
          estimatedBytes: 1.4 * 1024 * 1024,
          recommended: true,
        },
      ],
      subtitles: [],
    };
  }

  if (key === 'carousel') {
    return {
      id: `an_car_${Date.now()}`,
      videoId: 'ig_DMirvaGrid05',
      sourceUrl: rawUrl ?? DEMO_URLS.carousel,
      cleanUrl: 'https://www.instagram.com/p/DMirvaGrid05/',
      removedTrackers: ['igshid', 'utm_medium'],
      platform: 'instagram',
      mediaType: 'carousel',
      title: 'مجموعة هندسة الظل والضوء في الرياض (5 شرائح)',
      channel: '@najd.lines',
      durationSec: 0,
      thumbTheme: 'carousel',
      hasLyrics: false,
      formats: [
        {
          id: 'car_orig',
          label: 'Original',
          kind: 'video',
          resolution: '1080×1350',
          codec: 'JPG / H.264',
          container: 'mp4',
          estimatedBytes: 19.6 * 1024 * 1024,
          recommended: true,
        },
      ],
      subtitles: [],
      slides: [
        {
          id: 'sl_1',
          index: 1,
          kind: 'photo',
          estimatedBytes: 2.1 * 1024 * 1024,
          width: 1080,
          height: 1350,
          thumbTheme: 'architecture',
          filename: '01.jpg',
        },
        {
          id: 'sl_2',
          index: 2,
          kind: 'video',
          durationSec: 12,
          estimatedBytes: 8.4 * 1024 * 1024,
          width: 1080,
          height: 1350,
          thumbTheme: 'desert',
          filename: '02.mp4',
        },
        {
          id: 'sl_3',
          index: 3,
          kind: 'photo',
          estimatedBytes: 1.8 * 1024 * 1024,
          width: 1080,
          height: 1350,
          thumbTheme: 'sand',
          filename: '03.jpg',
        },
        {
          id: 'sl_4',
          index: 4,
          kind: 'video',
          durationSec: 9,
          estimatedBytes: 5.5 * 1024 * 1024,
          width: 1080,
          height: 1350,
          thumbTheme: 'night',
          filename: '04.mp4',
        },
        {
          id: 'sl_5',
          index: 5,
          kind: 'photo',
          estimatedBytes: 1.8 * 1024 * 1024,
          width: 1080,
          height: 1350,
          thumbTheme: 'studio',
          filename: '05.jpg',
        },
      ],
    };
  }

  if (key === 'music') {
    return {
      id: `an_mus_${Date.now()}`,
      videoId: 'yt_mirvaSong01',
      sourceUrl: rawUrl ?? DEMO_URLS.music,
      cleanUrl: 'https://www.youtube.com/watch?v=mirvaSong01',
      removedTrackers: ['si', 'pp'],
      platform: 'youtube',
      mediaType: 'music',
      title: 'Golden Horizon (Acoustic Night Session)',
      channel: 'MIRVA Sound Archive',
      durationSec: 234,
      thumbTheme: 'music',
      hasLyrics: true,
      formats: [
        {
          id: 'aud_m4a_128',
          label: 'M4A · 128k',
          kind: 'audio',
          bitrate: '128 kbps',
          codec: 'AAC',
          container: 'm4a',
          estimatedBytes: 3.9 * 1024 * 1024,
          recommended: true,
        },
        {
          id: 'aud_mp3_320',
          label: 'MP3 · 320k',
          kind: 'audio',
          bitrate: '320 kbps',
          codec: 'LAME MP3',
          container: 'mp3',
          estimatedBytes: 9.2 * 1024 * 1024,
        },
        {
          id: 'aud_opus_160',
          label: 'OPUS · 160k',
          kind: 'audio',
          bitrate: '160 kbps',
          codec: 'Opus',
          container: 'opus',
          estimatedBytes: 4.8 * 1024 * 1024,
        },
        {
          id: 'vid_1080p',
          label: '1080p ★',
          kind: 'video',
          resolution: '1080p',
          fps: 30,
          codec: 'H.264 + AAC',
          container: 'mp4',
          estimatedBytes: 41 * 1024 * 1024,
          editorSafeCompatible: true,
        },
      ],
      subtitles: [
        {
          lang: 'en',
          label: 'English (Auto-cleaned)',
          isAutoGenerated: true,
          rawVtt: SAMPLE_MUSIC_VTT,
        },
        {
          lang: 'ar',
          label: 'العربية (ترجمة متزامنة)',
          isAutoGenerated: false,
          rawVtt: SAMPLE_YOUTUBE_VTT,
        },
      ],
    };
  }

  // Default: YouTube 1080p / 4K
  return {
    id: `an_yt_${Date.now()}`,
    videoId: 'yt_mirvaArch4K',
    sourceUrl: rawUrl ?? DEMO_URLS.youtube,
    cleanUrl: 'https://www.youtube.com/watch?v=mirvaArch4K',
    removedTrackers: ['si', 'utm_source', 'feature'],
    platform: 'youtube',
    mediaType: 'video',
    title: 'عمارة الصحراء الحديثة — رحلة بصرية بين الرمل والظل (4K)',
    channel: 'MIRVA Documentary',
    durationSec: 642,
    thumbTheme: 'youtube',
    hasLyrics: true,
    formats: [
      {
        id: 'yt_4k_60',
        label: '4K · 60',
        kind: 'video',
        resolution: '2160p',
        fps: 60,
        codec: 'VP9 + Opus',
        container: 'mkv',
        estimatedBytes: 482 * 1024 * 1024,
      },
      {
        id: 'yt_1080p',
        label: '1080p ★',
        kind: 'video',
        resolution: '1080p',
        fps: 60,
        codec: 'H.264 + AAC',
        container: 'mp4',
        estimatedBytes: 164 * 1024 * 1024,
        recommended: true,
        editorSafeCompatible: true,
      },
      {
        id: 'yt_720p',
        label: '720p',
        kind: 'video',
        resolution: '720p',
        fps: 30,
        codec: 'H.264 + AAC',
        container: 'mp4',
        estimatedBytes: 86 * 1024 * 1024,
        editorSafeCompatible: true,
      },
      {
        id: 'yt_480p',
        label: '480p',
        kind: 'video',
        resolution: '480p',
        fps: 30,
        codec: 'H.264 + AAC',
        container: 'mp4',
        estimatedBytes: 44 * 1024 * 1024,
        editorSafeCompatible: true,
      },
      {
        id: 'yt_360p',
        label: '360p',
        kind: 'video',
        resolution: '360p',
        fps: 30,
        codec: 'H.264 + AAC',
        container: 'mp4',
        estimatedBytes: 24 * 1024 * 1024,
        editorSafeCompatible: true,
      },
      {
        id: 'yt_m4a',
        label: 'M4A · 128k',
        kind: 'audio',
        bitrate: '128 kbps',
        codec: 'AAC',
        container: 'm4a',
        estimatedBytes: 10.6 * 1024 * 1024,
        recommended: true,
      },
      {
        id: 'yt_mp3',
        label: 'MP3 · 320k',
        kind: 'audio',
        bitrate: '320 kbps',
        codec: 'LAME MP3',
        container: 'mp3',
        estimatedBytes: 24.4 * 1024 * 1024,
      },
      {
        id: 'yt_opus',
        label: 'OPUS · 160k',
        kind: 'audio',
        bitrate: '160 kbps',
        codec: 'Opus',
        container: 'opus',
        estimatedBytes: 12.8 * 1024 * 1024,
      },
    ],
    subtitles: [
      {
        lang: 'ar',
        label: 'العربية (مُنظّفة تلقائياً)',
        isAutoGenerated: true,
        rawVtt: SAMPLE_YOUTUBE_VTT,
      },
      {
        lang: 'en',
        label: 'English',
        isAutoGenerated: false,
        rawVtt: SAMPLE_MUSIC_VTT,
      },
    ],
  };
}

export function createSeedDownloads(): DownloadItem[] {
  const now = Date.now();
  return [
    {
      id: 'dl_active_1',
      videoId: 'yt_seedDoc01',
      title: 'هندسة الصوت في الاستوديوهات الصغيرة — دليل عملي',
      channel: 'Audio Craft AR',
      platform: 'youtube',
      kind: 'video',
      formatLabel: '1080p ★',
      codec: 'H.264 + AAC',
      container: 'mp4',
      resolution: '1080p',
      status: 'downloading',
      progress: 58,
      downloadedBytes: 62 * 1024 * 1024,
      totalBytes: 107 * 1024 * 1024,
      speedBps: 4.6 * 1024 * 1024,
      etaSec: 10,
      filePath: '/storage/emulated/0/Download/RASID/Videos/studio_sound_1080p.mp4',
      sourceUrl: 'https://www.youtube.com/watch?v=seedDoc01',
      durationSec: 492,
      thumbTheme: 'studio',
      hasSubtitles: true,
      subtitleFormat: 'SRT',
      createdAt: now - 45_000,
      editorSafe: true,
    },
    {
      id: 'dl_mux_1',
      videoId: 'yt_seedMux02',
      title: 'رحلة تصوير العلا قبل الشروق — لقطات خام 4K',
      channel: 'Lens & Sand',
      platform: 'youtube',
      kind: 'video',
      formatLabel: '4K · 60',
      codec: 'VP9 + Opus',
      container: 'mkv',
      resolution: '2160p',
      status: 'muxing',
      progress: 88,
      downloadedBytes: 195 * 1024 * 1024,
      totalBytes: 222 * 1024 * 1024,
      speedBps: 0,
      etaSec: 8,
      filePath: '/storage/emulated/0/Download/RASID/Videos/alula_sunrise_4k.mkv',
      sourceUrl: 'https://www.youtube.com/watch?v=seedMux02',
      durationSec: 318,
      thumbTheme: 'desert',
      createdAt: now - 110_000,
    },
    {
      id: 'dl_paused_1',
      videoId: 'ig_seedCar03',
      title: 'معرض تكوينات الإضاءة المعمارية (4 شرائح)',
      channel: '@minimal.lines',
      platform: 'instagram',
      kind: 'image',
      formatLabel: 'Carousel · 4',
      codec: 'JPG / MP4',
      container: 'mp4',
      resolution: '1080×1350',
      status: 'paused',
      progress: 34,
      downloadedBytes: 5.4 * 1024 * 1024,
      totalBytes: 15.8 * 1024 * 1024,
      speedBps: 0,
      etaSec: 0,
      filePath: '/storage/emulated/0/Download/RASID/Carousel/minimal_lines_04/',
      sourceUrl: 'https://www.instagram.com/p/seedCar03/',
      durationSec: 0,
      thumbTheme: 'carousel',
      slideCount: 4,
      createdAt: now - 240_000,
    },
    {
      id: 'dl_done_music',
      videoId: 'yt_mirvaSong00',
      title: 'سكون الرمل — جلسة عود وأوتار ليلية',
      channel: 'MIRVA Sound Archive',
      platform: 'youtube',
      kind: 'audio',
      formatLabel: 'M4A · 128k',
      codec: 'AAC',
      container: 'm4a',
      bitrate: '128 kbps',
      status: 'completed',
      progress: 100,
      downloadedBytes: 6.4 * 1024 * 1024,
      totalBytes: 6.4 * 1024 * 1024,
      speedBps: 0,
      etaSec: 0,
      filePath: '/storage/emulated/0/Download/RASID/Audio/sokoon_alraml.m4a',
      sourceUrl: 'https://www.youtube.com/watch?v=mirvaSong00',
      durationSec: 268,
      thumbTheme: 'music',
      hasSubtitles: true,
      subtitleFormat: 'LRC + USLT',
      createdAt: now - 3_600_000,
      completedAt: now - 3_400_000,
    },
    {
      id: 'dl_done_reel',
      videoId: 'ig_seedReel05',
      title: 'تصحيح ألوان السينما الدافئ في ثلاث خطوات',
      channel: '@frame.arabia',
      platform: 'instagram',
      kind: 'video',
      formatLabel: '1080p ★',
      codec: 'H.264 + AAC',
      container: 'mp4',
      resolution: '1080p',
      status: 'completed',
      progress: 100,
      downloadedBytes: 18.2 * 1024 * 1024,
      totalBytes: 18.2 * 1024 * 1024,
      speedBps: 0,
      etaSec: 0,
      filePath: '/storage/emulated/0/Download/RASID/Videos/warm_grade_reel.mp4',
      sourceUrl: 'https://www.instagram.com/reel/seedReel05/',
      durationSec: 52,
      thumbTheme: 'reel',
      createdAt: now - 7_200_000,
      completedAt: now - 7_000_000,
      editorSafe: true,
    },
    {
      id: 'dl_fail_1',
      videoId: 'fb_seedFail06',
      title: 'مقطع محاضرة — انقطع الاتصال بالخادم',
      channel: 'Archive Channel',
      platform: 'facebook',
      kind: 'video',
      formatLabel: '720p',
      codec: 'H.264 + AAC',
      container: 'mp4',
      resolution: '720p',
      status: 'failed',
      progress: 21,
      downloadedBytes: 11 * 1024 * 1024,
      totalBytes: 52 * 1024 * 1024,
      speedBps: 0,
      etaSec: 0,
      filePath: '/storage/emulated/0/Download/RASID/Videos/lecture_720p.mp4',
      sourceUrl: 'https://www.facebook.com/watch/?v=seedFail06',
      durationSec: 940,
      thumbTheme: 'night',
      errorMessage: 'Connection reset — tap resume to retry',
      createdAt: now - 9_600_000,
    },
  ];
}

export function createSeedTrash(): TrashItem[] {
  const now = Date.now();
  return [
    {
      item: {
        id: 'dl_trash_1',
        videoId: 'ig_oldPhoto99',
        title: 'بورتريه معماري — نسخة سابقة',
        channel: '@najd.lines',
        platform: 'instagram',
        kind: 'image',
        formatLabel: 'Carousel · 2',
        codec: 'JPG',
        container: 'mp4',
        status: 'completed',
        progress: 100,
        downloadedBytes: 4.3 * 1024 * 1024,
        totalBytes: 4.3 * 1024 * 1024,
        speedBps: 0,
        etaSec: 0,
        filePath: '/storage/emulated/0/Download/RASID/Carousel/old_portrait/',
        sourceUrl: 'https://www.instagram.com/p/oldPhoto99/',
        durationSec: 0,
        thumbTheme: 'architecture',
        slideCount: 2,
        createdAt: now - 16_000_000,
        completedAt: now - 15_500_000,
      },
      deletedAt: now - 2 * 60 * 60 * 1000,
      expiresAt: now + 22 * 60 * 60 * 1000,
    },
  ];
}
