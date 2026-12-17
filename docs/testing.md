# Testing: E2E first, written by a separate tester

## The flow

1. **Builder** writes a brief in `test/e2e/briefs/<feature>.md` (copy `TEMPLATE.md`): who uses the feature, the
   flow, what they should see, the ways it could go wrong. Then builds the feature. No tests.
2. **Tester** (the `e2e-tester` agent, `write-e2e` skill, fresh context) turns the brief into
   `test/e2e/<feature>.e2e.ts`. Expected results come from the brief, not the code.
3. A failing spec is a finding. The builder fixes the code; nobody softens the spec.
4. The reviewer checks every brief item has a scenario and every golden change matches the task.

Isolated tests stay only where an E2E run can't reach the failure: security and tenant boundaries, money and cost
math, concurrency (leases, claims, idempotency), parsers of messy input, incident regressions. Write the list of
ways it could fail first, then the code.

## Running

```
npm run test:e2e                                 # build, then every spec
npm run test:e2e:fast                            # every spec against the current dist/
npm run test:file -- test/e2e/<feature>.e2e.ts   # one spec
E2E_UPDATE_GOLDEN=1 npm run test:e2e:fast        # accept reviewed golden dumps
```

Each scenario starts the built portal on a free port with an empty data folder, runs first-time setup and signs
in over HTTP. `qa:full` and CI run all specs; CI keeps `qa/e2e` as the `e2e-artifacts` download.

## Artifacts (`qa/e2e/<scenario>/`)

| File | What a reviewer does with it |
|---|---|
| `run.json` | Verdict, commit, dirty tree, notes, golden mismatches, error |
| `transcript.md` | Every HTTP call with request and response, ids and times normalised, secrets redacted |
| `trace.zip` | Replay the browser session: `npx playwright show-trace qa/e2e/<scenario>/trace.zip` |
| `screenshots/` | Numbered full-page screenshots, linked from the transcript |
| `*.golden.json` | Data dump; must equal `test/e2e/golden/<scenario>/<name>.json` or the scenario fails |

## Unit tests to retire (proposal, nothing deleted yet)

Redundant with the specs in this change. Retire after the person agrees:

| Test | Covered by |
|---|---|
| `test/projects.test.ts` › POST /api/projects: creates a project and adds creator as owner; requires authentication; validates name is required | `sign-in-and-projects.e2e.ts` |
| `test/auth.test.ts` › login succeeds with correct credentials; login fails with bad password; logout clears the session cookie | `sign-in-and-projects.e2e.ts` |
| `test/project-checklists.test.ts` › saves categories, resources, requirements… and review status | `checklist-review.e2e.ts` (approval, notes, reviewer after reload) |
| `test/ui/smoke.ts` section `checklist-persistence` and `npm run verify:checklist` | `checklist-review.e2e.ts`, which leaves the same evidence plus a trace |
| `test/projects.test.ts` › generateSlug (5 tests) | Restates the slug helper; the slug shows up in the E2E transcript |

Keep, because they are isolation-worthy: project membership visibility and member changes (tenant boundary), the
slug race retry (concurrency), setup returning 409 once a user exists (security), checklist permissions, the
approval gate, stale-save and storage-conflict checks, malformed documents and repository analysis (parsers).

## Migrating the rest

Of the 414 files in `test/*.test.ts`, about 81 are isolation-worthy by name (auth, permissions, secrets, cost,
concurrency, parsers, repositories), 40 are web page tests and 293 are route or feature tests. Move a module at a
time: write its brief, let the tester cover it end to end, then list that module's redundant tests in the PR as
above. Nothing is deleted without being named in a PR.
