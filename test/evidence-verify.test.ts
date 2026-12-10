import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createTestDb, createTestConfig } from './fixtures.ts';
import { setConfig, config } from '../server/config.ts';
import { getDb } from '../server/db.ts';
import { getSetting, setSetting } from '../server/settings.ts';
import { generateId } from '../server/util.ts';
import { setAssistantGenerationForTest } from '../server/assistant/provider.ts';
import { verifyClaims, checkStale, setVerifierModelForTest, DEFAULT_MONTHLY_CAP } from '../server/evidence-verify.ts';
import type { Claim } from '../server/evidence-verify.ts';
import type { Citation, ResolveContext } from '../server/evidence.ts';

const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();

const slug = 'proj';
const projectId = generateId();
const userId = 'u1';
let ctx: ResolveContext & { userId: string };
let work = '';
let cite: Extract<Citation, { kind: 'repo' }>;
let dataDir = '';
let calls: string[] = [];
let reply = '{}';
const model = { engine: 'claude-code' as const, credentialId: null, model: 'haiku-x', label: 'x' };

before(() => {
  setConfig(createTestConfig());
  dataDir = config.dataDir;
  createTestDb();
  getDb().exec('PRAGMA foreign_keys = OFF');
  work = path.join(dataDir, 'projects', slug, 'repos', 'app');
  fs.mkdirSync(work, { recursive: true });
  git(work, 'init', '-b', 'main');
  fs.writeFileSync(path.join(work, 'a.txt'), 'one\ntwo\nthree\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-m', 'init');
  cite = { kind: 'repo', repo: 'app', path: 'a.txt', lines: [1, 2], commit: git(work, 'rev-parse', 'HEAD') };
  ctx = { projectId, projectSlug: slug, userId };
});
after(() => { setAssistantGenerationForTest(null); setVerifierModelForTest(null); fs.rmSync(dataDir, { recursive: true, force: true }); });
beforeEach(async () => {
  calls = []; reply = '{}';
  setVerifierModelForTest(model);
  setAssistantGenerationForTest(async (_s, user) => { calls.push(user); return reply; });
  await setSetting(getDb(), `evidence.calls.${projectId}.${new Date().toISOString().slice(0, 7)}`, '0');
});

const claim = (id: string, citations: Citation[] = [cite]): Claim => ({ id, text: `text ${id}`, citations });

describe('verifyClaims', () => {
  it('claims with no citations are "no citation" and missing sources are "source missing", neither reaches the model', async () => {
    reply = '{"c3":{"status":"supported","reason":"ok"}}';
    const gone: Citation = { ...cite, path: 'nope.txt' };
    const r = await verifyClaims([claim('c1', []), claim('c2', [gone]), claim('c3')], ctx);
    assert.equal(r.c1.status, 'no citation');
    assert.equal(r.c2.status, 'source missing');
    assert.equal(r.c3.status, 'supported');
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('c3') && !calls[0].includes('Claim c1') && !calls[0].includes('Claim c2'));
  });
  it('one model call for up to 40 claims, two for 41', async () => {
    await verifyClaims(Array.from({ length: 40 }, (_, i) => claim('k' + i)), ctx);
    assert.equal(calls.length, 1);
    await verifyClaims(Array.from({ length: 41 }, (_, i) => claim('m' + i)), ctx);
    assert.equal(calls.length, 3);
  });
  it('maps the JSON reply to statuses', async () => {
    reply = 'Here: {"c1":{"status":"supported","reason":"yes"},"c2":{"status":"partly","reason":"half"}}';
    const r = await verifyClaims([claim('c1'), claim('c2')], ctx);
    assert.deepEqual([r.c1.status, r.c1.reason, r.c2.status], ['supported', 'yes', 'partly']);
    assert.equal(r.c1.sources.length, 1);
  });
  it('bad replies leave claims "not verified"', async () => {
    for (const bad of ['no json', '{"c1":{"status":"great","reason":"x"}}', '{"c9":{"status":"supported","reason":"x"}}', '[1]']) {
      reply = bad;
      const r = await verifyClaims([claim('c1')], ctx);
      assert.equal(r.c1.status, 'not verified', bad);
    }
  });
  it('unchanged claim with the same key is not sent again', async () => {
    reply = '{"c1":{"status":"supported","reason":"yes"}}';
    const first = await verifyClaims([claim('c1')], ctx);
    const again = await verifyClaims([claim('c1')], { ...ctx, previous: first });
    assert.equal(calls.length, 1);
    assert.equal(again.c1.status, 'supported');
  });
  it('no subscription gives "not verified" with the reason', async () => {
    setVerifierModelForTest(null);
    const r = await verifyClaims([claim('c1')], { ...ctx, userId: 'nobody' });
    assert.equal(r.c1.status, 'not verified');
    assert.equal(r.c1.reason, 'No Claude or Codex subscription sign-in');
    assert.equal(calls.length, 0);
  });
  it('a model selection failure keeps the other results and leaves the rest "not verified"', async () => {
    setVerifierModelForTest(new Error('catalogue down'));
    const r = await verifyClaims([claim('c1', []), claim('c2')], ctx);
    assert.equal(r.c1.status, 'no citation');
    assert.equal(r.c2.status, 'not verified');
    assert.match(r.c2.reason, /catalogue down/);
    assert.equal(calls.length, 0);
  });
  it('over the monthly cap gives "not verified" and no model call', async () => {
    await setSetting(getDb(), `evidence.calls.${projectId}.${new Date().toISOString().slice(0, 7)}`, String(DEFAULT_MONTHLY_CAP));
    const r = await verifyClaims([claim('c1')], ctx);
    assert.equal(r.c1.status, 'not verified');
    assert.equal(r.c1.reason, 'Monthly verification limit reached (200)');
    assert.equal(calls.length, 0);
  });
  it('increments the counter and records one usage row per call', async () => {
    reply = '{"c1":{"status":"supported","reason":"yes"}}';
    await verifyClaims([claim('c1')], ctx);
    assert.equal(getSetting(getDb(), `evidence.calls.${projectId}.${new Date().toISOString().slice(0, 7)}`), '1');
    const rows = (getDb().prepare('SELECT * FROM budget_usage WHERE project_id = ? AND provider = ?').all(projectId, 'verifier')) as Array<{ cost_usd: number; model: string }>;
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].cost_usd, 0);
    assert.equal(rows[0].model, 'haiku-x');
  });
});

describe('checkStale', () => {
  it('marks stale when the source changed, without a model call', async () => {
    reply = '{"c1":{"status":"supported","reason":"yes"}}';
    const r = await verifyClaims([claim('c1')], ctx);
    assert.equal((await checkStale(r.c1, [cite], ctx)).status, 'supported');
    fs.writeFileSync(path.join(work, 'a.txt'), 'x\n');
    git(work, 'commit', '-am', 'edit');
    const gone: Citation = { ...cite, path: 'nope.txt' };
    assert.equal((await checkStale(r.c1, [gone], ctx)).status, 'stale');
    assert.equal(calls.length, 1);
  });
  it('marks a repo citation stale when the clone\'s head changed the cited lines or removed the path, without a model call', async () => {
    fs.writeFileSync(path.join(work, 'b.txt'), 'p\nq\nr\n');
    git(work, 'add', 'b.txt');
    git(work, 'commit', '-m', 'add b');
    const b: Citation = { ...cite, path: 'b.txt', lines: [1, 2], commit: git(work, 'rev-parse', 'HEAD') };
    reply = '{"c1":{"status":"supported","reason":"yes"}}';
    const r = await verifyClaims([claim('c1', [b])], ctx);
    const before = calls.length;
    assert.equal((await checkStale(r.c1, [b], ctx)).status, 'supported');
    fs.appendFileSync(path.join(work, 'b.txt'), 's\n'); // outside the cited lines
    git(work, 'commit', '-am', 'append');
    assert.equal((await checkStale(r.c1, [b], ctx)).status, 'supported');
    fs.writeFileSync(path.join(work, 'b.txt'), 'changed\nq\n');
    git(work, 'commit', '-am', 'edit cited line');
    assert.equal((await checkStale(r.c1, [b], ctx)).status, 'stale');
    git(work, 'rm', '-q', 'b.txt');
    git(work, 'commit', '-m', 'remove');
    assert.equal((await checkStale(r.c1, [b], ctx)).status, 'stale');
    assert.equal(calls.length, before);
  });
  it('marks stale when a source resolves but its excerpt hash differs, without a model call', async () => {
    reply = '{"c1":{"status":"supported","reason":"yes"}}';
    const r = await verifyClaims([claim('c1')], ctx);
    const changed = { ...r.c1, sources: [{ ...r.c1.sources[0], hash: 'f'.repeat(64) }] };
    assert.equal((await checkStale(changed, [cite], ctx)).status, 'stale');
    assert.equal(calls.length, 1);
  });
});
