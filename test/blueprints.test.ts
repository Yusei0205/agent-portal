/**
 * Blueprints: the spec checks (blueprint-spec.ts), the routes and run output (blueprints.ts), and both repositories.
 *
 *   - validateBlueprint keeps known fields, checks every diagram and refuses broken specs with a message for people
 *   - blueprintFromReply / composeBlueprintPrompt
 *   - create (revisit needs a repository, design needs a brief), import, get, versions, download, delete
 *   - processBlueprintOutput stores blueprint.json or the reply's json block, and reports what was wrong
 *   - the DynamoDB repository against an in-memory table
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import {
  BlueprintError,
  BLUEPRINT_LIMITS,
  blueprintFromReply,
  blueprintStats,
  composeBlueprintPrompt,
  validateBlueprint,
} from '../server/blueprint-spec.ts';
import { processBlueprintOutput } from '../server/blueprints.ts';
import { getBlueprintRepository } from '../server/repositories/blueprints-data.ts';
import { DynamoDbBlueprintRepository } from '../server/repositories/blueprints-data-dynamodb.ts';

// ── A spec that uses every section ────────────────────────────────────────────

function fullSpec(): Record<string, unknown> {
  return {
    title: 'Checkout service',
    summary: { simple: 'Takes orders and **charges** cards.', detail: 'Built on Express.' },
    architecture: {
      mermaid: 'flowchart LR\n  Web --> API\n  API --> DB[(Orders)]',
      notes: 'One region.',
      components: [{ id: 'api', name: 'API', description: 'Express app', files: ['shop/server/app.ts'] }],
    },
    flows: [{
      id: 'pay',
      title: 'Pay for an order',
      mermaid: 'sequenceDiagram\n  Web->>API: POST /pay\n  API-->>Web: 200',
      steps: [{ text: 'The browser posts the order.', from: 'Web', to: 'API', files: ['shop/server/pay.ts:12'] }, 'The API answers.'],
    }],
    changes: [{
      title: 'Queue payments',
      before: { mermaid: 'flowchart LR\n  API --> Bank', text: 'Synchronous.' },
      after: 'Payments go through a queue.',
      files: [{ path: 'shop/server/pay.ts', change: 'changed', note: 'enqueue' }, 'shop/server/worker.ts'],
      risks: ['Duplicate charges if retried'],
    }],
    tasks: [
      { id: 't1', title: 'Add the queue', size: 'm' },
      { id: 't2', title: 'Move charging to a worker', depends_on: ['t1'] },
    ],
    decisions: [{ title: 'Use SQS', decision: 'SQS over Kafka', context: 'Small volume' }],
    open_questions: ['Which region?'],
    extra: 'dropped',
  };
}

async function rejects(spec: unknown, pattern: RegExp): Promise<void> {
  await assert.rejects(validateBlueprint(spec), (e: unknown) => {
    assert.ok(e instanceof BlueprintError, `a BlueprintError, got ${String(e)}`);
    assert.match((e as Error).message, pattern);
    return true;
  });
}

describe('validateBlueprint', () => {
  it('keeps every section and drops unknown fields', async () => {
    const b = await validateBlueprint(fullSpec());
    assert.equal(b.version, 1);
    assert.equal(b.title, 'Checkout service');
    assert.equal((b as unknown as Record<string, unknown>).extra, undefined);
    assert.equal(b.architecture?.components[0].id, 'api');
    assert.equal(b.flows[0].steps.length, 2);
    assert.equal(b.flows[0].steps[1].text, 'The API answers.');
    assert.equal(b.changes[0].after.text, 'Payments go through a queue.');
    assert.equal(b.changes[0].files[1].change, 'changed');
    assert.equal(b.tasks[0].size, 'M');
    assert.deepEqual(b.tasks[1].depends_on, ['t1']);
    assert.deepEqual(blueprintStats(b), { components: 1, flows: 1, changes: 1, tasks: 2, decisions: 1, questions: 1 });
  });

  it('reads a JSON string and a plain-text summary', async () => {
    const b = await validateBlueprint(JSON.stringify({ title: 'T', summary: 'Plain.', tasks: ['Do it'] }));
    assert.equal(b.summary.simple, 'Plain.');
    assert.equal(b.tasks[0].id, 't1');
    assert.equal(b.architecture, null);
  });

  it('refuses specs a viewer could not show', async () => {
    await rejects('{not json', /not valid JSON/);
    await rejects({ summary: 'x', tasks: ['a'] }, /title is missing/);
    await rejects({ title: 'T', tasks: ['a'] }, /summary is missing/);
    await rejects({ title: 'T', summary: 'x' }, /at least one of/);
    await rejects({ title: 'T', summary: 'x', architecture: { mermaid: 'not a diagram' } }, /architecture diagram/);
    await rejects({ title: 'T', summary: 'x', architecture: { mermaid: 'flowchart LR\n  A --> B\n  click A "https://x"' } }, /click directives/);
    await rejects({ title: 'T', summary: 'x', tasks: [{ id: 'a', title: 'A', depends_on: ['b'] }] }, /not a task/);
    await rejects({ title: 'T', summary: 'x', tasks: [{ id: 'a', title: 'A', size: 'XL' }] }, /size must be/);
    await rejects({ title: 'T', summary: 'x', tasks: [{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }] }, /used twice/);
    await rejects({ title: 'T', summary: 'x', flows: [{ title: 'F' }] }, /needs a diagram or steps/);
    await rejects({ title: 'T', summary: 'x', changes: [{ title: 'C' }] }, /needs a before or an after/);
    await rejects({ title: 'T', summary: 'x', tasks: [{ id: 'bad id', title: 'A' }] }, /may only hold/);
    await rejects({ title: 'T', summary: 'x'.repeat(BLUEPRINT_LIMITS.jsonChars + 1), tasks: ['a'] }, /too big/);
  });
});

describe('blueprint prompt and reply', () => {
  it('finds the last json block that is a blueprint', () => {
    const reply = 'Done.\n```json\n{"a":1}\n```\nand\n```json\n{"title":"X"}\n```\nCovers it.';
    assert.equal(blueprintFromReply(reply)?.trim(), '{"title":"X"}');
    assert.equal(blueprintFromReply('no blocks'), null);
  });

  it('tells the agent where the code is and what file to write', () => {
    const p = composeBlueprintPrompt('revisit', 'How it works', [{ name: 'shop', slug: 'shop', default_branch: 'main' }], 'payments');
    assert.match(p, /^Blueprint request: revisit/);
    assert.match(p, /repos\/shop\//);
    assert.match(p, /blueprint\.json/);
    assert.match(p, /Brief: payments/);
    const d = composeBlueprintPrompt('design', 'New thing', [], 'a queue');
    assert.match(d, /There is no code yet/);
  });
});

// ── Routes ────────────────────────────────────────────────────────────────────

async function setupAdmin(baseUrl: string): Promise<string> {
  const r = await fetchJson(baseUrl, '/api/auth/setup', {
    method: 'POST',
    body: { email: `admin-${Date.now()}@test.com`, name: 'Admin', password: 'password1234', provider: 'demo' },
  });
  return r.cookie ?? '';
}

type J = Record<string, any>;

describe('Blueprint routes', () => {
  let baseUrl: string;
  let cookie: string;
  let projectId: string;
  let repoId: string;
  let tmpDir: string;

  before(async () => {
    ({ baseUrl } = await createTestServer());
    cookie = await setupAdmin(baseUrl);
    const p = await fetchJson(baseUrl, '/api/projects', { method: 'POST', body: { name: `Blueprint ${Date.now()}` }, cookie });
    projectId = (p.body as J).project.id;
    const r = await fetchJson(baseUrl, `/api/projects/${projectId}/repos`, {
      method: 'POST', body: { name: 'shop', url: 'https://github.com/example/shop', provider: 'github' }, cookie,
    });
    repoId = (r.body as J).repo.id;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-test-'));
  });

  after(async () => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await cleanup();
  });

  it('lists modes and limits', async () => {
    const r = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, { cookie });
    assert.equal(r.status, 200);
    assert.deepEqual((r.body as J).modes.map((m: J) => m.id), ['revisit', 'design']);
    assert.equal((r.body as J).limits.repos, BLUEPRINT_LIMITS.repos);
  });

  it('needs a repository to explain and a brief or repository to design', async () => {
    const a = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, { method: 'POST', body: { mode: 'revisit' }, cookie });
    assert.equal(a.status, 400);
    assert.match((a.body as J).error, /at least one repository/);
    const b = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, { method: 'POST', body: { mode: 'design' }, cookie });
    assert.equal(b.status, 400);
    const c = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, { method: 'POST', body: { mode: 'other', repoIds: [repoId] }, cookie });
    assert.equal(c.status, 400);
  });

  it('starts a run that writes the blueprint, and stores the file it wrote', async () => {
    const cr = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, {
      method: 'POST', body: { mode: 'revisit', repoIds: [repoId], brief: 'payments' }, cookie,
    });
    assert.equal(cr.status, 200, JSON.stringify(cr.body));
    const bp = (cr.body as J).blueprint;
    const workflowId = (cr.body as J).workflowId as string;
    assert.ok(workflowId);
    assert.equal(bp.title, 'How shop works');
    assert.equal(bp.mode, 'revisit');
    assert.deepEqual(bp.repo_ids, [repoId]);

    // The demo run may already have ended; point the blueprint at the run again, as a run that is still going would be.
    await getBlueprintRepository().update(projectId, bp.id, { pending_workflow_id: workflowId, status: 'generating' });
    fs.writeFileSync(path.join(tmpDir, 'blueprint.json'), JSON.stringify(fullSpec()));
    await processBlueprintOutput(workflowId, '', tmpDir);

    const got = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}`, { cookie });
    assert.equal(got.status, 200);
    const body = got.body as J;
    assert.equal(body.blueprint.status, 'ready');
    assert.equal(body.blueprint.version, 1);
    assert.equal(body.blueprint.generating, false);
    assert.equal(body.blueprint.stats.flows, 1);
    assert.equal(body.spec.title, 'Checkout service');
    assert.equal(body.latestVersion.source, 'agent');
  });

  it('keeps the last version and says why when a run writes a broken blueprint', async () => {
    const cr = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, {
      method: 'POST', body: { mode: 'design', brief: 'A payments queue' }, cookie,
    });
    assert.equal(cr.status, 200, JSON.stringify(cr.body));
    const bp = (cr.body as J).blueprint;
    assert.equal(bp.title, 'Design: A payments queue');
    const wf = (cr.body as J).workflowId as string;
    const dir = fs.mkdtempSync(path.join(tmpDir, 'run-'));

    await getBlueprintRepository().update(projectId, bp.id, { pending_workflow_id: wf, status: 'generating' });
    fs.writeFileSync(path.join(dir, 'blueprint.json'), JSON.stringify({ title: 'X', summary: 'y' }));
    await processBlueprintOutput(wf, '', dir);
    let b = await getBlueprintRepository().getByProjectAndId(projectId, bp.id);
    assert.equal(b?.status, 'error');
    assert.match(String(b?.error), /at least one of/);
    assert.equal(b?.pending_workflow_id, null);

    await getBlueprintRepository().update(projectId, bp.id, { pending_workflow_id: wf, status: 'generating' });
    fs.rmSync(path.join(dir, 'blueprint.json'));
    await processBlueprintOutput(wf, '', dir);
    b = await getBlueprintRepository().getByProjectAndId(projectId, bp.id);
    assert.match(String(b?.error), /without writing blueprint\.json/);
  });

  it('imports a spec, adds versions, downloads and deletes', async () => {
    const bad = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/import`, { method: 'POST', body: { spec: { title: 'x' } }, cookie });
    assert.equal(bad.status, 400);
    assert.match((bad.body as J).error, /summary/);

    const im = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/import`, { method: 'POST', body: { spec: fullSpec() }, cookie });
    assert.equal(im.status, 200, JSON.stringify(im.body));
    const bp = (im.body as J).blueprint;
    assert.equal(bp.status, 'ready');
    assert.equal(bp.version, 1);
    assert.equal(bp.title, 'Checkout service');

    const again = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/import`, { method: 'POST', body: { spec: fullSpec() }, cookie });
    assert.notEqual((again.body as J).blueprint.slug, bp.slug, 'a second one gets its own slug');

    const v2 = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}/import`, {
      method: 'POST', body: { spec: JSON.stringify({ ...fullSpec(), title: 'Checkout v2' }) }, cookie,
    });
    assert.equal(v2.status, 200);
    assert.equal((v2.body as J).version, 2);

    const versions = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}/versions`, { cookie });
    assert.deepEqual((versions.body as J).versions.map((v: J) => v.version), [2, 1]);
    assert.equal((versions.body as J).versions[0].spec, undefined, 'the list leaves the specs out');

    const one = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}/versions/1`, { cookie });
    assert.equal((one.body as J).spec.title, 'Checkout service');
    const missing = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}/versions/9`, { cookie });
    assert.equal(missing.status, 404);

    const dl = await fetch(`${baseUrl}/api/projects/${projectId}/blueprints/${bp.id}/versions/2/download`, { headers: { cookie } });
    assert.equal(dl.status, 200);
    assert.match(String(dl.headers.get('content-disposition')), /-v2\.blueprint\.json/);
    assert.equal((await dl.json()).title, 'Checkout v2');

    const del = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}`, { method: 'DELETE', cookie });
    assert.equal(del.status, 200);
    const gone = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints/${bp.id}`, { cookie });
    assert.equal(gone.status, 404);
    assert.deepEqual(await getBlueprintRepository().listVersions(bp.id), []);
  });

  it('refuses people without access', async () => {
    const r = await fetchJson(baseUrl, `/api/projects/${projectId}/blueprints`, {});
    assert.equal(r.status, 401);
  });
});

// ── DynamoDB repository against an in-memory table ────────────────────────────

type Item = Record<string, any>;

/** Just enough of DynamoDB for the blueprint repository: Put, Get, Update (SET), Delete and Query on PK + begins_with(SK). */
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

describe('DynamoDbBlueprintRepository', () => {
  const base = {
    title: 'T', slug: 't', mode: 'revisit', brief: '', repo_ids: '[]', status: 'ready', error: null,
    lead_agent: '', trust_tools: 0, attachment_ids: '[]', created_by: 'u1', created_at: '2026-01-01', updated_at: '2026-01-01',
  };

  it('stores, lists across pages, updates and deletes with versions', async () => {
    const db = memoryDynamo();
    const repo = new DynamoDbBlueprintRepository({ client: db as any, tableName: 't' });
    for (const n of [1, 2, 3]) {
      await repo.create({ ...base, id: `b${n}`, project_id: 'p1', slug: `s${n}`, updated_at: `2026-01-0${n}` });
    }
    await repo.create({ ...base, id: 'other', project_id: 'p2' });
    const list = await repo.listByProject('p1');
    assert.deepEqual(list.map((b) => b.id), ['b3', 'b2', 'b1']);
    assert.equal(await repo.slugExists('p1', 's2'), true);
    assert.equal(await repo.slugExists('p1', 'nope'), false);
    assert.equal(await repo.getByProjectAndId('p2', 'b1'), null, 'another project cannot read it');

    await repo.update('p1', 'b1', { status: 'error', error: 'boom', version: 2 });
    const b1 = await repo.getByProjectAndId('p1', 'b1');
    assert.equal(b1?.status, 'error');
    assert.equal(b1?.error, 'boom');
    assert.equal(b1?.version, 2);
    await repo.update('p1', 'missing', { status: 'x' }); // no throw

    for (const v of [1, 2, 3]) {
      await repo.createVersion({ blueprint_id: 'b1', version: v, spec: `{"v":${v}}`, source: 'agent', workflow_id: null, run_id: null, created_by: 'u1', created_at: 'now' });
    }
    assert.equal((await repo.getLatestVersion('b1'))?.version, 3);
    assert.deepEqual((await repo.listVersions('b1')).map((v) => v.version), [3, 2, 1]);
    assert.equal((await repo.getVersionByNumber('b1', 2))?.spec, '{"v":2}');

    await repo.delete('p1', 'b1');
    assert.equal(await repo.getByProjectAndId('p1', 'b1'), null);
    assert.deepEqual(await repo.listVersions('b1'), []);
    assert.equal((await repo.listByProject('p1')).length, 2);
  });
});
