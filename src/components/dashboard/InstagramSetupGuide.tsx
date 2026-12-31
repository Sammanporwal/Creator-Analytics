import { useMemo, useState } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, Instagram } from 'lucide-react';
import { CollapsibleSection } from '../motion/MotionPrimitives';

interface InstagramSetupGuideProps {
  configured: boolean;
  connected: boolean;
  compact?: boolean;
}

const REQUIRED_ENV_VARS = [
  {
    name: 'META_APP_ID',
    required: true,
    purpose: 'Meta App ID from App settings → Basic',
  },
  {
    name: 'META_APP_SECRET',
    required: true,
    purpose: 'Meta App Secret (server-side only)',
  },
  {
    name: 'META_LOGIN_CONFIG_ID',
    required: true,
    purpose: 'Numeric Configuration ID from API setup with Unified login (SUAT, Instagram asset)',
  },
  {
    name: 'META_REDIRECT_URI',
    required: false,
    purpose: 'Optional override (defaults to APP_URL + /auth/callback/instagram)',
  },
  {
    name: 'INSTAGRAM_API_VERSION',
    required: false,
    purpose: 'Optional Meta Graph API version override (defaults to v27.0)',
  },
];

const REQUIRED_PERMISSIONS = [
  {
    scope: 'instagram_basic',
    description: 'Read assigned Instagram Professional profile metadata and media list',
  },
  {
    scope: 'instagram_manage_insights',
    description: 'Read account reach, views, interactions, and per-media insights',
  },
];

const PRODUCTION_REDIRECT_URI = 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram';

export function InstagramSetupGuide({
  configured,
  connected,
  compact = false,
}: InstagramSetupGuideProps) {
  const [copied, setCopied] = useState(false);
  const [troubleshootOpen, setTroubleshootOpen] = useState(false);

  const redirectUri = useMemo(() => {
    if (typeof window === 'undefined' || !window.location?.origin) {
      return PRODUCTION_REDIRECT_URI;
    }
    return `${window.location.origin}/auth/callback/instagram`;
  }, []);

  const isLocalOrigin =
    redirectUri !== PRODUCTION_REDIRECT_URI && /^http:\/\/(localhost|127\.0\.0\.1)/i.test(redirectUri);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(PRODUCTION_REDIRECT_URI);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be blocked in restricted iframes; text remains selectable.
    }
  };

  return (
    <section
      aria-label="Instagram Integration Setup Guide"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D1A] overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Instagram className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Instagram Integration Setup Guide
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Official Meta Instagram API with Unified Login (graph.facebook.com) · read-only · names only
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs font-medium whitespace-nowrap">
          <span
            className={
              configured
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }
          >
            {configured ? 'Configured' : 'Missing'}
          </span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span
            className={
              connected
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-400'
            }
          >
            {connected ? 'Connected' : 'Disconnected'}
          </span>
        </div>
      </div>

      <div className="p-5 space-y-5 text-xs">
        {/* Step 1: Required environment variables */}
        <div className="space-y-2">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            1. Add Render environment variables
          </p>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {REQUIRED_ENV_VARS.map((envVar) => (
              <div
                key={envVar.name}
                className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <code className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                    {envVar.name}
                  </code>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {envVar.required ? 'Required' : 'Optional'}
                  </span>
                </div>
                <span className="text-slate-600 dark:text-slate-400 sm:text-right">
                  {envVar.purpose}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Step 2: Redirect URI */}
        <div className="space-y-2">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            2. Register exact OAuth Redirect URI in Meta Developer Console
          </p>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <code className="flex-1 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] font-mono text-[11px] text-slate-900 dark:text-slate-100 break-all select-all">
              {isLocalOrigin ? PRODUCTION_REDIRECT_URI : redirectUri}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Copy URI
                </>
              )}
            </button>
          </div>
          {isLocalOrigin && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              For local testing, also add <code className="font-mono">{redirectUri}</code> to Valid
              OAuth Redirect URIs.
            </p>
          )}
        </div>

        {/* Step 3: Required read-only permissions */}
        <div className="space-y-2">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            3. Enable read-only permissions in your Unified Login config
          </p>
          <ul className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-4 py-3">
            {REQUIRED_PERMISSIONS.map((perm) => (
              <li
                key={perm.scope}
                className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-2.5"
              >
                <code className="font-mono text-[11px] font-semibold text-fuchsia-700 dark:text-fuchsia-400 shrink-0">
                  {perm.scope}
                </code>
                <span className="text-slate-600 dark:text-slate-400">{perm.description}</span>
              </li>
            ))}
          </ul>
        </div>

        {!compact && (
          <div className="space-y-2">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              4. Account eligibility &amp; activation steps
            </p>
            <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-400 leading-relaxed">
              <li>
                Create a Meta App in{' '}
                <a
                  href="https://developers.facebook.com/apps/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline font-medium"
                >
                  Meta for Developers
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>{' '}
                and open <strong className="text-slate-800 dark:text-slate-200">Use cases → Manage messaging &amp; content on Instagram → Customize → API setup with Unified login</strong>.
              </li>
              <li>
                Create a Facebook Login for Business configuration with <strong className="text-slate-800 dark:text-slate-200">General</strong> variation,{' '}
                <strong className="text-slate-800 dark:text-slate-200">System-user access token (SUAT)</strong>,{' '}
                <strong className="text-slate-800 dark:text-slate-200">Instagram account</strong> as the required business asset, and{' '}
                <code className="font-mono">instagram_basic</code> / <code className="font-mono">instagram_manage_insights</code> only.
              </li>
              <li>
                A <strong className="text-slate-800 dark:text-slate-200">Meta Business Portfolio is required</strong> to assign your Instagram Professional account during login. No Facebook Page is required.
              </li>
              <li>
                Save <code className="font-mono">META_APP_ID</code>, <code className="font-mono">META_APP_SECRET</code>, and{' '}
                <code className="font-mono">META_LOGIN_CONFIG_ID</code> in Render, redeploy, then click{' '}
                <strong className="text-slate-800 dark:text-slate-200">Connect Instagram</strong>.
              </li>
            </ol>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
              Note: Whether creators without a Facebook profile can complete Unified Login depends on Meta’s live login dialog options for your app — verify this directly during testing before promising Facebook-less onboarding.
            </p>

            {/* Collapsible troubleshooting accordion */}
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
              <button
                type="button"
                aria-expanded={troubleshootOpen}
                onClick={() => setTroubleshootOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${troubleshootOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
                Troubleshooting common Unified Login setup errors
              </button>
              <CollapsibleSection isOpen={troubleshootOpen} className="mt-2">
                <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400 bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                  <li>
                    <strong className="text-slate-800 dark:text-slate-200">Empty assigned Instagram accounts:</strong>{' '}
                    Ensure a Business Portfolio and Instagram Professional account were selected during login. In Development Mode, Meta may return an empty list if portfolio ownership or app roles do not match; use <strong>Test Connection</strong> to check token diagnostics.
                  </li>
                  <li>
                    <strong className="text-slate-800 dark:text-slate-200">Redirect URI mismatch:</strong>{' '}
                    The URI in Facebook Login for Business → Settings must match <code className="font-mono">{PRODUCTION_REDIRECT_URI}</code> exactly (no trailing slash).
                  </li>
                  <li>
                    <strong className="text-slate-800 dark:text-slate-200">Missing insights metrics:</strong>{' '}
                    Ensure <code className="font-mono">instagram_manage_insights</code> is enabled in your configuration (and approved via App Review for non-tester users). Note that some account insights require 100+ followers.
                  </li>
                  <li>
                    <strong className="text-slate-800 dark:text-slate-200">Previous token format rejected:</strong>{' '}
                    Tokens issued under the retired <code className="font-mono">graph.instagram.com</code> flow (<code className="font-mono">ig_long_lived</code>) cannot be reused with Unified Login; click Reconnect Instagram.
                  </li>
                  <li>
                    <strong className="text-slate-800 dark:text-slate-200">Revoking access in Meta:</strong>{' '}
                    Disconnecting deletes your encrypted token from CreatorPulse immediately. To revoke access completely on Meta, remove CreatorPulse under Meta Settings → Business Integrations.
                  </li>
                </ul>
              </CollapsibleSection>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
