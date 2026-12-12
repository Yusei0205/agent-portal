/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('visual tutorial: practice controls, navigation, saved progress, references and mobile layout', async () => {
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
    import {Help} from './web/src/pages/Help.jsx'; import {useRoute} from './web/src/lib/router.js';
    import './web/src/styles.css'; import {applyTheme} from './web/src/lib/theme.js'; applyTheme();
    function App(){const route=useRoute();return <Help route={route} projectId={new URLSearchParams(location.search).get('project')||''}/>}
    createRoot(document.getElementById('root')).render(<App/>);`;
  const bundled = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true,
    write: false, outfile: 'a.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl' } });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', async (route) => {
      const u = route.request().url();
      if (u.endsWith('/a.js') || u.endsWith('/a.css')) {
        const css = u.endsWith('.css');
        return route.fulfill({ contentType: css ? 'text/css' : 'text/javascript', body: bundled.outputFiles.find((f) => f.path.endsWith(css ? '.css' : '.js'))!.text });
      }
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link rel="stylesheet" href="/a.css"></head><body><div id="root"></div><script type="module" src="/a.js"></script></body></html>' });
    });
    await page.goto('http://localhost:4173/?project=demo%20project#/help/portal-tutorial');
    const tutorial = page.getByRole('region', { name: 'Interactive portal tutorial' });
    await tutorial.waitFor();
    assert.equal(await page.locator('.tutorial-lessons button').count(), 10);
    assert.equal(await page.locator('.help-topic').count(), 0, 'the long reference is not dumped below the lesson');
    assert.equal(await page.locator('.tutorial-result').count(), 0);
    await page.getByRole('button', { name: 'Explore Project picker', exact: true }).click();
    assert.match(await page.locator('.tutorial-result').innerText(), /switch projects/);
    assert.equal(await page.getByRole('button', { name: 'Back', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Next step', exact: true }).click();
    assert.match(await page.locator('.tutorial-instruction h3').innerText(), /Choose a project/);
    await page.getByRole('button', { name: 'Next step', exact: true }).click();
    await page.getByRole('button', { name: 'Finish lesson & continue', exact: true }).click();
    assert.match(await page.locator('#tutorial-title').innerText(), /Connect your tools/);
    assert.equal(await page.getByRole('progressbar', { name: 'Tutorial progress' }).getAttribute('value'), '1');
    await page.reload();
    await tutorial.waitFor();
    assert.match(await page.locator('#tutorial-title').innerText(), /Connect your tools/);
    assert.equal(await page.getByRole('progressbar', { name: 'Tutorial progress' }).getAttribute('value'), '1');
    await page.locator('.tutorial-lessons button').filter({ hasText: 'Start a session' }).click();
    assert.equal(await page.getByRole('link', { name: 'Try in the portal' }).getAttribute('href'), '#/p/demo%20project/sessions');
    await page.getByText('Need more detail?', { exact: true }).click();
    await page.getByRole('navigation', { name: 'Lesson reference' }).getByRole('link', { name: 'Sessions', exact: true }).click();
    await page.locator('#help-sessions').waitFor();
    assert.equal(await page.locator('.help-topic').count(), 1, 'reference opens one topic at a time');
    await page.getByLabel('Search help', { exact: true }).fill('zzz-no-such-thing');
    await page.locator('.help-empty').waitFor();
    await page.getByRole('link', { name: 'Start the portal tutorial', exact: true }).click();
    await tutorial.waitFor();
    assert.equal(await page.getByLabel('Search help', { exact: true }).inputValue(), '');

    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no mobile horizontal overflow');
    await page.getByRole('button', { name: 'Explore Goal', exact: true }).click();
    assert.match(await page.locator('.tutorial-result').innerText(), /email validation/);
    if (process.env.PORTAL_TUTORIAL_SCREENSHOT) await page.screenshot({ path: `${process.env.PORTAL_TUTORIAL_SCREENSHOT}-mobile.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    if (process.env.PORTAL_TUTORIAL_SCREENSHOT) await page.screenshot({ path: `${process.env.PORTAL_TUTORIAL_SCREENSHOT}-desktop.png`, fullPage: true });

    for (let i = 0; i < 10; i++) {
      await page.locator('.tutorial-lessons button').nth(i).click();
      await page.locator('.tutorial-step-tabs button').last().click();
      await page.getByRole('button', { name: i === 9 ? 'Finish tutorial' : 'Finish lesson & continue', exact: true }).click();
    }
    await page.locator('.tutorial-finish').waitFor();
    assert.equal(await page.getByRole('progressbar', { name: 'Tutorial progress' }).getAttribute('value'), '10');
    await page.getByRole('button', { name: 'Reset progress', exact: true }).click();
    assert.equal(await page.getByRole('progressbar', { name: 'Tutorial progress' }).getAttribute('value'), '0');

    await page.goto('http://localhost:4173/#/help/portal-tutorial');
    await tutorial.waitFor();
    await page.locator('.tutorial-lessons button').filter({ hasText: 'Start a session' }).click();
    assert.equal(await page.getByRole('link', { name: 'Try in the portal' }).count(), 0, 'project actions need a selected project');
    await page.evaluate(() => localStorage.setItem('kyuubit-portal-tutorial-v1', '{broken'));
    await page.reload();
    await tutorial.waitFor();
    assert.match(await page.locator('#tutorial-title').innerText(), /Find your project/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
