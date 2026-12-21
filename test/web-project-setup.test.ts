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
    '/checklists': { checklist: { generatedAt: 1 }, generation: null },
  });
  try {
    const box = page.getByRole('region', { name: 'Project setup' });
    await box.getByText('Setup complete').waitFor();
    assert.equal(await box.getByRole('link', { name: 'Do it' }).count(), 0);
    assert.equal(await box.getByRole('link', { name: 'Review setup' }).getAttribute('href'), '#/p/p1/setup');
  } finally { await browser.close(); }
});
