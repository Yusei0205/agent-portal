import assert from 'node:assert/strict';
import { e2e, ADMIN } from './harness.ts';

const NAME = 'Refund service';
const DESCRIPTION = 'Handles customer refunds end to end.';

e2e('sign in, create a project, open it and sign out', async ({ api, page, artifacts }) => {
  const p = await page();
  await p.context().clearCookies();
  await p.goto('/');
  const email = p.getByLabel('Email');
  await email.waitFor();

  await email.fill(ADMIN.email);
  await p.getByLabel('Password', { exact: true }).fill('not-the-password');
  await p.getByRole('button', { name: 'Sign in' }).click();
  const alert = p.getByRole('alert');
  await alert.waitFor();
  assert.match((await alert.textContent()) ?? '', /email or password/i);
  assert.equal(await p.getByRole('button', { name: 'Forgot password?' }).isVisible(), true);
  assert.equal((await p.request.get('/api/projects')).status(), 401);
  await artifacts.screenshot(p, 'wrong password');

  await p.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await p.getByRole('button', { name: 'Sign in' }).click();
  await email.waitFor({ state: 'detached' });

  await p.goto('/#/projects');
  await p.getByRole('button', { name: /New project/ }).first().click();
  await p.waitForURL(/#\/projects\/new$/);
  const nameBox = p.getByLabel('Name', { exact: true });
  const create = p.getByRole('button', { name: 'Create project' });
  await create.click();
  assert.equal(await p.getByRole('alert').textContent(), 'Name is required');
  await p.reload(); // drops the message left by the empty press
  await nameBox.waitFor();
  assert.equal(await p.getByRole('alert').count(), 0);
  await nameBox.fill('   ');
  await create.click();
  assert.equal(await p.getByRole('alert').textContent(), 'Name is required');
  await artifacts.screenshot(p, 'empty name refused');
  assert.deepEqual((await api.get('/api/projects')).body.projects, []);
  await nameBox.fill(NAME);
  await p.getByText('More options: Description').click();
  await p.getByLabel('Description').fill(DESCRIPTION);
  await create.click();
  await p.getByRole('heading', { level: 1, name: 'Choose repositories' }).waitFor();
  await p.getByRole('button', { name: 'Skip for now' }).click();
  await p.waitForURL(/#\/p\/[^/]+\/overview$/);
  await p.getByRole('heading', { level: 1, name: NAME }).waitFor();

  const listed = await api.get('/api/projects');
  assert.equal(listed.status, 200);
  assert.equal(listed.body.projects.length, 1);
  const project = listed.body.projects[0];
  assert.equal(project.name, NAME);
  assert.equal(project.description, DESCRIPTION);

  await p.goto('/#/projects');
  const card = p.getByRole('button', { name: `Open project ${NAME}` });
  await card.waitFor();
  assert.match((await card.textContent()) ?? '', new RegExp(DESCRIPTION));
  await artifacts.screenshot(p, 'project list');
  await card.click();
  await p.waitForURL(new RegExp(`#/p/${project.id}/overview$`));
  await p.getByText(NAME).first().waitFor();
  await p.waitForTimeout(1000);
  const opened = await api.get(`/api/projects/${project.id}`);
  assert.equal(opened.status, 200);
  await artifacts.screenshot(p, 'project opened');

  await p.getByRole('button', { name: 'Sign out' }).first().click();
  await p.getByLabel('Email').waitFor();
  await artifacts.screenshot(p, 'signed out');
  const after = await p.request.get('/api/projects');
  assert.equal(after.status(), 401);
  assert.equal((await after.text()).includes(NAME), false);
  await p.goto('/#/projects');
  await p.getByLabel('Email').waitFor();

  artifacts.golden('projects', listed.body.projects.map((x: Record<string, unknown>) => ({ name: x.name, description: x.description, slug: x.slug, archived: x.archived })));
});

e2e('a wrong password does not sign in', async ({ anonymous, artifacts }) => {
  const guest = anonymous();
  const wrong = await guest.post('/api/auth/login', { email: ADMIN.email, password: 'not-the-password' });
  assert.equal(wrong.status, 401);
  assert.match(wrong.body.error, /email or password/i);
  const unknown = await guest.post('/api/auth/login', { email: 'nobody@e2e.local', password: ADMIN.password });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error, wrong.body.error);

  const state = await guest.get('/api/auth/state');
  assert.equal(state.body.loggedIn, false);
  assert.equal((await guest.get('/api/projects')).status, 401);

  const right = await guest.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
  assert.equal(right.status, 200);
  assert.equal((await guest.get('/api/projects')).status, 200);
  const out = await guest.post('/api/auth/logout');
  assert.equal(out.status, 200);
  assert.equal((await guest.get('/api/projects')).status, 401);
  artifacts.golden('login answers', { wrong: wrong.body, unknown: unknown.body, right: right.body });
});

e2e('someone not signed in cannot list or create projects', async ({ api, anonymous, artifacts }) => {
  const created = await api.post('/api/projects', { name: 'Private', description: 'Admin only' });
  assert.equal(created.status, 201);

  const guest = anonymous();
  const list = await guest.get('/api/projects');
  assert.equal(list.status, 401);
  assert.equal(JSON.stringify(list.body).includes('Private'), false);
  const open = await guest.get(`/api/projects/${created.body.project.id}`);
  assert.equal(open.status, 401);
  const create = await guest.post('/api/projects', { name: 'Sneaky', description: 'should not exist' });
  assert.ok([401, 403].includes(create.status), `anonymous create answered ${create.status}`);

  const after = await api.get('/api/projects');
  assert.deepEqual(after.body.projects.map((x: { name: string }) => x.name), ['Private']);
  artifacts.golden('refusals', { list: list.status, open: open.status, create: create.status, projects: after.body.projects.map((x: { name: string }) => x.name) });
});

e2e('a project with an empty name is not created', async ({ api, artifacts }) => {
  const empty = await api.post('/api/projects', { name: '', description: 'no name' });
  assert.equal(empty.status, 400, `empty name answered ${empty.status}`);
  const missing = await api.post('/api/projects', { description: 'no name' });
  assert.equal(missing.status, 400, `missing name answered ${missing.status}`);
  const blank = await api.post('/api/projects', { name: '   ', description: 'blank name' });
  assert.equal(blank.status, 400, `blank name answered ${blank.status}`);

  const after = await api.get('/api/projects');
  assert.deepEqual(after.body.projects, []);
  artifacts.golden('empty name answers', { empty: empty.body, missing: missing.body, blank: blank.body });
});
