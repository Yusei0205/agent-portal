/// <reference lib="dom" />
// test/e2e/briefs/repository-rules-and-roles.md, "pages a viewer cannot change": no change button and one line saying
// why for a viewer, the button for an editor, and what is there can still be opened and downloaded.
import assert from 'node:assert/strict';
import { after } from 'node:test';
import fs from 'node:fs';
import type { Page } from 'playwright';
import { e2e } from './harness.ts';
import { addRepo, bareRepo, claudeStandIn, newProject, open, person, setupAnthropic, until } from './support.ts';

// the demo agent writes no document, so a stand-in for the model writes one for the viewer to download
const mock = await claudeStandIn();
after(() => mock.close());

const WHY = 'You can read this project. Editors and owners can make changes.';

e2e('viewer buttons: eight project pages, as a viewer and as an editor', async (portal) => {
  const { api } = portal;
  await setupAnthropic(portal);
  assert.equal((await api.post('/api/credentials', { engine: 'claude-code', mode: 'api_key', secret: 'fake-key', isDefault: true })).status, 201);
  const pid = await newProject(api, 'Buttons');
  const P = `/api/projects/${pid}`;
  const upload = async (url: string, name: string, fields: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', new Blob(['# Release notes\n'], { type: 'text/markdown' }), name);
    const r = await fetch(`${portal.base}${P}/${url}`, { method: 'POST', headers: { cookie: api.cookieHeader(), 'x-requested-with': 'agent-portal' }, body: form });
    assert.ok(r.ok, `${url}: ${r.status} ${await r.text()}`);
  };
  await upload('vault/upload', 'vault-notes.md', { scope: 'project' });
  await upload('knowledge/upload', 'knowledge-notes.md');
  const made = async (url: string, body: object) => {
    const r = await api.post(`${P}/${url}`, body);
    assert.ok(r.status < 300, `${url}: ${r.status} ${r.body.error}`);
    return r.body;
  };
  const repoId = await addRepo(api, pid, 'app', bareRepo());
  await made('automations', { name: 'Release flow' });
  await made('tests', { name: 'Smoke tests', appUrl: 'https://app.example.invalid' });
  const command = "printf '# Restart steps\\n' > document.md";
  mock.setScript([{ tool: 'Bash', input: { command, description: command } }, { text: 'Done.' }]);
  const doc = (await made('generated-docs', { name: 'Runbook', docType: 'runbook', trustAllTools: true })).doc;
  await until('the document to be written', async () => (await api.get(`${P}/generated-docs/${doc.id}`)).body.doc.status === 'ready', 60_000);
  await made('reviews', { repoId, baseRef: 'main', headRef: 'main' });
  const viewer = await person(portal, 'Vi Viewer', pid, 'viewer');
  const editor = await person(portal, 'Ed Editor', pid, 'editor');

  const download = async (p: Page, click: () => Promise<void>) => {
    const [file] = await Promise.all([p.waitForEvent('download'), click()]);
    assert.ok(fs.statSync((await file.path())!).size > 0, `${file.suggestedFilename()} is empty`);
  };
  // [page, its main button, what must be on it, what a viewer can still do]
  const pages: [string, RegExp, string, ((p: Page) => Promise<void>)?][] = [
    ['reviews/code', /New review/, 'main', async (p) => { await p.getByRole('main').getByText(/main/).first().click(); }],
    ['vault', /^\s*Upload file\s*$/, 'vault-notes.md', (p) => download(p, () => p.getByRole('button', { name: 'Download vault-notes.md' }).or(p.getByRole('link', { name: 'Download vault-notes.md' })).first().click())],
    ['automations', /^\s*New workflow\s*$/, 'Release flow', async (p) => { await p.getByRole('row').filter({ hasText: 'Release flow' }).getByRole('button', { name: 'Open' }).click(); await p.getByRole('button', { name: 'Version history' }).waitFor(); }],
    ['loop-specs', /^\s*Add spec\s*$/, 'Loop specs'],
    ['tests', /^\s*New test project\s*$/, 'Smoke tests', async (p) => { await p.getByText('Smoke tests').first().click(); }],
    ['create/documents', /^\s*New document\s*$/, 'Runbook', (p) => download(p, () => p.getByText('Download MD').first().click())],
    ['knowledge', /^\s*Upload document\s*$/, 'knowledge-notes.md'],
    ['autofix', /^\s*Add\s*$/, 'Protected paths'],
  ];
  const button = (p: Page, name: RegExp) => p.getByRole('main').locator('button:visible, label.btn:visible, a.btn:visible').filter({ hasText: name });

  const wrong: string[] = [];
  const e = await open(portal, '', editor);
  for (const [page, name, there] of pages) {
    await e.goto(`/#/p/${pid}/${page}`);
    await e.getByRole('main').getByText(there === 'main' ? /main/ : there).first().waitFor();
    await button(e, name).first().waitFor({ timeout: 8000 }).catch(() => wrong.push(`editor ${page}: no ${name}`));
    if (await e.getByText(WHY).count()) wrong.push(`editor ${page}: told it can only read`);
  }
  await portal.artifacts.screenshot(e, 'editor');
  await e.goto('about:blank');

  const v = await open(portal, '', viewer);
  for (const [page, name, there, use] of pages) {
    await v.goto(`/#/p/${pid}/${page}`);
    await v.getByRole('main').getByText(there === 'main' ? /main/ : there).first().waitFor();
    await v.getByText(WHY).first().waitFor({ timeout: 8000 }).catch(() => {});
    const said = await v.getByText(WHY).count();
    if (said !== 1) wrong.push(`viewer ${page}: the explanation shows ${said} times`);
    if (await button(v, name).count()) wrong.push(`viewer ${page}: has ${name}`);
    await portal.artifacts.screenshot(v, `viewer ${page}`);
    await use?.(v).catch((err) => wrong.push(`viewer ${page}: cannot open or download: ${String(err.message).split('\n')[0]}`));
  }
  assert.deepEqual(wrong, []);
}, { timeout: 200_000, fresh: true });
