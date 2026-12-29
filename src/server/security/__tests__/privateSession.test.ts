import assert from 'assert';
import {
  generateOpaqueTrackingId,
  hashPrivateSessionToken,
  isValidPrivateSessionTokenFormat,
} from '../crypto.js';
import { sanitizeLogMeta } from '../logger.js';
import {
  type ConnectedAccountSummary,
  type PrivateSessionRecord,
  type PrivateSessionStore,
  authorizeAccountAccess,
  formatPrivateSessionCookieHeader,
  issuePrivateSession,
  parseCookieHeader,
  rotatePrivateSession,
  verifyPrivateSessionToken,
} from '../privateSession.js';

/**
 * Isolated in-memory store used strictly inside this test file (never wired into runtime routes).
 */
function createInMemoryTestStore(accounts: ConnectedAccountSummary[]): {
  store: PrivateSessionStore;
  sessions: Map<string, PrivateSessionRecord>;
} {
  const sessions = new Map<string, PrivateSessionRecord>();
  let nextId = 1;

  const store: PrivateSessionStore = {
    async findSessionByTokenHash(tokenHash) {
      return sessions.get(tokenHash) ?? null;
    },
    async createSession(record) {
      const saved: PrivateSessionRecord = { id: `sess_${nextId++}`, ...record };
      sessions.set(saved.tokenHash, saved);
      return saved;
    },
    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      const existing = sessions.get(tokenHash);
      if (!existing || existing.status !== 'active') return false;
      sessions.set(tokenHash, { ...existing, status: 'revoked', revokedAt });
      return true;
    },
    async findActiveAccountForOwner({ sessionOwnerId, platform, accountId }) {
      return (
        accounts.find(
          (a) =>
            a.sessionOwnerId === sessionOwnerId &&
            a.platform === platform &&
            a.status === 'active' &&
            (!accountId || a.id === accountId)
        ) ?? null
      );
    },
  };

  return { store, sessions };
}

async function runTests() {
  const accounts: ConnectedAccountSummary[] = [
    {
      id: '507f1f77bcf86cd799439011',
      sessionOwnerId: 'own_alice',
      platform: 'youtube',
      accountLabel: 'Alice Channel',
      scopes: ['https://www.googleapis.com/auth/youtube.readonly'],
      status: 'active',
      tokenExpiresAt: new Date(Date.now() + 3600_000),
    },
    {
      id: '507f1f77bcf86cd799439022',
      sessionOwnerId: 'own_bob',
      platform: 'youtube',
      accountLabel: 'Bob Channel',
      scopes: ['https://www.googleapis.com/auth/youtube.readonly'],
      status: 'active',
      tokenExpiresAt: new Date(Date.now() + 3600_000),
    },
  ];

  const { store, sessions } = createInMemoryTestStore(accounts);

  // 1. Missing private session -> 401
  const missingRes = await verifyPrivateSessionToken(null, store);
  assert.deepStrictEqual(missingRes, { ok: false, status: 401, reason: 'missing_session' });

  // 2. Guest cp_... tracking key stuffed as private session token -> 401
  const guestKey = generateOpaqueTrackingId();
  assert.strictEqual(isValidPrivateSessionTokenFormat(guestKey), false);
  const guestAsSession = await verifyPrivateSessionToken(guestKey, store);
  assert.deepStrictEqual(guestAsSession, { ok: false, status: 401, reason: 'invalid_format' });

  // 3. Invalid / unknown private session -> 401
  const unknownRes = await verifyPrivateSessionToken('cps_' + 'B'.repeat(43), store);
  assert.deepStrictEqual(unknownRes, { ok: false, status: 401, reason: 'session_not_found' });

  // 4. Issue valid session for Alice; verify ONLY hashed token is stored in DB
  const aliceIssued = await issuePrivateSession(
    {
      sessionOwnerId: 'own_alice',
      connectedAccountIds: ['507f1f77bcf86cd799439011'],
      platforms: ['youtube'],
    },
    store
  );
  assert.strictEqual(isValidPrivateSessionTokenFormat(aliceIssued.rawToken), true);
  assert.strictEqual(sessions.has(aliceIssued.rawToken), false, 'Raw token must NEVER be stored');
  assert.strictEqual(sessions.has(hashPrivateSessionToken(aliceIssued.rawToken)), true);

  // 5. Valid private session verifies successfully
  const validRes = await verifyPrivateSessionToken(aliceIssued.rawToken, store);
  assert.strictEqual(validRes.ok, true);
  if (!validRes.ok) throw new Error('Expected valid session');

  // 6. Valid private session can access its own authorized account
  const ownAccess = await authorizeAccountAccess(
    validRes.session,
    'youtube',
    '507f1f77bcf86cd799439011',
    store
  );
  assert.strictEqual(ownAccess.ok, true);
  if (ownAccess.ok) assert.strictEqual(ownAccess.account.accountLabel, 'Alice Channel');

  // 7. Cross-account access (Alice trying to access Bob's account) -> 403
  const crossAccount = await authorizeAccountAccess(
    validRes.session,
    'youtube',
    '507f1f77bcf86cd799439022',
    store
  );
  assert.deepStrictEqual(crossAccount, { ok: false, status: 403, reason: 'cross_account_denied' });

  // 8. Unauthorized platform (Alice only authorized YouTube, tries Instagram) -> 403
  const wrongPlatform = await authorizeAccountAccess(validRes.session, 'instagram', undefined, store);
  assert.deepStrictEqual(wrongPlatform, {
    ok: false,
    status: 403,
    reason: 'platform_not_authorized',
  });

  // 9. Session rotation revokes old token hash and issues new valid token (prevents session fixation)
  const rotated = await rotatePrivateSession(validRes.session, store);
  assert.notStrictEqual(rotated.rawToken, aliceIssued.rawToken);
  assert.strictEqual(rotated.session.rotationGeneration, 1);

  const oldAfterRotate = await verifyPrivateSessionToken(aliceIssued.rawToken, store);
  assert.deepStrictEqual(oldAfterRotate, { ok: false, status: 401, reason: 'session_revoked' });

  const newAfterRotate = await verifyPrivateSessionToken(rotated.rawToken, store);
  assert.strictEqual(newAfterRotate.ok, true);

  // 10. Expired private session -> 401
  const expiredIssued = await issuePrivateSession(
    {
      sessionOwnerId: 'own_alice',
      connectedAccountIds: ['507f1f77bcf86cd799439011'],
      platforms: ['youtube'],
      ttlMs: -1000,
    },
    store
  );
  const expiredRes = await verifyPrivateSessionToken(expiredIssued.rawToken, store);
  assert.deepStrictEqual(expiredRes, { ok: false, status: 401, reason: 'session_expired' });

  // 11. Revoked private session -> 401
  await store.revokeSessionByTokenHash(hashPrivateSessionToken(rotated.rawToken), new Date());
  const revokedRes = await verifyPrivateSessionToken(rotated.rawToken, store);
  assert.deepStrictEqual(revokedRes, { ok: false, status: 401, reason: 'session_revoked' });

  // 12. Cookie header attributes & parsing
  const prodCookie = formatPrivateSessionCookieHeader(aliceIssued.rawToken, {
    secure: true,
    maxAgeSeconds: 3600,
  });
  assert.ok(prodCookie.startsWith('__Host-cp_session='));
  assert.ok(prodCookie.includes('HttpOnly'));
  assert.ok(prodCookie.includes('Secure'));
  assert.ok(prodCookie.includes('SameSite=None'));
  assert.ok(prodCookie.includes('Partitioned'));
  assert.ok(prodCookie.includes('Path=/'));

  const devCookie = formatPrivateSessionCookieHeader(aliceIssued.rawToken, {
    secure: false,
    maxAgeSeconds: 3600,
  });
  assert.ok(devCookie.startsWith('cp_session='));
  assert.ok(devCookie.includes('HttpOnly'));
  assert.ok(devCookie.includes('SameSite=Lax'));
  assert.ok(!devCookie.includes('Secure'));

  const parsed = parseCookieHeader(prodCookie.split(';')[0]);
  assert.strictEqual(parsed['__Host-cp_session'], aliceIssued.rawToken);

  // 13. Session tokens redacted from structured logs
  const redacted = sanitizeLogMeta({
    sessionId: aliceIssued.rawToken,
    __Host_cp_session: aliceIssued.rawToken,
    message: `leaked ${aliceIssued.rawToken}`,
    ok: true,
  });
  assert.strictEqual(redacted?.sessionId, '[REDACTED]');
  assert.strictEqual(redacted?.message, '[REDACTED]');
  assert.strictEqual(redacted?.ok, true);

  const redactedNote = sanitizeLogMeta({ note: `saw ${aliceIssued.rawToken}` });
  assert.strictEqual(String(redactedNote?.note).includes(aliceIssued.rawToken), false);
  assert.strictEqual(String(redactedNote?.note).includes('[REDACTED]'), true);

  console.log('PASS | PRIVATE_SESSION_UNIT_SUITE | 13/13 checks passed');
}

runTests().catch((err) => {
  console.error('FAIL | PRIVATE_SESSION_UNIT_SUITE', err);
  process.exit(1);
});
