import assert from 'assert';
import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  DEFAULT_INSTAGRAM_API_VERSION,
  validateProductionEnv,
  type ServerEnv,
} from '../../config/env.js';
import { decryptSecret, encryptSecret, sha256Hex } from '../crypto.js';
import { logSecurityEvent } from '../logger.js';
import { ALLOWED_READONLY_SCOPES, renderOAuthCallbackHtml } from '../oauth.js';
import { OAuthStateModel, type IEncryptedToken } from '../../models/index.js';
import {
  InstagramOAuthError,
  META_DIALOG_HOST,
  META_GRAPH_HOST,
  META_UNIFIED_SUAT_TOKEN_TYPE,
  META_UNIFIED_USER_TOKEN_TYPE,
  buildMetaUnifiedLoginAuthUrl,
  consumeInstagramOAuthState,
  createInstagramAuthorizationRequest,
  evaluateInstagramConnectionRecord,
  exchangeMetaUnifiedAuthCode,
  getMetaDebugTokenEndpoint,
  getMetaTokenExchangeEndpoint,
  getMetaUnifiedAuthEndpoint,
  getValidInstagramAccessToken,
  instagramTokenAad,
  normalizeInstagramAuthCode,
  revokeInstagramPermissions,
  type InstagramOAuthStateStore,
  type InstagramTokenStore,
} from '../../services/instagramOAuthService.js';
import {
  INSTAGRAM_GRAPH_HOST,
  InstagramApiError,
  fetchAssignedInstagramAccounts,
  fetchConnectedInstagramAccount,
  fetchInstagramDailyInsights,
  fetchInstagramMediaWithInsights,
  getInstagramGraphBase,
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
  if (!process.env.APP_URL) {
    process.env.APP_URL = 'https://creatorpulse-nywf.onrender.com';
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
    instagramRedirectUri: '',
    instagramApiVersion: DEFAULT_INSTAGRAM_API_VERSION,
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

  // 1. Unified Login authorization URL uses config_id on www.facebook.com/v27.0 (no raw scope, no PKCE)
  assert.strictEqual(DEFAULT_INSTAGRAM_API_VERSION, 'v27.0');
  assert.strictEqual(getMetaUnifiedAuthEndpoint('v27.0'), `${META_DIALOG_HOST}/v27.0/dialog/oauth`);
  assert.strictEqual(getMetaTokenExchangeEndpoint('v27.0'), `${META_GRAPH_HOST}/v27.0/oauth/access_token`);
  assert.strictEqual(getMetaDebugTokenEndpoint('v27.0'), `${META_GRAPH_HOST}/v27.0/debug_token`);

  const authUrlStr = buildMetaUnifiedLoginAuthUrl({
    appId: '123456789012345',
    configId: '987654321012345',
    redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
    state: 'M'.repeat(43),
    apiVersion: 'v27.0',
  });
  const authUrl = new URL(authUrlStr);
  assert.strictEqual(authUrl.origin + authUrl.pathname, 'https://www.facebook.com/v27.0/dialog/oauth');
  assert.strictEqual(authUrl.searchParams.get('client_id'), '123456789012345');
  assert.strictEqual(authUrl.searchParams.get('config_id'), '987654321012345');
  assert.strictEqual(authUrl.searchParams.get('redirect_uri'), 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram');
  assert.strictEqual(authUrl.searchParams.get('response_type'), 'code');
  assert.strictEqual(authUrl.searchParams.get('override_default_response_type'), 'true');
  assert.strictEqual(authUrl.searchParams.get('display'), 'popup');
  assert.strictEqual(authUrl.searchParams.get('prompt'), 'login');
  assert.strictEqual(authUrl.searchParams.get('state'), 'M'.repeat(43));
  assert.strictEqual(authUrl.searchParams.has('scope'), false, 'Must omit raw scope when using config_id');
  assert.strictEqual(authUrl.searchParams.has('code_challenge'), false, 'Must not send undocumented PKCE params');
  assert.strictEqual(authUrl.searchParams.has('code_challenge_method'), false);
  assert.deepStrictEqual(ALLOWED_READONLY_SCOPES.instagram, [
    'instagram_basic',
    'instagram_manage_insights',
  ]);

  assert.throws(
    () =>
      buildMetaUnifiedLoginAuthUrl({
        appId: '123456789012345',
        configId: 'not-numeric-config',
        redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
        state: 'M'.repeat(43),
      }),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'not_configured'
  );
  passed++;

  // 2. State creation & atomic consumption enforce hashed state, nonce, single-use replay protection
  const storedStates = new Map<
    string,
    {
      stateHash: string;
      sessionOwnerId: string;
      existingSessionTokenHash?: string;
      browserNonceHash: string;
      codeVerifierEncrypted: IEncryptedToken;
      redirectUri: string;
      usedAt: Date | null;
      expiresAt: Date;
    }
  >();
  const igStore: InstagramOAuthStateStore = {
    async create(doc) {
      storedStates.set(doc.stateHash, {
        stateHash: doc.stateHash,
        sessionOwnerId: doc.sessionOwnerId,
        existingSessionTokenHash: doc.existingSessionTokenHash,
        browserNonceHash: doc.browserNonceHash,
        codeVerifierEncrypted: doc.codeVerifierEncrypted,
        redirectUri: doc.redirectUri,
        usedAt: null,
        expiresAt: doc.expiresAt,
      });
    },
    async consumeAtomically(stateHash, now) {
      const entry = storedStates.get(stateHash);
      if (!entry || entry.usedAt || entry.expiresAt.getTime() <= now.getTime()) return null;
      entry.usedAt = now;
      return {
        stateHash,
        sessionOwnerId: entry.sessionOwnerId,
        existingSessionTokenHash: entry.existingSessionTokenHash ?? null,
        codeVerifierEncrypted: entry.codeVerifierEncrypted,
        redirectUri: entry.redirectUri,
        browserNonceHash: entry.browserNonceHash,
      };
    },
  };
  const testRedirectUri = `${process.env.APP_URL!.replace(/\/+$/, '')}/auth/callback/instagram`;
  const req = await createInstagramAuthorizationRequest(
    {
      appId: '123456789012345',
      configId: '987654321012345',
      redirectUri: testRedirectUri,
      sessionOwnerId: 'own_ig_1',
      apiVersion: 'v27.0',
    },
    igStore
  );
  const rawState = new URL(req.authorizationUrl).searchParams.get('state')!;
  assert.strictEqual(storedStates.has(rawState), false, 'Raw state must never be stored');
  const row = storedStates.get(sha256Hex(rawState))!;
  assert.strictEqual(row.browserNonceHash, sha256Hex(req.browserNonce));
  assert.ok(row.codeVerifierEncrypted.ciphertext.length > 0);

  const consumed = await consumeInstagramOAuthState(
    { receivedState: rawState, cookieNonce: req.browserNonce },
    igStore
  );
  assert.strictEqual(consumed.sessionOwnerId, 'own_ig_1');

  await assert.rejects(
    () => consumeInstagramOAuthState({ receivedState: rawState, cookieNonce: req.browserNonce }, igStore),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'state_replayed_or_expired'
  );

  const req2 = await createInstagramAuthorizationRequest(
    {
      appId: '123456789012345',
      configId: '987654321012345',
      redirectUri: testRedirectUri,
      sessionOwnerId: 'own_ig_2',
      apiVersion: 'v27.0',
    },
    igStore
  );
  const rawState2 = new URL(req2.authorizationUrl).searchParams.get('state')!;
  await assert.rejects(
    () => consumeInstagramOAuthState({ receivedState: rawState2, cookieNonce: 'Z'.repeat(43) }, igStore),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'nonce_mismatch'
  );
  passed++;

  // 3. exchangeMetaUnifiedAuthCode: strips #_, classifies SUAT vs expiring user token conditionally, filters scopes
  assert.strictEqual(normalizeInstagramAuthCode('AQB_code_123#_'), 'AQB_code_123');
  assert.strictEqual(normalizeInstagramAuthCode('  AQB_code_456  '), 'AQB_code_456');

  const suatResult = await exchangeMetaUnifiedAuthCode(
    {
      code: 'AQB_suat_code#_ ',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      appId: '123456789012345',
      appSecret: 'meta_secret_1',
      apiVersion: 'v27.0',
    },
    async (url) => {
      const u = new URL(String(url));
      assert.strictEqual(u.origin, META_GRAPH_HOST);
      if (u.pathname === '/v27.0/oauth/access_token') {
        assert.strictEqual(u.searchParams.get('code'), 'AQB_suat_code');
        assert.strictEqual(u.searchParams.has('code_verifier'), false);
        return jsonResponse({
          access_token: 'EAAG_system_user_token_1234567890',
          token_type: 'bearer',
        });
      }
      if (u.pathname === '/v27.0/debug_token') {
        return jsonResponse({
          data: {
            is_valid: true,
            type: 'SYSTEM_USER',
            expires_at: 0,
            scopes: ['instagram_basic', 'instagram_manage_insights', 'ads_read'],
            granular_scopes: [
              { scope: 'instagram_basic', target_ids: ['178414000012345'] },
              { scope: 'instagram_manage_insights', target_ids: ['178414000012345'] },
            ],
          },
        });
      }
      if (u.pathname === '/v27.0/me/permissions') {
        return jsonResponse({
          data: [
            { permission: 'instagram_basic', status: 'granted' },
            { permission: 'instagram_manage_insights', status: 'granted' },
            { permission: 'ads_read', status: 'granted' },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${u.toString()}`);
    }
  );
  assert.strictEqual(suatResult.accessToken, 'EAAG_system_user_token_1234567890');
  assert.strictEqual(suatResult.tokenType, 'meta_unified_suat');
  assert.strictEqual(suatResult.tokenType, META_UNIFIED_SUAT_TOKEN_TYPE);
  assert.strictEqual(suatResult.isSystemUserToken, true);
  assert.strictEqual(suatResult.expiresAt, null);
  assert.strictEqual(suatResult.insightsPermissionGranted, true);
  assert.strictEqual(suatResult.grantedScopes.includes('ads_read'), false);
  assert.deepStrictEqual(
    suatResult.grantedScopes.sort(),
    ['instagram_basic', 'instagram_manage_insights'].sort()
  );

  // Expiring SYSTEM_USER token must persist its actual expires_at
  const futureSuatEpoch = Math.floor(Date.now() / 1000) + 30 * 86_400;
  const expiringSuat = await exchangeMetaUnifiedAuthCode(
    {
      code: 'AQB_expiring_suat',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      appId: '123456789012345',
      appSecret: 'meta_secret_1',
      apiVersion: 'v27.0',
    },
    async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/v27.0/oauth/access_token') {
        return jsonResponse({ access_token: 'EAAB_expiring_suat_1234567890' });
      }
      if (u.pathname === '/v27.0/debug_token') {
        return jsonResponse({
          data: {
            is_valid: true,
            type: 'SYSTEM_USER',
            expires_at: futureSuatEpoch,
            scopes: ['instagram_basic', 'instagram_manage_insights'],
          },
        });
      }
      return jsonResponse({
        data: [
          { permission: 'instagram_basic', status: 'granted' },
          { permission: 'instagram_manage_insights', status: 'granted' },
        ],
      });
    }
  );
  assert.strictEqual(expiringSuat.tokenType, META_UNIFIED_SUAT_TOKEN_TYPE);
  assert.ok(expiringSuat.expiresAt instanceof Date);
  assert.strictEqual(expiringSuat.expiresAt!.getTime(), futureSuatEpoch * 1000);

  // Fail-closed regression tests: /debug_token HTTP failure, invalid payload, timeout, is_valid=false,
  // missing expiry metadata, unknown token type, expired token, and missing/empty scopes
  const failCases: Array<{
    label: string;
    expectedCode: InstagramOAuthError['code'];
    handler: typeof fetch;
  }> = [
    {
      label: 'debug_token HTTP 500',
      expectedCode: 'token_exchange_failed',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') return jsonResponse({ error: { code: 2 } }, 500);
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'debug_token invalid payload',
      expectedCode: 'token_exchange_failed',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') return jsonResponse({ unexpected: true });
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'debug_token timeout/network error',
      expectedCode: 'token_exchange_failed',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') throw new Error('AbortError: timed out');
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'debug_token is_valid=false',
      expectedCode: 'token_revoked',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') {
          return jsonResponse({ data: { is_valid: false, type: 'SYSTEM_USER', expires_at: 0 } });
        }
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'SYSTEM_USER missing both expires_in and expires_at',
      expectedCode: 'token_exchange_failed',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') {
          return jsonResponse({ data: { is_valid: true, type: 'SYSTEM_USER', scopes: ['instagram_basic'] } });
        }
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'UNKNOWN token type without confirmed SUAT',
      expectedCode: 'token_exchange_failed',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') {
          return jsonResponse({ data: { is_valid: true, type: 'APP', expires_at: 0, scopes: ['instagram_basic'] } });
        }
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'already-expired token rejected at exchange',
      expectedCode: 'token_revoked',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') {
          return jsonResponse({
            data: {
              is_valid: true,
              type: 'SYSTEM_USER',
              expires_at: Math.floor(Date.now() / 1000) - 300,
              scopes: ['instagram_basic'],
            },
          });
        }
        return jsonResponse({ data: [{ permission: 'instagram_basic', status: 'granted' }] });
      },
    },
    {
      label: 'missing both /me/permissions and debug_token scopes fails closed',
      expectedCode: 'missing_required_scope',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') {
          return jsonResponse({ data: { is_valid: true, type: 'SYSTEM_USER', expires_at: 0 } });
        }
        return jsonResponse({ error: { code: 100 } }, 400);
      },
    },
    {
      label: '/me/permissions failed and debug_token reported empty scopes',
      expectedCode: 'missing_required_scope',
      handler: async (url) => {
        const u = new URL(String(url));
        if (u.pathname === '/v27.0/oauth/access_token') return jsonResponse({ access_token: 'EAAG_tok_fail_123456' });
        if (u.pathname === '/v27.0/debug_token') {
          return jsonResponse({ data: { is_valid: true, type: 'SYSTEM_USER', expires_at: 0, scopes: [] } });
        }
        return jsonResponse({ error: { code: 100 } }, 400);
      },
    },
  ];

  for (const fc of failCases) {
    await assert.rejects(
      () =>
        exchangeMetaUnifiedAuthCode(
          {
            code: 'AQB_fail_case',
            redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
            appId: '123456789012345',
            appSecret: 'meta_secret_1',
            apiVersion: 'v27.0',
          },
          fc.handler
        ),
      (err: unknown) => err instanceof InstagramOAuthError && err.code === fc.expectedCode,
      `Expected ${fc.expectedCode} for case: ${fc.label}`
    );
  }

  // Expiring user token response with /me/permissions failure falls back to /debug_token scopes
  const userResult = await exchangeMetaUnifiedAuthCode(
    {
      code: 'AQB_user_code',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
      appId: '123456789012345',
      appSecret: 'meta_secret_1',
      apiVersion: 'v27.0',
    },
    async (url) => {
      const u = new URL(String(url));
      if (u.pathname === '/v27.0/oauth/access_token') {
        return jsonResponse({
          access_token: 'EAAG_expiring_user_token_1234567890',
          token_type: 'bearer',
          expires_in: 5184000,
        });
      }
      if (u.pathname === '/v27.0/debug_token') {
        return jsonResponse({
          data: {
            is_valid: true,
            type: 'USER',
            expires_at: Math.floor(Date.now() / 1000) + 5184000,
            scopes: ['instagram_basic'],
          },
        });
      }
      if (u.pathname === '/v27.0/me/permissions') {
        return jsonResponse({ error: { message: 'Unavailable', code: 100 } }, 400);
      }
      throw new Error(`Unexpected URL: ${u.toString()}`);
    }
  );
  assert.strictEqual(userResult.tokenType, META_UNIFIED_USER_TOKEN_TYPE);
  assert.strictEqual(userResult.isSystemUserToken, false);
  assert.ok(userResult.expiresAt instanceof Date && userResult.expiresAt.getTime() > Date.now());
  assert.strictEqual(userResult.insightsPermissionGranted, false);
  assert.deepStrictEqual(userResult.grantedScopes, ['instagram_basic']);
  passed++;

  // 4. Missing instagram_basic rejected when permissions reported; AAD enforces isolation
  await assert.rejects(
    () =>
      exchangeMetaUnifiedAuthCode(
        {
          code: 'AQB_missing_basic',
          redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/instagram',
          appId: '123456789012345',
          appSecret: 'meta_secret_1',
          apiVersion: 'v27.0',
        },
        async (url) => {
          const u = new URL(String(url));
          if (u.pathname === '/v27.0/oauth/access_token') {
            return jsonResponse({ access_token: 'EAAG_short_tok_1111111111' });
          }
          if (u.pathname === '/v27.0/debug_token') {
            return jsonResponse({
              data: { is_valid: true, type: 'SYSTEM_USER', expires_at: 0, scopes: ['instagram_manage_insights'] },
            });
          }
          return jsonResponse({
            data: [{ permission: 'instagram_manage_insights', status: 'granted' }],
          });
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'missing_required_scope'
  );

  const encIg = encryptSecret('EAAG_secret_ig', instagramTokenAad('own_alice'));
  assert.strictEqual(decryptSecret(encIg, instagramTokenAad('own_alice')), 'EAAG_secret_ig');
  assert.throws(() => decryptSecret(encIg, instagramTokenAad('own_bob')));
  assert.throws(() => decryptSecret(encIg, 'own_alice:youtube'));
  passed++;

  // 5. getValidInstagramAccessToken rejects legacy ig_long_lived & unknown tokens, handles SUAT & expiring user tokens
  const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
  const makeTokenStore = (overrides: Partial<{
    tokenType: string | null;
    tokenExpiresAt: Date | null;
    lastRefreshedAt: Date | null;
    onExpire?: () => void;
  }>): InstagramTokenStore => ({
    async getOwnedAccountWithToken() {
      return {
        id: 'acct_ig_1',
        sessionOwnerId: 'own_ig',
        externalAccountId: '178414000012345',
        scopes: [...ALLOWED_READONLY_SCOPES.instagram],
        status: 'active',
        tokenType: overrides.tokenType === undefined ? META_UNIFIED_SUAT_TOKEN_TYPE : overrides.tokenType,
        tokenExpiresAt: overrides.tokenExpiresAt === undefined ? null : overrides.tokenExpiresAt,
        lastRefreshedAt: overrides.lastRefreshedAt === undefined ? new Date(nowMs - 2 * 86_400_000) : overrides.lastRefreshedAt,
        analyticsPermissionGranted: true,
        accessTokenEncrypted: encryptSecret('EAAG_stored_tok', instagramTokenAad('own_ig')),
      };
    },
    async markAccountExpiredAndClearToken() {
      overrides.onExpire?.();
    },
  });

  // Legacy 'suat' token collision must be rejected with reauth_required
  await assert.rejects(
    () =>
      getValidInstagramAccessToken(
        { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
        {
          store: makeTokenStore({ tokenType: 'suat', tokenExpiresAt: null }),
          nowFn: () => nowMs,
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'reauth_required'
  );

  // Legacy ig_long_lived token from graph.instagram.com must be rejected with reauth_required
  await assert.rejects(
    () =>
      getValidInstagramAccessToken(
        { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
        {
          store: makeTokenStore({
            tokenType: 'ig_long_lived',
            tokenExpiresAt: new Date(nowMs + 30 * 86_400_000),
          }),
          nowFn: () => nowMs,
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'reauth_required'
  );

  // Legacy Bearer / unknown tokenType must be rejected with reauth_required
  for (const legacyType of ['Bearer', 'legacy_bearer', null]) {
    await assert.rejects(
      () =>
        getValidInstagramAccessToken(
          { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
          {
            store: makeTokenStore({ tokenType: legacyType }),
            nowFn: () => nowMs,
          }
        ),
      (err: unknown) => err instanceof InstagramOAuthError && err.code === 'reauth_required'
    );
  }

  // meta_unified_user missing expiry must fail closed with reauth_required
  await assert.rejects(
    () =>
      getValidInstagramAccessToken(
        { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
        {
          store: makeTokenStore({ tokenType: META_UNIFIED_USER_TOKEN_TYPE, tokenExpiresAt: null }),
          nowFn: () => nowMs,
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'reauth_required'
  );

  // Non-expiring meta_unified_suat returned directly with null expiry
  const validSuat = await getValidInstagramAccessToken(
    { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
    {
      store: makeTokenStore({ tokenType: META_UNIFIED_SUAT_TOKEN_TYPE, tokenExpiresAt: null }),
      nowFn: () => nowMs,
    }
  );
  assert.strictEqual(validSuat.accessToken, 'EAAG_stored_tok');
  assert.strictEqual(validSuat.tokenType, META_UNIFIED_SUAT_TOKEN_TYPE);
  assert.strictEqual(validSuat.tokenExpiresAt, null);

  // Expiring meta_unified_suat MUST preserve its known expiry when valid
  const futureSuatExpiry = new Date(nowMs + 10 * 86_400_000);
  const validExpiringSuat = await getValidInstagramAccessToken(
    { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
    {
      store: makeTokenStore({ tokenType: META_UNIFIED_SUAT_TOKEN_TYPE, tokenExpiresAt: futureSuatExpiry }),
      nowFn: () => nowMs,
    }
  );
  assert.strictEqual(validExpiringSuat.tokenExpiresAt?.getTime(), futureSuatExpiry.getTime());

  // Expired meta_unified_suat MUST be rejected and cleared
  let expiredSuatMarked = false;
  await assert.rejects(
    () =>
      getValidInstagramAccessToken(
        { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
        {
          store: makeTokenStore({
            tokenType: META_UNIFIED_SUAT_TOKEN_TYPE,
            tokenExpiresAt: new Date(nowMs - 5_000),
            onExpire: () => {
              expiredSuatMarked = true;
            },
          }),
          nowFn: () => nowMs,
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'token_revoked'
  );
  assert.strictEqual(expiredSuatMarked, true);

  // Expired meta_unified_user token marks account expired and throws token_revoked
  let expiredMarked = false;
  await assert.rejects(
    () =>
      getValidInstagramAccessToken(
        { accountId: 'acct_ig_1', sessionOwnerId: 'own_ig' },
        {
          store: makeTokenStore({
            tokenType: META_UNIFIED_USER_TOKEN_TYPE,
            tokenExpiresAt: new Date(nowMs - 5_000),
            onExpire: () => {
              expiredMarked = true;
            },
          }),
          nowFn: () => nowMs,
        }
      ),
    (err: unknown) => err instanceof InstagramOAuthError && err.code === 'token_revoked'
  );
  assert.strictEqual(expiredMarked, true);

  // OAuth status record evaluation helper rejects legacy & expired records accurately
  assert.deepStrictEqual(
    evaluateInstagramConnectionRecord({ status: 'active', tokenType: META_UNIFIED_SUAT_TOKEN_TYPE, tokenExpiresAt: null }, nowMs),
    { valid: true, reason: 'ok' }
  );
  assert.deepStrictEqual(
    evaluateInstagramConnectionRecord({ status: 'active', tokenType: META_UNIFIED_SUAT_TOKEN_TYPE, tokenExpiresAt: new Date(nowMs + 86_400_000) }, nowMs),
    { valid: true, reason: 'ok' }
  );
  assert.deepStrictEqual(
    evaluateInstagramConnectionRecord({ status: 'active', tokenType: META_UNIFIED_SUAT_TOKEN_TYPE, tokenExpiresAt: new Date(nowMs - 1_000) }, nowMs),
    { valid: false, reason: 'token_expired' }
  );
  for (const legacy of ['suat', 'ig_long_lived', 'Bearer', null]) {
    assert.deepStrictEqual(
      evaluateInstagramConnectionRecord({ status: 'active', tokenType: legacy, tokenExpiresAt: null }, nowMs),
      { valid: false, reason: 'reauth_required' }
    );
  }
  assert.deepStrictEqual(
    evaluateInstagramConnectionRecord({ status: 'active', tokenType: META_UNIFIED_USER_TOKEN_TYPE, tokenExpiresAt: null }, nowMs),
    { valid: false, reason: 'reauth_required' }
  );
  assert.deepStrictEqual(
    evaluateInstagramConnectionRecord({ status: 'revoked', tokenType: META_UNIFIED_SUAT_TOKEN_TYPE, tokenExpiresAt: null }, nowMs),
    { valid: false, reason: 'inactive' }
  );
  passed++;

  // 6. revokeInstagramPermissions honestly reports unsupported remote revoke
  const revokeResult = await revokeInstagramPermissions();
  assert.deepStrictEqual(revokeResult, { supported: false, revoked: false });
  passed++;

  // 7. /me/assigned_instagram_accounts discovery (NO /me/accounts), empty handling, insights & media
  assert.strictEqual(getInstagramGraphBase('v27.0'), `${INSTAGRAM_GRAPH_HOST}/v27.0`);
  const assignedList = await fetchAssignedInstagramAccounts('EAAG_tok', async (url) => {
    const u = String(url);
    assert.ok(u.startsWith(`${META_GRAPH_HOST}/v27.0/me/assigned_instagram_accounts`));
    assert.ok(!u.includes('/me/accounts'));
    return jsonResponse({
      data: [
        {
          id: '178414000012345',
          username: 'creator_handle',
          name: 'Creator Handle',
          profile_picture_url: 'http://insecure.example.com/pic.jpg',
          followers_count: 15200,
          follows_count: 340,
          media_count: 88,
        },
        {
          id: '178414000054321',
          username: 'biz_handle',
          profile_picture_url: 'https://scontent.cdninstagram.com/biz.jpg',
          followers_count: 8400,
        },
      ],
    });
  }, 'v27.0');
  assert.strictEqual(assignedList.length, 2);
  assert.strictEqual(assignedList[0].accountType, 'professional');
  assert.strictEqual(assignedList[0].profilePictureUrl, null, 'Non-HTTPS profile picture must be rejected');
  assert.strictEqual(assignedList[1].profilePictureUrl, 'https://scontent.cdninstagram.com/biz.jpg');

  const connected = await fetchConnectedInstagramAccount('EAAG_tok', async () =>
    jsonResponse({
      data: [
        {
          id: '178414000012345',
          username: 'first_handle',
          followers_count: 1000,
        },
        {
          id: '178414000054321',
          username: 'biz_handle',
          followers_count: 8400,
        },
      ],
    }),
    'v27.0',
    '178414000054321'
  );
  assert.strictEqual(connected.igUserId, '178414000054321');
  assert.strictEqual(connected.username, 'biz_handle');
  assert.strictEqual(connected.accountType, 'professional');

  // Must fail closed instead of falling back to accounts[0] when preferredIgUserId is absent
  await assert.rejects(
    () =>
      fetchConnectedInstagramAccount(
        'EAAG_tok',
        async () =>
          jsonResponse({
            data: [
              { id: '178414000012345', username: 'first_handle' },
              { id: '178414000054321', username: 'biz_handle' },
            ],
          }),
        'v27.0',
        '178414000099999'
      ),
    (err: unknown) => err instanceof InstagramApiError && err.code === 'account_not_found'
  );

  await assert.rejects(
    () => fetchConnectedInstagramAccount('EAAG_tok', async () => jsonResponse({ data: [] }), 'v27.0'),
    (err: unknown) => err instanceof InstagramApiError && err.code === 'account_not_found'
  );

  assert.throws(
    () => validateInstagramDateRange('2026-01-01', '2026-02-05'),
    (err: unknown) => err instanceof InstagramApiError && err.code === 'invalid_date_range'
  );

  const daily = await fetchInstagramDailyInsights(
    'EAAG_tok',
    '178414000012345',
    { startDate: '2026-03-01', endDate: '2026-03-05' },
    async (url) => {
      const parsed = new URL(String(url));
      const m = parsed.searchParams.get('metric') || '';
      const mt = parsed.searchParams.get('metric_type') || '';
      if (m === 'reach' && mt === 'time_series') {
        return jsonResponse({
          data: [
            {
              name: 'reach',
              values: [
                { value: 840, end_time: '2026-03-03T08:00:00+0000' },
                { value: 520, end_time: '2026-03-01T08:00:00+0000' },
              ],
            },
          ],
        });
      }
      if (m === 'views' && mt === 'total_value') {
        return jsonResponse({
          data: [{ name: 'views', total_value: { value: 4200 } }],
        });
      }
      if (m === 'profile_views' && mt === 'total_value') {
        return jsonResponse({ error: { message: 'Requires 100+ followers', code: 100 } }, 400);
      }
      return jsonResponse({ data: [] });
    },
    'v27.0'
  );
  assert.strictEqual(daily.requestedDays, 5);
  assert.strictEqual(daily.returnedDays, 2);
  assert.deepStrictEqual(
    daily.rows.map((r) => r.date),
    ['2026-03-01', '2026-03-03']
  );
  assert.strictEqual(daily.rows[0].reach, 520);
  assert.strictEqual(daily.rows[0].profileViews, null, 'Unavailable metric must remain null');
  assert.strictEqual(daily.summaryTotals.views, 4200);
  assert.strictEqual(daily.summaryTotals.profileViews, null, 'Failed metric must remain null without wiping others');

  const media = await fetchInstagramMediaWithInsights(
    'EAAG_tok',
    '178414000012345',
    5,
    async (url) => {
      if (String(url).includes('/media?')) {
        return jsonResponse({
          data: [
            {
              id: '179000111222',
              caption: 'Demo Reel',
              media_type: 'VIDEO',
              media_product_type: 'REELS',
              permalink: 'https://www.instagram.com/reel/abc/',
              timestamp: '2026-03-01T12:00:00+0000',
              like_count: 120,
              comments_count: 14,
            },
          ],
        });
      }
      return jsonResponse({ error: { code: 10 } }, 403);
    },
    'v27.0'
  );
  assert.strictEqual(media.items.length, 1);
  assert.strictEqual(media.items[0].mediaProductType, 'REELS');
  assert.strictEqual(media.items[0].likeCount, 120);
  assert.strictEqual(media.items[0].insights.reach, null);
  assert.strictEqual(media.items[0].insights.views, null);
  assert.strictEqual(media.items[0].insights.totalInteractions, null);
  passed++;

  // 8. Callback HTML, Mongoose sanitizeFilter=true regression, and logger redaction of Meta/IG tokens
  const igHtml = renderOAuthCallbackHtml({
    success: true,
    platform: 'instagram',
    nonce: 'nonce_ig',
  });
  assert.ok(igHtml.includes('Instagram Professional account connected'));
  assert.strictEqual(igHtml.includes('YouTube channel connected'), false);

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

  const origError = console.error;
  let captured = '';
  console.error = (...args: unknown[]) => {
    captured += args.map(String).join(' ');
  };
  try {
    logSecurityEvent('error', 'instagram_api_error', {
      detail:
        'leak IGAA_abc123.def456 IGQV_xyz789 EAAG_legacy999 EAAB_userTok123 EAAE_pageTok456 EAAC_altTok789 EAAD_suatTok000 EAAI_graphTok111',
      accessToken: 'SHOULD_BE_KEY_REDACTED_999',
      authHeader: 'Bearer custom_opaque_bearer_token_123',
    });
  } finally {
    console.error = origError;
  }
  for (const leaked of [
    'IGAA_abc123',
    'IGQV_xyz789',
    'EAAG_legacy999',
    'EAAB_userTok123',
    'EAAE_pageTok456',
    'EAAC_altTok789',
    'EAAD_suatTok000',
    'EAAI_graphTok111',
    'SHOULD_BE_KEY_REDACTED_999',
    'custom_opaque_bearer_token_123',
  ]) {
    assert.strictEqual(captured.includes(leaked), false, `Logger failed to redact: ${leaked}`);
  }
  passed++;

  // 9. Config diagnostics audits exact 15 env vars (META_* + INSTAGRAM_API_VERSION) without leaking secrets/URIs/hostnames
  const fakeEnv = makeFakeEnv();
  const audit = buildEnvVarAudit(fakeEnv);
  const expectedVars = [
    'YOUTUBE_CLIENT_ID',
    'YOUTUBE_CLIENT_SECRET',
    'META_APP_ID',
    'META_APP_SECRET',
    'META_LOGIN_CONFIG_ID',
    'META_REDIRECT_URI',
    'INSTAGRAM_API_VERSION',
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
        lastSyncedAt: new Date('2026-04-01T10:00:00Z'),
      },
    ],
  });
  const serialized = JSON.stringify(diag);
  for (const secret of [
    fakeEnv.mongodbUri,
    fakeEnv.redisUrl,
    'RedisTopSecretPass999',
    'redis-cloud-secret.internal',
    fakeEnv.tokenEncryptionKeysRaw,
    fakeEnv.signingSecretKey,
    fakeEnv.youtubeClientId,
    fakeEnv.youtubeClientSecret,
    'GOCSPX-',
    'creatorpulse-nywf.onrender.com',
  ]) {
    assert.strictEqual(serialized.includes(secret), false, `Diagnostics leaked substring: ${secret}`);
  }
  assert.strictEqual(diag.youtube.overallStatus, 'connected');
  assert.strictEqual(diag.instagram.overallStatus, 'missing');
  assert.strictEqual(diag.infrastructure.overallStatus, 'connected');
  passed++;

  // 10. validateProductionEnv flags invalid META_LOGIN_CONFIG_ID & INSTAGRAM_API_VERSION without leaking values
  const badVerCheck = validateProductionEnv(makeFakeEnv({ instagramApiVersion: 'v1.bad' }));
  assert.ok(badVerCheck.errors.some((e) => e.includes('INSTAGRAM_API_VERSION')));

  const badConfigIdCheck = validateProductionEnv(
    makeFakeEnv({ metaLoginConfigId: 'bad-config-id' })
  );
  assert.ok(badConfigIdCheck.errors.some((e) => e.includes('META_LOGIN_CONFIG_ID')));

  const invalidIgDiag = buildConfigDiagnostics({
    env: makeFakeEnv({
      metaAppId: '987654321098765',
      metaAppSecret: 'MetaSuperSecret999',
      metaLoginConfigId: '123456789012345',
      instagramApiVersion: 'invalid_ver',
    }),
    mongoStatus: 'disconnected',
    redisStatus: 'connecting',
    connectedAccounts: [],
  });
  const verEntry = invalidIgDiag.envVariables.find((v) => v.name === 'INSTAGRAM_API_VERSION')!;
  assert.strictEqual(verEntry.status, 'invalid');
  assert.strictEqual(JSON.stringify(invalidIgDiag).includes('MetaSuperSecret999'), false);
  assert.strictEqual(JSON.stringify(invalidIgDiag).includes('987654321098765'), false);
  assert.strictEqual(JSON.stringify(invalidIgDiag).includes('123456789012345'), false);
  passed++;

  console.log(`PASS | INTEGRATIONS_CONFIG_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | INTEGRATIONS_CONFIG_UNIT_SUITE', err);
  process.exit(1);
});
