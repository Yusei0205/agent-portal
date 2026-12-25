import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { analyzeRepository, generateChecklist } from '../server/project-checklist-analysis.ts';
import type { Checklist } from '../server/project-checklist-analysis.ts';
import { readChecklist, writeChecklist, ChecklistConflict } from '../server/repositories/project-checklists.ts';
import { config } from '../server/config.ts';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { execFileSync } from 'node:child_process';
import { setAssistantGenerationForTest } from '../server/assistant/provider.ts';
import { setVerifierModelForTest } from '../server/evidence-verify.ts';
import { repoRefDir } from '../server/repos.ts';

type Json = Record<string, any>;
describe('project deployment and security checklists', () => {
  let baseUrl: string, cookie: string, projectId: string, slug: string, repoId: string, root: string;
  let viewerCookie: string, outsiderCookie: string, editorCookie: string;
  const url = () => `/api/projects/${projectId}/checklists`;
  const get = async () => (await fetchJson(baseUrl, url(), { cookie })).body as { checklist: Checklist };
  const generate = (revision: number) => fetchJson(baseUrl, `${url()}/generate`, { cookie, method: 'POST', body: { revision } });
  const save = (doc: Checklist) => fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: doc });
  before(async () => {
    ({ baseUrl } = await createTestServer());
    cookie = (await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'check-admin@example.com', name: 'Admin', password: 'password1234', provider: 'demo' } })).cookie!;
    const p = (await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Checklist polyglot' } })).body as Json;
    projectId = p.project.id; slug = p.project.slug;
    const repo = (await fetchJson(baseUrl, `/api/projects/${projectId}/repos`, { cookie, body: { name: 'service', url: 'https://github.com/example/service.git', provider: 'github' } })).body as Json;
    repoId = repo.repo.id;
    const { getGitReposRepository } = await import('../server/repositories/git-repos.ts');
    await getGitReposRepository().updateStatus(repoId, 'ready');
    root = path.join(config.dataDir, 'projects', slug, 'repos', 'service');
    await fs.mkdir(path.join(root, 'infra'), { recursive: true });
    await Promise.all([
      fs.writeFile(path.join(root, 'main.py'), 'import os\nurl = os.getenv("DATABASE_URL")\nprint("hello")'),
      fs.writeFile(path.join(root, 'main.go'), 'package main'),
      fs.writeFile(path.join(root, 'app.cs'), 'class App {}'),
      fs.writeFile(path.join(root, 'unknown.xyz'), 'arbitrary language'),
      fs.writeFile(path.join(root, 'infra', 'main.tf'), 'resource "aws_s3_bucket" "assets" {}\nresource "azurerm_storage_account" "archive" {}\nresource "google_storage_bucket" "backup" {}'),
      fs.mkdir(path.join(root, '.github', 'workflows'), { recursive: true }).then(() => fs.writeFile(path.join(root, '.github', 'workflows', 'deploy.yml'), 'on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: npx cdk deploy --all')),
      fs.writeFile(path.join(root, '.env'), 'DO_NOT_EXPORT=super-secret-value\nAWS_ACCESS_KEY_ID=secret'),
    ]);
    for (const [role, email] of [['viewer', 'check-view@example.com'], ['outsider', 'check-out@example.com'], ['editor', 'check-edit@example.com']]) {
      const r = await fetchJson(baseUrl, '/api/users', { cookie, body: { email, name: role, password: 'password1234', isAdmin: false } });
      const userId = (r.body as Json).user.id;
      const userCookie = (await fetchJson(baseUrl, '/api/auth/login', { body: { email, password: 'password1234' } })).cookie!;
      if (role === 'viewer') viewerCookie = userCookie;
      if (role === 'outsider') outsiderCookie = userCookie;
      if (role === 'editor') editorCookie = userCookie;
      if (role !== 'outsider') {
        const added = await fetchJson(baseUrl, `/api/projects/${projectId}/members`, { cookie, body: { userId, role } });
        assert.equal(added.status, 201, JSON.stringify(added.body));
      }
    }
  });
  after(cleanup);

  it('analyzes multiple languages, infrastructure and providers without exposing secrets', async () => {
    assert.equal((await get()).checklist, null);
    const result = await generate(0);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const doc = (result.body as Json).checklist as Checklist;
    assert.deepEqual(doc.analysis[0].languages, ['C#', 'Go', 'Python']);
    assert.deepEqual(doc.targets.map((t) => t.provider).sort(), ['aws', 'azure', 'gcp']);
    assert.ok(doc.items.some((i) => i.kind === 'deployment' && i.resource === 'aws_s3_bucket.assets'));
    assert.ok(doc.items.some((i) => i.kind === 'security' && i.evidence.includes('service/infra/main.tf:2')));
    assert.ok(doc.items.every((i) => i.status === 'pending'));
    assert.ok(doc.items.some((i) => i.requirement.includes('DATABASE_URL') && i.evidence.includes('service/main.py:2')));
    assert.doesNotMatch(JSON.stringify(doc), /super-secret-value|AWS_ACCESS_KEY_ID|DO_NOT_EXPORT/);
    assert.equal(doc.analysis[0].files, 7);
  });

  it('saves categories, resources, requirements, evidence, custom providers and review status', async () => {
    const doc = (await get()).checklist;
    const row = doc.items[0];
    Object.assign(row, { category: 'Release', resource: 'Production runtime', requirement: 'Run migration before release', evidence: ['service/main.py:1', 'https://example.com/review'], status: 'approved', notes: 'Reviewed by operations' });
    doc.targets.push({ id: 'custom-service', provider: 'custom', name: 'External queue' });
    doc.items.push({ ...row, id: 'manual', status: 'pending', targetId: 'custom-service', kind: 'security', requirement: 'Rotate service credential' });
    const r = await fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: { ...doc, signOff: [{ itemId: row.id, statement: 'Checked by hand' }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const stored = (await get()).checklist;
    assert.equal(stored.items[0].status, 'approved');
    assert.equal(stored.items[0].signedOff?.statement, 'Checked by hand');
    assert.ok(stored.items[0].reviewedBy);
    assert.ok(stored.items[0].reviewedAt);
    assert.equal(stored.items.at(-1)?.targetId, 'custom-service');
  });

  it('regenerates with new findings while preserving edits, reviews, manual rows and deletions', async () => {
    let doc = (await get()).checklist;
    const preserved = structuredClone(doc.items[0]);
    const removed = doc.items[1].id;
    doc.items.splice(1, 1);
    assert.equal((await save(doc)).status, 200);
    doc = (await get()).checklist;
    await fs.appendFile(path.join(root, 'infra', 'main.tf'), '\nresource "aws_sqs_queue" "jobs" {}');
    assert.equal((await generate(doc.revision)).status, 200);
    const next = (await get()).checklist;
    assert.deepEqual(next.items.find((i) => i.id === preserved.id), preserved);
    assert.ok(next.items.some((i) => i.id === 'manual'));
    assert.ok(!next.items.some((i) => i.id === removed));
    assert.ok(next.suppressed.includes(removed));
    assert.ok(next.items.some((i) => i.resource === 'aws_sqs_queue.jobs'));
    assert.ok(next.items.some((i) => i.targetId === 'custom-service' && i.requirement.includes('service owner')));
    const count = next.items.length;
    assert.equal((await generate(next.revision)).status, 200);
    assert.equal((await get()).checklist.items.length, count);
  });

  it('rejects stale saves, stale generation and competing storage writes', async () => {
    const doc = (await get()).checklist;
    assert.equal((await save(doc)).status, 200);
    assert.equal((await save(doc)).status, 409);
    assert.equal((await generate(doc.revision)).status, 409);
    const current = await readChecklist(projectId);
    assert.ok(current);
    const next = { ...current, revision: current.revision + 1 };
    await writeChecklist(projectId, current, next);
    await assert.rejects(writeChecklist(projectId, current, next), ChecklistConflict);
  });

  it('lets a scan go on when only the portal rewrote the checklist since the page was loaded', async () => {
    const seen = (await get()).checklist.revision;
    assert.equal((await generate(seen)).status, 200);
    assert.equal((await generate(seen)).status, 200);
  });

  it('exports saved JSON and Markdown with evidence, provider and review information', async () => {
    const json = await fetchJson(baseUrl, `${url()}/export?format=json`, { cookie });
    assert.equal(json.status, 200);
    assert.ok(json.headers.get('content-disposition')?.includes('checklists.json'));
    assert.equal((json.body as Checklist).items[0].status, 'approved');
    const markdown = await fetchJson(baseUrl, `${url()}/export?format=markdown`, { cookie });
    assert.equal(markdown.status, 200);
    assert.match(String(markdown.body), /# Deployment and security checklist/);
    assert.match(String(markdown.body), /\[x\] Release/);
    assert.match(String(markdown.body), /service\/main.py:1/);
    assert.match(String(markdown.body), /External queue \/ custom/);
    assert.doesNotMatch(String(markdown.body), /super-secret-value/);
    assert.equal((await fetchJson(baseUrl, `${url()}/export?format=html`, { cookie })).status, 400);
  });

  it('enforces project isolation and viewer/editor permissions for all endpoints', async () => {
    const doc = (await get()).checklist;
    for (const route of [url(), `${url()}/export?format=json`]) {
      assert.equal((await fetchJson(baseUrl, route)).status, 401);
      assert.equal((await fetchJson(baseUrl, route, { cookie: outsiderCookie })).status, 404);
      assert.equal((await fetchJson(baseUrl, route, { cookie: viewerCookie })).status, 200);
    }
    for (const [route, method, body] of [[url(), 'PUT', doc], [`${url()}/generate`, 'POST', { revision: doc.revision }]] as const) {
      assert.equal((await fetchJson(baseUrl, route, { method, body, cookie: viewerCookie })).status, 403);
      assert.equal((await fetchJson(baseUrl, route, { method, body, cookie: outsiderCookie })).status, 404);
      assert.equal((await fetchJson(baseUrl, route, { method, body })).status, 401);
    }
    assert.equal((await fetchJson(baseUrl, url(), { method: 'PUT', body: doc, cookie: editorCookie })).status, 200);
    const other = (await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Isolated checklist' } })).body as Json;
    assert.equal(((await fetchJson(baseUrl, `/api/projects/${other.project.id}/checklists`, { cookie })).body as Json).checklist, null);
  });

  it('rejects malformed documents without changing saved reviews', async () => {
    const doc = (await get()).checklist;
    const bad = [
      { ...doc, targets: [{ id: 'bad', provider: 'invalid', name: 'Bad' }] },
      { ...doc, items: [{ ...doc.items[0], status: 'complete' }] },
      { ...doc, items: [{ ...doc.items[0], targetId: 'other-project' }] },
      { ...doc, items: [{ ...doc.items[0], evidence: 'not-an-array' }] },
      { ...doc, items: [doc.items[0], doc.items[0]] },
      { ...doc, items: [{ ...doc.items[0], requirement: 'x'.repeat(4001) }] },
      { ...doc, targets: null },
    ];
    for (const input of bad) assert.equal((await fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: input })).status, 400);
    assert.deepEqual((await get()).checklist, doc);
    assert.equal((await fetchJson(baseUrl, `${url()}/generate`, { cookie, body: null, method: 'POST' })).status, 400);
  });

  it('round-trips lifecycle kinds, owner, waiting-for and citations; agent-style person citations are rejected', async () => {
    const doc = (await get()).checklist;
    const base = { ...doc.items[1], status: 'pending' as const };
    const cite = { kind: 'doc', doc: 'design-1a2b3c.md', section: 'Costs' };
    const rows = ['setup', 'build', 'deployment', 'security', 'third_party', 'golive', 'infra', 'recovery'].map((kind, n) => ({ ...base, id: `life-${n}`, kind, owner: 'client', waitingFor: 'IAM role from client', needCitations: [cite], doneCitations: [cite] }));
    doc.items.push(...rows as never[]);
    const ok = await save(doc);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const stored = (await get()).checklist;
    const row = stored.items.find((i) => i.id === 'life-4')!;
    assert.equal(row.kind, 'third_party'); assert.equal(row.owner, 'client'); assert.equal(row.waitingFor, 'IAM role from client');
    assert.deepEqual(row.needCitations, [cite]);
    assert.deepEqual(['life-6', 'life-7'].map((id) => stored.items.find((i) => i.id === id)!.kind), ['infra', 'recovery']);
    const person = { kind: 'person', by: 'x', at: 'now', statement: 'trust me' };
    const bad = structuredClone(stored); (bad.items.find((i) => i.id === 'life-0') as Json).doneCitations = [person];
    assert.equal((await save(bad)).status, 400);
    const badKind = structuredClone(stored); (badKind.items[0] as Json).kind = 'other';
    assert.equal((await save(badKind)).status, 400);
    const badOwner = structuredClone(stored); (badOwner.items[0] as Json).owner = 'nobody';
    assert.equal((await save(badOwner)).status, 400);
  });

  it('approving needs a supported verdict or a sign-off; a viewer cannot sign off; a sign-off keeps the verdict', async () => {
    const approve = (doc: Checklist, id: string, extra: Json = {}) => {
      const copy = structuredClone(doc); (copy.items.find((i) => i.id === id) as Json).status = 'approved';
      return fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: { ...copy, ...extra } });
    };
    let doc = (await get()).checklist;
    const refused = await approve(doc, 'life-0');
    assert.equal(refused.status, 400);
    assert.match(JSON.stringify(refused.body), /Needs supported evidence or a sign-off/);
    // An unsupported verdict is overridden only by a sign-off, and the verdict stays.
    const stored = (await readChecklist(projectId))!;
    const verdict = { status: 'unsupported', reason: 'The doc does not say so', checkedAt: new Date().toISOString(), key: 'k', sources: [] } as never;
    const seeded = { ...stored, revision: stored.revision + 1, items: stored.items.map((i) => i.id === 'life-0' ? { ...i, verification: { done: verdict } } : i.id === 'life-1' ? { ...i, verification: { done: { ...(verdict as object), status: 'supported' } as never } } : i) };
    await writeChecklist(projectId, stored, seeded);
    doc = (await get()).checklist;
    assert.equal((await approve(doc, 'life-0')).status, 400);
    const viewer = await fetchJson(baseUrl, url(), { cookie: viewerCookie, method: 'PUT', body: { ...doc, signOff: [{ itemId: 'life-0', statement: 'ok' }] } });
    assert.equal(viewer.status, 403);
    const signed = await approve(doc, 'life-0', { signOff: [{ itemId: 'life-0', statement: 'Reviewed the console' }] });
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    const row = (await get()).checklist.items.find((i) => i.id === 'life-0')!;
    assert.equal(row.status, 'approved'); assert.equal(row.signedOff?.statement, 'Reviewed the console'); assert.ok(row.signedOff?.by);
    assert.equal(row.verification?.done?.status, 'unsupported');
    assert.equal((await approve((await get()).checklist, 'life-1')).status, 200, 'supported verdict needs no sign-off');
    const unknown = await fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: { ...(await get()).checklist, signOff: [{ itemId: 'nope', statement: 'x' }] } });
    assert.equal(unknown.status, 400);
  });

  it('changing done citations voids the verdict; approved rows without verification or sign-off are legacyApproved', async () => {
    const doc = (await get()).checklist;
    const row = doc.items.find((i) => i.id === 'life-1')!;
    assert.equal(row.verification?.done?.status, 'supported');
    assert.equal(row.legacyApproved, undefined);
    row.doneCitations = [{ kind: 'doc', doc: 'other.md', section: 'Else' }];
    assert.equal((await save(doc)).status, 400, 'an approved row whose evidence is replaced is re-gated');
    const resaved = await fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: { ...doc, signOff: [{ itemId: 'life-1', statement: 'New evidence seen' }] } });
    assert.equal(resaved.status, 200, JSON.stringify(resaved.body));
    assert.equal((await get()).checklist.items.find((i) => i.id === 'life-1')!.verification?.done?.status, 'not verified');
    const stored = (await readChecklist(projectId))!;
    const legacy = { ...stored, revision: stored.revision + 1, items: stored.items.map((i) => i.id === 'life-2' ? { ...i, status: 'approved' as const } : i) };
    await writeChecklist(projectId, stored, legacy);
    assert.equal((await get()).checklist.items.find((i) => i.id === 'life-2')!.legacyApproved, true);
    assert.equal((await readChecklist(projectId))!.items.find((i) => i.id === 'life-2')!.legacyApproved, undefined, 'computed, not stored');
  });

  it('verify route: editors only; an uncited row is "no citation"', async () => {
    const route = `${url()}/items/life-3/verify`;
    assert.equal((await fetchJson(baseUrl, route, { method: 'POST', cookie: viewerCookie })).status, 403);
    assert.equal((await fetchJson(baseUrl, `${url()}/items/missing/verify`, { method: 'POST', cookie })).status, 404);
    const doc = (await get()).checklist;
    const row = doc.items.find((i) => i.id === 'life-3')!;
    row.doneCitations = []; row.needCitations = [];
    assert.equal((await save(doc)).status, 200);
    const r = await fetchJson(baseUrl, route, { method: 'POST', cookie });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(((r.body as Json).checklist.items as Json[]).find((i) => i.id === 'life-3')!.verification.done.status, 'no citation');
  });

  it('re-gates an approved row whose evidence is replaced; ignores client-sent verification and sign-off; exports label legacy and stale', async () => {
    const seed = (await readChecklist(projectId))!;
    const supported = { status: 'supported', reason: 'ok', checkedAt: new Date().toISOString(), key: 'k', sources: [] } as never;
    await writeChecklist(projectId, seed, { ...seed, revision: seed.revision + 1, items: seed.items.map((i) => i.id === 'life-5' ? { ...i, status: 'approved' as const, verification: { done: supported } } : i) });
    const doc = (await get()).checklist;
    const row = doc.items.find((i) => i.id === 'life-5')!;
    row.verification = { done: { status: 'supported', reason: 'forged', checkedAt: 'x', key: 'k', sources: [] } } as never;
    row.signedOff = { by: 'forger', at: 'x', statement: 'forged' };
    (row as Json).doneCitations = [{ kind: 'doc', doc: 'new.md', section: 'S' }];
    assert.equal((await save(doc)).status, 400, 'voiding the verdict of an approved row needs a sign-off');
    const ok = await fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: { ...doc, signOff: [{ itemId: 'life-5', statement: 'Re-checked' }] } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const stored = (await readChecklist(projectId))!.items.find((i) => i.id === 'life-5')!;
    assert.equal(stored.signedOff?.by === 'forger', false);
    assert.notEqual(stored.verification?.done?.reason, 'forged');
    const md = String((await fetchJson(baseUrl, `${url()}/export?format=markdown`, { cookie })).body);
    assert.match(md, /approved before verification/);
    const json = (await fetchJson(baseUrl, `${url()}/export?format=json`, { cookie })).body as Checklist;
    assert.equal(json.items.find((i) => i.id === 'life-2')!.legacyApproved, true);
  });

  it('Markdown export lists all eight kinds with owner, waiting-for and status', async () => {
    const md = String((await fetchJson(baseUrl, `${url()}/export?format=markdown`, { cookie })).body);
    for (const heading of ['Setup', 'Build', 'Deployment', 'Security', 'Third party', 'Go\\-live', 'Infra', 'Recovery']) assert.match(md, new RegExp(`## ${heading.replace('\\-', '-')}`));
    assert.match(md, /Owner: client/);
    assert.match(md, /Waiting for: IAM role from client/);
    assert.match(md, /Status: approved/);
  });

  it('supports unknown languages, unreadable clones and repository statuses explicitly', async () => {
    const other = path.join(root, 'unclassified');
    await fs.mkdir(other);
    await fs.writeFile(path.join(other, 'program.unknown'), 'custom language');
    const analysis = await analyzeRepository(other, { id: 'unknown', name: 'unknown', status: 'ready' });
    assert.equal(analysis.files, 1);
    const doc = generateChecklist(null, [analysis]);
    assert.ok(doc.items.some((i) => i.kind === 'security'));
    assert.equal(doc.targets[0].provider, 'custom');
    const unavailable = await analyzeRepository(path.join(root, 'missing'), { id: 'missing', name: 'missing', status: 'ready' });
    assert.equal(unavailable.files, 0);
    assert.ok(unavailable.warnings.length);
    const cloning = await analyzeRepository(root, { id: 'cloning', name: 'cloning', status: 'cloning' });
    assert.equal(cloning.files, 0);
    assert.match(cloning.warnings[0], /cloning/);
  });

  it('skips dependencies, binaries and large files', async () => {
    const isolated = path.join(root, 'bounded');
    await fs.mkdir(path.join(isolated, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(isolated, 'node_modules', 'aws.js'), '@aws-sdk');
    await fs.writeFile(path.join(isolated, 'binary.dat'), Buffer.from([0, 1, 2]));
    await fs.writeFile(path.join(isolated, 'large.txt'), 'x'.repeat(130000));
    const analysis = await analyzeRepository(isolated, { id: 'bounded', name: 'bounded', status: 'ready' });
    assert.deepEqual(analysis.providers, []);
    assert.equal(analysis.files, 2);
    assert.ok(analysis.warnings.some((w) => w.includes('limits')));
  });
  describe('readiness rows', () => {
    const readiness = async (category: string) => (await get()).checklist.items.find((i) => i.category === category) as Json | undefined;
    const workflow = () => path.join(root, '.github', 'workflows', 'deploy.yml');

    it('readiness rows are generated with findings', async () => {
      const row = (await readiness('Per-stack deploy'))!;
      assert.equal(row.finding.state, 'missing');
      assert.equal(row.fix.action, 'session');
      assert.match(row.fix.goal, /service/);
      assert.equal(row.resource, 'service');
    });

    it('alerts row', async () => {
      const row = (await readiness('Pipeline alerts'))!;
      assert.equal(row.kind, 'deployment'); assert.equal(row.resource, 'Project');
      assert.equal(row.finding.state, 'missing');
      assert.equal(row.finding.detail, 'No deploy workflows selected');
      assert.deepEqual(row.fix, { action: 'tab', tab: 'pipelines' });
    });

    it('regenerate keeps edits, refreshes finding', async () => {
      const doc = (await get()).checklist;
      doc.items.find((i) => i.category === 'Per-stack deploy')!.notes = 'my note';
      assert.equal((await save(doc)).status, 200);
      await fs.writeFile(workflow(), 'on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: npx cdk deploy Api --exclusively');
      assert.equal((await generate((await get()).checklist.revision)).status, 200);
      const row = (await readiness('Per-stack deploy'))!;
      assert.equal(row.notes, 'my note');
      assert.equal(row.finding.state, 'found');
      assert.equal(row.fix, undefined);
    });

    it('readiness rows store no evidence; the finding carries current evidence', async () => {
      const stored = (category: string) => (readChecklist(projectId) as Promise<Json>).then((d) => d.items.find((i: Json) => i.category === category));
      assert.deepEqual((await stored('Per-stack deploy')).evidence, []);
      assert.deepEqual((await stored('CI/CD pipeline')).evidence, []);
      await fs.writeFile(workflow(), 'on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: npx cdk deploy --all');
      assert.equal((await generate((await get()).checklist.revision)).status, 200);
      assert.deepEqual((await readiness('Per-stack deploy'))!.finding.evidence, ['service/.github/workflows/deploy.yml:7']);
      assert.match(String((await fetchJson(baseUrl, `${url()}/export?format=markdown`, { cookie })).body), /Finding: missing \(.*\); evidence: service\/\.github\/workflows\/deploy\.yml:7/);
      await fs.writeFile(workflow(), 'on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: npx cdk deploy Api --exclusively');
      assert.equal((await generate((await get()).checklist.revision)).status, 200);
      const row = (await readiness('Per-stack deploy'))!;
      assert.equal(row.finding.state, 'found');
      assert.deepEqual(row.finding.evidence, []);
      assert.deepEqual(row.evidence, []);
    });

    it('deleted readiness row stays deleted', async () => {
      const doc = (await get()).checklist;
      const gone = doc.items.find((i) => i.category === 'Tests before deploy')!.id;
      doc.items = doc.items.filter((i) => i.id !== gone);
      assert.equal((await save(doc)).status, 200);
      assert.equal((await generate((await get()).checklist.revision)).status, 200);
      const next = (await get()).checklist;
      assert.ok(!next.items.some((i) => i.id === gone));
      assert.ok(next.suppressed.includes(gone));
    });

    it('client-sent finding is dropped', async () => {
      const doc = (await get()).checklist;
      const row = doc.items.find((i) => i.category === 'Per-stack deploy') as Json;
      row.finding = { state: 'found', detail: 'forged', evidence: [], fixGoal: '' };
      row.fix = { action: 'tab', tab: 'pipelines' };
      assert.equal((await save(doc)).status, 200);
      const stored = (await readChecklist(projectId))!.items.find((i) => i.id === row.id) as Json;
      assert.equal(stored.finding, undefined); assert.equal(stored.fix, undefined);
    });

    it('truncated scan', async () => {
      const big = path.join(root, 'trunc');
      await fs.mkdir(big, { recursive: true });
      await fs.writeFile(path.join(big, 'large.txt'), 'x'.repeat(130000));
      const a = await analyzeRepository(big, { id: 'trunc', name: 'trunc', status: 'ready' });
      const f = Object.values(a.findings!).find((x) => x.state === 'missing')!;
      assert.match(f.detail, /analysis was cut short/);
    });

    it('a repo that is not ready has no findings', async () => {
      const a = await analyzeRepository(root, { id: 'c', name: 'c', status: 'cloning' });
      assert.equal(a.findings, undefined);
    });

    it('a clone that is missing on this server gives no findings and no rows', async () => {
      const a = await analyzeRepository(path.join(root, 'nowhere'), { id: 'nowhere', name: 'nowhere', status: 'ready' });
      assert.ok(a.warnings.length);
      assert.equal(a.findings, undefined);
      const rows = generateChecklist(null, [a]).items.filter((i) => i.resource === 'nowhere' && i.category === 'CI/CD pipeline');
      assert.equal(rows.length, 0);
    });

    it('a failure reading the alert settings does not fail the read', async () => {
      const { setSettingsRepository, clearSettingsRepository, getSettingsRepository } = await import('../server/repositories/settings.ts');
      const prior = getSettingsRepository();
      const { SqliteSettingsRepository } = await import('../server/repositories/settings-sqlite.ts');
      const real = new SqliteSettingsRepository();
      setSettingsRepository(new Proxy(real, { get: (t, k) => { const v = (t as any)[k]; return k === 'getSecret' ? async () => { throw new Error('dynamo down'); } : typeof v === 'function' ? v.bind(t) : v; } }) as never);
      try {
        const r = await fetchJson(baseUrl, url(), { cookie });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const row = ((r.body as Json).checklist.items as Json[]).find((i) => i.category === 'Pipeline alerts')!;
        assert.equal(row.finding.detail, 'Alert settings could not be read');
        assert.deepEqual(row.fix, { action: 'tab', tab: 'pipelines' });
      } finally { if (prior) setSettingsRepository(prior); else clearSettingsRepository(); }
    });

    it('export shows findings', async () => {
      const md = String((await fetchJson(baseUrl, `${url()}/export?format=markdown`, { cookie })).body);
      assert.match(md, /Finding: missing/);
    });
  });
  describe('final review fixes', () => {
    const model = { engine: 'claude-code' as const, credentialId: null, model: 'haiku-x', label: 'x' };
    let prompts: string[] = [];
    let verdict = 'supported';
    before(() => {
      setVerifierModelForTest(model);
      setAssistantGenerationForTest(async (_s, user) => { prompts.push(user); return JSON.stringify(Object.fromEntries((JSON.parse(user) as Array<{ id: string }>).map(({ id }) => [id, { status: verdict, reason: 'judged' }]))); });
    });
    after(() => { setVerifierModelForTest(null); setAssistantGenerationForTest(null); });
    const addRow = async (id: string, extra: Json = {}) => {
      const doc = (await get()).checklist;
      doc.items.push({ id, targetId: '', kind: 'deployment', category: 'Infra', resource: 'Bucket', requirement: 'The assets bucket is private', evidence: [], status: 'pending', notes: '', reviewedBy: null, reviewedAt: null, ...extra } as never);
      const r = await save(doc);
      assert.equal(r.status, 200, JSON.stringify(r.body));
    };
    const item = async (id: string) => (await get()).checklist.items.find((i) => i.id === id)! as Json;
    const putRow = async (id: string, change: Json, extra: Json = {}) => {
      const doc = (await get()).checklist;
      Object.assign(doc.items.find((i) => i.id === id)!, change);
      return fetchJson(baseUrl, url(), { cookie, method: 'PUT', body: { ...doc, ...extra } });
    };
    const verify = (id: string) => fetchJson(baseUrl, `${url()}/items/${id}/verify`, { method: 'POST', cookie });
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
    let ev: string, sha: string;
    before(async () => {
      ev = repoRefDir(slug, 'evrepo');
      await fs.mkdir(ev, { recursive: true });
      git(ev, 'init', '-q', '-b', 'main');
      await fs.writeFile(path.join(ev, 'main.tf'), 'acl = "private"\nversioning = true\n');
      git(ev, 'add', '-A'); git(ev, 'commit', '-qm', 'init');
      sha = git(ev, 'rev-parse', 'HEAD');
    });

    it('I4: "Evidence it is done" lines become done citations; Verify checks them; a supported row is approved without a sign-off', async () => {
      await addRow('ev-1');
      const person = await putRow('ev-1', { doneEvidence: 'person: I looked' });
      assert.equal(person.status, 400);
      assert.match(JSON.stringify(person.body), /a person's statement is recorded with Sign off/);
      const bad = await putRow('ev-1', { doneEvidence: 'main.tf line 1' });
      assert.equal(bad.status, 400);
      assert.match(JSON.stringify(bad.body), /Evidence it is done line 1 must look like/);
      const ok = await putRow('ev-1', { doneEvidence: `repo: evrepo/main.tf:1-1 @ ${sha}` });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      let row = await item('ev-1');
      assert.deepEqual(row.doneCitations, [{ kind: 'repo', repo: 'evrepo', path: 'main.tf', lines: [1, 1], commit: sha }]);
      assert.equal(row.doneEvidence, `repo: evrepo/main.tf:1-1 @ ${sha}`);
      assert.equal((await readChecklist(projectId))!.items.find((i) => i.id === 'ev-1')!.doneEvidence, undefined, 'computed, not stored');
      verdict = 'supported';
      const v = await verify('ev-1');
      assert.equal(v.status, 200, JSON.stringify(v.body));
      row = await item('ev-1');
      assert.equal(row.verification.done.status, 'supported');
      assert.match(prompts.at(-1)!, /acl = \\"private\\"/);
      const approved = await putRow('ev-1', { status: 'approved' });
      assert.equal(approved.status, 200, JSON.stringify(approved.body));
      assert.equal((await item('ev-1')).signedOff, undefined);
    });

    it('I3: editing the requirement, category or resource resets the verdict and re-gates an approved row', async () => {
      for (const [field, value] of [['requirement', 'Penetration test complete'], ['category', 'Security'], ['resource', 'Other bucket']]) {
        const refused = await putRow('ev-1', { [field]: value });
        assert.equal(refused.status, 400, `${field}: approved on a verdict for other text needs a sign-off`);
        assert.match(JSON.stringify(refused.body), /Needs supported evidence or a sign-off/);
      }
      const pending = await putRow('ev-1', { status: 'pending', requirement: 'Penetration test complete' });
      assert.equal(pending.status, 200, JSON.stringify(pending.body));
      const row = await item('ev-1');
      assert.equal(row.verification.done.status, 'not verified');
      assert.match(row.verification.done.reason, /requirement changed/);
      const notes = await putRow('ev-1', { notes: 'only a note' });
      assert.equal(notes.status, 200);
      assert.equal((await item('ev-1')).verification.done.status, 'not verified');
    });

    it('I1: Verify of a stale repo citation cites the head, judges the new text and is no longer stale', async () => {
      await putRow('ev-1', { requirement: 'The assets bucket is private' });
      verdict = 'supported';
      assert.equal((await verify('ev-1')).status, 200);
      await fs.writeFile(path.join(ev, 'main.tf'), 'acl = "public-read"\nversioning = true\n');
      git(ev, 'commit', '-qam', 'open it');
      const head = git(ev, 'rev-parse', 'HEAD');
      assert.equal((await item('ev-1')).verification.done.status, 'stale');
      verdict = 'unsupported';
      const v = await verify('ev-1');
      assert.equal(v.status, 200, JSON.stringify(v.body));
      const shown = ((v.body as Json).checklist.items as Json[]).find((i) => i.id === 'ev-1')!;
      assert.equal(shown.verification.done.status, 'unsupported');
      assert.equal(shown.doneCitations[0].commit, head);
      assert.match(prompts.at(-1)!, /public-read/);
      assert.equal((await item('ev-1')).verification.done.status, 'unsupported', 'a reload shows the same');
    });

    it('I7: a Verify click with no sign-in leaves the stored verdicts unchanged and says why', async () => {
      const before = (await readChecklist(projectId))!;
      setVerifierModelForTest(null);
      try {
        const v = await fetchJson(baseUrl, `${url()}/items/ev-1/verify`, { method: 'POST', cookie: editorCookie });
        assert.equal(v.status, 400);
        assert.match(JSON.stringify(v.body), /needs your Claude or Codex sign-in; the stored verdicts were not changed/);
      } finally { setVerifierModelForTest(model); }
      const afterDoc = (await readChecklist(projectId))!;
      assert.equal(afterDoc.revision, before.revision);
      assert.deepEqual(afterDoc.items.find((i) => i.id === 'ev-1')!.verification, before.items.find((i) => i.id === 'ev-1')!.verification);
    });

    it('I7: the month\'s usage and the cap are shown to members; only editors set the cap', async () => {
      const usage = `/api/projects/${projectId}/evidence/usage`;
      const seen = await fetchJson(baseUrl, usage, { cookie: viewerCookie });
      assert.equal(seen.status, 200);
      assert.equal((seen.body as Json).cap, 200);
      assert.ok((seen.body as Json).used >= 2);
      assert.equal((seen.body as Json).canEdit, false);
      assert.equal((await fetchJson(baseUrl, usage, { cookie: viewerCookie, method: 'PUT', body: { cap: 5 } })).status, 403);
      assert.equal((await fetchJson(baseUrl, usage, { cookie: outsiderCookie })).status, 404);
      assert.equal((await fetchJson(baseUrl, usage, { cookie: editorCookie, method: 'PUT', body: { cap: -1 } })).status, 400);
      const set = await fetchJson(baseUrl, usage, { cookie: editorCookie, method: 'PUT', body: { cap: 5 } });
      assert.equal(set.status, 200);
      assert.equal((set.body as Json).cap, 5);
      assert.equal(((await fetchJson(baseUrl, usage, { cookie: editorCookie })).body as Json).canEdit, true);
    });
  });
});

it('DynamoDB checklist storage uses consistent reads and conditional revisions', async (t) => {
  const { getDynamoDbClient } = await import('../server/repositories/dynamo-client.ts');
  const { read, write } = await import('../server/repositories/project-checklists-dynamodb.ts');
  const client = getDynamoDbClient();
  const commands: any[] = [];
  let stored: any;
  t.mock.method(client, 'send', async (command: any) => {
    const input = command.input;
    commands.push(input);
    if (command.constructor.name === 'GetItemCommand') return { Item: stored };
    const revision = stored?.revision?.N;
    const expected = input.ExpressionAttributeValues?.[':previous']?.N;
    if ((expected && revision !== expected) || (!expected && stored)) throw Object.assign(new Error('Conflict'), { name: 'ConditionalCheckFailedException' });
    stored = input.Item;
    return {};
  });
  assert.equal(await read('dynamo-project'), null);
  const first = generateChecklist(null, []);
  await write('dynamo-project', null, first);
  assert.deepEqual(await read('dynamo-project'), first);
  assert.equal(commands[0].ConsistentRead, true);
  assert.equal(commands[1].ConditionExpression, 'attribute_not_exists(PK)');
  const second = { ...first, revision: 2 };
  await write('dynamo-project', first, second);
  assert.equal(commands.at(-1).ExpressionAttributeValues[':previous'].N, '1');
  await assert.rejects(write('dynamo-project', first, second), ChecklistConflict);
  assert.equal((await read('dynamo-project'))?.revision, 2);
});
