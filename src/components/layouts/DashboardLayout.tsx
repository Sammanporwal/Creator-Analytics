import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Clapperboard,
  FileText,
  Film,
  GitCompareArrows,
  Instagram,
  LayoutDashboard,
  Menu,
  Settings,
  X,
  Youtube,
} from 'lucide-react';
import { BrandMark } from '../brand/BrandMark';
import { ThemeToggle } from '../ui/ThemeToggle';

interface SidebarNavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: typeof LayoutDashboard;
}

const SIDEBAR_GROUPS: Array<{ heading: string; items: SidebarNavItem[] }> = [
  {
    heading: 'Overview',
    items: [
      { to: '/app', label: 'Overview', end: true, icon: LayoutDashboard },
      { to: '/app/reports', label: 'Daily Reports', icon: FileText },
      { to: '/app/growth', label: 'Growth & Compare', icon: GitCompareArrows },
    ],
  },
  {
    heading: 'YouTube',
    items: [
      { to: '/app/youtube', label: 'YouTube Analytics', icon: Youtube },
      { to: '/app/videos', label: 'YouTube Videos', icon: Clapperboard },
    ],
  },
  {
    heading: 'Instagram',
    items: [
      { to: '/app/instagram', label: 'Instagram Analytics', icon: Instagram },
      { to: '/app/reels', label: 'Instagram Reels', icon: Film },
    ],
  },
  {
    heading: 'Workspace',
    items: [{ to: '/app/settings', label: 'Settings', icon: Settings }],
  },
];

function resolveBreadcrumb(pathname: string): { parent?: { label: string; to: string }; current: string } {
  if (pathname === '/app') return { current: 'Overview' };
  if (pathname === '/app/youtube') return { current: 'YouTube Analytics' };
  if (pathname === '/app/instagram') return { current: 'Instagram Analytics' };
  if (pathname === '/app/videos') return { current: 'YouTube Videos' };
  if (pathname.startsWith('/app/videos/')) {
    return { parent: { label: 'YouTube Videos', to: '/app/videos' }, current: 'Video Details' };
  }
  if (pathname === '/app/reels') return { current: 'Instagram Reels' };
  if (pathname.startsWith('/app/reels/')) {
    return { parent: { label: 'Instagram Reels', to: '/app/reels' }, current: 'Reel Details' };
  }
  if (pathname === '/app/reports') return { current: 'Daily Reports' };
  if (pathname === '/app/growth') return { current: 'Growth & Comparison' };
  if (pathname === '/app/settings') return { current: 'Settings' };
  return { current: 'Workspace' };
}

export function DashboardLayout({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const breadcrumb = resolveBreadcrumb(location.pathname);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <BrandMark to="/app" />
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav aria-label="Dashboard navigation" className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        {SIDEBAR_GROUPS.map((group) => (
          <div key={group.heading} className="space-y-1">
            <p className="px-3 pb-1 text-xs font-medium text-slate-500 dark:text-slate-400">
              {group.heading}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
        <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
          <BarChart3 className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
          <p className="leading-relaxed">
            DEMO DATA mode. YouTube and Instagram APIs are not connected yet.
          </p>
        </div>
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to public site
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#080D1A] text-slate-900 dark:text-slate-100">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Close navigation overlay"
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-[#0B1120] border-r border-slate-200 dark:border-slate-800 h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-sm flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sidebar navigation"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <Link
                to="/app"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hidden sm:inline whitespace-nowrap"
              >
                Workspace
              </Link>
              <span className="text-slate-300 dark:text-slate-600 hidden sm:inline" aria-hidden="true">
                /
              </span>
              {breadcrumb.parent && (
                <>
                  <Link
                    to={breadcrumb.parent.to}
                    className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hidden md:inline whitespace-nowrap"
                  >
                    {breadcrumb.parent.label}
                  </Link>
                  <span className="text-slate-300 dark:text-slate-600 hidden md:inline" aria-hidden="true">
                    /
                  </span>
                </>
              )}
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {breadcrumb.current}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
              DEMO DATA
            </span>
            <ThemeToggle />
            <Link
              to="/app/settings"
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Connections
            </Link>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-8 max-w-[1400px] w-full mx-auto min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
