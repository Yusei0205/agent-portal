/// <reference lib="dom" />
// An editor builds a workflow: a step of every kind the panel offers is added, saved and still there after a reload.
// test/e2e/briefs/repository-rules-and-roles.md: editors and owners see the buttons as before.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { e2e } from './harness.ts';
import { newProject, open, person, until } from './support.ts';

const BUTTONS = ['Save draft', 'Publish version', 'Save as template'];

async function openWorkflow(p: Page): Promise<void> {
  await p.getByRole('table', { name: 'Workflows' }).getByRole('button', { name: 'Open' }).click();
  await p.getByRole('button', { name: 'Version history' }).waitFor();
}

/** The names on the step panel, once it is on screen. */
async function panel(p: Page): Promise<string[]> {
  await p.getByRole('heading', { name: 'Steps' }).waitFor();
  return (await p.locator('.automation-palette').getByRole('button').allInnerTexts()).map((t) => t.replace(/^\+\s*/, '').trim());
}

e2e('workflow steps: an editor adds every kind of step, saves and finds them after a reload; an owner has the same buttons', async (portal) => {
  const { api } = portal;
  const pid = await newProject(api, 'Flows');
  const editor = await person(portal, 'Ed Editor', pid, 'editor');
  const p = await open(portal, `#/p/${pid}/automations`, editor);
  await p.getByRole('button', { name: 'New workflow' }).click();
  await p.getByLabel('New workflow name').fill('Release');
  await p.getByRole('button', { name: 'Create workflow' }).click();
  await p.getByRole('button', { name: 'Version history' }).waitFor();

  const kinds = await panel(p);
  await portal.artifacts.screenshot(p, 'editor panel');
  assert.ok(kinds.length > 0, 'the step panel offers an editor no steps');
  for (const name of BUTTONS) assert.equal(await p.getByRole('button', { name }).count(), 1, `an editor has no ${name}`);
  const canvas = p.getByLabel('Workflow canvas').locator('.react-flow__node');
  const before = await canvas.count();
  for (const kind of kinds) await p.locator('.automation-palette').getByRole('button', { name: `+ ${kind}`, exact: true }).click();
  assert.equal(await canvas.count(), before + kinds.length);
  await p.getByRole('button', { name: 'Save draft' }).click();
  await p.getByText('Draft saved.').waitFor();
  const saved = await canvas.allInnerTexts();
  await p.reload();
  await openWorkflow(p).catch(async () => { await p.getByRole('button', { name: 'Version history' }).waitFor(); });
  await until('the saved steps to be drawn', async () => (await canvas.count()) === saved.length, 10_000);
  assert.deepEqual((await canvas.allInnerTexts()).sort(), saved.sort());
  portal.artifacts.note(`Steps added: ${kinds.join(', ')}. After the reload: ${saved.length} steps.`);
  await portal.artifacts.screenshot(p, 'editor after reload');

  await p.goto('about:blank'); // the editor's page must not outlive the cookie swap
  const o = await open(portal, `#/p/${pid}/automations`, { api } as never);
  await openWorkflow(o);
  assert.deepEqual(await panel(o), kinds, 'an owner is offered other steps');
  for (const name of BUTTONS) assert.equal(await o.getByRole('button', { name }).count(), 1, `an owner has no ${name}`);
  await portal.artifacts.screenshot(o, 'owner panel');
});
