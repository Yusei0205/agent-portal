/**
 * Pull request creation on GitHub and CodeCommit. No network and no AWS: fetch and the CodeCommit client are stand-ins.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPullRequest, PullRequestError, _setPullRequestClients, type CodeCommitLike,
  findPullRequestForBranch, sessionMergeReadiness, mergeSessionPullRequest, proposeCiWorkflow, nodeCiWorkflow,
} from '../server/pull-requests.ts';
import type { Repository } from '../server/repos.ts';

function repo(over: Partial<Repository> = {}): Repository {
  return {
    id: 'r1', project_id: 'p1', name: 'shop', url: 'https://github.com/acme/shop', provider: 'github', status: 'ready',
    default_branch: 'main', identity: null, last_synced_at: null, last_error: null, created_at: '', connection_id: 'c1', ...over,
  };
}
const ccRepo = () => repo({ url: 'https://git-codecommit.ap-southeast-1.amazonaws.com/v1/repos/shop-cc', provider: 'codecommit', name: 'shop-cc' });

interface Call { url: string; method: string; body: any; auth: string | null }
function fakeFetch(replies: Array<{ status: number; json?: unknown; text?: string }>, calls: Call[] = []): typeof fetch {
  let i = 0;
  return (async (url: any, init: any) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.Authorization ?? null });
    const r = replies[Math.min(i++, replies.length - 1)];
    const text = r.text ?? JSON.stringify(r.json ?? {});
    return new Response(text, { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const ghCreds = async () => ({ kind: 'github' as const, token: 'tok-github-123' });
const ccCreds = async () => ({ kind: 'codecommit' as const, region: 'ap-southeast-1', accessKeyId: 'AKIAEXAMPLE0000000A', secretAccessKey: 'secret' });

function awsError(name: string, message = 'nope'): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

/** A CodeCommit client stand-in: `handler` receives the command name and its input. */
function fakeCc(handler: (name: string, input: any) => unknown, sent: Array<{ name: string; input: any }> = []): CodeCommitLike {
  return {
    async send(cmd: any) {
      const name = cmd.constructor.name;
      sent.push({ name, input: cmd.input });
      const out = handler(name, cmd.input);
      if (out instanceof Error) throw out;
      return out;
    },
  };
}

afterEach(() => _setPullRequestClients());

describe('autonomous delivery host checks', () => {
  const sha = 'a'.repeat(40);
  const pr = { state: 'open', draft: false, head: { sha }, mergeable: true, mergeable_state: 'clean' };
  const checks = { total_count: 1, check_runs: [{ id: 1, name: 'test', app: { id: 1 }, status: 'completed', conclusion: 'success' }] };
  const status = { total_count: 0, state: 'pending', statuses: [] };
  it('requires completed CI and a clean mergeable PR on the reviewed commit', async () => {
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: pr }, { status: 200, json: checks }, { status: 200, json: status }]) });
    const ready = await sessionMergeReadiness(repo(), 42, sha);
    assert.equal(ready.state, 'ready');
    assert.deepEqual(ready.checks, [{ name: 'test', conclusion: 'success', url: null }], 'the passing checks are returned as merge proof');
  });
  it('refuses a changed PR head before attempting a merge', async () => {
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: { ...pr, head: { sha: 'b'.repeat(40) } } }]) });
    assert.equal((await sessionMergeReadiness(repo(), 42, sha)).state, 'stale');
  });
  it('does not treat absent, running or failing CI as passing', async () => {
    for (const [value, expected] of [
      [{ total_count: 0, check_runs: [] }, 'waiting'],
      [{ total_count: 1, check_runs: [{ name: 'test', status: 'in_progress' }] }, 'waiting'],
      [{ total_count: 1, check_runs: [{ name: 'test', status: 'completed', conclusion: 'failure' }] }, 'failed'],
    ] as const) {
      _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: pr }, { status: 200, json: value }, { status: 200, json: status }]) });
      assert.equal((await sessionMergeReadiness(repo(), 42, sha)).state, expected);
    }
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: pr }, { status: 200, json: { total_count: 0, check_runs: [] } }, { status: 200, json: status }]) });
    assert.equal((await sessionMergeReadiness(repo(), 42, sha)).noChecks, true, 'no CI at all is reported, so delivery can ask a person');
  });
  it('respects host branch protection and required approvals', async () => {
    for (const [state, reason] of [['blocked', /branch protection/], ['dirty', /conflicts/]] as const) {
      _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: { ...pr, mergeable_state: state } }, { status: 200, json: checks }, { status: 200, json: status }]) });
      const result = await sessionMergeReadiness(repo(), 42, sha);
      assert.equal(result.state, 'needs-decision', `${state} needs a person, never a merge`);
      assert.match(result.reason, reason);
    }
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: { ...pr, mergeable: null, mergeable_state: 'unknown' } }, { status: 200, json: checks }, { status: 200, json: status }]) });
    assert.equal((await sessionMergeReadiness(repo(), 42, sha)).state, 'waiting');
  });
  it('pins the reviewed SHA in the merge request and requires a confirmed merge', async () => {
    const calls: Call[] = [];
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: { merged: true, sha: 'c'.repeat(40) } }], calls) });
    assert.equal(await mergeSessionPullRequest(repo(), 42, sha), 'c'.repeat(40));
    assert.deepEqual(calls[0].body, { sha, merge_method: 'squash' });
  });
  it('discovers merged PRs from authoritative branch/repository metadata', async () => {
    const identity = { ref: 'feature/task', sha, repo: { full_name: 'acme/shop' } };
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 200, json: [{ number: 42, html_url: 'https://github.com/acme/shop/pull/42', title: 'Task', state: 'closed', merged_at: '2026-12-11T07:00:00Z', merge_commit_sha: 'c'.repeat(40), head: identity, base: { ...identity, ref: 'main' } }] }]) });
    const found = await findPullRequestForBranch(repo(), 'feature/task');
    assert.equal(found?.number, 42); assert.equal(found?.mergeCommitSha, 'c'.repeat(40));
  });
});

describe('createPullRequest on GitHub', () => {
  let calls: Call[];
  beforeEach(() => { calls = []; });

  it('creates a pull request with the token and returns number and url', async () => {
    _setPullRequestClients({
      credentials: ghCreds,
      fetch: fakeFetch([{ status: 201, json: { number: 7, html_url: 'https://github.com/acme/shop/pull/7' } }], calls),
    });
    const pr = await createPullRequest({ repo: repo(), base: 'main', head: 'portal/RLP-1-fix', title: 'RLP-1: Fix it', body: 'Body' });
    assert.deepEqual(pr, { number: 7, url: 'https://github.com/acme/shop/pull/7', existing: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.github.com/repos/acme/shop/pulls');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].auth, 'Bearer tok-github-123');
    assert.deepEqual(calls[0].body, { title: 'RLP-1: Fix it', body: 'Body', head: 'portal/RLP-1-fix', base: 'main' });
  });

  it('reuses the open pull request when GitHub says one already exists (422)', async () => {
    _setPullRequestClients({
      credentials: ghCreds,
      fetch: fakeFetch([
        { status: 422, json: { message: 'Validation Failed', errors: [{ message: 'A pull request already exists for acme:portal/x.' }] } },
        { status: 200, json: [{ number: 5, html_url: 'https://github.com/acme/shop/pull/5' }] },
      ], calls),
    });
    const pr = await createPullRequest({ repo: repo(), base: 'main', head: 'portal/x', title: 't', body: 'b' });
    assert.deepEqual(pr, { number: 5, url: 'https://github.com/acme/shop/pull/5', existing: true });
    assert.equal(calls[1].method, 'GET');
    assert.match(calls[1].url, /pulls\?state=open&head=acme%3Aportal%2Fx/);
  });

  for (const status of [401, 403, 404]) {
    it(`maps ${status} to no-permission`, async () => {
      _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status, json: { message: 'x' } }], calls) });
      await assert.rejects(
        createPullRequest({ repo: repo(), base: 'main', head: 'h', title: 't', body: 'b' }),
        (e: any) => e instanceof PullRequestError && e.code === 'no-permission' && /GitHub token needs repo write access/.test(e.message) && !/tok-github/.test(e.message),
      );
    });
  }

  it('is no-permission when the repository has no token', async () => {
    _setPullRequestClients({ credentials: async () => null, fetch: fakeFetch([], calls) });
    await assert.rejects(
      createPullRequest({ repo: repo(), base: 'main', head: 'h', title: 't', body: 'b' }),
      (e: any) => e.code === 'no-permission',
    );
    assert.equal(calls.length, 0);
  });

  it('maps another 422 to failed with the host message', async () => {
    _setPullRequestClients({
      credentials: ghCreds,
      fetch: fakeFetch([{ status: 422, json: { message: 'Validation Failed', errors: [{ message: 'No commits between main and h' }] } }], calls),
    });
    await assert.rejects(
      createPullRequest({ repo: repo(), base: 'main', head: 'h', title: 't', body: 'b' }),
      (e: any) => e.code === 'failed' && /No commits between/.test(e.message),
    );
  });

  it('cuts the title at 120 characters and scrubs secrets from the body', async () => {
    _setPullRequestClients({
      credentials: ghCreds,
      fetch: fakeFetch([{ status: 201, json: { number: 1, html_url: 'u' } }], calls),
    });
    const ghp = 'ghp_' + 'a'.repeat(36);
    await createPullRequest({
      repo: repo(), base: 'main', head: 'h', title: 'T'.repeat(300),
      body: `token ${ghp}\nkey AKIAABCDEFGHIJKLMNOP\nurl https://user:pw123@example.com/x\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz\nok text`,
    });
    const sent = calls[0].body;
    assert.equal(Array.from(sent.title).length, 120);
    assert.ok(!sent.body.includes(ghp));
    assert.ok(!sent.body.includes('AKIAABCDEFGHIJKLMNOP'));
    assert.ok(!sent.body.includes('pw123'));
    assert.ok(!sent.body.includes('abcdefghijklmnopqrstuvwxyz'));
    assert.ok(sent.body.includes('ok text'));
  });

  it('cuts the body at 60,000 characters', async () => {
    _setPullRequestClients({ credentials: ghCreds, fetch: fakeFetch([{ status: 201, json: { number: 1, html_url: 'u' } }], calls) });
    await createPullRequest({ repo: repo(), base: 'main', head: 'h', title: 't', body: 'x'.repeat(100_000) });
    assert.equal(Array.from(calls[0].body.body as string).length, 60_000);
  });
});

describe('createPullRequest on CodeCommit', () => {
  it('creates a pull request and returns its console url', async () => {
    const sent: Array<{ name: string; input: any }> = [];
    _setPullRequestClients({
      credentials: ccCreds,
      codecommit: () => fakeCc((name) => (name === 'CreatePullRequestCommand' ? { pullRequest: { pullRequestId: '42' } } : {}), sent),
    });
    const pr = await createPullRequest({ repo: ccRepo(), base: 'main', head: 'portal/x', title: 'RLP-2: T', body: 'B' });
    assert.equal(pr.number, 42);
    assert.equal(pr.existing, false);
    assert.match(pr.url, /ap-southeast-1\.console\.aws\.amazon\.com\/codesuite\/codecommit\/repositories\/shop-cc\/pull-requests\/42/);
    assert.equal(sent[0].name, 'CreatePullRequestCommand');
    assert.deepEqual(sent[0].input.targets, [{ repositoryName: 'shop-cc', sourceReference: 'portal/x', destinationReference: 'main' }]);
    assert.equal(sent[0].input.title, 'RLP-2: T');
  });

  it('reuses the open pull request with the same source and destination', async () => {
    const sent: Array<{ name: string; input: any }> = [];
    _setPullRequestClients({
      credentials: ccCreds,
      codecommit: () => fakeCc((name, input) => {
        if (name === 'CreatePullRequestCommand') return awsError('PullRequestAlreadyExistsException');
        if (name === 'ListPullRequestsCommand') return { pullRequestIds: ['9', '11'] };
        if (name === 'GetPullRequestCommand') {
          const other = input.pullRequestId === '9';
          return { pullRequest: { pullRequestTargets: [{ sourceReference: other ? 'refs/heads/other' : 'refs/heads/portal/x', destinationReference: 'refs/heads/main' }] } };
        }
        return {};
      }, sent),
    });
    const pr = await createPullRequest({ repo: ccRepo(), base: 'main', head: 'portal/x', title: 't', body: 'b' });
    assert.equal(pr.number, 11);
    assert.equal(pr.existing, true);
    const list = sent.find((s) => s.name === 'ListPullRequestsCommand')!;
    assert.equal(list.input.repositoryName, 'shop-cc');
    assert.equal(list.input.pullRequestStatus, 'OPEN');
  });

  it('maps access denied to no-permission', async () => {
    _setPullRequestClients({
      credentials: ccCreds,
      codecommit: () => fakeCc(() => awsError('AccessDeniedException', 'not authorized to perform codecommit:CreatePullRequest')),
    });
    await assert.rejects(
      createPullRequest({ repo: ccRepo(), base: 'main', head: 'h', title: 't', body: 'b' }),
      (e: any) => e instanceof PullRequestError && e.code === 'no-permission' && /CreatePullRequest/.test(e.message),
    );
  });

  it('maps other errors to failed', async () => {
    _setPullRequestClients({
      credentials: ccCreds,
      codecommit: () => fakeCc(() => awsError('ReferenceDoesNotExistException', 'branch missing')),
    });
    await assert.rejects(
      createPullRequest({ repo: ccRepo(), base: 'main', head: 'h', title: 't', body: 'b' }),
      (e: any) => e.code === 'failed' && /branch missing/.test(e.message),
    );
  });

  it('is no-permission when no AWS credentials are found', async () => {
    _setPullRequestClients({ credentials: async () => null });
    await assert.rejects(
      createPullRequest({ repo: ccRepo(), base: 'main', head: 'h', title: 't', body: 'b' }),
      (e: any) => e.code === 'no-permission',
    );
  });

  it('scrubs secrets and keeps the description within the CodeCommit limit', async () => {
    const sent: Array<{ name: string; input: any }> = [];
    _setPullRequestClients({
      credentials: ccCreds,
      codecommit: () => fakeCc(() => ({ pullRequest: { pullRequestId: '1' } }), sent),
    });
    await createPullRequest({
      repo: ccRepo(), base: 'main', head: 'h', title: 't',
      body: 'AKIAABCDEFGHIJKLMNOP\n' + 'y'.repeat(20_000),
    });
    const d = sent[0].input.description as string;
    assert.ok(!d.includes('AKIAABCDEFGHIJKLMNOP'));
    assert.ok(Array.from(d).length <= 10_000);
  });
});

describe('createPullRequest on other hosts', () => {
  it('refuses Bitbucket and plain git with unsupported', async () => {
    for (const r of [
      repo({ url: 'https://bitbucket.org/acme/shop', provider: 'bitbucket' }),
      repo({ url: 'https://git.example.com/acme/shop.git', provider: 'git' }),
    ]) {
      await assert.rejects(
        createPullRequest({ repo: r, base: 'main', head: 'h', title: 't', body: 'b' }),
        (e: any) => e instanceof PullRequestError && e.code === 'unsupported',
      );
    }
  });
});

describe('proposeCiWorkflow', () => {
  afterEach(() => _setPullRequestClients());
  const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64');
  /** The GitHub answers for a Node repository with no workflows. */
  const fresh = (over: Record<string, { status: number; json?: unknown }> = {}) => ({
    'GET /repos/acme/shop': { status: 200, json: { default_branch: 'main' } },
    'GET contents/.github/workflows': { status: 404, json: {} },
    'GET contents/package.json': { status: 200, json: { content: b64({ scripts: { test: 'node --test' } }) } },
    'GET contents/package-lock.json': { status: 200, json: {} },
    'GET git/ref/heads/main': { status: 200, json: { object: { sha: 'a'.repeat(40) } } },
    'POST git/refs': { status: 201, json: {} },
    'PUT contents/.github/workflows/ci.yml': { status: 201, json: {} },
    'POST pulls': { status: 201, json: { number: 7, html_url: 'https://github.com/acme/shop/pull/7' } },
    ...over,
  });
  function stub(answers: Record<string, { status: number; json?: unknown }>, calls: Call[]) {
    _setPullRequestClients({
      credentials: ghCreds,
      fetch: (async (url: any, init: any) => {
        const u = String(url).replace('https://api.github.com', '').replace(/\/$/, '');
        const path = u.replace('/repos/acme/shop/', '').replace(/\?.*$/, '');
        const key = `${init?.method ?? 'GET'} ${u === '/repos/acme/shop' ? u : path}`;
        calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.Authorization ?? null });
        const a = answers[key];
        if (!a) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(a.json ?? {}), { status: a.status });
      }) as typeof fetch,
    });
  }

  it('opens a pull request that adds a Node CI workflow on a new branch, and never touches the default branch', async () => {
    const calls: Call[] = [];
    stub(fresh(), calls);
    const pr = await proposeCiWorkflow(repo());
    assert.deepEqual({ number: pr.number, testScript: pr.testScript }, { number: 7, testScript: true });
    const put = calls.find((c) => c.method === 'PUT')!;
    assert.equal(put.body.branch, 'portal/add-ci');
    const yaml = Buffer.from(put.body.content, 'base64').toString('utf8');
    assert.match(yaml, /npm ci/);
    assert.match(yaml, /npm test --if-present/);
    assert.match(yaml, /branches: \[main\]/);
    assert.equal(calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/refs'))!.body.sha, 'a'.repeat(40));
    assert.deepEqual(calls.filter((c) => c.method === 'PUT').length, 1);
  });

  it('refuses a repository that already has workflows, and one that is not a Node project', async () => {
    const calls: Call[] = [];
    stub(fresh({ 'GET contents/.github/workflows': { status: 200, json: [{ name: 'ci.yml' }] } }), calls);
    await assert.rejects(() => proposeCiWorkflow(repo()), /already has a workflow/);
    stub(fresh({ 'GET contents/package.json': { status: 404 } }), calls);
    await assert.rejects(() => proposeCiWorkflow(repo()), /Node projects only/);
    assert.equal(calls.filter((c) => c.method !== 'GET').length, 0, 'nothing was written');
  });

  it('uses npm install without a lockfile, says when there is no test script, and is GitHub only', async () => {
    assert.match(nodeCiWorkflow({ lockfile: false, branch: 'main' }), /npm install/);
    const calls: Call[] = [];
    stub(fresh({ 'GET contents/package-lock.json': { status: 404 }, 'GET contents/package.json': { status: 200, json: { content: b64({ scripts: {} }) } } }), calls);
    assert.equal((await proposeCiWorkflow(repo())).testScript, false);
    assert.match(Buffer.from(calls.find((c) => c.method === 'PUT')!.body.content, 'base64').toString('utf8'), /npm install/);
    await assert.rejects(() => proposeCiWorkflow(ccRepo()), /GitHub repositories only/);
  });
});
