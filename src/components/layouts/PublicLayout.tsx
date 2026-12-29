import { useState, useEffect, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowRight, Menu, X } from 'lucide-react';
import { BrandMark } from '../brand/BrandMark';
import { ThemeToggle } from '../ui/ThemeToggle';

const PRIMARY_NAV = [
  { to: '/features', label: 'Features' },
  { to: '/youtube-analytics', label: 'YouTube' },
  { to: '/instagram-analytics', label: 'Instagram' },
  { to: '/blog', label: 'Blog' },
];

export function PublicLayout({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#050811] text-slate-900 dark:text-slate-100">
      {/* Sticky Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-white/[0.07] bg-white/85 dark:bg-[#050811]/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <BrandMark to="/" />

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-sm font-medium"
          >
            {PRIMARY_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `relative whitespace-nowrap shrink-0 py-1.5 transition-colors duration-150 ${
                    isActive
                      ? 'text-slate-900 dark:text-white after:absolute after:left-0 after:right-0 after:-bottom-[1px] after:h-[2px] after:rounded-full after:bg-gradient-to-r after:from-blue-500 after:to-cyan-400'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-3 shrink-0">
            <ThemeToggle />
            <Link
              to="/login"
              className="px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Sign in
            </Link>
            <Link
              to="/app"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 rounded-lg shadow-sm shadow-blue-950/30 ring-1 ring-white/10 transition-all duration-150 whitespace-nowrap shrink-0"
            >
              Open Dashboard
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="flex md:hidden items-center gap-2 shrink-0">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-menu"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div
            id="mobile-nav-menu"
            className="md:hidden border-t border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#070C18] px-4 py-4 space-y-1"
          >
            {PRIMARY_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `block px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <div className="pt-3 mt-3 border-t border-slate-200 dark:border-white/[0.07] flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-1 px-1 pb-1">
                <Link
                  to="/about"
                  className="px-2 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  About
                </Link>
                <Link
                  to="/contact"
                  className="px-2 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  Contact
                </Link>
                <Link
                  to="/privacy"
                  className="px-2 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  Privacy Policy
                </Link>
                <Link
                  to="/terms"
                  className="px-2 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  Terms
                </Link>
              </div>
              <Link
                to="/login"
                className="px-3 py-2.5 text-center text-sm font-medium rounded-lg border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
              >
                Sign in
              </Link>
              <Link
                to="/app"
                className="px-3 py-2.5 text-center text-sm font-medium rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white"
              >
                Open Dashboard
              </Link>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-slate-200/80 dark:border-white/[0.07] bg-slate-50 dark:bg-[#04070F]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
            <div className="md:col-span-4 space-y-4">
              <BrandMark to="/" />
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-xs">
                Privacy-first YouTube and Instagram analytics platform. Know Your Growth. Every Single Day.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-500">
                No mandatory login · Optional OAuth · Read-only permissions
              </p>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Product</h3>
              <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
                <li>
                  <Link to="/features" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Features
                  </Link>
                </li>
                <li>
                  <Link to="/youtube-analytics" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    YouTube Analytics
                  </Link>
                </li>
                <li>
                  <Link to="/instagram-analytics" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Instagram Analytics
                  </Link>
                </li>
                <li>
                  <Link to="/app" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Open Dashboard
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Company</h3>
              <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
                <li>
                  <Link to="/about" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    About
                  </Link>
                </li>
                <li>
                  <Link to="/blog" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Blog
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Contact
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Legal</h3>
              <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
                <li>
                  <Link to="/privacy" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Terms of Service
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Resources</h3>
              <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
                <li>
                  <Link to="/app/settings" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Connect YouTube (optional)
                  </Link>
                </li>
                <li>
                  <a href="/sitemap.xml" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Sitemap XML
                  </a>
                </li>
                <li>
                  <a href="/robots.txt" className="hover:text-slate-900 dark:hover:text-white transition-colors">
                    Robots.txt
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-14 pt-6 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <p>&copy; {new Date().getFullYear()} CreatorPulse. Know Your Growth. Every Single Day.</p>
            <p>All sample preview figures are clearly labeled DEMO DATA.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
