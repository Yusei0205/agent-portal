/**
 * Cost & architecture reviews: storage (both repositories), the routes, the agent's output and the exports.
 *
 *   - routes: access, inputs (sources, AWS account, Cost Explorer, workload numbers), aws_access on the run, refresh,
 *     import, versions, downloads and delete (the run starter is stubbed: no agent, no AWS)
 *   - processCostReviewOutput: the file, the reply's json block, missing and invalid output, Cost Explorer call counts
 *   - the SQLite repository on the fixture server: create, get, list, update, delete and versions
 *   - the DynamoDB repository against an in-memory table
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { getCostReviewRepository } from '../server/repositories/cost-reviews-data.ts';
import type { CostReviewRepository, CostReviewVersionRecord } from '../server/repositories/cost-reviews-data.ts';
import { DynamoDbCostReviewRepository } from '../server/repositories/cost-reviews-data-dynamodb.ts';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { config } from '../server/config.ts';
import { generateId, now } from '../server/util.ts';
import { getSessionsRepository } from '../server/repositories/sessions.ts';
import { getCredentialsRepository } from '../server/repositories/credentials.ts';
import { getKnowledgeRepository } from '../server/repositories/knowledge.ts';
import { getAiAttachmentRepository } from '../server/repositories/ai-attachments.ts';
import { awsEnvForWorkflow } from '../server/agent/cloud-engine.ts';
import { projectAwsEnv } from '../server/project-aws.ts';
import { COST_REVIEW_LIMITS, validateCostReview } from '../server/cost-review-spec.ts';
import { setAssistantGenerationForTest } from '../server/assistant/provider.ts';
import { setVerifierModelForTest } from '../server/evidence-verify.ts';
import { addLiveSubscriber } from '../server/events.ts';
import type { ServerResponse } from 'node:http';
import {
  costReviewForWorkflow,
  countCostExplorerCalls,
  failCostReviewRun,
  processCostReviewOutput,
  setCostReviewRunStarterForTests,
} from '../server/cost-reviews.ts';

type Item = Record<string, any>;

/** Just enough of DynamoDB for the cost review repository: Put, Get, Update (SET), Delete and Query on PK + begins_with(SK). */
function memoryDynamo(pageSize = 2) {
  const items = new Map<string, Item>();
  const key = (k: Item) => `${k.PK.S}|${k.SK.S}`;
  return {
    items,
    async send(cmd: any): Promise<any> {
      const name = cmd.constructor.name;
      const i = cmd.input;
      if (name === 'PutItemCommand') {
        if (i.ConditionExpression && items.has(key(i.Item))) throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
        items.set(key(i.Item), structuredClone(i.Item));
        return {};
      }
      if (name === 'GetItemCommand') return { Item: items.get(key(i.Key)) };
      if (name === 'DeleteItemCommand') { items.delete(key(i.Key)); return {}; }
      if (name === 'UpdateItemCommand') {
        const cur = items.get(key(i.Key));
        if (!cur) throw Object.assign(new Error('missing'), { name: 'ConditionalCheckFailedException' });
        for (const part of String(i.UpdateExpression).replace(/^SET /, '').split(', ')) {
          const [n, v] = part.split(' = ');
          cur[i.ExpressionAttributeNames[n]] = i.ExpressionAttributeValues[v];
        }
        return {};
      }
      if (name === 'QueryCommand') {
        const pk = i.ExpressionAttributeValues[':pk'].S;
        const prefix = i.ExpressionAttributeValues[':sk'].S;
        let found = [...items.values()].filter((it) => it.PK.S === pk && it.SK.S.startsWith(prefix)).sort((a, b) => a.SK.S.localeCompare(b.SK.S));
        if (i.ScanIndexForward === false) found.reverse();
        const start = i.ExclusiveStartKey ? found.findIndex((it) => key(it) === key(i.ExclusiveStartKey)) + 1 : 0;
        const limit = Math.min(i.Limit ?? Infinity, pageSize);
        found = found.slice(start);
        const page = found.slice(0, limit);
        const more = found.length > limit && !i.Limit;
        return { Items: page, LastEvaluatedKey: more ? { PK: page[page.length - 1].PK, SK: page[page.length - 1].SK } : undefined };
      }
      throw new Error(`unexpected ${name}`);
    },
  };
}


const inputs = JSON.stringify({ workload: 'API', region: 'ap-southeast-1', useAwsAccount: false, allowCostExplorer: false, docIds: [] });
const base = {
  title: 'T', slug: 't', repo_ids: '[]', status: 'ready', error: null, inputs, doc_ids: '[]',
  lead_agent: '', attachment_ids: '[]', created_by: 'u1', created_at: '2026-01-01', updated_at: '2026-01-01',
};
const ver = (reviewId: string, version: number): CostReviewVersionRecord => ({
  review_id: reviewId, version, spec: `{"v":${version}}`, inputs, source: 'agent', workflow_id: null, run_id: null, verification: null, created_by: 'u1', created_at: 'now',
});

/** The same checks for both backends. */
async function exercise(repo: CostReviewRepository, p1: string, p2: string): Promise<void> {
  for (const n of [1, 2, 3]) {
    const rec = await repo.create({ ...base, id: `${p1}-r${n}`, project_id: p1, slug: `s${n}`, updated_at: `2026-01-0${n}` });
    assert.equal(rec.version, 0);
    assert.equal(rec.stats, '{}');
  }
  await repo.create({ ...base, id: `${p2}-other`, project_id: p2 });
  const list = await repo.listByProject(p1);
  assert.deepEqual(list.map((b) => b.id), [`${p1}-r3`, `${p1}-r2`, `${p1}-r1`]);
  assert.equal(list[0].inputs, inputs);
  assert.equal(list[0].doc_ids, '[]');
  assert.equal(await repo.slugExists(p1, 's2'), true);
  assert.equal(await repo.slugExists(p1, 'nope'), false);
  assert.equal(await repo.getByProjectAndId(p2, `${p1}-r1`), null, 'another project cannot read it');

  const id = `${p1}-r1`;
  await repo.update(p1, id, { status: 'error', error: 'boom', version: 2, doc_ids: '["d1"]' });
  const r1 = await repo.getByProjectAndId(p1, id);
  assert.equal(r1?.status, 'error');
  assert.equal(r1?.error, 'boom');
  assert.equal(r1?.version, 2);
  assert.equal(r1?.doc_ids, '["d1"]');
  await repo.update(p1, 'missing', { status: 'x' }); // no throw

  for (const v of [1, 2, 3]) await repo.createVersion(ver(id, v));
  assert.equal((await repo.getLatestVersion(id))?.version, 3);
  assert.deepEqual((await repo.listVersions(id)).map((v) => v.version), [3, 2, 1]);
  await repo.setVersionVerification(id, 2, { f1: { status: 'supported', reason: 'ok', checkedAt: 'now', key: 'k', sources: [] } });
  assert.equal(JSON.parse((await repo.getVersionByNumber(id, 2))!.verification!).f1.status, 'supported');
  assert.equal((await repo.getVersionByNumber(id, 1))!.verification, null);
  const specBefore = (await repo.getVersionByNumber(id, 3))!.spec;
  await repo.setVersionVerification(id, 3, { f1: { status: 'partly', reason: 'r', checkedAt: 'now', key: 'k', sources: [] } }, '{"repinned":true}');
  assert.equal((await repo.getVersionByNumber(id, 3))!.spec, '{"repinned":true}', 'a re-pinned spec is stored with the verdicts');
  await repo.setVersionVerification(id, 3, { f1: { status: 'supported', reason: 'ok', checkedAt: 'now', key: 'k', sources: [] } });
  assert.equal((await repo.getVersionByNumber(id, 3))!.spec, '{"repinned":true}', 'no spec given: the spec is kept');
  assert.notEqual(specBefore, '{"repinned":true}');
  const v2 = await repo.getVersionByNumber(id, 2);
  assert.equal(v2?.spec, '{"v":2}');
  assert.equal(v2?.inputs, inputs);
  assert.equal(v2?.review_id, id);
  assert.equal(await repo.getVersionByNumber(id, 9), null);

  await repo.delete(p1, id);
  assert.equal(await repo.getByProjectAndId(p1, id), null);
  assert.deepEqual(await repo.listVersions(id), []);
  assert.equal(await repo.getLatestVersion(id), null);
  assert.equal((await repo.listByProject(p1)).length, 2);
}

describe('cost review repositories', () => {
  let baseUrl: string;
  let cookie = '';

  before(async () => {
    ({ baseUrl } = await createTestServer());
    const r = await fetchJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { email: `admin-${Date.now()}@test.com`, name: 'Admin', password: 'password1234', provider: 'demo' },
    });
    cookie = r.cookie ?? '';
  });
  after(async () => { await cleanup(); });

  it('SQLite: stores, lists, updates and deletes reviews with versions', async () => {
    const ids: string[] = [];
    for (const n of [1, 2]) {
      const p = await fetchJson(baseUrl, '/api/projects', { method: 'POST', body: { name: `CostReview ${n} ${Date.now()}` }, cookie });
      ids.push((p.body as { project: { id: string } }).project.id);
    }
    await exercise(getCostReviewRepository(), ids[0], ids[1]);
  });

  it('DynamoDB: stores, lists across pages, updates and deletes reviews with versions', async () => {
    const db = memoryDynamo();
    const repo = new DynamoDbCostReviewRepository({ client: db as any, tableName: 't' });
    await exercise(repo, 'p1', 'p2');
    assert.ok([...db.items.values()].every((it) => /^(CRPROJ|CR)#/.test(it.PK.S)), 'keys use the CR prefixes');
  });
});

// ── Routes, runs, output and export ───────────────────────────────────────────

type J = Record<string, any>;

const NO_SOURCE = 'Add at least one source: a repository, a ready Knowledge document, an attachment or a workload description';
const KEYS = { accessKeyId: 'AKIAEXAMPLE12345678', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

function review(over: J = {}): J {
  return {
    version: 1, title: 'Loan portal', summary: 'Two Lambdas behind a NAT.', stage: 'building', region: 'ap-southeast-1',
    pricedAt: '2026-12', currency: 'USD',
    dataSources: { documents: 1, repositories: 1, awsAccount: 'used', costExplorer: 'used', notes: [] },
    assumptions: [{ id: 'a1', label: 'Requests per day', value: '500', source: 'assumed' }],
    components: [
      { id: 'c1', name: 'API Lambdas', service: 'lambda', layer: 'compute', count: 2, config: '512 MB', evidence: 'code',
        monthlyCost: { low: 10, high: 20, basis: 'estimated' }, assumptionIds: ['a1'], sources: [{ kind: 'file', ref: 'infra/api.ts:1' }] },
      { id: 'c2', name: 'NAT Gateway', service: 'nat-gateway', layer: 'network', count: 1, config: '1 AZ', evidence: 'code',
        monthlyCost: { low: 40, high: 60, basis: 'estimated' }, assumptionIds: [], sources: [] },
    ],
    connections: [{ from: 'c1', to: 'c2', label: 'egress' }],
    findings: [{ id: 'f1', title: 'NAT carries S3 traffic', category: 'cost', severity: 'high', componentIds: ['c2'],
      saving: { low: 20, high: 30 }, effort: 'S', why: 'S3 traffic goes through NAT.', fix: 'Add a gateway endpoint.', sources: [] }],
    billedOther: [{ service: 'AWS Support', monthly: 29 }],
    questions: ['Is the NAT needed at all?'],
    ...over,
  };
}

describe('cost review routes', () => {
  let baseUrl: string;
  let admin = '';
  let editor = '';
  let viewer = '';
  let outsider = '';
  let editorId = '';
  let projectId = '';
  let projectSlug = '';
  let noAccountProjectId = '';
  let repoId = '';
  let tmpDir = '';
  const started: string[] = [];
  const savedArn = process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;

  const login = async (email: string, password: string) => (await fetchJson(baseUrl, '/api/auth/login', { body: { email, password } })).cookie ?? '';
  const api = (path: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) =>
    fetchJson(baseUrl, `/api/projects/${projectId}/cost-reviews${path}`, { cookie: admin, ...opts });
  const create = (body: J, cookie = admin) => api('', { method: 'POST', body, cookie });
  const workflow = async (id: string) => (await getSessionsRepository().getWorkflowById(id))!;
  /** The stubbed starter leaves the run pending; a finished run clears it. */
  const settle = (id: string) => getCostReviewRepository().update(projectId, id, { pending_workflow_id: null, status: 'ready' });

  async function addAccount(pid: string): Promise<string> {
    const r = await fetchJson(baseUrl, `/api/projects/${pid}/aws-accounts`, {
      method: 'POST', body: { name: 'Main', region: 'ap-southeast-2', ...KEYS }, cookie: admin,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return (r.body as J).account.id;
  }

  async function newProject(name: string): Promise<{ id: string; slug: string }> {
    const p = await fetchJson(baseUrl, '/api/projects', { method: 'POST', body: { name: `${name} ${Date.now()}` }, cookie: admin });
    return (p.body as J).project;
  }

  async function knowledgeDoc(status: 'ready' | 'processing'): Promise<string> {
    const id = generateId();
    await getKnowledgeRepository().createDoc({
      id, project_id: projectId, name: 'design.md', original_name: 'solution-design.md', mime_type: 'text/markdown',
      size_bytes: 10, status, uploaded_by: null, created_at: now(),
    });
    if (status === 'ready') {
      const dir = path.join(config.dataDir, 'projects', projectSlug, 'docs', 'md');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.md`), '# Solution design\nTwo Lambdas.');
    }
    return id;
  }

  /** A review whose run is still going, as the lifecycle hook sees it. */
  async function pendingReview(body: J = { workload: { text: 'An API' } }): Promise<{ id: string; workflowId: string }> {
    const cr = await create(body);
    assert.equal(cr.status, 200, JSON.stringify(cr.body));
    return { id: (cr.body as J).review.id, workflowId: (cr.body as J).workflowId };
  }

  async function runWith(workflowId: string, events: { type: string; payload: unknown }[]): Promise<string> {
    const repo = getSessionsRepository();
    const runId = generateId();
    await repo.createRun({ id: runId, workflow_id: workflowId, status: 'done', started_at: now(), finished_at: now(), cost_usd: 0, input_tokens: 0, output_tokens: 0, created_at: now() });
    for (const e of events) await repo.appendRunEvent(runId, e.type, JSON.stringify(e.payload), now());
    return runId;
  }

  before(async () => {
    delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    setCostReviewRunStarterForTests(async (id) => { started.push(id); });
    ({ baseUrl } = await createTestServer());
    await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'admin@cr.test', password: 'adminpassword1', name: 'Admin', provider: 'demo' } });
    admin = await login('admin@cr.test', 'adminpassword1');
    for (const e of ['ed@cr.test', 'view@cr.test', 'out@cr.test']) {
      await fetchJson(baseUrl, '/api/users', { method: 'POST', body: { email: e, name: e, password: 'memberpass1234', isAdmin: false }, cookie: admin });
    }
    ({ id: projectId, slug: projectSlug } = await newProject('Cost review'));
    noAccountProjectId = (await newProject('No account')).id;
    const users = ((await fetchJson(baseUrl, '/api/users', { cookie: admin })).body as { users: { id: string; email: string }[] }).users;
    for (const [email, role] of [['ed@cr.test', 'editor'], ['view@cr.test', 'viewer']] as const) {
      const u = users.find((x) => x.email === email)!;
      if (role === 'editor') editorId = u.id;
      for (const pid of [projectId, noAccountProjectId]) {
        const r = await fetchJson(baseUrl, `/api/projects/${pid}/members`, { method: 'POST', body: { userId: u.id, role }, cookie: admin });
        assert.ok(r.status < 300, `add ${role}: ${r.status}`);
      }
    }
    editor = await login('ed@cr.test', 'memberpass1234');
    viewer = await login('view@cr.test', 'memberpass1234');
    outsider = await login('out@cr.test', 'memberpass1234');
    const r = await fetchJson(baseUrl, `/api/projects/${projectId}/repos`, {
      method: 'POST', body: { name: 'shop', url: 'https://github.com/example/shop', provider: 'github' }, cookie: admin,
    });
    repoId = (r.body as J).repo.id;
    await addAccount(projectId);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-test-'));
  });

  after(async () => {
    setCostReviewRunStarterForTests(null);
    if (savedArn === undefined) delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN; else process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = savedArn;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await cleanup();
  });

  it('lists limits, regions and the project AWS account', async () => {
    const r = await api('');
    assert.equal(r.status, 200);
    const b = r.body as J;
    assert.deepEqual(b.reviews, []);
    assert.equal(b.limits.repos, COST_REVIEW_LIMITS.repos);
    assert.equal(b.limits.docs, COST_REVIEW_LIMITS.docs);
    assert.ok(b.regions.includes('ap-southeast-1'));
    assert.equal(b.hasAwsAccount, true);
    assert.equal(b.awsRegion, 'ap-southeast-2');
    assert.equal(b.cloudAvailable, false, 'the demo engine is local');
    assert.deepEqual(b.awsEngines, [], 'no engine runs in the cloud here');
    const none = await fetchJson(baseUrl, `/api/projects/${noAccountProjectId}/cost-reviews`, { cookie: admin });
    assert.equal((none.body as J).hasAwsAccount, false);
    assert.equal((none.body as J).awsRegion, null);
  });

  it('lets a viewer list, get and download, but not create; a non-member sees nothing', async () => {
    const im = await api('/import', { method: 'POST', body: { spec: review() } });
    assert.equal(im.status, 200, JSON.stringify(im.body));
    const id = (im.body as J).review.id;
    assert.equal((await api('', { cookie: viewer })).status, 200);
    assert.equal((await api(`/${id}`, { cookie: viewer })).status, 200);
    const dl = await fetch(`${baseUrl}/api/projects/${projectId}/cost-reviews/${id}/versions/1/download?format=json`, { headers: { cookie: viewer } });
    assert.equal(dl.status, 200);
    assert.equal((await create({ workload: { text: 'An API' } }, viewer)).status, 403);
    assert.equal((await api('/import', { method: 'POST', body: { spec: review() }, cookie: viewer })).status, 403);
    assert.equal((await api(`/${id}`, { method: 'DELETE', cookie: viewer })).status, 403);
    assert.equal((await api('', { cookie: outsider })).status, 404);
    assert.equal((await api(`/${id}`, { cookie: outsider })).status, 404);
    assert.equal((await create({ workload: { text: 'An API' } }, outsider)).status, 404);
    assert.equal((await fetchJson(baseUrl, `/api/projects/${projectId}/cost-reviews`, {})).status, 401);
  });

  it('create starts a run with aws_access none by default', async () => {
    const before = started.length;
    const cr = await create({ workload: { text: 'Loan portal, 500 applications a day', numbers: { users: 2000, storageGb: '50' } }, repoIds: [repoId] });
    assert.equal(cr.status, 200, JSON.stringify(cr.body));
    const rv = (cr.body as J).review;
    assert.equal(rv.status, 'generating');
    assert.equal(rv.generating, true);
    assert.match(rv.title, /^Cost review: Cost review/);
    assert.deepEqual(rv.repo_ids, [repoId]);
    assert.equal(rv.inputs.useAwsAccount, false);
    assert.equal(rv.inputs.allowCostExplorer, false);
    assert.equal(rv.inputs.region, 'ap-southeast-2', 'the account region is the default');
    assert.deepEqual(rv.inputs.workload.numbers, { users: 2000, storageGb: 50 });
    const wfId = (cr.body as J).workflowId as string;
    const wf = await workflow(wfId);
    assert.equal(wf.aws_access, 'none');
    assert.equal(wf.max_iterations, 1);
    assert.equal(wf.engine, 'demo');
    assert.equal(wf.trust_tools, 0, 'the demo engine is not trusted');
    assert.match(wf.goal, /^Cost review request/);
    assert.match(wf.goal, /Loan portal, 500 applications a day/);
    assert.match(wf.goal, /repos\/shop\//);
    assert.match(wf.goal, /Do not call Cost Explorer/);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(started.slice(before), [wfId], 'the run was started');
    // R5: the row the runner loads gives no AWS keys, although the project has a default account with keys.
    assert.ok(await projectAwsEnv(projectId), 'the project has keys');
    assert.equal(await awsEnvForWorkflow(wf), null);
    await settle(rv.id);
  });

  it('create with useAwsAccount sets aws_access project', async () => {
    const cred = await getCredentialsRepository().create({
      id: generateId(), user_id: editorId, engine: 'claude-code', name: 'Claude', mode: 'api_key', secret_enc: null,
      extra_config: '{}', is_default: 1, last4: '', created_at: now(), updated_at: now(), updated_by: null,
    });
    process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/x';
    try {
      const list = await api('', { cookie: editor });
      assert.equal((list.body as J).cloudAvailable, true);
      assert.deepEqual((list.body as J).awsEngines, ['claude-code'], 'the engines whose cloud runs get the project keys');
      const cr = await create({ workload: { text: 'Loan portal' }, useAwsAccount: true, credentialId: cred.id, region: 'eu-west-1' }, editor);
      assert.equal(cr.status, 200, JSON.stringify(cr.body));
      const rv = (cr.body as J).review;
      assert.equal(rv.inputs.useAwsAccount, true);
      assert.equal(rv.inputs.allowCostExplorer, true, 'Cost Explorer defaults on with the account');
      assert.equal(rv.inputs.region, 'eu-west-1');
      const wf = await workflow((cr.body as J).workflowId);
      assert.equal(wf.aws_access, 'project');
      assert.equal(wf.engine, 'claude-code');
      assert.equal(wf.trust_tools, 1);
      assert.match(wf.goal, /aws ce get-cost-and-usage/);
      assert.equal((await awsEnvForWorkflow(wf))?.AWS_ACCESS_KEY_ID, KEYS.accessKeyId);
      await settle(rv.id);
    } finally {
      delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
      await getCredentialsRepository().delete(cred.id);
    }
  });

  it('create refuses useAwsAccount without a default account, on a local engine, and Cost Explorer without the account', async () => {
    const noAcc = await fetchJson(baseUrl, `/api/projects/${noAccountProjectId}/cost-reviews`, {
      method: 'POST', body: { workload: { text: 'x' }, useAwsAccount: true }, cookie: admin,
    });
    assert.equal(noAcc.status, 400);
    assert.match((noAcc.body as J).error, /no default AWS account/);
    const local = await create({ workload: { text: 'x' }, useAwsAccount: true });
    assert.equal(local.status, 400);
    assert.match((local.body as J).error, /runs in the cloud/);
    const ce = await create({ workload: { text: 'x' }, allowCostExplorer: true });
    assert.equal(ce.status, 400);
    assert.match((ce.body as J).error, /Cost Explorer/);
    assert.equal((await getCostReviewRepository().listByProject(noAccountProjectId)).length, 0);
  });

  it('create and refresh refuse useAwsAccount on Cursor and Codex in the cloud, whose runners pass no AWS keys', async () => {
    const cred = await getCredentialsRepository().create({
      id: generateId(), user_id: editorId, engine: 'cursor', name: 'Cursor', mode: 'api_key', secret_enc: null,
      extra_config: '{}', is_default: 1, last4: '', created_at: now(), updated_at: now(), updated_by: null,
    });
    const saved = process.env.PORTAL_CURSOR_AGENTCORE_RUNTIME_ARN;
    process.env.PORTAL_CURSOR_AGENTCORE_RUNTIME_ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/c';
    try {
      const count = (await getCostReviewRepository().listByProject(projectId)).length;
      const r = await create({ workload: { text: 'x' }, useAwsAccount: true, credentialId: cred.id }, editor);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.match((r.body as J).error, /Claude or Kiro/);
      assert.equal((await getCostReviewRepository().listByProject(projectId)).length, count, 'nothing was stored');
      // Without the account the same sign-in is fine.
      const ok = await create({ workload: { text: 'x' }, credentialId: cred.id }, editor);
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      await settle((ok.body as J).review.id);
      const re = await api(`/${(ok.body as J).review.id}/refresh`, { method: 'POST', body: { useAwsAccount: true, credentialId: cred.id }, cookie: editor });
      assert.equal(re.status, 400, JSON.stringify(re.body));
      assert.match((re.body as J).error, /Claude or Kiro/);
    } finally {
      if (saved === undefined) delete process.env.PORTAL_CURSOR_AGENTCORE_RUNTIME_ARN; else process.env.PORTAL_CURSOR_AGENTCORE_RUNTIME_ARN = saved;
      await getCredentialsRepository().delete(cred.id);
    }
  });

  it('create refuses when no source is given', async () => {
    const count = (await getCostReviewRepository().listByProject(projectId)).length;
    for (const body of [{}, { workload: { text: '   ', numbers: { users: 10 } } }]) {
      const r = await create(body);
      assert.equal(r.status, 400);
      assert.equal((r.body as J).error, NO_SOURCE);
    }
    assert.equal((await getCostReviewRepository().listByProject(projectId)).length, count, 'nothing was stored');
  });

  it('create refuses when no chosen document is ready', async () => {
    const processing = await knowledgeDoc('processing');
    const r = await create({ docIds: [processing] });
    assert.equal(r.status, 400);
    assert.equal((r.body as J).error, NO_SOURCE);

    const ready = await knowledgeDoc('ready');
    const ok = await create({ docIds: [processing, ready] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const wf = await workflow((ok.body as J).workflowId);
    assert.match(wf.goal, /docs\/md\//);
    const staged = fs.readdirSync(path.join(String(wf.work_dir), 'docs', 'md'));
    assert.equal(staged.length, 1);
    assert.match(staged[0], /^solution-design-/);
    assert.deepEqual((ok.body as J).review.doc_ids, [processing, ready]);
    await settle((ok.body as J).review.id);
  });

  it('create rejects bad workload numbers', async () => {
    const post = (raw: string) => fetch(`${baseUrl}/api/projects/${projectId}/cost-reviews`, {
      method: 'POST', headers: { cookie: admin, 'content-type': 'application/json', 'x-requested-with': 'agent-portal', connection: 'close' }, body: raw,
    });
    for (const [field, value] of [['users', '"abc"'], ['requestsPerDay', '-1'], ['storageGb', '1e309']]) {
      const r = await post(`{"workload":{"text":"An API","numbers":{"${field}":${value}}}}`);
      assert.equal(r.status, 400, `${field}=${value}`);
      assert.match((await r.json()).error, new RegExp(`workload\\.numbers\\.${field}`));
    }
  });

  it('refresh while generating is 409; refresh with useAwsAccount after the account was removed is 400', async () => {
    const p = await newProject('Refresh');
    const accountId = await addAccount(p.id);
    const cred = await getCredentialsRepository().create({
      id: generateId(), user_id: editorId, engine: 'claude-code', name: 'Claude', mode: 'api_key', secret_enc: null,
      extra_config: '{}', is_default: 1, last4: '', created_at: now(), updated_at: now(), updated_by: null,
    });
    await fetchJson(baseUrl, `/api/projects/${p.id}/members`, { method: 'POST', body: { userId: editorId, role: 'editor' }, cookie: admin });
    process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/x';
    try {
      const url = `/api/projects/${p.id}/cost-reviews`;
      const cr = await fetchJson(baseUrl, url, { method: 'POST', body: { workload: { text: 'An API' }, useAwsAccount: true }, cookie: editor });
      assert.equal(cr.status, 200, JSON.stringify(cr.body));
      const id = (cr.body as J).review.id;
      const busy = await fetchJson(baseUrl, `${url}/${id}/refresh`, { method: 'POST', body: {}, cookie: editor });
      assert.equal(busy.status, 409);

      await getCostReviewRepository().update(p.id, id, { pending_workflow_id: null, status: 'ready' });
      const del = await fetchJson(baseUrl, `/api/projects/${p.id}/aws-accounts/${accountId}`, { method: 'DELETE', cookie: admin });
      assert.equal(del.status, 200);
      const gone = await fetchJson(baseUrl, `${url}/${id}/refresh`, { method: 'POST', body: {}, cookie: editor });
      assert.equal(gone.status, 400);
      assert.match((gone.body as J).error, /no default AWS account/);
      assert.equal((await getCostReviewRepository().getByProjectAndId(p.id, id))?.pending_workflow_id, null, 'no run was started');

      // Turned off, the same review runs again without the account, with the changed workload.
      const again = await fetchJson(baseUrl, `${url}/${id}/refresh`, {
        method: 'POST', body: { useAwsAccount: false, workload: { text: 'An API, 900 users' } }, cookie: editor,
      });
      assert.equal(again.status, 202, JSON.stringify(again.body));
      assert.equal((again.body as J).review.inputs.workload.text, 'An API, 900 users');
      assert.equal((await workflow((again.body as J).workflowId)).aws_access, 'none');
    } finally {
      delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
      await getCredentialsRepository().delete(cred.id);
    }
  });

  it('refresh re-reads the attachments that are still kept, and is 400 only when no source is left', async () => {
    const attachment = async (name: string) => {
      const file = path.join(tmpDir, `${generateId()}-${name}`);
      fs.writeFileSync(file, `# ${name}`);
      const id = generateId();
      await getAiAttachmentRepository().create({
        id, project_id: projectId, filename: name, original_name: name, mime_type: 'text/markdown', size: 10, kind: 'document',
        file_path: file, parent_kind: null, parent_id: null, uploaded_by: null, created_at: now(),
      });
      return id;
    };
    const kept = await attachment('kept-design.md');
    const gone = await attachment('swept-notes.md');
    const cr = await create({ attachmentIds: [kept, gone] });
    assert.equal(cr.status, 200, JSON.stringify(cr.body));
    const id = (cr.body as J).review.id;
    await settle(id);
    await getAiAttachmentRepository().deleteByIds([gone]);

    const view = (await api(`/${id}`)).body as J;
    assert.deepEqual(view.review.attachments.map((a: J) => a.id), [kept]);
    assert.equal(view.review.attachments_missing, 1, 'the form can say one attached file is gone');

    const rf = await api(`/${id}/refresh`, { method: 'POST', body: {} });
    assert.equal(rf.status, 202, JSON.stringify(rf.body));
    const wf = await workflow((rf.body as J).workflowId);
    assert.match(wf.goal, /kept-design\.md/);
    assert.doesNotMatch(wf.goal, /swept-notes\.md/);
    assert.deepEqual(fs.readdirSync(path.join(String(wf.work_dir), 'attachments')), ['kept-design.md']);
    await settle(id);

    await getAiAttachmentRepository().deleteByIds([kept]);
    const none = await api(`/${id}/refresh`, { method: 'POST', body: {} });
    assert.equal(none.status, 400);
    assert.equal((none.body as J).error, NO_SOURCE);
    assert.equal((await getCostReviewRepository().getByProjectAndId(projectId, id))?.pending_workflow_id, null, 'no run was started');
  });

  it('import stores version 1 with derived totals; a bad spec is 400 with the validator message', async () => {
    const bad = await api('/import', { method: 'POST', body: { spec: review({ components: [] }) } });
    assert.equal(bad.status, 400);
    let expected = '';
    try { validateCostReview(review({ components: [] })); } catch (e) { expected = (e as Error).message; }
    assert.ok(expected);
    assert.equal((bad.body as J).error, expected);

    const im = await api('/import', { method: 'POST', body: { spec: JSON.stringify(review()), name: 'Imported review' } });
    assert.equal(im.status, 200, JSON.stringify(im.body));
    const rv = (im.body as J).review;
    assert.equal(rv.title, 'Imported review');
    assert.equal(rv.status, 'ready');
    assert.equal(rv.version, 1);
    assert.equal(rv.stats.components, 2);
    const got = (await api(`/${rv.id}`)).body as J;
    assert.deepEqual(got.spec.totals, { monthly: { low: 79, high: 109 }, saving: { low: 20, high: 30 }, billedOther: 29, spent: 29 });
    assert.deepEqual(got.spec.statuses, { c1: 'ok', c2: 'saving' });
    assert.equal(got.spec.assumedCount, 1);
    assert.equal(got.latestVersion.source, 'import');

    const v2 = await api(`/${rv.id}/import`, { method: 'POST', body: { spec: review({ title: 'Loan portal v2' }) } });
    assert.equal((v2.body as J).version, 2);
    const versions = (await api(`/${rv.id}/versions`)).body as J;
    assert.deepEqual(versions.versions.map((v: J) => v.version), [2, 1]);
    assert.equal(versions.versions[0].spec, undefined, 'the list leaves the specs out');
    const one = (await api(`/${rv.id}/versions/1`)).body as J;
    assert.equal(one.spec.title, 'Loan portal');
    assert.equal((await api(`/${rv.id}/versions/9`)).status, 404);
  });

  it('processCostReviewOutput stores cost-review.json', async () => {
    const { id, workflowId } = await pendingReview();
    const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
    fs.mkdirSync(path.join(dir, 'repos', 'shop'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'repos', 'shop', 'cost-review.json'), JSON.stringify(review({ title: 'From a repository' })));
    fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(review({ title: 'From the run' })));
    await processCostReviewOutput(workflowId, '', dir);
    const got = (await api(`/${id}`)).body as J;
    assert.equal(got.review.status, 'ready');
    assert.equal(got.review.generating, false);
    assert.equal(got.review.version, 1);
    assert.equal(got.spec.title, 'From the run');
    assert.equal(got.spec.totals.monthly.low, 79);
    assert.equal(got.latestVersion.source, 'agent');
    assert.equal(got.latestVersion.workflow_id, workflowId);
  });

  it('processCostReviewOutput skips repos/ and reads the reply\'s json block', async () => {
    const { id, workflowId } = await pendingReview();
    const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
    fs.mkdirSync(path.join(dir, 'repos', 'shop'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'repos', 'shop', 'cost-review.json'), JSON.stringify(review({ title: 'From a repository' })));
    const runId = await runWith(workflowId, [
      { type: 'run-complete', payload: { result: `Done.\n\`\`\`json\n${JSON.stringify(review({ title: 'From the reply' }))}\n\`\`\`\nAbout $79-109 a month.` } },
    ]);
    await processCostReviewOutput(workflowId, runId, dir);
    const got = (await api(`/${id}`)).body as J;
    assert.equal(got.review.status, 'ready');
    assert.equal(got.spec.title, 'From the reply');
    assert.equal(got.latestVersion.run_id, runId);
  });

  it('processCostReviewOutput with no file and no block sets error on a first run', async () => {
    const { id, workflowId } = await pendingReview();
    await processCostReviewOutput(workflowId, '', fs.mkdtempSync(path.join(tmpDir, 'run-')));
    const r = await getCostReviewRepository().getByProjectAndId(projectId, id);
    assert.equal(r?.status, 'error');
    assert.match(String(r?.error), /without writing cost-review\.json/);
    assert.equal(r?.pending_workflow_id, null);
    assert.equal(r?.version, 0);
  });

  it('processCostReviewOutput keeps the previous version on a failed refresh', async () => {
    const { id, workflowId } = await pendingReview();
    const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
    fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(review()));
    await processCostReviewOutput(workflowId, '', dir);

    const rf = await api(`/${id}/refresh`, { method: 'POST', body: {} });
    assert.equal(rf.status, 202, JSON.stringify(rf.body));
    const wf2 = (rf.body as J).workflowId as string;
    fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(review({ connections: [{ from: 'c1', to: 'nope', label: 'x' }] })));
    await processCostReviewOutput(wf2, '', dir);
    const r = await getCostReviewRepository().getByProjectAndId(projectId, id);
    assert.equal(r?.status, 'ready');
    assert.equal(r?.version, 1);
    assert.match(String(r?.error), /could not be stored/);
    assert.equal(r?.pending_workflow_id, null);

    // A run that fails outright (the lifecycle's failed hook) also keeps it.
    const rf2 = await api(`/${id}/refresh`, { method: 'POST', body: {} });
    await failCostReviewRun((rf2.body as J).workflowId, 'Run timed out');
    const r2 = await getCostReviewRepository().getByProjectAndId(projectId, id);
    assert.equal(r2?.status, 'ready');
    assert.equal(r2?.error, 'Run timed out');
    assert.equal(await costReviewForWorkflow(projectId, (rf2.body as J).workflowId), null);
  });

  it('a run that cannot start ends the review (error, or ready with the previous version) and frees Re-run', async () => {
    const waitIdle = async (id: string) => {
      for (let i = 0; i < 200; i++) {
        const r = await getCostReviewRepository().getByProjectAndId(projectId, id);
        if (!r?.pending_workflow_id) return r;
        await new Promise((res) => setTimeout(res, 10));
      }
      return getCostReviewRepository().getByProjectAndId(projectId, id);
    };
    const limit = 'The portal is already running 4 agent runs. Wait for one to finish before starting another.';
    setCostReviewRunStarterForTests(async () => { throw new Error(limit); });
    try {
      // A first run: no version to keep, so the review shows the error.
      const { id, workflowId } = await pendingReview();
      const r = await waitIdle(id);
      assert.equal(r?.pending_workflow_id, null, 'no run is waiting');
      assert.equal(r?.status, 'error');
      assert.match(String(r?.error), /already running 4 agent runs/);
      assert.equal((await workflow(workflowId)).status, 'failed');

      // A re-run that cannot start keeps the version it had.
      await api(`/${id}/import`, { method: 'POST', body: { spec: review() } });
      const rf = await api(`/${id}/refresh`, { method: 'POST', body: {} });
      assert.equal(rf.status, 202, JSON.stringify(rf.body));
      const r2 = await waitIdle(id);
      assert.equal(r2?.pending_workflow_id, null);
      assert.equal(r2?.status, 'ready');
      assert.equal(r2?.version, 1);
      assert.match(String(r2?.error), /already running 4 agent runs/);
      assert.equal((await workflow((rf.body as J).workflowId)).status, 'failed');
    } finally {
      setCostReviewRunStarterForTests(async (wid) => { started.push(wid); });
    }
  });

  it('processCostReviewOutput counts aws ce calls', async () => {
    const { id, workflowId } = await pendingReview();
    // The count is stored only for a run that was allowed Cost Explorer.
    await getCostReviewRepository().update(projectId, id, {
      inputs: JSON.stringify({ workload: { text: 'An API', numbers: {} }, region: 'ap-southeast-2', useAwsAccount: true, allowCostExplorer: true, docIds: [] }),
    });
    const bash = (command: string) => ({ type: 'tool-start', payload: { toolName: 'Bash', toolInput: JSON.stringify({ command }) } });
    const runId = await runWith(workflowId, [
      bash('aws ce get-cost-and-usage --time-period Start=2026-09-01,End=2026-12-01 --granularity MONTHLY --metrics UnblendedCost'),
      bash('aws ce get-cost-forecast --metric UNBLENDED_COST'),
      { type: 'tool-start', payload: { toolName: 'execute_bash', toolInput: JSON.stringify({ command: 'aws ce get-dimension-values --dimension SERVICE' }) } },
      bash('aws s3 ls'),
      { type: 'tool-blocked', payload: { toolName: 'Bash', toolInput: JSON.stringify({ command: 'aws ce get-cost-and-usage' }), reason: 'no' } },
      { type: 'tool-start', payload: { toolName: 'Read', toolInput: JSON.stringify({ file_path: 'notes about aws ce usage' }) } },
      { type: 'run-complete', payload: { result: `\`\`\`json\n${JSON.stringify(review())}\n\`\`\`` } },
    ]);
    await processCostReviewOutput(workflowId, runId, '');
    const got = (await api(`/${id}`)).body as J;
    assert.equal(got.spec.dataSources.costExplorerCalls, 3);
  });

  it('processCostReviewOutput leaves costExplorerCalls unset when Cost Explorer was not allowed', async () => {
    const { id, workflowId } = await pendingReview();
    const runId = await runWith(workflowId, [
      { type: 'tool-start', payload: { toolName: 'Bash', toolInput: JSON.stringify({ command: 'ls' }) } },
      { type: 'run-complete', payload: { result: `\`\`\`json\n${JSON.stringify(review())}\n\`\`\`` } },
    ]);
    await processCostReviewOutput(workflowId, runId, '');
    const got = (await api(`/${id}`)).body as J;
    assert.equal(got.review.status, 'ready');
    assert.equal(got.spec.dataSources.costExplorerCalls, undefined, 'no "0 Cost Explorer calls" for a run that could not call it');
    const md = await fetch(`${baseUrl}/api/projects/${projectId}/cost-reviews/${id}/versions/1/download?format=md`, { headers: { cookie: admin } });
    assert.doesNotMatch(await md.text(), /Cost Explorer calls/);
  });

  it('countCostExplorerCalls sees global options before ce, and gives null when a shell command was not recorded', () => {
    const ev = (toolName: string, toolInput: string) => ({ type: 'tool-start', payload: JSON.stringify({ toolName, toolInput }) });
    const cmd = (command: string) => ev('Bash', JSON.stringify({ command }));
    assert.equal(countCostExplorerCalls([
      cmd('aws --region ap-southeast-1 ce get-cost-and-usage --granularity MONTHLY'),
      cmd('aws --no-cli-pager --output json ce get-cost-forecast'),
      cmd('aws --region=us-east-1 ce get-dimension-values'),
      cmd('aws --profile x s3 ls'),
      cmd('aws ec2 describe-instances --filters Name=tag:ce,Values=1'),
    ]), 3);
    assert.equal(countCostExplorerCalls([cmd('aws ce get-cost-and-usage'), ev('shell', '{}')]), null, 'a Kiro-style call hides its command');
    assert.equal(countCostExplorerCalls([ev('Read', '{}'), cmd('aws ce get-cost-and-usage')]), 1, 'only shell calls matter');
  });

  it('processCostReviewOutput leaves costExplorerCalls unset when a shell command was not recorded', async () => {
    const { id, workflowId } = await pendingReview();
    const runId = await runWith(workflowId, [
      { type: 'tool-start', payload: { toolName: 'Bash', toolInput: JSON.stringify({ command: 'aws ce get-cost-and-usage' }) } },
      { type: 'tool-start', payload: { toolName: 'shell', toolInput: '{}' } },
      { type: 'run-complete', payload: { result: `\`\`\`json\n${JSON.stringify(review())}\n\`\`\`` } },
    ]);
    await processCostReviewOutput(workflowId, runId, '');
    const got = (await api(`/${id}`)).body as J;
    assert.equal(got.review.status, 'ready');
    assert.equal(got.spec.dataSources.costExplorerCalls, undefined);
    const md = await fetch(`${baseUrl}/api/projects/${projectId}/cost-reviews/${id}/versions/1/download?format=md`, { headers: { cookie: admin } });
    assert.doesNotMatch(await md.text(), /Cost Explorer calls/);
  });

  it('processCostReviewOutput leaves costExplorerCalls unset for Kiro on AgentCore', async () => {
    // Created first: with a Kiro runtime set, a Create run needs a sign-in. The run is then the Kiro cloud one.
    const { id, workflowId } = await pendingReview();
    await getSessionsRepository().updateWorkflow(workflowId, { engine: 'kiro' });
    const saved = process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN;
    process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/k';
    try {
      const runId = await runWith(workflowId, [
        { type: 'run-complete', payload: { result: `\`\`\`json\n${JSON.stringify(review())}\n\`\`\`` } },
      ]);
      await processCostReviewOutput(workflowId, runId, '');
      const got = (await api(`/${id}`)).body as J;
      assert.equal(got.review.status, 'ready');
      assert.equal(got.spec.dataSources.costExplorerCalls, undefined);
    } finally {
      if (saved === undefined) delete process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN; else process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN = saved;
    }
  });

  it('processCostReviewOutput with invalid JSON or an invalid spec on a first run sets error and stores no version', async () => {
    for (const [content, pattern] of [
      ['{"title": "Broken", "components": [', /not valid JSON/],
      [JSON.stringify(review({ connections: [{ from: 'c1', to: 'nope', label: 'x' }] })), /nope/],
    ] as const) {
      const { id, workflowId } = await pendingReview();
      const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
      fs.writeFileSync(path.join(dir, 'cost-review.json'), content);
      await processCostReviewOutput(workflowId, '', dir);
      const r = await getCostReviewRepository().getByProjectAndId(projectId, id);
      assert.equal(r?.status, 'error');
      assert.match(String(r?.error), /^The cost review could not be stored: /);
      assert.match(String(r?.error), pattern);
      assert.equal(r?.pending_workflow_id, null);
      assert.equal(r?.version, 0);
      assert.deepEqual(await getCostReviewRepository().listVersions(id), []);
    }
  });

  it('processCostReviewOutput forces awsAccount not-used when aws_access was none', async () => {
    const { id, workflowId } = await pendingReview();
    assert.equal((await workflow(workflowId)).aws_access, 'none');
    const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
    fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(review()));
    await processCostReviewOutput(workflowId, '', dir);
    const ds = ((await api(`/${id}`)).body as J).spec.dataSources;
    assert.equal(ds.awsAccount, 'not-used');
    assert.equal(ds.costExplorer, 'not-used');
    assert.equal(ds.costExplorerCalls, undefined, 'a run without Cost Explorer gets no call count, not 0');
    assert.ok(ds.notes.some((n: string) => /no AWS access/.test(n)));
  });

  it('downloads json, md and docx, and refuses an unknown format', async () => {
    const im = await api('/import', { method: 'POST', body: { spec: review() } });
    const rv = (im.body as J).review;
    const dl = (format: string) => fetch(`${baseUrl}/api/projects/${projectId}/cost-reviews/${rv.id}/versions/1/download?format=${format}`, { headers: { cookie: admin } });

    const json = await dl('json');
    assert.equal(json.status, 200);
    assert.match(String(json.headers.get('content-disposition')), /-v1\.cost-review\.json"/);
    const spec = await json.json();
    assert.equal(spec.title, 'Loan portal');
    assert.equal(spec.totals.monthly.high, 109, 'with the derived values');

    const md = await dl('md');
    assert.equal(md.status, 200);
    assert.match(String(md.headers.get('content-type')), /text\/markdown/);
    assert.match(String(md.headers.get('content-disposition')), /\.cost-review\.md"/);
    const text = await md.text();
    assert.match(text, /^# Loan portal/);
    assert.match(text, /NAT carries S3 traffic/);

    const docx = await dl('docx');
    assert.equal(docx.status, 200);
    assert.match(String(docx.headers.get('content-type')), /wordprocessingml/);
    const buf = Buffer.from(await docx.arrayBuffer());
    assert.ok(buf.length > 0);
    assert.equal(buf.subarray(0, 2).toString('latin1'), 'PK');

    assert.equal((await dl('pdf')).status, 400);
  });

  describe('evidence', () => {
    const model = { engine: 'claude-code' as const, credentialId: null, model: 'haiku-x', label: 'x' };
    const asked: string[] = [];
    let reply = '{"f1":{"status":"unsupported","reason":"The section does not say that"}}';
    before(() => {
      setVerifierModelForTest(model);
      setAssistantGenerationForTest(async (_s, _u, userId) => { asked.push(userId); return reply; });
    });
    after(() => { setVerifierModelForTest(null); setAssistantGenerationForTest(null); });

    async function citedReview(): Promise<{ id: string; docId: string; version: J }> {
      const docId = await knowledgeDoc('ready');
      const spec = review({ findings: [{ ...(review().findings as J[])[0], sources: [{ kind: 'doc', doc: docId, section: 'Solution design' }] }] });
      const { id, workflowId } = await pendingReview();
      const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
      fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(spec));
      await processCostReviewOutput(workflowId, '', dir);
      return { id, docId, version: ((await api(`/${id}/versions/1`)).body as J) };
    }

    it('verifies each finding after generation on the generating user\'s subscription', async () => {
      asked.length = 0;
      const { id, version } = await citedReview();
      assert.equal(version.verification.f1.status, 'unsupported');
      assert.equal(version.verification.f1.reason, 'The section does not say that');
      assert.equal(version.verification.f1.sources.length, 1);
      assert.deepEqual(asked, [(await getCostReviewRepository().getByProjectAndId(projectId, id))!.created_by]);
    });

    it('a repository change to the cited lines makes the finding stale with no model call', async () => {
      const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
      const git = (...args: string[]) => execFileSync('git', args, { cwd: clone, encoding: 'utf8', env }).trim();
      const clone = path.join(config.dataDir, 'projects', projectSlug, 'repos', 'app');
      fs.mkdirSync(clone, { recursive: true });
      git('init', '-b', 'main');
      fs.writeFileSync(path.join(clone, 'vpc.ts'), 'nat: true\nother\n');
      git('add', '-A');
      git('commit', '-m', 'init');
      const spec = review({ findings: [{ ...(review().findings as J[])[0], sources: [{ kind: 'repo', repo: 'app', path: 'vpc.ts', lines: [1, 1], commit: git('rev-parse', 'HEAD') }] }] });
      const { id, workflowId } = await pendingReview();
      const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
      fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(spec));
      await processCostReviewOutput(workflowId, '', dir);
      assert.equal(((await api(`/${id}/versions/1`)).body as J).verification.f1.status, 'unsupported');
      fs.writeFileSync(path.join(clone, 'vpc.ts'), 'nat: false\nother\n');
      git('commit', '-am', 'remove nat');
      const asking = asked.length;
      assert.equal(((await api(`/${id}/versions/1`)).body as J).verification.f1.status, 'stale');
      assert.equal(asked.length, asking);
    });

    it('a re-run is verified on the subscription of the person who started it; an ignored citation is noted', async () => {
      asked.length = 0;
      const f = (review().findings as J[])[0];
      const docId = await knowledgeDoc('ready');
      const spec = review({ findings: [
        { ...f, sources: [{ kind: 'person', by: 'me', at: 'x', statement: 'y' }] },
        { ...f, id: 'f2', title: 'Second', sources: [{ kind: 'doc', doc: docId, section: 'Solution design' }] },
      ] });
      const { id } = await pendingReview();
      await settle(id);
      const re = await api(`/${id}/refresh`, { method: 'POST', body: {}, cookie: editor });
      assert.equal(re.status, 202, JSON.stringify(re.body));
      const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
      fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(spec));
      await processCostReviewOutput((re.body as J).workflowId, '', dir);
      const v = ((await api(`/${id}/versions/1`)).body as J).verification.f1;
      assert.equal(v.status, 'no citation');
      assert.deepEqual(asked, [editorId]);
      assert.match(v.reason, /1 citation ignored: person citations are made in the portal/);
    });

    it('a viewer cannot verify, an editor can, and a running review answers 409', async () => {
      const { id } = await citedReview();
      assert.equal((await api(`/${id}/versions/1/verify`, { method: 'POST', cookie: viewer })).status, 403);
      const ok = await api(`/${id}/versions/1/verify`, { method: 'POST', cookie: editor });
      assert.equal(ok.status, 200);
      assert.equal((ok.body as J).verification.f1.status, 'unsupported', 'an unchanged claim keeps its verdict');
      await getCostReviewRepository().update(projectId, id, { pending_workflow_id: 'wf-running' });
      assert.equal((await api(`/${id}/versions/1/verify`, { method: 'POST', cookie: editor })).status, 409);
      await settle(id);
    });

    it('opening a version after the source changed shows stale with no model call; the export prints status and reason', async () => {
      reply = '{"f1":{"status":"supported","reason":"It does"}}';
      const { id, docId } = await citedReview();
      await api(`/${id}/versions/1/verify`, { method: 'POST', cookie: editor });
      fs.writeFileSync(path.join(config.dataDir, 'projects', projectSlug, 'docs', 'md', `${docId}.md`), '# Solution design\nThree Lambdas now.');
      const before = asked.length;
      const got = (await api(`/${id}/versions/1`)).body as J;
      assert.equal(got.verification.f1.status, 'stale');
      assert.equal(asked.length, before);
      const md = await (await fetch(`${baseUrl}/api/projects/${projectId}/cost-reviews/${id}/versions/1/download?format=md`, { headers: { cookie: admin } })).text();
      assert.match(md, /Verification: stale\. It does/);
    });

    it('I1: Re-check of a stale repo citation cites the head, the model judges the new code, and the route returns what a reload shows', async () => {
      const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
      const clone = path.join(config.dataDir, 'projects', projectSlug, 'repos', 'app2');
      const git = (...args: string[]) => execFileSync('git', args, { cwd: clone, encoding: 'utf8', env }).trim();
      fs.mkdirSync(clone, { recursive: true });
      git('init', '-q', '-b', 'main');
      fs.writeFileSync(path.join(clone, 'vpc.ts'), 'nat: true\nother\n');
      git('add', '-A'); git('commit', '-qm', 'init');
      reply = '{"f1":{"status":"supported","reason":"NAT is on"}}';
      const spec = review({ findings: [{ ...(review().findings as J[])[0], sources: [{ kind: 'repo', repo: 'app2', path: 'vpc.ts', lines: [1, 1], commit: git('rev-parse', 'HEAD') }] }] });
      const { id, workflowId } = await pendingReview();
      const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));
      fs.writeFileSync(path.join(dir, 'cost-review.json'), JSON.stringify(spec));
      await processCostReviewOutput(workflowId, '', dir);
      fs.writeFileSync(path.join(clone, 'vpc.ts'), 'nat: false\nother\n');
      git('commit', '-qam', 'remove nat');
      const head = git('rev-parse', 'HEAD');
      assert.equal(((await api(`/${id}/versions/1`)).body as J).verification.f1.status, 'stale');
      reply = '{"f1":{"status":"unsupported","reason":"NAT is off now"}}';
      const re = await api(`/${id}/versions/1/verify`, { method: 'POST', cookie: editor });
      assert.equal(re.status, 200, JSON.stringify(re.body));
      assert.equal((re.body as J).verification.f1.status, 'unsupported');
      const got = (await api(`/${id}/versions/1`)).body as J;
      assert.equal(got.verification.f1.status, 'unsupported', 'a reload shows the same, no longer stale');
      assert.equal(got.spec.findings[0].sources[0].commit, head);
      // The route returns the presented verdicts: a later change shows stale in its answer too.
      fs.writeFileSync(path.join(clone, 'vpc.ts'), 'nat: maybe\nother\n');
      git('commit', '-qam', 'again');
      setVerifierModelForTest(new Error('down'));
      try {
        const none = await api(`/${id}/versions/1/verify`, { method: 'POST', cookie: editor });
        assert.equal(none.status, 400, 'I7: no sign-in');
        assert.match(JSON.stringify(none.body), /stored verdicts were not changed/);
      } finally { setVerifierModelForTest(model); }
      const kept = (await getCostReviewRepository().getVersionByNumber(id, 1))!;
      assert.equal(JSON.parse(kept.verification!).f1.reason, 'NAT is off now', 'the stored verdict is unchanged');
      assert.equal(JSON.parse(kept.spec).findings[0].sources[0].commit, head, 'and so is the cited commit');
    });

    it('M2: the viewer is told when the check after generation has finished', async () => {
      const events: J[] = [];
      const res = { writableEnded: false, write: (d: string) => { events.push(JSON.parse(d.replace(/^data: /, ''))); return true; }, on: () => res, end: () => undefined };
      const stop = addLiveSubscriber(projectId, res as unknown as ServerResponse);
      try { await citedReview(); } finally { stop(); }
      const updates = events.filter((e) => e.type === 'cost-reviews.updated');
      assert.ok(updates.length >= 2);
      assert.equal(updates.at(-1)!.verified, 1, 'the last update says the verdicts of version 1 are stored');
    });
  });

  it('delete removes the review and versions', async () => {
    const im = await api('/import', { method: 'POST', body: { spec: review() } });
    const id = (im.body as J).review.id;
    await api(`/${id}/import`, { method: 'POST', body: { spec: review() } });
    assert.equal((await getCostReviewRepository().listVersions(id)).length, 2);
    const del = await api(`/${id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal((await api(`/${id}`)).status, 404);
    assert.deepEqual(await getCostReviewRepository().listVersions(id), []);
  });
});
