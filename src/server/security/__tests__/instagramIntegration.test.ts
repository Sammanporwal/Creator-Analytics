import assert from 'assert';
import {
  testInstagramConnection,
  type ConnectedInstagramAccount,
} from '../../services/instagramAnalyticsService.js';
import { InstagramSnapshotCache } from '../../services/instagramSnapshotCache.js';
import { buildConfigDiagnostics } from '../../services/configDiagnosticsService.js';
import type { RedisCacheClient } from '../redis.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeAccount(igUserId = '17841400000000001'): ConnectedInstagramAccount {
  return {
    igUserId,
    username: 'creator_ig',
    name: 'Creator Studio',
    profilePictureUrl: 'https://scontent.cdninstagram.com/pic.jpg',
    followersCount: 12000,
    followsCount: 300,
    mediaCount: 45,
    pageId: '10000000000001',
    pageName: 'Creator Page',
  };
}

async function runTests() {
  let passed = 0;

  // 1. testInstagramConnection passes when account, insights, and media succeed
  const allPassFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/me/accounts')) {
      return jsonResponse({
        data: [
          {
            id: '10000000000001',
            name: 'Creator Page',
            instagram_business_account: {
              id: '17841400000000001',
              username: 'creator_ig',
              name: 'Creator Studio',
              followers_count: 12000,
              follows_count: 300,
              media_count: 45,
            },
          },
        ],
      });
    }
    if (url.includes('/insights')) {
      return jsonResponse({
        data: [
          {
            name: 'reach',
            values: [{ value: 420, end_time: '2025-06-08T07:00:00+0000' }],
          },
        ],
      });
    }
    if (url.includes('/media')) {
      return jsonResponse({
        data: [
          {
            id: '180000000000001',
            caption: 'Hello Reels',
            media_type: 'VIDEO',
            timestamp: '2025-06-08T10:00:00+0000',
            like_count: 50,
            comments_count: 4,
          },
        ],
      });
    }
    return jsonResponse({ error: { message: 'Not found', code: 100 } }, 404);
  }) as typeof fetch;

  const fullResult = await testInstagramConnection('tok_test', '17841400000000001', allPassFetch);
  assert.strictEqual(fullResult.overallOk, true);
  assert.strictEqual(fullResult.accountReachable, true);
  assert.strictEqual(fullResult.insightsReachable, true);
  assert.strictEqual(fullResult.mediaReachable, true);
  assert.strictEqual(fullResult.username, 'creator_ig');
  assert.strictEqual(fullResult.checks.length, 3);
  passed++;

  // 2. testInstagramConnection reports insights permission failure honestly
  const missingInsightsFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/insights')) {
      return jsonResponse(
        { error: { message: 'Missing instagram_manage_insights', code: 10 } },
        403
      );
    }
    return allPassFetch(input);
  }) as typeof fetch;
  const partialResult = await testInstagramConnection(
    'tok_test',
    '17841400000000001',
    missingInsightsFetch
  );
  assert.strictEqual(partialResult.overallOk, false);
  assert.strictEqual(partialResult.accountReachable, true);
  assert.strictEqual(partialResult.insightsReachable, false);
  assert.strictEqual(partialResult.mediaReachable, true);
  passed++;

  // 3. testInstagramConnection skips insights/media when no IG Professional account is linked
  const noAccountFetch = async () => jsonResponse({ data: [] });
  const emptyResult = await testInstagramConnection('tok_test', null, noAccountFetch);
  assert.strictEqual(emptyResult.overallOk, false);
  assert.strictEqual(emptyResult.accountReachable, false);
  assert.strictEqual(emptyResult.insightsReachable, false);
  assert.strictEqual(emptyResult.mediaReachable, false);
  assert.strictEqual(
    emptyResult.checks.filter((c) => !c.ok).length,
    3
  );
  passed++;

  // 4. InstagramSnapshotCache owner isolation, Redis caching & invalidation
  const store = new Map<string, string>();
  const mockRedis: RedisCacheClient = {
    status: 'ready',
    async get(k) {
      return store.get(k) ?? null;
    },
    async set(k, v) {
      store.set(k, v);
      return 'OK';
    },
    async del(...ks) {
      let c = 0;
      for (const k of ks) {
        if (store.delete(k)) c++;
      }
      return c;
    },
  };
  const igCache = new InstagramSnapshotCache({ redisClient: mockRedis, enableRedis: true });
  let callsA = 0;
  let callsB = 0;
  const rA1 = await igCache.getOrFetchAccount(
    { sessionOwnerId: 'owner_A', accountId: '17841400000000001' },
    async () => {
      callsA++;
      return makeAccount('17841400000000001');
    }
  );
  const rA2 = await igCache.getOrFetchAccount(
    { sessionOwnerId: 'owner_A', accountId: '17841400000000001' },
    async () => {
      callsA++;
      return makeAccount('17841400000000001');
    }
  );
  const rB1 = await igCache.getOrFetchAccount(
    { sessionOwnerId: 'owner_B', accountId: '17841400000000001' },
    async () => {
      callsB++;
      return makeAccount('17841400000000001');
    }
  );
  assert.strictEqual(callsA, 1);
  assert.strictEqual(callsB, 1, 'Different session owners must never share Instagram cache entries');
  assert.strictEqual(rA1.cacheStatus, 'fresh');
  assert.strictEqual(rA2.cacheStatus, 'cache_hit');
  assert.strictEqual(rB1.cacheStatus, 'fresh');
  assert.strictEqual(store.size, 2);

  for (const key of store.keys()) {
    assert.ok(/^cp:ig:v1:[0-9a-f]{32}$/.test(key));
  }
  igCache.invalidateAccount('owner_A', '17841400000000001');
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(store.size, 1, 'Only owner_A entry should be invalidated');
  passed++;

  // 5. buildConfigDiagnostics reflects liveInstagramCheck results accurately
  const diag = buildConfigDiagnostics({
    connectedAccounts: [
      {
        platform: 'instagram',
        accountLabel: '@creator_ig',
        scopes: ['instagram_basic', 'instagram_manage_insights'],
        status: 'connected',
        analyticsPermissionGranted: true,
        lastSyncedAt: new Date('2025-06-08T12:00:00Z'),
      },
    ],
    mongoStatus: 'connected',
    redisStatus: 'connected',
    liveInstagramCheck: {
      accountStatus: 'connected',
      accountSummary: 'Verified @creator_ig live.',
      insightsStatus: 'error',
      insightsSummary: 'Insights permission denied.',
    },
  });
  assert.strictEqual(diag.instagram.overallStatus, 'error');
  const igPerm = diag.instagram.items.find((i) => i.id === 'ig_permissions');
  assert.strictEqual(igPerm?.status, 'error');
  assert.strictEqual(igPerm?.summary, 'Insights permission denied.');
  const igConn = diag.instagram.items.find((i) => i.id === 'ig_connection');
  assert.strictEqual(igConn?.status, 'connected');
  passed++;

  console.log(`PASS | INSTAGRAM_INTEGRATION_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | INSTAGRAM_INTEGRATION_SUITE', err);
  process.exit(1);
});
