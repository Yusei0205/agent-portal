import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { run, one, getDb } from '../server/db.ts';
import { setSetting } from '../server/settings.ts';
import { generateId, now } from '../server/util.ts';
import { _setSessionDeliveryDeps, reconcileSessionDelivery, processPendingSessionMerges, sessionDeliveries } from '../server/session-delivery.ts';
import { setSessionAutoMerge } from '../server/session-delivery-settings.ts';
import { getReviewsRepository } from '../server/repositories/reviews.ts';
import { getCredentialsRepository } from '../server/repositories/credentials.ts';
import { saveReviewFixResult } from '../server/review-lifecycle.ts';
import { confirmChecks } from '../server/review-checks.ts';
import { processReviewReport, reviewFixInstructions } from '../server/review.ts';
import { MAX_REVIEW_ROUNDS, NO_CI_GRACE_MS } from '../server/session-delivery.ts';
import { setPullRequestSettings, getPullRequestSettings } from '../server/project-settings-pr.ts';

let owner: string, project: string, repo: string, session: string, baseUrl: string, cookie: string;
let reviews: number, merges: string[], fixes: number, head: string;
let prAvailable: boolean, publications: number;
let baseStubs: Parameters<typeof _setSessionDeliveryDeps>[0];
const passing = { state: 'ready' as const, reason: 'CI passed', checks: [{ name: 'Types, backend tests, build', conclusion: 'success', url: 'https://github.com/acme/shop/actions/runs/1' }] };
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
  _setSessionDeliveryDeps(baseStubs = {
    inspect: async () => ({ repos: [{ name: 'shop', branch: 'feature/task', files: [{ path: 'app.ts', status: 'M' }] }] }),
    discover: async () => prAvailable ? ({ number: 42, url: 'https://github.com/acme/shop/pull/42', title: 'Task', base: 'main', head: 'feature/task', sourceSha: head, destSha: 'b'.repeat(40), mergedAt: null, mergeCommitSha: null }) : null,
    publish: async () => { publications++; prAvailable = true; },
    review: async (input) => {
      reviews++;
      const id = generateId();
      run('INSERT INTO p10_reviews (id,project_id,repo_id,pr_number,base_ref,head_ref,status,source_sha,dest_sha,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', id, project, repo, 42, 'main', 'feature/task', 'done', input.sourceSha!, input.destSha!, owner);
      return (await getReviewsRepository().getById(id))!;
    },
    checks: async () => passing,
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
    checks: async (_repo,_number,sha) => sha === oldHead ? {state:'stale',reason:'PR head changed'} : passing,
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
  _setSessionDeliveryDeps({ checks: async () => passing, merge: async (_r, _n, sha) => { merges.push(sha); return 'c'.repeat(40); } });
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
  _setSessionDeliveryDeps({ checks: async () => { await setSessionAutoMerge(session, false); return passing; }, merge: async () => { throw new Error('must not merge'); } });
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

/** A fix-mode review round, as session delivery creates it: its session carries the review-and-fix instructions. */
function fixModeReview(sourceSha: string): string {
  const wid = generateId(); const id = generateId();
  run('INSERT INTO p6_workflows (id,project_id,goal,status,engine,repo_ids,kind,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', wid, project, `Code review\n\n${reviewFixInstructions('Implement the task')}`, 'done', 'claude-code', JSON.stringify([repo]), 'review', owner, now(), now());
  run('INSERT INTO p10_reviews (id,project_id,repo_id,pr_number,base_ref,head_ref,status,source_sha,dest_sha,workflow_id,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, project, repo, 42, 'main', 'feature/task', 'done', sourceSha, 'b'.repeat(40), wid, owner);
  return id;
}
const fixResult = (over: Record<string, unknown> = {}) => ({ fixed: [], verification: [{ command: 'npm test', result: 'pass' as const, detail: '12 passed', confirmed: true }], pushedSha: null, error: null, note: null, at: now(), ...over });

test('a merge records its proof: the reviewed commit and the CI checks that passed on it, shown with the PR in Reviews', async () => {
  await setSessionAutoMerge(session, true);
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  const record = (await sessionDeliveries(session))[0];
  assert.equal(record.proof?.reviewedSha, head);
  assert.deepEqual(record.proof?.ciChecks, passing.checks);
  assert.equal(record.proof?.mergeCommitSha, 'c'.repeat(40));
  const listed = await fetchJson(baseUrl, `/api/projects/${project}/reviews?type=pr&view=pull-requests`, { cookie });
  const pr = (listed.body as any).reviews.find((r: any) => r.pr_number === 42);
  assert.equal(pr.delivery.state, 'merged');
  assert.equal(pr.delivery.proof.ciChecks[0].name, 'Types, backend tests, build');
});

test('no merge without CI proof: "ready" without any passing check asks a person instead', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  _setSessionDeliveryDeps({ checks: async () => ({ state: 'ready', reason: 'CI passed', checks: [] }), merge: async (_r, _n, sha) => { merges.push(sha); return 'c'.repeat(40); } });
  await processPendingSessionMerges();
  assert.equal(merges.length, 0);
  assert.equal((await sessionDeliveries(session))[0].state, 'needs-decision');
});

test('a reviewed commit with no CI at all waits, then asks a person after the grace period', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  _setSessionDeliveryDeps({ checks: async () => ({ state: 'waiting', reason: 'No CI check has reported yet.', noChecks: true }), merge: async () => { throw new Error('must not merge'); } });
  await processPendingSessionMerges();
  assert.equal((await sessionDeliveries(session))[0].state, 'checking');
  const [record] = await sessionDeliveries(session);
  run('UPDATE settings SET value=? WHERE key=?', JSON.stringify({ ...record, noChecksSince: new Date(Date.now() - NO_CI_GRACE_MS - 1000).toISOString() }), `session-delivery:record:${session}:${repo}`);
  await processPendingSessionMerges();
  const after = (await sessionDeliveries(session))[0];
  assert.equal(after.state, 'needs-decision');
  assert.match(after.message, /No CI check ran/);
});

async function noCiAfterGrace(verification: Array<{ command: string; result: 'pass' | 'fail'; detail: string; confirmed?: boolean }>) {
  await setSessionAutoMerge(session, true);
  _setSessionDeliveryDeps({
    ...baseStubs,
    review: async (input) => { reviews++; const id = fixModeReview(input.sourceSha!); await saveReviewFixResult(id, fixResult({ verification })); return (await getReviewsRepository().getById(id))!; },
    checks: async () => ({ state: 'waiting', reason: 'No CI check has reported yet.', noChecks: true }),
    merge: async (_r, _n, sha) => { merges.push(sha); return 'c'.repeat(40); },
  });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  assert.equal((await sessionDeliveries(session))[0].state, 'checking', 'waits for CI to start first');
  const [record] = await sessionDeliveries(session);
  run('UPDATE settings SET value=? WHERE key=?', JSON.stringify({ ...record, noChecksSince: new Date(Date.now() - NO_CI_GRACE_MS - 1000).toISOString() }), `session-delivery:record:${session}:${repo}`);
  await processPendingSessionMerges();
  return (await sessionDeliveries(session))[0];
}

test('no CI, "merge without CI" on, clean fix-mode review whose tests passed: merges and the proof says no CI ran', async () => {
  await setPullRequestSettings(project, { mergeWithoutCi: true });
  const after = await noCiAfterGrace([{ command: 'npm test', result: 'pass', detail: '4 passed', confirmed: true }]);
  assert.equal(after.state, 'merged');
  assert.deepEqual(merges, [head]);
  assert.equal(after.proof?.noCi, true);
  assert.deepEqual(after.proof?.ciChecks, []);
  assert.equal(after.proof?.reviewerChecks[0].command, 'npm test');
  assert.match(after.message, /no CI/);
});

test('no CI, "merge without CI" on, but the reviewer ran no passing test: still asks a person', async () => {
  await setPullRequestSettings(project, { mergeWithoutCi: true });
  const after = await noCiAfterGrace([]);
  assert.equal(after.state, 'needs-decision');
  assert.deepEqual(merges, []);
  assert.match(after.message, /no passing check/);
  assert.doesNotMatch(after.message, /Merge on a clean review/);
});

test('no CI and the setting off (default): never merges, even after a clean review with passing tests', async () => {
  assert.equal(getPullRequestSettings(project).mergeWithoutCi, false);
  const after = await noCiAfterGrace([{ command: 'npm test', result: 'pass', detail: '4 passed', confirmed: true }]);
  assert.equal(after.state, 'needs-decision');
  assert.deepEqual(merges, []);
});

test('a host decision (branch protection or conflict) is stated, not merged', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  _setSessionDeliveryDeps({ checks: async () => ({ state: 'needs-decision', reason: 'GitHub branch protection blocks the merge.' }), merge: async () => { throw new Error('must not merge'); } });
  await processPendingSessionMerges();
  const record = (await sessionDeliveries(session))[0];
  assert.equal(record.state, 'needs-decision');
  assert.match(record.message, /branch protection/);
});

test('fix mode: the reviewer pushed fixes get a fresh review round, and the merge proof lists what it fixed', async () => {
  await setSessionAutoMerge(session, true);
  const first = head; let round = 0;
  _setSessionDeliveryDeps({
    inspect: async () => ({ repos: [{ name: 'shop', branch: 'feature/task', files: [{ path: 'app.ts', status: 'M' }] }] }),
    discover: async () => ({ number: 42, url: 'https://github.com/acme/shop/pull/42', title: 'Task', base: 'main', head: 'feature/task', sourceSha: head, destSha: 'b'.repeat(40), mergedAt: null, mergeCommitSha: null }),
    review: async (input) => {
      reviews++; round++;
      assert.equal(input.fixMode, true); assert.equal(input.spec, 'Implement the task');
      const id = fixModeReview(input.sourceSha!);
      if (round === 1) { head = 'e'.repeat(40); await saveReviewFixResult(id, fixResult({ fixed: [{ file: 'app.ts', title: 'Renamed unclear helper' }], pushedSha: head })); }
      else await saveReviewFixResult(id, fixResult());
      return (await getReviewsRepository().getById(id))!;
    },
    checks: async (_r, _n, sha) => sha === first ? { state: 'stale', reason: 'PR head changed' } : passing,
    merge: async (_r, _n, sha) => { merges.push(sha); return 'c'.repeat(40); },
    start: async () => { fixes++; return 'fix-run'; },
  });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  assert.equal(merges.length, 0, 'the reviewer commit is reviewed again before any merge');
  assert.equal(reviews, 2);
  await processPendingSessionMerges();
  assert.deepEqual(merges, ['e'.repeat(40)]);
  const record = (await sessionDeliveries(session))[0];
  assert.deepEqual(record.proof?.fixed, [{ file: 'app.ts', title: 'Renamed unclear helper' }]);
  assert.equal(record.proof?.reviewRound, 2);
  assert.equal(fixes, 0, 'review feedback is fixed by the reviewer, not sent back to the implementer');
});

test('fix mode: findings the reviewer left are decisions for a person, not comments sent back for fixing', async () => {
  await setSessionAutoMerge(session, true);
  _setSessionDeliveryDeps({ ...baseStubs,
    review: async (input) => { reviews++; const id = fixModeReview(input.sourceSha!); await saveReviewFixResult(id, fixResult()); return (await getReviewsRepository().getById(id))!; },
    merge: async () => { throw new Error('must not merge'); }, start: async () => { fixes++; return 'fix-run'; },
  });
  const [record] = await reconcileSessionDelivery(session);
  run('INSERT INTO p10_findings (id,review_id,file_path,severity,title,body) VALUES (?,?,?,?,?,?)', generateId(), record.reviewId!, 'app.ts', 'critical', 'Retention period unclear', 'The task does not say how long to keep data.');
  await processPendingSessionMerges();
  const after = (await sessionDeliveries(session))[0];
  assert.equal(after.state, 'needs-decision');
  assert.match(after.message, /Retention period unclear/);
  assert.equal(fixes, 0);
});

test('fix mode: waits for the reviewer fix record, and a failed fix push asks a person', async () => {
  await setSessionAutoMerge(session, true);
  let reviewId = '';
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input) => { reviews++; reviewId = fixModeReview(input.sourceSha!); return (await getReviewsRepository().getById(reviewId))!; }, merge: async () => { throw new Error('must not merge'); } });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  assert.equal((await sessionDeliveries(session))[0].state, 'reviewing');
  await saveReviewFixResult(reviewId, fixResult({ error: 'rejected: the branch moved (non-fast-forward).' }));
  await processPendingSessionMerges();
  const after = (await sessionDeliveries(session))[0];
  assert.equal(after.state, 'needs-decision');
  assert.match(after.message, /non-fast-forward/);
});

test('fix mode: a fix record that never arrives asks a person after the grace period', async () => {
  await setSessionAutoMerge(session, true);
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input) => { reviews++; return (await getReviewsRepository().getById(fixModeReview(input.sourceSha!)))!; }, merge: async () => { throw new Error('must not merge'); } });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  const waiting = (await sessionDeliveries(session))[0];
  assert.equal(waiting.state, 'reviewing');
  run('UPDATE settings SET value=? WHERE key=?', JSON.stringify({ ...waiting, fixWaitSince: new Date(Date.now() - NO_CI_GRACE_MS - 1000).toISOString() }), `session-delivery:record:${session}:${repo}`);
  await processPendingSessionMerges();
  const after = (await sessionDeliveries(session))[0];
  assert.equal(after.state, 'needs-decision');
  assert.match(after.message, /never recorded/);
});

test('review rounds are capped: a PR that keeps changing stops and asks a person', async () => {
  await setSessionAutoMerge(session, true);
  for (let i = 0; i < MAX_REVIEW_ROUNDS; i++) fixModeReview(String(i).repeat(40));
  await reconcileSessionDelivery(session);
  const record = (await sessionDeliveries(session))[0];
  assert.equal(record.state, 'needs-decision');
  assert.match(record.message, /review rounds/);
  assert.equal(reviews, 0);
});

test('a PR the agent merged before proof was stored gets its CI results recorded, marked as backfilled', async () => {
  await setSessionAutoMerge(session, true); await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  const [merged] = await sessionDeliveries(session);
  run('UPDATE settings SET value=? WHERE key=?', JSON.stringify({ ...merged, proof: null }), `session-delivery:record:${session}:${repo}`);
  _setSessionDeliveryDeps({ commitChecks: async (_r, sha) => { assert.equal(sha, head); return passing.checks; } });
  await processPendingSessionMerges();
  const after = (await sessionDeliveries(session))[0];
  assert.equal(after.proof?.backfilled, true);
  assert.deepEqual(after.proof?.ciChecks, passing.checks);
  assert.equal(after.state, 'merged');
});

test('a finding a fix review left open still blocks after its own fix starts a clean round', async () => {
  await setSessionAutoMerge(session, true);
  let round = 0;
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input) => {
    const id = fixModeReview(input.sourceSha!);
    if (++round === 1) {
      head = 'e'.repeat(40);
      run('INSERT INTO p10_findings (id,review_id,file_path,severity,title,body) VALUES (?,?,?,?,?,?)', generateId(), id, 'app.ts', 'critical', 'Retention period unclear', 'body');
      await saveReviewFixResult(id, fixResult({ pushedSha: head }));
    } else await saveReviewFixResult(id, fixResult());
    return (await getReviewsRepository().getById(id))!;
  } });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  await processPendingSessionMerges();
  const [record] = await sessionDeliveries(session);
  assert.equal(merges.length, 0);
  assert.equal(record.state, 'needs-decision');
  assert.match(record.message, /Retention period unclear/);
});

test('findings are not lost when an earlier JSON block of the reply says there are none', async () => {
  const id = fixModeReview(head);
  await getReviewsRepository().update(id, { raw_output: 'Draft:\n```json\n{"findings": []}\n```\nFinal:\n```json\n{"summary":"s","findings":[{"file":"app.ts","line":1,"severity":"critical","title":"Auth bypass","body":"b"}]}\n```' } as any);
  assert.deepEqual(await processReviewReport(id), { count: 1, reported: true });
});

test('a pull request whose base branch changed after the review is not merged on that review', async () => {
  await setSessionAutoMerge(session, true);
  let base = 'main';
  _setSessionDeliveryDeps({ ...baseStubs,
    discover: async (a, b) => ({ ...(await baseStubs!.discover!(a, b))!, base }),
    checks: async (_repo, _number, _sha, reviewedBase) => reviewedBase === base ? passing : { state: 'stale', reason: 'The base branch changed.' },
    review: async (input) => {
      reviews++;
      const id = fixModeReview(input.sourceSha!);
      await getReviewsRepository().update(id, { base_ref: input.baseRef } as any);
      await saveReviewFixResult(id, fixResult());
      return (await getReviewsRepository().getById(id))!;
    } });
  await reconcileSessionDelivery(session);
  base = 'production';
  await processPendingSessionMerges();
  assert.equal(merges.length, 0);
  assert.equal(reviews, 2, 'the new base gets its own review');
});

test('a reported check counts only when the reviewer is recorded running it and it passed', async () => {
  const call = (id: string, command: string, status: string) => [
    { type: 'tool-start', payload: JSON.stringify({ toolCallId: id, toolName: 'Bash', toolInput: JSON.stringify({ command }) }) },
    { type: 'tool-end', payload: JSON.stringify({ toolCallId: id, toolName: 'Bash', status }) },
  ];
  const events = [...call('1', 'cd repos/shop && npm test', 'completed'), ...call('2', 'cat README.md', 'completed'), ...call('3', 'npm run lint', 'failed'), ...call('4', "/bin/zsh -lc 'npm run build'", 'completed'), ...call('5', 'npm run e2e | tail -5', 'completed')];
  const claimed = ['npm test', 'npm run build', 'cat README.md', 'npm run lint', 'npm run typecheck', 'npm run e2e | tail -5', ''];
  const got = confirmChecks(claimed.map((command) => ({ command, result: 'pass' as const, detail: '' })), events);
  assert.deepEqual(got.filter((c) => c.confirmed).map((c) => c.command), ['npm test', 'npm run build']);
});

test('an open critical finding of an earlier fix review still blocks after 200 newer reviews in the project', async () => {
  await setSessionAutoMerge(session, true);
  const old = fixModeReview('9'.repeat(40));
  run('INSERT INTO p10_findings (id,review_id,file_path,severity,title,body) VALUES (?,?,?,?,?,?)', generateId(), old, 'app.ts', 'critical', 'Auth bypass', 'body');
  run("UPDATE p10_reviews SET created_at='2020-01-01T00:00:00Z' WHERE id=?", old);
  for (let i = 0; i < 200; i++) run('INSERT INTO p10_reviews (id,project_id,repo_id,pr_number,base_ref,head_ref,status,source_sha,dest_sha) VALUES (?,?,?,?,?,?,?,?,?)', generateId(), project, repo, 8, 'main', 'other', 'done', '8'.repeat(40), 'b'.repeat(40));
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input) => { const id = fixModeReview(input.sourceSha!); await saveReviewFixResult(id, fixResult()); return (await getReviewsRepository().getById(id))!; } });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  assert.equal(merges.length, 0);
  assert.match((await sessionDeliveries(session))[0].message, /Auth bypass/);
});

test('a failed check of one package is not settled by the same command passing in another', async () => {
  await setPullRequestSettings(project, { mergeWithoutCi: true });
  await setSessionAutoMerge(session, true);
  const old = fixModeReview('9'.repeat(40));
  await saveReviewFixResult(old, fixResult({ verification: [{ command: 'cd packages/a && npm test', result: 'fail', detail: '', confirmed: false }] }));
  run("UPDATE p10_reviews SET created_at='2020-01-01T00:00:00Z' WHERE id=?", old);
  await noCiAfterGrace([{ command: 'cd packages/b && npm test', result: 'pass', detail: '', confirmed: true }]);
  assert.equal(merges.length, 0);
  assert.match((await sessionDeliveries(session))[0].message, /failed check in review round 1/);
});

test('fixes the reviewer reports but did not commit are not merged without them, also with green CI', async () => {
  await setSessionAutoMerge(session, true);
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input) => {
    const id = fixModeReview(input.sourceSha!);
    await saveReviewFixResult(id, fixResult({ fixed: [{ file: 'app.ts', title: 'Fixed the auth bypass' }], unsaved: 'The reviewer reported 1 fix but committed nothing, so the pull request is as it was reviewed.' }));
    return (await getReviewsRepository().getById(id))!;
  } });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  assert.equal(merges.length, 0);
  assert.match((await sessionDeliveries(session))[0].message, /committed nothing/);
});

test('a later run whose work cannot be looked at is looked at three times, then asks a person', async () => {
  await setSessionAutoMerge(session, true);
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input) => { const id = fixModeReview(input.sourceSha!); await saveReviewFixResult(id, fixResult()); return (await getReviewsRepository().getById(id))!; }, checks: async () => passing });
  await reconcileSessionDelivery(session);
  run('INSERT INTO p6_runs (id,workflow_id,status,created_at,finished_at) VALUES (?,?,?,?,?)', generateId(), session, 'failed', new Date(Date.now() + 5000).toISOString(), now());
  let looks = 0;
  _setSessionDeliveryDeps({ ...baseStubs, checks: async () => passing, inspect: async () => { looks++; throw new Error('The cloud machine is asleep.'); } });
  for (let tick = 0; tick < 6; tick++) await processPendingSessionMerges();
  assert.equal(looks, 3);
  assert.equal(merges.length, 0);
  const [record] = await sessionDeliveries(session);
  assert.equal(record.state, 'needs-decision');
  assert.match(record.message, /asleep/);
});

test('a folder the engine records beside the command counts like a cd', () => {
  const call = (id: string, cwd: string, status: string) => [
    { type: 'tool-start', payload: JSON.stringify({ toolCallId: id, toolName: 'Bash', toolInput: JSON.stringify({ command: 'npm test', cwd }) }) },
    { type: 'tool-end', payload: JSON.stringify({ toolCallId: id, status }) },
  ];
  const events = [...call('1', '/w/run/repos/shop/packages/a', 'failed'), ...call('2', '/w/run/repos/shop/packages/b', 'completed')];
  const got = confirmChecks(['npm test', 'cd packages/a && npm test', 'cd packages/b && npm test'].map((command) => ({ command, result: 'pass' as const, detail: '' })), events, '/w/run');
  assert.deepEqual(got.map((c) => c.confirmed), [false, false, true]);
});

test('a rated list that is no finding does not fail the review, a malformed finding does', async () => {
  const bad = '{"severity":"high","title":"no body"}';
  const read = async (report: string) => { const id = fixModeReview(head); await getReviewsRepository().update(id, { raw_output: '```json\n' + report + '\n```' } as any); return processReviewReport(id); };
  assert.deepEqual(await read(`{"findings":[],"fixed":[${bad}],"resolved":[${bad}],"checked":[${bad}]}`), { count: 0, reported: true });
  assert.equal((await read(`{"findings":[${bad}]}`)).reported, false);
});

test('a call whose recorded folder is empty counts only with a cd', () => {
  const run = (command: string) => confirmChecks([{ command, result: 'pass', detail: '' }], [
    { type: 'tool-start', payload: JSON.stringify({ toolCallId: '1', toolName: 'Bash', toolInput: JSON.stringify({ command, workingDirectory: '' }) }) },
    { type: 'tool-end', payload: JSON.stringify({ toolCallId: '1', status: 'completed' }) },
  ], '/w/run')[0].confirmed;
  assert.deepEqual([run('npm test'), run('cd repos/shop && npm test')], [false, true]);
});

test('a serious item about a file under another key fails the review', async () => {
  const item = '{"severity":"High","file":"a.ts"}';
  const read = async (report: string) => { const id = fixModeReview(head); await getReviewsRepository().update(id, { raw_output: '```json\n' + report + '\n```' } as any); return (await processReviewReport(id)).reported; };
  assert.equal(await read(`{"findings":[],"issues":[${item}]}`), false);
  assert.equal(await read(`{"findings":[],"fixed":[${item}],"resolved":[${item}]}`), true);
});

test('a project reviewer on another engine does not get the session’s model, and a failed review is not a round', async () => {
  await getCredentialsRepository().create({ id: generateId(), user_id: owner, engine: 'kiro', name: 'Kiro', mode: 'api_key', secret_enc: null,
    extra_config: '{}', is_default: 1, last4: '', created_at: now(), updated_at: now(), updated_by: null });
  run("UPDATE p6_workflows SET engine='claude-code', model='claude-haiku-5-5' WHERE id=?", session);
  await setPullRequestSettings(project, { reviewEngine: 'kiro' });
  await setSessionAutoMerge(session, true);
  for (let i = 0; i < MAX_REVIEW_ROUNDS; i++) await getReviewsRepository().update(fixModeReview(String(i).repeat(40)), { status: 'failed' });
  const models: unknown[] = [];
  _setSessionDeliveryDeps({ ...baseStubs, review: async (input: any) => { models.push(input.model); return (await getReviewsRepository().getById(fixModeReview(head)))!; } });
  await reconcileSessionDelivery(session);
  assert.deepEqual(models, [null]);
});

test('a cd by full path into the run folder is kept for the comparison between rounds', () => {
  const command = 'cd /w/run/packages/a && npm test';
  const [got] = confirmChecks([{ command, result: 'fail', detail: '' }], [], '/w/run');
  assert.deepEqual(got.ran, ['packages/a\u0000npm test']);
});

/** A delivery record as the portal wrote it before it noted the run: a failed review, no runId. */
async function oldRecord() {
  await setSessionAutoMerge(session, true);
  const id = fixModeReview(head);
  await getReviewsRepository().update(id, { status: 'failed' });
  await setSetting(getDb(), `session-delivery:record:${session}:${repo}`, JSON.stringify({ sessionId: session, projectId: project, repoId: repo, repo: 'shop', branch: 'feature/task',
    state: 'blocked', message: 'old', updatedAt: now(), prNumber: 42, url: 'https://github.com/acme/shop/pull/42', mergedAt: null, mergeCommitSha: null, reviewId: id }));
  return id;
}

test('a record from before an upgrade starts no review by itself; Sync goes on', async () => {
  await oldRecord();
  _setSessionDeliveryDeps({ ...baseStubs, prState: async () => 'open' });
  await processPendingSessionMerges();
  await processPendingSessionMerges();
  assert.equal(reviews, 0);
  const [waiting] = await sessionDeliveries(session);
  assert.equal(waiting.state, 'needs-decision');
  assert.equal(waiting.message, 'The portal was updated since this pull request was last looked at. Select Sync PR & review to continue.');
  await reconcileSessionDelivery(session);
  assert.equal(reviews, 1);
});

test('a look that fails keeps the link to the pull request and its review', async () => {
  const id = await oldRecord();
  _setSessionDeliveryDeps({ ...baseStubs, discover: async () => { throw new Error('fetch failed'); } });
  await reconcileSessionDelivery(session);
  await processPendingSessionMerges();
  const [record] = await sessionDeliveries(session);
  assert.deepEqual([record.state, record.reviewId, record.prNumber, record.url], ['blocked', id, 42, 'https://github.com/acme/shop/pull/42']);
  assert.match(record.message, /fetch failed/);
});
