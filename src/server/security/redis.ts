import net from 'net';
import { Redis, type RedisOptions } from 'ioredis';
import { getServerEnv } from '../config/env.js';
import { logSecurityEvent } from './logger.js';

/**
 * Redis client manager for distributed rate limiting (and future BullMQ queues).
 *
 * Security invariants:
 * - Only connects when `REDIS_URL` is configured.
 * - Enables strict TLS (`rejectUnauthorized: true` + SNI `servername`) automatically for `rediss://` URLs.
 * - Uses RESP2 (`protocol: 2`) without optional `SETINFO` / `MAINT_NOTIFICATIONS` handshake commands
 *   so rate limiting stays compatible with Redis Cloud tiers & proxies without handshake stalls.
 * - Never logs `REDIS_URL`, credentials, passwords, hostnames, or raw Redis error messages.
 * - Disables offline queue so outages fail fast instead of hanging HTTP requests.
 * - Never silently treats Redis as connected when `client.status !== 'ready'`.
 */

let redisClient: Redis | null = null;
let lastStartupDiagnostics: RedisStartupResult | null = null;

export type RedisConnectionStatus =
  | 'not_configured'
  | 'connecting'
  | 'connected'
  | 'disconnected';

export type RedisErrorCategory =
  | 'authentication_failed'
  | 'tls_handshake_failed'
  | 'dns_resolution_failed'
  | 'connection_refused'
  | 'connection_reset'
  | 'connection_timeout'
  | 'command_timeout'
  | 'closed_without_error'
  | 'client_not_ready'
  | 'invalid_url'
  | 'connection_error';

export interface SafeRedisErrorInfo {
  errorName: string;
  errorCode?: string | number;
  category: RedisErrorCategory;
}

export interface SafeRedisConfigShape {
  useTls: boolean;
  scheme: 'rediss' | 'redis' | 'invalid';
  urlValid: boolean;
  tlsServernameSet: boolean;
  hasUsername: boolean;
  hasPassword: boolean;
}

export interface RedisStartupResult {
  status: RedisConnectionStatus;
  error?: SafeRedisErrorInfo;
  config?: SafeRedisConfigShape;
  hadTcpConnect?: boolean;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_COMMAND_TIMEOUT_MS = 2000;

// Atomic fixed-window counter with millisecond TTL.
// Returns [currentCount, pttlMs].
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

/**
 * Extracts strictly safe diagnostic metadata from a Redis/TLS/network error.
 * Never returns raw error messages, REDIS_URL, usernames, passwords, or hostnames.
 */
export function sanitizeRedisError(err: unknown): SafeRedisErrorInfo {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const rawName =
    typeof errObj.name === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(errObj.name)
      ? errObj.name
      : 'Error';
  const rawCode =
    typeof errObj.code === 'number' ||
    (typeof errObj.code === 'string' && /^[A-Z0-9_]{1,48}$/i.test(errObj.code))
      ? errObj.code
      : undefined;
  const rawMsg = err instanceof Error ? err.message : '';

  let category: RedisErrorCategory = 'connection_error';

  if (
    rawCode === 'ERR_INVALID_URL' ||
    /invalid url|invalid argument/i.test(rawMsg)
  ) {
    category = 'invalid_url';
  } else if (
    rawCode === 'NOAUTH' ||
    rawCode === 'WRONGPASS' ||
    rawCode === 'NOPERM' ||
    /WRONGPASS|NOAUTH|NOPERM|invalid username-password|invalid password|ERR AUTH|authentication failed/i.test(
      rawMsg
    )
  ) {
    category = 'authentication_failed';
  } else if (
    (typeof rawCode === 'string' &&
      /^(ERR_SSL_|ERR_TLS_|CERT_|UNABLE_TO_VERIFY|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT|HOSTNAME_MISMATCH)/i.test(
        rawCode
      )) ||
    /tls|ssl|certificate|wrong version number|packet length too long|handshake|altnames/i.test(
      rawMsg
    )
  ) {
    category = 'tls_handshake_failed';
  } else if (
    rawCode === 'ENOTFOUND' ||
    rawCode === 'EAI_AGAIN' ||
    /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(rawMsg)
  ) {
    category = 'dns_resolution_failed';
  } else if (rawCode === 'ECONNREFUSED' || /ECONNREFUSED|connection refused/i.test(rawMsg)) {
    category = 'connection_refused';
  } else if (/command timed out/i.test(rawMsg)) {
    category = 'command_timeout';
  } else if (
    rawCode === 'ETIMEDOUT' ||
    /ETIMEDOUT|timed out|connection timeout/i.test(rawMsg)
  ) {
    category = 'connection_timeout';
  } else if (
    rawCode === 'ECONNRESET' ||
    rawCode === 'EPIPE' ||
    /ECONNRESET|EPIPE|socket hang up/i.test(rawMsg)
  ) {
    category = 'connection_reset';
  } else if (
    rawName === 'RedisSilentCloseError' ||
    /closed without error/i.test(rawMsg)
  ) {
    category = 'closed_without_error';
  } else if (
    rawName === 'RedisNotReadyError' ||
    /stream isn't writeable|enableOfflineQueue|connection is closed/i.test(rawMsg)
  ) {
    category = 'client_not_ready';
  }

  return {
    errorName: rawName,
    ...(rawCode !== undefined ? { errorCode: rawCode } : {}),
    category,
  };
}

/**
 * Builds hardened ioredis options from REDIS_URL without mutating or logging the URL.
 * Uses case-insensitive `rediss://` detection, strict TLS + explicit SNI `servername`,
 * and RESP2 (`protocol: 2`) without optional `SETINFO`/`MAINT_NOTIFICATIONS` handshake commands.
 */
export function buildRedisClientOptions(redisUrl: string): {
  options: RedisOptions;
  useTls: boolean;
  tlsServernameSet: boolean;
  config: SafeRedisConfigShape;
} {
  const useTls = /^rediss:\/\//i.test(redisUrl);
  const isPlain = /^redis:\/\//i.test(redisUrl);
  let tlsServername: string | undefined;
  let urlValid = false;
  let hasUsername = false;
  let hasPassword = false;

  try {
    const parsed = new URL(redisUrl);
    urlValid = useTls || isPlain;
    hasUsername = Boolean(parsed.username);
    hasPassword = Boolean(parsed.password);
    if (useTls) {
      const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
      if (hostname && net.isIP(hostname) === 0) {
        tlsServername = hostname;
      }
    }
  } catch {
    urlValid = false;
  }

  const options: RedisOptions = {
    protocol: 2,
    maintNotifications: 'disabled',
    disableClientInfo: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
    commandTimeout: DEFAULT_COMMAND_TIMEOUT_MS,
    lazyConnect: false,
    ...(useTls
      ? {
          tls: {
            rejectUnauthorized: true,
            ...(tlsServername ? { servername: tlsServername } : {}),
          },
        }
      : {}),
    retryStrategy(times) {
      if (times > 5) return 15_000;
      return Math.min(times * 500, 5000);
    },
  };

  return {
    options,
    useTls,
    tlsServernameSet: Boolean(tlsServername),
    config: {
      useTls,
      scheme: useTls ? 'rediss' : isPlain ? 'redis' : 'invalid',
      urlValid,
      tlsServernameSet: Boolean(tlsServername),
      hasUsername,
      hasPassword,
    },
  };
}

export interface RedisLifecycleClientLike {
  status: string;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

function attachRedisLifecycleListeners(
  client: RedisLifecycleClientLike,
  meta: SafeRedisConfigShape
): void {
  let attemptCount = 0;
  let attemptStartedAt = Date.now();
  let attemptErrorSeen = false;
  let hadTcpConnect = false;
  let everReady = false;
  let lastErrorInfo: SafeRedisErrorInfo | null = null;
  let lastLoggedErrorKey = '';
  let lastErrorLogAt = 0;
  let lastReconnectLogAt = 0;
  let lastDisconnectLogAt = 0;

  client.on('connecting', () => {
    attemptCount += 1;
    attemptStartedAt = Date.now();
    attemptErrorSeen = false;
    hadTcpConnect = false;
    logSecurityEvent('info', 'redis_connecting', {
      attempt: attemptCount,
      scheme: meta.scheme,
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status,
    });
  });

  client.on('connect', () => {
    hadTcpConnect = true;
    logSecurityEvent('info', 'redis_connecting', {
      phase: 'tcp_connected',
      attempt: attemptCount,
      useTls: meta.useTls,
      state: client.status,
    });
  });

  client.on('ready', () => {
    everReady = true;
    lastErrorInfo = null;
    lastLoggedErrorKey = '';
    logSecurityEvent('info', 'redis_connected', {
      attempt: attemptCount,
      scheme: meta.scheme,
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status,
    });
  });

  client.on('error', (err) => {
    const info = sanitizeRedisError(err);
    attemptErrorSeen = true;
    lastErrorInfo = info;

    const now = Date.now();
    const errorKey = `${info.category}:${info.errorCode ?? ''}:${info.errorName}`;
    // Always log the first error or any change in failure category; throttle only identical repeats.
    if (errorKey !== lastLoggedErrorKey || now - lastErrorLogAt >= 10_000) {
      lastLoggedErrorKey = errorKey;
      lastErrorLogAt = now;
      logSecurityEvent('warn', 'redis_error', {
        phase: 'client',
        attempt: attemptCount,
        hadTcpConnect,
        useTls: meta.useTls,
        scheme: meta.scheme,
        ...info,
      });
    }
  });

  client.on('close', () => {
    const now = Date.now();
    const durationMs = Math.max(0, now - attemptStartedAt);

    // ioredis emits `close` without `error` when the peer drops TCP immediately
    // (e.g., plaintext `redis://` sent to a TLS-only port or firewall/proxy drop).
    if (!attemptErrorSeen) {
      const silentInfo: SafeRedisErrorInfo = {
        errorName: 'RedisSilentCloseError',
        category: 'closed_without_error',
      };
      lastErrorInfo = silentInfo;
      const errorKey = `${silentInfo.category}:${hadTcpConnect}`;
      if (errorKey !== lastLoggedErrorKey || now - lastErrorLogAt >= 10_000) {
        lastLoggedErrorKey = errorKey;
        lastErrorLogAt = now;
        logSecurityEvent('warn', 'redis_error', {
          phase: 'close_without_error',
          attempt: attemptCount,
          hadTcpConnect,
          durationMs,
          useTls: meta.useTls,
          scheme: meta.scheme,
          ...silentInfo,
        });
      }
    }

    if (now - lastDisconnectLogAt >= 10_000 || attemptCount === 1) {
      lastDisconnectLogAt = now;
      logSecurityEvent('warn', 'redis_disconnected', {
        phase: 'close',
        attempt: attemptCount,
        hadTcpConnect,
        everReady,
        durationMs,
        useTls: meta.useTls,
        state: client.status,
        ...(lastErrorInfo ? { lastErrorCategory: lastErrorInfo.category } : {}),
      });
    }
  });

  client.on('reconnecting', (delayMs: unknown) => {
    const now = Date.now();
    if (now - lastReconnectLogAt < 15_000 && attemptCount > 1) return;
    lastReconnectLogAt = now;
    logSecurityEvent('info', 'redis_connecting', {
      phase: 'reconnecting',
      attempt: attemptCount,
      delayMs: typeof delayMs === 'number' ? delayMs : undefined,
      hadTcpConnect,
      everReady,
      scheme: meta.scheme,
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status,
      ...(lastErrorInfo
        ? {
            lastErrorCategory: lastErrorInfo.category,
            ...(lastErrorInfo.errorCode !== undefined ? { lastErrorCode: lastErrorInfo.errorCode } : {}),
          }
        : {}),
    });
  });

  client.on('end', () => {
    logSecurityEvent('warn', 'redis_disconnected', {
      phase: 'end',
      attempt: attemptCount,
      everReady,
      state: client.status,
      ...(lastErrorInfo ? { lastErrorCategory: lastErrorInfo.category } : {}),
    });
  });
}

export function isRedisConfigured(): boolean {
  return Boolean(getServerEnv().redisUrl);
}

export function getRedisConnectionStatus(
  client: { status: string } | null = redisClient
): RedisConnectionStatus {
  if (!isRedisConfigured() && !client) {
    return 'not_configured';
  }
  if (!client) {
    return 'disconnected';
  }
  switch (client.status) {
    case 'ready':
      return 'connected';
    case 'connecting':
    case 'connect':
    case 'reconnecting':
      return 'connecting';
    case 'close':
    case 'end':
    case 'wait':
    default:
      return 'disconnected';
  }
}

export function getLastRedisStartupDiagnostics(): RedisStartupResult | null {
  return lastStartupDiagnostics;
}

export function getRedisClient(): Redis | null {
  const { redisUrl } = getServerEnv();
  if (!redisUrl) return null;

  if (redisClient) return redisClient;

  const { options, config } = buildRedisClientOptions(redisUrl);
  if (!config.urlValid) {
    logSecurityEvent('error', 'redis_error', {
      phase: 'config',
      errorName: 'InvalidRedisUrlError',
      category: 'invalid_url',
      scheme: config.scheme,
      useTls: config.useTls,
    });
  }

  const client = new Redis(redisUrl, options);
  attachRedisLifecycleListeners(client, config);

  redisClient = client;
  return client;
}

export interface RedisStartupDeps {
  redisUrl?: string;
  createClient?: () => RedisLifecycleClientLike | null;
  timeoutMs?: number;
}

/**
 * Eagerly initializes Redis during startup when REDIS_URL is configured and waits
 * briefly (bounded by connectTimeout) for the initial ready/error/close/end transition.
 *
 * - Logs safe config shape (`scheme`, `useTls`, `urlValid`, `hasUsername`, `hasPassword`, `tlsServernameSet`).
 * - Never pretends Redis is connected if handshake fails, closes silently, or times out.
 * - Never blocks server boot indefinitely during a Redis outage (rateLimit.ts
 *   continues enforcing fail-closed 503 on sensitive routes and bounded fallback on reads).
 */
export async function initializeRedisForStartup(
  deps: RedisStartupDeps = {}
): Promise<RedisStartupResult> {
  const redisUrl = deps.redisUrl ?? getServerEnv().redisUrl;
  if (!redisUrl) {
    logSecurityEvent('warn', 'redis_not_configured', {
      distributedRateLimitActive: false,
    });
    const res: RedisStartupResult = { status: 'not_configured' };
    lastStartupDiagnostics = res;
    return res;
  }

  const { config } = buildRedisClientOptions(redisUrl);
  let client: RedisLifecycleClientLike | null;
  try {
    client = deps.createClient ? deps.createClient() : getRedisClient();
  } catch (err) {
    const info = sanitizeRedisError(err);
    logSecurityEvent('error', 'redis_error', {
      phase: 'startup_init',
      scheme: config.scheme,
      useTls: config.useTls,
      urlValid: config.urlValid,
      ...info,
    });
    const res: RedisStartupResult = { status: 'disconnected', error: info, config };
    lastStartupDiagnostics = res;
    return res;
  }

  if (!client) {
    const res: RedisStartupResult = { status: 'disconnected', config };
    lastStartupDiagnostics = res;
    return res;
  }

  if (client.status === 'ready') {
    const res: RedisStartupResult = { status: 'connected', config, hadTcpConnect: true };
    lastStartupDiagnostics = res;
    return res;
  }

  const timeoutMs = deps.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

  const result = await new Promise<RedisStartupResult>((resolve) => {
    let settled = false;
    let hadTcpConnect = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (res: RedisStartupResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      client!.off('connect', onConnect);
      client!.off('ready', onReady);
      client!.off('error', onError);
      client!.off('close', onClose);
      client!.off('end', onEnd);
      resolve(res);
    };

    const onConnect = () => {
      hadTcpConnect = true;
    };

    const onReady = () => {
      finish({ status: 'connected', config, hadTcpConnect: true });
    };

    const onError = (err: unknown) => {
      const info = sanitizeRedisError(err);
      finish({ status: 'disconnected', error: info, config, hadTcpConnect });
    };

    const onClose = () => {
      // Catches silent socket closes where ioredis emits `close` without `error`.
      finish({
        status: 'disconnected',
        error: { errorName: 'RedisSilentCloseError', category: 'closed_without_error' },
        config,
        hadTcpConnect,
      });
    };

    const onEnd = () => {
      finish({
        status: 'disconnected',
        error: { errorName: 'RedisClosedError', category: 'connection_error' },
        config,
        hadTcpConnect,
      });
    };

    client!.on('connect', onConnect);
    client!.on('ready', onReady);
    client!.on('error', onError);
    client!.on('close', onClose);
    client!.on('end', onEnd);

    timer = setTimeout(() => {
      const info: SafeRedisErrorInfo = {
        errorName: 'RedisStartupTimeoutError',
        category: 'connection_timeout',
      };
      logSecurityEvent('warn', 'redis_error', {
        phase: 'startup_timeout',
        scheme: config.scheme,
        useTls: config.useTls,
        hadTcpConnect,
        ...info,
      });
      finish({ status: 'disconnected', error: info, config, hadTcpConnect });
    }, timeoutMs);
  });

  lastStartupDiagnostics = result;
  return result;
}

export interface RedisRateLimitClient {
  status: string;
  eval: (...args: unknown[]) => Promise<unknown>;
}

export async function incrementRedisRateLimit(
  key: string,
  windowMs: number,
  injectedClient?: RedisRateLimitClient | null
): Promise<{ count: number; ttlMs: number }> {
  const client = injectedClient !== undefined ? injectedClient : getRedisClient();
  if (!client) {
    throw new Error('Redis client is not configured.');
  }

  // Never silently send commands while handshake is incomplete (offline queue is disabled).
  if (client.status !== 'ready') {
    const err = new Error('Redis client is not ready.');
    err.name = 'RedisNotReadyError';
    throw err;
  }

  try {
    const res = (await client.eval(RATE_LIMIT_LUA, 1, key, String(windowMs))) as [number, number];
    const count = Number(res?.[0] ?? 1);
    const ttlMs = Math.max(1000, Number(res?.[1] ?? windowMs));
    return { count, ttlMs };
  } catch (err) {
    logSecurityEvent('warn', 'redis_error', {
      phase: 'rate_limit_eval',
      ...sanitizeRedisError(err),
    });
    throw err;
  }
}

export interface RedisCacheClient {
  status: string;
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, mode: 'PX', ttlMs: number) => Promise<unknown>;
  del: (...keys: string[]) => Promise<number>;
}

const REDIS_CACHE_OP_TIMEOUT_MS = 1_500;

function withRedisCacheTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Redis ${label} timed out`);
      err.name = 'RedisCacheTimeoutError';
      reject(err);
    }, REDIS_CACHE_OP_TIMEOUT_MS);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function getRedisJson<T>(
  key: string,
  injectedClient?: RedisCacheClient | null
): Promise<T | null> {
  const client = injectedClient !== undefined ? injectedClient : getRedisClient();
  if (!client || client.status !== 'ready') return null;

  try {
    const raw = await withRedisCacheTimeout(client.get(key), 'get');
    if (!raw || typeof raw !== 'string') return null;
    return JSON.parse(raw) as T;
  } catch (err) {
    logSecurityEvent('warn', 'redis_error', {
      phase: 'cache_get',
      ...sanitizeRedisError(err),
    });
    return null;
  }
}

export async function setRedisJson(
  key: string,
  value: unknown,
  ttlMs: number,
  injectedClient?: RedisCacheClient | null
): Promise<boolean> {
  const client = injectedClient !== undefined ? injectedClient : getRedisClient();
  if (!client || client.status !== 'ready') return false;
  const safeTtlMs = Math.max(1_000, Math.trunc(ttlMs));

  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > 512_000) return false;
    await withRedisCacheTimeout(client.set(key, serialized, 'PX', safeTtlMs), 'set');
    return true;
  } catch (err) {
    logSecurityEvent('warn', 'redis_error', {
      phase: 'cache_set',
      ...sanitizeRedisError(err),
    });
    return false;
  }
}

export async function delRedisKeys(
  keys: string[],
  injectedClient?: RedisCacheClient | null
): Promise<number> {
  if (keys.length === 0) return 0;
  const client = injectedClient !== undefined ? injectedClient : getRedisClient();
  if (!client || client.status !== 'ready') return 0;

  try {
    return await withRedisCacheTimeout(client.del(...keys), 'del');
  } catch (err) {
    logSecurityEvent('warn', 'redis_error', {
      phase: 'cache_del',
      ...sanitizeRedisError(err),
    });
    return 0;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (!redisClient) return;
  const current = redisClient;
  redisClient = null;
  try {
    await current.quit();
  } catch {
    current.disconnect();
  }
}

// Exported strictly for unit tests covering lifecycle listener logging without live Redis.
export const __internal = {
  attachRedisLifecycleListeners,
};
