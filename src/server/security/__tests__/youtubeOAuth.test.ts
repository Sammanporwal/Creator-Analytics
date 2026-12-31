import assert from 'assert';
import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  decryptSecret,
  encryptSecret,
  sha256Hex,
} from '../crypto.js';
import { sanitizeLogMeta } from '../logger.js';
import {
  ALLOWED_READONLY_SCOPES,
  formatOAuthNonceCookieHeader,
  generatePkcePair,
  renderOAuthCallbackHtml,
} from '../oauth.js';
import {
  YOUTUBE_REPORTING_TIMEZONE,
  YouTubeApiError,
  buildUtcDateRange,
  fetchAuthenticatedYouTubeChannel,
  fetchYouTubeChannelAnalytics,
  validateAnalyticsDateRange,
} from '../../services/youtubeAnalyticsService.js';
import {
  GOOGLE_REVOKE_ENDPOINT,
  type OAuthStateStore,
  type TokenRefreshStore,
  YouTubeOAuthError,
  accountTokenAad,
  buildGoogleYouTubeAuthUrl,
  consumeYouTubeOAuthState,
  createYouTubeAuthorizationRequest,
  exchangeGoogleAuthCode,
  getValidYouTubeAccessToken,
  revokeGoogleToken,
} from '../../services/youtubeOAuthService.js';
import {
  ConnectedAccountModel,
  OAuthStateModel,
  type IEncryptedToken,
} from '../../models/index.js';
import { mapOAuthErrorCodeToMessage } from '../../../hooks/useYouTubeOAuth.js';

function ensureTestEncryptionKeys() {
  if (!process.env.TOKEN_ENCRYPTION_KEY) {
    process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  }
  if (!process.env.SIGNING_SECRET_KEY) {
    process.env.SIGNING_SECRET_KEY = crypto.randomBytes(32).toString('base64');
  }
}

interface StoredStateRow {
  stateHash: string;
  platform: 'youtube';
  sessionOwnerId: string;
  existingSessionTokenHash?: string;
  browserNonceHash: string;
  codeVerifierEncrypted: IEncryptedToken;
  redirectUri: string;
  usedAt: Date | null;
  expiresAt: Date;
}

function createInMemoryOAuthStateStore(): {
  store: OAuthStateStore;
  rows: Map<string, StoredStateRow>;
} {
  const rows = new Map<string, StoredStateRow>();
  const store: OAuthStateStore = {
    async create(doc) {
      rows.set(doc.stateHash, { ...doc, usedAt: null });
    },
    async consumeAtomically(stateHash, now) {
      const existing = rows.get(stateHash);
      if (!existing || existing.usedAt !== null || existing.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      existing.usedAt = now;
      return {
        stateHash: existing.stateHash,
        sessionOwnerId: existing.sessionOwnerId,
        existingSessionTokenHash: existing.existingSessionTokenHash || null,
        browserNonceHash: existing.browserNonceHash,
        codeVerifierEncrypted: existing.codeVerifierEncrypted,
        redirectUri: existing.redirectUri,
      };
    },
  };
  return { store, rows };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function runTests() {
  ensureTestEncryptionKeys();
  let passed = 0;

  // 1. PKCE S256 generation & official Google OAuth authorization URL flags
  const pkce = generatePkcePair();
  const expectedChallenge = crypto
    .createHash('sha256')
    .update(pkce.codeVerifier, 'ascii')
    .digest('base64url');
  assert.strictEqual(pkce.codeChallengeMethod, 'S256');
  assert.strictEqual(pkce.codeChallenge, expectedChallenge);

  const authUrlStr = buildGoogleYouTubeAuthUrl({
    clientId: 'test-client-id.apps.googleusercontent.com',
    redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
    state: 'S'.repeat(43),
    codeChallenge: pkce.codeChallenge,
  });
  const authUrl = new URL(authUrlStr);
  assert.strictEqual(authUrl.origin, 'https://accounts.google.com');
  assert.strictEqual(authUrl.pathname, '/o/oauth2/v2/auth');
  assert.strictEqual(authUrl.searchParams.get('response_type'), 'code');
  assert.strictEqual(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.strictEqual(authUrl.searchParams.get('access_type'), 'offline');
  assert.strictEqual(authUrl.searchParams.get('prompt'), 'consent');
  assert.strictEqual(authUrl.searchParams.get('include_granted_scopes'), 'false');
  assert.strictEqual(
    authUrl.searchParams.get('scope'),
    ALLOWED_READONLY_SCOPES.youtube.join(' ')
  );
  passed++;

  // 2. OAuth state creation stores ONLY hashes + encrypted codeVerifier; atomic single-use + replay blocked
  const { store: stateStore, rows: stateRows } = createInMemoryOAuthStateStore();
  const created = await createYouTubeAuthorizationRequest(
    {
      clientId: 'test-client-id.apps.googleusercontent.com',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
      sessionOwnerId: 'own_creator_1',
      existingSessionTokenHash: sha256Hex('cps_' + 'A'.repeat(43)),
    },
    stateStore
  );
  const rawState = new URL(created.authorizationUrl).searchParams.get('state')!;
  assert.strictEqual(stateRows.has(rawState), false, 'Raw state must never be stored');
  assert.strictEqual(stateRows.has(sha256Hex(rawState)), true, 'State hash must be stored');
  const storedRow = stateRows.get(sha256Hex(rawState))!;
  assert.notStrictEqual(storedRow.browserNonceHash, created.browserNonce);
  assert.strictEqual(storedRow.browserNonceHash, sha256Hex(created.browserNonce));
  assert.ok(storedRow.codeVerifierEncrypted.ciphertext.length > 0);
  assert.ok(storedRow.codeVerifierEncrypted.authTag.length > 0);

  // Wrong browser nonce fails
  await assert.rejects(
    () =>
      consumeYouTubeOAuthState(
        {
          receivedState: rawState,
          cookieNonce: 'N'.repeat(43),
          currentSessionTokenHash: sha256Hex('cps_' + 'A'.repeat(43)),
        },
        stateStore
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'nonce_mismatch'
  );

  // Replay of already-consumed state fails
  await assert.rejects(
    () =>
      consumeYouTubeOAuthState(
        {
          receivedState: rawState,
          cookieNonce: created.browserNonce,
          currentSessionTokenHash: sha256Hex('cps_' + 'A'.repeat(43)),
        },
        stateStore
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'state_replayed_or_expired'
  );

  // Session binding mismatch fails
  const createdSessionBound = await createYouTubeAuthorizationRequest(
    {
      clientId: 'test-client-id.apps.googleusercontent.com',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
      sessionOwnerId: 'own_creator_2',
      existingSessionTokenHash: sha256Hex('cps_' + 'X'.repeat(43)),
    },
    stateStore
  );
  const state2 = new URL(createdSessionBound.authorizationUrl).searchParams.get('state')!;
  await assert.rejects(
    () =>
      consumeYouTubeOAuthState(
        {
          receivedState: state2,
          cookieNonce: createdSessionBound.browserNonce,
          currentSessionTokenHash: sha256Hex('cps_' + 'Y'.repeat(43)),
        },
        stateStore
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'session_mismatch'
  );

  // Valid first-time visitor flow (no existing session binding)
  const createdGuestFlow = await createYouTubeAuthorizationRequest(
    {
      clientId: 'test-client-id.apps.googleusercontent.com',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
      sessionOwnerId: 'own_first_time',
    },
    stateStore
  );
  const state3 = new URL(createdGuestFlow.authorizationUrl).searchParams.get('state')!;
  const consumedOk = await consumeYouTubeOAuthState(
    {
      receivedState: state3,
      cookieNonce: createdGuestFlow.browserNonce,
      currentSessionTokenHash: null,
    },
    stateStore
  );
  assert.strictEqual(consumedOk.sessionOwnerId, 'own_first_time');
  assert.ok(consumedOk.codeVerifier.length >= 43);

  // Expired state fails
  const createdExpired = await createYouTubeAuthorizationRequest(
    {
      clientId: 'test-client-id.apps.googleusercontent.com',
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
      sessionOwnerId: 'own_expired',
    },
    stateStore
  );
  const state4 = new URL(createdExpired.authorizationUrl).searchParams.get('state')!;
  stateRows.get(sha256Hex(state4))!.expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(
    () =>
      consumeYouTubeOAuthState(
        {
          receivedState: state4,
          cookieNonce: createdExpired.browserNonce,
          currentSessionTokenHash: null,
        },
        stateStore
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'state_replayed_or_expired'
  );
  passed++;

  // 3. Token exchange filters write scopes, detects missing required scope, & AAD prevents cross-owner decrypt
  const exchangeTokens = await exchangeGoogleAuthCode(
    {
      code: '4/test-auth-code',
      codeVerifier: 'v'.repeat(43),
      redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
      clientId: 'cid',
      clientSecret: 'csecret',
    },
    async (_url, init) => {
      assert.strictEqual(init?.method, 'POST');
      return jsonResponse({
        access_token: 'ya29.test_access_token_value_123456',
        refresh_token: '1//0g_test_refresh_token_value_123456',
        expires_in: 3600,
        token_type: 'Bearer',
        scope:
          'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload',
      });
    }
  );
  assert.deepStrictEqual(exchangeTokens.grantedScopes, [ALLOWED_READONLY_SCOPES.youtube[0]]);
  assert.strictEqual(exchangeTokens.analyticsPermissionGranted, false);

  await assert.rejects(
    () =>
      exchangeGoogleAuthCode(
        {
          code: '4/test-auth-code',
          codeVerifier: 'v'.repeat(43),
          redirectUri: 'https://creatorpulse-nywf.onrender.com/auth/callback/youtube',
          clientId: 'cid',
          clientSecret: 'csecret',
        },
        async () =>
          jsonResponse({
            access_token: 'ya29.test_access_token_value_999999',
            scope: 'https://www.googleapis.com/auth/userinfo.email',
          })
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'missing_required_scope'
  );

  const encToken = encryptSecret('ya29.secret_value_abc', accountTokenAad('own_alice'));
  assert.strictEqual(decryptSecret(encToken, accountTokenAad('own_alice')), 'ya29.secret_value_abc');
  assert.throws(() => decryptSecret(encToken, accountTokenAad('own_bob')));
  passed++;

  // 4. Structured logger redacts Google tokens, client secrets, codes, and PKCE/nonce keys
  const sanitized = sanitizeLogMeta({
    code_verifier: 'super_secret_verifier',
    access_token: 'ya29.a0AfH6SM_secret',
    refresh_token: '1//0gSECRETREFRESHTOKEN123456',
    client_secret: 'GOCSPX-secretValueHere',
    cp_oauth_nonce: 'nonce_secret_value',
    urlNote: 'callback https://example.com/auth/callback/youtube?code=4/SECRET&state=abc',
    tokenNote: 'saw ya29.a0ABC_DEF and 1//0gABCDEF1234567890 and GOCSPX-mySecret123',
    safeField: 'youtube',
  });
  assert.strictEqual(sanitized?.code_verifier, '[REDACTED]');
  assert.strictEqual(sanitized?.access_token, '[REDACTED]');
  assert.strictEqual(sanitized?.refresh_token, '[REDACTED]');
  assert.strictEqual(sanitized?.client_secret, '[REDACTED]');
  assert.strictEqual(sanitized?.cp_oauth_nonce, '[REDACTED]');
  assert.strictEqual(String(sanitized?.urlNote).includes('4/SECRET'), false);
  assert.strictEqual(String(sanitized?.tokenNote).includes('ya29.'), false);
  assert.strictEqual(String(sanitized?.tokenNote).includes('1//0g'), false);
  assert.strictEqual(String(sanitized?.tokenNote).includes('GOCSPX-'), false);
  assert.strictEqual(sanitized?.safeField, 'youtube');
  passed++;

  // 5. getValidYouTubeAccessToken: valid token, auto-refresh, invalid_grant cleanup, cross-owner denial
  let savedRefreshed = false;
  let clearedExpired = false;
  const mockDbAccount = {
    id: '507f1f77bcf86cd799439011',
    sessionOwnerId: 'own_alice',
    scopes: [...ALLOWED_READONLY_SCOPES.youtube],
    status: 'active',
    tokenExpiresAt: new Date(Date.now() + 3600_000),
    analyticsPermissionGranted: true,
    accessTokenEncrypted: encryptSecret('ya29.valid_access_token_111', accountTokenAad('own_alice')),
    refreshTokenEncrypted: encryptSecret('1//0g_valid_refresh_token_111', accountTokenAad('own_alice')),
  };

  const refreshStore: TokenRefreshStore = {
    async getOwnedAccountWithTokens({ accountId, sessionOwnerId }) {
      if (accountId !== mockDbAccount.id || sessionOwnerId !== mockDbAccount.sessionOwnerId) {
        return null;
      }
      return { ...mockDbAccount };
    },
    async saveRefreshedTokens(p) {
      savedRefreshed = true;
      mockDbAccount.accessTokenEncrypted = p.accessTokenEncrypted;
      mockDbAccount.tokenExpiresAt = p.tokenExpiresAt;
    },
    async markAccountExpiredAndClearTokens() {
      clearedExpired = true;
      mockDbAccount.status = 'expired';
    },
  };

  // Valid token returned without refresh
  const validTok = await getValidYouTubeAccessToken(
    {
      accountId: mockDbAccount.id,
      sessionOwnerId: 'own_alice',
      clientId: 'cid',
      clientSecret: 'csecret',
    },
    {
      store: refreshStore,
      fetchFn: async () => {
        throw new Error('Should not refresh while valid');
      },
    }
  );
  assert.strictEqual(validTok.accessToken, 'ya29.valid_access_token_111');
  assert.strictEqual(savedRefreshed, false);

  // Cross-owner denied
  await assert.rejects(
    () =>
      getValidYouTubeAccessToken(
        {
          accountId: mockDbAccount.id,
          sessionOwnerId: 'own_mallory',
          clientId: 'cid',
          clientSecret: 'csecret',
        },
        { store: refreshStore }
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'account_not_found'
  );

  // Expired token triggers refresh and persists new encrypted token
  mockDbAccount.tokenExpiresAt = new Date(Date.now() - 10_000);
  const refreshedTok = await getValidYouTubeAccessToken(
    {
      accountId: mockDbAccount.id,
      sessionOwnerId: 'own_alice',
      clientId: 'cid',
      clientSecret: 'csecret',
    },
    {
      store: refreshStore,
      fetchFn: async () =>
        jsonResponse({
          access_token: 'ya29.refreshed_access_token_222',
          expires_in: 3600,
          scope: ALLOWED_READONLY_SCOPES.youtube.join(' '),
        }),
    }
  );
  assert.strictEqual(refreshedTok.accessToken, 'ya29.refreshed_access_token_222');
  assert.strictEqual(savedRefreshed, true);
  assert.strictEqual(
    decryptSecret(mockDbAccount.accessTokenEncrypted, accountTokenAad('own_alice')),
    'ya29.refreshed_access_token_222'
  );

  // invalid_grant marks account expired and clears tokens
  mockDbAccount.tokenExpiresAt = new Date(Date.now() - 10_000);
  await assert.rejects(
    () =>
      getValidYouTubeAccessToken(
        {
          accountId: mockDbAccount.id,
          sessionOwnerId: 'own_alice',
          clientId: 'cid',
          clientSecret: 'csecret',
        },
        {
          store: refreshStore,
          fetchFn: async () => jsonResponse({ error: 'invalid_grant' }, 400),
        }
      ),
    (err: unknown) => err instanceof YouTubeOAuthError && err.code === 'token_revoked'
  );
  assert.strictEqual(clearedExpired, true);
  passed++;

  // 6. Upstream revocation uses POST body (never query string)
  const revokeOk = await revokeGoogleToken('1//0g_revoke_me_123456', async (url, init) => {
    assert.strictEqual(String(url), GOOGLE_REVOKE_ENDPOINT);
    assert.strictEqual(String(url).includes('revoke_me'), false);
    assert.strictEqual(init?.method, 'POST');
    assert.ok(String(init?.body || '').includes('token=1%2F%2F0g_revoke_me_123456'));
    return new Response('', { status: 200 });
  });
  assert.strictEqual(revokeOk, true);

  const revokeFail = await revokeGoogleToken('1//0g_bad', async () => new Response('', { status: 400 }));
  assert.strictEqual(revokeFail, false);
  passed++;

  // 7. YouTube Data API v3 & Analytics API parsing, hidden subs, date validation, and error mapping
  const channel = await fetchAuthenticatedYouTubeChannel('ya29.tok', async (url) => {
    const u = new URL(String(url));
    assert.strictEqual(u.searchParams.get('mine'), 'true');
    return jsonResponse({
      items: [
        {
          id: 'UC1234567890',
          snippet: {
            title: 'Creator Studio',
            customUrl: '@creatorstudio',
            thumbnails: { medium: { url: 'http://insecure.example.com/a.jpg' } },
          },
          statistics: {
            viewCount: '12345',
            subscriberCount: '999',
            videoCount: '42',
            hiddenSubscriberCount: true,
          },
        },
      ],
    });
  });
  assert.strictEqual(channel.channelId, 'UC1234567890');
  assert.strictEqual(channel.thumbnailUrl, null, 'Non-HTTPS thumbnails must be rejected');
  assert.strictEqual(channel.statistics.subscriberCount, null, 'Hidden subscriber count must be null');
  assert.strictEqual(channel.statistics.viewCount, 12345);

  const report = await fetchYouTubeChannelAnalytics(
    'ya29.tok',
    { startDate: '2025-01-01', endDate: '2025-01-02' },
    async (url) => {
      const u = new URL(String(url));
      assert.strictEqual(u.searchParams.get('ids'), 'channel==MINE');
      return jsonResponse({
        columnHeaders: [
          { name: 'day' },
          { name: 'views' },
          { name: 'estimatedMinutesWatched' },
          { name: 'averageViewDuration' },
          { name: 'likes' },
          { name: 'comments' },
          { name: 'subscribersGained' },
          { name: 'subscribersLost' },
        ],
        rows: [['2025-01-01', 500, 1200, 144, 40, 5, 10, 2]],
      });
    }
  );
  assert.strictEqual(report.metricsAvailable, true);
  assert.strictEqual(report.rows.length, 1);
  assert.strictEqual(report.rows[0].views, 500);
  assert.strictEqual(report.rows[0].subscribersGained, 10);

  const emptyReport = await fetchYouTubeChannelAnalytics(
    'ya29.tok',
    { startDate: '2025-01-01', endDate: '2025-01-02' },
    async () => jsonResponse({ columnHeaders: [{ name: 'day' }], rows: [] })
  );
  assert.strictEqual(emptyReport.metricsAvailable, false);
  assert.strictEqual(emptyReport.rows.length, 0);

  assert.throws(
    () => validateAnalyticsDateRange('2025-01-10', '2025-01-01'),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'invalid_date_range'
  );
  assert.throws(
    () => validateAnalyticsDateRange('2020-01-01', '2022-01-01'),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'invalid_date_range'
  );
  assert.throws(
    () => validateAnalyticsDateRange('2025-01-01', '2099-01-01'),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'invalid_date_range'
  );

  await assert.rejects(
    () =>
      fetchYouTubeChannelAnalytics(
        'ya29.tok',
        { startDate: '2025-01-01', endDate: '2025-01-02' },
        async () => jsonResponse({ error: { errors: [{ reason: 'insufficientPermissions' }] } }, 403)
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'missing_permission'
  );
  await assert.rejects(
    () =>
      fetchYouTubeChannelAnalytics(
        'ya29.tok',
        { startDate: '2025-01-01', endDate: '2025-01-02' },
        async () => jsonResponse({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 429)
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'quota_exceeded'
  );
  await assert.rejects(
    () =>
      fetchYouTubeChannelAnalytics(
        'ya29.tok',
        { startDate: '2025-01-01', endDate: '2025-01-02' },
        async () => jsonResponse({}, 401)
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'token_expired'
  );
  await assert.rejects(
    () =>
      fetchYouTubeChannelAnalytics(
        'ya29.tok',
        { startDate: '2025-01-01', endDate: '2025-01-02' },
        async () => jsonResponse({}, 404)
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'report_unavailable'
  );
  passed++;

  // 8. OAuth callback HTML uses CSP nonce, exact origin postMessage (no wildcard), and escapes HTML
  const html = renderOAuthCallbackHtml({
    success: false,
    platform: 'youtube',
    nonce: 'nonce123',
    errorCode: 'access_denied',
    message: '<script>alert(1)</script>',
  });
  assert.ok(html.includes('nonce="nonce123"'));
  assert.ok(html.includes('window.location.origin'));
  assert.strictEqual(html.includes("postMessage(msg, '*')"), false);
  assert.strictEqual(html.includes('<script>alert(1)</script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  passed++;

  // 9. OAuth nonce cookie headers: unpartitioned SameSite=None; Secure in prod, SameSite=Lax locally
  const prodNonceCookie = formatOAuthNonceCookieHeader('nonce_val_123', {
    secure: true,
    maxAgeSeconds: 600,
  });
  assert.ok(prodNonceCookie.startsWith('__Host-cp_oauth_nonce='));
  assert.ok(prodNonceCookie.includes('HttpOnly'));
  assert.ok(prodNonceCookie.includes('Secure'));
  assert.ok(prodNonceCookie.includes('SameSite=None'));
  assert.strictEqual(prodNonceCookie.includes('Partitioned'), false);

  const localNonceCookie = formatOAuthNonceCookieHeader('nonce_val_123', {
    secure: false,
    maxAgeSeconds: 600,
  });
  assert.ok(localNonceCookie.startsWith('cp_oauth_nonce='));
  assert.ok(localNonceCookie.includes('HttpOnly'));
  assert.strictEqual(localNonceCookie.includes('SameSite=Lax'), true);
  assert.strictEqual(localNonceCookie.includes('Secure'), false);
  passed++;

  // 10. Regression: global Mongoose sanitizeFilter=true must not break server-side $gt / $in operators
  const prevSanitize = mongoose.get('sanitizeFilter');
  mongoose.set('sanitizeFilter', true);
  try {
    const now = new Date();
    const unsafeStateQuery = OAuthStateModel.findOneAndUpdate(
      {
        stateHash: 'a'.repeat(64),
        platform: 'youtube',
        usedAt: null,
        expiresAt: { $gt: now },
      },
      { $set: { usedAt: now } },
      { new: false }
    ) as unknown as { _castConditions(): void; error(): Error | null };
    unsafeStateQuery._castConditions();
    assert.strictEqual(
      unsafeStateQuery.error()?.name,
      'CastError',
      'Unwrapped $gt under sanitizeFilter=true should reproduce CastError'
    );

    const trustedStateQuery = OAuthStateModel.findOneAndUpdate(
      {
        stateHash: 'a'.repeat(64),
        platform: 'youtube',
        usedAt: null,
        expiresAt: mongoose.trusted({ $gt: now }),
      },
      { $set: { usedAt: now } },
      { new: false }
    ) as unknown as { _castConditions(): void; error(): Error | null };
    trustedStateQuery._castConditions();
    assert.strictEqual(
      trustedStateQuery.error(),
      undefined,
      'mongoose.trusted($gt) must pass Mongoose sanitizeFilter casting'
    );

    const trustedAccountQueries = [
      ConnectedAccountModel.find({
        _id: mongoose.trusted({ $in: ['507f1f77bcf86cd799439011'] }),
        sessionOwnerId: 'own_123',
        status: 'active',
      }),
      ConnectedAccountModel.updateMany(
        {
          _id: mongoose.trusted({ $in: ['507f1f77bcf86cd799439011'] }),
          sessionOwnerId: 'own_123',
          platform: 'youtube',
          status: 'active',
        },
        { $set: { status: 'revoked' } }
      ),
      ConnectedAccountModel.countDocuments({
        _id: mongoose.trusted({ $in: ['507f1f77bcf86cd799439011'] }),
        sessionOwnerId: 'own_123',
        status: 'active',
      }),
    ] as unknown as Array<{ _castConditions(): void; error(): Error | null }>;

    for (const q of trustedAccountQueries) {
      q._castConditions();
      assert.strictEqual(q.error(), undefined);
    }

    // Verify mongoOAuthStateStore.consumeAtomically itself uses trusted($gt) without CastError
    const origFindOneAndUpdate = OAuthStateModel.findOneAndUpdate;
    try {
      let capturedQuery: { _castConditions(): void; error(): Error | null } | null = null;
      (OAuthStateModel as unknown as Record<string, unknown>).findOneAndUpdate = (
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        opts: Record<string, unknown>
      ) => {
        const q = (
          origFindOneAndUpdate as unknown as (
            f: Record<string, unknown>,
            u: Record<string, unknown>,
            o: Record<string, unknown>
          ) => { _castConditions(): void; error(): Error | null; lean(): Promise<null> }
        ).call(OAuthStateModel, filter, update, opts);
        capturedQuery = q;
        return { lean: async () => null };
      };
      const { mongoOAuthStateStore } = await import('../../services/youtubeOAuthService.js');
      const consumed = await mongoOAuthStateStore.consumeAtomically('b'.repeat(64), now);
      assert.strictEqual(consumed, null);
      assert.ok(capturedQuery);
      (capturedQuery as { _castConditions(): void; error(): Error | null })._castConditions();
      assert.strictEqual(
        (capturedQuery as { _castConditions(): void; error(): Error | null }).error(),
        undefined
      );
    } finally {
      OAuthStateModel.findOneAndUpdate = origFindOneAndUpdate;
    }
  } finally {
    mongoose.set('sanitizeFilter', prevSanitize);
  }
  passed++;

  // 11. Safe diagnostic metadata keys stay readable while secrets remain redacted
  const diag = sanitizeLogMeta({
    platform: 'youtube',
    stage: 'state_validation',
    reason: 'nonce_mismatch',
    hasBrowserBinding: false,
    hasExistingSession: true,
    errorName: 'CastError',
    providerError: 'invalid_grant',
    httpStatus: 400,
    cookie: 'secret_cookie',
    nonce: 'secret_nonce',
  });
  assert.strictEqual(diag?.hasBrowserBinding, false);
  assert.strictEqual(diag?.hasExistingSession, true);
  assert.strictEqual(diag?.errorName, 'CastError');
  assert.strictEqual(diag?.providerError, 'invalid_grant');
  assert.strictEqual(diag?.httpStatus, 400);
  assert.strictEqual(diag?.cookie, '[REDACTED]');
  assert.strictEqual(diag?.nonce, '[REDACTED]');
  passed++;

  // 12. Allowlisted OAuth error message mapper handles known codes, unknown codes, and prototype keys
  assert.ok(mapOAuthErrorCodeToMessage('access_denied').includes('cancelled'));
  assert.ok(mapOAuthErrorCodeToMessage('nonce_mismatch').includes('binding cookie'));
  assert.ok(mapOAuthErrorCodeToMessage('token_exchange_failed').includes('redirect URI'));
  assert.strictEqual(
    mapOAuthErrorCodeToMessage('untrusted_raw_error<script>'),
    'Authorization could not be completed safely. Please try again.'
  );
  assert.strictEqual(
    mapOAuthErrorCodeToMessage('toString'),
    'Authorization could not be completed safely. Please try again.'
  );
  assert.strictEqual(
    mapOAuthErrorCodeToMessage('constructor'),
    'Authorization could not be completed safely. Please try again.'
  );
  assert.ok(mapOAuthErrorCodeToMessage('instagram_account_not_found').includes('Business Portfolio'));
  assert.ok(mapOAuthErrorCodeToMessage('unsupported_account_type').includes('Creator and Business'));
  assert.ok(mapOAuthErrorCodeToMessage('reauth_required').includes('Meta Unified Login'));
  passed++;

  // 13. Daily YouTube analytics metadata, 7/28/90-day windows, sorting, and no fabricated missing days
  const refDate = new Date('2025-04-10T12:00:00Z');
  const r7 = buildUtcDateRange(7, refDate);
  const r28 = buildUtcDateRange(28, refDate);
  const r90 = buildUtcDateRange(90, refDate);
  assert.deepStrictEqual(r7, { startDate: '2025-04-03', endDate: '2025-04-09' });
  assert.deepStrictEqual(r28, { startDate: '2025-03-13', endDate: '2025-04-09' });
  assert.deepStrictEqual(r90, { startDate: '2025-01-10', endDate: '2025-04-09' });

  const unsortedReport = await fetchYouTubeChannelAnalytics(
    'ya29.tok',
    { startDate: '2025-01-01', endDate: '2025-01-05' },
    async (url) => {
      const u = new URL(String(url));
      assert.strictEqual(u.searchParams.get('dimensions'), 'day');
      return jsonResponse({
        columnHeaders: [
          { name: 'views' },
          { name: 'day' },
          { name: 'estimatedMinutesWatched' },
          { name: 'averageViewDuration' },
          { name: 'likes' },
          { name: 'comments' },
          { name: 'subscribersGained' },
          { name: 'subscribersLost' },
        ],
        // Out of order with 3 days omitted by Google
        rows: [
          [200, '2025-01-04', 600, 180, 12, 3, 4, 1],
          [100, '2025-01-01', 300, 150, 8, 1, 2, 0],
        ],
      });
    }
  );
  assert.strictEqual(unsortedReport.requestedDays, 5);
  assert.strictEqual(unsortedReport.returnedDays, 2);
  assert.strictEqual(unsortedReport.missingDays, 3);
  assert.strictEqual(unsortedReport.reportingTimezone, YOUTUBE_REPORTING_TIMEZONE);
  assert.ok(typeof unsortedReport.fetchedAt === 'string' && unsortedReport.fetchedAt.length > 0);
  assert.ok(unsortedReport.reportingDelayNote.includes('24–72 hours'));
  assert.deepStrictEqual(
    unsortedReport.rows.map((r) => r.date),
    ['2025-01-01', '2025-01-04'],
    'Missing dates must never be fabricated and rows must sort ascending'
  );
  assert.strictEqual(unsortedReport.rows[0].views, 100);
  assert.strictEqual(unsortedReport.rows[1].views, 200);

  // Missing `day` column header returns empty rows honestly instead of corrupting dates
  const noDayHeaderReport = await fetchYouTubeChannelAnalytics(
    'ya29.tok',
    { startDate: '2025-01-01', endDate: '2025-01-03' },
    async () =>
      jsonResponse({
        columnHeaders: [{ name: 'views' }],
        rows: [[999]],
      })
  );
  assert.strictEqual(noDayHeaderReport.metricsAvailable, false);
  assert.strictEqual(noDayHeaderReport.returnedDays, 0);
  assert.strictEqual(noDayHeaderReport.missingDays, 3);
  passed++;

  console.log(`PASS | YOUTUBE_OAUTH_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | YOUTUBE_OAUTH_UNIT_SUITE', err);
  process.exit(1);
});
