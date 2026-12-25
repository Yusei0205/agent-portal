/// <reference lib="dom" />
// From test/e2e/briefs/new-project.md.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { e2e, type Api } from './harness.ts';
import { addRepo, atHash, bareRepo, h1, missingRepo, newProject, noSideScroll, open, person, slowRepo, until } from './support.ts';

const nameBox = (p: Page) => p.getByLabel('Name', { exact: true });
const create = (p: Page) => p.getByRole('button', { name: 'Create project' });
const names = async (api: Api) => (await api.get('/api/projects')).body.projects.map((x: { name: string }) => x.name);
const projectId = async (p: Page) => (await p.evaluate(() => location.hash)).split('/')[3];
const focused = (p: Page) => p.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.id || document.activeElement?.textContent}`);
const gate = () => { let release!: () => void; const held = new Promise<void>((r) => { release = r; }); return { held, release }; };
const POSTS = /\/api\/projects$/;

async function step(p: Page, n: number, title: string): Promise<void> {
  await h1(p, title);
  await p.getByText(`Step ${n} of 3`).waitFor();
  assert.equal(await p.getByRole('main').getByRole('heading', { level: 1 }).count(), 1);
}

async function fillUrl(p: Page, name: string, url: string): Promise<void> {
  await p.getByRole('tab', { name: 'Add by URL' }).click();
  await p.getByLabel('Name').fill(name);
  await p.getByLabel('URL').fill(url);
  await p.getByLabel('Provider').selectOption('git');
  await p.getByRole('button', { name: 'Add repository', exact: true }).click();
}

e2e('new project: every way in, the three steps, Back and reload keep one project', async (portal) => {
  const p = await open(portal, '#/projects');
  await p.getByText('No projects yet').waitFor();
  const opened = async (locator: ReturnType<Page['getByRole']>) => {
    await p.goto('/#/projects');
    await locator.click();
    await atHash(p, '#/projects/new');
    await step(p, 1, 'New project');
  };
  await opened(p.getByRole('main').getByRole('button', { name: '+ New project' }));
  const card = p.getByRole('region', { name: 'Get started' });
  await opened(card.getByRole('link', { name: 'New project' }));

  await nameBox(p).waitFor();
  assert.equal(await nameBox(p).evaluate((el) => el === document.activeElement), true, 'focus is not on the name field');
  await p.getByText('You can also do this later').waitFor();
  await create(p).click();
  await p.getByRole('alert').filter({ hasText: 'Name is required' }).waitFor();
  await p.reload(); // drops the message left by the empty press
  await nameBox(p).waitFor();
  assert.equal(await p.getByRole('alert').count(), 0);
  await nameBox(p).fill('   ');
  await create(p).click();
  assert.equal(await p.getByRole('alert').textContent(), 'Name is required');
  assert.deepEqual(await names(portal.api), []);
  await portal.artifacts.screenshot(p, 'name required');

  await nameBox(p).fill('Refunds');
  await p.getByText('More options: Description').click();
  await p.getByLabel('Description').fill('Handles refunds.');
  await create(p).dblclick();
  await step(p, 2, 'Choose repositories');
  const id = await projectId(p);
  assert.equal(await p.evaluate(() => location.hash), `#/projects/new/${id}/repositories`);
  assert.match(await focused(p), /^H1/);
  await p.getByRole('link', { name: 'Add a connection' }).waitFor();
  assert.deepEqual(await names(portal.api), ['Refunds']);
  await p.getByRole('button', { name: 'Choose a project' }).or(p.getByRole('button', { name: /Switch project/ })).click();
  await p.getByRole('option', { name: 'Refunds' }).waitFor();
  await p.keyboard.press('Escape');

  await p.reload();
  await step(p, 2, 'Choose repositories');
  await p.goBack();
  await p.waitForTimeout(500);
  assert.notEqual(await p.evaluate(() => location.hash), '#/projects/new', 'Back returns to the filled form');
  assert.equal(await create(p).count(), 0, 'Back returns to the filled form');
  await p.goForward();
  await step(p, 2, 'Choose repositories');

  const repo = bareRepo();
  await fillUrl(p, 'alpha', repo);
  await p.getByText('In this project: alpha').waitFor();
  await fillUrl(p, 'alpha again', repo);
  await p.getByRole('alert').filter({ hasText: /already in the project/i }).waitFor();
  await portal.artifacts.screenshot(p, 'step 2');
  await p.getByRole('button', { name: 'Continue' }).click();
  await step(p, 3, 'First scan');
  assert.match(await focused(p), /^H1/);
  await p.getByRole('link', { name: 'Open project' }).waitFor();
  await p.getByText('This carries on in the background.').waitFor();
  const alpha = p.getByRole('list', { name: 'Repositories' }).getByRole('listitem').filter({ hasText: 'alpha' });
  await alpha.getByText('Ready', { exact: true }).waitFor();
  const checks = alpha.getByRole('link', { name: /readiness of alpha/ });
  await until('the scan', async () => /^(Nothing missing|Not fully checked|\d+ missing)$/.test((await checks.innerText()).trim()));
  const words = (await checks.innerText()).trim();
  await portal.artifacts.screenshot(p, 'step 3');
  await p.reload();
  await step(p, 3, 'First scan');
  await p.goBack();
  await step(p, 2, 'Choose repositories');
  await p.goForward();
  await step(p, 3, 'First scan');
  assert.equal(await projectId(p), id);
  await p.getByRole('link', { name: 'Open project' }).click();
  await atHash(p, `#/p/${id}/overview`);
  await p.getByRole('table').getByRole('link', { name: `${words}: readiness of alpha` }).waitFor();
  assert.deepEqual(await names(portal.api), ['Refunds']);

  await p.goto('/#/projects');
  await p.getByRole('button', { name: 'Open project Refunds' }).click();
  await atHash(p, `#/p/${id}/overview`);
  await p.goto('/#/projects');
  await p.getByRole('button', { name: 'Open project Refunds' }).focus();
  await p.keyboard.press('Enter');
  await atHash(p, `#/p/${id}/overview`);
  await opened(p.getByRole('main').getByRole('button', { name: 'New project' }));
  assert.equal(await nameBox(p).inputValue(), '', 'the name is kept after the project was created');
  await p.goto('/#/usage');
  await p.getByRole('heading', { level: 1 }).first().waitFor();
  await p.getByRole('button', { name: /Switch project/ }).click();
  await p.getByRole('dialog', { name: 'Switch project' }).getByRole('link', { name: 'New project' }).click();
  await atHash(p, '#/projects/new');
});

e2e('new project: a failed create, the kept name, a slow create and Enter twice', async (portal) => {
  const p = await open(portal, '#/projects/new');
  await nameBox(p).fill('Kept name');
  await p.getByText('More options: Description').click();
  await p.getByLabel('Description').fill('Kept description');
  await p.getByRole('list', { name: 'Portal' }).getByRole('link', { name: 'My sign-ins' }).click();
  await atHash(p, '#/connect/git');
  await p.getByRole('navigation', { name: 'My sign-ins sections' }).waitFor();
  await p.goto('/#/projects/new');
  assert.equal(await nameBox(p).inputValue(), 'Kept name');
  await p.reload();
  assert.equal(await nameBox(p).inputValue(), 'Kept name');

  await p.route(POSTS, (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, json: { error: 'The portal could not save it' } }) : r.continue());
  await create(p).click();
  await p.getByRole('alert').filter({ hasText: 'The portal could not save it' }).waitFor();
  assert.equal(await nameBox(p).inputValue(), 'Kept name');
  await p.getByLabel('Description').waitFor({ state: 'attached' });
  assert.equal(await p.getByLabel('Description').inputValue(), 'Kept description');
  await portal.artifacts.screenshot(p, 'create failed');
  await p.unroute(POSTS);

  const slow = gate();
  let posts = 0;
  await p.route(POSTS, async (r) => { if (r.request().method() === 'POST') { posts++; await slow.held; } await r.continue(); });
  await nameBox(p).press('Enter');
  await p.keyboard.press('Enter');
  await p.getByRole('button', { name: 'Creating…' }).waitFor();
  // leaves, and is not pulled back
  await p.getByRole('list', { name: 'Portal' }).getByRole('link', { name: 'Account' }).click();
  await atHash(p, '#/account');
  await p.getByRole('list', { name: 'Portal' }).getByRole('link', { name: 'All projects' }).click();
  await p.getByRole('main').getByRole('button', { name: /New project/ }).first().click();
  await p.getByRole('button', { name: 'Creating…' }).waitFor();
  await portal.artifacts.screenshot(p, 'still creating');
  slow.release();
  await step(p, 2, 'Choose repositories');
  assert.equal(posts, 1);
  assert.deepEqual(await names(portal.api), ['Kept name']);
  await p.unroute(POSTS);

  // the second time the person stays away
  const again = gate();
  await p.route(POSTS, async (r) => { if (r.request().method() === 'POST') await again.held; await r.continue(); });
  await p.goto('/#/projects/new');
  assert.equal(await nameBox(p).inputValue(), '');
  await nameBox(p).fill('Left behind');
  await create(p).click();
  await p.getByRole('list', { name: 'Portal' }).getByRole('link', { name: 'Account' }).click();
  again.release();
  await until('the project', async () => (await names(portal.api)).includes('Left behind'));
  await p.waitForTimeout(1000);
  assert.equal(await p.evaluate(() => location.hash), '#/account');
  assert.equal((await names(portal.api)).length, 2);
});

e2e('new project: one of three repositories fails, the others finish, then Retry', async (portal) => {
  const p = await open(portal, '#/projects/new');
  await nameBox(p).fill('Three');
  await create(p).click();
  await step(p, 2, 'Choose repositories');
  const id = await projectId(p);
  const broken = missingRepo();
  for (const [name, url] of [['one', bareRepo()], ['two', broken], ['three', bareRepo()]]) {
    await fillUrl(p, name, url);
    await p.getByText(new RegExp(`In this project: .*${name}`)).waitFor();
  }
  // Continue and Skip wait while a repository is being added
  const slow = gate();
  const adds = new RegExp(`/api/projects/${id}/repos$`);
  await p.route(adds, async (r) => { if (r.request().method() === 'POST') await slow.held; await r.continue(); });
  await fillUrl(p, 'four', bareRepo());
  await p.getByRole('button', { name: 'Continue', disabled: true }).waitFor({ timeout: 5000 });
  await p.getByRole('button', { name: 'Skip for now', disabled: true }).waitFor({ timeout: 5000 });
  slow.release();
  await p.getByText(/In this project: .*four/).waitFor();
  await p.unroute(adds);
  await p.getByRole('button', { name: 'Continue' }).click();
  await step(p, 3, 'First scan');
  const item = (name: string) => p.getByRole('list', { name: 'Repositories' }).getByRole('listitem').filter({ has: p.getByRole('heading', { name, exact: true }) });
  for (const name of ['one', 'three', 'four']) {
    await item(name).getByText('Ready', { exact: true }).waitFor();
    await item(name).getByRole('link', { name: /^(Nothing missing|Not fully checked|\d+ missing):/ }).waitFor();
  }
  await item('two').getByText('Failed', { exact: true }).waitFor();
  assert.ok((await item('two').innerText()).length > 30, 'no error text');
  await item('two').getByRole('button', { name: 'Retry two' }).waitFor();
  assert.equal(await p.getByRole('link', { name: 'Open project' }).isVisible(), true);
  await portal.artifacts.screenshot(p, 'one failed');
  await p.getByRole('link', { name: 'Open project' }).click({ timeout: 5000 });
  await atHash(p, `#/p/${id}/overview`);
  const state = (name: string) => p.getByRole('table').getByRole('row').filter({ has: p.getByRole('link', { name, exact: true }) }).getByRole('cell').nth(1);
  await state('two').getByText('Failed', { exact: true }).waitFor();
  await state('one').getByText('Ready', { exact: true }).waitFor();
  await portal.artifacts.screenshot(p, 'opened with one failed');
  await p.goBack();
  await step(p, 3, 'First scan');
  bareRepo(undefined, broken);
  await item('two').getByRole('button', { name: 'Retry two' }).click();
  await item('two').getByText('Ready', { exact: true }).waitFor();
  await item('two').getByRole('link', { name: /^(Nothing missing|Not fully checked|\d+ missing):/ }).waitFor();
  await portal.artifacts.screenshot(p, 'after retry');
});

e2e('new project: leaving during cloning, and Skip for now', async (portal) => {
  const slow = await slowRepo();
  try {
    const p = await open(portal, '#/projects/new');
    await nameBox(p).fill('Slow');
    await create(p).click();
    await step(p, 2, 'Choose repositories');
    const id = await projectId(p);
    await fillUrl(p, 'slow', slow.url);
    await p.getByText('In this project: slow').waitFor();
    await p.getByRole('button', { name: 'Continue' }).click();
    await step(p, 3, 'First scan');
    await p.getByText('Cloning', { exact: true }).waitFor();
    await p.getByRole('progressbar').waitFor();
    await portal.artifacts.screenshot(p, 'cloning');
    await p.getByRole('link', { name: 'Open project' }).click();
    await atHash(p, `#/p/${id}/overview`);
    const state = p.getByRole('table').getByRole('row').filter({ hasText: 'slow' }).getByRole('cell').nth(1);
    await until('Cloning on the Overview', async () => (await state.innerText()).trim() === 'Cloning');
    slow.release();
    await until('Ready on the Overview', async () => (await state.innerText()).trim() === 'Ready');

    await p.goto('/#/projects/new');
    await nameBox(p).fill('Skipped');
    await create(p).click();
    await step(p, 2, 'Choose repositories');
    const skipped = await projectId(p);
    await p.getByRole('button', { name: 'Skip for now' }).click();
    await atHash(p, `#/p/${skipped}/overview`);
    assert.deepEqual((await names(portal.api)).sort(), ['Skipped', 'Slow']);
  } finally { slow.close(); }
});

e2e('new project: a viewer and a stranger on a project address', async (portal) => {
  const id = await newProject(portal.api, 'Secret plans');
  await addRepo(portal.api, id, 'broken-repo', missingRepo());
  const viewer = await person(portal, 'Vi Viewer', id, 'viewer');
  const editor = await person(portal, 'Ed Editor', id, 'editor');
  const stranger = await person(portal, 'Sam Stranger');
  const e = await open(portal, `#/projects/new/${id}/repositories`, editor);
  await step(e, 2, 'Choose repositories');
  await fillUrl(e, 'by-editor', bareRepo());
  await e.getByText(/In this project: .*by-editor/).waitFor();
  await e.goto('about:blank'); // the editor's page must not outlive the cookie swap below
  const v = await open(portal, '', viewer);
  const scans: string[] = [];
  v.on('request', (r) => { if (r.url().endsWith('/checklists/generate')) scans.push(r.url()); });
  // no scan has covered anything: an editor's page would now ask for one
  await v.route(/\/checklists$/, (r) => r.fulfill({ json: { checklist: { revision: 1, items: [], analysis: [] } } }));
  await v.goto(`/#/projects/new/${id}/repositories`);
  await step(v, 2, 'Choose repositories');
  await v.getByText('Editors and owners can add repositories.').waitFor();
  await v.getByText(/In this project: .*by-editor/).waitFor();
  assert.equal(await v.getByRole('tab', { name: 'Add by URL' }).count(), 0, 'a viewer has the form to add repositories');
  assert.equal(await v.getByRole('button', { name: 'Add repository' }).count(), 0);
  await portal.artifacts.screenshot(v, 'viewer step 2');
  await v.goto(`/#/projects/new/${id}/scan`);
  await step(v, 3, 'First scan');
  await v.getByText('Failed', { exact: true }).waitFor();
  // the page has given up waiting for a scan, which is when it would have asked
  await v.getByRole('link', { name: 'Not scanned yet: readiness of by-editor' }).waitFor({ timeout: 20_000 });
  assert.equal(await v.getByRole('button', { name: /Retry/ }).count(), 0);
  assert.deepEqual(scans, [], 'a viewer started a scan');
  await portal.artifacts.screenshot(v, 'viewer step 3');

  const s = await open(portal, '', stranger);
  for (const stepName of ['repositories', 'scan']) {
    await s.goto(`/#/projects/new/${id}/${stepName}`);
    await s.reload();
    await s.getByRole('alert').filter({ hasText: 'Project not found' }).waitFor();
    assert.equal(/Secret plans|broken-repo/.test(await s.getByRole('main').innerText()), false, `${stepName} shows the project to a stranger`);
    assert.equal(await s.getByRole('button', { name: /Continue|Add repository|Retry/ }).count(), 0);
    await portal.artifacts.screenshot(s, `stranger ${stepName}`);
  }
});

e2e('new project: keyboard only at 390 px', async (portal) => {
  const p = await open(portal, '#/projects/new');
  await p.setViewportSize({ width: 390, height: 844 });
  await step(p, 1, 'New project');
  await noSideScroll(p, 'step 1');
  await portal.artifacts.screenshot(p, '390 step 1');
  const tabTo = async (name: string) => {
    for (let i = 0; i < 60; i++) {
      await p.keyboard.press('Tab');
      if (await p.evaluate((n) => document.activeElement?.textContent?.trim() === n, name)) return;
    }
    assert.fail(`Tab does not reach ${name}`);
  };
  await p.keyboard.type('Keyboard project');
  await p.keyboard.press('Enter');
  await step(p, 2, 'Choose repositories');
  await noSideScroll(p, 'step 2');
  await portal.artifacts.screenshot(p, '390 step 2');
  await tabTo('Add by URL');
  await p.keyboard.press('Enter');
  await p.getByLabel('Name').focus();
  await p.keyboard.type('alpha');
  await p.keyboard.press('Tab');
  await p.keyboard.type(bareRepo());
  await tabTo('Add repository');
  await p.keyboard.press('Enter');
  await p.getByText('In this project: alpha').waitFor();
  await tabTo('Continue');
  await p.keyboard.press('Enter');
  await step(p, 3, 'First scan');
  await p.getByRole('link', { name: /readiness of alpha/ }).waitFor();
  await noSideScroll(p, 'step 3');
  await portal.artifacts.screenshot(p, '390 step 3');
  await p.reload();
  await step(p, 3, 'First scan');
  await tabTo('Open project');
  await p.keyboard.press('Enter');
  await p.getByRole('heading', { level: 1, name: 'Keyboard project' }).waitFor();
});
