import assert from 'assert';
import http from 'http';
import express from 'express';
import mongoose from 'mongoose';
import {
  getMongoConnectionStatus,
  mapMongoReadyState,
} from '../../db/mongoose.js';
import { apiRouter } from '../../routes/api.js';

function withMockedReadyState<T>(readyState: number, fn: () => T): T {
  const conn = mongoose.connection as unknown as { readyState: number };
  const originalDescriptor = Object.getOwnPropertyDescriptor(conn, 'readyState');

  Object.defineProperty(conn, 'readyState', {
    configurable: true,
    get: () => readyState,
  });

  try {
    return fn();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(conn, 'readyState', originalDescriptor);
    } else {
      delete (conn as { readyState?: number }).readyState;
    }
  }
}

async function withMockedReadyStateAsync<T>(
  readyState: number,
  fn: () => Promise<T>
): Promise<T> {
  const conn = mongoose.connection as unknown as { readyState: number };
  const originalDescriptor = Object.getOwnPropertyDescriptor(conn, 'readyState');

  Object.defineProperty(conn, 'readyState', {
    configurable: true,
    get: () => readyState,
  });

  try {
    return await fn();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(conn, 'readyState', originalDescriptor);
    } else {
      delete (conn as { readyState?: number }).readyState;
    }
  }
}

function assertNoSensitiveFields(payload: Record<string, unknown>): void {
  const serialized = JSON.stringify(payload).toLowerCase();
  assert.deepStrictEqual(
    Object.keys(payload).sort(),
    ['database', 'ok', 'status', 'timestamp'],
    'Unexpected top-level keys in /api/health response'
  );
  const db = payload.database as Record<string, unknown>;
  assert.deepStrictEqual(
    Object.keys(db),
    ['status'],
    'Unexpected keys in /api/health database object'
  );
  for (const forbidden of ['mongodb://', 'mongodb+srv://', 'password', 'secret', 'error', 'stack', 'uri', 'host']) {
    assert(!serialized.includes(forbidden), `Health payload must not contain "${forbidden}"`);
  }
}

async function run(): Promise<void> {
  let passed = 0;

  // 1. ReadyState mapping unit checks
  assert.strictEqual(mapMongoReadyState(0), 'disconnected');
  assert.strictEqual(mapMongoReadyState(1), 'connected');
  assert.strictEqual(mapMongoReadyState(2), 'connecting');
  assert.strictEqual(mapMongoReadyState(3), 'disconnecting');
  assert.strictEqual(mapMongoReadyState(99), 'disconnected');
  assert.strictEqual(mapMongoReadyState(-1), 'disconnected');
  passed++;

  // 2. getMongoConnectionStatus reflects mongoose.connection.readyState
  assert.strictEqual(
    withMockedReadyState(0, () => getMongoConnectionStatus()),
    'disconnected'
  );
  assert.strictEqual(
    withMockedReadyState(1, () => getMongoConnectionStatus()),
    'connected'
  );
  assert.strictEqual(
    withMockedReadyState(2, () => getMongoConnectionStatus()),
    'connecting'
  );
  assert.strictEqual(
    withMockedReadyState(3, () => getMongoConnectionStatus()),
    'disconnecting'
  );
  passed++;

  // 3. HTTP /api/health checks across all states + read-only enforcement
  const app = express();
  app.use('/api', apiRouter);
  const server = http.createServer(app);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Disconnected state (0)
    await withMockedReadyStateAsync(0, async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual(body.ok, true);
      assert.strictEqual(body.status, 'healthy');
      assert.strictEqual((body.database as { status: string }).status, 'disconnected');
      assertNoSensitiveFields(body);
    });
    passed++;

    // Connected state (1)
    await withMockedReadyStateAsync(1, async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual(body.ok, true);
      assert.strictEqual(body.status, 'healthy');
      assert.strictEqual((body.database as { status: string }).status, 'connected');
      assertNoSensitiveFields(body);
    });
    passed++;

    // Connecting (2) and disconnecting (3) states
    await withMockedReadyStateAsync(2, async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual((body.database as { status: string }).status, 'connecting');
      assertNoSensitiveFields(body);
    });
    await withMockedReadyStateAsync(3, async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual((body.database as { status: string }).status, 'disconnecting');
      assertNoSensitiveFields(body);
    });
    passed++;

    // Non-read-only methods remain rejected (405) and HEAD is allowed (200)
    const headRes = await fetch(`${baseUrl}/api/health`, { method: 'HEAD' });
    assert.strictEqual(headRes.status, 200);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const mRes = await fetch(`${baseUrl}/api/health`, { method });
      assert.strictEqual(mRes.status, 405, `Expected 405 for ${method}`);
    }
    passed++;

    // Throwing readyState getter degrades cleanly to disconnected without leaking errors
    const conn = mongoose.connection as unknown as { readyState: number };
    const origDesc = Object.getOwnPropertyDescriptor(conn, 'readyState');
    Object.defineProperty(conn, 'readyState', {
      configurable: true,
      get: () => {
        throw new Error('mongodb+srv://leaked-user:leaked-pass@cluster.example.net');
      },
    });
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.strictEqual((body.database as { status: string }).status, 'disconnected');
      assertNoSensitiveFields(body);
    } finally {
      if (origDesc) {
        Object.defineProperty(conn, 'readyState', origDesc);
      } else {
        delete (conn as { readyState?: number }).readyState;
      }
    }
    passed++;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`PASS | HEALTH_DB_STATUS_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

run().catch((err) => {
  console.error('FAIL | HEALTH_DB_STATUS_UNIT_SUITE', err);
  process.exit(1);
});
