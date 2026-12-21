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
const labels = ['GitHub connection', 'Repository & target branch', 'Team members', 'AWS environment',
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
    assert.equal(await box.getByRole('link', { name: 'Review setup' }).getAttribute('href'), '#/p/p1/setup');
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

async function renderShell(fixtures: Record<string, Record<string, object>>, hash: string, hold?: Promise<void>) {
  const bundle = await build({
    stdin: { contents: `
      import { createRoot } from 'react-dom/client';
      import { Rail } from './web/src/components/Rail.jsx';
      import { SetupBanner } from './web/src/components/SetupBanner.jsx';
      import { useRoute } from './web/src/lib/router.js';
      function Shell() {
        const route = useRoute();
        const banner = route.projectId && (route.tab === 'sessions' || route.tab === 'workspaces');
        return <>
          <Rail route={route} user={{ name: 'T' }} projects={[{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }]} collapsed={false} />
          <main key={(route.projectId || '') + ':' + route.tab}>{banner && <SetupBanner projectId={route.projectId} refreshKey={route.tab} />}</main>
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
    if (hold) await hold;
    const pid = path.match(/^\/api\/projects\/([^/]+)/)?.[1] ?? 'p1';
    const f = fixtures[pid] ?? {};
    const json = f[path.replace(/^\/api\/projects\/[^/]+/, '')] ?? f[path];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: { error: 'none' } });
  });
  await page.goto(`http://localhost/${hash}`);
  return { browser, page };
}

test('menu shows Setup with a count while required steps are open, and refreshes on navigation and project switch', async () => {
  const fixtures: Record<string, Record<string, object>> = { p1: { ...fourDone }, p2: { ...requiredDone, '/members': { members: [{}] } } };
  const { browser, page } = await renderShell(fixtures, '#/p/p1/sessions');
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    const link = nav.getByRole('link', { name: 'Setup 4/7', exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#/p/p1/setup/overview');
    // another project: its own count, never the old one
    await page.evaluate(() => { location.hash = '#/p/p2/sessions'; });
    await nav.getByRole('link', { name: 'Setup 5/7', exact: true }).waitFor();
    // a step is completed elsewhere; navigating refreshes the count
    fixtures.p1 = { ...requiredDone };
    await page.evaluate(() => { location.hash = '#/p/p1/sessions'; });
    await nav.getByRole('link', { name: 'Setup', exact: true }).waitFor();
    fixtures.p1 = { ...fourDone };
    await page.evaluate(() => { location.hash = '#/p/p1/automations'; });
    await nav.getByRole('link', { name: 'Setup 4/7', exact: true }).waitFor();
  } finally { await browser.close(); }
});

test('menu shows plain Setup while the steps load', async () => {
  let release = () => {};
  const hold = new Promise<void>((r) => { release = r; });
  const { browser, page } = await renderShell({ p1: fourDone }, '#/p/p1/sessions', hold);
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('link', { name: 'Setup', exact: true }).waitFor();
    assert.equal(await nav.getByRole('link', { name: /^Setup \d/ }).count(), 0);
    release();
    await nav.getByRole('link', { name: 'Setup 4/7', exact: true }).waitFor();
  } finally { release(); await browser.close(); }
});

test('banner on Sessions names the next step, dismisses per project and stays dismissed on Workspaces', async () => {
  const { browser, page } = await renderShell({ p1: fourDone, p2: fourDone }, '#/p/p1/sessions');
  try {
    const banner = page.getByRole('region', { name: 'Project setup' });
    await banner.getByText('Project setup: 4 of 7 done. Next: add pipeline alerts.').waitFor();
    assert.equal(await banner.getByRole('link').first().getAttribute('href'), '#/p/p1/setup/pipelines');
    await banner.getByRole('button', { name: 'Dismiss' }).click();
    assert.equal(await banner.count(), 0);
    await page.evaluate(() => { location.hash = '#/p/p1/workspaces'; });
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Setup 4/7', exact: true }).waitFor();
    assert.equal(await banner.count(), 0);
    await page.evaluate(() => { location.hash = '#/p/p2/sessions'; });
    await banner.getByText('Project setup: 4 of 7 done. Next: add pipeline alerts.').waitFor();
  } finally { await browser.close(); }
});

test('no banner when only the optional AWS step is open', async () => {
  const { browser, page } = await renderShell({ p1: requiredDone }, '#/p/p1/sessions');
  try {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Setup', exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.getByRole('region', { name: 'Project setup' }).count(), 0);
  } finally { await browser.close(); }
});
