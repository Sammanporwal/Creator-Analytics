import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getServerEnv } from './src/server/config/env.js';
import { apiRouter } from './src/server/routes/api.js';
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

function resolveOrigin(req: express.Request): string {
  if (env.appUrl) return env.appUrl;
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${env.port}`;
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return `${proto}://${host}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function injectSeoIntoHtml(template: string, pathname: string, origin: string): string {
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
      ? `<script type="application/ld+json">${JSON.stringify(structuredData).replace(/</g, '\\u003c')}</script>`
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
    .replace(/<meta\s+name="twitter:description"[^>]*>/i, '');

  return stripped.replace('<!--SEO_HEAD_SLOT-->', dynamicHead);
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '64kb' }));

  // Baseline security & SEO crawl-control headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (isPrivatePath(req.path)) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
  });

  // Dynamic robots.txt keeping private dashboard and auth routes out of indexing
  app.get('/robots.txt', (req, res) => {
    const origin = resolveOrigin(req);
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
    const origin = resolveOrigin(req);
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
        template = await vite.transformIndexHtml(url, template);
        const html = injectSeoIntoHtml(template, pathname, resolveOrigin(req));
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));

    app.use('*', (req, res) => {
      const pathname = req.originalUrl.split('?')[0] || '/';
      const template = fs.readFileSync(indexPath, 'utf-8');
      const html = injectSeoIntoHtml(template, pathname, resolveOrigin(req));
      res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
    });
  }

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`CreatorPulse server listening on http://localhost:${env.port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
