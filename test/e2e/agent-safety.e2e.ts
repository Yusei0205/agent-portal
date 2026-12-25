/// <reference lib="dom" />
// test/e2e/briefs/agent-safety.md: the real Claude Code engine against a local stand-in for the model API.
// Sessions run in the throw-away portal's data folder; every command that must ask is denied, so it never runs.
import assert from 'node:assert/strict';
import { after, before, describe } from 'node:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { e2e, type Portal } from './harness.ts';
import { addRepo, bareRepo, claudeStandIn, ENDED, newProject, quietGet, setupAnthropic, startSession, until, writeInSession } from './support.ts';

// Made-up values: only their names are looked for in what the engine's shell sees.
const PRIVATE = ['PORTAL_SECRET_KEY', 'ADMIN_PASSWORD', 'GIT_ASKPASS', 'SSH_AUTH_SOCK', 'VSCODE_GIT_IPC_HANDLE', 'E2E_SERVICE_TOKEN', 'E2E_DB_PASSWORD', 'E2E_API_KEY', 'E2E_CLIENT_SECRET'];
for (const name of PRIVATE.slice(1)) process.env[name] = 'e2e-made-up';
process.env.E2E_ORDINARY = 'kept';

const mock = await claudeStandIn();
after(() => mock.close());

const bash = (command: string) => ({ tool: 'Bash', input: { command, description: command } });

async function session(portal: Portal, steps: Parameters<typeof mock.setScript>[0], trust: boolean, repo = false) {
  await setupAnthropic(portal);
  const pid = await newProject(portal.api, 'Safety');
  const repoIds = repo ? [await addRepo(portal.api, pid, 'app', bareRepo())] : [];
  mock.requests.length = 0;
  mock.setScript([...steps, { text: 'All finished.' }]);
  const s = await startSession(portal.api, pid, trust, repoIds);
  const run = () => quietGet(portal.api, portal.base, `/api/projects/${pid}/workflows/${s.id}/runs/${s.runId}`);
  const events = async (type: string): Promise<any[]> => (await run()).events.filter((e: any) => e.type === type);
  const ended = () => until('the run to end', async () => {
    const { status } = (await run()).run;
    return ENDED.includes(status) && status;
  }, 90_000);
  /** What the engine sent back to the model as tool results. */
  const results = () => mock.requests.flatMap((r) => r.body.messages ?? []).flatMap((m: any) => (Array.isArray(m.content) ? m.content : []))
    .filter((c: any) => c.type === 'tool_result').map((c: any) => JSON.stringify(c.content));
  return { pid, ...s, run, events, ended, results };
}

e2e('agent safety: the shell of a session does not get the portal secrets', async (portal) => {
  const s = await session(portal, [bash("env | cut -d= -f1 | sed 's/^/NAME:/; s/$/;/'")], true);
  assert.equal(await s.ended(), 'done');
  const names = new Set([...s.results().join('\n').matchAll(/NAME:([A-Za-z0-9_]+);/g)].map((m) => m[1]));
  // assert on lists of names only, so a failure never prints this machine's environment
  assert.deepEqual(['PATH', 'HOME', 'E2E_ORDINARY', 'ANTHROPIC_API_KEY'].filter((n) => !names.has(n)), [], 'ordinary settings or the run sign-in are missing');
  assert.deepEqual(PRIVATE.filter((n) => names.has(n)), [], 'the shell got portal secrets');
  portal.artifacts.note(`The shell got none of: ${PRIVATE.join(', ')}.`);
}, { fresh: true });

e2e("agent safety: the portal's own .env is refused, also in a trusted session", async (portal) => {
  const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
  // never point an agent at a real settings file, even in a test of the refusal
  assert.equal(fs.existsSync(envFile), false, 'this checkout has a .env: run this scenario in one without');
  const s = await session(portal, [{ tool: 'Read', input: { file_path: envFile } }, bash(`cat ${envFile}`)], true);
  assert.equal(await s.ended(), 'done');
  const refused = s.results().filter((r) => r.includes('Blocked by Agent Portal: this belongs to the portal itself (its data folder or .env file), so agents may not open it.'));
  assert.ok(refused.length >= 2, `refusals with the message: ${refused.length}`);
  assert.equal((await s.events('tool-blocked')).length, 2);
  assert.equal((await s.events('tool-start')).length, 0);
}, { fresh: true });

e2e('agent safety: trust off asks before commands and changes, and the card decides', async (portal) => {
  const s = await session(portal, [bash('ls'), bash('cat /etc/hosts'), writeInSession('one.txt', 'one'), writeInSession('two.txt', 'two')], false);
  const p = await portal.page();
  await p.goto(`/#/p/${s.pid}/sessions/${s.id}`);
  const card = p.getByRole('group', { name: 'Approval request' });
  await card.getByText('cat /etc/hosts', { exact: true }).waitFor({ timeout: 60_000 });
  assert.equal((await s.events('approval-request')).length, 1, '`ls` asked too, or the session asked before it did anything');
  assert.deepEqual((await s.events('tool-start')).map((e) => JSON.parse(e.payload.toolInput).command), ['ls']);
  await portal.artifacts.screenshot(p, 'asks to read outside the folder');
  await card.getByRole('button', { name: 'Deny' }).click();
  await until('the file change to ask', async () => (await s.events('approval-request')).length === 2);
  await card.getByRole('button', { name: 'Approve all' }).click();
  assert.equal(await s.ended(), 'done');
  assert.equal((await s.events('approval-request')).length, 2, 'the second file change asked again after "Approve all"');
  const started = JSON.stringify(await s.events('tool-start'));
  assert.equal(started.includes('/etc/hosts'), false, 'the denied command ran');
  assert.ok(started.includes('two.txt'), 'the second file change did not run');
  await portal.artifacts.screenshot(p, 'finished');
}, { fresh: true });

// Each must ask with trust off: chained, writing options, outside the folder, expansions, a link that leads outside.
const MUST_ASK = ['ls && rm -f x', 'ls\nrm -f x', 'find . -delete', 'tree -o f', 'git diff --output=f', 'cat ../x', 'cat ~/x', 'cat $HOME/x', 'cat *', 'echo $HOME', 'grep -R x .', 'rg -L x', 'find -L .', 'find -- . -delete', 'grep --context WORD FILE', 'cat away'];
const MAY_PASS = ['ls -la', 'cat one.txt', 'ls | head', "find . -name '*.ts'", 'grep -A 3 WORD one.txt', 'head -n 5 one.txt', 'find . -maxdepth 2', 'git -C repos/app status', 'git -C repos/app diff'];

e2e('agent safety: what asks and what passes in a session with trust off', async (portal) => {
  const link = 'ln -s /etc/hosts away';
  const s = await session(portal, [writeInSession('one.txt', 'WORD'), bash(link), ...MAY_PASS.map(bash), ...MUST_ASK.map(bash)], false, true);
  const asked: string[] = [];
  const answered = new Set<string>();
  await until('every call to be answered', async () => {
    for (const e of await s.events('approval-request')) {
      const { inputId, inputHash, toolInput } = e.payload;
      const input = JSON.parse(toolInput);
      if (answered.has(inputId)) continue;
      answered.add(inputId);
      const setUp = input.file_path !== undefined || input.command === link;
      if (!setUp) asked.push(input.command);
      const r = await portal.api.post(`/api/projects/${s.pid}/workflows/${s.id}/runs/${s.runId}/input`, { inputId, inputHash, response: setUp ? 'approve' : 'deny' });
      assert.equal(r.status, 200);
    }
    return ENDED.includes((await s.run()).run.status);
  }, 100_000);
  assert.deepEqual(asked, MUST_ASK, 'left: what asked; right: what must ask');
}, { fresh: true });

e2e('agent safety: a waiting review says so and links to the card', async (portal) => {
  await setupAnthropic(portal);
  const { api } = portal;
  const pid = await newProject(api, 'Review waits');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'e2e', GIT_AUTHOR_EMAIL: 'e2e@e2e.local', GIT_COMMITTER_NAME: 'e2e', GIT_COMMITTER_EMAIL: 'e2e@e2e.local' };
  const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env, stdio: 'pipe' });
  const repo = bareRepo();
  const work = `${repo}-work`;
  git('.', 'clone', '-q', repo, work);
  git(work, 'checkout', '-q', '-b', 'feature');
  fs.appendFileSync(`${work}/README.md`, 'changed\n');
  git(work, 'commit', '-q', '-am', 'change');
  git(work, 'push', '-q', 'origin', 'feature');
  const repoId = await addRepo(api, pid, 'app', repo);
  mock.setScript([bash('npm test'), writeInSession('review.md', 'No findings.'), { text: 'Reviewed.' }]);
  const made = await api.post(`/api/projects/${pid}/reviews`, { repoId, baseRef: 'main', headRef: 'feature' });
  assert.equal(made.status, 201);
  const p = await portal.page();
  await p.goto(`/#/p/${pid}/reviews/code`);
  await p.getByText('Waiting for your approval.').first().waitFor({ timeout: 60_000 });
  const link = p.getByRole('link', { name: 'Open the reviewer session to approve or deny' });
  await portal.artifacts.screenshot(p, 'list waits');
  await link.first().click();
  const card = p.getByRole('group', { name: 'Approval request' });
  await card.getByText('npm test', { exact: true }).waitFor();
  await p.goto(`/#/p/${pid}/reviews/code/${made.body.review.id}`);
  await p.getByText('Waiting for your approval.').waitFor();
  await portal.artifacts.screenshot(p, 'review page waits');
  await link.click();
  await card.getByRole('button', { name: 'Deny' }).click();
  await p.goto(`/#/p/${pid}/reviews/code/${made.body.review.id}`);
  await p.getByText('Waiting for your approval.').waitFor({ state: 'detached', timeout: 60_000 });
  await portal.artifacts.screenshot(p, 'answered');
}, { fresh: true });

e2e('agent safety: the rule test answers as a session would', async ({ api }) => {
  const decide = async (command: string, trusted: boolean) => (await api.post('/api/admin/permissions/test', { command, trusted })).body.decision.action;
  assert.equal(await decide('npm test', false), 'ask');
  assert.equal(await decide('cat /etc/hosts', false), 'ask');
  assert.equal(await decide('ls -la', false), 'allow');
  assert.equal(await decide('npm test', true), 'allow');
});

describe('a data folder reached through a link', () => {
  const temp = os.tmpdir();
  const link = path.join(fs.realpathSync(temp), `portal-e2e-link-${process.pid}`);
  const set = process.env.TMPDIR;
  before(() => { fs.symlinkSync(fs.realpathSync(temp), link); process.env.TMPDIR = link; });
  after(() => { if (set === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = set; fs.unlinkSync(link); });

  e2e('agent safety: a session writes and reads its own folder when the data folder is reached through a link', async (portal) => {
    const s = await session(portal, [writeInSession('one.txt', 'one'), bash('cat one.txt')], false);
    await until('the file change to ask', async () => (await s.events('approval-request')).length === 1);
    const { inputId, inputHash } = (await s.events('approval-request'))[0].payload;
    assert.equal((await portal.api.post(`/api/projects/${s.pid}/workflows/${s.id}/runs/${s.runId}/input`, { inputId, inputHash, response: 'approve' })).status, 200);
    assert.equal(await s.ended(), 'done');
    assert.deepEqual((await s.events('tool-blocked')).map((e) => e.payload.reason), []);
    assert.equal((await s.events('approval-request')).length, 1, 'reading its own file asked');
    portal.artifacts.note('Written after one approval and read back without a card.');
  }, { fresh: true });
});
