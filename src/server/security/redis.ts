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
 * - Never logs `REDIS_URL`, credentials, passwords, hostnames, or raw Redis error messages.
 * - Disables offline queue so outages fail fast instead of hanging HTTP requests.
 * - Never silently treats Redis as connected when `client.status !== 'ready'`.
 */

let redisClient: Redis | null = null;
let lastRedisErrorLogAt = 0;
let lastRedisReconnectLogAt = 0;
let lastRedisDisconnectLogAt = 0;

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
  | 'client_not_ready'
  | 'invalid_url'
  | 'connection_error';

export interface SafeRedisErrorInfo {
  errorName: string;
  errorCode?: string | number;
  category: RedisErrorCategory;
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
 * Uses case-insensitive `rediss://` detection and explicit SNI `servername` for hostnames.
 */
export function buildRedisClientOptions(redisUrl: string): {
  options: RedisOptions;
  useTls: boolean;
  tlsServernameSet: boolean;
} {
  const useTls = /^rediss:\/\//i.test(redisUrl);
  let tlsServername: string | undefined;

  if (useTls) {
    try {
      const parsed = new URL(redisUrl);
      const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
      if (hostname && net.isIP(hostname) === 0) {
        tlsServername = hostname;
      }
    } catch {
      // Never log raw URL; invalid URL surfaces safely through sanitizeRedisError.
    }
  }

  const options: RedisOptions = {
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

  return { options, useTls, tlsServernameSet: Boolean(tlsServername) };
}

function logRedisErrorThrottled(info: SafeRedisErrorInfo, phase: string) {
  const now = Date.now();
  if (now - lastRedisErrorLogAt < 10_000) return;
  lastRedisErrorLogAt = now;
  logSecurityEvent('warn', 'redis_error', {
    phase,
    ...info,
  });
}

export interface RedisLifecycleClientLike {
  status: string;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

function attachRedisLifecycleListeners(
  client: RedisLifecycleClientLike,
  meta: { useTls: boolean; tlsServernameSet: boolean }
): void {
  client.on('connecting', () => {
    logSecurityEvent('info', 'redis_connecting', {
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status,
    });
  });

  client.on('connect', () => {
    logSecurityEvent('info', 'redis_connecting', {
      phase: 'tcp_connected',
      useTls: meta.useTls,
      state: client.status,
    });
  });

  client.on('ready', () => {
    logSecurityEvent('info', 'redis_connected', {
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status,
    });
  });

  client.on('error', (err) => {
    logRedisErrorThrottled(sanitizeRedisError(err), 'client');
  });

  client.on('reconnecting', (delayMs: unknown) => {
    const now = Date.now();
    if (now - lastRedisReconnectLogAt < 15_000) return;
    lastRedisReconnectLogAt = now;
    logSecurityEvent('info', 'redis_connecting', {
      phase: 'reconnecting',
      delayMs: typeof delayMs === 'number' ? delayMs : undefined,
      state: client.status,
    });
  });

  client.on('close', () => {
    const now = Date.now();
    if (now - lastRedisDisconnectLogAt < 10_000) return;
    lastRedisDisconnectLogAt = now;
    logSecurityEvent('warn', 'redis_disconnected', {
      phase: 'close',
      state: client.status,
    });
  });

  client.on('end', () => {
    logSecurityEvent('warn', 'redis_disconnected', {
      phase: 'end',
      state: client.status,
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

export function getRedisClient(): Redis | null {
  const { redisUrl } = getServerEnv();
  if (!redisUrl) return null;

  if (redisClient) return redisClient;

  const { options, useTls, tlsServernameSet } = buildRedisClientOptions(redisUrl);
  const client = new Redis(redisUrl, options);
  attachRedisLifecycleListeners(client, { useTls, tlsServernameSet });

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
 * briefly (bounded by connectTimeout) for the initial ready/error/end transition.
 *
 * - Never pretends Redis is connected if handshake fails or times out.
 * - Never blocks server boot indefinitely during a Redis outage (rateLimit.ts
 *   continues enforcing fail-closed 503 on sensitive routes and bounded fallback on reads).
 */
export async function initializeRedisForStartup(
  deps: RedisStartupDeps = {}
): Promise<{ status: RedisConnectionStatus; error?: SafeRedisErrorInfo }> {
  const redisUrl = deps.redisUrl ?? getServerEnv().redisUrl;
  if (!redisUrl) {
    logSecurityEvent('warn', 'redis_not_configured', {
      distributedRateLimitActive: false,
    });
    return { status: 'not_configured' };
  }

  let client: RedisLifecycleClientLike | null;
  try {
    client = deps.createClient ? deps.createClient() : getRedisClient();
  } catch (err) {
    const info = sanitizeRedisError(err);
    logSecurityEvent('error', 'redis_error', { phase: 'startup_init', ...info });
    return { status: 'disconnected', error: info };
  }

  if (!client) {
    return { status: 'disconnected' };
  }

  if (client.status === 'ready') {
    return { status: 'connected' };
  }

  const timeoutMs = deps.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

  return await new Promise<{ status: RedisConnectionStatus; error?: SafeRedisErrorInfo }>(
    (resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const finish = (result: { status: RedisConnectionStatus; error?: SafeRedisErrorInfo }) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        client!.off('ready', onReady);
        client!.off('error', onError);
        client!.off('end', onEnd);
        resolve(result);
      };

      const onReady = () => {
        finish({ status: 'connected' });
      };

      const onError = (err: unknown) => {
        const info = sanitizeRedisError(err);
        finish({ status: 'disconnected', error: info });
      };

      const onEnd = () => {
        finish({
          status: 'disconnected',
          error: { errorName: 'RedisClosedError', category: 'connection_error' },
        });
      };

      client!.on('ready', onReady);
      client!.on('error', onError);
      client!.on('end', onEnd);

      timer = setTimeout(() => {
        const info: SafeRedisErrorInfo = {
          errorName: 'RedisStartupTimeoutError',
          category: 'connection_timeout',
        };
        logSecurityEvent('warn', 'redis_error', {
          phase: 'startup_timeout',
          ...info,
        });
        finish({ status: 'disconnected', error: info });
      }, timeoutMs);
    }
  );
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
    logRedisErrorThrottled(sanitizeRedisError(err), 'rate_limit_eval');
    throw err;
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
