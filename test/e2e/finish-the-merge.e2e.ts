/// <reference lib="dom" />
// test/e2e/briefs/finish-the-merge.md: only the project setting can be shown without GitHub. The merge itself, the
// panel's reasons and "Needs a person" all start from a pull request the portal opened on GitHub.
import assert from 'node:assert/strict';
import { e2e } from './harness.ts';
import { h1, newProject, open, person, until } from './support.ts';

const SETTING = 'Merge on a clean review when the repository has no CI';

e2e('finish the merge: merging without CI is off until an editor turns it on, and a viewer cannot', async (portal) => {
  const { api } = portal;
  const pid = await newProject(api, 'No CI');
  const editor = await person(portal, 'Ed Editor', pid, 'editor');
  const viewer = await person(portal, 'Vi Viewer', pid, 'viewer');
  const address = `#/p/${pid}/settings/pull-requests`;

  const p = await open(portal, address, editor);
  await h1(p, 'Pull requests');
  const box = p.getByRole('checkbox', { name: new RegExp(SETTING) });
  assert.equal(await box.isChecked(), false, 'on for a new project');
  const saved = p.waitForResponse((r) => r.request().method() !== 'GET' && r.ok());
  await box.click();
  const save = p.getByRole('button', { name: /^Save/ });
  if (await save.count()) await save.first().click();
  await saved;
  await p.reload();
  await h1(p, 'Pull requests');
  await until('the setting to show as saved', () => box.isChecked(), 8000);
  await portal.artifacts.screenshot(p, 'editor turned it on');
  await p.goto('about:blank');

  const v = await open(portal, address, viewer);
  await h1(v, 'Pull requests');
  const seen = v.getByRole('checkbox', { name: new RegExp(SETTING) });
  await until('the viewer to see it on', () => seen.isChecked(), 8000);
  assert.equal(await seen.isDisabled(), true, 'a viewer can change it');
  await portal.artifacts.screenshot(v, 'viewer');
});
