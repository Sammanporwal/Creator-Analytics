import type { Request, Response, NextFunction } from 'express';
import { getServerEnv } from '../config/env.js';
import { sha256Hex } from './crypto.js';
import { logSecurityEvent } from './logger.js';

/**
 * Resolves a trustworthy client identifier for rate limiting and security telemetry.
 *
 * Never blindly trusts the leftmost client-supplied `X-Forwarded-For` header.
 * - Uses Express `req.ip` (which obeys the explicit `trust proxy` configuration).
 * - Only consults `CF-Connecting-IP` when `TRUST_CLOUDFLARE_HEADERS=true` is explicitly enabled.
 */
export function resolveClientIp(req: Request): string {
  const env = getServerEnv();
  if (env.trustCloudflareHeaders) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string') {
      const trimmed = cfIp.trim();
      if (trimmed.length > 0 && trimmed.length <= 64 && /^[0-9a-fA-F.:]+$/.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/** Returns a short salted-style hash for anonymous log correlation without storing raw IPs. */
export function clientLogKey(req: Request): string {
  return sha256Hex(resolveClientIp(req)).slice(0, 16);
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_OBJECT_DEPTH = 8;

function findUnsafeKey(value: unknown, depth = 0): string | null {
  if (depth > MAX_OBJECT_DEPTH) return 'max_depth_exceeded';
  if (value === null || value === undefined || typeof value !== 'object') return null;

  if (Array.isArray(value)) {
    if (value.length > 100) return 'array_too_large';
    for (const item of value) {
      const hit = findUnsafeKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length > 50) return 'too_many_keys';

  for (const key of keys) {
    if (
      FORBIDDEN_KEYS.has(key) ||
      key.startsWith('$') ||
      key.includes('.') ||
      key.includes('\0')
    ) {
      return key;
    }
    const nested = findUnsafeKey(record[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}

/**
 * Rejects payloads or query parameters containing NoSQL operator prefixes (`$`),
 * dot-notation path injection (`.`), null bytes, or prototype pollution keys.
 */
export function rejectUnsafeKeys(req: Request, res: Response, next: NextFunction) {
  const sources: Array<[string, unknown]> = [
    ['body', req.body],
    ['query', req.query],
    ['params', req.params],
  ];

  for (const [location, payload] of sources) {
    const unsafe = findUnsafeKey(payload);
    if (unsafe) {
      logSecurityEvent(
        'warn',
        'nosql_injection_blocked',
        {
          path: req.originalUrl.split('?')[0],
          method: req.method,
          location,
        },
        clientLogKey(req)
      );
      res.status(400).json({
        ok: false,
        error: 'Request contains invalid parameter names or structure.',
      });
      return;
    }
  }

  next();
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractOriginHost(originHeader: string): { host: string; protocol: string } | null {
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { host: parsed.host.toLowerCase(), protocol: parsed.protocol };
  } catch {
    return null;
  }
}

/**
 * CSRF protection for browser-initiated state-changing API requests.
 * Rejects requests whose `Origin` header does not match the server host or explicit allowlist.
 * Non-browser CLI/server requests without an `Origin` header pass through untouched.
 */
export function verifyRequestOrigin(req: Request, res: Response, next: NextFunction) {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }

  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    next();
    return;
  }

  const parsedOrigin = extractOriginHost(originHeader);
  if (!parsedOrigin) {
    logSecurityEvent(
      'warn',
      'csrf_origin_rejected',
      { path: req.originalUrl.split('?')[0], method: req.method, reason: 'invalid_origin_url' },
      clientLogKey(req)
    );
    res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
    return;
  }

  const env = getServerEnv();
  const allowedHosts = new Set<string>(env.allowedHosts.map((h) => h.toLowerCase()));
  const allowedOrigins = new Set<string>(env.allowedOrigins.map((o) => o.toLowerCase()));

  if (env.appUrl) {
    const appOrigin = extractOriginHost(env.appUrl);
    if (appOrigin) allowedHosts.add(appOrigin.host);
    allowedOrigins.add(env.appUrl.toLowerCase());
  }

  if (!env.isProduction) {
    const requestHost = (req.get('host') || '').trim().toLowerCase();
    if (requestHost) allowedHosts.add(requestHost);
  } else if (allowedHosts.size === 0 && allowedOrigins.size === 0) {
    // Defense-in-depth: fail closed if production origin allowlists are somehow empty.
    logSecurityEvent(
      'warn',
      'csrf_origin_rejected',
      { path: req.originalUrl.split('?')[0], method: req.method, reason: 'missing_allowlist' },
      clientLogKey(req)
    );
    res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
    return;
  }

  const normalizedOrigin = `${parsedOrigin.protocol}//${parsedOrigin.host}`;
  if (allowedOrigins.has(normalizedOrigin) || allowedHosts.has(parsedOrigin.host)) {
    next();
    return;
  }

  logSecurityEvent(
    'warn',
    'csrf_origin_rejected',
    { path: req.originalUrl.split('?')[0], method: req.method, reason: 'origin_mismatch' },
    clientLogKey(req)
  );
  res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
}

/**
 * Restricts HTTP methods for a route path; returns 405 Method Not Allowed with `Allow` header.
 */
export function allowMethods(methods: string[]) {
  const allowed = new Set(methods.map((m) => m.toUpperCase()));
  const headerValue = Array.from(allowed).join(', ');
  return (req: Request, res: Response, next: NextFunction) => {
    if (!allowed.has(req.method.toUpperCase())) {
      res.setHeader('Allow', headerValue);
      logSecurityEvent(
        'info',
        'method_not_allowed',
        { path: req.originalUrl.split('?')[0], method: req.method },
        clientLogKey(req)
      );
      res.status(405).json({ ok: false, error: 'HTTP method not allowed on this endpoint.' });
      return;
    }
    next();
  };
}

/**
 * Validates and builds a safe origin URL for canonical links, robots.txt, and sitemap.xml.
 * Prevents Host/X-Forwarded-Host header poisoning and unsafe schemes.
 */
export function resolveSafeOrigin(req: Request): string {
  const env = getServerEnv();
  if (env.appUrl) {
    try {
      const parsed = new URL(env.appUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to validated host header.
    }
  }

  const rawProto = (req.protocol || 'http').toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = (req.get('host') || `localhost:${env.port}`).trim().toLowerCase();

  // Strict hostname(:port) validation — rejects whitespace, slashes, quotes, angle brackets.
  const validHost = /^[a-z0-9.-]+(:\d{1,5})?$/.test(rawHost);
  if (!validHost) {
    return `http://localhost:${env.port}`;
  }

  if (env.allowedHosts.length > 0) {
    const allowed = new Set(env.allowedHosts.map((h) => h.toLowerCase()));
    const hostWithoutPort = rawHost.split(':')[0];
    if (!allowed.has(rawHost) && !allowed.has(hostWithoutPort)) {
      return `http://localhost:${env.port}`;
    }
  }

  return `${proto}://${rawHost}`;
}
