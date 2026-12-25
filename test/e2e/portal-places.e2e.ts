/// <reference lib="dom" />
// From test/e2e/briefs/portal-places.md and the address table of the stage 1 plan.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { e2e, ADMIN } from './harness.ts';
import { atHash, crumbs, h1, hashOf, newProject, noSideScroll, open, person } from './support.ts';

const PROJECT = 'Places project';

const PLACES: [string, [string, string][]][] = [
  ['Work', [['Sessions', 'sessions'], ['Workflows', 'automations'], ['Loop specs', 'loop-specs'], ['Tickets', 'tickets'], ['Mail', 'mail']]],
  ['Quality', [['Code reviews', 'reviews/code'], ['Branch scans', 'reviews/branch-scans'], ['Tests', 'tests'], ['API simulation', 'tests/simulation'], ['Pipelines', 'pipelines'], ['Auto-fix', 'autofix']]],
  ['Library', [['Knowledge', 'knowledge'], ['Learn', 'knowledge/learn'], ['Vault', 'vault'], ['Documents', 'create/documents'], ['Diagrams', 'create/diagrams'], ['Decks and video', 'create/decks'], ['Blueprints', 'create/blueprints'], ['Cost review', 'create/cost-reviews'], ['Code map', 'code-map']]],
  ['Project settings', [['Repositories', 'settings/repositories'], ['Team and permissions', 'settings/team'], ['AWS', 'settings/aws'], ['Alerts', 'settings/alerts'], ['Pull requests', 'settings/pull-requests']]],
];
const PORTAL_PLACES: [string, [string, string][]][] = [
  ['My sign-ins', [['Git', 'connect/git'], ['AI engines', 'config/sign-ins'], ['Tools', 'connect/tools'], ['Telegram', 'connect/telegram'], ['Agent files', 'config/agents']]],
  ['Account', [['Profile', 'account'], ['Usage', 'usage'], ['API access', 'api'], ['Help', 'help'], ['Onboarding', 'onboarding'], ['Architecture', 'architecture'], ['Feedback', 'feedback']]],
  ['Admin', [['Settings', 'settings'], ['Users', 'users'], ['AgentCore', 'agentcore']]],
];
const PROJECT_PLACES = ['Overview', 'Work', 'Quality', 'Readiness', 'Library', 'Project settings'];
const MENU_PORTAL = ['Dashboard', 'All projects', 'Inbox', 'My sign-ins', 'Account', 'Admin'];

const bar = (p: Page, place: string) => p.getByRole('navigation', { name: `${place} sections` });
const menu = (p: Page, group: string) => p.getByRole('list', { name: group }).getByRole('link');
/** Menu names without the counts ("Overview, 0 of 7 done", "Inbox (2 unread)"). */
const menuNames = async (p: Page, group: string) =>
  (await menu(p, group).evaluateAll((links) => links.map((a) => a.getAttribute('aria-label') ?? ''))).map((n) => n.replace(/(,| \().*$/, ''));
const current = (p: Page, scope: string) => p.getByRole('navigation', { name: scope }).locator('[aria-current="page"]');

e2e('every old address redirects to its new page with the query kept', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const P = `#/p/${id}`;
  const p = await open(portal, `${P}/overview`);
  await h1(p, PROJECT);
  // [old, new, the breadcrumb of the page it lands on]
  const table: [string, string, string[]][] = [
    ...(['setup', 'setup/overview'] as const).map((o): [string, string, string[]] => [`${P}/${o}`, `${P}/overview`, [PROJECT, 'Overview']]),
    ...(['setup/team', 'setup/permissions', 'settings/team/permissions'] as const).map((o): [string, string, string[]] => [`${P}/${o}`, `${P}/settings/team`, [PROJECT, 'Project settings', 'Team and permissions']]),
    [`${P}/setup/pull-requests`, `${P}/settings/pull-requests`, [PROJECT, 'Project settings', 'Pull requests']],
    [`${P}/setup/checklists`, `${P}/readiness`, [PROJECT, 'Readiness']],
    [`${P}/setup/autofix`, `${P}/autofix`, [PROJECT, 'Quality', 'Auto-fix']],
    [`${P}/setup/pipelines`, `${P}/pipelines`, [PROJECT, 'Quality', 'Pipelines']],
    ...(['setup/repositories', 'workspaces', 'workspaces/repositories'] as const).map((o): [string, string, string[]] => [`${P}/${o}`, `${P}/settings/repositories`, [PROJECT, 'Project settings', 'Repositories']]),
    [`${P}/workspaces/aws`, `${P}/settings/aws`, [PROJECT, 'Project settings', 'AWS']],
    [`${P}/workspaces/code-map`, `${P}/code-map`, [PROJECT, 'Library', 'Code map']],
    [`${P}/create`, `${P}/create/diagrams`, [PROJECT, 'Library', 'Diagrams']],
    [`${P}/learn`, `${P}/knowledge/learn`, [PROJECT, 'Library', 'Learn']],
    ['#/learn', `${P}/knowledge/learn`, [PROJECT, 'Library', 'Learn']],
    [`${P}/simulation`, `${P}/tests/simulation`, [PROJECT, 'Quality', 'API simulation']],
    ['#/simulation', `${P}/tests/simulation`, [PROJECT, 'Quality', 'API simulation']],
    ['#/insights', '#/dashboard', ['Dashboard']],
    [`${P}/insights`, '#/dashboard', ['Dashboard']],
    ...(['#/aws', '#/connections', '#/connect', '#/connect/code-hosts'] as const).map((o): [string, string, string[]] => [o, '#/connect/git', ['My sign-ins', 'Git']]),
    ...(['#/credentials', '#/connect/sign-ins', '#/connect/models'] as const).map((o): [string, string, string[]] => [o, '#/config/sign-ins', ['My sign-ins', 'AI engines']]),
    ['#/integrations', '#/connect/tools', ['My sign-ins', 'Tools']],
    [`${P}/integrations`, '#/connect/tools', ['My sign-ins', 'Tools']],
    ['#/reviews', `${P}/reviews/dashboard`, [PROJECT, 'Quality', 'Code reviews']],
    ['#/admin', '#/users', ['Admin', 'Users']],
    [`${P}/review`, `${P}/reviews/code`, [PROJECT, 'Quality', 'Code reviews']],
    [`${P}/review/abc123`, `${P}/reviews/code/abc123`, [PROJECT, 'Quality', 'Code reviews']],
    [`${P}/branchscans`, `${P}/reviews/branch-scans`, [PROJECT, 'Quality', 'Branch scans']],
    [`${P}/branchscans/abc123`, `${P}/reviews/branch-scans/abc123`, [PROJECT, 'Quality', 'Branch scans']],
    [`#/projects/${id}/tickets`, `${P}/tickets`, [PROJECT, 'Work', 'Tickets']],
  ];
  const wrong: string[] = [];
  const landed: Record<string, string> = {};
  for (const [from, to, trail] of table) {
    await p.goto('/#/account');
    await h1(p, 'Account').catch(() => {});
    // the two review lists rewrite their address to their own filters, so they are given one of those
    const filtersOnly = /\/(review|branchscans)$/.test(from);
    const query = filtersOnly ? 'q=a%20b' : 'zz=old&q=a%20b';
    await p.goto(`/${from}?${query}`);
    try {
      await p.waitForFunction(([want, sent]) => {
        const [path, got = ''] = window.location.hash.split('?');
        return path === want && new URLSearchParams(got).toString() === new URLSearchParams(sent).toString();
      }, [to, query], { timeout: 8000 });
      await p.waitForFunction((n) => document.querySelector('[aria-label="Breadcrumb"]')?.querySelectorAll('li').length === n, trail.length, { timeout: 8000 });
      assert.deepEqual(await crumbs(p), trail);
      assert.equal(await p.getByText('There is no page at this address').count(), 0);
    } catch (err) {
      wrong.push(`${from} -> ${await hashOf(p)} [${await crumbs(p)}]: ${(err as Error).message.split('\n')[0]}`);
    }
    landed[from.replaceAll(id, ':id')] = (await hashOf(p)).replaceAll(id, ':id');
  }
  portal.artifacts.note(Object.entries(landed).map(([a, b]) => `${a} -> ${b}`).join('\n'));
  await portal.artifacts.screenshot(p, 'last redirect');
  assert.deepEqual(wrong, []);

  // the last Create tab used wins, and a full load of an old address behaves the same
  await p.goto(`/${P}/create/blueprints`);
  await h1(p, 'Blueprints');
  await p.goto(`/${P}/create`);
  await atHash(p, `${P}/create/blueprints`);
  await p.goto(`/${P}/setup/team?from=old`);
  await p.reload();
  await atHash(p, `${P}/settings/team?from=old`);
  await h1(p, 'Team and permissions');
});

e2e('sign-in returns keep their query and show their message', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const p = await open(portal);
  const cases: [string, string, string, string | null][] = [
    ['#/integrations?google=connected&msg=Hello%20from%20Google', '#/connect/tools', 'Tools', 'Hello from Google'],
    [`#/p/${id}/integrations?gmail=error&msg=Gmail%20said%20no`, '#/connect/tools', 'Tools', 'Gmail said no'],
  ];
  for (const [from, to, section, message] of cases) {
    // the real return is a full page load from the provider
    await p.goto('about:blank');
    await p.goto(`/${from}`);
    await p.getByText(message!).waitFor();
    assert.equal((await hashOf(p)).split('?')[0], to);
    assert.equal(await bar(p, 'My sign-ins').locator('[aria-current="page"]').innerText(), section);
    await portal.artifacts.screenshot(p, `message ${section}`);
  }
  // Codex and Jira returns: made-up values, the address must still carry them
  for (const [from, to] of [
    ['#/config/sign-ins?codex=connected&msg=Hi', '#/config/sign-ins?codex=connected&msg=Hi'],
    ['#/connect/sign-ins?codex=connected&msg=Hi', '#/config/sign-ins?codex=connected&msg=Hi'],
    [`#/p/${id}/tickets?jira=connected&msg=Hi`, `#/p/${id}/tickets?jira=connected&msg=Hi`],
    [`#/projects/${id}/tickets?jira=connected&msg=Hi`, `#/p/${id}/tickets?jira=connected&msg=Hi`],
  ]) {
    await p.goto('/#/account');
    await p.goto(`/${from}`);
    await p.reload();
    await p.getByRole('navigation', { name: 'Breadcrumb' }).waitFor();
    await p.waitForTimeout(700);
    const [path, query] = to.split('?');
    const at = await hashOf(p);
    assert.equal(at.split('?')[0], path, from);
    assert.equal(at.split('?')[1], query, `${from} lost its query`);
  }
  await portal.artifacts.screenshot(p, 'jira return');
});

e2e('redirects without a project, Back, unknown addresses and odd ids', async (portal) => {
  const p = await open(portal, '#/usage');
  for (const old of ['#/learn', '#/simulation', '#/reviews']) {
    await p.goto('/#/usage');
    await h1(p, 'Usage').catch(() => {});
    await p.goto(`/${old}?x=1`);
    await atHash(p, '#/projects?x=1');
  }
  for (const old of ['#/connections', '#/admin', '#/p/we%20ird/review/a%3Fb%23c']) {
    await p.goto('/#/usage');
    await p.waitForTimeout(300);
    const length = await p.evaluate(() => history.length);
    await p.evaluate((h) => { window.location.hash = h; }, old);
    await p.waitForFunction((h) => window.location.hash !== h && window.location.hash !== '#/usage', old);
    assert.equal(await p.evaluate(() => history.length), length + 1, `${old} left itself in history`);
    await p.goBack();
    await atHash(p, '#/usage');
    await p.waitForTimeout(500);
    assert.equal(await hashOf(p), '#/usage', `Back after ${old} looped`);
  }
  await p.goto('/#/p/we%20ird/review/a%3Fb%23c?k=v');
  await atHash(p, '#/p/we%20ird/reviews/code/a%3Fb%23c?k=v');

  await p.goto('/#/nowhere-at-all');
  await p.getByText('There is no page at this address').waitFor();
  await portal.artifacts.screenshot(p, 'unknown address');
});

e2e('opening the portal lands on the last project, or All projects when it is gone or removed', async (portal) => {
  const archived = await newProject(portal.api, 'To be archived');
  const left = await newProject(portal.api, 'To be removed from');
  const member = await person(portal, 'Mia Member', left, 'editor');
  const p = await open(portal);
  for (const root of ['/', '/#/']) {
    await p.goto('/#/usage');
    await p.evaluate((v) => localStorage.setItem('rail-last-project', v), archived);
    await p.goto(root);
    await atHash(p, `#/p/${archived}/overview`);
  }
  await h1(p, 'To be archived');

  await portal.api.confirmPassword();
  assert.equal((await portal.api.delete(`/api/projects/${archived}`)).status, 200);
  await p.goto('/#/usage');
  await p.goto('/');
  await p.reload();
  await atHash(p, '#/projects');
  await h1(p, 'Projects').catch(async () => { await h1(p, 'All projects'); });
  assert.equal(await p.getByRole('alert').count(), 0, 'an archived last project shows an error');
  await portal.artifacts.screenshot(p, 'last project archived');

  const m = await open(portal, `#/p/${left}/overview`, member);
  await h1(m, 'To be removed from');
  assert.equal((await portal.api.delete(`/api/projects/${left}/members/${member.id}`)).status, 200);
  await m.goto('/');
  await m.reload();
  await atHash(m, '#/projects');
  await m.getByText('No projects yet').waitFor();
  assert.equal(await m.getByRole('alert').count(), 0, 'a removed person sees an error');
  await portal.artifacts.screenshot(m, 'removed from the last project');
});

e2e('a project list that cannot be loaded lands on All projects with the error', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const p = await open(portal, `#/p/${id}/overview`);
  await h1(p, PROJECT);
  await p.route(/\/api\/projects$/, (r) => r.fulfill({ status: 500, json: { error: 'The project list is unavailable' } }));
  await p.goto('/');
  await p.reload();
  await atHash(p, '#/projects');
  await p.getByRole('alert').filter({ hasText: 'The project list is unavailable' }).waitFor();
  assert.equal(await p.getByText('No projects yet').count(), 0);
  await portal.artifacts.screenshot(p, 'list failed');
});

e2e('menu, section bar, breadcrumbs and picker for an admin', async (portal) => {
  const p = await open(portal, '#/projects');
  await p.evaluate(() => { localStorage.setItem('portal-ui-level', 'simple'); localStorage.removeItem('rail-last-project'); });
  await p.reload();
  await menu(p, 'Portal').first().waitFor();
  assert.deepEqual(await menuNames(p, 'Project'), PROJECT_PLACES);
  assert.deepEqual(await menuNames(p, 'Portal'), MENU_PORTAL);
  for (const link of await menu(p, 'Project').all()) {
    assert.equal(await link.getAttribute('aria-disabled'), 'true');
    assert.match(await link.evaluate((a) => document.getElementById(a.getAttribute('aria-describedby') ?? '')?.textContent ?? ''), /Choose a project first/);
    await link.click({ force: true });
    assert.equal(await hashOf(p), '#/projects');
  }
  assert.equal(await p.getByRole('switch', { name: /simple|advanced/i }).count() + await p.getByRole('button', { name: /^(simple|advanced)/i }).count(), 0);
  await portal.artifacts.screenshot(p, 'no project chosen');

  const id = await newProject(portal.api, PROJECT);
  await p.reload();
  await p.getByRole('button', { name: 'Choose a project' }).click();
  await p.getByRole('option', { name: PROJECT }).click();
  await atHash(p, `#/p/${id}/overview`);
  await p.getByRole('link', { name: 'Overview, 0 of 7 done' }).waitFor();
  assert.match(await p.getByRole('link', { name: /^Overview/ }).innerText(), /Overview 0\/7/);

  const walk = async (place: string, sections: [string, string][], base: string, scope: string | null) => {
    await p.getByRole('list', { name: scope ? 'Project' : 'Portal' }).getByRole('link', { name: new RegExp(`^${place}`) }).click();
    await atHash(p, `${base}${sections[0][1]}`);
    for (const [label, address] of sections) {
      await bar(p, place).getByRole('link', { name: label, exact: true }).click();
      await atHash(p, `${base}${address}`);
      await bar(p, place).locator('[aria-current="page"]', { hasText: label }).waitFor();
      assert.equal(await bar(p, place).locator('[aria-current="page"]').innerText(), label);
      assert.equal(await current(p, 'Main').count(), 1);
      assert.match(await current(p, 'Main').innerText(), new RegExp(`^${place}`));
      assert.deepEqual(await crumbs(p), [...(scope ? [scope] : []), place, label], address);
      assert.equal(await p.getByText('There is no page at this address').count(), 0, address);
    }
    assert.deepEqual(await bar(p, place).getByRole('link').allInnerTexts(), sections.map((s) => s[0]), place);
  };
  for (const [place, sections] of PLACES) await walk(place, sections, `#/p/${id}/`, PROJECT);
  for (const [place, sections] of PORTAL_PLACES) await walk(place, sections, '#/', null);

  for (const [place, address] of [['Overview', `#/p/${id}/overview`], ['Readiness', `#/p/${id}/readiness`], ['Dashboard', '#/dashboard'], ['All projects', '#/projects'], ['Inbox', '#/inbox']]) {
    await p.getByRole('link', { name: new RegExp(`^${place}`) }).first().click();
    await atHash(p, address);
    await p.waitForTimeout(200);
    assert.equal(await p.getByRole('navigation', { name: / sections$/ }).count(), 0, `${place} has a section bar`);
  }

  // deeper addresses keep their parent section marked
  await p.goto(`/#/p/${id}/settings/repositories/some-repo`);
  await bar(p, 'Project settings').locator('[aria-current="page"]', { hasText: 'Repositories' }).waitFor();

  await p.getByRole('button', { name: /Switch project/ }).click();
  await p.getByRole('link', { name: `Project settings for ${PROJECT}` }).click();
  await atHash(p, `#/p/${id}/settings/repositories`);
  await p.getByRole('button', { name: /Switch project/ }).click();
  await p.getByRole('dialog', { name: 'Switch project' }).getByRole('link', { name: 'New project' }).click();
  await atHash(p, '#/projects/new');
  await portal.artifacts.screenshot(p, 'admin menu');
});

e2e('a member sees the same twelve places but only Settings under Admin', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const member = await person(portal, 'Mia Member', id, 'editor');
  const p = await open(portal, '', member);
  await menu(p, 'Portal').first().waitFor();
  assert.deepEqual(await menuNames(p, 'Project'), PROJECT_PLACES);
  assert.deepEqual(await menuNames(p, 'Portal'), MENU_PORTAL);
  await p.getByRole('list', { name: 'Portal' }).getByRole('link', { name: 'Admin' }).click();
  await atHash(p, '#/settings');
  await h1(p, 'Settings');
  assert.equal(await p.getByRole('navigation', { name: 'Admin sections' }).count(), 0);
  await p.getByRole('note', { name: 'Read-only settings' }).getByText('Only admins can change these settings.').waitFor();
  // every Settings tab: nothing that saves can be pressed, and no field takes a change
  const writable: string[] = [];
  const tabs = p.getByRole('main').getByRole('tab');
  for (let i = 0; i < await tabs.count(); i++) {
    await tabs.nth(i).click();
    await p.getByRole('main').locator('.spinner').first().waitFor({ state: 'detached' });
    const name = (await tabs.nth(i).innerText()).trim();
    // known since before the move (finding): one admins-only box on Tools stays enabled and only fails when pressed
    const found = await p.getByRole('main').locator('input:not([type=search]), select, textarea, button:not([role=tab])')
      .and(p.locator(':not(label:has-text("Allow free-form scripts (admins only)") input)')).evaluateAll((l) => l
      .filter((e) => !e.matches(':disabled') && !(e as HTMLInputElement).readOnly && e.getClientRects().length > 0)
      .filter((e) => e.tagName !== 'BUTTON' || /^(save|apply|add|remove|delete|create)/i.test(e.textContent!.trim()))
      .map((e) => e.getAttribute('aria-label') || e.id || e.textContent!.trim() || e.outerHTML.slice(0, 80)));
    if (found.length) writable.push(`${name}: ${found.join(', ')}`);
  }
  assert.deepEqual(writable, [], 'a member can change Settings');
  await tabs.filter({ hasText: 'Tools' }).click();
  const freeform = p.getByRole('checkbox', { name: /Allow free-form scripts/ });
  const before = await freeform.isChecked();
  const refused = p.waitForResponse((r) => r.url().endsWith('/packs/video/freeform'));
  await freeform.click();
  assert.equal((await refused).status(), 403, 'the server let a member change the free-form setting');
  await p.getByRole('main').getByRole('alert').first().waitFor();
  assert.equal(await freeform.isChecked(), before);
  await portal.artifacts.screenshot(p, 'member settings');

  // usage, API access and feedback stay open to everyone
  for (const section of ['usage', 'api', 'feedback']) {
    await p.goto(`/#/${section}`);
    await bar(p, 'Account').locator('[aria-current="page"]').waitFor();
  }
  // what each gave a member before the move: Users refuses, AgentCore is no page for them
  for (const [address, refusal] of [['#/users', 'Admin access required.'], ['#/agentcore', 'There is no page at this address.']]) {
    await p.goto(`/${address}`);
    await p.getByRole('main').getByText(refusal).waitFor({ timeout: 8000 });
    const main = await p.getByRole('main').innerText();
    portal.artifacts.note(`member on ${address}: ${main.replace(/\s+/g, ' ').slice(0, 300)}`);
    assert.equal(main.includes(ADMIN.email), false, `${address} shows the admin's account to a member`);
    assert.equal(await p.getByRole('main').getByRole('button').filter({ hasText: /invite|add|create|delete|new/i }).count(), 0, `${address} offers a member a button`);
    await portal.artifacts.screenshot(p, `member ${address}`);
  }
  assert.equal((await member.api.get('/api/users')).status, 403);
});

e2e('tabs change the address and the replaced tab rows are gone', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const P = `#/p/${id}`;
  const p = await open(portal, `${P}/create/decks`);
  const main = p.getByRole('main');
  const inPage = (name: string) => main.getByRole('tab', { name, exact: true })
    .or(main.getByRole('button', { name, exact: true })).or(main.getByRole('link', { name, exact: true }));
  await inPage('Video').first().click();
  await atHash(p, `${P}/create/video`);
  await p.reload();
  await atHash(p, `${P}/create/video`);
  assert.equal(await bar(p, 'Library').locator('[aria-current="page"]').innerText(), 'Decks and video');
  await inPage('Decks').first().click();
  await atHash(p, `${P}/create/decks`);
  await portal.artifacts.screenshot(p, 'decks and video pair');

  const tabsOn = async (hash: string) => {
    await p.goto(`/${hash}`);
    await p.waitForTimeout(800);
    return (await main.getByRole('tab').allInnerTexts()).map((t) => t.trim());
  };
  const gone: [string, RegExp][] = [
    ['#/connect/git', /^(Git|Tools|Telegram|Sign-ins)$/],
    [`${P}/tests`, /^API simulation$/i],
    [`${P}/create/diagrams`, /^(Documents|Diagrams|Blueprints|Cost review)/],
    [`${P}/knowledge`, /^Learn/],
    ['#/config/agents', /^Sign-ins$/],
    [`${P}/reviews/code`, /^Branch scans$/i],
  ];
  for (const [hash, label] of gone) assert.deepEqual((await tabsOn(hash)).filter((t) => label.test(t)), [], `${hash} still has a tab the bar replaces`);
  await p.goto(`/${P}/reviews/code`);
  await inPage('Dashboard').first().click();
  await atHash(p, `${P}/reviews/dashboard`);
  await inPage('Reviews').first().click();
  await atHash(p, `${P}/reviews/code`);
  assert.deepEqual(await tabsOn('#/config/sign-ins'), [], 'AI engines still shows the Agent setup tab row');
});

e2e('the command palette lists every section and still answers to old names', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const p = await open(portal, `#/p/${id}/overview`);
  await h1(p, PROJECT);
  const palette = p.getByRole('dialog', { name: 'Command palette' });
  const search = async (text: string) => {
    await p.keyboard.press('Control+k');
    await palette.getByRole('combobox').fill(text);
    const found = await palette.getByRole('option').allInnerTexts();
    await p.keyboard.press('Escape');
    await palette.waitFor({ state: 'detached' });
    return found.map((t) => t.split('\n')[0].trim());
  };
  const all = await search('');
  const sections = [...PLACES, ...PORTAL_PLACES].flatMap(([, s]) => s.map(([label]) => label));
  assert.deepEqual([...sections, 'Overview', 'Readiness', 'Dashboard', 'All projects', 'Inbox'].filter((l) => !all.includes(l)), []);
  const wrong: string[] = [];
  for (const [old, expected] of [
    ['Workspaces', ['Repositories', 'AWS']],
    ['Reviews', ['Code reviews', 'Branch scans']],
    ['Create', ['Documents', 'Diagrams', 'Decks and video', 'Blueprints', 'Cost review']],
    ['Setup', ['Repositories', 'Team and permissions', 'Pull requests', 'Readiness', 'Auto-fix', 'Pipelines']],
    ['Connections', ['Git', 'Tools']],
  ] as [string, string[]][]) {
    const found = await search(old);
    const missing = expected.filter((e) => !found.includes(e));
    if (missing.length) wrong.push(`"${old}" does not find ${missing.join(', ')}`);
  }
  await p.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('Workspaces');
  await portal.artifacts.screenshot(p, 'palette old name');
  assert.deepEqual(wrong, []);

  await p.keyboard.press('Escape');
  await p.goto('/#/usage');
  await p.evaluate(() => localStorage.removeItem('rail-last-project'));
  await p.reload();
  await h1(p, 'Usage').catch(() => {});
  const outside = await search('');
  assert.equal(outside.includes('Repositories') || outside.includes('Sessions'), false, 'project sections are listed outside a project');
});

e2e('keyboard, collapsed menu and phone drawer', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const P = `#/p/${id}`;
  const p = await open(portal, `${P}/overview`);
  await h1(p, PROJECT);

  /** Tabs from the top of the page until the focused element is `href`, checking its focus mark. */
  const tabTo = async (scope: string, href: string) => {
    await p.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.getSelection()?.removeAllRanges(); });
    await p.locator('a.skip').focus();
    for (let i = 0; i < 120; i++) {
      await p.keyboard.press('Tab');
      const hit = await p.evaluate(([s, h]) => {
        const el = document.activeElement as HTMLElement;
        if (el.getAttribute('href') !== h || !el.closest(`nav[aria-label="${s}"]`)) return null;
        const style = getComputedStyle(el);
        return { mark: (style.outlineStyle !== 'none' && style.outlineWidth !== '0px') || style.boxShadow !== 'none' };
      }, [scope, href]);
      if (hit) { assert.ok(hit.mark, `no visible focus mark on ${href}`); return; }
    }
    assert.fail(`Tab does not reach ${href} in ${scope}`);
  };
  const places = [`${P}/overview`, `${P}/sessions`, `${P}/reviews/code`, `${P}/readiness`, `${P}/knowledge`, `${P}/settings/repositories`,
    '#/dashboard', '#/projects', '#/inbox', '#/connect/git', '#/account', '#/settings'];
  for (const href of places) {
    await tabTo('Main', href);
    await p.keyboard.press('Enter');
    await atHash(p, href);
  }
  for (const [place, sections] of [...PLACES, ...PORTAL_PLACES]) {
    const base = PLACES.some(([n]) => n === place) ? `${P}/` : '#/';
    await p.goto(`/${base}${sections[0][1]}`);
    for (const [, address] of sections.slice(1)) {
      await bar(p, place).waitFor();
      await tabTo(`${place} sections`, `${base}${address}`);
      await p.keyboard.press('Enter');
      await atHash(p, `${base}${address}`);
    }
  }
  await p.goto('/#/dashboard');
  await h1(p, 'Dashboard').catch(() => {});
  await p.goto(`/${P}/overview`);
  await h1(p, PROJECT);
  await p.keyboard.press('g');
  await p.keyboard.press('w');
  await atHash(p, `${P}/settings/repositories`);
  await p.locator('body').click({ position: { x: 700, y: 780 } });
  await p.keyboard.press('g');
  await p.keyboard.press('u');
  await atHash(p, '#/usage');

  await p.getByRole('button', { name: 'Collapse navigation' }).click();
  await p.goto(`/${P}/overview`);
  await h1(p, PROJECT);
  const nav = p.getByRole('navigation', { name: 'Main' });
  assert.equal(await nav.getByRole('link').count(), 12);
  for (const link of await nav.getByRole('link').all()) {
    await link.hover();
    const tip = await link.getAttribute('data-tooltip');
    assert.ok(tip, 'a collapsed place has no name on hover');
    await p.getByText(tip!, { exact: true }).last().waitFor();
    const box = (await link.boundingBox())!;
    assert.ok(box.y >= 0 && box.y + box.height <= 800, `${tip} is outside the 1280x800 window`);
  }
  assert.deepEqual(await nav.evaluate((el) => [el, ...el.querySelectorAll('*'), el.parentElement!]
    .filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.className)), [], 'the collapsed menu scrolls');
  await portal.artifacts.screenshot(p, 'collapsed');

  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByRole('button', { name: 'Menu', exact: true }).click();
  const sessions = nav.getByRole('link', { name: /^Work/ });
  await sessions.waitFor();
  assert.equal((await sessions.innerText()).trim(), 'Work', 'the drawer of a collapsed menu shows no names');
  await portal.artifacts.screenshot(p, 'phone drawer');
  await sessions.click();
  await atHash(p, `${P}/sessions`);
  await p.locator('.shell.nav-open').waitFor({ state: 'detached' });
});

e2e('no page scrolls sideways at 390 px, in every template, light and dark', async (portal) => {
  const id = await newProject(portal.api, 'A project with a rather long name to wrap on a phone', 'And a description that is long enough to wrap on a narrow screen as well.');
  const P = `#/p/${id}`;
  const p = await open(portal);
  await p.setViewportSize({ width: 390, height: 844 });
  const redesigned = [`${P}/overview`, `${P}/settings/repositories`, `${P}/settings/team`, `${P}/settings/aws`, `${P}/settings/alerts`,
    `${P}/settings/pull-requests`, `${P}/readiness`, `${P}/autofix`, `${P}/pipelines`, '#/projects', '#/projects/new',
    `#/projects/new/${id}/repositories`, `#/projects/new/${id}/scan`];
  const everyPage = [...PLACES.flatMap(([, s]) => s.map(([, a]) => `${P}/${a}`)), ...PORTAL_PLACES.flatMap(([, s]) => s.map(([, a]) => `#/${a}`))];
  const wrong: string[] = [];
  p.on('pageerror', (e) => wrong.push(`page error: ${e.message}`));
  /** A page that shows nothing cannot scroll, so it must be rendered before it is measured. */
  const check = async (where: string) => {
    try {
      await p.waitForFunction(() => {
        const main = document.querySelector('main');
        return main && !main.querySelector('.spinner') && main.querySelector('h1, h2, h3, table, textarea, [role=tablist], .sessions-list-panel')?.getClientRects().length
          && !main.innerText.includes('There is no page at this address');
      }, undefined, { timeout: 8000 });
      await noSideScroll(p, where);
    } catch (e) { wrong.push(`${where}: ${(e as Error).message.split('\n')[0]}`); }
  };
  for (const hash of new Set([...redesigned, ...everyPage])) {
    await p.goto(`/${hash}`);
    await p.waitForTimeout(200);
    await check(hash.replace(id, ':id'));
    if (redesigned.includes(hash)) await portal.artifacts.screenshot(p, `390 ${hash.replace(P, 'p').replace(id, 'id')}`);
  }
  const { readdirSync } = await import('node:fs');
  const templates = readdirSync(new URL('../../shared/themes', import.meta.url)).map((f) => f.replace('.json', ''));
  for (const template of templates) {
    for (const mode of ['light', 'dark']) {
      await p.evaluate(([t, m]) => { localStorage.setItem('portal-template-id', t); localStorage.setItem('portal-mode', m); }, [template, mode]);
      await p.reload();
      for (const hash of [`${P}/overview`, `${P}/settings/repositories`, `#/projects/new/${id}/repositories`]) {
        await p.goto(`/${hash}`);
        await p.waitForTimeout(250);
        await check(`${template} ${mode} ${hash.replace(id, ':id')}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

e2e('the Help guide has a way to open every section', async (portal) => {
  const id = await newProject(portal.api, PROJECT);
  const p = await open(portal, `#/p/${id}/overview`);
  await h1(p, PROJECT);
  await p.goto('/#/help');
  const hrefs = () => p.getByRole('main').locator('a[href^="#/"]').evaluateAll((l) => l.map((a) => a.getAttribute('href')!));
  await p.locator('a.help-topic-card, a[href^="#/help/"]').first().waitFor();
  const found = new Set(await hrefs());
  // a Set grows while it is walked, so topics found on topic pages are visited too
  for (const topic of found) {
    if (!topic.startsWith('#/help/')) continue;
    await p.goto(`/${topic}`);
    await p.waitForTimeout(150);
    for (const h of await hrefs()) found.add(h);
  }
  const open_ = new Set([...found].map((h) => h.split('?')[0].replace(`/p/${id}/`, '/:p/')));
  const wanted = [
    ':p/overview', ':p/readiness', ...PLACES.flatMap(([, s]) => s.map(([, a]) => `:p/${a}`)),
    'dashboard', 'projects', 'inbox', ...PORTAL_PLACES.flatMap(([, s]) => s.map(([, a]) => a)),
  ].map((a) => `#/${a}`).filter((a) => a !== '#/help');
  portal.artifacts.note(`links found: ${[...open_].sort().join(' ')}`);
  await portal.artifacts.screenshot(p, 'help');
  assert.deepEqual(wanted.filter((w) => !open_.has(w)), []);
});
