import assert from 'assert';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { getServerEnv } from '../../config/env.js';
import {
  connectMongoDB,
  initializeMongoDBForStartup,
  sanitizeMongoError,
} from '../../db/mongoose.js';

const FAKE_PASS = 'Sup3rS3cr3tPass_NeverLog';
const FAKE_URI = `mongodb+srv://admin_user:${FAKE_PASS}@cluster0.secret123.mongodb.net/creatorpulse`;

function hexKey(): string {
  return crypto.randomBytes(32).toString('hex');
}

async function run(): Promise<void> {
  let passed = 0;

  // 1. sanitizeMongoError classifies errors accurately and never leaks URI/credentials/hosts
  const cases: Array<{ err: unknown; expectedCategory: string; expectedCode?: number | string }> = [
    {
      err: Object.assign(new Error(`bad auth : authentication failed for ${FAKE_URI}`), {
        name: 'MongoServerError',
        code: 8000,
        codeName: 'AtlasError',
      }),
      expectedCategory: 'authentication_failed',
      expectedCode: 8000,
    },
    {
      err: Object.assign(new Error(`querySrv ENOTFOUND _mongodb._tcp.cluster0.secret123.mongodb.net`), {
        name: 'Error',
        code: 'ENOTFOUND',
      }),
      expectedCategory: 'dns_resolution_failed',
      expectedCode: 'ENOTFOUND',
    },
    {
      err: Object.assign(new Error(`connect ECONNREFUSED 127.0.0.1:27017 ${FAKE_URI}`), {
        name: 'MongooseServerSelectionError',
        code: 'ECONNREFUSED',
      }),
      expectedCategory: 'connection_refused',
      expectedCode: 'ECONNREFUSED',
    },
    {
      err: Object.assign(new Error(`Could not connect to any servers in your MongoDB Atlas cluster. IP not authorized on whitelist`), {
        name: 'MongooseServerSelectionError',
      }),
      expectedCategory: 'ip_not_allowlisted',
    },
    {
      err: Object.assign(new Error(`TLS handshake failed for ${FAKE_URI}`), {
        name: 'MongoNetworkError',
      }),
      expectedCategory: 'tls_handshake_failed',
    },
    {
      err: Object.assign(new Error(`connection timed out for ${FAKE_URI}`), {
        name: 'MongoNetworkTimeoutError',
        code: 'ETIMEDOUT',
      }),
      expectedCategory: 'network_timeout',
      expectedCode: 'ETIMEDOUT',
    },
    {
      err: Object.assign(new Error(`Invalid scheme in ${FAKE_URI}`), {
        name: 'MongoParseError',
      }),
      expectedCategory: 'invalid_uri',
    },
    {
      err: Object.assign(new Error(`Server selection failed ${FAKE_URI}`), {
        name: 'MongooseServerSelectionError',
      }),
      expectedCategory: 'server_selection_failed',
    },
    {
      err: new Error(`Unexpected failure ${FAKE_URI}`),
      expectedCategory: 'connection_error',
    },
  ];

  for (const tc of cases) {
    const safe = sanitizeMongoError(tc.err);
    const serialized = JSON.stringify(safe);
    assert.strictEqual(safe.category, tc.expectedCategory);
    if (tc.expectedCode !== undefined) {
      assert.strictEqual(safe.errorCode, tc.expectedCode);
    }
    assert(!serialized.includes(FAKE_PASS), 'Password leaked in sanitized error');
    assert(!serialized.includes('admin_user'), 'Username leaked in sanitized error');
    assert(!serialized.includes('cluster0.secret123.mongodb.net'), 'Hostname leaked in sanitized error');
    assert(!serialized.includes('mongodb+srv://'), 'URI scheme leaked in sanitized error');
  }
  passed++;

  // 2. Production without MONGODB_URI must fail startup (never silently continue)
  const prodNoDb = getServerEnv({
    NODE_ENV: 'production',
    APP_URL: 'https://creatorpulse.example',
    ALLOWED_HOSTS: 'creatorpulse.example',
    ALLOWED_ORIGINS: 'https://creatorpulse.example',
    TOKEN_ENCRYPTION_KEY: hexKey(),
  });
  await assert.rejects(
    () => initializeMongoDBForStartup({ env: prodNoDb }),
    (err: unknown) => err instanceof Error && err.name === 'MissingMongoUriError'
  );
  passed++;

  // 3. Production with ALLOW_LOCAL_PROD_TEST=true allows missing MONGODB_URI
  const prodLocalTestNoDb = getServerEnv({
    NODE_ENV: 'production',
    ALLOW_LOCAL_PROD_TEST: 'true',
    APP_URL: 'http://localhost:3000',
    ALLOWED_HOSTS: 'localhost',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    TOKEN_ENCRYPTION_KEY: hexKey(),
  });
  const localTestRes = await initializeMongoDBForStartup({ env: prodLocalTestNoDb });
  assert.strictEqual(localTestRes, null);
  passed++;

  // 4. Development without MONGODB_URI returns null (preview mode works)
  const devNoDb = getServerEnv({ NODE_ENV: 'development' });
  const devNoDbRes = await initializeMongoDBForStartup({ env: devNoDb });
  assert.strictEqual(devNoDbRes, null);
  passed++;

  // 5. Production with MONGODB_URI calls connectFn and returns instance on success
  const prodWithDb = getServerEnv({
    NODE_ENV: 'production',
    MONGODB_URI: FAKE_URI,
    APP_URL: 'https://creatorpulse.example',
    ALLOWED_HOSTS: 'creatorpulse.example',
    ALLOWED_ORIGINS: 'https://creatorpulse.example',
    TOKEN_ENCRYPTION_KEY: hexKey(),
  });
  let connectCalled = 0;
  const okRes = await initializeMongoDBForStartup({
    env: prodWithDb,
    connectFn: async () => {
      connectCalled += 1;
      return mongoose;
    },
  });
  assert.strictEqual(connectCalled, 1);
  assert.strictEqual(okRes, mongoose);
  passed++;

  // 6. Connection failure propagates in both production and development (never hidden)
  await assert.rejects(
    () =>
      initializeMongoDBForStartup({
        env: prodWithDb,
        connectFn: async () => {
          const e = new Error('MongoDB connection failed (authentication_failed).');
          e.name = 'MongoConnectionError';
          throw e;
        },
      }),
    /MongoConnectionError|authentication_failed/
  );
  const devWithDb = getServerEnv({ NODE_ENV: 'development', MONGODB_URI: FAKE_URI });
  await assert.rejects(
    () =>
      initializeMongoDBForStartup({
        env: devWithDb,
        connectFn: async () => {
          const e = new Error('MongoDB connection failed (network_timeout).');
          e.name = 'MongoConnectionError';
          throw e;
        },
      }),
    /MongoConnectionError|network_timeout/
  );
  passed++;

  // 7. connectMongoDB rejects invalid URI scheme without leaking credentials
  const origUri = process.env.MONGODB_URI;
  const origConnect = mongoose.connect;
  try {
    process.env.MONGODB_URI = `https://admin_user:${FAKE_PASS}@bad.example/db`;
    await assert.rejects(
      () => connectMongoDB(),
      (err: unknown) => {
        assert(err instanceof Error);
        assert.strictEqual(err.name, 'InvalidMongoUriError');
        assert(!err.message.includes(FAKE_PASS));
        assert(!err.message.includes('admin_user'));
        return true;
      }
    );
    passed++;

    // 8. connectMongoDB wraps Mongoose failure safely without leaking URI/password
    process.env.MONGODB_URI = FAKE_URI;
    mongoose.connect = (async () => {
      const e = Object.assign(new Error(`Authentication failed for ${FAKE_URI}`), {
        name: 'MongoServerError',
        code: 8000,
      });
      throw e;
    }) as unknown as typeof mongoose.connect;

    await assert.rejects(
      () => connectMongoDB(),
      (err: unknown) => {
        assert(err instanceof Error);
        assert.strictEqual(err.name, 'MongoConnectionError');
        assert(err.message.includes('authentication_failed'));
        assert(!err.message.includes(FAKE_PASS));
        assert(!err.message.includes('admin_user'));
        assert(!err.message.includes('cluster0.secret123.mongodb.net'));
        return true;
      }
    );
    passed++;
  } finally {
    mongoose.connect = origConnect;
    if (origUri === undefined) {
      delete process.env.MONGODB_URI;
    } else {
      process.env.MONGODB_URI = origUri;
    }
  }

  console.log(`PASS | MONGO_STARTUP_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

run().catch((err) => {
  console.error('FAIL | MONGO_STARTUP_UNIT_SUITE', err);
  process.exit(1);
});
