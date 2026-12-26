/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'esbuild';

async function render(routes: Record<string, object>) {
  const bundle = await build({
    stdin: { contents: `
      import { createRoot } from 'react-dom/client';
      import { ProjectJourney } from './web/src/components/ProjectJourney.jsx';
      createRoot(document.getElementById('root')).render(<ProjectJourney projectId="p1" projectName="Demo" />);
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, outfile: 'app.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/app.js"></script>' });
    if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
    const json = routes[path.replace('/api/projects/p1', '')] ?? routes[path];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: { error: 'none' } });
  });
  await page.goto('http://localhost/');
  return { browser, page };
}

const base = {
  '/api/git-connections': { connections: [{ provider: 'github' }] },
  '/repos': { repos: [{ id: 'r', status: 'ready', default_branch: 'main' }] },
  '/aws-accounts': { accounts: [] },
  '/reviews': { reviews: [] },
  '/pipelines': { repos: [] },
  '/workflows': { workflows: [] },
  '/api/inbox': { items: [] },
};
const labels = ['Git access', 'Repository & target branch', 'Team members', 'AWS environment',
  'Pipeline alerts', 'Readiness checklist', 'First PR review'];

test('dashboard lists every setup step with Do it links on open steps', async () => {
  const { browser, page } = await render({
    ...base,
    '/members': { members: [{}] },
    '/pipelines/settings': { settings: { deploy_workflows: [], alert_branches: [] }, chat: { hint: null, status: { lastFailureAt: null, lastError: null } } },
    '/checklists': { checklist: null, generation: null },
  });
  try {
    const box = page.getByRole('region', { name: 'Project setup' });
    await box.getByRole('heading', { name: 'Project setup' }).waitFor();
    await box.getByRole('link', { name: 'Do it' }).first().waitFor();
    const rows = await box.locator('li').allInnerTexts();
    assert.equal(rows.length, 7);
    labels.forEach((l, i) => assert.ok(rows[i].includes(l), `${i}: ${rows[i]}`));
    assert.equal(await box.getByRole('link', { name: 'Do it' }).count(), 5);
    // each link names its step, and done / not done is text, not only colour
    assert.equal(await box.getByRole('link', { name: 'Do it: Team members', exact: true }).getAttribute('href'), '#/p/p1/settings/team');
    assert.equal(await box.locator('li').nth(0).locator('.sr-only').innerText(), 'Done');
    assert.equal(await box.locator('li').nth(2).locator('.sr-only').innerText(), 'Not done');
    assert.equal(await page.getByText('3 of 7 done').count(), 0);
  } finally { await browser.close(); }
});

test('dashboard shows one line when every required step is done', async () => {
  const { browser, page } = await render({
    ...base,
    '/reviews': { reviews: [{ id: 'v', status: 'done' }] },
    '/members': { members: [{}, {}] },
    '/pipelines/settings': { settings: { deploy_workflows: ['ci'], alert_branches: [] }, chat: { hint: { host: 'h', last4: '1' }, status: { lastFailureAt: null, lastError: null } } },
    '/checklists': { checklist: { generatedAt: 1, items: [{ id: 'a', reviewedAt: '2026-12-21T00:00:00Z' }] }, generation: null },
  });
  try {
    const box = page.getByRole('region', { name: 'Project setup' });
    await box.getByText('Setup complete').waitFor();
    assert.equal(await box.getByRole('link', { name: 'Do it' }).count(), 0);
    assert.equal(await box.getByRole('link', { name: 'Review setup' }).getAttribute('href'), '#/p/p1/overview');
  } finally { await browser.close(); }
});

// ── Menu entry and banner (Rail + SetupBanner, wired as App wires them) ──────

const fourDone = {
  '/api/git-connections': { connections: [{ provider: 'github' }] },
  '/repos': { repos: [{ id: 'r', status: 'ready', default_branch: 'main' }] },
  '/members': { members: [{}, {}] },
  '/aws-accounts': { accounts: [{}] },
  '/pipelines/settings': { settings: { deploy_workflows: [], alert_branches: [] }, chat: { hint: null, status: { lastFailureAt: null, lastError: null } } },
  '/checklists': { checklist: null, generation: null },
  '/reviews': { reviews: [] },
};
const requiredDone = {
  ...fourDone,
  '/aws-accounts': { accounts: [] },
  '/pipelines/settings': { settings: { deploy_workflows: ['ci'], alert_branches: [] }, chat: { hint: { host: 'h', last4: '1' }, status: { lastFailureAt: null, lastError: null } } },
  '/checklists': { checklist: { generatedAt: 1, items: [{ id: 'a', reviewedAt: '2026-12-21T00:00:00Z' }] }, generation: null },
  '/reviews': { reviews: [{ id: 'v', status: 'done' }] },
};

async function renderShell(fixtures: Record<string, Record<string, object>>, hash: string, hold?: (pid: string) => Promise<void> | undefined) {
  const bundle = await build({
    stdin: { contents: `
      import { useEffect } from 'react';
      import { createRoot } from 'react-dom/client';
      import { Rail } from './web/src/components/Rail.jsx';
      import { SetupBanner } from './web/src/components/SetupBanner.jsx';
      import { useRoute, navigateReplace } from './web/src/lib/router.js';
      import { redirectFor } from './web/src/lib/places.js';
      import { useProjectSetup } from './web/src/lib/useProjectSetup.js';
      import { SectionBar } from './web/src/components/SectionBar.jsx';
      import { ProjectPage } from './web/src/components/ProjectPage.jsx';
      import { Overview } from './web/src/pages/Overview.jsx';
      import { ProjectSettings } from './web/src/pages/hub/ProjectSettings.jsx';
      import { ProjectChecklists } from './web/src/pages/hub/ProjectChecklists.jsx';
      // as App does it: old addresses redirect, one load for the menu, the banner and Setup's overview
      function Shell() {
        const route = useRoute();
        const { steps, progress, sections, reload } = useProjectSetup(route.projectId, route.tab + '/' + route.rest.join('/'), route.tab === 'overview');
        useEffect(() => { const to = redirectFor(route, ''); if (to) navigateReplace(to); }, [route]);
        const banner = route.projectId && (route.tab === 'sessions' || route.tab === 'settings');
        const user = { id: 'u', is_admin: true };
        return <>
          <Rail route={route} user={{ name: 'T' }} projects={[{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }]} collapsed={false} setupProgress={progress} />
          <main key={(route.projectId || '') + ':' + route.tab}>{banner && <SetupBanner projectId={route.projectId} progress={progress} />}
            <SectionBar route={route} user={user} projectId={route.projectId} />
            {route.tab === 'overview' && <Overview projectId={route.projectId} project={{ id: route.projectId, name: 'One' }} user={user}
              steps={steps} progress={progress} sections={sections} onReload={reload} />}
            {route.tab === 'settings' && route.rest[0] === 'team' && <ProjectSettings projectId={route.projectId} section="team" user={user} />}
            {route.tab === 'readiness' && <ProjectPage projectId={route.projectId} user={user} title="Readiness">
              {({ repos, canEdit }) => <ProjectChecklists projectId={route.projectId} canEdit={canEdit} repos={repos} />}</ProjectPage>}</main>
        </>;
      }
      createRoot(document.getElementById('root')).render(<Shell />);
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, outfile: 'app.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl' },
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/app.js"></script>' });
    if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
    const pid = path.match(/^\/api\/projects\/([^/]+)/)?.[1] ?? 'p1';
    await hold?.(pid);
    const f = fixtures[pid] ?? {};
    const json = f[path.replace(/^\/api\/projects\/[^/]+/, '')] ?? f[path];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: { error: 'none' } });
  });
  await page.goto(`http://localhost/${hash}`);
  return { browser, page };
}

test('menu shows Overview with a count while required steps are open, and refreshes on navigation and project switch', async () => {
  const fixtures: Record<string, Record<string, object>> = { p1: { ...fourDone }, p2: { ...requiredDone, '/members': { members: [{}] } } };
  let releaseP2 = () => {};
  const p2Held = new Promise<void>((r) => { releaseP2 = r; });
  const { browser, page } = await renderShell(fixtures, '#/p/p1/sessions', (pid) => (pid === 'p2' ? p2Held : undefined));
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    const link = nav.getByRole('link', { name: 'Overview, 4 of 7 done', exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#/p/p1/overview');
    // another project: plain Overview while its steps load (never p1's count), then its own count
    await page.evaluate(() => { location.hash = '#/p/p2/sessions'; });
    await nav.locator('a[href="#/p/p2/overview"]').waitFor();
    assert.equal(await nav.locator('a[href="#/p/p2/overview"]').getAttribute('aria-label'), 'Overview');
    assert.equal(await nav.getByRole('link', { name: /^Overview, \d/ }).count(), 0);
    releaseP2();
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).waitFor();
    // back on p1, which made progress meanwhile: a project change reloads every step
    fixtures.p1 = { ...fourDone, '/reviews': { reviews: [{ id: 'v', status: 'done' }] } };
    await page.evaluate(() => { location.hash = '#/p/p1/sessions'; });
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).waitFor();
    // the remaining steps are completed elsewhere; navigating in the same project refreshes the count
    fixtures.p1 = { ...requiredDone };
    await page.evaluate(() => { location.hash = '#/p/p1/automations'; });
    await nav.getByRole('link', { name: 'Overview', exact: true }).waitFor();
  } finally { releaseP2(); await browser.close(); }
});

test('menu shows plain Overview while the steps load', async () => {
  let release = () => {};
  const hold = new Promise<void>((r) => { release = r; });
  const { browser, page } = await renderShell({ p1: fourDone }, '#/p/p1/sessions', () => hold);
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('link', { name: 'Overview', exact: true }).waitFor();
    assert.equal(await nav.getByRole('link', { name: /^Overview, \d/ }).count(), 0);
    release();
    await nav.getByRole('link', { name: 'Overview, 4 of 7 done', exact: true }).waitFor();
  } finally { release(); await browser.close(); }
});

test('banner on Sessions names the next step, dismisses per project and stays dismissed on Workspaces', async () => {
  const { browser, page } = await renderShell({ p1: fourDone, p2: fourDone }, '#/p/p1/sessions');
  try {
    const banner = page.getByRole('region', { name: 'Project setup' });
    await banner.getByText('Project setup: 4 of 7 done. Next: add pipeline alerts.').waitFor();
    assert.equal(await banner.getByRole('link').first().getAttribute('href'), '#/p/p1/settings/alerts');
    await banner.getByRole('button', { name: 'Dismiss' }).click();
    assert.equal(await banner.count(), 0);
    await page.evaluate(() => { location.hash = '#/p/p1/settings/repositories'; });
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview, 4 of 7 done', exact: true }).waitFor();
    assert.equal(await banner.count(), 0);
    await page.evaluate(() => { location.hash = '#/p/p2/sessions'; });
    await banner.getByText('Project setup: 4 of 7 done. Next: add pipeline alerts.').waitFor();
  } finally { await browser.close(); }
});

test('no banner when only the optional AWS step is open', async () => {
  const { browser, page } = await renderShell({ p1: requiredDone }, '#/p/p1/sessions');
  try {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview', exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.getByRole('region', { name: 'Project setup' }).count(), 0);
  } finally { await browser.close(); }
});

test('one navigation to Sessions loads the setup data once for the menu and the banner', async () => {
  const { browser, page } = await renderShell({ p1: fourDone }, '#/p/p1/automations');
  try {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview, 4 of 7 done', exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    // reviews is an open step, so it is reloaded (done steps are not: see the next tests)
    const reviews: string[] = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/projects/p1/reviews') reviews.push(r.url()); });
    await page.evaluate(() => { location.hash = '#/p/p1/sessions'; });
    await page.getByRole('region', { name: 'Project setup' }).waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(reviews.length, 1);
  } finally { await browser.close(); }
});

test('a done checklist step is not reloaded on the next navigation in the same project, but is after a project change', async () => {
  const checklistDone = { ...fourDone, '/checklists': requiredDone['/checklists'] };
  const { browser, page } = await renderShell({ p1: checklistDone, p2: fourDone }, '#/p/p1/sessions');
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    const checklists: string[] = [];
    page.on('request', (r) => { if (/\/checklists$/.test(new URL(r.url()).pathname)) checklists.push(new URL(r.url()).pathname); });
    await page.evaluate(() => { location.hash = '#/p/p1/settings/repositories'; });
    await page.waitForLoadState('networkidle');
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).waitFor();
    assert.deepEqual(checklists, []);
    await page.evaluate(() => { location.hash = '#/p/p2/sessions'; });
    await nav.getByRole('link', { name: 'Overview, 4 of 7 done', exact: true }).waitFor();
    await page.evaluate(() => { location.hash = '#/p/p1/sessions'; });
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    assert.deepEqual(checklists, ['/api/projects/p2/checklists', '/api/projects/p1/checklists']);
  } finally { await browser.close(); }
});

const hub = { '': { project: { id: 'p1', name: 'One' }, members: [] } };

test('Overview lists the seven setup steps above the agent prerequisites', async () => {
  const { browser, page } = await renderShell({ p1: { ...fourDone, ...hub } }, '#/p/p1/overview');
  try {
    await page.getByRole('heading', { level: 1, name: 'One' }).waitFor();
    const panel = page.getByRole('main');
    const box = panel.getByRole('region', { name: 'Project setup' });
    await box.getByRole('link', { name: 'Do it: Pipeline alerts', exact: true }).waitFor();
    const rows = await box.locator('li').allInnerTexts();
    assert.equal(rows.length, 7);
    labels.forEach((l, i) => assert.ok(rows[i].includes(l), `${i}: ${rows[i]}`));
    await panel.getByRole('heading', { name: 'Before agents can run' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Readiness checklist' }).count(), 0);
  } finally { await browser.close(); }
});

test('project pages follow the address, and leaving after a checklist review raises the menu count', async () => {
  const fixtures: Record<string, Record<string, object>> = { p1: { ...fourDone, ...hub } };
  const { browser, page } = await renderShell(fixtures, '#/p/p1/readiness');
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('link', { name: 'Overview, 4 of 7 done', exact: true }).waitFor();
    await page.getByRole('heading', { level: 1, name: 'Readiness', exact: true }).waitFor();
    await page.getByRole('region', { name: 'Deployment and security checklists' }).waitFor();
    assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
    const entries = await page.evaluate(() => history.length);
    // a row is reviewed and saved on the Readiness page
    fixtures.p1 = { ...fixtures.p1, '/checklists': requiredDone['/checklists'] };
    await page.evaluate(() => { location.hash = '#/p/p1/settings/team'; });
    await page.getByRole('heading', { level: 1, name: 'Team and permissions' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Deployment and security checklists' }).count(), 0);
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => history.length), entries + 1);
    // the menu's Overview entry opens the overview from Project settings
    await nav.getByRole('link', { name: 'Overview, 5 of 7 done', exact: true }).click();
    await page.waitForFunction(() => location.hash === '#/p/p1/overview');
    await page.getByRole('heading', { level: 1, name: 'One' }).waitFor();
    assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
    await page.getByRole('heading', { name: 'Before agents can run' }).waitFor();
  } finally { await browser.close(); }
});
