import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { parseEnv, getAllowedOrigins } from '../config/env';
import { errorHandler } from '../middleware/error';
import { requestIdMiddleware } from '../middleware/requestId';
import app from '../app';

test('F00 A-4: parseEnv rejects missing required env vars without leaking values', () => {
  assert.throws(
    () =>
      parseEnv({
        NODE_ENV: 'production',
        TOKEN_ENCRYPTION_KEY: 'a'.repeat(32),
        JWT_SECRET: 'b'.repeat(16),
        UNSUBSCRIBE_TOKEN_SECRET: 'c'.repeat(16),
      }),
    /DATABASE_URL/
  );

  assert.throws(
    () =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
        TOKEN_ENCRYPTION_KEY: 'a'.repeat(32),
        JWT_SECRET: 'b'.repeat(16),
        UNSUBSCRIBE_TOKEN_SECRET: 'c'.repeat(16),
      }),
    /FRONTEND_URL or ALLOWED_ORIGINS must be set in production/
  );

  assert.throws(
    () =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
        FRONTEND_URL: 'https://app.example.com',
        TOKEN_ENCRYPTION_KEY: 'a'.repeat(32),
        JWT_SECRET: 'b'.repeat(16),
      }),
    /UNSUBSCRIBE_TOKEN_SECRET/
  );
});

test('F00 A-2: CORS allow-list allows configured origins and omits headers for disallowed origins', async () => {
  const allowed = getAllowedOrigins({
    FRONTEND_URL: 'http://localhost:5173',
    ALLOWED_ORIGINS: 'https://app.example.com, https://admin.example.com',
  });
  assert.deepEqual(allowed, [
    'http://localhost:5173',
    'https://app.example.com',
    'https://admin.example.com',
  ]);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  try {
    const disallowedRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Origin: 'https://evil-attacker.vercel.app' },
    });
    assert.equal(disallowedRes.status, 200);
    assert.equal(disallowedRes.headers.get('access-control-allow-origin'), null);

    const allowedRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('F00 A-3: forced 5xx returns generic error + requestId without internal message or stack', async () => {
  const testApp = express();
  testApp.use(requestIdMiddleware);
  testApp.get('/boom', () => {
    throw new Error('SENSITIVE_DB_CONNECTION_STRING_LEAK');
  });
  testApp.use(errorHandler);

  const server = http.createServer(testApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  try {
    const res = await fetch(`http://127.0.0.1:${port}/boom`);
    assert.equal(res.status, 500);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'INTERNAL_ERROR');
    assert.equal(body.error, 'An unexpected error occurred');
    assert.equal(typeof body.requestId, 'string');
    assert.equal('stack' in body, false);
    assert.equal(JSON.stringify(body).includes('SENSITIVE_DB_CONNECTION_STRING_LEAK'), false);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
