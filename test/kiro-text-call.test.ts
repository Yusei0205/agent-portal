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
    await fs.writeFile(path.join(dir, 'fake-kiro.mjs'), 'console.log(JSON.stringify({ key: process.env.KIRO_API_KEY, db: process.env.KIRO_TEST_DB_PATH, home: process.env.HOME, sentinel: process.env._PORTAL_IDC_TOKEN, args: process.argv.slice(2) }));\n');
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

  it('passes the chosen effort to kiro-cli, and the director defaults to low', async () => {
    const run = async (o: object) => (JSON.parse((await callTextModel('s', 'u', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', ...o })).trim().split('\n').pop()!) as { args: string[] }).args;
    const chosen = await run({ effort: 'medium' });
    assert.equal(chosen[chosen.indexOf('--effort') + 1], 'medium');
    const director = await run({ directorVision: true });
    assert.equal(director[director.indexOf('--effort') + 1], 'low');
    assert.ok(!(await run({})).includes('--effort'));
  });

  it('keeps the effort the person chose for the director and uses the time limit they set', async () => {
    const lines: string[] = [];
    const out = await callTextModel('s', 'u', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', directorVision: true, effort: 'xhigh', timeoutMs: 45 * 60_000, onProgress: t => lines.push(t) });
    const args = (JSON.parse(out.trim().split('\n').pop()!) as { args: string[] }).args;
    assert.equal(args[args.indexOf('--effort') + 1], 'xhigh');
    assert.match(lines[0], /limit 45 min/);
  });

  it('reports progress lines while kiro-cli works', async () => {
    const lines: string[] = [];
    await callTextModel('system', 'user', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', onProgress: t => lines.push(t) });
    assert.match(lines[0], /^Kiro CLI started with claude-sonnet-4\.5/);
    assert.ok(lines.some(l => l === 'Kiro CLI began returning its answer'));
    assert.match(lines[lines.length - 1], /^Kiro CLI finished after \d+ s \(exit 0, \d+ characters\)$/);
  });

  it('reads the stream-json events: thinking shows as progress, runFinished gives the answer', async () => {
    const fake = path.join(dir, 'fake-kiro-stream.mjs');
    await fs.writeFile(fake, [
      'const e = (u) => console.log(JSON.stringify({ type: "sessionUpdate", data: { update: u } }));',
      'console.log(JSON.stringify({ type: "runStarted", data: {} }));',
      'e({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Still writing the cat tail." } });',
      'e({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "he" } });',
      'console.log(JSON.stringify({ type: "runFinished", data: { status: "success", stopReason: "end_turn", finalText: "hello" } }));',
      '',
    ].join('\n'));
    const before = process.env.PORTAL_KIRO_FAKE;
    process.env.PORTAL_KIRO_FAKE = fake;
    try {
      const lines: string[] = [];
      const out = await callTextModel('system', 'user', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', onProgress: t => lines.push(t) });
      assert.equal(out, 'hello');
      assert.match(lines[lines.length - 1], /^Kiro CLI finished after \d+ s \(exit 0, 2 characters\)$/);
      assert.ok(lines.some(l => l === 'Kiro CLI began returning its answer'));
    } finally { process.env.PORTAL_KIRO_FAKE = before; }
  });

  it('runs an Identity Center sign-in with a private token copy and cleans it up', async () => {
    const { encrypt } = await import('../server/secrets.ts');
    const { config } = await import('../server/config.ts');
    const db = getDb();
    db.prepare('UPDATE engine_credentials SET is_default = 0 WHERE engine = ?').run('kiro');
    db.prepare(
      `INSERT INTO engine_credentials (id, user_id, engine, name, mode, secret_enc, extra_config, is_default, last4, created_at, updated_at)
       VALUES ('cred-idc-text', ?, 'kiro', 'Work SSO', 'identity_center', ?, ?, 1, 'oken', datetime('now'), datetime('now'))`,
    ).run(userId, encrypt('idc-access-token', config.secretKey), JSON.stringify({
      startUrl: 'https://example.awsapps.com/start', region: 'us-east-1', signedInAt: new Date().toISOString(),
      tokenExpiry: new Date(Date.now() + 3_600_000).toISOString(),
      selectedProfileArn: 'arn:aws:codewhisperer:us-east-1:111111111111:profile/ABC', selectedProfileName: 'p',
    }));
    const out = await callTextModel('system', 'user', { createdBy: userId, credentialId: 'cred-idc-text', model: 'claude-opus-5.5' });
    const seen = JSON.parse(out.trim().split('\n').pop()!) as { key?: string; db: string; home: string; sentinel?: string; args: string[] };
    assert.equal(seen.key, undefined);
    assert.equal(seen.sentinel, undefined);
    assert.match(seen.db, /portal-kiro-auth-/);
    assert.match(seen.home, /portal-kiro-text-/);
    assert.ok(seen.args.includes('claude-opus-5.5'));
    await assert.rejects(fs.access(seen.db));
    await assert.rejects(fs.access(seen.home));
  });
});
