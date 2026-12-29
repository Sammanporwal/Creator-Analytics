import assert from 'assert';
import { EventEmitter } from 'events';
import net from 'net';
import type { Request, Response } from 'express';
import { Redis } from 'ioredis';
import { createRateLimiter } from '../rateLimit.js';
import {
  __internal,
  buildRedisClientOptions,
  getRedisConnectionStatus,
  incrementRedisRateLimit,
  initializeRedisForStartup,
  sanitizeRedisError,
} from '../redis.js';

const FAKE_PASS = 'R3d1s_S3cr3t_Pass_NeverLog';
const FAKE_HOST = 'redis-19999.c1.us-east-1.ec2.redns.redis-cloud.com';
const FAKE_REDISS_URL = `rediss://default:${FAKE_PASS}@${FAKE_HOST}:19999`;
const FAKE_REDIS_URL = `redis://default:${FAKE_PASS}@${FAKE_HOST}:19999`;

class FakeRedisClient extends EventEmitter {
  status = 'connecting';
}

function assertNoSecretLeak(text: string): void {
  assert(!text.includes(FAKE_PASS), 'Redis password leaked in log/output');
  assert(!text.includes(FAKE_HOST), 'Redis hostname leaked in log/output');
  assert(!text.includes('rediss://'), 'rediss:// URL leaked in log/output');
  assert(!text.includes('redis://'), 'redis:// URL leaked in log/output');
}

function makeMockReq(): Request {
  return {
    ip: '198.51.100.42',
    method: 'GET',
    originalUrl: '/api/health',
    headers: {},
    socket: { remoteAddress: '198.51.100.42' },
  } as unknown as Request;
}

function makeMockRes() {
  const state = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
  };
  const res = {
    setHeader(k: string, v: string) {
      state.headers[k.toLowerCase()] = String(v);
      return res;
    },
    status(c: number) {
      state.statusCode = c;
      return res;
    },
    json(b: unknown) {
      state.body = b;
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

async function listenLoopback(handler: (sock: net.Socket) => void): Promise<{
  close: () => Promise<void>;
  port: number;
}> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    handler(sock);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  return {
    port: addr.port,
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function run(): Promise<void> {
  let passed = 0;

  // 1. buildRedisClientOptions: strict TLS + SNI + RESP2 without optional handshake commands
  const tlsOpts = buildRedisClientOptions(FAKE_REDISS_URL);
  assert.strictEqual(tlsOpts.useTls, true);
  assert.strictEqual(tlsOpts.tlsServernameSet, true);
  assert.strictEqual(tlsOpts.options.protocol, 2);
  assert.strictEqual(tlsOpts.options.maintNotifications, 'disabled');
  assert.strictEqual(tlsOpts.options.disableClientInfo, true);
  assert.deepStrictEqual(tlsOpts.options.tls, {
    rejectUnauthorized: true,
    servername: FAKE_HOST,
  });
  assert.strictEqual(tlsOpts.options.enableOfflineQueue, false);
  assert.strictEqual(tlsOpts.options.maxRetriesPerRequest, 1);
  assert.strictEqual(tlsOpts.options.connectTimeout, 5000);
  assert.strictEqual(tlsOpts.options.commandTimeout, 2000);
  assert.deepStrictEqual(tlsOpts.config, {
    useTls: true,
    scheme: 'rediss',
    urlValid: true,
    tlsServernameSet: true,
    hasUsername: true,
    hasPassword: true,
  });

  const upperTlsOpts = buildRedisClientOptions(`REDISS://default:${FAKE_PASS}@${FAKE_HOST}:19999`);
  assert.strictEqual(upperTlsOpts.useTls, true);
  assert.strictEqual(upperTlsOpts.tlsServernameSet, true);

  const ipTlsOpts = buildRedisClientOptions(`rediss://default:${FAKE_PASS}@127.0.0.1:6380`);
  assert.strictEqual(ipTlsOpts.useTls, true);
  assert.strictEqual(ipTlsOpts.tlsServernameSet, false);
  assert.deepStrictEqual(ipTlsOpts.options.tls, { rejectUnauthorized: true });

  const plainOpts = buildRedisClientOptions(FAKE_REDIS_URL);
  assert.strictEqual(plainOpts.useTls, false);
  assert.strictEqual(plainOpts.options.tls, undefined);
  assert.strictEqual(plainOpts.config.scheme, 'redis');
  passed++;

  const capturedLogs: string[] = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  console.log = (...args: unknown[]) => capturedLogs.push(args.join(' '));
  console.warn = (...args: unknown[]) => capturedLogs.push(args.join(' '));
  console.error = (...args: unknown[]) => capturedLogs.push(args.join(' '));

  try {
    // 2. Successful startup connection + lifecycle events
    const okClient = new FakeRedisClient();
    __internal.attachRedisLifecycleListeners(okClient, tlsOpts.config);
    const okPromise = initializeRedisForStartup({
      redisUrl: FAKE_REDISS_URL,
      createClient: () => okClient,
      timeoutMs: 1000,
    });
    setImmediate(() => {
      okClient.emit('connecting');
      okClient.status = 'connect';
      okClient.emit('connect');
      okClient.status = 'ready';
      okClient.emit('ready');
    });
    const okResult = await okPromise;
    assert.strictEqual(okResult.status, 'connected');
    assert.strictEqual(getRedisConnectionStatus(okClient), 'connected');

    okClient.status = 'end';
    okClient.emit('end');
    assert.strictEqual(getRedisConnectionStatus(okClient), 'disconnected');
    passed++;

    // 3. Successful rate-limit eval when client status === 'ready'
    let evalCalls = 0;
    const rateRes = await incrementRedisRateLimit('cp:rl:test:1', 60_000, {
      status: 'ready',
      eval: async () => {
        evalCalls += 1;
        return [3, 45_000];
      },
    });
    assert.strictEqual(evalCalls, 1);
    assert.deepStrictEqual(rateRes, { count: 3, ttlMs: 45_000 });
    passed++;

    // 4. Loopback repro: silent TCP close WITHOUT error event logs closed_without_error & reconnect metadata
    const silentSrv = await listenLoopback((sock) => {
      sock.end();
    });
    try {
      const localUrl = `redis://default:${FAKE_PASS}@127.0.0.1:${silentSrv.port}`;
      const built = buildRedisClientOptions(localUrl);
      const client = new Redis(localUrl, {
        ...built.options,
        retryStrategy: (t) => (t >= 2 ? null : 50),
      });
      __internal.attachRedisLifecycleListeners(client, built.config);

      const startupRes = await initializeRedisForStartup({
        redisUrl: localUrl,
        createClient: () => client,
        timeoutMs: 1500,
      });
      assert.strictEqual(startupRes.status, 'disconnected');
      assert.strictEqual(startupRes.error?.category, 'closed_without_error');
      assert.strictEqual(startupRes.hadTcpConnect, true);

      await new Promise((r) => setTimeout(r, 150));
      client.disconnect();
    } finally {
      await silentSrv.close();
    }
    const silentLogs = capturedLogs.join('\n');
    assert(silentLogs.includes('"category":"closed_without_error"'));
    assert(silentLogs.includes('"lastErrorCategory":"closed_without_error"'));
    assertNoSecretLeak(silentLogs);
    passed++;

    // 5. Loopback repro: WRONGPASS fails fast under protocol: 2 (no RESP3/SETINFO stall)
    const authSrv = await listenLoopback((sock) => {
      sock.on('data', () => {
        sock.write('-WRONGPASS invalid username-password pair or user is disabled.\r\n');
      });
    });
    try {
      const start = Date.now();
      const localUrl = `redis://default:${FAKE_PASS}@127.0.0.1:${authSrv.port}`;
      const built = buildRedisClientOptions(localUrl);
      const client = new Redis(localUrl, {
        ...built.options,
        retryStrategy: () => null,
      });
      __internal.attachRedisLifecycleListeners(client, built.config);

      const startupRes = await initializeRedisForStartup({
        redisUrl: localUrl,
        createClient: () => client,
        timeoutMs: 1500,
      });
      const elapsedMs = Date.now() - start;
      assert.strictEqual(startupRes.status, 'disconnected');
      assert.strictEqual(startupRes.error?.category, 'authentication_failed');
      assert(elapsedMs < 1000, `Expected fast AUTH failure (<1000ms), got ${elapsedMs}ms`);
      client.disconnect();
    } finally {
      await authSrv.close();
    }
    passed++;

    // 6. Loopback repro: rediss:// against plaintext server surfaces tls_handshake_failed
    const plainSrv = await listenLoopback((sock) => {
      sock.on('data', () => {
        sock.write('-ERR wrong protocol\r\n');
      });
    });
    try {
      const localUrl = `rediss://default:${FAKE_PASS}@127.0.0.1:${plainSrv.port}`;
      const built = buildRedisClientOptions(localUrl);
      const client = new Redis(localUrl, {
        ...built.options,
        retryStrategy: () => null,
      });
      __internal.attachRedisLifecycleListeners(client, built.config);

      const startupRes = await initializeRedisForStartup({
        redisUrl: localUrl,
        createClient: () => client,
        timeoutMs: 1500,
      });
      assert.strictEqual(startupRes.status, 'disconnected');
      assert.strictEqual(startupRes.error?.category, 'tls_handshake_failed');
      assertNoSecretLeak(JSON.stringify(startupRes));
      client.disconnect();
    } finally {
      await plainSrv.close();
    }
    passed++;

    // 7. Unit timeout checks (startup timeout, ETIMEDOUT, command timeout)
    const hangClient = new FakeRedisClient();
    const timeoutRes = await initializeRedisForStartup({
      redisUrl: FAKE_REDISS_URL,
      createClient: () => hangClient,
      timeoutMs: 60,
    });
    assert.strictEqual(timeoutRes.status, 'disconnected');
    assert.strictEqual(timeoutRes.error?.category, 'connection_timeout');
    assertNoSecretLeak(JSON.stringify(timeoutRes));

    assert.strictEqual(
      sanitizeRedisError(
        Object.assign(new Error(`connect ETIMEDOUT ${FAKE_HOST}:19999`), { code: 'ETIMEDOUT' })
      ).category,
      'connection_timeout'
    );
    assert.strictEqual(
      sanitizeRedisError(new Error('Command timed out')).category,
      'command_timeout'
    );
    passed++;

    // 8. Never silently treat unready client as connected + preserve fail-closed & fallback
    let unreadyEvalCalled = false;
    await assert.rejects(
      () =>
        incrementRedisRateLimit('cp:rl:test:2', 60_000, {
          status: 'connecting',
          eval: async () => {
            unreadyEvalCalled = true;
            return [1, 60_000];
          },
        }),
      (err: unknown) => err instanceof Error && err.name === 'RedisNotReadyError'
    );
    assert.strictEqual(unreadyEvalCalled, false);

    const closedLimiter = createRateLimiter({
      name: 'sensitive_test',
      windowMs: 60_000,
      max: 5,
      failClosed: true,
      isDistributed: () => true,
      backend: {
        increment: async () => {
          const e = new Error('Redis client is not ready.');
          e.name = 'RedisNotReadyError';
          throw e;
        },
      },
    });
    const closedRes = makeMockRes();
    let closedNextCalled = false;
    await closedLimiter(makeMockReq(), closedRes.res, () => {
      closedNextCalled = true;
    });
    assert.strictEqual(closedNextCalled, false);
    assert.strictEqual(closedRes.statusCode, 503);
    assert.strictEqual(closedRes.headers['retry-after'], '30');

    const fallbackLimiter = createRateLimiter({
      name: 'api_global_test',
      windowMs: 60_000,
      max: 5,
      failClosed: false,
      isDistributed: () => true,
      backend: {
        increment: async () => {
          const e = new Error('Redis client is not ready.');
          e.name = 'RedisNotReadyError';
          throw e;
        },
      },
    });
    const fbRes = makeMockRes();
    let fbNextCalled = false;
    await fallbackLimiter(makeMockReq(), fbRes.res, () => {
      fbNextCalled = true;
    });
    assert.strictEqual(fbNextCalled, true);

    assertNoSecretLeak(capturedLogs.join('\n'));
    assert(capturedLogs.join('\n').includes('"reason":"client_not_ready"'));
    passed++;
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  }

  console.log(`PASS | REDIS_LIFECYCLE_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

run().catch((err) => {
  console.error('FAIL | REDIS_LIFECYCLE_UNIT_SUITE', err);
  process.exit(1);
});
