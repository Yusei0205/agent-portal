import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs, readFileSync } from 'node:fs';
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

  it('tells the model to answer in its reply without tools, since none is trusted', async () => {
    const echo = path.join(dir, 'echo-kiro.mjs');
    await fs.writeFile(echo, "let s = ''; process.stdin.on('data', d => { s += d; }).on('end', () => console.log(JSON.stringify({ prompt: s })));\n");
    process.env.PORTAL_KIRO_FAKE = echo;
    try {
      const out = await callTextModel('Write the script', 'brief', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5' });
      const { prompt } = JSON.parse(out.trim().split('\n').pop()!) as { prompt: string };
      assert.match(prompt, /^Write the script\n\nbrief/);
      assert.match(prompt, /Do not use tools, write files or ask questions\.\n$/);
    } finally { process.env.PORTAL_KIRO_FAKE = path.join(dir, 'fake-kiro.mjs'); }
  });

  it('fails with the reason when Kiro finishes with no answer, and reads the answer from chunks when finalText is empty', async () => {
    const fake = path.join(dir, 'events-kiro.mjs');
    const run = async (events: object[]) => {
      await fs.writeFile(fake, `process.stdin.resume().on('end', () => { for (const e of ${JSON.stringify(events)}) console.log(JSON.stringify(e)); });\n`);
      process.env.PORTAL_KIRO_FAKE = fake;
      return callTextModel('s', 'u', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5' });
    };
    const thought = { type: 'sessionUpdate', data: { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'drafting the whole script here…' } } } };
    try {
      await assert.rejects(run([thought, { type: 'runFinished', data: { status: 'success', stopReason: 'max_tokens', finalText: '' } }]),
        /no answer \(31 characters of working notes\): the model used up its output budget while reasoning\. Lower the effort/);
      await assert.rejects(run([{ type: 'runFinished', data: { status: 'success', stopReason: 'end_turn', finalText: '' } }]), /no answer .*stop reason: end_turn/);
      const chunk = { type: 'sessionUpdate', data: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'the script' } } } };
      assert.equal(await run([chunk, { type: 'runFinished', data: { status: 'success', stopReason: 'end_turn', finalText: '' } }]), 'the script');
    } finally { process.env.PORTAL_KIRO_FAKE = path.join(dir, 'fake-kiro.mjs'); }
  });

  it('Cancel stops kiro-cli at once instead of leaving it running until it finishes', async () => {
    const slow = path.join(dir, 'slow-kiro.mjs'), pidFile = path.join(dir, 'slow.pid');
    await fs.writeFile(slow, `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);\n`.replace("require('node:fs')", "(await import('node:fs'))"));
    process.env.PORTAL_KIRO_FAKE = slow;
    try {
      const stop = new AbortController();
      const lines: string[] = [];
      const call = callTextModel('s', 'u', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', signal: stop.signal, onProgress: t => lines.push(t) });
      for (let i = 0; i < 100 && !(await fs.stat(pidFile).catch(() => null)); i++) await new Promise(r => setTimeout(r, 50));
      const pid = Number(await fs.readFile(pidFile, 'utf8'));
      const started = Date.now();
      stop.abort(new Error('Cancelled by the person'));
      await assert.rejects(call, /Cancelled by the person/);
      assert.ok(Date.now() - started < 2000, 'the call ends right away');
      await new Promise(r => setTimeout(r, 200));
      assert.throws(() => process.kill(pid, 0), 'the kiro-cli process is gone');
      assert.ok(lines.includes('Cancelled: Kiro CLI stopped'));
    } finally { process.env.PORTAL_KIRO_FAKE = path.join(dir, 'fake-kiro.mjs'); }
  });

  it('stops a runaway: many working notes and no reply end the call early, with the process stopped', async () => {
    const fake = path.join(dir, 'runaway-kiro.mjs'), pidFile = path.join(dir, 'runaway.pid');
    const thought = JSON.stringify({ type: 'sessionUpdate', data: { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'def frame(t, w, h): ...'.padEnd(40, '.') } } } });
    await fs.writeFile(fake, `(await import('node:fs')).writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => console.log(${JSON.stringify(thought)}), 5);\n`);
    process.env.PORTAL_KIRO_FAKE = fake;
    try {
      const started = Date.now();
      await assert.rejects(callTextModel('s', 'u', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', runawayNotes: 200 }),
        (e: Error) => e.name === 'KiroRunawayError' && /no answer: \d+ characters of working notes and none of the reply/.test(e.message));
      assert.ok(Date.now() - started < 5000);
      await new Promise(r => setTimeout(r, 200));
      assert.throws(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0), 'the kiro-cli process is gone');
    } finally { process.env.PORTAL_KIRO_FAKE = path.join(dir, 'fake-kiro.mjs'); }
  });

  it('file mode: Kiro writes the answer to a file in a fenced temp folder, the file is returned and the folder deleted', async () => {
    const fake = path.join(dir, 'writer-kiro.mjs'), seenFile = path.join(dir, 'writer-seen.json');
    // Records where it ran, its arguments and its agent; streams long notes and a tool call (not a runaway); writes the file.
    await fs.writeFile(fake, `import fs from 'node:fs'; import path from 'node:path';
let prompt = ''; process.stdin.on('data', d => { prompt += d; }).on('end', () => {
  const cwd = process.cwd();
  const agent = JSON.parse(fs.readFileSync(path.join(cwd, '.kiro/agents/portal-writer.json'), 'utf8'));
  fs.writeFileSync(${JSON.stringify(seenFile)}, JSON.stringify({ cwd, args: process.argv.slice(2), agent, prompt }));
  const ev = (u) => console.log(JSON.stringify({ type: 'sessionUpdate', data: { update: u } }));
  for (let i = 0; i < 10; i++) ev({ sessionUpdate: 'agent_thought_chunk', content: { text: 'x'.repeat(100) } });
  ev({ sessionUpdate: 'tool_call', title: 'Write File', rawInput: { path: './video.py' } });
  for (let i = 0; i < 10; i++) ev({ sessionUpdate: 'agent_thought_chunk', content: { text: 'x'.repeat(100) } });
  fs.writeFileSync(path.join(cwd, 'video.py'), 'def frame(t, w, h):\\n    pass\\n');
  console.log(JSON.stringify({ type: 'runFinished', data: { status: 'success', stopReason: 'end_turn', finalText: 'done' } }));
});
`);
    process.env.PORTAL_KIRO_FAKE = fake;
    try {
      const lines: string[] = [];
      const out = await callTextModel('Write the script', 'brief', { createdBy: userId, credentialId, model: 'claude-sonnet-4.5', kiroOutputFile: 'video.py', runawayNotes: 1000, onProgress: t => lines.push(t) });
      assert.equal(out, 'def frame(t, w, h):\n    pass', 'the file is the answer, not the reply "done"');
      const seen = JSON.parse(await fs.readFile(seenFile, 'utf8')) as { cwd: string; args: string[]; agent: any; prompt: string };
      assert.ok(seen.args.includes('--agent') && seen.args[seen.args.indexOf('--agent') + 1] === 'portal-writer' && seen.args.includes('--trust-workspace'));
      assert.ok(!seen.args.some(a => a.startsWith('--trust-tools') || a === '--trust-all-tools' || a === '-a'), 'no tool is trusted beyond the agent');
      assert.deepEqual(seen.agent.tools, ['fs_write'], 'file writing is the only tool');
      assert.deepEqual(seen.agent.toolsSettings.fs_write.allowedPaths, [path.join(seen.cwd, '**')], 'fenced to its own folder');
      assert.match(path.basename(seen.cwd), /^portal-kiro-write-/);
      assert.match(seen.prompt, /write the complete output to \.\/video\.py with your write tool/);
      assert.ok(lines.includes('Kiro CLI is writing video.py'), 'notes after the tool call are not a runaway');
      assert.equal(await fs.stat(seen.cwd).catch(() => null), null, 'the folder is deleted');
      await assert.rejects(callTextModel('s', 'u', { createdBy: userId, credentialId, kiroOutputFile: '../escape.py' }), /plain file name/);
    } finally { process.env.PORTAL_KIRO_FAKE = path.join(dir, 'fake-kiro.mjs'); }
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
