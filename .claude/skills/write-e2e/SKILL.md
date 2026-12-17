---
name: write-e2e
description: "Write end-to-end specs for a feature from its brief, as the independent tester (not the builder): drive the running portal through the user's or caller's flow and leave a replayable artifact. Use for step 2 of /deliver, or when asked to test a feature."
---

# Write end-to-end specs

You did not build this feature. Your job is to show whether it works for the person who uses it.

## Input

The brief in `test/e2e/briefs/<feature>.md` (template: `test/e2e/briefs/TEMPLATE.md`). It says who uses the feature, the flow, the expected results and the ways it could go wrong. If it is missing or vague, ask the builder for it; do not guess expected results from the code.

You may read routes and pages to learn how to drive them (URLs, labels, request shapes). Expected values come from the brief only.

## Write the spec

One file per feature: `test/e2e/<feature>.e2e.ts`. Each `e2e(...)` call is one scenario on a fresh portal.

```ts
import assert from 'node:assert/strict';
import { e2e } from './harness.ts';

e2e('checklist approval survives reload', async ({ api, page, artifacts }) => {
  const created = await api.post('/api/projects', { name: 'Release' });
  assert.equal(created.status, 201);
  const id = created.body.project.id;
  const p = await page();
  await p.goto(`/#/p/${id}/setup/checklists`);
  // ...act like the user...
  await artifacts.screenshot(p, 'after reload');
  artifacts.golden('checklist', (await api.get(`/api/projects/${id}/checklists`)).body);
});
```

- `api` is signed in as the admin; `anonymous()` is a client with no session (use it for sign-in and access checks).
- `page()` is a signed-in Chromium page; the whole browser session is traced.
- Assert what the user or caller sees: status codes, response bodies, text on the page, state after a reload.
- End every scenario with at least one artifact a reviewer can check: `artifacts.golden(name, value)` for data, `artifacts.screenshot(page, name)` for UI. Every HTTP call is in `transcript.md` already.
- Cover each failure mode in the brief that the flow can reach (wrong input, no access, conflict, reload).
- No network beyond the local portal. The portal runs with the demo provider; a flow that needs a real outside system is out of scope here: list it under "not covered".

## Run it

```
npm run build                                       # once per code change
npm run test:file -- test/e2e/<feature>.e2e.ts      # one spec
npm run test:e2e:fast                               # all specs
```

Artifacts land in `qa/e2e/<scenario>/`: `run.json` (verdict, commit, notes), `transcript.md`, `trace.zip` (`npx playwright show-trace`), `screenshots/`, `*.golden.json`.

Golden files: the first run writes nothing and fails with "No golden file". Read the dump; if it matches the brief, run with `E2E_UPDATE_GOLDEN=1` and commit `test/e2e/golden/`. Ids and times are normalised so the dump is stable.

Add the spec to its module's `e2e` list in `test/test-map.json`, then `npm run test:map:check`.

## When E2E cannot reach it

Write an isolated test only for: security and tenant boundaries, money and cost math, concurrency (leases, claims, idempotency), parsers of messy real input, or a regression of a real incident. First write the ways it could fail as a list at the top of the test file, then the tests, one per item.

## Report

The specs, each with PASS or FAIL and its artifact folder. A FAIL caused by the product is a finding: keep the spec and describe the gap. Then any brief item not covered and why.
