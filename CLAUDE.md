# Working in this repository

## Completion requires evidence

Read the **Completion requires proof** section in [AGENTS.md](AGENTS.md).
Every change must be proven working with evidence before it is called complete.
Implementation, successful builds and mocked tests alone do not establish that
an integration works end to end. Verify the intended behavior in the actual
environment and retain reproducible evidence tied to the tested code. Keep
automated tests isolated from the network as required below; validate live
integrations separately. Any missing or blocked proof means **incomplete /
unverified** and must be disclosed, with the remaining verification steps.

## Every change must keep all tests passing

- Each commit: `npm run qa` (typecheck, test map, tests of the affected modules).
- Before you push, open a pull request or merge: `npm run qa:full`, which runs every step below. CI runs the
  same on each pull request.

Both write `qa/report.md` (FAIL, PASS WITH GAPS or PASS, then one row per issue) and full logs in `qa/logs/`. A run fails
if files change while it runs or tests are weakened against `origin/main_v3`. The `qa-tester`
agent (an independent tester that never edits code) and the `verify-portal` skill run them and add a diagnosis.

```
npm ci --prefix agent-runner && npm ci --prefix kiro-runner   # once: the tests import the runners' code
npm run typecheck
npm test                  # the whole backend and web test suite (about 5,400 tests)
npm run test:map:check    # every test file belongs to a module in test/test-map.json
npm run build
npm run test:ui           # UI smoke suite: builds, starts the portal and drives the pages (needs Chromium)
npm run test:e2e          # E2E specs in test/e2e: a fresh portal per scenario, artifacts in qa/e2e
```

Testing is E2E first and written by a separate tester (AGENTS.md "Testing"): the builder hands over a brief in
`test/e2e/briefs/`, the `e2e-tester` agent writes the specs. Builders do not add unit tests after the code.

- Fix a failing test at its cause. Never skip, delete or loosen a test to get green, and never add one to
  `test/known-failures.json` without the person's agreement.
- A test must not depend on the network (AWS, GitHub, Telegram…). Stub the call in the test.
- New test files go into `test/test-map.json` under their module (`tests` for `test/*.test.ts`, `e2e` for `test/e2e/*.e2e.ts`).
- While fixing, re-run only the files that failed (`npm run test:file -- test/x.test.ts`), then the whole
  suite once more before you push.
- Merge a pull request only when the CI workflow (`.github/workflows/ci.yml`: "Types, backend tests,
  build", "UI smoke tests" and the repository contract tests) is green on its latest commit. If CI did not
  run (for example the workflow is disabled in GitHub Actions), say so instead of merging silently.

### Browser tests in a sandbox

The `web-*` tests start Chromium through Playwright. If they fail with "Executable doesn't exist at
…/chromium_headless_shell-NNNN", the machine has a different Playwright browser build. Either run
`npx playwright install --only-shell chromium`, or point `PLAYWRIGHT_BROWSERS_PATH` at a folder that links
`chromium_headless_shell-NNNN` to the build you have. That is a setup problem, not a failing test.
