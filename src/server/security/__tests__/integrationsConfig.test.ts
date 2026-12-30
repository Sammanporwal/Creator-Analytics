import assert from 'assert';
import crypto from 'crypto';
import mongoose from 'mongoose';
import type { ServerEnv } from '../../config/env.js';
import { decryptSecret, encryptSecret, sha256Hex } from '../crypto.js';
import { ALLOWED_READONLY_SCOPES, renderOAuthCallbackHtml } from '../oauth.js';
import { OAuthStateModel, type IEncryptedToken } from '../../models/index.js';
import {
  InstagramOAuthError,
  META_GRAPH_VERSION,
  buildMetaInstagramAuthUrl,
  createInstagramAuthorizationRequest,
  exchangeMetaAuthCode,
  getValidInstagramAccessToken,
  instagramTokenAad,
  refreshMetaLongLivedToken,
  revokeMetaPermissions,
  type InstagramOAuthStateStore,
  type InstagramTokenStore,
} from '../../services/instagramOAuthService.js';
import {
  InstagramApiError,
  fetchAssignedInstagramAccounts,
  fetchConnectedInstagramAccount,
  fetchInstagramDailyInsights,
  fetchInstagramMediaWithInsights,
  validateInstagramDateRange,
} from '../../services/instagramAnalyticsService.js';
import {
  buildConfigDiagnostics,
  buildEnvVarAudit,
} from '../../services/configDiagnosticsService.js';

function ensureTestEncryptionKeys() {
  if (!process.env.TOKEN_ENCRYPTION_KEY) {
    process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  }
  if (!process.env.SIGNING_SECRET_KEY) {
    process.env.SIGNING_SECRET_KEY = crypto.randomBytes(32).toString('base64');
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeFakeEnv(overrides: Partial<ServerEnv> = {}): ServerEnv {
  const secretKeyHex = crypto.randomBytes(32).toString('hex');
  return {
    nodeEnv: 'production',
    isProduction: true,
    port: 3000,
    appUrl: 'https://creatorpulse-nywf.onrender.com',
    allowedHosts: ['creatorpulse-nywf.onrender.com'],
    allowedOrigins: ['https://creatorpulse-nywf.onrender.com'],
    trustProxy: true,
    trustCloudflareHeaders: false,
    cspFrameAncestors: [],
    requestTimeoutMs: 15000,
    allowLocalProdTest: false,
    mongodbUri: 'mongodb://localhost:27017/test_db',
    redisUrl: 'rediss://default:RedisTopSecretPass999@redis-cloud-secret.internal:16455',
    tokenEncryptionKey: '',
    tokenEncryptionKeysRaw: `v1:${secretKeyHex}`,
    tokenEncryptionActiveVersion: 'v1',
    signingSecretKey: crypto.randomBytes(32).toString('hex'),
    youtubeApiKey: '',
    youtubeClientId: '123456789-secretclient.apps.googleusercontent.com',
    youtubeClientSecret: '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9',
    instagramAppId: '',
    instagramAppSecret: '',
    metaAppId: '',
    metaAppSecret: '',
    metaRedirectUri: '',
    metaLoginConfigId: '',
    metaAppIdLegacyFallback: false,
    metaAppSecretLegacyFallback: false,
    ...overrides,
  };
}

async function runTests() {
  ensureTestEncryptionKeys();
  let passed = 0;

  // 1. Meta Graph API v21.0 Instagram authorization URL uses PKCE S256 & read-only scopes
  const authUrlStr = buildMetaInstagramAuthUrl({
    appId: '123456789012345',
    redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
    state: 'M'.repeat(43),
    codeChallenge: 'C'.repeat(43),
  });
  const authUrl = new URL(authUrlStr);
  assert.strictEqual(authUrl.origin, 'https://www.facebook.com');
  assert.strictEqual(authUrl.pathname, `/${META_GRAPH_VERSION}/dialog/oauth`);
  assert.strictEqual(authUrl.searchParams.get('response_type'), 'code');
  assert.strictEqual(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.strictEqual(
    authUrl.searchParams.get('scope'),
    ALLOWED_READONLY_SCOPES.instagram.join(',')
  );
  passed++;

  // 2. Instagram OAuth state creation stores hashed state/nonce + encrypted PKCE verifier only
  const storedStates = new Map<string, { stateHash: string; browserNonceHash: string; codeVerifierEncrypted: IEncryptedToken }>();
  const igStore: InstagramOAuthStateStore = {
    async create(doc) {
      storedStates.set(doc.stateHash, {
        stateHash: doc.stateHash,
        browserNonceHash: doc.browserNonceHash,
        codeVerifierEncrypted: doc.codeVerifierEncrypted,
      });
    },
    async consumeAtomically() {
      return null;
    },
  };
  const req = await createInstagramAuthorizationRequest(
    {
      appId: '123456789012345',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      sessionOwnerId: 'own_ig_1',
    },
    igStore
  );
  const rawState = new URL(req.authorizationUrl).searchParams.get('state')!;
  assert.strictEqual(storedStates.has(rawState), false);
  const row = storedStates.get(sha256Hex(rawState))!;
  assert.strictEqual(row.browserNonceHash, sha256Hex(req.browserNonce));
  assert.ok(row.codeVerifierEncrypted.ciphertext.length > 0);
  passed++;

  // 3. Instagram token exchange upgrades short-lived token, verifies /me/permissions, & enforces AAD isolation
  const exchanged = await exchangeMetaAuthCode(
    {
      code: 'AQB_meta_code',
      codeVerifier: 'v'.repeat(43),
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      appId: 'app_id_1',
      appSecret: 'app_secret_1',
    },
    async (url) => {
      const u = new URL(String(url));
      if (u.searchParams.get('grant_type') === 'fb_exchange_token') {
        return jsonResponse({
          access_token: 'EAAG_long_lived_token_1234567890',
          expires_in: 5184000,
        });
      }
      if (u.pathname.endsWith('/oauth/access_token')) {
        return jsonResponse({
          access_token: 'EAAG_short_lived_token_1234567890',
          expires_in: 3600,
        });
      }
      if (u.pathname.endsWith('/me/permissions')) {
        return jsonResponse({
          data: [
            { permission: 'instagram_basic', status: 'granted' },
            { permission: 'instagram_manage_insights', status: 'granted' },
            { permission: 'pages_show_list', status: 'granted' },
            { permission: 'pages_read_engagement', status: 'granted' },
            { permission: 'instagram_content_publish', status: 'granted' }, // must be filtered out
          ],
        });
      }
      throw new Error(`Unexpected URL: ${u.toString()}`);
    }
  );
  assert.strictEqual(exchanged.accessToken, 'EAAG_long_lived_token_1234567890');
  assert.strictEqual(exchanged.insightsPermissionGranted, true);
  assert.strictEqual(exchanged.grantedScopes.includes('instagram_content_publish'), false);
  assert.deepStrictEqual(
    exchanged.grantedScopes.sort(),
    [...ALLOWED_READONLY_SCOPES.instagram].sort()
  );

  // Missing instagram_basic must reject
  await assert.rejects(
    () =>
      exchangeMetaAuthCode(
        {
          code: 'AQB_meta_code',
          codeVerifier: 'v'.repeat(43),
          redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
          appId: 'app_id_1',
          appSecret: 'app_secret_1',
        },
        async (url) => {
          const u = new URL(String(url));
          if (u.pathname.endsWith('/me/permissions')) {
            return jsonResponse({
              data: [{ permission: 'public_profile', status: 'granted' }],
            });
          }
          return jsonResponse({ access_token: 'EAAG_short_lived_token_999999', expires_in: 3600 });
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'missing_required_scope'
  );

  // AAD prevents cross-owner and cross-platform decryption
  const encIg = encryptSecret('EAAG_secret_ig', instagramTokenAad('own_alice'));
  assert.strictEqual(decryptSecret(encIg, instagramTokenAad('own_alice')), 'EAAG_secret_ig');
  assert.throws(() => decryptSecret(encIg, instagramTokenAad('own_bob')));
  assert.throws(() => decryptSecret(encIg, 'own_alice:youtube'));
  passed++;

  // 4. Meta long-lived refresh & revocation
  const refreshed = await refreshMetaLongLivedToken(
    {
      accessToken: 'EAAG_old_token',
      appId: 'app_id_1',
      appSecret: 'app_secret_1',
      existingScopes: [...ALLOWED_READONLY_SCOPES.instagram],
    },
    async () => jsonResponse({ access_token: 'EAAG_new_token', expires_in: 5184000 })
  );
  assert.strictEqual(refreshed.accessToken, 'EAAG_new_token');

  const revoked = await revokeMetaPermissions('EAAG_token_to_revoke', async (_url, init) => {
    assert.strictEqual(init?.method, 'DELETE');
    return jsonResponse({ success: true });
  });
  assert.strictEqual(revoked, true);
  passed++;

  // 5. Instagram Analytics account lookup, daily insights, null unavailable metrics, & media insights
  const igAccount = await fetchConnectedInstagramAccount('EAAG_tok', async () =>
    jsonResponse({
      data: [
        {
          id: '111222333',
          name: 'Creator Page',
          instagram_business_account: {
            id: '178414000012345',
            username: 'creator_handle',
            name: 'Creator Handle',
            profile_picture_url: 'http://insecure.example.com/pic.jpg',
            followers_count: 15200,
            follows_count: 340,
            media_count: 88,
          },
        },
      ],
    })
  );
  assert.strictEqual(igAccount.igUserId, '178414000012345');
  assert.strictEqual(igAccount.profilePictureUrl, null, 'Non-HTTPS profile picture must be rejected');
  assert.strictEqual(igAccount.followersCount, 15200);

  // Account missing linked IG professional account
  await assert.rejects(
    () => fetchConnectedInstagramAccount('EAAG_tok', async () => jsonResponse({ data: [{ id: '1', name: 'Personal' }] })),
    (err: unknown) => err instanceof InstagramApiError && err.code === 'account_not_found'
  );

  // 31-day range exceeds Meta 30-day daily insights window
  assert.throws(
    () => validateInstagramDateRange('2025-01-01', '2025-02-05'),
    (err: unknown) => err instanceof InstagramApiError && err.code === 'invalid_date_range'
  );

  // Daily insights merge & sort honestly (partial metrics stay null)
  const daily = await fetchInstagramDailyInsights(
    'EAAG_tok',
    '178414000012345',
    { startDate: '2025-03-01', endDate: '2025-03-05' },
    async (url) => {
      const m = new URL(String(url)).searchParams.get('metric') || '';
      if (m.includes('reach')) {
        return jsonResponse({
          data: [
            {
              name: 'reach',
              values: [
                { value: 840, end_time: '2025-03-03T08:00:00+0000' },
                { value: 520, end_time: '2025-03-01T08:00:00+0000' },
              ],
            },
          ],
        });
      }
      return jsonResponse({ data: [] });
    }
  );
  assert.strictEqual(daily.requestedDays, 5);
  assert.strictEqual(daily.returnedDays, 2);
  assert.deepStrictEqual(
    daily.rows.map((r) => r.date),
    ['2025-03-01', '2025-03-03']
  );
  assert.strictEqual(daily.rows[0].reach, 520);
  assert.strictEqual(daily.rows[0].profileViews, null, 'Unavailable metric must remain null');

  // Media items keep unavailable insights null honestly
  const media = await fetchInstagramMediaWithInsights('EAAG_tok', '178414000012345', 5, async (url) => {
    if (String(url).includes('/media?')) {
      return jsonResponse({
        data: [
          {
            id: '179000111222',
            caption: 'Demo Reel',
            media_type: 'REEL',
            permalink: 'https://www.instagram.com/reel/abc/',
            timestamp: '2025-03-01T12:00:00+0000',
            like_count: 120,
            comments_count: 14,
          },
        ],
      });
    }
    return jsonResponse({ error: { code: 10 } }, 403);
  });
  assert.strictEqual(media.items.length, 1);
  assert.strictEqual(media.items[0].likeCount, 120);
  assert.strictEqual(media.items[0].insights.reach, null);
  assert.strictEqual(media.items[0].insights.saved, null);
  passed++;

  // 6. Callback HTML for Instagram shows platform-specific default message
  const igHtml = renderOAuthCallbackHtml({
    success: true,
    platform: 'instagram',
    nonce: 'nonce_ig',
  });
  assert.ok(igHtml.includes('Instagram Professional account connected'));
  assert.strictEqual(igHtml.includes('YouTube channel connected'), false);
  passed++;

  // 7. Mongoose sanitizeFilter=true regression for Instagram OAuthStateModel query
  const prevSanitize = mongoose.get('sanitizeFilter');
  mongoose.set('sanitizeFilter', true);
  try {
    const q = OAuthStateModel.findOneAndUpdate(
      {
        stateHash: 'c'.repeat(64),
        platform: 'instagram',
        usedAt: null,
        expiresAt: mongoose.trusted({ $gt: new Date() }),
      },
      { $set: { usedAt: new Date() } },
      { new: false }
    ) as unknown as { _castConditions(): void; error(): Error | null };
    q._castConditions();
    assert.strictEqual(q.error(), undefined);
  } finally {
    mongoose.set('sanitizeFilter', prevSanitize);
  }
  passed++;

  // 8. Config diagnostics audits all 13 env vars and NEVER leaks secret values, partials, URIs, or hostnames
  const fakeEnv = makeFakeEnv();
  const audit = buildEnvVarAudit(fakeEnv);
  const expectedVars = [
    'YOUTUBE_CLIENT_ID',
    'YOUTUBE_CLIENT_SECRET',
    'META_APP_ID',
    'META_APP_SECRET',
    'META_REDIRECT_URI',
    'META_LOGIN_CONFIG_ID',
    'APP_URL',
    'ALLOWED_HOSTS',
    'ALLOWED_ORIGINS',
    'TOKEN_ENCRYPTION_KEYS',
    'TOKEN_ENCRYPTION_ACTIVE_VERSION',
    'SIGNING_SECRET_KEY',
    'MONGODB_URI',
    'REDIS_URL',
  ];
  assert.deepStrictEqual(
    audit.map((v) => v.name),
    expectedVars
  );

  const diag = buildConfigDiagnostics({
    env: fakeEnv,
    mongoStatus: 'connected',
    redisStatus: 'connected',
    connectedAccounts: [
      {
        platform: 'youtube',
        accountLabel: 'Creator Studio',
        scopes: [...ALLOWED_READONLY_SCOPES.youtube],
        status: 'active',
        analyticsPermissionGranted: true,
        lastSyncedAt: new Date('2025-04-01T10:00:00Z'),
      },
    ],
  });

  const serialized = JSON.stringify(diag);
  const forbiddenSubstrings = [
    fakeEnv.mongodbUri,
    'SuperSecretPass123',
    'cluster99.secret.mongodb.net',
    fakeEnv.redisUrl,
    'RedisTopSecretPass999',
    'redis-cloud-secret.internal',
    fakeEnv.tokenEncryptionKeysRaw,
    fakeEnv.signingSecretKey,
    fakeEnv.youtubeClientId,
    fakeEnv.youtubeClientSecret,
    'GOCSPX-',
    '123456789-secretclient',
    'creatorpulse-nywf.onrender.com',
  ];
  for (const secret of forbiddenSubstrings) {
    assert.strictEqual(
      serialized.includes(secret),
      false,
      `Diagnostics payload must NEVER leak secret/URI/hostname substring: ${secret}`
    );
  }
  assert.strictEqual(diag.youtube.overallStatus, 'connected');
  assert.strictEqual(diag.instagram.overallStatus, 'missing');
  assert.strictEqual(diag.infrastructure.overallStatus, 'connected');
  passed++;

  // 9. Config diagnostics flags invalid encryption key ring and legacy Meta fallback accurately
  const invalidEnv = makeFakeEnv({
    tokenEncryptionKeysRaw: 'v1:not_a_valid_key',
    metaAppId: '987654321098765',
    metaAppSecret: 'MetaSuperSecret999',
    metaAppIdLegacyFallback: true,
    metaAppSecretLegacyFallback: true,
  });
  const invalidDiag = buildConfigDiagnostics({
    env: invalidEnv,
    mongoStatus: 'disconnected',
    redisStatus: 'connecting',
    connectedAccounts: [],
  });
  assert.strictEqual(invalidDiag.infrastructure.overallStatus, 'error');
  const encAudit = invalidDiag.envVariables.find((v) => v.name === 'TOKEN_ENCRYPTION_KEYS')!;
  assert.strictEqual(encAudit.status, 'invalid');
  const metaAudit = invalidDiag.envVariables.find((v) => v.name === 'META_APP_ID')!;
  assert.strictEqual(metaAudit.status, 'configured');
  assert.ok(metaAudit.message.includes('legacy INSTAGRAM_APP_ID'));
  assert.strictEqual(JSON.stringify(invalidDiag).includes('MetaSuperSecret999'), false);
  assert.strictEqual(JSON.stringify(invalidDiag).includes('987654321098765'), false);
  assert.strictEqual(JSON.stringify(invalidDiag).includes('not_a_valid_key'), false);
  passed++;

  // 10. Unified Login / Facebook Login for Business auth URL sends config_id, omits scope, keeps PKCE S256
  const bizUrl = new URL(
    buildMetaInstagramAuthUrl({
      appId: '123456789012345',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      state: 'S'.repeat(43),
      codeChallenge: 'P'.repeat(43),
      configId: '987654321012345',
    })
  );
  assert.strictEqual(bizUrl.searchParams.get('config_id'), '987654321012345');
  assert.strictEqual(bizUrl.searchParams.has('scope'), false, 'config_id flow must omit raw scope param');
  assert.strictEqual(bizUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.strictEqual(bizUrl.searchParams.get('code_challenge'), 'P'.repeat(43));
  assert.strictEqual(bizUrl.searchParams.get('state'), 'S'.repeat(43));
  passed++;

  // 11. SUAT exchange skips fb_exchange_token and returns expiresAt: null & tokenType: 'suat'
  let exchangeCalledFbUpgrade = false;
  const suatTokens = await exchangeMetaAuthCode(
    {
      code: 'AQB_suat_code',
      codeVerifier: 'v'.repeat(43),
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      appId: 'app_id_1',
      appSecret: 'app_secret_1',
      isBusinessConfigFlow: true,
    },
    async (url) => {
      const u = new URL(String(url));
      if (u.searchParams.get('grant_type') === 'fb_exchange_token') {
        exchangeCalledFbUpgrade = true;
        throw new Error('SUAT must never call fb_exchange_token');
      }
      if (u.pathname.endsWith('/oauth/access_token')) {
        return jsonResponse({ access_token: 'EAAG_suat_never_expires_123456' });
      }
      if (u.pathname.endsWith('/me/permissions')) {
        return jsonResponse({
          data: [
            { permission: 'instagram_basic', status: 'granted' },
            { permission: 'instagram_manage_insights', status: 'granted' },
            { permission: 'pages_read_engagement', status: 'granted' },
            { permission: 'ads_management', status: 'granted' }, // must be filtered out
          ],
        });
      }
      throw new Error(`Unexpected URL: ${u.toString()}`);
    }
  );
  assert.strictEqual(exchangeCalledFbUpgrade, false);
  assert.strictEqual(suatTokens.isSystemUserToken, true);
  assert.strictEqual(suatTokens.tokenType, 'suat');
  assert.strictEqual(suatTokens.expiresAt, null);
  assert.strictEqual(suatTokens.insightsPermissionGranted, true);
  assert.strictEqual(suatTokens.grantedScopes.includes('ads_management'), false);
  assert.strictEqual(suatTokens.grantedScopes.includes('pages_read_engagement'), true);

  // getValidInstagramAccessToken must never refresh a SUAT token
  let refreshFetchCalled = false;
  const suatStore: InstagramTokenStore = {
    async getOwnedAccountWithToken() {
      return {
        id: 'acct_suat_1',
        sessionOwnerId: 'own_suat',
        externalAccountId: '178414000012345',
        scopes: ['instagram_basic', 'instagram_manage_insights'],
        status: 'active',
        tokenType: 'suat',
        tokenExpiresAt: null,
        analyticsPermissionGranted: true,
        accessTokenEncrypted: encryptSecret('EAAG_suat_stored', instagramTokenAad('own_suat')),
      };
    },
    async saveRefreshedToken() {
      refreshFetchCalled = true;
    },
    async markAccountExpiredAndClearToken() {
      refreshFetchCalled = true;
    },
  };
  const validSuat = await getValidInstagramAccessToken(
    { accountId: 'acct_suat_1', sessionOwnerId: 'own_suat', appId: 'a', appSecret: 'b' },
    {
      store: suatStore,
      fetchFn: async () => {
        refreshFetchCalled = true;
        throw new Error('SUAT must never call refresh endpoint');
      },
    }
  );
  assert.strictEqual(validSuat.accessToken, 'EAAG_suat_stored');
  assert.strictEqual(refreshFetchCalled, false);
  passed++;

  // 12. /me/assigned_instagram_accounts discovers SUAT accounts without Facebook Page
  const assignedList = await fetchAssignedInstagramAccounts('EAAG_suat', async (url) => {
    assert.ok(String(url).includes('/me/assigned_instagram_accounts'));
    return jsonResponse({
      data: [
        {
          id: '178414000099999',
          username: 'suat_creator',
          name: 'SUAT Creator',
          profile_picture_url: 'https://scontent.cdninstagram.com/pic.jpg',
          followers_count: 4500,
          media_count: 32,
        },
      ],
    });
  });
  assert.strictEqual(assignedList.length, 1);
  assert.strictEqual(assignedList[0].igUserId, '178414000099999');
  assert.strictEqual(assignedList[0].pageId, null);
  assert.strictEqual(assignedList[0].pageName, null);

  const viaUnified = await fetchConnectedInstagramAccount('EAAG_suat', async (url) => {
    if (String(url).includes('/me/assigned_instagram_accounts')) {
      return jsonResponse({
        data: [{ id: '178414000099999', username: 'suat_creator' }],
      });
    }
    throw new Error('Should not fall back to /me/accounts when assigned IG account exists');
  });
  assert.strictEqual(viaUnified.username, 'suat_creator');

  // Empty assigned list falls back cleanly to /me/accounts
  const viaFallback = await fetchConnectedInstagramAccount('EAAG_user', async (url) => {
    if (String(url).includes('/me/assigned_instagram_accounts')) {
      return jsonResponse({ data: [] });
    }
    return jsonResponse({
      data: [
        {
          id: '111222',
          name: 'Fallback Page',
          instagram_business_account: { id: '178414000055555', username: 'page_creator' },
        },
      ],
    });
  });
  assert.strictEqual(viaFallback.username, 'page_creator');
  assert.strictEqual(viaFallback.pageName, 'Fallback Page');
  passed++;

  // 13. Diagnostics flags invalid META_LOGIN_CONFIG_ID without exposing its value
  const badCfgAudit = buildEnvVarAudit(makeFakeEnv({ metaLoginConfigId: 'not_numeric_secret_cfg' }));
  const badCfgEntry = badCfgAudit.find((v) => v.name === 'META_LOGIN_CONFIG_ID')!;
  assert.strictEqual(badCfgEntry.status, 'invalid');
  assert.strictEqual(JSON.stringify(badCfgEntry).includes('not_numeric_secret_cfg'), false);
  const okCfgAudit = buildEnvVarAudit(makeFakeEnv({ metaLoginConfigId: '987654321012345' }));
  const okCfgEntry = okCfgAudit.find((v) => v.name === 'META_LOGIN_CONFIG_ID')!;
  assert.strictEqual(okCfgEntry.status, 'configured');
  assert.strictEqual(JSON.stringify(okCfgEntry).includes('987654321012345'), false);
  passed++;

  console.log(`PASS | INTEGRATIONS_CONFIG_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | INTEGRATIONS_CONFIG_UNIT_SUITE', err);
  process.exit(1);
});
