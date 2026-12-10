import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createTestDb, createTestConfig } from './fixtures.ts';
import { setConfig, config } from '../server/config.ts';
import { getDb } from '../server/db.ts';
import { generateId, now } from '../server/util.ts';
import { getKnowledgeRepository } from '../server/repositories/knowledge.ts';
import { getAiAttachmentRepository } from '../server/repositories/ai-attachments.ts';
import { getSessionsRepository } from '../server/repositories/sessions.ts';
import { parseCitation, resolveCitation, parseEvidenceLines, formatEvidenceLines, EXCERPT_CHARS } from '../server/evidence.ts';
import type { ResolveContext } from '../server/evidence.ts';

const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();

const slug = 'proj';
const projectId = generateId();
let ctx: ResolveContext;
let sha = '';
let dataDir = '';

before(() => {
  setConfig(createTestConfig());
  dataDir = config.dataDir;
  createTestDb();
  getDb().exec('PRAGMA foreign_keys = OFF');
  const work = path.join(dataDir, 'projects', slug, 'repos', 'app');
  fs.mkdirSync(work, { recursive: true });
  git(work, 'init', '-b', 'main');
  fs.writeFileSync(path.join(work, 'a.txt'), `one\ntwo AKIAABCDEFGHIJKLMNOP\nthree\n${'x'.repeat(3000)}\n`);
  git(work, 'add', '-A');
  git(work, 'commit', '-m', 'init');
  sha = git(work, 'rev-parse', 'HEAD');
  ctx = { projectId, projectSlug: slug };
});
after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

describe('evidence', () => {
  it('parseCitation rejects unknown kinds, bad line ranges and agent-written person citations', () => {
    assert.throws(() => parseCitation({ kind: 'web' }, 'c1'), /c1/);
    assert.throws(() => parseCitation({ kind: 'repo', repo: 'app', path: 'a.txt', lines: [3, 2], commit: sha }, 'c2'), /c2\.lines/);
    assert.throws(() => parseCitation({ kind: 'repo', repo: 'app', path: 'a.txt', lines: [0, 2], commit: sha }, 'c3'), /c3\.lines/);
    const p = { kind: 'person', by: 'a', at: 't', statement: 's' };
    assert.throws(() => parseCitation(p, 'c4'), /c4/);
    assert.equal(parseCitation(p, 'c4', { allowPerson: true }).kind, 'person');
    assert.equal(parseCitation({ kind: 'run', command: 'ls' }, 'c5').kind, 'run');
  });

  it('repo citation returns the lines at that commit, capped at 1500 chars and scrubbed', async () => {
    const r = await resolveCitation({ kind: 'repo', repo: 'app', path: 'a.txt', lines: [2, 3], commit: sha }, ctx);
    assert.ok(r.ok);
    assert.equal(r.excerpt, 'two [aws key removed]\nthree');
    assert.match(r.hash, /^[0-9a-f]{64}$/);
    assert.equal(r.ref, `app@${sha}:a.txt:2-3`);
    const big = await resolveCitation({ kind: 'repo', repo: 'app', path: 'a.txt', lines: [4, 4], commit: sha }, ctx);
    assert.ok(big.ok);
    assert.equal(big.excerpt.length, EXCERPT_CHARS);
  });

  it('repo citation with a commit the clone lacks is source missing with "sync the repository"', async () => {
    const r = await resolveCitation({ kind: 'repo', repo: 'app', path: 'a.txt', lines: [1, 1], commit: 'deadbeefdeadbeef' }, ctx);
    assert.ok(!r.ok);
    assert.match(r.reason, /source missing.*sync the repository/);
  });

  it('repo citation with ../ or an absolute path is source missing', async () => {
    for (const p of ['../../etc/passwd', '/etc/passwd', 'x/../../a.txt']) {
      const r = await resolveCitation({ kind: 'repo', repo: 'app', path: p, lines: [1, 1], commit: sha }, ctx);
      assert.ok(!r.ok, p);
      assert.match(r.reason, /source missing/);
    }
  });

  it('doc citation resolves by id prefix in the staged name and section heading', async () => {
    const id = generateId();
    await getKnowledgeRepository().createDoc({ id, project_id: projectId, name: 'design.md', original_name: 'design.md', mime_type: 'text/markdown', size_bytes: 10, status: 'ready', uploaded_by: null, created_at: now() });
    const dir = path.join(dataDir, 'projects', slug, 'docs', 'md');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.md`), '# A\nintro\n\n## Costs\nNAT is 40%\n');
    const r = await resolveCitation({ kind: 'doc', doc: `design-${id.slice(0, 6)}.md`, section: 'costs' }, ctx);
    assert.ok(r.ok);
    assert.match(r.excerpt, /NAT is 40%/);
    assert.equal(r.ref, `doc:${id}#costs`);
    const dirId = generateId();
    await getKnowledgeRepository().createDoc({ id: dirId, project_id: projectId, name: 'bad.md', original_name: 'bad.md', mime_type: 'text/markdown', size_bytes: 1, status: 'ready', uploaded_by: null, created_at: now() });
    fs.mkdirSync(path.join(dir, `${dirId}.md`)); // exists but cannot be read as a file
    const unread = await resolveCitation({ kind: 'doc', doc: `bad-${dirId.slice(0, 6)}.md`, section: 'x' }, ctx);
    assert.ok(!unread.ok);
    assert.match(unread.reason, /source missing/);
    const none = await resolveCitation({ kind: 'doc', doc: `design-${id.slice(0, 6)}.md`, section: 'Nope' }, ctx);
    assert.ok(!none.ok);
    assert.match(none.reason, /source missing/);
  });

  it('attachment citation returns converted text lines', async () => {
    const file = path.join(dataDir, 'notes.md');
    fs.writeFileSync(file, 'l1\nl2\nl3\n');
    const id = generateId();
    await getAiAttachmentRepository().create({ id, project_id: projectId, filename: 'notes.md', original_name: 'notes.md', mime_type: 'text/markdown', size: 9, kind: 'document', file_path: file, parent_kind: null, parent_id: null, uploaded_by: null, created_at: now() });
    const r = await resolveCitation({ kind: 'attachment', name: 'notes.md', lines: [2, 3] }, { ...ctx, attachmentIds: [id] });
    assert.ok(r.ok);
    assert.equal(r.excerpt, 'l2\nl3');
    const badFile = path.join(dataDir, 'broken.pdf');
    fs.writeFileSync(badFile, 'not a pdf');
    const bid = generateId();
    await getAiAttachmentRepository().create({ id: bid, project_id: projectId, filename: 'broken.pdf', original_name: 'broken.pdf', mime_type: 'application/pdf', size: 9, kind: 'document', file_path: badFile, parent_kind: null, parent_id: null, uploaded_by: null, created_at: now() });
    const broken = await resolveCitation({ kind: 'attachment', name: 'broken.pdf', lines: [1, 1] }, { ...ctx, attachmentIds: [bid] });
    assert.ok(!broken.ok);
    assert.match(broken.reason, /source missing/);
    const no = await resolveCitation({ kind: 'attachment', name: 'other.md', lines: [1, 1] }, { ...ctx, attachmentIds: [id] });
    assert.ok(!no.ok);
  });

  it('run citation pairs interleaved calls of one tool by toolCallId', async () => {
    const repo = getSessionsRepository();
    const wid = generateId();
    const runId = generateId();
    getDb().prepare(`INSERT INTO p6_workflows (id, project_id, goal, status, engine, trust_tools, repo_ids, iteration_count, max_iterations, kind, created_at, updated_at) VALUES (?,?,'g','done','demo',0,'[]',1,1,'chat',?,?)`).run(wid, projectId, now(), now());
    await repo.createRun({ id: runId, workflow_id: wid, status: 'done', started_at: now(), finished_at: now(), cost_usd: 0, input_tokens: 0, output_tokens: 0, created_at: now() });
    const add = (type: string, payload: object) => repo.appendRunEvent(runId, type, JSON.stringify(payload), now());
    await add('tool-start', { toolCallId: 'a', toolName: 'bash', toolInput: JSON.stringify({ command: 'echo A' }) });
    await add('tool-start', { toolCallId: 'b', toolName: 'bash', toolInput: JSON.stringify({ command: 'echo B' }) });
    await add('tool-end', { toolCallId: 'b', toolName: 'bash', output: 'out-B' });
    await add('tool-end', { toolCallId: 'a', toolName: 'bash', output: 'out-A' });
    const r = await resolveCitation({ kind: 'run', command: 'echo A' }, { ...ctx, runId });
    assert.ok(r.ok);
    assert.match(r.excerpt, /out-A/);
    assert.doesNotMatch(r.excerpt, /out-B/);
  });

  it('run citation pairs the command with the next tool-end of the same tool', async () => {
    const repo = getSessionsRepository();
    const wid = generateId();
    const runId = generateId();
    getDb().prepare(`INSERT INTO p6_workflows (id, project_id, goal, status, engine, trust_tools, repo_ids, iteration_count, max_iterations, kind, created_at, updated_at) VALUES (?,?,'g','done','demo',0,'[]',1,1,'chat',?,?)`).run(wid, projectId, now(), now());
    await repo.createRun({ id: runId, workflow_id: wid, status: 'done', started_at: now(), finished_at: now(), cost_usd: 0, input_tokens: 0, output_tokens: 0, created_at: now() });
    const add = (type: string, payload: object) => repo.appendRunEvent(runId, type, JSON.stringify(payload), now());
    await add('tool-start', { toolName: 'bash', toolInput: JSON.stringify({ command: 'aws s3 ls' }) });
    await add('tool-start', { toolName: 'read', toolInput: '{}' });
    await add('tool-end', { toolName: 'read', output: 'wrong' });
    const end = await add('tool-end', { toolName: 'bash', output: 'bucket-a' });
    const r = await resolveCitation({ kind: 'run', command: 'aws s3 ls' }, { ...ctx, runId });
    assert.ok(r.ok);
    assert.match(r.excerpt, /aws s3 ls/);
    assert.match(r.excerpt, /bucket-a/);
    assert.doesNotMatch(r.excerpt, /wrong/);
    assert.equal(r.ref, `run:${runId}#${end.id}`);
    const partial = await resolveCitation({ kind: 'run', command: 'aws s3' }, { ...ctx, runId });
    assert.ok(!partial.ok);
    assert.match(partial.reason, /source missing/);
    const none = await resolveCitation({ kind: 'run', command: 'aws ec2 describe-vpcs' }, { ...ctx, runId });
    assert.ok(!none.ok);
    assert.match(none.reason, /source missing/);
  });

  it('I2: without call ids, overlapping calls of one tool or a repeated command are "ambiguous", never paired with the wrong output', async () => {
    const repo = getSessionsRepository();
    const newRun = async () => {
      const wid = generateId(), runId = generateId();
      getDb().prepare(`INSERT INTO p6_workflows (id, project_id, goal, status, engine, trust_tools, repo_ids, iteration_count, max_iterations, kind, created_at, updated_at) VALUES (?,?,'g','done','demo',0,'[]',1,1,'chat',?,?)`).run(wid, projectId, now(), now());
      await repo.createRun({ id: runId, workflow_id: wid, status: 'done', started_at: now(), finished_at: now(), cost_usd: 0, input_tokens: 0, output_tokens: 0, created_at: now() });
      return { runId, add: (type: string, payload: object) => repo.appendRunEvent(runId, type, JSON.stringify(payload), now()) };
    };
    // Claude Code runs read-only Bash calls in parallel: start(A), start(B), end(A), end(B), with no call ids.
    const a = await newRun();
    await a.add('tool-start', { toolName: 'Bash', toolInput: { command: 'echo A' } });
    await a.add('tool-start', { toolName: 'Bash', toolInput: { command: 'echo B' } });
    await a.add('tool-end', { toolName: 'Bash', output: 'out-A' });
    await a.add('tool-end', { toolName: 'Bash', output: 'out-B' });
    for (const command of ['echo A', 'echo B']) {
      const r = await resolveCitation({ kind: 'run', command }, { ...ctx, runId: a.runId });
      assert.ok(!r.ok);
      assert.equal(r.reason, 'source missing: ambiguous: several calls overlap');
    }
    // The same command run twice: which output is meant cannot be told.
    const b = await newRun();
    for (const out of ['first', 'second']) {
      await b.add('tool-start', { toolName: 'Bash', toolInput: { command: 'date' } });
      await b.add('tool-end', { toolName: 'Bash', output: out });
    }
    const twice = await resolveCitation({ kind: 'run', command: 'date' }, { ...ctx, runId: b.runId });
    assert.ok(!twice.ok);
    assert.match(twice.reason, /ambiguous/);
    // One call, overlapped only by another tool, still resolves.
    const c = await newRun();
    await c.add('tool-start', { toolName: 'Bash', toolInput: { command: 'ls' } });
    await c.add('tool-start', { toolName: 'Read', toolInput: {} });
    await c.add('tool-end', { toolName: 'Read', output: 'file' });
    await c.add('tool-end', { toolName: 'Bash', output: 'listing' });
    const one = await resolveCitation({ kind: 'run', command: 'ls' }, { ...ctx, runId: c.runId });
    assert.ok(one.ok && /listing/.test(one.excerpt));
  });

  it('I4: the short evidence form parses to citations and back, and rejects person lines and bad lines', () => {
    const text = 'repo: infra/main.tf:10-20 @ 3f2a1c9\n\ndoc: design-1a2b3c.md # Deployment\nattachment: plan v2.pdf:5\nrun: aws sts get-caller-identity\nrepo: My API/src/a:b.ts:3-4 @ abcdef0';
    const cites = parseEvidenceLines(text);
    assert.deepEqual(cites, [
      { kind: 'repo', repo: 'infra', path: 'main.tf', lines: [10, 20], commit: '3f2a1c9' },
      { kind: 'doc', doc: 'design-1a2b3c.md', section: 'Deployment' },
      { kind: 'attachment', name: 'plan v2.pdf', lines: [5, 5] },
      { kind: 'run', command: 'aws sts get-caller-identity' },
      { kind: 'repo', repo: 'My API', path: 'src/a:b.ts', lines: [3, 4], commit: 'abcdef0' },
    ]);
    assert.deepEqual(parseEvidenceLines(formatEvidenceLines(cites)), cites);
    assert.deepEqual(parseEvidenceLines(''), []);
    assert.throws(() => parseEvidenceLines('person: I checked it'), /line 1: a person's statement is recorded with Sign off/);
    assert.throws(() => parseEvidenceLines('repo: main.tf:1-2'), /line 1 must look like/);
    assert.throws(() => parseEvidenceLines('run: ls\nrepo: infra/main.tf:1-2 @ nothex'), /line 2.commit must be a git commit hash/);
  });
});
