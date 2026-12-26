/// <reference lib="dom" />
// test/e2e/briefs/repository-rules-and-roles.md: what may be added as a repository, where a sign-in goes, and what a
// viewer can do.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { e2e, type Api, type Portal } from './harness.ts';
import { addRepo, bareRepo, h1, newProject, open, person, slowRepo } from './support.ts';

const NAME_RULE = 'Repository name can use only letters, numbers, dots, dashes and underscores.';
const ADDRESS_RULE = 'Use an https or SSH address.';
const TAKEN = 'This project already has a repository with that name.';

const repoNames = async (api: Api, pid: string) => (await api.get(`/api/projects/${pid}/repos`)).body.repos.map((r: any) => r.name).sort();

e2e('repository rules: bad names and addresses are refused and nothing is added', async (portal) => {
  const { api } = portal;
  const pid = await newProject(api, 'Rules');
  const repo = bareRepo();
  await addRepo(api, pid, 'App', repo);
  const refused = async (name: string, url: string, status: number, error: string) => {
    const r = await api.post(`/api/projects/${pid}/repos`, { name, url, provider: 'git' });
    assert.deepEqual({ name, url, status: r.status, error: r.body.error }, { name, url, status, error });
  };
  for (const name of ['has space', 'a/b', '.', '..', '.git', '-x']) await refused(name, repo, 400, NAME_RULE);
  for (const url of ['git://git.example.invalid/x.git', 'http://git.example.invalid/x.git']) await refused('fine', url, 400, ADDRESS_RULE);
  await refused('app', bareRepo(), 409, TAKEN);
  assert.deepEqual(await repoNames(api, pid), ['App']);

  const p = await open(portal, `#/p/${pid}/settings/repositories`);
  await p.getByRole('button', { name: 'Add repositories' }).first().click();
  const dialog = p.getByRole('dialog', { name: 'Add repositories' });
  await dialog.getByRole('tab', { name: 'Add by URL' }).click();
  await dialog.getByLabel('Name').fill('bad name');
  await dialog.getByLabel('URL').fill(bareRepo());
  await dialog.getByRole('button', { name: 'Add repository' }).click();
  await dialog.getByRole('alert').filter({ hasText: NAME_RULE }).waitFor();
  await portal.artifacts.screenshot(p, 'name refused');
  assert.deepEqual(await repoNames(api, pid), ['App']);
});

e2e('repository rules: a connection keeps its sign-in to its own host', async (portal) => {
  const { api } = portal;
  const pid = await newProject(api, 'Hosts');
  const own = await slowRepo();
  own.release();
  const seen: (string | undefined)[] = [];
  const other = http.createServer((req, res) => { seen.push(req.headers.authorization); res.statusCode = 404; res.end(); });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  other.unref();
  const ownHost = new URL(own.url).host;
  const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/two.git`;
  const wrongHost = `This connection is for ${ownHost}. Choose a repository on that host, or another connection.`;

  const noHost = await api.post('/api/git-connections', { name: 'No host', provider: 'git', credentials: { username: 'u', token: 'made-up' } });
  assert.equal(noHost.status, 400);
  assert.match(noHost.body.error, /^Add the host this connection is for/);
  const made = await api.post('/api/git-connections', { name: 'Own', provider: 'git', credentials: { username: 'u', token: 'made-up', host: ownHost } });
  assert.equal(made.status, 201);
  const connectionId = made.body.connection.id;

  const one = await api.post(`/api/projects/${pid}/repos`, { name: 'elsewhere', url: otherUrl, provider: 'git', connectionId });
  assert.deepEqual([one.status, one.body.error], [400, wrongHost]);
  const bulk = await api.post(`/api/projects/${pid}/repos/bulk`, {
    connectionId,
    repos: [{ url: otherUrl }, { name: 'bad name', url: own.url.replace('repo.git', 'bad.git') }, { url: own.url.replace('repo.git', 'good.git') }],
  });
  assert.deepEqual(bulk.body.errors.map((e: any) => e.error), [wrongHost, NAME_RULE]);
  assert.deepEqual(await repoNames(api, pid), ['good'], 'a name is taken from the last part of the address');
  assert.deepEqual(seen, [], 'the other host was contacted with this connection');

  const member = await person(portal, 'Mo Member', pid, 'editor');
  const shared = await member.api.post('/api/git-connections', { name: 'Team', provider: 'git', scope: 'shared', credentials: { host: ownHost } });
  assert.deepEqual([shared.status, shared.body.error], [403, 'Only admins can create shared connections']);
  const theirs = await member.api.post(`/api/projects/${pid}/repos`, { name: 'x', url: own.url, provider: 'git', connectionId });
  assert.deepEqual([theirs.status, theirs.body.error], [403, 'You do not have access to this connection']);
  portal.artifacts.note(`Requests seen by the other host: ${seen.length}.`);
  own.close();
  other.close();
});

async function viewerProject(portal: Portal) {
  const { api } = portal;
  const pid = await newProject(api, 'Read only');
  const repoId = await addRepo(api, pid, 'app', bareRepo());
  const session = await api.post(`/api/projects/${pid}/workflows`, { goal: 'Look at the release', engine: 'demo' });
  assert.equal(session.status, 201);
  const viewer = await person(portal, 'Vi Viewer', pid, 'viewer');
  const editor = await person(portal, 'Ed Editor', pid, 'editor');
  return { pid, repoId, wid: session.body.workflow.id as string, viewer, editor };
}

const LISTS = ['repos', 'workflows', 'workspaces', 'integrations', 'knowledge', 'vault', 'scans'];
const snapshot = async (api: Api, pid: string) => {
  const out: Record<string, string> = {};
  for (const list of LISTS) {
    const r = await api.get(`/api/projects/${pid}/${list}`);
    assert.equal(r.status, 200, `${list} cannot be read`);
    // sync times and the like move on their own; who is there and what they are called must not
    out[list] = JSON.stringify(r.body, (k, v) => (/_at$|At$|progress|status/.test(k) ? undefined : v));
  }
  return out;
};

e2e('roles: a viewer reads everything and every change is refused', async (portal) => {
  const { api } = portal;
  const { pid, repoId, wid, viewer, editor } = await viewerProject(portal);
  const P = `/api/projects/${pid}`;
  assert.equal((await viewer.api.get(P)).body.project?.can_edit ?? (await viewer.api.get(P)).body.can_edit, false);
  assert.equal((await editor.api.get(P)).body.project?.can_edit ?? (await editor.api.get(P)).body.can_edit, true);
  await snapshot(viewer.api, pid);
  const before = await snapshot(api, pid);

  const attempts: [string, string, unknown?][] = [
    ['post', `${P}/repos`, { name: 'x', url: bareRepo(), provider: 'git' }],
    ['delete', `${P}/repos/${repoId}`],
    ['post', `${P}/repos/${repoId}/sync`, {}],
    ['put', `${P}/repos/${repoId}/default-branch`, { branch: 'main' }],
    ['post', `${P}/workflows`, { goal: 'x', engine: 'demo' }],
    ['post', `${P}/workflows/${wid}/start`, {}],
    ['post', `${P}/workflows/${wid}/message`, { message: 'x' }],
    ['post', `${P}/workflows/${wid}/cancel`, {}],
    ['patch', `${P}/workflows/${wid}`, { title: 'renamed' }],
    ['post', `${P}/workflows/${wid}/duplicate`, {}],
    ['delete', `${P}/workflows/${wid}`],
    ['post', `${P}/workspaces`, { name: 'group', repoIds: [repoId] }],
    ['post', `${P}/integrations`, { name: 'x', type: 'http', config: { url: 'https://mcp.example.invalid/mcp' } }],
    ['post', `${P}/knowledge/decisions`, { question: 'q', answer: 'a' }],
    ['post', `${P}/knowledge/ask`, { question: 'q' }],
    ['post', `${P}/vault/move`, { fileIds: ['x'], folder: 'y' }],
    ['post', `${P}/scans`, { repoId, branch: 'main' }],
    ['post', `${P}/sim/import`, { content: '{}' }],
  ];
  const wrong: string[] = [];
  for (const [method, url, body] of attempts) {
    const r = await viewer.api.call(method.toUpperCase(), url, body);
    if (r.status !== 403 || r.body.error !== 'Editor access required') wrong.push(`${method} ${url.replace(P, '')}: ${r.status} ${r.body.error ?? ''}`);
  }
  assert.deepEqual(wrong, [], 'not refused as the brief says');
  assert.deepEqual(await snapshot(api, pid), before, 'a refused change changed something');
  // the same request from an editor is not refused
  assert.equal((await editor.api.patch(`${P}/workflows/${wid}`, { title: 'renamed' })).status, 200);
});

e2e('roles: a viewer token is refused over MCP and can still list sessions', async (portal) => {
  const { api } = portal;
  const { pid, repoId, wid, viewer } = await viewerProject(portal);
  const token = await viewer.api.post('/api/api-tokens', { name: 'viewer', scopes: ['read', 'write', 'review', 'merge', 'tests'] });
  assert.ok(token.body.token, `no token: ${token.status}`);
  const call = async (name: string, args: object) => {
    const res = await fetch(`${portal.base}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token.body.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const text = await res.text();
    const reply = JSON.parse(/^data:\s*(.+)$/m.exec(text)?.[1] ?? text);
    return { isError: Boolean(reply.result?.isError ?? reply.error), text: String(reply.result?.content?.[0]?.text ?? reply.error?.message ?? '') };
  };
  const args = { projectId: pid, workflowId: wid, repoId, goal: 'x', message: 'x', task: 'x', baseRef: 'main', headRef: 'x', branch: 'main', reviewId: 'none', scanId: 'none', budgetTokens: 1000, runId: 'none', testProjectId: 'none', scriptId: 'none', description: 'x', url: 'https://example.invalid' };
  const before = await snapshot(api, pid);
  const wrong: string[] = [];
  for (const tool of ['start_session', 'prompt_session', 'stop_session', 'delegate_session', 'start_review', 'post_review_comments', 'start_scan', 'confirm_scan', 'resume_scan', 'merge_pull_request', 'start_test_run', 'cancel_test_run', 'generate_test_script']) {
    const r = await call(tool, args);
    portal.artifacts.note(`${tool}: ${r.text.slice(0, 120)}`);
    if (!r.isError || !r.text.includes('Editor access required')) wrong.push(`${tool}: ${r.text.slice(0, 120)}`);
  }
  assert.deepEqual(wrong, [], 'not refused as the brief says');
  assert.deepEqual(await snapshot(api, pid), before, 'a refused tool changed something');
  const list = await call('list_sessions', { projectId: pid });
  assert.equal(list.isError, false);
  assert.match(list.text, new RegExp(wid));
});

e2e('roles: what a viewer sees', async (portal) => {
  const { pid, wid, viewer } = await viewerProject(portal);
  const P = `#/p/${pid}`;
  const p = await open(portal, `${P}/settings/repositories`, viewer);
  await h1(p, 'Repositories');
  await p.getByText('app', { exact: true }).first().waitFor();
  for (const name of ['Add repositories', 'Sync', 'Update docs & skills', 'Make default', 'New group', /^Remove/]) {
    assert.equal(await p.getByRole('button', { name }).count(), 0, `a viewer has ${name}`);
  }
  await p.getByRole('button', { name: /Branches/ }).first().waitFor();
  await portal.artifacts.screenshot(p, 'viewer repositories');

  await p.goto(`/${P}/sessions`);
  await p.getByText('Look at the release').first().waitFor();
  await p.keyboard.press('Alt+n');
  assert.equal(await p.getByRole('button', { name: /New session/ }).count(), 0, 'a viewer has New session');
  assert.equal(await p.getByRole('dialog').count(), 0, 'Alt+N opened a dialog');
  await p.goto(`/${P}/sessions/${wid}`);
  await p.getByText('You can read this session. Editors and owners can send messages.').waitFor();
  await portal.artifacts.screenshot(p, 'viewer session');

  await p.goto(`/${P}/integrations`);
  await p.getByText('No MCP servers yet. Editors and owners can add them.').waitFor();
  assert.equal(await p.getByRole('button', { name: 'New MCP server' }).count(), 0);
  await portal.artifacts.screenshot(p, 'viewer integrations');
});
