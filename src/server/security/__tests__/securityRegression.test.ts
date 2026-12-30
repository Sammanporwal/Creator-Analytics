import assert from 'assert';
import type { Request, Response } from 'express';
import { verifyRequestOrigin } from '../requestGuard.js';
import { buildSafeCsv, neutralizeCsvCell } from '../../../utils/youtubeAnalyticsHelpers.js';
import { YouTubeSnapshotCache } from '../../services/youtubeSnapshotCache.js';
import type { RedisCacheClient } from '../redis.js';

function makeReq(origin: string | undefined, host: string, method = 'POST'): Request {
  return {
    method,
    originalUrl: '/api/private/analytics/youtube/latest',
    headers: origin ? { origin, host } : { host },
    ip: '198.51.100.7',
    socket: { remoteAddress: '198.51.100.7' },
    get(name: string) {
      if (name.toLowerCase() === 'host') return host;
      if (name.toLowerCase() === 'origin') return origin;
      return undefined;
    },
  } as unknown as Request;
}

function makeRes() {
  const state = { statusCode: 200, body: undefined as unknown };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;
  return { res, state };
}

async function runTests() {
  let passed = 0;

  // Save & restore env safely
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    APP_URL: process.env.APP_URL,
    ALLOWED_HOSTS: process.env.ALLOWED_HOSTS,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  };

  try {
    // 1. Production verifyRequestOrigin rejects spoofed Host + matching Origin
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://creatorpulse-nywf.onrender.com';
    process.env.ALLOWED_HOSTS = 'creatorpulse-nywf.onrender.com';
    process.env.ALLOWED_ORIGINS = 'https://creatorpulse-nywf.onrender.com';

    let nextCalled = false;
    const spoofed = makeRes();
    verifyRequestOrigin(
      makeReq('https://evil.example.com', 'evil.example.com'),
      spoofed.res,
      () => {
        nextCalled = true;
      }
    );
    assert.strictEqual(nextCalled, false, 'Spoofed Host + Origin must be rejected in production');
    assert.strictEqual(spoofed.state.statusCode, 403);
    passed++;

    // 2. Production verifyRequestOrigin allows configured APP_URL origin
    nextCalled = false;
    const allowed = makeRes();
    verifyRequestOrigin(
      makeReq('https://creatorpulse-nywf.onrender.com', 'creatorpulse-nywf.onrender.com'),
      allowed.res,
      () => {
        nextCalled = true;
      }
    );
    assert.strictEqual(nextCalled, true, 'Configured APP_URL origin must be permitted');
    passed++;

    // 3. Production verifyRequestOrigin fails closed when allowlist is empty
    process.env.APP_URL = '';
    process.env.ALLOWED_HOSTS = '';
    process.env.ALLOWED_ORIGINS = '';
    nextCalled = false;
    const emptyAllowlist = makeRes();
    verifyRequestOrigin(
      makeReq('https://any-host.example.com', 'any-host.example.com'),
      emptyAllowlist.res,
      () => {
        nextCalled = true;
      }
    );
    assert.strictEqual(nextCalled, false, 'Empty production allowlist must fail closed');
    assert.strictEqual(emptyAllowlist.state.statusCode, 403);
    passed++;

    // 4. CSV formula injection neutralization & RFC 4180 quoting
    assert.strictEqual(neutralizeCsvCell('=CMD|\' /C calc\'!A0'), "'=CMD|' /C calc'!A0");
    assert.strictEqual(neutralizeCsvCell('+1+1'), "'+1+1");
    assert.strictEqual(neutralizeCsvCell('-2+3'), "'-2+3");
    assert.strictEqual(neutralizeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
    assert.strictEqual(neutralizeCsvCell('\t=1+1'), "'\t=1+1");
    assert.strictEqual(neutralizeCsvCell('\r=1+1'), `"'\r=1+1"`);
    assert.strictEqual(neutralizeCsvCell('plain, "quoted"'), '"plain, ""quoted"""');
    assert.strictEqual(neutralizeCsvCell(-42), '-42', 'Numeric negatives stay numeric');
    assert.strictEqual(neutralizeCsvCell(null), '');

    const csv = buildSafeCsv(['Date', 'Title', 'Views'], [['2025-06-01', '=HYPERLINK("x")', 120]]);
    assert.strictEqual(csv, 'Date,Title,Views\r\n2025-06-01,"\'=HYPERLINK(""x"")",120');
    passed++;

    // 5. Redis cache keys strictly hash ownerId & accountId (no PII / raw IDs in keyspace)
    const keys: string[] = [];
    const redisMock: RedisCacheClient = {
      status: 'ready',
      async get() {
        return null;
      },
      async set(k) {
        keys.push(k);
        return 'OK';
      },
      async del() {
        return 0;
      },
    };
    const cache = new YouTubeSnapshotCache({ redisClient: redisMock, enableRedis: true });
    await cache.getOrFetchDaily(
      {
        sessionOwnerId: 'cps_sensitive_owner_99',
        accountId: 'UC_sensitive_channel_88',
        startDate: '2025-06-01',
        endDate: '2025-06-07',
      },
      async () => ({
        startDate: '2025-06-01',
        endDate: '2025-06-07',
        earliestReturnedDate: null,
        latestReturnedDate: null,
        requestedDays: 7,
        returnedDays: 0,
        missingDays: 7,
        reportingTimezone: 'America/Los_Angeles',
        reportingDelayNote: 'Delayed 24-72h.',
        fetchedAt: new Date().toISOString(),
        metricsAvailable: false,
        rows: [],
      })
    );
    assert.strictEqual(keys.length, 1);
    assert.ok(/^cp:yt:v1:[0-9a-f]{32}$/.test(keys[0]), `Unexpected key format: ${keys[0]}`);
    assert.strictEqual(keys[0].includes('cps_sensitive_owner_99'), false);
    assert.strictEqual(keys[0].includes('UC_sensitive_channel_88'), false);
    passed++;
  } finally {
    if (originalEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalEnv.NODE_ENV;
    if (originalEnv.APP_URL === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalEnv.APP_URL;
    if (originalEnv.ALLOWED_HOSTS === undefined) delete process.env.ALLOWED_HOSTS;
    else process.env.ALLOWED_HOSTS = originalEnv.ALLOWED_HOSTS;
    if (originalEnv.ALLOWED_ORIGINS === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = originalEnv.ALLOWED_ORIGINS;
  }

  console.log(`PASS | SECURITY_REGRESSION_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | SECURITY_REGRESSION_SUITE', err);
  process.exit(1);
});
