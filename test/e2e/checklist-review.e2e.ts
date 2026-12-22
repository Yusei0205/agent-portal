import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { e2e, ADMIN, type Api } from './harness.ts';

const NOTES = 'Smoke tests and rollback plan checked on staging.';

async function newProject(api: Api, name: string): Promise<string> {
  const created = await api.post('/api/projects', { name, description: 'Checklist review E2E' });
  assert.equal(created.status, 201);
  return created.body.project.id;
}

async function openChecklists(p: Page, id: string): Promise<void> {
  await p.goto(`/#/p/${id}/setup/checklists`);
  await p.getByRole('heading', { name: 'Deployment & security' }).waitFor();
}

function item(id: string, requirement: string, extra: Record<string, unknown> = {}) {
  return { id, kind: 'deployment', targetId: '', category: 'Custom', resource: 'Release', requirement, evidence: [], status: 'pending', notes: '', ...extra };
}

e2e('checklist approval and notes survive a reload', async ({ api, page, artifacts }) => {
  const id = await newProject(api, 'Checklist review');
  const me = (await api.get('/api/auth/state')).body.user;
  assert.equal(me.name, ADMIN.name);

  const p = await page();
  await openChecklists(p, id);
  await p.getByRole('button', { name: 'Add requirement' }).click();
  const row = p.locator('fieldset.checklist-form');
  await row.waitFor();
  assert.equal(await row.count(), 1);
  await row.getByLabel('Configuration / review requirement').fill('Release verification');
  await row.getByLabel('Review status').selectOption('approved');
  await row.getByLabel('Review notes').fill(NOTES);
  artifacts.note('The page refuses approval without supported evidence or a sign-off, so the admin signs the row off as part of approving it.');
  await row.getByLabel('Sign-off statement').fill('Reviewed by the release owner.');
  await row.getByRole('button', { name: 'Sign off' }).click();
  await p.getByRole('button', { name: 'Save changes' }).click();
  await p.getByRole('status').filter({ hasText: 'Checklist saved.' }).waitFor();
  await artifacts.screenshot(p, 'saved');

  await p.reload();
  await p.getByRole('heading', { name: 'Deployment & security' }).waitFor();
  artifacts.note('The page opens on Open items and one-line rows: the approved row is under All, and Details opens its form.');
  await p.getByRole('button', { name: /^All \d+$/ }).click();
  await p.getByRole('button', { name: 'Details', exact: true }).click();
  const reloaded = p.locator('fieldset.checklist-form');
  await reloaded.first().waitFor();
  await artifacts.screenshot(p, 'after reload');

  const read = await api.get(`/api/projects/${id}/checklists`);
  assert.equal(read.status, 200);
  const items = read.body.checklist.items;
  assert.equal(items.length, 1);
  assert.equal(items[0].requirement, 'Release verification');
  assert.equal(items[0].status, 'approved');
  assert.equal(items[0].notes, NOTES);
  assert.ok([me.id, me.name].includes(items[0].reviewedBy), `reviewer over the API is ${items[0].reviewedBy}, not the admin`);
  artifacts.golden('checklist', read.body.checklist);

  assert.equal(await reloaded.count(), 1);
  assert.equal(await reloaded.getByLabel('Configuration / review requirement').inputValue(), 'Release verification');
  assert.equal(await reloaded.getByLabel('Review status').inputValue(), 'approved');
  assert.equal(await reloaded.getByLabel('Review notes').inputValue(), NOTES);
  const reviewed = (await reloaded.getByText(/^Last reviewed /).textContent()) ?? '';
  assert.match(reviewed, new RegExp(`by ${ADMIN.name}$`), `the row shows "${reviewed}" instead of the admin's name`);
});

e2e('checklist is closed to someone not signed in', async ({ api, anonymous, artifacts }) => {
  const id = await newProject(api, 'Checklist access');
  const saved = await api.put(`/api/projects/${id}/checklists`, { revision: 0, targets: [], items: [item('release-verification', 'Release verification', { notes: 'admin notes' })] });
  assert.equal(saved.status, 200);

  const guest = anonymous();
  const read = await guest.get(`/api/projects/${id}/checklists`);
  assert.equal(read.status, 401);
  assert.equal(JSON.stringify(read.body).includes('admin notes'), false);
  const exported = await guest.get(`/api/projects/${id}/checklists/export?format=json`);
  assert.equal(exported.status, 401);
  const write = await guest.put(`/api/projects/${id}/checklists`, { revision: 1, targets: [], items: [item('release-verification', 'Release verification', { notes: 'changed by a stranger' })] });
  assert.equal(write.status, 401);

  const after = await api.get(`/api/projects/${id}/checklists`);
  assert.equal(after.body.checklist.revision, 1);
  assert.equal(after.body.checklist.items[0].notes, 'admin notes');
  artifacts.golden('checklist after anonymous attempts', after.body.checklist);
});

e2e('stale checklist saves answer a conflict instead of overwriting', async ({ api, page, artifacts }) => {
  const id = await newProject(api, 'Checklist conflict');

  const first = await api.put(`/api/projects/${id}/checklists`, { revision: 0, targets: [], items: [item('first-save', 'First save')] });
  assert.equal(first.status, 200);
  assert.equal(first.body.checklist.revision, 1);
  const stale = await api.put(`/api/projects/${id}/checklists`, { revision: 0, targets: [], items: [item('stale-save', 'Stale save')] });
  assert.equal(stale.status, 409);
  assert.ok(stale.body.error);

  const a = await page();
  const b = await page();
  await openChecklists(a, id);
  await openChecklists(b, id);
  await a.getByRole('button', { name: 'Add requirement' }).click();
  await a.locator('fieldset.checklist-form').last().getByLabel('Configuration / review requirement').fill('Saved in tab A');
  await a.getByRole('button', { name: 'Save changes' }).click();
  await a.getByRole('status').filter({ hasText: 'Checklist saved.' }).waitFor();

  await b.getByRole('button', { name: 'Add requirement' }).click();
  await b.locator('fieldset.checklist-form').last().getByLabel('Configuration / review requirement').fill('Saved in tab B');
  await b.getByRole('button', { name: 'Save changes' }).click();
  const alert = b.getByRole('alert');
  await alert.waitFor();
  assert.match((await alert.textContent()) ?? '', /reload/i);
  await artifacts.screenshot(b, 'tab B conflict');

  const read = await api.get(`/api/projects/${id}/checklists`);
  const requirements = read.body.checklist.items.map((i: { requirement: string }) => i.requirement);
  assert.deepEqual(requirements, ['First save', 'Saved in tab A']);
  assert.equal(read.body.checklist.revision, 2);
  artifacts.golden('checklist after conflict', read.body.checklist);
});
