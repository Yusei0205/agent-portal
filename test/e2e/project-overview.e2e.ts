/// <reference lib="dom" />
// From test/e2e/briefs/project-overview.md.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { e2e } from './harness.ts';
import { addRepo, atHash, bareRepo, h1, missingRepo, newProject, noSideScroll, open, person, slowRepo, until } from './support.ts';

const table = (p: Page) => p.getByRole('table');
const repoRow = (p: Page, name: string) => table(p).getByRole('row').filter({ has: p.getByRole('link', { name, exact: true }) });
const cells = async (p: Page, name: string) => (await repoRow(p, name).getByRole('cell').allInnerTexts()).map((t) => t.trim());
const scanNow = (p: Page) => p.getByRole('button', { name: 'Scan now' });
const retry = (p: Page, name: string) => p.getByRole('button', { name: `Retry ${name}` });

e2e('overview: next step, repository table, retry, scan now and links', async (portal) => {
  const id = await newProject(portal.api, 'Overview project', 'What the Overview shows.');
  const P = `#/p/${id}`;
  await addRepo(portal.api, id, 'alpha', bareRepo());
  const broken = missingRepo();
  await addRepo(portal.api, id, 'broken', broken);
  await addRepo(portal.api, id, 'gamma', bareRepo());
  const p = await open(portal, P);
  await h1(p, 'Overview project');
  await p.getByText('What the Overview shows.').waitFor();
  await repoRow(p, 'alpha').waitFor();
  assert.deepEqual(await table(p).getByRole('columnheader').allTextContents(), ['Repository', 'State', 'Branch', 'Last synced', 'Checks']);
  await repoRow(p, 'alpha').getByRole('link', { name: /readiness of alpha/ }).waitFor();
  assert.equal((await cells(p, 'alpha'))[1], 'Ready');
  assert.equal((await cells(p, 'gamma'))[1], 'Ready');
  assert.equal((await cells(p, 'alpha'))[2], 'main');
  assert.notEqual((await cells(p, 'alpha'))[3], 'Never');
  assert.match((await cells(p, 'broken'))[1], /^Failed[\s\S]{10,}/, 'a failed repository shows no error');
  assert.match((await cells(p, 'alpha'))[4], /^(Nothing missing|Not fully checked|\d+ missing)$/);
  assert.match((await cells(p, 'broken'))[4], /^(Not checked here|Not scanned yet)$/);
  await p.getByText(/^Next: /).waitFor();
  assert.equal(await p.locator('.ov-next').getByRole('link').count(), 1);
  assert.equal(await p.getByRole('region', { name: 'Project setup' }).getByRole('listitem').count(), 7);
  assert.ok(await p.getByRole('link', { name: /^Do it: / }).count() > 0);
  await p.getByRole('heading', { name: 'Before agents can run' }).waitFor();
  assert.equal(await p.getByText(/Project setup: \d of 7 done/).count(), 0, 'the setup banner is on the Overview');
  await portal.artifacts.screenshot(p, 'overview');

  bareRepo(undefined, broken);
  await retry(p, 'broken').click();
  await until('broken to read Ready', async () => (await cells(p, 'broken'))[1] === 'Ready');
  assert.equal((await cells(p, 'broken'))[2], 'main', 'Ready is shown before its branch');

  const generated = p.waitForResponse((r) => r.url().endsWith('/checklists/generate'));
  await scanNow(p).click();
  assert.equal((await generated).status(), 200);
  await scanNow(p).waitFor();
  assert.match((await cells(p, 'broken'))[4], /^(Nothing missing|Not fully checked|\d+ missing)$/);

  await p.route(/\/checklists\/generate$/, (r) => r.fulfill({ status: 409, json: { error: 'conflict' } }));
  await scanNow(p).click();
  await p.getByText('The checklist changed. Try again.').waitFor();
  await p.unroute(/\/checklists\/generate$/);

  await repoRow(p, 'alpha').getByRole('link', { name: /readiness of alpha/ }).click();
  await atHash(p, `${P}/readiness`);
  await p.goBack();
  await repoRow(p, 'alpha').getByRole('link', { name: 'alpha', exact: true }).click();
  await p.waitForURL(new RegExp(`/settings/repositories/[^/]+$`));
  await p.getByRole('region', { name: 'alpha', exact: true }).waitFor();
  await p.getByRole('region', { name: 'Project setup' }).getByText(/Project setup: \d of 7 done/).waitFor();
  await p.goto(`/${P}/sessions`);
  await p.getByText(/Project setup: \d of 7 done/).waitFor();

  // opening it again shows what is true now
  await addRepo(portal.api, id, 'delta', bareRepo());
  await p.goto(`/${P}/overview`);
  await repoRow(p, 'delta').waitFor();

  await p.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(p, 'overview');
  const tops = await repoRow(p, 'alpha').getByRole('cell').evaluateAll((l) => l.map((c) => Math.round(c.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 5, 'a repository is not a block of lines at 390 px');
  await portal.artifacts.screenshot(p, '390 overview');
});

e2e('overview: a clone that finishes while the page is open, and Git access meanwhile', async (portal) => {
  const slow = await slowRepo();
  try {
    const id = await newProject(portal.api, 'Watching');
    await addRepo(portal.api, id, 'slow', slow.url, false);
    const p = await open(portal);
    let answer!: () => void;
    const held = new Promise<void>((r) => { answer = r; });
    const repos = new RegExp(`/api/projects/${id}/repos$`);
    await p.route(repos, async (r) => { await held; await r.continue(); });
    await p.goto(`/#/p/${id}/overview`);
    const git = p.getByRole('region', { name: 'Project setup' }).getByRole('listitem').filter({ hasText: 'Git access' });
    await git.getByText('Loading…').first().waitFor();
    assert.equal(await git.getByRole('link').count(), 0, 'asked to connect a host before the repositories answered');
    answer();
    await repoRow(p, 'slow').getByText('Cloning').waitFor();
    assert.equal((await cells(p, 'slow'))[3], 'Never');
    await portal.artifacts.screenshot(p, 'cloning');
    // the list reload that follows is held, so State, Branch and Last synced must arrive together
    let go!: () => void;
    const reload = new Promise<void>((r) => { go = r; });
    await p.unroute(repos);
    await p.route(repos, async (r) => { await reload; await r.continue(); });
    slow.release();
    await until('Ready without a reload', async () => (await cells(p, 'slow'))[1] === 'Ready');
    const [, , branch, synced] = await cells(p, 'slow');
    assert.equal(branch, 'main', 'Ready is shown before its branch');
    assert.notEqual(synced, 'Never', 'Ready is shown before Last synced');
    go();
    await until('Checks', async () => /^(Nothing missing|Not fully checked|\d+ missing)$/.test((await cells(p, 'slow'))[4]));
    await portal.artifacts.screenshot(p, 'finished');
  } finally { slow.close(); }
});

e2e('overview: the words for Checks, Syncing and Not cloned, and a complete setup', async (portal) => {
  const id = await newProject(portal.api, 'Words');
  const p = await open(portal);
  const names = ['missing', 'clean', 'warned', 'empty', 'unready', 'unscanned', 'syncing', 'new'];
  const repos = names.map((name) => ({ id: name, name, provider: 'git', status: name === 'syncing' || name === 'new' ? name : 'ready', default_branch: 'main', url: name }));
  const found = { a: { state: 'present' } };
  const analysis = [
    { repoId: 'missing', status: 'ready', findings: { a: { state: 'missing' }, b: { state: 'missing' }, c: { state: 'present' } } },
    { repoId: 'clean', status: 'ready', findings: found },
    { repoId: 'warned', status: 'ready', findings: found, warnings: ['Could not read a file'] },
    { repoId: 'empty', status: 'ready', findings: {} },
    { repoId: 'unready', status: 'unavailable', findings: {} },
  ];
  // the server's answers for states a local repository cannot produce
  const stub = (path: string, json: unknown) => p.route(new RegExp(`/api/${path}`), (r) => r.fulfill({ json }));
  await stub(`projects/${id}/repos$`, { repos });
  await stub(`projects/${id}/repos/progress$`, { repos: repos.map((r) => ({ id: r.id, status: r.status })) });
  await stub(`projects/${id}/checklists$`, { checklist: { revision: 1, items: [{ reviewedAt: new Date().toISOString() }], analysis } });
  await stub(`projects/${id}/members$`, { members: [{ user_id: 'a', role: 'owner', access: 'owner' }, { user_id: 'b', role: 'viewer', access: 'viewer' }] });
  await stub('git-connections$', { connections: [{ id: 'c', provider: 'github' }] });
  await stub(`projects/${id}/pipelines/settings$`, { settings: { deploy_workflows: ['deploy'] }, chat: { hint: { host: 'hooks.slack.com', last4: 'abcd' }, status: { lastError: null } } });
  await stub(`projects/${id}/reviews`, { reviews: [{ status: 'done' }] });
  await p.goto(`/#/p/${id}/overview`);
  await repoRow(p, 'missing').waitFor();
  const actual: Record<string, string> = {};
  for (const name of names.slice(0, 6)) actual[name] = (await cells(p, name))[4];
  assert.deepEqual(actual, { missing: '2 missing', clean: 'Nothing missing', warned: 'Not fully checked', empty: 'Not fully checked', unready: 'Not checked here', unscanned: 'Not scanned yet' });
  assert.equal((await cells(p, 'syncing'))[1], 'Syncing');
  assert.equal((await cells(p, 'new'))[1], 'Not cloned');
  // AWS is optional and not linked: it does not hold "complete" back
  await p.getByText('Setup is complete').waitFor();
  await portal.artifacts.screenshot(p, 'words and complete');
});

e2e('overview: no repositories', async (portal) => {
  const id = await newProject(portal.api, 'Empty');
  const p = await open(portal, `#/p/${id}/overview`);
  await p.getByText('No repositories yet').waitFor();
  assert.equal(await scanNow(p).count(), 0);
  await portal.artifacts.screenshot(p, 'empty');
  await p.getByRole('link', { name: 'Add one' }).click();
  await atHash(p, `#/p/${id}/settings/repositories`);
});

e2e('overview: each part fails on its own', async (portal) => {
  const id = await newProject(portal.api, 'Failing parts');
  await addRepo(portal.api, id, 'alpha', bareRepo());
  const p = await open(portal);
  const fail = (url: RegExp) => p.route(url, (r) => r.fulfill({ status: 500, json: { error: 'unavailable' } }));
  const load = async () => { await p.goto(`/#/p/${id}/overview`); await p.reload(); await h1(p, 'Failing parts'); await p.waitForTimeout(1200); };
  const setup = (label: string) => p.getByRole('region', { name: 'Project setup' }).getByRole('listitem').filter({ hasText: label });
  const prereq = (label: string) => p.getByRole('region', { name: 'Before agents can run' }).getByRole('listitem').filter({ hasText: label });

  const repos = new RegExp(`/api/projects/${id}/repos$`);
  await fail(repos);
  await load();
  await p.getByRole('alert').filter({ hasText: 'Could not load the repositories.' }).waitFor();
  await setup('Git access').getByText('Check setup').waitFor();
  assert.equal(await setup('Git access').getByText('Connect your git host').count(), 0);
  await p.getByText('Could not check: Git access').waitFor();
  await prereq('At least one repository cloned and ready').getByText('Could not load').waitFor();
  await prereq('At least one team member added').getByText(/not yet/).waitFor();
  await portal.artifacts.screenshot(p, 'repositories failed');
  await p.unroute(repos);
  await p.getByRole('button', { name: 'Try again' }).click();
  await repoRow(p, 'alpha').waitFor();

  const checklists = new RegExp(`/api/projects/${id}/checklists$`);
  await fail(checklists);
  await load();
  await repoRow(p, 'alpha').waitFor();
  assert.deepEqual((await cells(p, 'alpha')).filter((_, i) => i === 1 || i === 4), ['Ready', 'Could not load']);
  await setup('Readiness checklist').getByText('Check setup').waitFor();
  await portal.artifacts.screenshot(p, 'checks failed');
  await p.unroute(checklists);

  for (const [url, line] of [[new RegExp('/api/settings$'), 'Model provider configured'], [new RegExp(`/api/projects/${id}/members$`), 'At least one team member added']] as const) {
    await fail(url);
    await load();
    await prereq(line).getByText('Could not load').waitFor();
    await repoRow(p, 'alpha').waitFor();
    assert.equal(await p.getByText('Could not load').count(), 1, `${line}: another part says it too`);
    assert.equal(await p.getByRole('alert').count(), 0);
    await p.unroute(url);
  }
  await fail(new RegExp(`/api/projects/${id}/pipelines/settings$`));
  await load();
  await setup('Pipeline alerts').getByText('Check setup').waitFor();
  await repoRow(p, 'alpha').waitFor();
});

e2e('overview: viewer, editor and someone who is not a member', async (portal) => {
  const id = await newProject(portal.api, 'Overview rights');
  await addRepo(portal.api, id, 'broken', missingRepo());
  const viewer = await person(portal, 'Vi Viewer', id, 'viewer');
  const editor = await person(portal, 'Ed Editor', id, 'editor');
  const stranger = await person(portal, 'Sam Stranger');
  const hash = `#/p/${id}/overview`;
  const v = await open(portal, hash, viewer);
  await repoRow(v, 'broken').waitFor();
  await v.waitForTimeout(1000);
  assert.equal(await retry(v, 'broken').count(), 0);
  assert.equal(await scanNow(v).count(), 0);
  await portal.artifacts.screenshot(v, 'viewer');
  const e = await open(portal, hash, editor);
  await retry(e, 'broken').waitFor();
  await scanNow(e).waitFor();
  const s = await open(portal, hash, stranger);
  await s.getByRole('alert').filter({ hasText: 'Project not found' }).waitFor();
  assert.equal(await table(s).count(), 0);
  assert.equal((await s.getByRole('main').innerText()).includes('broken'), false);
  await portal.artifacts.screenshot(s, 'stranger');
});

e2e('overview: switching projects while requests are slow never shows the other project', async (portal) => {
  const a = await newProject(portal.api, 'Project A');
  const b = await newProject(portal.api, 'Project B');
  await addRepo(portal.api, a, 'only-in-a', bareRepo());
  await addRepo(portal.api, b, 'only-in-b', bareRepo());
  const p = await open(portal, `#/p/${b}/overview`);
  await repoRow(p, 'only-in-b').waitFor();

  let release!: () => void;
  let gate = new Promise<void>((r) => { release = r; });
  /** Resolves once the page has had the answer and drawn what it made of it. */
  const drawn = () => p.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 100)));
  const slowA = new RegExp(`/api/projects/${a}/(repos|checklists|members)$`);
  let held = 0;
  let answered = 0;
  p.on('requestfinished', (r) => { if (slowA.test(r.url())) answered++; });
  await p.route(slowA, async (r) => { held++; await gate; await r.continue(); });
  await p.goto(`/#/p/${a}/overview`);
  await h1(p, 'Project A');
  await until('A to be asked', async () => held >= 3);
  assert.equal((await p.getByRole('main').innerText()).includes('only-in-b'), false, 'B rows under A while A loads');
  await p.goto(`/#/p/${b}/overview`);
  await repoRow(p, 'only-in-b').waitFor();
  release();
  await until('the late answers for A', async () => answered >= held);
  await drawn();
  assert.equal(await p.getByRole('link', { name: 'only-in-a', exact: true }).count(), 0, 'a late answer for A shows on B');
  await repoRow(p, 'only-in-b').waitFor({ timeout: 2000 });
  await p.unroute(slowA);

  // a scan that returns after switching changes nothing on the new project
  await p.goto(`/#/p/${a}/overview`);
  await repoRow(p, 'only-in-a').waitFor();
  gate = new Promise<void>((r) => { release = r; });
  await p.route(/\/checklists\/generate$/, async (r) => { await gate; await r.continue(); });
  await scanNow(p).click();
  await p.getByRole('button', { name: 'Scanning…' }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Scanning…' }).isDisabled(), true);
  await p.getByRole('button', { name: /Switch project/ }).click();
  await p.getByRole('option', { name: 'Project B' }).click();
  await repoRow(p, 'only-in-b').waitFor();
  await until('the checks of B', async () => /^(Nothing missing|Not fully checked|\d+ missing)$/.test((await cells(p, 'only-in-b'))[4]));
  const before = await cells(p, 'only-in-b');
  const scanned = p.waitForEvent('requestfinished', (r) => r.url().endsWith('/checklists/generate'));
  release();
  await scanned;
  await drawn();
  assert.deepEqual(await cells(p, 'only-in-b'), before);
  assert.equal(await p.getByRole('link', { name: 'only-in-a', exact: true }).count(), 0);
  assert.equal(await p.getByText('Scan finished').count(), 0, 'the scan of A is announced on B');
  await portal.artifacts.screenshot(p, 'B after late answers');
});
