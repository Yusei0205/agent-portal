import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { callTextModel } from '../server/testing/model-provider.ts';
import { getDb } from '../server/db.ts';

// A person with only a Kiro API key, on a portal with no Kiro runner, can use it for portal AI text (the Video director,
// documents and so on): kiro-cli runs here with their key.
describe('callTextModel with a personal Kiro API key and no runner', () => {
  let dir = '', userId = '', credentialId = '', cookie: string | undefined, baseUrl = '';
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-kiro-text-'));
    await fs.writeFile(path.join(dir, 'fake-kiro.mjs'), 'console.log(JSON.stringify({ key: process.env.KIRO_API_KEY, args: process.argv.slice(2) }));\n');
    process.env.PORTAL_KIRO_FAKE = path.join(dir, 'fake-kiro.mjs');
    ({ baseUrl } = await createTestServer());
    ({ cookie: cookie } = await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'kiro@example.com', password: 'password1234', name: 'K', provider: 'demo' } }));
    const made = await fetchJson(baseUrl, '/api/credentials', { method: 'POST', cookie, body: { engine: 'kiro', mode: 'api_key', name: 'Kiro key', secret: 'kiro-secret-1234', isDefault: true } });
    credentialId = (made.body as { credential: { id: string } }).credential.id;
    userId = (getDb().prepare('SELECT id FROM users LIMIT 1').get() as { id: string }).id;
  });
  after(async () => { delete process.env.PORTAL_KIRO_FAKE; await cleanup(); await fs.rm(dir, { recursive: true, force: true }); });

  it('runs kiro-cli with that key and the chosen model', async () => {
    const out = await callTextModel('system', 'user', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5' });
    const seen = JSON.parse(out.trim().split('\n').pop()!) as { key: string; args: string[] };
    assert.equal(seen.key, 'kiro-secret-1234');
    assert.ok(seen.args.includes('--model') && seen.args.includes('claude-sonnet-4.5'));
  });
});
