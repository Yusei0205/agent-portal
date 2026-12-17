import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { _setPlatformForTest, _setSpawnForTest, clearPackCache } from '../server/tool-packs.ts';

let baseUrl: string;
let cookie: string;
before(async () => {
  ({ baseUrl } = await createTestServer());
  const result = await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'packs@test.com', name: 'Admin', password: 'password1234' } });
  assert.equal(result.status, 200);
  cookie = result.cookie!;
});
afterEach(() => { _setPlatformForTest(null); _setSpawnForTest(null); clearPackCache(); });
after(async () => { await cleanup(); });

function mockCommands(code: number) {
  _setSpawnForTest(() => {
    const child = new EventEmitter() as any;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    setTimeout(() => child.emit('close', code, null), 40);
    return child as ChildProcess;
  });
}

async function stream() {
  const response = await fetch(`${baseUrl}/api/settings/packs/uv/install/log`, { headers: { cookie } });
  assert.equal(response.status, 200);
  const body = await response.text();
  const result = /event: result\ndata: ([^\n]+)/.exec(body);
  assert.ok(result, `must transmit an explicit result, not just close the stream: ${body}`);
  assert.match(body, /data: "\\u0000done"/);
  return JSON.parse(result[1]);
}

test('failed install streams its failure and error, including when logs are replayed', async () => {
  _setPlatformForTest('linux'); mockCommands(1);
  const started = await fetchJson(baseUrl, '/api/settings/packs/uv/install', { method: 'POST', body: {}, cookie });
  assert.equal(started.status, 200);
  const result = await stream();
  assert.equal(result.status, 'failed');
  assert.match(result.error, /curl is not installed/);
  assert.deepEqual(await stream(), result);
});

test('successful install streams confirmed success and no error', async () => {
  _setPlatformForTest('win32'); mockCommands(0);
  const started = await fetchJson(baseUrl, '/api/settings/packs/uv/install', { method: 'POST', body: {}, cookie });
  assert.equal(started.status, 200);
  assert.deepEqual(await stream(), { status: 'done', error: null });
});

test('the API rejects unsupported automatic Kiro installation on Windows', async () => {
  _setPlatformForTest('win32');
  const result = await fetchJson(baseUrl, '/api/settings/packs/kiro/install', { method: 'POST', body: {}, cookie });
  assert.equal(result.status, 400);
  assert.match((result.body as { error: string }).error, /desktop editor is a separate app/);
});
