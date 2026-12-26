/**
 * Fix-mode reviews (autonomous delivery): the reviewer fixes what it finds and commits; when its run ends the portal pushes
 * exactly those commits to the PR branch and records what was fixed. Real git against a local bare repository, no network.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { run, one } from '../server/db.ts';
import { generateId, now } from '../server/util.ts';
import { handleReviewLifecycle, getReviewFixResult } from '../server/review-lifecycle.ts';
import { reviewFixInstructions, createReview } from '../server/review.ts';
import { isFixModeReview } from '../server/review-fix-mode.ts';
import { getReviewsRepository } from '../server/repositories/reviews.ts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

let baseUrl: string, tmp: string, bare: string, checkout: string, workDir: string, project: string, repo: string, headSha: string;

beforeEach(async () => {
  ({ baseUrl } = await createTestServer());
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-fix-'));
  bare = path.join(tmp, 'remote.git');
  git(tmp, 'init', '-q', '--bare', '-b', 'main', bare);
  const seed = path.join(tmp, 'seed');
  git(tmp, 'clone', '-q', bare, seed);
  fs.writeFileSync(path.join(seed, 'app.ts'), 'export const x = 1;\n');
  git(seed, 'add', '.'); git(seed, 'commit', '-q', '-m', 'base'); git(seed, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  git(seed, 'checkout', '-q', '-b', 'feature/task');
  fs.writeFileSync(path.join(seed, 'app.ts'), 'export const x = 2;\n');
  git(seed, 'commit', '-qam', 'task'); git(seed, 'push', '-q', 'origin', 'feature/task');
  headSha = git(seed, 'rev-parse', 'HEAD');
  // The review workspace: the session's clone, checked out detached at the reviewed head (as preparePinnedReviewWorkspace leaves it).
  workDir = path.join(tmp, 'work');
  checkout = path.join(workDir, 'repos', 'shop');
  git(tmp, 'clone', '-q', bare, checkout);
  git(checkout, 'checkout', '-q', '--detach', headSha);
  project = generateId(); repo = generateId();
  run('INSERT INTO projects (id,slug,name,created_at) VALUES (?,?,?,?)', project, project, 'Fix', now());
  run('INSERT INTO repositories (id,project_id,name,url,provider,status,default_branch,created_at) VALUES (?,?,?,?,?,?,?,?)', repo, project, 'shop', 'https://github.com/acme/shop', 'github', 'ready', 'main', now());
});
afterEach(async () => { await cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** A finished fix-mode review run whose reply is `report`; returns the review id after the lifecycle hook ran. */
async function finishReview(report: object): Promise<string> {
  const wid = generateId(); const runId = generateId(); const reviewId = generateId();
  run(`INSERT INTO p6_workflows (id,project_id,goal,status,engine,trust_tools,repo_ids,iteration_count,max_iterations,kind,work_dir,created_at,updated_at)
       VALUES (?,?,?,'done','claude-code',1,?,1,1,'review',?,?,?)`, wid, project, `Code review\n\n${reviewFixInstructions('Make x two')}`, JSON.stringify([repo]), workDir, now(), now());
  run('INSERT INTO p6_runs (id,workflow_id,status,started_at,finished_at,created_at) VALUES (?,?,?,?,?,?)', runId, wid, 'done', now(), now(), now());
  run(`INSERT INTO p10_reviews (id,project_id,repo_id,pr_number,base_ref,head_ref,status,post_mode,min_severity,workflow_id,source_sha,created_at,jira_context,run_log,
       input_tokens,cache_write_tokens,cache_read_tokens,output_tokens,llm_requests,retry_count,tool_calls,files_reviewed)
       VALUES (?,?,?,42,'main','feature/task','running','draft','medium',?,?,?,'{}','[]',0,0,0,0,0,0,0,0)`, reviewId, project, repo, wid, headSha, now());
  // The shell call the reviewer's report names, as an engine records it.
  for (const [type, payload] of [['tool-start', { toolCallId: 'c1', toolName: 'Bash', toolInput: '{"command":"npm test"}' }], ['tool-end', { toolCallId: 'c1', toolName: 'Bash', status: 'completed' }]] as const) {
    run('INSERT INTO p6_events (run_id,type,payload,created_at) VALUES (?,?,?,?)', runId, type, JSON.stringify(payload), now());
  }
  run('INSERT INTO p6_events (run_id,type,payload,created_at) VALUES (?,?,?,?)', runId, 'assistant-text',
    JSON.stringify({ text: `Reviewed.\n\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\`\n` }), now());
  await handleReviewLifecycle(wid, runId, 'done');
  return reviewId;
}
const remoteHead = () => git(bare, 'rev-parse', 'refs/heads/feature/task');

describe('fix-mode review', () => {
  it('pushes the reviewer commits to the PR branch and records what was fixed and checked', async () => {
    fs.writeFileSync(path.join(checkout, 'app.ts'), 'export const x = 2; // named\n');
    git(checkout, 'commit', '-qam', 'review: clarify');
    const fixed = git(checkout, 'rev-parse', 'HEAD');
    const id = await finishReview({ summary: 'One fix.', fixed: [{ file: 'app.ts', title: 'Clarified x' }], verification: [{ command: 'npm test', result: 'pass', detail: '3 passed' }], findings: [] });
    assert.equal(remoteHead(), fixed);
    const result = getReviewFixResult(id);
    assert.equal(result?.pushedSha, fixed);
    assert.deepEqual(result?.fixed, [{ file: 'app.ts', title: 'Clarified x' }]);
    assert.deepEqual(result?.verification, [{ command: 'npm test', result: 'pass', detail: '3 passed', confirmed: true }]);
    assert.equal((await getReviewsRepository().getById(id))?.status, 'done');
  });

  it('pushes nothing when the reviewer committed nothing, and never pushes uncommitted changes', async () => {
    fs.writeFileSync(path.join(checkout, 'app.ts'), 'unverified\n');
    const id = await finishReview({ summary: 'Clean.', fixed: [], verification: [], findings: [] });
    assert.equal(remoteHead(), headSha);
    const result = getReviewFixResult(id);
    assert.equal(result?.pushedSha, null);
    assert.equal(result?.error, null);
    assert.match(result?.note ?? '', /uncommitted/);
  });

  it('records an error instead of overwriting a PR branch that moved meanwhile', async () => {
    const other = path.join(tmp, 'other');
    git(tmp, 'clone', '-q', '-b', 'feature/task', bare, other);
    fs.writeFileSync(path.join(other, 'b.ts'), 'b\n'); git(other, 'add', '.'); git(other, 'commit', '-qm', 'concurrent'); git(other, 'push', '-q');
    const moved = remoteHead();
    fs.writeFileSync(path.join(checkout, 'app.ts'), 'fix\n'); git(checkout, 'commit', '-qam', 'review: fix');
    const id = await finishReview({ summary: 'Fixed.', fixed: [{ file: 'app.ts', title: 'Fix' }], verification: [], findings: [] });
    assert.equal(remoteHead(), moved, 'the concurrent commit is kept');
    const result = getReviewFixResult(id);
    assert.equal(result?.pushedSha, null);
    assert.ok(result?.error, 'the refused push is recorded for a person');
  });
});

describe('fix-mode review request', () => {
  it('asks the reviewer to fix, judge Standards and Spec, keep interface tests only, and report only human decisions', async () => {
    await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'fix@test.com', name: 'Fix', password: 'password1234' } });
    const user = one<{ id: string }>('SELECT id FROM users WHERE email=?', 'fix@test.com')!.id;
    const review = await createReview({ projectId: project, userId: user, repoId: repo, baseRef: 'main', headRef: 'feature/task', prNumber: 42, fixMode: true, spec: 'Make x two' });
    const workflow = (await import('../server/repositories/sessions.ts')).getSessionsRepository().getWorkflowById(review.workflow_id!);
    const goal = String((await workflow)?.goal);
    assert.ok(isFixModeReview(goal));
    assert.match(goal, /Make x two/);
    assert.match(goal, /code_standard\.md/);
    assert.match(goal, /module's interface/);
    assert.match(goal, /ONLY problems that need a human decision/);
    const plain = await createReview({ projectId: project, userId: user, repoId: repo, baseRef: 'main', headRef: 'feature/task', prNumber: 43 });
    const plainGoal = String((await (await import('../server/repositories/sessions.ts')).getSessionsRepository().getWorkflowById(plain.workflow_id!))?.goal);
    assert.equal(isFixModeReview(plainGoal), false, 'an ordinary review stays report-only');
  });
});
