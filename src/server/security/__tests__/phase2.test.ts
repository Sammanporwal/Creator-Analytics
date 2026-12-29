import assert from 'assert';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  assertProductionEnv,
  getServerEnv,
  hasStrong32ByteKey,
  parseEncryptionKeyRing,
  validateProductionEnv,
} from '../../config/env.js';
import {
  type TransactionalDeleteDeps,
  deleteTrackedChannelAtomically,
} from '../../db/transactions.js';
import {
  type ResolvedKeyRing,
  decryptSecret,
  encryptSecret,
  hmacSha256Hex,
  reencryptSecret,
} from '../crypto.js';
import { type RateLimitBackend, createRateLimiter } from '../rateLimit.js';

function hexKey(): string {
  return crypto.randomBytes(32).toString('hex');
}

function b64Key(): string {
  return crypto.randomBytes(32).toString('base64');
}

function makeMockReq(ip = '198.51.100.10', path = '/api/test', method = 'POST'): Request {
  return {
    ip,
    method,
    originalUrl: path,
    headers: {},
    socket: { remoteAddress: ip },
  } as unknown as Request;
}

function makeMockRes(): {
  res: Response;
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
} {
  const state = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
  };
  const res = {
    setHeader(name: string, val: string) {
      state.headers[name.toLowerCase()] = String(val);
      return res;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    get statusCode() {
      return state.statusCode;
    },
    get headers() {
      return state.headers;
    },
    get body() {
      return state.body;
    },
  };
}

async function runPhase2Tests() {
  // 1. Missing production environment variables must fail strictly
  const emptyProd = getServerEnv({ NODE_ENV: 'production' });
  const emptyCheck = validateProductionEnv(emptyProd);
  assert.strictEqual(emptyCheck.valid, false);
  assert.ok(emptyCheck.errors.some((e) => e.includes('APP_URL')));
  assert.ok(emptyCheck.errors.some((e) => e.includes('ALLOWED_HOSTS')));
  assert.ok(emptyCheck.errors.some((e) => e.includes('ALLOWED_ORIGINS')));
  assert.ok(emptyCheck.errors.some((e) => e.includes('TOKEN_ENCRYPTION_KEY')));
  assert.throws(() => assertProductionEnv(emptyProd), /InvalidProductionEnvError|Production environment validation failed/);

  // 2. Placeholder / HTTP / wildcard values must be rejected in production
  const badProd = getServerEnv({
    NODE_ENV: 'production',
    APP_URL: 'http://localhost:3000',
    ALLOWED_HOSTS: '*.creatorpulse.example',
    ALLOWED_ORIGINS: 'https://*.creatorpulse.example',
    TOKEN_ENCRYPTION_KEY: 'MY_WEAK_KEY',
  });
  const badCheck = validateProductionEnv(badProd);
  assert.strictEqual(badCheck.valid, false);
  assert.ok(badCheck.errors.some((e) => e.includes('https://')));
  assert.ok(badCheck.errors.some((e) => e.includes('wildcards')));
  assert.ok(badCheck.errors.some((e) => e.includes('TOKEN_ENCRYPTION_KEY')));

  // 3. Valid production environment passes validation
  const k1 = hexKey();
  const k2 = b64Key();
  const sigKey = hexKey();
  const validProd = getServerEnv({
    NODE_ENV: 'production',
    APP_URL: 'https://creatorpulse.example',
    ALLOWED_HOSTS: 'creatorpulse.example,www.creatorpulse.example',
    ALLOWED_ORIGINS: 'https://creatorpulse.example,https://www.creatorpulse.example',
    TOKEN_ENCRYPTION_KEYS: `v2:${k2},v1:${k1}`,
    TOKEN_ENCRYPTION_ACTIVE_VERSION: 'v2',
    SIGNING_SECRET_KEY: sigKey,
    REDIS_URL: 'rediss://redis.example:6380',
    MONGODB_URI: 'mongodb+srv://cluster.example/creatorpulse',
  });
  const validCheck = validateProductionEnv(validProd);
  assert.strictEqual(validCheck.valid, true, validCheck.errors.join('; '));
  assert.doesNotThrow(() => assertProductionEnv(validProd));

  // 4. Reusing encryption key as SIGNING_SECRET_KEY must fail
  const reusedSigning = getServerEnv({
    NODE_ENV: 'production',
    APP_URL: 'https://creatorpulse.example',
    ALLOWED_HOSTS: 'creatorpulse.example',
    ALLOWED_ORIGINS: 'https://creatorpulse.example',
    TOKEN_ENCRYPTION_KEY: k1,
    SIGNING_SECRET_KEY: k1,
  });
  const reusedCheck = validateProductionEnv(reusedSigning);
  assert.strictEqual(reusedCheck.valid, false);
  assert.ok(reusedCheck.errors.some((e) => e.includes('distinct')));

  // 5. Key format validator rejects short, non-hex, placeholder keys
  assert.strictEqual(hasStrong32ByteKey(k1), true);
  assert.strictEqual(hasStrong32ByteKey(k2), true);
  assert.strictEqual(hasStrong32ByteKey('short'), false);
  assert.strictEqual(hasStrong32ByteKey('MY_KEY_HERE'), false);
  assert.strictEqual(hasStrong32ByteKey('z'.repeat(64)), false);

  // 6. Key ring parser validates JSON & CSV formats and missing active version
  const parsedJsonRing = parseEncryptionKeyRing(JSON.stringify({ v1: k1, v2: k2 }), '', 'v2');
  assert.strictEqual(parsedJsonRing.errors.length, 0);
  assert.strictEqual(parsedJsonRing.entries.length, 2);
  assert.strictEqual(parsedJsonRing.activeVersion, 'v2');

  const badActiveRing = parseEncryptionKeyRing(`v1:${k1}`, '', 'v99');
  assert.ok(badActiveRing.errors.some((e) => e.includes('v99')));

  // 7. Encryption key rotation: encrypt with v1 -> switch active to v2 -> decrypt v1 -> re-encrypt to v2
  const buf1 = Buffer.from(k1, 'hex');
  const buf2 = Buffer.from(k2, 'base64');
  const ringV1: ResolvedKeyRing = {
    keys: new Map([['v1', buf1]]),
    activeVersion: 'v1',
    persistent: true,
  };
  const ringV1AndV2: ResolvedKeyRing = {
    keys: new Map([
      ['v1', buf1],
      ['v2', buf2],
    ]),
    activeVersion: 'v2',
    persistent: true,
  };
  const ringV2Only: ResolvedKeyRing = {
    keys: new Map([['v2', buf2]]),
    activeVersion: 'v2',
    persistent: true,
  };

  const tokenPlain = 'ya29.test_access_token_never_logged';
  const encV1 = encryptSecret(tokenPlain, 'own_1:youtube', ringV1);
  assert.strictEqual(encV1.keyVersion, 'v1');
  // Still decryptable after v2 becomes active
  assert.strictEqual(decryptSecret(encV1, 'own_1:youtube', ringV1AndV2), tokenPlain);
  // AAD mismatch rejected
  assert.throws(() => decryptSecret(encV1, 'own_2:youtube', ringV1AndV2));
  // Re-encrypt migrates safely to v2
  const migrated = reencryptSecret(encV1, 'own_1:youtube', ringV1AndV2);
  assert.strictEqual(migrated.rotated, true);
  assert.strictEqual(migrated.payload.keyVersion, 'v2');
  // Calling reencrypt again on v2 is a no-op
  const noop = reencryptSecret(migrated.payload, 'own_1:youtube', ringV2Only);
  assert.strictEqual(noop.rotated, false);
  // After retiring v1, v2 payload decrypts and old v1 payload fails safely
  assert.strictEqual(decryptSecret(migrated.payload, 'own_1:youtube', ringV2Only), tokenPlain);
  assert.throws(() => decryptSecret(encV1, 'own_1:youtube', ringV2Only), /unavailable/);

  // HMAC signing uses distinct derived key per purpose
  const sigA = hmacSha256Hex('payload', 'oauth-state', ringV2Only);
  const sigB = hmacSha256Hex('payload', 'csrf-token', ringV2Only);
  assert.notStrictEqual(sigA, sigB);

  // 8. Redis distributed rate limiting (shared counter across two limiter instances)
  const sharedRedisCounts = new Map<string, number>();
  const mockRedisBackend: RateLimitBackend = {
    async increment(key, windowMs) {
      const next = (sharedRedisCounts.get(key) ?? 0) + 1;
      sharedRedisCounts.set(key, next);
      return { count: next, ttlMs: windowMs };
    },
  };
  const instanceA = createRateLimiter({
    name: 'dist_test',
    windowMs: 60_000,
    max: 3,
    backend: mockRedisBackend,
    isDistributed: () => true,
  });
  const instanceB = createRateLimiter({
    name: 'dist_test',
    windowMs: 60_000,
    max: 3,
    backend: mockRedisBackend,
    isDistributed: () => true,
  });

  const passedFlags: boolean[] = [];
  for (let i = 0; i < 4; i++) {
    const mw = i % 2 === 0 ? instanceA : instanceB;
    const mock = makeMockRes();
    let calledNext = false;
    await mw(makeMockReq('198.51.100.77'), mock.res, () => {
      calledNext = true;
    });
    passedFlags.push(calledNext);
    if (i === 3) {
      assert.strictEqual(mock.statusCode, 429);
      assert.ok(mock.headers['retry-after']);
    }
  }
  assert.deepStrictEqual(passedFlags, [true, true, true, false]);

  // 9. Redis outage handling: failClosed=true returns safe 503 without leaking Redis errors
  const failingRedis: RateLimitBackend = {
    async increment() {
      throw new Error('ECONNREFUSED rediss://secret-password@internal-redis:6379');
    },
  };
  const failClosedLimiter = createRateLimiter({
    name: 'outage_closed',
    windowMs: 60_000,
    max: 5,
    failClosed: true,
    backend: failingRedis,
    isDistributed: () => true,
  });
  const closedMock = makeMockRes();
  let closedNext = false;
  await failClosedLimiter(makeMockReq('198.51.100.88'), closedMock.res, () => {
    closedNext = true;
  });
  assert.strictEqual(closedNext, false);
  assert.strictEqual(closedMock.statusCode, 503);
  assert.strictEqual(JSON.stringify(closedMock.body).includes('secret-password'), false);
  assert.strictEqual(JSON.stringify(closedMock.body).includes('ECONNREFUSED'), false);

  // 10. Redis outage handling: failClosed=false degrades safely to local limiter
  const fallbackLimiter = createRateLimiter({
    name: 'outage_fallback',
    windowMs: 60_000,
    max: 2,
    failClosed: false,
    backend: failingRedis,
    isDistributed: () => true,
  });
  const fbOutcomes: number[] = [];
  for (let i = 0; i < 3; i++) {
    const fbMock = makeMockRes();
    let passed = false;
    await fallbackLimiter(makeMockReq('198.51.100.99'), fbMock.res, () => {
      passed = true;
    });
    fbOutcomes.push(passed ? 200 : fbMock.statusCode);
  }
  assert.deepStrictEqual(fbOutcomes, [200, 200, 429]);

  // 11. MongoDB transactional deletion: commit executes all deletes inside session
  const committedState: string[] = [];
  let sessionEnded = false;
  const commitDeps: TransactionalDeleteDeps = {
    startSession: async () => ({
      async withTransaction(fn) {
        return fn();
      },
      async endSession() {
        sessionEnded = true;
      },
    }),
    deleteChannel: async (_id, _owner, sess) => {
      assert.ok(sess);
      committedState.push('channel');
      return { id: 'ch_1', platform: 'youtube' };
    },
    deleteChannelSnapshots: async (_id, sess) => {
      assert.ok(sess);
      committedState.push('channelSnapshots');
    },
    deleteContentSnapshots: async (_id, sess) => {
      assert.ok(sess);
      committedState.push('contentSnapshots');
    },
    deleteContentItems: async (_id, sess) => {
      assert.ok(sess);
      committedState.push('contentItems');
    },
    deleteSyncJobs: async (_id, sess) => {
      assert.ok(sess);
      committedState.push('syncJobs');
    },
    writeAuditLog: async (_entry, sess) => {
      assert.ok(sess);
      committedState.push('auditLog');
    },
  };
  const delOk = await deleteTrackedChannelAtomically(
    { channelId: 'ch_1', ownerHash: 'owner_abc' },
    commitDeps
  );
  assert.deepStrictEqual(delOk, { deleted: true, platform: 'youtube' });
  assert.strictEqual(sessionEnded, true);
  assert.strictEqual(committedState.length, 6);

  // 12. MongoDB transactional deletion: rollback on child error leaves zero committed state
  const stagedOps: string[] = [];
  let rolledBack = false;
  const rollbackDeps: TransactionalDeleteDeps = {
    ...commitDeps,
    startSession: async () => ({
      async withTransaction(fn) {
        const snapshotLen = stagedOps.length;
        try {
          return await fn();
        } catch (err) {
          stagedOps.length = snapshotLen;
          rolledBack = true;
          throw err;
        }
      },
      async endSession() {
        sessionEnded = true;
      },
    }),
    deleteChannel: async () => {
      stagedOps.push('channel');
      return { id: 'ch_2', platform: 'instagram' };
    },
    deleteContentItems: async () => {
      throw new Error('simulated_child_delete_failure');
    },
  };
  await assert.rejects(
    () => deleteTrackedChannelAtomically({ channelId: 'ch_2', ownerHash: 'owner_abc' }, rollbackDeps),
    /simulated_child_delete_failure/
  );
  assert.strictEqual(rolledBack, true);
  assert.strictEqual(stagedOps.length, 0);

  console.log('PASS | PHASE2_SECURITY_UNIT_SUITE | 12/12 checks passed');
}

runPhase2Tests().catch((err) => {
  console.error('FAIL | PHASE2_SECURITY_UNIT_SUITE', err);
  process.exit(1);
});
