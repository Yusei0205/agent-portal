/// <reference lib="dom" />
// Shared steps for the portal redesign specs: local git repositories, more people, and page checks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { ADMIN, type Api, type Portal } from './harness.ts';
import { startMockAnthropic, type MockRequest } from '../mock-anthropic-api.ts';

const temps: string[] = [];
process.on('exit', () => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-repo-'));
  temps.push(dir);
  return dir;
}

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'e2e', GIT_AUTHOR_EMAIL: 'e2e@e2e.local', GIT_COMMITTER_NAME: 'e2e', GIT_COMMITTER_EMAIL: 'e2e@e2e.local' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'pipe' });

/** A local bare repository with one commit on `main`, standing in for a remote. */
export function bareRepo(files: Record<string, string> = { 'README.md': '# e2e\n' }, at = path.join(tempDir(), 'repo.git')): string {
  const work = tempDir();
  git(work, 'init', '-q', '-b', 'main');
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), text);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'first');
  git(work, 'clone', '-q', '--bare', work, at);
  git(at, 'update-server-info');
  return at;
}

/** A path with no repository: cloning it fails, until `bareRepo(undefined, path)` creates one. */
export const missingRepo = () => path.join(tempDir(), 'missing.git');

/** The same repository over loopback HTTP under any `<name>.git`, held until `release()`, so a clone stays in progress. */
export async function slowRepo(): Promise<{ url: string; release(): void; close(): void }> {
  const dir = bareRepo();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const server = http.createServer(async (req, res) => {
    await gate;
    const file = path.join(dir, path.normalize(new URL(req.url!, 'http://x').pathname.replace(/^\/[^/]+\.git/, '')));
    if (file.startsWith(dir) && fs.existsSync(file) && fs.statSync(file).isFile()) fs.createReadStream(file).pipe(res);
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref(); // a failed scenario must not keep the test process alive
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/repo.git`,
    release,
    close() { release(); server.closeAllConnections(); server.close(); },
  };
}

export async function newProject(api: Api, name: string, description = ''): Promise<string> {
  const r = await api.post('/api/projects', { name, description });
  assert.equal(r.status, 201);
  return r.body.project.id;
}

export async function until<T>(what: string, check: () => Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Adds a repository over the API and waits for its clone to end, unless `wait` is false. */
export async function addRepo(api: Api, projectId: string, name: string, url: string, wait = true): Promise<string> {
  const r = await api.post(`/api/projects/${projectId}/repos`, { name, url, provider: 'git' });
  assert.equal(r.status, 201);
  const id = r.body.repo.id;
  if (wait) {
    await until(`${name} to finish cloning`, async () => {
      const repo = (await api.get(`/api/projects/${projectId}/repos/${id}`)).body.repo;
      return repo.status === 'ready' || repo.status === 'error';
    });
  }
  return id;
}

export interface Person { id: string; name: string; api: Api; password: string }

/** A second user, signed in; added to the project when a role is given. */
export async function person({ api, anonymous }: Portal, name: string, projectId?: string, role?: string): Promise<Person> {
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}@e2e.local`;
  const password = 'e2e-password-456';
  await api.confirmPassword();
  const created = await api.post('/api/users', { name, email, password });
  assert.equal(created.status, 201);
  const id = created.body.user.id;
  if (projectId && role) assert.equal((await api.post(`/api/projects/${projectId}/members`, { userId: id, role })).status, 201);
  const own = anonymous();
  assert.equal((await own.post('/api/auth/login', { email, password })).status, 200);
  return { id, name, api: own, password };
}

/** A traced page at 1280x800, signed in as `who` (the admin when not given). */
export async function open(portal: Portal, hash = '', who?: Person): Promise<Page> {
  const p = await portal.page();
  await p.setViewportSize({ width: 1280, height: 800 });
  if (who) {
    await p.context().clearCookies();
    await p.context().addCookies(who.api.cookieHeader().split('; ').map((c) => {
      const i = c.indexOf('=');
      return { name: c.slice(0, i), value: c.slice(i + 1), url: portal.base };
    }));
    await p.reload();
  }
  await p.getByRole('navigation', { name: 'Main' }).waitFor({ state: 'attached' });
  if (hash) await p.goto(`/${hash}`);
  return p;
}

export const hashOf = (p: Page) => p.evaluate(() => window.location.hash);
export const atHash = (p: Page, hash: string) => p.waitForFunction((h) => window.location.hash === h, hash, { timeout: 8000 })
  .catch(async () => { assert.equal(await hashOf(p), hash); });
export const h1 = (p: Page, name: string) => p.getByRole('heading', { level: 1, name, exact: true }).waitFor();
export const crumbs = async (p: Page) => (await p.getByRole('navigation', { name: 'Breadcrumb' }).locator('li').allInnerTexts()).map((t) => t.trim());

export async function noSideScroll(p: Page, where: string): Promise<void> {
  const over = await p.evaluate(() => Math.max(
    document.documentElement.scrollWidth - window.innerWidth,
    ...[...document.querySelectorAll('main')].map((m) => m.scrollWidth - m.clientWidth),
  ));
  assert.ok(over <= 0, `${where} scrolls sideways by ${over}px`);
}

/**
 * A stand-in for the Messages API on this machine, so the portal runs the real Claude Code engine with no real account.
 * Call at the top of a spec, before its scenarios start their portals, and use `{ fresh: true }` scenarios.
 */
export async function claudeStandIn() {
  const mock = await startMockAnthropic();
  // the engine names its folder by its real path; macOS's temp folder is a link (see the scenario about a linked data folder)
  process.env.TMPDIR = fs.realpathSync(os.tmpdir());
  for (const name of ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK']) delete process.env[name];
  Object.assign(process.env, { ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: 'fake-key', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
  return mock;
}

export async function setupAnthropic({ api }: Portal): Promise<void> {
  assert.equal((await api.post('/api/auth/setup', { ...ADMIN, provider: 'demo' })).status, 200);
  assert.equal((await api.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password })).status, 200);
  await api.confirmPassword();
  assert.equal((await api.put('/api/settings', { provider: { mode: 'anthropic', anthropicKey: 'fake-key' } })).status, 200);
}

/** The Write tool takes full paths: this puts `file` in the folder the engine says it works in. */
export function writeInSession(file: string, content: string) {
  return (req: MockRequest) => {
    const dir = /[^\s"'`\\]+\/projects\/[^\s"'`\\/]+\/work\/[0-9a-f-]+/.exec(JSON.stringify(req.body))?.[0];
    assert.ok(dir, 'the engine did not name its folder');
    return { tool: 'Write', input: { file_path: `${dir}/${file}`, content } };
  };
}

/** A GET that stays out of the transcript: run events hold whatever the agent's tools printed. */
export async function quietGet(api: Api, base: string, url: string): Promise<any> {
  return (await fetch(`${base}${url}`, { headers: { cookie: api.cookieHeader() } })).json();
}

/** Creates a session with "Trust all tools" as given and starts it. */
export async function startSession(api: Api, projectId: string, trust = false, repoIds: string[] = []): Promise<{ id: string; runId: string }> {
  const made = await api.post(`/api/projects/${projectId}/workflows`, { goal: 'go', engine: 'claude-code', trustTools: trust, repoIds });
  assert.equal(made.status, 201);
  const id = made.body.workflow.id;
  const started = await api.post(`/api/projects/${projectId}/workflows/${id}/start`);
  assert.equal(started.status, 201);
  return { id, runId: started.body.runId };
}

export const ENDED = ['done', 'error', 'failed', 'cancelled'];
