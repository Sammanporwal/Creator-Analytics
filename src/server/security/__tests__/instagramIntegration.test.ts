import assert from 'assert';
import {
  INSTAGRAM_GRAPH_HOST,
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

function makeAccount(
  igUserId = '17841400000000001',
  accountType: 'creator' | 'business' | 'professional' = 'professional'
): ConnectedInstagramAccount {
  return {
    igUserId,
    username: 'creator_ig',
    name: 'Creator Studio',
    accountType,
    profilePictureUrl: 'https://scontent.cdninstagram.com/pic.jpg',
    followersCount: 12000,
    followsCount: 300,
    mediaCount: 45,
  };
}

async function runTests() {
  let passed = 0;

  // 1. testInstagramConnection passes on graph.facebook.com/v27.0 with /debug_token and /me/assigned_instagram_accounts
  const allPassFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    assert.ok(url.startsWith(`${INSTAGRAM_GRAPH_HOST}/v27.0/`), `Must call graph.facebook.com/v27.0, got: ${url}`);
    assert.ok(!url.includes('graph.instagram.com'), 'Must never call graph.instagram.com');
    assert.ok(!url.includes('/me/accounts'), 'Must never call /me/accounts');

    if (url.includes('/debug_token')) {
      return jsonResponse({
        data: {
          is_valid: true,
          type: 'SYSTEM_USER',
          expires_at: 0,
          scopes: ['instagram_basic', 'instagram_manage_insights'],
          granular_scopes: [
            { scope: 'instagram_basic', target_ids: ['17841400000000001'] },
            { scope: 'instagram_manage_insights', target_ids: ['17841400000000001'] },
          ],
        },
      });
    }
    if (url.includes('/me/assigned_instagram_accounts')) {
      return jsonResponse({
        data: [
          {
            id: '17841400000000001',
            username: 'creator_ig',
            name: 'Creator Studio',
            followers_count: 12000,
            follows_count: 300,
            media_count: 45,
          },
        ],
      });
    }
    if (url.includes('/insights')) {
      return jsonResponse({
        data: [
          {
            name: 'reach',
            values: [{ value: 420, end_time: '2026-12-08T07:00:00+0000' }],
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
            media_product_type: 'REELS',
            timestamp: '2026-12-08T10:00:00+0000',
            like_count: 50,
            comments_count: 4,
          },
        ],
      });
    }
    return jsonResponse({ error: { message: 'Not found', code: 100 } }, 404);
  }) as typeof fetch;

  const fullResult = await testInstagramConnection(
    'EAAG_test_token',
    '17841400000000001',
    allPassFetch,
    'v27.0',
    { appId: '123456789012345', appSecret: 'meta_app_secret_test' }
  );
  assert.strictEqual(fullResult.overallOk, true);
  assert.strictEqual(fullResult.apiHost, 'graph.facebook.com');
  assert.strictEqual(fullResult.graphApiVersion, 'v27.0');
  assert.strictEqual(fullResult.accountType, 'professional');
  assert.strictEqual(fullResult.accountReachable, true);
  assert.strictEqual(fullResult.insightsReachable, true);
  assert.strictEqual(fullResult.mediaReachable, true);
  assert.strictEqual(fullResult.username, 'creator_ig');
  assert.strictEqual(fullResult.tokenDiagnostics?.tokenTypeCategory, 'system_user');
  assert.strictEqual(fullResult.tokenDiagnostics?.assignedInstagramTargetCount, 1);
  assert.strictEqual(fullResult.checks.length, 4);
  assert.ok(fullResult.checks.some((c) => c.id === 'token' && c.ok));
  assert.strictEqual(JSON.stringify(fullResult).includes('17841400000000001'), false, 'Must not leak raw asset ID');
  assert.strictEqual(JSON.stringify(fullResult).includes('EAAG_test_token'), false, 'Must not leak token');
  passed++;

  // 2. testInstagramConnection reports missing instagram_manage_insights failure honestly
  const missingInsightsFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/me/assigned_instagram_accounts')) {
      return jsonResponse({
        data: [
          {
            id: '17841400000000002',
            username: 'biz_ig',
            followers_count: 4000,
          },
        ],
      });
    }
    if (url.includes('/insights')) {
      return jsonResponse(
        { error: { message: 'Missing instagram_manage_insights', code: 10 } },
        403
      );
    }
    return allPassFetch(input);
  }) as typeof fetch;
  const partialResult = await testInstagramConnection(
    'EAAG_test_token',
    '17841400000000002',
    missingInsightsFetch,
    'v27.0'
  );
  assert.strictEqual(partialResult.overallOk, false);
  assert.strictEqual(partialResult.accountType, 'professional');
  assert.strictEqual(partialResult.accountReachable, true);
  assert.strictEqual(partialResult.insightsReachable, false);
  assert.strictEqual(partialResult.mediaReachable, true);
  assert.strictEqual(partialResult.checks.length, 3);
  passed++;

  // 3. Empty /me/assigned_instagram_accounts with /debug_token reporting 0 assigned targets surfaces safe diagnostics
  const secretAssetToken = 'EAAG_super_secret_empty_tok_999';
  const emptyAssignedFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    assert.ok(!url.includes('/me/accounts'), 'Must never fall back to /me/accounts');
    if (url.includes('/debug_token')) {
      return jsonResponse({
        data: {
          is_valid: true,
          type: 'SYSTEM_USER',
          expires_at: 0,
          scopes: ['instagram_basic', 'instagram_manage_insights'],
          granular_scopes: [
            { scope: 'instagram_basic', target_ids: [] },
            { scope: 'instagram_manage_insights', target_ids: [] },
          ],
        },
      });
    }
    if (url.includes('/me/assigned_instagram_accounts')) {
      return jsonResponse({ data: [] });
    }
    return jsonResponse({ data: [] });
  }) as typeof fetch;
  const emptyResult = await testInstagramConnection(
    secretAssetToken,
    null,
    emptyAssignedFetch,
    'v27.0',
    { appId: '123456789012345', appSecret: 'meta_secret_xyz' }
  );
  assert.strictEqual(emptyResult.overallOk, false);
  assert.strictEqual(emptyResult.accountReachable, false);
  assert.strictEqual(emptyResult.insightsReachable, false);
  assert.strictEqual(emptyResult.mediaReachable, false);
  assert.strictEqual(emptyResult.tokenDiagnostics?.assignedInstagramTargetCount, 0);
  const accountCheck = emptyResult.checks.find((c) => c.id === 'account');
  assert.ok(accountCheck && !accountCheck.ok);
  assert.ok(accountCheck.message.includes('0 assigned Instagram target assets'));
  const serializedEmpty = JSON.stringify(emptyResult);
  assert.strictEqual(serializedEmpty.includes(secretAssetToken), false);
  assert.strictEqual(serializedEmpty.includes('meta_secret_xyz'), false);
  assert.strictEqual(emptyResult.checks.filter((c) => !c.ok).length, 3);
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
      return makeAccount('17841400000000001', 'professional');
    }
  );
  const rA2 = await igCache.getOrFetchAccount(
    { sessionOwnerId: 'owner_A', accountId: '17841400000000001' },
    async () => {
      callsA++;
      return makeAccount('17841400000000001', 'professional');
    }
  );
  const rB1 = await igCache.getOrFetchAccount(
    { sessionOwnerId: 'owner_B', accountId: '17841400000000001' },
    async () => {
      callsB++;
      return makeAccount('17841400000000001', 'professional');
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

  // 5. buildConfigDiagnostics reflects liveInstagramCheck results accurately for Unified Login scopes
  const diag = buildConfigDiagnostics({
    connectedAccounts: [
      {
        platform: 'instagram',
        accountLabel: '@creator_ig',
        scopes: ['instagram_basic', 'instagram_manage_insights'],
        status: 'connected',
        analyticsPermissionGranted: true,
        lastSyncedAt: new Date('2026-12-08T12:00:00Z'),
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

  // 6. testInstagramConnection fails closed when expectedIgUserId is absent from multiple assigned accounts
  const mismatchFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/me/assigned_instagram_accounts')) {
      return jsonResponse({
        data: [
          { id: '178414000011111', username: 'other_one' },
          { id: '178414000022222', username: 'other_two' },
        ],
      });
    }
    return jsonResponse({ data: [] });
  }) as typeof fetch;
  const mismatchResult = await testInstagramConnection(
    'EAAB_mismatch_tok',
    '178414000099999',
    mismatchFetch,
    'v27.0'
  );
  assert.strictEqual(mismatchResult.overallOk, false);
  assert.strictEqual(mismatchResult.accountReachable, false);
  assert.strictEqual(mismatchResult.insightsReachable, false);
  assert.strictEqual(mismatchResult.mediaReachable, false);
  passed++;

  console.log(`PASS | INSTAGRAM_INTEGRATION_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | INSTAGRAM_INTEGRATION_SUITE', err);
  process.exit(1);
});
