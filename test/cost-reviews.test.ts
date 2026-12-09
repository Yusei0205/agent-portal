/**
 * Cost & architecture reviews: storage (both repositories).
 *
 *   - the SQLite repository on the fixture server: create, get, list, update, delete and versions
 *   - the DynamoDB repository against an in-memory table
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { getCostReviewRepository } from '../server/repositories/cost-reviews-data.ts';
import type { CostReviewRepository, CostReviewVersionRecord } from '../server/repositories/cost-reviews-data.ts';
import { DynamoDbCostReviewRepository } from '../server/repositories/cost-reviews-data-dynamodb.ts';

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
  review_id: reviewId, version, spec: `{"v":${version}}`, inputs, source: 'agent', workflow_id: null, run_id: null, created_by: 'u1', created_at: 'now',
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
