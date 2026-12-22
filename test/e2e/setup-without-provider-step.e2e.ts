/// <reference lib="dom" />
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { e2e, ADMIN } from './harness.ts';

const fresh = { fresh: true };
const SUMMARY = /provider.*next.*Settings › Model provider|next.*Settings › Model provider/i;

// Variables the server reads at startup for the secret key and storage.
const SECRET_VARS = ['PORTAL_SECRET_KEY', 'SECRET_KEY_ARN', 'PORTAL_SECRET_KEY_SSM_PATH'];
const STORAGE_VARS = ['STORAGE_BACKEND', 'STORAGE_S3_BUCKET', 'STORAGE_S3_REGION', 'STORAGE_S3_PREFIX'];
const envVars = (text: string) => [...new Set(text.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g) ?? [])];

const note = (p: Page) => p.getByText(/Setup is done/);
const steps = async (p: Page) =>
  (await p.getByRole('navigation', { name: 'Setup progress' }).innerText())
    .split('\n').map((t) => t.trim()).filter((t) => /[a-z]/i.test(t));

/** No step may ask for a model provider, API key, AWS region, secret ARN/SSM path or S3. */
async function asksForNoProvider(p: Page, step: string): Promise<void> {
  const fields = p.locator('input, select, textarea');
  for (let i = 0; i < await fields.count(); i++) {
    const label = await fields.nth(i).evaluate((el) =>
      [...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent).join(' ') + ' ' + el.id + ' ' + (el.getAttribute('placeholder') ?? ''));
    assert.doesNotMatch(label, /provider|api.?key|region|anthropic|bedrock|kiro|secret|ssm|\bs3\b|bucket/i, `${step} step has a provider, secret or storage field`);
  }
}

async function fillAccount(p: Page, email: string, password: string): Promise<void> {
  await p.getByLabel('Your name').fill(ADMIN.name);
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password', { exact: true }).fill(password);
  await p.getByLabel('Confirm password').fill(password);
}

const next = (p: Page) => p.getByRole('button', { name: 'Next', exact: true }).click();
const finish = (p: Page) => p.getByRole('button', { name: 'Finish setup' }).click();

async function expectWelcome(p: Page): Promise<void> {
  await p.getByRole('heading', { name: 'Model provider', exact: true }).waitFor();
  await note(p).waitFor();
  assert.match(p.url(), /#\/settings/);
}

e2e('first-run local setup lands on Model provider with a one-time note', async ({ base, page, anonymous, artifacts }) => {
  const p = await page();
  const localCard = p.getByRole('button', { name: /Local PC/ });
  await localCard.waitFor();
  await asksForNoProvider(p, 'Deploy');
  await localCard.click();

  await p.getByLabel('Your name').waitFor();
  assert.deepEqual(await steps(p), ['Deploy', 'Account', 'Confirm']);
  await asksForNoProvider(p, 'Account');
  await fillAccount(p, ADMIN.email, ADMIN.password);
  await next(p);

  await p.getByRole('button', { name: 'Finish setup' }).waitFor();
  await asksForNoProvider(p, 'Confirm');
  assert.match(await p.locator('body').innerText(), SUMMARY);
  const summary = await p.locator('body').innerText();
  assert.match(summary, /Demo mode is on until then/);
  assert.deepEqual(envVars(summary), [], 'local summary names environment variables');
  assert.doesNotMatch(summary, /restart|secret|\bS3\b|SSM/i);
  await artifacts.screenshot(p, 'summary');
  await finish(p);

  await expectWelcome(p);
  const signedIn = await p.request.get('/api/projects');
  assert.equal(signedIn.status(), 200);
  await artifacts.screenshot(p, 'welcome note');
  const welcomeUrl = p.url();

  await p.reload();
  await expectWelcome(p);
  await artifacts.screenshot(p, 'note after reload');

  // Settings is the first section of Admin; scoped to the menu so the section bar's links cannot match.
  const menu = p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Admin', exact: true });
  await menu.click();
  await p.getByRole('heading', { name: 'Model provider', exact: true }).waitFor();
  await note(p).waitFor({ state: 'detached' });
  await artifacts.screenshot(p, 'menu while on the welcome address');

  await p.goto('/#/projects');
  await p.getByRole('button', { name: /New project/ }).first().waitFor();
  await menu.click();
  await p.getByRole('heading', { name: 'Model provider', exact: true }).waitFor();
  assert.equal(await note(p).count(), 0);
  await artifacts.screenshot(p, 'settings from menu');

  const settings = await (await p.request.get('/api/settings')).json();
  assert.equal(settings.provider.mode, 'demo');

  // A second visitor, with no session, even at the welcome address.
  const second = await p.context().browser()!.newContext({ baseURL: base });
  const visitor = await second.newPage();
  for (const url of ['/', welcomeUrl]) {
    await visitor.goto(url);
    await visitor.getByRole('button', { name: 'Sign in' }).waitFor();
    assert.equal(await visitor.getByRole('button', { name: /Local PC/ }).count(), 0);
    assert.equal(await note(visitor).count(), 0);
  }
  await artifacts.screenshot(visitor, 'second visitor');
  await second.close();

  const again = await anonymous().post('/api/auth/setup', { name: 'Second', email: 'second@e2e.local', password: 'another-password-1' });
  assert.ok(again.status >= 400, `second setup answered ${again.status}`);

  artifacts.golden('after setup', { settingsProvider: settings.provider.mode, secondSetup: { status: again.status, body: again.body } });
}, fresh);

e2e('first-run cloud setup has no security or storage step and names the env vars', async ({ page, artifacts }) => {
  const p = await page();
  await p.getByRole('button', { name: /Server \/ cloud/ }).click();
  await p.getByLabel('Your name').waitFor();
  assert.deepEqual(await steps(p), ['Deploy', 'Account', 'Confirm']);
  await asksForNoProvider(p, 'Account');
  await fillAccount(p, ADMIN.email, ADMIN.password);
  await next(p);

  await p.getByRole('button', { name: 'Finish setup' }).waitFor();
  await asksForNoProvider(p, 'Confirm');
  const summary = await p.locator('body').innerText();
  assert.match(summary, SUMMARY);
  assert.match(summary, /Demo mode is on until then/);
  const named = envVars(summary);
  assert.ok(named.some((v) => SECRET_VARS.includes(v)), `no secret key variable in: ${named}`);
  assert.ok(named.some((v) => STORAGE_VARS.includes(v)), `no storage variable in: ${named}`);
  assert.deepEqual(named.filter((v) => !SECRET_VARS.includes(v) && !STORAGE_VARS.includes(v)), [], 'names a variable the server does not read');
  assert.match(summary, /restart/i);
  await artifacts.screenshot(p, 'summary');
  await finish(p);

  await expectWelcome(p);
  await artifacts.screenshot(p, 'welcome note');
  const settings = await (await p.request.get('/api/settings')).json();
  assert.equal(settings.provider.mode, 'demo');
  artifacts.golden('cloud summary', { variables: named, settingsProvider: settings.provider.mode });
}, fresh);

e2e('first-run setup refuses a short password and an invalid email', async ({ page, anonymous, artifacts }) => {
  const p = await page();
  await p.getByRole('button', { name: /Local PC/ }).click();

  await fillAccount(p, ADMIN.email, 'ninechars');
  await p.getByLabel('Confirm password').blur();
  await p.getByRole('alert').filter({ hasText: /at least 10 characters/i }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Next', exact: true }).isDisabled(), true);
  await artifacts.screenshot(p, 'short password');

  await fillAccount(p, 'not-an-email', ADMIN.password);
  await next(p);
  await finish(p);
  await p.getByRole('alert').filter({ hasText: /valid email/i }).waitFor();
  await artifacts.screenshot(p, 'invalid email');

  const guest = anonymous();
  const short = await guest.post('/api/auth/setup', { name: ADMIN.name, email: ADMIN.email, password: 'ninechars' });
  const email = await guest.post('/api/auth/setup', { name: ADMIN.name, email: 'not-an-email', password: ADMIN.password });
  assert.equal(short.status, 400);
  assert.equal(email.status, 400);
  const state = await guest.get('/api/auth/state');
  assert.equal(state.body.needsSetup, true);
  assert.equal(state.body.loggedIn, false);

  artifacts.golden('refusals', { shortPassword: short.body, invalidEmail: email.body });
}, fresh);
