/**
 * DEMO PREVIEW CONTENT ONLY.
 *
 * These sample records exist solely to demonstrate layout, chart rendering,
 * table alignment, and filter controls in the initial UI foundation.
 * No live YouTube or Instagram OAuth data is fetched or simulated as real.
 */

export interface DailyDemoPoint {
  date: string;
  youtubeViews: number;
  youtubeWatchHours: number;
  youtubeSubscribersNet: number;
  instagramReach: number;
  instagramEngagements: number;
  instagramFollowersNet: number;
}

export interface DemoVideoRow {
  id: string;
  title: string;
  publishedDate: string;
  format: 'Long-form' | 'Short';
  duration: string;
  views: number;
  avgViewPct: number;
  ctrPct: number;
  likes: number;
  comments: number;
}

export interface DemoReelRow {
  id: string;
  caption: string;
  publishedDate: string;
  duration: string;
  plays: number;
  reach: number;
  saves: number;
  shares: number;
  completionPct: number;
}

export interface BlogArticle {
  slug: string;
  title: string;
  excerpt: string;
  category: 'YouTube' | 'Instagram' | 'Architecture' | 'Strategy';
  publishedDate: string;
  readTime: string;
  author: string;
  body: string[];
}

export interface PricingTier {
  id: 'starter' | 'creator' | 'studio';
  name: string;
  audience: string;
  monthlyPrice: number | null;
  annualPrice: number | null;
  description: string;
  limits: {
    channels: string;
    history: string;
    syncCadence: string;
    exports: string;
    seats: string;
  };
  features: string[];
  highlighted?: boolean;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export const DEMO_DAILY_SERIES_30D: DailyDemoPoint[] = Array.from({ length: 30 }, (_, idx) => {
  const day = idx + 1;
  const label = `Nov ${day}`;
  const wave = Math.sin(idx * 0.45) * 0.16 + Math.cos(idx * 0.22) * 0.1;
  const ytViews = Math.round(18200 + idx * 240 + wave * 9500);
  const igReach = Math.round(24600 + idx * 310 - wave * 11200);
  return {
    date: label,
    youtubeViews: Math.max(8500, ytViews),
    youtubeWatchHours: Math.round(Math.max(400, ytViews * 0.068)),
    youtubeSubscribersNet: Math.round(120 + (idx % 5) * 28 + Math.max(0, wave * 140)),
    instagramReach: Math.max(12000, igReach),
    instagramEngagements: Math.round(Math.max(900, igReach * 0.056)),
    instagramFollowersNet: Math.round(95 + (idx % 4) * 34 + Math.max(0, -wave * 110)),
  };
});

export const DEMO_VIDEOS: DemoVideoRow[] = [
  {
    id: 'vid-01',
    title: 'How I plan weekly video scripts without burning out',
    publishedDate: 'Nov 26, 2026',
    format: 'Long-form',
    duration: '14:22',
    views: 42810,
    avgViewPct: 54.2,
    ctrPct: 7.4,
    likes: 2890,
    comments: 214,
  },
  {
    id: 'vid-02',
    title: 'Studio lighting walkthrough for small rooms',
    publishedDate: 'Nov 21, 2026',
    format: 'Long-form',
    duration: '11:08',
    views: 31450,
    avgViewPct: 58.6,
    ctrPct: 8.1,
    likes: 2140,
    comments: 162,
  },
  {
    id: 'vid-03',
    title: '30-second audio check before every shoot',
    publishedDate: 'Nov 19, 2026',
    format: 'Short',
    duration: '0:42',
    views: 68900,
    avgViewPct: 89.4,
    ctrPct: 6.2,
    likes: 4120,
    comments: 93,
  },
  {
    id: 'vid-04',
    title: 'Breaking down 90 days of retention drop-offs',
    publishedDate: 'Nov 14, 2026',
    format: 'Long-form',
    duration: '17:55',
    views: 27920,
    avgViewPct: 49.8,
    ctrPct: 6.8,
    likes: 1730,
    comments: 145,
  },
  {
    id: 'vid-05',
    title: 'Desk cable cleanup in under five minutes',
    publishedDate: 'Nov 11, 2026',
    format: 'Short',
    duration: '0:36',
    views: 51200,
    avgViewPct: 92.1,
    ctrPct: 5.9,
    likes: 3340,
    comments: 61,
  },
  {
    id: 'vid-06',
    title: 'Annual camera kit review after 120 shoots',
    publishedDate: 'Nov 04, 2026',
    format: 'Long-form',
    duration: '21:14',
    views: 46180,
    avgViewPct: 51.3,
    ctrPct: 7.9,
    likes: 3110,
    comments: 278,
  },
];

export const DEMO_REELS: DemoReelRow[] = [
  {
    id: 'reel-01',
    caption: 'Three framing mistakes that flatten talking-head clips',
    publishedDate: 'Nov 27, 2026',
    duration: '0:29',
    plays: 84200,
    reach: 69100,
    saves: 2410,
    shares: 1180,
    completionPct: 64.5,
  },
  {
    id: 'reel-02',
    caption: 'One key light vs window daylight comparison',
    publishedDate: 'Nov 23, 2026',
    duration: '0:38',
    plays: 61900,
    reach: 51400,
    saves: 1890,
    shares: 840,
    completionPct: 58.2,
  },
  {
    id: 'reel-03',
    caption: 'Morning edit timeline checklist before publishing',
    publishedDate: 'Nov 18, 2026',
    duration: '0:24',
    plays: 47300,
    reach: 39800,
    saves: 1520,
    shares: 610,
    completionPct: 71.0,
  },
  {
    id: 'reel-04',
    caption: 'Repurposing one YouTube chapter into vertical clips',
    publishedDate: 'Nov 15, 2026',
    duration: '0:44',
    plays: 53600,
    reach: 44900,
    saves: 2050,
    shares: 930,
    completionPct: 52.8,
  },
  {
    id: 'reel-05',
    caption: 'Why pacing beats flashy transitions on tutorials',
    publishedDate: 'Nov 10, 2026',
    duration: '0:31',
    plays: 72400,
    reach: 60200,
    saves: 2290,
    shares: 1090,
    completionPct: 66.9,
  },
];

export const BLOG_ARTICLES: BlogArticle[] = [
  {
    slug: 'why-daily-snapshots-matter',
    title: 'Why daily channel snapshots beat ad-hoc dashboard checks',
    excerpt:
      'Native analytics tabs overwrite historical context or hide rolling changes. Keeping your own daily archive lets you compare launches cleanly.',
    category: 'Strategy',
    publishedDate: 'Nov 20, 2026',
    readTime: '5 min read',
    author: 'Editorial Team',
    body: [
      'Most creators only check platform dashboards during the first 48 hours after publishing. Once the next upload arrives, older videos fall out of view and it becomes hard to tell whether a channel is compounding or simply riding a single spike.',
      'Recording a structured daily snapshot in your own database fixes that gap. Every 24 hours, a scheduled job stores subscriber counts, views, watch hours, reach, and engagements keyed by channel timezone.',
      'With an immutable historical log, you can compare every video launch at Day 1, Day 7, and Day 30 on equal footing rather than relying on memory or screenshots.',
    ],
  },
  {
    slug: 'reading-youtube-retention-curves',
    title: 'Reading YouTube retention alongside click-through rate',
    excerpt:
      'High CTR with sharp early drop-off usually signals a packaging mismatch rather than weak pacing. Here is how to separate the two.',
    category: 'YouTube',
    publishedDate: 'Nov 12, 2026',
    readTime: '6 min read',
    author: 'Editorial Team',
    body: [
      'Click-through rate and average percentage viewed answer different questions. CTR reflects the promise made by your title and thumbnail; retention measures whether the opening delivered on that promise.',
      'Grouping long-form videos and Shorts separately inside reporting tables prevents short loops from distorting channel-wide averages.',
      'When CreatorPulse connects to the YouTube Data and Analytics APIs, each video record will be archived with duration, format, CTR, and average view duration so format cohorts stay clean.',
    ],
  },
  {
    slug: 'reels-saves-vs-shares',
    title: 'Interpreting Instagram Reels saves, shares, and completion rate',
    excerpt:
      'Raw play counts rarely explain which vertical posts build a durable audience. Look at saves per reach and completion together.',
    category: 'Instagram',
    publishedDate: 'Nov 03, 2026',
    readTime: '4 min read',
    author: 'Editorial Team',
    body: [
      'A Reel with high plays and very few saves often reached passive viewers through novelty alone. By contrast, tutorials and checklists routinely produce higher save-to-reach ratios and stronger repeat visits.',
      'Tracking completion rate beside video duration keeps comparisons honest: a 22-second tip should not be judged against a 55-second mini-story without normalizing for length.',
    ],
  },
  {
    slug: 'foundation-architecture-notes',
    title: 'Designing a resilient sync pipeline with MongoDB and BullMQ',
    excerpt:
      'A look inside the planned data model for daily rollups, idempotent snapshot writes, and rate-limit-aware background workers.',
    category: 'Architecture',
    publishedDate: 'Oct 27, 2026',
    readTime: '7 min read',
    author: 'Engineering Notes',
    body: [
      'Social platform APIs enforce strict quotas and occasionally deliver delayed metrics. Running sync requests synchronously during user page loads makes dashboards slow and fragile.',
      'Our foundation defines compound unique indexes on (channelId, snapshotDate) inside Mongoose schemas so scheduled BullMQ jobs can safely retry without duplicating rows.',
      'As OAuth credentials and worker infrastructure are configured, each platform queue will isolate rate limits, backoff policies, and backfill runs.',
    ],
  },
];

export const PRICING_TIERS: PricingTier[] = [
  {
    id: 'starter',
    name: 'Starter',
    audience: 'For solo creators tracking one channel',
    monthlyPrice: 0,
    annualPrice: 0,
    description: 'Planned entry tier for evaluating daily snapshots and core video or Reel tables.',
    limits: {
      channels: '1 YouTube or Instagram profile',
      history: '90 days rolling archive',
      syncCadence: 'Daily snapshot (planned)',
      exports: 'CSV export',
      seats: '1 workspace member',
    },
    features: [
      'Daily channel follower and reach snapshots',
      'Individual video and Reel performance tables',
      'Light and dark workspace themes',
    ],
  },
  {
    id: 'creator',
    name: 'Creator',
    audience: 'For cross-platform creators publishing weekly',
    monthlyPrice: 19,
    annualPrice: 15,
    description: 'Planned tier for pairing YouTube long-form, Shorts, and Instagram Reels side by side.',
    limits: {
      channels: 'Up to 4 connected profiles',
      history: '2 years historical archive',
      syncCadence: 'Daily + manual refresh (planned)',
      exports: 'CSV and PDF summaries',
      seats: '2 workspace members',
    },
    features: [
      'Unified YouTube and Instagram timeline charts',
      'Launch comparisons at Day 1, 7, and 30',
      'Scheduled weekly email digest (planned)',
    ],
    highlighted: true,
  },
  {
    id: 'studio',
    name: 'Studio',
    audience: 'For production teams and talent managers',
    monthlyPrice: 49,
    annualPrice: 39,
    description: 'Planned multi-channel workspace for agencies and studios managing creator rosters.',
    limits: {
      channels: 'Up to 15 connected profiles',
      history: 'Unlimited archive retention',
      syncCadence: 'Priority queue sync (planned)',
      exports: 'CSV, PDF, and API export',
      seats: '10 workspace members',
    },
    features: [
      'Multi-channel rollup reporting across rosters',
      'Role-based workspace access controls (planned)',
      'Dedicated onboarding and custom retention rules',
    ],
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'Are YouTube and Instagram OAuth connections live right now?',
    answer:
      'No. This is the initial UI and architecture foundation. No live OAuth connections or fake social syncs are active yet. Dashboard charts display clearly labeled demo preview data solely to validate layout and reporting workflows.',
  },
  {
    question: 'Which database and background queue architecture is prepared?',
    answer:
      'The backend foundation includes Mongoose schemas designed for MongoDB Atlas (users, connected channels, daily snapshots, individual videos, Reels, and contact inquiries) alongside typed queue contracts prepared for Redis and BullMQ workers.',
  },
  {
    question: 'Are private dashboard routes blocked from search engines?',
    answer:
      'Yes. Routes under /app, /login, and /register send both server-side X-Robots-Tag: noindex, nofollow headers and HTML robots meta tags, and they are excluded from /robots.txt and /sitemap.xml.',
  },
  {
    question: 'Are the prices shown final?',
    answer:
      'The pricing page shows placeholder tiers to establish layout structure, concrete feature limits, and billing cadence toggles prior to public launch.',
  },
  {
    question: 'How will API credentials be handled when integrations are added?',
    answer:
      'All database URIs, Redis URLs, and OAuth client secrets remain strictly in server-side environment variables documented in .env.example and are never exposed to client bundles.',
  },
];
