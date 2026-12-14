/**
 * A worked example of a proof script. Copy it to proof/<your-change>.proof.ts and replace the steps.
 *
 *   npm run proof -- example              records qa/proof/example/after.webm  (this branch)
 *   npm run proof -- example --before     records qa/proof/example/before.webm (origin/main_v3)
 *
 * Rules of thumb:
 *   - One step per thing a reviewer should see. The title is shown on screen, so write it for a person.
 *   - Every step asserts what it shows; a step that cannot fail is not evidence.
 *   - End with regressionWalk: the neighbouring pages of what you changed, to show they still load.
 */
import assert from 'node:assert/strict';
import { runProof } from './lib.ts';

await runProof('example', async (p) => {
  await p.step('Open the Projects page', async () => {
    await p.page.goto(`${p.base}/#/projects`);
    await p.page.getByRole('heading', { name: 'Projects', exact: true }).first().waitFor({ timeout: 8000 });
  });

  await p.step('Create a project named "Proof demo"', async () => {
    await p.click(p.page.getByRole('button', { name: /new project/i }).first());
    await p.type(p.page.locator('#np-name'), 'Proof demo');
    await p.click(p.page.getByRole('button', { name: 'Create project' }));
  });

  await p.step('The new project appears in the list', async () => {
    const card = p.page.getByText('Proof demo').first();
    await card.waitFor({ timeout: 8000 });
    assert.ok(await card.isVisible(), 'the project is visible');
  });

  await p.regressionWalk(['/projects', '/knowledge', '/settings']);
});
