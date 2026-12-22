/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'esbuild';

async function render(component: string, routes: Record<string, object>, hash = '') {
  const bundle = await build({
    stdin: { contents: `
      import { createRoot } from 'react-dom/client';
      ${component === 'wizard'
        ? "import SetupWizard from './web/src/pages/setup/SetupWizard.jsx'; createRoot(document.getElementById('root')).render(<SetupWizard onDone={() => { window.__done = true; }} />);"
        : "import Settings from './web/src/pages/settings/Settings.jsx'; createRoot(document.getElementById('root')).render(<Settings user={{ is_admin: true }} />);"}
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, outfile: 'app.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const posts: { path: string; body: any }[] = [];
  await page.route('**/*', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/app.js"></script>' });
    if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
    if (req.method() === 'POST') { posts.push({ path, body: req.postDataJSON() }); return route.fulfill({ json: { ok: true } }); }
    return routes[path] ? route.fulfill({ json: routes[path] }) : route.fulfill({ status: 404, json: { error: 'none' } });
  });
  await page.goto('http://localhost/' + hash);
  return { browser, page, posts };
}

test('local wizard shows Deploy, Account, Confirm and no Provider step', async () => {
  const { browser, page } = await render('wizard', { '/api/auth/detect-platform': { platform: 'local' } });
  try {
    await page.getByRole('button', { name: /local/i }).first().click();
    const nav = page.getByRole('navigation', { name: 'Setup progress' });
    await nav.getByText('Account').waitFor();
    assert.deepEqual((await nav.innerText()).split('\n').map((t) => t.trim()).filter(Boolean), ['Deploy', 'Account', 'Confirm']);
  } finally { await browser.close(); }
});

test('Finish setup posts no provider fields and lands on Settings › Model provider', async () => {
  const { browser, page, posts } = await render('wizard', { '/api/auth/detect-platform': { platform: 'local' } });
  try {
    await page.getByRole('button', { name: /local/i }).first().click();
    await page.getByLabel('Your name').fill('Ada Admin');
    await page.getByLabel('Email').fill('ada@example.com');
    await page.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
    await page.getByLabel('Confirm password').fill('correct-horse-battery');
    await page.getByRole('button', { name: /continue|next/i }).click();
    await page.getByText("Next you'll choose how agents run under Settings › Model provider. Demo mode is on until then.").waitFor();
    await page.getByRole('button', { name: 'Finish setup' }).click();
    await page.waitForFunction(() => (window as any).__done === true);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].path, '/api/auth/setup');
    for (const k of ['provider', 'apiKey', 'region', 'authMethod']) assert.ok(!(k in posts[0].body), k);
    assert.equal(await page.evaluate(() => window.location.hash), '#/settings?tab=provider&welcome=1');
  } finally { await browser.close(); }
});

const note = 'Setup is done. Choose how agents run: pick an engine below and sign in. Until then the portal runs in Demo mode.';
const settingsRoutes = { '/api/settings': { provider: { mode: 'demo' } } };

test('Settings shows the welcome note only with welcome=1', async () => {
  for (const [hash, expected] of [['#/settings?tab=provider&welcome=1', 1], ['#/settings?tab=provider', 0]] as const) {
    const { browser, page } = await render('settings', settingsRoutes, hash);
    try {
      await page.getByRole('tab', { name: 'Portal AI provider' }).waitFor();
      assert.equal(await page.getByRole('status').filter({ hasText: note }).count(), expected, hash);
    } finally { await browser.close(); }
  }
});
