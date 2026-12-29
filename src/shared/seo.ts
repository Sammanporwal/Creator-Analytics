/**
 * Shared SEO metadata registry used by both the Express server
 * (for initial HTML tag injection, sitemap.xml, and robots.txt)
 * and the React client router (for document title & meta updates on navigation).
 */

export interface RouteSeoMeta {
  path: string;
  title: string;
  description: string;
  indexable: boolean;
  priority?: string;
  changefreq?: 'daily' | 'weekly' | 'monthly';
  ogType?: 'website' | 'article';
  schemaType?: 'SoftwareApplication' | 'WebPage' | 'FAQPage' | 'AboutPage' | 'ContactPage';
}

export const SITE_NAME = 'CreatorPulse';
export const SITE_TAGLINE = 'Know Your Growth. Every Single Day.';
export const DEFAULT_DESCRIPTION =
  'Daily YouTube and Instagram Analytics Platform. Know Your Growth. Every Single Day.';

export const ROUTE_SEO_LIST: RouteSeoMeta[] = [
  {
    path: '/',
    title: 'CreatorPulse – Know Your Growth. Every Single Day.',
    description:
      'Daily YouTube and Instagram Analytics Platform. Track channel performance, individual videos, Reels, and historical growth trends with CreatorPulse.',
    indexable: true,
    priority: '1.0',
    changefreq: 'weekly',
    ogType: 'website',
    schemaType: 'SoftwareApplication',
  },
  {
    path: '/features',
    title: 'Features – Daily Snapshots & Multi-Platform Reporting | CreatorPulse',
    description:
      'Explore daily channel snapshots, video and Reel performance tracking, historical comparisons, and automated reporting in CreatorPulse.',
    indexable: true,
    priority: '0.9',
    changefreq: 'weekly',
    ogType: 'website',
    schemaType: 'WebPage',
  },
  {
    path: '/youtube-analytics',
    title: 'YouTube Analytics – Channel, Video & Retention Tracking | CreatorPulse',
    description:
      'Monitor daily YouTube channel growth, individual video views, watch time, and subscriber changes with CreatorPulse.',
    indexable: true,
    priority: '0.9',
    changefreq: 'weekly',
    ogType: 'website',
    schemaType: 'WebPage',
  },
  {
    path: '/instagram-analytics',
    title: 'Instagram Analytics – Account Reach & Reels Insights | CreatorPulse',
    description:
      'Track daily Instagram account growth, Reels reach, saves, shares, and completion rates over time with CreatorPulse.',
    indexable: true,
    priority: '0.9',
    changefreq: 'weekly',
    ogType: 'website',
    schemaType: 'WebPage',
  },
  {
    path: '/blog',
    title: 'Blog – Measurement Guides & Creator Data Strategy | CreatorPulse',
    description:
      'Practical guides on YouTube retention diagnostics, Instagram Reels benchmarks, historical cohort tracking, and creator studio operations.',
    indexable: true,
    priority: '0.8',
    changefreq: 'weekly',
    ogType: 'website',
    schemaType: 'WebPage',
  },
  {
    path: '/about',
    title: 'About – Product Principles & Architecture | CreatorPulse',
    description:
      'Learn why CreatorPulse focuses on durable historical data, transparent metrics, and clean tooling for independent creators and teams.',
    indexable: true,
    priority: '0.6',
    changefreq: 'monthly',
    ogType: 'website',
    schemaType: 'AboutPage',
  },
  {
    path: '/contact',
    title: 'Contact – Early Access & Support | CreatorPulse',
    description:
      'Reach out for early access, onboarding inquiries, or technical questions about our privacy-first YouTube and Instagram analytics platform.',
    indexable: true,
    priority: '0.6',
    changefreq: 'monthly',
    ogType: 'website',
    schemaType: 'ContactPage',
  },
  {
    path: '/privacy',
    title: 'Privacy Policy – No Mandatory Login & Optional OAuth | CreatorPulse',
    description:
      'Learn how CreatorPulse handles guest tracking identifiers, browser-saved preferences, optional read-only OAuth connections, and user-controlled disconnection.',
    indexable: true,
    priority: '0.5',
    changefreq: 'monthly',
    ogType: 'website',
    schemaType: 'WebPage',
  },
  {
    path: '/terms',
    title: 'Terms of Service | CreatorPulse',
    description:
      'Review the plain-language terms for using CreatorPulse guest analytics, public tracking, and optional connected analytics.',
    indexable: true,
    priority: '0.5',
    changefreq: 'monthly',
    ogType: 'website',
    schemaType: 'WebPage',
  },
  {
    path: '/login',
    title: 'Sign In | CreatorPulse',
    description: 'Sign in to your CreatorPulse workspace to review channel snapshots and reports.',
    indexable: false,
  },
  {
    path: '/register',
    title: 'Create Account | CreatorPulse',
    description: 'Create your CreatorPulse workspace account to prepare your channel reporting setup.',
    indexable: false,
  },
  {
    path: '/app',
    title: 'Dashboard Overview | CreatorPulse',
    description: 'Private CreatorPulse workspace overview.',
    indexable: false,
  },
  {
    path: '/app/youtube',
    title: 'YouTube Channel | CreatorPulse',
    description: 'Private YouTube analytics workspace.',
    indexable: false,
  },
  {
    path: '/app/instagram',
    title: 'Instagram Account | CreatorPulse',
    description: 'Private Instagram analytics workspace.',
    indexable: false,
  },
  {
    path: '/app/videos',
    title: 'Videos | CreatorPulse',
    description: 'Individual YouTube video performance table.',
    indexable: false,
  },
  {
    path: '/app/reels',
    title: 'Reels | CreatorPulse',
    description: 'Individual Instagram Reels performance table.',
    indexable: false,
  },
  {
    path: '/app/reports',
    title: 'Daily Reports | CreatorPulse',
    description: 'Daily performance table and CSV export workspace.',
    indexable: false,
  },
  {
    path: '/app/growth',
    title: 'Growth Analytics | CreatorPulse',
    description: 'Track daily, weekly, and monthly audience growth across YouTube and Instagram.',
    indexable: false,
  },
  {
    path: '/app/compare',
    title: 'Content Comparison | CreatorPulse',
    description: 'Compare YouTube vs Instagram, videos, and Reels side by side.',
    indexable: false,
  },
  {
    path: '/app/settings',
    title: 'Settings & Privacy | CreatorPulse',
    description: 'Guest tracking, optional OAuth connections, backend readiness, and workspace preferences.',
    indexable: false,
  },
];

export const PUBLIC_SITEMAP_ROUTES = ROUTE_SEO_LIST.filter((r) => r.indexable);

export function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  const cleaned = pathname.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return cleaned || '/';
}

export function getRouteSeo(pathname: string): RouteSeoMeta {
  const normalized = normalizePathname(pathname);
  const exact = ROUTE_SEO_LIST.find((r) => r.path === normalized);
  if (exact) return exact;

  if (normalized.startsWith('/app/videos/')) {
    return {
      path: normalized,
      title: `Video Details | ${SITE_NAME}`,
      description: 'Individual YouTube video daily performance history.',
      indexable: false,
    };
  }

  if (normalized.startsWith('/app/reels/')) {
    return {
      path: normalized,
      title: `Reel Details | ${SITE_NAME}`,
      description: 'Individual Instagram Reel daily performance history.',
      indexable: false,
    };
  }

  if (normalized.startsWith('/app')) {
    return {
      path: normalized,
      title: `Workspace | ${SITE_NAME}`,
      description: 'Private CreatorPulse workspace.',
      indexable: false,
    };
  }

  return {
    path: normalized,
    title: `Page Not Found | ${SITE_NAME}`,
    description: DEFAULT_DESCRIPTION,
    indexable: false,
  };
}

export function isPrivatePath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return (
    normalized === '/app' ||
    normalized.startsWith('/app/') ||
    normalized === '/login' ||
    normalized === '/register' ||
    normalized.startsWith('/api/')
  );
}

export function buildCanonicalUrl(origin: string, pathname: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const normalized = normalizePathname(pathname);
  return normalized === '/' ? `${cleanOrigin}/` : `${cleanOrigin}${normalized}`;
}

export function buildStructuredData(meta: RouteSeoMeta, canonicalUrl: string): Record<string, unknown> | null {
  if (!meta.indexable) return null;

  if (meta.schemaType === 'SoftwareApplication') {
    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      url: canonicalUrl,
      description: meta.description,
    };
  }

  return {
    '@context': 'https://schema.org',
    '@type': meta.schemaType || 'WebPage',
    name: meta.title,
    url: canonicalUrl,
    description: meta.description,
    isPartOf: {
      '@type': 'WebSite',
      name: SITE_NAME,
    },
  };
}
