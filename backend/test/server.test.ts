import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
const { app } = await import('../src/server.js');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';

before(async () => {
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
    server.once('error', reject);
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('health route reports the service as available', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json() as { data?: { status?: string; service?: string; integrations?: { ai?: boolean } } };
  assert.equal(body.data?.status, 'ok');
  assert.equal(body.data?.service, 'codementor-api');
  assert.equal(typeof body.data?.integrations?.ai, 'boolean');
});

test('protected profile route rejects a request without a session', async () => {
  const response = await fetch(`${baseUrl}/api/profile`);
  const healthResponse = await fetch(`${baseUrl}/api/health`);
  const health = await healthResponse.json() as { data?: { integrations?: { supabase?: boolean } } };
  assert.equal(response.status, health.data?.integrations?.supabase ? 401 : 503);
  const body = await response.json() as { error?: { code?: string } };
  assert.ok(['AUTH_REQUIRED', 'SUPABASE_NOT_CONFIGURED'].includes(body.error?.code || ''));
});

test('unknown API routes return a structured 404', async () => {
  const response = await fetch(`${baseUrl}/api/not-a-route`);
  assert.equal(response.status, 404);
  const body = await response.json() as { error?: { code?: string } };
  assert.equal(body.error?.code, 'NOT_FOUND');
});
