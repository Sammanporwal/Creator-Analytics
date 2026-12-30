import assert from 'assert';
import type { RedisCacheClient } from '../redis.js';
import {
  SingleFlightMap,
  computeBackoffDelayMs,
  isTransientHttpStatus,
  parseRetryAfterMs,
  withHttpRetry,
} from '../../utils/resilience.js';
import {
  YouTubeApiError,
  type LatestYouTubeChannelSnapshot,
  type YouTubeDailyAnalyticsReport,
} from '../../services/youtubeAnalyticsService.js';
import { YouTubeSnapshotCache } from '../../services/youtubeSnapshotCache.js';

function createMockRedis(status = 'ready') {
  const store = new Map<string, string>();
  const deletedKeys: string[] = [];
  const client: RedisCacheClient = {
    status,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
      return 'OK';
    },
    async del(...keys) {
      let removed = 0;
      for (const k of keys) {
        deletedKeys.push(k);
        if (store.delete(k)) removed++;
      }
      return removed;
    },
  };
  return { client, store, deletedKeys };
}

function makeSnapshot(views: number, fetchedAt: string): LatestYouTubeChannelSnapshot {
  return {
    fetchedAt,
    channel: {
      channelId: 'UCtest123',
      title: 'Test Channel',
      customUrl: '@testchannel',
      thumbnailUrl: 'https://i.ytimg.com/test.jpg',
      publishedAt: '2020-01-01T00:00:00Z',
      hiddenSubscriberCount: false,
      uploadsPlaylistId: 'UUtest123',
      statistics: {
        viewCount: views,
        subscriberCount: 1000,
        videoCount: 20,
      },
    },
    videos: [
      {
        videoId: 'vid_1',
        title: 'First Video',
        publishedAt: '2025-06-01T00:00:00Z',
        thumbnailUrl: 'https://i.ytimg.com/vi/vid_1/mq.jpg',
        durationIso: 'PT3M',
        durationSeconds: 180,
        privacyStatus: 'public',
        viewCount: 500,
        likeCount: 25,
        commentCount: 5,
        observedChanges: null,
      },
    ],
    pagination: {
      requestedLimit: 10,
      discoveredCount: 1,
      returnedCount: 1,
      pagesFetched: 1,
      hasMore: false,
    },
    realtimeLimitationNote: 'Cumulative counters.',
  };
}

function makeDailyReport(fetchedAt: string): YouTubeDailyAnalyticsReport {
  return {
    startDate: '2025-06-01',
    endDate: '2025-06-07',
    earliestReturnedDate: '2025-06-01',
    latestReturnedDate: '2025-06-02',
    requestedDays: 7,
    returnedDays: 2,
    missingDays: 5,
    reportingTimezone: 'America/Los_Angeles',
    reportingDelayNote: 'Delayed 24-72h.',
    fetchedAt,
    metricsAvailable: true,
    rows: [],
  };
}

async function runTests() {
  let passed = 0;

  // 1. Transient status classification and Retry-After capping
  assert.strictEqual(isTransientHttpStatus(429), true);
  assert.strictEqual(isTransientHttpStatus(500), true);
  assert.strictEqual(isTransientHttpStatus(503), true);
  assert.strictEqual(isTransientHttpStatus(400), false);
  assert.strictEqual(isTransientHttpStatus(401), false);
  assert.strictEqual(isTransientHttpStatus(403), false);
  assert.strictEqual(isTransientHttpStatus(404), false);

  assert.strictEqual(parseRetryAfterMs('3', 5000), 3000);
  assert.strictEqual(parseRetryAfterMs('120', 5000), 5000, 'Retry-After must be capped');
  assert.strictEqual(parseRetryAfterMs('not-a-number', 5000), null);
  assert.strictEqual(parseRetryAfterMs('0', 5000), null);

  const backoff = computeBackoffDelayMs(1, {
    baseDelayMs: 100,
    maxDelayMs: 1000,
    jitterRatio: 0.5,
    randomFn: () => 0.5,
  });
  assert.ok(backoff >= 100 && backoff <= 200, `Unexpected backoff: ${backoff}`);
  passed++;

  // 2. withHttpRetry skips non-transient errors (401/403/400/404)
  for (const status of [400, 401, 403, 404]) {
    let calls = 0;
    const { result, attempts } = await withHttpRetry(
      async () => {
        calls++;
        return { status };
      },
      { maxRetries: 2, sleepFn: async () => undefined }
    );
    assert.strictEqual(result.status, status);
    assert.strictEqual(calls, 1);
    assert.strictEqual(attempts, 1);
  }
  passed++;

  // 3. withHttpRetry retries transient 429/500/AbortError and honors capped Retry-After
  const sleeps: number[] = [];
  let retryCalls = 0;
  const retryRes = await withHttpRetry(
    async () => {
      retryCalls++;
      if (retryCalls === 1) return { status: 429, retryAfterHeader: '99' };
      if (retryCalls === 2) {
        const err = new Error('timeout');
        err.name = 'AbortError';
        throw err;
      }
      return { status: 200 };
    },
    {
      maxRetries: 2,
      baseDelayMs: 100,
      maxDelayMs: 800,
      randomFn: () => 1,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    }
  );
  assert.strictEqual(retryRes.result.status, 200);
  assert.strictEqual(retryRes.attempts, 3);
  assert.strictEqual(sleeps[0], 800, 'Retry-After must cap at maxDelayMs');
  assert.ok(sleeps[1] >= 100 && sleeps[1] <= 800);
  passed++;

  // 4. SingleFlightMap coalesces concurrent calls and cleans up after rejection
  const sf = new SingleFlightMap();
  let executions = 0;
  const [a, b] = await Promise.all([
    sf.run('same-key', async () => {
      executions++;
      await new Promise((r) => setTimeout(r, 25));
      return 'shared';
    }),
    sf.run('same-key', async () => {
      executions++;
      return 'should-not-run';
    }),
  ]);
  assert.strictEqual(executions, 1);
  assert.strictEqual(a.value, 'shared');
  assert.strictEqual(b.value, 'shared');
  assert.strictEqual(a.coalesced || b.coalesced, true);
  assert.strictEqual(sf.size, 0);

  await assert.rejects(() =>
    sf.run('fail-key', async () => {
      throw new Error('boom');
    })
  );
  assert.strictEqual(sf.size, 0, 'Rejected promise must be removed from SingleFlightMap');
  passed++;

  // 5. YouTubeSnapshotCache Redis read/write-through, hashed key privacy, and invalidation
  let now = Date.parse('2025-06-10T12:00:00Z');
  const mockRedis = createMockRedis('ready');
  const cacheWriter = new YouTubeSnapshotCache({
    nowFn: () => now,
    latestTtlMs: 60_000,
    refreshCooldownMs: 10_000,
    redisClient: mockRedis.client,
    enableRedis: true,
  });

  const first = await cacheWriter.getOrFetchLatest(
    { sessionOwnerId: 'owner_secret_123', accountId: 'acct_456', maxVideos: 10 },
    async () => makeSnapshot(1000, new Date(now).toISOString())
  );
  assert.strictEqual(first.cacheStatus, 'fresh');
  assert.strictEqual(first.cacheLayer, 'upstream');
  assert.strictEqual(mockRedis.store.size, 1);

  const storedKeys = Array.from(mockRedis.store.keys());
  assert.ok(storedKeys[0].startsWith('cp:yt:v1:'));
  assert.strictEqual(storedKeys[0].includes('owner_secret_123'), false, 'Redis key must not expose owner ID');
  assert.strictEqual(storedKeys[0].includes('acct_456'), false, 'Redis key must not expose account ID');

  // Fresh instance with empty memory reads through from Redis
  const cacheReader = new YouTubeSnapshotCache({
    nowFn: () => now + 15_000,
    latestTtlMs: 60_000,
    refreshCooldownMs: 10_000,
    redisClient: mockRedis.client,
    enableRedis: true,
  });
  const fromRedis = await cacheReader.getOrFetchLatest(
    { sessionOwnerId: 'owner_secret_123', accountId: 'acct_456', maxVideos: 10 },
    async () => {
      throw new Error('Should not hit upstream on Redis hit');
    }
  );
  assert.strictEqual(fromRedis.cacheStatus, 'cache_hit');
  assert.strictEqual(fromRedis.cacheLayer, 'redis');
  assert.strictEqual(fromRedis.ageSeconds, 15);
  assert.strictEqual(fromRedis.stale, false);

  cacheReader.invalidateAccount('owner_secret_123', 'acct_456');
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(mockRedis.store.size, 0, 'invalidateAccount must purge Redis key');
  passed++;

  // 6. Redis unavailable (reconnecting) safely falls back without throwing
  const reconnectingRedis = createMockRedis('reconnecting');
  const cacheFallback = new YouTubeSnapshotCache({
    nowFn: () => now,
    latestTtlMs: 60_000,
    redisClient: reconnectingRedis.client,
    enableRedis: true,
  });
  const fallbackRes = await cacheFallback.getOrFetchDaily(
    {
      sessionOwnerId: 'owner_a',
      accountId: 'acct_b',
      startDate: '2025-06-01',
      endDate: '2025-06-07',
    },
    async () => makeDailyReport(new Date(now).toISOString())
  );
  assert.strictEqual(fallbackRes.cacheStatus, 'fresh');
  assert.strictEqual(reconnectingRedis.store.size, 0, 'Must not write to non-ready Redis');
  passed++;

  // 7. Non-blocking SWR returns stale entry immediately and updates in background
  let bgFetches = 0;
  const bgControl: { resolve: (() => void) | null } = { resolve: null };
  const swrCache = new YouTubeSnapshotCache({
    nowFn: () => now,
    latestTtlMs: 10_000,
    latestStaleMaxAgeMs: 300_000,
    enableRedis: false,
  });
  await swrCache.getOrFetchLatest(
    { sessionOwnerId: 'swr_owner', accountId: 'swr_acct', maxVideos: 5 },
    async () => makeSnapshot(100, new Date(now).toISOString())
  );

  // Expire TTL
  now += 20_000;
  const swrHit = await swrCache.getOrFetchLatest(
    {
      sessionOwnerId: 'swr_owner',
      accountId: 'swr_acct',
      maxVideos: 5,
      allowBackgroundRevalidate: true,
    },
    () =>
      new Promise((resolve) => {
        bgFetches++;
        bgControl.resolve = () => resolve(makeSnapshot(250, new Date(now).toISOString()));
      })
  );
  assert.strictEqual(swrHit.stale, true);
  assert.strictEqual(swrHit.backgroundRefreshTriggered, true);
  assert.strictEqual(swrHit.snapshot.channel.statistics.viewCount, 100);
  assert.strictEqual(swrHit.ageSeconds, 20);
  assert.strictEqual(bgFetches, 1);

  bgControl.resolve?.();
  await new Promise((r) => setTimeout(r, 20));
  const refreshed = await swrCache.getOrFetchLatest(
    { sessionOwnerId: 'swr_owner', accountId: 'swr_acct', maxVideos: 5 },
    async () => makeSnapshot(999, new Date(now).toISOString())
  );
  assert.strictEqual(refreshed.cacheStatus, 'cache_hit');
  assert.strictEqual(refreshed.snapshot.channel.statistics.viewCount, 250);
  passed++;

  // 8. Auth errors never masked by stale cache
  now += 20_000;
  await assert.rejects(
    () =>
      swrCache.getOrFetchLatest(
        { sessionOwnerId: 'swr_owner', accountId: 'swr_acct', maxVideos: 5 },
        async () => {
          throw new YouTubeApiError('token_expired', 'Expired', 401);
        }
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'token_expired'
  );
  passed++;

  // 9. Background SWR refresh failure logs sanitized event, prevents unhandled rejection, stays stale
  const capturedLogs: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    capturedLogs.push(args.map(String).join(' '));
  };
  let unhandledFired = false;
  const onUnhandled = () => {
    unhandledFired = true;
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    now += 20_000;
    const bgFailRes = await swrCache.getOrFetchLatest(
      {
        sessionOwnerId: 'swr_owner',
        accountId: 'swr_acct',
        maxVideos: 5,
        allowBackgroundRevalidate: true,
      },
      async () => {
        throw new YouTubeApiError('api_unavailable', 'secret-token-should-not-log', 503);
      }
    );
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(bgFailRes.stale, true);
    assert.notStrictEqual(bgFailRes.cacheStatus, 'fresh');
    assert.strictEqual(bgFailRes.backgroundRefreshTriggered, true);
    assert.strictEqual(unhandledFired, false, 'Background refresh error must not be unhandled');
    const bgLog = capturedLogs.find((l) => l.includes('background_revalidate'));
    assert.ok(bgLog, 'Background refresh failure must emit a sanitized security log');
    assert.strictEqual(bgLog.includes('secret-token-should-not-log'), false, 'Raw error message must never be logged');
    assert.strictEqual(bgLog.includes('swr_owner'), false, 'Owner ID must never be logged');
  } finally {
    console.warn = origWarn;
    process.off('unhandledRejection', onUnhandled);
  }
  passed++;

  // 10. Owner isolation across both memory and Redis caches
  const isoRedis = createMockRedis('ready');
  const isoCacheA = new YouTubeSnapshotCache({
    nowFn: () => now,
    latestTtlMs: 60_000,
    redisClient: isoRedis.client,
    enableRedis: true,
  });
  await isoCacheA.getOrFetchLatest(
    { sessionOwnerId: 'owner_one', accountId: 'shared_channel_id', maxVideos: 10 },
    async () => makeSnapshot(111, new Date(now).toISOString())
  );
  const isoCacheB = new YouTubeSnapshotCache({
    nowFn: () => now,
    latestTtlMs: 60_000,
    redisClient: isoRedis.client,
    enableRedis: true,
  });
  const ownerBRes = await isoCacheB.getOrFetchLatest(
    { sessionOwnerId: 'owner_two', accountId: 'shared_channel_id', maxVideos: 10 },
    async () => makeSnapshot(222, new Date(now).toISOString())
  );
  assert.strictEqual(ownerBRes.cacheStatus, 'fresh', 'Owner two must not read Owner one Redis cache');
  assert.strictEqual(ownerBRes.snapshot.channel.statistics.viewCount, 222);
  assert.strictEqual(isoRedis.store.size, 2, 'Each owner must get its own hashed Redis key');
  passed++;

  console.log(`PASS | RESILIENCE_AND_CACHE_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | RESILIENCE_AND_CACHE_SUITE', err);
  process.exit(1);
});
