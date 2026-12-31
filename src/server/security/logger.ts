/**
 * Structured security logger with automatic secret/PII redaction and
 * bounded repeated-violation anomaly detection.
 *
 * Never logs passwords, OAuth tokens, cookies, API keys, tracking keys, or DB URIs.
 */

export type SecuritySeverity = 'info' | 'warn' | 'error';

export type SecurityEventType =
  | 'rate_limit_exceeded'
  | 'invalid_input'
  | 'nosql_injection_blocked'
  | 'csrf_origin_rejected'
  | 'method_not_allowed'
  | 'malformed_json'
  | 'unauthorized_private_access'
  | 'invalid_tracking_id'
  | 'tracking_limit_reached'
  | 'channel_track_added'
  | 'channel_track_removed'
  | 'private_session_created'
  | 'private_session_rotated'
  | 'private_session_revoked'
  | 'private_session_rejected'
  | 'cross_account_access_denied'
  | 'redis_connecting'
  | 'redis_connected'
  | 'redis_disconnected'
  | 'redis_not_configured'
  | 'redis_error'
  | 'redis_outage_fail_closed'
  | 'redis_outage_fallback'
  | 'transaction_rollback'
  | 'oauth_state_invalid'
  | 'oauth_redirect_rejected'
  | 'oauth_connect_requested'
  | 'oauth_connected'
  | 'oauth_callback_succeeded'
  | 'oauth_callback_failed'
  | 'oauth_token_refreshed'
  | 'oauth_token_refresh_failed'
  | 'oauth_revoked'
  | 'youtube_api_error'
  | 'instagram_api_error'
  | 'suspicious_activity_threshold'
  | 'api_error'
  | 'mongodb_connecting'
  | 'mongodb_connected'
  | 'mongodb_disconnected'
  | 'mongodb_connection_failed'
  | 'mongodb_not_configured'
  | 'server_started'
  | 'server_config_warning';

const REDACTED_KEY_RE =
  /password|passcode|secret|token|authorization|cookie|set-cookie|api[_-]?key|tracking[_-]?id|x-tracking-id|session[_-]?id|cp_session|cp_oauth_nonce|code[_-]?verifier|auth[_-]?code|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|nonce|mongodb|redis|encryption[_-]?key|email|message/i;

const SENSITIVE_VALUE_PATTERNS: RegExp[] = [
  /cps_[A-Za-z0-9_-]{20,}/g,
  /cp_[A-Za-z0-9_-]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /ya29\.[A-Za-z0-9._-]+/g,
  /IGAA[A-Za-z0-9._-]+/g,
  /IGQV[A-Za-z0-9._-]+/g,
  /EAA[A-Za-z0-9._-]{8,}/g,
  /1\/\/[A-Za-z0-9._-]{16,}/g,
  /GOCSPX-[A-Za-z0-9._-]+/g,
  /([?&]code=)[^&\s"']+/gi,
  /mongodb(\+srv)?:\/\/[^\s"']+/gi,
  /rediss?:\/\/[^\s"']+/gi,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /sk-[0-9A-Za-z]{20,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
];

function redactString(input: string): string {
  let out = input;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  return out.length > 300 ? `${out.slice(0, 300)}...` : out;
}

export function sanitizeLogMeta(
  meta?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACTED_KEY_RE.test(key)) {
      clean[key] = '[REDACTED]';
      continue;
    }
    if (value === null || value === undefined) {
      clean[key] = value;
    } else if (typeof value === 'string') {
      clean[key] = redactString(value);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value.slice(0, 10).map((item) =>
        typeof item === 'string' ? redactString(item) : typeof item === 'number' || typeof item === 'boolean' ? item : '[COMPLEX]'
      );
    } else {
      clean[key] = '[OBJECT]';
    }
  }
  return clean;
}

// Bounded sliding-window tracker for repeated suspicious events per client key.
interface AnomalyBucket {
  count: number;
  resetAt: number;
  alerted: boolean;
}

const ANOMALY_WINDOW_MS = 5 * 60_000;
const ANOMALY_THRESHOLD = 12;
const MAX_ANOMALY_BUCKETS = 2000;
const anomalyBuckets = new Map<string, AnomalyBucket>();

const MONITORED_EVENTS = new Set<SecurityEventType>([
  'rate_limit_exceeded',
  'nosql_injection_blocked',
  'csrf_origin_rejected',
  'unauthorized_private_access',
  'invalid_tracking_id',
  'oauth_state_invalid',
  'oauth_redirect_rejected',
]);

function recordAnomaly(event: SecurityEventType, clientKey?: string) {
  if (!clientKey || !MONITORED_EVENTS.has(event)) return;
  const now = Date.now();

  if (anomalyBuckets.size >= MAX_ANOMALY_BUCKETS) {
    for (const [k, b] of anomalyBuckets.entries()) {
      if (b.resetAt <= now) anomalyBuckets.delete(k);
    }
    if (anomalyBuckets.size >= MAX_ANOMALY_BUCKETS) {
      const firstKey = anomalyBuckets.keys().next().value;
      if (firstKey) anomalyBuckets.delete(firstKey);
    }
  }

  const existing = anomalyBuckets.get(clientKey);
  if (!existing || existing.resetAt <= now) {
    anomalyBuckets.set(clientKey, { count: 1, resetAt: now + ANOMALY_WINDOW_MS, alerted: false });
    return;
  }

  existing.count += 1;
  if (existing.count >= ANOMALY_THRESHOLD && !existing.alerted) {
    existing.alerted = true;
    emitStructuredLog('warn', 'suspicious_activity_threshold', {
      triggerEvent: event,
      countInWindow: existing.count,
      windowSeconds: Math.floor(ANOMALY_WINDOW_MS / 1000),
    });
  }
}

function emitStructuredLog(
  severity: SecuritySeverity,
  event: SecurityEventType,
  meta?: Record<string, unknown>
) {
  const entry = {
    ts: new Date().toISOString(),
    level: severity,
    category: 'security',
    event,
    ...(meta ? { meta: sanitizeLogMeta(meta) } : {}),
  };

  const line = JSON.stringify(entry);
  if (severity === 'error') {
    console.error(line);
  } else if (severity === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function logSecurityEvent(
  severity: SecuritySeverity,
  event: SecurityEventType,
  meta?: Record<string, unknown>,
  clientKey?: string
) {
  emitStructuredLog(severity, event, meta);
  recordAnomaly(event, clientKey);
}
