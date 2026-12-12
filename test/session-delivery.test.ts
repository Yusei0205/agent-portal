import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { run, one } from '../server/db.ts';
import { generateId, now } from '../server/util.ts';
import { _setSessionDeliveryDeps, reconcileSessionDelivery, processPendingSessionMerges, sessionDeliveries } from '../server/session-delivery.ts';
import { setSessionAutoMerge } from '../server/session-delivery-settings.ts';
import { getReviewsRepository } from '../server/repositories/reviews.ts';

let owner: string, project: string, repo: string, session: string, baseUrl: string, cookie: string;
let reviews: number, merges: string[], fixes: number, head: string;
let prAvailable: boolean, publications: number;
beforeEach(async () => {
  ({ baseUrl } = await createTestServer());
  const setup = await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'delivery@test.com', name: 'Delivery', password: 'password1234' } });
  cookie = setup.cookie!;
  owner = one<{ id: string }>('SELECT id FROM users WHERE email=?', 'delivery@test.com')!.id;
  project = generateId(); repo = generateId(); session = generateId(); reviews = 0; merges = []; fixes = 0; head = 'a'.repeat(40); prAvailable = true; publications = 0;
  run('INSERT INTO projects (id,slug,name,created_at) VALUES (?,?,?,?)', project, project, 'Delivery', now());
  run('INSERT INTO repositories (id,project_id,name,url,provider,status,default_branch,created_at) VALUES (?,?,?,?,?,?,?,?)', repo, project, 'shop', 'https://github.com/acme/shop', 'github', 'ready', 'main', now());
  run('INSERT INTO p6_workflows (id,project_id,goal,status,engine,repo_ids,created_by,credential_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', session, project, 'Implement the task', 'done', 'codex', JSON.stringify([repo]), owner, 'test-credential', now(), now());
  run('INSERT INTO p6_runs (id,workflow_id,status,created_at,finished_at) VALUES (?,?,?,?,?)', generateId(), session, 'done', now(), now());
  _setSessionDeliveryDeps({
    inspect: async () => ({ repos: [{ name: 'shop', branch: 'feature/task', files: [{ path: 'app.ts', status: 'M' }] }] }),
    discover: async () => prAvailable ? ({ number: 42, url: 'https://github.com/acme/shop/pull/42', title: 'Task', base: 'main', head: 'feature/task', sourceSha: head, destSha: 'b'.repeat(40), mergedAt: null, mergeCommitSha: null }) : null,
    publish: async () => { publications++; prAvailable = true; },
    review: async (input) => {
      reviews++;
      const id = generateId();
      run('INSERT INTO p10_reviews (id,project_id,repo_id,pr_number,base_ref,head_ref,status,source_sha,dest_sha,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', id, project, repo, 42, 'main', 'feature/task', 'done', input.sourceSha!, input.destSha!, owner);
      return (await getReviewsRepository().getById(id))!;
    },
    checks: async () => ({ state: 'ready', reason: 'CI passed' }),
    merge: async (_repo, number, sha) => { assert.equal(number, 42); merges.push(sha); return 'c'.repeat(40); },
    start: async () => { fixes++; return 'fix-run'; },
  });
});
afterEach(async () => { _setSessionDeliveryDeps(); await cleanup(); });

test('links an agent-created PR to Reviews once; checkbox off never merges', async () => {
  const first = await reconcileSessionDelivery(session);
  assert.equal(first[0].prNumber, 42);
  assert.ok(first[0].reviewId);
  await reconcileSessionDelivery(session);
  assert.equal(reviews, 1);
  await processPendingSessionMerges();
  assert.deepEqual(merges, []);
  assert.equal((await sessionDeliveries(session))[0].state, 'awaiting-approval');
});

test('autonomous delivery merges the reviewed SHA and records the result for Dashboard', async () => {
  await setSessionAutoMerge(session, true);
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  assert.deepEqual(merges, [head]);
  const record = (await sessionDeliveries(session))[0];
  assert.equal(record.state, 'merged');
  assert.equal(record.mergeCommitSha, 'c'.repeat(40));
  const stored = await getReviewsRepository().getById(record.reviewId!);
  assert.equal(stored?.merge_source, 'agent');
  assert.ok(stored?.merged_at);
  const dashboard = await fetchJson(baseUrl, `/api/projects/${project}/reviews?type=pr&view=pull-requests`, { cookie });
  assert.equal(dashboard.status, 200);
  assert.ok(JSON.stringify(dashboard.body).includes('c'.repeat(40)));
});

test('completed task publishes a missing PR, reviews it and merges without another user action', async () => {
  prAvailable = false;
  await setSessionAutoMerge(session, true);
  await reconcileSessionDelivery(session, true);
  await processPendingSessionMerges();
  assert.equal(publications, 1); assert.equal(reviews, 1);
  assert.deepEqual(merges, [head]);
  await processPendingSessionMerges();
  assert.equal(merges.length, 1, 'confirmed merge is not repeated');
});

test('a changed PR head gets a new review before it can merge', async () => {
  await setSessionAutoMerge(session, true);
  const [original] = await reconcileSessionDelivery(session);
  const oldHead = head; head = 'd'.repeat(40);
  _setSessionDeliveryDeps({
    inspect: async () => ({ repos: [{ name: 'shop', branch: 'feature/task', files: [{ path: 'app.ts', status: 'M' }] }] }),
    discover: async () => ({number:42,url:'https://github.com/acme/shop/pull/42',title:'Task',base:'main',head:'feature/task',sourceSha:head,destSha:'b'.repeat(40),mergedAt:null,mergeCommitSha:null}),
    review: async (input) => {
      reviews++; const id=generateId();
      run('INSERT INTO p10_reviews (id,project_id,repo_id,pr_number,base_ref,head_ref,status,source_sha,dest_sha,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',id,project,repo,42,'main','feature/task','done',input.sourceSha!,input.destSha!,owner);
      return (await getReviewsRepository().getById(id))!;
    },
    checks: async (_repo,_number,sha) => sha === oldHead ? {state:'stale',reason:'PR head changed'} : {state:'ready',reason:'CI passed'},
    merge: async (_repo,_number,sha) => {merges.push(sha);return 'c'.repeat(40);},
  });
  await processPendingSessionMerges();
  assert.equal(merges.length,0);
  assert.equal(reviews,2);
  assert.notEqual((await sessionDeliveries(session))[0].reviewId,original.reviewId);
  await processPendingSessionMerges();
  assert.deepEqual(merges,[head]);
});

test('CI waiting never merges; a later tick continues without human approval', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  _setSessionDeliveryDeps({ checks: async () => ({ state: 'waiting', reason: 'CI still running' }), merge: async (_r, _n, sha) => { merges.push(sha); return 'c'.repeat(40); } });
  await processPendingSessionMerges(); assert.equal(merges.length, 0);
  assert.equal((await sessionDeliveries(session))[0].state, 'checking');
  _setSessionDeliveryDeps({ checks: async () => ({ state: 'ready', reason: 'CI passed' }), merge: async (_r, _n, sha) => { merges.push(sha); return 'c'.repeat(40); } });
  await processPendingSessionMerges(); assert.deepEqual(merges, [head]);
});

test('blocking review feedback starts bounded fixes instead of merging', async () => {
  await setSessionAutoMerge(session, true); const [record] = await reconcileSessionDelivery(session);
  run('INSERT INTO p10_findings (id,review_id,file_path,severity,title,body) VALUES (?,?,?,?,?,?)', generateId(), record.reviewId!, 'app.ts', 'critical', 'Bug', 'Fix the validation.');
  for (let i = 0; i < 4; i++) {
    run("UPDATE p6_workflows SET status='done' WHERE id=?", session);
    await processPendingSessionMerges();
  }
  assert.equal(fixes, 3); assert.equal(merges.length, 0);
  assert.equal((await sessionDeliveries(session))[0].state, 'blocked');
  assert.match((await sessionDeliveries(session))[0].message, /Three delivery fix attempts/);
});

test('revoking consent during readiness lookup prevents the merge', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  _setSessionDeliveryDeps({ checks: async () => { await setSessionAutoMerge(session, false); return { state: 'ready', reason: 'passed' }; }, merge: async () => { throw new Error('must not merge'); } });
  await processPendingSessionMerges();
  assert.equal((await sessionDeliveries(session))[0].mergedAt, null);
});

test('an owner who loses access cannot trigger autonomous merge', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  run('UPDATE users SET disabled=1 WHERE id=?', owner);
  await processPendingSessionMerges(); assert.equal(merges.length, 0);
});

test('empty sessions stay Ready; autonomous delivery consent is off by default and creator-only', async () => {
  const created = await fetchJson(baseUrl, `/api/projects/${project}/workflows`, { method: 'POST', cookie, body: { goal: '', engine: 'demo' } });
  assert.equal(created.status, 201);
  const w = (created.body as any).workflow;
  assert.equal(w.execution_status, 'ready'); assert.equal(w.auto_merge, false);
  const listed = await fetchJson(baseUrl, `/api/projects/${project}/workflows`, { cookie });
  assert.equal((listed.body as any).workflows.find((row: any) => row.id === w.id).execution_status, 'ready');
  run('INSERT INTO p6_runs (id,workflow_id,status,created_at) VALUES (?,?,?,?)', generateId(), w.id, 'pending', now());
  const queued = await fetchJson(baseUrl, `/api/projects/${project}/workflows`, { cookie });
  assert.equal((queued.body as any).workflows.find((row: any) => row.id === w.id).execution_status, 'pending');
  run('DELETE FROM p6_runs WHERE workflow_id=?', w.id);
  const enabled = await fetchJson(baseUrl, `/api/projects/${project}/workflows/${w.id}`, { method: 'PATCH', cookie, body: { autoMerge: true } });
  assert.equal(enabled.status, 200);
  const detail = await fetchJson(baseUrl, `/api/projects/${project}/workflows/${w.id}`, { cookie });
  assert.equal((detail.body as any).workflow.auto_merge, true);
  assert.equal((detail.body as any).workflow.trust_tools, true);
  assert.equal((detail.body as any).workflow.execution_status, 'ready');
  const invalid = await fetchJson(baseUrl, `/api/projects/${project}/workflows/${w.id}`, { method: 'PATCH', cookie, body: { autoMerge: 'yes' } });
  assert.equal(invalid.status, 400);
  await fetchJson(baseUrl, '/api/users', { method: 'POST', cookie, body: { email: 'other@test.com', name: 'Other', password: 'password1234', isAdmin: true } });
  const other = await fetchJson(baseUrl, '/api/auth/login', { method: 'POST', body: { email: 'other@test.com', password: 'password1234' } });
  const refused = await fetchJson(baseUrl, `/api/projects/${project}/workflows/${session}`, { method: 'PATCH', cookie: other.cookie!, body: { autoMerge: true } });
  assert.equal(refused.status, 403);
});
