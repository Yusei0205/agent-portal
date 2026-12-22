/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'esbuild';

test('create a blank private repository and initialize it from its card', async () => {
  const bundle = await build({
    stdin: { contents: `
      import { createRoot } from 'react-dom/client';
      import { Repositories } from './web/src/pages/hub/Repositories.jsx';
      import { useRoute } from './web/src/lib/router.js';
      import './web/src/styles/tokens.css';
      import './web/src/styles/base.css';
      import './web/src/styles/components.css';
      import './web/src/styles/connections.css';
      import './web/src/styles/module-layout.css';
      function Page() { return <Repositories projectId="p" selectedId={useRoute().rest[1]} />; }
      createRoot(document.getElementById('root')).render(<Page />);
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, outfile: 'app.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    page.setDefaultTimeout(8000);
    const calls: unknown[] = [];
    const repo = { name: 'sample', id: 'r', provider: 'github', default_branch: 'main',
      url: 'https://github.com/example/sample.git', status: 'error', last_error: 'This repository is empty.' };
    let ready = false;
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
      if (path.startsWith('/app.')) return route.fulfill({ contentType: path.endsWith('css') ? 'text/css' : 'text/javascript',
        body: bundle.outputFiles.find(f => f.path.endsWith(path.slice(1)))!.text });
      if (route.request().method() === 'POST') calls.push([path, route.request().postDataJSON()]);
      if (path === '/api/git-connections') return route.fulfill({ json: { connections: [{ id: 'g', provider: 'github', name: 'Personal' }] } });
      if (path.endsWith('/repos/github')) return route.fulfill({ json: { repo } });
      if (path.endsWith('/initialize')) {
        ready = true;
        return route.fulfill({ json: { branch: 'trunk' } });
      }
      if (path.endsWith('/workspaces')) return route.fulfill({ json: { workspaces: [] } });
      return route.fulfill({ json: { repos: ready ? [{ ...repo, status: 'ready', last_error: null, default_branch: 'trunk' }] : [] } });
    });
    await page.goto('http://portal.test/#/p/p/settings/repositories');
    await page.getByRole('button', { name: 'Add repositories' }).click();
    await page.getByRole('tab', { name: 'Create repository' }).click();
    await page.getByLabel('Repository name').fill('sample');
    assert.ok(await page.getByLabel('Initialize with README.md').isChecked());
    assert.ok(await page.locator('.modal').evaluate(el => el.scrollWidth <= el.clientWidth));
    if (process.env.REPO_SETUP_SCREENSHOT) await page.screenshot({ path: process.env.REPO_SETUP_SCREENSHOT });
    await page.getByLabel('Initialize with README.md').uncheck();
    await page.getByRole('button', { name: 'Create & connect' }).click();
    // At 390 px the details open once the row is chosen, take the focus and put the repository in the address.
    await page.getByRole('button', { name: /sample/ }).click();
    const details = page.getByRole('region', { name: 'sample' });
    assert.ok(await details.evaluate(el => el === document.activeElement));
    assert.equal(new URL(page.url()).hash, '#/p/p/settings/repositories/r');
    await page.getByLabel('Initial branch').fill('trunk');
    await page.getByRole('button', { name: 'Initialize repository' }).click();
    await details.getByText('ready', { exact: true }).waitFor();
    assert.deepEqual(calls, [
      ['/api/projects/p/repos/github', { connectionId: 'g', name: 'sample', organization: '', branch: 'main', visibility: 'private', readme: false }],
      ['/api/projects/p/repos/r/initialize', { branch: 'trunk' }],
    ]);
  } finally { await browser.close(); }
});
