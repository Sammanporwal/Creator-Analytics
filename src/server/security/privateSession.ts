import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getServerEnv } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import {
  ConnectedAccountModel,
  PrivateSessionModel,
  type SocialPlatform,
} from '../models/index.js';
import {
  generatePrivateSessionToken,
  hashPrivateSessionToken,
  isValidPrivateSessionTokenFormat,
  timingSafeEqualHex,
} from './crypto.js';
import { logSecurityEvent } from './logger.js';
import { isTokenExpired } from './oauth.js';
import { clientLogKey } from './requestGuard.js';

/**
 * Independent private session architecture for optional OAuth analytics.
 *
 * Security invariants:
 * - Completely separate from guest `X-Tracking-Id` (`cp_...`) tracking keys.
 * - Uses distinct `cps_...` 256-bit CSPRNG tokens delivered strictly via HttpOnly cookies.
 * - Only SHA-256 hashes (`tokenHash`) are persisted in MongoDB; raw tokens are NEVER stored or logged.
 * - Supports session rotation (prevents session fixation) and revocation.
 * - Enforces expiration and resource-level account ownership on every private request.
 * - Prepared for future Google/Meta OAuth callbacks; NEVER creates mock sessions.
 */

export const PRIVATE_SESSION_COOKIE_SECURE = '__Host-cp_session';
export const PRIVATE_SESSION_COOKIE_LOCAL = 'cp_session';
export const PRIVATE_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const PRIVATE_SESSION_MAX_AGE_SECONDS = Math.floor(PRIVATE_SESSION_TTL_MS / 1000);

export interface PrivateSessionRecord {
  id: string;
  tokenHash: string;
  sessionOwnerId: string;
  connectedAccountIds: string[];
  platforms: SocialPlatform[];
  status: 'active' | 'revoked' | 'expired';
  rotationGeneration: number;
  lastRotatedAt: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
}

export interface ConnectedAccountSummary {
  id: string;
  sessionOwnerId: string;
  platform: SocialPlatform;
  accountLabel: string;
  scopes: string[];
  status: 'active' | 'revoked' | 'expired' | 'error';
  tokenExpiresAt?: Date | null;
}

export interface PrivateSessionStore {
  findSessionByTokenHash(tokenHash: string): Promise<PrivateSessionRecord | null>;
  createSession(record: Omit<PrivateSessionRecord, 'id'>): Promise<PrivateSessionRecord>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean>;
  findActiveAccountForOwner(params: {
    sessionOwnerId: string;
    platform: SocialPlatform;
    accountId?: string;
  }): Promise<ConnectedAccountSummary | null>;
}

export type SessionVerificationResult =
  | { ok: true; session: PrivateSessionRecord }
  | { ok: false; status: 401; reason: 'missing_session' | 'invalid_format' | 'store_unavailable' | 'session_not_found' | 'session_revoked' | 'session_expired' };

export type AccountAuthorizationResult =
  | { ok: true; account: ConnectedAccountSummary }
  | { ok: false; status: 401 | 403; reason: 'no_active_grant' | 'token_expired' | 'cross_account_denied' | 'platform_not_authorized' };

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const rawName = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!rawName || !/^[A-Za-z0-9._-]+$/.test(rawName)) continue;
    try {
      cookies[rawName] = decodeURIComponent(rawVal);
    } catch {
      cookies[rawName] = rawVal;
    }
  }
  return cookies;
}

/**
 * Reads the private session token STRICTLY from HttpOnly cookies.
 * Deliberately ignores `X-Tracking-Id`, query strings, request bodies, and Authorization Bearer headers
 * containing guest `cp_...` identifiers.
 */
export function readPrivateSessionTokenFromCookies(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const candidate =
    cookies[PRIVATE_SESSION_COOKIE_SECURE] ?? cookies[PRIVATE_SESSION_COOKIE_LOCAL];
  if (!candidate) return null;
  return candidate.trim();
}

function shouldUseSecureCookie(req: Request): boolean {
  const env = getServerEnv();
  return env.isProduction || req.secure;
}

export function formatPrivateSessionCookieHeader(
  token: string,
  options: { secure: boolean; maxAgeSeconds: number }
): string {
  const name = options.secure ? PRIVATE_SESSION_COOKIE_SECURE : PRIVATE_SESSION_COOKIE_LOCAL;
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ];
  if (options.secure) {
    // `__Host-` prefix + SameSite=None + Secure + Partitioned supports both top-level
    // OAuth callbacks and HTTPS embedded contexts while CSRF Origin checks protect mutations.
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setPrivateSessionCookie(res: Response, token: string, req: Request) {
  const secure = shouldUseSecureCookie(req);
  res.append(
    'Set-Cookie',
    formatPrivateSessionCookieHeader(token, {
      secure,
      maxAgeSeconds: PRIVATE_SESSION_MAX_AGE_SECONDS,
    })
  );
}

export function clearPrivateSessionCookie(res: Response, req: Request) {
  const secure = shouldUseSecureCookie(req);
  const cookieHeader = formatPrivateSessionCookieHeader('', {
    secure,
    maxAgeSeconds: 0,
  });
  res.append('Set-Cookie', cookieHeader);
}

export function generateSessionOwnerId(): string {
  return `own_${crypto.randomBytes(24).toString('base64url')}`;
}

export const mongoPrivateSessionStore: PrivateSessionStore = {
  async findSessionByTokenHash(tokenHash: string): Promise<PrivateSessionRecord | null> {
    const db = await connectMongoDB();
    if (!db) return null;
    const doc = await PrivateSessionModel.findOne({ tokenHash }).lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      tokenHash: doc.tokenHash,
      sessionOwnerId: doc.sessionOwnerId,
      connectedAccountIds: (doc.connectedAccountIds || []).map((id) => String(id)),
      platforms: doc.platforms || [],
      status: doc.status,
      rotationGeneration: doc.rotationGeneration || 0,
      lastRotatedAt: doc.lastRotatedAt,
      expiresAt: doc.expiresAt,
      revokedAt: doc.revokedAt || null,
    };
  },

  async createSession(record: Omit<PrivateSessionRecord, 'id'>): Promise<PrivateSessionRecord> {
    const db = await connectMongoDB();
    if (!db) {
      throw new Error('Database persistence is required to create private sessions.');
    }
    const created = await PrivateSessionModel.create({
      tokenHash: record.tokenHash,
      sessionOwnerId: record.sessionOwnerId,
      connectedAccountIds: record.connectedAccountIds,
      platforms: record.platforms,
      status: record.status,
      rotationGeneration: record.rotationGeneration,
      lastRotatedAt: record.lastRotatedAt,
      expiresAt: record.expiresAt,
      revokedAt: record.revokedAt || undefined,
    });
    return {
      id: String(created._id),
      tokenHash: created.tokenHash,
      sessionOwnerId: created.sessionOwnerId,
      connectedAccountIds: (created.connectedAccountIds || []).map((id) => String(id)),
      platforms: created.platforms || [],
      status: created.status,
      rotationGeneration: created.rotationGeneration || 0,
      lastRotatedAt: created.lastRotatedAt,
      expiresAt: created.expiresAt,
      revokedAt: created.revokedAt || null,
    };
  },

  async revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean> {
    const db = await connectMongoDB();
    if (!db) return false;
    const result = await PrivateSessionModel.updateOne(
      { tokenHash, status: 'active' },
      { $set: { status: 'revoked', revokedAt } }
    );
    return result.modifiedCount > 0;
  },

  async findActiveAccountForOwner(params: {
    sessionOwnerId: string;
    platform: SocialPlatform;
    accountId?: string;
  }): Promise<ConnectedAccountSummary | null> {
    const db = await connectMongoDB();
    if (!db) return null;

    const query: Record<string, unknown> = {
      sessionOwnerId: params.sessionOwnerId,
      platform: params.platform,
      status: 'active',
    };
    if (params.accountId) {
      query._id = params.accountId;
    }

    const doc = await ConnectedAccountModel.findOne(query)
      .select({ _id: 1, sessionOwnerId: 1, platform: 1, accountLabel: 1, scopes: 1, status: 1, tokenExpiresAt: 1 })
      .lean();
    if (!doc) return null;

    return {
      id: String(doc._id),
      sessionOwnerId: doc.sessionOwnerId,
      platform: doc.platform,
      accountLabel: doc.accountLabel,
      scopes: doc.scopes || [],
      status: doc.status,
      tokenExpiresAt: doc.tokenExpiresAt || null,
    };
  },
};

/**
 * Pure session verification function (also directly unit-testable with an isolated store).
 */
export async function verifyPrivateSessionToken(
  rawToken: string | null,
  store: PrivateSessionStore,
  nowMs = Date.now()
): Promise<SessionVerificationResult> {
  if (!rawToken) {
    return { ok: false, status: 401, reason: 'missing_session' };
  }
  // Immediately reject guest `cp_...` tokens or malformed strings.
  if (!isValidPrivateSessionTokenFormat(rawToken)) {
    return { ok: false, status: 401, reason: 'invalid_format' };
  }

  const presentedHash = hashPrivateSessionToken(rawToken);
  const session = await store.findSessionByTokenHash(presentedHash);
  if (!session) {
    return { ok: false, status: 401, reason: 'session_not_found' };
  }

  if (!timingSafeEqualHex(session.tokenHash, presentedHash)) {
    return { ok: false, status: 401, reason: 'session_not_found' };
  }

  if (session.status === 'revoked' || session.revokedAt) {
    return { ok: false, status: 401, reason: 'session_revoked' };
  }

  const expiresMs = session.expiresAt instanceof Date ? session.expiresAt.getTime() : Date.parse(String(session.expiresAt));
  if (session.status === 'expired' || !Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { ok: false, status: 401, reason: 'session_expired' };
  }

  return { ok: true, session };
}

/**
 * Verifies that a valid private session is authorized to access the requested platform
 * and optional specific connected account ID (prevents IDOR / cross-account access).
 */
export async function authorizeAccountAccess(
  session: PrivateSessionRecord,
  platform: SocialPlatform,
  requestedAccountId: string | undefined,
  store: PrivateSessionStore
): Promise<AccountAuthorizationResult> {
  if (!session.platforms.includes(platform)) {
    return { ok: false, status: 403, reason: 'platform_not_authorized' };
  }

  if (requestedAccountId && !session.connectedAccountIds.includes(requestedAccountId)) {
    return { ok: false, status: 403, reason: 'cross_account_denied' };
  }

  const account = await store.findActiveAccountForOwner({
    sessionOwnerId: session.sessionOwnerId,
    platform,
    accountId: requestedAccountId,
  });

  if (!account) {
    return requestedAccountId
      ? { ok: false, status: 403, reason: 'cross_account_denied' }
      : { ok: false, status: 401, reason: 'no_active_grant' };
  }

  if (account.sessionOwnerId !== session.sessionOwnerId) {
    return { ok: false, status: 403, reason: 'cross_account_denied' };
  }

  if (!session.connectedAccountIds.includes(account.id)) {
    return { ok: false, status: 403, reason: 'cross_account_denied' };
  }

  if (isTokenExpired(account.tokenExpiresAt)) {
    return { ok: false, status: 401, reason: 'token_expired' };
  }

  return { ok: true, account };
}

/**
 * Server-only helper for future legitimate OAuth callbacks to issue a brand-new
 * private session (prevents session fixation by always minting a fresh token).
 */
export async function issuePrivateSession(
  params: {
    sessionOwnerId: string;
    connectedAccountIds: string[];
    platforms: SocialPlatform[];
    ttlMs?: number;
  },
  store: PrivateSessionStore = mongoPrivateSessionStore
): Promise<{ rawToken: string; session: PrivateSessionRecord }> {
  const rawToken = generatePrivateSessionToken();
  const tokenHash = hashPrivateSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (params.ttlMs ?? PRIVATE_SESSION_TTL_MS));

  const session = await store.createSession({
    tokenHash,
    sessionOwnerId: params.sessionOwnerId,
    connectedAccountIds: Array.from(new Set(params.connectedAccountIds)),
    platforms: Array.from(new Set(params.platforms)),
    status: 'active',
    rotationGeneration: 0,
    lastRotatedAt: now,
    expiresAt,
    revokedAt: null,
  });

  logSecurityEvent('info', 'private_session_created', {
    platformCount: session.platforms.length,
    rotationGeneration: session.rotationGeneration,
  });

  return { rawToken, session };
}

/**
 * Rotates an existing active private session: revokes the old token hash and issues
 * a brand-new token hash for the same authorized owner/resources (prevents fixation).
 */
export async function rotatePrivateSession(
  existingSession: PrivateSessionRecord,
  store: PrivateSessionStore = mongoPrivateSessionStore
): Promise<{ rawToken: string; session: PrivateSessionRecord }> {
  const now = new Date();
  await store.revokeSessionByTokenHash(existingSession.tokenHash, now);

  const rawToken = generatePrivateSessionToken();
  const tokenHash = hashPrivateSessionToken(rawToken);
  const expiresAt = new Date(now.getTime() + PRIVATE_SESSION_TTL_MS);

  const rotated = await store.createSession({
    tokenHash,
    sessionOwnerId: existingSession.sessionOwnerId,
    connectedAccountIds: existingSession.connectedAccountIds,
    platforms: existingSession.platforms,
    status: 'active',
    rotationGeneration: existingSession.rotationGeneration + 1,
    lastRotatedAt: now,
    expiresAt,
    revokedAt: null,
  });

  logSecurityEvent('info', 'private_session_rotated', {
    rotationGeneration: rotated.rotationGeneration,
  });

  return { rawToken, session: rotated };
}

/**
 * Additional CSRF check for cookie-authenticated state-changing requests.
 * Requires either a matching Origin header (already verified by verifyRequestOrigin)
 * or the explicit custom request header `X-Requested-With: CreatorPulse`.
 */
export function requireCsrfHeaderForCookieAuth(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') {
    next();
    return;
  }

  const hasCookie = Boolean(readPrivateSessionTokenFromCookies(req));
  if (!hasCookie) {
    next();
    return;
  }

  const hasOrigin = typeof req.headers.origin === 'string' && req.headers.origin.length > 0;
  const requestedWith = req.headers['x-requested-with'];
  const hasCustomHeader = typeof requestedWith === 'string' && requestedWith === 'CreatorPulse';

  if (!hasOrigin && !hasCustomHeader) {
    logSecurityEvent(
      'warn',
      'csrf_origin_rejected',
      { path: req.originalUrl.split('?')[0], method, reason: 'missing_origin_and_csrf_header' },
      clientLogKey(req)
    );
    res.status(403).json({
      ok: false,
      error: 'CSRF verification failed for cookie-authenticated request.',
    });
    return;
  }

  next();
}

export interface AuthenticatedPrivateRequest extends Request {
  privateSession?: PrivateSessionRecord;
  authorizedAccount?: ConnectedAccountSummary;
}

/**
 * Express middleware enforcing valid independent private session authentication.
 * `X-Tracking-Id` guest keys are strictly ignored and NEVER grant access.
 */
export async function requirePrivateSession(
  req: AuthenticatedPrivateRequest,
  res: Response,
  next: NextFunction
) {
  res.setHeader('Cache-Control', 'no-store');
  const rawToken = readPrivateSessionTokenFromCookies(req);

  try {
    const db = await connectMongoDB();
    if (!db && rawToken) {
      clearPrivateSessionCookie(res, req);
      logSecurityEvent(
        'warn',
        'private_session_rejected',
        { reason: 'store_unavailable', path: req.originalUrl.split('?')[0] },
        clientLogKey(req)
      );
      res.status(401).json({
        ok: false,
        error: 'Private session verification is unavailable.',
        accessMode: 'connected',
      });
      return;
    }

    const result = await verifyPrivateSessionToken(rawToken, mongoPrivateSessionStore);
    if (!result.ok) {
      if (rawToken) {
        clearPrivateSessionCookie(res, req);
      }
      logSecurityEvent(
        'warn',
        'private_session_rejected',
        { reason: result.reason, path: req.originalUrl.split('?')[0] },
        clientLogKey(req)
      );
      res.status(401).json({
        ok: false,
        error: 'Valid private OAuth session is required. Guest tracking keys cannot access private analytics.',
        accessMode: 'connected',
      });
      return;
    }

    req.privateSession = result.session;
    next();
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: req.originalUrl.split('?')[0],
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({ ok: false, error: 'Unable to verify private session.' });
  }
}
