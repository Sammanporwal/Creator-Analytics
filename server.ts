import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { assertProductionEnv, getServerEnv, validateProductionEnv } from './src/server/config/env.js';
import {
  disconnectMongoDB,
  getMongoConnectionStatus,
  initializeMongoDBForStartup,
} from './src/server/db/mongoose.js';
import { apiRouter } from './src/server/routes/api.js';
import { oauthCallbackRouter } from './src/server/routes/oauthCallback.js';
import { logSecurityEvent } from './src/server/security/logger.js';
import {
  disconnectRedis,
  getRedisConnectionStatus,
  initializeRedisForStartup,
} from './src/server/security/redis.js';
import {
  clientLogKey,
  resolveSafeOrigin,
} from './src/server/security/requestGuard.js';
import {
  PUBLIC_SITEMAP_ROUTES,
  SITE_NAME,
  buildCanonicalUrl,
  buildStructuredData,
  getRouteSeo,
  isPrivatePath,
} from './src/shared/seo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const env = getServerEnv();

// Fail fast in production if required security/environment variables are missing or invalid.
assertProductionEnv(env);
const envCheck = validateProductionEnv(env);
for (const warning of envCheck.warnings) {
  logSecurityEvent('warn', 'server_config_warning', { message: warning });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildCspHeader(nonce: string): string {
  const scriptSrc = env.isProduction
    ? `script-src 'self' 'nonce-${nonce}'`
    : `script-src 'self' 'nonce-${nonce}' 'unsafe-inline'`;
  const connectSrc = env.isProduction
    ? "connect-src 'self'"
    : "connect-src 'self' ws: wss:";

  const directives = [
    "default-src 'self'",
    scriptSrc,
    // Recharts and Tailwind apply inline style attributes for layout & chart sizing.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    connectSrc,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${env.cspFrameAncestors.join(' ')}`,
    ...(env.isProduction ? ['upgrade-insecure-requests'] : []),
  ];

  return directives.join('; ');
}

function injectSeoIntoHtml(
  template: string,
  pathname: string,
  origin: string,
  nonce: string
): string {
  const meta = getRouteSeo(pathname);
  const canonicalUrl = buildCanonicalUrl(origin, pathname);
  const robotsContent = meta.indexable ? 'index, follow' : 'noindex, nofollow';
  const structuredData = buildStructuredData(meta, canonicalUrl);

  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.description);
  const safeCanonical = escapeHtml(canonicalUrl);
  const safeSiteName = escapeHtml(SITE_NAME);

  const dynamicHead = [
    `<title>${safeTitle}</title>`,
    `<meta name="description" content="${safeDesc}" />`,
    `<meta name="robots" content="${robotsContent}" />`,
    meta.indexable ? `<link rel="canonical" href="${safeCanonical}" />` : '',
    `<meta property="og:type" content="${meta.ogType || 'website'}" />`,
    `<meta property="og:site_name" content="${safeSiteName}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    meta.indexable ? `<meta property="og:url" content="${safeCanonical}" />` : '',
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    structuredData
      ? `<script nonce="${nonce}" type="application/ld+json">${JSON.stringify(structuredData).replace(/</g, '\\u003c')}</script>`
      : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  // Remove static baseline SEO tags before inserting per-route tags to avoid duplicates.
  const stripped = template
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>/i, '')
    .replace(/<meta\s+name="robots"[^>]*>/i, '')
    .replace(/<link\s+rel="canonical"[^>]*>/i, '')
    .replace(/<meta\s+property="og:type"[^>]*>/i, '')
    .replace(/<meta\s+property="og:site_name"[^>]*>/i, '')
    .replace(/<meta\s+property="og:title"[^>]*>/i, '')
    .replace(/<meta\s+property="og:description"[^>]*>/i, '')
    .replace(/<meta\s+name="twitter:card"[^>]*>/i, '')
    .replace(/<meta\s+name="twitter:title"[^>]*>/i, '')
    .replace(/<meta\s+name="twitter:description"[^>]*>/i, '')
    .replace('<!--CSP_NONCE-->', nonce);

  return stripped.replace('<!--SEO_HEAD_SLOT-->', dynamicHead);
}

async function createServer() {
  // Connect MongoDB before listening so production never boots silently disconnected.
  await initializeMongoDBForStartup();
  // Warm Redis eagerly (bounded wait) so initial health/rate-limited requests avoid cold-start races.
  const cacheStartup = await initializeRedisForStartup();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);

  // Strict request body size caps.
  app.use(express.json({ limit: '64kb', strict: true }));
  app.use(express.urlencoded({ extended: false, limit: '16kb', parameterLimit: 32 }));

  // Handle malformed JSON bodies safely without leaking parser internals or stack traces.
  app.use((err: Error & { status?: number; type?: string }, req: Request, res: Response, next: NextFunction) => {
    if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large' || (err instanceof SyntaxError && err.status === 400))) {
      const tooLarge = err.type === 'entity.too.large';
      logSecurityEvent(
        'warn',
        'malformed_json',
        { path: req.originalUrl.split('?')[0], tooLarge },
        clientLogKey(req)
      );
      res.status(tooLarge ? 413 : 400).json({
        ok: false,
        error: tooLarge
          ? 'Request payload exceeds the maximum allowed size.'
          : 'Malformed JSON request body.',
      });
      return;
    }
    next(err);
  });

  // Security headers & SEO crawl-control headers
  app.use((req, res, next) => {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.locals.cspNonce = nonce;

    res.setHeader('Content-Security-Policy', buildCspHeader(nonce));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    // Emit HSTS strictly in production over HTTPS.
    if (env.isProduction && req.secure) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains; preload'
      );
    }

    const pathname = req.originalUrl.split('?')[0] || '/';
    if (isPrivatePath(pathname)) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
  });

  // Dynamic robots.txt keeping private dashboard and auth routes out of indexing
  app.get('/robots.txt', (req, res) => {
    const origin = resolveSafeOrigin(req);
    const body = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /app',
      'Disallow: /app/',
      'Disallow: /login',
      'Disallow: /register',
      'Disallow: /api/',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      '',
    ].join('\n');
    res.type('text/plain').send(body);
  });

  // Dynamic XML sitemap listing all public indexable routes
  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveSafeOrigin(req);
    const today = new Date().toISOString().split('T')[0];
    const urls = PUBLIC_SITEMAP_ROUTES.map((route) => {
      const loc = escapeHtml(buildCanonicalUrl(origin, route.path));
      return [
        '  <url>',
        `    <loc>${loc}</loc>`,
        `    <lastmod>${today}</lastmod>`,
        `    <changefreq>${route.changefreq || 'weekly'}</changefreq>`,
        `    <priority>${route.priority || '0.7'}</priority>`,
        '  </url>',
      ].join('\n');
    }).join('\n');

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      urls,
      '</urlset>',
    ].join('\n');
    res.type('application/xml').send(xml);
  });

  // API routes
  app.use('/api', apiRouter);

  // Official OAuth callback route (mounted before Vite / static SPA fallback)
  app.use(oauthCallbackRouter);

  if (!env.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const pathname = url.split('?')[0] || '/';
        const indexPath = path.resolve(__dirname, 'index.html');
        let template = fs.readFileSync(indexPath, 'utf-8');
        const nonce = String(res.locals.cspNonce || '');
        template = await vite.transformIndexHtml(url, template);
        const html = injectSeoIntoHtml(template, pathname, resolveSafeOrigin(req), nonce);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.resolve(distDir, 'index.html');
    app.use(
      express.static(distDir, {
        index: false,
        dotfiles: 'deny',
        maxAge: '1h',
      })
    );

    app.use('*', (req, res) => {
      const pathname = req.originalUrl.split('?')[0] || '/';
      const nonce = String(res.locals.cspNonce || '');
      const template = fs.readFileSync(indexPath, 'utf-8');
      const html = injectSeoIntoHtml(template, pathname, resolveSafeOrigin(req), nonce);
      res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
    });
  }

  // Global safe error handler — never expose internal stack traces or raw error messages.
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    const isApi = req.originalUrl.startsWith('/api');
    logSecurityEvent('error', 'api_error', {
      path: req.originalUrl.split('?')[0],
      method: req.method,
      errorName: err?.name || 'Error',
    });
    if (res.headersSent) return;
    if (isApi) {
      res.status(500).json({ ok: false, error: 'An unexpected server error occurred.' });
      return;
    }
    res.status(500).type('text/plain').send('Internal Server Error');
  });

  const server = app.listen(env.port, '0.0.0.0', () => {
    logSecurityEvent('info', 'server_started', {
      port: env.port,
      nodeEnv: env.nodeEnv,
      trustProxy: String(env.trustProxy),
      trustCloudflareHeaders: env.trustCloudflareHeaders,
      mongoStatus: getMongoConnectionStatus(),
      cacheStatus: getRedisConnectionStatus(),
      ...(cacheStartup.config
        ? {
            cacheScheme: cacheStartup.config.scheme,
            cacheUseTls: cacheStartup.config.useTls,
            cacheUrlValid: cacheStartup.config.urlValid,
            cacheHasAuth: cacheStartup.config.hasUsername || cacheStartup.config.hasPassword,
          }
        : {}),
      ...(cacheStartup.error ? { cacheErrorCategory: cacheStartup.error.category } : {}),
      ...(cacheStartup.hadTcpConnect !== undefined ? { cacheHadTcpConnect: cacheStartup.hadTcpConnect } : {}),
    });
  });

  // Defensive server timeouts against slowloris / stalled requests.
  server.requestTimeout = env.requestTimeoutMs;
  server.headersTimeout = Math.min(env.requestTimeoutMs + 2000, 20_000);
  server.keepAliveTimeout = 5000;

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: exitCode === 0 ? 'info' : 'error',
        category: 'security',
        event: 'shutdown',
        signal,
      })
    );
    server.close(async () => {
      await Promise.allSettled([disconnectMongoDB(), disconnectRedis()]);
      process.exit(exitCode);
    });
    setTimeout(() => process.exit(exitCode === 0 ? 1 : exitCode), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('unhandledRejection', (reason) => {
    logSecurityEvent('error', 'api_error', {
      source: 'unhandledRejection',
      errorName: reason instanceof Error ? reason.name : 'UnhandledRejection',
    });
    shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (err) => {
    logSecurityEvent('error', 'api_error', {
      source: 'uncaughtException',
      errorName: err?.name || 'UncaughtException',
    });
    shutdown('uncaughtException', 1);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? `${err.name}: ${err.message}` : 'StartupError');
  process.exit(1);
});
