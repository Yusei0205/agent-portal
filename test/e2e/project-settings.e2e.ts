/// <reference lib="dom" />
// From test/e2e/briefs/project-settings.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { Page } from 'playwright';
import { e2e } from './harness.ts';
import { addRepo, atHash, bareRepo, h1, missingRepo, newProject, noSideScroll, open, person, slowRepo, until, type Person } from './support.ts';

const CI = 'name: deploy\non: push\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - run: cdk deploy --all\n';

const row = (p: Page, name: string) => p.getByRole('list', { name: 'Repositories' }).getByRole('button', { name: new RegExp(`^${name}`) });
const listed = async (p: Page) => (await p.getByRole('list', { name: 'Repositories' }).locator('strong').allInnerTexts()).sort();
const details = (p: Page, name: string) => p.getByRole('region', { name, exact: true });

async function addByUrl(p: Page, name: string, url: string): Promise<void> {
  await p.getByRole('button', { name: 'Add repositories' }).first().click();
  const dialog = p.getByRole('dialog', { name: 'Add repositories' });
  await dialog.getByRole('tab', { name: 'Add by URL' }).click();
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('URL').fill(url);
  await dialog.getByLabel('Provider').selectOption('git');
  await dialog.getByRole('button', { name: 'Add repository' }).click();
}

e2e('repositories: add, open, filter, retry and remove', async (portal) => {
  const id = await newProject(portal.api, 'Repositories');
  const base = `#/p/${id}/settings/repositories`;
  const p = await open(portal, base);
  await h1(p, 'Repositories');
  await p.getByText('No repositories yet').waitFor();
  await p.getByRole('heading', { name: 'Named groups' }).waitFor();
  await p.getByText('A group is a set of repositories a session can open together.').waitFor();
  await portal.artifacts.screenshot(p, 'empty');

  await addByUrl(p, 'alpha', bareRepo());
  await p.getByRole('dialog').waitFor({ state: 'detached' });
  await row(p, 'alpha').filter({ hasText: 'ready' }).waitFor();
  const broken = missingRepo();
  await addByUrl(p, 'broken', broken);
  await row(p, 'broken').filter({ hasText: 'error' }).waitFor();
  await addByUrl(p, 'gamma', bareRepo());
  await row(p, 'gamma').filter({ hasText: 'ready' }).waitFor();
  assert.match(await row(p, 'alpha').innerText(), /git[\s\S]*main/);

  // the first is shown on a wide screen without changing the address
  await details(p, 'alpha').waitFor();
  assert.equal(await row(p, 'alpha').getAttribute('aria-current'), 'true');
  assert.equal(await p.evaluate(() => location.hash), base);

  // a reloaded list would be a new element without this mark
  const listNode = p.getByRole('list', { name: 'Repositories' });
  await listNode.evaluate((el) => { el.dataset.mark = 'kept'; });
  await row(p, 'gamma').click();
  await details(p, 'gamma').waitFor();
  const gammaHash = await p.evaluate(() => location.hash);
  assert.match(gammaHash, new RegExp(`^${base}/[^/]+$`));
  await row(p, 'broken').click();
  await details(p, 'broken').getByRole('button', { name: 'Retry', exact: true }).waitFor();
  const cloneError: string = (await portal.api.get(`/api/projects/${id}/repos`)).body.repos.find((r: any) => r.name === 'broken').last_error;
  assert.match(cloneError, /missing\.git/, 'the clone error does not name the path that failed');
  await details(p, 'broken').getByText(cloneError.trim()).first().waitFor({ timeout: 8000 });
  assert.equal(await listNode.getAttribute('data-mark'), 'kept', 'choosing a row reloaded the list');
  await p.goBack();
  await atHash(p, gammaHash);
  await details(p, 'gamma').waitFor();
  await p.reload();
  await details(p, 'gamma').waitFor();
  assert.equal(await row(p, 'gamma').getAttribute('aria-current'), 'true');

  const filter = (name: string) => p.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name, exact: true });
  await filter('Working').click();
  await p.getByText('No repositories match this filter').waitFor();
  assert.deepEqual(await listed(p), []);
  await filter('Ready').click();
  assert.deepEqual(await listed(p), ['alpha', 'gamma']);
  await filter('Failed').click();
  assert.deepEqual(await listed(p), ['broken']);

  // a finished clone still reporting progress is Ready, not Working
  const listUrl = new RegExp(`/api/projects/${id}/repos$`);
  await p.route(listUrl, async (r) => {
    const answer = await r.fetch();
    const json = await answer.json();
    for (const repo of json.repos) if (repo.status === 'ready') repo.progress = { phase: 'finalizing', phaseLabel: 'Finalizing', percent: 100 };
    await r.fulfill({ response: answer, json });
  });
  await p.route(/\/repos\/progress$/, () => {});
  await p.goto(`/${base}`);
  await p.reload();
  await filter('Working').click();
  await p.getByText('No repositories match this filter').waitFor({ timeout: 8000 });
  await filter('Ready').click();
  assert.deepEqual(await listed(p), ['alpha', 'gamma']);
  await p.unroute(listUrl);
  await p.unroute(/\/repos\/progress$/);
  await filter('All').click();
  await p.reload();

  // Sync runs: Last synced moves on, and the repository stays listed under Ready
  const alphaNow = async () => (await portal.api.get(`/api/projects/${id}/repos`)).body.repos.find((r: any) => r.name === 'alpha');
  const syncedBefore = (await alphaNow()).last_synced_at;
  await filter('Ready').click();
  await row(p, 'alpha').click();
  await details(p, 'alpha').getByRole('button', { name: 'Sync', exact: true }).click();
  await until('alpha to sync again', async () => { const r = await alphaNow(); return r.status === 'ready' && r.last_synced_at !== syncedBefore; }, 10_000);
  await row(p, 'alpha').filter({ hasText: 'ready' }).waitFor();

  // Failed, clicked again while already on, then Retry: the open repository stays listed
  await p.goto(`/${base}`);
  await p.reload();
  await filter('Failed').click();
  await details(p, 'broken').waitFor();
  await filter('Failed').click();
  assert.equal(await filter('Failed').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await listed(p), ['broken']);
  bareRepo(undefined, broken);
  await details(p, 'broken').getByRole('button', { name: 'Retry', exact: true }).click();
  await details(p, 'broken').getByRole('button', { name: 'Sync', exact: true }).waitFor();
  await row(p, 'broken').filter({ hasText: 'ready' }).waitFor();
  await portal.artifacts.screenshot(p, 'retried under Failed stays listed');

  // the same with the repository named in the address
  await filter('All').click();
  const broken2 = missingRepo();
  const again = await addRepo(portal.api, id, 'delta', broken2);
  await p.goto(`/${base}/${again}`);
  await p.reload();
  await filter('Failed').click();
  await filter('Failed').click();
  assert.equal(await filter('Failed').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await listed(p), ['delta']);
  bareRepo(undefined, broken2);
  await details(p, 'delta').getByRole('button', { name: 'Retry', exact: true }).click();
  await row(p, 'delta').filter({ hasText: 'ready' }).waitFor();
  await details(p, 'delta').waitFor();

  await filter('All').click();
  await row(p, 'delta').click();
  await details(p, 'delta').getByRole('button', { name: /branches/i }).click();
  await details(p, 'delta').getByRole('listitem').filter({ hasText: 'main' }).waitFor();
  await details(p, 'delta').getByRole('button', { name: /^remove/i }).first().click();
  await p.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await atHash(p, base);
  await row(p, 'delta').waitFor({ state: 'detached' });
  assert.equal(await p.getByText('This repository is no longer in the project').count(), 0);

  await p.goto(`/${base}/nope-nothing`);
  await p.getByText('This repository is no longer in the project').waitFor();
  await row(p, 'alpha').waitFor();
  await portal.artifacts.screenshot(p, 'unknown repository');

  // phone: only the list until a row is chosen, then the details follow it with the focus
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`/${base}`);
  await p.reload();
  await row(p, 'alpha').waitFor();
  assert.equal(await details(p, 'alpha').count(), 0);
  await row(p, 'alpha').focus();
  await p.keyboard.press('Enter');
  await details(p, 'alpha').waitFor();
  await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'alpha');
  const [list, shown] = [await p.getByRole('list', { name: 'Repositories' }).boundingBox(), await details(p, 'alpha').boundingBox()];
  assert.ok(shown!.y > list!.y + list!.height - 1, 'details do not follow the list');
  await noSideScroll(p, 'repository details');
  await portal.artifacts.screenshot(p, '390 details');
});

e2e('repositories: a clone in progress shows its bar and ends without a reload', async (portal) => {
  const slow = await slowRepo();
  try {
    const id = await newProject(portal.api, 'Progress');
    const p = await open(portal, `#/p/${id}/settings/repositories`);
    await h1(p, 'Repositories');
    await addByUrl(p, 'alpha', bareRepo());
    await row(p, 'alpha').filter({ hasText: 'ready' }).waitFor();
    await addByUrl(p, 'slow', slow.url);
    await row(p, 'slow').click();
    await details(p, 'slow').getByRole('progressbar').waitFor();
    const filter = (name: string) => p.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name, exact: true });
    await filter('Working').click();
    assert.deepEqual(await listed(p), ['slow']);
    await filter('Ready').click();
    assert.deepEqual(await listed(p), ['alpha']);
    await filter('All').click();
    await row(p, 'slow').click();
    await details(p, 'slow').getByRole('progressbar').waitFor();
    await portal.artifacts.screenshot(p, 'cloning');
    slow.release();
    await row(p, 'slow').filter({ hasText: 'ready' }).waitFor({ timeout: 30_000 });
  } finally { slow.close(); }
});

e2e('repositories: browse a connection, skip duplicates, provider errors and no connection', async (portal) => {
  const id = await newProject(portal.api, 'Browse');
  const p = await open(portal, `#/p/${id}/settings/repositories`);
  await h1(p, 'Repositories');
  const openDialog = async () => {
    await p.getByRole('button', { name: 'Add repositories' }).first().click();
    return p.getByRole('dialog', { name: 'Add repositories' });
  };
  let dialog = await openDialog();
  for (const tab of ['Browse connection', 'Create repository']) {
    await dialog.getByRole('tab', { name: tab }).click();
    assert.equal(await dialog.locator('a[href="#/connect/git"]').count(), 1, `${tab} has no link to Git sign-ins`);
  }
  await dialog.getByRole('button', { name: 'Close dialog' }).click();

  // the connection's sign-in goes only to its own host, so the two repositories are served from that host
  const host = await slowRepo();
  host.release();
  const made = await portal.api.post('/api/git-connections', { name: 'Local host', provider: 'git', credentials: { host: new URL(host.url).host } });
  assert.equal(made.status, 201);
  const repos = ['one', 'two'].map((name) => ({ name, fullName: `acme/${name}`, url: host.url.replace('repo.git', `${name}.git`), defaultBranch: 'main', private: true }));
  let failing = true;
  // the listing is the outside provider; adding goes to the real server
  await p.route(/\/api\/git-connections\/[^/]+\/repos\?/, (r) => r.fulfill({ json: failing ? { repos: [], error: 'The provider refused the token' } : { repos } }));
  dialog = await openDialog();
  await dialog.getByRole('alert').filter({ hasText: 'The provider refused the token' }).waitFor();
  assert.equal(await dialog.getByText(/No repositories found/).count(), 0);
  await portal.artifacts.screenshot(p, 'provider error');
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  failing = false;
  dialog = await openDialog();
  await dialog.getByLabel('Select acme/one').check();
  await dialog.getByLabel('Select acme/two').check();
  // one of them is added elsewhere in the meantime, so the server skips it
  await addRepo(portal.api, id, 'one', repos[0].url);
  await dialog.getByRole('button', { name: 'Add 2 repositories' }).click();
  await dialog.getByRole('status').filter({ hasText: '1 repository added' }).waitFor();
  assert.match(await dialog.getByRole('status').filter({ hasText: 'added' }).innerText(), /1 skipped/);
  await portal.artifacts.screenshot(p, 'bulk summary stays open');
  assert.equal(await dialog.getByLabel('Select acme/two').isDisabled(), true);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  dialog = await openDialog();
  await dialog.getByRole('tab', { name: 'Add by URL' }).click();
  await dialog.getByLabel('Name').fill('again');
  await dialog.getByLabel('URL').fill(repos[1].url);
  await dialog.getByRole('button', { name: 'Add repository' }).click();
  await dialog.getByRole('alert').filter({ hasText: /already in the project/i }).waitFor();
  const listed = (await portal.api.get(`/api/projects/${id}/repos`)).body.repos;
  assert.deepEqual(listed.map((r: any) => r.url).sort(), repos.map((r) => r.url).sort());
  host.close();
});

e2e('repositories: a list that cannot be loaded, and a refused one', async (portal) => {
  const id = await newProject(portal.api, 'Failures');
  const p = await open(portal);
  let status = 500;
  const url = new RegExp(`/api/projects/${id}/repos$`);
  await p.route(url, (r) => r.fulfill({ status, json: { error: status === 500 ? 'Repositories are unavailable' : 'You cannot see these repositories' } }));
  await p.goto(`/#/p/${id}/settings/repositories`);
  await p.getByRole('alert').filter({ hasText: 'Repositories are unavailable' }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Add repositories' }).count(), 0);
  assert.equal(await p.getByRole('heading', { name: 'Named groups' }).count(), 0);
  await portal.artifacts.screenshot(p, 'load failed');
  await p.unroute(url);
  await p.getByRole('button', { name: 'Try again' }).click();
  await p.getByText('No repositories yet').waitFor();
  status = 403;
  await p.route(url, (r) => r.fulfill({ status, json: { error: 'You cannot see these repositories' } }));
  await p.reload();
  await p.getByRole('alert').filter({ hasText: 'You cannot see these repositories' }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Try again' }).count(), 0);
});

e2e('team: choose, change role, remove and unknown member', async (portal) => {
  const id = await newProject(portal.api, 'Team');
  const eve = await person(portal, 'Eve Editor', id, 'editor');
  await person(portal, 'Nia New');
  const base = `#/p/${id}/settings/team`;
  const p = await open(portal, base);
  await h1(p, 'Team and permissions');
  const member = (name: string) => p.getByRole('list', { name: 'Team and permissions' }).getByRole('button', { name: new RegExp(name) });
  await member('Eve Editor').waitFor();
  await p.getByRole('region', { name: 'E2E Admin' }).waitFor();
  assert.equal(await p.evaluate(() => location.hash), base);
  assert.equal(await p.getByRole('button', { name: 'Remove E2E Admin' }).count(), 0, 'Remove is offered on yourself');
  await member('Eve Editor').click();
  await atHash(p, `${base}/${eve.id}`);
  await p.getByLabel('Change role for Eve Editor').selectOption('viewer');
  await until('the role to change', async () => (await portal.api.get(`/api/projects/${id}/members`)).body.members.find((m: any) => m.user_id === eve.id)?.role === 'viewer');
  await p.reload();
  assert.equal(await p.getByLabel('Change role for Eve Editor').inputValue(), 'viewer');
  await p.goBack();
  await atHash(p, base);

  await p.getByRole('button', { name: 'Add member' }).click();
  const dialog = p.getByRole('dialog');
  await dialog.locator('select').first().selectOption({ label: await dialog.locator('select').first().locator('option', { hasText: 'Nia New' }).innerText() });
  await dialog.getByRole('button', { name: 'Add member' }).click();
  await member('Nia New').waitFor();
  await portal.artifacts.screenshot(p, 'member added');

  await member('Eve Editor').click();
  await p.getByRole('button', { name: 'Remove Eve Editor' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await atHash(p, base);
  await member('Eve Editor').waitFor({ state: 'detached' });
  await p.goto(`/${base}/${eve.id}`);
  await p.getByText('This person is no longer in the project').waitFor();

  await p.goto(`/${base}/permissions?from=old`);
  await atHash(p, `${base}?from=old`);
  await p.getByLabel('Tool name').fill('Bash');
  await p.getByLabel('Action', { exact: true }).selectOption('block');
  await p.getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByRole('button', { name: 'Remove rule for Bash' }).waitFor();
  await p.reload();
  await p.getByRole('button', { name: 'Remove rule for Bash' }).click();
  await p.getByRole('button', { name: 'Remove rule for Bash' }).waitFor({ state: 'detached' });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`/${base}`);
  await p.reload();
  await member('Nia New').waitFor();
  assert.equal(await p.getByRole('region', { name: 'E2E Admin' }).count(), 0, 'a phone shows details before a row is chosen');
  await noSideScroll(p, 'team');
});

e2e('owner, editor, viewer, admin and a stranger see their own rights on each settings page', async (portal) => {
  const creator = await person(portal, 'Cara Creator');
  const made = await creator.api.post('/api/projects', { name: 'Rights' });
  assert.equal(made.status, 201);
  const id = made.body.project.id;
  const add = async (name: string, role?: string) => {
    const who = await person(portal, name);
    if (role) assert.equal((await creator.api.post(`/api/projects/${id}/members`, { userId: who.id, role })).status, 201);
    return who;
  };
  const owner = await add('Olga Owner', 'owner');
  const editor = await add('Ed Editor', 'editor');
  const viewer = await add('Vi Viewer', 'viewer');
  const stranger = await add('Sam Stranger');
  await addRepo(portal.api, id, 'alpha', bareRepo());
  assert.equal((await portal.api.post(`/api/projects/${id}/aws-accounts`, { name: 'Sandbox', region: 'ap-southeast-1', accessKeyId: 'AKIAEXAMPLE000000000', secretAccessKey: 'not-a-real-secret-000000' })).status, 201);
  assert.equal((await owner.api.post(`/api/projects/${id}/tool-rules`, { toolName: 'Bash', action: 'ask', scope: 'always' })).status, 201);
  const P = `#/p/${id}`;
  const actual: Record<string, unknown> = {};
  const expected: Record<string, unknown> = {};

  // columns of the brief's table; `undefined` is the portal admin, who is not a member here
  for (const [role, who, rights] of [
    ['owner', owner, { manage: true, rules: true, alerts: true, pr: true, readiness: true }],
    ['editor', editor, { manage: false, rules: false, alerts: false, pr: true, readiness: true }],
    ['viewer', viewer, { manage: false, rules: false, alerts: false, pr: false, readiness: false }],
    ['admin', { api: portal.api } as Person, { manage: true, rules: false, alerts: true, pr: true, readiness: true }],
  ] as const) {
    const page = await open(portal, '', who);
    const goto = async (path: string, title: string) => { await page.goto(`/${P}/${path}`); await page.reload(); await h1(page, title); await page.waitForTimeout(800); };
    const reads = role === 'viewer';
    const why: number[] = []; // the one line that says a viewer can only read, on every page but Pull requests
    const explained = async () => why.push(await page.getByText('You can read this project. Editors and owners can make changes.').count());
    const n = (name: string | RegExp) => page.getByRole('main').getByRole('button', { name, exact: true }).count();

    await goto(`settings/team/${editor.id}`, 'Team and permissions');
    const rulesControls = await page.getByLabel('Rule group override').count() + await page.getByLabel('Tool name').count() + await n('Add')
      + await page.getByRole('button', { name: /^Remove rule for/ }).count();
    const team = {
      list: await page.getByRole('list', { name: 'Team and permissions' }).count(),
      addMember: await n('Add member'), roleSelect: await page.getByLabel('Change role for Ed Editor').count(), remove: await n('Remove Ed Editor'),
      rulesControls: rulesControls > 0,
      refusal: await page.getByText('Only project owners can see and change permission rules.').count(),
    };
    await explained();
    await goto('settings/aws', 'AWS');
    await page.getByText('Sandbox').first().waitFor();
    const aws = { add: await n('Add AWS account'), edit: await n('Edit'), remove: await n('Remove') };
    if (reads) assert.equal(await n('Use for agents'), 0, 'a viewer can pick the account agents use');
    await explained();
    await goto('settings/alerts', 'Alerts');
    const alerts = { save: await n('Save settings'), chatUrl: await page.getByLabel('Chat webhook URL').count() };
    await explained();
    await goto('settings/pull-requests', 'Pull requests');
    assert.equal(await page.getByText('You can read this project. Editors and owners can make changes.').count(), 0, 'Pull requests keeps its own wording');
    const boxes = await page.getByRole('main').getByRole('checkbox').all();
    const pr = { boxes: boxes.length, enabled: (await Promise.all(boxes.map((b) => b.isEnabled()))).filter(Boolean).length };
    await goto('readiness', 'Readiness');
    await page.getByRole('heading', { name: 'Deployment & security' }).waitFor();
    await explained();
    const readiness = { add: await n('Add requirement'), generate: await n('Regenerate') + await n('Generate checklists'), save: await n('Save changes') };
    await goto('autofix', 'Auto-fix');
    await page.getByRole('radiogroup', { name: 'Mode' }).waitFor();
    const autofix = {
      modes: (await page.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { disabled: false }).count()) > 0,
      save: await n('Save policy'), pause: await page.getByRole('switch', { name: /Auto-fix/ }).count(), rotate: await n('Rotate secret'),
      tabs: await page.getByRole('main').getByRole('tab').count(),
    };
    if (reads) assert.equal(await n('Add'), 0, 'a viewer can add a kind or a protected path');
    await explained();
    await goto('pipelines', 'Pipelines');
    await page.getByRole('link', { name: 'Alert settings' }).waitFor();
    const pipelines = { save: await n('Save settings'), chatUrl: await page.getByLabel('Chat webhook URL').count() };
    await explained();
    actual[role] = { team, aws, alerts, pr, readiness, autofix, pipelines, why };
    expected[role] = {
      team: { list: 1, addMember: +!reads, roleSelect: +rights.manage, remove: +rights.manage, rulesControls: rights.rules, refusal: +!rights.rules },
      aws: { add: +!reads, edit: +!reads, remove: +!reads },
      alerts: { save: +rights.alerts, chatUrl: +rights.alerts },
      pr: { boxes: 3, enabled: rights.pr ? 3 : 0 },
      readiness: { add: +rights.readiness, generate: +rights.readiness, save: +rights.readiness },
      autofix: { modes: rights.manage, save: +rights.manage, pause: +rights.manage, rotate: +rights.manage, tabs: 0 },
      pipelines: { save: 0, chatUrl: 0 },
      why: Array(6).fill(+reads),
    };
    await portal.artifacts.screenshot(page, `${role} pull requests`);
  }
  // the server still decides: refused changes change nothing
  assert.equal((await viewer.api.post(`/api/projects/${id}/checklists/generate`, { revision: 1 })).status, 403);
  for (const who of [editor, viewer]) {
    assert.equal((await who.api.put(`/api/projects/${id}/autofix/policy`, {})).status, 403);
    assert.equal((await who.api.put(`/api/projects/${id}/pipelines/settings`, { deploy_workflows: [], alert_branches: [] })).status, 403);
  }
  assert.equal((await owner.api.put(`/api/projects/${id}/pipelines/settings`, { deploy_workflows: [], alert_branches: [] })).status, 200);
  for (const who of [editor, viewer]) {
    assert.equal((await who.api.post(`/api/projects/${id}/members`, { userId: stranger.id, role: 'viewer' })).status, 403);
  }
  assert.equal((await viewer.api.post(`/api/projects/${id}/aws-accounts`, { name: 'Sneaky', region: 'ap-southeast-1', accessKeyId: 'AKIAEXAMPLE111111111', secretAccessKey: 'not-a-real-secret-111111' })).status, 403, 'a viewer added an AWS account');

  // the viewer has no Remove button; the server refuses the request too, and the account stays
  const [account] = (await portal.api.get(`/api/projects/${id}/aws-accounts`)).body.accounts;
  assert.equal((await viewer.api.delete(`/api/projects/${id}/aws-accounts/${account.id}`)).status, 403);
  assert.deepEqual((await portal.api.get(`/api/projects/${id}/aws-accounts`)).body.accounts.map((x: any) => x.id), [account.id]);

  const s = await open(portal, '', stranger);
  for (const path of ['settings/team', 'settings/aws', 'settings/alerts', 'settings/pull-requests']) {
    await s.goto(`/${P}/${path}`);
    await s.reload();
    await s.getByRole('main').getByText('Project not found').first().waitFor({ timeout: 8000 }).catch(() => {});
    actual[`stranger ${path}`] = { notFound: (await s.getByRole('main').innerText()).includes('Project not found'), leaks: /Sandbox|alpha|Olga/.test(await s.getByRole('main').innerText()) };
    expected[`stranger ${path}`] = { notFound: true, leaks: false };
    await portal.artifacts.screenshot(s, `stranger ${path}`);
  }
  portal.artifacts.note(JSON.stringify(actual));
  assert.deepEqual(actual, expected);
});

e2e('alerts: where they are set, the saved chat URL, and the ways to reach them', async (portal) => {
  const id = await newProject(portal.api, 'Alerts');
  await addRepo(portal.api, id, 'service', bareRepo({ 'README.md': '# s\n', '.github/workflows/deploy.yml': CI }));
  const P = `#/p/${id}`;
  const p = await open(portal, `${P}/pipelines`);
  await h1(p, 'Pipelines');
  assert.equal(await p.getByRole('button', { name: 'Save settings' }).count(), 0);
  assert.equal(await p.getByLabel('Chat webhook URL').count(), 0);
  assert.equal(await p.getByRole('main').getByRole('tab').count(), 0);
  await p.getByRole('link', { name: 'Alert settings' }).click();
  await atHash(p, `${P}/settings/alerts`);
  await h1(p, 'Alerts');

  await p.goto(`/${P}/overview`);
  await p.getByRole('link', { name: 'Do it: Pipeline alerts' }).click();
  await atHash(p, `${P}/settings/alerts`);

  await p.goto(`/${P}/readiness`);
  await h1(p, 'Readiness');
  assert.equal(await p.getByRole('main').getByRole('tab').count(), 0);
  // the smallest block holding both the requirement and a Fix button
  const alertRow = p.locator("xpath=//*[text()[contains(., 'Failed deploys alert the right people.')]]/ancestor::*[.//button[normalize-space()='Fix']][1]");
  await alertRow.waitFor();
  await alertRow.scrollIntoViewIfNeeded();
  await portal.artifacts.screenshot(p, 'readiness alert row');
  assert.equal(await alertRow.getByRole('button', { name: 'Fix', exact: true }).count(), 1);
  await alertRow.getByRole('button', { name: 'Fix', exact: true }).click();
  await atHash(p, `${P}/settings/alerts`);

  // a made-up address: it is stored, never posted to
  const secret = 'T0000/B0000/abcdefghijWXYZ';
  await p.getByLabel('Chat webhook URL').fill(`https://hooks.slack.com/services/${secret}`);
  await p.getByRole('button', { name: 'Save URL' }).click();
  await p.getByText('hooks.slack.com').first().waitFor();
  await p.reload();
  await p.getByText('hooks.slack.com').first().waitFor();
  const text = await p.getByRole('main').innerText();
  assert.match(text, /hooks\.slack\.com \(ends in WXYZ\)/);
  assert.equal((await p.content()).includes('abcdefghij'), false, 'the saved URL is in the page');
  assert.equal((await p.evaluate(() => location.href)).includes('abcdefghij'), false);
  await portal.artifacts.screenshot(p, 'chat url saved');
  // the channel's refusal is the outside service: stand in for its answer
  await p.route(/\/pipelines\/chat\/test$/, (r) => r.fulfill({ json: { ok: false } }));
  await p.getByRole('button', { name: 'Send test message' }).click();
  await p.getByText('The channel did not accept the test message').waitFor();
  await p.getByRole('button', { name: 'Remove URL' }).click();
  await p.getByRole('dialog').getByRole('button', { name: /remove/i }).click();
  await p.getByText('No channel set.').waitFor();

  await p.goto(`/${P}/autofix`);
  await h1(p, 'Auto-fix');
  assert.equal(await p.getByRole('main').getByRole('tab').count(), 0);
});

e2e('a project or panel that cannot be loaded shows the error and acts on nothing', async (portal) => {
  const id = await newProject(portal.api, 'Load errors');
  const P = `#/p/${id}`;
  const p = await open(portal);
  const wrong: string[] = [];
  const project = new RegExp(`/api/projects/${id}$`);
  await p.route(project, (r) => r.fulfill({ status: 500, json: { error: 'The project is unavailable' } }));
  for (const [path, title] of [['settings/team', 'Team and permissions'], ['settings/alerts', 'Alerts'], ['settings/pull-requests', 'Pull requests'], ['readiness', 'Readiness'], ['autofix', 'Auto-fix'], ['pipelines', 'Pipelines']]) {
    await p.goto(`/${P}/${path}`);
    await p.reload();
    try {
      await h1(p, title);
      await p.getByRole('alert').filter({ hasText: 'The project is unavailable' }).waitFor({ timeout: 8000 });
      await p.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 2000 });
    } catch (e) { wrong.push(`${path}: ${(e as Error).message.split('\n')[0]}`); }
  }
  await portal.artifacts.screenshot(p, 'project failed');
  await p.unroute(project);
  await p.getByRole('button', { name: 'Try again' }).click();
  await p.getByRole('button', { name: 'Try again' }).waitFor({ state: 'detached' });

  for (const [path, api, gone] of [
    ['settings/aws', /\/aws-accounts$/, ['Edit', 'Remove', 'Use for agents']],
    ['settings/alerts', /\/pipelines\/settings$/, ['Save settings', 'Save URL', 'Remove URL']],
    ['settings/pull-requests', /\/pull-request-settings$/, ['Add']],
  ] as const) {
    await p.route(api, (r) => r.fulfill({ status: 500, json: { error: 'This panel is unavailable' } }));
    await p.goto(`/${P}/${path}`);
    await p.reload();
    await p.getByRole('alert').filter({ hasText: 'This panel is unavailable' }).waitFor();
    for (const name of gone) if (await p.getByRole('main').getByRole('button', { name, exact: true }).count()) wrong.push(`${path} offers ${name} without data`);
    if (await p.getByRole('main').getByRole('checkbox').count()) wrong.push(`${path} shows checkboxes without data`);
    await portal.artifacts.screenshot(p, `panel failed ${path}`);
    await p.unroute(api);
  }
  await p.route(/\/permissions$/, (r) => r.fulfill({ status: 500, json: { error: 'no rules' } }));
  await p.goto(`/${P}/settings/team`);
  await p.reload();
  await h1(p, 'Team and permissions');
  await p.getByRole('alert').filter({ hasText: 'Could not load the permission rules' }).waitFor({ timeout: 8000 });
  await p.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await p.getByLabel('Tool name').count() + await p.getByLabel('Rule group override').count()
    + await p.getByRole('button', { name: 'Add', exact: true }).count(), 0, 'rule controls shown without the rules');
  await portal.artifacts.screenshot(p, 'rules failed');
  await p.unroute(/\/permissions$/);
  await p.getByRole('button', { name: 'Try again' }).click();
  await p.getByLabel('Tool name').waitFor();
  assert.deepEqual(wrong, []);
});

e2e('the things each panel does still work: default branch, docs draft, empty repository, groups, AWS, pull requests', async (portal) => {
  const id = await newProject(portal.api, 'Panels');
  const remote = bareRepo();
  execFileSync('git', ['branch', 'release', 'main'], { cwd: remote });
  const empty = missingRepo();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', empty]);
  await addRepo(portal.api, id, 'alpha', remote);
  await addRepo(portal.api, id, 'hollow', empty);
  const P = `#/p/${id}`;
  const p = await open(portal, `${P}/settings/repositories`);
  await details(p, 'alpha').getByRole('button', { name: /^Branches/ }).click();
  await p.getByRole('button', { name: 'Make release the default branch of alpha' }).click();
  await row(p, 'alpha').filter({ hasText: 'release' }).waitFor();
  await p.reload();
  await row(p, 'alpha').filter({ hasText: 'release' }).waitFor();
  await details(p, 'alpha').getByRole('button', { name: /^Update docs/ }).first().click();
  await p.getByRole('dialog').getByText(/alpha/).first().waitFor();
  await portal.artifacts.screenshot(p, 'docs session draft');
  await p.getByRole('dialog').getByRole('button', { name: /^(Cancel|Close)/ }).first().click();

  await row(p, 'hollow').click();
  await details(p, 'hollow').getByRole('button', { name: 'Initialize repository' }).waitFor();
  await portal.artifacts.screenshot(p, 'empty repository');

  await p.getByRole('button', { name: /New group/ }).click();
  const group = p.getByRole('dialog', { name: 'New group' });
  await group.getByLabel('Name', { exact: true }).fill('Backends');
  await group.locator('label.choice', { hasText: 'alpha' }).click();
  await group.locator('button[type="submit"]').click();
  await p.getByRole('button', { name: 'Edit Backends' }).click();
  const edit = p.getByRole('dialog', { name: 'Edit group' });
  await edit.getByLabel('Name', { exact: true }).fill('Services');
  await edit.locator('button[type="submit"]').click();
  await p.getByRole('table', { name: 'Groups' }).getByText('Services').waitFor();
  await p.getByRole('button', { name: 'Delete Services' }).click();
  await p.getByRole('dialog').getByRole('button', { name: /delete/i }).click();
  await p.getByRole('button', { name: 'Edit Services' }).waitFor({ state: 'detached' });

  await p.goto(`/${P}/settings/aws`);
  await h1(p, 'AWS');
  await p.getByRole('button', { name: 'Add AWS account' }).click();
  await p.getByLabel('Name', { exact: true }).fill('Sandbox');
  await p.getByLabel('Access key id').fill('AKIAEXAMPLE000000000');
  await p.getByLabel('Secret access key').fill('not-a-real-secret-000000');
  await p.getByRole('button', { name: 'Add account' }).click();
  const account = p.getByRole('main').getByRole('listitem').filter({ hasText: 'Sandbox' });
  await account.waitFor();
  const use = account.getByRole('button', { name: 'Use for agents' });
  if (await use.count()) await use.click();
  await account.getByText('agents use this').waitFor();
  await account.getByRole('button', { name: 'Edit' }).click();
  await p.getByLabel('Name', { exact: true }).fill('Playground');
  await p.getByRole('button', { name: 'Save changes' }).click();
  await p.getByRole('main').getByRole('listitem').filter({ hasText: 'Playground' }).getByRole('button', { name: 'Remove' }).click();
  await p.getByRole('dialog').getByRole('button', { name: /remove/i }).click();
  await p.getByText('No AWS account yet').waitFor();

  await p.goto(`/${P}/settings/pull-requests`);
  await h1(p, 'Pull requests');
  const box = p.getByLabel('Merge on a clean review when the repository has no CI');
  // the box follows the saved setting, so it ticks when the server answers
  const saved = p.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/pull-request-settings'));
  await box.click();
  assert.equal((await saved).status(), 200);
  await p.getByLabel('Branch name').fill('release/*');
  await p.getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByRole('button', { name: 'Remove release/* from the protected branches' }).waitFor();
  await p.reload();
  await h1(p, 'Pull requests');
  await p.getByRole('button', { name: 'Remove release/* from the protected branches' }).waitFor();
  assert.equal(await box.isChecked(), true);
  await portal.artifacts.screenshot(p, 'pull requests saved');
});
