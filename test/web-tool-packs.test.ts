/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('tool packs never label failed, disconnected or rejected installs as successful', async () => {
  const bundled = await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import Secrets from './web/src/pages/settings/Secrets.jsx';createRoot(document.getElementById('root')).render(<Secrets/>);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'a.js', jsx: 'automatic' });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const page = await browser.newPage();
    let rejectInstall = false;
    let manualKiro = false;
    let refreshes = 0;
    await page.addInitScript(`
      window.__streams = [];
      window.EventSource = class extends EventTarget {
        constructor(url) { super(); this.url = url; window.__streams.push(this); }
        close() { this.closed = true; }
      };
      window.__installEvent = (type, data) => {
        const stream = window.__streams.at(-1);
        if(type === 'error') stream.onerror();
        else if(type === 'message') stream.onmessage({data: JSON.stringify(data)});
        else stream.dispatchEvent(new MessageEvent(type, {data: JSON.stringify(data)}));
      };
    `);
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.includes('/api/settings/packs')) {
        if (route.request().method() === 'POST') return route.fulfill({ status: rejectInstall ? 500 : 200, json: rejectInstall ? { error: 'Installer could not start' } : { job: { status: 'pending' } } });
        if (url.includes('refresh=1')) refreshes++;
        return route.fulfill({ json: { packs: [
          { id: 'uv', name: 'uv / uvx', status: 'not-available', installable: true },
          { id: 'kiro', name: 'Kiro CLI', status: 'not-available', installable: !manualKiro, detail: 'Requires kiro-cli on the server PATH. The desktop editor is a separate app.' },
        ] } });
      }
      if (url.endsWith('/a.js')) return route.fulfill({ contentType: 'text/javascript', body: bundled.outputFiles[0].text });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div><script type="module" src="/a.js"></script>' });
    });
    const start = async () => {
      const count = await page.evaluate(() => (window as any).__streams.length);
      await page.getByRole('button', { name: 'Install uv / uvx', exact: true }).click();
      await page.waitForFunction((n) => (window as any).__streams.length > n, count);
    };
    const send = (type: string, data?: any) => page.evaluate(({ type, data }) => (window as any).__installEvent(type, data), { type, data });
    await page.goto('http://localhost:4173/');
    await start();
    await send('message', 'Error: installation failed');
    await send('result', { status: 'failed', error: 'installation failed' });
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /Installation failed/);
    assert.equal(await page.locator('.success-note').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Install uv / uvx', exact: true }).isEnabled(), true, 'failed installs must allow retry');
    assert.ok(await page.evaluate(() => (window as any).__streams.at(-1).closed));

    await start();
    await send('error');
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /before an install result was confirmed/);
    assert.equal(await page.locator('.success-note').count(), 0);

    await start();
    await send('message', '\x00done');
    await page.getByRole('alert').waitFor();
    assert.equal(await page.locator('.success-note').count(), 0, 'old stream-end markers do not prove success');

    await start();
    await send('result', { status: 'done', error: null });
    await page.locator('.success-note').waitFor();
    assert.match(await page.locator('.success-note').innerText(), /Installed successfully/);
    assert.equal(await page.getByRole('alert').count(), 0);

    rejectInstall = true;
    await page.getByRole('button', { name: 'Install uv / uvx', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /Installation failed/);
    assert.equal(await page.locator('.success-note').count(), 0);

    manualKiro = true;
    await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
    await page.getByText('Requires kiro-cli on the server PATH.', { exact: false }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Install Kiro CLI', exact: true }).count(), 0);
    assert.ok(refreshes >= 5, 'status reloads bypass the detection cache after installs and manual refresh');
  } finally { await browser.close(); }
});

test('an admin allows or stops free-form video scripts from the Video renderer row', async () => {
  const bundled = await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import Secrets from './web/src/pages/settings/Secrets.jsx';createRoot(document.getElementById('root')).render(<Secrets/>);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, outfile: 'a.js', jsx: 'automatic' });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const page = await browser.newPage();
    const puts: unknown[] = [];
    let refuse = false;
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/api/settings/packs/video/freeform')) {
        puts.push(route.request().postDataJSON());
        return route.fulfill(refuse ? { status: 403, json: { error: 'Admin access required' } } : { json: { freeform: true } });
      }
      if (url.includes('/api/settings/packs')) return route.fulfill({ json: { packs: [
        { id: 'video', name: 'Video renderer', status: 'available', installable: true, detail: 'Ready on Apple M4.', freeform: false },
      ] } });
      if (url.endsWith('/a.js')) return route.fulfill({ contentType: 'text/javascript', body: bundled.outputFiles[0].text });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div><script type="module" src="/a.js"></script>' });
    });
    await page.goto('http://portal.test/');
    const box = page.getByLabel(/Allow free-form scripts \(admins only\)/);
    await box.waitFor();
    assert.equal(await box.isChecked(), false, 'off on a new portal');
    // The box follows the server's answer, so it changes only after the save.
    await box.click();
    await page.waitForFunction(() => (document.querySelector('input[type=checkbox]') as HTMLInputElement).checked);
    assert.deepEqual(puts, [{ enabled: true }]);
    refuse = true;
    await box.click();
    await page.getByText('Admin access required').waitFor();
    assert.equal(await box.isChecked(), true, 'a refused change leaves it as it was');
  } finally { await browser.close(); }
});
