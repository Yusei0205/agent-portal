/**
 * Simple / Advanced interface level (web/src/lib/uiLevel.js) and the rail tags
 * that use it (web/src/components/Rail.jsx).
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
// @ts-expect-error plain JS module shared with the browser
import * as ui from '../web/src/lib/uiLevel.js';

// Minimal browser globals: localStorage, document with an <html> element and events.
const store = new Map<string, string>();
const attrs = new Map<string, string>();
const events: string[] = [];
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};
(globalThis as any).document = {
  documentElement: { setAttribute: (k: string, v: string) => { attrs.set(k, v); } },
  dispatchEvent: (e: { type: string }) => { events.push(e.type); return true; },
};
if (typeof (globalThis as any).CustomEvent === 'undefined') {
  (globalThis as any).CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
}


describe('UI level', () => {
  beforeEach(() => { store.clear(); attrs.clear(); events.length = 0; });

  it('defaults to simple when nothing is saved', () => {
    assert.equal(ui.getUiLevel(), 'simple');
  });

  it('ignores an unknown saved value', () => {
    store.set(ui.LS_UI_LEVEL, 'expert');
    assert.equal(ui.getUiLevel(), 'simple');
  });

  it('saves, mirrors on <html data-ui-level> and announces a change', () => {
    ui.setUiLevel('advanced');
    assert.equal(store.get(ui.LS_UI_LEVEL), 'advanced');
    assert.equal(attrs.get('data-ui-level'), 'advanced');
    assert.deepEqual(events, [ui.UI_LEVEL_EVENT]);
    assert.equal(ui.getUiLevel(), 'advanced');
    ui.setUiLevel('anything-else');
    assert.equal(ui.getUiLevel(), 'simple');
  });

  it('never uses data-mode, which is the colour mode', () => {
    ui.applyUiLevel('advanced');
    assert.equal(attrs.has('data-mode'), false);
  });

  it('keeps core pages out of the advanced list', () => {
    for (const core of ['dashboard', 'inbox', 'sessions', 'automations', 'reviews', 'knowledge', 'create', 'vault', 'setup', 'settings', 'help', 'projects', 'account']) {
      assert.equal(ui.isAdvancedTab(core), false, `${core} should be core`);
    }
    for (const adv of ['usage', 'workspaces', 'tests', 'tickets', 'mail', 'connect', 'config', 'users', 'agentcore', 'api', 'feedback', 'academy', 'loop-specs']) {
      assert.equal(ui.isAdvancedTab(adv), true, `${adv} should be advanced`);
    }
  });

  it('the navigation exposes advanced destinations only in Advanced mode', async () => {
    const bundle = await build({
      stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
        import { createRoot } from 'react-dom/client';
        import { Rail } from './web/src/components/Rail.jsx';
        createRoot(document.getElementById('root')).render(
          <Rail route={{tab:'dashboard', projectId:'demo'}} user={{is_admin:true}}
            projects={[{id:'demo',name:'Demo'}]} collapsed={false} />
        );
      ` },
      bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    });
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.fulfill({contentType:'text/html', body:'<div id="root"></div>'}));
      await page.goto('http://portal.test/');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const nav = page.getByRole('navigation', { name: 'Main' });
      await nav.waitFor();
      const destinations = ['Usage', 'Workspaces', 'Tests', 'Tickets', 'Mail', 'Connections',
        'Agent setup', 'Users', 'AgentCore', 'API access', 'Feedback'];
      for (const mode of ['Simple', 'Advanced', 'Simple']) {
        await page.getByRole('button', { name: mode, exact: true }).click();
        const closed = nav.getByRole('button', { expanded: false });
        for (let count = await closed.count(); count > 0; count--) await closed.first().click();
        const links = await nav.getByRole('link').evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
        assert.ok(links.includes('Sessions'), 'Sessions stays available in both modes');
        for (const label of destinations) {
          assert.equal(links.includes(label), mode === 'Advanced', mode + ' navigation: ' + label);
        }
      }
    } finally { await browser.close(); }
  });
});
