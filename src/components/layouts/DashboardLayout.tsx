import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  Clapperboard,
  FileText,
  Film,
  GitCompareArrows,
  Instagram,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  TrendingUp,
  User,
  X,
  Youtube,
} from 'lucide-react';
import { BrandMark } from '../brand/BrandMark';
import { DataModeBadge } from '../dashboard/DataModeBadge';
import { EASE_OUT_EXPO, PageTransition, SPRING_CRISP } from '../motion/MotionPrimitives';
import { ThemeToggle } from '../ui/ThemeToggle';
import { useTracking } from '../../context/TrackingContext';

interface SidebarNavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: typeof LayoutDashboard;
}

const SIDEBAR_GROUPS: Array<{ heading: string; items: SidebarNavItem[] }> = [
  {
    heading: 'Analytics',
    items: [
      { to: '/app', label: 'Overview', end: true, icon: LayoutDashboard },
      { to: '/app/reports', label: 'Daily Reports', icon: FileText },
      { to: '/app/growth', label: 'Growth Analytics', icon: TrendingUp },
      { to: '/app/compare', label: 'Content Comparison', icon: GitCompareArrows },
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
    items: [{ to: '/app/settings', label: 'Settings & Privacy', icon: Settings }],
  },
];

interface DemoNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  unread: boolean;
}

const INITIAL_NOTIFICATIONS: DemoNotification[] = [
  {
    id: 'n1',
    title: 'DEMO DATA archive loaded',
    detail: '365 days of sample YouTube and Instagram records are ready for UI preview.',
    time: 'Today',
    unread: true,
  },
  {
    id: 'n2',
    title: 'Optional YouTube OAuth available',
    detail: 'Connect YouTube anytime from Overview, YouTube Analytics, or Settings — no account required.',
    time: 'OAuth',
    unread: true,
  },
  {
    id: 'n3',
    title: 'CSV export ready',
    detail: 'Export any filtered Daily Reports range directly from Daily Reports.',
    time: 'Tip',
    unread: false,
  },
];

const SIDEBAR_KEY = 'cp_sidebar_collapsed';
const PREFS_KEY = 'ca_workspace_prefs_v2';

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
  if (pathname === '/app/growth') return { current: 'Growth Analytics' };
  if (pathname === '/app/compare') return { current: 'Content Comparison' };
  if (pathname === '/app/settings') return { current: 'Account Settings' };
  return { current: 'Workspace' };
}

function readProfile() {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { displayName?: string; email?: string };
      return {
        name: parsed.displayName || 'Guest Workspace',
        email: parsed.email || 'No login required',
      };
    }
  } catch {
    // Ignore storage read errors.
  }
  return { name: 'Guest Workspace', email: 'No login required' };
}

export function DashboardLayout({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<DemoNotification[]>(INITIAL_NOTIFICATIONS);
  const [profile, setProfile] = useState(() =>
    typeof window !== 'undefined' ? readProfile() : { name: 'Demo Creator', email: 'creator@example.com' }
  );

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const { dataMode } = useTracking();
  const breadcrumb = resolveBreadcrumb(location.pathname);
  const unreadCount = notifications.filter((n) => n.unread).length;

  useEffect(() => {
    setDrawerOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
    setProfile(readProfile());
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage write errors.
      }
      return next;
    });
  }

  function markAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  }

  const initials = profile.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'CP';

  const renderSidebarBody = (isMobileDrawer: boolean) => {
    const isRail = !isMobileDrawer && collapsed;
    return (
      <div className="flex flex-col h-full">
        <div
          className={`h-16 border-b border-slate-200 dark:border-slate-800 shrink-0 flex items-center ${
            isRail ? 'justify-center px-2' : 'justify-between px-5'
          }`}
        >
          {isRail ? (
            <Link
              to="/app"
              aria-label="CreatorPulse home"
              title="CreatorPulse"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:opacity-85 transition-opacity"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="20" height="20" rx="5" className="fill-blue-700 dark:fill-blue-600" />
                <path d="M7 15.5V11.5M12 15.5V8.5M17 15.5V10.5" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </Link>
          ) : (
            <BrandMark to="/app" />
          )}

          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close sidebar"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <nav
          aria-label="Dashboard navigation"
          className={`flex-1 overflow-y-auto py-5 space-y-6 ${isRail ? 'px-2' : 'px-3'}`}
        >
          {SIDEBAR_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              {!isRail && (
                <p className="px-3 pb-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  {group.heading}
                </p>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    title={isRail ? item.label : undefined}
                    aria-label={isRail ? item.label : undefined}
                    className={({ isActive }) =>
                      `relative flex items-center rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                        isRail ? 'justify-center p-2.5' : 'gap-3 px-3 py-2'
                      } ${
                        isActive
                          ? 'text-blue-800 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId={isMobileDrawer ? 'sidebar-active-mobile' : 'sidebar-active-desktop'}
                            transition={SPRING_CRISP}
                            className="absolute inset-0 rounded-lg bg-blue-50 dark:bg-blue-950/60"
                            aria-hidden="true"
                          />
                        )}
                        <Icon className="relative z-10 w-4 h-4 shrink-0" aria-hidden="true" />
                        {!isRail && <span className="relative z-10 truncate">{item.label}</span>}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={`border-t border-slate-200 dark:border-slate-800 shrink-0 ${isRail ? 'p-2 flex flex-col items-center gap-2' : 'p-4 space-y-3'}`}>
          {!isRail && (
            <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
              <BarChart3 className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
              <p className="leading-relaxed">
                Guest Mode active. No mandatory login. Optional OAuth is available in Settings.
              </p>
            </div>
          )}

          {!isMobileDrawer && (
            <button
              type="button"
              onClick={toggleCollapsed}
              title={isRail ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isRail ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${
                isRail ? 'justify-center w-9 h-9' : 'px-2 py-1.5 w-full'
              }`}
            >
              {isRail ? (
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Collapse sidebar</span>
                </>
              )}
            </button>
          )}

          <Link
            to="/"
            title={isRail ? 'Back to public site' : undefined}
            aria-label={isRail ? 'Back to public site' : undefined}
            className={`inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors ${
              isRail ? 'justify-center w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800' : 'px-2 py-1'
            }`}
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {!isRail && <span>Back to public site</span>}
          </Link>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#080D1A] text-slate-900 dark:text-slate-100">
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] transition-[width] duration-200 ${
          collapsed ? 'lg:w-[72px]' : 'lg:w-64'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile slide-over drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.button
              type="button"
              aria-label="Close navigation overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={SPRING_CRISP}
              className="relative w-72 max-w-[85vw] bg-white dark:bg-[#0B1120] border-r border-slate-200 dark:border-slate-800 h-full shadow-xl"
            >
              {renderSidebarBody(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main content area */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ${
          collapsed ? 'lg:pl-[72px]' : 'lg:pl-64'
        }`}
      >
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
                CreatorPulse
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

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden md:flex items-center mr-1">
              <DataModeBadge mode={dataMode} compact />
            </div>
            <ThemeToggle />

            {/* Notifications popover */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  setProfileOpen(false);
                }}
                aria-expanded={notifOpen}
                aria-label="Workspace notifications"
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-700 dark:bg-blue-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    role="dialog"
                    aria-label="Notifications"
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                    className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] origin-top-right rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] shadow-xl overflow-hidden z-40"
                  >
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Notifications
                      </h2>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markAllRead}
                          className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
                      {notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`px-4 py-3 space-y-1 ${
                            n.unread ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {n.title}
                            </p>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                              {n.time}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {n.detail}
                          </p>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Profile menu */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((prev) => !prev);
                  setNotifOpen(false);
                }}
                aria-expanded={profileOpen}
                aria-label="Open profile menu"
                className="inline-flex items-center gap-2 pl-1.5 pr-2.5 h-9 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <span className="w-6 h-6 rounded-md bg-blue-700 dark:bg-blue-600 text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                  {initials}
                </span>
                <span className="hidden sm:inline text-xs font-medium text-slate-800 dark:text-slate-200 max-w-[110px] truncate">
                  {profile.name}
                </span>
              </button>

              <AnimatePresence>
                {profileOpen && (
                  <motion.div
                    role="menu"
                    aria-label="Profile menu"
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                    className="absolute right-0 mt-2 w-56 origin-top-right rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] shadow-xl overflow-hidden z-40"
                  >
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {profile.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {profile.email}
                      </p>
                    </div>
                    <div className="py-1 text-sm">
                      <Link
                        to="/app/settings"
                        role="menuitem"
                        className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      >
                        <User className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Account Settings
                      </Link>
                      <Link
                        to="/app/growth"
                        role="menuitem"
                        className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      >
                        <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Growth Analytics
                      </Link>
                      <Link
                        to="/app/compare"
                        role="menuitem"
                        className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      >
                        <GitCompareArrows className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Content Comparison
                      </Link>
                    </div>
                    <div className="border-t border-slate-200 dark:border-slate-800 py-1 text-sm">
                      <Link
                        to="/"
                        role="menuitem"
                        className="flex items-center gap-2.5 px-4 py-2 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      >
                        <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Back to CreatorPulse
                      </Link>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-8 max-w-[1400px] w-full mx-auto min-w-0">
          <PageTransition pageKey={location.pathname}>{children}</PageTransition>
        </main>
      </div>
    </div>
  );
}
