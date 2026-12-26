/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';

test('project checklist editor saves, regenerates, exports and fits mobile', async () => {
  const { baseUrl } = await createTestServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
    const cookie = (await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'check-ui@example.com', name: 'Admin', password: 'password1234', provider: 'demo' } })).cookie!;
    const project = (await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Checklist UI' } })).body as any;
    const id = project.project.id;
    const endpoint = `/api/projects/${id}/checklists`;
    const bundled = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {ProjectChecklists} from './web/src/pages/hub/ProjectChecklists.jsx'; import './web/src/styles/tokens.css'; import './web/src/styles/base.css'; import './web/src/styles/components.css'; createRoot(document.getElementById('root')).render(<ProjectChecklists projectId=${JSON.stringify(id)} canEdit={!location.search.includes('viewer')} />);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'checklist-fixture.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const pair = cookie.split(';')[0]; const eq = pair.indexOf('=');
    await context.addCookies([{ name: pair.slice(0, eq), value: pair.slice(eq + 1), url: baseUrl }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/checklist-fixture*', async (route) => {
      const url = route.request().url();
      if (url.endsWith('.js') || url.endsWith('.css')) {
        const file = bundled.outputFiles.find((f) => f.path.endsWith(url.endsWith('.js') ? '.js' : '.css'))!;
        await route.fulfill({ contentType: url.endsWith('.js') ? 'text/javascript' : 'text/css', body: file.text });
      } else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/checklist-fixture.css"></head><body><div id="root"></div><script src="/checklist-fixture.js"></script></body></html>' });
    });
    await page.goto(`${baseUrl}/checklist-fixture`);
    await page.locator('summary', { hasText: 'Settings' }).click();
    await page.getByRole('button', { name: 'Add provider / service' }).click();
    assert.deepEqual(errors, []);
    await page.getByLabel('Provider', { exact: true }).selectOption('azure');
    await page.getByLabel('Service / account name').fill('Production Azure');
    await page.getByRole('button', { name: 'Add provider / service' }).click();
    await page.getByLabel('Service / account name').nth(1).fill('External email');
    await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
    await page.getByLabel('Category', { exact: true }).fill('Mail delivery');
    await page.getByLabel('Resource name', { exact: true }).fill('Email service');
    await page.getByLabel('Configuration / review requirement').fill('Verify sender domain');
    await page.getByLabel('Evidence references', { exact: false }).fill('docs/mail.md:4\nhttps://example.com/audit');
    assert.deepEqual(await page.getByLabel('Checklist type').locator('option').allInnerTexts(), ['Setup', 'Build', 'Deployment', 'Security', 'Third party', 'Go-live', 'Infra', 'Recovery']);
    await page.getByLabel('Owner').selectOption('vendor');
    await page.getByLabel('Waiting for').fill('Mail DNS records');
    await page.getByLabel('Evidence it is done', { exact: false }).fill('doc: mail-1a2b3c.md # Sender domain');
    await page.getByText('0 of 200 verification calls used this month').waitFor();
    await page.getByLabel('Review status').selectOption('approved');
    assert.equal(await page.getByRole('button', { name: 'Sign off', exact: true }).isDisabled(), true, 'needs a statement');
    await page.getByLabel('Sign-off statement').fill('Checked the mail console');
    await page.getByRole('button', { name: 'Sign off', exact: true }).click();
    await page.getByLabel('Review notes').fill('Verified');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByText('Checklist saved.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Export JSON' }).count(), 1);
    await page.getByRole('button', { name: 'Generate checklists', exact: true }).click();
    await page.getByText('Checklist regenerated. Saved edits and reviews were preserved.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Review status').inputValue(), 'approved');
    const saved = (await fetchJson(baseUrl, endpoint, { cookie })).body as any;
    assert.equal(saved.checklist.targets.length, 2);
    assert.equal(saved.checklist.items[0].requirement, 'Verify sender domain');
    assert.equal(saved.checklist.items[0].owner, 'vendor');
    assert.equal(saved.checklist.items[0].waitingFor, 'Mail DNS records');
    assert.equal(saved.checklist.items[0].signedOff.statement, 'Checked the mail console');
    assert.deepEqual(saved.checklist.items[0].evidence, ['docs/mail.md:4', 'https://example.com/audit']);
    assert.deepEqual(saved.checklist.items[0].doneCitations, [{ kind: 'doc', doc: 'mail-1a2b3c.md', section: 'Sender domain' }]);
    assert.equal(await page.getByLabel('Evidence it is done', { exact: false }).inputValue(), 'doc: mail-1a2b3c.md # Sender domain');
    await page.getByLabel('Review notes').fill('Updated review');
    assert.equal(await page.getByRole('link', { name: 'Export JSON' }).count(), 0, 'exports require saved edits');
    await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
    await page.getByText('Checklist regenerated. Saved edits and reviews were preserved.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Review notes').inputValue(), 'Updated review');
    await page.locator('summary', { hasText: 'Generate lifecycle checklist' }).click();
    assert.equal(await page.getByRole('button', { name: 'Generate lifecycle checklist', exact: true }).isDisabled(), true, 'nothing chosen for the agent to read');
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > innerWidth + 2).map((el) => ({ tag: el.tagName, class: el.className, width: el.getBoundingClientRect().width })).slice(0, 12) }));
    assert.ok(overflow.scroll <= overflow.width + 2, `mobile must not overflow: ${JSON.stringify(overflow)}`);
    await page.goto(`${baseUrl}/checklist-fixture?viewer`);
    await page.getByRole('button', { name: 'All 1', exact: true }).click();
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    await page.getByLabel('Review notes').waitFor();
    assert.equal(await page.getByLabel('Review notes').isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Regenerate', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Sign off', exact: true }).count(), 0);
    assert.equal(await page.locator('summary', { hasText: 'Generate lifecycle checklist' }).count(), 0);
    assert.equal(await page.getByLabel('Owner').isDisabled(), true);
    assert.equal(await page.getByRole('link', { name: 'Export Markdown' }).count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await cleanup();
  }
});

test('checklist rows show findings and a Fix button', async () => {
  const { baseUrl } = await createTestServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
    const cookie = (await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'check-fix@example.com', name: 'Admin', password: 'password1234', provider: 'demo' } })).cookie!;
    const id = ((await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Checklist Fix' } })).body as any).project.id;
    const row = (n: string, extra: object) => ({ id: n, kind: 'infra', targetId: '', category: 'Infra', resource: n, requirement: 'r', evidence: [], status: 'pending', notes: '', ...extra });
    const items = [
      row('missing-row', { finding: { state: 'missing', detail: 'cdk deploy --all', evidence: ['svc/deploy.yml:7'], fixGoal: 'G' }, fix: { action: 'session', goal: 'G' } }),
      row('found-row', { finding: { state: 'found', detail: 'has a change set', evidence: [], fixGoal: 'x' } }),
      row('na-row', { finding: { state: 'not_applicable', detail: 'no CDK here', evidence: [], fixGoal: 'x' } }),
      row('alerts-row', { finding: { state: 'missing', detail: 'no alerts', evidence: [], fixGoal: 'x' }, fix: { action: 'tab', tab: 'pipelines' } }),
    ];
    const bundled = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {ProjectChecklists} from './web/src/pages/hub/ProjectChecklists.jsx'; import './web/src/styles/tokens.css'; import './web/src/styles/base.css'; import './web/src/styles/components.css'; createRoot(document.getElementById('root')).render(<ProjectChecklists projectId=${JSON.stringify(id)} canEdit={!location.search.includes('viewer')} repos={[{ id: 'r-other', name: 'other-repo', status: 'ready' }, { id: 'r-missing', name: 'missing-row', status: 'ready' }]} onOpenTab={(t) => { window.__tab = t; }} />);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'checklist-fixture.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const pair = cookie.split(';')[0]; const eq = pair.indexOf('=');
    await context.addCookies([{ name: pair.slice(0, eq), value: pair.slice(eq + 1), url: baseUrl }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(`**/api/projects/${id}/checklists`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ checklist: { revision: 1, targets: [], items, analysis: [] }, generation: null }) });
    });
    await page.route('**/checklist-fixture*', async (route) => {
      const url = route.request().url();
      if (url.endsWith('.js') || url.endsWith('.css')) {
        const file = bundled.outputFiles.find((f) => f.path.endsWith(url.endsWith('.js') ? '.js' : '.css'))!;
        await route.fulfill({ contentType: url.endsWith('.js') ? 'text/javascript' : 'text/css', body: file.text });
      } else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link rel="stylesheet" href="/checklist-fixture.css"></head><body><div id="root"></div><script src="/checklist-fixture.js"></script></body></html>' });
    });
    await page.goto(`${baseUrl}/checklist-fixture`);
    const rowOf = (n: string) => page.getByRole('group', { name: new RegExp(n) });
    await page.getByRole('button', { name: 'All 4', exact: true }).click();
    await rowOf('missing-row').getByText('Missing', { exact: true }).waitFor();
    await rowOf('missing-row').getByRole('button', { name: 'Details', exact: true }).click();
    await rowOf('missing-row').getByText('cdk deploy --all').waitFor();
    await rowOf('missing-row').getByText('Evidence: svc/deploy.yml:7').waitFor();
    await rowOf('found-row').getByText('Found', { exact: true }).waitFor();
    await rowOf('na-row').getByText('Not applicable', { exact: true }).waitFor();
    assert.equal(await rowOf('found-row').getByRole('button', { name: 'Fix', exact: true }).count(), 0);
    assert.equal(await rowOf('na-row').getByRole('button', { name: 'Fix', exact: true }).count(), 0);
    await rowOf('alerts-row').getByRole('button', { name: 'Fix', exact: true }).click();
    assert.equal(await page.evaluate(() => (window as any).__tab), 'pipelines');
    await rowOf('missing-row').getByRole('button', { name: 'Fix', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    await dialog.waitFor();
    assert.equal(await dialog.locator('textarea').first().inputValue(), 'G');
    assert.equal(await dialog.getByRole('checkbox', { name: 'missing-row' }).isChecked(), true);
    assert.equal(await dialog.getByRole('checkbox', { name: 'other-repo' }).isChecked(), false);
    await page.goto(`${baseUrl}/checklist-fixture?viewer`);
    await rowOf('missing-row').getByText('Missing', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Fix', exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await cleanup();
  }
});

test('checklist page shows what is open at a glance', async () => {
  const { baseUrl } = await createTestServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
    const cookie = (await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'check-glance@example.com', name: 'Admin', password: 'password1234', provider: 'demo' } })).cookie!;
    const id = ((await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Checklist Glance' } })).body as any).project.id;
    const row = (n: string, kind: string, extra: object) => ({ id: n, kind, targetId: '', category: 'Cat', resource: n, requirement: `Requirement of ${n}`, evidence: [], status: 'pending', notes: '', ...extra });
    let items: object[] = [
      row('res-a', 'build', {}),
      row('res-b', 'build', { finding: { state: 'found', detail: 'ok', evidence: [], fixGoal: 'x' } }),
      row('res-c', 'build', { status: 'approved' }),
      row('res-d', 'deployment', { status: 'blocked', owner: 'client' }),
      row('res-e', 'golive', { status: 'in_progress' }),
      row('res-f', 'recovery', { status: 'approved' }),
    ];
    const bundled = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {ProjectChecklists} from './web/src/pages/hub/ProjectChecklists.jsx'; import './web/src/styles/tokens.css'; import './web/src/styles/base.css'; import './web/src/styles/components.css'; createRoot(document.getElementById('root')).render(<ProjectChecklists projectId=${JSON.stringify(id)} canEdit={!location.search.includes('viewer')} />);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'checklist-fixture.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const pair = cookie.split(';')[0]; const eq = pair.indexOf('=');
    await context.addCookies([{ name: pair.slice(0, eq), value: pair.slice(eq + 1), url: baseUrl }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(`**/api/projects/${id}/checklists`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ checklist: { revision: 1, targets: [], items, analysis: [] }, generation: null }) });
    });
    await page.route('**/checklist-fixture*', async (route) => {
      const url = route.request().url();
      if (url.endsWith('.js') || url.endsWith('.css')) {
        const file = bundled.outputFiles.find((f) => f.path.endsWith(url.endsWith('.js') ? '.js' : '.css'))!;
        await route.fulfill({ contentType: url.endsWith('.js') ? 'text/javascript' : 'text/css', body: file.text });
      } else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link rel="stylesheet" href="/checklist-fixture.css"></head><body><div id="root"></div><script src="/checklist-fixture.js"></script></body></html>' });
    });
    await page.goto(`${baseUrl}/checklist-fixture`);
    const rowOf = (n: string) => page.getByRole('group', { name: new RegExp(n) });
    const chip = (name: string) => page.getByRole('button', { name, exact: true });
    await page.getByText('3 of 6 done · 1 blocked · 1 waiting').waitFor();
    for (const name of ['Open 3', 'Blocked 1', 'Waiting 1', 'Done 3', 'All 6']) assert.equal(await chip(name).count(), 1, name);
    assert.equal(await chip('Open 3').getAttribute('aria-pressed'), 'true');
    assert.equal(await chip('All 6').getAttribute('aria-pressed'), 'false');
    for (const n of ['res-a', 'res-d', 'res-e']) assert.equal(await rowOf(n).count(), 1, `${n} is open`);
    for (const n of ['res-b', 'res-c', 'res-f']) assert.equal(await rowOf(n).count(), 0, `${n} is done`);
    await page.getByText('Recovery · done', { exact: true }).waitFor();
    await rowOf('res-d').getByText('Blocked', { exact: true }).waitFor();
    await rowOf('res-d').getByText('Client', { exact: true }).waitFor();
    assert.equal(await rowOf('res-d').getByText('client', { exact: true }).count(), 0, 'owner shows its label');
    await chip('Done 3').click();
    await rowOf('res-b').getByText('Done (auto)', { exact: true }).waitFor();
    await rowOf('res-c').getByText('Done', { exact: true }).waitFor();
    assert.equal(await rowOf('res-a').count(), 0);
    await chip('Open 3').click();
    const a = rowOf('res-a');
    assert.equal(await a.getByLabel('Review status').count(), 0, 'collapsed');
    await a.getByRole('button', { name: 'Details' }).click();
    assert.equal(await a.getByRole('button', { name: 'Details' }).getAttribute('aria-expanded'), 'true');
    await a.getByLabel('Review status').selectOption('approved');
    assert.equal(await rowOf('res-a').count(), 1, 'an expanded row stays listed');
    await chip('Open 2').waitFor();
    await a.getByRole('button', { name: 'Details' }).click();
    assert.equal(await rowOf('res-a').count(), 0, 'collapsed, it leaves the Open list');
    await page.goto(`${baseUrl}/checklist-fixture?viewer`);
    await rowOf('res-a').getByRole('button', { name: 'Details' }).click();
    assert.equal(await rowOf('res-a').getByLabel('Review status').isDisabled(), true);
    items = items.map((i) => ({ ...i, status: 'approved' }));
    await page.goto(`${baseUrl}/checklist-fixture`);
    await page.getByText('Nothing open.', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await cleanup();
  }
});

test('bulk actions set owner and mark not applicable', async () => {
  const { baseUrl } = await createTestServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
    const cookie = (await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'check-bulk@example.com', name: 'Admin', password: 'password1234', provider: 'demo' } })).cookie!;
    const id = ((await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Checklist Bulk' } })).body as any).project.id;
    const row = (n: string, kind: string, extra: object) => ({ id: n, kind, targetId: '', category: 'Cat', resource: n, requirement: `Requirement of ${n}`, evidence: [], status: 'pending', notes: '', ...extra });
    const items: object[] = [
      row('res-a', 'build', {}),
      row('res-b', 'build', { finding: { state: 'found', detail: 'ok', evidence: [], fixGoal: 'x' } }),
      row('res-c', 'build', { status: 'approved' }),
      row('res-d', 'deployment', { status: 'blocked', owner: 'client' }),
      row('res-e', 'golive', { status: 'in_progress' }),
      row('res-f', 'recovery', { status: 'approved' }),
    ];
    const bundled = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {ProjectChecklists} from './web/src/pages/hub/ProjectChecklists.jsx'; import './web/src/styles/tokens.css'; import './web/src/styles/base.css'; import './web/src/styles/components.css'; createRoot(document.getElementById('root')).render(<ProjectChecklists projectId=${JSON.stringify(id)} canEdit={!location.search.includes('viewer')} />);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'checklist-fixture.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const pair = cookie.split(';')[0]; const eq = pair.indexOf('=');
    await context.addCookies([{ name: pair.slice(0, eq), value: pair.slice(eq + 1), url: baseUrl }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let put: any;
    await page.route(`**/api/projects/${id}/checklists`, async (route) => {
      if (route.request().method() === 'PUT') {
        put = route.request().postDataJSON();
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ checklist: { revision: 2, targets: put.targets, items: put.items, analysis: [] } }) });
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ checklist: { revision: 1, targets: [], items, analysis: [] }, generation: null }) });
    });
    await page.route('**/checklist-fixture*', async (route) => {
      const url = route.request().url();
      if (url.endsWith('.js') || url.endsWith('.css')) {
        const file = bundled.outputFiles.find((f) => f.path.endsWith(url.endsWith('.js') ? '.js' : '.css'))!;
        await route.fulfill({ contentType: url.endsWith('.js') ? 'text/javascript' : 'text/css', body: file.text });
      } else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link rel="stylesheet" href="/checklist-fixture.css"></head><body><div id="root"></div><script src="/checklist-fixture.js"></script></body></html>' });
    });
    await page.goto(`${baseUrl}/checklist-fixture`);
    const rowOf = (n: string) => page.getByRole('group', { name: new RegExp(n) });
    await page.getByText('3 of 6 done · 1 blocked · 1 waiting').waitFor();
    assert.equal(await page.getByText(/\d+ selected/).count(), 0, 'no bar before a selection');
    await page.getByRole('checkbox', { name: 'Select Requirement of res-a', exact: true }).check();
    await page.getByRole('checkbox', { name: 'Select Requirement of res-e', exact: true }).check();
    await page.getByText('2 selected', { exact: true }).waitFor();
    await page.getByLabel('Set owner').selectOption('vendor');
    await page.getByText('2 selected', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Mark not applicable', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Save changes', exact: true }).isDisabled(), false);
    await page.getByText(/Unsaved changes/).waitFor();
    for (const n of ['res-a', 'res-e']) assert.equal(await rowOf(n).count(), 0, `${n} left the Open list`);
    await page.getByText('5 of 6 done · 1 blocked · 1 waiting').waitFor();
    await page.getByRole('button', { name: 'Open 1', exact: true }).waitFor();
    assert.equal(await page.getByText(/\d+ selected/).count(), 0, 'selection cleared after Mark not applicable');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByText('Checklist saved.', { exact: true }).waitFor();
    for (const n of ['res-a', 'res-e']) {
      const saved = put.items.find((i: any) => i.id === n);
      assert.equal(saved.status, 'not_applicable', n);
      assert.equal(saved.owner, 'vendor', n);
    }
    assert.equal(put.items.find((i: any) => i.id === 'res-d').status, 'blocked', 'unselected rows untouched');
    await page.goto(`${baseUrl}/checklist-fixture`);
    await page.getByRole('checkbox', { name: 'Select Requirement of res-a', exact: true }).check();
    await page.getByLabel('Set owner').selectOption('team');
    await page.getByLabel('Set owner').selectOption('Not set');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByText('Checklist saved.', { exact: true }).waitFor();
    assert.equal('owner' in put.items.find((i: any) => i.id === 'res-a'), false, 'Not set stores no owner');
    await page.goto(`${baseUrl}/checklist-fixture?viewer`);
    await rowOf('res-a').waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Select Requirement of res-a', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Mark not applicable', exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await cleanup();
  }
});

test('checklist selection, focus, waiting reason and empty groups', async () => {
  const { baseUrl } = await createTestServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
    const cookie = (await fetchJson(baseUrl, '/api/auth/setup', { body: { email: 'check-sel@example.com', name: 'Admin', password: 'password1234', provider: 'demo' } })).cookie!;
    const id = ((await fetchJson(baseUrl, '/api/projects', { cookie, body: { name: 'Checklist Selection' } })).body as any).project.id;
    const row = (n: string, kind: string, extra: object) => ({ id: n, kind, targetId: '', category: 'Cat', resource: 'svc', requirement: `Req ${n}`, evidence: [], status: 'pending', notes: '', ...extra });
    const items: object[] = [
      row('g1', 'build', {}),
      row('g2', 'build', { waitingFor: 'DNS records' }),
      row('g3', 'deployment', { status: 'blocked', owner: 'client' }),
      row('g4', 'recovery', { status: 'approved' }),
    ];
    const bundled = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {ProjectChecklists} from './web/src/pages/hub/ProjectChecklists.jsx'; import './web/src/styles/tokens.css'; import './web/src/styles/base.css'; import './web/src/styles/components.css'; createRoot(document.getElementById('root')).render(<ProjectChecklists projectId=${JSON.stringify(id)} canEdit />);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'checklist-fixture.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const pair = cookie.split(';')[0]; const eq = pair.indexOf('=');
    await context.addCookies([{ name: pair.slice(0, eq), value: pair.slice(eq + 1), url: baseUrl }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(`**/api/projects/${id}/checklists`, async (route) => {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ checklist: { revision: 1, targets: [], items, analysis: [] }, generation: null }) });
    });
    await page.route('**/checklist-fixture*', async (route) => {
      const url = route.request().url();
      if (url.endsWith('.js') || url.endsWith('.css')) {
        const file = bundled.outputFiles.find((f) => f.path.endsWith(url.endsWith('.js') ? '.js' : '.css'))!;
        await route.fulfill({ contentType: url.endsWith('.js') ? 'text/javascript' : 'text/css', body: file.text });
      } else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link rel="stylesheet" href="/checklist-fixture.css"></head><body><div id="root"></div><script src="/checklist-fixture.js"></script></body></html>' });
    });
    await page.goto(`${baseUrl}/checklist-fixture`);
    const chip = (name: string) => page.getByRole('button', { name, exact: true });
    const box = (n: string) => page.getByRole('checkbox', { name: `Select Req ${n}`, exact: true });
    const bar = page.getByText(/\d+ selected/);
    const focusedClass = () => page.evaluate(() => document.activeElement?.className ?? '');
    await chip('Open 3').waitFor();
    // I1: rows sharing a resource still get distinct checkbox names.
    assert.equal(await box('g1').count(), 1);
    assert.equal(await box('g2').count(), 1);
    // m5: a waiting row says why.
    await page.locator('.checklist-item', { hasText: 'Req g2' }).getByText('waiting for DNS records', { exact: true }).waitFor();
    // m7: empty groups are skipped outside Open; Open keeps the done heading.
    await page.getByText('Recovery · done', { exact: true }).waitFor();
    await chip('Blocked 1').click();
    assert.equal(await page.getByText(/^Recovery ·/).count(), 0, 'no empty Recovery group under Blocked');
    assert.equal(await page.getByText(/^Build ·/).count(), 0, 'no empty Build group under Blocked');
    await page.getByText(/^Deployment ·/).waitFor();
    // m3: changing the chip clears the selection.
    await chip('Open 3').click();
    await box('g1').check();
    await bar.waitFor();
    await chip('Blocked 1').click();
    assert.equal(await bar.count(), 0, 'selection cleared on chip change');
    await chip('Open 3').click();
    await box('g1').check();
    await page.locator('select:has(option[value=deployment])').first().selectOption('deployment');
    assert.equal(await bar.count(), 0, 'selection cleared on Checklist change');
    await page.locator('select:has(option[value=deployment])').first().selectOption('all');
    await box('g1').check();
    await page.getByLabel('Provider filter').selectOption('');
    assert.equal(await bar.count(), 0, 'selection cleared on Provider change');
    await page.getByLabel('Provider filter').selectOption('all');
    // m4: Reload clears the selection.
    await box('g1').check();
    await bar.waitFor();
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await chip('Open 3').waitFor();
    assert.equal(await bar.count(), 0, 'selection cleared on Reload');
    // m2: focus lands on the summary when the bar goes away or a pinned row leaves.
    await box('g1').check();
    await page.getByRole('button', { name: 'Mark not applicable', exact: true }).click();
    assert.equal(await bar.count(), 0);
    assert.match(await focusedClass(), /checklist-summary/, 'focus on summary after Mark not applicable');
    const g2 = page.locator('.checklist-item', { hasText: 'Req g2' });
    await g2.getByRole('button', { name: 'Details' }).click();
    await g2.getByLabel('Review status').selectOption('approved');
    await g2.getByRole('button', { name: 'Details' }).click();
    assert.equal(await page.locator('.checklist-item', { hasText: 'Req g2' }).count(), 0);
    assert.match(await focusedClass(), /checklist-summary/, 'focus on summary after a pinned row leaves');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await cleanup();
  }
});
