/**
 * DEMO DATA ONLY — PHASE 2 DASHBOARD UI.
 *
 * All metrics, daily histories, subscriber totals, videos, and Reels below are
 * deterministic sample datasets created solely to preview the CreatorPulse
 * dashboard interface. No live YouTube or Instagram APIs are connected.
 */

export type DatePreset = 'today' | 'yesterday' | '7d' | '30d' | '90d' | '365d' | 'custom';

export interface DailyAnalyticsRow {
  date: string; // YYYY-MM-DD
  label: string; // e.g. Dec 28
  youtubeViews: number;
  youtubeLikes: number;
  youtubeComments: number;
  youtubeWatchHours: number;
  youtubeSubsGained: number;
  youtubeSubsLost: number;
  youtubeSubsTotal: number;
  instagramViews: number;
  instagramReach: number;
  instagramLikes: number;
  instagramComments: number;
  instagramShares: number;
  instagramSaves: number;
  instagramFollowersGained: number;
  instagramFollowersLost: number;
  instagramFollowersTotal: number;
}

export interface ContentDailyPoint {
  date: string;
  label: string;
  views: number;
  likes: number;
  comments: number;
  watchHours?: number;
  reach?: number;
  shares?: number;
  saves?: number;
}

export interface YouTubeVideoItem {
  id: string;
  title: string;
  format: 'Long-form' | 'Short';
  duration: string;
  uploadDate: string; // YYYY-MM-DD
  uploadLabel: string;
  thumbnailSrc: string;
  thumbnailAccent: string;
  views: number;
  likes: number;
  comments: number;
  watchHours: number;
  avgViewPct: number;
  ctrPct: number;
  description: string;
  dailyHistory: ContentDailyPoint[];
}

export interface InstagramReelItem {
  id: string;
  caption: string;
  duration: string;
  uploadDate: string; // YYYY-MM-DD
  uploadLabel: string;
  thumbnailSrc: string;
  thumbnailAccent: string;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  completionPct: number;
  audioLabel: string;
  dailyHistory: ContentDailyPoint[];
}

// Deterministic pseudo-random helper so metrics never shift across renders.
function seeded(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortLabel(d: Date): string {
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

function addDays(base: Date, offset: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + offset);
  return next;
}

// Fixed anchor date matching workspace clock (2026-12-28) for consistent SSR/client previews.
const ANCHOR_DATE = new Date(2026, 11, 28);

export const DEMO_DATE_BOUNDS = {
  min: formatIso(addDays(ANCHOR_DATE, -364)),
  max: formatIso(ANCHOR_DATE),
};

function buildDailySeries(): DailyAnalyticsRow[] {
  const rows: DailyAnalyticsRow[] = [];
  let ytSubs = 112400;
  let igFollowers = 84650;

  for (let i = 0; i < 365; i++) {
    const offset = i - 364;
    const d = addDays(ANCHOR_DATE, offset);
    const iso = formatIso(d);
    const progress = i / 364;
    const wave = Math.sin(i * 0.19) * 0.18 + Math.cos(i * 0.055) * 0.12;
    const spike = i % 14 === 0 ? 1.38 : i % 7 === 3 ? 1.18 : 1;
    const r = seeded(i + 11);

    const ytViews = Math.round((11500 + progress * 14500) * (1 + wave) * spike * (0.88 + r * 0.24));
    const ytLikes = Math.round(ytViews * (0.048 + seeded(i + 41) * 0.018));
    const ytComments = Math.round(ytLikes * (0.065 + seeded(i + 73) * 0.03));
    const ytWatchHours = Math.round(ytViews * (0.064 + seeded(i + 91) * 0.016));
    const ytGained = Math.round(135 + progress * 110 + r * 95 + (spike > 1.2 ? 90 : 0));
    const ytLost = Math.round(28 + seeded(i + 127) * 26);
    ytSubs += ytGained - ytLost;

    const igViews = Math.round((16200 + progress * 18800) * (1 - wave * 0.7) * (i % 10 === 2 ? 1.42 : 1) * (0.86 + seeded(i + 201) * 0.28));
    const igReach = Math.round(igViews * (0.76 + seeded(i + 229) * 0.1));
    const igLikes = Math.round(igViews * (0.054 + seeded(i + 251) * 0.02));
    const igComments = Math.round(igLikes * (0.042 + seeded(i + 277) * 0.025));
    const igShares = Math.round(igReach * (0.016 + seeded(i + 307) * 0.012));
    const igSaves = Math.round(igReach * (0.028 + seeded(i + 331) * 0.015));
    const igGained = Math.round(115 + progress * 98 + seeded(i + 353) * 88);
    const igLost = Math.round(24 + seeded(i + 379) * 22);
    igFollowers += igGained - igLost;

    rows.push({
      date: iso,
      label: formatShortLabel(d),
      youtubeViews: ytViews,
      youtubeLikes: ytLikes,
      youtubeComments: ytComments,
      youtubeWatchHours: ytWatchHours,
      youtubeSubsGained: ytGained,
      youtubeSubsLost: ytLost,
      youtubeSubsTotal: ytSubs,
      instagramViews: igViews,
      instagramReach: igReach,
      instagramLikes: igLikes,
      instagramComments: igComments,
      instagramShares: igShares,
      instagramSaves: igSaves,
      instagramFollowersGained: igGained,
      instagramFollowersLost: igLost,
      instagramFollowersTotal: igFollowers,
    });
  }

  return rows;
}

export const DEMO_DAILY_ANALYTICS: DailyAnalyticsRow[] = buildDailySeries();

function buildContentHistory(
  daysCount: number,
  seedOffset: number,
  totalViews: number,
  totalLikes: number,
  totalComments: number,
  extras?: { totalWatchHours?: number; totalReach?: number; totalShares?: number; totalSaves?: number }
): ContentDailyPoint[] {
  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < daysCount; i++) {
    // Realistic decay curve with mild weekend bump
    const decay = Math.pow(i + 1, -0.78);
    const noise = 0.8 + seeded(seedOffset + i * 7) * 0.45;
    const w = decay * noise;
    weights.push(w);
    sum += w;
  }

  return weights.map((w, i) => {
    const d = addDays(ANCHOR_DATE, -(daysCount - 1 - i));
    const share = w / sum;
    return {
      date: formatIso(d),
      label: formatShortLabel(d),
      views: Math.max(120, Math.round(totalViews * share)),
      likes: Math.max(8, Math.round(totalLikes * share)),
      comments: Math.max(1, Math.round(totalComments * share)),
      watchHours: extras?.totalWatchHours ? Math.max(10, Math.round(extras.totalWatchHours * share)) : undefined,
      reach: extras?.totalReach ? Math.max(95, Math.round(extras.totalReach * share)) : undefined,
      shares: extras?.totalShares ? Math.max(2, Math.round(extras.totalShares * share)) : undefined,
      saves: extras?.totalSaves ? Math.max(3, Math.round(extras.totalSaves * share)) : undefined,
    };
  });
}

const YT_THUMB_STUDIO = '/src/assets/images/youtube_production_desk_1798478684884.jpg';
const YT_THUMB_HERO = '/src/assets/images/hero_creator_studio_1798478684234.jpg';
const YT_THUMB_TEAM = '/src/assets/images/editorial_analytics_team_1798478686392.jpg';
const IG_THUMB_REELS = '/src/assets/images/instagram_reels_shoot_1798478684788.jpg';

const RAW_VIDEOS = [
  {
    id: 'vid-weekly-scripts',
    title: 'How I plan weekly video scripts without burning out',
    format: 'Long-form' as const,
    duration: '14:22',
    daysAgo: 4,
    thumbnailSrc: YT_THUMB_HERO,
    thumbnailAccent: '#1d4ed8',
    views: 58420,
    likes: 3890,
    comments: 312,
    watchHours: 7640,
    avgViewPct: 54.6,
    ctrPct: 7.8,
    description: 'Walkthrough of our weekly batch scripting cadence, outline template, and energy-matched filming blocks.',
  },
  {
    id: 'vid-small-room-lighting',
    title: 'Studio lighting walkthrough for small rooms',
    format: 'Long-form' as const,
    duration: '11:08',
    daysAgo: 10,
    thumbnailSrc: YT_THUMB_STUDIO,
    thumbnailAccent: '#b91c1c',
    views: 44190,
    likes: 2940,
    comments: 218,
    watchHours: 4920,
    avgViewPct: 59.1,
    ctrPct: 8.3,
    description: 'Comparing compact softboxes, bounce cards, and window light angles inside a 10x12 home studio.',
  },
  {
    id: 'vid-audio-check-short',
    title: '30-second audio check before every shoot',
    format: 'Short' as const,
    duration: '0:42',
    daysAgo: 12,
    thumbnailSrc: YT_THUMB_STUDIO,
    thumbnailAccent: '#0f766e',
    views: 92450,
    likes: 5410,
    comments: 146,
    watchHours: 1020,
    avgViewPct: 91.2,
    ctrPct: 6.4,
    description: 'Quick pre-roll checklist covering gain staging, room tone, and mic proximity.',
  },
  {
    id: 'vid-retention-dropoffs',
    title: 'Breaking down 90 days of retention drop-offs',
    format: 'Long-form' as const,
    duration: '17:55',
    daysAgo: 18,
    thumbnailSrc: YT_THUMB_TEAM,
    thumbnailAccent: '#1e40af',
    views: 36780,
    likes: 2210,
    comments: 184,
    watchHours: 5490,
    avgViewPct: 50.3,
    ctrPct: 6.9,
    description: 'Line-by-line review of intro pacing, mid-roll transitions, and visual pattern interrupts.',
  },
  {
    id: 'vid-desk-cables-short',
    title: 'Desk cable cleanup in under five minutes',
    format: 'Short' as const,
    duration: '0:36',
    daysAgo: 23,
    thumbnailSrc: YT_THUMB_HERO,
    thumbnailAccent: '#334155',
    views: 74300,
    likes: 4380,
    comments: 92,
    watchHours: 710,
    avgViewPct: 93.4,
    ctrPct: 6.1,
    description: 'Fast under-desk routing fixes using Velcro sleeves and magnetic trays.',
  },
  {
    id: 'vid-camera-kit-annual',
    title: 'Annual camera kit review after 120 shoots',
    format: 'Long-form' as const,
    duration: '21:14',
    daysAgo: 31,
    thumbnailSrc: YT_THUMB_STUDIO,
    thumbnailAccent: '#991b1b',
    views: 63910,
    likes: 4120,
    comments: 364,
    watchHours: 11280,
    avgViewPct: 52.1,
    ctrPct: 8.0,
    description: 'Honest durability and workflow notes on lenses, tripods, wireless mics, and battery packs.',
  },
  {
    id: 'vid-edit-shortcuts',
    title: 'Seven timeline shortcuts that save two hours per video',
    format: 'Long-form' as const,
    duration: '09:46',
    daysAgo: 42,
    thumbnailSrc: YT_THUMB_TEAM,
    thumbnailAccent: '#0369a1',
    views: 29540,
    likes: 1860,
    comments: 129,
    watchHours: 2740,
    avgViewPct: 56.8,
    ctrPct: 7.2,
    description: 'Keyboard-first ripple editing, audio sync markers, and proxy preset workflow.',
  },
  {
    id: 'vid-thumbnail-teardown',
    title: 'Why simple thumbnails outperform busy collages',
    format: 'Long-form' as const,
    duration: '12:30',
    daysAgo: 55,
    thumbnailSrc: YT_THUMB_HERO,
    thumbnailAccent: '#4338ca',
    views: 81240,
    likes: 5690,
    comments: 427,
    watchHours: 9810,
    avgViewPct: 58.2,
    ctrPct: 9.1,
    description: 'Before-and-after comparison of 14 packaging tests focused on single focal subjects.',
  },
  {
    id: 'vid-color-grading-basics',
    title: 'Color grading log footage for consistent skin tones',
    format: 'Long-form' as const,
    duration: '15:18',
    daysAgo: 68,
    thumbnailSrc: YT_THUMB_STUDIO,
    thumbnailAccent: '#0369a1',
    views: 34820,
    likes: 2390,
    comments: 173,
    watchHours: 4120,
    avgViewPct: 55.4,
    ctrPct: 7.5,
    description: 'Simple two-node correction workflow before applying a subtle filmic look.',
  },
  {
    id: 'vid-hook-rewrites-short',
    title: 'Rewriting weak video hooks in 45 seconds',
    format: 'Short' as const,
    duration: '0:45',
    daysAgo: 74,
    thumbnailSrc: YT_THUMB_HERO,
    thumbnailAccent: '#1e40af',
    views: 61900,
    likes: 3720,
    comments: 118,
    watchHours: 640,
    avgViewPct: 88.7,
    ctrPct: 6.3,
    description: 'Trimming throat-clearing intros down to a direct visual promise.',
  },
];

export const DEMO_YOUTUBE_VIDEOS: YouTubeVideoItem[] = RAW_VIDEOS.map((v, idx) => {
  const uploadDateObj = addDays(ANCHOR_DATE, -v.daysAgo);
  return {
    id: v.id,
    title: v.title,
    format: v.format,
    duration: v.duration,
    uploadDate: formatIso(uploadDateObj),
    uploadLabel: `${formatShortLabel(uploadDateObj)}, ${uploadDateObj.getFullYear()}`,
    thumbnailSrc: v.thumbnailSrc,
    thumbnailAccent: v.thumbnailAccent,
    views: v.views,
    likes: v.likes,
    comments: v.comments,
    watchHours: v.watchHours,
    avgViewPct: v.avgViewPct,
    ctrPct: v.ctrPct,
    description: v.description,
    dailyHistory: buildContentHistory(
      Math.min(30, Math.max(7, v.daysAgo)),
      idx * 53 + 10,
      v.views,
      v.likes,
      v.comments,
      { totalWatchHours: v.watchHours }
    ),
  };
});

const RAW_REELS = [
  {
    id: 'reel-framing-mistakes',
    caption: 'Three framing mistakes that flatten talking-head clips',
    duration: '0:29',
    daysAgo: 3,
    thumbnailSrc: IG_THUMB_REELS,
    thumbnailAccent: '#a21caf',
    views: 112400,
    reach: 91200,
    likes: 7640,
    comments: 298,
    shares: 1840,
    saves: 3420,
    completionPct: 65.4,
    audioLabel: 'Original audio · Studio Voiceover',
  },
  {
    id: 'reel-keylight-vs-window',
    caption: 'One key light vs window daylight comparison',
    duration: '0:38',
    daysAgo: 8,
    thumbnailSrc: YT_THUMB_STUDIO,
    thumbnailAccent: '#86198f',
    views: 84600,
    reach: 69400,
    likes: 5380,
    comments: 214,
    shares: 1290,
    saves: 2680,
    completionPct: 58.9,
    audioLabel: 'Original audio · Side-by-Side Test',
  },
  {
    id: 'reel-edit-checklist',
    caption: 'Morning edit timeline checklist before publishing',
    duration: '0:24',
    daysAgo: 15,
    thumbnailSrc: YT_THUMB_HERO,
    thumbnailAccent: '#1d4ed8',
    views: 68900,
    reach: 56100,
    likes: 4120,
    comments: 162,
    shares: 980,
    saves: 2950,
    completionPct: 72.1,
    audioLabel: 'Lo-fi Edit Loop (instrumental)',
  },
  {
    id: 'reel-repurpose-chapters',
    caption: 'Repurposing one YouTube chapter into three vertical clips',
    duration: '0:44',
    daysAgo: 21,
    thumbnailSrc: IG_THUMB_REELS,
    thumbnailAccent: '#be185d',
    views: 74200,
    reach: 60800,
    likes: 4860,
    comments: 189,
    shares: 1410,
    saves: 3120,
    completionPct: 54.3,
    audioLabel: 'Original audio · Workflow Tip',
  },
  {
    id: 'reel-pacing-vs-transitions',
    caption: 'Why pacing beats flashy transitions on tutorials',
    duration: '0:31',
    daysAgo: 29,
    thumbnailSrc: YT_THUMB_TEAM,
    thumbnailAccent: '#0f766e',
    views: 96300,
    reach: 78500,
    likes: 6290,
    comments: 245,
    shares: 1670,
    saves: 3540,
    completionPct: 67.8,
    audioLabel: 'Original audio · Editing Breakdown',
  },
  {
    id: 'reel-mic-angle',
    caption: 'Quick boom mic angle tweak for cleaner voiceovers',
    duration: '0:26',
    daysAgo: 38,
    thumbnailSrc: YT_THUMB_STUDIO,
    thumbnailAccent: '#7e22ce',
    views: 128500,
    reach: 103900,
    likes: 8820,
    comments: 318,
    shares: 2340,
    saves: 4190,
    completionPct: 70.6,
    audioLabel: 'Original audio · Audio Tip',
  },
  {
    id: 'reel-color-palette',
    caption: 'Building a consistent studio backdrop palette on a budget',
    duration: '0:33',
    daysAgo: 46,
    thumbnailSrc: YT_THUMB_HERO,
    thumbnailAccent: '#1d4ed8',
    views: 59400,
    reach: 48200,
    likes: 3910,
    comments: 138,
    shares: 840,
    saves: 2410,
    completionPct: 61.5,
    audioLabel: 'Original audio · Set Design',
  },
  {
    id: 'reel-caption-rhythm',
    caption: 'Subtitle sizing and pacing rules for silent mobile viewers',
    duration: '0:22',
    daysAgo: 53,
    thumbnailSrc: IG_THUMB_REELS,
    thumbnailAccent: '#a21caf',
    views: 78100,
    reach: 64300,
    likes: 5140,
    comments: 204,
    shares: 1320,
    saves: 2890,
    completionPct: 74.2,
    audioLabel: 'Original audio · Editing Tip',
  },
  {
    id: 'reel-broll-stack',
    caption: 'Three simple B-roll shots that elevate desk tutorials',
    duration: '0:35',
    daysAgo: 61,
    thumbnailSrc: YT_THUMB_TEAM,
    thumbnailAccent: '#0f766e',
    views: 66200,
    reach: 54700,
    likes: 4430,
    comments: 166,
    shares: 1050,
    saves: 2560,
    completionPct: 63.1,
    audioLabel: 'Minimal Pulse (instrumental)',
  },
];

export const DEMO_INSTAGRAM_REELS: InstagramReelItem[] = RAW_REELS.map((r, idx) => {
  const uploadDateObj = addDays(ANCHOR_DATE, -r.daysAgo);
  return {
    id: r.id,
    caption: r.caption,
    duration: r.duration,
    uploadDate: formatIso(uploadDateObj),
    uploadLabel: `${formatShortLabel(uploadDateObj)}, ${uploadDateObj.getFullYear()}`,
    thumbnailSrc: r.thumbnailSrc,
    thumbnailAccent: r.thumbnailAccent,
    views: r.views,
    reach: r.reach,
    likes: r.likes,
    comments: r.comments,
    shares: r.shares,
    saves: r.saves,
    completionPct: r.completionPct,
    audioLabel: r.audioLabel,
    dailyHistory: buildContentHistory(
      Math.min(30, Math.max(7, r.daysAgo)),
      idx * 79 + 300,
      r.views,
      r.likes,
      r.comments,
      { totalReach: r.reach, totalShares: r.shares, totalSaves: r.saves }
    ),
  };
});

export function filterSeriesByDateRange(
  preset: DatePreset,
  customStart?: string,
  customEnd?: string
): DailyAnalyticsRow[] {
  const all = DEMO_DAILY_ANALYTICS;
  if (preset === 'today') return all.slice(-1);
  if (preset === 'yesterday') return all.slice(-2, -1);
  if (preset === '7d') return all.slice(-7);
  if (preset === '30d') return all.slice(-30);
  if (preset === '90d') return all.slice(-90);
  if (preset === '365d') return all;
  if (preset === 'custom' && customStart && customEnd) {
    const start = customStart <= customEnd ? customStart : customEnd;
    const end = customStart <= customEnd ? customEnd : customStart;
    return all.filter((row) => row.date >= start && row.date <= end);
  }
  return all.slice(-30);
}

export interface AggregatedPeriodRow {
  period: string;
  youtubeViews: number;
  youtubeWatchHours: number;
  youtubeSubsNet: number;
  instagramViews: number;
  instagramReach: number;
  instagramFollowersNet: number;
  instagramEngagement: number;
}

export function aggregateByCadence(
  rows: DailyAnalyticsRow[],
  cadence: 'daily' | 'weekly' | 'monthly'
): AggregatedPeriodRow[] {
  if (cadence === 'daily') {
    return rows.map((r) => ({
      period: r.label,
      youtubeViews: r.youtubeViews,
      youtubeWatchHours: r.youtubeWatchHours,
      youtubeSubsNet: r.youtubeSubsGained - r.youtubeSubsLost,
      instagramViews: r.instagramViews,
      instagramReach: r.instagramReach,
      instagramFollowersNet: r.instagramFollowersGained - r.instagramFollowersLost,
      instagramEngagement: r.instagramLikes + r.instagramComments + r.instagramShares + r.instagramSaves,
    }));
  }

  if (cadence === 'weekly') {
    const out: AggregatedPeriodRow[] = [];
    for (let i = 0; i < rows.length; i += 7) {
      const chunk = rows.slice(i, i + 7);
      if (chunk.length === 0) continue;
      out.push({
        period: `${chunk[0].label}–${chunk[chunk.length - 1].label}`,
        youtubeViews: chunk.reduce((s, r) => s + r.youtubeViews, 0),
        youtubeWatchHours: chunk.reduce((s, r) => s + r.youtubeWatchHours, 0),
        youtubeSubsNet: chunk.reduce((s, r) => s + (r.youtubeSubsGained - r.youtubeSubsLost), 0),
        instagramViews: chunk.reduce((s, r) => s + r.instagramViews, 0),
        instagramReach: chunk.reduce((s, r) => s + r.instagramReach, 0),
        instagramFollowersNet: chunk.reduce((s, r) => s + (r.instagramFollowersGained - r.instagramFollowersLost), 0),
        instagramEngagement: chunk.reduce(
          (s, r) => s + r.instagramLikes + r.instagramComments + r.instagramShares + r.instagramSaves,
          0
        ),
      });
    }
    return out;
  }

  // Monthly buckets
  const map = new Map<string, AggregatedPeriodRow>();
  for (const r of rows) {
    const [year, monthIdx] = r.date.split('-');
    const key = `${MONTH_SHORT[Number(monthIdx) - 1]} ${year}`;
    const existing = map.get(key) || {
      period: key,
      youtubeViews: 0,
      youtubeWatchHours: 0,
      youtubeSubsNet: 0,
      instagramViews: 0,
      instagramReach: 0,
      instagramFollowersNet: 0,
      instagramEngagement: 0,
    };
    existing.youtubeViews += r.youtubeViews;
    existing.youtubeWatchHours += r.youtubeWatchHours;
    existing.youtubeSubsNet += r.youtubeSubsGained - r.youtubeSubsLost;
    existing.instagramViews += r.instagramViews;
    existing.instagramReach += r.instagramReach;
    existing.instagramFollowersNet += r.instagramFollowersGained - r.instagramFollowersLost;
    existing.instagramEngagement += r.instagramLikes + r.instagramComments + r.instagramShares + r.instagramSaves;
    map.set(key, existing);
  }
  return Array.from(map.values());
}

export function summarizeSeries(rows: DailyAnalyticsRow[]) {
  const initial = {
    youtubeViews: 0,
    youtubeLikes: 0,
    youtubeComments: 0,
    youtubeWatchHours: 0,
    youtubeSubsGained: 0,
    youtubeSubsLost: 0,
    instagramViews: 0,
    instagramReach: 0,
    instagramLikes: 0,
    instagramComments: 0,
    instagramShares: 0,
    instagramSaves: 0,
    instagramFollowersGained: 0,
    instagramFollowersLost: 0,
  };
  const totals = rows.reduce(
    (acc, r) => ({
      youtubeViews: acc.youtubeViews + r.youtubeViews,
      youtubeLikes: acc.youtubeLikes + r.youtubeLikes,
      youtubeComments: acc.youtubeComments + r.youtubeComments,
      youtubeWatchHours: acc.youtubeWatchHours + r.youtubeWatchHours,
      youtubeSubsGained: acc.youtubeSubsGained + r.youtubeSubsGained,
      youtubeSubsLost: acc.youtubeSubsLost + r.youtubeSubsLost,
      instagramViews: acc.instagramViews + r.instagramViews,
      instagramReach: acc.instagramReach + r.instagramReach,
      instagramLikes: acc.instagramLikes + r.instagramLikes,
      instagramComments: acc.instagramComments + r.instagramComments,
      instagramShares: acc.instagramShares + r.instagramShares,
      instagramSaves: acc.instagramSaves + r.instagramSaves,
      instagramFollowersGained: acc.instagramFollowersGained + r.instagramFollowersGained,
      instagramFollowersLost: acc.instagramFollowersLost + r.instagramFollowersLost,
    }),
    initial
  );

  const last = rows[rows.length - 1] || DEMO_DAILY_ANALYTICS[DEMO_DAILY_ANALYTICS.length - 1];
  return {
    ...totals,
    youtubeSubsNet: totals.youtubeSubsGained - totals.youtubeSubsLost,
    youtubeSubsCurrent: last.youtubeSubsTotal,
    instagramFollowersNet: totals.instagramFollowersGained - totals.instagramFollowersLost,
    instagramFollowersCurrent: last.instagramFollowersTotal,
    totalLikes: totals.youtubeLikes + totals.instagramLikes,
    totalComments: totals.youtubeComments + totals.instagramComments,
    totalInstagramEngagement:
      totals.instagramLikes + totals.instagramComments + totals.instagramShares + totals.instagramSaves,
    engagementRatePct:
      totals.instagramReach > 0
        ? ((totals.instagramLikes + totals.instagramComments + totals.instagramShares + totals.instagramSaves) /
            totals.instagramReach) *
          100
        : 0,
  };
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (val: string | number) => {
    const raw = String(val);
    // Neutralize spreadsheet formula injection while preserving plain numeric values.
    const safe =
      typeof val === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    if (/[",\n\r]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatCompactNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
